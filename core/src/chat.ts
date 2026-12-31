// Normalized chat model shared by all harness projectors.

export type ChatItem =
  | {
      id: string;
      kind: "user";
      text: string;
      ts?: string;
      images?: number;
      /** Image files to show as thumbnails. */
      imagePaths?: string[];
      /** In a sub-agent's chat: a message its parent sent it, not its prompt. */
      from?: "parent";
      /** Shepherd's nightly dream (the night's date): ADE sent it, not the user; shown as a note. */
      dream?: string;
      /** The core wrote it for a swarm (swarm.ts): its start, a worker's brief, or posts from the board. */
      swarm?: { kind: "start" | "brief" | "posts"; posts?: { seq: number; from: string; text: string }[] };
    }
  /** `dream` here and on the rows below: done or said in a dream's turn, so no reply to anyone. */
  /** `summary`: Claude Code kept only a summary of what was said here, not the words. */
  | { id: string; kind: "assistant"; text: string; summary?: true; ts?: string; dream?: string }
  | { id: string; kind: "thinking"; text: string; ts?: string; dream?: string }
  | {
      id: string;
      kind: "tool";
      name: string;
      title: string;
      detail?: string;
      /** File edits as diff lines: "-" removed, "+" added, " " context, "@@" a hunk or file header. */
      diff?: string;
      status: "running" | "done" | "error";
      result?: string;
      /** The whole output's length when `result` shows only its start (`chat.output` has all of it). */
      resultChars?: number;
      /** A Claude Code sub-agent's work so far (Agent rows). */
      progress?: { tools: number; last?: string };
      /** A Claude Code Workflow run (Workflow rows): its phases and agents. */
      workflow?: WorkflowRun;
      /** A to-do tool's list after this call (TodoWrite, update_plan, Task*, Pi's todo). */
      todos?: TodoItem[];
      /** The sub-agent this call started: its own chat opens with chat.subagent. */
      sub?: SubRef;
      /** "shell": a command the CLI runs on in the background; the row runs until it ends. */
      bg?: "shell";
      /** The herdr-core terminal a Pi sub-agent or background task runs in (Shepherd's Pi tools). */
      term?: string;
      /** Image files it showed or made (Codex's view_image and image generation), as thumbnails. */
      imagePaths?: string[];
      ts?: string;
      /** How long it ran, in milliseconds, once it ended (when the transcript dates both ends). */
      ms?: number;
      dream?: string;
    }
  /** tone "recap": Claude Code's recap of the session (its away summary), shown as a card. */
  | { id: string; kind: "system"; text: string; tone?: "info" | "warn" | "error" | "recap"; ts?: string; dream?: string }
  | { id: string; kind: "command"; text: string; output?: string; ts?: string; dream?: string };

/** A row that folds with its neighbours into one line once they are over ("Ran 4 commands, thought
 * 2 times"): a tool call or thinking, not a dispatched worker's or a workflow's card (as the app's
 * foldsOf has it). */
const isStep = (it: ChatItem | undefined) =>
  it?.kind === "thinking" || (it?.kind === "tool" && !it.workflow && !/(^|[\s/])ade\s+dispatch\b/.test(it.detail ?? ""));
/** Steps past the rows asked for: this many rows at most, and this much text. */
const STEP_ROWS = 1000;
const STEP_CHARS = 400_000;
/** How many rows from `at` (backwards, or forwards) make `want` rows as the chat shows them: a run
 * of steps is one line, so it counts as one and comes whole, and a turn with a hundred commands
 * doesn't push the messages before it out of the window. Never fewer than `want` rows (when there
 * are), nor more than `cap`. */
