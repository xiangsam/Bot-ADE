// A worker's news in Shepherd's chats: which worker a note is about, and how the reply it brought shows (a card, a
// line, or text). What the reply says is taken apart in choice.ts; what the user answered, in answers.ts.
import { reportOf, parseReport } from "./choice";
import type { ChatItem } from "./core";
import { isDecisionRequest } from "./decisions";
import { foundIn } from "./looks";

export { answerText, decides, optionName, parseReport, pickedIn, reportOf, type Option, type Report } from "./choice";
export { answersIn, answersOf, type Answer } from "./answers";
type Reply = Extract<ChatItem, { kind: "assistant" }>;

// ---- a worker's news --------------------------------------------------------------------------------

export type NewsEvent = "finished" | "failed" | "ended" | "blocked";
/** The worker a note from ADE is about ("[ADE] Worker “Fix login” (buildbox:1a2b3c4d, …) finished its turn."). Not the answer
 * one was sent to find, which begins alike: the user reads that itself, so no line or card takes its place. */
export interface News {
  title: string;
  /** Its id as notes shorten it, after its machine for a remote one. */
  short: string;
  event: NewsEvent;
  ts?: string;
}
const NOTE = /^\s*\[ADE\] Worker “([\s\S]*?)” \(((?:[a-z0-9][a-z0-9-]*:)?[0-9a-z-]+), .*?\) (finished its turn|stopped with an error|ended|is waiting for an answer)/;
const EVENTS: Record<string, NewsEvent> = { "finished its turn": "finished", "stopped with an error": "failed", ended: "ended", "is waiting for an answer": "blocked" };
const newsCache = new WeakMap<object, News | null>();
export function newsOf(it: ChatItem): News | undefined {
  if (it.kind !== "user") return undefined;
  let n = newsCache.get(it);
  if (n === undefined) {
    const m = foundIn(it) ? null : NOTE.exec(it.text);
    newsCache.set(it, (n = m ? { title: m[1]!, short: m[2]!, event: EVENTS[m[3]!]!, ts: it.ts } : null));
  }
  return n ?? undefined;
}

/** How a finished reply shows: a card, one line (routine news of a worker), or its text as it is. */
export function shapeOf(reply: string | Reply, news: News | undefined): "card" | "line" | undefined {
  const t = (typeof reply === "string" ? reply : reply.text).trim();
  const r = typeof reply === "string" ? parseReport(reply) : reportOf(reply);
  if (r?.ask) return "card";
  if (!news) return undefined;
  if (news.event !== "blocked" && !t.includes("\n") && [...t].length <= 200 && !/^([-*+>|]|\d+[.)])\s|^(```|~~~)/.test(t) && !isDecisionRequest(t)) return "line";
  return r?.headline ? "card" : undefined;
}

/** What a row is in the turn a worker's news started: the reply that carries it, or one it makes needless
 * (the note, and the steps up to the reply), under the reply's id. */
export type NewsRow = { news: News; reply: string; at: "note" | "step" | "reply" };
const rows = new WeakMap<News, { reply: string; note: NewsRow; step: NewsRow; end: NewsRow }>();
/** By index. Only a turn that one note started and a reply ended that shows as a card or a line: two notes
 * answered at once, and a turn under way, stay as they are. */
export function newsRows(items: readonly ChatItem[], working: boolean, keeps: (it: ChatItem) => boolean): Map<number, NewsRow> {
  const out = new Map<number, NewsRow>();
  let unanswered = false;
  for (let i = 0; i < items.length; ) {
    if (items[i]!.kind !== "user") {
      i++;
      continue;
    }
    let j = i + 1;
    let last = -1;
    for (; j < items.length && items[j]!.kind !== "user"; j++) if (items[j]!.kind === "assistant") last = j;
    const news = newsOf(items[i]!);
    const over = j < items.length || !working;
    if (news && last > 0 && over && !unanswered) {
      const reply = items[last] as Extract<ChatItem, { kind: "assistant" }>;
      if (shapeOf(reply, news)) {
        let r = rows.get(news);
        if (!r || r.reply !== reply.id) rows.set(news, (r = { reply: reply.id, note: { news, reply: reply.id, at: "note" }, step: { news, reply: reply.id, at: "step" }, end: { news, reply: reply.id, at: "reply" } }));
        out.set(i, r.note);
        for (let k = i + 1; k < last; k++) if ((items[k]!.kind === "tool" || items[k]!.kind === "thinking") && !keeps(items[k]!)) out.set(k, r.step);
        out.set(last, r.end);
      }
    }
    unanswered = !!news && last < 0;
    i = j;
  }
  return out;
}
