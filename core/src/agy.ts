// Antigravity CLI (`agy`): its transcript (~/.gemini/antigravity-cli/brain/<conversation>/
// .system_generated/logs/transcript_full.jsonl) → chat items, and what a launch of it needs.
//
// agy takes no conversation id up front and loads no hooks from its launch settings. What it does take
// for one launch is a status line command: it hands that command the session's state as JSON at each
// change, so that is where Shepherd learns the conversation, the model, the mode and the window from
// (ext/ade-agy-status.sh). Nothing is written to the user's own settings.
import { closeSync, existsSync, openSync, readFileSync, readSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { clip, ranFor, toolOutput, toolTitle, type ChatItem, type ProjectionUpdate, type Usage } from "./chat.ts";
import type { PromptCard } from "./prompt.ts";
import type { Goal } from "./providers.ts";
import { adeHome } from "./state.ts";

type ToolItem = Extract<ChatItem, { kind: "tool" }>;

export const agyDir = () => join(homedir(), ".gemini", "antigravity-cli");
/** A conversation's id goes into file names: nothing but a plain id. */
const ID = /^[\w-]{1,80}$/;
/** Where a conversation is written, there or not yet (agy makes it with the first message). */
export const agyTranscriptPath = (id: string | undefined): string | undefined =>
  id && ID.test(id) ? join(agyDir(), "brain", id, ".system_generated", "logs", "transcript_full.jsonl") : undefined;
/** The conversation a transcript's path belongs to. */
export const agyIdFromPath = (path: string): string | undefined => /\/brain\/([\w-]+)\/\.system_generated\//.exec(path)?.[1];

const readJson = (p: string): any => {
  try {
    return JSON.parse(readFileSync(p, "utf8"));
  } catch {
    return undefined;
  }
};
/** The user's own settings, only ever read. */
export const agyUserSettings = (): any => readJson(join(agyDir(), "settings.json")) ?? {};

const LEVELS = ["none", "low", "medium", "high", "xhigh", "max"];
/** agy names a model with its effort ("gemini-4-carbon-low"): the two apart. */
export function agyModel(id: string): { model: string; effort?: string } {
  const m = new RegExp(`^(.+)-(${LEVELS.join("|")})$`).exec(id);
  return m ? { model: m[1]!, effort: m[2] } : { model: id };
}
/** "Gemini Carbon (Low)" without its level. */
export const agyModelLabel = (label: string) => label.replace(/\s+\((?:None|Low|Medium|High|XHigh|Extra High|Extra|Max)\)$/i, "").trim();

// ---- a launch ---------------------------------------------------------------------------------

const shq = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;
const STATUS_SCRIPT = decodeURIComponent(new URL("../ext/ade-agy-status.sh", import.meta.url).pathname);

/** The launch's settings layer: the status line that tells Shepherd the session. The user's own status
 * line runs on inside it, with the same JSON, and shows as it did. */
export function agySettings(statusFile: string, user: any = agyUserSettings()): Record<string, unknown> {
  const own = user?.statusLine && typeof user.statusLine === "object" && user.statusLine.enabled !== false && typeof user.statusLine.command === "string" && user.statusLine.command.trim() ? user.statusLine : undefined;
  const command = [STATUS_SCRIPT, statusFile, ...(own ? [own.command.trim()] : [])].map(shq).join(" ");
  // (Without one of the user's, agy's own line stays, and the script prints nothing.)
  return { statusLine: { type: "command", command, ...(own ? { ...(own.padding ? { padding: own.padding } : {}), stack_with_default: own.stack_with_default === true } : { stack_with_default: true }) } };
}

/** agy follows only the last `--settings` it is given: all of them as one, with `more` over them. */
export function mergeAgySettings(argv: string[], more: Record<string, unknown> = {}): string[] {
  const out: string[] = [];
  let all: Record<string, unknown> = {};
  let at = -1;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] !== "--settings" || i + 1 >= argv.length) {
      out.push(argv[i]!);
      continue;
    }
    if (at < 0) at = out.push("--settings", "") - 1;
    all = { ...all, ...JSON.parse(argv[++i]!) };
  }
  all = { ...all, ...more };
  if (at >= 0) out[at] = JSON.stringify(all);
  else if (Object.keys(all).length) out.splice(1, 0, "--settings", JSON.stringify(all));
  return out;
}