export function rowsShowing(row: (i: number) => ChatItem | undefined, length: number, at: number, dir: -1 | 1, want: number, cap = Infinity): number {
  const max = Math.min(cap, dir < 0 ? at : length - at);
  let n = 0, shown = 0, chars = 0, inSteps = false;
  while (n < max) {
    const it = row(dir < 0 ? at - 1 - n : at + n);
    const step = isStep(it);
    if (!(step && inSteps) && shown >= want) break;
    if (n >= want) {
      if (it?.kind === "tool") chars += (it.result?.length ?? 0) + (it.diff?.length ?? 0) + (it.detail?.length ?? 0);
      else chars += (it as { text?: string } | undefined)?.text?.length ?? 0;
      if (n >= want + STEP_ROWS || chars > STEP_CHARS) break;
    }
    if (!(step && inSteps)) shown++;
    inSteps = step;
    n++;
  }
  return n;
}

/** A sub-agent a row started: "claude:<agentId>" or "codex:<thread id>", what kind it is, and how
 * it is doing (the row's status, kept in step by `syncSub`). */
export interface SubRef {
  ref: string;
  type?: string;
  name?: string;
  depth?: number;
  status?: "running" | "done" | "stopped";
  /** From its end notice: tokens it used and how long it took. */
  tokens?: number;
  durationMs?: number;
}

/** A row's `sub.status` follows the row's own status, whoever changed it. */
export function syncSub<T extends ChatItem>(it: T): T {
  if (it.kind !== "tool" || !it.sub) return it;
  const status = it.status === "running" ? "running" : it.status === "done" ? "done" : "stopped";
  return it.sub.status === status ? it : { ...it, sub: { ...it.sub, status } };
}

export type TodoStatus ="pending" | "in_progress" | "completed";
/** One to-do: its text, what the agent says while doing it ("Running tests"), and its id (Task, Pi). */
export interface TodoItem {
  id?: string;
  text: string;
  active?: string;
  status: TodoStatus;
}
/** The agent's list as one call left it. */
export interface TodoList {
  items: TodoItem[];
  /** The row that wrote it. */
  toolId: string;
  /** The prompt of the turn it was written in. */
  turnUserId?: string;
  /** Its call never got a result (an interrupted turn). */
  stale?: boolean;
}

/** One agent of a workflow run, from its journal (live) or its run file (at the end). */
export interface WorkflowAgent {
  id: string;
  label: string;
  phase?: string;
  state: "running" | "done" | "error";
  /** Tool calls so far, and what the latest does ("Read main.ts"), while it runs. */
  tools?: number;
  last?: string;
  tokens?: number;
  durationMs?: number;
}

/** A Claude Code Workflow run. Its result goes on the row (`result`, Show All), never here. */
export interface WorkflowRun {
  name: string;
  summary?: string;
  runId?: string;
  taskId?: string;
  /** Its transcript folder: the journal and each agent's transcript. */
  dir?: string;
  status: "starting" | "running" | "completed" | "failed" | "killed" | "stopped";
  phases: { title: string; detail?: string }[];
  agents: WorkflowAgent[];
  durationMs?: number;
  tokens?: number;
  toolCalls?: number;
  /** When the run started (ms), for a live duration. */
  startMs?: number;
  /** Filled from the run's own final file: nothing later overrides it. */
  final?: boolean;
}

/** How full the model's context is after its latest reply, from the transcript's usage. */
export interface Usage {
  /** Tokens in the context: the latest request's input (cached included) and its reply. */
  context: number;
  /** The model's context window, when the transcript says it. */
  window?: number;
  /** The window is a guess (Claude Code never says it): the meter says so. */
  windowAssumed?: boolean;
  /** Claude Code: where it compacts the conversation (its autoCompactWindow), when under the window. */
  compactAt?: number;
  /** What the session has cost so far, in dollars, when the transcript says it. */
  cost?: number;
  /** The model the latest reply came from, as the transcript names it. */
  model?: string;
  /** The session's tokens so far: input not read from a cache (cache writes included), input read from one, and output. */
  input?: number;
  cached?: number;
  output?: number;
  /** The share (0–1) of the latest request's input read from a cache. */
  lastCache?: number;
  /** Tool calls in the conversation (the session adds it; projectors leave it out). */
  tools?: number;
  /** Codex: the plan's usage windows (its 5-hour and weekly limits): how much is used (0–100),
   * the window's length, and when it resets (ms since the epoch). */
  limits?: { usedPercent: number; windowMinutes?: number; resetsAt?: number }[];
}

