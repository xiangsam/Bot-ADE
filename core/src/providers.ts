// Harness definitions: how to start/resume each CLI and where its transcript lives.
import { ClaudeProjector, claudeTranscriptPath } from "./claude.ts";
import { CodexProjector, codexRolloutPath, discoverCodexRollout } from "./codex.ts";
import { PiProjector, piSessionPath } from "./pi.ts";
import type { ProjectionUpdate, Usage } from "./chat.ts";
import { join } from "node:path";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { adeHome } from "./state.ts";

/** Where a CLI's SessionStart hook reports the session it switched to (start, resume, /clear, compact). */
export function sessionHookFile(adeId: string): string {
  return join(adeHome(), "sessions", `${adeId}.json`);
}

/** Codex: one empty file per thread that finished a turn, named by thread id (ext/ade-codex-notify.sh). */
export function codexNotifyDir(adeId: string): string {
  return join(adeHome(), "sessions", `${adeId}.codex`);
}

const shq = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

/** Pi: ADE's extension reports the session to the same hook file (ext/ade-pi-session.ts). */
const PI_EXTENSION = decodeURIComponent(new URL("../ext/ade-pi-session.ts", import.meta.url).pathname);
function piArgs(adeId: string, args: string[]): string[] {
  return ["env", `ADE_SESSION_HOOK=${sessionHookFile(adeId)}`, "pi", "-e", PI_EXTENSION, ...args];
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

export type ProviderId = "claude" | "codex" | "pi" | "shell";

/** How an agent was started, beyond its provider: kept as terminal labels and in the archive,
 * so Resume and Restore start the CLI the same way. */
export interface LaunchOptions {
  model?: string;
  mode?: string;
  /** Claude Code tools allowed without asking, given on the command line (the bot's `ade`):
   * unlike a folder's settings file, this needs no extra folder trust. */
  allow?: string[];
}

/** The modes each CLI offers at start. Claude Code's Bypass permissions is the user's to choose
 * (New Agent, the composer); the bot's `ade dispatch` passes no mode, so it never picks one. */
export const MODES: Partial<Record<ProviderId, { label: string; options: { id: string; label: string; args: string[] }[] }>> = {
  claude: {
    label: "Permissions",
    options: [
      { id: "plan", label: "Plan", args: ["--permission-mode", "plan"] },
      { id: "auto", label: "Auto", args: ["--permission-mode", "auto"] },
      { id: "acceptEdits", label: "Accept edits", args: ["--permission-mode", "acceptEdits"] },
      { id: "bypassPermissions", label: "Bypass permissions", args: ["--permission-mode", "bypassPermissions"] },
    ],
  },
  codex: {
    label: "Access",
    options: [
      { id: "read-only", label: "Read only", args: ["--sandbox", "read-only"] },
      // Codex 0.174 takes only on-request and never here; on-request asks before leaving the sandbox.
      { id: "on-request", label: "Ask when needed", args: ["--ask-for-approval", "on-request"] },
    ],
  },
  pi: {
    label: "Thinking",
    options: ["low", "medium", "high"].map((l) => ({ id: l, label: l[0].toUpperCase() + l.slice(1), args: ["--thinking", l] })),
  },
};

/** The mode a running CLI shows on its own screen, after ⇧⇥ changed it: Claude Code's footer line
 * ("⏸ plan mode on", "⏵⏵ accept edits on"; none of them is the default), Pi's thinking level
 * in its status line ("· ◒ high |"). Undefined when the screen doesn't say. */
export function modeOnScreen(provider: ProviderId, screen: string): string | undefined {
  const tail = screen.split("\n").slice(-8).join("\n");
  if (provider === "claude") {
    if (/plan mode on/i.test(tail)) return "Plan";
    if (/accept edits on/i.test(tail)) return "Accept edits";
    if (/bypass permissions on/i.test(tail)) return "Bypass permissions";
    if (/auto mode on/i.test(tail)) return "Auto";
    if (/manual mode on/i.test(tail)) return "Manual";
    // Its prompt box with no mode line under it: the default.
    return /^\s*❯/m.test(tail) ? "Default permissions" : undefined;
  }
  if (provider === "pi") {
    const m = tail.match(/·\s*\S?\s*(off|minimal|low|medium|high|xhigh)\s*(?:\||$)/m);
    return m ? (m[1] === "off" ? "Thinking off" : m[1][0].toUpperCase() + m[1].slice(1)) : undefined;
  }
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
  if (mode) out.push(...mode.args);
  if (provider === "claude" && o.allow?.length) out.push("--allowedTools", ...o.allow);
  return out;
}

export interface Projector {
  push(line: string): ProjectionUpdate;
  title?: string;
  turnState?: string;
  sessionId?: string;
  usage?: Usage;
  /** Whole outputs of tool rows whose `result` was cut, by row id. */
  full?: Map<string, string>;
  /** Claude Code: Agent calls whose sub-agent runs in the background. */
  background?: Set<string>;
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