// ---- forks ------------------------------------------------------------------------------------

/** A fork's transcript holds only what came after the fork, and names no source: Shepherd keeps which
 * conversation each came from, and how long its transcript was then ("<id>#<bytes>"): the source may go
 * back and on afterwards. */
const forksFile = () => join(adeHome(), "sessions", "agy-forks.json");
export const agyForks = (): Record<string, string> => {
  const v = readJson(forksFile());
  return v && typeof v === "object" && !Array.isArray(v) ? v : {};
};
export { forksFile as agyForksFile };

/** The first line of a transcript that starts midway (a fork's): the conversation before it. */
export function agyForkPrefix(line: string, id: string | undefined, forks = agyForks(), depth = 0): string[] {
  const [from, size] = (id ? forks[id] : undefined)?.split("#") ?? [];
  if (!from || from === id || depth > 8) return [];
  let first: any;
  try {
    first = JSON.parse(line);
  } catch {
    return [];
  }
  if (!(first?.step_index > 0)) return [];
  const path = agyTranscriptPath(from);
  if (!path || !existsSync(path)) return [];
  const until = Date.parse(first.created_at);
  const out: string[] = [];
  const all = readFileSync(path);
  for (const l of all.toString("utf8", 0, size ? Math.min(Number(size), all.length) : all.length).split("\n")) {
    if (!l) continue;
    // What the source said after the fork isn't the fork's.
    const at = Date.parse(/"created_at":"([^"]+)"/.exec(l)?.[1] ?? "");
    if (at > until) break;
    if (!out.length) out.push(...agyForkPrefix(l, from, forks, depth + 1));
    out.push(l);
  }
  return out;
}

// ---- which folder a conversation is in ----------------------------------------------------------

let placed: { path: string; mtimeMs: number; size: number; by: Map<string, string> } | undefined;
const PLACES_MAX = 16 << 20;
/** The folder each conversation was held in: its transcript doesn't say, agy's input history does. */
export function agyFolders(): Map<string, string> {
  const path = join(agyDir(), "history.jsonl");
  let st;
  try {
    st = statSync(path);
  } catch {
    return new Map();
  }
  if (placed && placed.path === path && placed.mtimeMs === st.mtimeMs && placed.size === st.size) return placed.by;
  const by = new Map<string, string>();
  const fd = openSync(path, "r");
  try {
    // A very long history: its latest part.
    const buf = Buffer.alloc(Math.min(st.size, PLACES_MAX));
    const n = readSync(fd, buf, 0, buf.length, st.size - buf.length);
    for (const l of buf.toString("utf8", 0, n).split("\n")) {
      if (!l.includes('"conversationId"')) continue;
      try {
        const o = JSON.parse(l);
        if (typeof o.conversationId === "string" && typeof o.workspace === "string") by.set(o.conversationId, o.workspace);
      } catch {}
    }
  } finally {
    closeSync(fd);
  }
  placed = { path, mtimeMs: st.mtimeMs, size: st.size, by };
  return by;
}

// ---- the transcript -----------------------------------------------------------------------------