export interface ProjectionUpdate {
  /** Items added or changed, in timeline order. */
  upserts: ChatItem[];
  /** Items no longer in the conversation (Claude Code's /rewind went back before them). */
  removes?: string[];
  /** Session title, when the harness named it. */
  title?: string;
}

export function clip(s: string, n: number): string {
  s = s.replace(/\s+$/g, "");
  return s.length > n ? s.slice(0, n - 1) + "…" : s;
}

/** How much of a tool's output a chat row carries. */
export const RESULT_CHARS = 4000;
/** The most of one output the core keeps for "Show All". */
export const FULL_CHARS = 2_000_000;
/** The most of all of one agent's outputs the core keeps: the oldest go first. */
const FULL_BUDGET = 8_000_000;
/** The most of all agents' outputs together (forty agents mustn't each keep eight million). */
const ALL_BUDGET = 48_000_000;

/** Every kept output in the order kept, across agents, and how much each map holds. A map
 * dropped with its projector stays counted until its entries are the oldest and go: the total is
 * bounded either way. */
const ledger = new Map<string, { full: Map<string, string>; id: string; len: number }>();
const mapNo = new WeakMap<Map<string, string>, number>();
const mapChars = new WeakMap<Map<string, string>, number>();
let nextMap = 0;
let allChars = 0;
const keyOf = (full: Map<string, string>, id: string) => {
  let n = mapNo.get(full);
  if (n === undefined) mapNo.set(full, (n = nextMap++));
  return `${n}\0${id}`;
};
function forget(full: Map<string, string>, id: string) {
  const k = keyOf(full, id);
  const e = ledger.get(k);
  if (e) {
    ledger.delete(k);
    allChars -= e.len;
    mapChars.set(full, (mapChars.get(full) ?? 0) - e.len);
  }
  full.delete(id);
}
/** One row's kept output, no longer needed (its row was taken back). */
export const forgetOutput = forget;
/** A projector put away: all its kept outputs leave the shared budget. */
export function releaseOutputs(full: Map<string, string>) {
  for (const id of [...full.keys()]) forget(full, id);
}
/** What all agents keep now, for tests. */
export const keptOutputChars = () => allChars;

/** A tool row's output: its first RESULT_CHARS, the whole kept in `full` (by row id) when longer. */
export function toolOutput(full: Map<string, string>, id: string, text: string): { result: string; resultChars?: number } {
  const t = text.replace(/\s+$/g, "");
  forget(full, id);
  if (t.length <= RESULT_CHARS) return { result: t, resultChars: undefined };
  const kept = t.slice(0, FULL_CHARS);
  full.set(id, kept);
  ledger.set(keyOf(full, id), { full, id, len: kept.length });
  allChars += kept.length;
  mapChars.set(full, (mapChars.get(full) ?? 0) + kept.length);
  // This agent's oldest first, then everyone's oldest: never the one just kept.
  for (const k of full.keys()) {
    if ((mapChars.get(full) ?? 0) <= FULL_BUDGET) break;
    if (k !== id) forget(full, k);
  }
  for (const e of ledger.values()) {
    if (allChars <= ALL_BUDGET) break;
    if (!(e.full === full && e.id === id)) forget(e.full, e.id);
  }
  return { result: clip(t, RESULT_CHARS), resultChars: t.length };
}

export function firstLine(s: string): string {
  const t = s.trim();
  const nl = t.indexOf("\n");
  return nl < 0 ? t : t.slice(0, nl);
}

/** A short human title for a tool call. */
const DIFF_MAX_LINES = 400;

