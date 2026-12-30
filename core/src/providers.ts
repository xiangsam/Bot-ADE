// Harness definitions: how to start/resume each CLI and where its transcript lives.
import { resolveHcBinary } from "./hc.ts";
import { ClaudeProjector, claudeTranscriptPath } from "./claude.ts";
import { CodexProjector, codexRolloutPath, discoverCodexRollout } from "./codex.ts";
import { PiProjector, piSessionPath } from "./pi.ts";
import { AgyProjector, agySettings, agyTranscriptPath } from "./agy.ts";
import type { ChatItem, ProjectionUpdate, Usage } from "./chat.ts";
import type { Todos } from "./todos.ts";
import { join } from "node:path";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { adeHome } from "./state.ts";

/** Where a CLI's SessionStart hook reports the session it switched to (start, resume, /clear, compact). */
export function sessionHookFile(adeId: string): string {
  return join(adeHome(), "sessions", `${adeId}.json`);
}

/** Pi: the commands it has loaded, as ADE's extension lists them beside the hook file. */
export function piCommandsFile(adeId: string): string {
  return join(adeHome(), "sessions", `${adeId}.commands.json`);
}

/** Codex: one empty file per thread that finished a turn, named by thread id (ext/ade-codex-notify.sh). */
export function codexNotifyDir(adeId: string): string {
  return join(adeHome(), "sessions", `${adeId}.codex`);
}

const shq = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

/** Pi: ADE's extension reports the session to the same hook file (ext/ade-pi-session.ts). */
const PI_EXTENSION = decodeURIComponent(new URL("../ext/ade-pi-session.ts", import.meta.url).pathname);
/** Pi: sub-agents and background shells, as herdr-core terminals (ext/ade-pi-tools.ts). */
const PI_TOOLS = decodeURIComponent(new URL("../ext/ade-pi-tools.ts", import.meta.url).pathname);
function piArgs(adeId: string, args: string[]): string[] {
  return ["env", `ADE_SESSION_HOOK=${sessionHookFile(adeId)}`, `ADE_HC=${resolveHcBinary()}`, "pi", "-e", PI_EXTENSION, "-e", PI_TOOLS, ...args];
}

/** Claude Code: a per-launch settings layer whose SessionStart hook records the session. */
function claudeHookArgs(adeId: string): string[] {
  const file = sessionHookFile(adeId);
  // Written whole, then renamed, so a reader never sees half a file.
  const command = `mkdir -p ${shq(join(adeHome(), "sessions"))} && cat > ${shq(file + ".tmp")} && mv -f ${shq(file + ".tmp")} ${shq(file)}`;
  return ["--settings", JSON.stringify({ hooks: { SessionStart: [{ hooks: [{ type: "command", command, timeout: 5 }] }] } })];
}

/**
 * Codex: a per-launch `notify` override that records each turn's thread id, then runs the
 * user's own notify command with the same payload. The user's config file is only read.
 * Returns no args when their notify can't be read faithfully, so it is never dropped.
 */