/** agy's tools under the shared titles' names. */
function agyTitle(name: string, a: any): { title: string; detail?: string; diff?: string; as?: string } {
  const path = a?.Path ?? a?.AbsolutePath ?? a?.TargetFile;
  const said = typeof a?.toolSummary === "string" && a.toolSummary.trim() ? clip(a.toolSummary.trim(), 80) : undefined;
  switch (name) {
    case "run_command":
      return toolTitle("Bash", { command: a?.CommandLine, description: said });
    case "read_file":
    case "view_file":
      return toolTitle("Read", { path });
    case "write_file":
    case "write_to_file": {
      const content = a?.Content ?? a?.CodeContent;
      // A plan put up for review: agy writes it to a file of its own, then waits for a reply.
      if (a?.ArtifactMetadata?.RequestFeedback === true && typeof content === "string") return { ...toolTitle("ExitPlanMode", { plan: content }), as: "ExitPlanMode" };
      return toolTitle("Write", { path, content });
    }
    case "edit_file":
    case "replace_file_content":
      return toolTitle("Edit", { path, old_string: a?.Target ?? a?.TargetContent, new_string: a?.Replacement ?? a?.ReplacementContent });
    case "multi_replace_file_content":
      return toolTitle("Edit", { path, edits: (Array.isArray(a?.ReplacementChunks) ? a.ReplacementChunks : []).map((c: any) => ({ old_string: c?.TargetContent ?? c?.Target, new_string: c?.ReplacementContent ?? c?.Replacement })) });
    case "grep_search":
      return toolTitle("Grep", { pattern: a?.Query, path: a?.SearchPath });
    case "find_by_name":
      return toolTitle("Glob", { pattern: a?.Pattern, path: a?.SearchDirectory });
    case "list_dir":
      return toolTitle("Glob", { pattern: String(a?.DirectoryPath ?? path ?? "").split("/").filter(Boolean).pop() ?? "", path: a?.DirectoryPath ?? path });
    case "search_web":
      return toolTitle("WebSearch", { query: a?.query ?? a?.Query });
    case "read_url_content":
      return toolTitle("WebFetch", { url: a?.Url ?? a?.url });
    case "ask_question":
      return toolTitle("AskUserQuestion", a);
    case "invoke_subagent":
      return toolTitle("Agent", { description: a?.Role ?? a?.TypeName, prompt: a?.Prompt });
    case "send_message":
      return toolTitle("SendMessage", { to: "a sub-agent", message: a?.Message });
    default: {
      const t = toolTitle(name, a);
      return { ...t, title: said ?? name.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase()) };
    }
  }
}

/** The user's words in a USER_INPUT step, without what agy adds for the model. */
export function agyUserText(content: string): string {
  const m = /<USER_REQUEST>\n?([\s\S]*?)\n?<\/USER_REQUEST>(?=\s*(?:<[A-Z_]+>|$))/.exec(content);
  const text = (m ? m[1]! : content).trim();
  // In Plan mode agy itself puts /plan before each message.
  return m && /^\/plan\s/.test(text) ? text.slice(5).trim() : text;
}

/** A step's result, without its dates and the CLI's own heading. */
function agyResult(o: any): { text: string; start?: string; end?: string } {
  let text = String(o.content ?? "").replace(/\r\n/g, "\n");
  const m = /^Created At: (\S+)\n(?:Completed At: (\S+)\n)?(?:Duration: .*\n)?/.exec(text);
  if (m) text = text.slice(m[0].length);
  if (o.status === "ERROR" && typeof o.error === "string") {
    text = o.error.split("\nDo not attempt to circumvent")[0]!;
    if (/user denied permission/.test(text)) text = "You declined it";
  } else if (o.status === "CANCELED") text = "Stopped";
  return { text: commandOutput(text), start: m?.[1], end: m?.[2] };
}
/** A command's output alone: its exit code shows as the row's state, and is said when it failed. */
function commandOutput(text: string): string {
  const m = /^(?:Duration: .*\n)?Command exited with code (-?\d+)\.\n+(?:Command output:\n|No output from the command\.\s*)?/.exec(text);
  if (!m) return text;
  const out = text.slice(m[0].length).replace(/\nLog: file:\/\/\S+\s*$/, "");
  return out.trim() || m[1] === "0" ? out : `Exited with code ${m[1]}`;
}

const GOAL_END = /<!--\s*GOAL_(COMPLETE|CANCELLED|CANCELED)\s*-->/g;
const STOPPED_ALL = /All your subagents and background tasks have been stopped/;

/** One step: what it showed, and what it changed that going back undoes. */
interface Step {
  index: number;
  type: string;
  items: string[];
  goal?: Goal;
  context: number;
}

export class AgyProjector {
  full = new Map<string, string>();
  usage?: Usage;
  title?: string;
  turnState?: "working" | "done";
  goal?: Goal;
  /** A line has been read (a fork's earlier conversation goes in before the first). */
  begun = false;
  private child: boolean;
  private steps: Step[] = [];
  private tools = new Map<string, ToolItem>();
  /** Calls with no result yet, in order: the results name none of them, but follow in this order. */
  private waiting: { id: string; step: number }[] = [];
  /** A background command's task id, or a sub-agent's conversation → its row. */
  private runs = new Map<string, string>();
  /** How often the conversation went back: an index comes again then, and its rows are new ones. */
  private went = 0;

