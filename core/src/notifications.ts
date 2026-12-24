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

/** What another Claude session wrote to this one: a teammate's report (agent teams), or a message
 * from another session. Claude Code puts these in the conversation as user lines. */
export interface PeerMessage {
  /** The teammate's name, or the other session's ("" when it gave none). */
  from: string;
  teammate: boolean;
  summary?: string;
  body: string;
  /** Claude Code's own notice about a teammate ("idle_notification", "shutdown_request", …). */
  notice?: { type: string; [k: string]: unknown };
}

const PEER = /^([^\n<]{0,200} session sent a message[^\n<]{0,80}:\s*)?(?=<(?:teammate|cross-session)-message\s)/;
const PEER_OPEN = /\s*<(teammate|cross-session)-message((?:\s+[\w-]+="[^"]*")*)\s*>\n?/y;

/** Where the closing tag `end` is, from `from` on: one that ends its line (a message can quote the
 * tag inside one). -1 without. */
function closingTag(text: string, end: string, from: number): number {
  for (let at = text.indexOf(end, from); at >= 0; at = text.indexOf(end, at + end.length)) {
    let i = at + end.length;
    while (text[i] === " " || text[i] === "\r") i++;
    if (i >= text.length || text[i] === "\n") return at;
  }
  return -1;
}

/** The messages in such a line (several can come together); none when it isn't one, or when the user
 * pasted one and wrote on below it (`noUser`: a chat no user writes in, a teammate's own). */
export function parsePeerMessages(line: string, noUser = false): PeerMessage[] {
  const text = line.trim();
  const head = text.match(PEER);
  if (!head) return [];
  const out: PeerMessage[] = [];
  let pos = head[0].length;
  for (;;) {
    PEER_OPEN.lastIndex = pos;
    const m = PEER_OPEN.exec(text);
    if (!m) break;
    const from = PEER_OPEN.lastIndex;
    const end = `</${m[1]}-message>`;
    const to = closingTag(text, end, from);
    if (to < 0) break;
    pos = to + end.length;
    const attr = (k: string) => {
      const v = m[2]!.match(new RegExp(`\\s${k}="([^"]*)"`))?.[1];
      return v ? unescape(v) : undefined;
    };
    const teammate = m[1] === "teammate";
    const p: PeerMessage = { from: (teammate ? attr("teammate_id") : attr("from-name")) ?? "", teammate, summary: attr("summary"), body: text.slice(from, to).trim() };
    if (teammate && p.body.startsWith("{")) {
      try {
        const v = JSON.parse(p.body);
        if (typeof v?.type === "string") p.notice = v;
      } catch {}
    }
    out.push(p);
  }
  // (Claude Code introduces it, and adds a note of its own below: that is not the user's.)
  const below = text.slice(pos).trim();
  return below && !noUser && !head[1] && !below.startsWith("This came from another Claude session") ? [] : out;
}

export const isPeerMessage = (text: string) => parsePeerMessages(text).length > 0;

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
