// The portable method table: every method that works on any OS, served by the Mac's core and by
// a Linux daemon (`ade-core serve`) alike. main.ts adds the Mac-only ones (pickers, Finder, Open In,
// prefs, routines, the clipboard). Requests come as {m, p}; a handler's throw becomes {e:{message,kind}}.
import { existsSync, readdirSync, realpathSync, statSync, openSync, readSync, closeSync } from "node:fs";
import { homedir } from "node:os";
import { extname, isAbsolute, join, resolve, sep } from "node:path";
import { AgentManager, checkBotText } from "./agents.ts";
import { dispatchOptions } from "./bot.ts";
import { installedClis } from "./installed.ts";
import { conversationMarkdown } from "./markdown.ts";
import { listModels } from "./models.ts";
import { ownersOf } from "./arch.ts";
import { Pages } from "./pages.ts";
import { listening, webPorts } from "./ports.ts";
import { filePage, listFiles, readProjectFile } from "./projectfiles.ts";
import { hasGit } from "./worktrees.ts";
import { EFFORTS, harnessNames, isHarness, MODES, ownModes, piCommandsFile } from "./providers.ts";
import { searchArchived } from "./sessions.ts";
import { slashCommands } from "./slash.ts";
import { adeHome } from "./state.ts";
import { SendOnce } from "./once.ts";
import { Uploads } from "./uploads.ts";

export type Via = "app" | "cli" | "remote";
export interface CallCtx { via: Via; device?: string }
export type Handler = (p: any, c: CallCtx) => unknown | Promise<unknown>;

/** Methods after which a worktree's cached status is stale. */
export const CHANGES_GIT = new Set(["git.commit", "git.push", "git.discard", "turns.restore", "worktrees.merge", "worktrees.setup", "worktrees.remove", "worktrees.pullRequest", "agents.create", "archive.restore", "agents.archive"]);

/** A page of chat.output is at most this many characters, so a frame stays under 8 MiB. */
export const OUTPUT_PAGE_MAX = 1_000_000;
/** A page of images.get is at most this many raw bytes. */
export const IMAGE_PAGE_MAX = 4 << 20;
/** fs.listDirs lists at most this many folders. */
export const LIST_DIRS_MAX = 500;

const err = (message: string, kind: string) => Object.assign(new Error(message), { kind });

export function expandHome(p: string): string {
  return p === "~" || p.startsWith("~/") ? join(homedir(), p.slice(1)) : p;
}

const real = (p: string) => {
  try {
    return realpathSync(p);
  } catch {
    return null;
  }
};

/** Whether `path` is `root` or inside it (both already real paths). */
export const within = (path: string, root: string) => path === root || path.startsWith(root.endsWith(sep) ? root : root + sep);

const archKind = (k: unknown) => {
  if (k === "create" || k === "convert" || k === "update" || k === "tidy") return k;
  throw err("Ask for create, convert, update or tidy.", "bad_request");
};
/** A workspace's folder, as the app names it. */
const folder = (p: unknown): string => {
  const at = expandHome(typeof p === "string" ? p : "");
  if (!isAbsolute(at)) throw err("Say which folder.", "bad_request");
  if (!existsSync(at)) throw err(`There is no folder ${at} any more.`, "not_found");
  return at;
};

const strings = (x: unknown) => (Array.isArray(x) ? x.filter((v): v is string => typeof v === "string") : []);

/** Every method that works on any OS: main.ts's table minus the Mac-only ones, plus fs.listDirs,
 * images.get, chat.markdown, agents.putChunk, and paged chat.output. */
