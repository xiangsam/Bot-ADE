// ade-core: line-delimited JSON over stdin/stdout for the ADE app.
//   app → core: {"id":1,"m":"agents.create","p":{...}}
//   core → app: {"id":1,"r":...} | {"id":1,"e":{"message","kind"}} | {"ev":"agents","d":{...}}
import { appendFileSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { execFile } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { AgentManager } from "./agents.ts";
import { MODES } from "./providers.ts";
import { slashCommands } from "./slash.ts";
import { pruneImages } from "./images.ts";
import { adeHome } from "./state.ts";

const VERSION = "0.1.0";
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
setTimeout(() => pruneImages(), 60_000).unref();
for (const ev of ["agents", "worktrees", "agent.removed", "chat.items", "chat.reset", "term.data", "term.closed", "connection"]) {
  mgr.on(ev, (d) => out({ ev, d }));
}
mgr.on("log", (s) => log(s));

type Handler = (p: any) => unknown | Promise<unknown>;
const handlers: Record<string, Handler> = {
  hello: () => ({ version: VERSION, connected: mgr.connected, hc: mgr.hc?.version, home: homedir(), logs: logDir }),
  "agents.list": () => mgr.list(),
  "agents.create": (p) => mgr.create(p),
  "agents.send": (p) => mgr.send(p.id, p.text, Array.isArray(p.images) ? p.images.filter((x: unknown) => typeof x === "string") : []),
  "agents.keys": (p) => mgr.keys(p.id, p.keys, p.option),
  "agents.interrupt": (p) => mgr.interrupt(p.id),
  "agents.stop": (p) => mgr.stop(p.id),
  "agents.resume": (p) => mgr.resume(p.id),
  "agents.archive": (p) => mgr.archive(p.id),
  "agents.rename": (p) => mgr.rename(p.id, p.title),
  "agents.seen": (p) => mgr.markSeen(p.id),
  "agents.put": (p) => mgr.putFile(p.id, p.name, p.data),
  "agents.screen": (p) => mgr.readScreen(p.id),
  "chat.open": (p) => mgr.openChat(p.id),
  "chat.close": (p) => mgr.closeChat(p.id),
  "chat.output": (p) => mgr.toolOutput(p.id, p.item),
  "term.attach": (p) => mgr.attach(p.id, p.cols, p.rows),
  "term.input": (p) => mgr.termInput(p.stream, p.data),
  "term.resize": (p) => mgr.termResize(p.stream, p.cols, p.rows),
  "term.focus": (p) => mgr.termFocus(p.stream, p.focused),
  "term.detach": (p) => mgr.detach(p.stream),
  "projects.list": () => mgr.projects(),
  // Worktrees: each agent can work on its own checkout and branch (see worktrees.ts).
  "worktrees.list": () => mgr.worktrees(),
  "worktrees.branches": (p) => mgr.branches(String(p.cwd ?? "")),
  "worktrees.diff": (p) => mgr.worktreeDiff(String(p.id)),
  "changes.diff": (p) => mgr.changes(String(p.id), p.scope === "branch" ? "branch" : "uncommitted"),
  "worktrees.merge": (p) => mgr.mergeWorktree(String(p.id)),
  "worktrees.remove": (p) => mgr.removeWorktree(String(p.id), !!p.force),
  "archive.list": () => mgr.archived(),
  "archive.restore": (p) => mgr.restoreArchived(p.id),
  "fs.chooseFolder": (p) => chooseFolder(p?.prompt),
  "fs.isDir": (p) => {
    const path = expandHome(String(p.path ?? ""));
    return { path, ok: !!path && existsSync(path) && statSync(path).isDirectory() };
  },
  "fs.reveal": (p) => new Promise((res) => execFile("/usr/bin/open", ["-R", String(p.path)], () => res(null))),
  // Known editors and terminals that are installed, in the order they're offered.
  // The start options each CLI offers (New Agent's Mode menu), without their flags.
  // What "/" offers in an agent's composer: the CLI's built-ins, skills and custom commands.
  "agents.commands": (p) => {
    const a = mgr.list().find((x) => x.id === p.id);
    return a ? slashCommands(a.provider, a.cwd, undefined, mgr.usedCommands(a.provider)) : [];
  },
  "commands.forget": (p) => mgr.forgetCommand(String(p.provider), String(p.name)),
  "providers.modes": () =>
    Object.fromEntries(Object.entries(MODES).map(([k, v]) => [k, { label: v!.label, options: v!.options.map(({ id, label }) => ({ id, label })) }])),
  "fs.apps": () => {
    const roots = ["/Applications", join(homedir(), "Applications"), "/System/Applications/Utilities"];
    const has = (n: string) => roots.some((r) => existsSync(join(r, `${n}.app`)));
    const editors = ["Visual Studio Code", "Cursor", "Zed", "Windsurf", "Xcode", "Sublime Text"].filter(has);
    const terminals = ["Terminal", "iTerm", "Ghostty", "Warp", "WezTerm", "kitty", "Alacritty"].filter(has);
    return { editors, terminals };
  },
  "fs.openIn": (p) => new Promise((res) => execFile("/usr/bin/open", p.app ? ["-a", String(p.app), String(p.path)] : [String(p.path)], () => res(null))),
  "prefs.get": () => mgr.state.state.prefs,
  "prefs.set": (p) => {
    Object.assign(mgr.state.state.prefs, p);
    mgr.state.save();
    return mgr.state.state.prefs;
  },
};

function expandHome(p: string) {
  return p.startsWith("~") ? join(homedir(), p.slice(1)) : p;
}

function chooseFolder(prompt?: string): Promise<{ path: string | null }> {
  const script = `POSIX path of (choose folder with prompt ${JSON.stringify(prompt ?? "Choose a project folder")})`;
  return new Promise((res) => {
    execFile("/usr/bin/osascript", ["-e", script], { timeout: 600000 }, (err, stdout) => {
      if (err) return res({ path: null });
      const path = stdout.trim().replace(/\/$/, "");
      res({ path: path || null });
    });
  });
}

const rl = createInterface({ input: process.stdin });
rl.on("line", async (line) => {
  if (!line.trim()) return;
  let msg: any;
  try {
    msg = JSON.parse(line);
  } catch {
    log("bad line", line.slice(0, 200));
    return;
  }
  const h = handlers[msg.m];
  if (!h) {
    if (msg.id != null) out({ id: msg.id, e: { message: `unknown method ${msg.m}`, kind: "unknown_method" } });
    return;
  }
  try {
    const r = await h(msg.p ?? {});
    if (msg.id != null) out({ id: msg.id, r: r ?? null });
  } catch (e: any) {
    log("error", msg.m, e?.message);
    if (msg.id != null) out({ id: msg.id, e: { message: String(e?.message ?? e), kind: e?.kind ?? "error" } });
  }
});
rl.on("close", () => {
  mgr.state.flush();
  process.exit(0);
});
process.on("uncaughtException", (e) => log("uncaught", e.stack ?? String(e)));
process.on("unhandledRejection", (e: any) => log("unhandled", e?.stack ?? String(e)));

log("start", VERSION);
mgr.start().catch((e) => {
  log("start failed", e?.message);
  out({ ev: "connection", d: { connected: false, error: String(e?.message ?? e) } });
});
