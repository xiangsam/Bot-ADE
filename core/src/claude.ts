// Claude Code transcript (~/.claude/projects/<slug>/<session>.jsonl) → chat items.
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { clip, ranFor, toolOutput, resultText, toolTitle, type ChatItem, type ProjectionUpdate, type TodoItem, type Usage } from "./chat.ts";
import { TODO_MAX, Todos, todoItem, todoItems, todoTitle } from "./todos.ts";
import { inlineImage } from "./images.ts";
import { isPeerMessage, isTaskNotification, parsePeerMessages, parseTaskNotification, type PeerMessage, type TaskNotification } from "./notifications.ts";
import { nameFromScriptPath, parseWorkflowMeta } from "./workflows.ts";
import type { Goal } from "./providers.ts";
import { Scheduled } from "./scheduled.ts";

/** Claude Code keeps a long paste (a message ADE typed in, too) as
 * `<pasted_content id="e30c">…</pasted_content id="e30c">`: the chat shows what was pasted. */
export function unwrapPasted(text: string): string {
  if (!text.includes("<pasted_content")) return text;
  return text.replace(/<pasted_content id="([^"]*)">\n?([\s\S]*?)\n?<\/pasted_content id="\1">/g, "$2");
}

export function claudeProjectsDir(): string {
  return join(process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), ".claude"), "projects");
}

export function claudeSlug(cwd: string): string {
  let real = cwd;
  try {
    real = realpathSync(cwd);
  } catch {}
  return real.replace(/[^a-zA-Z0-9]/g, "-");
}

/** Where Claude Code writes this session's transcript (it may not exist yet). */
export function claudeTranscriptPath(cwd: string, sessionId: string): string {
  const direct = join(claudeProjectsDir(), claudeSlug(cwd), `${sessionId}.jsonl`);
  if (existsSync(direct)) return direct;
  try {
    for (const d of readdirSync(claudeProjectsDir())) {
      const p = join(claudeProjectsDir(), d, `${sessionId}.jsonl`);
      if (existsSync(p)) return p;
    }
  } catch {}
  return direct;
}

const HIDDEN_USER_PREFIXES = [
  "<local-command-stdout>",
  "<local-command-stderr>",
  "<local-command-caveat>",
  "<system-reminder>",
  "<bash-stdout>",
  "<bash-stderr>",
  "Caveat:",
];