  /** `child`: a sub-agent's own transcript, whose messages come from its parent. */
  constructor(o: { child?: boolean } = {}) {
    this.child = !!o.child;
  }

  push(line: string): ProjectionUpdate {
    let o: any;
    try {
      o = JSON.parse(line);
    } catch {
      return { upserts: [] };
    }
    if (typeof o?.step_index !== "number" || typeof o.type !== "string") return { upserts: [] };
    this.begun = true;
    const index: number = o.step_index;
    const last = this.steps.at(-1);
    let removes: string[] | undefined;
    if (last && index <= last.index) {
      const same = this.steps.find((s) => s.index === index);
      // A step written again as it moves on (its status) stays where it is; anything else at an
      // earlier place is what was said after going back.
      if (!same || same.type !== o.type || o.type === "USER_INPUT") removes = this.dropFrom(this.steps.findIndex((s) => s.index >= index));
    }
    // (Looked for only at an earlier place: a long conversation has many steps.)
    const at = this.steps.at(-1);
    let step = !at || index > at.index ? undefined : at.index === index ? at : this.steps.find((s) => s.index === index);
    if (!step) {
      step = { index, type: o.type, items: [], goal: this.goal, context: this.usage?.context ?? 0 };
      this.steps.push(step);
    }
    const upserts = this.project(o, `a${index}${this.went ? `.${this.went}` : ""}`);
    for (const it of upserts) if (!step.items.includes(it.id)) step.items.push(it.id);
    return { upserts, title: this.title, ...(removes?.length ? { removes } : {}) };
  }

  /** The conversation went back to before `this.steps[at]`: the rows only later steps showed. */
  private dropFrom(at: number): string[] {
    if (at < 0) return [];
    const gone = this.steps.splice(at);
    if (!gone.length) return [];
    const stays = new Set(this.steps.flatMap((s) => s.items));
    const dropped = [...new Set(gone.flatMap((s) => s.items))].filter((id) => !stays.has(id));
    for (const id of dropped) this.tools.delete(id);
    this.waiting = this.waiting.filter((w) => this.tools.has(w.id));
    for (const [k, id] of this.runs) if (!this.tools.has(id)) this.runs.delete(k);
    this.goal = gone[0]!.goal;
    if (this.usage) this.usage = { ...this.usage, context: gone[0]!.context };
    this.went++;
    return dropped;
  }

  /** Shepherd's Go back took agy to before this message: agy writes nothing until the next one, so the
   * chat is cut now. Undefined when the message isn't in it. */
  cutBefore(item: string): string[] | undefined {
    const at = this.steps.findIndex((s) => s.items.includes(item));
    return at < 0 ? undefined : this.dropFrom(at);
  }

  /** Its turn is over (Esc, a question declined) and these calls never got a result. */
  endTurn(): ChatItem[] {
    const out: ChatItem[] = [];
    for (const w of this.waiting) {
      const t = this.tools.get(w.id);
      if (!t || t.status !== "running" || t.sub || t.bg) continue;
      t.status = "error";
      t.result = "Interrupted";
      out.push({ ...t });
    }
    return out;
  }
  /** Calls still without a result, which `endTurn` would settle. */
  get unanswered(): boolean {
    return this.waiting.some((w) => {
      const t = this.tools.get(w.id);
      return t?.status === "running" && !t.sub && !t.bg;
    });
  }

  private project(o: any, id: string): ChatItem[] {
    const ts: string | undefined = o.created_at;
    switch (o.type) {
      case "USER_INPUT":
        return this.user(o, id, ts);
      case "PLANNER_RESPONSE":
        return this.reply(o, id, ts);
      case "SYSTEM_MESSAGE":
        return this.messages(o, id, ts);
      case "CHECKPOINT":
        // Until the next reply says how full the context is again.
        if (this.usage) this.usage = { ...this.usage, context: 0, lastCache: undefined };
        return [{ id, kind: "system", text: "Conversation compacted", tone: "info", ts }];
    }
    if (o.source === "MODEL" && (o.type === "GENERIC" || this.waiting.length)) return this.result(o, id);
    // Something agy failed at outside a call (a model that can't be reached).
    if (o.status === "ERROR" && (o.error || o.content)) return [{ id, kind: "system", text: clip(String(o.error ?? agyResult(o).text), 400), tone: "error", ts }];
    return [];
  }

