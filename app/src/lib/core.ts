// The app's line to ade-core (~/.ade/bin/ade-core), a child process speaking
// line-delimited JSON. One instance per app.
import process from "process";

export type ProviderId = "claude" | "codex" | "pi" | "agy" | "shell";
/** The coding agents: everything but a terminal. */
export type HarnessId = Exclude<ProviderId, "shell">;
/** In the order menus list them. */
export const HARNESSES: readonly HarnessId[] = ["claude", "codex", "pi", "agy"];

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
  /** Its folder's real path, when `cwd` goes through a link (none from an older core). */
  realCwd?: string;
  project: string;
  /** Works in a scratch folder (~/.ade/scratch), not a project. */
  scratch?: boolean;
  title: string;
  /** No one has written to it yet: the sidebar leaves it out (but the one open) until its first message. */
  blank?: boolean;
  /** Shepherd's: handed over to it, or a worker it dispatched not taken over (this agent's core says). */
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
  /** Snoozed: Shepherd stopped its CLI after it sat idle, to save memory. A message wakes it. */
  asleep?: boolean;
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
  /** Its sub-agents and background shells: running, or ended since its last message. `sub`: the
   * sub-agent's chat (opens in the sheet); a shell's output is on its row (`id`). */
  tasks?: AgentTask[];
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
  /** One of the bot's threads whose last reply asks the user to decide: the reply's key. */
  asks?: string;
  /** A thread of Shepherd's: its questions to other threads that are still open, and the workers one of them waits for. */
  asking?: { id: string; workers?: string[] }[];
  /** Those the user stopped waiting for. */
  unasked?: string[];
  /** Its latest turn is for another thread's question: no news for the user. */
  answering?: boolean;
  /** It looks into something for one of Shepherd's threads; `done`: the thread has what it found. */
  look?: { question: string; done?: true; survey?: true };
  /** Its latest turn is a routine's: "quiet" when it had nothing to report, "wait" until it says anything. */
  hush?: "quiet" | "wait";
  /** Its latest turn is a nightly dream. */
  dreams?: true;
  /** Its latest turn is a reminder's, which the user has been told of already. */
  reminding?: boolean;
  /** Which of the bot's threads did (this Mac's workers). */
  by?: string;
  /** The project it was started for, as its thread's key. */
  workProject?: string;
  /** Its turn is over but its helpers (sub-agents, teammates) still work. From an older core this is all there
   * is to go by; `waitsFor` says it for every CLI, and what for. */
  waiting?: boolean;
  /** Its turn is over, but something it started still runs: it isn't finished (see lib/status.ts). `n` of that
   * kind; the title of the one that began first. */
  waitsFor?: { kind: "agent" | "shell"; title: string; n: number; sinceMs?: number; told?: boolean };
  /** The swarm it is in and its name there; `quiet`: its last turn was only the swarm's business. */
  swarm?: { id: string; name: string; quiet?: boolean; ask?: string };
  /** One of Shepherd's threads (role "bot"): the General one (the Inbox), a project's (its key),
   * or one on a topic. A bot from an older core has none: it is the General thread. */
  thread?: { kind: "general" | "project" | "custom"; project?: string };
  /** The machine it runs on: "local" (or absent, from an older core) is this Mac; else a machine's
   * slug, and its id is namespaced ("buildbox:1a2b…"). */
  machine?: string;
  /** Its machine is out of reach: this is the hub's last copy of it. */
  machineState?: "offline";
}

/** What the core wrote into a member's chat for its swarm: the task that began it, a worker's brief,
 * or posts from the board. */
