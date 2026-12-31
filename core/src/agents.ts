// Agent manager: ADE agents are herdr-core terminals labelled `ade=agent`.
// One live CLI per agent; the chat view is projected from its transcript and
// the terminal view attaches to the same terminal.
import { conversationMarkdown, toClipboard } from "./markdown.ts";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { codexHasNoDaemon } from "./installed.ts";
import { homedir } from "node:os";
import { EventEmitter } from "node:events";
import { closeSync, copyFileSync, existsSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { codexForkPrefix, codexIdFromPath, codexIsUserRollout, codexNewSegment, codexOpenRollout, codexRolloutPath, codexSegmentPrefix, discoverCodexRollout } from "./codex.ts";
import { agyTrust, codexTrustArgs, piTrustEnv, trustYes } from "./trust.ts";
import { AGY_GOAL_STOP, AGY_PLAN_APPROVED, agyAwaitsPlan, agyForkPrefix, agyForks, agyForksFile, agyInput, agyModel, agyPlan, agyRewindCursor, agyRewindOpen, agyShows, agyStatus, agyTranscriptPath, isAgyPlan, mergeAgySettings, type AgyProjector, type AgyStatus } from "./agy.ts";
import { clip, releaseOutputs, rowsShowing, syncSub, toolOutput, type ChatItem, type TodoItem, type Usage, type WorkflowRun } from "./chat.ts";
import { HC_MISSING, HC_TOO_OLD, HcClient, HcError, Kind, type HcTerminal } from "./hc.ts";
import { answerNote, ASK_HOLD_MS, ASK_MAX_MS, bringsAnswer, isAnswer, isQuestion, newsFrom, noAnswerNote, questionId, questionNote, replyTo, sameWorker, type Ask } from "./asks.ts";
import { isLimitMenu, parsePrompt, type PromptCard } from "./prompt.ts";
import { PROVIDERS, MODES, EFFORTS, modeOnScreen, effortOnScreen, effortReplyOnScreen, effortEchoes, activityOnScreen, codexPlanOnScreen, codexGoalOnScreen, isProvider, isHarness, harnessNames, launchArgs, resumeArgs, validModel, validEffort, codexNotifyDir, sessionHookFile, piCommandsFile, type Goal, type HarnessId, type LaunchOptions, type Projector, type ProviderId } from "./providers.ts";
import { agyEfforts, bareModel, claudeChanged, claudeWindow, codexEfforts, knownModels, listModels, wholePiModel } from "./models.ts";
import { adeHome, StateStore, type Checkpoint, type KeptTerm, type QueuedMessage } from "./state.ts";
import { JsonlTail } from "./tail.ts";
import { piSessionPath, type PiProjector } from "./pi.ts";
import { claudeProjectsDir, claudeSlug, claudeTranscriptPath } from "./claude.ts";
import { ClaudeSubagents } from "./subagents.ts";
import { ClaudeWorkflows } from "./workflows.ts";
import { codexBuiltin } from "./slash.ts";
import { SubChat, claudeSubagentFile, claudeSubagentMeta, codexChildPath, parseSubRef, type SubHeader, type SubSource } from "./subchat.ts";
import { textImages } from "./images.ts";
import { fetchPullRequest, prHead, prNumber, upstreamCounts } from "./git.ts";
import { cleanupReason, cleanupText, MERGED_IDLE_MS, type CleanupFacts, type CleanupPrefs } from "./cleanup.ts";
import { checkpointRef, commitFiles, createPullRequest, discardFile, drop, dropAll, keep, look, pullRequest, push, repoState, restoreSnapshot, snapshot, snapshotDiff, topOf, type PullRequest } from "./git.ts";
import { findSession, listSessions, said, saidStream, type CliSession } from "./sessions.ts";
import { readScripts, serverUrl, type ProjectScript } from "./scripts.ts";
import { cleanSchedule, isDue, isQuietReply, nextRun, ONCE_KEPT_MS, prevRun, routineNote, routineOf, scheduleOf, scheduleText as routineWhen, stamp, type Routine } from "./routines.ts";
import { forget, remember, shownChange, undo as undoChange, CHANGES_KEPT } from "./memory.ts";
import { firstDay, gist, noteRoutine, noteTurn, pruneDays, turnsSince, type Days, type DayRow } from "./today.ts";
import { agreedIn, answerIn, askedIn, cleanQuestion, foundNote, LOOK_KEPT_MS, lookIn, lookMore, lookOpens, lookTask, lookTitle, noAnswer, rulesWith, SAID, SURVEY_TRIES, surveyNote, surveyTask, WARM_MS, withSaid, type Look, type Survey } from "./looks.ts";
import { AWAY_MS, backupMemory, beforeDir, dreamDate, dreamDigest, dreamMessage, dreamSetting, dreamStep, dreamSummary, GIVE_UP_MS, isDreamText, keepBefore, localDate, restoreShrunk, dreamsDir, DREAM_TIMEOUT_MS, type DigestThread, type DigestWorker, type DreamSetting, type ProjectDream } from "./dream.ts";
import { listening } from "./ports.ts";
import { processes, family, ownProcs, under } from "./running.ts";
import { cleanModels, COORDINATOR, openingMessage, swarmTitle, swarmItem, swarmText, Swarms, type Look, neverEnds, workerLimit } from "./swarm.ts";
import { type Luggage, mergeNotes, MOVE_AGAIN_MS, MOVE_REST_MS, pastBlock } from "./moves.ts";
import { addProjectNote, dropProjectNotes, putProjectNotes, hasNotes, keepOldNotes, MOVE_QUIET_MS, MOVE_RETRY_MS, MOVE_TRIES, moveFailedMessage, moveMessage, moveProblem, NOTES_LAYOUT, readNotes, readProjectNotes, restoreOldNotes, restoreSections, tryNotesDir } from "./notes.ts";
import { type Far, type FarAsk, type FarThread, isFar, type Mail, MAIL_MAX, mailFor, MEANT_MS, stale } from "./mail.ts";
/** A thread on another computer, as notes and commands name it. */
type FarName = { id: string; name: string; kind?: ThreadKind; project?: string };
import { namesOption, reportOf } from "./choice.ts";
import { FEED_END, FEED_START, cliPath, applyWorkerProfile, workerProfiles, botAllow, botDir, guideMs, inboxFeed, asksWithOptions, quotes, isDecisionRequest, matchThread, prepareBotFolder, preview, PREVIEW_MAX, projectKey, routeThread, RULES_MAX, RULES_WAITING, snippet, stripInboxFeed, threadPrompt, wakeNote, withRules, workerEvent, type ProjectRules, type ThreadKind, type ThreadRef, type WorkerEvent } from "./bot.ts";

/** Text the bot sends a worker (a message, or a dispatched task): never a CLI's shell escape
 * ("!cmd"), which runs without the permission prompt the bot's own commands get. */
export function checkBotText(text: string) {
  if (/^\s*!/.test(text)) throw new HcError("Text that starts with “!” runs a shell command; the bot can't send that.", "refused");
}

/** A folder's real path (symlinks resolved), or the path itself when it can't be read. */
const real = (p: string) => {
  try {
    return realpathSync(p);
  } catch {
    return p;
  }
};
/** The real path a folder has, or had: one deleted since is placed by the nearest parent still there,
 * so /tmp/x and /private/tmp/x stay one workspace. */
export const realPlace = (p: string): string => {
  const at = real(p), up = dirname(p);
  return at !== p || up === p || existsSync(p) ? at : join(realPlace(up), basename(p));
};
/** The same, kept a minute: a view asks at each update, and the folder may be on a network disk. */
const realKept = new Map<string, { at: string; ms: number }>();
const realSoon = (p: string) => {
  const had = realKept.get(p);
  if (had && Date.now() - had.ms < 60_000) return had.at;
  if (realKept.size > 500) realKept.clear();
  const at = realPlace(p);
  realKept.set(p, { at, ms: Date.now() });
  return at;
};
import { causedBy, changedFiles, gapsOf, breather, check as checkMap, digest, findMap, reminder, request as archRequest, view as archView, type ArchScope, type FileChange } from "./arch.ts";
import { changesDiff, cleanPrefix, baseOf, copyIncluded, createWorktree, ignoredWork, freePort, git, portFree, mergeWorktree, readConfig, removeWorktree, renameBranch, repoOf, worktreeDiff, worktreeStatus, type Worktree, type WorktreeStatus } from "./worktrees.ts";
import { execFile } from "node:child_process";
import { inScratch, initGit, newScratch, projectName } from "./scratch.ts";

export const L = {
  kind: "ade",
  id: "ade-id",
  provider: "ade-provider",
  session: "ade-session",
  title: "ade-title",
  model: "ade-model",
  mode: "ade-mode",
  /** Claude Code: it had full access once, so it may go back to it. */
  mayBypass: "ade-may-bypass",
  /** The reasoning effort it was started with (a level id). */
  effort: "ade-effort",
  /** Codex started on the fast tier: "1". */
  fast: "ade-fast",
  /** The ADE worktree (id) it works in. */
  worktree: "ade-worktree",
  /** A terminal ADE runs for a worktree: \"setup\" or \"service\" (a dev server). */
  role: "ade-role",
  /** The agent (ADE id) that dispatched this one: the bot, told when it finishes. */
  dispatcher: "ade-dispatcher",
  /** One of the bot's threads: "general", "project" or "custom". A bot with none is the General
   * thread (it was the only one before threads). */
  thread: "ade-thread",
  /** A project thread's key; on a worker, the key of the project thread its news goes to. */
  project: "ade-project",
  /** A worker that only looks ("look", or "survey"): see looks.ts. */
  look: "ade-look",
  /** A fork's source session: its chat shows until the fork's own transcript is written. */
  forkOf: "ade-fork-of",
  /** A project script's run: the folder it belongs to (real path), and a server's port. */
  scriptDir: "ade-script-dir",
  /** The script's name (the row's title can be renamed). */
  script: "ade-script",
  port: "ade-port",
  /** A swarm's worker: the swarm's id and its name there ("sw_1/parser"). */
  swarm: "ade-swarm",
} as const;

/** A worktree as the app shows it. */
export interface WorktreeView extends Worktree {
  repoName: string;
  status?: WorktreeStatus;
}

/** What scripts in a worktree are told about it. */
export const worktreeEnv = (w: Worktree): Record<string, string> => ({
  ADE_WORKTREE_PATH: w.path,
  ADE_SOURCE_CHECKOUT_PATH: w.repo,
  ADE_BRANCH: w.branch,
  ...(w.agentId ? { ADE_AGENT_ID: w.agentId } : {}),
});
const shq = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

/** The launch options a terminal's labels carry. */
/** A user's message with the image files its text names: shown as thumbnails, and the paths of
 * files ADE attached taken out of the text. */
/** A Workflow row as the transcript shows it again (launched, ended), over what the core followed:
 * the agents and totals it found stay, and a run settled from its final file stays as it is. */
export function mergeWorkflow(prev: WorkflowRun, next: WorkflowRun): WorkflowRun {
  if (prev.final) return prev;
  const out: WorkflowRun = { ...prev };
  for (const [k, v] of Object.entries(next)) if (v !== undefined) (out as any)[k] = v;
  if (!next.agents.length) out.agents = prev.agents;
  if (!next.phases.length) out.phases = prev.phases;
  return out;
}

/** Rows this close after a dream's end are still its own. */
const DREAM_TAIL_MS = 30_000;
/** What the user told earlier agents is gathered for this long at most. */
const SAID_MS = 45_000;
const SAID_KEPT_MS = 86_400_000;
const EXPLORE = /^\s*\/explore(?:\s+([\s\S]*))?$/;
/** Part of a nightly dream: its message, or what Shepherd did and said in that turn (Session.upsert marks it). */
const isDreamt = (it: { kind: string; text?: string } | undefined) => !!it && (!!(it as { dream?: string }).dream || (it.kind === "user" && isDreamText(it.text)));

/** A user's message to the General thread without the feed of other threads ADE put before it.
 * The nightly dream's message is a quiet row instead: the user didn't type it. */
export function stripFeed(it: Extract<ChatItem, { kind: "user" }>): Extract<ChatItem, { kind: "user" }> {
  if (isDreamText(it.text)) return { ...it, text: "Nightly dream", dream: dreamDate(it.text) || "dream" };
  const text = stripInboxFeed(it.text);
  return swarmItem(text === it.text ? it : { ...it, text });
}
/** The user's words in a message read from a transcript, without what ADE put before them. */
const ownWords = (text: string) => swarmText(stripInboxFeed(text));

function withTextImages(it: Extract<ChatItem, { kind: "user" }>): ChatItem {
  if (!/\.(png|jpe?g|gif|webp|heic|tiff?|bmp)\b/i.test(it.text)) return it;
  const found = textImages(it.text);
  if (!found.paths.length) return it;
  const paths = [...(it.imagePaths ?? []), ...found.paths.filter((p) => !it.imagePaths?.includes(p))];
  return { ...it, text: found.text, imagePaths: paths, images: Math.max(it.images ?? 0, paths.length) };
}

/** A path as a CLI's composer reads it: quoted when it has spaces. */
export const pathArg = (p: string) => (/\s/.test(p) ? `"${p}"` : p);

const STAGE_MAX_BYTES = 25 * 1024 * 1024;
/** A file named after `name` (made safe, never clobbering) in `dir`: written, or with no bytes
 * only its free path chosen. */
function writeUpload(dir: string, name: string, bytes: Buffer | undefined): string {
  mkdirSync(dir, { recursive: true });
  const safe = basename(String(name)).replace(/[^\w.@+-]+/g, "-").replace(/^[-.]+/, "").slice(-120) || "file";
  let path = join(dir, safe);
  for (let n = 2; existsSync(path); n++) path = join(dir, safe.replace(/(\.[^.]*)?$/, `-${n}$1`));
  if (bytes) writeFileSync(path, bytes);
  return path;
}
/** The model a session runs now, as its transcript says: with its provider for Pi. */
const modelNow = (s: Session): string | undefined => s.projector?.modelRef ?? s.projector?.usage?.model;

/** The latest step of the turn going on, none before its first. */
function stepOf(s: Session): string | undefined {
  for (let i = s.order.length - 1; i >= 0 && i >= s.order.length - 60; i--) {
    const it = s.items.get(s.order[i]!);
    if (it?.kind === "user") return undefined;
    if (it?.kind === "tool" && it.title) return it.title.length > 120 ? `${it.title.slice(0, 120)}…` : it.title;
  }
  return undefined;
}

/** What a CLI said as it quit, from its last screen: its error line, else its last one. */
export function exitLine(screen: string): string | undefined {
  const lines = screen.split("\n").map((l) => l.trim()).filter((l) => /\p{L}/u.test(l));
  const line = lines.findLast((l) => /^(\w*error|fatal|panic)\b/i.test(l)) ?? lines.at(-1);
  return line && (line.length > 300 ? `${line.slice(0, 300)}…` : line);
}

const launchOf = (labels: Record<string, string> | undefined): LaunchOptions => ({
  model: labels?.[L.model],
  mode: labels?.[L.mode],
  mayBypass: labels?.[L.mayBypass] === "1",
  effort: labels?.[L.effort],
  fast: labels?.[L.fast] === "1",
  // The bot runs `ade` without asking each time, and each thread is told which one it is. Any other
  // Claude Code runs only `ade swarm` so: the core refuses it to an agent that isn't in a swarm.
  allow: labels?.[L.role] === "bot" ? botAllow() : labels?.[L.provider] === "claude" && existsSync(cliPath()) ? [`Bash(${cliPath()} swarm:*)`, `Bash(${cliPath()} swarm *)`] : undefined,
  ...(labels?.[L.look] ? { looks: true, ...(labels[L.look] === "survey" ? { dirs: [join(adeHome(), "surveys")] } : {}) } : {}),
  systemPrompt: labels?.[L.role] === "bot" ? threadPrompt(threadKindOf(labels), labels[L.project], labels[L.title]) : undefined,
});

/** A bot's thread kind from its labels: none (a bot from before threads) is the General thread. */
const threadKindOf = (labels: Record<string, string> | undefined): ThreadKind => {
  const k = labels?.[L.thread];
  return k === "project" || k === "custom" ? k : "general";
};

/** Is `effort` one `provider` offers at start? Codex's depend on the model (its catalog). */
export function effortOffered(provider: ProviderId, effort: string, model?: string): boolean {
  if (!validEffort(effort)) return false;
  if (provider === "claude") return EFFORTS.claude.some((e) => e.id === effort);
  if (provider === "codex") return codexEfforts(knownModels()?.codex, model).includes(effort);
  if (provider === "agy") return agyEfforts(knownModels()?.agy, model).includes(effort);
  return false;
}

/** The efforts a CLI's model takes (Pi's are its thinking levels), as `swarm add --effort` names them. */
const effortsOf = (provider: string, model?: string): string[] =>
  provider === "claude" ? EFFORTS.claude.map((e) => e.id) : provider === "codex" ? codexEfforts(knownModels()?.codex, model) : provider === "agy" ? agyEfforts(knownModels()?.agy, model) : provider === "pi" ? (MODES.pi?.options ?? []).map((o) => o.id) : [];
/** What a CLI's list says of a model, for a swarm's coordinator. */
function modelFacts(provider: string, model?: string) {
  const m = knownModels()?.[provider as HarnessId]?.models.find((x) => x.id === model);
  return { label: m?.label, window: m?.window, efforts: effortsOf(provider, model) };
}

/** A goal's text as /goal takes it: one line. */
export function goalText(text: unknown): string {
  const t = String(text ?? "").replace(/\s+/g, " ").trim();
  if (!t) throw new Error("Say when the work is done.");
  if (t.length > 4000) throw new Error("A goal can be at most 4,000 characters.");
  // "/goal clear" (pause, resume, edit) would run that instead of setting it.
  if (/^(clear|pause|resume|edit)$/i.test(t)) throw new Error(`“${t}” is one of /goal's own commands. Say a little more.`);
  return t;
}

export type AgentState = "starting" | "idle" | "working" | "blocked" | "done" | "error" | "ended";

/** Codex's access levels (MODES.codex) as "/permissions" sets them on a running session: its
 * built-in profiles, with the approval policy and reviewer each level means. */
export const CODEX_ACCESS: { id: string; command: string }[] = [
  { id: "read-only", command: "/permissions :read-only" },
  { id: "on-request", command: "/permissions :workspace --approval-policy=on-request --reviewer=user" },
  { id: "approve-for-me", command: "/permissions :workspace --approval-policy=on-request --reviewer=auto_review" },
  { id: "full-access", command: "/permissions :danger-full-access --approval-policy=never" },
];

/** The most sub-agents and background shells an agent view lists. */
export const TASKS_SHOWN = 12;

/** A sub-agent or background shell an agent started: its row in the chat is `id`. */
export interface AgentTask {
  id: string;
  kind: "agent" | "shell";
  title: string;
  status: "running" | "done" | "error";
  sub?: string;
}

export interface WaitsFor {
  kind: "agent" | "shell";
  title: string;
  n: number;
  sinceMs?: number;
  /** It replied ten minutes ago: the user is told of the reply now, as what it waits for may go on for hours. */
  told?: boolean;
}

export interface AgentView {
  id: string;
  terminal: string;
  provider: ProviderId;
  providerLabel: string;
  cwd: string;
  /** Its folder's real path, when `cwd` goes through a link: one folder is one project, however it is reached. */
  realCwd?: string;
  project: string;
  /** Works in a scratch folder (~/.ade/scratch), not a project. */
  scratch?: boolean;
  title: string;
  /** Its title is a name: not the user's own first message, which some agents go by until they have
   * one. Only such a title is put into a phone's notification. */
  titled?: boolean;
  /** A coding agent no one has written to yet: the sidebar leaves it out until its first message. */
  blank?: boolean;
  /** Shepherd's: handed over to it, or dispatched by it and not taken over. */
  managed?: boolean;
  /** News for the user, but for it being Shepherd's (who hears of it); and marked unread by them. For another
   * of the user's Macs, where it is no Shepherd's (mac-host.ts). */
  fresh?: true;
  marked?: true;
  /** The swarm it is in and its name there ("coordinator", or a worker's); `quiet`: its latest turn was
   * the board's, not the user's, so its end isn't news. */
  swarm?: { id: string; name: string; quiet?: boolean; ask?: string };
  state: AgentState;
  statusKind?: string | null;
  statusMsg?: string;
  /** What the CLI's status line says it is doing now (its chat open, while it works). */
  activity?: string;
  /** While it works: its latest step this turn ("Edit login.tsx"), as its row says it. */
  step?: string;
  turn: number;
  unread: boolean;
  pinned?: boolean;
  /** Its CLI was stopped by Shepherd after it sat idle; a message wakes it (resumes the CLI). */
  asleep?: boolean;
  /** When ADE sends it "continue" (its usage limit resets then). */
  resumeAtMs?: number;
  /** Messages waiting for this turn to end (ADE sends them one by one). */
  queued?: QueuedMessage[];
  /** While it works: since when (the turn's message, or when ADE first saw it working). */
  workingSinceMs?: number;
  createdMs: number;
  activityMs: number;
  sessionId?: string;
  exitCode?: number | null;
  /** Its CLI quit as it started: what it said ("Error: Unknown provider …"). */
  exitReason?: string;
  prompt?: PromptCard | null;
  lastText?: string;
  items: number;
  firstWaiting?: boolean;
  /** The first message while it waits for the CLI: the chat shows it at once. */
  firstText?: string;
  sentAny?: boolean;
  /** The model and mode it was started with (labels), for the header. */
  model?: string;
  modeLabel?: string;
  /** The reasoning effort (a level id): what its screen last showed, else what it was started with. */
  effort?: string;
  /** Codex started on the fast tier. */
  fast?: boolean;
  /** Its /goal: achieved shows until the next message or a clear. */
  goal?: Goal;
  /** Codex: Plan mode is on. */
  plan?: boolean;
  /** Its to-do list as the latest to-do call left it, for the composer to pin; gone once every
   * item is done and a later message was sent. `current`: written in the turn now (or last) running. */
  todos?: { items: TodoItem[]; toolId: string; done: number; total: number; current: boolean; stale?: boolean };
  /** Its sub-agents and background shells: those running, and those that ended since its last
   * message (at most TASKS_SHOWN, the latest). `sub`: the sub-agent's chat ref. */
  tasks?: AgentTask[];
  /** Claude Code has replied, but goes on by itself once its background helpers report. For Shepherd's news,
   * which a long shell doesn't hold back for ever; how the agent stands is `waitsFor`'s to say. */
  waiting?: boolean;
  /** Its turn is over, but something it started runs on, however long: it isn't finished. Of any provider;
   * never a server, which nobody waits for. `n` of that kind; the title of the one that began first. */
  waitsFor?: WaitsFor;
  /** How full the model's context is, from the transcript. */
  usage?: Usage;
  /** Claude Code: the model a /model chose since its last reply (which names its model in `usage`). */
  modelChoice?: { id?: string; label: string };
  /** The worktree it works in. */
  worktree?: { id: string; branch: string; repo: string; repoName: string; path: string };
  /** A terminal ADE runs for its worktree rather than one the user started. */
  role?: "setup" | "service" | "bot" | "script";
  /** The bot dispatched it. */
  dispatched?: boolean;
  /** One of the bot's threads whose last reply asks the user to decide: the reply's key. */
  asks?: string;
  /** The question itself, when that reply asks with options: the phone says it before the chat is loaded. */
  asksWhat?: string;
  /** A thread of Shepherd's: its questions to other threads that are still open, and the workers one of them waits for. */
  asking?: { id: string; workers?: string[] }[];
  /** Those the user stopped waiting for. */
  unasked?: string[];
  /** Its latest turn is for another thread's question: no news for the user. */
  answering?: boolean;
  /** Its latest turn is a routine's, and no news for the user: "quiet" once it said there is nothing to
   * report, "wait" until what it said has been read to its end. */
  hush?: "quiet" | "wait";
  /** It was sent to look into something for a thread (looks.ts); `done`: the thread has what it found. */
  look?: { question: string; done?: true; survey?: true };
  /** Its latest turn is a dream: whatever it does or comes to, the user is told what was so before it. */
  dreams?: true;
  /** What came of its latest day at work (see today.ts); null: nothing yet. */
  result?: { at: number; text: string; turns: number; failed?: true; work?: true } | null;
  /** Its latest turn is a reminder's: the app has told the user itself (the `reminder` event). */
  reminding?: boolean;
  /** Which of the bot's threads started it. */
  by?: string;
  /** The project it was started for, as its thread's key (a worker in a subfolder is its repo's). */
  workProject?: string;
  /** One of the bot's threads: which kind, and a project thread's key. */
  thread?: { kind: ThreadKind; project?: string };
}

/** Keys that empty Claude Code's input when it holds `text` (cursor at its end): each line is
 * cleared to its start, then joined to the one before. */
function clearKeys(text: string): string[] {
  const lines = text.split("\n").length;
  const keys: string[] = [];
  for (let i = 0; i < lines; i++) keys.push("ctrl+u", ...(i < lines - 1 ? ["backspace"] : []));
  return keys;
}

/** A user's message as Claude's /rewind shows it (its list, its card, its input): the markers its
 * input showed ("[Image #1]", "[Pasted text #1 +40 lines]") that the chat leaves out are taken
 * away, on both sides, and so is case. */
const bareText = (x: string) => x.replace(/\[(image|pasted text) #\d+[^\]]*\]/gi, " ").replace(/\s+/g, " ").trim().toLowerCase();
/** A message's first line with something in it, bare. */
const firstKey = (x: string) => bareText(x.split("\n").find((l) => bareText(l)) ?? "");
/** Whether a line Claude shows (perhaps cut with "…", or by a place-holder where the text went on)
 * is this message's first line. */
function showsMessage(raw: string, text: string): boolean {
  const target = firstKey(text);
  const entry = bareText(raw);
  if (!entry || !target) return false;
  if (entry === target) return true;
  const cut = entry.endsWith("…") ? entry.slice(0, -1).trimEnd() : entry;
  return cut.length >= 8 && target.startsWith(cut);
}

/** Claude Code's /rewind card: "Restore to the point before you sent this message:", then the
 * message (its first line, in a bar). */
const REWIND_CARD = /Restore to the point before you sent this message/i;
export function rewindCardMessage(screen: string): string | undefined {
  const lines = screen.split("\n");
  let at = -1;
  for (let i = lines.length - 1; i >= 0 && at < 0; i--) if (REWIND_CARD.test(lines[i]!)) at = i;
  if (at < 0) return undefined;
  const line = lines.slice(at + 1).find((l) => /^\s*[│┃]\s*\S/.test(l));
  return line?.replace(/^\s*[│┃]\s*/, "").trim();
}

/** The highlighted line of a list on screen (Claude's /rewind list), bare of its bars and case. */
export function rewindCursor(text: string): string {
  const m = text.split("\n").reverse().find((l) => /^\s*[❯›]\s/.test(l.replace(/[│┃]/g, "")));
  return m ? m.replace(/[│┃]/g, "").replace(/^\s*[❯›]\s*/, "").replace(/\s+/g, " ").trim().toLowerCase() : "";
}
const REWIND_LIST = /Restore the code and\/or conversation/;
/** Claude Code's rewind list or card up now: its line on screen with no input box (a rule, then
 * its ❯ at the left edge) drawn below it. The same words in the conversation don't count. */
export function rewindOpen(what: RegExp, screen: string): boolean {
  const lines = screen.split("\n");
  let at = -1;
  for (let i = lines.length - 1; i >= 0 && at < 0; i--) if (what.test(lines[i]!)) at = i;
  if (at < 0) return false;
  for (let j = at + 1; j < lines.length - 1; j++) if (/^\s*─{4,}/.test(lines[j]!) && /^❯/.test(lines[j + 1]!)) return false;
  return true;
}

/** What Claude Code's input holds (its first line): the last line its ❯ starts at the left edge
 * (a list's ❯ is indented). Empty when it holds nothing. */
export function claudeInputLine(screen: string): string {
  const lines = screen.split("\n");
  for (let i = lines.length - 1; i >= 0; i--) {
    const m = lines[i]!.match(/^❯\s?(.*)$/);
    if (m) return m[1]!.trim();
  }
  return "";
}

/** A worktree's status is reused this long whatever happens, and at most STATUS_MAX_MS while
 * its agents rest. */
const STATUS_FRESH_MS = 10_000;
const STATUS_MAX_MS = 60_000;

/** Runs at most `n` of the given jobs at once; the rest wait their turn. */
export function slots(n: number) {
  let running = 0;
  const waiting: (() => void)[] = [];
  return async <T>(job: () => Promise<T>): Promise<T> => {
    if (running >= n) await new Promise<void>((r) => waiting.push(r));
    running++;
    try {
      return await job();
    } finally {
      running--;
      waiting.shift()?.();
    }
  };
}

export class Session {
  id: string;
  provider: ProviderId;
  term: HcTerminal;
  sessionId?: string;
  projector?: Projector;
  /** Its chat is the forked-from session's, until its own transcript is written. */
  forkPreview = false;
  /** Claude Code's /rewind, opened by ADE at this message: its text goes back to the composer once
   * the user restores the conversation (Claude puts it in its own input, which ADE clears). */
  /** An effort ADE just changed to: the old level, still on screen or in the transcript a while,
   * isn't taken over it until `until` (Infinity while the change is under way). */
  effortPicked?: { effort: string; until: number };
  /** A mode change of ADE's under way: the screen's mode is read by it, not by `noteScreen`. */
  modeBusy?: boolean;
  /** When the last thing typed into it was done (see `inOrder`). */
  typedMs?: number;
  /** The last thing being typed into it (see `inOrder`). */
  typing?: Promise<void>;
  /** Its CLI being resumed, and a message waking it (until that message waits for the CLI). */
  resuming?: Promise<AgentView>;
  waking?: Promise<unknown>;
  /** An answer to its prompt going in: the next one waits for it. */
  answering?: Promise<unknown>;
  /** A rewind call of ours under way (its /rewind still being typed and chosen). */
  rewindCall?: boolean;
  rewinding?: {
    /** How many images the message had: a reply with only images is its quote alone. */
    images?: number;
    /** The message (empty while the user's list in the terminal is on none of the chat's). */
    text: string;
    item: string;
    since: number;
    /** The card's choice last seen highlighted (it decides when the card is answered in the terminal). */
    choice?: string;
    /** Opened in the terminal by the user, not by ADE: ADE leaves its input alone. */
    byUser?: boolean;
  };
  /** Clearing Claude's input after a restore: a message sent meanwhile waits for it. */
  restoreClear?: Promise<void>;
  /** When ADE first saw the current turn working. */
  workingSince?: number;
  /** When it was last seen at rest. */
  restedAt?: number;
  /** Since when it has rested (for sending the next queued message). */
  restSince?: number;
  /** A queued message is being sent. */
  flushingQueue = false;
  subagents?: ClaudeSubagents;
  /** Finished Agent rows already looked up. */
  subagentsDone = new Set<string>();
  /** Background sub-agent rows were settled after the CLI ended. */
  subagentsSettled = false;
  workflows?: ClaudeWorkflows;
  /** Ended Workflow rows already looked up (for their final file). */
  workflowsDone = new Set<string>();
  tail?: JsonlTail;
  items = new Map<string, ChatItem>();
  order: string[] = [];
  title?: string;
  customTitle?: string;
  prompt: PromptCard | null = null;
  pendingPrompt?: string;
  /** Codex's first message with images: pasted with them (see `create`). */
  pendingImages?: { text: string; images: string[] };
  /** A worktree setup's end was acted on. */
  setupHandled = false;
  lastTranscriptMs = 0;
  /** The latest "(nothing to report)" of a thread already counted as read. */
  quietItem?: string;
  /** What the last look at its days went by. */
  daySig?: string;
  dayLook?: { at: number; rows: number };
  /** When transcript lines last arrived (now, not their dates). */
  lastLinesMs = 0;
  /** Codex and Pi: the model a "/model <id>" switched to, shown until the transcript names another
   * than the one named when it was sent (`reply`): Codex's next reply, Pi's model change as it
   * is written. Claude Code's own reply says it (projector). */
  modelAsked?: { id: string; reply?: string };
  /** Claude Code replied and only waits on its background sub-agents or shells (see followBackgroundWaits). */
  bgWaiting?: boolean;
  /** Antigravity's finished plan was answered, or put aside with Cancel: its card stays away until the
   * status moves on. */
  planAside?: boolean;
  /** The CLI's question whether to trust the folder Shepherd started it in, being answered (trust.ts):
   * the terminal it was in, how often and when last. */
  trusting?: { terminal: string; tries: number; at: number };
  /** Names the plan that waits, on its card. */
  planId?: string;
  /** Background rows that are no longer waited for: "gone", its command ended without a word; "server", it
   * listens on a port and goes on (see lookBehind). */
  behindIs = new Map<string, "gone" | "server">();
  /** The question answered last: its id is used up (see numbered). */
  spent?: { id: string; question: string; at: number };
  /** What it was last seen to wait for, and when (see waitsFor). */
  waited?: { at: number; for: WaitsFor };
  /** What its view last said of that. */
  waitedSaid?: string;
  /** The processes under its CLI, as last looked: when each began. */
  procs?: { at: number; starts: number[] };
  /** Its terminal's own process: background commands run under it. */
  root?: { terminal: string; pid?: number };
  /** When a background helper of Claude Code's was last seen running (see waitsOnHelpers). */
  helperMs?: number;
  /** At rest since then with its last reply not read yet. */
  owesMs?: number;
  /** What its view last said of that. */
  helperWaiting?: boolean;
  lastText?: string;
  promptTimer?: NodeJS.Timeout;
  createdMs: number;
  /** mtime of the SessionStart hook file last read. */
  hookMtime = 0;
  /** When the transcript was last checked for a switch (/clear, /new, ...). */
  switchCheckMs = 0;
  /** Codex: when it last looked for a new file of the same thread (a backtrack, in 0.179). */
  segmentCheckMs = 0;
  pid?: number;
  flushing = false;
  /** Codex: lsof checks that found no open rollout (the time-window search waits for two). */
  lsofMisses = 0;
  /** An ended agent's long chat, put away until something needs it: what the sidebar shows of it. */
  shelved?: { count: number; firstUser?: ChatItem; images: string[]; usage?: unknown; title?: string; lastText?: string; asks?: string; asksWhat?: string };
  /** A screen read, or a look for a new session, is under way. */
  reading = false;
  switchChecking = false;
  /** When something was last sent to the CLI. */
  lastSendMs = 0;
  /** The mode the CLI showed after ADE pressed ⇧⇥ in it; the start mode until then. */
  modeNow?: string;
  /** The effort its screen last showed (Claude's comes and goes, so the last one seen is kept). */
  effortNow?: string;
  /** The effort changed since the start (ADE's /effort or one in the transcript): the start
   * banner's level no longer holds. */
  effortSet?: boolean;
  /** The transcript's latest /effort level, as last applied. */
  effortChoiceSeen?: string;
  /** Pi: the thinking level and model its transcript last set, as last applied. */
  piLevelSeen?: string;
  /** Antigravity: what its status line last said (model, mode, window, limits). */
  agy?: AgyStatus;
  /** Antigravity: when its /fork was typed, how often, and since when it rests with a call unanswered. */
  forkSentMs = 0;
  forkTries = 0;
  restedMs = 0;
  piModelSeen?: string;
  /** What the CLI said when it quit as it started. */
  exitReason?: string;
  /** Codex: Plan mode, as its footer last showed it or ADE last set it. */
  planNow?: boolean;
  /** Codex: the effort and Plan mode its footer showed last (a change there wins until the rollout's next). */
  screenEffort?: string;
  screenPlan?: boolean;
  /** Codex: the rollout's settings change last applied (its projector's `settingsSeq`). */
  settingsSeen = 0;
  /** Codex: the goal's state as its footer last showed it, and the goal text ADE last sent. */
  goalOnScreen?: Goal["status"];
  goalSent?: string;
  /** Antigravity's goal told to stop: gone here at once, though a turn may run before it reads that. */
  goalCleared?: string;
  /** When its screen was last read for these. */
  screenMs = 0;
  /** Something was sent to the CLI (from the chat or the first message): a Codex rollout must exist. */
  sentAny = false;
  /** Codex: the last text ADE sent and when, to recognise the rollout a /new started. */
  /** Its status line's current activity, while it works (see `activityOnScreen`). */
  activityNow?: string;
  lastSent?: { text: string; ms: number };

  constructor(id: string, provider: ProviderId, term: HcTerminal) {
    this.id = id;
    this.provider = provider;
    this.term = term;
    this.sessionId = term.labels?.[L.session] || undefined;
    this.customTitle = term.labels?.[L.title] || undefined;
    this.createdMs = term.created_ms ?? Date.now();
  }

  /** Each item's place in `order`, for a chat window's bounds. */
  pos = new Map<string, number>();

  /** Tool calls in `items`, kept as they come (counted again when items go). */
  toolCount = 0;

  /** Rows of sub-agents and background shells, for the composer's list (`AgentView.tasks`). */
  tasks = new Set<string>();
  /** Its background shells were settled after the CLI ended. */
  shellsSettled = false;
  /** dropStaleBlanks is removing it. */
  discarding = false;
  /** Something was sent to it (its transcript may not show it yet): never blank again. */
  written = false;

  /** The latest message is what a worker found for this thread. */
  private found?: string;
  /** The rows now coming in are of a dream's turn: its night. */
  private inDream?: string;
  private dreamAt = NaN;
  /** It has come to its end (its line, a failure, a stop): the time of its latest row. */
  private dreamOver?: number;
  upsert(it: ChatItem): boolean {
    const prev = this.items.get(it.id);
    // What a dream does and says is marked: it is no reply to anyone (its message is, by itself).
    if (it.kind !== "user") {
      // (A turn may begin without a message: a command of the user's, or a background task that ended. So once
      // the dream has said its line, failed or was stopped, only what follows at once is still its own: Claude
      // may say the line, edit once more and say it again.)
      const at = Date.parse(it.ts ?? "");
      if (!prev && this.inDream && (it.kind === "command" || at - this.dreamAt > GIVE_UP_MS || (this.dreamOver !== undefined && !(at - this.dreamOver <= DREAM_TAIL_MS)))) this.inDream = undefined;
      const dream = prev ? prev.dream : this.inDream;
      if (dream) it = { ...it, dream } as ChatItem;
      if (dream && this.inDream && (this.dreamOver !== undefined || (it.kind === "assistant" ? !!dreamSummary(it.text) : it.kind === "system" && (it.tone === "error" || it.tone === "warn")))) this.dreamOver = Number.isFinite(at) ? at : this.dreamOver ?? NaN;
    } else if (!prev) {
      this.inDream = it.dream || (isDreamText(it.text) ? dreamDate(it.text) || "dream" : undefined);
      this.dreamAt = Date.parse(it.ts ?? "");
      this.dreamOver = undefined;
    }
    if (!prev) {
      this.pos.set(it.id, this.order.length);
      this.order.push(it.id);
      if (it.kind === "tool") this.toolCount++;
    }
    if (it.kind === "tool" && (it.sub || it.bg || it.name === "Agent" || it.name === "Task" || it.name === "spawn_agent")) this.tasks.add(it.id);
    if (JSON.stringify(prev) === JSON.stringify(it)) return false;
    this.items.set(it.id, it);
    // (What a worker found is the thread's word when it has nothing to add.)
    if (it.kind === "user") {
      if (!prev) this.found = lookIn(it.text)?.answer;
      if (this.found && !prev) this.lastText = this.found;
    } else if (it.kind === "assistant" && !it.dream && !(this.found && isQuietReply(it.text))) this.lastText = it.text;
    return true;
  }

  /** How many rows from `at` make `want` as the chat shows them (see rowsShowing). */
  showing(at: number, dir: -1 | 1, want: number, cap?: number): number {
    return rowsShowing((i) => this.items.get(this.order[i]), this.order.length, at, dir, want, cap);
  }

  /** `order` was cut (a rewind): the places again. */
  reindex() {
    this.pos = new Map(this.order.map((id, i) => [id, i]));
    this.toolCount = this.order.reduce((n, id) => n + (this.items.get(id)?.kind === "tool" ? 1 : 0), 0);
    for (const id of this.tasks) if (!this.items.has(id)) this.tasks.delete(id);
    this.firstUserId = undefined;
  }

  private firstUserId?: string;
  /** The first message of the user's: found once, not looked for in the whole chat on each view. */
  firstUser(): ChatItem | undefined {
    const known = this.firstUserId && this.items.get(this.firstUserId);
    if (known) return known;
    for (const id of this.order) {
      const it = this.items.get(id);
      if (it?.kind === "user") {
        this.firstUserId = id;
        return it;
      }
    }
    return undefined;
  }

  /** The latest message of the user's among the last `within` items. */
  lastUser(within: number): ChatItem | undefined {
    for (let i = this.order.length - 1; i >= 0 && i >= this.order.length - within; i--) {
      const it = this.items.get(this.order[i]);
      if (it?.kind === "user") return it;
    }
    return undefined;
  }

  clearChat() {
    this.items.clear();
    this.tasks.clear();
    this.behindIs.clear();
    this.toolCount = 0;
    this.order = [];
    this.pos.clear();
    this.firstUserId = undefined;
    this.title = undefined;
    this.lastText = undefined;
    this.inDream = undefined;
  }

  list(from = 0, to = this.order.length): ChatItem[] {
    const out: ChatItem[] = [];
    for (let i = from; i < to; i++) {
      const it = this.items.get(this.order[i]);
      if (it) out.push(it);
    }
    return out;
  }
}

/** The rows a chat opens with, as it shows them (a run of tool calls and thinking is one: see
 * rowsShowing): the latest ones, a screen or two (a long chat stays light: its scroll bar a real
 * one); earlier ones come a page at a time as it is scrolled back. */
export const CHAT_OPEN = 80;
/** A page of earlier items. */
export const CHAT_WINDOW = 120;
/** An ended agent's chat this long is put away while it isn't open (see `shelve`). */
/** A bot thread rests this long before it is restarted for new instructions. */
const GUIDE_REST_MS = 20_000;
/** A question older than this is no longer pointed out (as in the app). */
const ASK_AGE_MS = 7 * 86_400_000;
/** Auto-snooze's default: an agent idle four hours has its CLI stopped. */
export const SNOOZE_IDLE_DEFAULT = 240;
/** A worker of Shepherd's whose result the bot already heard rests after ten idle minutes (or the
 * user's shorter limit; never when auto-snooze is off). */
export const SNOOZE_SHEPHERD_DONE = 10;
/** What the bot reads of a worker that only waits on its own helpers. */
const WAITING_NOTE = "It waits for its own background helpers and goes on by itself when they report: not finished yet. Leave it be.";
/** One whose CLI isn't woken by what it started (Codex, agy). */
const RUNS_NOTE = "What it started in the background still runs: not finished yet. Its CLI doesn't go on by itself when that ends; message it then if there is more to do.";
/** How an agent stands, as the bot reads it: `state`, and what it waits for once its own turn is over. */
export function standsFor(v: Pick<AgentView, "state" | "waiting" | "waitsFor" | "provider">): { state: string; waitsOn?: string; note?: string } {
  const w = v.waitsFor;
  if (!w && !v.waiting) return { state: v.state };
  const what = w && `${w.n > 1 ? `${w.n} ${w.kind === "shell" ? "shells" : "sub-agents"}` : w.kind === "shell" ? "a shell" : "a sub-agent"}: ${w.title}`;
  return { state: "waiting", ...(what ? { waitsOn: what } : {}), note: v.provider === "claude" || v.provider === "pi" ? WAITING_NOTE : RUNS_NOTE };
}
/** An answered question may stay on the CLI's screen this long. */
const SPENT_LINGERS_MS = 1500;
/** A background shell counts as work its agent waits for this long. */
const HELPER_SHELL_MS = 10 * 60_000;
/** How often the processes under the agents' CLIs are looked at, while one waits for a command. */
const BEHIND_LOOK_MS = 30_000;
/** A background command this young is taken at its word: it may not have begun. */
const BEHIND_YOUNG_MS = 60_000;
/** One that listens on a port after this long is a server, whatever its command's name (a test's own server
 * ends with the test). */
const BEHIND_SERVER_MS = 10 * 60_000;
/** The same for one that builds or tests: its own server is part of the work for this long. */
const BEHIND_TEST_SERVER_MS = 60 * 60_000;
/** No command is waited for longer (a bot, a loop: nothing tells it from a job of days); one whose process
 * can't be looked for, this long. */
const BEHIND_MAX_MS = 48 * 3600_000;
const BEHIND_BLIND_MS = 6 * 3600_000;
/** At rest this long while something of its runs on, its reply is news. */
const BEHIND_TELL_MS = 10 * 60_000;
/** A sub-agent that writes nothing has stopped, unless a command it may be waiting for runs: this long at most. */
const SUB_QUIET_MS = 15 * 60_000;
const SUB_QUIET_MAX_MS = 2 * 3600_000;
const TESTS = /\b(?:tests?|spec|e2e|playwright|cypress|pytest|bench(?:mark)?|build|ci)\b/i;
/** After its last helper ends, an agent has this long to take its turn up again. */
const HELPER_GRACE_MS = 6_000;
/** A CLI that hasn't reported in this long after its start is typed into anyway. */
const START_SLOW_MS = 30_000;
/** Antigravity says "Sign in required" for a moment as it starts, before it reads the login it has:
 * not a question unless it stays. */
const AGY_SIGN_IN_MS = 4000;
/** The modes an approved plan goes from and to. */
const AGY_PLAN_MODE = "Plan", AGY_WORK_MODE = "Request review";
/** Claude Code just started and waits on a question not read yet, most often its folder's trust; or a CLI's
 * trust question is being answered (trust.ts): nothing for the user. */
const STARTING_MS = 4000;
const askingAtStart = (s: Session) =>
  s.provider === "claude" && !s.prompt && s.term.status?.state === "blocked" &&
  // (A slow start asks later: from when it began to.)
  ((Date.now() - s.createdMs < START_SLOW_MS && Date.now() - Math.max(s.createdMs, s.term.status_ms ?? 0) < STARTING_MS && !(s.term.turn ?? 0)) || (s.trusting?.terminal === s.term.address && Date.now() - s.trusting.at < STARTING_MS));
/** The CLI has told its session since this terminal started (its SessionStart hook's file). */
const saidSession = (s: Session) => {
  if ((s.term.turn ?? 0) > 0) return true;
  try {
    return statSync(sessionHookFile(s.id)).mtimeMs >= s.createdMs;
  } catch {
    return false;
  }
};

const agySigningIn = (s: Session) =>
  s.provider === "agy" && !s.prompt && s.term.status?.state === "blocked" && /^sign in\b/i.test(s.term.status.msg ?? "") && Date.now() - (s.term.status_ms ?? 0) < AGY_SIGN_IN_MS;
const sizeOf = (path: string | undefined) => {
  try {
    return path ? statSync(path).size : "";
  } catch {
    return "";
  }
};
const ALWAYS_PROCEEDS = "This agent was started to proceed without asking. Start another one for a different mode.";
const SHELVE_MIN = 2_000;
/** A long chat just left is kept this long, so going back to it shows it at once (not read again). */
export const SHELVE_AFTER_MS = 15 * 60_000;
/** At most this many long chats are kept so after being left; past it, the one left longest goes. */
export const SHELVE_KEEP = 6;
/** The most a jump brings into the app at once (it holds at most 20,000 items of a chat). */
const CHAT_HELD_LIMIT = 19_000;

interface TermStream {
  stream: string;
  agentId: string;
  channel: number;
  decoder: TextDecoder;
}

export class AgentManager extends EventEmitter {
  hc?: HcClient;
  private sessions = new Map<string, Session>();
  /** Open chats, and the earliest place (in the session's `order`) any client's window of it begins.
   * Each client (the app, a phone, another Mac) has a window of its own: `chat.items` says where its
   * rows are, and a client passes over those it doesn't hold. */
  private openChats = new Map<string, number>();
  /** Codex command rows made so far (their ids). */
  private commandRows = 0;
  /** Worktrees whose branch is being renamed from their agent's title. */
  private naming = new Set<string>();
  private streams = new Map<string, TermStream>();
  private emitTimer?: NodeJS.Timeout;
  private dirty = new Set<string>();
  private reconnecting = false;
  state = new StateStore();
  connected = false;
  /** Teams of agents on one task (swarm.ts). */
  swarms = new Swarms({
    bin: cliPath(),
    look: (id) => this.swarmLook(id),
    efforts: effortsOf,
    maxWorkers: () => workerLimit(this.state.state.prefs),
    create: (p) => this.create(p as Parameters<AgentManager["create"]>[0]),
    send: (id, text) => this.send(id, text),
    archive: (id) => this.archive(id),
    interrupt: (id) => this.interrupt(id),
    find: (key) => [...this.sessions.values()].find((s) => s.term.labels?.[L.swarm] === key)?.id,
    dropPending: (id) => {
      const s = this.sessions.get(id);
      if (!s?.pendingPrompt) return;
      s.pendingImages = undefined;
      this.setPending(s, undefined);
      this.markDirty(id);
    },
    rename: (id, title) => this.rename(id, title),
    changed: () => this.swarmsChanged(),
    log: (s) => this.emit("log", s),
  });
  private swarmTimer?: NodeJS.Timeout;
  private swarmsChanged() {
    this.swarmTimer ??= setTimeout(() => {
      this.swarmTimer = undefined;
      // What an agent's row says of its swarm may have changed with it.
      for (const sw of this.swarms.list) if (sw.status !== "done" || Date.now() - sw.updatedMs < 5000) for (const m of sw.members) if (m.agent && this.sessions.has(m.agent)) this.markDirty(m.agent);
      this.emit("swarms", { swarms: this.swarms.views() });
    }, 80);
  }
  /** What of an agent's still runs in the background once its turn is over: a helper, or a command that
   * is meant to end. */
  private runsBehind(s: Session): { behind: string; behindId: string } | undefined {
    if (s.term.state !== "live") return undefined;
    for (const id of s.tasks) {
      const it = s.items.get(id);
      if (it?.kind !== "tool" || it.status !== "running") continue;
      if (it.bg === "shell") {
        // (Its command alone: a title in words may name a server it only measures.)
        if (!neverEnds(it.detail ?? it.title)) return { behind: it.title, behindId: id };
        continue;
      }
      // A Codex or Pi helper from before this CLI started: its row never says that it ended with the last one.
      if (s.provider === "claude" || (Date.parse(it.ts ?? "") || 0) >= (s.term.created_ms ?? 0)) return { behind: it.title, behindId: id };
    }
    return undefined;
  }
  private swarmLook(id: string): Look | undefined {
    const s = this.sessions.get(id);
    if (!s) return undefined;
    const state = this.viewState(s);
    const labels = s.term.labels ?? {};
    const asleep = state === "ended" && !!this.state.state.asleep?.includes(id);
    return {
      state,
      // (A message just typed takes a moment to show as a turn; Codex's shows only in its transcript.)
      resting: (state === "idle" || state === "done") && !s.prompt && !s.pendingPrompt && !s.waking && !s.flushingQueue && !this.state.state.queue?.[id]?.length && Date.now() - (s.lastSendMs ?? 0) > 5000 && !(s.provider === "agy" && agyAwaitsPlan(s.term.status)),
      pending: !!s.pendingPrompt,
      background: s.bgWaiting,
      ...this.runsBehind(s),
      asleep,
      turn: s.term.turn ?? 0,
      reply: () => {
        this.unshelve(s);
        const all: ChatItem[] = s.list();
        return all
          .slice(all.findLastIndex((it) => it.kind === "user") + 1)
          .flatMap((it) => (it.kind === "assistant" ? [it.text] : []))
          .at(-1);
      },
      fresh: () => {
        if (s.pendingPrompt || (s.term.turn ?? 0) > 0) return false;
        this.unshelve(s);
        return !(s.list() as ChatItem[]).some((it) => it.kind === "user");
      },
      why: state === "ended" ? s.exitReason : state === "error" ? s.term.status?.msg ?? undefined : undefined,
      endedMs: s.term.finished_ms ?? undefined,
      named: s.customTitle,
      cwd: s.term.cwd,
      provider: s.provider,
      // As it runs now: a change made since its start is on its labels, or in its mode's name.
      model: s.modelAsked?.id ?? labels[L.model],
      mode: MODES[s.provider]?.options.find((o) => o.label === s.modeNow)?.id ?? labels[L.mode],
      effort: s.effortNow ?? labels[L.effort],
      branch: this.worktreeOf(s)?.branch,
    };
  }

  /** Whether a member of a swarm under way is a Codex kept off the socket by its sandbox. */
  private inSandbox(id: string | undefined): boolean {
    const s = id ? this.sessions.get(id) : undefined;
    return s?.provider === "codex" && s.term.state === "live" && this.swarmLook(id!)?.mode !== "full-access";
  }
  swarmMailOpen(): boolean {
    // (Once a swarm is finished only a turn under way may still need it: the coordinator given more to do.)
    return this.swarms.list.some((sw) => sw.members.some((m) => !m.removedMs && this.inSandbox(m.agent) && (sw.status !== "done" || this.swarmLook(m.agent!)?.state === "working")));
  }
  /** `ade swarm …` from a member's terminal. */
  async swarmCommand(p: Record<string, unknown>): Promise<unknown> {
    await this.foundAgents();
    return this.swarms.command(this.agentOfTerminal(typeof p?.caller === "string" ? p.caller : undefined), p);
  }
  /** A core just started finds its agents a moment later: until then every one of them is a stranger. */
  private async foundAgents(ms = 30_000) {
    for (const until = Date.now() + ms; !this.connected && Date.now() < until; ) await new Promise((r) => setTimeout(r, 100));
  }
  /** `ade swarm …` left as a file: only from such a Codex. */
  async swarmMail(p: Record<string, unknown>): Promise<unknown> {
    await this.foundAgents();
    const caller = this.agentOfTerminal(typeof p?.caller === "string" ? p.caller : undefined);
    if (!this.inSandbox(caller)) throw new HcError("Shepherd isn't running, or this agent isn't in a swarm.", "refused");
    return this.swarms.command(caller, p);
  }

  /** The user starts a swarm: this agent (or a new one) coordinates it. */
  async startSwarm(p: { agent?: string; create?: Parameters<AgentManager["create"]>[0]; task: string; images?: string[]; models?: unknown }) {
    const task = String(p.task ?? "").trim();
    const models = cleanModels(p.models);
    if (!task) throw new HcError("Say what the swarm should do: /swarm <task>.", "refused");
    if (!existsSync(cliPath())) throw new HcError("Shepherd's `ade` command isn't installed here, and a swarm's members talk through it. Restart Shepherd, then try again.", "refused");
    const opening = (provider: string, model?: string) => openingMessage(cliPath(), task, models, { provider, model }, (m) => modelFacts(m.provider, m.model));
    if (p.create) {
      if (!isHarness(p.create.provider)) throw new HcError(`${harnessNames()} can coordinate a swarm.`, "refused");
      // (Named for the task at once: the CLIs would name it after the guide.)
      const agent = await this.create({ ...p.create, title: swarmTitle(task), prompt: opening(p.create.provider, p.create.model || undefined), role: undefined, dispatcher: undefined });
      const swarm = this.swarms.begin(agent.id, task, { ownsChat: true, models });
      return { swarm: this.swarms.view(swarm), agent: this.view(this.need(agent.id)) };
    }
    const id = String(p.agent ?? "");
    const s = this.sessions.get(id);
    if (!s) throw new HcError("That agent is gone. Start the swarm from another one.", "not_found");
    if (!isHarness(s.provider) || s.term.labels?.[L.role]) throw new HcError(`Start a swarm from a ${harnessNames()} chat.`, "refused");
    if (s.pendingPrompt) throw new HcError("It hasn't got its last message yet. Try again in a moment.", "refused");
    if (this.viewState(s) === "blocked") throw new HcError("Answer its question first.", "refused");
    // (An empty chat has no name of its own yet.)
    const blank = this.isBlank(s);
    const swarm = this.swarms.begin(id, task, { ownsChat: blank, models });
    try {
      if (blank) await this.rename(id, swarm.title);
      await this.send(id, opening(s.provider, this.swarmLook(id)?.model), p.images ?? []);
    } catch (e) {
      this.swarms.drop(swarm.id);
      throw e;
    }
    return { swarm: this.swarms.view(swarm), agent: this.view(s) };
  }

  async start() {
    // Housekeeping runs whether or not the first connection succeeds.
    setInterval(() => this.housekeeping(), 1500).unref();
    try {
      await this.connect();
    } catch (e) {
      this.connectFailed(e);
      this.scheduleReconnect();
    }
  }

  /** Why herdr-core can't be used now: missing or too old (the app offers to install or update it). */
  hcProblem: { kind: string; error: string; hint?: string } | undefined;
  private connectFailed(e: unknown) {
    const err = e as HcError;
    const kind = err?.kind === HC_MISSING || err?.kind === HC_TOO_OLD ? err.kind : undefined;
    this.hcProblem = kind ? { kind, error: err.message, hint: err.hint } : undefined;
    this.emit("connection", { connected: false, error: String(err?.message ?? e), ...(kind ? { kind, hint: err.hint } : {}) });
  }

  /** Try herdr-core again now (after it was installed or updated), not at the next retry. */
  retryHc() {
    if (this.connected) return;
    this.reconnectNow?.();
  }
  private reconnectNow?: () => void;

  private async connect() {
    const hc = new HcClient();
    hc.on("log", (s) => this.emit("log", `hc: ${s}`));
    hc.on("exit", (err) => {
      // An older connection's end says nothing about the one that replaced it.
      if (this.hc && this.hc !== hc && !this.hc.closed) return;
      this.connected = false;
      this.emit("connection", { connected: false, error: String(err?.message ?? err) });
      for (const s of this.streams.values()) this.emit("term.closed", { stream: s.stream, reason: "disconnected" });
      this.streams.clear();
      this.scheduleReconnect();
    });
    hc.on("subscription-closed", () => {
      if (this.hc !== hc) return;
      this.emit("log", "event subscription closed; resubscribing");
      hc.subscribe({ labels: { [L.kind]: "agent" } }, (msg) => this.onEvent(msg))
        .then(() => this.resync())
        .catch(() => hc.close());
    });
    await hc.connect();
    this.hc = hc;
    const snap = await hc.subscribe({ labels: { [L.kind]: "agent" } }, (msg) => this.onEvent(msg));
    // Finished terminals are not in the live snapshot; list them too.
    const all = await hc.call("terminal.list", { all: true, labels: { [L.kind]: "agent" } }).catch(() => null);
    const seen = new Set<string>();
    for (const t of [...snap.terminals, ...(all?.terminals ?? [])]) {
      if (seen.has(t.address)) continue;
      seen.add(t.address);
      let full = t;
      if (!t.labels) full = await hc.call("terminal.get", { terminal: t.address }).catch(() => t);
      this.adopt(full);
    }
    // Agents herdr-core no longer has a terminal for: from Shepherd's own record.
    if (all) this.recoverFromHooks();
    // (Also when that list failed: they show as ended, not as gone, until it is asked for again.)
    this.restoreKept();
    // Agents whose terminals vanished while we were away (only when the full list came back):
    // ended, when Shepherd keeps their record; else gone.
    for (const s of all ? [...this.sessions.values()] : []) {
      if (!seen.has(s.term.address) && this.state.state.kept?.[s.id]) {
        if (s.term.state === "live") this.endKept(s);
        continue;
      }
      if (!seen.has(s.term.address)) {
        s.tail?.stop();
        this.closeSubagents(s.id);
        this.sessions.delete(s.id);
        this.openChats.delete(s.id);
        this.emit("agent.removed", { id: s.id });
      }
    }
    // It went away meanwhile (the calls above allow for a failed answer): tried again, not "connected".
    if (hc.closed) throw new HcError("herdr-core went away while connecting.", "disconnected");
    this.connected = true;
    this.hcProblem = undefined;
    this.emit("connection", { connected: true, version: hc.version });
    // Those whose coordinator has only been found now were left out until here.
    this.swarmsChanged();
    this.emitAll();
  }

  private scheduleReconnect() {
    if (this.reconnecting) return;
    this.reconnecting = true;
    let delay = 500;
    let timer: ReturnType<typeof setTimeout>;
    let trying = false;
    const attempt = async () => {
      if (trying) return;
      trying = true;
      try {
        await this.connect();
        this.reconnecting = false;
        this.reconnectNow = undefined;
        this.hcProblem = undefined;
      } catch (e) {
        // Missing or too old says so, each time: an install elsewhere may change it.
        this.connectFailed(e);
        delay = Math.min(delay * 2, 8000);
        timer = setTimeout(attempt, delay);
      } finally {
        trying = false;
      }
    };
    this.reconnectNow = () => {
      clearTimeout(timer);
      delay = 500;
      void attempt();
    };
    timer = setTimeout(attempt, delay);
  }

  private adopt(t: HcTerminal): Session | undefined {
    // herdr-core lists the terminals of machines added to it too (`machine/t7`): those are that
    // machine's, which its own daemon reports (with its name); here they would show twice.
    if (onOtherMachine(t.address)) return undefined;
    const labels = t.labels ?? {};
    const id = labels[L.id];
    const provider = labels[L.provider];
    if (!id || !isProvider(provider)) return undefined;
    let s = this.sessions.get(id);
    if (s) {
      // A resumed agent moves to a new terminal; keep the newest live one.
      if (s.term.address !== t.address && s.term.state === "live" && t.state !== "live") return s;
      const was = s.term.state;
      // (Its plan was put aside, and it moved on meanwhile, perhaps to another plan.)
      if (!agyAwaitsPlan(t.status) || t.status_ms !== s.term.status_ms) {
        s.planAside = s.planId = undefined;
        if (isAgyPlan(s.prompt)) s.prompt = null;
      }
      s.term = { ...s.term, ...t };
      if (labels[L.session]) s.sessionId = labels[L.session];
      // Ended or back while its events were missed: its transcript is followed only while it runs.
      if (was === "live" && s.term.state !== "live") s.tail?.rest();
      else if (was !== "live" && s.term.state === "live") s.tail?.wake();
      return s;
    }
    s = new Session(id, provider, t);
    const waiting = this.state.state.pending?.[id];
    if (waiting && t.state === "live") s.pendingPrompt = waiting;
    this.sessions.set(id, s);
    this.startTail(s);
    this.markDirty(id);
    return s;
  }

  private startTail(s: Session) {
    const def = PROVIDERS[s.provider];
    // A fork leaving its preview of the source: what it showed (perhaps the source's later
    // messages) goes, and its own transcript starts the chat afresh.
    if (s.forkPreview) {
      s.forkPreview = false;
      s.clearChat();
      if (this.openChats.has(s.id)) this.resetChat(s);
      this.markDirty(s.id);
    }
    s.projector = def.projector();
    if (!s.projector) return;
    const claimed = () =>
      new Set([...[...this.sessions.values()].map((x) => x.sessionId), s.term.labels?.[L.forkOf]].filter(Boolean) as string[]);
    // Codex: the open-file check (lsof) names the rollout; the time-window search, which can
    // pick another Codex's rollout in the same folder, is only the fallback after it found none twice.
    const own = () =>
      s.provider === "codex" && !s.sessionId && s.lsofMisses < 2 ? "" : (def.transcriptPath(s.term.cwd, s.sessionId, s.createdMs, claimed()) ?? "");
    // A fork whose CLI hasn't written its own transcript yet (Claude writes it with the first
    // message) shows the conversation it was forked from.
    const from = s.term.labels?.[L.forkOf];
    const resolve = () => {
      const p = own();
      if (from && (!p || !existsSync(p))) {
        const src = def.transcriptPath(s.term.cwd, from, 0, new Set());
        if (src && existsSync(src)) {
          s.forkPreview = true;
          return src;
        }
      }
      s.forkPreview = false;
      return p;
    };
    s.tail?.stop();
    s.tail = new JsonlTail(resolve(), (lines) => this.onLines(s, lines), () => {
      const p = resolve();
      if (p && !s.sessionId && s.provider === "codex") {
        const sid = codexIdFromPath(p);
        // A fork showing its source's rollout must not take the source's id.
        if (sid && !s.forkPreview && sid !== s.term.labels?.[L.forkOf]) this.setSessionId(s, sid);
      }
      return p;
    });
    s.tail.onError = (m) => this.emit("log", m);
    // An ended session (adopted at start-up, an archive restored): read once, not followed, and
    // later, one at a time, so a start-up with many long transcripts isn't held up reading them
    // (opening its chat reads it at once).
    if (s.provider === "agy" && s.term.state !== "live") {
      // Its name and window, as its status line last said them.
      try {
        const last = agyStatus(JSON.parse(readFileSync(sessionHookFile(s.id), "utf8")));
        if (last.id === s.sessionId) this.agyFromStatus(s, last);
      } catch {}
    }
    if (s.term.state !== "live") this.readLater(s);
    else {
      // An open chat is read whole at once (its window is reset next); others a turn at a time.
      if (this.openChats.has(s.id)) s.tail.poll();
      s.tail.start(400);
    }
    if (s.provider === "claude") {
      s.subagents = new ClaudeSubagents(() => s.tail?.file ?? "");
      s.workflows = new ClaudeWorkflows();
    }
  }

  /** Put an ended agent's long chat away when nobody is looking at it: forty of them, held whole,
   * would fill the core's memory. What the sidebar shows stays; the rest is read again on need. */
  private shelve(s: Session) {
    if (s.shelved || s.term.state === "live" || this.openChats.has(s.id) || s.items.size < SHELVE_MIN) return;
    const images: string[] = [];
    for (const it of s.items.values()) for (const p of it.imagePaths ?? []) images.push(p);
    const asks = s.term.labels?.[L.role] === "bot" ? this.lastAsk(s) : undefined;
    const keep = { count: s.items.size, firstUser: s.firstUser(), images, usage: s.projector?.usage, title: s.title, lastText: s.lastText, asks, asksWhat: this.whatAsked(s, asks) };
    // Its outputs kept for Show All go too, giving their room to live agents.
    if (s.projector?.full) releaseOutputs(s.projector.full);
    s.clearChat();
    s.title = keep.title;
    s.lastText = keep.lastText;
    s.projector = undefined;
    s.tail?.stop();
    s.tail = undefined;
    s.shelved = keep;
  }

  /** Its chat back, read again from the transcript, before anything that needs the items. */
  private unshelve(s: Session) {
    if (!s.shelved) return;
    const kept = s.shelved;
    s.shelved = undefined;
    this.startTail(s);
    s.tail?.poll();
    this.resettle(s);
    if (!s.title) s.title = kept.title;
  }

  /** Read again from the transcript: its sub-agent rows come back as written (a background one
   * "running"), so they are settled, and their progress looked up, afresh. */
  private resettle(s: Session) {
    s.subagentsDone.clear();
    s.workflowsDone.clear();
    s.subagentsSettled = false;
    s.shellsSettled = false;
    if (s.term.state !== "live") {
      s.shellsSettled = true;
      this.settleShells(s);
    }
    if (s.term.state !== "live" && s.subagents) {
      s.subagentsSettled = true;
      this.followSubagents(s, "The CLI ended before its sub-agent finished");
    }
  }

  private searchGen = new Map<string, number>();
  private toRead: Session[] = [];
  private readTimer?: NodeJS.Timeout;
  private readLater(s: Session) {
    this.toRead.push(s);
    this.readTimer ??= setTimeout(() => this.readNext(), 0);
  }
  private readNext() {
    this.readTimer = undefined;
    const s = this.toRead.shift();
    if (!s) return;
    if (this.sessions.get(s.id) === s && s.tail && !s.tail.everRead) {
      // A long transcript a turn at a time, the core answering in between.
      if (!s.tail.readSome()) this.toRead.unshift(s);
      else {
        this.resettle(s);
        this.shelve(s);
        this.markDirty(s.id);
      }
    }
    if (this.toRead.length) this.readTimer = setTimeout(() => this.readNext(), 0);
  }

  private setSessionId(s: Session, sid: string) {
    s.sessionId = sid;
    this.hc?.call("terminal.label", { terminal: s.term.address, labels: { [L.session]: sid } }).catch(() => {});
  }

  private onLines(s: Session, raw: string[]) {
    const changed: ChatItem[] = [];
    let latest = 0;
    // A Codex fork: the parent's conversation up to the fork comes first.
    // A Codex thread that went on in a new file after a backtrack: what it kept of the earlier files.
    // An Antigravity fork: the same, as Shepherd noted where it came from.
    const lines =
      s.provider === "codex"
        ? raw.flatMap((l) => [...codexForkPrefix(l), ...codexSegmentPrefix(l), l])
        : s.provider === "agy" && !s.projector?.begun && !s.forkPreview && raw.length
          ? [...agyForkPrefix(raw[0]!, s.sessionId), ...raw]
          : raw;
    // Claude Code went on with this conversation in a new file (after compacting): follow it there.
    if (s.provider === "claude" && s.term.state === "live") {
      for (let i = raw.length - 1; i >= 0; i--) {
        const l = raw[i]!;
        if (!l.includes('"continued-in"')) continue;
        try {
          const next = JSON.parse(l)?.continuedInSessionId;
          if (typeof next === "string" && next !== s.sessionId) setTimeout(() => this.sessions.get(s.id) === s && this.adoptSession(s, next), 0);
        } catch {}
        break;
      }
    }
    let reset = false;
    let sawUser = false;
    let compacted = false;
    for (const line of lines) {
      const upd = s.projector!.push(line);
      if (upd.removes?.length) {
        // Claude Code's /rewind: what came after the point it went back to is gone.
        for (const id of upd.removes) s.items.delete(id);
        s.order = s.order.filter((id) => s.items.has(id));
        s.reindex();
        reset = true;
      }
      for (let it of upd.upserts) {
        const t = it.ts ? Date.parse(it.ts) : NaN;
        if (t > latest) latest = t;
        if (it.kind === "user") it = withTextImages(stripFeed(it));
        // Claude's command rows, but not old ones replayed from transcripts at start.
        if (it.kind === "command" && !s.items.has(it.id) && it.ts && Date.parse(it.ts) > this.startedMs) this.rememberCommand(s.provider, it.text.split(" ")[0]);
        // The projector knows nothing of sub-agent progress: keep what the row had.
        const prev = it.kind === "tool" && (!it.progress || it.workflow) ? s.items.get(it.id) : undefined;
        if (it.kind === "tool" && prev?.kind === "tool") {
          if (prev.progress && !it.progress) it = { ...it, progress: prev.progress };
          if (prev.workflow && it.workflow) it = { ...it, workflow: mergeWorkflow(prev.workflow, it.workflow) };
          // A sub-agent the core paired by its meta file.
          if (prev.sub && !it.sub) it = { ...it, sub: prev.sub };
        }
        it = syncSub(it);
        if (it.kind === "user") sawUser = true;
        if (it.kind === "system" && it.text === "Conversation compacted" && !s.items.has(it.id)) compacted = true;
        if (s.upsert(it)) changed.push(it);
      }
      // (Antigravity names its conversations: that name, over the first message.)
      if (upd.title && !s.agy?.title) s.title = upd.title;
    }
    if (s.provider === "codex" && !s.sessionId && !s.forkPreview && s.projector?.sessionId && s.projector.sessionId !== s.term.labels?.[L.forkOf])
      this.setSessionId(s, s.projector.sessionId);
    // When the transcript last moved: its own dates, so replaying it as ADE starts changes nothing.
    // Undated lines count as now, except in that first replay.
    // (Claude Code also writes notes of its own while it only waits: no sign of work.)
    if (changed.length || s.provider !== "claude") s.lastLinesMs = Date.now();
    const first = s.lastTranscriptMs === 0;
    if (latest) s.lastTranscriptMs = Math.max(s.lastTranscriptMs, Math.min(latest, Date.now()));
    else if (!first) s.lastTranscriptMs = Date.now();
    else s.lastTranscriptMs = 1;
    // A /rewind Claude hasn't written yet (see `cutBefore`); or, taken for a restore, a summary.
    if (s.provider === "claude") {
      if (compacted && this.state.state.rewound?.[s.id]?.guessed) return this.undoGuessedRewind(s);
      if (this.applyRewound(s, sawUser)) reset = true;
    } else if ((s.provider === "pi" || s.provider === "agy") && this.applyRewound(s, sawUser)) reset = true;
    if (s.provider === "pi") this.piFromTranscript(s);
    // A /effort, from ADE or typed in the terminal: its level holds over the start banner's.
    const effortChose = s.provider === "claude" ? s.projector?.effortChoice : undefined;
    if (effortChose && effortChose !== s.effortChoiceSeen) {
      s.effortChoiceSeen = effortChose;
      s.effortSet = true;
      // An earlier /effort's reply, read after ADE changed it again: not taken over the new one.
      if (!this.effortHeld(s, effortChose)) s.effortNow = effortChose;
    }
    if (s.provider === "codex") this.applyCodexSettings(s);
    // A reply since Codex's or Pi's /model names the model it runs: that is the news now.
    if (s.modelAsked && modelNow(s) && modelNow(s) !== s.modelAsked.reply) {
      s.modelAsked = undefined;
      this.markDirty(s.id);
    }
    // A /model that named its model: Resume, Fork and Restore start on it, not the one it began with.
    const chose = s.provider === "claude" ? s.projector?.modelChoice?.id : undefined;
    if (chose && s.term.labels?.[L.model] !== chose && s.term.state === "live") {
      s.term.labels = { ...(s.term.labels ?? {}), [L.model]: chose };
      this.hc?.call("terminal.label", { terminal: s.term.address, labels: { [L.model]: chose } }).catch(() => {});
    }
    if (reset && this.openChats.has(s.id)) this.resetChat(s);
    else if (changed.length && this.openChats.has(s.id)) this.emitItems(s, changed);
    this.markDirty(s.id);
    this.nameBranch(s);
  }

  /** A provisional worktree's branch (ade/work) takes the agent's title, or its first message,
   * once there is one; only while it is the worktree's sole agent. Tried once. */
  private nameBranch(s: Session) {
    const w = this.worktreeOf(s);
    if (!w?.provisional || this.naming.has(w.id)) return;
    const first = s.firstUser();
    const title = s.customTitle || s.title || (first?.kind === "user" ? first.text : "");
    if (!title.trim()) return;
    this.naming.add(w.id);
    const alone = this.inWorktree(w.id).length <= 1;
    (alone ? renameBranch(w, title, this.branchPrefix()) : Promise.resolve(null))
      .then(
        (branch) => {
          if (branch) {
            this.emit("log", `worktree ${w.id}: branch ${w.branch} → ${branch}`);
            // Archived meanwhile: its record must name the branch it can be restored on.
            for (const x of this.state.state.archived) if (x.worktree?.path === w.path && x.worktree.branch === w.branch) x.worktree.branch = branch;
            w.branch = branch;
          }
        },
        (e) => this.emit("log", `worktree rename: ${e.message}`),
      )
      .finally(() => {
        delete w.provisional;
        this.naming.delete(w.id);
        this.state.save();
        this.emit("worktrees", {});
        this.markDirty(s.id);
      });
  }

  private onEvent(msg: any) {
    if (msg.method !== "event") {
      if (msg.method === "missed") this.resync();
      return;
    }
    const { type, terminal, data } = msg.params ?? {};
    const s = [...this.sessions.values()].find((x) => x.term.address === terminal);
    switch (type) {
      case "created":
      case "restarted":
        this.adopt(data);
        break;
      case "status":
        if (s) {
          s.term.status = data.status;
          s.term.status_ms = data.status_ms ?? Date.now();
          if (!agyAwaitsPlan(data.status)) s.planAside = s.planId = undefined;
          if (data.status?.state === "blocked") {
            this.refreshPrompt(s);
            // (Not told as waiting for the user until what it asks was read: see viewState.)
            if (askingAtStart(s)) setTimeout(() => this.sessions.get(s.id) === s && this.markDirty(s.id), STARTING_MS + 50).unref?.();
          } else s.prompt = null;
          // (Looked at again once it has had the time to sign in by itself.)
          if (agySigningIn(s)) setTimeout(() => this.sessions.get(s.id) === s && this.markDirty(s.id), AGY_SIGN_IN_MS + 50).unref?.();
          if (data.status?.state === "idle" && s.pendingPrompt) this.flushPending(s);
        }
        break;
      case "turn":
        if (s) s.term.turn = data.turn;
        break;
      case "title":
        if (s) s.term.title = data.title;
        break;
      case "labels":
        if (s) s.term.labels = data.labels;
        else if (data.record) this.adopt(data.record);
        break;
      case "finished":
      case "lost":
        if (s) {
          s.term.state = type === "finished" ? "finished" : s.term.state;
          // Nothing more will be written: one last read, then no polling until a resume.
          if (s.term.state !== "live") {
            s.tail?.rest();
            // Nobody has its chat open: a long one is put away, as when its chat is left.
            if (!this.openChats.has(s.id)) this.shelveLater(s);
          }
          s.term.exit_code = data.exit_code;
          s.term.finished_ms = data.finished_ms ?? Date.now();
          s.term.status = null;
          s.prompt = null;
          if (this.quitAtStart(s)) void this.readExit(s);
        }
        break;
      case "removed":
        if (s && s.term.address === terminal) {
          // Kept: herdr-core forgot its terminal, the agent stays, ended (Resume starts a new one).
          if (this.state.state.kept?.[s.id]) {
            if (s.term.state === "live") this.endKept(s);
            return;
          }
          // Only forget it when nothing replaced it.
          if (s.term.state !== "live") {
            s.tail?.stop();
            this.sessions.delete(s.id);
            this.emit("agent.removed", { id: s.id });
          }
        }
        return;
    }
    if (s) this.markDirty(s.id);
  }

  private async resync() {
    if (!this.hc) return;
    const res = await this.hc.call("terminal.list", { all: true, labels: { [L.kind]: "agent" } }).catch(() => null);
    for (const t of res?.terminals ?? []) {
      const full = await this.hc.call("terminal.get", { terminal: t.address }).catch(() => t);
      this.adopt(full);
      const s = [...this.sessions.values()].find((x) => x.term.address === t.address);
      if (s) {
        s.term = { ...s.term, ...full };
        this.markDirty(s.id);
      }
    }
  }

  /** Shepherd's own record of each agent's terminal (see `kept` in state.ts), saved when it changes. */
  private keepAgents() {
    const kept = (this.state.state.kept ??= {});
    let changed = false;
    for (const s of this.sessions.values()) {
      if (s.shelved && kept[s.id]?.used) continue;
      const t = s.term;
      const rec: KeptTerm = {
        address: t.address,
        cwd: t.cwd,
        labels: { ...(t.labels ?? {}), [L.kind]: "agent", [L.id]: s.id, [L.provider]: s.provider, ...(s.sessionId ? { [L.session]: s.sessionId } : {}) },
        ...(t.created_ms != null ? { created_ms: t.created_ms } : {}),
        ...(t.state !== "live" ? { finished_ms: t.finished_ms ?? kept[s.id]?.finished_ms ?? Date.now(), exit_code: t.exit_code ?? null } : {}),
        ...(kept[s.id]?.used || this.isUsed(s) ? { used: true as const } : {}),
      };
      if (JSON.stringify(kept[s.id]) !== JSON.stringify(rec)) {
        kept[s.id] = rec;
        changed = true;
      }
    }
    if (changed) this.state.save();
  }

  /** Kept agents that herdr-core has no terminal for: back in the list, ended. */
  private restoreKept() {
    const archived = new Set(this.state.state.archived.map((a) => a.id));
    for (const [id, k] of Object.entries(this.state.state.kept ?? {})) {
      if (this.sessions.has(id)) continue;
      if (archived.has(id)) {
        delete this.state.state.kept![id];
        continue;
      }
      const provider = k.labels?.[L.provider];
      // Kept before ADE knew to leave another machine's terminals alone: dropped.
      if (onOtherMachine(k.address)) {
        delete this.state.state.kept![id];
        continue;
      }
      if (!isProvider(provider)) continue;
      const s = new Session(id, provider, { address: k.address, cwd: k.cwd, labels: k.labels, state: "finished", created_ms: k.created_ms, finished_ms: k.finished_ms ?? Date.now(), exit_code: k.exit_code ?? null });
      this.sessions.set(id, s);
      this.startTail(s);
      this.markDirty(id);
    }
  }

  /** Agents Shepherd knew before it kept records (snoozed, or with turns seen), whose terminals
   * herdr-core forgot: rebuilt from the session their CLI last reported (Claude Code, Pi). */
  private recoverFromHooks() {
    const st = this.state.state;
    const kept = (st.kept ??= {});
    const archived = new Set(st.archived.map((a) => a.id));
    const known = new Set([...Object.keys(st.seenTurn ?? {}), ...(st.asleep ?? [])]);
    let changed = false;
    for (const id of known) {
      if (this.sessions.has(id) || kept[id] || archived.has(id)) continue;
      let info: any;
      try {
        info = JSON.parse(readFileSync(sessionHookFile(id), "utf8"));
      } catch {
        continue;
      }
      const sid = typeof info?.session_id === "string" ? info.session_id : "";
      const path = typeof info?.transcript_path === "string" ? info.transcript_path : "";
      if (!sid || !path || (typeof info.agent_type === "string" && info.agent_type) || !existsSync(path)) continue;
      const provider: ProviderId = /\/antigravity-cli\/brain\//.test(path) ? "agy" : /\/\.pi\/|\/pi\/agent\/sessions\//.test(path) ? "pi" : "claude";
      let cwd = typeof info.cwd === "string" ? info.cwd : "";
      if (!cwd && provider === "pi") {
        try {
          cwd = JSON.parse(readFileSync(path, "utf8").split("\n", 1)[0]!)?.cwd ?? "";
        } catch {}
      }
      if (!cwd) continue;
      const labels: Record<string, string> = { [L.kind]: "agent", [L.id]: id, [L.provider]: provider, [L.session]: sid };
      if (typeof info.model === "string" && info.model) labels[L.model] = info.model;
      if (provider === "agy" && typeof info.model?.id === "string") labels[L.model] = agyModel(info.model.id).model;
      let at = Date.now();
      try {
        at = statSync(path).mtimeMs;
      } catch {}
      kept[id] = { address: `gone-${id.slice(0, 8)}`, cwd, labels, created_ms: at, finished_ms: at, exit_code: null };
      changed = true;
      this.emit("log", `agent ${id}: its terminal is gone; kept from its ${provider} session ${sid}`);
    }
    if (changed) this.state.save();
  }

  /** A kept agent whose terminal herdr-core forgot while it ran: ended now. */
  private endKept(s: Session) {
    s.term = { ...s.term, state: "finished", finished_ms: s.term.finished_ms ?? Date.now() };
    this.markDirty(s.id);
  }

  /** Periodic work: prompt detection for CLIs without status, session switches, initial prompts. */
  /** A blank agent nobody came back to (the app quit while it was open, or another device made
   * it): gone after a day, or 10 minutes after its CLI ended. */
  private dropStaleBlanks() {
    const now = Date.now();
    for (const s of this.sessions.values()) {
      if (s.discarding || !this.isBlank(s) || s.prompt) continue;
      const ended = s.term.state !== "live";
      if (now - s.createdMs < (ended ? 10 * 60_000 : 24 * 3600_000)) continue;
      if (ended && now - (s.term.finished_ms ?? s.createdMs) < 10 * 60_000) continue;
      this.discardBlank(s.id).catch(() => {});
    }
  }

  /** Claude Code's settings changed (a model's window, where it compacts): each of its meters says so now. */
  private followSettings() {
    if (!claudeChanged()) return;
    for (const s of this.sessions.values()) if (s.provider === "claude") this.markDirty(s.id);
  }

  private housekeeping() {
    if (!this.connected) return;
    this.followSettings();
    this.keepAgents();
    this.dropStaleBlanks();
    this.followSetups();
    // Before the workers: one that only waits on its helpers hasn't finished.
    this.followBackgroundWaits();
    this.followWorkers();
    void this.followLooks(Date.now()).catch((e) => this.emit("log", `looks: ${e.message}`));
    this.followAsks();
    this.followHush();
    this.followReminders();
    this.followDays();
    this.followTurns();
    this.followForks();
    this.followQueues();
    this.swarms.tick();
    for (const s of this.sessions.values()) {
      if (s.term.state !== "live") {
        if (!s.shellsSettled) {
          s.shellsSettled = true;
          this.settleShells(s);
        }
        // Its background sub-agents ended with it: a last look, then settle what still runs.
        if (s.subagents && !s.subagentsSettled) {
          s.subagentsSettled = true;
          this.followSubagents(s, "The CLI ended before its sub-agent finished");
        }
        continue;
      }
      if (s.tasks.size && s.term.created_ms) this.settleShells(s, s.term.created_ms);
      const def = PROVIDERS[s.provider];
      if (!def.reportsStatus && s.provider !== "shell") {
        // Codex: look for a menu on screen when the transcript is quiet.
        if (Date.now() - s.lastLinesMs > 1500) this.refreshPrompt(s, true);
      } else if (s.term.status?.state === "blocked") {
        this.refreshPrompt(s);
      } else if (asksUser(s)) {
        // A tool that asks the user (a plugin's question, Pi's ask_user_question) while the CLI
        // still says it is working: its menu is on screen all the same.
        this.refreshPrompt(s, true);
      } else if (s.prompt && s.term.status?.state !== "blocked" && !s.rewinding) {
        // Answered: the asking tool is done.
        s.prompt = null;
        this.markDirty(s.id);
      }
      // Its effort, Plan mode and goal footer, while its chat is open: one read every few seconds.
      // While it works, each pass (1.5 s): its status line moves on.
      const working = this.viewState(s) === "working";
      // Pi's screen is read only while it works (for its streamed thinking).
      const reads = s.provider === "claude" || s.provider === "codex" || ((s.provider === "pi" || s.provider === "agy") && working);
      if (reads && this.openChats.has(s.id) && Date.now() - s.screenMs > (working ? 1000 : 4000)) this.lookAtScreen(s);
      else if (s.activityNow && (!this.openChats.has(s.id) || !working)) {
        s.activityNow = undefined;
        this.markDirty(s.id);
      }
      // Claude Code's /rewind, until it is answered (wherever it was).
      if (s.rewinding) this.followRewind(s);
      this.checkSessionSwitch(s);
      if (s.provider === "agy") this.agyTick(s, working);
      if (s.pendingPrompt) this.maybeFlush(s);
      if (s.subagents) this.followSubagents(s);
    }
  }

  /** Put each running Agent call's sub-agent progress on its row. With `settle`, background rows
   * still running afterwards end as stopped; they also do after 15 quiet minutes. */
  private followSubagents(s: Session, settle?: string) {
    if (s.workflows) this.followWorkflows(s, settle && "The CLI ended before its workflow finished");
    // Running calls, and finished ones once (a quick sub-agent, or rows rebuilt after a restart).
    const calls: string[] = [];
    for (const it of s.items.values()) {
      if (it.kind !== "tool" || (it.name !== "Agent" && it.name !== "Task")) continue;
      if (it.status === "running" || (!settle && s.projector?.mateSince?.(it.id) !== undefined)) calls.push(it.id);
      else if (!it.progress && !s.subagentsDone.has(it.id)) {
        calls.push(it.id);
        s.subagentsDone.add(it.id);
      }
    }
    if (!calls.length) return;
    const changed: ChatItem[] = [];
    const stop = (row: Extract<ChatItem, { kind: "tool" }>, why: string) => {
      const next: ChatItem = syncSub({ ...row, status: "error", result: why, resultChars: undefined });
      if (s.upsert(next)) changed.push(next);
    };
    const known = new Map<string, string>();
    for (const id of calls) {
      const ref = (s.items.get(id) as { sub?: { ref: string } }).sub?.ref;
      if (ref?.startsWith("claude:")) known.set(id, ref.slice(7));
    }
    const was = new Map(calls.map((id) => [id, (s.items.get(id) as { status?: string }).status]));
    const seen = new Set(calls.filter((c) => s.subagents!.agentOf(c)));
    for (const [call, p] of s.subagents!.scan(calls, known)) {
      const row = s.items.get(call);
      if (row?.kind !== "tool") continue;
      let next: Extract<ChatItem, { kind: "tool" }> = { ...row, progress: { tools: p.tools, last: p.last } };
      // A background sub-agent's row runs until the sub-agent ends its turn; its reply is the result.
      if (p.done && row.status === "running") {
        next.status = "done";
        Object.assign(next, toolOutput(s.projector?.full ?? new Map(), call, p.summary ?? ""));
      }
      // A teammate that had gone idle works again (another teammate, or the user in the terminal, wrote to it).
      else if (p.done === false && row.status === "done" && seen.has(call) && !settle && s.projector?.mateSince?.(call) !== undefined)
        next = { ...next, status: "running", result: undefined, resultChars: undefined };
      // Its result named no sub-agent (an older CLI): the meta file that names the call does.
      const agentId = next.sub ? undefined : s.subagents!.agentOf(call);
      if (agentId) next.sub = { ref: `claude:${agentId}` };
      next = syncSub(next);
      if (s.upsert(next)) changed.push(next);
    }
    for (const call of calls) {
      const row = s.items.get(call);
      if (row?.kind !== "tool" || row.status !== "running" || !s.projector?.background?.has(call)) continue;
      // When it last got something to do (its row's start, or a teammate's latest message).
      const since = Math.max(Date.parse(row.ts ?? "") || 0, s.projector.mateSince?.(call) ?? 0);
      const age = since ? Date.now() - since : 0;
      if (settle) stop(row, settle);
      // The CLI it ran in ended, and this one resumed the conversation.
      else if (since && since < (s.term.created_ms ?? 0)) stop(row, "The CLI ended before its sub-agent finished");
      // (No transcript of its own to be found: its age.)
      else if (((quiet) => quiet > SUB_QUIET_MS && !this.runsSince(s, Date.now() - quiet, quiet))(Math.min(s.subagents!.quietMs(call) ?? age, since ? age : Infinity))) stop(row, "Its sub-agent stopped writing for 15 minutes");
    }
    // A sub-agent's state is in the agent's view too (its tasks).
    if (changed.some((c) => c.kind === "tool" && was.get(c.id) !== c.status && s.tasks.has(c.id))) this.markDirty(s.id);
    if (changed.length && this.openChats.has(s.id)) this.emitItems(s, changed);
  }

  /** Put each running Workflow call's phases and agents on its row, from the run's folder; the run's
   * final file, once written, settles it. With `settle`, rows still running afterwards end as
   * stopped; they also do after 15 quiet minutes. */
  private followWorkflows(s: Session, settle?: string) {
    const changed: ChatItem[] = [];
    for (const it of s.items.values()) {
      if (it.kind !== "tool" || !it.workflow || it.workflow.final) continue;
      const running = it.status === "running";
      // An ended one is looked at once: its final file has the totals and the whole result.
      if (!running) {
        if (s.workflowsDone.has(it.id)) continue;
        s.workflowsDone.add(it.id);
      }
      const look = s.workflows!.look(it.id, it.workflow, running);
      let next: Extract<ChatItem, { kind: "tool" }> = look ? { ...it, workflow: look.workflow } : it;
      if (look?.workflow.final) {
        const ok = look.workflow.status === "completed";
        next.status = ok ? "done" : "error";
        // No result in the file: the notification's stays.
        const result = look.result ?? (ok ? undefined : "Stopped");
        if (result !== undefined) Object.assign(next, toolOutput(s.projector?.full ?? new Map(), it.id, result));
        s.projector?.finalized?.add(it.id);
      } else if (running && s.projector?.background?.has(it.id)) {
        const why = settle ?? (Date.parse(it.ts ?? "") < (s.term.created_ms ?? 0) ? "The CLI ended before its workflow finished" : undefined) ?? ((s.workflows!.quietMs(it.id) ?? (it.ts ? Date.now() - Date.parse(it.ts) : 0)) > 15 * 60_000 ? "Its workflow stopped writing for 15 minutes" : undefined);
        if (why) {
          const last = s.workflows!.look(it.id, next.workflow!, false) ?? { workflow: next.workflow! };
          next = { ...next, status: "error", result: why, resultChars: undefined, workflow: { ...last.workflow, status: "stopped" } };
        }
      }
      if (next !== it && s.upsert(next)) changed.push(next);
    }
    if (changed.length && this.openChats.has(s.id)) this.emitItems(s, changed);
  }

  /** Send the first message once the CLI is ready for input. */
  /** A CLI just started that hasn't said it is there: what is typed now can lose its Enter. (One
   * that never says so is taken as ready after half a minute.) */
  private notReady(s: Session): boolean {
    // (A fork of Antigravity's isn't one until its /fork is done: a message before that would go to the source.)
    if (this.agyForking(s)) return true;
    // (Its folder's trust question is up, and being answered: also on a very slow start.)
    if (askingAtStart(s) || (s.provider === "claude" && !s.prompt && s.term.status?.state === "blocked" && !saidSession(s))) return true;
    return PROVIDERS[s.provider].reportsStatus && !s.term.status?.state && Date.now() - s.createdMs < START_SLOW_MS;
  }

  private async maybeFlush(s: Session) {
    if (s.flushing) return;
    if (PROVIDERS[s.provider].reportsStatus) {
      if (this.viewState(s) === "idle" && !this.notReady(s)) this.flushPending(s);
      return;
    }
    // Codex reports no status: wait for its composer on screen, never send into a menu.
    if (Date.now() - s.createdMs < 1500 || s.prompt) return;
    s.flushing = true;
    try {
      const r = await this.hc!.call("terminal.read", { terminal: s.term.address });
      const text: string = r.text ?? "";
      const menu = parsePrompt(text);
      const ready = !menu && (/^\s*›/m.test(text) || /context left|send\s+⏎|⏎ send/i.test(text));
      if (ready) await this.flushPending(s);
    } catch {
    } finally {
      s.flushing = false;
    }
  }

  /** Codex 0.179 writes a backtrack (Esc Esc in its terminal) as a new file of the same thread,
   * starting where the conversation went back to: read the thread again from it. */
  private followSegment(s: Session) {
    const file = s.tail?.file;
    if (!s.sessionId || !file || s.term.state !== "live") return;
    const every = this.openChats.has(s.id) || Date.now() - s.lastSendMs < 120_000 ? 3000 : 30_000;
    if (Date.now() - s.segmentCheckMs < every) return;
    s.segmentCheckMs = Date.now();
    let next: string | undefined;
    try {
      next = codexNewSegment(s.sessionId, file);
    } catch {
      return;
    }
    if (!next) return;
    this.emit("log", `agent ${s.id}: thread ${s.sessionId} goes on in ${next.slice(next.lastIndexOf("/") + 1)}`);
    s.clearChat();
    this.startTail(s);
    if (this.openChats.has(s.id)) this.resetChat(s);
    this.markDirty(s.id);
  }

  /** Follow the CLI to a new session: Claude's /clear and compaction, Pi's /new, Codex's /new. */
  private async checkSessionSwitch(s: Session) {
    const def = PROVIDERS[s.provider];
    // Claude and Pi report every switch to the hook file; Codex reports each finished turn's thread.
    const hooked = s.provider === "codex" ? this.readCodexNotify(s) : this.readSessionHook(s);
    if (def.sessionHook) return;
    if (hooked) return;
    if (s.provider === "codex") this.followSegment(s);
    if (Date.now() - s.switchCheckMs < 3000 || s.switchChecking) return;
    // Codex starts a new thread only when told something (a message, /new): once it has one, look
    // for a switch only in the two minutes after a send, not every 3 s for as long as it lives.
    if (s.provider === "codex" && s.sessionId && Date.now() - s.lastSendMs > 120_000) return;
    s.switchCheckMs = Date.now();
    s.switchChecking = true;
    try {
      await this.lookForSwitch(s);
    } finally {
      s.switchChecking = false;
    }
  }

  private async lookForSwitch(s: Session) {
    const claimed = new Set([...this.sessions.values()].filter((x) => x !== s).map((x) => x.sessionId).filter(Boolean) as string[]);
    const alive = () => this.sessions.get(s.id) === s && s.term.state === "live";
    if (!s.pid) {
      const t = await this.hc!.call("terminal.get", { terminal: s.term.address }).catch(() => null);
      s.pid = t?.foreground?.pid ?? t?.pid;
      if (!alive()) return;
    }
    if (s.provider === "codex") {
      if (!s.pid) return;
      const path = await codexOpenRollout(s.pid);
      if (!alive()) return;
      const sid = path && codexIdFromPath(path);
      // Count a miss only when a rollout should exist by now, or when lsof cannot run at all.
      if (path === null) s.lsofMisses = 2;
      else if (!path && s.sentAny) s.lsofMisses++;
      // Codex closes its rollout between writes, so lsof often sees nothing. A new rollout in this
      // folder holding the exact text ADE just sent is this agent's new thread (after /new).
      let found = sid;
      // An image-only message has no text to tell its session file from another one in the folder.
      if (!found && s.lastSent?.text.trim() && Date.now() - s.lastSent.ms < 120_000) {
        const own = s.sessionId ? new Set([...claimed, s.sessionId]) : claimed;
        const p = discoverCodexRollout(s.term.cwd, s.lastSent.ms, own, s.lastSent.text);
        found = p && codexIdFromPath(p);
        if (found) s.lastSent = undefined;
      }
      // Codex can touch an older rollout after /new, so these guesses only move forward; going
      // back (/resume of an older thread) is left to notify, which names the thread that ran.
      if (found && s.sessionId && !this.codexNewer(found, s.sessionId)) found = undefined;
      if (found && found !== s.sessionId && !claimed.has(found) && found !== s.term.labels?.[L.forkOf]) {
        if (!s.sessionId) {
          this.setSessionId(s, found);
          this.startTail(s);
        } else this.switchSession(s, found);
      }
    }
  }

  /** Codex: whether thread `a`'s rollout was created after thread `b`'s. */
  private codexNewer(a: string, b: string): boolean {
    const born = (id: string) => {
      const p = codexRolloutPath(id);
      try {
        return p ? statSync(p).birthtimeMs : 0;
      } catch {
        return 0;
      }
    };
    return born(a) > born(b);
  }

  /** Applies the session the CLI last reported to its hook file. True when it changed the session. */
  private readSessionHook(s: Session): boolean {
    const file = sessionHookFile(s.id);
    let mtime = 0;
    try {
      mtime = statSync(file).mtimeMs;
    } catch {
      return false;
    }
    if (mtime <= s.hookMtime) return false;
    s.hookMtime = mtime;
    try {
      const info = JSON.parse(readFileSync(file, "utf8"));
      const sid = typeof info.session_id === "string" ? info.session_id : undefined;
      // Claude Code also starts sessions of its own agents in the same process (agent_type set);
      // they write no transcript of the conversation: not the agent's session.
      if (typeof info.agent_type === "string" && info.agent_type) {
        if (sid && sid === s.sessionId) this.recoverClaude(s);
        return false;
      }
      const changed = this.adoptSession(s, sid);
      if (s.provider === "agy") this.agyFromStatus(s, agyStatus(info));
      return changed;
    } catch {
      return false;
    }
  }

  /** What Antigravity's status line says it runs with: its model, effort and mode are that now, however
   * they were changed, and Resume, Fork and Restore start on them. */
  private agyFromStatus(s: Session, now: AgyStatus) {
    const before = JSON.stringify([s.agy, s.effortNow, s.modeNow, s.title]);
    s.agy = now;
    if (now.title && now.id && now.id === s.sessionId) s.title = now.title;
    if (now.model) this.labelOnce(s, L.model, now.model);
    s.effortNow = now.effort;
    if (now.effort) this.labelOnce(s, L.effort, now.effort);
    // A model that takes none: the last one's goes, or Resume would ask for it.
    else if (now.model && s.term.labels?.[L.effort] && knownModels()?.agy?.models.some((m) => m.id === now.model && !m.efforts?.length)) this.labelOnce(s, L.effort, "");
    // (Started to ask nothing, it goes on so whatever mode it is in.)
    if (s.term.labels?.[L.mode] !== "always-proceed") {
      s.modeNow = MODES.agy!.options.find((o) => o.id === now.mode)?.label ?? now.mode;
      if (MODES.agy!.options.some((o) => o.id === now.mode)) this.labelOnce(s, L.mode, now.mode);
    }
    if (JSON.stringify([s.agy, s.effortNow, s.modeNow, s.title]) !== before) this.markDirty(s.id);
  }

  /** An Antigravity fork that still has its source open (see `forkArgv`). */
  private agyForking(s: Session): boolean {
    return s.provider === "agy" && s.term.state === "live" && !s.sessionId && !!s.term.labels?.[L.forkOf];
  }

  private agyTick(s: Session, working: boolean) {
    // Its /fork, once the source is open and at rest; again if it wasn't taken.
    if (this.agyForking(s) && s.term.status?.state === "idle" && !s.prompt && !s.typing && s.forkTries < 3 && Date.now() - s.forkSentMs > 10_000) {
      s.forkSentMs = Date.now();
      s.forkTries++;
      void this.inOrder(s, () => this.needHc().call("terminal.send", { terminal: s.term.address, text: "/fork", force: false })).catch((e) => this.emit("log", `fork ${s.id}: ${e.message}`));
      if (s.forkTries === 3) setTimeout(() => this.sessions.get(s.id) === s && this.agyForking(s) && this.emit("notice", { text: `Antigravity didn't fork “${this.view(s).title.replace(/ \(fork\)$/, "")}”. Archive the copy and try again.`, tone: "error" }), 10_000);
    }
    // Stopped mid-call: agy writes nothing of it, so the row would run for ever.
    const p = s.projector as AgyProjector | undefined;
    if (working || s.prompt || !p?.unanswered || !["idle", "done"].includes(s.term.status?.state ?? "")) return void (s.restedMs = 0);
    s.restedMs ||= Date.now();
    if (Date.now() - s.restedMs < 3000) return;
    const changed = p.endTurn().filter((it) => s.upsert(it));
    if (!changed.length) return;
    this.markDirty(s.id);
    if (this.openChats.has(s.id)) this.emitItems(s, changed);
  }

  /** An agent taken to a Claude session with no transcript (an internal agent's, before Shepherd
   * knew to skip those): back to the conversation, the newest unclaimed transcript in its folder
   * written since it started, followed on through its continued-in records. */
  private recoverClaude(s: Session) {
    if (s.provider !== "claude" || !s.sessionId || existsSync(claudeTranscriptPath(s.term.cwd, s.sessionId))) return;
    const claimed = new Set([...this.sessions.values()].filter((x) => x !== s).map((x) => x.sessionId).filter(Boolean) as string[]);
    const dir = join(claudeProjectsDir(), claudeSlug(s.term.cwd));
    let best: { id: string; at: number } | undefined;
    try {
      for (const f of readdirSync(dir)) {
        if (!f.endsWith(".jsonl")) continue;
        const id = f.slice(0, -6);
        if (claimed.has(id)) continue;
        const at = statSync(join(dir, f)).mtimeMs;
        if (at >= s.createdMs && (!best || at > best.at)) best = { id, at };
      }
    } catch {}
    if (!best) return;
    let id = best.id;
    for (let i = 0; i < 8; i++) {
      const next = claudeContinuedIn(join(dir, `${id}.jsonl`));
      if (!next || claimed.has(next) || !existsSync(join(dir, `${next}.jsonl`))) break;
      id = next;
    }
    this.emit("log", `agent ${s.id}: session ${s.sessionId} has no transcript; back to ${id}`);
    this.switchSession(s, id);
  }

  /** Codex: the newest thread that finished a turn in this process and has a rollout (skips
   * internal threads such as title generation). True when it changed the session. */
  private readCodexNotify(s: Session): boolean {
    const dir = codexNotifyDir(s.id);
    let mtime = 0;
    try {
      mtime = statSync(dir).mtimeMs;
    } catch {
      return false;
    }
    if (mtime <= s.hookMtime) return false;
    s.hookMtime = mtime;
    try {
      const threads = readdirSync(dir)
        .map((name) => ({ name, at: statSync(join(dir, name)).mtimeMs }))
        .sort((x, y) => y.at - x.at);
      for (const t of threads) {
        const p = codexRolloutPath(t.name);
        // A /review or a sub-agent ends its turns too: not a thread to follow.
        if (p && codexIsUserRollout(p)) return this.adoptSession(s, t.name);
      }
    } catch {}
    return false;
  }

  private adoptSession(s: Session, sid: string | undefined): boolean {
    if (!sid || sid === s.sessionId || sid === s.term.labels?.[L.forkOf]) return false;
    if (s.provider === "agy") this.noteAgyFork(sid, s.sessionId ?? s.term.labels?.[L.forkOf]);
    if ([...this.sessions.values()].some((x) => x !== s && x.sessionId === sid)) return false;
    if (!s.sessionId) {
      this.setSessionId(s, sid);
      this.startTail(s);
      this.markDirty(s.id);
    } else this.switchSession(s, sid);
    return true;
  }

  /** Where a new Antigravity conversation came from: read only if its transcript starts midway, as a
   * fork's does (see `agyForkPrefix`), whether Shepherd or the user forked it. */
  private noteAgyFork(sid: string, from: string | undefined) {
    const all = agyForks();
    const file = agyTranscriptPath(sid);
    if (!from || from === sid || all[sid] || (file && existsSync(file))) return;
    try {
      const at = agyForksFile();
      mkdirSync(dirname(at), { recursive: true });
      // The latest thousand: more than anyone keeps open.
      writeFileSync(`${at}.tmp`, JSON.stringify(Object.fromEntries([...Object.entries(all), [sid, `${from}#${sizeOf(agyTranscriptPath(from))}`]].slice(-1000))), { mode: 0o600 });
      renameSync(`${at}.tmp`, at);
    } catch (e) {
      this.emit("log", `forks: ${(e as Error).message}`);
    }
  }

  private switchSession(s: Session, sid: string) {
    this.emit("log", `agent ${s.id}: session ${s.sessionId ?? "-"} -> ${sid}`);
    this.setSessionId(s, sid);
    s.clearChat();
    this.startTail(s);
    if (this.openChats.has(s.id)) this.resetChat(s);
    this.markDirty(s.id);
  }

  private async refreshPrompt(s: Session, requireMarker = false) {
    // One screen read at a time: a slow hc never gets a pile of them.
    if (!this.hc || s.term.state !== "live" || s.reading) return;
    s.reading = true;
    try {
      const r = await this.hc.call("terminal.read", { terminal: s.term.address });
      this.noteScreen(s, r.text ?? "");
      let card = parsePrompt(r.text ?? "");
      if (card && requireMarker && !card.options.some((o) => o.selected)) card = null;
      if (card && requireMarker && !/enter|esc|confirm|cancel|\?|approve|allow|sign in|continue/i.test(`${card.question} ${card.hint ?? ""}`)) card = null;
      // (No menu is up then: what looks like one is a message of two lines, "> …", in its chat.)
      if (s.provider === "agy" && agyAwaitsPlan(s.term.status)) card = s.planAside ? null : agyPlan((s.planId ??= randomBytes(4).toString("hex")));
      if (card && (await this.trusted(s, card))) card = null;
      const before = JSON.stringify(s.prompt);
      card = this.numbered(s, card);
      s.prompt = card;
      if (JSON.stringify(card) !== before) this.markDirty(s.id);
    } catch {
    } finally {
      s.reading = false;
    }
  }

  /** `card` with the id of its asking: kept while the same question stays up, another once it was answered,
   * whatever its words ("Do you want to make this edit to a.ts?" comes again for the next edit). */
  private numbered(s: Session, card: PromptCard | null, now = Date.now()): PromptCard | null {
    if (!card) return null;
    const spent = s.spent;
    const lingers = !!spent && now - spent.at < SPENT_LINGERS_MS && sameQuestion(spent.question, card.question);
    // (Answered a moment ago and still on the screen: the old one, until the CLI has drawn over it.)
    if (lingers) {
      setTimeout(() => void this.refreshPrompt(s, !PROVIDERS[s.provider].reportsStatus), spent.at + SPENT_LINGERS_MS - now + 50).unref?.();
      return { ...card, id: spent.id };
    }
    const up = s.prompt?.id && s.prompt.id !== spent?.id && sameQuestion(s.prompt.question, card.question) ? s.prompt.id : undefined;
    return { ...card, id: up ?? randomBytes(4).toString("hex") };
  }

  /** Whether `card` asks to trust the folder Shepherd started this Claude Code in: answered yes, and shown
   * to nobody. Still there after three tries, it is a card like any other. Only before Claude Code has
   * told its session in this terminal: it asks first, and what is on screen later may be anyone's words. */
  private async trusted(s: Session, card: PromptCard): Promise<boolean> {
    if (s.provider !== "claude" || s.term.labels?.[L.kind] !== "agent" || !s.term.cwd || saidSession(s)) return false;
    const yes = trustYes(card, s.term.cwd);
    if (!yes) return false;
    if (s.trusting?.terminal !== s.term.address) s.trusting = { terminal: s.term.address, tries: 0, at: 0 };
    const t = s.trusting;
    // (It takes a moment to go.)
    if (Date.now() - t.at < 1200) return true;
    if (t.tries >= 3) return false;
    t.tries++;
    t.at = Date.now();
    const press = (keys: string[]) => this.hc!.call("terminal.keys", { terminal: s.term.address, keys });
    if (yes.keys.at(-1) !== "enter") {
      await press(yes.keys);
      return true;
    }
    // Moved to first, and Return only once it is seen there: the user may press an arrow too, and the other
    // option ends Claude Code.
    if (!yes.selected) {
      await press(yes.keys.slice(0, -1));
      await new Promise((r) => setTimeout(r, 150));
      const now = parsePrompt((await this.hc!.call("terminal.read", { terminal: s.term.address })).text ?? "");
      if (!now || saidSession(s) || !trustYes(now, s.term.cwd)?.selected) return true;
    }
    await press(["enter"]);
    return true;
  }

  /** The first message, waiting for the CLI: in memory and in the state file (see `adopt`). */
  private setPending(s: Session, text: string | undefined) {
    s.pendingPrompt = text;
    const pending = { ...(this.state.state.pending ?? {}) };
    if (text) pending[s.id] = text;
    else delete pending[s.id];
    this.state.state.pending = pending;
    this.state.save();
  }

  private async flushPending(s: Session) {
    const text = s.pendingPrompt;
    if (!text || !this.hc) return;
    // In a new worktree the first message waits for its setup (installs and the like) to end.
    if (this.setupRunning(this.worktreeOf(s)?.id)) return;
    // Its swarm is paused: so does the message.
    if (this.swarms.holds(s.id)) return;
    s.pendingPrompt = undefined;
    const withImages = s.pendingImages;
    const hc = this.hc;
    try {
      // In order: a message sent meanwhile (no longer queued behind it) waits for it to be typed.
      await this.inOrder(s, async () => {
        if (withImages) await this.pasteAndSubmit(s, [...withImages.images.map(pathArg), withImages.text].filter((x) => x.trim()));
        else await hc.call("terminal.send", { terminal: s.term.address, text: this.agyNames(s, text) });
      });
      s.pendingImages = undefined;
      s.sentAny = true;
      s.tail?.lookSoon();
      s.lastSendMs = Date.now();
      s.lastSent = { text, ms: Date.now() };
      this.setPending(s, undefined);
    } catch (e: any) {
      this.emit("log", `initial prompt failed: ${e.message}`);
      s.pendingPrompt = text;
    }
  }

  viewState(s: Session): AgentState {
    if (s.term.state !== "live") return "ended";
    // (Claude Code's own menus, like the /rewind ADE opened, don't report as blocked.)
    if (s.prompt && (s.term.status?.state === "blocked" || !PROVIDERS[s.provider].reportsStatus || s.rewinding || asksUser(s))) return "blocked";
    const st = s.term.status?.state;
    if (agySigningIn(s) || askingAtStart(s)) return "starting";
    // Its plan was put aside: its input is open, with nothing to pick.
    if (s.provider === "agy" && s.planAside && !s.prompt && agyAwaitsPlan(s.term.status)) return "done";
    // Replied, and only waiting on its background work: its prompt is open, as the terminal shows.
    if (st === "working" && s.bgWaiting) return "done";
    if (st === "working" || st === "blocked" || st === "idle" || st === "done" || st === "error") return st as AgentState;
    if (!PROVIDERS[s.provider].reportsStatus) {
      const t = s.projector?.turnState;
      if (t === "working") return "working";
      if (t === "done") return "done";
      return Date.now() - s.createdMs < 4000 && !s.items.size ? "starting" : "idle";
    }
    return Date.now() - s.createdMs < 4000 ? "starting" : "idle";
  }

  /** No message yet: a coding agent (not a terminal, not one Shepherd or a worktree runs) with no
   * title, no first user message and nothing queued. */
  private isBlank(s: Session, firstUser = (s.firstUser() ?? s.shelved?.firstUser) as any): boolean {
    if (s.provider === "shell" || s.term.labels?.[L.role] || s.term.labels?.[L.dispatcher]) return false;
    if (this.isUsed(s, firstUser) || this.state.state.kept?.[s.id]?.used) return false;
    // Its transcript is still to be read (a core just started reads them one after another): not known yet.
    return !s.tail?.unread;
  }
  /** It has had a message, as far as is known now: any sign will do, as a transcript may be gone, packed
   * away by its CLI, or begin with what a compaction kept. */
  private isUsed(s: Session, firstUser = (s.firstUser() ?? s.shelved?.firstUser) as any): boolean {
    if ((s.term.turn ?? 0) > 0 || (this.state.state.seenTurn?.[s.id] ?? 0) > 0 || s.shelved || s.lastText || s.toolCount > 0) return true;
    return !!(s.written || s.pendingPrompt || s.customTitle || s.title || firstUser || this.state.state.queue?.[s.id]?.length);
  }

  /** Drops an agent that never got a message (the user left it): no archive entry, its terminal
   * gone. One written to since, or asking something, stays. */
  async discardBlank(id: string) {
    const s = this.sessions.get(id);
    if (!s) return { discarded: false };
    if (s.prompt || !this.isBlank(s)) {
      // The app has taken it off its list already: it is told that it stays.
      this.markDirty(id);
      return { discarded: false };
    }
    s.discarding = true;
    try {
      await this.archive(id, { forget: true });
    } finally {
      s.discarding = false;
    }
    return { discarded: this.sessions.get(id) !== s };
  }

  view(s: Session): AgentView {
    const def = PROVIDERS[s.provider];
    const state = this.viewState(s);
    const wt = this.worktreeOf(s);
    const turn = s.term.turn ?? 0;
    const seen = this.state.state.seenTurn[s.id] ?? 0;
    const swarm = this.swarms.tag(s.id, turn);
    const firstUser = (s.firstUser() ?? s.shelved?.firstUser) as any;
    const working = state === "working" || state === "starting";
    if (!working) {
      s.workingSince = undefined;
      // (Asking something, its turn isn't over.)
      if (state !== "blocked") s.restedAt = Date.now();
    } else if (!s.workingSince) {
      // The turn's message, when the transcript has it and it is recent; else now. (One from before it last
      // rested began another turn: this one's isn't read yet.)
      const last: any = s.lastUser(200);
      const t = last?.ts ? Date.parse(last.ts) : NaN;
      s.workingSince = !Number.isNaN(t) && Date.now() - t < 6 * 3600_000 && t >= (s.restedAt ?? 0) - 2_000 ? t : Date.now();
    }
    const scratch = !wt && this.isScratch(s.term.cwd);
    const answering = s.term.labels?.[L.role] === "bot" && this.answersAsk(s);
    const { hush, reminding, dreams } = this.hushed(s);
    const asks = s.term.labels?.[L.role] === "bot" && (!working || dreams) && !(answering && this.state.state.asks?.some((a) => a.to === s.id)) ? this.asksNow(s) : undefined;
    const fresh = (state === "done" || state === "ended" || state === "idle") && turn > seen && !swarm?.quiet && !answering && !hush;
    const marked = !!this.state.state.markedUnread?.includes(s.id);
    // The bot is Shepherd (one started before it had that name is still labelled "Bot").
    const botTitle = s.term.labels?.[L.role] === "bot" && s.customTitle === "Bot" ? "Shepherd" : undefined;
    const title =
      botTitle ||
      s.customTitle ||
      s.title ||
      (firstUser?.text ? firstUser.text.split("\n")[0].slice(0, 60) : "") ||
      (s.provider === "shell" ? "Terminal" : `New ${def.label} session`);
    return {
      id: s.id,
      titled: !!botTitle || (!!(s.customTitle || (s.title && firstUser?.text)) && !saysMessage(title, firstUser?.text)) || undefined,
      terminal: s.term.address,
      provider: s.provider,
      providerLabel: def.label,
      model: s.term.labels?.[L.model],
      usage: this.usageOf(s),
      modelChoice: s.provider === "claude" ? s.projector?.modelChoice : s.provider === "agy" ? s.agy?.model && { id: s.agy.model, label: s.agy.modelLabel ?? s.agy.model } || undefined : s.modelAsked ? { id: s.modelAsked.id, label: s.modelAsked.id } : undefined,
      modeLabel: s.modeNow ?? MODES[s.provider]?.options.find((m) => m.id === s.term.labels?.[L.mode])?.label,
      effort: s.provider === "claude" || s.provider === "codex" || s.provider === "agy" ? (s.effortNow ?? s.term.labels?.[L.effort]) || undefined : undefined,
      fast: (s.provider === "codex" && (s.projector?.settings?.fast ?? s.term.labels?.[L.fast] === "1")) || undefined,
      goal: this.goalOf(s),
      todos: this.todosOf(s),
      tasks: this.tasksOf(s),
      waiting: this.waitsOnHelpers(s) || undefined,
      waitsFor: this.waitsFor(s),
      plan: (s.provider === "codex" && s.planNow) || undefined,
      cwd: s.term.cwd,
      realCwd: s.term.cwd && realSoon(s.term.cwd) !== s.term.cwd ? realSoon(s.term.cwd) : undefined,
      project: wt ? basename(wt.repo) : scratch ? "Scratch" : projectName(s.term.cwd),
      scratch: scratch || undefined,
      worktree: wt ? { id: wt.id, branch: wt.branch, repo: wt.repo, repoName: basename(wt.repo), path: wt.path } : undefined,
      role: (["setup", "service", "bot", "script"] as const).find((r) => r === s.term.labels?.[L.role]),
      dispatched: !!this.ours(s.term.labels) || undefined,
      by: s.term.labels?.[L.dispatcher],
      workProject: (this.ours(s.term.labels) && s.term.labels?.[L.project]) || this.state.state.managed?.[s.id]?.project,
      asks,
      asksWhat: this.whatAsked(s, asks),
      answering: answering || undefined,
      look: this.lookView(s.id),
      hush,
      reminding,
      dreams,
      result: s.provider === "shell" ? undefined : this.resultOf(s.id),
      asking: this.asking(s.id),
      unasked: this.state.state.stoppedAsks?.some((a) => a.from === s.id) ? this.state.state.stoppedAsks.filter((a) => a.from === s.id).map((a) => a.id) : undefined,
      thread: s.term.labels?.[L.role] === "bot" ? { kind: threadKindOf(s.term.labels), ...(s.term.labels?.[L.project] ? { project: s.term.labels[L.project] } : {}) } : undefined,
      title,
      blank: this.isBlank(s, firstUser) || undefined,
      managed: this.shepherds(s) || undefined,
      swarm,
      state,
      statusKind: s.term.status?.kind ?? (s.prompt ? "permission" : null),
      statusMsg: s.term.status?.msg ?? s.prompt?.question.split("\n")[0],
      activity: s.activityNow,
      step: working ? stepOf(s) : undefined,
      turn,
      // Shepherd's workers (dispatched, or handed over) report to it: their turns aren't news for
      // the user, only a Mark as Unread is.
      unread: (fresh && !this.shepherds(s)) || marked,
      ...(fresh && this.shepherds(s) ? { fresh: true as const } : {}),
      ...(marked ? { marked: true as const } : {}),
      pinned: this.state.state.pinned?.includes(s.id) || undefined,
      asleep: (state === "ended" && this.state.state.asleep?.includes(s.id)) || undefined,
      resumeAtMs: this.state.state.resumeAt?.[s.id]?.at,
      workingSinceMs: working ? s.workingSince : undefined,
      queued: this.state.state.queue?.[s.id]?.length ? this.state.state.queue[s.id] : undefined,
      createdMs: s.createdMs,
      activityMs: Math.max(s.term.status_ms ?? 0, s.lastTranscriptMs, s.createdMs, s.term.finished_ms ?? 0),
      sessionId: s.sessionId,
      exitCode: s.term.exit_code,
      exitReason: state === "ended" ? s.exitReason : undefined,
      prompt: state === "blocked" ? s.prompt : null,
      lastText: s.term.labels?.[L.role] === "bot" && isQuietReply(s.lastText) ? "Nothing to report" : preview(s.lastText),
      items: s.items.size || s.shelved?.count || 0,
      // Its first message waits (for a worktree's setup), or some message has gone to the CLI.
      firstWaiting: s.pendingPrompt ? true : undefined,
      // Its text, so the chat shows the message at once, before the CLI has it.
      firstText: s.pendingPrompt && !s.sentAny ? ownWords(s.pendingPrompt).slice(0, 4000) : undefined,
      sentAny: s.sentAny || !!s.firstUser() || !!s.shelved?.firstUser ? true : undefined,
    };
  }

  private markDirty(id: string) {
    this.dirty.add(id);
    if (this.emitTimer) return;
    this.emitTimer = setTimeout(() => {
      this.emitTimer = undefined;
      const views = [...this.dirty].map((id) => this.sessions.get(id)).filter(Boolean).map((s) => this.view(s!));
      this.dirty.clear();
      if (views.length) this.emit("agents", { agents: views });
    }, 60);
  }

  private emitAll() {
    this.emit("agents", { agents: this.list(), full: true });
  }

  list(): AgentView[] {
    return [...this.sessions.values()].map((s) => this.view(s)).sort((a, b) => b.activityMs - a.activityMs);
  }

  has(id: string): boolean {
    return this.sessions.has(id);
  }
  private need(id: string): Session {
    const s = this.sessions.get(id);
    if (!s) throw new HcError(`no agent ${id}`, "not_found");
    return s;
  }

  private needHc(): HcClient {
    if (!this.hc || !this.connected) throw new HcError("Not connected to herdr-core", "disconnected");
    return this.hc;
  }

  // ---- commands -----------------------------------------------------------

  async create(p: {
    provider: ProviderId;
    cwd: string;
    prompt?: string;
    /** Files for the first message: staged ones (`stageFile`) move into the agent's folder. */
    images?: string[];
    /** The files its text names by path: staged ones move too, and the text follows them. */
    files?: string[];
    title?: string;
    model?: string;
    mode?: string;
    /** A reasoning effort the provider offers (for Codex, the model's); others are left out. */
    effort?: string;
    /** Codex: start on the fast tier. */
    fast?: boolean;
    /** Work in a new worktree of the repo `cwd` is in: on a new branch from `base`, or on `branch`. */
    worktree?: { branch?: string; base?: string; name?: string };
    /** "bot": the personal bot. */
    role?: "bot";
    /** The agent that dispatched it (the bot), told when it finishes or needs the user. */
    dispatcher?: string;
    /** A swarm's worker: its place there (see `L.swarm`). */
    swarm?: string;
    /** A bot's thread: its kind and a project thread's key. */
    thread?: { kind: ThreadKind; project?: string };
    /** A worker: the key of the project thread its news goes to. */
    threadProject?: string;
    /** No project: a new folder in ~/.ade/scratch (`cwd` is ignored). */
    scratch?: boolean;
    /** It only looks (looks.ts). */
    read?: "look" | "survey";
  }): Promise<AgentView> {
    const hc = this.needHc();
    // What the user asked, for the names of folders and branches.
    const words = p.prompt ? ownWords(p.prompt).trim() : "";
    if (!isProvider(p.provider)) throw new Error(`unknown provider ${p.provider}`);
    if (p.scratch) {
      if (p.worktree) throw new Error("A scratch agent has no repository to make a worktree of.");
      p = { ...p, cwd: await newScratch(p.title || words) };
    }
    if (!p.cwd || !existsSync(p.cwd) || !statSync(p.cwd).isDirectory()) throw new Error(`Folder not found: ${p.cwd}`);
    if (p.model?.trim() && !validModel(p.model.trim())) throw new Error(`“${p.model.trim()}” isn't a model name.`);
    const def = PROVIDERS[p.provider];
    let wt = this.worktreeAt(p.cwd);
    let fresh = false;
    // A branch one of ADE's worktrees already has out: the new agent joins that worktree.
    const repo = p.worktree?.branch?.trim() ? await repoOf(p.cwd) : null;
    // Its id first: the worktree it may make, and that worktree's setup, are told it.
    const id = randomUUID();
    const joined = repo ? this.state.state.worktrees?.find((w) => w.repo === repo && w.branch === p.worktree!.branch!.trim() && existsSync(w.path)) : undefined;
    if (joined) wt = joined;
    else if (p.worktree) {
      const name = p.worktree.name?.trim() || p.title?.trim() || words.split("\n")[0] || "work";
      const reserved = this.state.state.archived.flatMap((x) => (x.worktree ? [x.cwd] : []));
      const named = !!(p.worktree.branch?.trim() || p.worktree.name?.trim() || p.title?.trim() || words);
      wt = await createWorktree({ repo: p.cwd, name, branch: p.worktree.branch, base: p.worktree.base, reserved, provisional: !named, prefix: this.branchPrefix() });
      copyIncluded(wt.repo, wt.path, readConfig(wt.repo).include);
      wt.agentId = id;
      this.state.state.worktrees = [wt, ...(this.state.state.worktrees ?? [])];
      this.state.save();
      fresh = true;
      // Its setup first, so the agent's first message can wait for it.
      await this.startSetup(wt).catch((e) => this.emit("log", `worktree setup: ${e.message}`));
      this.emit("worktrees", {});
    }
    const cwd = wt && p.worktree ? wt.path : p.cwd;
    const sid = def.presetSession ? randomUUID() : undefined;
    const labels: Record<string, string> = { [L.kind]: "agent", [L.id]: id, [L.provider]: p.provider };
    if (sid) labels[L.session] = sid;
    if (p.title) labels[L.title] = p.title;
    if (p.swarm) labels[L.swarm] = p.swarm;
    if (wt) labels[L.worktree] = wt.id;
    if (p.role) labels[L.role] = p.role;
    if (p.dispatcher) labels[L.dispatcher] = p.dispatcher;
    if (p.read) labels[L.look] = p.read;
    if (p.role === "bot" && p.thread) labels[L.thread] = p.thread.kind;
    if (p.role === "bot" && p.thread?.kind === "project" && p.thread.project) labels[L.project] = p.thread.project;
    if (p.role !== "bot" && p.threadProject) labels[L.project] = p.threadProject;
    if (p.model?.trim()) labels[L.model] = p.provider === "pi" ? wholePiModel(p.model.trim()) : p.model.trim();
    if (p.mode && MODES[p.provider]?.options.some((m) => m.id === p.mode)) labels[L.mode] = p.mode;
    if (typeof p.effort === "string" && effortOffered(p.provider, p.effort, labels[L.model])) labels[L.effort] = p.effort;
    if (p.fast === true && p.provider === "codex") labels[L.fast] = "1";
    const argv = await this.withTrust(p.provider, cwd, [...def.startArgv(sid, id), ...launchArgs(p.provider, launchOf(labels))]);
    let t: HcTerminal;
    try {
      t = await hc.call("terminal.run", { argv, cwd, labels, no_parent: true, size: { cols: 120, rows: 36 } });
    } catch (e) {
      // Nothing works in the worktree it just made: take it back (the setup with it).
      if (fresh && wt) await this.removeWorktree(wt.id, true).catch(() => {});
      throw e;
    }
    const full: HcTerminal = { ...t, labels: { ...(t.labels ?? {}), ...labels }, cwd: t.cwd ?? cwd };
    const s = this.adopt(full)!;
    const images = this.claimStaged(id, p.images);
    const first = this.claimNamed(id, p.prompt?.trim() ?? "", p.files);
    // Codex attaches an image only as a paste: kept for the first send. The saved text names the
    // files too, so a restart before it goes still sends them, as paths.
    if (images.length && s.provider === "codex") s.pendingImages = { text: first, images };
    const opening = [first, images.map(pathArg).join(" ")].filter((x) => x.trim()).join("\n");
    if (opening) this.setPending(s, opening);
    // Recent projects name the repo, not its worktrees; a scratch folder is none.
    this.touchProject(wt ? wt.repo : p.cwd);
    this.markDirty(id);
    return this.view(s);
  }

  /** Sessions the CLIs have that ADE doesn't (started in a terminal, or before ADE), newest first,
   * in folders that still exist. */
  cliSessions(): CliSession[] {
    const owned = new Set<string>();
    for (const s of this.sessions.values()) if (s.sessionId) owned.add(s.sessionId);
    for (const a of this.state.state.archived) if (a.sessionId) owned.add(a.sessionId);
    const bot = botDir();
    return listSessions().filter((x) => !owned.has(x.sessionId) && existsSync(x.cwd) && x.cwd !== bot && real(x.cwd) !== real(bot));
  }

  /** A session of Shepherd's own, one of now or from before a /clear: by where its transcript says it ran, whatever
   * folder is named, and however the id is written (the disk doesn't tell capitals apart). One that can't be found
   * for sure counts as one. */
  private isThreadSession(p: { provider: string; sessionId: string; cwd: string }): boolean {
    const id = p.sessionId.toLowerCase();
    const bot = real(botDir());
    if ([...this.sessions.values()].some((s) => s.term.labels?.[L.role] === "bot" && s.sessionId?.toLowerCase() === id)) return true;
    if (this.state.state.archived.some((a) => a.role === "bot" && a.sessionId?.toLowerCase() === id)) return true;
    if (real(p.cwd) === bot) return true;
    try {
      const hit = findSession(p.sessionId, p.provider as ProviderId);
      return !hit || hit.sessionId.toLowerCase() !== id || real(hit.cwd) === bot;
    } catch {
      return true;
    }
  }
  /** Pick up a CLI session in ADE: a new agent that resumes it in its own folder. */
  /** `outside`: another Mac asks, to whom a session of Shepherd's own is none. */
  async importSession(p: { provider: string; sessionId: string; cwd: string; title?: string }, outside = false): Promise<AgentView> {
    if (!isProvider(p.provider) || p.provider === "shell") throw new Error(`unknown provider ${p.provider}`);
    if (!p.sessionId || !/^[\w.-]+$/.test(p.sessionId)) throw new Error("That isn't a session id.");
    if (outside && this.isThreadSession(p)) throw new HcError(`No session ${p.sessionId} on this machine.`, "not_found");
    const live = [...this.sessions.values()].find((x) => x.sessionId === p.sessionId);
    const archived = this.state.state.archived.find((a) => a.sessionId === p.sessionId);
    if (live) return this.view(live);
    if (archived) return this.restoreArchived(archived.id);
    if (!existsSync(p.cwd)) throw new Error(`Folder not found: ${p.cwd}`);
    if (!this.canResume(p.provider, p.cwd, p.sessionId)) throw new Error("The CLI has no transcript for that session any more.");
    const id = randomUUID();
    const labels: Record<string, string> = { [L.kind]: "agent", [L.id]: id, [L.provider]: p.provider, [L.session]: p.sessionId };
    const wt = this.worktreeAt(p.cwd);
    if (wt) labels[L.worktree] = wt.id;
    return this.launch(labels, PROVIDERS[p.provider].resumeArgv(p.sessionId, id), p.cwd, wt ? wt.repo : p.cwd);
  }

  /** Resume a CLI session by its id: a new agent that goes on with it. The CLI and the folder are
   * found from the session's transcript unless given (a folder given wins: the session is resumed
   * there, as the CLI's own --resume would be). */
  async resumeSession(p: { sessionId: string; provider?: string; cwd?: string }, outside = false): Promise<AgentView> {
    const sid = String(p.sessionId ?? "").trim();
    if (!/^[\w.-]{8,}$/.test(sid)) throw new Error("Paste the session's id (at least its first 8 characters).");
    const provider = p.provider && p.provider !== "auto" ? p.provider : undefined;
    if (provider && (!isProvider(provider) || provider === "shell")) throw new Error(`unknown provider ${provider}`);
    const hit = findSession(sid, provider as ProviderId | undefined);
    const cwd = p.cwd?.trim() ? p.cwd.trim().replace(/^~(?=\/|$)/, homedir()) : hit?.cwd;
    const which = (provider ?? hit?.provider) as ProviderId | undefined;
    if (!hit && !(provider && cwd)) throw Object.assign(new Error(`No ${provider ? PROVIDERS[provider as ProviderId].label + " " : ""}session ${sid} on this machine.`), { kind: "not_found" });
    if (outside && hit && real(hit.cwd) === real(botDir())) throw new HcError(`No session ${sid} on this machine.`, "not_found");
    return this.importSession({ provider: which!, sessionId: hit?.sessionId ?? sid, cwd: cwd! }, outside);
  }

  /** A new agent whose conversation starts as a copy of this one's (the CLI's own fork), in the same
   * folder. The original goes on as it was. */
  async fork(id: string): Promise<AgentView> {
    const s = this.need(id);
    const def = PROVIDERS[s.provider];
    if (!def.forkArgv || s.term.labels?.[L.role]) throw new Error("This agent can't be forked.");
    if (!s.sessionId || !this.canResume(s.provider, s.term.cwd, s.sessionId)) throw new Error("Nothing to fork yet: send it a message first.");
    const nid = randomUUID();
    const labels: Record<string, string> = { [L.kind]: "agent", [L.id]: nid, [L.provider]: s.provider };
    for (const k of [L.worktree, L.model, L.mode, L.mayBypass, L.effort, L.fast]) if (s.term.labels?.[k]) labels[k] = s.term.labels[k];
    labels[L.title] = `${this.view(s).title} (fork)`;
    labels[L.forkOf] = s.sessionId;
    const w = this.worktreeOf(s);
    return this.launch(labels, def.forkArgv(s.sessionId, nid), s.term.cwd, w ? w.repo : s.term.cwd);
  }

  // ---- queued messages: held by ADE (so they can be edited or dropped), sent when the agent rests.

  /** `feed`: the user's own message, which takes the other threads' feed when it goes to the
   * General thread (built then, so it is current). */
  queueMessage(id: string, text: string, images: string[] = [], o: { feed?: boolean } = {}): { key: string } {
    const s = this.need(id);
    if (s.term.state !== "live") throw new Error("This session has ended. Resume it first.");
    if (!text.trim() && !images.length) throw new Error("Nothing to queue.");
    const q = (this.state.state.queue ??= {});
    const key = randomUUID();
    q[id] = [...(q[id] ?? []), { key, text, images, ms: Date.now(), ...(o.feed ? { feed: true } : {}) }];
    this.state.save();
    this.markDirty(id);
    return { key };
  }

  /** Take a message out of the queue (to drop it, or to edit it in the composer). */
  unqueue(id: string, key: string): QueuedMessage | null {
    const list = this.state.state.queue?.[id] ?? [];
    const m = list.find((x) => x.key === key) ?? null;
    if (!m) return null;
    const rest = list.filter((x) => x.key !== key);
    if (rest.length) this.state.state.queue![id] = rest;
    else delete this.state.state.queue![id];
    this.state.save();
    this.markDirty(id);
    return m;
  }

  /** Send a queued message now, into the CLI's own queue. */
  async sendQueuedNow(id: string, key: string) {
    const m = this.unqueue(id, key);
    if (!m) throw new Error("That message was already sent.");
    try {
      return await (m.feed ? this.sendFed(id, m.text, m.images) : this.send(id, m.text, m.images));
    } catch (e) {
      this.requeue(id, m);
      throw e;
    }
  }

  private requeue(id: string, m: QueuedMessage) {
    const q = (this.state.state.queue ??= {});
    q[id] = [m, ...(q[id] ?? [])];
    this.state.save();
    this.markDirty(id);
  }

  /** Claude Code has replied but keeps its turn open while its background sub-agents or shells
   * run ("Waiting for 2 background agents to finish"), reporting working until they end; its prompt
   * takes a message meanwhile (into its own queue). So: the turn's last row is a reply, no tool of
   * the turn runs in the foreground, and something of the agent's runs in the background. */
  waitsOnBackground(s: Session): boolean {
    const bg = s.provider === "claude" ? s.projector?.background : undefined;
    if (!bg?.size || s.projector?.owesReply) return false;
    const lastId = s.order[s.order.length - 1];
    if (!lastId || s.items.get(lastId)?.kind !== "assistant") return false;
    for (let i = s.order.length - 1; i >= 0; i--) {
      const it = s.items.get(s.order[i]!);
      if (it?.kind === "user") break;
      if (it?.kind === "tool" && it.status === "running" && !bg.has(it.id)) return false;
    }
    for (const id of s.tasks) {
      const it = s.items.get(id);
      if (it?.kind === "tool" && it.status === "running" && bg.has(id)) return true;
    }
    return false;
  }

  /** Whether each live Claude Code agent only waits on background work, once its transcript has
   * been quiet a moment (a reply mid-turn is followed by its next tool within that). */
  private followBackgroundWaits(now = Date.now()) {
    for (const s of this.sessions.values()) {
      const on = s.term.state === "live" && s.term.status?.state === "working" && now - s.lastLinesMs > 2000 && this.waitsOnBackground(s);
      if (on === !!s.bgWaiting) continue;
      s.bgWaiting = on || undefined;
      this.markDirty(s.id);
    }
    for (const s of this.sessions.values()) {
      const on = this.waitsNow(s, now);
      if (on) s.waited = { at: now, for: on };
      else if (s.waited && this.viewState(s) === "working") s.waited = undefined;
      const said = JSON.stringify(this.waitsFor(s, now));
      if (said === s.waitedSaid) continue;
      s.waitedSaid = said;
      this.markDirty(s.id);
    }
    void this.lookBehind(now);
    for (const s of this.sessions.values()) {
      if (s.provider !== "claude") continue;
      if (this.helperRuns(s, now)) s.helperMs = now;
      s.owesMs = s.projector?.owesReply && this.viewState(s) !== "working" ? (s.owesMs ?? now) : undefined;
      const on = this.waitsOnHelpers(s, now);
      if (on === !!s.helperWaiting) continue;
      s.helperWaiting = on || undefined;
      this.markDirty(s.id);
    }
  }

  /** What an agent whose turn is over still runs in the background. Its row says it runs; not counted are a
   * server, one started before the CLI that runs now (it ended with the last), and one found to have ended. */
  private behind(s: Session, now: number): Extract<ChatItem, { kind: "tool" }>[] {
    const bg: Set<string> | undefined = s.provider === "claude" ? s.projector?.background : undefined;
    // (A workflow is no task of the toolbar's, but Claude Code runs it in the background all the same.)
    const ids = bg ? [...s.tasks, ...[...bg].filter((id) => !s.tasks.has(id))] : s.tasks;
    const out: Extract<ChatItem, { kind: "tool" }>[] = [];
    for (const id of ids) {
      const it = s.items.get(id);
      if (it?.kind !== "tool" || it.status !== "running" || s.behindIs.has(id)) continue;
      // (Claude Code's others end with their turn, whatever their row says.)
      if (bg && !bg.has(id)) continue;
      const at = Math.max(Date.parse(it.ts ?? "") || 0, s.projector?.mateSince?.(id) ?? 0);
      if (at && at < (s.term.created_ms ?? 0)) continue;
      if (it.bg === "shell" && (neverEnds(it.detail ?? it.title) || (at && now - at > (s.procs || it.term ? BEHIND_MAX_MS : BEHIND_BLIND_MS)))) continue;
      out.push(it);
    }
    return out;
  }
  private waitsNow(s: Session, now: number): WaitsFor | undefined {
    if (s.term.state !== "live" || s.prompt || !s.tasks.size && !s.projector?.background?.size) return undefined;
    const state = this.viewState(s);
    if (state !== "done" && state !== "idle") return undefined;
    const all = this.behind(s, now);
    // (Its sub-agents before its shells: they are the work.)
    const agents = all.filter((it) => it.bg !== "shell");
    const list = agents.length ? agents : all;
    if (!list.length) return undefined;
    const since = Math.min(...list.map((it) => Date.parse(it.ts ?? "") || Infinity));
    const first = list[0]!;
    return { kind: agents.length ? "agent" : "shell", title: first.title.replace(/^Agent · /, ""), n: list.length, ...(since < Infinity ? { sinceMs: since } : {}), ...(now - Math.max(s.term.status_ms ?? 0, s.lastTranscriptMs) > BEHIND_TELL_MS ? { told: true } : {}) };
  }
  /** What the agent waits for, as every view of it says (see AgentView). Most take their turn up again a
   * moment after the last one ends: until then it isn't finished either. */
  waitsFor(s: Session, now = Date.now()): WaitsFor | undefined {
    const on = this.waitsNow(s, now);
    if (on || s.prompt || !s.waited || now - s.waited.at >= HELPER_GRACE_MS) return on;
    const state = this.viewState(s);
    return state === "done" || state === "idle" ? s.waited.for : undefined;
  }

  private behindLookMs = 0;
  private lookingBehind = false;
  /** Looks whether the commands the agents wait for still run. What ends a row: Claude Code's notice or
   * TaskStop, Codex's own record or a write_stdin, Pi's message, agy's message, and the CLI's end. Codex says
   * nothing of one that ends after its turn, and any notice can be lost, so the rows alone would hold an
   * agent for ever. The row itself stays as it is: that no process was found is reason enough not to
   * wait, not to tell the user that it stopped. */
  private async lookBehind(now: number): Promise<void> {
    if (!this.hc || this.lookingBehind || now - this.behindLookMs < BEHIND_LOOK_MS) return;
    const list = [...this.sessions.values()].filter((s) => s.term.state === "live" && [...s.tasks].some((id) => (s.items.get(id) as { status?: string } | undefined)?.status === "running"));
    if (!list.length) return;
    this.behindLookMs = now;
    this.lookingBehind = true;
    try {
      const procs = await this.runningProcesses();
      const all = procs && family(procs);
      let ports: Set<number> | undefined;
      const listens = async (own: { pid: number }[]) => {
        ports ??= new Set((await this.ports().catch(() => [])).flatMap((l) => (l.pid ? [l.pid] : [])));
        return own.some((p) => ports!.has(p.pid));
      };
      /** Listening for so long, it is a server, whatever its command is called. */
      const serves = async (it: { detail?: string; title: string }, age: number, own: { pid: number }[]) =>
        age > (TESTS.test(it.detail ?? it.title) ? BEHIND_TEST_SERVER_MS : BEHIND_SERVER_MS) && (await listens(own));
      for (const s of list) {
        const terminal = s.term.address;
        // (One not found is asked for again at the next look.)
        if (s.root?.terminal !== terminal || !s.root.pid) s.root = { terminal, pid: await this.hc.call("terminal.get", { terminal }).then((t: any) => t?.pid ?? undefined, () => undefined) };
        const kids = all && s.root.pid ? under(all, s.root.pid) : undefined;
        // (One that was given more to do runs anew.)
        for (const id of s.behindIs.keys()) if ((s.items.get(id) as { status?: string } | undefined)?.status !== "running") s.behindIs.delete(id);
        s.procs = kids && { at: now, starts: kids.map((p) => p.startMs) };
        // (All of its commands that run, a server too: what each started is its own.)
        const commands = [...s.tasks].flatMap((id) => {
          const it = s.items.get(id);
          const at = it?.kind === "tool" && it.status === "running" && it.bg === "shell" && !it.term ? Date.parse(it.ts ?? "") : NaN;
          return at ? [{ id, at }] : [];
        });
        const owned = kids && ownProcs(kids, commands);
        for (const it of this.behind(s, now)) {
          const at = Date.parse(it.ts ?? "") || 0;
          // Shepherd's Pi tools run each in a terminal of its own.
          if (it.term) {
            const t: any = await this.hc.call("terminal.get", { terminal: it.term }).catch((e: any) => (e?.kind === "not_found" ? { state: "gone" } : null));
            if (t?.state && t.state !== "live") s.behindIs.set(it.id, "gone");
            else if (t?.pid && at && (await serves(it, now - at, [{ pid: t.pid }, ...((all && under(all, t.pid)) ?? [])]))) s.behindIs.set(it.id, "server");
            continue;
          }
          if (it.bg !== "shell") {
            if (s.provider !== "claude" && at && this.subStopped(s, it.sub?.ref, now)) s.behindIs.set(it.id, "gone");
            continue;
          }
          if (!owned || !at || now - at < BEHIND_YOUNG_MS) continue;
          const own = owned.get(it.id) ?? [];
          if (!own.length) s.behindIs.set(it.id, "gone");
          else if (await serves(it, now - at, own)) s.behindIs.set(it.id, "server");
        }
      }
    } catch (e: any) {
      this.emit("log", `background commands: ${e?.message ?? e}`);
    } finally {
      this.lookingBehind = false;
    }
  }
  private runningProcesses = processes;
  private ports = listening;
  /** A sub-agent of Codex or agy that says nothing of its end: its own transcript has long been quiet. */
  private subStopped(s: Session, ref: string | undefined, now: number): boolean {
    let quiet: number;
    try {
      const path = ref && this.subSource(s, ref).path;
      if (!path) return false;
      quiet = now - statSync(path).mtimeMs;
    } catch {
      return false;
    }
    return quiet > SUB_QUIET_MS && !this.runsSince(s, now - quiet, quiet);
  }
  /** Whether a command began under its CLI since then: what a quiet sub-agent may be waiting for. */
  private runsSince(s: Session, since: number, quiet: number): boolean {
    return quiet < SUB_QUIET_MAX_MS && !!s.procs?.starts.some((t) => t > since - 60_000);
  }

  /** Something Claude Code will hear from by itself runs in the background: a sub-agent, a teammate,
   * a workflow, or a shell in its first ten minutes (one that goes on longer may be a server, which
   * never ends). */
  private helperRuns(s: Session, now: number): boolean {
    const bg = s.projector?.background;
    if (!bg?.size || s.term.state !== "live") return false;
    for (const id of bg) {
      const it = s.items.get(id);
      if (it?.kind !== "tool" || it.status !== "running") continue;
      if (it.bg !== "shell" || now - (Date.parse(it.ts ?? "") || 0) < HELPER_SHELL_MS) return true;
    }
    return false;
  }

  /** (For when Shepherd hears of it, and what may be typed: a thread should still get a worker's reply after
   * ten minutes of a build. How the agent stands, for the user, is `waitsFor`, which has no such limit.)
   * Claude Code has replied, but takes its work up again by itself when a helper of its own reports:
   * its turn isn't the end of it. For whoever follows it (Shepherd) it is still at work; the user can
   * write to it all the same. A moment longer than the helper: Claude starts again only then. */
  waitsOnHelpers(s: Session, now = Date.now()): boolean {
    if (s.provider !== "claude") return false;
    const state = this.viewState(s);
    if (state !== "done" && state !== "idle") return false;
    // At rest already, its last reply still on its way into the transcript: not the one before it.
    if (s.projector?.owesReply && now - (s.owesMs ?? now) < HELPER_GRACE_MS) return true;
    return this.helperRuns(s, now) || now - (s.helperMs ?? 0) < HELPER_GRACE_MS;
  }

  /** Send the next queued message of each agent that has rested a moment. */
  private followQueues() {
    const q = this.state.state.queue;
    if (!q) return;
    for (const [id, list] of Object.entries(q)) {
      const s = this.sessions.get(id);
      if (!s || s.term.state !== "live") {
        // Gone or ended: its queue goes with it only when it is archived; an ended one keeps it, and
        // so does one still on record (herdr-core's list didn't come, so it isn't back yet).
        if (!s && !this.state.state.kept?.[id]) delete q[id];
        continue;
      }
      const st = this.viewState(s);
      // (Beside a plan, put aside or being approved, it would be taken for the reply.)
      const resting = (st === "idle" || st === "done") && !s.prompt && !s.pendingPrompt && !(s.provider === "agy" && agyAwaitsPlan(s.term.status));
      if (!resting) {
        s.restSince = undefined;
        continue;
      }
      s.restSince ??= Date.now();
      if (s.flushingQueue || Date.now() - s.restSince < 1500 || !list.length) continue;
      // Another thread's question waits for a command of the last turn; the messages behind it needn't.
      const m = list.some((x) => isQuestion(x.text)) && this.waitsOnHelpers(s) ? list.find((x) => !isQuestion(x.text)) : list[0];
      if (!m) continue;
      s.flushingQueue = true;
      this.unqueue(id, m.key);
      (m.feed ? this.sendFed(id, m.text, m.images) : this.send(id, m.text, m.images))
        .catch((e) => {
          // A routine deleted, moved or switched off meanwhile stays so; one typed without an answer is looked
          // for in the chat before it goes again (see followReminders).
          const note = routineOf(m.text);
          const r = note && this.state.state.routines?.find((x) => x.id.slice(0, 8) === note.short);
          const goes = !!r && r.enabled && (r.schedule.kind !== "once" || !!r.queued);
          if (goes && e?.kind === "timeout") {
            delete r.queued;
            r.last = { at: Date.now(), ok: false, error: e.message, unsure: id };
            this.state.save();
            this.emit("routines", {});
          } else if (EXPLORE.test(m.text) && this.threadProject(s.term.labels)) this.emit("notice", { text: e.message, agent: id });
          else if (!note || goes) this.requeue(id, m);
          this.emit("log", `queue ${id}: ${e.message}`);
        })
        .finally(() => {
          s.flushingQueue = false;
          // Give the CLI a moment to report the turn it started before the next one goes.
          s.restSince = Date.now() + 6000;
        });
    }
  }

  /** A fork showing its source's chat: once its own transcript is there, show that instead. */
  private followForks() {
    for (const s of this.sessions.values()) {
      const from = s.term.labels?.[L.forkOf];
      if (!from) continue;
      // Only the fork's own session (never the source's) ends the preview.
      if (!s.sessionId || s.sessionId === from) continue;
      const p = s.sessionId ? PROVIDERS[s.provider].transcriptPath(s.term.cwd, s.sessionId, s.createdMs, new Set()) : undefined;
      if (!p || !existsSync(p)) continue;
      delete s.term.labels![L.forkOf];
      this.hc?.call("terminal.label", { terminal: s.term.address, labels: { [L.forkOf]: "" } }).catch(() => {});
      if (s.forkPreview) {
        s.clearChat();
        this.startTail(s);
        if (this.openChats.has(s.id)) this.resetChat(s);
        this.markDirty(s.id);
      }
    }
  }

  /** (Replaced in tests.) */
  codexAlone: () => Promise<boolean> = codexHasNoDaemon;
  /** `argv` with its folder trusted (see trust.ts), so that the CLI doesn't ask. */
  private async withTrust(provider: ProviderId, cwd: string, argv: string[]): Promise<string[]> {
    // Its own process, never the background server all Codexes share: that one runs their commands with
    // the first one's environment, so `ade` would take one agent for another.
    if (provider === "codex" && argv[0] === "codex") return [argv[0], ...((await this.codexAlone()) ? ["--no-daemon"] : []), ...(await codexTrustArgs(cwd)), ...argv.slice(1)];
    // (One settings layer: agy follows only the last it is given.)
    if (provider === "agy") return mergeAgySettings(argv, agyTrust(cwd));
    if (provider !== "pi" || argv[0] !== "env") return argv;
    return ["env", ...(await piTrustEnv(cwd)), ...argv.slice(1)];
  }

  /** Start a CLI on a session it has (a fork, an import) in a new terminal with these labels, and adopt it. */
  private async launch(labels: Record<string, string>, base: string[], cwd: string, project: string): Promise<AgentView> {
    const hc = this.needHc();
    const provider = labels[L.provider] as ProviderId;
    const argv = await this.withTrust(provider, cwd, [...base, ...resumeArgs(provider, launchOf(labels))]);
    const t: HcTerminal = await hc.call("terminal.run", { argv, cwd, labels, no_parent: true, size: { cols: 120, rows: 36 } });
    const s = this.adopt({ ...t, labels: { ...(t.labels ?? {}), ...labels }, cwd: t.cwd ?? cwd })!;
    // It goes on with a conversation (an import, a fork): not a new one, also before that is read.
    s.written = true;
    this.touchProject(project);
    this.markDirty(s.id);
    return this.view(s);
  }

  /** One at a time per agent: a second Resume (or message) meanwhile gets the same CLI. */
  async resume(id: string): Promise<AgentView> {
    const s = this.need(id);
    await this.startAgain(s);
    await this.staysUp(s);
    return this.view(s);
  }

  private startAgain(s: Session): Promise<AgentView> {
    s.resuming ??= this.resumeNow(s.id).finally(() => (s.resuming = undefined));
    return s.resuming;
  }

  /** How long a CLI is watched after a start: one that can't start says so within this. */
  startWatchMs = 2500;

  /** Waits until a CLI just started reports in, or a moment passes. Throws with what it said when it
   * quits instead: a terminal that opened isn't yet an agent that runs. */
  private async staysUp(s: Session): Promise<void> {
    const address = s.term.address;
    // Codex reports no status: a shorter look, as each start takes all of it.
    const until = Date.now() + (PROVIDERS[s.provider].reportsStatus ? this.startWatchMs : this.startWatchMs / 2);
    while (this.sessions.get(s.id) === s && s.term.address === address) {
      if (s.term.state !== "live") {
        if (!this.quitAtStart(s)) {
          // Stopped, or it left without an error: fine for a Resume, not for a message it never got.
          if (s.pendingPrompt) throw new Error(`${PROVIDERS[s.provider].label} ended before it got the message.`);
          return;
        }
        await this.readExit(s);
        throw new Error(`${PROVIDERS[s.provider].label} couldn't start. ${s.exitReason ?? `It exited with code ${s.term.exit_code}.`}`);
      }
      if (s.term.status?.state || Date.now() >= until) return;
      await new Promise((r) => setTimeout(r, 40));
    }
  }

  /** It ended with an error within seconds of its start (not stopped: 130, 137, 143; not snoozed). */
  private quitAtStart(s: Session): boolean {
    const code = s.term.exit_code;
    if (s.term.state === "live" || !code || code >= 128 || s.provider === "shell" || this.state.state.asleep?.includes(s.id)) return false;
    return (s.term.finished_ms ?? Date.now()) - s.createdMs < 15_000;
  }

  private async readExit(s: Session) {
    const address = s.term.address;
    const r = await this.hc?.call("terminal.read", { terminal: address, lines: 60 }).catch(() => null);
    if (s.term.address !== address) return;
    const why = exitLine(r?.text ?? "");
    if (!why || why === s.exitReason) return;
    s.exitReason = why;
    this.markDirty(s.id);
  }

  private async resumeNow(id: string): Promise<AgentView> {
    const shelvedOne = this.sessions.get(id);
    if (shelvedOne) this.unshelve(shelvedOne);
    const hc = this.needHc();
    const s = this.need(id);
    this.wake(id);
    if (s.term.state === "live") return this.view(s);
    // The resumed CLI's background sub-agents are settled again when it ends.
    s.subagentsSettled = false;
    s.shellsSettled = false;
    const def = PROVIDERS[s.provider];
    const before = s.sessionId;
    if (s.sessionId && !this.canResume(s.provider, s.term.cwd, s.sessionId)) {
      // Nothing was ever said in it, so the CLI has no transcript to resume: start fresh.
      s.sessionId = undefined;
      s.clearChat();
    }
    // An Antigravity fork that ended before it was one: its source again, to be forked.
    const from = s.provider === "agy" && !s.sessionId ? s.term.labels?.[L.forkOf] : undefined;
    const refork = !!from && this.canResume("agy", s.term.cwd, from);
    if (from && !refork) delete s.term.labels![L.forkOf];
    s.forkTries = s.forkSentMs = 0;
    const argv = await this.withTrust(s.provider, s.term.cwd, [
      ...(refork ? def.forkArgv!(from!, id) : s.sessionId ? def.resumeArgv(s.sessionId, id) : def.startArgv(def.presetSession ? (s.sessionId = randomUUID()) : undefined, id)),
      ...(s.sessionId ? resumeArgs : launchArgs)(s.provider, launchOf(s.term.labels)),
    ]);
    const labels: Record<string, string> = { ...(s.term.labels ?? {}) };
    if (s.sessionId) labels[L.session] = s.sessionId;
    else delete labels[L.session];
    const old = s.term.address;
    const t: HcTerminal = await hc.call("terminal.run", { argv, cwd: s.term.cwd, labels, no_parent: true, size: { cols: 120, rows: 36 } });
    s.term = { ...t, labels, cwd: t.cwd ?? s.term.cwd, state: "live" };
    s.createdMs = Date.now();
    s.exitReason = undefined;
    s.prompt = null;
    s.pid = undefined;
    // A new CLI starts as its labels say.
    s.effortNow = s.planNow = s.goalOnScreen = undefined;
    if (s.sessionId !== before) {
      this.startTail(s);
      if (this.openChats.has(id)) this.resetChat(s);
    } else s.tail?.wake();
    s.lsofMisses = 0;
    s.sentAny = false;
    // The new terminal counts turns from zero (and that it had some is kept).
    if (this.isUsed(s)) s.written = true;
    this.state.state.seenTurn[id] = 0;
    this.state.save();
    hc.call("terminal.rm", { terminal: old }).catch(() => {});
    this.markDirty(id);
    return this.view(s);
  }

  /** Does the CLI have a transcript for this session to resume? */
  private canResume(provider: ProviderId, cwd: string, sid: string): boolean {
    const p = PROVIDERS[provider].transcriptPath(cwd, sid, 0, new Set());
    return !!p && existsSync(p);
  }

  /** Send a message. `images` are image files to attach: Codex gets each one pasted on its own,
   * which its composer turns into a real attachment ("[Image #1]"); Claude Code and Pi get the
   * paths after the text, as their own paste does, and open them with their image-reading tools. */
  private startedMs = Date.now();

  /** Forget a remembered slash command. */
  forgetCommand(provider: string, name: string) {
    const all = { ...(this.state.state.usedCommands ?? {}) };
    if (!all[provider]?.includes(name)) return;
    all[provider] = all[provider].filter((n) => n !== name);
    this.state.state.usedCommands = all;
    this.state.save();
  }

  /** Slash commands sent to `provider`'s CLI. */
  usedCommands(provider: string): string[] {
    return this.state.state.usedCommands?.[provider] ?? [];
  }

  /** Remember a slash command sent to a CLI. Only a bare "/name" counts (a message that merely
   * starts with a slash, "/tmp is full", does not), and only one sent or recorded from now on. */
  private rememberCommand(provider: ProviderId, text: string) {
    const name = /^\/([A-Za-z0-9][\w:.-]{0,63})$/.exec(text.trim())?.[1];
    if (!name) return;
    const all = { ...(this.state.state.usedCommands ?? {}) };
    const before = all[provider] ?? [];
    if (before[before.length - 1] === name) return;
    all[provider] = [...before.filter((n) => n !== name), name].slice(-60);
    this.state.state.usedCommands = all;
    this.state.save();
  }

  /** The project a thread is, by its key. */
  private threadProject(labels: Record<string, string> | undefined): string | undefined {
    return labels?.[L.role] === "bot" && threadKindOf(labels) === "project" ? labels[L.project] : undefined;
  }
  private roots = new Map<string, string>();
  private realRoots = new Map<string, string>();
  /** Where a project's code is on this Mac, as far as is known, the latest used first (four at most). */
  private knownFolders(key: string): string[] {
    const st = this.state.state;
    // (A folder in a repository is that project's: looked up once.)
    const root = (p: string) => this.roots.get(p) ?? (this.roots.set(p, this.repoAt(p)), this.roots.get(p)!);
    const all = [...(st.projects ?? []).map((p) => p.path), ...(st.worktrees ?? []).map((w) => w.repo)].filter((p) => !this.isScratch(p));
    return [...new Set(all.map(root).filter((p) => projectKey(p) === key))].slice(0, 4);
  }

  async send(id: string, text: string, images: string[] = []): Promise<any> {
    const s = this.need(id);
    // Shepherd's own command: nothing is typed.
    const explore = this.exploring(id, text);
    if (explore) return this.explore(id, explore[1] ?? "");
    // (A leader that came from a Mac: its conversation there, with the first the user writes to it here.)
    const key = this.leads && text.trim() && !/^\s*(?:\/|!|\[|<)/.test(text) ? this.threadProject(s.term.labels) : undefined;
    const past = key ? this.state.state.past?.[key] : undefined;
    if (key && past) {
      delete this.state.state.past![key];
      this.state.save();
      return this.send(id, `${pastBlock(Object.values(past).join("\n\n"))}\n\n${text}`, images).catch((e) => {
        (this.state.state.past ??= {})[key] ??= past;
        this.state.save();
        throw e;
      });
    }
    this.keepUnread(s, text);
    s.written = true;
    // The first the user (or another thread) asks of a project's thread: it gets to know the project beside it.
    if (text.trim() && !/^\s*(?:\/|!|\[ADE\]|<shepherd-dream)/.test(text)) void this.survey(s).catch((e) => this.emit("log", `survey: ${e.message}`));
    if (/^\/goal\s/.test(text)) s.goalCleared = undefined;
    // Another message is waking it: this one goes after it.
    if (s.waking) {
      await s.waking.catch(() => {});
      return this.send(id, text, images);
    }
    // Snoozed (or ended with a session to go back to): the message wakes it.
    if (s.term.state !== "live" && this.wakes(s)) {
      const waking = this.wakeWith(s, text, images).finally(() => (s.waking = undefined));
      s.waking = waking;
      return waking;
    }
    // Its CLI is still starting (a thread resumed for its new instructions, on a slow start): the
    // message goes once it says it is ready.
    if (s.term.state === "live" && s.provider !== "shell" && !s.pendingPrompt && this.notReady(s) && (text.trim() || images.length)) {
      this.setPending(s, [text, images.map(pathArg).join(" ")].filter((x) => x.trim()).join("\n"));
      this.markDirty(s.id);
      return { started: true };
    }
    // Its first message (or the one that woke it) still waits for the CLI: this one goes after it.
    if (s.term.state === "live" && s.pendingPrompt && (!text.startsWith("/") || this.notReady(s)) && (text.trim() || images.length)) {
      this.queueMessage(s.id, text, images);
      return { started: false, queued: true };
    }
    // A question on screen that herdr-core doesn't see (Codex's "Enable full access?" over its
    // chat): the message's Enter would answer it. It waits for the answer in the queue.
    // (A message to a waiting plan is the reply to it: agy's input is open.)
    if (s.term.state === "live" && s.prompt && !isAgyPlan(s.prompt) && this.viewState(s) === "blocked" && (text.trim() || images.length)) {
      this.queueMessage(s.id, text, images);
      return { started: false, queued: true };
    }
    const go = () =>
      this.inOrder(s, async () => {
        const r = await this.sendNow(s, text, images);
        this.noteCommand(s, text.trim());
        return r;
      });
    // (A command, like /model, leaves the plan waiting.)
    return isAgyPlan(s.prompt) && !/^\/(?!goal\b|plan\b)/.test(text) ? this.pastPlan(s, go) : go();
  }

  /** What a command Codex or Pi took by name changed, shown at once (Codex's transcript says it
   * only with the next reply, if at all; Pi's writes the change as it happens, which then agrees,
   * see `piFromTranscript`): Codex's "/model <slug> [--reasoning=<level>]" and
   * "/permissions <profile> …", Pi's "/model <id>" and "/thinking <level>". Typed by the user,
   * sent from a menu or from the queue alike. */
  private noteCommand(s: Session, text: string) {
    if (s.provider === "codex") this.codexCommandRow(s, text);
    if (s.provider === "agy") {
      // Its status line says so too, a moment later.
      const m = /^\/(model|effort)\s+(\S+)\s*$/.exec(text);
      const { model, effort } = m ? (m[1] === "model" ? agyModel(m[2]!) : { model: undefined, effort: m[2]! }) : {};
      if (!model && !effort) return;
      if (model && s.agy) s.agy = { ...s.agy, model, modelLabel: knownModels()?.agy?.models.find((x) => x.id === model)?.label };
      if (effort) s.effortNow = effort;
      return this.markDirty(s.id);
    }
    if (s.provider !== "codex" && s.provider !== "pi") return;
    const model = /^\/model\s+(\S+)((?:\s+--(?:reasoning|speed)=\S+)*)\s*$/.exec(text);
    if (model) {
      this.notedModel(s, model[1]!);
      const effort = /--reasoning=(\S+)/.exec(model[2] ?? "")?.[1];
      if (effort && s.provider === "codex") {
        s.effortNow = effort;
        s.effortSet = true;
        // Its footer redraws a moment later: an older level read meanwhile isn't taken.
        s.effortPicked = { effort, until: Date.now() + 15_000 };
        s.term.labels = { ...(s.term.labels ?? {}), [L.effort]: effort };
        this.hc?.call("terminal.label", { terminal: s.term.address, labels: { [L.effort]: effort } }).catch(() => {});
        this.markDirty(s.id);
      }
      return;
    }
    const level = s.provider === "pi" ? /^\/thinking\s+(\S+)\s*$/.exec(text)?.[1] : undefined;
    const access = s.provider === "codex" ? CODEX_ACCESS.find((a) => a.command === text) : undefined;
    if (access?.id === "full-access") {
      // Codex asks "Enable full access?" first: its card, for the user to answer here (a message
      // typed into it would say yes). The level shows once Codex writes that it took it.
      for (const ms of [400, 1200, 2500]) setTimeout(() => void this.refreshPrompt(s), ms);
      return;
    }
    const opt = level ? MODES.pi?.options.find((o) => o.id === level) : access ? MODES.codex?.options.find((o) => o.id === access.id) : undefined;
    if (!opt) return;
    s.modeNow = opt.label;
    if (s.term.labels?.[L.mode] !== opt.id) {
      s.term.labels = { ...(s.term.labels ?? {}), [L.mode]: opt.id };
      this.hc?.call("terminal.label", { terminal: s.term.address, labels: { [L.mode]: opt.id } }).catch(() => {});
    }
    this.markDirty(s.id);
  }

  /** A command for a running Codex: now while it rests, else queued for the turn's end (it refuses
   * /permissions and /model mid-turn). */
  private sendOrQueue(s: Session, text: string): Promise<{ queued?: boolean }> {
    const st = this.viewState(s);
    if (st === "working" || st === "starting" || st === "blocked") {
      this.queueMessage(s.id, text);
      return Promise.resolve({ queued: true });
    }
    return this.send(s.id, text).then(() => ({}));
  }

  /** Codex writes nothing of a slash command it took: the chat shows it (as Claude Code's own
   * command rows), its /permissions by the level's name. Its /compact shows as the compaction
   * it writes; /stop settles the background shells' rows. */
  private codexCommandRow(s: Session, text: string) {
    const t = text.trim();
    const name = /^\/([A-Za-z][\w-]*)(?:\s|$)/.exec(t)?.[1];
    if (!name || name === "compact" || !codexBuiltin(name)) return;
    const access = CODEX_ACCESS.find((a) => a.command === t);
    const label = access && MODES.codex?.options.find((o) => o.id === access.id)?.label;
    const row: ChatItem = { id: `cmd:${Date.now()}:${++this.commandRows}`, kind: "command", text: label ? `/permissions ${label}` : clip(t, 200), ts: new Date().toISOString() };
    const changed: ChatItem[] = s.upsert(row) ? [row] : [];
    if (/^\/stop$/.test(t)) for (const it of s.projector?.stopShells?.() ?? []) if (s.upsert(it)) changed.push(it);
    if (changed.length && this.openChats.has(s.id)) this.emitItems(s, changed);
    this.markDirty(s.id);
  }

  /** Codex's rollout said what it runs with (`thread_settings_applied`, `turn_context`): its
   * access level, effort and Plan mode are that now, over its footer and ADE's own last command
   * (a level chosen in Codex's own /permissions menu shows too). */
  private applyCodexSettings(s: Session) {
    const p = s.projector;
    if (!p?.settings || !p.settingsSeq || p.settingsSeq === s.settingsSeen) return;
    s.settingsSeen = p.settingsSeq;
    const { access, effort, plan } = p.settings;
    if (effort && !this.effortHeld(s, effort)) {
      s.effortNow = effort;
      s.effortSet = true;
    }
    if (plan !== undefined) s.planNow = plan;
    const opt = access ? MODES.codex?.options.find((o) => o.id === access) : undefined;
    if (opt) {
      s.modeNow = opt.label;
      if (s.term.labels?.[L.mode] !== opt.id && s.term.state === "live") {
        s.term.labels = { ...(s.term.labels ?? {}), [L.mode]: opt.id };
        this.hc?.call("terminal.label", { terminal: s.term.address, labels: { [L.mode]: opt.id } }).catch(() => {});
      }
    }
    this.markDirty(s.id);
  }

  /** Codex's /stop: its background terminals end. Sent now while it rests, else after the turn. */
  async stopShells(id: string): Promise<{ queued?: boolean }> {
    const s = this.need(id);
    if (s.provider === "pi") {
      // Shepherd's Pi tools run each in a terminal of its own: end those; Pi hears of each end.
      const hc = this.needHc();
      for (const tid of s.tasks) {
        const it = s.items.get(tid);
        if (it?.kind !== "tool" || it.bg !== "shell" || it.status !== "running" || !it.term) continue;
        const killed = await hc.call("terminal.kill", { terminal: it.term }).then(() => true, () => false);
        // (Its message comes only once Pi's turn is over; it may have settled the row meanwhile.)
        const now = s.items.get(tid);
        if (!killed || now?.kind !== "tool" || now.status !== "running") continue;
        const next: ChatItem = { ...now, status: "error", result: "Stopped", resultChars: undefined };
        if (s.upsert(next) && this.openChats.has(s.id)) this.emitItems(s, [next]);
        this.markDirty(s.id);
      }
      return {};
    }
    if (s.provider !== "codex") throw new Error(`${PROVIDERS[s.provider].label} has no /stop.`);
    return this.sendOrQueue(s, "/stop");
  }

  /** Codex or Pi took "/model <id>": shown at once (Codex's transcript names a model only with the
   * next reply), and Resume, Fork and Restore start on it. */
  private notedModel(s: Session, id: string) {
    if (s.provider === "pi") id = wholePiModel(id);
    s.modelAsked = { id, reply: modelNow(s) };
    if (s.term.labels?.[L.model] !== id) {
      s.term.labels = { ...(s.term.labels ?? {}), [L.model]: id };
      this.hc?.call("terminal.label", { terminal: s.term.address, labels: { [L.model]: id } }).catch(() => {});
    }
    this.markDirty(s.id);
  }

  /** Pi writes a thinking level or model change as it happens (Ctrl+T, ⇧⇥ or /model in its
   * terminal as well as ADE's commands): the transcript's latest is the mode and model, and Resume,
   * Fork and Restore start on them. */
  private piFromTranscript(s: Session) {
    const level = s.projector?.thinkingLevel;
    if (level && level !== s.piLevelSeen) {
      s.piLevelSeen = level;
      const opt = MODES.pi?.options.find((o) => o.id === level);
      if (opt) {
        s.modeNow = opt.label;
        this.labelOnce(s, L.mode, opt.id);
      }
    }
    const model = s.projector?.modelRef;
    // No label yet (an imported session), or one without the provider (typed so, or written by an
    // older ADE): it is made whole.
    if (model && s.term.state === "live" && (model !== s.piModelSeen || !s.term.labels?.[L.model] || model.endsWith(`/${s.term.labels?.[L.model]}`))) {
      s.piModelSeen = model;
      this.labelOnce(s, L.model, model);
    }
  }

  private labelOnce(s: Session, key: string, value: string) {
    if (s.term.labels?.[key] === value || s.term.state !== "live") return;
    s.term.labels = { ...(s.term.labels ?? {}), [key]: value };
    this.hc?.call("terminal.label", { terminal: s.term.address, labels: { [key]: value } }).catch(() => {});
  }

  /** Whether a message to this ended agent may resume its CLI: one Shepherd snoozed, or any agent
   * CLI (not a shell or a worktree's script) whose session the CLI can still resume. */
  private wakes(s: Session): boolean {
    if (s.provider === "shell" || !s.sessionId) return false;
    const role = s.term.labels?.[L.role];
    if (role && role !== "bot") return false;
    return !!this.state.state.asleep?.includes(s.id) || this.canResume(s.provider, s.term.cwd, s.sessionId);
  }

  /** Resume the CLI, and give it the message once it is ready, as a new agent's first message goes
   * (see flushPending): after its first idle, or Codex's composer on screen. A second message sent
   * meanwhile waits in the queue behind it (see `send`). */
  private async wakeWith(s: Session, text: string, images: string[]) {
    // One it never got, as its CLI ended while it still started: that one first, this one after it.
    const held = s.pendingPrompt;
    await this.startAgain(s);
    if (held) {
      this.setPending(s, held);
      const next = text.trim() || images.length ? this.queueMessage(s.id, text, images).key : undefined;
      this.markDirty(s.id);
      try {
        await this.staysUp(s);
      } catch (e) {
        // This one goes back to its sender; the held one, said to be on its way, still waits.
        if (next) this.unqueue(s.id, next);
        throw e;
      }
      return { started: true, woke: true };
    }
    if (!text.trim() && !images.length) {
      await this.staysUp(s);
      return { started: false };
    }
    this.rememberCommand(s.provider, text);
    if (images.length && s.provider === "codex") s.pendingImages = { text, images };
    this.setPending(s, [text, images.map(pathArg).join(" ")].filter((x) => x.trim()).join("\n"));
    this.markDirty(s.id);
    try {
      await this.staysUp(s);
    } catch (e) {
      // It never got there: back to whoever sent it, not kept for a later start as well.
      s.pendingImages = undefined;
      this.setPending(s, undefined);
      this.markDirty(s.id);
      throw e;
    }
    return { started: true, woke: true };
  }

  /** A level read from the screen or transcript that an effort ADE just picked holds over. */
  private effortHeld(s: Session, level: string): boolean {
    const p = s.effortPicked;
    return !!p && Date.now() < p.until && level !== p.effort;
  }

  /** One thing typed into a session at a time, each waiting for the one before it to be done
   * (a command like /effort until its reply is seen): a message typed while the CLI still
   * handles a command can be lost. */
  private async inOrder<T>(s: Session, fn: () => Promise<T>): Promise<T> {
    const before = s.typing ?? Promise.resolve();
    let done!: () => void;
    const mine = new Promise<void>((r) => (done = r));
    const chain = before.then(() => mine);
    s.typing = chain;
    // Never held forever by one that hangs.
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([before, new Promise((r) => (timer = setTimeout(r, 15_000)))]);
    clearTimeout(timer);
    // A breath after the last one: the CLI drops what is typed while it still redraws from it.
    const since = Date.now() - (s.typedMs ?? 0);
    if (since < 400) await new Promise((r) => setTimeout(r, 400 - since));
    try {
      return await fn();
    } finally {
      s.typedMs = Date.now();
      done();
      if (s.typing === chain) s.typing = undefined;
    }
  }

  /** Antigravity takes a model with its effort in one name: the one it has now, where the model has it. */
  private agyNames(s: Session, text: string): string {
    const asked = s.provider === "agy" ? /^\/model\s+(\S+)\s*$/.exec(text)?.[1] : undefined;
    const listed = asked ? knownModels()?.agy?.models.find((m) => m.id === asked) : undefined;
    const levels = listed?.efforts ?? [];
    if (!levels.length) return text;
    return `/model ${asked}-${[s.effortNow, listed!.defaultEffort, "medium", levels[0]].find((e) => e && levels.includes(e))}`;
  }

  private async sendNow(s: Session, text: string, images: string[] = []) {
    const hc = this.needHc();
    this.rememberCommand(s.provider, text);
    if (s.term.state !== "live") throw new Error("This session has ended. Resume it first.");
    if (s.restoreClear) await s.restoreClear;
    // A message that starts a turn: the files as they are now, before the agent touches them.
    // Bounded, so a huge tree never holds the message up for long.
    if (!this.isBusy(s)) await Promise.race([this.beginTurn(s), new Promise((r) => setTimeout(r, 8000))]).catch(() => {});
    const sentMs = Date.now();
    text = this.agyNames(s, text);
    let r;
    if (images.length && s.provider === "codex") {
      r = await this.pasteAndSubmit(s, [...images.map(pathArg), text].filter((x) => x.trim()));
    } else {
      const full = [text, images.map(pathArg).join(" ")].filter((x) => x.trim()).join("\n");
      r = await hc.call("terminal.send", { terminal: s.term.address, text: full, force: s.provider === "agy" && (!s.prompt || isAgyPlan(s.prompt)) && agyAwaitsPlan(s.term.status) });
    }
    s.sentAny = true;
    s.tail?.lookSoon();
    s.lastSendMs = Date.now();
    s.lastSent = { text, ms: sentMs };
    return r;
  }

  /** Paste each piece as its own paste, then press Enter. herdr-core's send pastes only one
   * piece, and would wait out the "draft" a separate paste leaves, so this goes through a
   * short-lived stream at the terminal's own size (attaching never resizes it). */
  private async pasteAndSubmit(s: Session, pieces: string[], o: { waitForEnter?: boolean; force?: boolean } = {}) {
    const hc = this.needHc();
    const t = await hc.call("terminal.get", { terminal: s.term.address });
    // This path presses Enter itself, which would pick a dialog's highlighted option: refuse
    // while herdr-core or the core's own reading of the screen sees one.
    if ((t.status?.state === "blocked" && !o.force) || s.prompt) throw new Error("Answer the CLI's question first.");
    const res = await hc.call("terminal.attach", { terminal: s.term.address, cols: t.cols, rows: t.rows, history: 0 });
    hc.registerStream(res.channel, { onData: () => {}, onClose: () => {} });
    try {
      for (const p of pieces) {
        hc.sendData(res.channel, `\x1b[200~${p}\x1b[201~`);
        await new Promise((r) => setTimeout(r, 150));
      }
      // A menu like /rewind starts nothing hc waits to see: press Return right here instead.
      if (o.waitForEnter === false) hc.sendData(res.channel, "\r");
    } finally {
      hc.sendData(res.channel, "", Kind.CLOSE);
    }
    if (o.waitForEnter === false) return null;
    return hc.call("terminal.keys", { terminal: s.term.address, keys: ["enter"] });
  }

  /** Claude Code: go back to before one of the user's messages, with its own /rewind. ADE opens
   * the menu and moves to that message; the CLI's next step (restore the conversation, the code,
   * or both) shows as the prompt card. */
  async rewind(id: string, item: string) {
    const hc = this.needHc();
    const s = this.need(id);
    if (s.provider === "pi") return this.rewindPi(s, item);
    if (s.provider === "agy") return isAgyPlan(s.prompt) ? this.pastPlan(s, () => this.rewindAgy(s, item)) : this.rewindAgy(s, item);
    if (s.provider !== "claude") throw new Error("Only Claude Code can go back in its conversation.");
    const it = s.items.get(item);
    if (it?.kind !== "user") throw new Error("Choose one of your messages.");
    if (s.term.state !== "live") throw new Error("This session has ended. Resume it first.");
    const t = await hc.call("terminal.get", { terminal: s.term.address });
    if (t.status?.state === "blocked" || s.prompt) throw new Error("Answer Claude Code's question first.");
    if (this.isBusy(s)) throw new Error("Wait until Claude Code finishes this turn.");
    // One at a time: a second /rewind would be typed into the first one's list.
    // Going back is what the screen says (its list or its card up), or a call of ours still typing it;
    // one left over with neither (it ended unseen) doesn't hold the next one back.
    if (s.rewinding) {
      const screen = (await hc.call("terminal.read", { terminal: s.term.address }).catch(() => null))?.text ?? "";
      if (s.rewindCall || rewindOpen(REWIND_LIST, screen) || rewindOpen(REWIND_CARD, screen)) throw new Error("Claude Code is already going back. Finish that first.");
      s.rewinding = undefined;
    }
    // Followed as ADE's from the start (not taken for one the user opened in the terminal).
    s.rewinding = { text: it.text, ...(it.images ? { images: it.images } : {}), item, since: Date.now() };
    s.rewindCall = true;
    try {
      // In turn with what is typed into it: a message never lands in its list (its Enter would pick).
      return await this.inOrder(s, () => this.rewindTo(s, it, item));
    } catch (e) {
      if (s.rewinding?.item === item && !s.prompt) s.rewinding = undefined;
      throw e;
    } finally {
      s.rewindCall = false;
    }
  }

  /** Pi: ADE's extension's /ade-rewind takes Pi's session to before the message (its /tree,
   * without a summary; the conversation only, files stay as they are). The chat is cut at once,
   * and the message goes back to the composer. */
  private async rewindPi(s: Session, item: string) {
    const hc = this.needHc();
    const it = s.items.get(item);
    if (it?.kind !== "user") throw new Error("Choose one of your messages.");
    if (s.term.state !== "live") throw new Error("This session has ended. Resume it first.");
    const t = await hc.call("terminal.get", { terminal: s.term.address });
    if (t.status?.state === "blocked" || s.prompt) throw new Error("Answer Pi's question first.");
    if (this.isBusy(s)) throw new Error("Wait until Pi finishes this turn.");
    const entry = (s.projector as PiProjector | undefined)?.entryOf(item);
    if (!entry || !/^[\w-]{1,64}$/.test(entry)) throw new Error("Pi can't go back to that message.");
    await this.inOrder(s, async () => {
      // A Pi started before Shepherd's extension had /ade-rewind would take it as a message: its
      // extensions loaded again (/reload) first. Only that extension writes the commands file.
      if (!existsSync(piCommandsFile(s.id))) {
        await hc.call("terminal.send", { terminal: s.term.address, text: "/reload", force: false });
        const until = Date.now() + 10_000;
        while (!existsSync(piCommandsFile(s.id)) && Date.now() < until) await new Promise((r) => setTimeout(r, 250));
        if (!existsSync(piCommandsFile(s.id))) throw new Error("This Pi can't go back from Shepherd. Restart it, then try again.");
      }
      await hc.call("terminal.send", { terminal: s.term.address, text: `/ade-rewind ${entry}`, force: false });
      s.lastSendMs = Date.now();
    });
    this.cutBefore(s, item);
    this.emit("composer.fill", { id: s.id, text: it.text, ...(it.images ? { images: it.images } : {}) });
    return {};
  }

  /** Antigravity: its own /rewind, a list of the user's messages. Choosing one restores the conversation
   * at once (files stay as they are) and puts the message in its input, which goes to the composer. */
  private async rewindAgy(s: Session, item: string) {
    const hc = this.needHc();
    const it = s.items.get(item);
    if (it?.kind !== "user") throw new Error("Choose one of your messages.");
    if (s.term.state !== "live") throw new Error("This session has ended. Resume it first.");
    if (s.prompt || (s.term.status?.state === "blocked" && !agyAwaitsPlan(s.term.status))) throw new Error("Answer Antigravity's question first.");
    if (this.isBusy(s)) throw new Error("Wait until Antigravity finishes this turn.");
    const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
    const read = async () => ((await hc.call("terminal.read", { terminal: s.term.address }).catch(() => null))?.text ?? "") as string;
    const keys = (k: string[]) => hc.call("terminal.keys", { terminal: s.term.address, keys: k });
    // What it lists: the user's messages, newest at the bottom, under them "(current)".
    const newer = s.list().filter((x): x is Extract<ChatItem, { kind: "user" }> => x.kind === "user");
    newer.splice(0, newer.findIndex((x) => x.id === item) + 1);
    // Followed up from there message by message, so that one that reads like it is never taken for it. (A line
    // that is none of them is a command.)
    const wanted = [...newer.reverse(), it];
    let at = 0;
    await this.inOrder(s, async () => {
      await this.pasteAndSubmit(s, ["/rewind"], { waitForEnter: false, force: true });
      let screen = "";
      for (let i = 0; i < 50 && !agyRewindOpen(screen); i++) {
        await sleep(60);
        screen = await read();
      }
      if (!agyRewindOpen(screen)) throw new Error("Antigravity didn't open its rewind list.");
      let found = false;
      for (let i = 0, still = 0; i < 400 && still < 4 && !found; i++) {
        const was = screen;
        if (!still) await keys(["up"]);
        await sleep(still ? 150 : 60);
        screen = await read();
        if (screen === was) {
          still++;
          continue;
        }
        still = 0;
        const w = wanted[at]!;
        if (agyShows(agyRewindCursor(screen), w.text, !!w.images)) found = ++at === wanted.length;
      }
      if (!found) {
        await keys(["esc"]);
        throw new Error("That message isn't in Antigravity's rewind list.");
      }
      await keys(["enter"]);
      for (let i = 0; i < 60 && agyRewindOpen(screen); i++) {
        await sleep(50);
        screen = await read();
      }
      if (agyRewindOpen(screen)) throw new Error("Antigravity didn't go back. Look at its terminal.");
      // The message is in its input now: out of it, or the next one would be added to it.
      let left = agyInput(await read());
      for (let same = 0; left !== "" && same < 25; ) {
        // A line at a time, as many as show.
        if (left) await keys(Array.from({ length: Math.min(left.split("\n").length, 20) }, () => ["ctrl+u", "backspace"]).flat());
        await sleep(60);
        const now = agyInput(await read());
        same = now === left ? same + 1 : 0;
        left = now;
      }
      if (left !== "") this.emit("notice", { text: "Part of that message is still in Antigravity's own input. Clear it in the terminal before you send.", tone: "error" });
      s.lastSendMs = Date.now();
    });
    this.cutBefore(s, item);
    this.emit("composer.fill", { id: s.id, text: it.text, ...(it.images ? { images: it.images } : {}) });
    return {};
  }

  private async rewindTo(s: Session, it: Extract<ChatItem, { kind: "user" }>, item: string) {
    const hc = this.needHc();
    // Claude's list shows each message's first line (cut with "…" when long), newest at the bottom,
    // compared as `showsMessage` does.
    const target = firstKey(it.text);
    const key = firstKey;
    const fits = (raw: string) => showsMessage(raw, it.text);
    // Claude's list has the user's messages in order, as the chat does: the chosen one is as many
    // steps up from "(current)" as it is from the end, checked by its text. If the two disagree,
    // the text decides, skipping the newer messages with the same first line.
    const users = s.list().filter((x) => x.kind === "user");
    const newer = users.slice(users.findIndex((x) => x.id === item) + 1);
    const steps = newer.length + 1;
    const skip = newer.filter((x) => key(x.text) === target).length;
    const read = async () => (await hc.call("terminal.read", { terminal: s.term.address }).catch(() => null))?.text ?? "";
    const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
    // Pasted, not "sent": hc waits on what looks like a draft, and Claude's dim suggestion does.
    await this.pasteAndSubmit(s, ["/rewind"], { waitForEnter: false });
    let screen = "";
    for (let i = 0; i < 50 && !/Restore the code and\/or conversation/.test(screen); i++) {
      await sleep(60);
      screen = await read();
    }
    if (!/Restore the code and\/or conversation/.test(screen)) throw new Error("Claude Code didn't open its rewind list.");
    // The highlighted line of the list.
    const cursor = rewindCursor;
    // From "(current)" up, one message at a time, to the chosen one; the top is where Up changes nothing.
    let seen = 0;
    let fallback = -1;
    // The entry where the chat's order puts it, whatever its text: the last resort (Claude's card
    // then names the message, and Never mind backs out).
    let byPlace = -1;
    const choose = async (down: number) => {
      if (down > 0) {
        await hc.call("terminal.keys", { terminal: s.term.address, keys: Array(down).fill("down") });
        await sleep(150);
      }
      s.rewinding = { text: it.text, ...(it.images ? { images: it.images } : {}), item, since: Date.now() };
      await hc.call("terminal.keys", { terminal: s.term.address, keys: ["enter"] });
      // Claude's next question (restore the conversation, the code, both; summarize) shows as the
      // card as soon as it is drawn, not after a fixed wait.
      for (let k = 0; k < 40; k++) {
        await sleep(50);
        if (rewindOpen(REWIND_CARD, await read())) break;
      }
      await this.refreshPrompt(s);
      const sel = s.prompt?.options.find((o) => o.selected)?.label;
      if (s.rewinding && sel && /point before/i.test(s.prompt?.question ?? "")) s.rewinding.choice = sel;
      return { ok: true };
    };
    // The list is most often as the chat: jump to the message at once, and check its text there.
    const cursorNow = async (from: string) => {
      for (let k = 0; k < 12; k++) {
        await sleep(50);
        screen = await read();
        if (cursor(screen) !== from) break;
      }
      return cursor(screen);
    };
    if (steps > 1 && skip === 0) {
      const from = cursor(screen);
      await hc.call("terminal.keys", { terminal: s.term.address, keys: Array(steps).fill("up") });
      const at = await cursorNow(from);
      if (at && at !== "(current)" && fits(at)) return choose(0);
      // Not it: back to "(current)", and up one at a time.
      await hc.call("terminal.keys", { terminal: s.term.address, keys: Array(steps).fill("down") });
      await cursorNow(at);
    }
    let i = 0;
    for (; i < 200; i++) {
      const at = cursor(screen);
      const here = at && at !== "(current)" && fits(at);
      if (here && fallback < 0 && seen++ === skip) fallback = i;
      if (i === steps && at && at !== "(current)") byPlace = i;
      // By position; or, when that entry isn't it, back down to the one the text found.
      if (i === steps && here) return choose(0);
      if (i > steps && fallback >= 0) return choose(i - fallback);
      const before = screen;
      await hc.call("terminal.keys", { terminal: s.term.address, keys: ["up"] });
      await sleep(60);
      screen = await read();
      if (screen === before) {
        // Unchanged: the top of the list, unless Claude was slow to redraw.
        await sleep(300);
        screen = await read();
        if (screen === before) break;
      }
    }
    if (fallback >= 0) return choose(i - fallback);
    if (byPlace >= 0) return choose(i - byPlace);
    await hc.call("terminal.keys", { terminal: s.term.address, keys: ["esc"] });
    throw new Error("That message isn't in Claude Code's rewind list.");
  }

  /** The next mode, as ⇧⇥ in the CLI's own box does (Claude Code's permissions, Pi's thinking),
   * then what its screen says now. Not while a question waits: the key would go to it. */
  async cycleMode(id: string): Promise<{ mode?: string }> {
    const hc = this.needHc();
    const s = this.need(id);
    if (s.provider !== "claude" && s.provider !== "pi" && s.provider !== "agy") throw new Error(`${PROVIDERS[s.provider].label} changes its mode in its own menu.`);
    if (s.prompt) throw Object.assign(new Error("Answer the question first."), { kind: "prompt" });
    if (s.provider === "agy" && s.term.labels?.[L.mode] === "always-proceed") throw new Error(ALWAYS_PROCEEDS);
    const now = () => this.modeShown(s);
    s.modeBusy = true;
    let mode: string | undefined;
    try {
      const before = await now();
      await hc.call("terminal.keys", { terminal: s.term.address, keys: ["shift+tab"] });
      // Read until the screen shows a change, for a CLI slow to redraw (busy streaming).
      for (const ms of [120, 250, 500, 800, 1200]) {
        await new Promise((r) => setTimeout(r, ms));
        const seen = await now();
        if (seen && seen !== before) {
          mode = seen;
          break;
        }
      }
    } finally {
      s.modeBusy = false;
    }
    // Not seen to change: unknown (not the old mode), and noteScreen picks it up when it redraws.
    if (mode) {
      s.modeNow = mode;
      this.keepMode(s, mode, true);
      this.markDirty(id);
    }
    return { mode };
  }

  /** A mode chosen by name ("Plan", "High"): the CLIs only cycle (⇧⇥), so this steps through
   * the cycle, reading the screen after each step, until the screen shows it. A mode this session
   * never reaches (not enabled for it) ends the cycle where it began, and says so. */
  async setMode(id: string, target: string): Promise<{ mode?: string; queued?: boolean }> {
    const s = this.need(id);
    if (!isHarness(s.provider)) throw new Error(`${PROVIDERS[s.provider].label} has no modes.`);
    if (s.prompt) throw Object.assign(new Error("Answer the question first."), { kind: "prompt" });
    if (s.provider === "agy") {
      const opt = MODES.agy!.options.find((o) => o.label === target || o.id === target);
      if (!opt) throw new Error(`“${target}” isn't one of Antigravity's modes.`);
      if (s.term.labels?.[L.mode] === "always-proceed") throw new Error(ALWAYS_PROCEEDS);
      if (opt.id === "always-proceed") throw new Error("Antigravity takes Always proceed only at its start: choose it for a new agent.");
      target = opt.label;
    }
    // Pi sets its thinking level by name (/thinking <level>), at any time; Codex its access level by
    // profile (/permissions <profile> …), once its turn is over: nothing to read or cycle.
    if (s.provider === "pi") {
      const opt = MODES.pi?.options.find((o) => o.label === target || o.id === target);
      if (!opt) throw new Error(`“${target}” isn't one of Pi's thinking levels.`);
      await this.send(id, `/thinking ${opt.id}`);
      return { mode: opt.label };
    }
    if (s.provider === "codex") {
      const opt = MODES.codex?.options.find((o) => o.label === target || o.id === target);
      const access = opt && CODEX_ACCESS.find((a) => a.id === opt.id);
      if (!opt || !access) throw new Error(`“${target}” isn't one of Codex's access levels.`);
      const r = await this.sendOrQueue(s, access.command);
      // Full Access: Codex asks first (its card); the level changes once that is answered.
      return { mode: opt.label, ...(r.queued ? { queued: true } : access.id === "full-access" ? { confirming: true } : {}) };
    }
    const step = async () => {
      s.modeBusy = true;
      try {
        return await this.stepToMode(s, target);
      } finally {
        s.modeBusy = false;
      }
    };
    return s.provider === "agy" ? this.inOrder(s, step) : step();
  }

  /** The mode the CLI is in now: Antigravity's status line says it, the others' screens do. */
  private async modeShown(s: Session): Promise<string | undefined> {
    if (s.provider === "agy") {
      try {
        const id = agyStatus(JSON.parse(readFileSync(sessionHookFile(s.id), "utf8"))).mode;
        return MODES.agy!.options.find((o) => o.id === id)?.label ?? id;
      } catch {
        return undefined;
      }
    }
    return modeOnScreen(s.provider, (await this.needHc().call("terminal.read", { terminal: s.term.address }).catch(() => null))?.text ?? "");
  }

  /** Claude Code: the mode it is in goes with its terminal, so that woken or resumed it isn't back in the one
   * it started in, or in the user's own, which may ask less. `picked`: the user chose it in Shepherd. Full access
   * is kept only so, never for what a screen seems to say. */
  private keepMode(s: Session, label: string | undefined, picked = false) {
    if (s.provider !== "claude" || !label) return;
    const id = label === "Default permissions" ? "manual" : MODES.claude!.options.find((o) => o.label === label)?.id;
    if (!id || (id === "bypassPermissions" && !picked)) return;
    const labels: Record<string, string> = {};
    if (s.term.labels?.[L.mode] !== id) labels[L.mode] = id;
    // The one it was started in or given before, by the user.
    if ([id, s.term.labels?.[L.mode]].includes("bypassPermissions") && s.term.labels?.[L.mayBypass] !== "1") labels[L.mayBypass] = "1";
    if (!Object.keys(labels).length) return;
    s.term.labels = { ...(s.term.labels ?? {}), ...labels };
    this.hc?.call("terminal.label", { terminal: s.term.address, labels }).catch(() => {});
  }

  private async stepToMode(s: Session, target: string): Promise<{ mode?: string }> {
    const hc = this.needHc();
    const id = s.id;
    const read = () => this.modeShown(s);
    const start = await read();
    if (!start) throw new Error("Couldn't tell the mode from its screen. Change it in the terminal.");
    // Claude Code names the mode that asks each time only on some screens.
    const asks = (m: string | undefined) => m === "Manual" || m === "Default permissions";
    const there = (m: string | undefined) => m === target || (s.provider === "claude" && asks(m) && asks(target));
    if (there(start)) return this.keepMode(s, start, true), { mode: start };
    // In full access by its user's own settings, and picked out of it here: it may go back.
    if (s.provider === "claude" && start === "Bypass permissions") this.keepMode(s, start, true);
    let mode: string | undefined = start;
    const seen = new Set([start]);
    for (let step = 0; step < 10; step++) {
      const before = mode;
      await hc.call("terminal.keys", { terminal: s.term.address, keys: ["shift+tab"] });
      for (const ms of [120, 250, 500, 800]) {
        await new Promise((r) => setTimeout(r, ms));
        mode = await read();
        if (mode && mode !== before) break;
      }
      if (!mode || mode === before) break;
      // Only where it ends is said: the modes on the way are not news (the app shows the pick).
      if (there(mode)) {
        s.modeNow = mode;
        this.keepMode(s, mode, true);
        this.markDirty(id);
        return { mode };
      }
      // Round again to where it began: the target isn't in this session's cycle.
      if (seen.has(mode)) break;
      seen.add(mode);
    }
    if (mode) {
      s.modeNow = mode;
      this.keepMode(s, mode);
      this.markDirty(id);
    }
    throw new Error(`${target} isn't available in this session${mode ? ` (it's on ${mode})` : ""}.`);
  }

  /** Claude Code: a new effort, with its /effort. Claude also keeps it as the user's default for
   * new sessions (its own doing). Codex changes effort in its /model menu, so not here. */
  async setEffort(id: string, effort: string): Promise<{ effort?: string; queued?: boolean }> {
    const hc = this.needHc();
    const s = this.need(id);
    if (s.provider === "codex") {
      // Codex takes the effort with its model: "/model <slug> --reasoning=<level>".
      const model = s.modelAsked?.id ?? s.projector?.usage?.model ?? s.term.labels?.[L.model] ?? knownModels()?.codex?.default;
      if (!model) throw new Error("Codex hasn't said which model it runs yet. Change the effort in the terminal.");
      if (!/^[a-z]+$/.test(effort)) throw new Error(`“${effort}” isn't a reasoning effort.`);
      if (s.prompt) throw Object.assign(new Error("Answer the question first."), { kind: "prompt" });
      const r = await this.sendOrQueue(s, `/model ${model} --reasoning=${effort}`);
      return { effort, ...(r.queued ? { queued: true } : {}) };
    }
    if (s.provider === "agy") {
      if (s.prompt) throw Object.assign(new Error("Answer the question first."), { kind: "prompt" });
      const takes = () => {
        const levels = agyEfforts(knownModels()?.agy, s.agy?.model ?? s.term.labels?.[L.model]);
        if (!levels.includes(effort)) throw new Error(levels.length ? `“${effort}” isn't one of this model's efforts.` : "This model has no efforts to choose from.");
      };
      if (s.term.state !== "live" || s.pendingPrompt || this.notReady(s)) {
        takes();
        await this.send(id, `/effort ${effort}`);
        return { effort };
      }
      // At any time: a turn going on ends on the one it began with. Checked once its turn to be typed comes: a
      // model picked just before has other levels.
      await this.inOrder(s, async () => {
        takes();
        await this.sendNow(s, `/effort ${effort}`);
        this.noteCommand(s, `/effort ${effort}`);
      });
      return { effort };
    }
    if (s.provider !== "claude") throw new Error(`${PROVIDERS[s.provider].label} has no effort to set.`);
    if (!EFFORTS.claude.some((e) => e.id === effort)) throw new Error(`“${effort}” isn't one of Claude Code's efforts.`);
    if (s.prompt) throw Object.assign(new Error("Answer the question first."), { kind: "prompt" });
    // A message sent meanwhile waits until the CLI has said it (see inOrder).
    return this.inOrder(s, () => this.changeEffort(s, effort));
  }

  private async changeEffort(s: Session, effort: string): Promise<{ effort?: string }> {
    const hc = this.needHc();
    const id = s.id;
    const read = async () => (await hc.call("terminal.read", { terminal: s.term.address }).catch(() => null))?.text ?? "";
    // Shown at once: the reply confirms it (or says otherwise) a moment later.
    const was = { now: s.effortNow, set: s.effortSet };
    const undo = () => {
      s.effortPicked = undefined;
      s.effortNow = was.now;
      s.effortSet = was.set;
      this.markDirty(id);
    };
    s.effortPicked = { effort, until: Infinity };
    s.effortNow = effort;
    s.effortSet = true;
    s.screenMs = Date.now();
    this.markDirty(id);
    // The /effort lines on screen before this one: its own is a new one after them.
    const before = effortEchoes(await read());
    // Its reply, under its own line (the newest /effort): the indicator and the start banner may
    // still name the old level, and an earlier change's reply is still above.
    const answered = async (waits: number[]) => {
      for (const ms of waits) {
        await new Promise((r) => setTimeout(r, ms));
        const screen = await read();
        const said = effortEchoes(screen) > before ? effortReplyOnScreen(screen, effort) : undefined;
        if (said) return said;
      }
      return undefined;
    };
    let seen: string | undefined;
    try {
      await this.sendNow(s, `/effort ${effort}`);
      seen = await answered([300, 500, 800, 1200]);
      if (!seen) {
        // Not taken (typed while Claude was still on the last one): still in its input, Return;
        // gone, typed again. Then it has to say so.
        const screen = await read();
        if (/^\/effort\b/.test(claudeInputLine(screen))) await hc.call("terminal.keys", { terminal: s.term.address, keys: ["enter"] });
        else if (effortEchoes(screen) <= before) await this.sendNow(s, `/effort ${effort}`);
        seen = await answered([400, 800, 1200, 1600]);
      }
    } catch (e) {
      undo();
      throw e;
    }
    if (!seen) {
      undo();
      throw new Error(`Claude Code didn't take /effort ${effort}. Try again, or set it in the terminal.`);
    }
    {
      // Claude's indicator keeps the old level up to ~20 s after a change.
      s.effortPicked = { effort: seen, until: Date.now() + 20_000 };
      s.effortNow = seen;
      s.screenMs = Date.now();
      // Resume, Fork and Restore start it with the level chosen last, not the one it started with.
      s.term.labels = { ...(s.term.labels ?? {}), [L.effort]: seen };
      hc.call("terminal.label", { terminal: s.term.address, labels: { [L.effort]: seen } }).catch(() => {});
      this.markDirty(id);
    }
    return { effort: seen };
  }


  private tasksOf(s: Session): AgentTask[] | undefined {
    if (!s.tasks.size) return undefined;
    let lastUser = -1;
    for (let i = s.order.length - 1; i >= 0; i--)
      if (s.items.get(s.order[i]!)?.kind === "user") {
        lastUser = i;
        break;
      }
    const out: AgentTask[] = [];
    for (const id of s.tasks) {
      const it = s.items.get(id);
      if (it?.kind !== "tool") continue;
      if (it.status !== "running" && (s.pos.get(id) ?? -1) < lastUser) continue;
      out.push({
        id,
        kind: it.bg === "shell" ? "shell" : "agent",
        // A teammate is known by its name (Claude Code shows it by that in the terminal).
        title: `${s.provider === "claude" && it.sub?.name ? `${it.sub.name} · ` : ""}${it.title.replace(/^Agent · /, "")}`,
        status: it.status,
        ...(it.sub?.ref ? { sub: it.sub.ref } : {}),
      });
    }
    if (!out.length) return undefined;
    // The running ones always show; the settled ones fill what room is left.
    const running = out.filter((t) => t.status === "running").slice(-TASKS_SHOWN);
    let room = TASKS_SHOWN - running.length;
    const kept = new Set(running);
    for (let i = out.length - 1; i >= 0 && room > 0; i--)
      if (!kept.has(out[i]!)) {
        kept.add(out[i]!);
        room--;
      }
    return out.filter((t) => kept.has(t));
  }

  /** The CLI ended: its background shells ended with it. `before`: only those started before the
   * CLI that runs now (one resumed or forked), whose transcript may never say they ended. */
  private settleShells(s: Session, before = Infinity) {
    const changed: ChatItem[] = [];
    for (const id of s.tasks) {
      const it = s.items.get(id);
      if (it?.kind !== "tool" || it.bg !== "shell" || it.status !== "running") continue;
      if (before !== Infinity && !(Date.parse(it.ts ?? "") < before)) continue;
      const next: ChatItem = { ...it, status: "error", result: "The CLI ended before its command finished", resultChars: undefined };
      if (s.upsert(next)) changed.push(next);
    }
    if (changed.length) {
      this.markDirty(s.id);
      if (this.openChats.has(s.id)) this.emitItems(s, changed);
    }
  }

  private todosOf(s: Session): AgentView["todos"] {
    const l = s.projector?.todos?.current();
    if (!l) return undefined;
    const done = l.items.filter((t) => t.status === "completed").length;
    return { items: l.items, toolId: l.toolId, done, total: l.items.length, current: l.current, stale: l.stale || undefined };
  }

  /** The goal as the transcript has it; Codex's footer (with the text ADE sent) until then. */
  /** What the composer's meter shows: the transcript's numbers, the tool calls so far, and for
   * Claude Code a window it never names: 1M when started with one or once the context is past
   * 200k, 200k otherwise (marked as assumed). */
  /** The context window the CLI's own settings give the model the agent runs (its latest /model,
   * else the model its last reply named, else the one it was started with), and for Claude Code
   * where it compacts. Claude Code: 1M for a "[1m]" model, else CLAUDE_CODE_MAX_CONTEXT_TOKENS (the
   * window it takes for a model it doesn't know); its autoCompactWindow (the model's own in
   * modelSettings, else the top-level one), never past the window. Pi and Codex: their lists'. */
  private configuredWindow(s: Session, replied?: string): { window?: number; compactAt?: number } {
    const known = knownModels();
    if (!known) {
      // Not read yet in this core: read now, for the next view.
      void listModels().catch(() => {});
      return {};
    }
    const list = isHarness(s.provider) ? known[s.provider] : undefined;
    if (!list) return {};
    const chosen = s.provider === "claude" ? s.projector?.modelChoice : undefined;
    const launched = s.term.labels?.[L.model] || list.default;
    if (s.provider === "claude") {
      // A /model chosen in its menu has a name only: the listed model of that name. A reply names
      // its model without "[1m]": the listed one it is.
      const byName = chosen && !chosen.id ? list.models.find((m) => m.label.split(" · ")[0]!.trim() === chosen.label) : undefined;
      const asked = byName?.id ?? chosen?.id ?? replied ?? launched;
      const id = (asked && list.aliases?.[asked.toLowerCase()]) || asked;
      const listed = id ? list.models.find((m) => bareModel(m.id) === bareModel(id)) : undefined;
      const window = claudeWindow(id) ?? listed?.window ?? list.maxContext;
      const at = listed?.compactAt ?? (id ? list.compactBy?.[bareModel(id)] : undefined) ?? list.compactAt;
      return { window, compactAt: at && (!window || at < window) ? at : undefined };
    }
    for (const id of [s.modelAsked?.id, s.projector?.modelRef, replied, launched]) {
      if (!id) continue;
      // Pi's replies name the model alone ("auto/deepseek-flash"); its list, "provider/model".
      const m = list.models.find((x) => x.id === id) ?? list.models.find((x) => x.id.endsWith(`/${id}`));
      if (m?.window) return { window: m.window };
    }
    return {};
  }

  private usageOf(s: Session): Usage | undefined {
    const u = (s.projector?.usage ?? s.shelved?.usage) as Usage | undefined;
    if (!u) return undefined;
    const set = this.configuredWindow(s, u.model);
    let window = u.window ?? s.agy?.window ?? set.window;
    let windowAssumed: true | undefined;
    if (!window && s.provider === "claude") {
      // Nothing says: Claude Code's own default, or 1M once the context is past it.
      window = u.context > 200_000 ? 1_000_000 : 200_000;
      windowAssumed = true;
    }
    const compactAt = set.compactAt && (!window || set.compactAt < window) ? set.compactAt : undefined;
    return { ...u, ...(s.agy?.limits ? { limits: s.agy.limits } : {}), ...(window ? { window } : {}), ...(windowAssumed ? { windowAssumed } : {}), ...(compactAt ? { compactAt } : {}), ...(s.toolCount ? { tools: s.toolCount } : {}) };
  }

  private goalOf(s: Session): Goal | undefined {
    if (s.provider !== "claude" && s.provider !== "codex" && s.provider !== "agy") return undefined;
    const g = s.projector?.goal;
    if (g?.status === "active" && g.text === s.goalCleared) return undefined;
    s.goalCleared = undefined;
    if (g || s.provider !== "codex") return g ? { ...g } : undefined;
    return s.goalOnScreen && s.goalOnScreen !== "achieved" && s.goalSent ? { text: s.goalSent, status: s.goalOnScreen } : undefined;
  }

  /** /goal: set one (the agent keeps going until it is met), clear it, and with Codex pause or
   * resume it. Sent like a message, so it starts its turn as the CLI's own /goal does. */
  async goal(id: string, action: string, text?: unknown): Promise<{ goal: Goal | null }> {
    this.needHc();
    const s = this.need(id);
    if (s.provider !== "claude" && s.provider !== "codex" && s.provider !== "agy") throw new Error(`${PROVIDERS[s.provider].label} has no goals.`);
    if (s.prompt) throw Object.assign(new Error("Answer the question first."), { kind: "prompt" });
    if (action === "set") {
      const t = goalText(text);
      await this.send(id, `/goal ${t}`);
      s.goalSent = t;
      s.goalCleared = undefined;
      return { goal: { text: t, status: "active" } };
    }
    if (action === "clear") {
      // Antigravity has no command for it: it gives a goal up when told to.
      await this.send(id, s.provider === "agy" ? AGY_GOAL_STOP : "/goal clear");
      s.goalSent = undefined;
      if (s.provider === "agy") s.goalCleared = s.projector?.goal?.text;
      this.markDirty(s.id);
      return { goal: null };
    }
    if (action === "pause" || action === "resume") {
      if (s.provider !== "codex") throw new Error(`${PROVIDERS[s.provider].label}'s goals can't be paused: clear it instead.`);
      const now = this.goalOf(s);
      await this.send(id, `/goal ${action}`);
      return { goal: now ? { ...now, status: action === "pause" ? "paused" : "active" } : null };
    }
    throw new Error(`Unknown goal action “${action}”.`);
  }

  /** Codex: Plan mode on (its /plan) or off (⇧⇥ goes back to Default). */
  async setPlan(id: string, on: boolean): Promise<{ plan: boolean }> {
    const hc = this.needHc();
    const s = this.need(id);
    if (s.provider !== "codex") throw new Error(`${PROVIDERS[s.provider].label} has no Plan mode to switch here.`);
    if (s.prompt) throw Object.assign(new Error("Answer the question first."), { kind: "prompt" });
    const read = async () => (await hc.call("terminal.read", { terminal: s.term.address }).catch(() => null))?.text ?? "";
    const now = codexPlanOnScreen(await read());
    if (now === on || (!on && now === undefined && !s.planNow)) {
      s.planNow = on;
      this.markDirty(id);
      return { plan: on };
    }
    // /plan while in Plan mode does nothing, and ⇧⇥ outside it would turn it on: each only when needed.
    if (on) await this.send(id, "/plan");
    else await hc.call("terminal.keys", { terminal: s.term.address, keys: ["shift+tab"] });
    let plan: boolean | undefined;
    for (const ms of [200, 400, 800]) {
      await new Promise((r) => setTimeout(r, ms));
      plan = codexPlanOnScreen(await read());
      if (plan === on) break;
    }
    if (plan !== undefined) s.planNow = plan;
    s.screenMs = Date.now();
    this.markDirty(id);
    // Its screen shows the other mode: say so rather than report a switch that didn't happen.
    if (plan === !on) throw new Error(`Codex didn't ${on ? "switch to" : "leave"} Plan mode. Try again when this turn ends.`);
    return { plan: plan ?? on };
  }

  /** What a screen read shows of its effort, Plan mode and goal footer. */
  private noteScreen(s: Session, text: string) {
    s.screenMs = Date.now();
    if (s.provider === "pi" || s.provider === "agy") {
      const doing = this.viewState(s) === "working" ? activityOnScreen(s.provider, text, s.lastSent?.text) : undefined;
      if (doing !== s.activityNow) {
        s.activityNow = doing;
        this.markDirty(s.id);
      }
      return;
    }
    if (s.provider !== "claude" && s.provider !== "codex") return;
    this.noteRewind(s, text);
    const before = JSON.stringify([s.effortNow, s.planNow, s.goalOnScreen, s.modeNow]);
    const model = s.term.labels?.[L.model];
    const effort = effortOnScreen(s.provider, text, s.provider === "codex" ? codexEfforts(knownModels()?.codex, model) : [], !s.effortSet);
    // Codex's rollout says its effort and Plan mode once it has; the footer too, as soon as what it
    // shows changes (⇧⇥ into Plan, an effort picked in its menu: the rollout may say so only later).
    // Whichever changed last is what it runs with.
    const rollout = s.provider === "codex" ? s.projector?.settings : undefined;
    const effortMoved = effort !== s.screenEffort;
    if (effort) s.screenEffort = effort;
    if (effort && !this.effortHeld(s, effort) && (!rollout?.effort || effortMoved)) s.effortNow = effort;
    // Claude Code's and Pi's mode, as its footer shows it now (a change made in the terminal, or
    // one that redrew after ADE stopped looking): only from its own input box, no card over it.
    if (s.provider === "claude" && !s.modeBusy && !s.prompt && /^❯/m.test(text.split("\n").slice(-8).join("\n"))) {
      const mode = modeOnScreen("claude", text);
      if (mode && mode !== s.modeNow) s.modeNow = mode;
      // (An older Claude Code's bare box may be any mode's, half drawn.)
      if (mode !== "Default permissions") this.keepMode(s, mode);
    }
    if (s.provider === "codex") {
      const plan = codexPlanOnScreen(text);
      // Only a screen with its footer says anything (not a menu over it).
      if (plan !== undefined) {
        if (rollout?.plan === undefined || plan !== s.screenPlan) s.planNow = plan;
        s.screenPlan = plan;
        s.goalOnScreen = codexGoalOnScreen(text);
      }
    }
    // While it works: what its status line says it is doing, which the chat shows as it changes.
    const doing = this.viewState(s) === "working" ? activityOnScreen(s.provider, text, s.lastSent?.text) : undefined;
    const changed = doing !== s.activityNow;
    s.activityNow = doing;
    if (changed || JSON.stringify([s.effortNow, s.planNow, s.goalOnScreen, s.modeNow]) !== before) this.markDirty(s.id);
  }

  /** One screen read for `noteScreen`, never two at once. */
  private async lookAtScreen(s: Session) {
    if (!this.hc || s.term.state !== "live" || s.reading) return;
    s.reading = true;
    s.screenMs = Date.now();
    try {
      const r = await this.hc.call("terminal.read", { terminal: s.term.address });
      this.noteScreen(s, r.text ?? "");
    } catch {
    } finally {
      s.reading = false;
    }
  }

  /** Claude Code's /rewind card was answered: `choice` is the option taken (none: Esc). On ADE's
   * card (`onCard`) or in the terminal, where the user answered it.
   * - Restore conversation: the chat goes back to before the message, as Claude's has (and stays
   *   so, see `cutBefore`).
   * - Restoring or summarizing puts the message in Claude's input. When ADE opened the rewind and
   *   its card was answered, ADE clears it there (so the next message isn't typed after it) and
   *   hands it to the composer. Answered in the terminal, it stays where the user sees it.
   * - Backed out (Esc, Never mind): Claude goes back to its list of messages; ADE leaves it too. */
  private endRewind(s: Session, r: NonNullable<Session["rewinding"]>, choice: string | undefined, onCard: boolean) {
    const hc = this.hc;
    if (!hc) return;
    if (!choice || /^never mind/i.test(choice)) {
      if (onCard && !r.byUser)
        setTimeout(async () => {
          const screen = (await hc.call("terminal.read", { terminal: s.term.address }).catch(() => null))?.text ?? "";
          if (/Restore the code and\/or conversation/.test(screen)) await hc.call("terminal.keys", { terminal: s.term.address, keys: ["esc"] }).catch(() => {});
          setTimeout(() => this.refreshPrompt(s), 300);
        }, 500);
      return;
    }
    const restores = /^Restore\b/i.test(choice) && !/code$/i.test(choice);
    if (restores && r.item) this.cutBefore(s, r.item, !onCard && !r.choice);
    if (!onCard || r.byUser) return;
    const sleep = (ms: number) => new Promise((res) => setTimeout(res, ms));
    const read = async () => (await hc.call("terminal.read", { terminal: s.term.address }).catch(() => null))?.text ?? "";
    const clear = async () => {
      await hc.call("terminal.keys", { terminal: s.term.address, keys: clearKeys(r.text) }).catch(() => {});
      this.emit("composer.fill", { id: s.id, text: r.text, ...(r.images ? { images: r.images } : {}) });
    };
    if (restores) {
      // Once Claude's dialog has closed (its input then holds the message): a send waits for this.
      s.restoreClear = (async () => {
        for (let i = 0; i < 50; i++) {
          await sleep(60);
          if (!rewindOpen(REWIND_CARD, await read())) break;
        }
        await sleep(120);
        await clear();
      })().finally(() => {
        s.restoreClear = undefined;
      });
      return;
    }
    // Summarizing: the message comes back to Claude's input once the summary is written (or
    // never, for some choices). Looked for, and cleared if it comes, without holding up a send.
    const from = Date.now();
    void (async () => {
      for (let i = 0; i < 360; i++) {
        await sleep(250);
        if (s.term.state !== "live" || s.lastSendMs >= from) return;
        if (showsMessage(claudeInputLine(await read()), r.text)) return clear();
      }
    })();
  }

  /** The chat goes back to before this message of the user's, as Claude's conversation has. Kept
   * (see `rewound` in the state) until Claude writes its next message, which says so itself, so
   * that reading the transcript again (a core restart) cuts there too. */
  private cutBefore(s: Session, item: string, guessed = false) {
    if (!s.sessionId) return;
    const leaf = s.provider === "pi" ? (s.projector as PiProjector | undefined)?.leaf : undefined;
    const r = { term: s.term.address, session: s.sessionId, item, ...(guessed ? { guessed } : {}), ...(leaf ? { leaf } : {}) };
    this.state.state.rewound = { ...(this.state.state.rewound ?? {}), [s.id]: r };
    this.state.save();
    if (this.applyRewound(s) && this.openChats.has(s.id)) this.resetChat(s);
    this.markDirty(s.id);
  }

  /** A restored /rewind on this chat: what came after it goes. True when the chat changed. Let go
   * once it means nothing more: another terminal or session (a resumed Claude loads the old
   * messages again), or the message gone (the next message branched before it). */
  private applyRewound(s: Session, sawUser = false): boolean {
    const r = this.state.state.rewound?.[s.id];
    if (!r) return false;
    const stale = r.term !== s.term.address || (!!s.sessionId && r.session !== s.sessionId) || (sawUser && !s.items.has(r.item));
    if (stale) {
      this.forgetRewound(s);
      return false;
    }
    // Pi: its session tree says where it is once it writes again (see PiProjector); until then the
    // cut holds. A transcript read up to before the cut was made waits.
    const pi = s.provider === "pi" ? (s.projector as PiProjector | undefined) : undefined;
    if (pi && r.leaf && pi.has(r.leaf) && pi.leaf !== r.leaf) {
      this.forgetRewound(s);
      return false;
    }
    if (pi && r.leaf && !pi.has(r.leaf)) return false;
    if (!s.items.has(r.item)) return false;
    const dropped = new Set(s.projector?.cutBefore?.(r.item) ?? s.order.slice(s.order.indexOf(r.item)));
    for (const id of dropped) s.items.delete(id);
    s.order = s.order.filter((id) => s.items.has(id));
    s.reindex();
    return true;
  }

  private forgetRewound(s: Session) {
    if (!this.state.state.rewound?.[s.id]) return;
    const rest = { ...this.state.state.rewound };
    delete rest[s.id];
    this.state.state.rewound = Object.keys(rest).length ? rest : undefined;
    this.state.save();
  }

  /** A restore the core only inferred (the card answered in the terminal, its choice unseen) was a
   * summary after all: Claude keeps the messages, so the chat reads them again. */
  private undoGuessedRewind(s: Session) {
    this.forgetRewound(s);
    setTimeout(() => {
      if (this.sessions.get(s.id) !== s || s.shelved) return;
      s.clearChat();
      this.startTail(s);
      s.tail?.poll();
      this.resettle(s);
      if (this.openChats.has(s.id)) this.resetChat(s);
      this.markDirty(s.id);
    }, 0);
  }

  /** Claude Code's /rewind while it is up (see `noteRewind`): the message, the choice highlighted,
   * and the answer when it was given in the terminal (the card gone without ADE's). */
  private async followRewind(s: Session) {
    if (!this.hc || s.provider !== "claude" || s.term.state !== "live" || s.reading) return;
    s.reading = true;
    let screen: string;
    try {
      screen = (await this.hc.call("terminal.read", { terminal: s.term.address })).text ?? "";
    } catch {
      return;
    } finally {
      s.reading = false;
    }
    const r = s.rewinding;
    if (!r) return;
    if (rewindOpen(REWIND_CARD, screen)) {
      if (r.byUser) this.placeRewind(s, r, rewindCardMessage(screen));
      const card = parsePrompt(screen);
      const sel = card?.options.find((o) => o.selected)?.label;
      if (sel) r.choice = sel;
      if (!s.prompt && card && !r.byUser) {
        s.prompt = this.numbered(s, card);
        this.markDirty(s.id);
      }
      return;
    }
    // Its list of messages (Esc went back to it): still under way.
    if (rewindOpen(REWIND_LIST, screen)) {
      r.choice = undefined;
      if (r.byUser) this.placeRewind(s, r, rewindCursor(screen));
      return;
    }
    // A screen between the list and the card, as Claude redraws: looked at again.
    if (Date.now() - r.since < 2500) return;
    // Gone, and not by ADE's card: answered in the terminal. Restoring or summarizing leaves the
    // message in Claude's input; without it there, it was backed out of. A choice not seen (it was
    // quick) is taken as Claude's first, Restore conversation, until the transcript says otherwise.
    s.rewinding = undefined;
    if (s.prompt) {
      s.prompt = null;
      this.markDirty(s.id);
    }
    const there = !!r.item && showsMessage(claudeInputLine(screen), r.text);
    this.endRewind(s, r, there ? (r.choice ?? "Restore conversation") : undefined, false);
  }

  /** The message the user's /rewind in the terminal is at: the latest of the chat's that `shown`
   * (its list's highlighted line, or its card's) is. */
  private placeRewind(s: Session, r: NonNullable<Session["rewinding"]>, shown: string | undefined) {
    if (!shown || shown === "(current)") {
      r.text = r.item = "";
      return;
    }
    if (r.item && showsMessage(shown, r.text)) return;
    const it = s
      .list()
      .filter((x) => x.kind === "user")
      .reverse()
      .find((x) => showsMessage(shown, x.text));
    r.text = it?.text ?? "";
    r.item = it?.id ?? "";
  }

  /** The user opened Claude's /rewind in the terminal (its list or its card on screen): followed
   * from here, so its answer reaches the chat. */
  private noteRewind(s: Session, screen: string) {
    if (s.provider !== "claude" || s.rewinding || s.term.state !== "live") return;
    const card = rewindOpen(REWIND_CARD, screen);
    if (!card && !rewindOpen(REWIND_LIST, screen)) return;
    const r: NonNullable<Session["rewinding"]> = { text: "", item: "", since: Date.now(), byUser: true };
    this.placeRewind(s, r, card ? rewindCardMessage(screen) : rewindCursor(screen));
    s.rewinding = r;
  }

  /** Answer the prompt on screen (`option`), or press keys. Answers go in one at a time, each only
   * into the question it was given for: a second press must not answer the one that comes next. */
  /** `question`: the one the answer was given to, as its card showed it. Another is up by now (answered
   * elsewhere, a slow link): refused, so a "Yes" never reaches a command nobody saw. `ask`: its id, as the
   * next one may have the same words. */
  async keys(id: string, keys: string[], option?: string, text?: string, question?: string, ask?: string) {
    const s = this.need(id);
    const current = () => {
      if (!ask || (ask !== s.spent?.id && (!s.prompt?.id || ask === s.prompt.id))) return;
      void this.refreshPrompt(s, !PROVIDERS[s.provider].reportsStatus);
      throw staleQuestion();
    };
    current();
    if (isAgyPlan(s.prompt) && (!question || sameQuestion(s.prompt.question, question))) return this.answerPlan(s, s.prompt, keys, option, text);
    if (question && !option && s.rewinding && !(s.prompt && sameQuestion(s.prompt.question, question))) throw staleQuestion();
    if ((!option && !question) || s.rewinding) return this.keysNow(id, keys, option, text);
    const before = s.answering;
    const mine = (async () => {
      await before?.catch(() => {});
      current();
      if (option) return this.keysNow(id, await this.keysFor(s, option, question), option, text);
      await this.stillAsks(s, question!);
      return this.keysNow(id, keys, option, text);
    })();
    s.answering = mine;
    try {
      return await mine;
    } finally {
      if (s.answering === mine) s.answering = undefined;
    }
  }

  /** `go` with Antigravity's waiting plan out of the way; it asks again if that fails. */
  private async pastPlan<T>(s: Session, go: () => Promise<T>): Promise<T> {
    s.planAside = true;
    s.prompt = null;
    this.markDirty(s.id);
    try {
      return await go();
    } catch (e) {
      s.planAside = undefined;
      void this.refreshPrompt(s);
      throw e;
    }
  }

  /** Antigravity's plan, answered on its card: agy takes the answer as a message. Approved, it leaves
   * Plan mode first, where it would only plan again. Without an option (Cancel) the plan is put aside. */
  private async answerPlan(s: Session, card: PromptCard, keys: string[], option?: string, text?: string) {
    const [approve, change] = card.options;
    if (option && card.options.find((o) => o.label === option)?.keys[0] !== keys[0]) throw staleQuestion();
    if (option === change!.label && !text?.trim()) throw new Error("Say what to change: send it as a message.");
    return this.pastPlan(s, async () => {
      if (!option) return {};
      // In one go: a mode picked or a message sent right after waits for all of it.
      return this.inOrder(s, async () => {
        if (option === approve!.label && (await this.modeShown(s)) === AGY_PLAN_MODE) await this.stepToMode(s, AGY_WORK_MODE);
        return this.sendNow(s, option === approve!.label ? AGY_PLAN_APPROVED : text!.trim());
      });
    });
  }

  /** Cancel (Escape) for `question`: refused once it is gone, as the same key would then stop the
   * agent's work, or cancel a question the core hasn't read yet. */
  private async stillAsks(s: Session, question: string) {
    const hc = this.needHc();
    for (let tries = 0; s.prompt && sameQuestion(s.prompt.question, question) && tries < 3; tries++) {
      if (tries) await new Promise((r) => setTimeout(r, 150));
      const screen = await hc.call("terminal.read", { terminal: s.term.address }).catch(() => null);
      // It can't be read: the card as it was last seen.
      if (!screen) return;
      const now = parsePrompt(screen.text ?? "");
      if (now && sameQuestion(now.question, question)) return;
    }
    void this.refreshPrompt(s, !PROVIDERS[s.provider].reportsStatus);
    throw staleQuestion();
  }

  /** The keys for `option` as the screen stands now (the terminal may have moved the selection).
   * Refused when the question is no longer there. */
  private async keysFor(s: Session, option: string, question?: string): Promise<string[]> {
    const hc = this.needHc();
    const card = s.prompt;
    if (card && question && !sameQuestion(card.question, question)) throw staleQuestion();
    const find = (c: PromptCard | null) => (c?.submit?.label === option ? c.submit : c?.options.find((o) => o.label === option));
    for (let tries = 0; card && tries < 3; tries++) {
      // A screen caught mid-redraw is looked at again.
      if (tries) await new Promise((r) => setTimeout(r, 150));
      const screen = await hc.call("terminal.read", { terminal: s.term.address }).catch(() => null);
      // It can't be read: the card as it was last seen.
      const now = screen ? parsePrompt(screen.text ?? "") : card;
      const o = now && sameQuestion(now.question, card.question) ? find(now) : undefined;
      if (o) return o.keys;
    }
    void this.refreshPrompt(s, !PROVIDERS[s.provider].reportsStatus);
    throw staleQuestion();
  }

  private async keysNow(id: string, keys: string[], option?: string, text?: string) {
    const hc = this.needHc();
    const s = this.need(id);
    // The rewind's last step, answered on ADE's card.
    const rewinding = s.rewinding;
    s.rewinding = undefined;
    if (rewinding) {
      const choice = option && /point before/i.test(s.prompt?.question ?? "") ? option : undefined;
      this.endRewind(s, rewinding, choice, true);
    }
    // Arrow menus: the selection may have moved in the terminal since the card was drawn;
    // re-read the screen and use the keys for the option as it stands now.
    // (Any other prompt's answer had this done by keysFor.)
    if (rewinding && option && keys.some((k) => k === "up" || k === "down")) {
      const screen = await hc.call("terminal.read", { terminal: s.term.address }).catch(() => null);
      const card = parsePrompt(screen?.text ?? "");
      const fresh = card?.submit?.label === option ? card.submit : card?.options.find((o) => o.label === option);
      if (fresh) keys = fresh.keys;
    }
    // Ticking a checkbox of a multi-select question keeps the card (it stays up while the CLI
    // redraws the tick); anything else answers it.
    const tick = !!s.prompt?.submit && !!option && option !== s.prompt.submit.label && s.prompt.options.some((o) => o.label === option);
    // (Used up as it goes: a second answer to it, from another device, is refused.)
    const had = s.spent;
    if (!tick && s.prompt?.id) s.spent = { id: s.prompt.id, question: s.prompt.question, at: Date.now() };
    const r = await hc.call("terminal.keys", { terminal: s.term.address, keys }).catch((e: any) => {
      s.spent = had;
      throw e;
    });
    // A typed answer: the keys opened its row for typing; the text goes in with Return. Forced,
    // since herdr-core won't type into a dialog unasked (here that is the point).
    if (text) {
      await new Promise((res) => setTimeout(res, 250));
      await hc.call("terminal.send", { terminal: s.term.address, text, force: true });
    }
    if (tick) {
      // Read again soon, and once more for a CLI slow to redraw.
      for (const ms of [150, 600]) setTimeout(() => this.refreshPrompt(s, !PROVIDERS[s.provider].reportsStatus), ms);
      return r;
    }
    s.prompt = null;
    this.markDirty(id);
    setTimeout(() => this.refreshPrompt(s, !PROVIDERS[s.provider].reportsStatus), 700);
    return r;
  }

  /** Stop its turn. The first Escape can go to a menu or a list over the prompt: while Claude Code or Pi
   * works on, it is pressed again, twice at most. Never again for a CLI that reports no status (Codex):
   * its key is Ctrl+C, and a second one quits it. `outcome`: "still_working" when it didn't stop. */
  async interrupt(id: string): Promise<{ outcome?: string }> {
    const hc = this.needHc();
    const s = this.need(id);
    const turn = s.term.turn ?? 0;
    let r: { outcome?: string } = {};
    for (let n = 0; n < 3; n++) {
      r = (await hc.call("terminal.interrupt", { terminal: s.term.address, timeout: 3 })) ?? {};
      if (r.outcome !== "still_working" || !PROVIDERS[s.provider].reportsStatus) break;
      // Stopped a moment later, asking something, or in another turn by now: not that one's to stop.
      if (this.viewState(s) !== "working" || (s.term.turn ?? 0) !== turn) return { ...r, outcome: "stopped" };
    }
    return r;
  }

  async stop(id: string) {
    const hc = this.needHc();
    const s = this.need(id);
    if (s.term.state === "live") await hc.call("terminal.kill", { terminal: s.term.address });
    // A message it hadn't got yet is stopped with it: never sent before the next one.
    if (s.pendingPrompt) {
      s.pendingImages = undefined;
      this.setPending(s, undefined);
    }
    // Stopped by the user: ended as they asked, not snoozed.
    this.wake(id);
    this.markDirty(id);
  }

  // ---- auto-snooze: an agent left idle long enough has its CLI stopped to free memory. It keeps its
  // place in the sidebar (a green leaf) and its chat; a message resumes the CLI (see `send`).

  /** Minutes an agent may sit idle before Shepherd stops its CLI (prefs.snoozeIdleMinutes): 240 unless
   * the user chose another; 0 is off. */
  snoozeIdleMinutes(): number {
    const v = this.state.state.prefs.snoozeIdleMinutes;
    if (v === undefined || v === null) return SNOOZE_IDLE_DEFAULT;
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? n : 0;
  }

  /** Drop an agent's asleep mark (resumed, stopped by the user, or gone). */
  private wake(id: string, save = true) {
    const list = this.state.state.asleep;
    if (!list?.includes(id)) return;
    const rest = list.filter((x) => x !== id);
    this.state.state.asleep = rest.length ? rest : undefined;
    if (save) this.state.save();
    this.markDirty(id);
  }

  /** Whether Shepherd may snooze it now: an agent CLI resting where nobody looks, with nothing waiting
   * on it, idle since before `cutoff`, and a session its CLI can resume. */
  private maySnooze(s: Session, cutoff: number): boolean {
    if (!isHarness(s.provider)) return false;
    if (s.term.labels?.[L.role] || this.openChats.has(s.id)) return false;
    return this.mayStop(s, cutoff);
  }

  /** Whether its CLI can be stopped now and resumed later with nothing lost. */
  private mayStop(s: Session, cutoff: number): boolean {
    if (s.term.state !== "live") return false;
    const st = this.viewState(s);
    if (st !== "idle" && st !== "done") return false;
    if (s.prompt || s.pendingPrompt || s.rewinding || s.typing || s.flushingQueue) return false;
    if (this.state.state.queue?.[s.id]?.length || this.state.state.resumeAt?.[s.id]) return false;
    if ([...this.streams.values()].some((t) => t.agentId === s.id)) return false;
    if (this.turnJobs.has(s.id) || this.busyEarly.has(s.id)) return false;
    // So would a wakeup or a cron job it set for itself: it goes on by itself then.
    if (s.projector?.scheduled?.pending(Date.now(), s.term.created_ms)) return false;
    // Its background sub-agents and shells would end with the CLI.
    for (const id of s.tasks) if (s.items.get(id)?.kind === "tool" && (s.items.get(id) as { status: string }).status === "running") return false;
    if (Math.max(this.view(s).activityMs, s.lastSendMs ?? 0) > cutoff) return false;
    return !!s.sessionId && this.canResume(s.provider, s.term.cwd, s.sessionId);
  }

  /** One of Shepherd's workers whose last turn the bot has heard about: its result is the bot's now,
   * so it rests sooner (see SNOOZE_SHEPHERD_DONE). */
  private shepherdDone(s: Session): boolean {
    const turn = s.term.turn ?? 0;
    // On another machine the Mac says so (`agents.rest`): the bot's records are there.
    if ((this.state.state.rested?.[s.id] ?? -1) >= turn) return true;
    if (!this.shepherds(s)) return false;
    const heard = this.state.state.botSeen?.[s.id];
    return !!heard && heard.turn >= turn && (heard.state === "done" || heard.state === "idle");
  }

  /** The Mac's word that Shepherd has this worker's result up to `turn`: it rests as one of the
   * bot's here would (ten idle minutes, the same checks, and not when auto-snooze is off). */
  markRested(id: string, turn: number) {
    const s = this.need(id);
    if (!Number.isFinite(turn) || turn < 0) throw new Error("Say which turn.");
    const all = this.state.state.rested ?? {};
    for (const k of Object.keys(all)) if (!this.sessions.has(k)) delete all[k];
    all[s.id] = Math.min(turn, s.term.turn ?? 0);
    this.state.state.rested = all;
    this.state.save();
    return { rested: true };
  }

  /** What the bot last heard of a worker (the hub tells its machine when that is its result). */
  botHeard(id: string): { state: string; turn: number } | undefined {
    return this.state.state.botSeen?.[id];
  }

  private snoozing = false;
  /** Snooze the agents that sat idle past the user's limit (every minute, on each machine). */
  async tickSnooze(now = Date.now()): Promise<string[]> {
    const mins = this.snoozeIdleMinutes();
    if (!mins || !this.hc || !this.connected || this.snoozing) return [];
    this.snoozing = true;
    const done: string[] = [];
    try {
      for (const s of [...this.sessions.values()]) {
        const wait = this.shepherdDone(s) || this.swarms.finished(s.id) ? Math.min(mins, SNOOZE_SHEPHERD_DONE) : mins;
        if (!this.maySnooze(s, now - wait * 60_000)) continue;
        // Marked first, so the end the kill brings shows as a snooze, not an exit.
        this.state.state.asleep = [...(this.state.state.asleep ?? []).filter((x) => x !== s.id), s.id];
        this.state.save();
        try {
          await this.hc.call("terminal.kill", { terminal: s.term.address });
          done.push(s.id);
          this.emit("log", `snoozed ${s.id} after ${wait} idle minutes`);
        } catch (e) {
          this.wake(s.id);
          this.emit("log", `snooze ${s.id}: ${(e as Error).message}`);
        }
        this.markDirty(s.id);
      }
    } finally {
      this.snoozing = false;
    }
    return done;
  }

  /** Stop an agent and keep it in the archive; with `forget` (a worktree's own terminals), it just goes. */
  async archive(id: string, o: { forget?: boolean } = {}) {
    const hc = this.needHc();
    this.need(id);
    // A swarm's workers go with its coordinator.
    for (const w of this.swarms.archiving(id)) await this.archive(w).catch((e) => this.emit("log", `archive ${w}: ${e.message}`));
    const s = this.need(id);
    this.noteDay(s, Date.now(), true);
    const v = this.view(s);
    if (s.term.state === "live") await hc.call("terminal.kill", { terminal: s.term.address }).catch(() => {});
    await hc.call("terminal.rm", { terminal: s.term.address }).catch(() => {});
    // Archived meanwhile, by a second request.
    if (this.sessions.get(id) !== s) return;
    // Written to while its unused CLI was being stopped: it stays, ended, with that message to go on from.
    if (s.discarding && !this.isBlank(s)) return this.markDirty(id);
    if (!o.forget) this.state.state.archived.unshift({
      id,
      provider: s.provider,
      cwd: s.term.cwd,
      title: v.title,
      // Only a title the user gave is restored as one; automatic titles come back by themselves.
      customTitle: s.customTitle,
      sessionId: s.sessionId,
      model: s.term.labels?.[L.model],
      mode: s.term.labels?.[L.mode],
      effort: s.term.labels?.[L.effort],
      fast: s.term.labels?.[L.fast] === "1" || undefined,
      role: s.term.labels?.[L.role] === "bot" ? "bot" : undefined,
      dispatcher: s.term.labels?.[L.dispatcher],
      thread: s.term.labels?.[L.thread],
      project: s.term.labels?.[L.project],
      archivedMs: Date.now(),
      createdMs: s.createdMs,
      worktree: (() => {
        const w = this.worktreeOf(s);
        return w ? { repo: w.repo, branch: w.branch, path: w.path, newBranch: w.newBranch, baseBranch: w.baseBranch, base: w.base } : undefined;
      })(),
    });
    // The archive keeps 200 agents; those past it go for good, with their attachments.
    for (const gone of this.state.state.archived.slice(200)) {
      rmSync(join(adeHome(), "files", gone.id), { recursive: true, force: true });
      this.dropCheckpoints(gone.id, gone.cwd);
    }
    if (o.forget) this.dropCheckpoints(id, s.term.cwd);
    this.state.state.archived = this.state.state.archived.slice(0, 200);
    delete this.state.state.seenTurn[id];
    if (this.state.state.pinned) this.state.state.pinned = this.state.state.pinned.filter((x) => x !== id);
    this.wake(id, false);
    if (this.state.state.resumeAt) delete this.state.state.resumeAt[id];
    // A reminder that waited for this thread comes due again, for the main chat.
    for (const text of [...(this.state.state.queue?.[id] ?? []).map((m) => m.text), s.pendingPrompt ?? ""]) {
      const r = this.state.state.routines?.find((x) => x.schedule.kind === "once" && x.id.slice(0, 8) === routineOf(text)?.short);
      if (r) delete r.queued, delete r.last, (r.enabled = true);
    }
    if (this.state.state.queue) delete this.state.state.queue[id];
    this.noteRetry.delete(id);
    if (this.state.state.markedUnread) this.state.state.markedUnread = this.state.state.markedUnread.filter((x) => x !== id);
    if (this.state.state.botSeen) delete this.state.state.botSeen[id];
    if (this.state.state.rested) delete this.state.state.rested[id];
    if (this.state.state.pending) delete this.state.state.pending[id];
    if (this.state.state.rewound) delete this.state.state.rewound[id];
    if (this.state.state.kept) delete this.state.state.kept[id];
    this.state.save();
    rmSync(sessionHookFile(id), { force: true });
    rmSync(piCommandsFile(id), { force: true });
    rmSync(codexNotifyDir(id), { recursive: true, force: true });
    s.tail?.stop();
    this.closeSubagents(id);
    this.sessions.delete(id);
    this.openChats.delete(id);
    if (this.swarms.of(id)) this.swarmsChanged();
    this.emit("agent.removed", { id });
  }

  async rename(id: string, title: string) {
    const hc = this.needHc();
    const s = this.need(id);
    s.customTitle = title.trim() || undefined;
    await hc.call("terminal.label", { terminal: s.term.address, labels: { [L.title]: title.trim() } });
    this.markDirty(id);
  }

  /** Messages across every agent's chat that hold `q` (case-insensitive; "quoted" for the exact
   * case), newest agents first: a few per agent, each with a snippet around the match. */
  /** `ade search`: what was said in any chat here, the threads' and archived ones too, newest first. A
   * message matches when it has every word ("quoted": the exact words together). Kept apart from the
   * app's search, where a newer query ends an older one. One at a time, and none for someone who has left:
   * each reads every transcript. */
  searchSaid(p: { q?: unknown; in?: unknown; limit?: unknown; caller?: unknown; gone?: () => boolean }): Promise<unknown[]> {
    const run = this.searching.then(() => (p.gone?.() ? [] : this.searchNow(p)));
    this.searching = run.catch(() => {});
    return run;
  }
  private searching: Promise<unknown> = Promise.resolve();
  private async searchNow(p: { q?: unknown; in?: unknown; limit?: unknown; caller?: unknown; gone?: () => boolean }) {
    const q = String(p.q ?? "").trim();
    const exact = /^["“].+["”]$/.test(q) ? new RegExp(q.slice(1, -1).trim().split(/\s+/).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\\s+")) : undefined;
    const words = exact ? [] : [...new Set(q.toLowerCase().split(/\s+/).filter(Boolean))].sort((a, b) => b.length - a.length);
    // (One character is a word in Chinese.)
    if (!exact && words.join("").length < 2 && !/[^\x00-\x7f]/.test(q)) throw new Error("Search for two letters or more.");
    const limit = Math.max(1, Math.min(50, Number(p.limit) || 20));
    // One chat: a thread by any of its names, or an agent, archived or not, by its id.
    let only: string | undefined;
    if (typeof p.in === "string" && p.in.trim()) {
      const want = p.in.trim();
      only = matchThread(want, this.threadRefs())?.id ?? (want.length >= 4 ? [...this.sessions.keys(), ...this.state.state.archived.map((a) => a.id)].find((id) => id.startsWith(want)) : undefined);
      if (!only) throw new HcError(`No chat “${want}”. \`ade threads\` and \`ade overview\` list them; an archived one goes by its id in a search.`, "not_found");
    }
    const caller = this.agentOfTerminal(typeof p.caller === "string" ? p.caller : undefined);
    const each = only ? limit : 4;
    type Hit = { id: string; title: string; project?: string; chat: "thread" | "agent"; archived?: true; by: "user" | "assistant" | "shepherd" | "shepherd or user"; ts?: string; when?: string; text: string; moreInThisChat?: number };
    const out: Hit[] = [];
    const look = async (chat: Pick<Hit, "id" | "title" | "project" | "chat" | "archived">, items: AsyncIterable<any> | Iterable<any>, worker: boolean, skip?: string) => {
      const found: Hit[] = [];
      let more = 0;
      // (A transcript read here has no marks: what follows a dream's message is the dream's.)
      let dreams = false;
      for await (const it of items) {
        if (p.gone?.()) return;
        if ((it.kind !== "user" && it.kind !== "assistant") || !it.text) continue;
        if (it.kind === "user") dreams = isDreamt(it);
        if (dreams || isDreamt(it) || it.id === skip) continue;
        const text: string = it.kind === "user" ? ownWords(it.text) : it.text;
        // ADE's own notes are nobody's words (a worker's news is in the worker's chat).
        if (it.kind === "user" && /^\s*\[ADE\]/.test(text)) continue;
        const low = exact ? text : text.toLowerCase();
        // Around the longest word: the one that says most.
        const at = exact ? text.search(exact) : words.every((w) => low.includes(w)) ? low.indexOf(words[0]!) : -1;
        if (at < 0) continue;
        const from = Math.max(0, at - 160);
        const ms = it.ts ? Date.parse(it.ts) : NaN;
        found.push({ ...chat, by: it.kind === "assistant" ? "assistant" : /^\s*\[From /.test(text) ? "shepherd" : worker ? "shepherd or user" : "user", ts: it.ts, ...(Number.isFinite(ms) ? { when: stamp(ms) } : {}), text: `${from ? "…" : ""}${text.slice(from, at + 340).replace(/\s+/g, " ").trim()}${at + 340 < text.length ? "…" : ""}` });
        if (found.length > each) found.shift(), more++;
      }
      if (more) found[0]!.moreInThisChat = more;
      out.push(...found);
    };
    for (const s of [...this.sessions.values()]) {
      if (s.provider === "shell" || (only && s.id !== only)) continue;
      if (p.gone?.()) return [];
      const v = this.view(s);
      const bot = s.term.labels?.[L.role] === "bot";
      const chat = { id: s.id, title: bot && threadKindOf(s.term.labels) === "general" ? "Shepherd's main chat" : v.title, ...(bot ? {} : { project: v.project }), chat: bot ? ("thread" as const) : ("agent" as const) };
      // The question that is being looked up isn't its own answer.
      const asked = s.id === caller ? s.lastUser(400)?.id : undefined;
      const worker = !!s.term.labels?.[L.dispatcher];
      if (!s.shelved) await look(chat, [...s.list()], worker, asked);
      else if (s.sessionId) await look(chat, saidStream(s.provider, s.term.cwd, s.sessionId), worker, asked);
    }
    for (const a of this.state.state.archived) {
      if (!a.sessionId || !(a.provider in PROVIDERS) || (a.provider as string) === "shell" || (only && a.id !== only)) continue;
      // Looking for a transcript that is gone reads whole folders: the rest of the core in between.
      await new Promise((r) => setImmediate(r));
      if (p.gone?.()) return [];
      await look({ id: a.id, title: a.title, project: a.role === "bot" ? undefined : projectName(a.cwd), chat: a.role === "bot" ? "thread" : "agent", archived: true }, saidStream(a.provider as any, a.cwd, a.sessionId), !!a.dispatcher);
    }
    return out.sort((x, y) => (Date.parse(y.ts ?? "") || 0) - (Date.parse(x.ts ?? "") || 0)).slice(0, limit);
  }

  /** `by`: who asks. A newer search of theirs stops the one before, not another's. */
  async search(q: string, limit = 40, by = "app"): Promise<{ id: string; title: string; item: string; kind: "user" | "assistant"; snippet: string; ts?: string }[]> {
    const exact = /^".+"$/.test(q.trim());
    const needle = exact ? q.trim().slice(1, -1) : q.trim().toLowerCase();
    if (needle.length < 2) return [];
    const out: Awaited<ReturnType<AgentManager["search"]>> = [];
    // A newer query (the user still typing) stops this one: its answer is no longer wanted.
    const gen = (this.searchGen.get(by) ?? 0) + 1;
    this.searchGen.set(by, gen);
    const order = [...this.sessions.values()].filter((s) => s.provider !== "shell").sort((a, b) => this.view(b).activityMs - this.view(a).activityMs);
    for (const s of order) {
      if (gen !== this.searchGen.get(by)) return [];
      // A shelved chat is searched in its transcript (the archive search's bounded reader).
      let items: { id: string; kind: string; text?: string; ts?: string }[] = s.shelved && s.sessionId ? await said(s.provider, s.term.cwd, s.sessionId) : s.list();
      // Too big for that reader's cache: streamed through, keeping only the latest few matches.
      if (s.shelved && s.sessionId && !items.length) {
        const found: typeof items = [];
        let n = 0;
        let dreams = false;
        for await (const m of saidStream(s.provider, s.term.cwd, s.sessionId)) {
          if (++n % 2000 === 0 && gen !== this.searchGen.get(by)) return [];
          if (m.kind === "user") dreams = isDreamt(m);
          if (dreams) continue;
          const t = exact ? m.text : m.text.toLowerCase();
          if (!t.includes(needle)) continue;
          found.push(m);
          if (found.length > 3) found.shift();
        }
        items = found;
      }
      let hits = 0;
      for (let i = items.length - 1; i >= 0 && hits < 3; i--) {
        const it = items[i];
        if ((it.kind !== "user" && it.kind !== "assistant") || !it.text) continue;
        // A transcript read here still has the General thread's feed before the user's words, and no marks.
        if (isDreamt(it) || (s.shelved && it.kind === "assistant" && isDreamt(items.slice(0, i).findLast((x) => x.kind === "user")))) continue;
        const text = it.kind === "user" ? ownWords(it.text) : it.text;
        const at = exact ? text.indexOf(needle) : text.toLowerCase().indexOf(needle);
        if (at < 0) continue;
        const from = Math.max(0, at - 40);
        const snippet = `${from > 0 ? "…" : ""}${text.slice(from, at + needle.length + 60).replace(/\s+/g, " ").trim()}${at + needle.length + 60 < text.length ? "…" : ""}`;
        out.push({ id: s.id, title: this.view(s).title, item: it.id, kind: it.kind as "user" | "assistant", snippet, ts: it.ts });
        hits++;
        if (out.length >= limit) return out;
      }
    }
    return out;
  }

  /** The folder an agent works in. */
  cwdOf(id: string): string {
    return this.need(id).term.cwd;
  }

  /** Pin an agent to the top of the sidebar, or unpin it. */
  pin(id: string, on: boolean) {
    this.need(id);
    const list = (this.state.state.pinned ?? []).filter((x) => x !== id);
    this.state.state.pinned = on ? [id, ...list] : list;
    this.state.save();
    this.markDirty(id);
  }

  /** Send an agent `text` at `at` (ms): "continue" once its usage limit resets. null cancels. */
  resumeAt(id: string, at: number | null, text = "continue") {
    this.need(id);
    const all = { ...this.state.state.resumeAt };
    if (at === null) delete all[id];
    else {
      if (!Number.isFinite(at) || at <= Date.now() || at > Date.now() + 8 * 86_400_000) throw new Error("Pick a time within the next week.");
      const t = String(text).trim();
      if (!t || t.startsWith("!")) throw new Error("Say what to send.");
      all[id] = { at, text: t };
    }
    this.state.state.resumeAt = Object.keys(all).length ? all : undefined;
    this.state.save();
    this.markDirty(id);
  }

  /** The resumes that came due: sent, or queued behind a turn or a prompt. */
  private async tickResumes(now: number) {
    const all = this.state.state.resumeAt;
    // Without herdr-core nothing can be sent: they wait for it.
    if (!all || !this.connected) return;
    let changed = false;
    for (const [id, r] of Object.entries(all)) {
      const due = resumeDue(r.at, now);
      if (due === "wait") continue;
      delete all[id];
      changed = true;
      const s = this.sessions.get(id);
      // Long past (ADE was closed through it): dropped rather than sent days late.
      if (!s || due === "stale") continue;
      const state = this.viewState(s);
      try {
        // The CLI's own "You've hit your limit: wait, or upgrade?" menu is still up: nothing can be typed
        // under it, and the time it waits for has come.
        if (state === "blocked" && s.prompt && isLimitMenu(s.prompt)) {
          await this.keys(id, ["esc"], undefined, undefined, s.prompt.question);
          this.queueMessage(id, r.text);
        } else if (state === "working" || state === "blocked" || state === "starting") this.queueMessage(id, r.text);
        // Ended: a snoozed or resumable one is woken by it, as a message the user sent would.
        else if (state !== "ended" || this.wakes(s)) await this.send(id, r.text);
      } catch (e) {
        this.emit("log", `continue ${id}: ${(e as Error)?.message ?? e}`);
        this.emit("notice", { text: `Couldn't send “${clip(r.text, 40)}” to ${this.view(s).title}: ${(e as Error)?.message ?? e}`, tone: "error" });
      }
      this.markDirty(id);
    }
    if (!changed) return;
    if (!Object.keys(all).length) this.state.state.resumeAt = undefined;
    this.state.save();
  }


  /** Show an agent as unread again, until it is next looked at. */
  markUnread(id: string) {
    this.need(id);
    const list = (this.state.state.markedUnread ?? []).filter((x) => x !== id);
    this.state.state.markedUnread = [...list, id];
    this.state.save();
    this.markDirty(id);
  }

  markSeen(id: string) {
    const s = this.sessions.get(id);
    if (!s) return;
    if (this.state.state.markedUnread?.includes(id)) this.state.state.markedUnread = this.state.state.markedUnread.filter((x) => x !== id);
    this.state.state.seenTurn[id] = s.term.turn ?? 0;
    this.state.save();
    this.markDirty(id);
  }

  /** A file pasted or dropped into the composer, kept under $ADE_HOME/files/<agent> so its path
   * outlives the terminal: Resume and Restore start a new one, and the CLI may read it again. */
  async putFile(id: string, name: string, base64: string): Promise<{ path: string }> {
    this.need(id);
    return { path: writeUpload(join(adeHome(), "files", id), name, Buffer.from(String(base64), "base64")) };
  }

  /** A file for an agent not started yet (the start page's attachments): kept in files/new until
   * `create` takes it. Ones left there over a day are let go. */
  stageFile(name: string, base64: string): { path: string } {
    const bytes = Buffer.from(String(base64), "base64");
    if (bytes.length > STAGE_MAX_BYTES) throw new Error("That file is over 25 MiB.");
    this.sweepStaged();
    return { path: writeUpload(join(adeHome(), "files", "new"), name, bytes) };
  }

  /** Staged files no agent took in a day are let go. */
  sweepStaged() {
    const dir = join(adeHome(), "files", "new");
    try {
      for (const f of readdirSync(dir)) {
        const p = join(dir, f);
        if (Date.now() - statSync(p).mtimeMs > 86_400_000) rmSync(p, { force: true });
      }
    } catch {}
  }

  /** Staged files a first message names by path move as well; the text with their new paths. */
  private claimNamed(id: string, text: string, files: unknown): string {
    const named = (Array.isArray(files) ? files : []).filter((f): f is string => typeof f === "string" && !!f);
    // The longest first: "a.ts" is also the start of "a.tsx".
    for (const f of named.sort((a, b) => b.length - a.length)) {
      if (!text.includes(f)) continue;
      const [to] = this.claimStaged(id, [f]);
      if (to && to !== f) text = text.split(f).join(to);
    }
    return text;
  }

  /** The first message's files: staged ones move into the agent's own folder, others stay as given. */
  private claimStaged(id: string, paths: unknown): string[] {
    if (!Array.isArray(paths)) return [];
    const staged = join(adeHome(), "files", "new");
    let real = staged;
    try {
      real = realpathSync(staged);
    } catch {}
    const out: string[] = [];
    for (const p of paths.slice(0, 50)) {
      if (typeof p !== "string" || !p.startsWith("/")) continue;
      let at = p;
      try {
        at = realpathSync(p);
      } catch {
        continue;
      }
      if (at.startsWith(real + "/") && !at.slice(real.length + 1).includes("/")) {
        const dir = join(adeHome(), "files", id);
        const to = writeUpload(dir, basename(at), undefined);
        renameSync(at, to);
        out.push(to);
      } else out.push(p);
    }
    return out;
  }

  /** The chat's latest items and how many came before them (see `chatPage`). */
  openChat(id: string): { items: ChatItem[]; more: number; agent: AgentView } {
    // Back before it was put away: still whole, nothing read again.
    clearTimeout(this.leaving.get(id));
    this.leaving.delete(id);
    const s = this.need(id);
    this.unshelve(s);
    // Opened before its background read: settled here, as that read would have.
    const first = !!s.tail && !s.tail.everRead;
    s.tail?.poll();
    if (first) this.resettle(s);
    return { ...this.chatWindow(s), agent: this.view(s) };
  }

  /** Up to `limit` items before the app's window (0: all of them), which then grows to include them. */
  chatPage(id: string, limit = CHAT_WINDOW, item?: string, before?: string, room = CHAT_HELD_LIMIT): { items: ChatItem[]; more: number } {
    const s = this.need(id);
    // From the oldest item the app holds, open or not (a closed chat must not page from the end
    // again); without it, from the window's start.
    const held = before !== undefined ? s.pos.get(before) : undefined;
    if (before !== undefined && held === undefined) return { items: [], more: 0 };
    const to = Math.min(held ?? this.openChats.get(id) ?? s.order.length, s.order.length);
    // Down to one item (a jump to an early message): in one page, with a little before it.
    const at = item ? s.pos.get(item) : undefined;
    // The cap is the core's to keep, whatever a caller sends: a bad room is none, a page at most it.
    const cap = Math.min(Number.isFinite(room) ? Math.max(0, room) : 0, CHAT_HELD_LIMIT);
    const want = Number.isFinite(limit) && limit > 0 ? Math.min(limit, cap) : cap;
    const from = at !== undefined ? Math.max(0, Math.min(to, at - 20)) : want >= cap ? Math.max(0, to - cap) : to - s.showing(to, -1, want, cap);
    // Further back than the app may hold: not brought in at all.
    if (at !== undefined && to - from > cap) {
      const e: any = new Error("That message is too far back to show here. Copy Conversation as Markdown has it.");
      e.kind = "too_far";
      throw e;
    }
    this.windowFrom(id, from);
    return { items: s.list(from, to), more: from };
  }

  /** Every message of the user's in the conversation, held by the app or not, oldest first: its
   * id, its first line (shortened), and its number. For the chat's message ruler. */
  chatUsers(id: string): { users: { id: string; text: string; n: number; images?: number }[] } {
    const s = this.need(id);
    this.unshelve(s);
    const users: { id: string; text: string; n: number; images?: number }[] = [];
    for (const key of s.order) {
      const it = s.items.get(key);
      // (A swarm's posts and briefs aren't the user's messages.)
      if (it?.kind !== "user" || (it.swarm && it.swarm.kind !== "start")) continue;
      // A reply's own words, not the message it quotes ("> …" and an empty line above them).
      const line = (it.text ?? "").replace(it.images ? /^> [^\n]*(?:\n\n|$)/ : /^> [^\n]*\n\n(?=\s*\S)/, "").split("\n").find((l) => l.trim())?.trim() ?? "";
      users.push({ id: it.id, text: line.length > 120 ? `${line.slice(0, 120)}…` : line, n: users.length + 1, ...(it.images ? { images: it.images } : {}) });
    }
    return { users };
  }

  /** A window around one message far back (a jump past what the app may hold): the app's chat is
   * replaced by it, and later items come a page at a time (`chatLater`) until it reaches the end. */
  chatAround(id: string, item: string): { items: ChatItem[]; more: number; later: number } {
    const s = this.need(id);
    const at = s.pos.get(item);
    if (at === undefined) throw new Error("That message is no longer in the conversation.");
    const from = Math.max(0, at - 20);
    const to = from + s.showing(from, 1, CHAT_WINDOW);
    this.windowFrom(id, from);
    return { items: s.list(from, to), more: from, later: s.order.length - to };
  }

  /** The page after the newest item the app holds, in a window opened around an old message. */
  chatLater(id: string, after: string, limit = CHAT_WINDOW): { items: ChatItem[]; later: number } {
    const s = this.need(id);
    const at = s.pos.get(after);
    // Lost its place: live again, rather than a window that holds back everything new.
    if (at === undefined) return { items: [], later: 0 };
    const from = at + 1;
    const to = from + s.showing(from, 1, Math.max(1, Math.min(limit, CHAT_WINDOW)));
    return { items: s.list(from, to), later: s.order.length - to };
  }

  /** The whole conversation, for a copy of it: the window stays as it is. */
  chatAll(id: string): ChatItem[] {
    const s = this.need(id);
    this.unshelve(s);
    return s.list();
  }

  /** Copy Conversation: the Markdown goes to the clipboard from here; the app gets its length. */
  async copyChat(id: string): Promise<{ chars: number }> {
    const s = this.need(id);
    this.unshelve(s);
    const v = this.view(s);
    const md = conversationMarkdown(v.title, v.providerLabel, s.list());
    await toClipboard(md);
    return { chars: md.length };
  }

  private chatWindow(s: Session): { items: ChatItem[]; more: number } {
    const from = s.order.length - s.showing(s.order.length, -1, CHAT_OPEN);
    // Another client may hold it from further back.
    this.openChats.set(s.id, Math.min(from, this.openChats.get(s.id) ?? from));
    return { items: s.list(from), more: from };
  }

  /** An open chat's rows are wanted from `from` on, by one client at least. */
  private windowFrom(id: string, from: number) {
    const now = this.openChats.get(id);
    if (now !== undefined && from < now) this.openChats.set(id, from);
  }

  /** The chat changed past patching (a rewind, a new session): every client gets its window again. */
  private resetChat(s: Session) {
    if (!this.openChats.has(s.id)) return;
    this.openChats.set(s.id, Infinity);
    this.emit("chat.reset", { id: s.id, ...this.chatWindow(s) });
  }

  /** Changed items, each with its place in the chat (`at`): a client holding rows `more` to
   * `more + length` updates those, adds what comes after, and leaves the rest for its page. Rows
   * older than any client's window aren't sent at all. */
  private emitItems(s: Session, changed: ChatItem[]) {
    const from = this.openChats.get(s.id) ?? 0;
    const items = changed.filter((it) => (s.pos.get(it.id) ?? -1) >= from);
    if (items.length) this.emit("chat.items", { id: s.id, items, at: items.map((it) => s.pos.get(it.id)!) });
  }

  closeChat(id: string) {
    this.openChats.delete(id);
    const s = this.sessions.get(id);
    if (s) this.shelveLater(s);
  }

  /** Long chats left lately, kept a while before they are put away (oldest first). */
  private leaving = new Map<string, NodeJS.Timeout>();
  private shelveLater(s: Session, now = SHELVE_AFTER_MS) {
    const was = this.leaving.get(s.id);
    if (was) clearTimeout(was);
    this.leaving.delete(s.id);
    if (s.shelved || s.term.state === "live" || s.items.size < SHELVE_MIN) return;
    const t = setTimeout(() => {
      this.leaving.delete(s.id);
      if (this.sessions.get(s.id) === s && !this.openChats.has(s.id)) this.shelve(s);
    }, now);
    t.unref?.();
    this.leaving.set(s.id, t);
    // Too many kept: the one left longest ago goes now.
    while (this.leaving.size > SHELVE_KEEP) {
      const [oldId, oldT] = this.leaving.entries().next().value as [string, NodeJS.Timeout];
      clearTimeout(oldT);
      this.leaving.delete(oldId);
      const o = this.sessions.get(oldId);
      if (o && !this.openChats.has(oldId)) this.shelve(o);
    }
  }

  // ---- sub-agent chats ----------------------------------------------------
  // A sheet over the chat shows a sub-agent's own transcript. Its key ("<agent>/sub/<ref>") is the
  // id its chat.items / chat.reset events and chat.output use; it is followed only while open.
  private subChats = new Map<string, SubChat>();

  /** Open a sub-agent's chat (`ref` from a row's `sub`, or "claude:<id>" for a workflow's agent). */
  openSubagent(id: string, ref: string, limit = CHAT_WINDOW): { key: string; items: ChatItem[]; more: number; title: string; sub: SubHeader } {
    const s = this.need(id);
    const key = `${id}/sub/${ref}`;
    let c = this.subChats.get(key);
    if (!c) {
      c = new SubChat(key, this.subSource(s, ref));
      c.start();
      // Set after the first read: the route's answer has those items.
      const chat = c;
      chat.onChange = (changed, reset) => {
        if (this.subChats.get(key) !== chat) return;
        if (reset) {
          chat.from = Infinity;
          this.emit("chat.reset", { id: key, ...chat.window(CHAT_WINDOW), sub: chat.header });
        }
        else if (changed.length) this.emit("chat.items", { id: key, items: changed, at: changed.map((it) => chat.pos.get(it.id) ?? -1) });
      };
      this.subChats.set(key, c);
    }
    const n = Number(limit);
    return { key, ...c.window(Number.isFinite(n) && n > 0 ? Math.min(n, CHAT_HELD_LIMIT) : CHAT_WINDOW), title: c.header.title, sub: { ...c.header } };
  }

  subagentPage(key: string, before?: string, limit = CHAT_WINDOW): { items: ChatItem[]; more: number } {
    const c = this.subChats.get(key);
    if (!c) throw new Error("That sub-agent's chat isn't open.");
    const n = Number(limit);
    return c.page(before, Number.isFinite(n) && n > 0 ? Math.min(n, CHAT_HELD_LIMIT) : CHAT_WINDOW);
  }

  /** The sheet closed: no more following, and its kept outputs leave the budget. */
  closeSubagent(key: string) {
    const c = this.subChats.get(key);
    if (!c) return;
    this.subChats.delete(key);
    c.close();
  }

  private closeSubagents(id: string) {
    for (const key of [...this.subChats.keys()]) if (key.startsWith(`${id}/sub/`)) this.closeSubagent(key);
  }

  /** Where a sub-agent's chat comes from, and what its parent's rows already say of it. */
  private subSource(s: Session, ref: string): SubSource {
    const r = parseSubRef(ref);
    if (!r) throw new Error("That isn't a sub-agent this app can open.");
    const header: SubHeader = { ref, title: "Sub-agent" };
    const dirs: string[] = [];
    // The row that started it, or the workflow it is one agent of.
    for (const it of s.items.values()) {
      if (it.kind !== "tool") continue;
      if (it.sub?.ref === ref) {
        Object.assign(header, it.sub, { title: it.title.replace(/^Agent · /, "") });
      }
      const a = it.workflow?.agents.find((x) => x.id === r.id);
      if (a && r.provider === "claude") {
        if (it.workflow!.dir) dirs.push(it.workflow!.dir);
        Object.assign(header, { title: a.label, phase: a.phase, type: "workflow-subagent", name: it.workflow!.name, status: a.state === "running" ? "running" : a.state === "done" ? "done" : "stopped" });
      }
    }
    if (r.provider === "codex") {
      const path = codexChildPath(r.id);
      return { provider: "codex", path, resolve: () => codexChildPath(r.id), header };
    }
    if (r.provider === "pi") {
      // Shepherd's Pi tools start a sub-agent as another Pi with this session id.
      const find = () => piSessionPath(s.term.cwd, r.id);
      return { provider: "pi", path: find(), resolve: find, header };
    }
    if (r.provider === "agy") {
      const path = agyTranscriptPath(r.id);
      return { provider: "agy", path, resolve: () => path, header };
    }
    const session = () => s.tail?.file ?? "";
    const path = claudeSubagentFile(session(), r.id, dirs);
    const meta = path ? claudeSubagentMeta(path) : undefined;
    if (meta) {
      if (typeof meta.description === "string") header.description = meta.description;
      if (typeof meta.agentType === "string") header.type ??= meta.agentType;
      if (typeof meta.model === "string") header.model = meta.model;
      if (typeof meta.spawnDepth === "number") header.depth = meta.spawnDepth;
      if (typeof meta.workflowPhase === "string") header.phase ??= meta.workflowPhase;
      // A nested one has no row in the session: its meta says whether it ended.
      header.status ??= meta.finished ? "done" : "running";
      if (header.title === "Sub-agent" && header.description) header.title = header.description;
    }
    return { provider: "claude", path, resolve: () => claudeSubagentFile(session(), r.id, dirs), header };
  }

  /** A tool row's whole output, when its chat row carries only the start. */
  toolOutput(id: string, item: string): { text: string; kept: boolean } {
    const sub = this.subChats.get(id);
    if (sub) return sub.output(item);
    const s = this.need(id);
    this.unshelve(s);
    const full = s.projector?.full?.get(item);
    const row = s.items.get(item);
    // An old output can be gone from the core's budget; the row's start is all there is then.
    return { text: full ?? (row?.kind === "tool" ? (row.result ?? "") : ""), kept: full !== undefined || !(row?.kind === "tool" && row.resultChars) };
  }

  async readScreen(id: string): Promise<string> {
    const hc = this.needHc();
    const s = this.need(id);
    const r = await hc.call("terminal.read", { terminal: s.term.address, lines: 0 });
    return r.text ?? "";
  }

  // ---- terminal streams ---------------------------------------------------

  async attach(id: string, cols: number, rows: number): Promise<{ stream: string }> {
    const hc = this.needHc();
    const s = this.need(id);
    if (s.term.state !== "live") throw new Error("This session has ended.");
    const stream = randomUUID().slice(0, 8);
    const res = await hc.call("terminal.attach", {
      terminal: s.term.address,
      cols: Math.max(20, cols | 0),
      rows: Math.max(5, rows | 0),
      history: 2000,
    });
    const ts: TermStream = { stream, agentId: id, channel: res.channel, decoder: new TextDecoder("utf-8") };
    this.streams.set(stream, ts);
    // The history replay can arrive at once, before the app has this stream's name: held until
    // the reply is out.
    let held: string[] | null = [];
    let closed: { reason: any } | null = null;
    hc.registerStream(res.channel, {
      onData: (bytes) => {
        const text = ts.decoder.decode(bytes, { stream: true });
        if (!text) return;
        if (held) held.push(text);
        else this.emit("term.data", { stream, data: text });
      },
      onClose: (reason) => {
        this.streams.delete(stream);
        if (held) closed = { reason };
        else this.emit("term.closed", { stream, reason });
      },
    });
    setImmediate(() => {
      const data = held!.join("");
      held = null;
      if (data) this.emit("term.data", { stream, data });
      if (closed) this.emit("term.closed", { stream, reason: closed.reason });
    });
    return { stream };
  }

  termInput(stream: string, data: string) {
    const ts = this.streams.get(stream);
    if (!ts || !this.hc) return;
    this.hc.sendData(ts.channel, data);
    // Typed in the terminal (Return: perhaps /new): a new thread may follow.
    if (data.includes("\r")) {
      const s = this.sessions.get(ts.agentId);
      if (s) s.lastSendMs = Date.now();
    }
  }

  termResize(stream: string, cols: number, rows: number) {
    const ts = this.streams.get(stream);
    if (!ts || !this.hc) return;
    this.hc.resize(ts.channel, Math.max(20, cols | 0), Math.max(5, rows | 0));
  }

  termFocus(stream: string, focused: boolean) {
    const ts = this.streams.get(stream);
    if (!ts || !this.hc) return;
    this.hc.focus(ts.channel, focused);
  }

  detach(stream: string) {
    const ts = this.streams.get(stream);
    if (!ts || !this.hc) return;
    this.streams.delete(stream);
    this.hc.closeStream(ts.channel);
  }

  /** What new branches start with: Settings ▸ General ▸ Worktrees, "ade/" by default. */
  private branchPrefix(): string {
    return cleanPrefix(this.state.state.prefs.branchPrefix);
  }

  private cleaning = false;
  /** Worktrees an automatic removal failed on, this run of the core. */
  private cleanupFailed = new Set<string>();
  /** Remove the worktrees the user's cleanup settings say may go (see cleanup.ts). */
  async tickCleanup(
    now = Date.now(),
    o: { rules?: CleanupPrefs; dryRun?: boolean } = {},
  ): Promise<{ id: string; branch: string; reason: string; days?: number; archived?: string[] }[]> {
    // Clean Up Now gives its rules (and asks first, with a dry run); the tick uses the settings.
    const prefs = o.rules ?? (this.state.state.prefs.cleanup as CleanupPrefs | undefined);
    if (!prefs || (!prefs.merged && !(prefs.unusedDays! > 0))) return [];
    if (this.cleaning) {
      // Clean Up Now while the tick sweeps: say so, rather than "nothing to clean up".
      if (o.rules) throw new Error("A cleanup is running now. Try again in a moment.");
      return [];
    }
    this.cleaning = true;
    const started = Date.now();
    const done: { id: string; branch: string; reason: string }[] = [];
    try {
      for (const w of [...(this.state.state.worktrees ?? [])]) {
        // One git wouldn't remove isn't tried again on every tick (Clean Up Now does try).
        if (!o.rules && this.cleanupFailed.has(w.id)) continue;
        // Ruled out without git when neither rule could hold (git only makes it more recent).
        if (!this.cleanupPossible(w, prefs, now)) continue;
        const facts = await this.cleanupFacts(w, prefs);
        const reason = cleanupReason(facts, prefs, now);
        if (!reason) continue;
        if (o.dryRun) {
          done.push({ id: w.id, branch: w.branch, reason, days: prefs.unusedDays });
          continue;
        }
        // Looked at again just before: an agent may have started in it meanwhile.
        const again = cleanupReason(await this.cleanupFacts(w, prefs), prefs, now + (Date.now() - started));
        if (again !== reason) continue;
        try {
          const archived = this.inWorktree(w.id).filter((s) => !s.term.labels?.[L.role]).map((s) => this.view(s).title);
          // Not forced: git itself refuses a worktree with changes; and the branch stays, so an
          // archived agent comes back to its own commits.
          await this.removeWorktree(w.id, false, { auto: true });
          done.push({ id: w.id, branch: w.branch, reason, days: prefs.unusedDays, archived });
          this.emit("log", `cleanup: removed worktree ${w.branch} (${reason})`);
        } catch (e) {
          this.cleanupFailed.add(w.id);
          this.emit("log", `cleanup: kept worktree ${w.branch}: ${(e as Error).message}`);
          this.emit("notice", { text: `Couldn't remove “${w.branch}”: ${(e as Error).message.split("\n").pop()}` });
        }
      }
    } finally {
      this.cleaning = false;
    }
    // One toast for the sweep, however many went.
    if (!o.dryRun && done.length) this.emit("notice", { text: cleanupText(done) });
    return done;
  }

  /** Git refuses to remove it without force: it has submodules, or it is locked. Checked before
   * anything is archived or torn down. */
  private async unremovable(w: Worktree): Promise<boolean> {
    if (existsSync(join(w.path, ".gitmodules"))) return true;
    const list = await git(w.repo, ["worktree", "list", "--porcelain"]).catch(() => "");
    const block = list.split("\n\n").find((b) => b.split("\n")[0] === `worktree ${w.path}` || b.split("\n")[0] === `worktree ${real(w.path)}`);
    return !!block && block.split("\n").some((l) => l.startsWith("locked"));
  }

  /** Whether either rule could remove it, from what ADE knows without git: a merged pull request
   * needs its agents at rest, and "unused" needs none live and nothing recent. */
  private cleanupPossible(w: Worktree, prefs: CleanupPrefs, now: number): boolean {
    const sessions = this.inWorktree(w.id).map((s) => this.view(s));
    const live = sessions.filter((v) => v.state !== "ended");
    const merged = !!prefs.merged && live.every((v) => !["working", "starting", "blocked"].includes(v.state) && now - v.activityMs >= MERGED_IDLE_MS);
    const archived = this.state.state.archived.filter((a) => a.worktree?.path === w.path).map((a) => a.archivedMs ?? 0);
    const lastKnown = Math.max(w.createdMs, ...sessions.map((v) => v.activityMs), ...archived);
    const days = prefs.unusedDays ?? 0;
    const unused = days > 0 && live.length === 0 && now - lastKnown >= days * 86_400_000;
    return merged || unused;
  }

  private async cleanupFacts(w: Worktree, prefs: CleanupPrefs): Promise<CleanupFacts> {
    const sessions = this.inWorktree(w.id).map((s) => this.view(s));
    const archived = this.state.state.archived.filter((a) => a.worktree?.path === w.path).map((a) => a.archivedMs ?? 0);
    // Git can't read it (its repo moved, a broken .git file or index): as if it weren't there.
    let st: WorktreeStatus = await worktreeStatus(w).catch(() => ({ dirty: 0, ahead: 0, merged: false, exists: false, detached: false }));
    if (st.exists && !(await git(w.path, ["rev-parse", "--git-dir"]).then(() => true, () => false))) st = { ...st, exists: false };
    // Kept whatever else holds (gone, changed, detached): the rest of git isn't asked.
    if (!st.exists || st.dirty > 0 || st.detached)
      return {
        sessions: sessions.map((v) => ({ state: v.state, activityMs: v.activityMs })),
        lastUsedMs: Math.max(w.createdMs, ...sessions.map((v) => v.activityMs), ...archived),
        exists: st.exists,
        dirty: st.dirty,
        ignored: 0,
        unremovable: false,
        detached: st.detached,
        aheadOfBase: st.ahead,
        mergedLocally: st.merged,
        pr: null,
      } as CleanupFacts;
    // Worked on outside ADE (a commit, a checkout from the user's own terminal) counts as used.
    const reflogMs = st.exists ? Number((await git(w.path, ["reflog", "-1", "--format=%ct", "HEAD"]).catch(() => "")).trim()) * 1000 || 0 : 0;
    const head = st.exists ? (await git(w.path, ["rev-parse", "HEAD"]).catch(() => "")).trim() || undefined : undefined;
    const upstream = st.exists ? await upstreamCounts(w.path) : null;
    return {
      sessions: sessions.map((v) => ({ state: v.state, activityMs: v.activityMs })),
      lastUsedMs: Math.max(w.createdMs, reflogMs, ...sessions.map((v) => v.activityMs), ...archived),
      exists: st.exists,
      dirty: st.dirty,
      ignored: st.exists ? await ignoredWork(w) : 0,
      unremovable: st.exists ? await this.unremovable(w) : false,
      detached: st.detached,
      head,
      upstream: upstream ?? undefined,
      aheadOfBase: st.ahead,
      mergedLocally: st.merged,
      // Only asked of GitHub when it could matter: merge cleanup on, and pushed (its remote
      // branch may be gone since: GitHub deletes it on merge).
      pr: prefs.merged && st.exists && (upstream || (await git(w.path, ["config", `branch.${w.branch}.merge`]).then(() => true, () => false))) ? await prHead(w.path) : null,
    };
  }

  /** A pull request of the repo `cwd` is in, fetched as a local branch for a new worktree. */
  async pullRequestBranch(cwd: string, pr: string) {
    const n = prNumber(pr);
    if (!n) throw new Error(`“${pr.trim()}” isn't a pull request number or link.`);
    const repo = await repoOf(cwd);
    if (!repo) throw new Error(`${cwd} isn't in a git repository.`);
    return fetchPullRequest(repo, n);
  }

  /** A scratch folder not turned into a project. */
  isScratch(path: string): boolean {
    if (!inScratch(path)) return false;
    const r = real(path);
    return !(this.state.state.promoted ?? []).some((x) => real(x) === r);
  }

  private touchProject(path: string) {
    if (!this.isScratch(path)) this.state.touchProject(path);
  }

  /** "Turn into Project": the scratch folder becomes a project where it is, and a git repository. */
  async promoteScratch(path: string): Promise<{ path: string; name: string; git: boolean }> {
    if (!path || !existsSync(path) || !inScratch(path)) throw new Error("Only a scratch folder can be turned into a project.");
    const made = await initGit(path);
    const r = real(path);
    if (!(this.state.state.promoted ?? []).some((x) => real(x) === r)) this.state.state.promoted = [...(this.state.state.promoted ?? []), path];
    this.state.touchProject(path);
    for (const s of this.sessions.values()) if (real(s.term.cwd) === r) this.markDirty(s.id);
    return { path, name: projectName(path), git: made };
  }

  projects() {
    const fromAgents = [...this.sessions.values()].map((s) => s.term.cwd);
    const known = this.state.state.projects.map((p) => p.path);
    const all = [...known, ...fromAgents.filter((p) => !known.includes(p))];
    // One entry per real folder (/tmp and /private/tmp are one), and not the bot's folder or
    // ADE's own worktree checkouts: those are reached through their repo.
    const skip = new Set([botDir(), ...(this.state.state.worktrees ?? []).map((w) => w.path)].map(real));
    const seen = new Set<string>();
    return all
      .filter((p) => existsSync(p))
      .filter((p) => {
        const r = real(p);
        if (seen.has(r) || skip.has(r) || this.isScratch(p)) return false;
        seen.add(r);
        return true;
      })
      .map((path) => ({ path, name: projectName(path), ...(real(path) !== path ? { real: real(path) } : {}), ...(existsSync(join(path, ".git")) ? { git: true } : {}) }));
  }

  // ---- project scripts ----------------------------------------------------

  /** The newest run of script `name` of the project at `dir`. */
  private scriptRun(dir: string, name: string): Session | undefined {
    const r = real(dir);
    let found: Session | undefined;
    for (const s of this.sessions.values()) {
      const l = s.term.labels ?? {};
      if (l[L.role] === "script" && l[L.scriptDir] === r && (l[L.script] ?? l[L.title]) === name) found = s;
    }
    return found;
  }

  /** The scripts of an agent's project, each with its last run: running or ended (and how), and a
   * server's address once it printed one. */
  async scripts(id: string): Promise<(ProjectScript & { run?: { id: string; state: "running" | "ended"; exitCode?: number; url?: string; port?: number } })[]> {
    const dir = this.cwdOf(id);
    return Promise.all(
      readScripts(dir).map(async (sc) => {
        const s = this.scriptRun(dir, sc.name);
        if (!s) return sc;
        const live = s.term.state === "live";
        const port = Number(s.term.labels?.[L.port]) || undefined;
        let url: string | undefined;
        if (live && sc.service) {
          const text = await this.needHc()
            .call("terminal.read", { terminal: s.term.address, lines: 300 })
            .then((r: { text?: string }) => r.text ?? "", () => "");
          url = serverUrl(text);
        }
        return { ...sc, run: { id: s.id, state: live ? ("running" as const) : ("ended" as const), exitCode: s.term.exit_code ?? undefined, url, port } };
      }),
    );
  }

  /** Run a script of an agent's project in a terminal of its own (a running one is returned as
   * it is; an ended one makes way). A server gets a free port as $ADE_PORT and $ADE_URL. */
  private startingScripts = new Map<string, Promise<AgentView>>();
  async runScript(id: string, name: string): Promise<AgentView> {
    // Two presses at once share one start (one run, one port).
    const key = `${real(this.cwdOf(id))}\0${name}`;
    const going = this.startingScripts.get(key);
    if (going) return going;
    const p = this.startScript(id, name).finally(() => this.startingScripts.delete(key));
    this.startingScripts.set(key, p);
    return p;
  }

  private async startScript(id: string, name: string): Promise<AgentView> {
    const owner = this.need(id);
    const dir = this.cwdOf(id);
    const sc = readScripts(dir).find((x) => x.name === name);
    if (!sc) throw new Error(`There's no script “${name}” in this project.`);
    const prev = this.scriptRun(dir, name);
    if (prev?.term.state === "live") return this.view(prev);
    if (prev) await this.archive(prev.id, { forget: true }).catch(() => {});
    const hc = this.needHc();
    const labels: Record<string, string> = { [L.kind]: "agent", [L.id]: randomUUID(), [L.provider]: "shell", [L.title]: sc.name, [L.script]: sc.name, [L.role]: "script", [L.scriptDir]: real(dir) };
    const wt = owner.term.labels?.[L.worktree];
    if (wt) labels[L.worktree] = wt;
    const vars: Record<string, string> = {};
    if (sc.service) {
      const taken = [
        ...(this.state.state.worktrees ?? []).flatMap((x) => Object.values(x.ports ?? {})),
        ...[...this.sessions.values()].filter((x) => x.term.state === "live").map((x) => Number(x.term.labels?.[L.port])).filter(Boolean),
      ];
      const port = await freePort(3000, 4000, taken);
      labels[L.port] = String(port);
      // PORT too: most dev servers (Next, Express, Rails…) take it; ADE_* for the rest.
      Object.assign(vars, { ADE_PORT: String(port), ADE_URL: `http://localhost:${port}`, PORT: String(port) });
    }
    const shell = process.env.SHELL || "/bin/zsh";
    const env = Object.keys(vars).length ? `export ${Object.entries(vars).map(([k, v]) => `${k}=${shq(v)}`).join(" ")}\n` : "";
    const body = `${env}printf '\\033[2m$ %s\\033[0m\\n' ${shq(sc.command)}\n${sc.command}`;
    const t: HcTerminal = await hc.call("terminal.run", { argv: [shell, "-ilc", body], cwd: dir, labels, no_parent: true, size: { cols: 120, rows: 36 } });
    const s = this.adopt({ ...t, labels: { ...(t.labels ?? {}), ...labels }, cwd: t.cwd ?? dir });
    if (!s) throw new Error("The script's terminal didn't start.");
    return this.view(s);
  }

  /** Image files the loaded chats show: a cache clear keeps them, since they aren't written again. */
  imagesInUse(): Set<string> {
    const used = new Set<string>();
    for (const s of this.sessions.values()) {
      for (const it of s.items.values()) for (const p of it.imagePaths ?? []) used.add(p);
      for (const p of s.shelved?.images ?? []) used.add(p);
    }
    for (const c of this.subChats.values()) for (const it of c.items.values()) for (const p of (it as { imagePaths?: string[] }).imagePaths ?? []) used.add(p);
    return used;
  }

  /** The git repos the CLIs were used in most recently (their own session stores), newest first:
   * the welcome screen's Recent Folders. Not the bot's folder, ADE's worktrees, or scratch /tmp. */
  recentFolders(max = 5) {
    const skip = new Set([botDir(), ...(this.state.state.worktrees ?? []).map((w) => w.path)].map(real));
    const seen = new Set<string>();
    const out: { path: string; name: string; provider: ProviderId; lastUsed: number }[] = [];
    for (const s of listSessions().sort((a, b) => b.mtimeMs - a.mtimeMs)) {
      if (out.length >= max) break;
      if (!existsSync(s.cwd)) continue;
      const r = real(s.cwd);
      if (seen.has(r) || skip.has(r) || /^\/(private\/)?(tmp|var)\//.test(r) || r.includes("/.ade/worktrees/") || this.isScratch(s.cwd)) continue;
      seen.add(r);
      if (!existsSync(join(s.cwd, ".git"))) continue;
      out.push({ path: s.cwd, name: basename(s.cwd) || s.cwd, provider: s.provider, lastUsed: s.mtimeMs });
    }
    return out;
  }

  archived() {
    return this.state.state.archived;
  }

  private restoring = new Map<string, Promise<AgentView>>();
  /** One at a time per agent: pressed twice, it still gets one CLI. */
  async restoreArchived(archivedId: string): Promise<AgentView> {
    let r = this.restoring.get(archivedId);
    if (!r) this.restoring.set(archivedId, (r = this.restoreNow(archivedId).finally(() => this.restoring.delete(archivedId))));
    return r;
  }

  private async restoreNow(archivedId: string): Promise<AgentView> {
    const found = this.state.state.archived.find((x) => x.id === archivedId);
    if (!found) throw new Error("Not found in archive");
    // A copy: a restore that fails leaves the archive's record as it was.
    const a = { ...found };
    const hc = this.needHc();
    const provider = a.provider as ProviderId;
    const def = PROVIDERS[provider];
    const labels: Record<string, string> = { [L.kind]: "agent", [L.id]: a.id, [L.provider]: provider };
    let wt = this.worktreeAt(a.cwd);
    if (a.worktree && existsSync(a.cwd)) {
      // The folder is there: it must still be this conversation's worktree, on its branch. A new
      // worktree may have taken the freed folder, or something else sits there now.
      const branch = wt?.branch ?? (await git(a.cwd, ["rev-parse", "--abbrev-ref", "HEAD"]).then((x) => x.trim()).catch(() => ""));
      if (branch !== a.worktree.branch) {
        throw new Error(
          branch
            ? `${a.cwd} now holds the branch “${branch}”, not “${a.worktree.branch}”. Archive or remove what works there, then restore again.`
            : `${a.cwd} is in the way (it isn't the worktree of “${a.worktree.branch}”): move it, then restore again.`,
        );
      }
    }
    if (!wt && a.worktree && !existsSync(a.cwd)) {
      // Its worktree was removed: made again on the same branch, where it was (the CLI finds its
      // conversation by folder).
      if (!existsSync(a.worktree.repo)) throw new Error(`${a.worktree.repo} is gone.`);
      const aw = a.worktree;
      // The folder is free (checked above), so it is made right where the conversation was.
      wt = await createWorktree({
        repo: aw.repo,
        name: a.title ?? "work",
        branch: aw.branch,
        path: a.cwd,
        restore: aw.base ? { newBranch: !!aw.newBranch, baseBranch: aw.baseBranch, base: aw.base } : undefined,
      });
      wt.agentId = a.id;
      this.state.state.worktrees = [wt, ...(this.state.state.worktrees ?? [])];
      this.state.save();
      copyIncluded(wt.repo, wt.path, readConfig(wt.repo).include);
      await this.startSetup(wt).catch((e) => this.emit("log", `worktree setup: ${e.message}`));
      this.emit("worktrees", {});
    }
    if (!existsSync(a.cwd)) throw new Error(`Folder not found: ${a.cwd}`);
    if (wt) labels[L.worktree] = wt.id;
    if (a.sessionId && !this.canResume(provider, a.cwd, a.sessionId)) a.sessionId = undefined;
    if (a.sessionId) labels[L.session] = a.sessionId;
    if (a.customTitle) labels[L.title] = a.customTitle;
    if (a.model) labels[L.model] = provider === "pi" ? wholePiModel(a.model) : a.model;
    if (a.mode) labels[L.mode] = a.mode;
    if (a.effort && validEffort(a.effort)) labels[L.effort] = a.effort;
    if (a.fast && provider === "codex") labels[L.fast] = "1";
    if (a.role === "bot") labels[L.role] = "bot";
    if (a.dispatcher) labels[L.dispatcher] = a.dispatcher;
    if (a.thread && a.role === "bot") labels[L.thread] = a.thread;
    if (a.project) labels[L.project] = a.project;
    const fresh = def.presetSession ? randomUUID() : undefined;
    if (!a.sessionId && fresh) labels[L.session] = fresh;
    const argv = await this.withTrust(provider, a.cwd, [...(a.sessionId ? def.resumeArgv(a.sessionId, a.id) : def.startArgv(fresh, a.id)), ...(a.sessionId ? resumeArgs : launchArgs)(provider, launchOf(labels))]);
    const t: HcTerminal = await hc.call("terminal.run", { argv, cwd: a.cwd, labels, no_parent: true, size: { cols: 120, rows: 36 } });
    this.state.state.archived = this.state.state.archived.filter((x) => x.id !== archivedId);
    this.state.state.seenTurn[a.id] = 0;
    this.state.save();
    const s = this.adopt({ ...t, labels, cwd: t.cwd ?? a.cwd })!;
    // (Only one that was used is in the archive.)
    s.written = true;
    // Its swarm's workers come back with it.
    for (const w of this.swarms.restoring(a.id)) this.restoreArchived(w).catch((e) => this.emit("log", `restore ${w}: ${e.message}`));
    if (this.swarms.of(a.id)) this.swarmsChanged();
    return this.view(s);
  }

  // ---- worktrees ----------------------------------------------------------

  private worktreeAt(path: string): Worktree | undefined {
    return this.state.state.worktrees?.find((w) => w.path === path);
  }

  worktreeOf(s: Session): Worktree | undefined {
    const id = s.term.labels?.[L.worktree];
    const list = this.state.state.worktrees ?? [];
    return (id && list.find((w) => w.id === id)) || list.find((w) => w.path === s.term.cwd);
  }

  private needWorktree(id: string): Worktree {
    const w = this.state.state.worktrees?.find((x) => x.id === id);
    if (!w) throw new Error("No such worktree.");
    return w;
  }

  private inWorktree(id: string): Session[] {
    return [...this.sessions.values()].filter((s) => this.worktreeOf(s)?.id === id);
  }

  private setupRunning(id: string | undefined): boolean {
    if (!id) return false;
    const w = this.state.state.worktrees?.find((x) => x.id === id);
    if (w && readConfig(w.repo).setupAsync) return false;
    return this.inWorktree(id).some((s) => s.term.labels?.[L.role] === "setup" && s.term.state === "live");
  }

  /** A shell terminal for a worktree (its setup, or one of its servers), shown with its agents. */
  private async runInWorktree(w: Worktree, role: "setup" | "service", title: string, script: string, extra: Record<string, string> = {}): Promise<void> {
    const hc = this.needHc();
    const id = randomUUID();
    const labels: Record<string, string> = { [L.kind]: "agent", [L.id]: id, [L.provider]: "shell", [L.title]: title, [L.worktree]: w.id, [L.role]: role };
    const shell = process.env.SHELL || "/bin/zsh";
    const vars = { ...worktreeEnv(w), ...extra };
    const env = `export ${Object.entries(vars).map(([k, v]) => `${k}=${shq(v)}`).join(" ")}`;
    // A server's terminal stays a shell after it stops, so it can be started again.
    const body = role === "service" ? `${env}\n${script}\nexec ${shq(shell)} -l` : `${env}\nset -e\n${script}`;
    const t: HcTerminal = await hc.call("terminal.run", { argv: [shell, "-ilc", body], cwd: w.path, labels, no_parent: true, size: { cols: 120, rows: 36 } });
    this.adopt({ ...t, labels: { ...(t.labels ?? {}), ...labels }, cwd: t.cwd ?? w.path });
  }

  /** The repo's setup commands, in a terminal of the new worktree; its servers start once it ends. */
  private async startSetup(w: Worktree) {
    const cfg = readConfig(w.repo);
    if (!cfg.setup.length) return this.startServices(w);
    const script = cfg.setup.map((c) => `printf '\\033[2m$ %s\\033[0m\\n' ${shq(c)}\n${c}`).join("\n");
    await this.runInWorktree(w, "setup", "Setup", script);
  }

  /** A failed (or stopped) setup run again: its old terminal goes, a new one starts. */
  async rerunSetup(id: string) {
    const w = this.needWorktree(id);
    const old = this.inWorktree(id).filter((s) => s.term.labels?.[L.role] === "setup");
    if (old.some((s) => s.term.state === "live")) throw new Error("The setup is still running.");
    for (const s of old) await this.archive(s.id, { forget: true }).catch(() => {});
    await this.startSetup(w);
  }

  private async startServices(w: Worktree) {
    const cfg = readConfig(w.repo);
    if (!cfg.terminals.length || this.inWorktree(w.id).some((s) => s.term.labels?.[L.role] === "service")) return;
    const names = cfg.terminals.map((t, i) => t.name ?? (cfg.terminals.length > 1 ? `Server ${i + 1}` : "Server"));
    // Each server gets its own port, the same one each time; others' ports are in reach too.
    const taken = (this.state.state.worktrees ?? []).filter((x) => x.id !== w.id).flatMap((x) => Object.values(x.ports ?? {}));
    const ports: Record<string, number> = {};
    for (const n of names) {
      const kept = w.ports?.[n];
      ports[n] = kept && !taken.includes(kept) && (await portFree(kept)) ? kept : await freePort(3000, 4000, [...taken, ...Object.values(ports)]);
    }
    w.ports = ports;
    this.state.save();
    const siblings = Object.fromEntries(names.map((n) => [`ADE_SERVICE_${n.toUpperCase().replace(/[^A-Z0-9]+/g, "_")}_PORT`, String(ports[n])]));
    for (const [i, t] of cfg.terminals.entries()) {
      const port = String(ports[names[i]]);
      await this.runInWorktree(w, "service", names[i], t.command, { ...siblings, ADE_PORT: port, ADE_URL: `http://localhost:${port}` }).catch((e) =>
        this.emit("log", `worktree terminal: ${e.message}`),
      );
    }
  }

  /** A finished setup: when it worked it goes (its servers start); when it failed it stays, to be read. */
  private followSetups() {
    for (const s of [...this.sessions.values()]) {
      if (s.term.labels?.[L.role] !== "setup" || s.term.state === "live" || s.setupHandled) continue;
      s.setupHandled = true;
      const w = this.worktreeOf(s);
      if (s.term.exit_code !== 0 || !w) continue;
      this.archive(s.id, { forget: true })
        .catch(() => {})
        .then(() => this.startServices(w))
        .catch((e) => this.emit("log", `worktree terminal: ${e.message}`));
    }
  }

  /** Each worktree's last status: when it was read, and its agents' states then. */
  private statusCache = new Map<string, { at: number; sig: string; st?: WorktreeStatus }>();
  /** The listing under way: callers meanwhile share it. */
  private listing?: Promise<WorktreeView[]>;
  /** At most four worktrees' git at once (each status is several processes). */
  private statusSlots = slots(4);

  /** A git action (commit, push, merge, restore…) changed what a status would say: read it afresh. */
  staleStatus() {
    this.statusCache.clear();
  }

  /** Its agents' states and turns: a status taken under the same ones is still good. */
  private statusSig(id: string): string {
    return this.inWorktree(id)
      .map((s) => `${s.id}:${s.term.state}:${s.workingSince ?? 0}:${s.restSince ?? 0}`)
      .join(",");
  }

  worktrees(): Promise<WorktreeView[]> {
    this.listing ??= this.listWorktrees().finally(() => (this.listing = undefined));
    return this.listing;
  }

  private async listWorktrees(): Promise<WorktreeView[]> {
    const list = this.state.state.worktrees ?? [];
    const now = Date.now();
    for (const id of this.statusCache.keys()) if (!list.some((w) => w.id === id)) this.statusCache.delete(id);
    return Promise.all(list.map(async (w) => ({ ...w, repoName: basename(w.repo), status: await this.statusOf(w, now) })));
  }

  /** Read again at most every 10 s, and then only once its agents changed state or a minute has
   * passed (work from outside ADE: an editor, the user's own terminal). */
  private async statusOf(w: Worktree, now: number): Promise<WorktreeStatus | undefined> {
    const sig = this.statusSig(w.id);
    const c = this.statusCache.get(w.id);
    if (c && (now - c.at < STATUS_FRESH_MS || (c.sig === sig && now - c.at < STATUS_MAX_MS))) return c.st;
    const st = await this.statusSlots(() => worktreeStatus(w)).catch(() => undefined);
    this.statusCache.set(w.id, { at: Date.now(), sig, st });
    return st;
  }

  worktreeDiff(id: string): Promise<string> {
    return worktreeDiff(this.needWorktree(id));
  }

  /** What an agent changed: "uncommitted" (against HEAD) or, in a worktree, "branch" (against the
   * commit it started from). */
  /** `top`: the repo's top folder, which the diff's paths are relative to ("" outside git). */
  async changes(id: string, scope: "uncommitted" | "branch"): Promise<{ diff: string | null; base?: string; top: string }> {
    const s = this.need(id);
    const w = this.worktreeOf(s);
    if (scope === "branch") {
      if (!w) throw new Error("This agent isn't in a worktree.");
      const [diff, top] = await Promise.all([worktreeDiff(w), topOf(w.path)]);
      return { diff, base: w.baseBranch ?? w.base.slice(0, 7), top: top ?? "" };
    }
    if (!existsSync(s.term.cwd)) return { diff: null, top: "" };
    const [diff, top] = await Promise.all([changesDiff(s.term.cwd), topOf(s.term.cwd)]);
    return { diff, top: top ?? "" };
  }

  /** The branches a new worktree can start from, for the repo `cwd` is in. */
  async branches(cwd: string): Promise<{ repo: string; current: string; branches: string[] } | null> {
    const repo = await repoOf(cwd);
    if (!repo) return null;
    const [current, refs] = await Promise.all([
      git(repo, ["rev-parse", "--abbrev-ref", "HEAD"]).then((x) => x.trim()).catch(() => ""),
      git(repo, ["for-each-ref", "--sort=-committerdate", "--format=%(refname:short)", "refs/heads"]).catch(() => ""),
    ]);
    return { repo, current, branches: refs.split("\n").filter(Boolean).slice(0, 200) };
  }

  /** Remove a worktree: its agents and terminals are archived, its teardown runs, and the folder
   * goes. With uncommitted changes it refuses (kind "dirty") unless `force`. */
  async removeWorktree(id: string, force = false, o: { auto?: boolean } = {}): Promise<{ branchDeleted: boolean }> {
    const w = this.needWorktree(id);
    // (A repo that is gone: git can't say, and the folder stays anyway, see below.)
    if (!force && existsSync(w.repo)) {
      const st = await worktreeStatus(w);
      if (st.dirty) {
        const e: any = new Error(`${w.branch} has ${st.dirty} uncommitted change${st.dirty === 1 ? "" : "s"}.`);
        e.kind = "dirty";
        throw e;
      }
    }
    for (const s of this.inWorktree(id)) {
      // Its checkpoints are of a folder about to go: let them go too.
      this.dropCheckpoints(s.id, w.repo);
      await this.archive(s.id, { forget: !!s.term.labels?.[L.role] }).catch(() => {});
    }
    const cfg = readConfig(w.repo);
    if (cfg.teardown.length && existsSync(w.path)) {
      const shell = process.env.SHELL || "/bin/zsh";
      const failed = await new Promise<string | null>((res) =>
        execFile(shell, ["-ilc", `set -e\n${cfg.teardown.join("\n")}`], { cwd: w.path, timeout: 120_000, env: { ...process.env, ...worktreeEnv(w) } }, (err, _out, stderr) =>
          res(err ? String(stderr || err.message).trim().split("\n").slice(-2).join(" ") : null),
        ),
      );
      // Its agents are archived; the folder stays, for what teardown didn't do to be done by hand.
      if (failed) {
        this.emit("log", `worktree teardown: ${failed}`);
        this.emit("worktrees", {});
        throw new Error(`Teardown failed, so the folder was kept: ${failed}`);
      }
    }
    // A repo that was moved or deleted: nothing left for git to do, only the record to drop.
    // The user's Remove (after the dialog said what goes) forces; cleanup never does.
    const r = existsSync(w.repo) ? await removeWorktree(w, !o.auto, { keepBranch: o.auto }) : { branchDeleted: false };
    this.state.state.worktrees = (this.state.state.worktrees ?? []).filter((x) => x.id !== id);
    this.state.save();
    this.emit("worktrees", {});
    return r;
  }

  /** Merge a worktree's branch into the branch it started from, in the repo's own checkout. */
  async mergeWorktree(id: string): Promise<{ into: string }> {
    const r = await mergeWorktree(this.needWorktree(id));
    this.emit("worktrees", {});
    return r;
  }

  // ---- the personal bot ---------------------------------------------------

  /** An agent by its id or the id's first characters (as the bot writes them). */
  resolve(idOrPrefix: string): string {
    const q = String(idOrPrefix ?? "").trim();
    if (this.sessions.has(q)) return q;
    const hits = [...this.sessions.keys()].filter((k) => q.length >= 4 && k.startsWith(q));
    if (hits.length === 1) return hits[0];
    throw new HcError(hits.length ? `“${q}” matches ${hits.length} agents; give more of the id.` : `No agent ${q}.`, "not_found");
  }

  /** The agent whose herdr-core terminal this is (the bot calling \`ade\` from its terminal). */
  agentOfTerminal(terminal: string | undefined): string | undefined {
    if (!terminal) return undefined;
    return [...this.sessions.values()].find((s) => s.term.address === terminal || s.term.address.endsWith(`/${terminal}`))?.id;
  }

  /** Workers whose note to the bot is on its way. */
  private noting = new Set<string>();
  /** After a note failed to go through: when to try again (backing off to a minute). */
  private noteRetry = new Map<string, { at: number; wait: number }>();

  /** The bot's threads in this home: another core (another ADE_HOME) adopts the same herdr-core
   * terminals, and its bot lives in its own folder. */
  private botSessions(): Session[] {
    const dir = real(botDir());
    return [...this.sessions.values()].filter((s) => s.term.labels?.[L.role] === "bot" && real(s.term.cwd) === dir);
  }

  /** The bot: its General thread, the live one when there are two (an old one restored by hand). */
  bot(): Session | undefined {
    const bots = this.botSessions().filter((s) => threadKindOf(s.term.labels) === "general");
    return bots.find((s) => s.term.state === "live") ?? bots[0];
  }

  /** The bot's General thread, started (or resumed) when it isn't running. */
  async ensureBot(): Promise<AgentView> {
    const s = this.bot();
    const dir = prepareBotFolder({ machine: this.leads });
    if (s) return s.term.state === "live" ? this.view(s) : this.resume(s.id);
    // An archived bot comes back with its conversation rather than a second one starting.
    const archived = this.state.state.archived.find((a) => a.role === "bot" && (a.thread ?? "general") === "general" && existsSync(a.cwd));
    if (archived) return this.restoreArchived(archived.id);
    return this.create({ provider: "claude", cwd: dir, title: "Shepherd", role: "bot", thread: { kind: "general" } });
  }

  // ---- the bot's threads ------------------------------------------------------------------

  /** Can a note typed into this thread be read now: its CLI runs, isn't starting, and isn't stuck
   * on a question of its own. */
  private listening(s: Session): boolean {
    const st = this.viewState(s);
    return s.term.state === "live" && st !== "blocked" && st !== "starting";
  }

  /** The threads as routing sees them. One General thread: an extra bot from before threads (no
   * kind) counts as a custom one. */
  private threadRefs(): (ThreadRef & { s: Session })[] {
    const general = this.bot();
    return this.botSessions().map((s) => {
      const k = threadKindOf(s.term.labels);
      const kind: ThreadKind = k === "general" && s !== general ? "custom" : k;
      // The title as the view gives it, without making a whole view on each look at the workers.
      const title = s.customTitle === "Bot" ? "Shepherd" : s.customTitle || s.title || "New Thread";
      return { id: s.id, kind, project: kind === "project" ? s.term.labels?.[L.project] : undefined, title, listening: this.listening(s), s };
    });
  }

  /** The threads: General first, then the latest active. */
  threads() {
    const rank = (k: ThreadKind) => (k === "general" ? 0 : 1);
    return this.threadRefs()
      .map((t) => ({ t, v: this.view(t.s) }))
      .sort((a, b) => rank(a.t.kind) - rank(b.t.kind) || b.v.activityMs - a.v.activityMs)
      .map(({ t, v }) => ({
        id: t.id,
        title: t.kind === "general" ? "Shepherd" : v.title,
        kind: t.kind,
        project: t.project,
        state: v.state,
        unread: v.unread,
        activity: new Date(v.activityMs).toISOString(),
        lastReply: (t.s.lastText ?? t.s.shelved?.lastText) ? snippet(t.s.lastText ?? t.s.shelved?.lastText, 300) : undefined,
      }));
  }

  /** Project threads being made, by key: two dispatches at once make one thread. */
  private makingThread = new Map<string, Promise<Session>>();

  /** The thread of a project (its key), made when there is none. A custom thread whose title is
   * the project's name is taken as its thread. */
  async ensureProjectThread(key: string, name?: string): Promise<Session> {
    const found = this.threadRefs().find((t) => (t.kind === "project" && t.project === key) || (t.kind === "custom" && projectKey(t.title) === key));
    if (found) return found.s;
    // (Its thread lives on its project's machine: no second one here.)
    if (await this.wentTo(key)) throw new HcError(`#${key} is led from ${this.far!.machines!().find((m) => this.state.state.moves![key]!.to!.startsWith(`${m.slug}:`))?.name ?? "another machine"}.`, "moved");
    const making = this.makingThread.get(key);
    if (making) return making;
    const run = (async () => {
      const dir = prepareBotFolder({ machine: this.leads });
      const title = (name ?? "").trim().replace(/^#+\s*/, "").split(/[\\/]/).filter(Boolean).pop()?.trim() || key;
      const v = await this.create({ provider: "claude", cwd: dir, title, role: "bot", thread: { kind: "project", project: key } });
      return this.need(v.id);
    })();
    this.makingThread.set(key, run);
    try {
      return await run;
    } finally {
      if (this.makingThread.get(key) === run) this.makingThread.delete(key);
    }
  }

  /** A known project (one ADE has worked in) whose key this is: its folder. */
  private knownProject(key: string): string | undefined {
    const st = this.state.state;
    return [...(st.projects ?? []).map((p) => p.path), ...(st.worktrees ?? []).map((w) => w.repo)].find((p) => projectKey(p) === key);
  }

  /** A new thread. With a project (or a name that is a project ADE knows): that project's thread,
   * the one there is if any. Otherwise a custom thread with this title. */
  async createThread(p: { title?: string; project?: string; mode?: string; model?: string; effort?: string }): Promise<AgentView> {
    const project = String(p.project ?? "").trim();
    const title = String(p.title ?? "").trim().slice(0, 80);
    if (this.leads && !project) throw new HcError("Only a project's leader runs on this machine; other threads are on the Mac.", "refused");
    if (project) {
      const key = projectKey(project);
      if (!key) throw new Error(`“${project}” isn't a project's name (work on it stays in the main chat).`);
      return this.view(await this.ensureProjectThread(key, project));
    }
    const key = title ? projectKey(title) : null;
    if (key && this.knownProject(key)) return this.view(await this.ensureProjectThread(key, title));
    return this.create({ provider: "claude", cwd: prepareBotFolder({ machine: this.leads }), title: title || "New Thread", role: "bot", thread: { kind: "custom" }, ...(p.mode ? { mode: p.mode } : {}), ...(p.model ? { model: p.model } : {}), ...(p.effort ? { effort: p.effort } : {}) });
  }

  // ---- handing an agent over to Shepherd ---------------------------------------------------
  // As the Paseo personal bot's "托管": Shepherd watches the agent as one of its own workers (its
  // news goes to the project's thread, made if there is none) until the user writes to it again.

  /** One of Shepherd's threads, live or archived, by its id or the start of it (as `resolve` takes it). Asked on
   * every call another Mac makes: by the labels, no view is built. */
  isThread(idOrPrefix: string): boolean {
    const q = String(idOrPrefix ?? "").trim();
    if (!q) return false;
    const is = (id: string) => id === q || (q.length >= 4 && id.startsWith(q));
    for (const s of this.sessions.values()) if (s.term.labels?.[L.role] === "bot" && is(s.id)) return true;
    return this.state.state.archived.some((a) => a.role === "bot" && is(a.id));
  }
  /** The agents handed over, by id (a remote one's "<machine>:<id>" too). */
  managedIds(): string[] {
    return Object.keys(this.state.state.managed ?? {});
  }
  isManaged(id: string): boolean {
    return !!this.state.state.managed?.[id];
  }
  /** A worker Shepherd dispatched that the user took over. */
  isReleased(id: string): boolean {
    return !!this.state.state.released?.includes(id);
  }
  /** Shepherd runs in this core (a Mac's): a worker another Mac's Shepherd started here is that one's. */
  hasShepherd = false;
  /** The leaders of the projects on this machine run in this core (a machine's daemon), and no other thread. */
  leads = false;
  /** Who dispatched it, when that is the Shepherd this core works for. */
  private ours(labels: Record<string, string> | undefined): string | undefined {
    const by = labels?.[L.dispatcher];
    return by && !(this.hasShepherd && by.startsWith("hub:")) ? by : undefined;
  }
  /** Shepherd's to follow: handed over, or dispatched by it and not taken over since. */
  private shepherds(s: Session): boolean {
    return this.isManaged(s.id) || (!!this.ours(s.term.labels) && !this.isReleased(s.id));
  }
  /** For the app and the phones: who is handed over, and which dispatched workers were taken over. */
  managedState() {
    return { ids: this.managedIds(), released: this.state.state.released ?? [] };
  }

  /** Hand an agent over: its project's thread (made if needed) is told and follows it. `view` is
   * a remote agent's (the hub's copy); a local one is looked up. */
  async handOver(id: string, view?: Partial<AgentView> & { machine?: string }) {
    const s = this.sessions.get(id);
    const v: Partial<AgentView> & { machine?: string } = s ? this.view(s) : view ?? {};
    if (!v.id) throw new HcError("No such agent.", "not_found");
    if (v.role || v.provider === "shell") throw new Error("Only a coding agent can be handed over to Shepherd.");
    // The project it works in, as a dispatch there finds it (a subfolder is its repo's); a scratch folder is none's.
    const repo = v.worktree?.repo ?? this.repoAt(v.cwd ?? "", v.machine && v.machine !== "local" ? [] : undefined);
    const key = v.scratch ? undefined : (projectKey(repo) ?? projectKey(v.project) ?? undefined);
    // (One led from another machine: an agent here is the main chat's to follow.)
    const thread = key ? await this.ensureProjectThread(key, basename(repo) || v.project).catch((e) => (e?.kind === "moved" || e?.kind === "machine_offline" ? this.bot() : Promise.reject(e))) : this.bot();
    if (!thread) throw new Error("Shepherd isn't running. Start it first.");
    (this.state.state.managed ??= {})[id] = { since: Date.now(), project: key, title: v.title };
    this.state.state.released = (this.state.state.released ?? []).filter((x) => x !== id);
    // Its current state is the baseline: only what changes from here is news.
    const seen = (this.state.state.botSeen ??= {});
    seen[id] = { state: String(v.state ?? ""), turn: v.turn ?? 0 };
    this.state.save();
    const where = [v.machine ? v.machine : "", v.worktree ? `${v.worktree.repoName} · ${v.worktree.branch}` : v.project].filter(Boolean).join(" · ");
    const busy = v.state === "working" || v.state === "starting";
    const note = `[ADE] The user handed “${v.title}” (${id.slice(id.lastIndexOf(":") + 1, id.lastIndexOf(":") + 9)}, ${where}) over to you. ${
      busy ? "It is working now: you'll be told when it finishes; report then." : `It is ${v.state ?? "idle"}: catch up on it (ade inspect) and say in one or two lines where it stands.`
    } Manage it as your own worker until the user writes to it again. (ade inspect ${id})${
      // A worker started by Shepherd has them in its task; this one never saw them.
      key && this.projectRules()[key]?.text.trim() ? `\nIt hasn't seen the user's instructions for work in ${key}. Put what applies in your next message to it; don't interrupt it for them:\n${this.projectRules()[key]!.text.trim()}` : ""
    }`;
    void this.deliverToThread(thread, note).catch((e) => this.emit("log", `handover note: ${e.message}`));
    this.emit("managed", this.managedState());
    if (s) this.markDirty(s.id);
    return { managed: true, thread: thread.id, project: key };
  }

  /** The user took it back (wrote to it, or chose so): no longer followed for Shepherd. */
  release(id: string) {
    const handed = !!this.state.state.managed?.[id];
    if (handed) delete this.state.state.managed![id];
    // A worker Shepherd dispatched (here, or on another machine, which this Mac follows) stays the
    // user's from now on.
    const s = this.sessions.get(id);
    const dispatched = s ? !!this.ours(s.term.labels) : id.includes(":");
    if (dispatched && !this.isReleased(id)) this.state.state.released = [...(this.state.state.released ?? []), id].slice(-500);
    else if (!handed) return { managed: false };
    this.state.save();
    this.emit("managed", this.managedState());
    return { managed: false };
  }

  /** The decisions still waiting on the user: replies in Shepherd's threads that ask for one,
   * not marked read. For the bot (`ade decisions`). */
  openDecisions() {
    const read = this.state.state.decisionsRead ?? {};
    const out: { key: string; thread: string; title: string; text: string; ts?: string }[] = [];
    for (const t of this.threadRefs()) {
      this.unshelve(t.s);
      for (const it of t.s.list()) {
        if (it.kind !== "assistant" || !(isDecisionRequest(it.text) || asksWithOptions(it))) continue;
        const key = `${t.id}:${it.id}`;
        if ((read[key] ?? 0) > 0) continue;
        out.push({ key, thread: t.kind === "general" ? "main" : t.kind === "project" ? t.project ?? t.title : t.title, title: t.kind === "general" ? "Shepherd" : t.title, text: snippet(it.text, 400), ts: it.ts });
      }
    }
    return out;
  }

  /** The question a thread waits on, when nobody has answered: its key. */
  private asksNow(s: Session): string | undefined {
    const key = s.shelved ? s.shelved.asks : this.lastAsk(s);
    return key && !((this.state.state.decisionsRead?.[key] ?? 0) > 0) ? key : undefined;
  }
  /** What the reply under this key asks, in a line. */
  private whatAsked(s: Session, key: string | undefined): string | undefined {
    if (!key) return undefined;
    if (s.shelved) return s.shelved.asksWhat;
    const it = s.items.get(key.slice(s.id.length + 1));
    const q = it?.kind === "assistant" ? reportOf(it)?.ask?.question : undefined;
    return q && (q.length > 200 ? `${q.slice(0, 199)}…` : q);
  }
  private lastAsk(s: Session): string | undefined {
    // From the end and in place: each view of the thread asks.
    const read = this.state.state.decisionsRead ?? {};
    const since = Date.now() - ASK_AGE_MS;
    // The last reply that asks; else, behind the news of workers, one with options that still waits.
    let last = true;
    let answered = 0;
    const quoted: string[] = [];
    for (let i = s.order.length - 1, seen = 0; i >= 0 && seen < 400; i--) {
      const it = s.items.get(s.order[i]!);
      // (A dream neither asks nor answers: a question before it still waits.)
      if (!it || isDreamt(it)) continue;
      if (it.kind === "user") {
        seen++;
        last = false;
        const whole = stripInboxFeed(it.text);
        const said = whole.replace(/^> [^\n]*\n\n/, "");
        if (/^\s*\[(ADE\]|From )/.test(whole) || /^\s*\//.test(said) || (/[?？]\s*$/.test(said) && !/^\s*(?:Option|方案|选项)\s*(?:[A-H]|[1-9]|[一二三四五六])\s*[.,:;。，：；]/i.test(said))) continue;
        // An answer that says to which: the ones before it may still wait. Other words end the search.
        if (said === whole && !namesOption(said.trim())) return undefined;
        if (said === whole) answered++;
        else quoted.push(whole.slice(2, whole.indexOf("\n")));
      } else if (it.kind === "assistant") {
        seen++;
        const key = `${s.id}:${it.id}`;
        const to = quoted.findIndex((q) => quotes(q, it.text));
        if (to >= 0) quoted.splice(to, 1);
        const asks = last ? isDecisionRequest(it.text) || asksWithOptions(it) : asksWithOptions(it) && !(it.ts && Date.parse(it.ts) < since);
        last = false;
        if (!asks) continue;
        const open = !((read[key] ?? 0) > 0);
        if (to >= 0) continue;
        if (answered) answered--;
        else if (open) return key;
      }
    }
    return undefined;
  }

  /** The bot marks decisions handled: by key, or every open one of a thread. */
  markDecisionsRead(which: string) {
    const q = String(which ?? "").trim();
    if (!q) throw new Error("Say which decision (its key from `ade decisions`) or thread.");
    const open = this.openDecisions();
    let keys = open.filter((d) => d.key === q).map((d) => d.key);
    if (!keys.length) {
      const t = matchThread(q, this.threadRefs());
      if (!t) throw new HcError(`No decision or thread “${q}”. \`ade decisions\` lists them.`, "not_found");
      keys = open.filter((d) => d.key.startsWith(`${t.id}:`)).map((d) => d.key);
    }
    for (const k of keys) this.markDecision(k, true);
    return { read: keys };
  }

  /** A dispatch from the bot with the user's worker profile applied (see bot.ts). */
  applyWorkerProfile(p: Record<string, unknown>): Record<string, unknown> {
    return applyWorkerProfile(p, this.state.state.prefs ?? {});
  }
  workerProfiles() {
    return workerProfiles(this.state.state.prefs ?? {});
  }

  /** The Inbox's decisions as read or unread again (see State.decisionsRead). */
  decisions(): Record<string, number> {
    return this.state.state.decisionsRead ?? {};
  }

  /** Mark one of the Inbox's decisions read (or unread again); the newest 1,000 are kept. */
  markDecision(key: string, read: boolean): Record<string, number> {
    const k = String(key ?? "").trim();
    if (!k || k.length > 300) throw new Error("No such decision.");
    const map = { ...(this.state.state.decisionsRead ?? {}) };
    delete map[k];
    map[k] = read ? Date.now() : -Date.now();
    const keys = Object.keys(map);
    for (const old of keys.slice(0, Math.max(0, keys.length - 1000))) delete map[old];
    this.state.state.decisionsRead = map;
    this.state.save();
    this.emit("inbox.decisions", { read: map });
    const thread = k.split(":")[0];
    if (this.sessions.has(thread)) this.markDirty(thread);
    return map;
  }

  /** Archive a thread (not the General one). It comes back from Archived Sessions. */
  async archiveThread(id: string) {
    const t = this.threadRefs().find((x) => x.id === id);
    if (!t) throw new HcError("That isn't one of Shepherd's threads.", "not_found");
    if (t.kind === "general") throw new HcError("Shepherd's main chat can't be archived.", "refused");
    await this.archive(id);
    return { archived: true };
  }

  /** Another thread's latest messages, for the bot: what the user and it said. */
  readThread(query: string, n = 10, full = false) {
    const t = matchThread(query, this.threadRefs());
    if (!t && this.leads) throw new HcError(`No thread “${query}” on this machine. One on the user's Mac can't be read from here: \`ade thread ask\` it.`, "not_found");
    if (!t) throw new HcError(`No thread “${query}”. \`ade threads\` lists them.`, "not_found");
    this.unshelve(t.s);
    const v = this.view(t.s);
    const messages = t.s
      .list()
      .filter((it: ChatItem): it is Extract<ChatItem, { kind: "user" | "assistant" }> => (it.kind === "user" || it.kind === "assistant") && !!it.text?.trim() && !isDreamt(it))
      .slice(-Math.max(1, Math.min(50, n)))
      .map((it) => ({ role: it.kind, text: snippet(it.kind === "user" ? ownWords(it.text) : it.text, full ? Infinity : 2000), ts: it.ts }));
    return { id: t.id, title: t.kind === "general" ? "Shepherd" : v.title, kind: t.kind, project: t.project, state: v.state, messages };
  }

  /** Hand a note to a project's thread (made, or resumed, when needed); queued while it works. */
  async routeToProject(project: string, note: string, caller?: string) {
    const key = projectKey(project);
    if (!key) throw new Error(`“${project}” isn't a project's name; keep it in the main chat.`);
    const text = String(note ?? "").trim();
    if (!text) throw new Error("Say what to hand over.");
    checkBotText(text);
    const far = this.threadRefs().some((t) => t.kind === "project" && t.project === key) ? undefined : ((await this.wentTo(key)) ?? this.farThread(key, true));
    if (far) return { ...(await this.sendFar(far, "note", text, caller)), project: key, ...this.handed(text) };
    const s = await this.ensureProjectThread(key, project);
    if (caller === s.id) throw new Error(`This is #${key}'s thread already.`);
    return { ...(await this.deliverToThread(s, text, caller)), project: key, ...this.handed(text) };
  }

  /** Hand a note to any thread: by its id, "inbox", a project key or its title (see matchThread).
   * A project ADE knows with no thread yet gets one. */
  async routeToThread(query: string, note: string, caller?: string) {
    const text = String(note ?? "").trim();
    if (!text) throw new Error("Say what to hand over.");
    checkBotText(text);
    let s = matchThread(query, this.threadRefs())?.s;
    if (!s) {
      const key = projectKey(query);
      if (key && !this.state.state.moves?.[key]?.to && !this.farThread(query, true) && this.knownProject(key)) s = await this.ensureProjectThread(key, query);
    }
    const far = s ? undefined : ((await this.wentTo(projectKey(query) ?? "")) ?? this.farThread(query));
    if (far) return { ...(await this.sendFar(far, "note", text, caller)), kind: far.kind, project: far.project, ...this.handed(text) };
    if (!s) throw new HcError(`No thread “${query}”. \`ade threads\` lists them; a project's thread is made with \`ade thread route --project <name>\`.`, "not_found");
    if (caller === s.id) throw new Error("That is this thread.");
    const t = this.threadRefs().find((x) => x.id === s!.id);
    return { ...(await this.deliverToThread(s, text, caller)), kind: t?.kind, project: t?.project, ...this.handed(text) };
  }

  // ---- threads on other computers (mail.ts) ------------------------------------------------------

  /** The way there: a Mac's hub, or on a machine what waits for a Mac. */
  far?: Far;
  /** The thread of that name on another computer. On a machine every name that isn't one of its own is the Mac's to
   * find (`known`: only one that is known to be there). */
  private farThread(query: string, known = false): FarName | undefined {
    if (!this.far) return undefined;
    if (this.leads) return known ? undefined : { id: query.trim(), name: query.trim() };
    const q = query.trim();
    const key = projectKey(q);
    const all = this.far.threads();
    const named = (t: FarThread): FarName => ({ id: t.id, name: `#${t.project} (${t.id.slice(t.id.indexOf(":") + 1).slice(0, 8)})`, kind: "project", project: t.project });
    const one = all.find((x) => x.id === q || (/^[0-9a-f-]{8,}$/.test(q) && x.id.slice(x.id.indexOf(":") + 1).startsWith(q)) || (/^[\w-]+:[0-9a-f-]{4,}$/.test(q) && x.id.startsWith(q)));
    if (one) return named(one);
    if (!key) return undefined;
    // This Mac's own thread went there: that one, whoever else calls itself so.
    const went = this.state.state.moves?.[key]?.to;
    if (went) return all.filter((x) => x.id === went).map(named)[0];
    // A project of this Mac's is this Mac's.
    if (this.knownFolders(key).length) return undefined;
    const its = all.filter((x) => x.project === key);
    if (its.length > 1) throw new HcError(`Several machines have a thread for ${key}: ${its.map((x) => `${x.id} (${x.on})`).join(", ")}. Say which by its id.`, "bad_request");
    return its.map(named)[0];
  }
  /** The leader this Mac's thread of a project became, made again there if it is gone; nothing when it never went, or
   * its machine isn't this Mac's any more. Never a second one here: out of reach, that is said. */
  private async wentTo(key: string): Promise<FarName | undefined> {
    const to = this.state.state.moves?.[key]?.to;
    if (!to || this.leads || !this.far?.machines || !this.far.call) return undefined;
    const m = this.far.machines().find((x) => to.startsWith(`${x.slug}:`));
    if (!m) {
      delete this.state.state.moves![key];
      this.state.save();
      return undefined;
    }
    if (!m.online) throw new HcError(`#${key} is led from ${m.name}, which can't be reached now. Try again when it is back.`, "machine_offline");
    const there = this.farThread(key, true);
    if (there) return there;
    const a = await this.far.call(m.slug, "create", { project: key });
    if (typeof a?.id !== "string") throw new HcError(`${m.name} didn't say which thread leads ${key}.`, "error");
    for (const r of this.state.state.routines ?? []) if (r.thread === to) r.thread = `${m.slug}:${a.id}`;
    this.state.state.moves![key] = { ...this.state.state.moves![key]!, to: `${m.slug}:${a.id}` };
    this.state.save();
    return { id: `${m.slug}:${a.id}`, name: `#${key} (${a.id.slice(0, 8)})`, kind: "project", project: key };
  }
  private async sendFar(to: { id: string; name: string }, kind: "note" | "ask", text: string, caller: string | undefined, ask?: string) {
    const me = this.threadRefs().find((t) => t.id === caller);
    const name = !me ? "the user" : kind === "ask" ? this.threadName(me.id) : me.kind === "general" ? "the main chat" : me.title;
    const r = await this.far!.send(to.id, { id: randomUUID(), kind, to: to.id, from: me?.id ?? "user", name, text, ...(ask ? { ask } : {}) });
    return { thread: to.id, title: to.name.replace(/ \([0-9a-f]{8}\)$/, ""), queued: !!r?.queued || !!r?.later, ...(r?.later ? { note: "It goes there as soon as one of the user's Macs is connected." } : {}) };
  }
  /** What waits here goes to the Mac the user last wrote to that thread from. */
  postMail(m: Mail) {
    const st = this.state.state;
    // (An answer is for the Mac that asked: "hub:<device>:<its thread>".)
    const back = /^hub:([^:]+):([\s\S]+)$/.exec(m.to);
    if (st.mail) st.mail = st.mail.filter((x) => !stale(x, Date.now()));
    if ((st.mail?.length ?? 0) >= MAIL_MAX) throw new HcError("Too many messages wait here already for one of the user's Macs to connect.", "refused");
    const device = back?.[1] ?? st.lastMac?.[m.from];
    st.mail = [...(st.mail ?? []), { ...m, to: back?.[2] ?? m.to, at: Date.now(), posted: Date.now(), ...(device ? { device } : {}) }];
    this.state.save();
    this.emit("mail", {});
  }
  /** A Mac takes what waits for it; it is gone from here once that Mac says it has it. */
  mailWaiting(device: string, now = Date.now()): Mail[] {
    const mine = mailFor(this.state.state.mail ?? [], device, now);
    for (const m of mine) (m.device = device), (m.at = Math.max(m.at, now - MEANT_MS / 2));
    return mine.map(({ at: _at, posted: _p, device: _d, ...m }) => m);
  }
  mailTaken(ids: readonly string[]) {
    const rest = (this.state.state.mail ?? []).filter((m) => !ids.includes(m.id));
    this.state.state.mail = rest.length ? rest : undefined;
    this.state.save();
  }
  /** The user wrote to this thread from that Mac. */
  wroteFrom(id: string, device: string | undefined) {
    if (!device || !this.isThread(id) || this.state.state.lastMac?.[id] === device) return;
    (this.state.state.lastMac ??= {})[id] = device;
    this.state.save();
  }

  /** What a thread on another computer sent to one here. `from`: that computer, as addresses here name it; `on`: its
   * name, to say. Once each, however often it comes. */
  async receiveMail(m: Mail, from: string, on?: string): Promise<void> {
    const st = this.state.state;
    if (st.mailSeen?.includes(m.id) || this.mailing.has(m.id)) return;
    this.mailing.add(m.id);
    try {
      await this.takeMail(m, from, on);
    } finally {
      this.mailing.delete(m.id);
    }
  }
  private mailing = new Set<string>();
  private async takeMail(m: Mail, from: string, on?: string): Promise<void> {
    const st = this.state.state;
    const seen = () => {
      st.mailSeen = [...(st.mailSeen ?? []), m.id].slice(-500);
      this.state.save();
    };
    const relay = async (to: string) => {
      await this.far!.send(to, { ...m, to, from: `${from}:${m.from}`, name: this.farName(m.name, on) });
      seen();
    };
    // Whoever writes from a machine goes by what this Mac knows of it, not by what it calls itself.
    if (!this.leads) {
      const t = this.far?.threads().find((x) => x.id === `${from}:${m.from}`);
      m = { ...m, name: t ? (m.kind === "ask" ? `#${t.project} (${t.id.slice(t.id.indexOf(":") + 1).slice(0, 8)})` : t.project) : m.from === "user" ? "Shepherd" : "a thread" };
    }
    // (From a leader on one machine to one on another: the Mac between them passes it on.)
    if (m.kind === "answer" && !this.leads && this.far && isFar(m.to)) return relay(m.to);
    if (m.kind === "answer") {
      const ask = st.farAsks?.find((a) => a.id === m.ask);
      const s = ask && this.sessions.get(ask.from);
      // (Not waited for any more, or whoever asked is archived.)
      // (Whose it is and to what question, this computer says: it asked.)
      if (ask && s) await this.typeIntoThread(s, m.none ? noAnswerNote(ask.id, ask.name, ask.question, snippet(m.text, 600)) : answerNote(ask.id, ask.name, ask.question, m.text));
      if (ask) this.dropFarAsk(ask);
      return seen();
    }
    checkBotText(m.text);
    let to = this.sessions.get(m.to) ?? matchThread(m.to, this.threadRefs())?.s;
    const key = projectKey(m.to);
    if (!to && !this.leads && key && !this.state.state.moves?.[key]?.to && this.knownProject(key)) to = await this.ensureProjectThread(key, m.to);
    if (!to && !this.leads && /^(?:main|inbox)$/i.test(m.to.trim())) to = this.need((await this.ensureBot()).id);
    // (Its machine is off: it waits where it is. Several have one of that name: whoever wrote it says which.)
    let many: string | undefined;
    const beyond = !to && !this.leads ? await this.wentTo(key ?? "").then((w) => w ?? this.farThread(m.to, true)).catch((e) => (e?.kind === "bad_request" ? void (many = e.message) : Promise.reject(e))) : undefined;
    if (beyond && !beyond.id.startsWith(`${from}:`)) return relay(beyond.id);
    const back = `${from}:${m.from}`;
    if (!to || !this.isThread(to.id)) {
      // (A routine's: its Mac finds it another place.)
      if (this.leads && m.from === "user") throw new HcError("That thread is gone.", "not_found");
      const why = many ?? `there is no thread “${snippet(m.to, 60)}” ${this.leads ? "on that machine" : "on the user's Mac"}.`;
      // (Whoever wrote it hears so.)
      if (m.from !== "user") await this.far?.send(back, m.kind === "ask" ? { id: randomUUID(), kind: "answer", to: back, from: "ade", name: "ADE", ask: m.ask, none: true, text: why } : { id: randomUUID(), kind: "note", to: back, from: "user", name: "ADE", text: `[ADE] Your message was not delivered: ${why}` });
      return seen();
    }
    if (m.kind === "ask") {
      const asks = (st.asks ??= []);
      if (!asks.some((a) => a.id === m.ask)) asks.push({ id: m.ask!, from: back, asker: this.farName(m.name, on), to: to.id, name: this.threadName(to.id), question: m.text, at: Date.now() });
      seen();
      const ask = asks.find((a) => a.id === m.ask)!;
      this.askChanged(ask);
      try {
        await this.typeIntoThread(to, questionNote(ask.id, ask.asker!, m.text));
      } catch (e) {
        // (followAsks says that it didn't get there.)
        this.emit("log", `question ${ask.id}: ${(e as Error).message}`);
      }
      return;
    }
    // (The user's own words, and the main chat's, come from a Mac alone: what a machine sends always says which one.)
    await this.typeIntoThread(to, this.leads && m.from === "user" ? m.text : this.leads && m.name === "the main chat" ? `[From the main chat] ${m.text}` : `[From “${this.farName(m.name, on)}”] ${m.text}`);
    seen();
  }
  /** "app on Build Box"; with its id where a note has one: "#app on Build Box (1a2b3c4d)". */
  private farName(name: string, on: string | undefined): string {
    if (!on) return name;
    const id = / \([0-9a-f]{8}\)$/.exec(name)?.[0] ?? "";
    return `${name.slice(0, name.length - id.length)} on ${on.replace(/[\]“”()\n]/g, " ").trim()}${id}`;
  }
  private dropFarAsk(ask: FarAsk) {
    const rest = (this.state.state.farAsks ?? []).filter((a) => a.id !== ask.id);
    this.state.state.farAsks = rest.length ? rest : undefined;
    this.state.save();
    this.markDirty(ask.from);
  }
  /** As readThread, wherever the thread is. */
  async readAny(query: string, n = 10, full = false) {
    const far = matchThread(query, this.threadRefs()) ? undefined : this.farThread(query, true);
    return far && this.far?.read ? { ...(await this.far.read(far.id, n, full)), id: far.id } : this.readThread(query, n, full);
  }
  /** The leaders on the user's machines, as `threads` lists them. */
  farThreads() {
    return (this.far?.threads() ?? []).map((t) => ({ id: t.id, title: t.title, kind: "project" as const, project: t.project, machine: t.on, state: t.online ? t.state : "out of reach", unread: t.unread, activity: new Date(t.activityMs).toISOString(), lastReply: t.lastText ? snippet(t.lastText, 300) : undefined }));
  }
  /** The questions this thread waits on, here and elsewhere. */
  private asking(id: string): { id: string; workers?: string[] }[] | undefined {
    const all = [...(this.state.state.asks ?? []).filter((a) => a.from === id).map((a) => ({ id: a.id, ...(a.workers ? { workers: a.workers } : {}) })), ...(this.state.state.farAsks ?? []).filter((a) => a.from === id).map((a) => ({ id: a.id }))];
    return all.length ? all : undefined;
  }

  // ---- a project's thread goes to live on its project's machine (moves.ts) -------------------------

  private moving = false;
  private moveAsked = new Map<string, number>();
  private movePlace = new Map<string, { at: number; place?: { repo: string; machine?: string } }>();
  /** On the Mac: one thread at a time, once it rests and its machine can have it. */
  async tickMoves(now = Date.now()) {
    if (this.leads || !this.hc || !this.connected || this.moving || !this.far?.machines || !this.far.call) return;
    // One whose move was over but for its archiving (the core ended there).
    for (const [key, x] of Object.entries(this.state.state.moves ?? {})) {
      const s = x.closing ? this.sessions.get(x.closing) : undefined;
      if (!x.closing || (s && !this.botIdle(s))) continue;
      if (s) await this.archive(s.id).catch((e) => this.emit("log", `#${key}: ${e.message}`));
      if (!this.sessions.has(x.closing)) delete x.closing, this.state.save();
    }
    const machines = this.far.machines();
    if (!machines.length) return;
    // One cut off as it went: whether the leader there has its workers, that machine says.
    for (const [key, x] of Object.entries(this.state.state.moves ?? {})) {
      if (!x.gave || !machines.find((m) => m.slug === x.on)?.online) continue;
      const r = (await this.far.call(x.on!, "settled", { project: key }).catch(() => undefined)) as { taken?: boolean } | undefined;
      if (typeof r?.taken !== "boolean") continue;
      const back = r.taken ? [] : x.gave;
      if (r.taken) this.gaveWorkers(x.gave);
      delete x.gave;
      delete x.on;
      this.state.save();
      // (Still this Mac's: what came of them meanwhile is told now.)
      for (const v of back.map((id) => this.farSeen.get(id))) if (v) this.followRemote(v as Parameters<typeof this.followRemote>[0], v.where);
    }
    this.moving = true;
    const why = new Map<string, string[]>();
    try {
      for (const t of this.threadRefs()) {
        const key = t.kind === "project" ? t.project : undefined;
        // (One the user brought back from the archive after it went stays.)
        if (!key || this.state.state.moves?.[key]?.to || !this.moveRests(t.s, key, now)) continue;
        const place = await this.movesTo(key, now);
        if (!place) continue;
        if ("why" in place) {
          this.noteStays(key, place.why, why, now);
          continue;
        }
        const m = machines.find((x) => x.slug === place.machine);
        if (!m?.online || now - (this.moveAsked.get(key) ?? 0) < MOVE_AGAIN_MS) continue;
        this.moveAsked.set(key, now);
        const cant = m.leaders ? ((await this.far.call(m.slug, "ready", {})) as { why?: string | null })?.why : `Shepherd on ${m.name} has to be updated first`;
        if (cant) {
          this.noteStays(key, m.leaders ? `${cant} on ${m.name}` : cant, why, now);
          continue;
        }
        try {
          await this.moveThread(t.s, key, m, place.repo, now);
        } catch (e: any) {
          // (Lost on the way: at once again, when it can be. Refused there: said, and tried later.)
          if (e?.kind === "refused") this.noteStays(key, String(e.message).replace(/\.$/, ""), why, now);
          else this.moveAsked.delete(key);
          throw e;
        }
        break;
      }
    } finally {
      this.moving = false;
      for (const [text, keys] of why) this.emit("notice", { text: `${keys.map((k) => `#${k}`).join(", ")} ${keys.length > 1 ? "stay" : "stays"} on this Mac for now: ${text}.` });
    }
  }
  /** Why it stays, said once. */
  private noteStays(key: string, text: string, say: Map<string, string[]>, now: number) {
    if (this.state.state.moves?.[key]?.why === text) return;
    (this.state.state.moves ??= {})[key] = { ...this.state.state.moves?.[key], at: now, why: text };
    this.state.save();
    say.set(text, [...(say.get(text) ?? []), key]);
  }
  /** Nothing goes on in it, or for it, and nothing did for a while. */
  private moveRests(s: Session, key: string, now: number): boolean {
    const st = this.state.state;
    // What the user hasn't read, or answered, is there for them first.
    const v = this.view(s);
    if (v.unread || v.asks) return false;
    if (!this.botIdle(s) || s.waking || s.resuming || s.tail?.behind || this.surveying.has(key) || this.waitsOnHelpers(s)) return false;
    if (now - Math.max(v.activityMs, s.lastSendMs ?? 0) < MOVE_REST_MS) return false;
    if (st.dream?.pending || st.dream?.night || st.notes?.pending || this.dreaming) return false;
    if (st.asks?.some((a) => a.from === s.id || a.to === s.id) || st.farAsks?.some((a) => a.from === s.id)) return false;
    if (Object.values(st.looks ?? {}).some((l) => l.thread === s.id && !l.done)) return false;
    const busy = (state: string | undefined) => state === "working" || state === "blocked" || state === "starting";
    if (this.moveWorkers(s, key).some((id) => busy(this.farSeen.get(id)?.state))) return false;
    return ![...this.sessions.values()].some((w) => w !== s && w.term.labels?.[L.dispatcher] === s.id && busy(this.viewState(w)));
  }
  /** Its workers on other machines. */
  private moveWorkers(s: Session, key: string): string[] {
    const st = this.state.state;
    const its = (w: { by?: string; project?: string }) => w.project === key || (!w.project && w.by === s.id);
    return [...new Set([...Object.entries(st.remoteWorkers ?? {}), ...Object.entries(st.managed ?? {})].filter(([id, w]) => id.includes(":") && its(w) && !this.isReleased(id)).map(([id]) => id))];
  }
  /** The machine its project is on; nothing when that is this Mac, or not known. */
  private async movesTo(key: string, now: number): Promise<{ repo: string; machine: string } | { why: string } | undefined> {
    const said = this.state.state.places?.[key];
    if (!said) {
      if (this.knownFolders(key).length) return undefined;
      const on = new Set(Object.entries(this.state.state.remoteWorkers ?? {}).flatMap(([id, w]) => (w.project === key && w.repo && id.includes(":") ? [id.slice(0, id.indexOf(":"))] : [])));
      if (on.size > 1) return { why: "it has been worked on on several machines. Say where it is: /explore <machine>:<folder>" };
    }
    let at = this.placeOf(key);
    if (!at) {
      const was = this.movePlace.get(key);
      if (was && now - was.at < 3_600_000) at = was.place;
      else this.movePlace.set(key, { at: now, place: (at = await this.farPlace(key).catch(() => undefined)) });
    }
    return at?.machine ? { repo: at.repo, machine: at.machine } : undefined;
  }
  private async moveThread(s: Session, key: string, m: { slug: string; name: string }, repo: string, now: number) {
    const st = this.state.state;
    this.unshelve(s);
    const title = this.view(s).title;
    const notes = this.notesOf(key);
    const rules = this.projectRules()[key] ?? { text: "" };
    const turn = s.term.turn ?? 0;
    const items = s.items.size;
    const workers = this.moveWorkers(s, key).filter((id) => id.startsWith(`${m.slug}:`));
    const said = s
      .list()
      .filter((it): it is Extract<ChatItem, { kind: "user" | "assistant" }> => (it.kind === "user" || it.kind === "assistant") && !!it.text?.trim() && !isDreamt(it) && !isQuietReply(it.text))
      .slice(-12)
      .map((it) => `${it.kind === "user" ? (/^\s*\[(?:ADE|From )/.test(ownWords(it.text)) ? "Note" : "User") : "You"}: ${snippet(ownWords(it.text), 900)}`);
    const bag: Luggage = { project: key, title, repo, notes, rules, surveyed: st.surveys?.[key]?.done, past: said.join("\n\n") || undefined, workers: workers.map((id) => id.slice(m.slug.length + 1)) };
    // Written to meanwhile, or its notes changed: it stays, and what is new goes with the next try.
    const same = () => this.sessions.get(s.id) === s && this.botIdle(s) && !s.waking && (s.term.turn ?? 0) === turn && s.items.size === items && !((s.lastSendMs ?? 0) > now) && this.notesOf(key) === notes && (this.projectRules()[key]?.text ?? "") === rules.text;
    // What it brings first: nothing is to be seen of it there yet. Then, with nothing changed here, it goes.
    await this.far!.call!(m.slug, "adopt", bag as unknown as Record<string, unknown>);
    if (!same()) return;
    // Its workers are that one's from here on, whatever comes now: their news is told once.
    (st.moves ??= {})[key] = { ...st.moves?.[key], at: now, gave: workers, on: m.slug };
    this.state.save();
    const r = await this.far!.call!(m.slug, "settle", { project: key });
    if (typeof r?.id !== "string") throw new Error(`${m.name} didn't say which thread leads ${key} there.`);
    this.gaveWorkers(workers);
    delete st.moves[key]!.gave;
    delete st.moves[key]!.on;
    this.state.save();
    // (In that very moment, the user wrote to it: the rest goes with the next try.)
    if (!same()) return;
    const to = `${m.slug}:${r.id}`;
    // What it was here stays here too, for good.
    const kept = join(dreamsDir(botDir()), "moved");
    mkdirSync(kept, { recursive: true });
    writeFileSync(join(kept, `${new Date(now).toISOString().slice(0, 19).replace(/:/g, "-")} ${key.replace(/[^\p{L}\p{N}._-]+/gu, "-")}.md`), `# ${key}, before its thread moved to ${m.name}\n\n## Notes\n\n${notes}\n\n## Instructions\n\n${rules.text}\n`, { mode: 0o600 });
    dropProjectNotes(botDir(), key, this.projectKeys());
    if (this.projectRules()[key]) this.saveRules(key, { text: "" });
    for (const x of st.routines ?? []) if (x.thread === s.id) x.thread = to;
    (st.places ??= {})[key] = { repo, machine: m.slug };
    (st.moves ??= {})[key] = { to, at: now, closing: s.id };
    // (All of it at once, and on disk, before the old one goes.)
    this.state.flush();
    this.emit("managed", this.managedState());
    this.emit("routines", {});
    this.emit("thread.moved", { from: s.id, to, project: key, on: m.name });
    this.emit("log", `#${key} lives on ${m.slug} now: ${to}`);
    await this.archive(s.id);
    delete st.moves[key]!.closing;
    this.state.save();
  }
  /** These are a leader's on their machine now. */
  private gaveWorkers(ids: readonly string[]) {
    const st = this.state.state;
    for (const id of ids) delete st.remoteWorkers?.[id], delete st.managed?.[id], delete st.botSeen?.[id];
    this.far!.forget?.([...ids]);
  }
  /** On the machine: whether what that Mac sent was taken in; if not, it isn't any more. */
  leaderTaken(project: unknown, device: string) {
    const at = `${device}:${this.rulesKey(project)}`;
    // (Being taken in this very moment: asked again.)
    if (this.settling.has(at)) return {};
    const taken = !this.state.state.arriving?.[at];
    if (!taken) delete this.state.state.arriving![at], this.state.save();
    return { taken };
  }
  /** On the machine: what a project's thread on a Mac brings, checked and kept until that Mac says to go ahead. */
  leaderArrives(p: Record<string, unknown>, device: string) {
    if (!this.leads) throw new HcError("No project's leader runs on this machine.", "refused");
    const key = this.rulesKey(p.project);
    const theirs = p.rules && typeof p.rules === "object" ? String((p.rules as { text?: unknown }).text ?? "") : "";
    if (mergeNotes(this.projectRules()[key]?.text ?? "", theirs).length > RULES_MAX) throw new HcError(`its instructions and those already on that machine are too long to put together. Shorten one`, "refused");
    (this.state.state.arriving ??= {})[`${device}:${key}`] = p;
    this.state.save();
    return { ok: true };
  }
  /** On the machine: a project's leader comes from a Mac. From a second Mac, or a second time, to the one there is:
   * what it brings is put together with what is here. */
  async adoptLeader(q: Record<string, unknown>, device: string) {
    const at = `${device}:${this.rulesKey(q.project)}`;
    this.settling.add(at);
    try {
      return await this.settleLeader(q, device);
    } finally {
      this.settling.delete(at);
    }
  }
  private settling = new Set<string>();
  private async settleLeader(q: Record<string, unknown>, device: string) {
    if (!this.leads) throw new HcError("No project's leader runs on this machine.", "refused");
    const key = this.rulesKey(q.project);
    const p = this.state.state.arriving?.[`${device}:${key}`];
    if (!p) throw new HcError(`Nothing of ${key} came from that Mac.`, "not_found");
    const str = (x: unknown, max: number) => (typeof x === "string" ? x.slice(0, max) : "");
    const st = this.state.state;
    const notes = str(p.notes, 500_000).trim();
    const now = readProjectNotes(botDir(), key, this.projectKeys());
    const both = mergeNotes(now, notes);
    const own = this.projectRules()[key] ?? { text: "" };
    const theirs = (p.rules && typeof p.rules === "object" ? p.rules : {}) as Partial<ProjectRules>;
    const text = mergeNotes(own.text, str(theirs.text, RULES_MAX));
    if (text.length > RULES_MAX) throw new HcError(`The instructions of #${key} on the two Macs are too long to put together: shorten one.`, "refused");
    const repo = str(p.repo, 4_000);
    if (repo.startsWith("/") && existsSync(repo)) {
      const at = this.repoAt(repo);
      (st.places ??= {})[key] = { repo: at };
      this.touchProject(at);
    }
    prepareBotFolder({ machine: true });
    if (notes && both !== now) {
      if (now) this.keepNotes(key);
      putProjectNotes(botDir(), key, both, this.projectKeys());
    }
    const asks = (Array.isArray(theirs.suggested) ? theirs.suggested : []).filter((x) => typeof x?.text === "string" && x.text.trim() && !own.suggested?.some((y) => y.text === x.text)).map((x) => ({ id: randomUUID(), text: x.text.slice(0, 2_000), ms: Number(x.ms) || Date.now() }));
    if (text !== own.text || asks.length) this.saveRules(key, { text, suggested: [...(own.suggested ?? []), ...asks] });
    if (Number(p.surveyed) > 0) (st.surveys ??= {})[key] ??= { at: Number(p.surveyed), tries: 1, done: Number(p.surveyed) };
    if (typeof p.past === "string" && p.past.trim()) ((st.past ??= {})[key] ??= {})[device] = p.past.slice(0, 12_000);
    const s = await this.ensureProjectThread(key, str(p.title, 80) || key);
    for (const w of Array.isArray(p.workers) ? p.workers : []) {
      const x = this.sessions.get(String(w));
      if (x && !x.term.labels?.[L.role] && x.term.labels?.[L.dispatcher] === `hub:${device}`) (st.managed ??= {})[x.id] = { since: Date.now(), project: key, title: this.view(x).title }, this.markDirty(x.id);
    }
    // (Kept until here: cut off before, the next try finds it.)
    delete this.state.state.arriving![`${device}:${key}`];
    this.state.save();
    return { id: s.id };
  }

  /** The note typed into the thread (resumed first if it ended), or queued while it works; it
   * says which thread it came from. */
  private async deliverToThread(s: Session, text: string, caller?: string) {
    const from = caller && this.sessions.get(caller) ? this.threadRefs().find((t) => t.id === caller) : undefined;
    return this.typeIntoThread(s, from ? `[From ${from.kind === "general" ? "the main chat" : `“${from.title}”`}] ${text}` : text);
  }

  private async typeIntoThread(s: Session, body: string) {
    if (s.term.state !== "live") await this.resume(s.id);
    const st = this.viewState(s);
    // (A question has its turn to itself: not while a command of the last one still runs.)
    let queued = st === "working" || st === "blocked" || st === "starting" || (isQuestion(body) && this.waitsOnHelpers(s));
    if (queued) this.queueMessage(s.id, body);
    else queued = !!((await this.send(s.id, body)) as { queued?: boolean } | undefined)?.queued;
    const t = this.threadRefs().find((x) => x.id === s.id);
    return { thread: s.id, title: t?.kind === "general" ? "Shepherd" : this.view(s).title, queued };
  }
  /** What a thread was handed, for the line its sender's chat shows. */
  private readonly handed = (text: string) => ({ passed: snippet(text, 600) });

  /** A thread as notes name it, with the id the app opens it by. */
  private threadName(id: string): string {
    const t = this.threadRefs().find((x) => x.id === id);
    return !t ? "a thread that is gone" : t.kind === "general" ? "the main chat" : `${t.kind === "project" ? `#${t.title}` : `“${t.title}”`} (${id.slice(0, 8)})`;
  }

  /** Put a question to another thread: its reply comes back to the one that asked, as a note. A thread
   * neither passes a question on nor asks again over an answer, so none go round by themselves. */
  async askThread(query: string, question: string, caller?: string) {
    const text = String(question ?? "").trim();
    if (!text) throw new Error("Say what to ask.");
    if (text.length > 4_000) throw new Error("Keep a question under 4,000 characters.");
    const me = this.threadRefs().find((t) => t.id === caller);
    if (!me) throw new HcError("Only one of Shepherd's threads can ask another.", "refused");
    const last = me.s.list().findLast((it) => it.kind === "user") as { text: string } | undefined;
    if (last && isQuestion(last.text)) throw new HcError("You are answering another thread's question: say what you know, and what you don't. A question isn't passed on.", "refused");
    if (last && isAnswer(last.text)) throw new HcError("This is the answer you asked for: tell the user what it says. Ask again only when they want to know more.", "refused");
    // The same once a worker's news is the latest: only the user's own message starts something new.
    if (last && /^\s*\[ADE\]/.test(last.text) && this.state.state.asks?.some((a) => a.to === me.id && !a.note)) throw new HcError("You still have another thread's question to answer: say what you know. A question isn't passed on.", "refused");
    let to = matchThread(query, this.threadRefs())?.s;
    const key = projectKey(query);
    if (!to && key && !this.state.state.moves?.[key]?.to && !this.farThread(query, true) && this.knownProject(key)) to = await this.ensureProjectThread(key, query);
    const far = to ? undefined : ((await this.wentTo(key ?? "")) ?? this.farThread(query));
    if (far) {
      const id = randomUUID().slice(0, 8);
      if (this.state.state.farAsks?.some((a) => a.from === me.id && a.to === far.id)) throw new HcError(`${far.name} still has a question of yours: its answer comes here by itself.`, "refused");
      // (Kept first: it may get there though word of that is lost, and then its answer comes.)
      const kept: FarAsk = { id, from: me.id, to: far.id, name: far.name, question: text, at: Date.now() };
      this.state.state.farAsks = [...(this.state.state.farAsks ?? []), kept];
      this.state.save();
      this.markDirty(me.id);
      const r = await this.sendFar(far, "ask", text, me.id, id).catch((e): Awaited<ReturnType<typeof this.sendFar>> => {
        if (e?.kind === "timeout" || e?.cut) return { thread: far.id, title: far.name.replace(/ \([0-9a-f]{8}\)$/, ""), queued: true, note: "Its machine didn't say that it got there. If it did, the answer comes here by itself; don't ask again now." };
        this.dropFarAsk(kept);
        throw e;
      });
      return { asked: id, question: snippet(text, 500), ...r, note: r.note ?? (r.queued ? "It is busy and answers after that. The answer comes here by itself." : "The answer comes here by itself.") };
    }
    if (!to) throw new HcError(`No thread “${query}”. \`ade threads\` lists them.`, "not_found");
    if (to.id === me.id) throw new Error("That is this thread.");
    const asks = (this.state.state.asks ??= []);
    if (asks.some((a) => a.from === me.id && a.to === to.id && !a.note)) throw new HcError(`${this.threadName(to.id)} still has a question of yours: its answer comes here by itself.`, "refused");
    const ask: Ask = { id: randomUUID().slice(0, 8), from: me.id, to: to.id, name: this.threadName(to.id), question: text, at: Date.now() };
    asks.push(ask);
    this.askChanged(ask);
    try {
      const r = await this.typeIntoThread(to, questionNote(ask.id, this.threadName(me.id), text));
      return { asked: ask.id, question: snippet(text, 500), ...r, title: ask.name!.replace(/ \([0-9a-f]{8}\)$/, ""), note: r.queued ? "It is busy and answers after that. The answer comes here by itself." : "The answer comes here by itself." };
    } catch (e) {
      this.dropAsk(ask);
      throw e;
    }
  }

  private askChanged(ask: Ask) {
    this.state.save();
    this.markDirty(ask.from);
    this.markDirty(ask.to);
  }
  private dropAsk(ask: Ask) {
    const rest = (this.state.state.asks ?? []).filter((a) => a.id !== ask.id);
    this.state.state.asks = rest.length ? rest : undefined;
    this.askFound.delete(ask.id);
    this.returnAt.delete(ask.id);
    this.askChanged(ask);
  }

  /** The user doesn't want to wait for an answer any more: nothing comes back. The thread that asked hears
   * of it with the user's next message (see withInboxFeed). */
  stopAsk(id: string) {
    const ask = this.state.state.asks?.find((a) => a.id === id);
    const far = this.state.state.farAsks?.find((a) => a.id === id);
    if (far) {
      this.state.state.stoppedAsks = [...(this.state.state.stoppedAsks ?? []), { id, from: far.from, name: far.name.replace(/ \([0-9a-f]{8}\)$/, ""), question: snippet(far.question, 240) }].slice(-100);
      this.dropFarAsk(far);
      return { stopped: true };
    }
    if (!ask) return { stopped: false };
    const q = this.state.state.queue ?? {};
    for (const [at, is] of [[ask.to, (x: string) => questionId(x) === id], [ask.from, (x: string) => bringsAnswer(x, id)]] as const)
      for (const m of q[at]?.filter((m) => is(m.text)) ?? []) this.unqueue(at, m.key);
    this.state.state.stoppedAsks = [...(this.state.state.stoppedAsks ?? []), { id, from: ask.from, name: (ask.name ?? "").replace(/ \([0-9a-f]{8}\)$/, ""), question: snippet(ask.question, 240) }].slice(-100);
    this.dropAsk(ask);
    return { stopped: true };
  }

  /** A worker a thread has just started: for the question it is answering, if it is. Not one the user asked
   * for there meanwhile, once the question has workers of its own. */
  noteAskWorker(thread: string | undefined, worker: string) {
    const s = thread ? this.sessions.get(thread) : undefined;
    const open = this.state.state.asks?.filter((a) => a.to === s?.id && !a.note) ?? [];
    if (!s || !open.length) return;
    const items = s.list();
    const last = items.findLast((it) => it.kind === "user") as { text: string } | undefined;
    const theirs = !!last && !/^\s*\[ADE\]/.test(last.text);
    const at = (a: Ask) => items.findLastIndex((it) => it.kind === "user" && questionId(it.text) === a.id);
    const news = newsFrom(last?.text ?? "");
    const hears = (a: Ask) => !!news && !!a.workers?.some((w) => sameWorker(w, news));
    const ask = open
      .filter((a) => at(a) >= 0 && !(theirs && a.workers?.length) && replyTo(a.id, items, false, isDecisionRequest, a.workers).state === "waiting")
      // The one whose worker's news it is at, else the latest put.
      .sort((a, b) => Number(hears(b)) - Number(hears(a)) || at(b) - at(a))[0];
    if (!ask) return;
    if (theirs) ask.mixed = true;
    ask.workers = [...(ask.workers ?? []), worker];
    this.askChanged(ask);
  }

  /** Its turn is over, and no command of it goes on. */
  private atRest(s: Session): boolean {
    const st = this.viewState(s);
    return s.term.state !== "live" || ((st === "idle" || st === "done" || st === "error") && !s.prompt && !this.waitsOnHelpers(s));
  }

  /** Before a turn that is no news for the user: a reply to them they haven't seen stays marked. */
  private keepUnread(s: Session, text: string) {
    if (s.term.labels?.[L.role] !== "bot" || (s.term.turn ?? 0) <= (this.state.state.seenTurn[s.id] ?? 0) || this.answersAsk(s)) return;
    // What said there is nothing to report is no reply to read. (The same one again: its transcript is behind,
    // and the turn since was another.)
    // (As its last turn left it: a dream being sent now isn't that.)
    const { hush, item } = this.hushed(s, Date.now(), true);
    if (hush === "quiet" && item !== s.quietItem) {
      s.quietItem = item;
      this.state.state.seenTurn[s.id] = s.term.turn ?? 0;
      return;
    }
    if (isQuestion(text) || routineOf(text) || isDreamText(text) || this.awaited(s.id, newsFrom(text))) this.markUnread(s.id);
  }
  private awaited(thread: string, worker: string | undefined): boolean {
    return !!worker && !!this.state.state.asks?.some((a) => a.to === thread && a.workers?.some((x) => sameWorker(x, worker)));
  }

  /** The thread's latest turn is for another thread's question (put to it, or news of a worker it gave one
   * to): no news for the user, who asked elsewhere. */
  private answersAsk(s: Session): boolean {
    const last = s.lastUser(400) as { text?: string } | undefined;
    if (!last?.text) return false;
    if (isQuestion(last.text)) return true;
    return this.awaited(s.id, newsFrom(last.text));
  }

  /** Whether a thread's latest turn is a routine's with nothing to tell the user, a dream (which never has),
   * or a reminder's, which always has (see AgentView.hush). */
  private hushed(s: Session, now = Date.now(), asRead = false): { hush?: "quiet" | "wait"; reminding?: true; dreams?: true; item?: string } {
    if (s.term.labels?.[L.role] !== "bot") return {};
    let said: string | undefined;
    let item: string | undefined;
    let after = false;
    const pending = this.state.state.dream?.pending;
    const sent = !asRead && pending?.id === s.id ? pending : undefined;
    for (let i = s.order.length - 1, n = 0; i >= 0 && n < 400; i--, n++) {
      const it = s.items.get(s.order[i]!);
      if (it?.kind === "assistant" && it.text?.trim() && said === undefined) (said = it.text), (item = it.id);
      // (A turn since the dream, begun without a message, is one like any other.)
      if (it && it.kind !== "user" && it.kind !== "system" && !it.dream) after = true;
      if (it?.kind !== "user") continue;
      if (isDreamt(it)) return after ? {} : { hush: "quiet", dreams: true, item: item ?? it.id };
      // Sent a dream whose message isn't read yet (its CLI is at work a moment before): dreaming already.
      if (sent && !(Date.parse(it.ts ?? "") > sent.at)) return { hush: "quiet", dreams: true, item };
      // It has someone look: the news is what they find, not that they are at it.
      if (!asRead && Object.values(this.state.state.looks ?? {}).some((l) => l.thread === s.id && !l.done && !l.survey && l.at >= Date.parse(it.ts ?? "") - 1_000)) return { hush: "wait" };
      const r = routineOf(it.text);
      if (!r) return {};
      if (r.once) return { reminding: true };
      if (isQuietReply(said)) return { hush: "quiet", item };
      // A turn may end before its last words are read; one with none at all is news of its own.
      const still = now - Math.max(s.term.status_ms ?? 0, s.lastTranscriptMs);
      return this.viewState(s) === "working" || still < (said === undefined ? 10_000 : 3_000) ? { hush: "wait" } : {};
    }
    return sent ? { hush: "quiet", dreams: true } : {};
  }
  private hushWas = new Map<string, string>();
  /** The bot's threads as time settles them: a routine's turn becomes news, or is over and read. */
  private followHush(now = Date.now()) {
    for (const s of this.botSessions()) {
      const { hush, item } = this.hushed(s, now);
      const turn = s.term.turn ?? 0;
      const st = this.viewState(s);
      if (hush === "quiet" && item !== s.quietItem && turn > (this.state.state.seenTurn[s.id] ?? 0) && st !== "working" && st !== "starting" && now - Math.max(s.term.status_ms ?? 0, s.lastTranscriptMs) >= 3_000) {
        s.quietItem = item;
        this.state.state.seenTurn[s.id] = turn;
        this.state.save();
      }
      const is = `${hush ?? ""}`;
      if ((this.hushWas.get(s.id) ?? "") !== is) this.markDirty(s.id);
      this.hushWas.set(s.id, is);
    }
  }

  /** Answers on their way back, and when to try one again that didn't get there. */
  private returning = new Set<string>();
  private returnAt = new Map<string, number>();
  /** What the last look at a question found, and since when it is so. */
  private askFound = new Map<string, { what: string; since: number }>();

  /** Look for the replies to the questions between threads, and take each back once. */
  private followAsks(now = Date.now()) {
    // No word from the other computer in more than a day: said here, so it isn't waited for in vain.
    for (const a of [...(this.state.state.farAsks ?? [])]) {
      if (now - a.at < ASK_MAX_MS + 3_600_000) continue;
      this.dropFarAsk(a);
      const s = this.sessions.get(a.from);
      if (s) void this.typeIntoThread(s, noAnswerNote(a.id, a.name, a.question, "nothing came back in a day.")).catch((e) => this.emit("log", `question ${a.id}: ${e.message}`));
    }
    for (const ask of [...(this.state.state.asks ?? [])]) {
      if (this.returning.has(ask.id) || (this.returnAt.get(ask.id) ?? 0) > now) continue;
      const from = this.sessions.get(ask.from);
      // Whoever asked is archived: nobody to tell. (One on another computer is there or not: that one knows.)
      const far = isFar(ask.from) && !!this.far;
      if (!from && !far) {
        this.dropAsk(ask);
        continue;
      }
      if (!ask.note) {
        const r = this.askResult(ask, now);
        if (!r) continue;
        if ("revive" in r) {
          ask.revived = true;
          this.returning.add(ask.id);
          this.resume(ask.to)
            .catch((e) => this.emit("log", `question ${ask.id}: ${(e as Error)?.message ?? e}`))
            .finally(() => (this.returning.delete(ask.id), this.state.save()));
          continue;
        }
        if ("again" in r) {
          ask.again = now;
          // It says what it found out so far itself.
          ask.workers = ask.mixed = undefined;
          this.typeAsk(ask, this.sessions.get(ask.to)!, questionNote(ask.id, ask.asker ?? this.threadName(ask.from), ask.question), () => {}, () => (ask.again = undefined));
          continue;
        }
        const s = this.sessions.get(ask.to);
        const name = s ? this.threadName(ask.to) : (ask.name ?? this.threadName(ask.to));
        ask.body = "why" in r ? r.why : r.text;
        ask.none = "why" in r ? true : undefined;
        ask.note = "why" in r ? noAnswerNote(ask.id, name, ask.question, r.why) : answerNote(ask.id, name, ask.question, r.text);
        ask.item = "item" in r ? r.item : undefined;
        // Its turn was for the one that asked: read, unless the user wrote there since.
        if (s && this.answersAsk(s)) this.state.state.seenTurn[s.id] = s.term.turn ?? 0;
        this.askChanged(ask);
      }
      if (!from) {
        this.returning.add(ask.id);
        this.far!.send(ask.from, { id: `${ask.id}-answer`, kind: "answer", to: ask.from, from: ask.to, name: ask.name ?? "a thread", ask: ask.id, text: ask.body || "It said nothing.", ...(ask.none ? { none: true as const } : {}) })
          .then(
            () => {
              if (ask.item && this.sessions.has(ask.to)) this.markDecision(`${ask.to}:${ask.item}`, true);
              this.dropAsk(ask);
            },
            (e) => {
              // (Its machine isn't this Mac's any more, or it waited for long enough: nobody to tell.)
              if (e?.kind === "not_found" || e?.kind === "unknown_machine" || now - ask.at > 3 * ASK_MAX_MS) this.dropAsk(ask);
              else this.returnAt.set(ask.id, Date.now() + 15_000);
              this.emit("log", `question ${ask.id}: ${(e as Error)?.message ?? e}`);
            },
          )
          .finally(() => this.returning.delete(ask.id));
        continue;
      }
      // In the asker's chat, or on its way there: also when the core ended right after it was typed.
      if (from.tail?.unread) continue;
      this.unshelve(from);
      if (from.list().some((it) => it.kind === "user" && bringsAnswer(it.text, ask.id))) {
        // It asks the user to decide: that is put where they asked, not in both.
        if (ask.item && this.sessions.has(ask.to)) this.markDecision(`${ask.to}:${ask.item}`, true);
        this.dropAsk(ask);
        continue;
      }
      if (this.state.state.queue?.[ask.from]?.some((m) => bringsAnswer(m.text, ask.id)) || from.pendingPrompt) continue;
      if (ask.sent) {
        // Taken off its queue by the user: a choice in it still waits in the thread that has it.
        if (now - ask.sent > ASK_HOLD_MS.missing && !this.isBusy(from)) this.dropAsk(ask);
        continue;
      }
      this.typeAsk(ask, from, ask.note, () => (ask.sent = now));
    }
  }
  private typeAsk(ask: Ask, to: Session, note: string, done: () => void, failed?: () => void) {
    this.returning.add(ask.id);
    this.typeIntoThread(to, note)
      .then(done, (e) => {
        failed?.();
        this.returnAt.set(ask.id, Date.now() + 15_000);
        this.emit("log", `question ${ask.id} to ${to.id}: ${(e as Error)?.message ?? e}`);
      })
      .finally(() => {
        this.returning.delete(ask.id);
        this.state.save();
      });
  }

  /** A worker whose news can still come: there, and Shepherd's. */
  private canReport(worker: string): boolean {
    const st = this.state.state;
    const known = worker.includes(":") ? [...Object.keys(st.remoteWorkers ?? {}), ...Object.keys(st.managed ?? {})] : [...this.sessions.keys()];
    return known.some((id) => sameWorker(id, worker) && !this.isReleased(id));
  }

  /** What there is to take back by now: a reply, or why there is none. `again`: it is to be asked once more. */
  private askResult(ask: Ask, now: number): { text: string; item?: string } | { why: string } | { again: true } | { revive: true } | undefined {
    const s = this.sessions.get(ask.to);
    if (!s) return { why: "it was archived before it answered." };
    const old = now - ask.at > ASK_MAX_MS;
    if (this.state.state.queue?.[ask.to]?.some((m) => questionId(m.text) === ask.id)) return old ? { why: "it was busy for a whole day." } : undefined;
    // Its transcript is still being read (a core just started).
    if (s.tail?.behind || s.tail?.unread) return undefined;
    this.unshelve(s);
    const st = this.viewState(s);
    const live = s.term.state === "live";
    const resting = this.atRest(s);
    const items = s.list();
    const r = replyTo(ask.id, items, resting, isDecisionRequest, ask.workers);
    if (r.state !== "missing" && !ask.seen) {
      ask.seen = true;
      this.state.save();
    }
    const workers = r.state === "waiting" && r.workers.length ? r.workers : undefined;
    // (Those it only wrote to again are found here.)
    const more = workers?.filter((w) => !ask.workers?.some((x) => sameWorker(x, w)));
    if (more?.length) {
      ask.workers = [...(ask.workers ?? []), ...more];
      this.askChanged(ask);
    }
    const given = (x: { text: string; item: string }) => ({ text: x.text, item: isDecisionRequest(x.text) ? x.item : undefined });
    const gone = resting && !!workers && !workers.some((w) => this.canReport(w));
    const what = r.state === "answered" ? `${r.item}:${r.text.length}` : gone ? "gone" : `${r.state}:${resting}:${live}`;
    if (this.askFound.get(ask.id)?.what !== what) this.askFound.set(ask.id, { what, since: now });
    const held = (ms: number) => now - this.askFound.get(ask.id)!.since >= ms;
    if (r.state === "answered") return !held(ASK_HOLD_MS.answered) ? undefined : !ask.mixed ? given(r) : ask.again ? { why: "other work came first, twice." } : { again: true };
    if (old) return { why: "it hasn't answered in a day." };
    if (gone && held(ASK_HOLD_MS.gone)) return r.state === "waiting" && r.soFar ? given(r.soFar) : { why: "the worker it gave this to was archived or taken over before it reported." };
    // Ended while they work: their news couldn't be told to it.
    if (workers && !live && held(ASK_HOLD_MS.gone)) return !ask.revived ? { revive: true } : r.state === "waiting" && r.soFar ? given(r.soFar) : { why: "it ended before its worker reported." };
    if (r.state === "stopped" && held(ASK_HOLD_MS.stopped)) return { why: "it was stopped before it had answered." };
    if (r.state === "skipped" && resting && held(ASK_HOLD_MS.skipped)) {
      if (!ask.again) return { again: true };
      // Put again, and not in its chat yet.
      if (items.filter((it) => it.kind === "user" && questionId(it.text) === ask.id).length < 2 && now - ask.again < ASK_HOLD_MS.missing) return undefined;
      return { why: "other messages came first, twice." };
    }
    if (r.state === "silent" && held(ASK_HOLD_MS.silent)) return r.said ? given(r.said) : { why: st === "error" ? "it stopped with an error." : live || this.state.state.asleep?.includes(s.id) ? "it said nothing." : "it ended before it had answered." };
    // Taken off its queue, or its CLI ended with it.
    if (r.state === "missing" && held(ASK_HOLD_MS.missing) && st !== "starting" && st !== "working" && !s.pendingPrompt) return { why: ask.seen ? "its conversation was cleared." : "the question didn't reach it." };
    return undefined;
  }

  /** The project key a dispatch into `repo` belongs to: its project thread is made if needed. A
   * repo whose name says nothing (tmp, a workspace folder) stays with the dispatching thread. */
  async dispatchThread(repo: string): Promise<string | undefined> {
    // A folder of work with no project is the main chat's (or the thread's that started it).
    if (this.isScratch(repo)) return undefined;
    const at = this.repoAt(repo);
    const key = this.keyAt(at);
    if (!key) return undefined;
    // Known first: getting to know it starts with the thread.
    if (!this.knownFolders(key).length && existsSync(at)) this.touchProject(at);
    await this.ensureProjectThread(key, basename(at)).catch((e) => this.emit("log", `project thread ${key}: ${e.message}`));
    return key;
  }

  /** The project a project's folder is: the thread's it was said to be with /explore, else by its name. */
  private keyAt(repo: string, machine?: string): string | undefined {
    const said = Object.entries(this.state.state.places ?? {}).find(([, p]) => p.repo === repo && p.machine === machine)?.[0];
    return said && this.threadRefs().some((t) => t.kind === "project" && t.project === said) ? said : (projectKey(repo) ?? undefined);
  }

  /** The project folder a folder is in: a worktree's repo, or the repository around it here; else
   * itself. `trees`: another machine's worktrees, for a folder there. */
  repoAt(path: string, trees?: readonly { path: string; repo: string }[]): string {
    const p = (trees ? path : path.replace(/^~(?=\/|$)/, homedir())).replace(/(?<=.)[\\/]+$/, "");
    // Another machine's home isn't known here: "~/x" is compared with what lies in a home folder there.
    const home = trees && p.startsWith("~/");
    const place = (x: string) => (home ? x.replace(/^(?:\/root|\/(?:home|Users)\/[^/]+)(?=\/)/, "~") : x);
    const around = (dirs: string[]) => dirs.filter((d) => p === place(d) || p.startsWith(`${place(d)}/`)).sort((a, b) => b.length - a.length)[0];
    const known = trees ?? this.state.state.worktrees ?? [];
    const wt = around(known.map((w) => w.path));
    if (wt) return known.find((w) => w.path === wt)!.repo;
    if (trees) {
      const repo = around(known.map((w) => w.repo));
      return repo && projectKey(repo) ? repo : p;
    }
    if (!p.startsWith("/")) return p;
    for (let d = p; d !== dirname(d) && d !== homedir(); d = dirname(d))
      // (One whose name says nothing, a workspace folder kept in git, isn't the project.)
      if (existsSync(join(d, ".git"))) return projectKey(d) ? d : p;
    return p;
  }

  // ---- project instructions (see withRules): the user's, added to every task Shepherd dispatches there

  /** Every project's instructions, by its thread's key. */
  projectRules(): Record<string, ProjectRules> {
    return this.state.state.projectRules ?? {};
  }
  private rulesKey(project: unknown): string {
    const key = projectKey(String(project ?? ""));
    if (!key) throw new Error(`“${project}” isn't a project's name.`);
    return key;
  }
  private saveRules(key: string, r: ProjectRules) {
    const { [key]: _, ...rest } = this.projectRules();
    const suggested = r.suggested?.length ? r.suggested : undefined;
    this.state.state.projectRules = r.text.trim() || suggested ? { ...rest, [key]: { text: r.text, ...(suggested ? { suggested } : {}) } } : rest;
    this.state.save();
    this.emit("projectRules", { rules: this.projectRules() });
    return this.projectRules();
  }
  /** The user's change of a project's instructions. */
  setProjectRules(project: unknown, text: unknown) {
    const key = this.rulesKey(project);
    // As typed: a line just ended stays ended while the user goes on (withRules trims what is sent).
    const t = String(text ?? "");
    if (t.length > RULES_MAX) throw new Error(`Instructions go with every task: keep them under ${RULES_MAX.toLocaleString("en-US")} characters (these are ${t.length.toLocaleString("en-US")}).`);
    return this.saveRules(key, { ...this.projectRules()[key], text: t });
  }
  /** Shepherd's suggestion: the user adds or dismisses it. */
  suggestRule(project: unknown, text: unknown) {
    const key = this.rulesKey(project);
    const t = String(text ?? "").trim();
    if (!t) throw new Error("Say what rule to suggest.");
    if (t.length > 500) throw new Error("Suggest one short rule (up to 500 characters).");
    const now = this.projectRules()[key] ?? { text: "" };
    const has = now.text.includes(t) || now.suggested?.some((x) => x.text === t);
    // Never one pushed out by another: a rule the notes no longer have would be lost.
    if (!has && (now.suggested?.length ?? 0) >= RULES_WAITING) throw new Error(`${RULES_WAITING} suggestions wait for the user in ${key} already: keep this one in the project's notes.`);
    if (!has) this.saveRules(key, { ...now, suggested: [...(now.suggested ?? []), { id: randomUUID(), text: t, ms: Date.now() }] });
    return { project: key, suggested: !has, note: has ? "It is there already." : "The user adds it to the project's Instructions, keeps it as a note, or dismisses it." };
  }
  /** The user's answer to a suggestion: added as the last line, kept in the project's notes (for
   * Shepherd to pass on where it applies), or gone. */
  answerRule(project: unknown, id: string, add: boolean, note = false) {
    const key = this.rulesKey(project);
    const now = this.projectRules()[key];
    const s = now?.suggested?.find((x) => x.id === id);
    if (!now || !s) return this.projectRules();
    const text = add ? [now.text.trimEnd(), s.text].filter(Boolean).join("\n") : now.text;
    if (text.length > RULES_MAX) throw new Error("The instructions are full: shorten them first.");
    // Written first: if that fails, the suggestion is still there.
    if (note && !add) {
      const others = this.projectKeys();
      addProjectNote(botDir(), key, s.text, others);
      // The copy a dream or the move under way may put back has it too.
      const dream = this.dreamState().pending;
      for (const copy of [dream && beforeDir(botDir()), this.state.state.notes?.pending && tryNotesDir(botDir())]) if (copy && existsSync(copy)) addProjectNote(copy, key, s.text, others);
    }
    return this.saveRules(key, { text, suggested: now.suggested!.filter((x) => x.id !== id) });
  }
  /** A project's own notes, as its thread keeps them. */
  projectNotes(project: unknown) {
    const key = this.rulesKey(project);
    return { project: key, text: readProjectNotes(botDir(), key, this.projectKeys()) };
  }
  /** The projects with a thread or instructions. */
  private projectKeys(): string[] {
    return [...new Set([...this.threadRefs().flatMap((t) => (t.kind === "project" && t.project ? [t.project] : [])), ...Object.keys(this.projectRules())])];
  }
  /** What the bot reads of a project's. */
  readRules(project: unknown) {
    const key = this.rulesKey(project);
    const r = this.projectRules()[key];
    return { project: key, instructions: r?.text || null, waiting: r?.suggested?.map((x) => x.text) };
  }
  /** The bot's dispatch, on any machine, with the instructions of the project `repo` is in
   * (`trees`: that machine's worktrees, when it isn't this one). */
  withProjectRules(p: Record<string, unknown>, trees?: readonly { path: string; repo: string }[]): Record<string, unknown> {
    if (p.scratch === true) return p;
    // (One that looks is its thread's, whatever its folder is called.)
    const machine = typeof p.machine === "string" && p.machine !== "local" ? p.machine : undefined;
    const key = p.read && typeof p.project === "string" ? p.project : this.keyAt(this.repoAt(String(p.repo ?? ""), machine ? (trees ?? []) : undefined), machine);
    // (What was agreed goes with it each time: a worker sees nothing of the notes, and would assume.)
    const text = key ? rulesWith(this.projectRules()[key]?.text, agreedIn(this.notesOf(key))) : undefined;
    return key && text ? { ...p, task: withRules(String(p.task ?? ""), key, text) } : p;
  }

  /** A worker dispatched on another machine: which thread dispatched it and its project, so its
   * news is routed as a local worker's is. */
  recordRemoteWorker(id: string, caller: string | undefined, repo: string, task?: string, project?: string) {
    const by = this.agentOfTerminal(caller);
    const key = project ?? this.keyAt(repo, id.includes(":") ? id.slice(0, id.indexOf(":")) : undefined);
    const map = (this.state.state.remoteWorkers ??= {});
    delete map[id];
    this.noteAskWorker(by, id);
    map[id] = { by, project: key, ...(repo.startsWith("/") || repo.startsWith("~/") ? { repo } : {}), ...(task ? { task: snippet(stripInboxFeed(task), 240) } : {}) };
    // The latest 200 are kept, as the hub keeps its list of the bot's workers.
    const ids = Object.keys(map);
    for (const old of ids.slice(0, Math.max(0, ids.length - 200))) delete map[old];
    this.state.save();
    // (Where its leader lives on that machine, none is made here: the thread that sent the worker hears of it.)
    const there = id.includes(":") && this.far?.machines?.().find((m) => id.startsWith(`${m.slug}:`))?.leaders;
    if (key && !there) void this.ensureProjectThread(key, repo).catch((e) => this.emit("log", `project thread ${key}: ${e.message}`));
  }

  // ---- what a thread has looked into (looks.ts) ----------------------------------------------

  /** A call as the threads' own `ade` makes it, to whichever machine it is for (set once the hub is there). */
  hubCall?: (m: string, p: Record<string, unknown>) => Promise<any>;
  private openLook(id: string): Look | undefined {
    const l = this.state.state.looks?.[id];
    return l && !l.done ? l : undefined;
  }
  private lookView(id: string): AgentView["look"] {
    const l = this.state.state.looks?.[id];
    return l ? { question: snippet(l.question, 400), ...(l.done ? { done: true as const } : {}), ...(l.survey ? { survey: true as const } : {}) } : undefined;
  }
  /** What a look brings goes to the thread that asked. */
  private lookTarget(id: string, threads: (ThreadRef & { s: Session })[]) {
    const l = this.openLook(id);
    const t = l && threads.find((x) => x.id === l.thread);
    return t && { s: t.s, listening: t.listening };
  }
  private notesOf(key: string): string {
    try {
      return readProjectNotes(botDir(), key, this.projectKeys());
    } catch {
      return "";
    }
  }
  /** Where a project's code is: on this Mac, else where its latest worker ran. */
  private placeOf(key: string): { repo: string; machine?: string } | undefined {
    const said = this.state.state.places?.[key];
    // (A folder here that is gone since is looked for again.)
    if (said && (said.machine || existsSync(said.repo))) return said;
    const here = this.knownFolders(key)[0];
    if (here) return { repo: here };
    const far = Object.entries(this.state.state.remoteWorkers ?? {}).findLast(([id, w]) => w.project === key && w.repo && id.includes(":"));
    return far && { repo: far[1].repo!, machine: far[0].slice(0, far[0].indexOf(":")) };
  }
  /** The same, asked of the machines that are there: a project no worker of this Shepherd's has been in yet. */
  private async farPlace(key: string): Promise<{ repo: string; machine: string } | undefined> {
    const machines = ((await this.hubCall?.("machines.list", {})) as { slug: string; state: string }[] | undefined) ?? [];
    const found = await Promise.all(
      machines
        .filter((m) => m.slug !== "local" && m.state === "online")
        .map(async (m) => {
          const list = ((await this.hubCall!("projects.list", { machine: m.slug }).catch(() => [])) as { path?: string }[]) ?? [];
          return (Array.isArray(list) ? list : []).flatMap((p) => (p?.path && projectKey(p.path) === key ? [{ repo: p.path, machine: m.slug }] : []));
        }),
    );
    const all = found.flat();
    // (Which one is meant, only the user knows.)
    if (all.length > 1) throw new HcError(`There are several folders called ${key}: ${all.slice(0, 5).map((p) => `${p.machine}:${p.repo}`).join(", ")}. Say which: /explore <machine>:<folder>.`, "bad_request");
    return all[0];
  }
  /** Is this Shepherd's own `/explore`, to a project's thread? */
  exploring(id: string, text: string) {
    const m = EXPLORE.exec(text);
    return m && this.threadProject(this.sessions.get(id)?.term.labels) ? m : null;
  }
  /** `/explore`, typed to a project's thread at any time: it gets to know the project anew. `at`: "<folder>" or
   * "<machine>:<folder>", where it isn't known. */
  async explore(id: string, at = "") {
    const s = this.need(id);
    if (!this.threadProject(s.term.labels)) throw new HcError("/explore is for a project's thread: it gets to know that project.", "bad_request");
    const m = /^(?:([a-z0-9][a-z0-9-]*):)?([~/].*)$/.exec(at.trim());
    if (at.trim() && !m) throw new HcError("Say the folder's whole path: /explore /path/to/project, or /explore <machine>:/path on another machine.", "bad_request");
    const machine = m?.[1] && m[1] !== "local" ? m[1] : undefined;
    if (m && !machine && !existsSync(m[2]!.replace(/^~(?=\/|$)/, homedir()))) throw new HcError(`There is no folder ${m[2]} on this Mac.`, "bad_request");
    // (Said once, it is where this thread's project is from now on, whatever the folder is called.)
    const key = this.threadProject(s.term.labels)!;
    const placed = this.state.state.places?.[key];
    // (Said anew where it is: it may go there again.)
    if (m && this.state.state.moves?.[key]) this.state.state.moves[key]!.gave ? (this.state.state.moves[key]!.to = undefined) : delete this.state.state.moves[key];
    if (m) (this.state.state.places ??= {})[key] = { repo: this.repoAt(m[2]!, machine ? [] : undefined), ...(machine ? { machine } : {}) };
    const r = await this.survey(s, { again: true, ...(m ? { at: { repo: this.repoAt(m[2]!, machine ? [] : undefined), ...(machine ? { machine } : {}) } } : {}) }).then((r) => {
      if (!r) throw new HcError("It is starting already, or Shepherd is. Try again in a moment.", "refused");
      return r;
    }).catch((e) => {
      if (m) placed ? (this.state.state.places![key] = placed) : delete this.state.state.places![key];
      throw e;
    });
    this.state.save();
    return { started: true, explores: r.survey };
  }
  private async startLook(s: Session, key: string, at: { repo: string; machine?: string }, question: string, task: string, survey = false): Promise<{ id: string; title: string }> {
    if (!this.hubCall) throw new Error("Shepherd is still starting. Try again in a moment.");
    const title = survey ? `Getting to know ${key}` : lookTitle(question);
    const r = await this.hubCall("cli.dispatch", { repo: at.repo, ...(at.machine ? { machine: at.machine } : {}), task, title, profile: survey ? "standard" : "quick", read: survey ? "survey" : "look", project: key, caller: s.term.address });
    if (at.machine && r.read !== true) {
      await this.hubCall("cli.archive", { id: r.id }).catch(() => {});
      throw new HcError(`Shepherd on ${at.machine} is too old to have a worker only look there: update it, or start one with \`ade dispatch --machine ${at.machine}\` whose task says to change nothing.`, "remote_unsupported");
    }
    (this.state.state.looks ??= {})[r.id] = { thread: s.id, project: key, question, at: Date.now(), repo: at.repo, ...(at.machine ? { machine: at.machine } : {}), ...(survey ? { survey: true as const } : {}) };
    this.state.save();
    this.markDirty(r.id);
    this.markDirty(s.id);
    return { id: r.id, title: r.title ?? title };
  }

  /** `ade look`: a worker finds it out. With `after`, the one that looked before, while it still has what it read;
   * later a new one, with what was found then. */
  async look(p: { question?: unknown; after?: unknown; repo?: unknown; machine?: unknown; survey?: unknown; caller?: string }) {
    const me = p.caller ? this.threadRefs().find((t) => t.id === p.caller) : undefined;
    if (!me) throw new HcError("Only Shepherd's threads have something looked into; you can look yourself.", "refused");
    const machine = typeof p.machine === "string" && p.machine !== "local" ? p.machine : undefined;
    const repo = typeof p.repo === "string" && p.repo.trim() ? p.repo.trim() : undefined;
    const key = this.threadProject(me.s.term.labels) ?? (repo ? (projectKey(this.repoAt(repo, machine ? [] : undefined)) ?? undefined) : undefined);
    if (!key) throw new HcError("Which project? Say --repo <path>, or ask its thread: `ade thread ask <project> \"<question>\"`.", "bad_request");
    const at = repo ? { repo: this.repoAt(repo, machine ? [] : undefined), machine } : (this.placeOf(key) ?? (await this.farPlace(key)));
    if (p.survey) return this.survey(me.s, { again: true, at });
    if (!at) throw new HcError(`Where is ${key}'s code? Say --repo <path> (and --machine <slug>); \`ade projects\` lists what is known.`, "bad_request");
    const question = cleanQuestion(p.question);
    checkBotText(question);
    const looks = (this.state.state.looks ??= {});
    const was = p.after === undefined ? undefined : Object.keys(looks).find((id) => id === p.after || id.startsWith(String(p.after)) || (id.includes(":") && id.slice(id.indexOf(":") + 1).startsWith(String(p.after))));
    if (p.after !== undefined && !was) throw new HcError(`No worker “${p.after}” looked into anything here: ask without --after.`, "not_found");
    const before = was ? looks[was]! : undefined;
    const said = "The user sees its answer here by itself, as it is: say in a few words at most what is being looked into, and end your turn.";
    if (was && before?.done && Date.now() - before.done < WARM_MS && !this.isReleased(was) && this.hubCall) {
      // (Recorded first: it may be done before the call is.)
      looks[was] = { ...before, thread: me.id, question, at: Date.now(), done: undefined, survey: undefined, rested: undefined, worked: undefined };
      // (Not looked for before it is sent.)
      this.telling.add(was);
      try {
        await this.hubCall("cli.message", { id: was, text: lookMore(question) });
        this.noteAskWorker(me.id, was);
        this.state.save();
        this.markDirty(was);
        this.markDirty(me.id);
        return { look: was, question, note: said };
      } catch (e) {
        looks[was] = before;
        this.emit("log", `look ${was}: ${(e as Error).message}; a new one`);
      } finally {
        this.telling.delete(was);
      }
    }
    const r = await this.startLook(me.s, key, at, question, lookTask(question, before?.answer && before.done ? { question: before.question, answer: before.answer, at: before.done } : undefined));
    return { look: r.id, question, note: said };
  }

  private surveying = new Set<string>();
  /** A project's thread gets to know its project, once (`again`: the thread asked for it anew): what was agreed
   * before it was there. */
  async survey(s: Session, o: { again?: boolean; at?: { repo: string; machine?: string } } = {}) {
    const key = this.threadProject(s.term.labels);
    const all = (this.state.state.surveys ??= {});
    const was = key ? all[key] : undefined;
    if (!key || this.surveying.has(key) || !this.hubCall) return undefined;
    if (!o.again && was && (was.done || was.worker || was.tries >= SURVEY_TRIES || Date.now() - was.at < 10 * 60_000)) return undefined;
    if (o.again && was?.worker && !was.done && this.openLook(was.worker)) throw new HcError("A worker is getting to know it already; what it finds comes by itself.", "refused");
    this.surveying.add(key);
    let several: Error | undefined;
    const at = o.at ?? this.placeOf(key) ?? (await this.farPlace(key).catch((e) => ((several = e), undefined)));
    if (!at) {
      this.surveying.delete(key);
      if (o.again && several) throw several;
      if (o.again) throw new HcError(`Where is ${key}'s code? Say it: /explore <folder>, or /explore <machine>:<folder> on another machine.`, "bad_request");
      return undefined;
    }
    const mine: Survey = { at: Date.now(), tries: (o.again ? 0 : was?.tries ?? 0) + 1, before: was?.done ?? was?.before };
    all[key] = mine;
    try {
      const r = await this.startLook(s, key, at, `Getting to know ${key}`, surveyTask(key), true);
      mine.worker = r.id;
      this.state.save();
      const done = r.id;
      return { survey: done, note: "What it finds comes to you by itself, with what to do then. End your turn." };
    } catch (e) {
      // (Asked for anew and not begun: what there was still holds.)
      if (o.again && was) all[key] = was;
      throw e;
    } finally {
      this.surveying.delete(key);
    }
  }
  /** What was gathered goes after a day: a machine isn't told when its survey is over. Also as the core starts. */
  private dropSaid() {
    const dir = join(adeHome(), "surveys");
    try {
      for (const f of readdirSync(dir)) if (Date.now() - (statSync(join(dir, f), { throwIfNoEntry: false })?.mtimeMs ?? 0) > SAID_KEPT_MS) rmSync(join(dir, f), { force: true });
    } catch {}
  }
  private saidFile = (key: string) => join(adeHome(), "surveys", `${key.replace(/[^\p{L}\p{N}._-]+/gu, "-")}.md`);
  /** A survey's task with what the user told agents in that folder's project, on the machine it is on: this one. */
  async withSaid(task: string, cwd: string): Promise<string> {
    if (!task.includes(SAID)) return task;
    // (Whoever asked for the worker waits two minutes at most: without them rather than not at all.)
    const end = Date.now() + SAID_MS;
    const file = await Promise.race([
      this.saidBefore(this.repoAt(cwd), () => Date.now() > end).catch((e) => (this.emit("log", `survey ${cwd}: ${e.message}`), undefined)),
      new Promise<undefined>((r) => setTimeout(() => r(undefined), SAID_MS + 5_000).unref?.()),
    ]);
    return withSaid(task, file);
  }
  /** What the user told agents in the project at `root`, newest first, in a file for the worker that gets to know it. */
  private async saidBefore(root: string, late: () => boolean = () => false): Promise<string | undefined> {
    const key = projectKey(root) ?? basename(root);
    // (By their real places: a project may be reached through a link, and the CLIs keep the real one.)
    const at = (p: string) => this.realRoots.get(p) ?? (this.realRoots.set(p, real(this.repoAt(real(p)))), this.realRoots.get(p)!);
    const home = at(root);
    const its = (cwd: string) => at(cwd) === home;
    const from = new Map<string, { provider: ProviderId; cwd: string }>();
    // (Not workers of Shepherd's: what they were told are its words.)
    for (const x of this.sessions.values()) {
      const own = this.threadProject(x.term.labels) === key;
      if (x.sessionId && (own || (x.provider !== "shell" && !x.term.labels?.[L.role] && !x.term.labels?.[L.dispatcher] && its(x.term.cwd)))) from.set(x.sessionId, { provider: x.provider, cwd: x.term.cwd });
    }
    const workers = new Set(this.state.state.workerSessions ?? []);
    for (const x of [...this.sessions.values()].flatMap((x) => (x.term.labels?.[L.dispatcher] && x.sessionId ? [x.sessionId] : []))) workers.add(x);
    for (const a of this.state.state.archived) {
      if (a.dispatcher && a.sessionId) workers.add(a.sessionId);
      else if (a.sessionId && !a.role && (a.provider as string) !== "shell" && a.provider in PROVIDERS && its(a.worktree?.repo ?? a.cwd)) from.set(a.sessionId, { provider: a.provider as ProviderId, cwd: a.cwd });
    }
    for (const x of listSessions({ perProvider: 150, days: 365 })) if (!workers.has(x.sessionId) && its(x.cwd)) from.set(x.sessionId, { provider: x.provider, cwd: x.cwd });
    const said: { at: number; text: string }[] = [];
    for (const [id, x] of [...from].slice(0, 80)) {
      for await (const m of saidStream(x.provider, x.cwd, id)) {
        if (m.kind !== "user") continue;
        const text = ownWords(m.text).trim();
        if (!text || /^(?:\[ADE\]|\[From |<|\/)/.test(text) || isDreamText(text)) continue;
        said.push({ at: Date.parse(m.ts ?? "") || 0, text: snippet(text, 1_500) });
        if (late()) break;
      }
      if (late()) break;
      await new Promise((r) => setImmediate(r));
    }
    if (!said.length) return undefined;
    let out = "";
    const heard = new Set<string>();
    for (const m of said.sort((a, b) => b.at - a.at)) {
      if (heard.has(m.text)) continue;
      heard.add(m.text);
      out += `## ${m.at ? stamp(m.at) : "undated"}\n${m.text}\n\n`;
      if (out.length > 200_000) break;
    }
    const file = this.saidFile(key);
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    setTimeout(() => this.dropSaid(), SAID_KEPT_MS + 60_000).unref?.();
    writeFileSync(file, `# What the user told agents in ${key}, newest first\n\n${out}`, { mode: 0o600 });
    return file;
  }

  /** The notes as they are, before a thread writes its section anew: the latest ten of these copies are kept. */
  private keepNotes(key: string): string | undefined {
    try {
      const from = join(botDir(), "PROJECTS.md");
      if (!existsSync(from)) return undefined;
      const dir = join(dreamsDir(botDir()), "explored");
      mkdirSync(dir, { recursive: true });
      const to = join(dir, `${new Date().toISOString().slice(0, 19).replace(/:/g, "-")} ${key.replace(/[^\p{L}\p{N}._-]+/gu, "-")}.md`);
      copyFileSync(from, to);
      for (const old of readdirSync(dir).sort().slice(0, -10)) rmSync(join(dir, old), { force: true });
      return to;
    } catch (e) {
      this.emit("log", `notes copy: ${(e as Error).message}`);
      return undefined;
    }
  }
  private lookDone(id: string, look: Look) {
    look.done = Date.now();
    // (Heard of: how it stands now is no news of its own.)
    const w = id.includes(":") ? this.farSeen.get(id) : this.sessions.get(id) && this.view(this.sessions.get(id)!);
    if (w) (this.state.state.botSeen ??= {})[id] = { state: w.waiting ? "working" : w.state, turn: w.turn ?? 0 };
    const v = look.survey ? this.state.state.surveys?.[look.project] : undefined;
    // (What the user told agents was gathered for this alone.)
    if (v?.worker === id && look.answer) rmSync(this.saidFile(look.project), { force: true });
    // (One asked for anew that brought nothing: what was found before still holds.)
    if (v?.worker === id) look.answer ? (v.done = look.done) : ((v.worker = undefined), (v.done = v.before));
    this.state.save();
    this.markDirty(id);
    this.markDirty(look.thread);
  }
  /** Other machines' agents as last heard of. */
  private farSeen = new Map<string, AgentView & { machineState?: string; where: string }>();
  /** The looks being told, and when a far one was last asked. */
  private telling = new Set<string>();
  private askedFar = new Map<string, number>();
  private farGone = new Map<string, { ms: number; at: number }>();
  /** Each tick: every look that is open comes to its end, whatever was missed of it (a restart, a thread that was busy,
   * a worker put to sleep): its answer once it is there, or why there is none. An old one is put away. */
  private async followLooks(now: number) {
    // (Before the agents are known, none is there.)
    if (!this.hc || !this.connected || !this.sessions.size) return;
    for (const [id, l] of Object.entries(this.state.state.looks ?? {})) {
      if (this.telling.has(id)) continue;
      if (l.done) await this.putAway(id, l, now);
      else {
        // Its thread is gone for good: nobody waits.
        if (!this.sessions.has(l.thread) && !this.state.state.kept?.[l.thread]) this.lookDone(id, l);
        const t = this.sessions.get(l.thread);
        if (!t) continue;
        // (One that sleeps, or has ended, is woken by what it is told.)
        if (!this.listening(t) && !(t.term.state !== "live" && this.wakes(t))) {
          // (That its worker's turn ended is seen all the same: it may be gone by the time the thread hears.)
          // (Not one that rests at its prompt, its message still to be typed. On another machine: see followRemote.)
          const w = this.sessions.get(id);
          const st = w && this.viewState(w);
          if (st === "working") l.rested = undefined;
          else if (w && !l.rested && (st === "idle" || st === "done") && !this.waitsOnHelpers(w) && askedIn(w.list().slice(-400).map((r: any) => (r.kind === "user" ? { ...r, text: ownWords(r.text ?? "") } : r)), lookOpens(l), l.at - 3_000)) l.rested = true;
          continue;
        }
        if ((this.noteRetry.get(id)?.at ?? 0) > now) continue;
        this.telling.add(id);
        void this.settleLook(id, l, now)
          .then(async (note) => {
            // (Asked something else meanwhile: that is another look.)
            if (!note || this.state.state.looks?.[id] !== l) return;
            // (One that was typed though its answer got lost isn't typed again.)
            const has = t.list().slice(-60).some((it) => it.kind === "user" && it.text.startsWith(note.slice(0, 300)) && !(it.ts && Date.parse(it.ts) < l.at));
            if (!has) await this.send(l.thread, note);
            this.noteRetry.delete(id);
            this.lookDone(id, l);
          })
          .catch((e) => {
            const wait = Math.min(60_000, (this.noteRetry.get(id)?.wait ?? 2_500) * 2);
            this.noteRetry.set(id, { at: Date.now() + wait, wait });
            this.emit("log", `look ${id}: ${(e as Error).message} (again in ${Math.round(wait / 1000)}s)`);
          })
          .finally(() => this.telling.delete(id));
      }
    }
  }
  /** What its thread is told of a look now, or undefined while it goes on. */
  private async settleLook(id: string, l: Look, now: number): Promise<string | undefined> {
    const far = id.includes(":");
    const none = (why: string) => noAnswer(id, l.survey ? `Getting to know ${l.project}` : lookTitle(l.question), far ? id.slice(0, id.indexOf(":")) : l.project, l.question, why);
    if (this.isReleased(id)) return none("you went on with it yourself; what it found is in its own chat.");
    const s = this.sessions.get(id);
    const v = far ? this.farSeen.get(id) : s && this.view(s);
    if (!v || (v as { machineState?: string }).machineState) {
      // (Counted while this Mac is there to hear it: asleep or closed, it couldn't.)
      if (far) {
        const g = this.farGone.get(id) ?? { ms: 0, at: now };
        this.farGone.set(id, { ms: g.ms + Math.min(10_000, Math.max(0, now - g.at)), at: now });
        return g.ms > 3 * 3_600_000 ? none("its machine hasn't answered for hours.") : undefined;
      }
      return this.state.state.archived.some((a) => a.id === id) || (!this.state.state.kept?.[id] && now - l.at > 30_000) ? none("it was archived.") : undefined;
    }
    this.farGone.delete(id);
    const busy = v.state === "working" || v.state === "starting" || v.state === "blocked" || !!v.waiting;
    if (v.state === "working") l.rested = undefined;
    if (busy || (s && (s.pendingPrompt || s.waking || s.tail?.behind))) return undefined;
    // (At rest a moment, so that its last words are there.)
    const rests = now - Math.max(v.activityMs ?? 0, l.at);
    if (rests < 1_500) return undefined;
    let rows: { kind: string; text?: string; ts?: string }[];
    if (s) {
      this.unshelve(s);
      rows = s.list() as { kind: string; text?: string; ts?: string }[];
    } else {
      if (now - (this.askedFar.get(id) ?? 0) < 5_000) return undefined;
      this.askedFar.set(id, now);
      rows = (await this.hubCall?.("agents.inspect", { id, items: 60, full: true }))?.items ?? [];
    }
    // (One that broke off left a remark, not an answer.)
    const over = v.state === "idle" || v.state === "done" || l.rested || !!v.asleep || (v.state === "ended" && s?.provider === "claude" && !!s.projector && !s.projector.owesReply);
    const answer = !over ? undefined : answerIn(rows.map((r) => (r.kind === "user" ? { ...r, text: ownWords(r.text ?? "") } : r)), lookOpens(l), far ? 0 : l.at - 3_000);
    if (!answer) {
      // It may still take its message, or say it a moment later.
      if (rests < (v.state === "error" || v.state === "ended" ? 10_000 : 60_000)) return undefined;
      return none(v.state === "error" ? "it stopped with an error." : v.state === "ended" ? "its CLI ended." : "it ended without a word.");
    }
    l.answer = snippet(answer, 24_000);
    const where = far ? `${(v as { where?: string }).where ?? id.slice(0, id.indexOf(":"))} · ${v.project}` : v.project ?? l.project;
    return l.survey ? surveyNote(cliPath(), id, v.title, where, l.project, answer, (l.kept ??= this.keepNotes(l.project))) : foundNote(cliPath(), id, v.title, where, l.question, answer);
  }
  /** A day after it, and after anything asked of it since, a worker that only looked is archived. Not one the user keeps or
   * went on with. */
  private async putAway(id: string, l: Look, now: number) {
    if (now - l.done! < LOOK_KEPT_MS) return;
    const far = id.includes(":");
    const s = this.sessions.get(id);
    const v = far ? this.farSeen.get(id) : s && this.view(s);
    // (A machine that is away is asked once it is back.)
    if (now - Math.max(l.done!, v?.activityMs ?? 0) < LOOK_KEPT_MS || (far && (!v || v.machineState) && now - l.done! < 30 * LOOK_KEPT_MS)) return;
    if (v && (v.state === "working" || v.state === "blocked" || v.state === "starting")) return;
    delete this.state.state.looks![id];
    this.farSeen.delete(id);
    this.state.save();
    if (v && !v.pinned && !this.isReleased(id) && !this.state.state.pinned?.includes(id)) await this.hubCall?.("cli.archive", { id }).catch(() => {});
  }

  /** What is known here of a worker on another machine: who started it, for which project. */
  remoteWorker(id: string): { by?: string; workProject?: string; look?: AgentView["look"] } | undefined {
    const w = this.state.state.remoteWorkers?.[id];
    const handed = this.state.state.managed?.[id];
    return w ? { by: w.by, workProject: w.project, look: this.lookView(id) } : handed?.project ? { workProject: handed.project } : undefined;
  }

  /** The user's message to the General thread, with what the other threads said lately before it
   * (a feed block the chat leaves out). Any other thread's, or a slash command, as it is. */
  withInboxFeed(id: string, text: string, now = Date.now()): string {
    if (!text.trim() || text.trimStart().startsWith("/")) return text;
    const stopped = this.state.state.stoppedAsks?.filter((a) => a.from === id && !a.told) ?? [];
    for (const a of stopped) a.told = true;
    if (stopped.length) this.state.save();
    // (One that was being typed in just then did come.)
    const came = (a: { id: string }) => this.sessions.get(id)?.list().some((it) => it.kind === "user" && bringsAnswer(it.text, a.id));
    const heard = stopped
      .filter((a) => !came(a))
      .map((a) => `The user stopped waiting for the answer of ${a.name || "that thread"} to “${a.question.replace(/<\/?shepherd-[^>]*>/g, "").replace(/\s+/g, " ")}”: it won't come.`)
      .join("\n");
    // What the user took back of its notes since: it has the fact in its chat still.
    const undone = (this.state.state.memory ?? []).filter((c) => c.undone && c.by === id && !c.told);
    for (const c of undone) c.told = true;
    if (undone.length) this.state.save();
    const back = undone.map((c) => (c.text ? `The user undid what you remembered: “${shownChange(c).text}”. Don't act on it or remember it again unless they ask.${c.old ? ` What it had replaced holds again: “${shownChange(c).old}”.` : ""}` : `The user undid what you forgot: “${shownChange(c).old}” is in your notes again.`)).join("\n").replace(/<(\/?)shepherd-/g, "<$1shepherd ");
    const said = [heard, back].filter(Boolean).join("\n");
    const fed = this.feedFor(id, text, now);
    if (!said) return fed;
    return fed.startsWith(FEED_START) ? fed.replace(FEED_START, () => `${FEED_START}\n${said}`) : `${FEED_START}\n${said}\n${FEED_END}\n\n${text}`;
  }
  /** The user's message with what goes before it; when it can't be sent, that goes with the next one. */
  async sendFed(id: string, text: string, images: string[] = []) {
    const untold = [...(this.state.state.stoppedAsks?.filter((a) => a.from === id && !a.told) ?? []), ...(this.state.state.memory?.filter((c) => c.undone && c.by === id && !c.told) ?? [])];
    try {
      return await this.send(id, this.withInboxFeed(id, text), images);
    } catch (e) {
      for (const a of untold) delete a.told;
      this.state.save();
      throw e;
    }
  }
  private feedFor(id: string, text: string, now: number): string {
    const general = this.bot();
    if (!general || general.id !== id) return text;
    const items = this.threadRefs()
      .filter((t) => t.kind !== "general")
      .map((t) => {
        const v = this.view(t.s);
        return { title: t.title ?? v.title, key: t.project ?? t.title ?? t.id.slice(0, 8), activityMs: v.activityMs, reply: t.s.lastText ?? t.s.shelved?.lastText ?? "" };
      });
    const feed = inboxFeed(items, now);
    return feed ? `${feed}\n\n${text}` : text;
  }

  // ---- the bot's instructions after an update -----------------------------------------------

  private guideWritten = false;
  private guiding = false;
  /** After an update the bot's instructions are written anew, and each of its threads whose CLI
   * started before they last changed is stopped and resumed once it rests: Claude Code reads them as
   * a session starts, and its conversation goes on. One that is busy, or whose terminal is open, is
   * looked at again on the next tick. */
  async tickGuides(now = Date.now()): Promise<string[]> {
    if (!this.hc || !this.connected || this.guiding || !this.botSessions().length) return [];
    this.guiding = true;
    const done: string[] = [];
    try {
      if (!this.guideWritten) prepareBotFolder({ machine: this.leads });
      this.guideWritten = true;
      const since = guideMs();
      for (const s of this.botSessions()) {
        if (s.createdMs >= since || s.waking || s.resuming || !this.mayStop(s, now - GUIDE_REST_MS)) continue;
        // (The dream counts its turns, which start again with the CLI.)
        if (this.dreaming || this.dreamState().pending?.id === s.id || this.state.state.notes?.pending?.id === s.id) continue;
        // A message sent meanwhile waits for it (see `send`).
        const again = this.restartIdle(s);
        s.waking = again.finally(() => (s.waking = undefined));
        try {
          await s.waking;
          done.push(s.id);
          this.emit("log", `new instructions for ${s.id}`);
        } catch (e) {
          this.emit("log", `new instructions for ${s.id}: ${(e as Error).message}`);
        }
      }
    } finally {
      this.guiding = false;
    }
    return done;
  }

  /** Stop its CLI and resume the same conversation. If it doesn't come back, a message wakes it. */
  private async restartIdle(s: Session) {
    const unread = this.view(s).unread;
    const address = s.term.address;
    // Marked first, so the end the kill brings shows as a snooze, not an exit.
    this.state.state.asleep = [...(this.state.state.asleep ?? []).filter((x) => x !== s.id), s.id];
    this.state.save();
    try {
      await this.needHc().call("terminal.kill", { terminal: address });
      for (const until = Date.now() + 5000; s.term.state === "live"; await new Promise((r) => setTimeout(r, 40)))
        if (Date.now() > until) throw new Error("its CLI didn't stop");
    } catch (e) {
      this.wake(s.id);
      throw e;
    }
    await this.startAgain(s);
    // The new CLI counts turns from zero: what wasn't read yet stays so.
    if (unread) this.markUnread(s.id);
    await this.staysUp(s);
    for (const until = Date.now() + 5000; this.viewState(s) === "starting" && Date.now() < until; ) await new Promise((r) => setTimeout(r, 40));
  }

  // ---- the bot's routines ---------------------------------------------------

  private routineTimer?: ReturnType<typeof setInterval>;
  /** Look for due routines every 30 s while the core runs (the Mac's core only). */
  startRoutines() {
    if (this.routineTimer) return;
    const guides = () => void this.tickGuides().catch((e) => this.emit("log", `instructions: ${e.message}`));
    this.routineTimer = setInterval(() => (void this.tickRoutines(), guides()), 30_000);
    setTimeout(guides, 8_000).unref?.();
    this.routineTimer.unref?.();
    setTimeout(() => void this.tickRoutines(), 5_000).unref?.();
    // The routines' tick sends the resumes too.
    this.startUpkeep({ resumes: false });
  }

  /** The leaders here: their notes tidied at night, and new instructions taken up. */
  startLeading() {
    if (this.routineTimer) return;
    const tick = () => {
      void this.tickGuides().catch((e) => this.emit("log", `instructions: ${e.message}`));
      void this.tickDream().catch((e) => this.emit("log", `dream: ${e.message}`));
    };
    this.routineTimer = setInterval(tick, 30_000);
    this.routineTimer.unref?.();
    setTimeout(tick, 8_000).unref?.();
  }
  private upkeepTimers: ReturnType<typeof setTimeout>[] = [];
  /** What every core keeps doing, a remote machine's daemon too: "Continue at" resumes every 30 s,
   * worktree cleanup (off unless turned on) a minute after start, then every ten, and auto-snooze
   * every minute. */
  startUpkeep(o: { resumes?: boolean; resumeMs?: number; cleanupFirstMs?: number; cleanupMs?: number; snoozeMs?: number } = {}) {
    if (this.upkeepTimers.length) return;
    const t = (x: ReturnType<typeof setTimeout>) => (x.unref?.(), this.upkeepTimers.push(x));
    if (o.resumes !== false) {
      const resumes = () => void this.tickResumes(Date.now()).catch((e) => this.emit("log", `resumes: ${e.message}`));
      t(setInterval(resumes, o.resumeMs ?? 30_000));
      t(setTimeout(resumes, Math.min(5_000, o.resumeMs ?? 5_000)));
    }
    this.dropSaid();
    t(setTimeout(() => void this.tickCleanup(), o.cleanupFirstMs ?? 60_000));
    t(setInterval(() => void this.tickCleanup(), o.cleanupMs ?? 10 * 60_000));
    t(setInterval(() => void this.tickSnooze().catch((e) => this.emit("log", `snooze: ${e.message}`)), o.snoozeMs ?? 60_000));
  }

  stopUpkeep() {
    for (const x of this.upkeepTimers) clearTimeout(x);
    this.upkeepTimers = [];
  }

  /** The Mac's worktree rules, as its hub sends them to a remote machine: kept in this core's prefs. */
  setUpkeepRules(p: { workerProfiles?: unknown; dream?: unknown; cleanup?: unknown; branchPrefix?: unknown; snoozeIdleMinutes?: unknown; archKeep?: unknown; swarmWorkers?: unknown }) {
    const prefs = this.state.state.prefs as Record<string, unknown>;
    // For the leaders of the projects here: what runs each kind of task, and when they tidy their notes.
    if (this.leads && Array.isArray(p.workerProfiles) && JSON.stringify(prefs.workerProfiles) !== JSON.stringify(p.workerProfiles)) {
      prefs.workerProfiles = p.workerProfiles.slice(0, 50);
      this.state.save();
    }
    const dream = p.dream && typeof p.dream === "object" ? (p.dream as { enabled?: unknown; next?: unknown }) : undefined;
    if (this.leads && dream) {
      // (The moment, not the hour: this machine's clock may be in another time zone.)
      const at = typeof dream.next === "number" && Number.isFinite(dream.next) ? new Date(dream.next) : undefined;
      const time = at && `${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}`;
      const d = this.dreamState();
      if (d.enabled !== (dream.enabled !== false) || (time && d.time !== time)) this.setDream({ enabled: dream.enabled !== false, ...(time ? { time } : {}) });
    }
    // Kept as its own. A Mac that never set one says nothing, and leaves what another Mac set.
    const most = p.swarmWorkers == null ? undefined : workerLimit({ swarmWorkers: { local: p.swarmWorkers } });
    if (most !== undefined && workerLimit(prefs) !== most) {
      prefs.swarmWorkers = { local: most };
      this.state.save();
    }
    if ((prefs.archKeep === false) !== (p.archKeep === false)) {
      if (p.archKeep === false) prefs.archKeep = false;
      else delete prefs.archKeep;
      this.state.save();
    }
    const c = p.cleanup && typeof p.cleanup === "object" ? (p.cleanup as CleanupPrefs) : undefined;
    const cleanup = c ? { merged: c.merged === true, ...(Number(c.unusedDays) > 0 ? { unusedDays: Number(c.unusedDays) } : {}) } : undefined;
    const prefix = typeof p.branchPrefix === "string" ? p.branchPrefix : undefined;
    // Missing: the Mac keeps the default, and so does this machine.
    const n = Number(p.snoozeIdleMinutes);
    const snooze = p.snoozeIdleMinutes == null || !Number.isFinite(n) ? undefined : Math.max(0, n);
    if (JSON.stringify(prefs.cleanup) === JSON.stringify(cleanup) && prefs.branchPrefix === prefix && prefs.snoozeIdleMinutes === snooze) return;
    if (cleanup) prefs.cleanup = cleanup;
    else delete prefs.cleanup;
    if (prefix !== undefined) prefs.branchPrefix = prefix;
    else delete prefs.branchPrefix;
    if (snooze !== undefined) prefs.snoozeIdleMinutes = snooze;
    else delete prefs.snoozeIdleMinutes;
    this.state.save();
  }

  private ticking = false;
  private async tickRoutines(now = Date.now()) {
    if (this.ticking) return;
    this.ticking = true;
    try {
      const st = this.state.state;
      const lastCheck = st.routinesCheckedAt ?? now;
      const due = (st.routines ?? []).filter((r) => isDue(r, now, lastCheck));
      st.routinesCheckedAt = now;
      // Saved when something ran (runRoutine saves); otherwise kept in memory: last.at and the
      // today-only rule already stop a run twice or late.
      // (One deleted or failing meanwhile doesn't keep the others from going.)
      for (const r of due) await this.runRoutine(r.id, now, true).catch((e) => this.emit("log", `routine: ${e.message}`));
      // A reminder that has gone is only a record: it leaves the list after a week.
      const kept = (st.routines ?? []).filter((r) => !(r.schedule.kind === "once" && !r.enabled && r.last?.ok && now - r.last.at > ONCE_KEPT_MS));
      if (kept.length !== (st.routines ?? []).length) {
        st.routines = kept;
        this.state.save();
        this.emit("routines", {});
      }
      await this.tickResumes(now);
      await this.tickNotes(now).catch((e) => this.emit("log", `notes: ${e.message}`));
      await this.tickDream(now).catch((e) => this.emit("log", `dream: ${e.message}`));
      await this.tickMoves(now).catch((e) => this.emit("log", `moves: ${e.message}`));
    } finally {
      this.ticking = false;
    }
  }

  routines() {
    const now = Date.now();
    return (this.state.state.routines ?? []).map((r) => ({ ...r, next: r.enabled ? nextRun(r.schedule, now, r.last?.at, r.createdAt) : undefined }));
  }

  saveRoutine(p: { id?: string; title?: string; prompt?: string; schedule?: unknown; enabled?: boolean; thread?: string }) {
    const list = (this.state.state.routines ??= []);
    const old = p.id ? list.find((r) => r.id === p.id) : undefined;
    if (p.id && !old) throw new Error("That routine is gone.");
    const schedule = p.schedule === undefined && old ? old.schedule : cleanSchedule(p.schedule);
    if (!schedule) throw new Error("Choose when it runs: a time like 09:00, or every 5 minutes or more.");
    const moved = !old || JSON.stringify(old.schedule) !== JSON.stringify(schedule);
    const gone = !!old && old.schedule.kind === "once" && !old.enabled && !!old.last?.ok;
    // Given a new time, a reminder is meant to go, and one that has gone is a routine again.
    const enabled = p.enabled ?? (moved && (gone || schedule.kind === "once") ? true : old?.enabled ?? true);
    // (One that has gone can be renamed; to go again it needs a new time.)
    if (schedule.kind === "once" && enabled && schedule.at <= Date.now() && (moved || !old?.enabled)) throw new Error("That time has passed. Choose a later one.");
    const title = String(p.title ?? old?.title ?? "").replace(/\s+/g, " ").trim().slice(0, 80);
    const prompt = String(p.prompt ?? old?.prompt ?? "").trim();
    if (prompt.length > 4000) throw new Error("That prompt is too long: 4,000 characters at most.");
    if (!title) throw new Error("Give the routine a name.");
    if (!prompt) throw new Error("Say what the bot should do.");
    if (/^\s*!/.test(prompt)) throw new Error("A routine's prompt can't start with “!” (that runs a shell command).");
    const r: Routine = { id: old?.id ?? randomUUID(), title, prompt: prompt.slice(0, 4000), schedule, enabled, ...(old?.thread ?? p.thread ? { thread: old?.thread ?? p.thread } : {}), last: (schedule.kind === "once" || gone) && moved ? undefined : old?.last, createdAt: old?.createdAt ?? Date.now() };
    // One that waits for its thread waits on, in its new words; moved or switched off, it doesn't go.
    if (old && !moved && enabled) {
      if (old.queued) r.queued = true;
      if (old.told) r.told = true;
      for (const [thread, waiting] of Object.entries(this.state.state.queue ?? {}))
        for (const m of waiting) if (routineOf(m.text)?.short === r.id.slice(0, 8)) (m.text = routineNote(r, Date.now())), this.markDirty(thread);
    } else if (old) this.dropQueuedRoutine(old.id);
    if (old) list.splice(list.indexOf(old), 1, r);
    else list.push(r);
    this.state.save();
    this.emit("routines", {});
    return r;
  }

  /** Its message out of every queue. */
  private dropQueuedRoutine(id: string) {
    for (const [thread, list] of Object.entries(this.state.state.queue ?? {}))
      for (const m of list) if (routineOf(m.text)?.short === id.slice(0, 8)) this.unqueue(thread, m.key);
  }
  /** A reminder whose thread was busy is over once it is out of the queue: read by the thread, or taken out by
   * the user, who was told of it when it came. One archived with its thread comes due again (see archive). */
  private followReminders(now = Date.now()) {
    let changed = false;
    for (const r of this.state.state.routines ?? []) {
      const mine = (text: string | undefined) => routineOf(text)?.short === r.id.slice(0, 8);
      if (r.last?.unsure) {
        // It was typed, or not: the chat says.
        const s = this.sessions.get(r.last.unsure);
        const at = r.last.at;
        const there = !!s && [...s.items.values()].some((it) => it.kind === "user" && mine(it.text) && (!it.ts || Date.parse(it.ts) >= at - 60_000));
        if (!there && now - at < 2 * 60_000) continue;
        r.last = there ? { at, ok: true } : { at, ok: false, error: r.last.error };
        if (there && r.schedule.kind === "once") r.enabled = false;
        changed = true;
      }
      if (!r.queued) continue;
      const thread = Object.entries(this.state.state.queue ?? {}).find(([, l]) => l.some((m) => mine(m.text)))?.[0];
      const s = thread ? this.sessions.get(thread) : undefined;
      if (thread) {
        // Its CLI ended while it waited: woken for it, as it would have been had it ended before.
        if (s && s.term.state !== "live" && !s.waking && now >= (this.wokenFor.get(r.id)?.next ?? 0)) {
          // (One that can't start is tried less and less often, up to an hour apart.)
          const wait = Math.min(3_600_000, (this.wokenFor.get(r.id)?.wait ?? 30_000) * 2);
          this.wokenFor.set(r.id, { next: now + wait, wait });
          void Promise.resolve(this.resume(s.id)).catch((e) => this.emit("log", `reminder: ${e.message}`));
        }
        continue;
      }
      // (On its way out of the queue: it comes back there if it can't be sent.)
      if (this.botSessions().some((b) => b.flushingQueue)) continue;
      this.wokenFor.delete(r.id);
      delete r.queued;
      r.enabled = false;
      changed = true;
    }
    if (!changed) return;
    this.state.save();
    this.emit("routines", {});
  }
  private wokenFor = new Map<string, { next: number; wait: number }>();

  removeRoutine(id: string) {
    this.dropQueuedRoutine(id);
    this.state.state.routines = (this.state.state.routines ?? []).filter((r) => r.id !== id);
    this.state.save();
    this.emit("routines", {});
  }

  private sendingRoutines = new Set<string>();
  /** Send a routine's prompt to the bot now (started if it isn't running); queued while it works. */
  async runRoutine(id: string, now = Date.now(), due = false) {
    const r = (this.state.state.routines ?? []).find((x) => x.id === id);
    if (!r) throw new Error("That routine is gone.");
    // A second press on Run Now while the first goes, or just after.
    if (this.sendingRoutines.has(id) || (!due && r.last?.ok && now >= r.last.at && now - r.last.at < 2_000)) return r.last ?? { at: now, ok: true };
    this.sendingRoutines.add(id);
    // The user hears of a reminder at its time, whatever Shepherd is at (and once, when sending it is tried again).
    if (due && r.schedule.kind === "once" && !r.told) {
      r.told = true;
      this.emit("reminder", { id: r.id, title: r.title, thread: r.thread && (this.sessions.has(r.thread) || isFar(r.thread)) ? r.thread : this.bot()?.id });
    }
    let last: Routine["last"];
    let queued = false;
    let to: string | undefined;
    try {
      let there = r.thread && isFar(r.thread) ? this.far?.machines?.().find((m) => r.thread!.startsWith(`${m.slug}:`)) : undefined;
      if (there) {
        // Its thread lives on its project's machine: there, or tried again, never the main chat's. (The same run keeps
        // its id, so that one whose word got lost isn't done twice.)
        const run = !due ? randomUUID() : `${r.id}-${r.schedule.kind === "once" ? r.schedule.at : r.schedule.kind === "every" ? now : prevRun(r.schedule, now)}`;
        const sent = this.far!.send(r.thread!, { id: run, kind: "note", to: r.thread!, from: "user", name: "the user", text: routineNote(r, now) });
        // (Archived there: the main chat's, as one whose thread here is gone.)
        await sent.catch((e) => (e?.kind === "not_found" ? (there = undefined) : Promise.reject(e)));
        if (there) last = { at: now, ok: true };
      }
      if (!there) {
      // Where it was asked for, while that thread is there; else the main chat.
      const own = r.thread ? this.botSessions().find((s) => s.id === r.thread) : undefined;
      const s = own ?? this.need((await this.ensureBot()).id);
      to = s.id;
      // Its last run still waits for the thread: once is enough.
      queued = !!this.state.state.queue?.[s.id]?.some((m) => routineOf(m.text)?.short === r.id.slice(0, 8));
      // (Waiting there since its CLI ended: nothing else may wake it.)
      if (queued && s.term.state !== "live") await this.resume(s.id);
      queued ||= (await this.typeIntoThread(s, routineNote(r, now))).queued;
      last = { at: now, ok: true };
      }
    } catch (e) {
      last = { at: now, ok: false, error: (e as Error).message, ...(to && (e as HcError).kind === "timeout" ? { unsure: to } : {}) };
    } finally {
      this.sendingRoutines.delete(id);
    }
    // As it is now: it may have been changed, or deleted, while it went.
    const cur = (this.state.state.routines ?? []).find((x) => x.id === id);
    if (cur?.schedule.kind === "once") {
      // (One tried before its time still comes then; so does one given a new time meanwhile.)
      if (now >= cur.schedule.at && JSON.stringify(cur.schedule) === JSON.stringify(r.schedule)) {
        cur.last = last;
        if (last.ok && queued) cur.queued = true;
        else if (last.ok) cur.enabled = false;
      }
    } else if (cur) cur.last = last;
    this.state.save();
    this.emit("routines", {});
    return last;
  }

  /** `ade routine …`: Shepherd makes, changes and removes routines for the user. One made in a project's
   * or a topic's thread comes back there. */
  async routineCommand(p: Record<string, unknown>) {
    // (A core just started finds its agents a moment later.)
    if (typeof p.caller === "string" && !this.agentOfTerminal(p.caller)) await this.foundAgents(5_000);
    const caller = this.agentOfTerminal(typeof p.caller === "string" ? p.caller : undefined);
    const thread = caller ? this.threadRefs().find((t) => t.id === caller) : undefined;
    if (caller && !thread) throw new HcError("Only Shepherd makes routines. Say in your reply what should happen when, and it can.", "refused");
    const now = Date.now();
    const row = (r: Routine) => {
      const to = r.thread ? this.threadRefs().find((t) => t.id === r.thread) : undefined;
      return {
        id: r.id,
        title: r.title,
        when: routineWhen(r.schedule),
        on: r.enabled,
        ...(r.queued ? { waiting: "it has come, and waits for its thread to be free" } : r.enabled ? { next: stamp(nextRun(r.schedule, now, r.last?.at, r.createdAt)) } : {}),
        ...(r.last ? { last: `${stamp(r.last.at)}${r.last.ok ? "" : `, failed: ${r.last.error ?? "unknown"}`}` } : {}),
        thread: r.thread && isFar(r.thread) ? (this.far?.threads().find((t) => t.id === r.thread)?.project ?? "main") : !to || to.kind === "general" ? "main" : to.project ?? to.title,
        prompt: r.prompt,
      };
    };
    const all = this.state.state.routines ?? [];
    if (p.verb === "list") return { now: stamp(now), routines: all.map(row) };
    const words = (k: string) => (typeof p[k] === "string" && (p[k] as string).trim() ? (p[k] as string).trim() : undefined);
    const schedule = scheduleOf(p, now);
    if (p.verb === "add") {
      if (!schedule) throw new Error("Say when: --at, --in, --every, --daily, --weekdays or --weekly.");
      const prompt = words("prompt");
      if (!prompt) throw new Error("Say what you should do at that time.");
      return { now: stamp(now), ...row(this.saveRoutine({ title: words("title") ?? prompt.split("\n")[0]!.slice(0, 60), prompt, schedule, thread: thread && thread.kind !== "general" ? thread.id : undefined })) };
    }
    const id = words("id") ?? "";
    const hits = id.length >= 4 ? all.filter((r) => r.id.startsWith(id)) : [];
    if (hits.length !== 1) throw new HcError(hits.length ? `“${id}” matches ${hits.length} routines; give more of the id.` : `No routine “${id}”. \`ade routine list\` has their ids.`, "not_found");
    const r = hits[0]!;
    if (p.verb === "remove") {
      this.removeRoutine(r.id);
      return { removed: true, id: r.id, title: r.title };
    }
    if (p.verb !== "edit") throw new Error("ade routine: list, add, edit or remove.");
    const enabled = p.on === true ? true : p.off === true ? false : undefined;
    if (!schedule && enabled === undefined && !words("title") && !words("prompt")) throw new Error("Say what to change: a time, --title, --prompt, --on or --off.");
    return { now: stamp(now), ...row(this.saveRoutine({ id: r.id, title: words("title"), prompt: words("prompt"), ...(schedule ? { schedule } : {}), ...(enabled === undefined ? {} : { enabled }) })) };
  }

  // ---- what Shepherd remembers of the user (see memory.ts) -----------------------------------

  /** `ade remember` and `ade forget`, from one of Shepherd's threads. */
  async memoryCommand(p: Record<string, unknown>) {
    if (typeof p.caller === "string" && !this.agentOfTerminal(p.caller)) await this.foundAgents(5_000);
    const caller = this.agentOfTerminal(typeof p.caller === "string" ? p.caller : undefined);
    if (caller && !this.threadRefs().some((t) => t.id === caller)) throw new HcError("Only Shepherd keeps notes about the user.", "refused");
    prepareBotFolder({ machine: this.leads });
    const c = p.verb === "forget" ? forget(botDir(), p.text) : remember(botDir(), p.text, p.replace);
    // Said again since the user undid it: that is what holds, not the undoing.
    for (const x of this.state.state.memory ?? []) if (x.undone && !x.told && shownChange(x).text !== undefined && shownChange(x).text === shownChange(c ?? { id: "", at: 0, text: `- ${p.text}` }).text) x.told = true;
    // (Forgotten once more: not "in your notes again".)
    if (p.verb === "forget" && c) for (const x of this.state.state.memory ?? []) if (x.undone && !x.told && x.text === undefined && x.old === c.old) x.told = true;
    if (!c) return { already: true, note: "MEMORY.md says so already." };
    if (caller) c.by = caller;
    this.state.state.memory = [...(this.state.state.memory ?? []), c].slice(-CHANGES_KEPT);
    this.state.save();
    this.emit("memory", {});
    return { change: shownChange(c) };
  }
  memoryChanges() {
    return (this.state.state.memory ?? []).map(shownChange);
  }
  /** Taken back by the user. Shepherd is told with their next message (see sendFed): it has the fact in its chat. */
  undoMemory(id: string) {
    const c = this.state.state.memory?.find((x) => x.id === id);
    if (!c) throw new HcError("That was too long ago to undo. Tell Shepherd what to forget.", "not_found");
    undoChange(botDir(), c, this.state.state.memory);
    c.undone = true;
    this.state.save();
    this.emit("memory", {});
    return shownChange(c);
  }

  // ---- what came of each day (see today.ts) ----------------------------------------------------

  private dayState(): Days {
    const d = (this.state.state.days ??= { rows: [], seen: {} });
    d.rows ??= [];
    d.seen ??= {};
    return d;
  }
  private daysPruned = 0;
  private dayTimer?: ReturnType<typeof setTimeout>;
  /** Each agent's latest result, worked out again when a row changes. */
  private results?: Map<string, DayRow>;
  private dayChanged(id?: string) {
    this.results = undefined;
    if (id) this.markDirty(id);
    this.state.save();
    // (Several agents at once: one look for the app.)
    this.dayTimer ??= setTimeout(() => ((this.dayTimer = undefined), this.emit("today", {})), 300);
    this.dayTimer.unref?.();
  }
  private resultOf(id: string): AgentView["result"] {
    if (!this.results) {
      this.results = new Map();
      for (const r of this.dayState().rows) if (!r.routine && (this.results.get(r.id)?.at ?? 0) <= r.at) this.results.set(r.id, r);
    }
    const r = this.results.get(id);
    return r ? { at: r.at, text: r.text, turns: r.turns, ...(r.failed ? { failed: true as const } : {}), ...(r.work ? { work: true as const } : {}) } : null;
  }
  /** Turns that ended here, once what was said has been read. */
  private followDays(now = Date.now()) {
    for (const s of this.sessions.values()) this.noteDay(s, now);
    if (now - this.daysPruned < 3_600_000) return;
    this.daysPruned = now;
    if (pruneDays(this.dayState(), now, (id) => this.sessions.has(id) || !!this.state.state.kept?.[id])) this.dayChanged();
  }
  /** `over`: nothing more will be read of it (it is being archived). */
  private noteDay(s: Session, now: number, over = false) {
    const role = s.term.labels?.[L.role];
    if (s.provider === "shell" || (role && role !== "bot") || !s.order.length || s.tail?.behind) return;
    // (A fork nobody wrote to shows its source's chat: not its own doing.)
    if (s.forkPreview || (s.term.labels?.[L.forkOf] && !s.term.turn)) return;
    const st = this.viewState(s);
    const resting = st !== "working" && st !== "starting" && st !== "blocked" && !this.waitsOnHelpers(s);
    const at = Math.max(s.term.status_ms ?? 0, s.lastTranscriptMs);
    // (A moment for its last words to be read. The turns before the latest are over either way.)
    const settled = over ? st !== "working" : resting && (now - at >= 3_000 || at > now);
    const end = s.items.get(s.order[s.order.length - 1]!) as { id?: string; text?: string } | undefined;
    const sig = `${s.order.length} ${end?.id} ${end?.text?.length ?? 0} ${settled} ${st === "error"}`;
    // (One at work on a very long turn is gone through only now and then.)
    if (s.daySig === sig || (!settled && (s.dayLook?.rows ?? 0) > 500 && now - s.dayLook!.at < 15_000 && now >= s.dayLook!.at)) return;
    s.daySig = sig;
    const days = this.dayState();
    const seen = days.seen[s.id];
    const { turns, found, walked } = turnsSince(s.order, s.items, seen?.item);
    s.dayLook = { at: now, rows: walked };
    // (A swarm's workers are its coordinator's business.)
    const member = this.swarms.tag(s.id, s.term.turn ?? 0);
    const mine = !member || member.name === COORDINATOR;
    for (const t of turns) {
      if (t.last && !settled) break;
      const same = found && t.user === seen?.item;
      const said = gist(t.reply);
      const when = Math.min(t.at ?? at, now);
      if (same ? said === seen!.text : !found && seen && when <= seen.at) continue;
      days.seen[s.id] = { item: t.user, at: when, text: said };
      // (Asked again before a word, as messages sent together are: one turn with the next.)
      if (!mine || (!t.reply && !t.last) || localDate(when) < firstDay(now)) continue;
      const more = same ? 0 : 1;
      const failed = t.last && st === "error" ? { failed: true } : {};
      if (role !== "bot") {
        const v = this.view(s);
        noteTurn(days, { id: s.id, at: when, title: v.title, project: v.project, provider: s.provider, text: said, ...(t.work ? { work: true } : {}), ...failed }, more);
        this.dayChanged(s.id);
        continue;
      }
      // Shepherd's threads: routines alone. Talk isn't a result, and a worker's news is the worker's row, in
      // Shepherd's words.
      const routine = routineOf(t.asked);
      if (routine) {
        const quiet = !routine.once && isQuietReply(t.reply);
        const kept = noteRoutine(days, { id: s.id, at: when, title: this.view(s).title, routine: routine.title, text: quiet ? "" : said, work: true, ...(t.item ? { item: t.item } : {}), ...(routine.once ? { once: true } : {}), ...(quiet ? { quiet: true } : {}), ...failed }, same ? seen : undefined);
        Object.assign(days.seen[s.id]!, kept);
        this.dayChanged();
        continue;
      }
      const from = newsFrom(t.asked);
      const row = from && said && !isQuietReply(t.reply) ? days.rows.findLast((r) => !r.routine && sameWorker(r.id, from)) : undefined;
      if (row) {
        row.text = said;
        this.dayChanged();
      }
    }
  }
  /** An agent on another machine, as the hub hears of it: by its own core's word of its latest result, or, with an
   * older core, by its view. */
  noteRemoteDay(v: AgentView & { machineState?: string }, machine: string) {
    if (v.machineState || v.provider === "shell" || v.role) return;
    const now = Date.now();
    const days = this.dayState();
    const row = (at: number, text: string) => ({ id: v.id, day: localDate(at), at, title: v.title, project: v.project, machine, provider: v.provider, text });
    if (v.result !== undefined) {
      const r = v.result;
      if (!r) return;
      const at = Math.min(r.at, now);
      const seen = days.seen[v.id];
      const key = `${r.turns}`;
      if (localDate(at) < firstDay(now) || (seen?.at === at && seen.text === r.text && seen.key === key)) return;
      days.seen[v.id] = { at, text: r.text, key };
      const was = days.rows.findIndex((x) => x.id === v.id && x.day === localDate(at) && !x.routine);
      if (was >= 0) days.rows.splice(was, 1);
      days.rows.push({ ...row(at, r.text), turns: r.turns, ...(r.failed ? { failed: true } : {}) });
      return this.dayChanged();
    }
    if (!v.turn || v.waiting || v.state === "working" || v.state === "starting" || v.state === "blocked" || (v.swarm && v.swarm.name !== COORDINATOR)) return;
    const at = Math.min(v.activityMs || now, now);
    const seen = days.seen[v.id];
    const text = gist(v.lastText);
    const key = `${v.terminal} ${v.turn}`;
    const same = seen?.key === key;
    if ((same && seen.text === text) || localDate(at) < firstDay(now)) return;
    days.seen[v.id] = { at, text, key };
    // (The same turn again, with more read of it.)
    noteTurn(days, { ...row(at, text), ...(v.state === "error" ? { failed: true } : {}) }, same ? 0 : 1);
    this.dayChanged();
  }
  /** The week's rows, the latest first. */
  days(): DayRow[] {
    return [...this.dayState().rows].sort((a, b) => b.at - a.at);
  }
  /** `ade today`: one day, for the bot. */
  dayFor(p: Record<string, unknown>) {
    const d = new Date();
    if (p.yesterday) d.setDate(d.getDate() - 1);
    const day = typeof p.date === "string" ? p.date.trim() : localDate(d.getTime());
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new Error("--date needs a day like 2026-12-31.");
    const rows = this.days().filter((r) => r.day === day);
    return {
      day,
      results: rows.filter((r) => !r.quiet).map((r) => ({ id: r.id, time: stamp(r.at).slice(-5), title: r.routine ?? r.title, ...(r.routine ? { kind: r.once ? "reminder" : "routine" } : { project: r.project }), ...(r.machine ? { machine: r.machine } : {}), ...(r.failed ? { failed: true } : {}), turns: r.turns, result: r.text })),
      quietChecks: rows.filter((r) => r.quiet).reduce((n, r) => n + r.turns, 0),
      ...(rows.length ? {} : { note: "Nothing is on record for that day (a week is kept)." }),
    };
  }

  // ---- Shepherd's nightly dream (see dream.ts) ---------------------------------------------

  /** When the user last sent something from the app (a message, keys, a new agent): the dream
   * waits until they've been away 30 min. 0 until they do, so a Mac left open at night counts. */
  lastUserActivity = 0;
  noteUserActivity(now = Date.now()) {
    this.lastUserActivity = now;
  }
  /** Not away at the last look: when to look again. */
  private dreamRetryAt?: number;
  /** The pending dream's General thread was seen at work. */
  private dreamSawWork = false;
  private dreaming = false;

  private dreamState(): DreamSetting {
    // The same object each time: a dream under way writes to the one it holds.
    const d = Object.assign(this.state.state.dream ?? {}, dreamSetting(this.state.state.dream)) as DreamSetting;
    this.state.state.dream = d;
    return d;
  }

  /** The setting, the next time it would dream, whether one is under way, and each project's own. */
  dream() {
    const d = this.dreamState();
    const now = Date.now();
    const projects = this.dreamThreads().map(({ project }) => {
      const p = d.projects?.[project];
      return { project, on: !p?.off, last: p?.last, running: d.pending?.project === project };
    });
    return { enabled: d.enabled, time: d.time, last: d.last, next: d.enabled ? nextRun({ kind: "daily", time: d.time }, now) : undefined, running: !!d.pending, projects };
  }

  /** With `project`, only whether that one's thread dreams. */
  setDream(p: { enabled?: unknown; time?: unknown; project?: unknown }) {
    const d = this.dreamState();
    if (p.project !== undefined) {
      const own = this.dreamOf(d, this.rulesKey(p.project)) as ProjectDream;
      if (p.enabled !== undefined) own.off = p.enabled ? undefined : true;
    } else {
      if (p.time !== undefined) {
        const s = cleanSchedule({ kind: "daily", time: p.time });
        if (!s || s.kind === "every") throw new Error("Choose a time like 03:00.");
        d.time = s.time;
      }
      if (p.enabled !== undefined) d.enabled = !!p.enabled;
      this.dreamRetryAt = undefined;
    }
    this.state.save();
    this.emit("routines", {});
    return this.dream();
  }
  /** Where a dream's result is kept: the project's, or the main chat's. */
  private dreamOf(d: DreamSetting, project: string | undefined): DreamSetting | ProjectDream {
    return project ? ((d.projects ??= {})[project] ??= {}) : d;
  }
  /** The projects' threads. */
  private dreamThreads(): { project: string; s: Session }[] {
    return this.threadRefs().flatMap((t) => (t.kind === "project" && t.project ? [{ project: t.project, s: t.s }] : []));
  }

  /** A thread (the main chat) can take a dream now: not at work or on a question, nothing queued. */
  private botIdle(s = this.bot()): boolean {
    if (!s) return true;
    if (this.state.state.queue?.[s.id]?.length) return false;
    if (s.term.state !== "live") return true;
    const st = this.viewState(s);
    return (st === "idle" || st === "done") && !s.prompt && !s.pendingPrompt;
  }

  /** What a thread's dream has to go by since `since`: null when nothing happened there. The main chat: its own
   * messages and the topics', and the workers of no project. A project's: its workers (its messages are in its
   * own conversation). */
  private dreamDigestOf(project: string | undefined, since: number): string | null {
    const refs = this.threadRefs();
    const own = refs.filter((t) => (project ? t.kind === "project" && t.project === project : t.kind !== "project"));
    const threads: DigestThread[] = [];
    for (const t of own) {
      const v = this.view(t.s);
      if (v.activityMs <= since) continue;
      this.unshelve(t.s);
      const after = t.s
        .list()
        .filter((it: ChatItem): it is Extract<ChatItem, { kind: "user" | "assistant" }> => (it.kind === "user" || it.kind === "assistant") && !!it.text?.trim() && !isDreamt(it) && (!it.ts || Date.parse(it.ts) > since));
      // Only the dream's own turn since then: nothing happened here.
      if (!after.length) continue;
      threads.push({
        title: t.kind === "general" ? "Shepherd" : (t.title ?? v.title),
        key: t.kind === "general" ? "inbox" : (t.project ?? t.title ?? t.id.slice(0, 8)),
        activityMs: v.activityMs,
        messages: after.slice(-4).map((it) => ({ role: it.kind, text: it.kind === "user" ? ownWords(it.text) : it.text })),
      });
    }
    const workers: DigestWorker[] = [];
    for (const s of this.sessions.values()) {
      if (!this.ours(s.term.labels)) continue;
      const at = s.term.labels?.[L.project] ?? this.placeKey(s, undefined);
      if (project ? !own.some((t) => t.s === this.noteTarget({ worker: s.id, dispatcher: this.ours(s.term.labels), project: at }, refs)?.s) : !!at) continue;
      const v = this.view(s);
      const started = v.createdMs > since;
      const settled = v.activityMs > since && ["idle", "done", "error", "ended"].includes(v.state);
      if (!started && !settled) continue;
      workers.push({ title: v.title, project: s.term.labels?.[L.project] ?? v.project, state: v.state, started, reply: s.lastText });
    }
    if (!project) {
      // (A line another thread noted about the user is news here too.)
      const noted = !threads.length && !workers.length && hasNotes({ ...readNotes(botDir()), "PROJECTS.md": "" }) && (statSync(join(botDir(), "MEMORY.md"), { throwIfNoEntry: false })?.mtimeMs ?? 0) > since;
      return noted ? "MEMORY.md has new lines." : dreamDigest(threads, workers);
    }
    return dreamDigest([], workers) ?? (threads.length ? "Its workers did nothing new; this conversation went on." : null);
  }

  /** The notes' move under way, seen at work (as a dream's). */
  private moveSawWork = false;
  /** Each tick until it is done: move Shepherd's notes to the layout of today (see notes.ts). */
  async tickNotes(now = Date.now()) {
    const m = (this.state.state.notes ??= {});
    if (m.tell) return this.tellNotes(now);
    if (m.layout === NOTES_LAYOUT) return;
    if (m.pending) return this.checkNotes(now);
    const dir = botDir();
    // Nothing written (or no Shepherd yet): what it writes from now on is as its guide says.
    if (!hasNotes(readNotes(dir))) return this.notesMoved();
    const s = this.bot();
    if (!s || (m.retryAt ?? 0) > now || this.dreaming || this.dreamState().pending || this.dreamState().night) return;
    // Stopped by the user: when they start it. Asleep: the message wakes it.
    if (s.term.state !== "live" && !this.state.state.asleep?.includes(s.id)) return;
    // Its guide first (applyGuide restarts it): it says what goes where.
    if (!this.guideWritten || (s.term.state === "live" && s.createdMs < guideMs())) return;
    if (!this.botIdle() || s.waking || now - this.lastUserActivity < MOVE_QUIET_MS) return;
    keepOldNotes(dir);
    m.pending = { id: s.id, at: now, turn: s.term.turn ?? 0 };
    m.tries = (m.tries ?? 0) + 1;
    this.moveSawWork = false;
    this.state.save();
    try {
      await this.send(s.id, moveMessage(cliPath()));
    } catch (e) {
      this.notesFailed(now, (e as Error).message);
    }
  }
  private checkNotes(now: number) {
    const m = this.state.state.notes!;
    const p = m.pending!;
    const s = this.sessions.get(p.id);
    const st = s ? this.viewState(s) : "ended";
    // Not typed in yet (its CLI still starts): it hasn't begun. A CLI started anew counts from 0.
    const waits = !!s?.pendingPrompt || !!s?.waking || !!this.state.state.queue?.[p.id]?.some((q) => q.text.startsWith("[ADE] Your notes move"));
    if (waits && now - p.at < DREAM_TIMEOUT_MS) return;
    if (st === "working" || st === "starting") this.moveSawWork = true;
    if ((s?.term.turn ?? 0) < p.turn) p.turn = s?.term.turn ?? 0;
    const resting = !s || s.term.state !== "live" || ((st === "idle" || st === "done") && !s.prompt);
    if (!(resting && (this.moveSawWork || (s?.term.turn ?? 0) !== p.turn)) && now - p.at < DREAM_TIMEOUT_MS) return;
    const kept = this.state.state;
    const known = [...(kept.projects ?? []).map((x) => x.path), ...(kept.worktrees ?? []).map((w) => w.repo), ...Object.values(kept.remoteWorkers ?? {}).map((w) => w.project ?? "")]
      // (Throwaway folders in /tmp are no projects to keep notes on.)
      .filter((x) => !/^\/(private\/)?tmp\//.test(x))
      .filter((x) => !!projectKey(x))
      .map((x) => basename(x));
    const problem = moveProblem(readNotes(tryNotesDir(botDir())), readNotes(botDir()), [...new Set(known)]);
    if (!problem) return this.notesMoved();
    const files = restoreOldNotes(botDir(), now);
    this.notesFailed(now, problem);
    m.tell = { problem, files, again: m.layout !== NOTES_LAYOUT };
    this.state.save();
    this.tellNotes(now);
  }
  private notesToldMs = 0;
  /** Shepherd hears that its move was undone, once it runs and rests. */
  private tellNotes(now: number) {
    const m = this.state.state.notes!;
    const s = this.bot();
    const tell = m.tell;
    if (!tell || !s || s.term.state !== "live" || !this.botIdle() || s.waking) return;
    m.tell = undefined;
    this.notesToldMs = now;
    this.state.save();
    this.send(s.id, moveFailedMessage(tell.problem, tell.files, tell.again)).catch((e) => {
      m.tell = tell;
      this.state.save();
      this.emit("log", `notes: ${e.message}`);
    });
  }
  private notesMoved() {
    this.state.state.notes = { layout: NOTES_LAYOUT };
    this.state.save();
  }
  /** The old notes are in place: once more later, then they stay as they are. */
  private notesFailed(now: number, error: string) {
    const m = this.state.state.notes!;
    m.pending = undefined;
    m.error = error;
    if ((m.tries ?? 0) >= MOVE_TRIES) m.layout = NOTES_LAYOUT;
    else m.retryAt = now + MOVE_RETRY_MS;
    this.state.save();
    this.emit("log", `notes not moved: ${error}`);
  }

  /** Each tick: end a dream under way, else the next of tonight's, else begin the night when it's due and the
   * user is away. */
  async tickDream(now = Date.now()) {
    if (this.dreaming || this.state.state.notes?.pending) return;
    // Just told that its move was undone: that turn isn't the dream's.
    if (this.state.state.notes?.tell || now - this.notesToldMs < 60_000) return;
    const d = this.dreamState();
    if (d.pending) return this.checkDream(now);
    if (d.night) return this.nextDream(now);
    const step = dreamStep(d, now, { lastUserActivity: this.lastUserActivity, retryAt: this.dreamRetryAt });
    if (step.do === "none") return;
    if (step.do === "wait") {
      this.dreamRetryAt = step.retryAt;
      return;
    }
    this.dreamRetryAt = undefined;
    if (step.do === "skip") {
      d.last = { at: now, ok: true, skipped: step.skipped };
      this.state.save();
      this.emit("routines", {});
      return;
    }
    await this.startNight(now);
  }

  /** The app's Dream Now: the whole night, or one project's thread alone. */
  async dreamNow(project?: unknown, now = Date.now()) {
    if (project !== undefined) return this.runDream(now, { force: true, project: this.rulesKey(project) });
    if (this.dreamState().pending) throw new Error("Shepherd is dreaming already.");
    if (!this.botIdle()) throw new Error("Shepherd is busy; it dreams once it rests.");
    await this.startNight(now, true);
    return this.dreamState().last;
  }

  /** The main chat dreams, then each project's thread that had news (they share PROJECTS.md: one at a time). */
  private async startNight(now: number, forced = false) {
    const d = this.dreamState();
    const left = this.leads ? [] : [""];
    for (const { project } of this.dreamThreads()) {
      const own = this.dreamOf(d, project);
      own.since ??= d.since ?? now - 86_400_000;
      if (!(own as ProjectDream).off && this.dreamDigestOf(project, own.since)) left.push(project);
    }
    d.night = { at: now, left, ...(forced ? { forced: true as const } : {}) };
    backupMemory(botDir(), localDate(now));
    this.state.save();
    await this.nextDream(now);
  }

  /** The first of tonight's threads that rests. One at work is looked at again on the next tick, until it is
   * given up for the night. */
  private async nextDream(now: number) {
    const d = this.dreamState();
    const night = d.night!;
    const drop = (k: string) => (night.left = night.left.filter((x) => x !== k));
    // Turned off meanwhile.
    if (!d.enabled && !night.forced) night.left = [];
    else if (now - night.at >= GIVE_UP_MS) for (const k of night.left) (this.dreamOf(d, k).last = { at: now, ok: true, skipped: "busy" }), drop(k);
    // Back at the Mac meanwhile: the rest waits until they are away again.
    else if (!night.forced && now - this.lastUserActivity < AWAY_MS) return;
    for (const k of night.left) {
      const s = k ? this.dreamThreads().find((t) => t.project === k)?.s : this.bot();
      // Its thread is gone, turned off since, or stopped by the user.
      if (k && (!s || d.projects?.[k]?.off || (s.term.state !== "live" && !this.state.state.asleep?.includes(s.id)))) {
        drop(k);
        continue;
      }
      if (s?.waking || !this.botIdle(s)) continue;
      drop(k);
      // Dreamt meanwhile, by itself (its Tidy Now).
      if ((this.dreamOf(d, k).last?.at ?? 0) > night.at) continue;
      try {
        await this.runDream(now, { force: !k && night.forced, project: k || undefined });
      } catch (e) {
        this.dreamOf(d, k).last = { at: now, ok: false, error: (e as Error).message };
      }
      if (d.pending) break;
    }
    if (!night.left.length && d.night === night) d.night = undefined;
    this.state.save();
    this.emit("routines", {});
  }

  /** One dream: the main chat's, or a project's thread's (`force`: even with nothing new). */
  async runDream(now = Date.now(), o: { force?: boolean; project?: string } = {}) {
    const d = this.dreamState();
    if (d.pending || this.dreaming || this.state.state.notes?.pending) throw new Error("Shepherd is dreaming already.");
    const thread = o.project ? this.dreamThreads().find((t) => t.project === o.project)?.s : undefined;
    if (o.project && !thread) throw new Error(`The project “${o.project}” has no thread yet.`);
    if (!this.botIdle(thread ?? this.bot())) throw new Error("Shepherd is busy; it dreams once it rests.");
    this.dreaming = true;
    const own = this.dreamOf(d, o.project);
    try {
      const digest = this.dreamDigestOf(o.project, own.since ?? now - 86_400_000);
      if (!digest && !o.force) {
        own.last = { at: now, ok: true, skipped: "quiet" };
        this.state.save();
        this.emit("routines", {});
        return own.last;
      }
      const date = localDate(now);
      // (Started anew for it, its CLI counts turns from 0: a reply not read yet is marked so first.)
      const was = thread ? undefined : this.bot();
      const unread = !!was && was.term.state !== "live" && this.view(was).unread;
      const s = thread ?? this.need((await this.ensureBot()).id);
      if (unread) this.markUnread(s.id);
      if (!existsSync(join(dreamsDir(botDir()), date))) backupMemory(botDir(), date);
      keepBefore(botDir());
      const text = dreamMessage(date, digest, o.project);
      d.pending = { id: s.id, date, at: now, turn: s.term.turn ?? 0, ...(o.project ? { project: o.project } : {}) };
      own.last = { at: now, ok: true };
      this.dreamSawWork = false;
      this.state.save();
      try {
        if (this.viewState(s) === "starting") this.queueMessage(s.id, text);
        else await this.send(s.id, text);
      } catch (e) {
        d.pending = undefined;
        own.last = { at: now, ok: false, error: (e as Error).message };
      }
      this.state.save();
      this.emit("routines", {});
      return own.last;
    } finally {
      this.dreaming = false;
    }
  }

  /** A dream under way: once its turn ended (or it ran 30 min), put back what it emptied or cut
   * by more than 80%, and keep its "Dreamt:" line. */
  private checkDream(now: number) {
    const d = this.dreamState();
    const p = d.pending!;
    const s = this.sessions.get(p.id);
    // Not typed in yet: it is queued, or the thread is being woken for it.
    const waits = !!s?.pendingPrompt || !!s?.waking || !!this.state.state.queue?.[p.id]?.some((m) => isDreamText(m.text));
    if (waits && now - p.at < DREAM_TIMEOUT_MS) return;
    const st = s ? this.viewState(s) : "ended";
    if (st === "working") this.dreamSawWork = true;
    // (A CLI started anew counts its turns from 0.)
    if ((s?.term.turn ?? 0) < p.turn) p.turn = s?.term.turn ?? 0;
    const resting = !s || s.term.state !== "live" || ((st === "idle" || st === "done") && !s.prompt);
    const ended = resting && (this.dreamSawWork || (s?.term.turn ?? 0) !== p.turn);
    // (Still at it after its time: the next one would write over the same file.)
    if (!ended && now - p.at < (st === "working" ? GIVE_UP_MS : DREAM_TIMEOUT_MS)) return;
    // (One begun by the version before has its copy in the night's folder.)
    const from = [beforeDir(botDir()), join(dreamsDir(botDir()), p.date)].find((x) => existsSync(x));
    const back = from ? restoreShrunk(botDir(), from) : [];
    if (from && !back.includes("PROJECTS.md")) {
      const lost = restoreSections(botDir(), from, this.projectKeys(), p.project);
      if (p.project && lost.includes(p.project)) back.push("PROJECTS.md");
      else if (lost.length) this.emit("log", `dream: put back the notes of ${lost.join(", ")}`);
    }
    // (In any reply since it began: a worker's note may have been answered after it. One from another
    // night is no sign that this one did anything.)
    const summary = s
      ?.list()
      .flatMap((it) => (it.kind === "assistant" && !(it.ts && Date.parse(it.ts) < p.at) ? [dreamSummary(it.text)] : []))
      .findLast(Boolean);
    const done = !back.length && !!summary;
    const own = this.dreamOf(d, p.project);
    own.last = { at: p.at, ok: done, summary, ...(back.length ? { error: `${back.join(" and ")} shrank too much; restored` } : done ? {} : { error: "It ended before the notes were done" }) };
    // Only a dream that was done moves on: the next one goes through this day again.
    if (done) own.since = now;
    d.pending = undefined;
    this.dreamSawWork = false;
    this.state.save();
    this.emit("routines", {});
  }

  /** Every agent as the bot reads it. */
  async overview() {
    const trees = await this.worktrees();
    return this.list()
      .filter((a) => a.role !== "bot")
      .map((a) => {
        const w = a.worktree ? trees.find((t) => t.id === a.worktree!.id) : undefined;
        return {
          id: a.id,
          title: a.title,
          harness: a.providerLabel,
          ...standsFor(a),
          unread: a.unread,
          project: a.project,
          folder: a.cwd,
          worktree: w ? { branch: w.branch, ...w.status } : undefined,
          role: a.role,
          dispatchedByBot: !!a.dispatched,
          // Its worker now: one the user took over isn't, one they handed over is.
          yours: this.shepherds(this.need(a.id)),
          // In a team of its own (the user's swarm), which its coordinator runs.
          swarm: a.swarm ? `@${a.swarm.name} in “${this.swarms.need(a.swarm.id).title}”` : undefined,
          waitingFor: a.prompt ? { question: a.prompt.question, options: a.prompt.options.map((o, i) => `${i + 1}. ${o.label}`) } : undefined,
          lastReply: a.lastText,
          activity: new Date(a.activityMs).toISOString(),
        };
      });
  }

  /** One agent's state and its latest chat rows. What it said since its last prompt is whole: the
   * bot reads a worker's reply here, and would ask the worker for whatever is missing. The rest is
   * shortened, unless `full` (a step's output stays bounded: it can be megabytes). `shortened` is
   * always there: a reply without it is from an older core (see ids.ts). */
  inspect(id: string, n = 20, full = false) {
    const s = this.need(this.resolve(id));
    this.unshelve(s);
    const v = this.view(s);
    const all: ChatItem[] = s.list();
    const prompted = all.findLastIndex((it) => it.kind === "user");
    const from = Math.max(0, all.length - Math.max(1, Math.min(200, n)));
    let cut = false;
    const short = (text: string, max: number) => {
      const t = snippet(text, max);
      if (t !== text.trim()) cut = true;
      return t;
    };
    const row = (it: ChatItem, i: number) => {
      if (it.kind === "tool") {
        // Kept only in part by the transcript's reader already.
        if ((it.resultChars ?? 0) > (it.result?.length ?? 0)) cut = true;
        return { kind: "step", title: it.title, status: it.status, output: it.result ? short(it.result, full ? 20_000 : 400) : undefined };
      }
      if (it.kind === "user" || it.kind === "assistant") return { kind: it.kind, text: short(it.text, full || (it.kind === "assistant" && i > prompted) ? Infinity : 2000) };
      return { kind: it.kind, text: short((it as any).text ?? "", full ? Infinity : 300) };
    };
    // The latest rows, and before them whatever else it said this turn (and, in full, its prompt) (findings, then many steps).
    const items = all.flatMap((it, i) => (i >= from || (full && i === prompted) || (it.kind === "assistant" && i > prompted) ? [row(it, i)] : []));
    return {
      id: v.id,
      title: v.title,
      harness: v.providerLabel,
      ...standsFor(v),
      folder: v.cwd,
      worktree: v.worktree ? { branch: v.worktree.branch, repo: v.worktree.repo } : undefined,
      prompt: s.prompt ? { key: questionKey(s.prompt), question: s.prompt.question, options: s.prompt.options.map((o, i) => `${i + 1}. ${o.label}`) } : undefined,
      shortened: cut ? (full ? "Long step output is shortened." : "Text with “… [N chars] …” is shortened here; add --full for all of it.") : false,
      items,
    };
  }

  /** What the bot may type into an agent: only to a coding agent (not a shell, a worktree's
   * setup or server, or itself), and never a CLI's shell escape ("!cmd"), which would run
   * without the prompt the bot's own commands get. */
  checkBotMessage(id: string, text: string) {
    const s = this.need(id);
    if (s.provider === "shell") throw new HcError("The bot can't type into a terminal; only into Claude Code, Codex, Pi or Antigravity.", "refused");
    const role = s.term.labels?.[L.role];
    if (role) throw new HcError(role === "bot" ? "The bot can't type into itself or another of its threads; hand a project's thread a note with `ade thread route`." : `The bot can't type into a worktree's ${role}.`, "refused");
    checkBotText(text);
  }

  /** Answer a worker's question by its option's number. `key`: which question, as `inspect` gave it.
   * Empty: the command was given none, and is told to. Missing: a command from before there were keys
   * (a Mac not updated yet), answered as it always was. */
  async answer(id: string, option: number, key?: string) {
    const s = this.need(this.resolve(id));
    const o = s.prompt?.options[option - 1];
    if (!o) throw new Error(s.prompt ? `There is no option ${option}.` : "It isn't waiting for an answer.");
    const now = questionKey(s.prompt!);
    if (key !== undefined && key !== now) throw new HcError(key ? "It asks something else now. `ade inspect` it again before you answer." : "Say which question you answer: `ade answer <id> <option number> --question <key>`, with prompt.key from `ade inspect`.", "stale_prompt");
    await this.keys(s.id, o.keys, o.label, undefined, s.prompt!.question);
    return { answered: o.label };
  }

  /** The project of the folder a worker is in: for one started before its project was kept with it. */
  private placeKey(s: Session, handed?: string): string | undefined {
    const wt = this.worktreeOf(s);
    // (A scratch folder is no project, whatever an older version kept for one handed over.)
    if (!wt && this.isScratch(s.term.cwd)) return undefined;
    return handed ?? (projectKey(wt?.repo ?? s.term.cwd) ?? undefined);
  }

  /** Tell the bot about its workers: a turn that ended, a question, a failure, an exit. Each change
   * once; the first look at a worker only records where it is. */
  private followWorkers() {
    let threads: ReturnType<AgentManager["threadRefs"]> | undefined;
    for (const s of this.sessions.values()) {
      // Taken over by the user: no longer Shepherd's worker.
      const by = this.isReleased(s.id) ? undefined : this.ours(s.term.labels);
      // One handed over to Shepherd is followed as its own worker, for its project's thread.
      const handed = this.state.state.managed?.[s.id];
      if (!by && !handed) continue;
      // (Kept, so that what Shepherd told it is never taken for the user's words: see saidBefore.)
      if (by && s.sessionId && !this.state.state.workerSessions?.includes(s.sessionId)) this.state.state.workerSessions = [...(this.state.state.workerSessions ?? []), s.sessionId].slice(-3_000);
      // Snoozed (its CLI stopped while idle): not news; the bot heard its result already.
      if (this.state.state.asleep?.includes(s.id) && this.viewState(s) === "ended") continue;
      // Its transcript is still being read (a core just started): whether it waits isn't known yet.
      if (s.tail?.behind) continue;
      threads ??= this.threadRefs();
      // (One that a paired Mac's Shepherd started is that one's news, not a leader's here.)
      const to = by?.startsWith("hub:") && !handed ? undefined : this.lookTarget(s.id, threads) ?? this.noteTarget({ worker: s.id, dispatcher: by, project: s.term.labels?.[L.project] ?? this.placeKey(s, handed?.project) }, threads);
      this.followOne(s.id, this.waitsOnHelpers(s) ? "working" : this.viewState(s), s.term.turn ?? 0, to, (event) => {
        const v = this.view(s);
        return {
          title: v.title,
          where: v.worktree ? `${v.worktree.repoName} · ${v.worktree.branch}` : v.project,
          question: s.prompt?.question.split("\n")[0],
          reply: event === "blocked" ? undefined : s.lastText,
          shell: v.tasks?.some((t) => t.kind === "shell" && t.status === "running"),
          asked: this.askedElsewhere(by, to?.s.id, s.term.turn ?? 0, ownWords(s.firstUser()?.text ?? s.shelved?.firstUser?.text ?? "")),
        };
      });
    }
  }

  /** A worker the bot dispatched on another machine (the hub calls this on each of its changes):
   * the same rules and note as a local worker's, with the machine in "where". `heard` runs once
   * what the bot heard of it moves on (its machine is told it may rest). */
  followRemote(view: AgentView & { machine: string; machineState?: string }, machineName: string, heard?: () => void) {
    this.farSeen.set(view.id, { ...view, where: machineName });
    const look = this.openLook(view.id);
    if (look && view.state === "working") (look.worked = true), (look.rested = undefined);
    else if (look?.worked && !view.waiting && (view.state === "idle" || view.state === "done")) look.rested = true;
    if (view.machineState) return; // the hub's last copy, not news
    // (On its way to a leader there: whether that one has it is asked first.)
    if (Object.values(this.state.state.moves ?? {}).some((x) => x.gave?.includes(view.id))) return;
    if (view.asleep) return; // snoozed there: not news either
    const w = this.state.state.remoteWorkers?.[view.id] ?? this.state.state.managed?.[view.id];
    const from = w as { by?: string; task?: string } | undefined;
    const to = this.lookTarget(view.id, this.threadRefs()) ?? this.noteTarget({ worker: view.id, dispatcher: (w as { by?: string } | undefined)?.by, project: w?.project }, this.threadRefs());
    this.followOne(view.id, view.waiting ? "working" : view.state, view.turn ?? 0, to, (event) => ({
      title: view.title,
      where: `${machineName} · ${view.worktree ? `${view.worktree.repoName} · ${view.worktree.branch}` : view.project}`,
      question: view.prompt?.question.split("\n")[0],
      reply: event === "blocked" ? undefined : view.lastText,
      shell: view.tasks?.some((t) => t.kind === "shell" && t.status === "running"),
      // A view carries only a preview (an older core on that machine cuts it without a mark).
      cut: (view.lastText?.length ?? 0) >= PREVIEW_MAX,
      asked: this.askedElsewhere(from?.by, to?.s.id, view.turn ?? 0, from?.task),
    }), heard);
  }

  /** For a worker's first news, when it goes to a thread that didn't start it: who did, and the task. */
  private askedElsewhere(by: string | undefined, to: string | undefined, turn: number, task: string | undefined) {
    if (!by || !to || by === to || turn > 1 || !task?.trim()) return undefined;
    const t = this.threadRefs().find((x) => x.id === by);
    return t ? { from: t.kind === "general" ? "the main chat" : `“${t.title}”`, task } : undefined;
  }

  /** The thread a worker's note goes to (see routeThread), and whether it can read it now. */
  private noteTarget(w: { worker?: string; dispatcher?: string; project?: string }, threads: (ThreadRef & { s: Session })[]): { s: Session; listening: boolean } | undefined {
    // Started to answer another thread's question: that answer waits for it, whichever project it is in.
    const asked = this.state.state.asks?.find((a) => !a.note && a.workers?.some((x) => sameWorker(x, w.worker ?? "")))?.to;
    const id = threads.some((x) => x.id === asked) ? asked : routeThread(w, threads);
    const t = threads.find((x) => x.id === id);
    // While it answers another thread's question, news waits for the end of its turn: each has its own.
    const answers = this.state.state.asks?.some((a) => a.to === id && a.seen && !a.note);
    return t ? { s: t.s, listening: !!t.listening && !(answers && !this.atRest(t.s)) } : undefined;
  }

  private followOne(id: string, state: string, turn: number, to: { s: Session; listening: boolean } | undefined, describe: (e: WorkerEvent) => { title: string; where: string; question?: string; reply?: string; cut?: boolean; shell?: boolean; asked?: { from: string; task: string } }, heard?: () => void) {
    const listening = !!to?.listening;
    const seen = (this.state.state.botSeen ??= {});
    const was = seen[id];
    const record = () => {
      if (seen[id]?.state === state && seen[id]?.turn === turn) return;
      seen[id] = { state, turn };
      this.state.save();
      heard?.();
    };
    // The first look only records where the worker is.
    if (!was) return record();
    // What the bot heard moves on only while it can hear (live, and not stuck on a question of
    // its own) and once a note went through: a change it missed waits for it.
    if (!listening || this.noting.has(id) || (this.noteRetry.get(id)?.at ?? 0) > Date.now()) return;
    const event = workerEvent(was, state, turn);
    if (event === undefined || event === "record") return record();
    // What a look brings is told by itself, whenever its answer is there (settleLook).
    if (event !== "blocked" && this.openLook(id)) return record();
    this.noting.add(id);
    this.send(to!.s.id, wakeNote({ event, id, ...describe(event) }))
      .then(
        () => {
          record();
          this.noteRetry.delete(id);
        },
        (e) => {
          const wait = Math.min(60_000, (this.noteRetry.get(id)?.wait ?? 2_500) * 2);
          this.noteRetry.set(id, { at: Date.now() + wait, wait });
          this.emit("log", `bot note: ${e.message} (retrying in ${Math.round(wait / 1000)}s)`);
        },
      )
      .finally(() => this.noting.delete(id));
  }

  // ---- turns: checkpoints of the working tree, and git around the agent -----------------

  /** The snapshot being taken for an agent (one at a time). */
  private turnJobs = new Map<string, Promise<unknown>>();
  /** Agents seen working while their turn's start snapshot was still being taken. */
  private busyEarly = new Set<string>();

  private isBusy(s: Session) {
    const st = this.viewState(s);
    return st === "working" || st === "starting" || st === "blocked";
  }

  checkpointsOf(id: string): Checkpoint[] {
    return this.state.state.checkpoints?.[id] ?? [];
  }

  private job<T>(id: string, f: () => Promise<T>): Promise<T> {
    const p = f().finally(() => {
      if (this.turnJobs.get(id) === p) this.turnJobs.delete(id);
    });
    this.turnJobs.set(id, p);
    return p;
  }

  /** Snapshot the working tree as a turn begins (once per turn). If the last turn's end snapshot
   * is still being taken, this waits for it rather than starting mid-turn. */
  private async beginTurn(s: Session) {
    while (this.turnJobs.has(s.id)) await this.turnJobs.get(s.id)!.catch(() => {});
    const list = this.checkpointsOf(s.id);
    if (list.at(-1) && !list.at(-1)!.end) return;
    if (!existsSync(s.term.cwd)) return;
    this.busyEarly.delete(s.id);
    await this.job(s.id, async () => {
      const sha = await snapshot(s.term.cwd);
      if (!sha) return;
      const n = (list.at(-1)?.n ?? 0) + 1;
      await keep(s.term.cwd, checkpointRef(s.id, n, "start"), sha);
      const all = (this.state.state.checkpoints ??= {});
      const cp: Checkpoint = { n, start: sha, startMs: Date.now() };
      // Busy while the snapshot was taken: the turn may even be over already.
      if (this.busyEarly.delete(s.id) || this.isBusy(s)) cp.worked = true;
      const next = [...(all[s.id] ?? []), cp];
      // The latest 20 turns; older snapshots are let go.
      for (const old of next.splice(0, Math.max(0, next.length - 20))) {
        for (const k of ["start", "end", "undo"] as const) void drop(s.term.cwd, checkpointRef(s.id, old.n, k));
      }
      all[s.id] = next;
      this.state.save();
    });
  }

  /** Let go of an agent's checkpoints: refs and records. */
  private dropCheckpoints(id: string, cwd: string) {
    if (this.state.state.checkpoints?.[id]) delete this.state.state.checkpoints[id];
    if (existsSync(cwd)) void dropAll(cwd, id);
  }

  /** Close each turn with a snapshot when it ends; open one for a turn begun in the terminal. */
  private followTurns() {
    for (const s of this.sessions.values()) {
      if (s.provider === "shell" || s.term.labels?.[L.role]) continue;
      const busy = this.isBusy(s);
      if (this.turnJobs.has(s.id)) {
        if (busy) this.busyEarly.add(s.id);
        continue;
      }
      const open = this.checkpointsOf(s.id).at(-1);
      if (busy && (!open || open.end)) {
        void this.beginTurn(s).catch(() => {});
        continue;
      }
      if (!open || open.end) continue;
      if (busy) {
        if (!open.worked) {
          open.worked = true;
          this.state.save();
        }
        continue;
      }
      if (!open.worked) {
        // A message that never became a turn (refused, or still queued): after a while, forget it.
        if (Date.now() - open.startMs > 120_000) {
          void drop(s.term.cwd, checkpointRef(s.id, open.n, "start"));
          this.state.state.checkpoints![s.id] = this.checkpointsOf(s.id).filter((c) => c !== open);
          this.state.save();
        }
        continue;
      }
      void this.job(s.id, async () => {
        const sha = await snapshot(s.term.cwd);
        if (!sha) return;
        await keep(s.term.cwd, checkpointRef(s.id, open.n, "end"), sha);
        open.end = sha;
        open.endMs = Date.now();
        this.state.save();
        this.emit("turns", { id: s.id });
        void this.mapAfterTurn(s, open.start, sha, open.startMs).catch((e) => this.emit("log", `architecture: ${e?.message ?? e}`));
      }).catch((e) => this.emit("log", `checkpoint: ${e.message}`));
    }
  }

  /** Agents told that their last turn left the architecture map behind: the turn that answers says no more. */
  private mapAsked = new Set<string>();
  /** Agent → the gaps it was told of: none is said twice. */
  private mapTold = new Map<string, Set<string>>();
  /** What an agent's own steps named since `from` (paths, commands, patch headers), and whether the
   * user stopped it. */
  private stepsSince(s: Session, from: number): { text: string; stopped: boolean } {
    const out: string[] = [];
    let stopped = false;
    let asked = false;
    for (let i = s.order.length - 1, n = 0; i >= 0 && n < 3_000; i--, n++) {
      const it = s.items.get(s.order[i]!);
      if (!it) continue;
      // (Its ts is the CLI's clock, and the message comes a moment before the snapshot.)
      if (it.ts && Date.parse(it.ts) < from - 15_000) break;
      // (Stopped, and then told something else: that is the turn, and it wasn't stopped.)
      if (it.kind === "user") asked = true;
      if (it.kind === "system" && it.text === "Interrupted" && !asked) stopped = true;
      if (it.kind === "tool") out.push(it.detail ?? "", it.title, ...(it.diff ?? "").split("\n").filter((l) => l.startsWith("@@")));
    }
    return { text: out.join("\n"), stopped };
  }

  /** A turn is over: when it made something the project's architecture map has no place for (a file
   * in a folder no block has alone, a block left empty), its agent is asked to write it in, once.
   * Only what its own steps name counts: another agent in the folder, a pull or the user's editor
   * change files in the same while.
   * Everything else the map shows is read from the code, so ordinary turns ask nothing. Not a swarm's or Shepherd's
   * worker, whose end is already being told to another agent: their pane has the button. */
  private async mapAfterTurn(s: Session, from: string, to: string, since = 0) {
    if (this.mapAsked.delete(s.id)) return;
    if (this.state.state.prefs.archKeep === false || from === to) return;
    const managed = this.ours(s.term.labels) && !this.isReleased(s.id);
    if (managed || this.view(s).swarm) return;
    const at = await findMap(s.term.cwd);
    if (at.state !== "map") return;
    const steps = this.stepsSince(s, since);
    // (Stopped by the user: nothing starts it again but they.)
    if (steps.stopped) return;
    const named = (f: string) => steps.text.includes(f.split("/").slice(-2).join("/")) || (f === at.file && steps.text.includes(f));
    // (Files go with their folder: `rm -r src/old` names only that.)
    const folder = (f: FileChange) => f.state === "deleted" && f.path.includes("/") && steps.text.includes(f.path.slice(0, f.path.lastIndexOf("/")));
    const changes: FileChange[] = [];
    const breathe = breather();
    for (const f of await changedFiles(at.root, from, to)) {
      if ((f.state === "changed" && f.path !== at.file) || named(f.path) || folder(f)) changes.push(f);
      const wait = breathe();
      if (wait) await wait;
    }
    if (!changes.some((f) => f.state !== "changed" || f.path === at.file)) return;
    const checked = await checkMap(at.root, at.file!, at.text!, true);
    const told = this.mapTold.get(s.id) ?? new Set<string>();
    const left = causedBy(checked, changes).filter((p) => gapsOf(p).some((k) => !told.has(k)));
    if (!left.length) return;
    // Only an agent at rest, that may write: anything the user said since comes first.
    const v = this.view(s);
    if (s.term.state !== "live" || this.isBusy(s) || s.prompt || (v.queued?.length ?? 0) > 0 || /plan/i.test(v.modeLabel ?? "") || v.state === "error") return;
    this.mapAsked.add(s.id);
    for (const k of left.flatMap(gapsOf)) told.add(k);
    this.mapTold.set(s.id, told);
    await this.send(s.id, reminder(at.file!, left, checked.map)).catch((e) => (this.mapAsked.delete(s.id), Promise.reject(e)));
  }

  /** What a scope of an agent's work changed, from the folder of the map. */
  private async mapChanges(s: Session, root: string, scope: ArchScope) {
    const now = (from: string) => look(s.term.cwd, async (to, env) => ({ changes: await changedFiles(root, from, to, env), from }));
    if (scope === "turn") {
      const cp = this.checkpointsOf(s.id).at(-1);
      if (!cp) return null;
      return cp.end ? { changes: await changedFiles(root, cp.start, cp.end), from: cp.start } : now(cp.start);
    }
    const w = this.worktreeOf(s);
    const from = scope === "branch" && w ? await baseOf(w) : (await git(root, ["rev-parse", "--verify", "-q", "HEAD"]).catch(() => "")).trim();
    return from ? now(from) : null;
  }

  /** The architecture page: the map with what `scope` touched. `hash`: what the app has already. */
  async archView(id: string, p: { scope?: unknown; hash?: unknown; fresh?: unknown }) {
    const s = this.need(id);
    const scope: ArchScope = p.scope === "uncommitted" || p.scope === "branch" ? p.scope : "turn";
    const v = await archView(s.term.cwd, { fresh: p.fresh === true, diff: (root) => this.mapChanges(s, root, scope) });
    const r = { ...v, scope, branch: !!this.worktreeOf(s) };
    const hash = digest(r);
    return p.hash === hash ? { same: true as const, hash } : { ...r, hash };
  }
  /** The same for a workspace's folder, with no agent in it needed: marked is what isn't committed. */
  async archFolder(cwd: string, p: { hash?: unknown; fresh?: unknown }) {
    const v = await archView(cwd, {
      fresh: p.fresh === true,
      diff: async (root) => {
        // (No commit yet: all of it is uncommitted, set against an empty tree.)
        const from = (await git(root, ["rev-parse", "--verify", "-q", "HEAD"]).catch(() => "")).trim() || (await git(root, ["hash-object", "-t", "tree", "/dev/null"])).trim();
        return look(cwd, async (to, env) => ({ changes: await changedFiles(root, from, to, env), from }));
      },
    });
    const r = { ...v, scope: "uncommitted" as const, branch: false };
    const hash = digest(r);
    return p.hash === hash ? { same: true as const, hash } : { ...r, hash };
  }
  /** The message a press on the map sends an agent (the app sends it, as anything the user says). */
  archRequest(id: string, kind: "create" | "convert" | "update" | "tidy") {
    return this.archAsk(this.need(id).term.cwd, kind);
  }
  async archAsk(cwd: string, kind: "create" | "convert" | "update" | "tidy"): Promise<{ text: string }> {
    const at = await findMap(cwd);
    const c = at.state === "map" ? await checkMap(at.root, at.file!, at.text!, true) : undefined;
    return { text: archRequest(kind, cliPath(), c ?? (at.file ? { file: at.file, problems: [] } : undefined)) };
  }

  /** The turns an agent can look at: newest last. */
  turns(id: string) {
    this.need(id);
    return this.checkpointsOf(id).map(({ n, startMs, endMs, restored, end }) => ({ n, startMs, endMs, restored, running: !end }));
  }

  /** What a turn changed (the latest by default; a running one, up to now). */
  async turnDiff(id: string, n?: number): Promise<{ diff: string | null; turn?: number; running?: boolean; top: string }> {
    const s = this.need(id);
    const list = this.checkpointsOf(id);
    const cp = n ? list.find((c) => c.n === n) : list.at(-1);
    if (!cp) return { diff: "", top: "" };
    const to = cp.end ?? (await snapshot(s.term.cwd));
    if (!to) return { diff: null, top: "" };
    const [diff, top] = await Promise.all([snapshotDiff(s.term.cwd, cp.start, to), topOf(s.term.cwd)]);
    return { diff, turn: cp.n, running: !cp.end, top: top ?? "" };
  }

  /** Put the files the latest turn changed back as they were before it. Only when the turn is over
   * and no other live agent works in the same checkout. */
  async restoreTurn(id: string, n: number) {
    const s = this.need(id);
    const list = this.checkpointsOf(id);
    const cp = list.at(-1);
    if (!cp || cp.n !== n) throw new Error("Only the latest turn can be undone.");
    if (cp.restored) throw new Error("This turn is already undone.");
    if (!cp.end || this.isBusy(s)) throw new Error("Wait for the turn to end (or stop the agent) first.");
    const top = await topOf(s.term.cwd);
    const others = [];
    for (const o of this.sessions.values()) {
      if (o.id === s.id || o.term.state !== "live" || o.provider === "shell") continue;
      if (top && (await topOf(o.term.cwd)) === top) others.push(this.view(o).title);
    }
    if (others.length) throw new Error(`Other agents work in this checkout too (${others.join(", ")}): undoing could take back their changes.`);
    // Files changed again since the turn ended are never overwritten: restoreSnapshot refuses.
    const r = await restoreSnapshot(s.term.cwd, cp.start, cp.end, checkpointRef(id, cp.n, "undo"));
    cp.restored = true;
    this.state.save();
    this.emit("turns", { id });
    return r;
  }

  async repoState(id: string) {
    const s = this.need(id);
    const cwd = s.term.cwd;
    if (!existsSync(cwd)) return null;
    const at = Date.now();
    const st = await repoState(cwd);
    this.repoRead.set(cwd, { at, st });
    return st;
  }
  /** The state last read of a folder: the app asks for its pull request right after. */
  private repoRead = new Map<string, { at: number; st: Awaited<ReturnType<typeof repoState>> }>();

  async commit(id: string, paths: string[], message: string) {
    const s = this.need(id);
    const r = await commitFiles(s.term.cwd, paths, message);
    this.repoRead.clear();
    this.emit("worktrees", {});
    return r;
  }

  async push(id: string) {
    const r = await push(this.need(id).term.cwd);
    this.repoRead.clear();
    this.emit("worktrees", {});
    return r;
  }

  private prCache = new Map<string, { at: number; pr: PullRequest | null }>();
  /** The branch's pull request, asked of GitHub at most once a minute unless \`fresh\`. */
  async pullRequest(id: string, fresh = false): Promise<PullRequest | null> {
    const s = this.need(id);
    const read = this.repoRead.get(s.term.cwd);
    const st = !fresh && read && Date.now() - read.at < 3_000 ? read.st : await repoState(s.term.cwd);
    if (!st?.branch || !st.upstream || !st.gh) return null;
    const key = `${await topOf(s.term.cwd)}#${st.branch}`;
    const hit = this.prCache.get(key);
    // (A little under the minute the app asks at: a minute exactly would miss every other time.)
    if (hit && !fresh && Date.now() - hit.at < 50_000) return hit.pr;
    const pr = await pullRequest(s.term.cwd).catch(() => hit?.pr ?? null);
    this.prCache.set(key, { at: Date.now(), pr });
    return pr;
  }

  async createPullRequest(id: string, p: { title: string; body: string; draft?: boolean }) {
    const s = this.need(id);
    const st = await repoState(s.term.cwd);
    if (!st?.branch) throw new Error("Not on a branch.");
    if (!st.upstream || st.ahead > 0) await push(s.term.cwd);
    const w = this.worktreeOf(s);
    const r = await createPullRequest(s.term.cwd, { ...p, base: w?.baseBranch });
    this.prCache.clear();
    this.repoRead.clear();
    return r;
  }

  async discard(id: string, path: string) {
    const s = this.need(id);
    // Another agent mid-turn in the same checkout may be writing that file: not taken from under it.
    const top = await topOf(s.term.cwd);
    if (top)
      for (const o of this.sessions.values()) {
        if (o.id === s.id || o.term.state !== "live" || o.provider === "shell" || !this.isBusy(o)) continue;
        if ((await topOf(o.term.cwd)) === top) throw new Error(`“${this.view(o).title}” is working in this checkout: discard once its turn ends.`);
      }
    await discardFile(s.term.cwd, path);
  }
}

/** A terminal on a machine added to this herdr-core (its address is `machine/t7`), not this one's. */
export const onOtherMachine = (address: string | undefined) => !!address && address.includes("/");

/** The same question, read twice: a status line caught above it may have ticked ("✻ Working (12s)"). */
/** Whether a title is only the start of the message (Codex names its threads so; a fork adds "(fork)"). */
export function saysMessage(title: string, message: string | undefined): boolean {
  const flat = (s: string) => s.replace(/\s+/g, " ").trim();
  const t = flat(title).replace(/(?: \(fork\))+$/, "").replace(/…$/, "").trim();
  return !!message && !!t && flat(message).startsWith(t);
}

export function sameQuestion(a: string, b: string): boolean {
  return stillText(a) === stillText(b);
}
/** Without what ticks: a spinner at a line's start, and times ("59s" and "1m 0s" alike). */
const stillText = (q: string) => q.replace(/^[^\p{L}\p{N}$]+/gmu, "").replace(/\b\d+(\.\d+)?\s?(ms|s|m|h)\b( \d+(\.\d+)?\s?(ms|s|m|h)\b)*/g, "#");

const staleQuestion = () => new HcError("That question is no longer on screen.", "stale_prompt");
/** A question and its options in a few characters: the same while it only redraws. */
export function questionKey(p: PromptCard): string {
  return createHash("sha256").update([stillText(p.question), ...(p.id ? [p.id] : []), ...p.options.map((o) => o.label), ...(isAgyPlan(p) ? p.options[0]!.keys : [])].join("\n")).digest("hex").slice(0, 8);
}

/** A planned resume: not yet, send now, or too long past to send (over 12 hours: ADE was closed). */
export function resumeDue(at: number, now: number): "wait" | "send" | "stale" {
  if (at > now) return "wait";
  return now - at > 12 * 3_600_000 ? "stale" : "send";
}

/** Tools that wait on the user's answer: a plugin's question tool (Pi's ask_user_question and the
 * like) and the CLIs' own. */
const ASKING_TOOL = /^(ask[_-]?user[_-]?question|askuserquestion|ask[_-]?user|ask[_-]?question|request[_-]?user[_-]?input|ask)$/i;

/** The session's last running tool asks the user something, so a menu on screen is its question. */
function asksUser(s: Session): boolean {
  for (let i = s.order.length - 1, seen = 0; i >= 0 && seen < 40; i--, seen++) {
    const it = s.items.get(s.order[i]!);
    if (it?.kind !== "tool") continue;
    return it.status === "running" && ASKING_TOOL.test(it.name ?? "");
  }
  return false;
}

/** The session a Claude transcript says the conversation went on in (its last continued-in record). */
export function claudeContinuedIn(file: string): string | undefined {
  try {
    const st = statSync(file);
    const fd = openSync(file, "r");
    try {
      const n = Math.min(st.size, 64 * 1024);
      const buf = Buffer.alloc(n);
      readSync(fd, buf, 0, n, st.size - n);
      const lines = buf.toString("utf8").split("\n").filter((l) => l.includes('"continued-in"'));
      const id = lines.length ? JSON.parse(lines[lines.length - 1]!)?.continuedInSessionId : undefined;
      return typeof id === "string" && /^[\w-]{1,80}$/.test(id) ? id : undefined;
    } finally {
      closeSync(fd);
    }
  } catch {
    return undefined;
  }
}