  private user(o: any, id: string, ts?: string): ChatItem[] {
    const text = agyUserText(String(o.content ?? ""));
    const out = this.endTurn();
    this.waiting = this.waiting.filter((w) => this.tools.get(w.id)?.status === "running");
    if (!text) return out;
    this.turnState = "working";
    if (/^\/compact\b/.test(text)) return [...out, { id, kind: "command", text, ts }];
    // Given up at once: the model may only say so in words, without the mark that ends a goal.
    if (this.goal?.status === "active" && text === AGY_GOAL_STOP) {
      this.goal = undefined;
      return [...out, { id, kind: "command", text: "/goal clear", ts }];
    }
    const goal = /^\/goal\s+([\s\S]+)$/.exec(text)?.[1]?.trim();
    // ("/goal clear" is taken as words by agy: the model then says it gave the goal up.)
    if (goal && !/^clear$/i.test(goal)) this.goal = { text: goal, status: "active" };
    if (!this.title) this.title = clip((goal ?? text).split("\n")[0]!, 60);
    return [...out, { id, kind: "user", text, ts }];
  }

  private reply(o: any, id: string, ts?: string): ChatItem[] {
    const out: ChatItem[] = [];
    const read = Number(o.cache_read_tokens) || 0;
    const input = Number(o.input_tokens) || 0;
    const output = Number(o.output_tokens) || 0;
    if (input + read > 0)
      this.usage = {
        ...(this.usage ?? {}),
        context: input + read + output,
        input: (this.usage?.input ?? 0) + input,
        cached: (this.usage?.cached ?? 0) + read,
        output: (this.usage?.output ?? 0) + output,
        lastCache: read / (input + read),
      };
    if (typeof o.model === "string" && o.model) this.usage = { ...(this.usage ?? { context: 0 }), model: agyModel(o.model).model };
    const said = String(o.content ?? "");
    const ends = [...said.matchAll(GOAL_END)].at(-1)?.[1];
    if (ends && this.goal) this.goal = ends === "COMPLETE" ? { ...this.goal, status: "achieved" } : undefined;
    const text = said.replace(GOAL_END, "\n").trim();
    if (text) out.push({ id: `${id}:t`, kind: "assistant", text, ts });
    const calls: any[] = Array.isArray(o.tool_calls) ? o.tool_calls : [];
    calls.forEach((c, i) => {
      if (this.tools.has(`${id}:${i}`)) return;
      const { as, ...shown } = agyTitle(String(c?.name ?? "tool"), c?.args);
      const item: ToolItem = { id: `${id}:${i}`, kind: "tool", name: as ?? String(c?.name ?? "tool"), ...shown, status: "running", ts };
      this.tools.set(item.id, item);
      this.waiting.push({ id: item.id, step: o.step_index + 1 + i });
      out.push({ ...item });
      // Written to again: that sub-agent's row runs again.
      const row = c?.name === "send_message" ? this.tools.get(this.runs.get(String(c.args?.Recipient)) ?? "") : undefined;
      if (row && row.status !== "running") {
        row.status = "running";
        out.push({ ...row });
      }
    });
    if (o.status === "ERROR" && o.error) out.push({ id: `${id}:err`, kind: "system", text: clip(String(o.error), 400), tone: "error", ts });
    this.turnState = calls.length ? "working" : "done";
    return out;
  }