export function portableHandlers(mgr: AgentManager, o: { dispatcher(p: any, c: CallCtx): string | undefined }): Record<string, Handler> {
  const uploads = new Uploads();
  const sends = new SendOnce();
  const pages = new Pages();
  /** The user did something (not the bot's \`ade\`): Shepherd's dream waits until they're away. */
  const user = (c: CallCtx) => {
    if (c?.via !== "cli") mgr.noteUserActivity?.();
  };
  /** The user wrote to an agent (or answered it): one in a swarm takes that as theirs, not the board's. */
  const wrote = (c: CallCtx, id: unknown) => {
    user(c);
    if (c?.via !== "cli") mgr.swarms?.userSpoke(String(id));
  };
  return {
    "agents.list": () => mgr.list(),
    "agents.create": (p, c) => (user(c), mgr.create(p)),
    // The user's message to Shepherd's General thread takes the other threads' latest with it.
    // (A CLI's own command, like /compact, says nothing to a swarm.)
    "agents.send": (p, c) => (/^\s*\/(?!(?:tmp|usr|etc|var|opt|home|bin|dev|private)\b)[\w:-]+(?:\s|$)/.test(String(p.text ?? "")) ? user(c) : wrote(c, p.id), sends.run(String(p.id), p.mid, () => (c.via === "app" ? mgr.sendFed(String(p.id), String(p.text ?? ""), strings(p.images)) : mgr.send(p.id, p.text, strings(p.images))))),
    "agents.keys": (p, c) => (user(c), mgr.keys(p.id, p.keys, p.option, typeof p.text === "string" && p.text.trim() ? p.text : undefined, typeof p.question === "string" ? p.question : undefined, typeof p.ask === "string" ? p.ask : undefined)),
    "agents.cycleMode": (p) => mgr.cycleMode(String(p.id)),
    "agents.setMode": (p) => mgr.setMode(String(p.id), String(p.mode)),
    // Effort (Claude Code's /effort), /goal, and Codex's Plan mode: typed into the CLI as a message is.
    "agents.setEffort": (p) => mgr.setEffort(String(p.id), String(p.effort ?? "")),
    "agents.goal": (p) => mgr.goal(String(p.id), String(p.action ?? ""), p.text),
    "agents.setPlan": (p) => mgr.setPlan(String(p.id), !!p.on),
    // Codex's /stop: its background terminals end (after the turn, while it works).
    "agents.stopShells": (p) => mgr.stopShells(String(p.id)),
    "agents.rewind": (p) => mgr.rewind(String(p.id), String(p.item)),
    "agents.interrupt": (p) => mgr.interrupt(p.id),
    "agents.stop": (p) => mgr.stop(p.id),
    "agents.resume": (p) => mgr.resume(p.id),
    "agents.archive": (p) => mgr.archive(p.id),
    "agents.discard": (p) => mgr.discardBlank(String(p.id)),
    "agents.rename": (p) => mgr.rename(p.id, p.title),
    "agents.seen": (p) => mgr.markSeen(p.id),
    "agents.rest": (p) => mgr.markRested(String(p.id), Number(p.turn)),
    "files.list": (p) => listFiles(mgr.cwdOf(String(p.id)), p ?? {}),
    "web.ports": async (p) => webPorts(await listening(), mgr.cwdOf(String(p.id))),
    "web.page": (p) => pages.page(mgr.cwdOf(String(p.id)), String(p.path ?? "")),
    "arch.get": (p) => mgr.archView(String(p.id), p),
    "arch.request": (p) => mgr.archRequest(String(p.id), archKind(p.kind)),
    // The same by a workspace's folder, for the page that belongs to no agent.
    "arch.folder": (p) => mgr.archFolder(folder(p.cwd), p),
    "arch.ask": (p) => mgr.archAsk(folder(p.cwd), archKind(p.kind)),
    "arch.owners": (p) => ownersOf(mgr.cwdOf(String(p.id)), strings(p.paths)),
    "files.read": (p) => readProjectFile(mgr.cwdOf(String(p.id)), String(p.path ?? "")),
    "files.page": (p) => filePage(mgr.cwdOf(String(p.id)), String(p.path ?? ""), p.offset, p.limit, p.have),
    // Swarms: teams of agents on one task, with a board the app shows (swarm.ts).
    "swarms.list": () => mgr.swarms.views(),
    "swarm.start": (p, c) => (user(c), sends.run("swarm.start", p.mid, () => mgr.startSwarm(p), (r) => mgr.has(r.agent.id))),
    "swarm.board": (p) => mgr.swarms.board(String(p.id), Number(p.since) || 0),
    "swarm.post": (p, c) => (user(c), mgr.swarms.userPost(String(p.id), String(p.text ?? ""), typeof p.ask === "number" ? p.ask : undefined, p.mid)),
    "swarm.dismiss": (p) => mgr.swarms.dismiss(String(p.id), Number(p.ask) || undefined),
    "swarm.pause": (p) => mgr.swarms.pause(String(p.id)),
    "swarm.resume": (p) => mgr.swarms.resume(String(p.id)),
    "swarm.end": (p) => mgr.swarms.stop(String(p.id)),
    "swarm.remove": (p) => mgr.swarms.remove(mgr.swarms.need(String(p.id)), String(p.name)),
    "agents.search": (p) => mgr.search(String(p.q ?? "")),
    "cli.search": (p) => mgr.searchSaid(p ?? {}),
    "agents.queue": (p, c) => (/^\s*\/explore\b/.test(String(p.text ?? "")) && mgr.exploring?.(String(p.id), String(p.text)) ? mgr.send(String(p.id), String(p.text)).then(() => ({ already: true })) : (wrote(c, p.id), sends.run(String(p.id), p.mid, () => mgr.queueMessage(String(p.id), String(p.text ?? ""), strings(p.images), { feed: c.via === "app" })))),
    "agents.unqueue": (p) => mgr.unqueue(String(p.id), String(p.key)),
    "agents.sendQueued": (p, c) => (user(c), mgr.sendQueuedNow(String(p.id), String(p.key))),
    "agents.pin": (p) => mgr.pin(String(p.id), !!p.pinned),
    "agents.resumeAt": (p) => mgr.resumeAt(String(p.id), p.at == null ? null : Number(p.at), p.text == null ? undefined : String(p.text)),
    "agents.unread": (p) => mgr.markUnread(String(p.id)),
    "agents.put": (p) => mgr.putFile(p.id, p.name, p.data),
    // A file a chunk at a time: how attachments reach an agent on another machine.
    "agents.putChunk": (p) => {
      mgr.cwdOf(String(p.id)); // not_found for an unknown agent
      return uploads.put(String(p.id), p);
    },
    // The same for the first message's files, before there is an agent: staged as files.stage does.
    "files.stageChunk": (p) => {
      if (Number(p.seq) === 0) mgr.sweepStaged?.();
      return uploads.put("new", p);
    },
    "agents.screen": (p) => mgr.readScreen(p.id),
    "chat.open": (p) => mgr.openChat(p.id),
    "chat.page": (p) => mgr.chatPage(String(p.id), p.limit == null ? undefined : Number(p.limit), p.item == null ? undefined : String(p.item), p.before == null ? undefined : String(p.before), p.room == null ? undefined : Number(p.room)),
    "chat.around": (p) => mgr.chatAround(String(p.id), String(p.item)),
    "chat.users": (p) => mgr.chatUsers(String(p.id)),
    "chat.later": (p) => mgr.chatLater(String(p.id), String(p.after)),
    "chat.close": (p) => mgr.closeChat(p.id),
    // Paged with {offset, limit}: a long output crosses the tunnel in pages the hub puts together.
    "chat.output": (p, c) => {
      const { text, kept } = mgr.toolOutput(p.id, p.item);
      const paged = p.offset != null || p.limit != null || c.via === "remote";
      if (!paged) return { text, kept, total: text.length };
      const offset = Math.max(0, Math.floor(Number(p.offset) || 0));
      const want = p.limit == null ? OUTPUT_PAGE_MAX : Math.floor(Number(p.limit) || 0);
      const limit = Math.max(1, Math.min(OUTPUT_PAGE_MAX, want));
      return { text: text.slice(offset, offset + limit), kept, total: text.length };
    },
    // The conversation as Markdown, for a copy made on the Mac (its clipboard, not this machine's).
    "chat.markdown": (p) => {
      const id = String(p.id);
      const items = mgr.chatAll(id);
      const v = mgr.list().find((a) => a.id === id)!;
      const markdown = conversationMarkdown(v.title, v.providerLabel, items);
      return { markdown, chars: markdown.length };
    },
    "chat.subagent": (p) => mgr.openSubagent(String(p.id), String(p.ref), p.limit == null ? undefined : Number(p.limit)),
    "chat.subagent.page": (p) => mgr.subagentPage(String(p.key), p.before == null ? undefined : String(p.before), p.limit == null ? undefined : Number(p.limit)),
    "chat.subagent.close": (p) => mgr.closeSubagent(String(p.key)),
    "term.attach": (p) => mgr.attach(p.id, p.cols, p.rows),
    "term.input": (p, c) => (user(c), mgr.termInput(p.stream, p.data)),
    "term.resize": (p) => mgr.termResize(p.stream, p.cols, p.rows),
    "term.focus": (p) => mgr.termFocus(p.stream, p.focused),
    "term.detach": (p) => mgr.detach(p.stream),
    "projects.list": () => mgr.projects(),
    "projects.recent": () => mgr.recentFolders(),
    "projects.promote": (p) => mgr.promoteScratch(String(p?.path ?? "")),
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
    "changes.diff": async (p) => {
      const r = await (p.scope === "turn" ? mgr.turnDiff(String(p.id), p.turn ? Number(p.turn) : undefined) : mgr.changes(String(p.id), p.scope === "branch" ? "branch" : "uncommitted"));
      // No repository because there is no git: the pane says that instead.
      return r && r.diff === null && !(await hasGit()) ? { ...r, noGit: true } : r;
    },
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
    "sessions.resume": (p) => mgr.resumeSession({ sessionId: String(p?.sessionId ?? ""), provider: p?.provider ? String(p.provider) : undefined, cwd: p?.cwd ? String(p.cwd) : undefined }),
    "sessions.import": (p) => mgr.importSession({ provider: String(p.provider), sessionId: String(p.sessionId), cwd: String(p.cwd) }),
    "agents.fork": (p) => mgr.fork(String(p.id)),
    "fs.isDir": (p) => {
      const path = expandHome(String(p.path ?? ""));
      return { path, ok: !!path && existsSync(path) && statSync(path).isDirectory() };
    },
    // New Workspace's folder browser for another machine: any folder its account can read (the
    // same account a paired Mac's terminals already run as).
    "fs.listDirs": (p) => listDirs(String(p?.path ?? "~"), !!p?.all),
    // An image or attachment a chat row names, a page at a time; only what ADE itself wrote.
    "images.get": (p) => imagePage(String(p?.path ?? ""), p?.offset, p?.limit, () => mgr.imagesInUse()),
    // What "/" offers in an agent's composer: the CLI's built-ins, skills and custom commands.
    "agents.commands": (p) => {
      const a = mgr.list().find((x) => x.id === p.id);
      const own = a?.thread?.kind === "project" ? [{ name: "explore", description: "Get to know this project anew: its code, its documents, and what was agreed", kind: "builtin" as const }] : [];
      return a ? [...own, ...slashCommands(a.provider, a.cwd, undefined, mgr.usedCommands(a.provider), a.provider === "pi" ? piCommandsFile(a.id) : undefined).filter((c) => !own.length || c.name !== "explore")] : [];
    },
    // The personal bot, and what its `ade` command calls (see bot.ts and cli.ts).
    "bot.overview": () => mgr.overview(),
    "agents.inspect": (p) => mgr.inspect(String(p.id), Number(p.items) || 20, p.full === true),
    "agents.answer": (p) => mgr.answer(String(p.id), Number(p.option), typeof p.question === "string" ? p.question : undefined),
    "cli.dispatch": async (p, c) => {
      // The bot runs `ade` without asking, so `ade` must not be a way to a shell: workers are
      // coding agents with their own permission prompts, never a plain terminal.
      // Through the hub, the profile is applied already; a direct call (tests) gets it here.
      // From the Mac's hub (on another machine): its profile is applied already and the user's
      // effort comes as profileEffort, which applying this machine's profiles would drop.
      const macEffort = c.via === "remote" && typeof p.profileEffort === "string" && p.profileEffort ? p.profileEffort : undefined;
      if (!p.profile && typeof mgr.applyWorkerProfile === "function") p = mgr.applyWorkerProfile(p);
      const provider = String(p.provider ?? "claude");
      if (!isHarness(provider)) throw new Error(`The bot can start ${harnessNames()}, not “${provider}”.`);
      checkBotText(String(p.task ?? ""));
      // No project: a new folder of its own, and the thread that asked keeps it.
      const scratch = p.scratch === true;
      const cwd = scratch ? "" : expandHome(String(p.repo ?? ""));
      if (!scratch && !cwd.startsWith("/")) throw new Error(`--repo must be an absolute path (got “${p.repo}”).`);
      // Its project's thread is made if needed, and the worker's news goes there. Only for the
      // bot on this Mac: a machine that runs a dispatch for the Mac's bot has no threads.
      const project = c.via === "cli" && !scratch ? (p.read && typeof p.project === "string" ? p.project : await mgr.dispatchThread(cwd)) : undefined;
      // The effort is the user's: looked up from their profile here, whatever the request says.
      // On another machine, the Mac's hub sends the user's as profileEffort (its profiles are the Mac's).
      const level =
        macEffort ??
        (typeof p.profileEffort === "string" && p.profileEffort
          ? p.profileEffort
          : typeof mgr.workerProfiles === "function"
            ? mgr.workerProfiles().find((x) => x.id === p.profile && x.provider === provider)?.effort
            : undefined);
      // Pi's level is its thinking level (its mode), one of the levels Pi offers.
      const piLevel = provider === "pi" && level && MODES.pi?.options.some((m) => m.id === level) ? level : undefined;
      // (A survey reads what the user told agents on this machine too.)
      // (Started by a Mac's Shepherd in a project whose leader is here: what was agreed is in the notes here.)
      if (c.via === "remote" && mgr.leads && !scratch && !String(p.task ?? "").includes("<project-instructions")) p = { ...p, task: mgr.withProjectRules({ repo: cwd, task: p.task }).task };
      if (p.read === "survey" && typeof mgr.withSaid === "function") p = { ...p, task: await mgr.withSaid(String(p.task ?? ""), cwd) };
      const a = await mgr.create(dispatchOptions(p, cwd, o.dispatcher(p, c), project, provider === "pi" ? undefined : level, piLevel));
      if (c.via === "cli") mgr.noteAskWorker?.(o.dispatcher(p, c), a.id);
      return { id: a.id, title: a.title, folder: a.cwd, worktree: a.worktree ? { branch: a.worktree.branch } : undefined, state: a.state, profile: p.profile, harness: provider, model: a.model, ...(p.read ? { read: true } : {}) };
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
    "providers.modes": () => {
      // `own`: what the CLI starts in when no mode is asked for.
      const own = ownModes();
      return Object.fromEntries(Object.entries(MODES).map(([k, v]) => [k, { label: v!.label, options: v!.options.filter((o) => !o.hidden).map(({ id, label }) => ({ id, label })), own: own[k as keyof typeof own] }]));
    },
  };
}

/** The folders in `path` (`~` allowed), as its account sees them. */
export function listDirs(path: string, all = false): { path: string; dirs: string[]; truncated: boolean } {
  const at = real(resolve(expandHome(path || "~")));
  if (!at || !statSync(at).isDirectory()) throw err("That isn't a folder.", "not_found");
  const dirs: string[] = [];
  let truncated = false;
  let names;
  try {
    names = readdirSync(at, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  } catch {
    throw err(`Can't read ${at}.`, "forbidden");
  }
  for (const d of names) {
    if (!all && d.name.startsWith(".")) continue;
    let dir = d.isDirectory();
    // A link to a folder counts.
    if (d.isSymbolicLink()) {
      const t = real(join(at, d.name));
      dir = !!t && statSync(t).isDirectory();
    }
    if (!dir) continue;
    if (dirs.length >= LIST_DIRS_MAX) {
      truncated = true;
      break;
    }
    dirs.push(d.name);
  }
  return { path: at, dirs, truncated };
}

/** The image files a chat may show from outside Shepherd's own folders. */
const IMAGE_FILE = /\.(png|jpe?g|gif|webp|heic|heif|bmp|tiff?)$/i;

/** A page of an image, as base64: a file under $ADE_HOME/images or $ADE_HOME/files, or an image a
 * chat here shows (`shown`: a screenshot the user dropped in from their own folders). */
export function imagePage(path: string, offset?: unknown, limit?: unknown, shown?: () => ReadonlySet<string>): { data: string; total: number; ext: string } {
  const at = path.startsWith("/") ? real(path) : null;
  const home = real(adeHome());
  const roots = home ? [join(home, "images"), join(home, "files")].map(real).filter((r): r is string => !!r) : [];
  const kept = !!at && roots.some((r) => within(at, r) && at !== r);
  // (Both names: a link called .png doesn't make its target an image.)
  if (!at || (!kept && !(IMAGE_FILE.test(path) && IMAGE_FILE.test(at) && shown?.().has(path)))) throw err("Only images in Shepherd's chats can be fetched.", "forbidden");
  const st = statSync(at);
  if (!st.isFile()) throw err("That isn't a file.", "not_found");
  const from = Math.max(0, Math.floor(Number(offset) || 0));
  const want = limit == null ? IMAGE_PAGE_MAX : Math.floor(Number(limit) || 0);
  const n = Math.max(0, Math.min(IMAGE_PAGE_MAX, want, st.size - from));
  const buf = Buffer.alloc(n);
  if (n) {
    const fd = openSync(at, "r");
    try {
      readSync(fd, buf, 0, n, from);
    } finally {
      closeSync(fd);
    }
  }
  return { data: buf.toString("base64"), total: st.size, ext: extname(at).slice(1).toLowerCase() };
}
