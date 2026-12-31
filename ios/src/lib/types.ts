// The Mac core's data model, copied from app/src/lib/core.ts (types only: the phone never spawns a
// core). Keep in step with the Mac app; the phone reads these over the relay.
export type ProviderId = "claude" | "codex" | "pi" | "agy" | "shell";

/** Each harness's name, as the core also reports it (`providerLabel`). */
export const PROVIDER_LABEL: Record<ProviderId, string> = { claude: "Claude Code", codex: "Codex", pi: "Pi", agy: "Antigravity", shell: "Terminal" };
export type AgentState = "starting" | "idle" | "working" | "blocked" | "done" | "error" | "ended";

export interface PromptOption {
  /** A checkbox row: its keys toggle it. */
  checked?: boolean;
  label: string;
  detail?: string;
  keys: string[];
  /** A row the user types an answer into (Claude Code's "Type something else"). */
  input?: boolean;
  selected?: boolean;
}

export interface PromptCard {
  /** Which asking this is: the same words asked again are another. An answer says it back (`ask`). */
  id?: string;
  question: string;
  options: PromptOption[];
  hint?: string;
  /** With checkbox options: the row that sends them, and the keys that press it. */
  submit?: { label: string; keys: string[] };
}

export interface QueuedMessage {
  key: string;
  text: string;
  images: string[];
  ms: number;
}

export interface Agent {
  id: string;
  terminal: string;
  provider: ProviderId;
  providerLabel: string;
  cwd: string;
  project: string;
  /** Works in a scratch folder (~/.ade/scratch), not a project. */
  scratch?: boolean;
  title: string;
  /** The swarm it is in; `ask`: on its coordinator, what a member asks the user. */
  swarm?: { id: string; name: string; quiet?: boolean; ask?: string };
  /** One of Shepherd's threads whose reply asks the user to choose, not answered yet. */
  asks?: string;
  /** What it asks, when it asks with options. */
  asksWhat?: string;
  /** It looks into something for one of Shepherd's threads; `done`: the thread has what it found. */
  look?: { question: string; done?: true; survey?: true };
  /** Claude Code goes on by itself when a helper of its own reports. */
  waiting?: boolean;
  /** Its turn is over, but this, which it started, still runs. */
  waitsFor?: { kind: "agent" | "shell"; title: string; n: number; sinceMs?: number; told?: boolean };
  /** No one has written to it yet: listed only while its chat is open. */
  blank?: boolean;
  /** Shepherd's: handed over to it, or a worker it dispatched not taken over. */
  managed?: boolean;
  state: AgentState;
  statusKind?: string | null;
  statusMsg?: string;
  /** What the CLI's status line says it is doing now ("Unraveling…", "Planning the fix"). */
  activity?: string;
  /** While it works: its latest step this turn. */
  step?: string;
  turn: number;
  unread: boolean;
  pinned?: boolean;
  /** When ADE sends it "continue" (its usage limit resets then). */
  resumeAtMs?: number;
  workingSinceMs?: number;
  /** Messages ADE holds until the turn ends. */
  queued?: QueuedMessage[];
  createdMs: number;
  activityMs: number;
  sessionId?: string;
  exitCode?: number | null;
  /** Its CLI quit as it started: what it said. */
  exitReason?: string;
  prompt?: PromptCard | null;
  lastText?: string;
  items: number;
  /** Its first message waits for the worktree's setup. */
  firstWaiting?: boolean;
  /** The first message while it waits for the CLI: the chat shows it at once. */
  firstText?: string;
  /** Some message of the user's has gone to the CLI. */
  sentAny?: boolean;
  /** Shepherd stopped its CLI after it sat idle; a message wakes it. */
  asleep?: boolean;
  /** The model and mode it was started with. */
  model?: string;
  modeLabel?: string;
  /** Its reasoning effort (a level id): what its screen last showed, else what it was started with. */
  effort?: string;
  /** Codex started on the fast service tier. */
  fast?: boolean;
  /** A goal it pursues (/goal); an achieved one shows until the next message or a clear. */
  goal?: { text: string; status: "active" | "paused" | "achieved" };
  /** Codex is in Plan mode. */
  plan?: boolean;
  /** Its to-do list as the latest to-do call left it (`current`: written this turn). */
  todos?: { items: TodoItem[]; toolId: string; done: number; total: number; current: boolean; stale?: boolean };
  /** How full the model's context is, from the transcript. */
  usage?: Usage;
  /** Claude Code: the model a /model chose since its last reply (which names its model in `usage`). */
  modelChoice?: { id?: string; label: string };
  /** The worktree it works in (its own checkout and branch, under ~/.ade/worktrees). */
  worktree?: { id: string; branch: string; repo: string; repoName: string; path: string };
  /** A terminal ADE runs for its worktree (its setup, or one of its servers), or the personal bot. */
  role?: "setup" | "service" | "bot" | "script";
  /** The bot started it. */
  dispatched?: boolean;
  /** Which of the bot's threads did. */
  by?: string;
  /** The project it was started for, as its thread's key. */
  workProject?: string;
  /** One of Shepherd's threads (role "bot"): the General one (the Inbox), a project's (its key),
   * or one on a topic. A bot from an older core has none: it is the General thread. */
  thread?: { kind: "general" | "project" | "custom"; project?: string };
  /** The machine it runs on: "local" (or absent, from an older core) is this Mac; else a machine's
   * slug, and its id is namespaced ("buildbox:1a2b…"). */
  machine?: string;
  /** Its machine is out of reach: this is the hub's last copy of it. */
  machineState?: "offline";
}