function tagValue(s: string, tag: string): string | undefined {
  const m = s.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`));
  return m ? m[1].trim() : undefined;
}

/**
 * Stateful projector: feed it transcript lines in order; it returns the items
 * each line created or changed. Assistant entries that share one API message
 * id are separate lines (one per content block), so blocks are keyed by the
 * entry uuid + block index.
 */
/** A message the user typed (not a tool's result, a teammate's message, or Claude's own note). */
function isPrompt(o: any): boolean {
  if (o.type !== "user" || o.isMeta || o.isCompactSummary) return false;
  const c = o.message?.content;
  if (typeof c === "string") return !isTaskNotification(c) && !isPeerMessage(c);
  return Array.isArray(c) && !c.some((b: any) => b?.type === "tool_result");
}

/** A Workflow call's card as its launch shows it: the script's name and phases. */
function workflowOf(input: any): NonNullable<Extract<ChatItem, { kind: "tool" }>["workflow"]> {
  let script = typeof input?.script === "string" ? input.script : "";
  const path = typeof input?.scriptPath === "string" ? input.scriptPath : "";
  if (!script && path) {
    // The model picks this path: only an absolute, regular, small file is read (a FIFO or a device would hang the core).
    try {
      const st = path.startsWith("/") ? statSync(path) : undefined;
      if (st?.isFile() && st.size < 1 << 20) script = readFileSync(path, "utf8");
    } catch {}
  }
  const meta = parseWorkflowMeta(script);
  return { name: meta.name ?? (path ? nameFromScriptPath(path) : undefined) ?? "Workflow", summary: meta.description, status: "starting", phases: meta.phases, agents: [] };
}

/** Claude Code's to-do tools (TaskList and TaskGet change nothing). */
const TODO_TOOLS = new Set(["TodoWrite", "TaskCreate", "TaskUpdate"]);

/** A launch note's "Label: value" line. */
const noteLine = (text: string, label: string) => text.match(new RegExp(`^${label}: (.+)$`, "m"))?.[1]?.trim();

/** What a teammate's notice says, for those that get a row (one about its going idle or ending settles
 * its Agent row instead). */
const NOTICE_WORDS: Record<string, string> = {
  task_assignment: "was given a task",
  task_completed: "completed a task",
  shutdown_request: "was asked to stop",
  shutdown_rejected: "is not stopping yet",
  plan_approval_request: "asks for its plan to be approved",
  plan_approval_response: "got an answer on its plan",
  permission_request: "asks for permission",
  permission_response: "got an answer on a permission",
};

/** Ends a background task (KillShell, KillBash: its older names). */
const STOP_TOOLS = new Set(["TaskStop", "KillShell", "KillBash"]);

/** What a message says, and its images (kept as files): plain text, or a list of parts. */
function saidIn(c: unknown): { text: string; images: number; paths: string[] } {
  if (typeof c === "string") return { text: c, images: 0, paths: [] };
  const parts: any[] = Array.isArray(c) ? c : [];
  const pictures = parts.filter((b) => b?.type === "image");
  return {
    text: parts.flatMap((b) => (b?.type === "text" && typeof b.text === "string" ? [b.text] : [])).join("\n"),
    images: pictures.length,
    paths: pictures.flatMap((b) => inlineImage(b.source?.media_type, b.source?.data) ?? []),
  };
}

/** A "thinking" block that is said to the user: what the model wrote before a tool call, which Claude Code
 * keeps (and shows, marked "summary") only as a summary. Its signature names its kind near the start. */
const isNarration = (signature: unknown) => typeof signature === "string" && Buffer.from(signature.slice(0, 64), "base64").includes("\tnarration");

export class ClaudeProjector {
  full = new Map<string, string>();
  /** It projects a sub-agent's own transcript (every line `isSidechain`), not a session's. */
  readonly sidechain: boolean;
  constructor(opts?: { sidechain?: boolean }) {
    this.sidechain = !!opts?.sidechain;
  }
  /** A line of the thread this projects: the session's main thread, or the sub-agent's own. */
  private ours = (o: any) => !!o?.isSidechain === this.sidechain;
  /** Agent calls' sub-agent types, until their results name the sub-agent. */
  private agentTypes = new Map<string, string>();
  /** Agent calls whose sub-agent runs in the background: the core settles their rows. */
  background = new Set<string>();
  /** Background tasks by Claude's id for them → the row that started each. */
  private taskRows = new Map<string, string>();
  /** Teammates (agent teams) by the row that started each. One lives on after its turn: it goes idle,
   * and works again when written to. `since`: when it last had something to do; `told`: it has
   * reported since then. */
  private mates = new Map<string, { name: string; agentId?: string; since: number; told: boolean }>();
  /** Claude has more to do in this turn: a message or a helper's report it hasn't replied to yet, or a reply that
   * goes on with a tool call (which can take a while to write). */
  owesReply = false;
  /** SendMessage calls still without a result: who each writes to. */
  private writesTo = new Map<string, string>();
  /** Workflow rows the core settled from the run's own final file: a later notification changes nothing. */
  finalized = new Set<string>();
  /** How full the context is after the latest reply. */
  usage?: Usage;
  private tallied = new Map<string, { input: number; cached: number; output: number }>();
  private totals = { input: 0, cached: 0, output: 0 };
  private tools = new Map<string, Extract<ChatItem, { kind: "tool" }>>();
  private commands = new Map<string, Extract<ChatItem, { kind: "command" }>>();
  private lastCommand?: Extract<ChatItem, { kind: "command" }>;
  /** The model a /model chose (from ADE's footer or in the terminal) since the last reply: the
   * reply after it names the model itself. `id` when the command named it; `label` as Claude said. */
  modelChoice?: { id?: string; label: string };
  /** A command's output: a /model that took is the model from now on. */
  /** The level the latest /effort set, as Claude's reply said it (typed in ADE or the terminal). */
  effortChoice?: string;
  private noteOutput(cmd: Extract<ChatItem, { kind: "command" }>, out: string) {
    if (/^\/effort\b/.test(cmd.text.trim())) {
      const e = /Set effort level to (low|medium|high|xhigh|max)\b/.exec(out)?.[1];
      if (e) this.effortChoice = e;
      return;
    }
    const m = /^\/model\b\s*(.*)$/.exec(cmd.text.trim());
    const said = /^Set model to\s+`?([^`\n]+?)`?(?:\s+and\b|\s*$)/m.exec(out.trim());
    if (!m || !said) return;
    const label = said[1]!.split(" · ")[0]!.trim();
    this.modelChoice = { ...(m[1] ? { id: m[1].trim() } : {}), label };
  }
  title?: string;
  /** The goal /goal set: active until Claude's Stop hook finds it met (achieved, shown until the
   * next message) or /goal clear takes it away. */
  /** Wakeups and cron jobs it has coming. */
  scheduled = new Scheduled();
  goal?: Goal;
  /** The main thread's lines in order, each with the items it first made: a prompt whose parent is
   * an earlier line (Claude Code's /rewind) drops what came after that line. */
  private chain: { uuid: string; items: string[] }[] = [];
  /** The to-do list: TodoWrite sends it whole; the Task tools change it one task at a time. */
  todos = new Todos();
  private tasks = new Map<string, TodoItem>();
  /** Task calls' inputs until their results (which give a new task its id). */
  private taskInputs = new Map<string, any>();
  private seen = new Set<string>();
  private prompts = new Set<string>();

  push(line: string): ProjectionUpdate {
    // A sub-agent's request logs are large and never shown: skipped before parsing.
    if (this.sidechain && line.slice(0, 80).includes('"api-request')) return { upserts: [] };
    let o: any;
    try {
      o = JSON.parse(line);
    } catch {
      return { upserts: [] };
    }
    const main = typeof o?.uuid === "string" && this.ours(o);
    let removes: string[] | undefined;
    // (Claude writes parentUuid on every line, null at the start; a line without it says nothing.)
    if (main && !this.sidechain && "parentUuid" in o && isPrompt(o) && this.chain.length && o.parentUuid !== this.chain[this.chain.length - 1]!.uuid) {
      const at = o.parentUuid == null ? -1 : this.chain.findIndex((c) => c.uuid === o.parentUuid);
      if (o.parentUuid == null || at >= 0) {
        const dropped = this.chain.slice(at + 1).flatMap((c) => c.items);
        // Only a real rewind: it goes back before a message the user sent, never just a line or two.
        if (dropped.some((id) => this.prompts.has(id))) removes = this.dropFrom(at + 1);
      }
    }
    const upd = this.project(o);
    if (main) {
      const fresh = upd.upserts.filter((u) => !this.seen.has(u.id)).map((u) => u.id);
      for (const id of fresh) this.seen.add(id);
      for (const u of upd.upserts)
        if (u.kind === "user") {
          this.prompts.add(u.id);
          this.todos.user(u.id);
        }
      if (this.goal?.status === "achieved" && upd.upserts.some((u) => u.kind === "user")) this.goal = undefined;
      this.chain.push({ uuid: o.uuid, items: fresh });
    }
    return removes ? { ...upd, removes } : upd;
  }

  /** The chain's lines from `at` on are gone: what they made, and what is known of it. */
  private dropFrom(at: number): string[] {
    const dropped = this.chain.slice(at).flatMap((c) => c.items);
    this.chain = this.chain.slice(0, at);
    for (const id of dropped) {
      this.seen.delete(id);
      this.prompts.delete(id);
      this.tools.delete(id);
      this.taskInputs.delete(id);
      this.mates.delete(id);
      this.background.delete(id);
    }
    // The list is the latest one left; the Task tools go on from it.
    this.todos.drop(dropped);
    this.tasks = new Map((this.todos.list?.items ?? []).filter((t) => t.id).map((t) => [t.id!, t]));
    return dropped;
  }

  /** Claude Code's /rewind restored the conversation to before this message of the user's. Claude
   * writes nothing for that until the next message (whose parent then says so), so the core says
   * it: the message and all after it go. Undefined when the message isn't in the chain. */
  cutBefore(item: string): string[] | undefined {
    const at = this.chain.findIndex((c) => c.items.includes(item));
    return at < 0 ? undefined : this.dropFrom(at);
  }

  private project(o: any): ProjectionUpdate {
    const upserts: ChatItem[] = [];
    const ts: string | undefined = o.timestamp;
    const u = o.type === "assistant" && this.ours(o) ? o.message?.usage : undefined;
    if (u) {
      const context = (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.output_tokens ?? 0);
      const model = typeof o.message?.model === "string" && !o.message.model.startsWith("<") ? o.message.model : this.usage?.model;
      // Each content block's line repeats its message's usage: count a message once, at its latest.
      const t = { input: (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0), cached: u.cache_read_input_tokens ?? 0, output: u.output_tokens ?? 0 };
      const key = String(o.message?.id ?? o.uuid ?? this.tallied.size);
      const was = this.tallied.get(key);
      this.tallied.set(key, t);
      for (const k of ["input", "cached", "output"] as const) this.totals[k] += t[k] - (was?.[k] ?? 0);
      const sent = t.input + t.cached;
      const lastCache = sent > 0 ? t.cached / sent : undefined;
      if (context > 0) this.usage = { context, ...(model ? { model } : {}), ...this.totals, ...(lastCache !== undefined ? { lastCache } : {}) };
      // A reply names its model: a /model before it is no longer news.
      if (context > 0 && model) this.modelChoice = undefined;
      else if (this.usage) this.usage = { ...this.usage, ...this.totals };
    }
    switch (o.type) {
      case "user": {
        // The summary that opens a compacted conversation is Claude's, not the user's.
        if (!this.ours(o) || o.isCompactSummary) break;
        if (o.isMeta) {
          if (this.sidechain) this.sideMeta(o, ts, upserts);
          break;
        }
        const c = o.message?.content;
        if (typeof c === "string") {
          this.userText(o.uuid, c, ts, upserts, 0);
        } else if (Array.isArray(c)) {
          for (const b of c) {
            if (b?.type === "tool_result") {
              this.scheduled.result(b.tool_use_id, !!b.is_error, resultText(b.content));
              const t = this.tools.get(b.tool_use_id);
              if (t) {
                const text = resultText(b.content);
                const r = o.toolUseResult;
                if (t.workflow && !b.is_error && (r?.status === "async_launched" || /^Workflow launched/.test(text))) {
                  // The run goes on in the background: the core follows its folder, and the
                  // launch note is not output.
                  const str = (v: unknown) => (typeof v === "string" && v ? v : undefined);
                  t.workflow = {
                    ...t.workflow,
                    name: str(r?.workflowName) ?? t.workflow.name,
                    summary: str(r?.summary) ?? t.workflow.summary,
                    runId: str(r?.runId) ?? noteLine(text, "Run ID"),
                    taskId: str(r?.taskId) ?? noteLine(text, "Task ID"),
                    dir: str(r?.transcriptDir) ?? noteLine(text, "Transcript dir"),
                    status: "running",
                    startMs: ts ? Date.parse(ts) || undefined : undefined,
                  };
                  this.runsOn(t.id, t.workflow.taskId);
                  upserts.push({ ...t });
                  continue;
                }
                if (t.workflow) t.workflow = { ...t.workflow, status: b.is_error ? "failed" : "completed" };
                if (TODO_TOOLS.has(t.name)) this.todoResult(t, !!b.is_error, o.toolUseResult, text);
                const agentId = (t.name === "Agent" || t.name === "Task") && !b.is_error ? (typeof r?.agentId === "string" ? r.agentId : text.match(/agentId: (\w+)/)?.[1]) : undefined;
                if (agentId) t.sub = { ...t.sub, ref: `claude:${agentId}`, type: t.sub?.type ?? this.agentTypes.get(t.id) };
                if (t.name === "Bash" && !b.is_error && (typeof r?.backgroundTaskId === "string" || /^Command running in background with ID/.test(text))) {
                  // A background shell (asked for, or a long command moved there): the row runs
                  // until its task notification, or the TaskStop that ends it.
                  this.runsOn(t.id, typeof r?.backgroundTaskId === "string" ? r.backgroundTaskId : text.match(/with ID: (\w+)/)?.[1]);
                  t.bg = "shell";
                  upserts.push({ ...t });
                  continue;
                }
                if (t.name === "Agent" && !b.is_error && (r?.status === "teammate_spawned" || /^Spawned successfully\b/.test(text))) {
                  // A teammate: it works in the background, and says itself when it is done.
                  const id = agentId ?? text.match(/^agent_id: ([\w-]+)$/m)?.[1];
                  const name = typeof r?.name === "string" ? r.name : noteLine(text, "name");
                  if (id) t.sub = { ...t.sub, ref: `claude:${id}`, type: t.sub?.type ?? this.agentTypes.get(t.id), name };
                  this.runsOn(t.id, id);
                  this.mates.set(t.id, { name: name ?? "", agentId: id, since: Date.parse(ts ?? "") || 0, told: false });
                  upserts.push({ ...t });
                  continue;
                }
                if (!b.is_error && /^Async agent launched/.test(text)) {
                  // A background sub-agent: the row runs on (the core follows the sub-agent's own
                  // transcript) and its internal launch note is not output.
                  this.runsOn(t.id, agentId);
                  if (agentId) upserts.push({ ...t });
                  continue;
                }
                t.status = b.is_error ? "error" : "done";
                Object.assign(t, toolOutput(this.full, t.id, text), ranFor(t.ts, ts, t.name));
                upserts.push({ ...t });
                const to = this.writesTo.get(t.id);
                this.writesTo.delete(t.id);
                if (to && !b.is_error && r?.success !== false && !/^\s*\{\s*"success":\s*false/.test(text)) this.mateWoken(to, ts, upserts);
                if (STOP_TOOLS.has(t.name) && !b.is_error) this.taskStopped(r?.task_id ?? r?.shell_id ?? text.match(/"(?:task|shell)_id":\s*"([^"]+)"/)?.[1], upserts);
              }
            }
          }
          const { text, images, paths } = saidIn(c);
          if (text || images) this.userText(o.uuid, text, ts, upserts, images, paths);
        }
        break;
      }
      case "queue-operation":
        // A task's end is noted here at once; its message comes only with the next turn (a shell
        // stopped from Claude's own /tasks while it rests waits for the user's next message).
        if (o.operation === "enqueue" && typeof o.content === "string" && isTaskNotification(o.content)) this.notified(o.content, upserts);
        break;
      case "attachment": {
        const at = o.attachment;
        // /goal's state: set (not met, a sentinel), achieved (met, with the hook's reason), or
        // cleared (met, a sentinel without a reason).
        if (this.ours(o) && at?.type === "goal_status" && typeof at.condition === "string") {
          if (!at.met) this.goal = { text: at.condition, status: "active" };
          else if (at.sentinel && at.reason == null) this.goal = undefined;
          else this.goal = { text: at.condition, status: "achieved" };
          break;
        }
        if (this.ours(o) && at?.type === "session_cron_carry") {
          this.scheduled.carried(at, ts);
          break;
        }
        // A message typed while Claude was working: it waited in Claude's queue. With images it is in
        // parts, as any message of the user's.
        if (!this.ours(o) || at?.type !== "queued_command") break;
        const { text, images, paths } = saidIn(at.prompt);
        // A background task ended while Claude was busy: it settles its row, it isn't a message.
        if (at.commandMode === "task-notification" || isTaskNotification(text)) {
          this.notified(text, upserts);
          break;
        }
        if (at.commandMode && at.commandMode !== "prompt") break;
        this.userText(at.source_uuid ?? o.uuid, text, ts, upserts, images, paths);
        break;
      }
      case "assistant": {
        if (!this.ours(o)) break;
        const c = o.message?.content;
        this.owesReply = o.message?.stop_reason === "tool_use";
        if (!Array.isArray(c)) break;
        c.forEach((b: any, i: number) => {
          const id = `${o.uuid}:${i}`;
          if (b?.type === "text" && b.text?.trim()) {
            if (b.text.trim() === "No response requested.") return;
            upserts.push({ id, kind: "assistant", text: b.text, ts });
          } else if (b?.type === "thinking" && b.thinking?.trim()) {
            upserts.push(isNarration(b.signature) ? { id, kind: "assistant", text: b.thinking.trim(), summary: true, ts } : { id, kind: "thinking", text: b.thinking, ts });
          } else if (b?.type === "tool_use") {
            this.scheduled.call(b.id, b.name, b.input, ts);
            const { title, detail, diff } = toolTitle(b.name, b.input);
            const workflow = b.name === "Workflow" ? workflowOf(b.input) : undefined;
            const item: Extract<ChatItem, { kind: "tool" }> = {
              id: b.id ?? id,
              kind: "tool",
              name: b.name,
              title,
              detail,
              diff,
              status: "running",
              ts,
            };
            // The script is long and the card shows what it says: name and phases.
            if (workflow) Object.assign(item, { title: workflow.name, detail: workflow.summary, workflow });
            if (b.name === "TodoWrite" && b.id) {
              // A whole list each call: it is the list from now (an error takes it back).
              item.todos = todoItems(b.input?.todos, (x) => todoItem(x.content, x.status, x.activeForm));
              this.todos.set(item.id, item.todos);
            } else if ((b.name === "TaskCreate" || b.name === "TaskUpdate") && b.id) this.taskInputs.set(b.id, b.input ?? {});
            else if ((b.name === "Agent" || b.name === "Task") && typeof b.input?.subagent_type === "string") this.agentTypes.set(item.id, b.input.subagent_type);
            // (A shutdown request is an object, not a message.)
            else if (b.name === "SendMessage" && typeof b.input?.to === "string" && typeof b.input.message === "string") this.writesTo.set(item.id, b.input.to);
            this.tools.set(item.id, item);
            upserts.push({ ...item });
          }
        });
        if (o.isApiErrorMessage || o.error) {
          upserts.push({ id: `${o.uuid}:err`, kind: "system", text: String(o.error ?? "API error"), tone: "error", ts });
        }
        break;
      }
      case "system": {
        if (!this.ours(o)) break;
        if (o.subtype === "local_command" && typeof o.content === "string") {
          const name = tagValue(o.content, "command-name");
          const out = tagValue(o.content, "local-command-stdout");
          if (name) {
            const args = tagValue(o.content, "command-args");
            const cmd: Extract<ChatItem, { kind: "command" }> = {
              id: o.uuid,
              kind: "command",
              text: args ? `${name} ${args}` : name,
              ts,
            };
            this.commands.set(cmd.id, cmd);
            this.lastCommand = cmd;
            upserts.push({ ...cmd });
          } else if (out != null && this.lastCommand) {
            this.lastCommand.output = clip(out, 2000);
            this.noteOutput(this.lastCommand, out);
            upserts.push({ ...this.lastCommand });
          }
        } else if (o.subtype === "away_summary" && typeof o.content === "string") {
          // Its recap when you come back: the hint to turn recaps off is Claude's own setting, not news.
          const text = o.content.replace(/\s*\(turn off recaps in \/config\)\s*$/i, "").trim();
          if (text) upserts.push({ id: o.uuid, kind: "system", text: clip(text, 2000), tone: "recap", ts });
        } else if (o.subtype === "compact_boundary") {
          upserts.push({ id: o.uuid, kind: "system", text: "Conversation compacted", tone: "info", ts });
        } else if (o.level === "error" && typeof o.content === "string") {
          upserts.push({ id: o.uuid, kind: "system", text: clip(o.content, 400), tone: "error", ts });
        }
        break;
      }
      case "ai-title":
      case "custom-title": {
        const t = o.title ?? o.aiTitle ?? o.customTitle;
        if (typeof t === "string" && t.trim()) this.title = t.trim();
        break;
      }
      case "summary": {
        if (typeof o.summary === "string" && !this.title) this.title = o.summary;
        break;
      }
    }
    return { upserts, title: this.title };
  }

  /** A to-do call's result: an error takes TodoWrite's list back; a Task call changes the list. */
  private todoResult(t: Extract<ChatItem, { kind: "tool" }>, error: boolean, r: any, text: string) {
    const input = this.taskInputs.get(t.id);
    this.taskInputs.delete(t.id);
    if (t.name === "TodoWrite") {
      if (error) {
        this.todos.drop([t.id]);
        t.todos = undefined;
      }
      return;
    }
    if (error || !input) return;
    let id: string | undefined;
    if (t.name === "TaskCreate") {
      // The result names the new task's id (its text too: "Task #1 created successfully: …").
      const raw = r?.task?.id ?? text.match(/^Task #(\d+) created/)?.[1];
      id = raw != null ? String(raw) : undefined;
      const item = id ? todoItem(input.subject ?? r?.task?.subject, "pending", input.activeForm, id) : undefined;
      if (!item || (this.tasks.size >= TODO_MAX && !this.tasks.has(id!))) return;
      this.tasks.set(id!, item);
    } else if (t.name === "TaskUpdate") {
      id = input.taskId != null ? String(input.taskId) : undefined;
      const was = id ? this.tasks.get(id) : undefined;
      if (!was || r?.success === false) return;
      const status = r?.statusChange?.to ?? input.status;
      if (status === "deleted") this.tasks.delete(id!);
      else {
        const next = todoItem(input.subject ?? was.text, status ?? was.status, input.activeForm ?? was.active, id);
        if (next) this.tasks.set(id!, next);
      }
    } else return;
    t.todos = [...this.tasks.values()];
    t.title = todoTitle(t.title, t.todos, id);
    this.todos.set(t.id, t.todos);
  }

  /** The row goes on in the background, as the task `task`. */
  private runsOn(row: string, task: string | undefined) {
    this.background.add(row);
    if (task) this.taskRows.set(task, row);
  }

  /** TaskStop ended a task: Claude sends no notification for a shell or a workflow stopped so. */
  private taskStopped(task: unknown, out: ChatItem[]) {
    const t = this.tools.get(this.taskRows.get(String(task ?? "")) ?? "");
    if (t?.status === "running") this.settle(t, { status: "killed" }, out);
  }

  /** A background task's end: its row (Workflow, Agent) settles, with the task's result. */
  private notified(text: string, out: ChatItem[]) {
    const n = parseTaskNotification(text);
    const t = n?.toolUseId ? this.tools.get(n.toolUseId) : undefined;
    if (!n || !t) return;
    // A teammate that had gone idle was ended: what it reported stays its result.
    if (this.mates.has(t.id) && t.status !== "running" && n.status !== "completed") out.push({ ...t });
    else this.settle(t, n, out);
  }

  /** Since when the teammate behind this row has had something to do; undefined for any other row. */
  mateSince(row: string): number | undefined {
    return this.mates.get(row)?.since;
  }

  /** The latest teammate of this name (or agent id, or "name@team"), and its row; with `running`, one
   * that still runs first (a later one can have taken the name). */
  private mate(name: string, running = false) {
    const all = [...this.mates].reverse().flatMap(([row, m]) => {
      const t = this.tools.get(row);
      return t ? [{ m, t }] : [];
    });
    const named = all.filter(({ m }) => m.name === name || m.agentId === name);
    const of = named.length ? named : all.filter(({ m }) => m.name === name.replace(/@[^@]*$/, ""));
    return (running ? of.find(({ t }) => t.status === "running") : undefined) ?? of[0];
  }

  /** Written to, a teammate takes its work up again: its row runs until it is idle once more. */
  private mateWoken(to: string, ts: string | undefined, out: ChatItem[]) {
    const at = this.mate(to);
    if (!at) return;
    at.m.since = Date.parse(ts ?? "") || at.m.since;
    at.m.told = false;
    if (at.t.status === "running") return;
    Object.assign(at.t, { status: "running", result: undefined, resultChars: undefined });
    out.push({ ...at.t });
  }

  /** A message from another Claude session: a row of its own, never the user's words. */
  private peerMessage(id: string, p: PeerMessage, ts: string | undefined, out: ChatItem[]) {
    if (this.sidechain && p.teammate && p.from === "team-lead" && !p.notice) {
      // In a teammate's own chat, what its lead asks is the message.
      if (p.body) out.push({ id, kind: "user", text: p.body, ts, from: "parent" });
      return;
    }
    const who = p.from || (p.teammate ? "Teammate" : "Another session");
    const row = (title: string, body: string) =>
      out.push({ id, kind: "tool", name: p.teammate ? "Teammate" : "Message", title: clip(title, 120), status: "done", ts, ...toolOutput(this.full, id, body) });
    const at = p.teammate ? this.mate(p.from, true) : undefined;
    const n = p.notice;
    if (!n) {
      if (at) at.m.told = true;
      row(`${who}: ${p.summary ?? p.body.split("\n")[0] ?? ""}`, p.body);
      return;
    }
    const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
    const result = str(n.result);
    if (n.type === "idle_notification") {
      const failed = n.idleReason === "failed";
      const stopped = n.idleReason === "interrupted";
      const why = str(n.failureReason) || str(n.error);
      // Its reply again, when it also sent it as a message: said once.
      if (failed) row(`${who} failed`, why || result);
      else if (result && !at?.m.told) row(`${who} finished`, result);
      // (One from before it was last written to says nothing of the work it has now.)
      if (!at || (Date.parse(str(n.timestamp)) || Infinity) < at.m.since) return;
      at.t.status = failed || stopped ? "error" : "done";
      Object.assign(at.t, toolOutput(this.full, at.t.id, failed ? why || "Failed" : stopped ? "Interrupted" : result), ranFor(at.t.ts, ts, at.t.name));
      out.push({ ...at.t });
      return;
    }
    if (n.type === "teammate_terminated" || n.type === "shutdown_approved") {
      if (at?.t.status !== "running") return;
      at.t.status = "done";
      out.push({ ...at.t });
      return;
    }
    row(`${who} ${NOTICE_WORDS[n.type] ?? "sent a notice"}`, str(n.message) || str(n.reason) || str(n.subject) || str(n.taskSubject) || str(n.description));
  }

  private settle(t: Extract<ChatItem, { kind: "tool" }>, n: TaskNotification, out: ChatItem[]) {
    if (this.finalized.has(t.id)) return;
    // ("stopped": what a resumed Claude says of a task its last run left.)
    const killed = n.status === "killed" || n.status === "stopped";
    if (t.bg === "shell") {
      // "Background command "Run tests" completed (exit code 1)": no result, the summary says it.
      t.status = n.status === "completed" && !/exit code [1-9]/.test(n.summary ?? "") ? "done" : "error";
      Object.assign(t, toolOutput(this.full, t.id, n.summary ?? (killed ? "Stopped" : n.status)));
      out.push({ ...t });
      return;
    }
    const ok = n.status === "completed";
    t.status = ok ? "done" : "error";
    if (ok) {
      if (n.result) Object.assign(t, toolOutput(this.full, t.id, n.result));
    } else Object.assign(t, toolOutput(this.full, t.id, "Stopped"));
    if (t.sub && n.usage) t.sub = { ...t.sub, tokens: n.usage.tokens ?? t.sub.tokens, durationMs: n.usage.durationMs ?? t.sub.durationMs };
    if (t.workflow) {
      const u = n.usage;
      t.workflow = {
        ...t.workflow,
        status: ok ? "completed" : killed ? "killed" : "failed",
        durationMs: u?.durationMs ?? t.workflow.durationMs,
        tokens: u?.tokens ?? t.workflow.tokens,
        toolCalls: u?.toolUses ?? t.workflow.toolCalls,
      };
    }
    out.push({ ...t });
  }

  /** A sub-agent's meta line: a message its parent sent it (SendMessage) shows; a notice that one of
   * its own background children ended settles that child's row; the rest (images, reminders) stays hidden. */
  private sideMeta(o: any, ts: string | undefined, out: ChatItem[]) {
    const c = o.message?.content;
    const text = typeof c === "string" ? c : Array.isArray(c) ? c.map((b: any) => (b?.type === "text" ? b.text : "")).join("\n") : "";
    const kind = o.origin?.kind;
    if (o.uuid && isPeerMessage(text)) this.userText(o.uuid, text, ts, out, 0);
    else if (kind === "coordinator" && o.uuid) {
      const t = text.replace(/^The coordinator sent a message while you were working:\n?/, "").trim();
      if (t) out.push({ id: o.uuid, kind: "user", text: t, ts, from: "parent" });
    } else if (kind === "task-notification") {
      const at = text.indexOf("<task-notification>");
      if (at >= 0) this.notified(text.slice(at), out);
    }
  }

  private userText(uuid: string, text: string, ts: string | undefined, out: ChatItem[], images: number, paths: string[] = []) {
    const t = unwrapPasted(text).trim();
    if (!t && !images) return;
    if (isTaskNotification(t)) {
      this.owesReply = true;
      this.notified(t, out);
      return;
    }
    const peers = parsePeerMessages(t, this.sidechain);
    if (peers.length) {
      this.owesReply = true;
      peers.forEach((p, i) => this.peerMessage(i ? `${uuid}:${i}` : uuid, p, ts, out));
      return;
    }
    if (HIDDEN_USER_PREFIXES.some((p) => t.startsWith(p))) {
      const stdout = tagValue(t, "local-command-stdout");
      if (stdout != null && this.lastCommand) {
        this.lastCommand.output = clip(stdout, 2000);
        this.noteOutput(this.lastCommand, stdout);
        out.push({ ...this.lastCommand });
      }
      return;
    }
    if (t.startsWith("<command-name>") || t.startsWith("<command-message>")) {
      const name = tagValue(t, "command-name") ?? "";
      const args = tagValue(t, "command-args");
      const cmd: Extract<ChatItem, { kind: "command" }> = { id: uuid, kind: "command", text: args ? `${name} ${args}` : name, ts };
      this.lastCommand = cmd;
      out.push({ ...cmd });
      return;
    }
    if (t.startsWith("[Request interrupted by user")) {
      this.owesReply = false;
      out.push({ id: uuid, kind: "system", text: "Interrupted", tone: "warn", ts });
      // Running tools of an interrupted turn never get results.
      for (const tool of this.tools.values()) {
        // A background sub-agent outlives its parent's turn.
        if (tool.status === "running" && !this.background.has(tool.id)) {
          if (TODO_TOOLS.has(tool.name)) this.todos.stale(tool.id);
          tool.status = "error";
          tool.result = "Interrupted";
          out.push({ ...tool });
        }
      }
      return;
    }
    // Claude writes "[Image #1]" where a pasted image sits; the thumbnails show it instead.
    const shown = images ? t.replace(/\[Image #\d+\] ?/g, "").trim() : t;
    this.owesReply = true;
    out.push({ id: uuid, kind: "user", text: shown, ts, images: images || undefined, imagePaths: paths.length ? paths : undefined });
  }
}