  private result(o: any, id: string): ChatItem[] {
    // The call it answers: the one whose place this is, else the longest waiting.
    let k = this.waiting.findIndex((w) => w.step === o.step_index);
    if (k < 0) k = this.waiting.findIndex((w) => w.step < o.step_index);
    const t = k < 0 ? undefined : this.tools.get(this.waiting[k]!.id);
    if (!t) return [];
    const { text, start, end } = agyResult(o);
    const task = /running as a background task with task id: (\S+)/.exec(text)?.[1];
    if (o.status === "RUNNING" && !task) return [];
    this.waiting.splice(k, 1);
    if (task) {
      // It runs on: a message of agy's own says when it ends.
      t.bg = "shell";
      this.runs.set(task, t.id);
      return [{ ...t }];
    }
    const subs = t.name === "invoke_subagent" && o.status !== "ERROR" ? [...text.matchAll(/"conversationId":\s*"([\w-]+)"/g)].map((m) => m[1]!) : [];
    if (subs.length) {
      for (const s of subs) this.runs.set(s, t.id);
      t.sub = { ref: `agy:${subs[0]}` };
      return [{ ...t }];
    }
    t.status = o.status === "ERROR" || o.status === "CANCELED" || (typeof o.exit_code === "number" && o.exit_code !== 0) ? "error" : "done";
    Object.assign(t, toolOutput(this.full, t.id, text), ranFor(start, end, t.name));
    const out: ChatItem[] = [{ ...t }];
    // A background task it ended itself.
    if (t.name === "manage_task" && t.status === "done" && /kill|stop|terminate/i.test(t.detail ?? "")) {
      const hit = [...this.runs].find(([k]) => (t.detail ?? "").includes(k));
      const row = hit && this.tools.get(hit[1]);
      if (row?.status === "running") out.push(this.settle(row, "error", "Stopped"));
    }
    return out;
  }

  private settle(t: ToolItem, status: "done" | "error", text: string): ChatItem {
    t.status = status;
    Object.assign(t, toolOutput(this.full, t.id, text));
    return { ...t };
  }

