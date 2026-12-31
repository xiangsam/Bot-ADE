// Shepherd's main chat on the phone (the "Inbox" of the code), as the Mac app's (app/src/features/Inbox.tsx,
// lib/decisions.ts and lib/workerlinks.ts keep the same rules): its own conversation as bubbles, the replies
// that need the user's call, and the workers a reply names as links.
import { splitAttached } from "./attached";
import { reportOf } from "./choice";
import { splitQuote } from "./quotes";
import { stripFeed } from "./format";
import { dreamtOf, foldDreams } from "./dreams";
import { foldFound, foundIn } from "./looks";
import { passedNote } from "./passed";
import type { ChatItem } from "./types";

const STRONG_DECISION_RE =
  /Needs Your Call(?!\??\s*(?:\*{0,2}\s*)?(?:无需|不用|暂无|不需要|no\s+(?:reply|action|decision)\s+needed|none\b))|(?<![不无])需要你(?:拍板|决策|确认)|待拍板|一键拍板|请拍板|等你拍板|待决策|待你确认|请确认(?:下一步|是否)|ready for your decision|please confirm\b|which option\b|approve before\b/i;
const OPTION_PAIR_RE = /(?:Option\s*A[\s\S]{1,400}Option\s*B|方案\s*A[\s\S]{1,400}方案\s*B|选项\s*A[\s\S]{1,400}选项\s*B|\b1A\b[\s\S]{1,400}\b1B\b)/i;
const PASSIVE_NO_ACTION_CALL_RE =
  /(?:\*{0,2}|_{0,2})(?:Needs\s+your\s+call\??|是否需要(?:你)?(?:拍板|决策|确认)[？?：:]?|需要你(?:拍板|决策|确认)吗[？?：:]?)(?:\*{0,2}|_{0,2})\s*(?:[：:—–-]\s*)?(?:\*{0,2}|_{0,2})(?:无需(?:回复|操作|拍板|确认)|不用(?:回复|操作|拍板|确认)|暂无需(?:回复|操作|拍板|确认)?|不需要(?:回复|操作|拍板|确认)|暂无|no\s+(?:reply|action|decision)\s+needed|none\b)/i;
const NO_ACTION_RE =
  /(?:^|[\n。；！!？?：:]\s*(?:\*{0,2}|_{0,2})\s*)(?:无需(?:回复|操作|拍板|确认)|不用(?:回复|操作|拍板|确认)|暂无需(?:回复|操作|拍板|确认)|不需要(?:回复|操作|拍板|确认)|no\s+(?:reply|action|decision)\s+needed)/i;

const cache = new Map<string, boolean>();
/** Does this reply ask the user to decide? (Cached by text: the Inbox asks on every update.) */
export function isDecisionRequest(text: string | undefined): boolean {
  const t = (text ?? "").trim();
  if (t.length < 12) return false;
  const hit = cache.get(t);
  if (hit !== undefined) return hit;
  const r = OPTION_PAIR_RE.test(t) || (!PASSIVE_NO_ACTION_CALL_RE.test(t) && !NO_ACTION_RE.test(t) && STRONG_DECISION_RE.test(t));
  if (cache.size > 2000) cache.clear();
  cache.set(t, r);
  return r;
}

export const WORKER_LINK = "ade-agent:";
/** The token a worker becomes, and the TextView extension that makes it a custom node. */
export const workerToken = (id: string) => `⟦w:${encodeURIComponent(id)}⟧`;
export const WORKER_EXTENSION = { name: "worker", pattern: "⟦w:([^⟧\\s]+)⟧" };
/** The worker a custom node stands for. */
export const workerOfNode = (n: { name: string; attributes?: Record<string, string> }) => (n.name === "worker" && n.attributes?.["1"] ? decodeURIComponent(n.attributes["1"]) : undefined);