/** Old and new text as diff lines (whole blocks: the CLIs send replaced spans, not line diffs). */
function replaceDiff(pairs: Array<{ old?: unknown; new?: unknown }>): string | undefined {
  const out: string[] = [];
  for (const p of pairs) {
    const o = typeof p.old === "string" ? p.old : "";
    const n = typeof p.new === "string" ? p.new : "";
    if (!o && !n) continue;
    if (out.length) out.push("@@");
    if (o) for (const l of o.split("\n")) out.push(`-${l}`);
    if (n) for (const l of n.split("\n")) out.push(`+${l}`);
  }
  return capDiff(out);
}

function capDiff(lines: string[]): string | undefined {
  if (!lines.length) return undefined;
  if (lines.length <= DIFF_MAX_LINES) return lines.join("\n");
  return [...lines.slice(0, DIFF_MAX_LINES), `@@ ${lines.length - DIFF_MAX_LINES} more lines`].join("\n");
}

/** `ms` for a step that ended at `end`: nothing when either end isn't dated, nor for one that asks
 * the user (its time is theirs). */
export function ranFor(start: string | undefined, end: string | undefined, name = ""): { ms?: number } {
  if (/question|^ask|ExitPlanMode|request_user_input/i.test(name)) return {};
  const ms = start && end ? Date.parse(end) - Date.parse(start) : NaN;
  return ms >= 0 ? { ms } : {};
}

/** A Codex apply_patch body as diff lines: file headers become "@@ path" lines. */
export function patchDiff(patch: string): string | undefined {
  const out: string[] = [];
  for (const l of patch.split("\n")) {
    const f = l.match(/^\*\*\* (Add|Update|Delete) File: (.+)$/);
    if (f) out.push(`@@ ${f[1] === "Update" ? "" : `${f[1]} `}${f[2]}`);
    else if (/^\*\*\* (Begin|End) Patch|^\*\*\* End of File/.test(l)) continue;
    else if (/^\*\*\* Move to: /.test(l)) out.push(`@@ → ${l.slice(13)}`);
    else if (l.startsWith("@@")) out.push(l.trim() === "@@" ? "@@" : l);
    else if (/^[-+ ]/.test(l)) out.push(l);
  }
  return capDiff(out);
}

