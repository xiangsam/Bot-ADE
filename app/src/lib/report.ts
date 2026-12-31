// What a Shepherd reply says, taken apart for its card: the outcome, a few facts, and a question with
// its options. Shepherd is told the shape (core/src/bot.ts, "Telling the user"); it is Markdown that
// reads well anywhere. A reply that isn't written so stays text, and what doesn't fit is kept in
// `body` and `after`: nothing is left out.
import type { ChatItem } from "./core";
import { isDecisionRequest } from "./decisions";
import { foundIn } from "./looks";
import { quoteOf, splitQuote } from "./quotes";

export interface Option {
  /** "A", "2" */
  key: string;
  /** As the reply names it: "Option", "方案". */
  word: string;
  title: string;
  detail?: string;
  recommended?: true;
}
export interface Report {
  headline?: string;
  facts: { label: string; text: string }[];
  /** Markdown between those and the question. */
  body?: string;
  ask?: { question: string; options: Option[] };
  /** Markdown after the options. */
  after?: string;
}

const HEADLINE = /^\s*(?:\*\*((?:(?!\*\*).)+)\*\*[.。]?|#{1,4}\s+(.+?)\s*#*)\s*$/;
const FACT = /^[-*+]\s+(?:\*\*([^*\n]{1,24}?)\s*[:：]\s*\*\*|\*\*([^*\n]{1,24}?)\*\*\s*[:：]|([^\s*`:：][^*`:：\n]{0,15}?)\s*[:：](?!\/\/))\s*(\S.*)$/;
const ASK = /^\s*(?:#{1,4}\s+)?(?:\*\*|__)?\s*(?:Needs your call|需要你(?:拍板|决定|决策|确认)|请拍板|待拍板)\s*(?:\*\*|__)?\s*[:：]\s*(?:\*\*|__)?\s*(.*?)\s*(?:\*\*|__)?\s*$/i;
const OPTION = /^\s*(?:[-*+]|\d+[.)])?\s*(?:\*\*|__)?\s*(Option|方案|选项)\s*([A-H]|[1-9])(?![A-Za-z0-9])(?=\s*(?:\*\*|__)?\s*(?:[(（]\s*(?:recommended|推荐|建议)\s*[)）])?\s*(?:\*\*|__)?\s*[:：.、—–-])\s*(.*)$/i;
const RECOMMENDED = /^\s*[(（]\s*(?:recommended|推荐|建议)\s*[)）]/i;

const clean = (s: string) => s.replace(/\*\*|__/g, "").trim();
const text = (lines: readonly string[]) => lines.join("\n").replace(/^\s*\n/, "").trimEnd() || undefined;

/** "**Option A** (recommended): merge now — the callback keeps None", from after its letter. */
function optionOf(word: string, key: string, rest: string): Option | undefined {
  let r = clean(rest);
  let recommended = false;
  // The mark before or after the colon, or at the end of what it does.
  const take = () => {
    if (!RECOMMENDED.test(r)) return;
    recommended = true;
    r = r.replace(RECOMMENDED, "").trim();
  };
  take();
  r = r.replace(/^[:：.、,，—–-]+\s*/, "");
  take();
  r = r.replace(/^[:：]\s*/, "");
  const m = /^(.+?)(?:\s+[—–]+\s*|\s*——\s*|\s+-\s+)(.+)$/.exec(r);
  let title = (m ? m[1] : r).trim();
  const end = /\s*[(（]\s*(?:recommended|推荐|建议)\s*[)）]\s*$/i;
  if (end.test(title)) (recommended = true), (title = title.replace(end, ""));
  if (!title) return undefined;
  return { key: key.toUpperCase(), word: /^option$/i.test(word) ? "Option" : word, title, ...(m ? { detail: m[2].trim() } : {}), ...(recommended ? { recommended: true as const } : {}) };
}

const cache = new Map<string, Report | null>();
const CACHED = 300;
/** The reply taken apart, or undefined when it has neither an outcome on its own line nor a question
 * with options. (The cards on screen ask by text; what goes through a whole chat asks by item: `reportOf`.) */
export function parseReport(markdown: string): Report | undefined {
  if (markdown.length > 20_000) return undefined;
  const hit = cache.get(markdown);
  if (hit !== undefined) return hit ?? undefined;
  const r = parse(markdown);
  if (cache.size >= CACHED) cache.delete(cache.keys().next().value!);
  cache.set(markdown, r ?? null);
  return r;
}
type Reply = Extract<ChatItem, { kind: "assistant" }>;
const parsed = new WeakMap<object, { text: string; report?: Report }>();
/** The same for a chat's item, kept as long as the item is: a long chat is gone through on every update. */
export function reportOf(it: Reply): Report | undefined {
  let p = parsed.get(it);
  if (!p || p.text !== it.text) parsed.set(it, (p = { text: it.text, report: it.text.length > 20_000 ? undefined : parse(it.text) }));
  return p.report;
}
function parse(markdown: string): Report | undefined {
  // A long run of spaces says no more than a short one, and would take the patterns below very long.
  const lines = markdown.trim().replace(/[^\S\n]{9,}/g, "        ").split(/\r?\n/);
  const inCode: boolean[] = [];
  let fence = false;
  for (const l of lines) {
    const mark = /^\s*(```|~~~)/.test(l);
    inCode.push(fence || mark);
    if (mark) fence = !fence;
  }
  let at = 0;
  let headline: string | undefined;
  const first = inCode[0] || ASK.test(lines[0]!) ? null : HEADLINE.exec(lines[0]!);
  const said = first ? (first[1] ?? first[2] ?? "").trim() : "";
  if (said && [...said].length <= 160) (headline = clean(said)), at++;
  const facts: Report["facts"] = [];
  if (headline) {
    let i = at;
    while (i < lines.length && !lines[i]!.trim()) i++;
    for (; i < lines.length; i++) {
      const m = inCode[i] || OPTION.test(lines[i]!) ? null : FACT.exec(lines[i]!);
      // One with more under it (a nested list, a second line) isn't a short fact: it and the rest stay text.
      if (!m || (lines[i + 1]?.trim() && /^\s/.test(lines[i + 1]!))) break;
      facts.push({ label: clean(m[1] ?? m[2] ?? m[3]!), text: m[4]!.trim() });
      at = i + 1;
    }
  }
  // The question: its line, then at least two options, each a line.
  for (let i = at; i < lines.length; i++) {
    const m = inCode[i] ? null : ASK.exec(lines[i]!);
    if (!m) continue;
    const question = [clean(m[1]!)];
    const options: Option[] = [];
    let j = i + 1;
    let end = j;
    for (; j < lines.length; j++) {
      const l = lines[j]!;
      if (!l.trim()) continue;
      const o = inCode[j] ? null : OPTION.exec(l);
      if (o) {
        const got = optionOf(o[1]!, o[2]!, o[3]!);
        if (!got || options.some((x) => x.key === got.key)) return headline ? { headline, facts, body: text(lines.slice(at)) } : undefined;
        options.push(got);
        end = j + 1;
      } else if (options.length && /^\s+\S/.test(l) && j === end && !inCode[j]) {
        // Under an option: more of what follows from it.
        const o = options.at(-1)!;
        o.detail = [o.detail, clean(l.replace(/^\s*[-*+]\s+/, ""))].filter(Boolean).join(" ");
        end = j + 1;
      } else if (!options.length && !inCode[j]) question.push(clean(l));
      else break;
    }
    const q = question.filter(Boolean).join(" ");
    if (options.length < 2 || !q || [...q].length > 400) break;
    return { ...(headline ? { headline } : {}), facts, body: text(lines.slice(at, i)), ask: { question: q, options }, after: text(lines.slice(end)) };
  }
  return headline ? { headline, facts, body: text(lines.slice(at)) } : undefined;
}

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

// ---- an answer to a question ------------------------------------------------------------------------

/** What an option sends: "方案 A：现在合并". */
export const answerText = (o: Option) => `${o.word} ${o.key}${o.word === "Option" ? ": " : "："}${o.title}`;
/** The option a message picks: it starts with its name ("Option A", "方案A，但…"). */
export function pickedIn(message: string, options: readonly Option[]): Option | undefined {
  const m = /^\s*(?:Option|方案|选项)\s*([A-H]|[1-9])(?![A-Za-z0-9])/i.exec(message);
  return m ? options.find((o) => o.key === m[1]!.toUpperCase()) : undefined;
}
/** Whether what the user wrote settles a question: a command doesn't, nor a question back. */
export const decides = (said: string) =>
  !!said.trim() && !/^\s*\//.test(said) && (!/[?？]\s*$/.test(said) || /^\s*(?:Option|方案|选项)\s*(?:[A-H]|[1-9])\s*[.,:;。，：；]/i.test(said));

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
export function answersIn(items: readonly ChatItem[], closed: (id: string) => boolean = () => false): Map<string, Answer> {
  const out = new Map<string, Answer>();
  const asks: Reply[] = [];
  const replies: Reply[] = [];
  let above: Reply | undefined;
  for (const it of items) {
    if (it.kind === "assistant") {
      replies.push(it);
      above = reportOf(it)?.ask ? it : undefined;
      if (above) asks.push(above);
      continue;
    }
    // ADE's notes, and what another thread passed on, aren't the user's answer.
    if (it.kind !== "user" || !asks.length || /^\s*(\[ADE\]|\[From |<shepherd-)/.test(it.text)) continue;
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