  /** A SYSTEM_MESSAGE step: a background command's end, a sub-agent's report, or (in a sub-agent's own
   * transcript) what its parent wrote to it. */
  private messages(o: any, id: string, ts?: string): ChatItem[] {
    const out: ChatItem[] = [];
    const body = /<SYSTEM_MESSAGE>\n?([\s\S]*?)\n?<\/SYSTEM_MESSAGE>/.exec(String(o.content ?? "").replace(/\r\n/g, "\n"))?.[1] ?? "";
    body
      .split(/^(?=\[Message\] timestamp=)/m)
      .map((m) => /^\[Message\] timestamp=\S+ sender=(\S+) priority=\S+ content=([\s\S]*)$/.exec(m.trimEnd()))
      .forEach((m, i) => {
        if (!m) return;
        const [, from, text] = m as unknown as [string, string, string];
        const row = this.tools.get(this.runs.get(from) ?? "");
        if (row?.sub) return void out.push(this.settle(row, "done", text));
        if (row) {
          const code = Number(/Command exited with code (-?\d+)/.exec(text)?.[1] ?? 0);
          return void out.push(this.settle(row, code ? "error" : "done", commandOutput(text.replace(/^Task id "[^"]*" finished with result:\n/, ""))));
        }
        if (from === "system" && STOPPED_ALL.test(text)) {
          for (const x of new Set(this.runs.values())) {
            const t = this.tools.get(x);
            if (t?.status === "running") out.push(this.settle(t, "error", "Stopped as the CLI started again"));
          }
          return;
        }
        if (this.child && from !== "system" && !from.includes("/")) {
          out.push({ id: `${id}:${i}`, kind: "user", text: text.trim(), ts, ...(this.steps.length > 1 ? { from: "parent" as const } : {}) });
          this.title ??= clip(text.trim().split("\n")[0]!, 60);
          this.turnState = "working";
        }
      });
    return out;
  }
}

// ---- what its status line says --------------------------------------------------------------------

export interface AgyStatus {
  id?: string;
  title?: string;
  model?: string;
  modelLabel?: string;
  effort?: string;
  /** Its mode's id in MODES.agy. */
  mode: string;
  window?: number;
  limits?: Usage["limits"];
}

/** The status line's JSON, as Shepherd reads it. */
export function agyStatus(info: any): AgyStatus {
  const str = (v: unknown) => (typeof v === "string" && v ? v : undefined);
  const id = str(info?.model?.id);
  const m = id ? agyModel(id) : undefined;
  const label = str(info?.model?.display_name);
  // Its limits by family: Gemini's own, and the other makers' models'.
  const family = m && !/^gemini/.test(m.model) ? "3p" : "gemini";
  const limits = ([["5h", 300], ["weekly", 10080]] as const).flatMap(([k, windowMinutes]) => {
    const q = info?.quota?.[`${family}-${k}`];
    if (typeof q?.remaining_fraction !== "number") return [];
    const at = Date.parse(q.reset_time ?? "");
    return [{ usedPercent: Math.round((1 - q.remaining_fraction) * 1000) / 10, windowMinutes, ...(Number.isNaN(at) ? {} : { resetsAt: Math.round(at / 60_000) * 60_000 }) }];
  });
  const window = Number(info?.context_window?.context_window_size);
  return {
    id: str(info?.conversation_id) ?? str(info?.session_id),
    title: str(info?.conversation_title),
    model: m?.model,
    modelLabel: label && agyModelLabel(label),
    effort: str(info?.model?.effort) ?? m?.effort,
    mode: str(info?.cycle_mode) ?? "default",
    ...(window > 0 ? { window } : {}),
    ...(limits.length ? { limits } : {}),
  };
}

/** A finished plan waits for the user's reply: agy says "blocked" then, with its input open and no menu. */
export const agyAwaitsPlan = (st: { state?: string | null; msg?: string | null } | null | undefined) => st?.state === "blocked" && /^Approve plan\b/i.test(st.msg ?? "");

/** That plan as a question of Shepherd's own: agy draws no menu for it, so these keys reach no terminal
 * (see `answerPlan`). They name the plan: every one asks the same, and an answer is to the one it was read for. */
export const agyPlan = (plan: string): PromptCard => ({
  question: "Approve this plan?",
  options: [
    { label: "Approve and start", keys: [`plan:approve:${plan}`], selected: true },
    { label: "Ask for changes", keys: [`plan:change:${plan}`], input: true },
  ],
});
export const isAgyPlan = (p: PromptCard | null | undefined): p is PromptCard => !!p?.options[0]?.keys[0]?.startsWith("plan:approve:");
export const AGY_PLAN_APPROVED = "The plan is approved. Go ahead with it.";
/** What gives a goal up: agy has no command for it, and takes "/goal clear" as a goal. */
export const AGY_GOAL_STOP = "Stop the current goal.";

// ---- /rewind --------------------------------------------------------------------------------------

/** agy's list of messages to go back to is up. */
export const agyRewindOpen = (screen: string) => {
  const lines = screen.split("\n");
  const at = lines.findLastIndex((l) => /^\s*Rewind Conversation\s*$/.test(l));
  return at >= 0 && lines.slice(at).some((l) => /enter Select/.test(l));
};
/** The highlighted message in it ("(current)" at its foot). */
export function agyRewindCursor(screen: string): string {
  const lines = screen.split("\n");
  const at = lines.findLastIndex((l) => /^\s*Rewind Conversation\s*$/.test(l));
  const l = at < 0 ? undefined : lines.slice(at).find((x) => /^\s*>\s/.test(x));
  return l ? l.replace(/^\s*>\s*/, "").trim() : "";
}
/** Is a line of that list (a message's first line, cut with "..." when long) this message? `more`: the
 * message had pictures, whose paths follow the text there, or are all of it. */
export function agyShows(line: string, text: string, more = false): boolean {
  const flat = (x: string) => x.replace(/\s+/g, " ").trim();
  const cut = /(\.{3}|…)$/.test(flat(line));
  const shown = flat(line).replace(/(\.{3}|…)$/, "").replace(/^\/plan /, "").trim();
  const said = flat(text.replace(/^\/plan /, ""));
  const first = flat(text.replace(/^\/plan /, "").split("\n").find((l) => l.trim()) ?? "");
  if (!shown || (!first && !more)) return false;
  return shown === first || shown === said || (cut && said.startsWith(shown)) || (more && (said ? shown.startsWith(said) : /^['"]?~?\/[^\s/]+\//.test(shown)));
}
/** What its input holds: the lines between the last two rules, the first after "> ". */
export function agyInput(screen: string): string | undefined {
  const lines = screen.split("\n");
  const rule = (l: string) => /^\s*─{20,}\s*(?:ctx \d+%\s*─*)?\s*$/.test(l);
  const end = lines.findLastIndex(rule);
  const start = end < 0 ? -1 : lines.slice(0, end).findLastIndex(rule);
  if (start < 0) return undefined;
  const box = lines.slice(start + 1, end).join("\n");
  return /^>/.test(box) ? box.replace(/^>\s?/, "").trim() : undefined;
}
