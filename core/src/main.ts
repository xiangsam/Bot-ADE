// ade-core: line-delimited JSON over stdin/stdout for the ADE app.
//   app → core: {"id":1,"m":"agents.create","p":{...}}
//   core → app: {"id":1,"r":...} | {"id":1,"e":{"message","kind"}} | {"ev":"agents","d":{...}}
// Every request goes through the hub (remote/hub.ts): this Mac's agents, plus those of the
// machines paired with it. With none paired, it is this Mac's handlers and nothing else.
import { appendFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { AgentManager } from "./agents.ts";
import { openCliSocket } from "./cli-socket.ts";
import { CHANGES_GIT, portableHandlers } from "./handlers.ts";
import { pruneImages } from "./images.ts";
import { macHandlers } from "./mac.ts";
import { Hub } from "./remote/hub.ts";
import { ALMA_APP_METHODS, AlmaHost } from "./alma/host.ts";
import { MacHost, MACS_APP_METHODS } from "./remote/mac-host.ts";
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
mgr.hasShepherd = true;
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
let alma: AlmaHost | undefined;
let macs: MacHost | undefined;
const hub = new Hub({
  mgr,
  local: handlers,
  home: adeHome(),
  emit: (ev, d) => {
    // A message Alma's app took back to send again is its to hold, not the Mac's composer's too.
    if (ev === "composer.fill" && (alma?.takes(d) || macs?.takes((d as { id?: unknown })?.id))) return;
    out({ ev, d });
    // Before the phones: they mark a chat's new rows as seen.
    alma?.event(ev, d);
    phones?.event(ev, d);
  },
  log: (s) => log(s),
  ownKey: () => macs?.key(),
});
// What a thread has looked into goes where its project is, as any dispatch does.
mgr.hubCall = (m, p) => hub.request(m, p, "cli");
// And its threads reach the leaders on the user's machines.
mgr.far = hub.farWay();
// The app and the phones each hold chats open; the manager closes one when the last lets go.
const share = new ChatShare((m, p, via) => hub.request(m, p, via));
phones = new PhoneHost({ home: adeHome(), hub, share, emit: (ev, d) => out({ ev, d }), log: (s) => log(s), projects: () => mgr.projects(), onCall: (m, id) => (macs?.acted(m, id), CHANGES_GIT.has(m) && mgr.staleStatus()) });

// This Mac as a machine of the user's other Macs, on the same relay (remote/mac-host.ts).
macs = new MacHost({
  home: adeHome(),
  mgr,
  share,
  relay: () => phones?.knownRelay(),
  setRelay: async (p) => {
    // (A relay known only from a paired machine is set here too: the token goes with it.)
    const known = phones!.knownRelay();
    return phones!.set({ ...p, endpoint: p.endpoint ?? known?.endpoint, useTls: p.useTls ?? known?.useTls });
  },
  name: () => hub.machines()[0]!.name,
  emit: (ev, d) => out({ ev, d }),
  log: (s) => log(s),
});

// Alma's own iPhone and iPad app, with Shepherd in Alma's place (alma/host.ts).
alma = new AlmaHost({
  home: adeHome(),
  version: CORE_VERSION,
  hub: {
    request: async (m, p) => {
      macs?.acted(m, p?.id);
      const r = await share.request("alma", m, p, "app");
      if (CHANGES_GIT.has(m)) mgr.staleStatus();
      return r;
    },
    notify: (m, p) => hub.notify(m, p),
    machines: () => hub.machines(),
    seen: (id) => share.seen(id),
  },
  emit: (ev, d) => out({ ev, d }),
  log: (s) => log(s),
  relay: () => phones?.knownRelay(),
  relays: () => phones?.relays() ?? [],
});

for (const ev of ["agents", "worktrees", "turns", "agent.removed", "chat.items", "chat.reset", "composer.fill", "term.data", "term.closed", "connection", "routines", "reminder", "memory", "today", "notice", "update", "inbox.decisions", "managed", "projectRules", "swarms", "thread.moved"]) {
  // (Another Mac's terminals aren't the app's.)
  mgr.on(ev, (d) => (ev === "term.data" || ev === "term.closed") && macs?.owns(d?.stream) ? undefined : hub.localEvent(ev, d));
}
mgr.startRoutines();
mgr.on("log", (s) => log(s));

/** One request line, answered through `reply` (the app's stdout, or a CLI's socket). */
async function handle(line: string, reply: (msg: unknown) => void, allowed?: Set<string>, gone?: () => boolean) {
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
    if (!allowed) macs?.acted(m, msg.p?.id);
    const r = !allowed && MACS_APP_METHODS.has(m) ? await macs!.appCall(m, msg.p ?? {}).finally(() => m === "macs.set" && alma?.keyChanged()) : !allowed && ALMA_APP_METHODS.has(m) ? await alma!.appCall(m, msg.p ?? {}) : !allowed && HOST_APP_METHODS.has(m) ? await phones!.appCall(m, msg.p ?? {}).finally(() => m === "phone.set" && (alma?.keyChanged(), macs?.relayChanged())) : allowed ? await hub.request(m, m === "cli.search" ? { ...msg.p, gone } : (msg.p ?? {}), "cli") : await share.request("app", m, msg.p ?? {}, "app");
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
  "cli.threadAsk",
  "cli.rules",
  "cli.suggestRule",
  "cli.decisions",
  "cli.profiles",
  "cli.decisionsRead",
  "cli.routine",
  "cli.memory",
  "cli.look",
  "cli.today",
  "cli.search",
  "worktrees.list",
  "worktrees.branches",
  "projects.list",
  "machines.list",
  "cli.swarm",
]);
let closeCli = () => {};
openCliSocket((line, reply, gone) => void handle(line, reply, CLI_METHODS, gone), (e) => log(e)).then(
  (s) => void (closeCli = s.close),
  (e: any) => log("cli socket", e?.message),
);
rl.on("close", () => {
  closeCli();
  // A state that can't be saved (a full disk) must not keep the core running without its app.
  for (const f of [() => mgr.state.flush(), ...ending])
    try {
      f();
    } catch (e: any) {
      log("state not saved", e?.message);
    }
  try {
    alma?.stop();
    void phones?.stop();
    void macs?.stop();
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
