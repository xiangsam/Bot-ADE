// What the user answered to each of Shepherd's questions, told from the chat. The phone keeps the same file
// (core/test/phone-copies.test.ts).
import { decides, pickedIn, reportOf } from "./choice";
import { quoteOf, splitQuote } from "./quotes";

interface Item { id: string; kind: string; text?: string; ts?: string; images?: number }
type Reply = Item & { text: string };
const isReply = (it: Item): it is Reply => it.kind === "assistant";

export type Answer = { said: string; ts?: string; by: string };
const starts = new WeakMap<object, string[]>();
/** How a quote of a reply can begin: its outcome alone, or its whole text. */
function startsOf(it: Reply): string[] {
  let s = starts.get(it);
  if (!s) starts.set(it, (s = [...new Set([quoteOf(reportOf(it)?.headline ?? it.text), quoteOf(it.text)])]));
  return s;
}
/** What the user answered to each question of a chat, by the reply that asks it (the latest answer to
 * each). One that quotes belongs to the nearest reply before it that says so, if that asks something; one that names an
 * option, to the question right above or to the only one open; other words, to the question right
 * above. `closed`: questions marked answered. */
export function answersIn(items: readonly Item[], closed: (id: string) => boolean = () => false): Map<string, Answer> {
  const out = new Map<string, Answer>();
  const asks: Reply[] = [];
  const replies: Reply[] = [];
  let above: Reply | undefined;
  for (const it of items) {
    if (isReply(it)) {
      replies.push(it);
      above = reportOf(it)?.ask ? it : undefined;
      if (above) asks.push(above);
      continue;
    }
    // ADE's notes, and what another thread passed on, aren't the user's answer.
    if (it.kind !== "user" || !it.text || !asks.length || /^\s*(\[ADE\]|\[From |<shepherd-)/.test(it.text)) continue;
    const { quote, text } = splitQuote(it.text, !!it.images);
    if (!decides(text)) continue;
    const options = (a: Reply) => reportOf(a)!.ask!.options;
    let to: Reply | undefined;
    if (quote) {
      const start = quote.replace(/…$/, "").trimEnd();
      const quoted = replies.findLast((a) => startsOf(a).includes(quote)) ?? replies.findLast((a) => startsOf(a).some((s) => s.startsWith(start)));
      to = quoted && reportOf(quoted)?.ask ? quoted : undefined;
    } else if (above) to = above;
    else {
      const open = asks.filter((a) => !out.has(a.id) && !closed(a.id));
      if (open.length === 1 && pickedIn(text, options(open[0]!))) to = open[0];
    }
    // A word more after an option was chosen ("and a taxi") doesn't take the choice back.
    const had = to && out.get(to.id);
    if (to && had && !quote && pickedIn(had.said, options(to)) && !pickedIn(text, options(to))) continue;
    if (to) out.set(to.id, { said: text, ts: it.ts, by: it.id });
  }
  return out;
}

const known = new WeakMap<object, { marks: object; to: Map<string, Answer> }>();
/** The same for a thread's chat as it is now, gone through once for each update. `marks`: when each question was marked
 * read, by `<thread>:<item>`. */
export function answersOf(thread: string, items: readonly Item[], marks: Record<string, number>): Map<string, Answer> {
  let k = known.get(items);
  if (!k || k.marks !== marks) known.set(items, (k = { marks, to: answersIn(items, (id) => (marks[`${thread}:${id}`] ?? 0) > 0) }));
  return k.to;
}