const CODEX_NOTIFY = decodeURIComponent(new URL("../ext/ade-codex-notify.sh", import.meta.url).pathname);
export function codexUserNotify(configText: string): string[] | null {
  const [top = "", ...tables] = configText.split(/^\s*\[/m);
  // A profile can set its own notify; leave that to Codex rather than override it unseen.
  if (tables.some((t) => /^profiles\./.test(t) && /^\s*notify\s*=/m.test(t))) return null;
  const m = top.match(/^\s*notify\s*=\s*(\[[\s\S]*?\])\s*(#.*)?$/m);
  if (!m) return [];
  try {
    const v = JSON.parse(m[1]!);
    return Array.isArray(v) && v.every((x) => typeof x === "string") ? v : null;
  } catch {
    return null;
  }
}
function codexNotifyArgs(adeId: string): string[] {
  let text = "";
  try {
    text = readFileSync(join(process.env.CODEX_HOME || join(homedir(), ".codex"), "config.toml"), "utf8");
  } catch {}
  const user = codexUserNotify(text);
  if (!user) return [];
  return ["-c", `notify=${JSON.stringify([CODEX_NOTIFY, codexNotifyDir(adeId), ...user])}`];
}

/** Antigravity: a per-launch settings layer whose status line reports the session to the hook file. */
function agyArgs(adeId: string): string[] {
  return ["agy", "--settings", JSON.stringify(agySettings(sessionHookFile(adeId)))];
}

export type ProviderId = "claude" | "codex" | "pi" | "agy" | "shell";
/** The CLIs that are agents (a terminal isn't): who can be a worker, coordinate a swarm, and so on. */
export type HarnessId = Exclude<ProviderId, "shell">;
export const HARNESSES: readonly HarnessId[] = ["claude", "codex", "pi", "agy"];
export const isHarness = (p: unknown): p is HarnessId => HARNESSES.includes(p as HarnessId);
/** "Claude Code, Codex, Pi or Antigravity", for a refusal. */
export const harnessNames = (last = "or") => {
  const all = HARNESSES.map((h) => PROVIDERS[h].label);
  return `${all.slice(0, -1).join(", ")} ${last} ${all.at(-1)}`;
};

/** How an agent was started, beyond its provider: kept as terminal labels and in the archive,
 * so Resume and Restore start the CLI the same way. */
export interface LaunchOptions {
  model?: string;
  mode?: string;
  /** Claude Code: full access stays a mode to go back to, though it starts in another. */
  mayBypass?: boolean;
  /** Claude Code tools allowed without asking, given on the command line (the bot's `ade`):
   * unlike a folder's settings file, this needs no extra folder trust. */
  allow?: string[];
  /** Claude Code: text appended to its system prompt (which of Shepherd's threads it is). */
  systemPrompt?: string;
  /** A worker that only looks (looks.ts): it can't edit, and asks nothing. `dirs`: what it may read besides. */
  looks?: boolean;
  dirs?: string[];
  /** Reasoning effort, a level id ("high"): Claude Code's and Antigravity's --effort, Codex's model_reasoning_effort. */
  effort?: string;
  /** Codex: the fast service tier, for a model whose catalog offers it. */
  fast?: boolean;
}

/** An effort's label: its id, capitalized ("xhigh" → "Xhigh"). */
export const effortLabel = (id: string) => id[0]!.toUpperCase() + id.slice(1);
/** A level id as the CLIs take it: a short lowercase word (Codex takes any string unchecked). */
export const validEffort = (e: string | undefined): e is string => !!e && /^[a-z]{1,16}$/.test(e);

/** The effort levels each CLI offers at start. Claude Code's are fixed; Codex's depend on the
 * model (its catalog, see models.ts), as Antigravity's do, and this list is only for a model the catalog
 * says nothing of. */
export const EFFORTS: Record<"claude" | "codex" | "agy", { id: string; label: string }[]> = {
  claude: ["low", "medium", "high", "xhigh", "max"].map((id) => ({ id, label: effortLabel(id) })),
  codex: ["minimal", "low", "medium", "high", "xhigh"].map((id) => ({ id, label: effortLabel(id) })),
  agy: ["low", "medium", "high"].map((id) => ({ id, label: effortLabel(id) })),
};

/** The modes each CLI offers at start, with the labels the CLIs use themselves. Claude Code's
 * Bypass permissions and Codex's Full Access are the user's to choose (New Agent, the composer);
 * the bot's `ade dispatch` passes no mode, effort or fast, so it never picks one. Pi's mode is its
 * thinking level, which is its effort. */
export const MODES: Partial<Record<ProviderId, { label: string; options: { id: string; label: string; args: string[]; hidden?: boolean }[] }>> = {
  claude: {
    label: "Permissions",
    options: [
      { id: "plan", label: "Plan", args: ["--permission-mode", "plan"] },
      { id: "auto", label: "Auto", args: ["--permission-mode", "auto"] },
      { id: "acceptEdits", label: "Accept edits", args: ["--permission-mode", "acceptEdits"] },
      { id: "bypassPermissions", label: "Bypass permissions", args: ["--permission-mode", "bypassPermissions"] },
      // Asking each time, whatever the user's settings start with: Alma's phone app chooses it. Not in the
      // menus, where leaving the mode out says it. ("default" is the name every version takes.)
      { id: "manual", label: "Manual", args: ["--permission-mode", "default"], hidden: true },
    ],
  },
  codex: {
    label: "Access",
    options: [
      { id: "read-only", label: "Read Only", args: ["--sandbox", "read-only"] },
      // On-request asks before leaving the sandbox; Approve for me asks only for actions it finds unsafe.
      // (With its sandbox, as CODEX_ACCESS has it: without one the user's config could give full access.)
      { id: "on-request", label: "Ask for approval", args: ["--sandbox", "workspace-write", "--ask-for-approval", "on-request"] },
      { id: "approve-for-me", label: "Approve for me", args: ["--approve-for-me"] },
      { id: "full-access", label: "Full Access", args: ["--sandbox", "danger-full-access", "--ask-for-approval", "never"] },
    ],
  },
  pi: {
    label: "Thinking",
    options: ["off", "minimal", "low", "medium", "high", "xhigh", "max"].map((l) => ({ id: l, label: l === "off" ? "Thinking off" : effortLabel(l), args: ["--thinking", l] })),
  },
  agy: {
    label: "Mode",
    options: [
      // (Asking is the mode with no name of its own: only the settings layer can choose it at start.)
      { id: "default", label: "Request review", args: ["--settings", '{"agentMode":""}'] },
      { id: "plan", label: "Plan", args: ["--mode", "plan"] },
      { id: "auto", label: "Auto", args: ["--mode", "auto"] },
      { id: "accept-edits", label: "Accept edits", args: ["--mode", "accept-edits"] },
      { id: "always-proceed", label: "Always proceed", args: ["--dangerously-skip-permissions"] },
    ],
  },
};

/** The mode (an id of MODES) each CLI starts in here when none is asked for, by its user's own settings.
 * Pi has no permissions; Antigravity says its mode itself once it runs. */
export function ownModes(home = homedir()): Partial<Record<ProviderId, string>> {
  const read = (...p: string[]) => {
    try {
      return readFileSync(join(home, ...p), "utf8");
    } catch {
      return "";
    }
  };
  let claude = "manual";
  try {
    const m = JSON.parse(read(".claude", "settings.json") || "{}")?.permissions?.defaultMode;
    if (MODES.claude!.options.some((o) => o.id === m)) claude = m;
  } catch {}
  // Its own keys only: a table's ("[profiles.x]") come after them.
  const top = read(".codex", "config.toml").split(/^\s*\[/m)[0]!;
  const key = (k: string) => new RegExp(`^\\s*${k}\\s*=\\s*["']([\\w:-]+)["']`, "m").exec(top)?.[1];
  const sandbox = key("sandbox_mode");
  // (Without a sandbox there is little left to ask about; "never" alone keeps the sandbox and doesn't ask.)
  const codex = sandbox === "read-only" ? "read-only" : sandbox === "danger-full-access" ? "full-access" : key("approval_policy") === "never" ? "approve-for-me" : "on-request";
  return { claude, codex };
}

/** The mode a running CLI shows on its own screen, after ⇧⇥ changed it: Claude Code's footer line
 * ("⏸ plan mode on", "⏵⏵ accept edits on"; none of them is the default), Pi's thinking level
 * in its status line ("· ◒ high |"). Undefined when the screen doesn't say. */
export function modeOnScreen(provider: ProviderId, screen: string): string | undefined {
  const tail = screen.split("\n").slice(-8).join("\n");
  if (provider === "claude") {
    // Only the footer under the input box says it, at a line's start behind its mark (and Vim mode's "-- INSERT --"): a reply or a draft may
    // hold the same words.
    const lines = tail.split("\n");
    const foot = lines.slice(lines.findLastIndex((l) => /^\s*[─━]{3,}/.test(l)) + 1).filter((l) => !/^\s*❯/.test(l));
    const said = foot.map((l) => /^\s*(?:-- [A-Z ]+ --\s*)?(?:⏸|⏵⏵?)\s*(plan mode|accept edits|bypass permissions|auto mode|manual mode) on\b/i.exec(l)?.[1]).find(Boolean);
    if (said) return { "plan mode": "Plan", "accept edits": "Accept edits", "bypass permissions": "Bypass permissions", "auto mode": "Auto", "manual mode": "Manual" }[said.toLowerCase()];
    // Its prompt box with no mode line under it: the default.
    return /^\s*❯/m.test(tail) ? "Default permissions" : undefined;
  }
  if (provider === "pi") {
    const m = tail.match(/·\s*\S?\s*(off|minimal|low|medium|high|xhigh|max)\s*(?:\||$)/m);
    return m ? (m[1] === "off" ? "Thinking off" : m[1][0].toUpperCase() + m[1].slice(1)) : undefined;
  }
  return undefined;
}

/** Words Codex's status line can show as the effort ("… kr-x high · /tmp/x"): only these count,
 * so a provider's name in the same place is never taken for one. */
const CODEX_EFFORT_WORDS = new Set(["none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra", "persistent"]);

/** Claude Code's reply to the /effort just typed. Its own line is the newest /effort on screen
 * (an earlier change's, even to the same level, sits above it with its own reply): undefined
 * until that line is there and answered. */
export function effortReplyOnScreen(screen: string, effort: string): string | undefined {
  const lines = screen.split("\n");
  let from = -1;
  for (let i = lines.length - 1; i >= 0 && from < 0; i--) if (EFFORT_ECHO.test(lines[i]!)) from = i;
  if (from < 0 || EFFORT_ECHO.exec(lines[from]!)?.[1] !== effort) return undefined;
  const all = [...lines.slice(from).join("\n").matchAll(/Set effort level to (low|medium|high|xhigh|max)\b/g)];
  return all.length ? all[all.length - 1]![1] : undefined;
}
/** A /effort the user's input showed (its echo in the conversation, or still in the input box). */
const EFFORT_ECHO = /^\s*[❯>]\s*\/effort (low|medium|high|xhigh|max|auto)\b/;
/** The newest /effort line on screen, as a count of them, so a new one can be told from old. */
export function effortEchoes(screen: string): number {
  return screen.split("\n").filter((l) => EFFORT_ECHO.test(l)).length;
}

/** The effort a running CLI shows: Claude Code's indicator above its box ("● high · /effort",
 * there for about 20 s after a start or a change), else its start banner ("… with high effort");
 * Codex's status line, the word before " · <cwd>". Undefined when the screen doesn't say. */
export function effortOnScreen(provider: ProviderId, screen: string, known: string[] = [], banner = true): string | undefined {
  const lines = screen.split("\n");
  if (provider === "claude") {
    const ind = lines.slice(-12).join("\n").match(/([○◐●◉◈])\s+(low|medium|high|xhigh|max)\s+·\s+\/effort/);
    if (ind) return ind[2];
    // The banner is near the top until it scrolls away; text further down could be anything. It
    // names the level the session started with: `banner` false once the effort has changed since.
    if (!banner) return undefined;
    return lines.slice(0, 8).join("\n").match(/with (low|medium|high|xhigh|max) effort/)?.[1];
  }
  if (provider === "codex") {
    for (const l of lines.slice(-6).reverse()) {
      const m = l.match(/\s([a-z]{1,16})(?:\s+flex)?\s+·\s+[~\/][^·]*$/);
      if (m && (CODEX_EFFORT_WORDS.has(m[1]!) || known.includes(m[1]!))) return m[1];
    }
  }
  return undefined;
}

/** What a working CLI's status line says it is doing now, the one line that changes as it goes:
 * Claude Code's spinner word ("✻ Unraveling…"; its thinking reaches the transcript only once a
 * block is done), Codex's current reasoning heading ("• Planning the fix (12s • esc to interrupt)"),
 * Pi's newest line of what it streams (its thinking, as it writes it).
 * Undefined when the screen shows none. */
export function activityOnScreen(provider: ProviderId, screen: string, sent = ""): string | undefined {
  const lines = screen.split("\n").slice(-24).reverse();
  if (provider === "pi") {
    // Pi streams its thinking onto the screen: the newest line above its spinner ("⡿ Working...
    // (Escape to interrupt)"), unless that line is the user's own message.
    const at = lines.findIndex((l) => /^\s*[\u2800-\u28ff]\s+Working\.\.\./.test(l));
    if (at < 0) return undefined;
    const said = sent.replace(/\s+/g, " ").trim();
    for (const l of lines.slice(at + 1, at + 4)) {
      const t = l.trim();
      if (!t) continue;
      if (said && said.includes(t.replace(/\s+/g, " "))) return undefined;
      return t.length > 160 ? `…${t.slice(-159)}` : t;
    }
    return undefined;
  }
  if (provider === "agy") {
    // "⣯ Editing files..." above its input.
    for (const l of lines) {
      const m = l.match(/^\s*[\u2801-\u28ff]\s+(\S.{0,80}?)(?:\.{3}|…)/);
      if (m) return `${m[1]!.trim()}…`;
    }
    return undefined;
  }
  if (provider === "claude") {
    for (const l of lines) {
      const m = l.match(/^\s*[·✢✳✶✻✽*]\s+([A-Z][^…\n()]{0,60}…)/);
      if (m) return m[1]!.trim();
    }
  }
  if (provider === "codex") {
    for (const l of lines) {
      const m = l.match(/^\s*[•◦]\s+(.+?)\s+\((?:\d+[hms]\s*)+[^)]*esc to interrupt\)/);
      if (m) return m[1]!.trim();
    }
  }
  return undefined;
}

/** Codex: is Plan mode on? Its footer says "Plan mode (⇧tab to cycle)"; undefined when the screen
 * shows no footer to tell from (a menu, a start). */
export function codexPlanOnScreen(screen: string): boolean | undefined {
  const tail = screen.split("\n").slice(-6).join("\n");
  if (/Plan mode \(⇧tab/.test(tail)) return true;
  // Its composer (›) at the bottom, not a message of the user's in the history above (also ›).
  return /^\s*›/m.test(tail) || /\s·\s+[~\/][^·]*$/m.test(tail) ? false : undefined;
}

export type GoalStatus = "active" | "paused" | "achieved";
export interface Goal {
  text: string;
  status: GoalStatus;
}

/** Codex: the goal's state from its footer ("Pursuing goal (4s)", "Goal paused (/goal resume)",
 * "Goal achieved (9s)"); nothing there once it is cleared, or when there was none. */
export function codexGoalOnScreen(screen: string): GoalStatus | undefined {
  const tail = screen.split("\n").slice(-4).join("\n");
  if (/Pursuing goal \(/.test(tail)) return "active";
  if (/Goal paused \(\/goal resume\)/.test(tail)) return "paused";
  if (/Goal achieved \(/.test(tail)) return "achieved";
  return undefined;
}

/** A model name as the CLIs take it: letters, digits and . _ : / @ -, with Claude's optional
 * `[1m]` context suffix (no spaces, no flags). */
export const validModel = (m: string | undefined) => !!m && /^[A-Za-z0-9][A-Za-z0-9._:/@-]{0,99}(\[1m\])?$/.test(m);

/** The flags for `o` on `provider`'s command line; unknown or invalid values are left out. */
export function launchArgs(provider: ProviderId, o: LaunchOptions | undefined): string[] {
  if (!o || provider === "shell") return [];
  const out: string[] = [];
  if (validModel(o.model)) {
    // Pi's list names a model as "provider/model", and a model's own id may hold slashes
    // ("magpie/kr-magpie/deepseek/…"): the provider goes apart, as Pi's --provider.
    const slash = o.model!.indexOf("/");
    if (provider === "pi" && slash > 0) out.push("--provider", o.model!.slice(0, slash), "--model", o.model!.slice(slash + 1));
    else out.push(provider === "codex" ? "-m" : "--model", o.model!);
  }
  const mode = MODES[provider]?.options.find((m) => m.id === o.mode);
  // (One that only looks has its own.)
  if (mode && !(o.looks && (provider === "claude" || provider === "codex"))) out.push(...mode.args);
  // It had full access before: that stays a mode it can go back to (Claude Code has it only in a session started so).
  if (provider === "claude" && o.mayBypass && !o.looks && mode && mode.id !== "bypassPermissions") out.push("--allow-dangerously-skip-permissions");
  if (o.looks) out.push(...looksArgs(provider, o));
  if (provider === "claude" && o.systemPrompt) out.push("--append-system-prompt", o.systemPrompt);
  const allow = [...(o.allow ?? []), ...(o.looks ? LOOK_COMMANDS.map((c) => `Bash(${c}:*)`) : [])];
  if (provider === "claude" && allow.length) out.push("--allowedTools", ...allow);
  if (validEffort(o.effort)) {
    if (provider === "agy" || (provider === "claude" && EFFORTS.claude.some((e) => e.id === o.effort))) out.push("--effort", o.effort);
    // Codex takes any level unchecked: which ones a model has is checked when the agent is made.
    if (provider === "codex") out.push("-c", `model_reasoning_effort="${o.effort}"`);
  }
  if (provider === "codex" && o.fast) out.push("-c", 'service_tier="fast"');
  return out;
}

/** What a worker that only looks runs besides what Claude Code lets through by itself, which is all that only reads
 * (git log, blame, grep, find without -delete); what writes is refused. */
const LOOK_COMMANDS = ["gh pr view", "gh pr list", "gh issue view", "gh issue list"];
/** It never asks: where the user's own settings would, what isn't allowed is refused instead (a question for a
 * mere look would hold it up). Pi has no permissions, and Antigravity's settings stay the user's. */
function looksArgs(provider: ProviderId, o: LaunchOptions): string[] {
  if (provider === "codex") return ["--sandbox", "read-only", "--ask-for-approval", "never"];
  if (provider !== "claude") return [];
  const own = ownModes().claude;
  return [...(own === "bypassPermissions" || own === "auto" ? [] : ["--permission-mode", "dontAsk"]), "--disallowedTools", "Edit", "Write", "NotebookEdit", ...(o.dirs?.length ? ["--add-dir", ...o.dirs] : [])];
}

/** launchArgs for a CLI that goes on with a session (resume, fork, restore). Pi's session holds its
 * model, and Pi goes back to it by itself (its virtual models too): naming one here could only be
 * wrong, and Pi quits on a provider it doesn't know. */
export function resumeArgs(provider: ProviderId, o: LaunchOptions | undefined): string[] {
  return launchArgs(provider, provider === "pi" && o ? { ...o, model: undefined } : o);
}

export interface Projector {
  push(line: string): ProjectionUpdate;
  /** Claude Code: a /rewind restored the conversation to before this message (see ClaudeProjector). */
  cutBefore?(item: string): string[] | undefined;
  title?: string;
  turnState?: string;
  sessionId?: string;
  usage?: Usage;
  /** Whole outputs of tool rows whose `result` was cut, by row id. */
  full?: Map<string, string>;
  /** Claude Code: Agent calls whose sub-agent runs in the background. */
  background?: Set<string>;
  /** Claude Code: it has more to do in this turn, whatever its last row is (see ClaudeProjector). */
  owesReply?: boolean;
  /** Claude Code: since when the teammate behind a row has had something to do (undefined: not one). */
  mateSince?(row: string): number | undefined;
  /** Claude Code: Workflow rows settled from their run's final file. */
  finalized?: Set<string>;
  /** Claude Code: wakeups and cron jobs of its own, which end with its CLI. */
  scheduled?: { pending(now: number, since?: number): boolean };
  /** The goal (/goal) as the transcript last set it: none once cleared. */
  goal?: Goal;
  /** Claude Code: the level the latest /effort set, as its reply said. */
  effortChoice?: string;
  /** Pi: the thinking level its transcript last set. */
  thinkingLevel?: string;
  /** Pi: the model it runs, as "provider/id" (`usage.model` is the id alone). */
  modelRef?: string;
  /** The agent's to-do list as its latest to-do call left it. */
  todos?: Todos;
  /** Codex: what its rollout says it runs with (CodexSettings), and a count of its changes. */
  settings?: { access?: string; effort?: string; plan?: boolean; fast?: boolean };
  settingsSeq?: number;
  /** Codex: its /stop ended the background shells; their rows, settled. */
  stopShells?(): ChatItem[];
  /** Antigravity: its turn ended with calls that never got a result (Esc): those rows, settled. */
  endTurn?(): ChatItem[];
  unanswered?: boolean;
  /** Antigravity: a line has been read. */
  begun?: boolean;
}

export interface ProviderDef {
  id: ProviderId;
  label: string;
  /** Does the CLI report OSC 7501 status itself? */
  reportsStatus: boolean;
  /** Does the CLI accept a session id we choose up front? */
  presetSession: boolean;
  startArgv(sessionId: string | undefined, adeId: string): string[];
  resumeArgv(sessionId: string, adeId: string): string[];
  /** A new session that starts as a copy of `sessionId` (its id comes through the hook or discovery). */
  forkArgv?(sessionId: string, adeId: string): string[];
  /** Does the CLI report session switches through the SessionStart hook file? */
  sessionHook?: boolean;
  transcriptPath(cwd: string, sessionId: string | undefined, sinceMs: number, claimed: Set<string>): string | undefined;
  projector(): Projector | undefined;
}

export const PROVIDERS: Record<ProviderId, ProviderDef> = {
  claude: {
    id: "claude",
    label: "Claude Code",
    reportsStatus: true,
    presetSession: true,
    sessionHook: true,
    startArgv: (sid, adeId) => ["claude", "--session-id", sid!, ...claudeHookArgs(adeId)],
    resumeArgv: (sid, adeId) => ["claude", "--resume", sid, ...claudeHookArgs(adeId)],
    forkArgv: (sid, adeId) => ["claude", "--resume", sid, "--fork-session", ...claudeHookArgs(adeId)],
    transcriptPath: (cwd, sid) => (sid ? claudeTranscriptPath(cwd, sid) : undefined),
    projector: () => new ClaudeProjector(),
  },
  codex: {
    id: "codex",
    label: "Codex",
    reportsStatus: false,
    presetSession: false,
    startArgv: (_sid, adeId) => ["codex", ...codexNotifyArgs(adeId)],
    resumeArgv: (sid, adeId) => ["codex", "resume", sid, ...codexNotifyArgs(adeId)],
    forkArgv: (sid, adeId) => ["codex", "fork", sid, ...codexNotifyArgs(adeId)],
    transcriptPath: (cwd, sid, since, claimed) => (sid ? codexRolloutPath(sid) : discoverCodexRollout(cwd, since, claimed)),
    projector: () => new CodexProjector(),
  },
  pi: {
    id: "pi",
    label: "Pi",
    reportsStatus: true,
    presetSession: true,
    sessionHook: true,
    startArgv: (sid, adeId) => piArgs(adeId, ["--session-id", sid!]),
    resumeArgv: (sid, adeId) => piArgs(adeId, ["--session", sid]),
    forkArgv: (sid, adeId) => piArgs(adeId, ["--fork", sid]),
    transcriptPath: (cwd, sid) => (sid ? piSessionPath(cwd, sid) : undefined),
    projector: () => new PiProjector(),
  },
  agy: {
    id: "agy",
    label: "Antigravity",
    reportsStatus: true,
    // (Its id comes with the first message, through the status line.)
    presetSession: false,
    sessionHook: true,
    startArgv: (_sid, adeId) => agyArgs(adeId),
    resumeArgv: (sid, adeId) => [...agyArgs(adeId), "--conversation", sid],
    // It has no flag for one: the source is opened, and Shepherd types /fork before anything else.
    forkArgv: (sid, adeId) => [...agyArgs(adeId), "--conversation", sid],
    transcriptPath: (_cwd, sid) => agyTranscriptPath(sid),
    projector: () => new AgyProjector(),
  },
  shell: {
    id: "shell",
    label: "Terminal",
    reportsStatus: false,
    presetSession: false,
    startArgv: () => [],
    resumeArgv: () => [],
    transcriptPath: () => undefined,
    projector: () => undefined,
  },
};

export function isProvider(p: unknown): p is ProviderId {
  return typeof p === "string" && p in PROVIDERS;
}
