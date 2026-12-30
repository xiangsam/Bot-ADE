// The Mac-only methods: pickers, Finder, Open In, the clipboard, prefs, routines and the bot.
// The hub never forwards them to another machine (FINAL §7.3: L and X), and Finder and Open In
// check what they're given here, in the core (C1): an agent's own files, a worktree, or
// Shepherd's own folder, and never a URL or something that runs when opened.
import { keepView, lastView } from "./archkept.ts";
import { execFile } from "node:child_process";
import { installHc } from "./hcinstall.ts";
import { existsSync, readdirSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { extname, join } from "node:path";
import type { AgentManager } from "./agents.ts";
import { within, type Handler } from "./handlers.ts";
import { pruneImages } from "./images.ts";
import { filePath } from "./projectfiles.ts";
import { adeHome } from "./state.ts";
import type { Updater } from "./update.ts";
import { Translator, type TranslatePrefs } from "./translate.ts";

type Exec = (bin: string, args: string[]) => Promise<void>;
const run: Exec = (bin, args) => new Promise((res) => execFile(bin, args, () => res()));

const err = (message: string, kind: string) => Object.assign(new Error(message), { kind });
const str = (x: unknown): x is string => typeof x === "string" && x.length > 0;
const real = (p: string) => {
  try {
    return realpathSync(p);
  } catch {
    return null;
  }
};

/** Opened without a chosen app, these run something (or open a link): Finder and Open In refuse them. */
const PICTURE = /\.(png|jpe?g|gif|webp|hei[cf]|bmp|tiff?|pdf)$/i;
const RUNS = new Set([".app", ".command", ".tool", ".terminal", ".term", ".workflow", ".scpt", ".scptd", ".pkg", ".mpkg", ".webloc", ".inetloc", ".fileloc"]);

type SinkMgr = Pick<AgentManager, "list" | "imagesInUse"> & { state: { state: { worktrees?: { id: string; path: string }[] } } };

/** What fs.reveal / fs.openIn may touch: {worktree} its folder (or a file in it); {id} that
 * agent's folder, its worktree, or an image its chat shows; neither: inside Shepherd's folder.
 * Returns the real path. */
export function sinkPath(mgr: SinkMgr, p: any, o: { open: boolean }): string {
  const path = p?.path == null ? undefined : String(p.path);
  if (path !== undefined && (path.includes("://") || !path.startsWith("/"))) throw err("Only a full path to a file can be opened.", "forbidden");
  let roots: string[];
  let fallback: string | undefined;
  let images = new Set<string>();
  if (str(p?.worktree)) {
    const w = mgr.state.state.worktrees?.find((x) => x.id === p.worktree);
    if (!w) throw err("That worktree is gone.", "not_found");
    roots = [w.path];
    fallback = w.path;
  } else if (str(p?.id)) {
    const a = mgr.list().find((x) => x.id === p.id);
    if (!a) throw err(`No agent ${p.id}.`, "not_found");
    roots = [a.cwd, ...(a.worktree?.path ? [a.worktree.path] : [])];
    fallback = a.cwd;
    images = mgr.imagesInUse();
  } else {
    roots = [adeHome()];
  }
  const want = path ?? fallback;
  if (!want) throw err("Say which file.", "bad_request");
  const at = real(want);
  if (!at) throw err(`Not found: ${want}`, "not_found");
  const inside = roots.map(real).some((r) => !!r && within(at, r));
  const image = path !== undefined && (images.has(path) || [...images].some((i) => real(i) === at));
  // (A picture or a PDF, by both its names, runs nothing: opened from wherever the account can read it.)
  const harmless = o.open && str(p?.id) && !str(p?.app) && PICTURE.test(want) && PICTURE.test(at);
  if (!inside && !image && !harmless) throw err("That file isn't this agent's to open.", "forbidden");
  // Paired machines' keys, and the copies of their images (named by what a machine sent): those
  // images are shown in the chat, never handed to Finder or `open` (C1).
  const remote = real(join(adeHome(), "remote"));
  if (remote && within(at, remote)) throw err("Images from another machine are shown here only.", "forbidden");
  if (o.open && !str(p?.app)) {
    const st = statSync(at);
    if (st.isDirectory()) throw err("A folder opens in an app: choose one.", "forbidden");
    // `open` runs an executable without an extension in Terminal (one with an extension goes to
    // that type's app, as a script to edit).
    const ext = extname(at).toLowerCase();
    if (RUNS.has(ext) || (!ext && st.mode & 0o111)) throw err("That kind of file runs something when it's opened; Shepherd won't open it.", "forbidden");
  }
  return at;
}

/** `open -a` takes an app's name (one fs.apps lists), never a path. */
const appName = (a: unknown) => {
  const s = String(a);
  if (!/^[^/\0\n]{1,80}$/.test(s)) throw err("That isn't an app's name.", "forbidden");
  return s;
};

export function macHandlers(mgr: AgentManager, o: { version: string; logDir: string; exec?: Exec; updater?: Updater; atEnd?: (f: () => void) => void }): Record<string, Handler> {
  const exec = o.exec ?? run;
  const translator = new Translator(() => (mgr.state.state.prefs.translate ?? {}) as TranslatePrefs);
  o.atEnd?.(() => translator.close());
  return {
    hello: () => ({ version: o.version, connected: mgr.connected, hc: mgr.hc?.version, hcProblem: mgr.hcProblem, home: homedir(), logs: o.logDir }),
    // This Mac's herdr-core, missing or too old: install the version Shepherd needs (herdr-core's
    // own installer, given that version), then connect to it at once.
    "hc.install": async () => {
      const r = await installHc();
      mgr.retryHc();
      return r;
    },
    "chat.copy": (p) => mgr.copyChat(String(p.id)),
    "routines.list": () => mgr.routines(),
    "routines.save": (p) => mgr.saveRoutine(p ?? {}),
    "routines.remove": (p) => mgr.removeRoutine(String(p.id)),
    "routines.run": (p) => mgr.runRoutine(String(p.id)),
    "cli.routine": (p) => mgr.routineCommand(p ?? {}),
    // What Shepherd was told to remember, and taking it back; what came of each day.
    "cli.memory": (p) => mgr.memoryCommand(p ?? {}),
    "cli.look": (p) => mgr.look({ ...p, caller: mgr.agentOfTerminal(p?.caller) }),
    "memory.changes": () => mgr.memoryChanges(),
    "memory.undo": (p) => mgr.undoMemory(String(p?.id ?? "")),
    "today.get": () => mgr.days(),
    // The architecture page as it was last shown, wherever the project is: seen at once, then read anew.
    "arch.last": (p) => lastView(String(p?.ws ?? "")),
    "arch.keep": (p) => keepView(String(p?.ws ?? ""), p?.view).then(() => null),
    "cli.today": (p) => mgr.dayFor(p ?? {}),
    // Shepherd's nightly dream: its switch and time, and Dream Now.
    "dream.get": () => mgr.dream(),
    "dream.set": (p) => mgr.setDream(p ?? {}),
    "dream.run": (p) => mgr.dreamNow(p?.project),
    // `ade swarm …`, from a member's terminal.
    "cli.swarm": (p) => mgr.swarmCommand(p),
    "fs.chooseFolder": (p) => chooseFolder(p?.prompt),
    "fs.chooseFiles": (p) => chooseFiles(p?.prompt),
    // The start page's pasted files, kept until the agent they go to starts (agents.create images).
    "files.stage": (p) => mgr.stageFile(p.name, p.data),
    "fs.reveal": async (p) => {
      await exec("/usr/bin/open", ["-R", sinkPath(mgr, p, { open: false })]);
      return null;
    },
    "fs.openIn": async (p) => {
      const at = sinkPath(mgr, p, { open: true });
      await exec("/usr/bin/open", p.app ? ["-a", appName(p.app), at] : [at]);
      return null;
    },
    // Known editors and terminals that are installed, in the order they're offered.
    "fs.apps": () => {
      const roots = ["/Applications", join(homedir(), "Applications"), "/System/Applications/Utilities"];
      const has = (n: string) => roots.some((r) => existsSync(join(r, `${n}.app`)));
      const editors = ["Visual Studio Code", "Cursor", "Zed", "Windsurf", "Xcode", "Sublime Text"].filter(has);
      const terminals = ["Terminal", "iTerm", "Ghostty", "Warp", "WezTerm", "kitty", "Alacritty"].filter(has);
      return { editors, terminals };
    },
    // Settings ▸ Appearance: the monospaced fonts installed here, of those a terminal is set in.
    "fs.fonts": () => monoFonts(),
    "fs.openAt": async (p) => {
      // Any file, opened as text in an editor: never run.
      const path = await filePath(mgr.cwdOf(String(p.id)), String(p.path ?? ""));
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
    // Settings ▸ General ▸ Updates: the newest release, downloaded and checked, then put in place
    // of this app once it quits (update.ts).
    "update.status": () => o.updater?.state ?? null,
    "update.check": () => (o.updater ? o.updater.check() : null),
    "update.download": () => {
      if (!o.updater) throw new Error("Updates aren't available here.");
      return o.updater.download();
    },
    "update.apply": () => {
      if (!o.updater) throw new Error("Updates aren't available here.");
      return o.updater.apply();
    },
    // Translation of what the chats say (translate.ts), wherever the agent works.
    "translate.text": (p) => translator.text({ text: String(p?.text ?? ""), to: String(p?.to ?? ""), sent: p?.sent === true, auto: p?.auto === true }),
    "translate.sent": (p) => translator.sent(p ?? {}),
    "translate.state": () => translator.state(),
    "translate.setKey": (p) => translator.setKey(String(p?.engine ?? ""), String(p?.key ?? "")),
    "translate.models": () => translator.models(),
    "prefs.get": () => mgr.state.state.prefs,
    "prefs.set": (p) => {
      Object.assign(mgr.state.state.prefs, p);
      mgr.state.save();
      return mgr.state.state.prefs;
    },
    // The personal bot, and what its `ade` command calls (see bot.ts and cli.ts).
    "bot.ensure": () => mgr.ensureBot(),
    // Shepherd's threads: the app's list and New Thread, and the bot's `ade threads` / `ade thread`.
    "threads.list": () => mgr.threads(),
    // The Inbox's replies that ask the user to decide: which are read (app and phones alike).
    "inbox.decisions": () => mgr.decisions(),
    "cli.decisions": () => mgr.openDecisions(),
    "cli.profiles": () => mgr.workerProfiles(),
    // Handing an agent over to Shepherd (one on another machine with its view from the app).
    "agents.managed": () => mgr.managedState(),
    "agents.handOver": (p) => mgr.handOver(String(p?.id ?? ""), p?.view && typeof p.view === "object" ? p.view : undefined),
    "agents.release": (p) => mgr.release(String(p?.id ?? "")),
    "cli.decisionsRead": (p) => mgr.markDecisionsRead(String(p?.which ?? "")),
    "inbox.markDecision": (p) => mgr.markDecision(String(p?.key ?? ""), p?.read !== false),
    "threads.create": (p) => mgr.createThread({ title: p?.title == null ? undefined : String(p.title), project: p?.project == null ? undefined : String(p.project), ...(p?.mode ? { mode: String(p.mode) } : {}), ...(p?.model ? { model: String(p.model) } : {}), ...(p?.effort ? { effort: String(p.effort) } : {}) }),
    "threads.stopAsk": (p) => mgr.stopAsk(String(p?.id ?? "")),
    "threads.archive": (p) => mgr.archiveThread(String(p.id)),
    // What the user wrote for every worker in a project; Shepherd only reads and suggests.
    "projects.rules": () => mgr.projectRules(),
    "projects.setRules": (p) => mgr.setProjectRules(p?.project, p?.text),
    "projects.answerRule": (p) => mgr.answerRule(p?.project, String(p?.id ?? ""), p?.add === true, p?.note === true),
    "projects.notes": (p) => mgr.projectNotes(p?.project),
    "cli.rules": (p) => mgr.readRules(p.project),
    "cli.suggestRule": (p) => mgr.suggestRule(p.project, p.text),
    "cli.threads": () => [...mgr.threads(), ...mgr.farThreads()],
    "cli.threadRead": (p) => mgr.readAny(String(p.thread ?? ""), Number(p.items) || 10, p.full === true),
    "cli.threadSend": (p) => mgr.routeToThread(String(p.thread ?? ""), String(p.note ?? ""), mgr.agentOfTerminal(p.caller)),
    "cli.threadAsk": (p) => mgr.askThread(String(p.thread ?? ""), String(p.question ?? ""), mgr.agentOfTerminal(p.caller)),
    "cli.threadRoute": (p) => mgr.routeToProject(String(p.project ?? ""), String(p.note ?? ""), mgr.agentOfTerminal(p.caller)),
  };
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

/** Monospaced families a terminal is often set in, and how their files' names start. */
const MONO_FONTS: [family: string, file: string][] = [
  ["Menlo", "menlo"],
  ["Monaco", "monaco"],
  ["Courier New", "couriernew"],
  ["JetBrains Mono", "jetbrainsmono"],
  ["Fira Code", "firacode"],
  ["Fira Mono", "firamono"],
  ["Cascadia Code", "cascadiacode"],
  ["Cascadia Mono", "cascadiamono"],
  ["Source Code Pro", "sourcecodepro"],
  ["IBM Plex Mono", "ibmplexmono"],
  ["Hack", "hack-"],
  ["Iosevka", "iosevka"],
  ["Maple Mono", "maplemono"],
  ["Sarasa Mono SC", "sarasamonosc"],
  ["Sarasa Fixed SC", "sarasafixedsc"],
  ["Victor Mono", "victormono"],
  ["Inconsolata", "inconsolata"],
  ["Ubuntu Mono", "ubuntumono"],
  ["MesloLGS NF", "meslolgsnf"],
  ["Geist Mono", "geistmono"],
  ["Berkeley Mono", "berkeleymono"],
];

/** Which of MONO_FONTS are installed (by their files in the font folders), in that order. */
export function monoFonts(dirs = ["/System/Library/Fonts", "/System/Library/Fonts/Supplemental", "/Library/Fonts", join(homedir(), "Library/Fonts")]): string[] {
  const names: string[] = [];
  for (const d of dirs) {
    try {
      for (const n of readdirSync(d)) names.push(n.toLowerCase().replace(/[ _]/g, ""));
    } catch {}
  }
  return MONO_FONTS.filter(([, f]) => names.some((n) => n.startsWith(f))).map(([family]) => family);
}
