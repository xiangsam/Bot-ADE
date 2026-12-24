// ade-core: line-delimited JSON over stdin/stdout for the ADE app.
//   app → core: {"id":1,"m":"agents.create","p":{...}}
//   core → app: {"id":1,"r":...} | {"id":1,"e":{"message","kind"}} | {"ev":"agents","d":{...}}
// Every request goes through the hub (remote/hub.ts): this Mac's agents, plus those of the
// machines paired with it. With none paired, it is this Mac's handlers and nothing else.
import { appendFileSync, chmodSync, mkdirSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { createServer } from "node:net";
import { AgentManager } from "./agents.ts";
import { installCli, socketPath } from "./bot.ts";
import { CHANGES_GIT, portableHandlers } from "./handlers.ts";
import { pruneImages } from "./images.ts";
import { macHandlers } from "./mac.ts";
import { Hub } from "./remote/hub.ts";
import { ChatShare, HOST_APP_METHODS, PhoneHost } from "./remote/phone.ts";
import { adeHome } from "./state.ts";
import { mailDir, SwarmMail } from "./swarm.ts";
import { CORE_VERSION, CORE_VERSION_TEXT } from "./version.ts";
import { Updater } from "./update.ts";

if (process.argv[2] === "--version") {
  process.stdout.write(`ade-core ${CORE_VERSION_TEXT}\n`);
  process.exit(0);
}

const VERSION = CORE_VERSION_TEXT;
const logDir = join(adeHome(), "logs");
mkdirSync(logDir, { recursive: true });
const logFile = join(logDir, "core.log");
function log(...a: unknown[]) {
  try {
    appendFileSync(logFile, `${new Date().toISOString()} ${a.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(" ")}\n`);
  } catch {}
}

function out(msg: unknown) {
  process.stdout.write(JSON.stringify(msg) + "\n");
}

const mgr = new AgentManager();
// After the agents' transcripts have been read once, which touches the images they still use.
setTimeout(() => pruneImages(30, mgr.imagesInUse()), 60_000).unref();

// Shepherd updating itself (update.ts): looked for now and then unless Settings turned it off.
const updater = new Updater(CORE_VERSION, { autoCheck: () => mgr.state.state.prefs.autoUpdate !== false });
updater.onChange = (st) => mgr.emit("update", st);
updater.start();
/** What is still to be written when the core ends. */
const ending: (() => void)[] = [];
const handlers = {
  ...portableHandlers(mgr, { dispatcher: (p) => mgr.agentOfTerminal(p.caller) }),
  ...macHandlers(mgr, { version: VERSION, logDir, updater, atEnd: (f) => ending.push(f) }),
};
// Paired phones hear what the app hears, filtered (remote/phone.ts); `phones` is made just below.
let phones: PhoneHost | undefined;
const hub = new Hub({
  mgr,
  local: handlers,
  home: adeHome(),
  emit: (ev, d) => {
    out({ ev, d });
    phones?.event(ev, d);
  },
  log: (s) => log(s),
});
// The app and the phones each hold chats open; the manager closes one when the last lets go.
const share = new ChatShare((m, p, via) => hub.request(m, p, via));
phones = new PhoneHost({ home: adeHome(), hub, share, emit: (ev, d) => out({ ev, d }), log: (s) => log(s), projects: () => mgr.projects(), onCall: (m) => CHANGES_GIT.has(m) && mgr.staleStatus() });

for (const ev of ["agents", "worktrees", "turns", "agent.removed", "chat.items", "chat.reset", "composer.fill", "term.data", "term.closed", "connection", "routines", "notice", "update", "inbox.decisions", "managed", "swarms"]) {
  mgr.on(ev, (d) => hub.localEvent(ev, d));
}
mgr.startRoutines();
mgr.on("log", (s) => log(s));

/** One request line, answered through `reply` (the app's stdout, or a CLI's socket). */
async function handle(line: string, reply: (msg: unknown) => void, allowed?: Set<string>) {
  if (!line.trim()) return;
  let msg: any;
  try {
    msg = JSON.parse(line);
  } catch {
    log("bad line", line.slice(0, 200));
    return;
  }
  // The bot's way in: its allowlist first, then the same router as the app's.
  if (allowed && !allowed.has(msg.m)) {
    if (msg.id != null) reply({ id: msg.id, e: { message: `unknown method ${msg.m}`, kind: "unknown_method" } });
    return;
  }
  if (msg.id == null && !allowed) return hub.notify(String(msg.m), msg.p ?? {});
  try {
    const m = String(msg.m);
    // Settings ▸ Phone: the app's alone (the bot's socket never gets here with phone.*).
    const r = !allowed && HOST_APP_METHODS.has(m) ? await phones!.appCall(m, msg.p ?? {}) : allowed ? await hub.request(m, msg.p ?? {}, "cli") : await share.request("app", m, msg.p ?? {}, "app");
    if (CHANGES_GIT.has(msg.m)) mgr.staleStatus();
    if (msg.id != null) reply({ id: msg.id, r: r ?? null });
  } catch (e: any) {
    log("error", msg.m, e?.message);
    if (msg.id != null) reply({ id: msg.id, e: { message: String(e?.message ?? e), kind: e?.kind ?? "error" } });
  }
}

const rl = createInterface({ input: process.stdin });
rl.on("line", (line) => handle(line, out));

// A swarm's sandboxed Codex can't open that socket: `ade swarm` alone goes by files (see SwarmMail).
const mail = new SwarmMail({ dir: mailDir(), open: () => mgr.swarmMailOpen(), answer: (p) => mgr.swarmMail(p), log: (s) => log(s) });
mail.start();
ending.push(() => mail.stop(), () => mgr.swarms.flush());

// The `ade` command's way in: a socket only this user can open, with what the bot may do.
let sockIno: number | undefined;
const CLI_METHODS = new Set([
  "hello",
  "bot.overview",
  "agents.inspect",
  "agents.answer",
  "cli.dispatch",
  "cli.message",
  "cli.archive",
  "cli.threads",
  "cli.threadRead",
  "cli.threadRoute",
  "cli.threadSend",
  "cli.decisions",
  "cli.profiles",
  "cli.decisionsRead",
  "worktrees.list",
  "worktrees.branches",
  "projects.list",
  "machines.list",
  "cli.swarm",
]);
try {
  installCli();
  const sock = socketPath();
  rmSync(sock, { force: true });
  const server = createServer((conn) => {
    const lines = createInterface({ input: conn });
    lines.on("line", (line) => handle(line, (m) => conn.write(JSON.stringify(m) + "\n"), CLI_METHODS));
    conn.on("error", () => {});
  });
  server.listen(sock, () => {
    chmodSync(sock, 0o600);
    sockIno = statSync(sock).ino;
  });
  server.unref();
} catch (e: any) {
  log("cli socket", e?.message);
}
rl.on("close", () => {
  // Only this core's socket: a newer core may already have made its own at the same path.
  try {
    if (sockIno && statSync(socketPath()).ino === sockIno) rmSync(socketPath(), { force: true });
  } catch {}
  // A state that can't be saved (a full disk) must not keep the core running without its app.
  for (const f of [() => mgr.state.flush(), ...ending])
    try {
      f();
    } catch (e: any) {
      log("state not saved", e?.message);
    }
  try {
    void phones?.stop();
    void hub.stop();
  } finally {
    process.exit(0);
  }
});
process.on("uncaughtException", (e) => log("uncaught", e.stack ?? String(e)));
process.on("unhandledRejection", (e: any) => log("unhandled", e?.stack ?? String(e)));

log("start", VERSION);
mgr.start().catch((e) => {
  log("start failed", e?.message);
  out({ ev: "connection", d: { connected: false, error: String(e?.message ?? e) } });
});