export function toolTitle(name: string, input: any): { title: string; detail?: string; diff?: string } {
  const i = input ?? {};
  // Claude names it file_path, Pi path.
  const file = i.file_path ?? i.path;
  const base = (p: string) => (typeof p === "string" ? p.split("/").filter(Boolean).pop() ?? p : "");
  switch (name) {
    case "Bash":
    case "shell":
    case "exec_command":
    case "local_shell": {
      const cmd = Array.isArray(i.command) ? i.command.join(" ") : (i.command ?? i.cmd ?? "");
      return { title: i.description ? String(i.description) : clip(firstLine(String(cmd)), 80), detail: String(cmd) };
    }
    case "ExitPlanMode":
      // The plan itself (markdown): the prompt card shows it as a document.
      return { title: "Proposed a plan", detail: typeof i.plan === "string" ? clip(i.plan, 40_000) : undefined };
    case "AskUserQuestion": {
      const q = Array.isArray(i.questions) ? i.questions[0]?.question : i.question;
      return { title: q ? `Asked: ${clip(firstLine(String(q)), 80)}` : "Asked a question" };
    }
    case "Read":
      return { title: `Read ${base(file)}`, detail: file };
    case "Write":
      return { title: `Write ${base(file)}`, detail: file, diff: typeof i.content === "string" ? capDiff(i.content.split("\n").map((l: string) => `+${l}`)) : undefined };
    case "Edit":
    case "MultiEdit":
      {
        const pairs = Array.isArray(i.edits)
          ? i.edits.map((e: any) => ({ old: e.old_string ?? e.oldText, new: e.new_string ?? e.newText }))
          : [{ old: i.old_string ?? i.oldText, new: i.new_string ?? i.newText }];
        return { title: `Edit ${base(file)}`, detail: file, diff: replaceDiff(pairs) };
      }
    case "NotebookEdit":
      return { title: `Edit ${base(i.notebook_path)}`, detail: i.notebook_path };
    case "Grep":
      return { title: `Search “${clip(String(i.pattern ?? ""), 48)}”`, detail: i.path };
    case "Glob":
      return { title: `Find ${clip(String(i.pattern ?? ""), 60)}`, detail: i.path };
    case "WebFetch":
      return { title: `Fetch ${clip(String(i.url ?? ""), 60)}`, detail: i.prompt };
    case "WebSearch":
      return { title: `Search web “${clip(String(i.query ?? ""), 48)}”` };
    case "Task":
    case "Agent":
      return { title: `Agent · ${clip(String(i.description ?? i.subagent_type ?? "task"), 60)}`, detail: i.prompt };
    case "SendMessage":
      return { title: `Message to ${clip(String(i.to ?? "an agent"), 60)}`, detail: typeof i.message === "string" ? i.message : undefined };
    // The to-do tools: the row shows the list itself (`todos`), set by the projector.
    case "TodoWrite":
    case "update_plan": {
      const todos = Array.isArray(i.todos) ? i.todos : Array.isArray(i.plan) ? i.plan : [];
      const done = todos.filter((t: any) => t?.status === "completed").length;
      const why = typeof i.explanation === "string" && i.explanation.trim() ? clip(i.explanation.trim(), 400) : undefined;
      return { title: `${name === "TodoWrite" ? "To-dos" : "Updated plan"} · ${done}/${todos.length}`, detail: why };
    }
    case "TaskCreate":
      return { title: `Added “${clip(String(i.subject ?? "to-do"), 60)}”` };
    case "TaskUpdate":
      return { title: todoChange(`#${i.taskId ?? "?"}`, i.status) };
    case "TaskList":
      return { title: "Listed to-dos" };
    case "TaskGet":
      return { title: `Read to-do #${i.taskId ?? "?"}` };
    case "todo": {
      // Pi's: one tool, its action an argument.
      const a = String(i.action ?? "");
      if (a === "create") return { title: `Added “${clip(String(i.subject ?? "to-do"), 60)}”` };
      if (a === "update") return { title: todoChange(`#${i.id ?? "?"}`, i.status) };
      if (a === "delete") return { title: `Removed to-do #${i.id ?? "?"}` };
      if (a === "clear") return { title: "Cleared the to-dos" };
      return { title: a === "get" ? `Read to-do #${i.id ?? "?"}` : "Listed to-dos" };
    }
    case "apply_patch": {
      const files = String(i.input ?? i.patch ?? "")
        .split("\n")
        .filter((l: string) => /^\*\*\* (Add|Update|Delete) File: /.test(l))
        .map((l: string) => base(l.replace(/^\*\*\* \w+ File: /, "")));
      const patch = String(i.input ?? i.patch ?? "");
      return { title: files.length ? `Edit ${files.join(", ")}` : "Apply patch", detail: patch, diff: patchDiff(patch) };
    }
    default: {
      const s = JSON.stringify(i);
      return { title: name.replace(/^mcp__/, "").replace(/__/g, " · "), detail: s && s !== "{}" ? clip(s, 400) : undefined };
    }
  }
}

/** A to-do's change, before its result names the item: "Started #2". */
export function todoChange(what: string, status: unknown): string {
  const verb = status === "completed" ? "Completed" : status === "in_progress" ? "Started" : status === "deleted" ? "Removed" : status === "pending" ? "Reopened" : "Updated";
  return `${verb} ${what}`;
}

export function resultText(content: any): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content))
    return content
      .map((b) => (b?.type === "text" ? b.text : b?.type === "image" ? "[image]" : ""))
      .filter(Boolean)
      .join("\n");
  return "";
}
