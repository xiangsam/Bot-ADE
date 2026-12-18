// Pi session (~/.pi/agent/sessions/--<cwd>--/<ts>_<id>.jsonl) → chat items.
import { existsSync, readdirSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { clip, toolOutput, resultText, toolTitle, type ChatItem, type ProjectionUpdate, type Usage } from "./chat.ts";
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

export class PiProjector {
  full = new Map<string, string>();
  /** How full the context is after the latest reply. */
  usage?: Usage;
  private tools = new Map<string, Extract<ChatItem, { kind: "tool" }>>();
  title?: string;
  turnState?: "working" | "done";
  /** Pi's todo tool: each result has the whole list after it. */
  todos = new Todos();

  push(line: string): ProjectionUpdate {
    let o: any;
    try {
      o = JSON.parse(line);
    } catch {
      return { upserts: [] };
    }
    const upserts: ChatItem[] = [];
    const ts: string | undefined = o.timestamp;
    if (o.type === "session_info" || o.type === "session_name") {
      if (o.name) this.title = String(o.name);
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
          const { title, detail, diff } = toolTitle(PI_TOOL[b.name] ?? b.name, b.arguments);
          const item: Extract<ChatItem, { kind: "tool" }> = { id: b.id ?? id, kind: "tool", name: b.name, title, detail, diff, status: "running", ts };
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
            if (t.todos) this.todos.stale(t.id);
            t.status = "error";
            t.result = "Interrupted";
            upserts.push({ ...t });
          }
      }
      this.turnState = m.stopReason === "toolUse" ? "working" : "done";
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
        Object.assign(t, toolOutput(this.full, t.id, resultText(m.content)));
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
}
