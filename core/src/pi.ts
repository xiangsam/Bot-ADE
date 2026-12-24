// Pi session (~/.pi/agent/sessions/--<cwd>--/<ts>_<id>.jsonl) → chat items.
import { existsSync, readdirSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { clip, ranFor, toolOutput, resultText, toolTitle, type ChatItem, type ProjectionUpdate, type Usage } from "./chat.ts";
import { inlineImage } from "./images.ts";
import { Todos, todoItem, todoItems, todoTitle } from "./todos.ts";

export function piSessionsDir(): string {
  return join(process.env.PI_CODING_AGENT_DIR ?? join(homedir(), ".pi", "agent"), "sessions");
}

export function piSlug(cwd: string): string {
  let real = cwd;
  try {
    real = realpathSync(cwd);
  } catch {}
  return `--${real.replace(/^[/\\]/, "").replace(/[/\\:]/g, "-")}--`;
}

export function piSessionPath(cwd: string, sessionId: string): string | undefined {
  const root = piSessionsDir();
  const dirs = [piSlug(cwd)];
  try {
    for (const d of readdirSync(root)) if (!dirs.includes(d)) dirs.push(d);
  } catch {
    return undefined;
  }
  for (const d of dirs) {
    const p = join(root, d);
    if (!existsSync(p)) continue;
    for (const f of readdirSync(p)) if (f.endsWith(`_${sessionId}.jsonl`)) return join(p, f);
  }
  return undefined;
}

// Pi's built-in tool names are lowercase; map them to the shared titles.
const PI_TOOL: Record<string, string> = { bash: "Bash", read: "Read", write: "Write", edit: "Edit", grep: "Grep", find: "Glob", ls: "Glob" };

/** Shepherd's Pi tools (ext/ade-pi-tools.ts): sub-agents and background shells. */
const TASK_MESSAGE = "ade_task";
const TASK_TOOLS = new Set(["subagent_run", "subagent_message", "subagent_stop", "background_run", "background_output", "background_stop", "background_tasks"]);

/** Titles for Shepherd's Pi tools; undefined for any other tool. */
function taskTitle(name: string, a: any): { title: string; detail?: string; diff?: string } | undefined {
  const who = typeof a?.id === "string" ? a.id : "";
  switch (name) {
    case "subagent_run":
      return { title: `Agent · ${String(a?.name || String(a?.task ?? "").split(/\s+/).slice(0, 4).join(" ") || "sub-agent")}`, detail: typeof a?.task === "string" ? a.task : undefined };
    case "subagent_message":
      return { title: `Message ${who}`, detail: typeof a?.message === "string" ? a.message : undefined };
    case "subagent_stop":
      return { title: `Stop ${who}` };
    case "background_run":
      return { title: clip(String(a?.command ?? "").split("\n")[0] ?? "", 80), detail: typeof a?.command === "string" ? a.command : undefined };
    case "background_output":
      return { title: `Read output of ${who}` };
    case "background_stop":
      return { title: `Stop ${who}` };
    case "background_tasks":
      return { title: "List background tasks" };
  }
  return undefined;
}

/** Text of a message's content: a string, or its text blocks. */
const textOf = (c: unknown): string =>
  typeof c === "string" ? c : Array.isArray(c) ? c.filter((b: any) => b?.type === "text" && typeof b.text === "string").map((b: any) => b.text).join("\n") : "";

/** One entry of the session's tree: its parent, what it showed, and the context after it. */
interface Entry {
  parent: string | null;
  items: ChatItem[];
  context?: number;
}

export class PiProjector {
  full = new Map<string, string>();
  /** How full the context is after the latest reply. */
  usage?: Usage;
  private tools = new Map<string, Extract<ChatItem, { kind: "tool" }>>();
  title?: string;
  turnState?: "working" | "done";
  /** Pi's todo tool: each result has the whole list after it. */
  todos = new Todos();
  /** The thinking level the transcript last set (Pi writes a change as it happens). */
  thinkingLevel?: string;
  /** The model it runs, whole: "provider/id". A model's own id may hold slashes too
   * ("magpie" + "kr-magpie/claude/…"), so the id alone reads as another provider's. */
  modelRef?: string;
  /** Pi's session is a tree: every entry names its parent, and /tree (or Shepherd's Go back) only
   * moves Pi's pointer, so the next entry hangs off an older one. The chat is the path from the
   * root to the latest entry: `path`, the entries on it in order. */
  private entries = new Map<string, Entry>();
  private path: string[] = [];
  private lastId?: string;

  push(line: string): ProjectionUpdate {
    let o: any;
    try {
      o = JSON.parse(line);
    } catch {
      return { upserts: [] };
    }
    if (o?.type === "session" || typeof o?.id !== "string" || !("parentId" in o)) return this.project(o);
    const parent: string | null = typeof o.parentId === "string" ? o.parentId : null;
    let removes: string[] | undefined;
    const back: ChatItem[] = [];
    const leaf = this.path.length ? this.path[this.path.length - 1]! : null;
    if (parent !== leaf && (parent === null || this.entries.has(parent))) {
      // Another branch: what is off it goes, what is on it and not shown (an older branch) comes back.
      const to: string[] = [];
      for (let at: string | null = parent; at !== null && to.length <= this.entries.size; at = this.entries.get(at)?.parent ?? null) to.push(at);
      to.reverse();
      let k = 0;
      while (k < to.length && k < this.path.length && to[k] === this.path[k]) k++;
      removes = this.dropFrom(k, to.slice(k));
      for (const id of to.slice(k)) {
        this.path.push(id);
        for (const it of this.entries.get(id)!.items) {
          back.push(it);
          if (it.kind === "tool") this.tools.set(it.id, { ...it });
          if (it.kind === "tool" && it.todos) this.todos.set(it.id, it.todos);
        }
      }
      const ctx = this.contextOnPath();
      if (this.usage && ctx !== undefined) this.usage = { ...this.usage, context: ctx };
    }
    const upd = this.project(o);
    this.entries.set(o.id, { parent, items: upd.upserts, ...(o.type === "message" && o.message?.role === "assistant" && this.usage ? { context: this.usage.context } : {}) });
    this.path.push(o.id);
    this.lastId = o.id;
    const out: ProjectionUpdate = back.length ? { ...upd, upserts: [...back, ...upd.upserts] } : upd;
    return removes?.length ? { ...out, removes } : out;
  }

  /** The path's entries from `at` on are off it (`keep`, entries coming onto it, stay): the items
   * only they showed. */
  private dropFrom(at: number, keep: string[] = []): string[] {
    const gone = this.path.slice(at);
    this.path = this.path.slice(0, at);
    const stays = new Set([...this.path, ...keep].flatMap((id) => this.entries.get(id)?.items.map((i) => i.id) ?? []));
    const dropped = [...new Set(gone.flatMap((id) => this.entries.get(id)?.items.map((i) => i.id) ?? []))].filter((id) => !stays.has(id));
    for (const id of dropped) this.tools.delete(id);
    this.todos.drop(dropped);
    return dropped;
  }

  /** The context after the last reply on the path. */
  private contextOnPath(): number | undefined {
    for (let i = this.path.length - 1; i >= 0; i--) {
      const c = this.entries.get(this.path[i]!)?.context;
      if (c !== undefined) return c;
    }
    return undefined;
  }

  /** Shepherd's Go back took Pi to before this message of the user's: Pi writes nothing until its
   * next entry, so the chat is cut now. Undefined when the message isn't on the path. */
  cutBefore(item: string): string[] | undefined {
    const at = this.path.findIndex((id) => this.entries.get(id)?.items.some((i) => i.id === item));
    if (at < 0) return undefined;
    const dropped = this.dropFrom(at);
    const ctx = this.contextOnPath();
    if (this.usage) this.usage = { ...this.usage, context: ctx ?? 0 };
    return dropped;
  }

  /** The latest entry read: where Pi's session was when it was written. */
  get leaf(): string | undefined {
    return this.lastId;
  }

  /** Whether this entry has been read. */
  has(entry: string): boolean {
    return this.entries.has(entry);
  }

  /** The id of the entry that showed this chat item (a message's blocks are `<entry>:<n>`). */
  entryOf(item: string): string | undefined {
    for (const id of this.path) if (this.entries.get(id)?.items.some((i) => i.id === item)) return id;
    return undefined;
  }

  private project(o: any): ProjectionUpdate {
    const upserts: ChatItem[] = [];
    const ts: string | undefined = o.timestamp;
    if (o.type === "session_info" || o.type === "session_name") {
      if (o.name) this.title = String(o.name);
    }
    if (o.type === "compaction") {
      upserts.push({ id: o.id, kind: "system", text: "Conversation compacted", tone: "info", ts });
      // Until the next reply says how full the context is again.
      if (this.usage) this.usage = { ...this.usage, context: 0, lastCache: undefined };
      this.addCost(o.usage);
    } else if (o.type === "branch_summary") {
      const text = String(o.summary ?? "").trim();
      if (text) upserts.push({ id: o.id, kind: "system", text: clip(text, 400), tone: "info", ts });
      this.addCost(o.usage);
    } else if (o.type === "model_change") {
      if (typeof o.modelId === "string" && o.modelId) this.usage = { ...(this.usage ?? { context: 0 }), model: o.modelId };
      this.noteModel(o.provider, o.modelId);
    } else if (o.type === "thinking_level_change") {
      if (typeof o.thinkingLevel === "string" && o.thinkingLevel) this.thinkingLevel = o.thinkingLevel;
    } else if (o.type === "custom_message" && o.customType === TASK_MESSAGE) {
      // Shepherd's Pi tools: a sub-agent's reply or a background task's end settles its row.
      const t = this.tools.get(String(o.details?.call ?? ""));
      if (t) {
        this.taskEnded(t, o.details ?? {});
        upserts.push({ ...t });
      }
    } else if (o.type === "custom_message") {
      // An extension's message the user sees (a goal's event, a tool's report); hidden ones aren't.
      const text = textOf(o.content).trim();
      if (o.display && text) upserts.push({ id: o.id, kind: "system", text: clip(text, 400), tone: "info", ts });
    } else if (o.type === "usage") {
      // Spent outside the conversation (a cache warm-up): it costs, it doesn't fill the context.
      this.addCost(o.usage);
    }
    if (o.type !== "message") return { upserts, title: this.title };
    const m = o.message ?? {};
    if (m.role === "user") {
      const c = m.content;
      const text = typeof c === "string" ? c : (c ?? []).filter((b: any) => b.type === "text").map((b: any) => b.text).join("\n");
      const blocks = Array.isArray(c) ? c.filter((b: any) => b.type === "image") : [];
      const images = blocks.length;
      const paths = blocks.map((b: any) => inlineImage(b.mimeType, b.data)).filter((x: string | undefined): x is string => !!x);
      if (text.trim() || images) {
        upserts.push({ id: o.id, kind: "user", text: text.trim(), ts, images: images || undefined, imagePaths: paths.length ? paths : undefined });
        this.todos.user(o.id);
        if (!this.title) this.title = clip(text.trim().split("\n")[0], 60);
      }
      this.turnState = "working";
    } else if (m.role === "assistant") {
      const u = m.usage;
      this.noteModel(m.provider, m.model);
      if (u) {
        const context = u.totalTokens ?? (u.input ?? 0) + (u.output ?? 0) + (u.cacheRead ?? 0) + (u.cacheWrite ?? 0);
        const cost = (this.usage?.cost ?? 0) + (Number(u.cost?.total) || 0);
        const model = typeof m.model === "string" ? m.model : this.usage?.model;
        const totals = {
          input: (this.usage?.input ?? 0) + (u.input ?? 0) + (u.cacheWrite ?? 0),
          cached: (this.usage?.cached ?? 0) + (u.cacheRead ?? 0),
          output: (this.usage?.output ?? 0) + (u.output ?? 0),
        };
        const sent = (u.input ?? 0) + (u.cacheRead ?? 0) + (u.cacheWrite ?? 0);
        const lastCache = sent > 0 ? (u.cacheRead ?? 0) / sent : undefined;
        if (context > 0) this.usage = { context, cost: cost || undefined, ...(model ? { model } : {}), ...totals, ...(lastCache !== undefined ? { lastCache } : {}) };
        else if (this.usage) this.usage = { ...this.usage, cost: cost || undefined, ...totals };
      }
      (m.content ?? []).forEach((b: any, i: number) => {
        const id = `${o.id}:${i}`;
        if (b.type === "text" && b.text?.trim()) upserts.push({ id, kind: "assistant", text: b.text, ts });
        else if (b.type === "thinking" && b.thinking?.trim()) upserts.push({ id, kind: "thinking", text: b.thinking, ts });
        else if (b.type === "toolCall") {
          const { title, detail, diff } = taskTitle(b.name, b.arguments) ?? toolTitle(PI_TOOL[b.name] ?? b.name, b.arguments);
          const item: Extract<ChatItem, { kind: "tool" }> = { id: b.id ?? id, kind: "tool", name: b.name, title, detail, diff, status: "running", ts };
          if (b.name === "background_run") item.bg = "shell";
          this.tools.set(item.id, item);
          upserts.push({ ...item });
        }
      });
      if (m.stopReason === "error" || m.errorMessage) {
        upserts.push({ id: `${o.id}:err`, kind: "system", text: clip(String(m.errorMessage ?? "Error"), 400), tone: "error", ts });
      }
      if (m.stopReason === "aborted") {
        upserts.push({ id: `${o.id}:abort`, kind: "system", text: "Interrupted", tone: "warn", ts });
        // Running tools of an interrupted turn never get results.
        for (const t of this.tools.values())
          if (t.status === "running") {
            // A started sub-agent or background task runs on: its end settles it.
            if (t.sub || (t.bg && t.term)) continue;
            if (t.todos) this.todos.stale(t.id);
            t.status = "error";
            t.result = "Interrupted";
            upserts.push({ ...t });
          }
      }
      this.turnState = m.stopReason === "toolUse" ? "working" : "done";
    } else if (m.role === "toolResult" && !m.isError && TASK_TOOLS.has(String(m.toolName ?? this.tools.get(m.toolCallId)?.name))) {
      const t = this.tools.get(m.toolCallId);
      const d = m.details ?? {};
      if (t && (t.name === "subagent_run" || t.name === "background_run")) {
        // Started: it runs on, in its own terminal, until its end comes back.
        t.term = typeof d.id === "string" ? d.id : undefined;
        if (t.name === "subagent_run" && typeof d.session === "string") t.sub = { ref: `pi:${d.session}`, name: typeof d.name === "string" ? d.name : undefined };
        Object.assign(t, toolOutput(this.full, t.id, resultText(m.content)));
        upserts.push({ ...t });
      } else if (t) {
        t.status = "done";
        Object.assign(t, toolOutput(this.full, t.id, resultText(m.content)));
        upserts.push({ ...t });
        // A follow-up to a sub-agent: its row runs again.
        const row = t.name === "subagent_message" ? this.tools.get(String(d.call ?? "")) : undefined;
        if (row && row.status !== "running") {
          row.status = "running";
          upserts.push({ ...row });
        }
        // Stopped: the message of its end comes only once this turn is over.
        const ended = t.name === "background_stop" || t.name === "subagent_stop" ? this.tools.get(String(d.call ?? "")) : undefined;
        if (ended?.status === "running") {
          this.taskEnded(ended, { status: "stopped" });
          upserts.push({ ...ended });
        }
      }
    } else if (m.role === "toolResult") {
      const t = this.tools.get(m.toolCallId);
      if (t) {
        t.status = m.isError ? "error" : "done";
        // Only the tasks (never the result text, which grows with the list); not their descriptions.
        if (t.name === "todo" && !m.isError && Array.isArray(m.details?.tasks)) {
          t.todos = todoItems(m.details.tasks, (x) => todoItem(x.subject, x.status, x.activeForm, x.id));
          t.title = todoTitle(t.title, t.todos, m.details.params?.id != null ? String(m.details.params.id) : undefined);
          this.todos.set(t.id, t.todos);
        }
        Object.assign(t, toolOutput(this.full, t.id, resultText(m.content)), ranFor(t.ts, ts, t.name));
        upserts.push({ ...t });
      }
    } else if (m.role === "bashExecution") {
      upserts.push({
        id: o.id,
        kind: "tool",
        name: "bash",
        title: clip(String(m.command ?? ""), 80),
        detail: m.command,
        status: m.exitCode ? "error" : "done",
        ...toolOutput(this.full, o.id, String(m.output ?? "")),
        ts,
      });
    }
    return { upserts, title: this.title };
  }

  /** A task's end (ext/ade-pi-tools.ts's message): its row's status and what it said. */
  private taskEnded(t: Extract<ChatItem, { kind: "tool" }>, d: any) {
    const st = String(d.status ?? "");
    if (st === "blocked") {
      t.result = "Waiting for an answer in its terminal";
      return;
    }
    t.status = st === "done" ? "done" : "error";
    if (st === "stopped") t.result = "Stopped";
    else if (t.sub && typeof d.reply === "string") Object.assign(t, toolOutput(this.full, t.id, d.reply));
    else if (t.bg && typeof d.output === "string") Object.assign(t, toolOutput(this.full, t.id, d.output));
    else if (t.bg && typeof d.exit === "number") t.result = `Exited with code ${d.exit}`;
  }

  private noteModel(provider: unknown, id: unknown) {
    if (typeof id !== "string" || !id) return;
    this.modelRef = typeof provider === "string" && provider ? `${provider}/${id}` : id;
  }

  private addCost(u: any) {
    const c = Number(u?.cost?.total) || 0;
    if (c) this.usage = { ...(this.usage ?? { context: 0 }), cost: (this.usage?.cost ?? 0) + c };
  }
}
