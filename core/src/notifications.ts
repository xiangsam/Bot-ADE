// Claude Code's <task-notification> messages: a background task (a sub-agent, a workflow) ended.
// They come back as user lines, or as queued_command attachments while Claude is busy, and are
// never the user's words.

export interface TaskNotification {
  taskId?: string;
  /** The tool call that started the task: the row to settle. */
  toolUseId?: string;
  status: string;
  summary?: string;
  /** The task's result as text: entities undone, a JSON-encoded value decoded, the cut marker gone. */
  result?: string;
  /** The result was cut (the whole is elsewhere: a workflow's run file). */
  truncated?: boolean;
  usage?: { tokens?: number; toolUses?: number; durationMs?: number; agents?: number; agentsError?: number };
}

export const isTaskNotification = (text: string) => text.trimStart().startsWith("<task-notification>");

const tag = (s: string, name: string) => {
  const m = s.match(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`));
  return m ? m[1] : undefined;
};

const unescape = (s: string) =>
  s.replace(/&(lt|gt|quot|apos|#39|amp);/g, (_, e) => ({ lt: "<", gt: ">", quot: '"', apos: "'", "#39": "'", amp: "&" })[e as string]!);

/** A result value as text: a string as is, anything else as indented JSON. */
export function resultValue(v: unknown): string {
  if (typeof v === "string") return v;
  if (v == null) return "";
  try {
    return JSON.stringify(v, null, 2);
  } catch {
    return String(v);
  }
}

/** The notification in `text`, or undefined when it isn't one. */
export function parseTaskNotification(text: string): TaskNotification | undefined {
  if (!isTaskNotification(text)) return undefined;
  // The result can be long and comes after the ids: read the head without it.
  const at = text.indexOf("<result>");
  const head = at < 0 ? text : text.slice(0, at);
  const n: TaskNotification = {
    taskId: tag(head, "task-id")?.trim(),
    toolUseId: tag(head, "tool-use-id")?.trim(),
    status: tag(head, "status")?.trim() ?? "completed",
    summary: tag(head, "summary") !== undefined ? unescape(tag(head, "summary")!.trim()) : undefined,
  };
  if (at >= 0) {
    const end = text.lastIndexOf("</result>");
    let r = unescape(text.slice(at + 8, end > at ? end : undefined)).trimEnd();
    const cut = r.match(/\n?\.\.\. \(truncated [\d,]+ chars[^\n]*\)$/);
    if (cut) {
      r = r.slice(0, cut.index);
      n.truncated = true;
    }
    if (/^["{[]/.test(r)) {
      try {
        r = resultValue(JSON.parse(r));
      } catch {
        // A cut JSON string: its text, the escapes undone as far as they go.
        if (r.startsWith('"')) {
          try {
            r = JSON.parse(r.replace(/\\[^"]?$/, "") + '"');
          } catch {}
        }
      }
    }
    n.result = r;
  }
  const usage = tag(text.slice(Math.max(0, text.lastIndexOf("<usage>"))), "usage");
  if (usage) {
    const num = (k: string) => {
      const v = tag(usage, k);
      return v != null && /^\d+$/.test(v.trim()) ? Number(v) : undefined;
    };
    n.usage = { tokens: num("subagent_tokens"), toolUses: num("tool_uses"), durationMs: num("duration_ms"), agents: num("agent_count"), agentsError: num("agents_error") };
  }
  return n;
}