/** Where a machine stands, as the hub reports it; "local" is this Mac. */
export type MachineState = "local" | "connecting" | "online" | "offline" | "revoked" | "incompatible" | "removing";
/** What a machine's agents can do on this Mac: all false for a remote one (its files aren't here). */
export interface MachineCaps {
  reveal: boolean;
  openIn: boolean;
  pickers: boolean;
  clipboard: boolean;
}
/** This Mac, or another machine paired over the relay (`machines.list`, the `machines` event). */
export interface Machine {
  slug: string;
  name: string;
  state: MachineState;
  error?: string;
  /** When it entered this state (ms). */
  since?: number;
  lastSeenMs?: number;
  rttMs?: number;
  os?: string;
  arch?: string;
  core?: string;
  hc?: string;
  hcConnected?: boolean;
  /** The machine's key, and this Mac's key for it ("sha256:…"). */
  fingerprint?: string;
  deviceFingerprint?: string;
  /** This Mac's device id on the machine ("d_7f3a…"), which `ade-core serve devices rm` takes. */
  device?: string;
  relay?: { endpoint: string; useTls: boolean };
  caps: MachineCaps;
}
/** What a pairing link says, before it is used (`machines.parse`). */
export interface PairPreview {
  name: string;
  relay: { endpoint: string; useTls: boolean };
  fingerprint: string;
  expMs: number;
}

export interface Worktree {
  /** "local" or absent: on this Mac; else the machine's slug (and the id is namespaced). */
  machine?: string;
  id: string;
  repo: string;
  repoName: string;
  path: string;
  branch: string;
  base: string;
  baseBranch?: string;
  newBranch: boolean;
  createdMs: number;
  status?: { dirty: number; ahead: number; merged: boolean; exists: boolean; detached?: boolean };
}

/** One item of an agent's to-do list; `active` is what it says while doing it. */
export interface TodoItem { id?: string; text: string; active?: string; status: "pending" | "in_progress" | "completed" }

/** One agent of a Claude Code workflow run. */
export interface WorkflowAgent { id: string; label: string; phase?: string; state: "running" | "done" | "error"; tools?: number; last?: string; tokens?: number; durationMs?: number }

/** A Claude Code Workflow run, on its tool row (its result is the row's `result`). */
export interface WorkflowRun {
  name: string;
  summary?: string;
  runId?: string;
  taskId?: string;
  dir?: string;
  status: "starting" | "running" | "completed" | "failed" | "killed" | "stopped";
  phases: { title: string; detail?: string }[];
  agents: WorkflowAgent[];
  durationMs?: number;
  tokens?: number;
  toolCalls?: number;
  startMs?: number;
  final?: boolean;
}

/** The sub-agent a row started: "claude:<agentId>" or "codex:<thread>"; its chat opens in a sheet. */
export interface SubRef {
  ref: string;
  type?: string;
  name?: string;
  depth?: number;
  status?: "running" | "done" | "stopped";
  tokens?: number;
  durationMs?: number;
}

/** A sub-agent chat's header (`chat.subagent`); `missing`: no transcript written yet. */
export interface SubHeader extends SubRef {
  title: string;
  description?: string;
  model?: string;
  phase?: string;
  missing?: boolean;
}

export type ChatItem =
  // A remote agent's image path is "" until the hub has fetched it; a later chat.items fills it in.
  // `dream`: Shepherd's nightly dream (its night), which ADE sent: a quiet note, not a bubble.
  | { id: string; kind: "user"; text: string; ts?: string; images?: number; imagePaths?: string[]; from?: "parent"; dream?: string; swarm?: { kind: "start" | "brief" | "posts"; posts?: { seq: number; from: string; text: string }[] } }
  /** `summary`: Claude Code kept only a summary of what was said here. */
  | { id: string; kind: "assistant"; text: string; summary?: true; ts?: string }
  | { id: string; kind: "thinking"; text: string; ts?: string }
  | { id: string; kind: "tool"; name: string; title: string; detail?: string; diff?: string; status: "running" | "done" | "error"; result?: string; resultChars?: number; /** How long it ran. */ ms?: number; progress?: { tools: number; last?: string }; workflow?: WorkflowRun; todos?: TodoItem[]; sub?: SubRef; ts?: string }
  | { id: string; kind: "system"; text: string; tone?: "info" | "warn" | "error" | "recap"; ts?: string }
  | { id: string; kind: "command"; text: string; output?: string; ts?: string };

/** An agent's token use, from its transcript. `input` is input not read from a cache (cache writes
 * included), `cached` what was; `lastCache` the latest request's cached share (0–1); `tools` the
 * conversation's tool calls. */
export interface Usage {
  context: number;
  window?: number;
  /** The window is a guess (Claude Code never says it). */
  windowAssumed?: boolean;
  cost?: number;
  model?: string;
  input?: number;
  cached?: number;
  output?: number;
  lastCache?: number;
  tools?: number;
}