export interface SwarmNote {
  kind: "start" | "brief" | "posts";
  posts?: { seq: number; from: string; text: string }[];
}
/** Several agents on one task, talking on one board (`swarms.list`, the `swarms` event). */
export interface Swarm {
  id: string;
  /** The machine it runs on, when that isn't this Mac (its members are agents there). */
  machine?: string;
  title: string;
  goal: string;
  status: "active" | "paused" | "done";
  createdMs: number;
  updatedMs: number;
  endedMs?: number;
  summary?: string;
  /** The coordinator's agent id. */
  coordinator: string;
  /** The board's last post. */
  seq: number;
  /** The coordinator first. No `agent`: it starts when it is first needed. */
  members: { name: string; agent?: string; removed?: boolean; /** The last post it was given. */ heard?: number; last?: { seq: number; ms: number; text: string } }[];
  tasks: { id: number; title: string; owner: string; doneMs?: number; dropped?: boolean }[];
  /** How often each member wrote to each other one. */
  links: { from: string; to: string; n: number }[];
  /** The first post that asks the user something, until they answer or dismiss it; `of`: how many
   * wait, when more than this one. */
  ask?: { seq: number; from: string; text: string; of?: number };
  /** Its coordinator's CLI ended: nothing goes on until it runs again. */
  stopped?: boolean;
  /** Everyone went quiet with the task unfinished, and calling on the coordinator didn't help. */
  stalled?: boolean;
  /** With `stalled`: nothing but this has run for hours, in the background. */
  behind?: string;
}
export interface SwarmPost {
  seq: number;
  /** A member's name, "you" or "monitor" (the core). */
  from: string;
  to: string[];
  text: string;
  ms: number;
  kind?: "brief" | "done" | "reply" | "monitor";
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
  /** Its herdr-core is missing or too old: what to do there. */
  hcProblem?: string;
  /** The machine's key, and this Mac's key for it ("sha256:…"). */
  fingerprint?: string;
  deviceFingerprint?: string;
  /** This Mac's device id on the machine ("d_7f3a…"), which `ade-core serve devices rm` takes. */
  device?: string;
  relay?: { endpoint: string; useTls: boolean };
  /** Its core runs swarms (this Mac's always does; an older one there doesn't say so). */
  swarms?: boolean;
  /** The leaders of its projects run there (a core before v0.18.140 has none). */
  leaders?: true;
  /** Its core lets the browser pane reach its ports. */
  web?: boolean;
  /** Its core lets a swarm's workers run on the models allowed in Settings ▸ Swarms. */
  swarmModels?: boolean;
  /** The most workers a swarm has there, as its core had it when it connected; an older one doesn't say, and has 12. */
  swarmLimit?: number;
  /** Another Mac, paired from its Settings ▸ Machines. */
  mac?: true;
  caps: MachineCaps;
}
/** What a pairing link says, before it is used (`machines.parse`). */
export interface PairPreview {
  name: string;
  relay: { endpoint: string; useTls: boolean };
  fingerprint: string;
  expMs: number;
  /** Another Mac's link. */
  kind?: "mac";
}

/** Settings ▸ Machines ▸ Your other Macs, as `macs.get` and the `macs` event give it. */
export interface MacsSettings {
  enabled: boolean;
  state: "off" | "connecting" | "connected" | "displaced" | "refused";
  error?: string;
  /** The relay this Mac knows (Settings ▸ Phone has the same), and whether its token is kept. */
  relay: { endpoint: string; useTls: boolean } | null;
  hasToken: boolean;
  fingerprint?: string;
  devices: PhoneDevice[];
}
/** A one-time link for another Mac (`macs.pair`). */
export interface MacPairing {
  link: string;
  fingerprint: string;
  expMs: number;
  name: string;
}

/** A phone paired with this Mac (Settings ▸ Phone). */
export interface PhoneDevice {
  id: string;
  name: string;
  fingerprint: string;
  addedMs: number;
  lastSeenMs?: number;
  online: boolean;
}
/** Settings ▸ Phone, as `phone.get` and the `phone` event give it. The operator token never comes
 * back: `hasToken` says one is saved. */
export interface PhoneSettings {
  enabled: boolean;
  relay: { endpoint: string; useTls: boolean } | null;
  hasToken: boolean;
  state: "off" | "connecting" | "connected" | "displaced" | "refused";
  error?: string;
  /** This Mac's key, as a phone pins it. */
  fingerprint?: string;
  /** A paired machine's relay: offered when none is set. */
  suggestedRelay?: { endpoint: string; useTls: boolean };
  devices: PhoneDevice[];
  /** Notifications (none from an older core): the push certificate's app and end, and the phones that asked for them. */
  push?: { on: boolean; app?: string; expiresMs?: number; phones: number; error?: string };
}
/** A one-time pairing link for a phone (`phone.pair`), and its QR code. */
export interface PhonePairing {
  link: string;
  /** A PNG data URL of the link's QR code (`svg`: the same as SVG text). */
  png: string;
  svg: string;
  fingerprint: string;
  expMs: number;
  name: string;
}

/** Settings ▸ Phone ▸ Alma app, as `alma.get` and the `alma` event give it. The relay's key never
 * comes back: `hasKey` says one is saved. */
