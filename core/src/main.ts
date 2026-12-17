// ade-core: line-delimited JSON over stdin/stdout for the ADE app.
//   app → core: {"id":1,"m":"agents.create","p":{...}}
//   core → app: {"id":1,"r":...} | {"id":1,"e":{"message","kind"}} | {"ev":"agents","d":{...}}
import { projectFiles, projectPath } from "./projectfiles.ts";
import { installedClis } from "./installed.ts";
import { listModels } from "./models.ts";
import { searchArchived } from "./sessions.ts";
import { appendFileSync, mkdirSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { execFile } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { AgentManager, checkBotText } from "./agents.ts";
import { EFFORTS, MODES } from "./providers.ts";
import { slashCommands } from "./slash.ts";
import { pruneImages } from "./images.ts";
import { adeHome } from "./state.ts";
import { createServer } from "node:net";
import { chmodSync, rmSync } from "node:fs";
import { dispatchOptions, installCli, socketPath } from "./bot.ts";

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
setTimeout(() => pruneImages(30, mgr.imagesInUse()), 60_000).unref();
for (const ev of ["agents", "worktrees", "turns", "agent.removed", "chat.items", "chat.reset", "composer.fill", "term.data", "term.closed", "connection", "routines", "notice"]) {
  mgr.on(ev, (d) => out({ ev, d }));
}
mgr.startRoutines();
mgr.on("log", (s) => log(s));

type Handler = (p: any) => unknown | Promise<unknown>;
const handlers: Record<string, Handler> = {
  hello: () => ({ version: VERSION, connected: mgr.connected, hc: mgr.hc?.version, home: homedir(), logs: logDir }),
  "agents.list": () => mgr.list(),
  "agents.create": (p) => mgr.create(p),
  "agents.send": (p) => mgr.send(p.id, p.text, Array.isArray(p.images) ? p.images.filter((x: unknown) => typeof x === "string") : []),
  "agents.keys": (p) => mgr.keys(p.id, p.keys, p.option, typeof p.text === "string" && p.text.trim() ? p.text : undefined),
  "agents.cycleMode": (p) => mgr.cycleMode(String(p.id)),
  "agents.setMode": (p) => mgr.setMode(String(p.id), String(p.mode)),
  // Effort (Claude Code's /effort), /goal, and Codex's Plan mode: typed into the CLI as a message is.
  "agents.setEffort": (p) => mgr.setEffort(String(p.id), String(p.effort ?? "")),
  "agents.goal": (p) => mgr.goal(String(p.id), String(p.action ?? ""), p.text),
  "agents.setPlan": (p) => mgr.setPlan(String(p.id), !!p.on),
  "agents.rewind": (p) => mgr.rewind(String(p.id), String(p.item)),
  "agents.interrupt": (p) => mgr.interrupt(p.id),
  "agents.stop": (p) => mgr.stop(p.id),
  "agents.resume": (p) => mgr.resume(p.id),
  "agents.archive": (p) => mgr.archive(p.id),
  "agents.rename": (p) => mgr.rename(p.id, p.title),
  "agents.seen": (p) => mgr.markSeen(p.id),
  "files.list": (p) => projectFiles(mgr.cwdOf(String(p.id))),
  "agents.search": (p) => mgr.search(String(p.q ?? "")),
  "agents.queue": (p) => mgr.queueMessage(String(p.id), String(p.text ?? ""), Array.isArray(p.images) ? p.images.filter((x: unknown) => typeof x === "string") : []),
  "agents.unqueue": (p) => mgr.unqueue(String(p.id), String(p.key)),
  "agents.sendQueued": (p) => mgr.sendQueuedNow(String(p.id), String(p.key)),
  "agents.pin": (p) => mgr.pin(String(p.id), !!p.pinned),
  "agents.resumeAt": (p) => mgr.resumeAt(String(p.id), p.at == null ? null : Number(p.at), p.text == null ? undefined : String(p.text)),
  "agents.snooze": (p) => mgr.snooze(String(p.id), p.until == null ? null : Number(p.until)),
  "agents.unread": (p) => mgr.markUnread(String(p.id)),
  "agents.put": (p) => mgr.putFile(p.id, p.name, p.data),
  "agents.screen": (p) => mgr.readScreen(p.id),
  "chat.open": (p) => mgr.openChat(p.id),
  "chat.page": (p) => mgr.chatPage(String(p.id), p.limit == null ? undefined : Number(p.limit), p.item == null ? undefined : String(p.item), p.before == null ? undefined : String(p.before), p.room == null ? undefined : Number(p.room)),
  "chat.copy": (p) => mgr.copyChat(String(p.id)),
  "chat.around": (p) => mgr.chatAround(String(p.id), String(p.item)),
  "chat.later": (p) => mgr.chatLater(String(p.id), String(p.after)),
  "chat.close": (p) => mgr.closeChat(p.id),
  "chat.output": (p) => mgr.toolOutput(p.id, p.item),
  "chat.subagent": (p) => mgr.openSubagent(String(p.id), String(p.ref), p.limit == null ? undefined : Number(p.limit)),
  "chat.subagent.page": (p) => mgr.subagentPage(String(p.key), p.before == null ? undefined : String(p.before), p.limit == null ? undefined : Number(p.limit)),
  "chat.subagent.close": (p) => mgr.closeSubagent(String(p.key)),
  "term.attach": (p) => mgr.attach(p.id, p.cols, p.rows),
  "term.input": (p) => mgr.termInput(p.stream, p.data),
  "term.resize": (p) => mgr.termResize(p.stream, p.cols, p.rows),
  "term.focus": (p) => mgr.termFocus(p.stream, p.focused),
  "term.detach": (p) => mgr.detach(p.stream),
  "projects.list": () => mgr.projects(),
  "projects.recent": () => mgr.recentFolders(),
  "projects.promote": (p) => mgr.promoteScratch(String(p?.path ?? "")),
  "routines.list": () => mgr.routines(),
  "routines.save": (p) => mgr.saveRoutine(p ?? {}),
  "routines.remove": (p) => mgr.removeRoutine(String(p.id)),
  "routines.run": (p) => mgr.runRoutine(String(p.id)),
  "scripts.list": (p) => mgr.scripts(String(p.id)),
  "scripts.run": (p) => mgr.runScript(String(p.id), String(p.name ?? "")),
  "clis.installed": (p) => installedClis(!!p?.fresh),
  // Worktrees: each agent can work on its own checkout and branch (see worktrees.ts).
  "worktrees.list": () => mgr.worktrees(),
  "worktrees.branches": (p) => mgr.branches(String(p.cwd ?? "")),
  // Cleanup now, as the ten-minute tick does; `now` (a test's clock) only moves it forward.
  "worktrees.cleanup": (p) =>
    mgr.tickCleanup(typeof p?.now === "number" && p.now > Date.now() ? p.now : Date.now(), {
      dryRun: p?.dryRun === true,
      rules: p?.rules && typeof p.rules === "object" ? { merged: p.rules.merged === true, unusedDays: Number(p.rules.unusedDays) > 0 ? Number(p.rules.unusedDays) : undefined } : undefined,
    }),
  "worktrees.pullRequest": (p) => mgr.pullRequestBranch(String(p?.cwd ?? ""), String(p?.pr ?? "")),
  "worktrees.diff": (p) => mgr.worktreeDiff(String(p.id)),
  "changes.diff": (p) => (p.scope === "turn" ? mgr.turnDiff(String(p.id), p.turn ? Number(p.turn) : undefined) : mgr.changes(String(p.id), p.scope === "branch" ? "branch" : "uncommitted")),
  // Git around an agent (git.ts): its turns as checkpoints, and commit / push / pull request.
  "turns.list": (p) => mgr.turns(String(p.id)),
  "turns.restore": (p) => mgr.restoreTurn(String(p.id), Number(p.n)),
  "git.state": (p) => mgr.repoState(String(p.id)),
  "git.commit": (p) => mgr.commit(String(p.id), Array.isArray(p.paths) ? p.paths.map(String) : [], String(p.message ?? "")),
  "git.push": (p) => mgr.push(String(p.id)),
  "git.pr": (p) => mgr.pullRequest(String(p.id), !!p.fresh),
  "git.createPr": (p) => mgr.createPullRequest(String(p.id), { title: String(p.title ?? ""), body: String(p.body ?? ""), draft: !!p.draft }),
  "git.discard": (p) => mgr.discard(String(p.id), String(p.path ?? "")),
  "worktrees.merge": (p) => mgr.mergeWorktree(String(p.id)),
  "worktrees.setup": (p) => mgr.rerunSetup(String(p.id)),
  "worktrees.remove": (p) => mgr.removeWorktree(String(p.id), !!p.force),
  "archive.list": () => mgr.archived(),
  "archive.restore": (p) => mgr.restoreArchived(p.id),
  "sessions.list": () => mgr.cliSessions(),
  "archived.search": (p) => searchArchived(mgr.state.state.archived, String(p.q ?? "")),
  "sessions.import": (p) => mgr.importSession({ provider: String(p.provider), sessionId: String(p.sessionId), cwd: String(p.cwd) }),
  "agents.fork": (p) => mgr.fork(String(p.id)),
  "fs.chooseFolder": (p) => chooseFolder(p?.prompt),
  "fs.chooseFiles": (p) => chooseFiles(p?.prompt),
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
  // The personal bot, and what its `ade` command calls (see bot.ts and cli.ts).
  "bot.ensure": () => mgr.ensureBot(),
  "bot.overview": () => mgr.overview(),
  "agents.inspect": (p) => mgr.inspect(String(p.id), Number(p.items) || 20),
  "agents.answer": (p) => mgr.answer(String(p.id), Number(p.option)),
  "cli.dispatch": async (p) => {
    // The bot runs \`ade\` without asking, so \`ade\` must not be a way to a shell: workers are
    // coding agents with their own permission prompts, never a plain terminal.
    const provider = String(p.provider ?? "claude");
    if (!["claude", "codex", "pi"].includes(provider)) throw new Error(`The bot can start Claude Code, Codex or Pi, not “${provider}”.`);
    checkBotText(String(p.task ?? ""));
    const cwd = expandHome(String(p.repo ?? ""));
    if (!cwd.startsWith("/")) throw new Error(`--repo must be an absolute path (got “${p.repo}”).`);
    const a = await mgr.create(dispatchOptions(p, cwd, mgr.agentOfTerminal(p.caller)));
    return { id: a.id, title: a.title, folder: a.cwd, worktree: a.worktree ? { branch: a.worktree.branch } : undefined, state: a.state };
  },
  "cli.message": (p) => {
    const id = mgr.resolve(p.id);
    const text = String(p.text ?? "");
    mgr.checkBotMessage(id, text);
    return mgr.send(id, text).then(() => ({ sent: true }));
  },
  "cli.archive": (p) => mgr.archive(mgr.resolve(p.id)).then(() => ({ archived: true })),
  "commands.forget": (p) => mgr.forgetCommand(String(p.provider), String(p.name)),
  "providers.models": (p) => listModels(!!p?.fresh),
  "providers.efforts": () => EFFORTS,
  "providers.modes": () =>
    Object.fromEntries(Object.entries(MODES).map(([k, v]) => [k, { label: v!.label, options: v!.options.map(({ id, label }) => ({ id, label })) }])),
  "fs.openAt": (p) => {
    // Only a regular file inside the agent's folder: the path comes from a link in a reply.
    const path = projectPath(mgr.cwdOf(String(p.id)), String(p.path ?? ""));
    if (!path) throw new Error("That isn't a file in this project.");
    return openAt(path, Number(p.line) || 0, typeof mgr.state.state.prefs.editor === "string" ? mgr.state.state.prefs.editor : undefined);
  },
  // Settings → Advanced: where ADE keeps its things, and what they take.
  "app.info": () => {
    const images = join(adeHome(), "images");
    let imageBytes = 0;
    let imageCount = 0;
    try {
      for (const n of readdirSync(images)) {
        imageBytes += statSync(join(images, n)).size;
        imageCount++;
      }
    } catch {}
    return { home: adeHome(), imageBytes, imageCount, agents: mgr.list().length, archived: mgr.state.state.archived.length };
  },
  "images.clear": () => pruneImages(0, mgr.imagesInUse()),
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

/** Files to attach, from the standard Open panel; none when it is cancelled. */
function chooseFiles(prompt?: string): Promise<{ paths: string[] }> {
  const script = [
    `set fs to choose file with prompt ${JSON.stringify(prompt ?? "Attach files")} with multiple selections allowed`,
    `set out to ""`,
    `repeat with f in fs`,
    `set out to out & POSIX path of f & linefeed`,
    `end repeat`,
    `return out`,
  ];
  return new Promise((res) => {
    execFile("/usr/bin/osascript", script.flatMap((l) => ["-e", l]), { timeout: 600000 }, (err, stdout) => {
      if (err) return res({ paths: [] });
      res({ paths: stdout.split("\n").map((l) => l.trim()).filter(Boolean) });
    });
  });
}

/** One request line, answered through `reply` (the app's stdout, or a CLI's socket). */
/** Calls after which a worktree's cached status is out of date. */
const CHANGES_GIT = new Set(["git.commit", "git.push", "git.discard", "turns.restore", "worktrees.merge", "worktrees.setup", "worktrees.remove", "worktrees.pullRequest", "agents.create", "archive.restore", "agents.archive"]);

async function handle(line: string, reply: (msg: unknown) => void, allowed?: Set<string>) {
  if (!line.trim()) return;
  let msg: any;
  try {
    msg = JSON.parse(line);
  } catch {
    log("bad line", line.slice(0, 200));
    return;
  }
  const h = allowed && !allowed.has(msg.m) ? undefined : handlers[msg.m];
  if (!h) {
    if (msg.id != null) reply({ id: msg.id, e: { message: `unknown method ${msg.m}`, kind: "unknown_method" } });
    return;
  }
  try {
    const r = await h(msg.p ?? {});
    if (CHANGES_GIT.has(msg.m)) mgr.staleStatus();
    if (msg.id != null) reply({ id: msg.id, r: r ?? null });
  } catch (e: any) {
    log("error", msg.m, e?.message);
    if (msg.id != null) reply({ id: msg.id, e: { message: String(e?.message ?? e), kind: e?.kind ?? "error" } });
  }
}

const rl = createInterface({ input: process.stdin });
rl.on("line", (line) => handle(line, out));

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
  "worktrees.list",
  "worktrees.branches",
  "projects.list",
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

/** Open a file in the first installed editor (the one "Open In" lists first), at a line when given;
 * without one, the default text editor (never the file's own app, which could run it). */
function openAt(path: string, line: number, preferred?: string): Promise<null> {
  const app = (n: string) => [join("/Applications", `${n}.app`), join(homedir(), "Applications", `${n}.app`)].find((p) => existsSync(p));
  const at = line > 0 ? `${path}:${line}` : path;
  const editors: Array<[string, (a: string) => [string, string[]]]> = [
    ["Visual Studio Code", (a) => [join(a, "Contents/Resources/app/bin/code"), ["-g", at]]],
    ["Cursor", (a) => [join(a, "Contents/Resources/app/bin/cursor"), ["-g", at]]],
    ["Zed", (a) => [join(a, "Contents/MacOS/cli"), [at]]],
    ["Windsurf", (a) => [join(a, "Contents/Resources/app/bin/windsurf"), ["-g", at]]],
    ["Xcode", () => ["/usr/bin/xed", line > 0 ? ["-l", String(line), path] : [path]]],
    ["Sublime Text", (a) => [join(a, "Contents/SharedSupport/bin/subl"), [at]]],
  ];
  return new Promise((res) => {
    // The editor chosen in Settings first, then the others in "Open In"'s order.
    const order = preferred ? [...editors.filter(([n]) => n === preferred), ...editors.filter(([n]) => n !== preferred)] : editors;
    for (const [name, cmd] of order) {
      const a = app(name);
      if (!a) continue;
      const [bin, args] = cmd(a);
      if (!existsSync(bin)) continue;
      return execFile(bin, args, { timeout: 15_000 }, () => res(null));
    }
    execFile("/usr/bin/open", ["-t", "--", path], () => res(null));
  });
}