/** `markdown` with each known worker's id (bare, or in backticks) as a link to it. */
export function linkWorkers(markdown: string, workers: readonly { id: string; title: string }[]): string {
  if (!workers.length || !/[0-9a-f]{8}/i.test(markdown)) return markdown;
  const find = (hex: string, machine?: string) => {
    const h = hex.toLowerCase();
    const on = machine ? `${machine.toLowerCase()}:` : undefined;
    // An id on another machine is "<machine>:<id>": its own part is what the bot writes, with the
    // machine before it or not.
    return workers.find((w) => {
      const id = w.id.toLowerCase();
      if (on && !id.startsWith(on)) return false;
      const own = id.slice(id.lastIndexOf(":") + 1);
      return own === h || (h.length >= 8 && own.startsWith(h));
    });
  };
  const chip = (w: { id: string; title: string }) => workerToken(w.id);
  let fenced = false;
  return markdown
    .split("\n")
    .map((line) => {
      if (/^\s*(```|~~~)/.test(line)) {
        fenced = !fenced;
        return line;
      }
      if (fenced) return line;
      // Not inside a link's own text or target ([..](..)), which it already is.
      // A code span is a chip when it is a worker's id (and its machine), else left whole: a chip
      // can't show inside code.
      return line.replace(/(\[[^\]]*\]\([^)]*\))|`([^`\n]+)`|(?<![\w/:-])(?:([a-z0-9][a-z0-9-]{0,31}):)?([0-9a-f]{8}(?:-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})?)(?![\w-])/gi, (m, link, code, machine, bare) => {
        if (link) return link;
        if (code !== undefined) {
          const c = /^(?:([a-z0-9][a-z0-9-]{0,31}):)?([0-9a-f]{8}(?:-[0-9a-f-]{4,})?)$/i.exec(code.trim());
          const w = c ? find(c[2]!, c[1]) : undefined;
          return w ? chip(w) : m;
        }
        const w = find(bare, machine);
        if (w) return chip(w);
        // "Note:1a2b3c4d": not a machine; the id alone may still be a worker's.
        const own = machine ? find(bare) : undefined;
        return own ? `${machine}:${chip(own)}` : m;
      });
    })
    .join("\n");
}

/** The worker a link opens, or undefined for any other link. */
export const workerOfLink = (url: string) => (url.startsWith(WORKER_LINK) ? decodeURIComponent(url.slice(WORKER_LINK.length)) : undefined);

/** A note the core typed into a thread for the bot (a worker's news, a routine). */
export const isAdeNote = (text: string | undefined) => !!text && /^\s*\[ADE\]/.test(text);
/** A question or an answer from another thread: "From #app" (its id left out). */
const BETWEEN = /^\s*\[ADE\] (Question|Answer|No answer) [0-9a-f]{8} from (the main chat|a thread that is gone|#.+?|“[\s\S]*?”)(?: \([0-9a-f]{8}\))?: /;
const betweenHead = (text: string) => {
  const m = BETWEEN.exec(text);
  return m ? `${m[1] === "Answer" ? "From" : `${m[1]} from`} ${m[2]}` : undefined;
};
/** A worker note's one line: "Worker “Fix login” finished its turn." (its id, place and reply left out). */
export function noteHead(text: string): string {
  const between = betweenHead(text);
  if (between) return between;
  const body = text.replace(/^\s*\[ADE\]\s*/, "");
  const m = /^(Worker “[^”]*”) \([^)]*\) (finished its turn\.|stopped with an error\.|ended\.|is waiting for an answer)/.exec(body);
  return m ? `${m[1]} ${m[2].startsWith("is waiting") ? "is waiting for an answer." : m[2]}` : body.split("\n")[0];
}
/** The worker an `ade dispatch` step started: its id, from the JSON the command printed. */
export function dispatchOf(it: ChatItem): string | undefined {
  if (it.kind !== "tool" || !/bash|shell|exec|command/i.test(it.name)) return undefined;
  if (!/(^|[\s/])ade\s+dispatch\b/.test((it as { detail?: string }).detail ?? "")) return undefined;
  return /"id":\s*"([0-9a-f-]{8,})"/.exec((it as { result?: string }).result ?? "")?.[1];
}

/** One Mac's main chat. `place`: that Mac, when there are several; `idOf`: the app's id for one its Mac wrote. */
export type InboxSource = { id: string; place?: string; idOf?: (own: string) => string; /** In a turn now. */ working?: boolean; items: readonly ChatItem[] };
export type InboxBubble =
  | { kind: "user"; key: string; thread: string; place?: string; text: string; quote?: string; ts?: string; files?: string[]; attached?: number }
  /** A dream: one line for the whole of it. */
  | { kind: "dream"; key: string; thread: string; place?: string; text: string; live: boolean; ts?: string }
  /** What another thread handed to this one. */
  | { kind: "passed"; key: string; thread: string; place?: string; text: string; name: string; ts?: string }
  | { kind: "reply"; key: string; thread: string; place?: string; text: string; workers: string[]; tag?: string; ts?: string; decision?: true; /** Its text is all there: something came after it, or its turn is over. */ whole?: true };

const fromPrefix = /^\[From (?:the Inbox|the main chat|“[^”]*”)\]\s*/;

/** The main chats' bubbles in one timeline: each one's own order kept, across several Macs by time. */
export function inboxBubbles(sources: readonly InboxSource[]): InboxBubble[] {
  const all: { b: InboxBubble; at: number; src: number; n: number }[] = [];
  sources.forEach((src, si) => {
    let last = 0;
    let workers: string[] = [];
    let tag: string | undefined;
    let n = 0;
    /** The latest reply: whole once anything follows it. */
    let said: Extract<InboxBubble, { kind: "reply" }> | undefined;
    const push = (b: InboxBubble) => {
      const t = b.ts ? Date.parse(b.ts) : NaN;
      last = Number.isFinite(t) ? Math.max(last, t) : last;
      all.push({ b, at: last, src: si, n: n++ });
    };
    const base = { thread: src.id, ...(src.place ? { place: src.place } : {}) };
    for (const it of foldFound(foldDreams(src.items, !!src.working))) {
      if (said) said.whole = true;
      said = undefined;
      if (it.kind === "user") {
        const dreamt = dreamtOf(it);
        if (dreamt) {
          tag = undefined;
          push({ kind: "dream", key: `${src.id}:${it.id}`, ...base, text: dreamt.line, live: dreamt.live, ts: it.ts });
          continue;
        }
        // (A reply like the thread's own: "From the code" says whose words they are.)
        const found = foundIn(it);
        if (found) {
          tag = undefined;
          push({ kind: "reply", key: `${src.id}:${it.id}`, ...base, text: found.answer, workers: [], tag: "From the code", ts: it.ts });
          continue;
        }
        if (isAdeNote(it.text)) {
          tag = betweenHead(it.text) ?? (/^\s*\[ADE\] Your notes move/.test(it.text) ? "Notes moved" : /^\s*\[ADE\] Your notes are back/.test(it.text) ? "Notes put back" : /routine/i.test(it.text) ? "Routine" : "Worker update");
          continue;
        }
        const passed = passedNote(stripFeed(it.text));
        if (passed) {
          tag = undefined;
          push({ kind: "passed", key: `${src.id}:${it.id}`, ...base, text: passed.text, name: passed.name, ts: it.ts });
          continue;
        }
        const { quote, text: typed } = splitQuote(stripFeed(it.text).replace(fromPrefix, ""), !!it.images);
        // The files sent with it: chips, not their paths (see attached.ts).
        const { text, files } = splitAttached(typed);
        const attached = it.images ?? 0;
        if (!text.trim() && !files.length && !attached) continue;
        tag = undefined;
        push({ kind: "user", key: `${src.id}:${it.id}`, ...base, text, ...(quote ? { quote } : {}), ...(files.length ? { files } : {}), ...(attached ? { attached } : {}), ts: it.ts });
      } else if (it.kind === "assistant") {
        if (!it.text?.trim()) continue;
        push((said = { kind: "reply", key: `${src.id}:${it.id}`, ...base, text: it.text, workers, ...(tag ? { tag } : {}), ts: it.ts, ...(isDecisionRequest(it.text) || reportOf(it)?.ask ? { decision: true as const } : {}) }));
        workers = [];
        tag = undefined;
      } else if (it.kind === "tool") {
        const own = dispatchOf(it);
        const w = own && (src.idOf?.(own) ?? own);
        if (w && !workers.includes(w)) workers = [...workers, w];
      }
    }
    if (said && !src.working) said.whole = true;
    if (workers.length) push({ kind: "reply", key: `${src.id}:workers`, ...base, text: "", workers });
  });
  all.sort((x, y) => x.at - y.at || x.src - y.src || x.n - y.n);
  return all.map((x) => x.b);
}