export interface AlmaSettings {
  enabled: boolean;
  way: "direct" | "relay";
  port: number;
  /** The address the code carries over this network, of `addresses` unless the user typed another. */
  address?: string;
  addresses: string[];
  relay?: string;
  hasKey: boolean;
  /** The key was entered here, so it can be removed here. */
  ownKey?: boolean;
  /** Shepherd's own relay, where this Mac knows one and none is set here. */
  suggestedRelay?: string;
  state: "off" | "connecting" | "online" | "error";
  error?: string;
  phones: number;
}
/** The code Alma's app scans (`alma.pair`); the same one until `alma.reset`. */
export interface AlmaPairing {
  link: string;
  png: string;
  svg: string;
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

/** A sub-agent or background shell an agent started. */
export interface AgentTask {
  id: string;
  kind: "agent" | "shell";
  title: string;
  status: "running" | "done" | "error";
  sub?: string;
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
  | { id: string; kind: "user"; text: string; ts?: string; images?: number; imagePaths?: string[]; from?: "parent"; dream?: string; swarm?: SwarmNote }
  /** `summary`: Claude Code kept only a summary of what was said here. */
  | { id: string; kind: "assistant"; text: string; summary?: true; ts?: string }
  | { id: string; kind: "thinking"; text: string; ts?: string }
  | { id: string; kind: "tool"; name: string; title: string; detail?: string; diff?: string; status: "running" | "done" | "error"; result?: string; resultChars?: number; progress?: { tools: number; last?: string }; workflow?: WorkflowRun; todos?: TodoItem[]; sub?: SubRef; bg?: "shell"; imagePaths?: string[]; ts?: string; ms?: number }
  | { id: string; kind: "system"; text: string; tone?: "info" | "warn" | "error" | "recap"; ts?: string }
  | { id: string; kind: "command"; text: string; output?: string; ts?: string };

type Listener = (d: any) => void;

class CoreClient {
  private child?: ReturnType<typeof process.spawn>;
  private nextId = 1;
  private pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>();
  private listeners = new Map<string, Set<Listener>>();
  private restarts = 0;
  running = false;
  /** The shell line that starts the core (a test harness may point it at a scratch ADE_HOME). */
  // Inside ADE.app the core ships in Contents/Resources/core (found from the app's own
  // executable, this shell's parent); a development run uses the one install-core.sh set up.
  command =
    'app="$(ps -o comm= -p $PPID)"; c="${app%/MacOS/*}/Resources/core/bin/ade-core"; ' +
    'case "$app" in */Contents/MacOS/*) [ -x "$c" ] && exec "$c";; esac; exec "$HOME/.ade/bin/ade-core"';

  start() {
    if (this.running) return;
    try {
      this.child = process.spawn("/bin/sh", ["-c", this.command], { stdin: "pipe", lines: true });
    } catch (e) {
      this.emit("core", { running: false, error: String(e) });
      return;
    }
    this.running = true;
    this.child.on("stdout", (line: string) => this.onLine(line));
    this.child.on("stderr", (line: string) => console.log("[core]", line));
    this.child.on("exit", (r) => {
      this.running = false;
      for (const p of this.pending.values()) p.reject(new Error("Shepherd’s core stopped"));
      this.pending.clear();
      this.emit("core", { running: false, error: `Shepherd’s core exited (${r.code ?? r.signal})` });
      // Restart with backoff.
      const delay = Math.min(500 * 2 ** this.restarts++, 10000);
      setTimeout(() => this.start(), delay);
    });
    this.emit("core", { running: true });
  }

  private onLine(line: string) {
    if (!line) return;
    let msg: any;
    try {
      msg = JSON.parse(line);
    } catch {
      return;
    }
    if (msg.id != null) {
      const p = this.pending.get(msg.id);
      if (!p) return;
      this.pending.delete(msg.id);
      if (msg.e) p.reject(Object.assign(new Error(msg.e.message), { kind: msg.e.kind }));
      else p.resolve(msg.r);
      return;
    }
    if (msg.ev) {
      if (msg.ev === "connection" && msg.d?.connected) this.restarts = 0;
      this.emit(msg.ev, msg.d);
    }
  }

  call<T = any>(m: string, p: Record<string, unknown> = {}): Promise<T> {
    if (!this.child || !this.running) return Promise.reject(new Error("Shepherd’s core is not running"));
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      try {
        this.child!.write(JSON.stringify({ id, m, p }) + "\n");
      } catch (e) {
        this.pending.delete(id);
        reject(e as Error);
      }
    });
  }

  /** Fire and forget (terminal input). */
  notify(m: string, p: Record<string, unknown> = {}) {
    if (!this.child || !this.running) return;
    try {
      this.child.write(JSON.stringify({ m, p }) + "\n");
    } catch {}
  }

  on(ev: string, fn: Listener): () => void {
    let s = this.listeners.get(ev);
    if (!s) this.listeners.set(ev, (s = new Set()));
    s.add(fn);
    return () => s!.delete(fn);
  }

  private emit(ev: string, d: any) {
    for (const fn of this.listeners.get(ev) ?? []) {
      try {
        fn(d);
      } catch (e) {
        console.log("listener error", ev, String(e));
      }
    }
  }
}

export const core = new CoreClient();

/** An agent's token use, from its transcript. `input` is input not read from a cache (cache writes
 * included), `cached` what was; `lastCache` the latest request's cached share (0–1); `tools` the
 * conversation's tool calls. */
export interface Usage {
  context: number;
  window?: number;
  /** The window is a guess (Claude Code never says it). */
  windowAssumed?: boolean;
  /** Claude Code: where it compacts the conversation, when under the window. */
  compactAt?: number;
  cost?: number;
  model?: string;
  input?: number;
  cached?: number;
  output?: number;
  lastCache?: number;
  tools?: number;
  /** Codex and Antigravity: the plan's usage windows: share used (0–100), the window's length, when it resets (ms). */
  limits?: { usedPercent: number; windowMinutes?: number; resetsAt?: number }[];
}
