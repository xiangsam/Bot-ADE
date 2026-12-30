// One thread of Shepherd's asks another: the question is typed into the other thread, and ADE takes that
// thread's reply back as a note. One reply for each question, found in the transcript, so that neither a
// restart nor other messages in between lose it or mix it up.
import type { ChatItem } from "./providers.ts";
import { snippet } from "./bot.ts";
import { lookIn } from "./looks.ts";
import { isQuietReply } from "./routines.ts";

export interface Ask {
  id: string;
  /** The threads: who asked, and who is to answer. */
  from: string;
  to: string;
  question: string;
  /** Who asked, when that is a thread on another computer (`from` is its address). */
  asker?: string;
  /** The asked thread's name, for when it is gone by the time there is something to say. */
  name?: string;
  at: number;
  /** What goes back, once it is known: kept until it got there. */
  note?: string;
  /** The same without its frame, for an asker on another computer, which puts its own around it. `none`: why there is none. */
  body?: string;
  none?: true;
  /** When it was typed in or queued: over once the asker's chat has it. */
  sent?: number;
  /** The other thread's chat had the question. */
  seen?: true;
  /** Put again, as another message took its turn. */
  again?: number;
  /** The workers the other thread gave it to: their news goes to that thread. */
  workers?: string[];
  /** One of them was started after a message of the user's own, perhaps for that: asked again once it is done. */
  mixed?: true;
  /** The other thread had ended while they worked, and was resumed to hear of them. */
  revived?: true;
  /** The reply it was, for the decisions (it asks the user where the question was asked). */
  item?: string;
}

/** A question this old gets no answer any more. */
export const ASK_MAX_MS = 24 * 3_600_000;
/** How long what a look finds must hold before it is taken: a thread looks at rest for a moment before its
 * turn begins, and a question typed in takes a while to be in the transcript. */
export const ASK_HOLD_MS = { answered: 3_000, skipped: 3_000, stopped: 3_000, silent: 30_000, missing: 2 * 60_000, gone: 30_000 };
const ANSWER_MAX = 8_000;

const QUESTION = /^\s*\[ADE\] Question ([0-9a-f]{8}) from /;
const OUTCOME = /^\s*\[ADE\] (?:Answer|No answer) ([0-9a-f]{8}) from /;
const WORKER = /^\s*\[ADE\] Worker “[\s\S]*?” \(((?:[a-z0-9][a-z0-9-]*:)?[0-9a-z-]+), [\s\S]*?\) (finished its turn|stopped with an error|ended|is waiting for an answer)/;
export const isQuestion = (text: string) => QUESTION.test(text);
export const isAnswer = (text: string) => OUTCOME.test(text);

/** `name`: the other thread as the user knows it ("#app", "the main chat"), with its id for the app. */
export const questionNote = (id: string, name: string, question: string) =>
  `[ADE] Question ${id} from ${name}: ${question}\n\n(ADE takes your reply back there: see “Questions between threads”.)`;
export const answerNote = (id: string, name: string, question: string, answer: string) =>
  `[ADE] Answer ${id} from ${name}: ${snippet(answer, ANSWER_MAX)}\n\n(You asked: “${snippet(question, 240).replace(/\s*\n\s*/g, " ")}”)`;
export const noAnswerNote = (id: string, name: string, question: string, why: string) =>
  `[ADE] No answer ${id} from ${name}: ${why}\n\n(You asked: “${snippet(question, 240).replace(/\s*\n\s*/g, " ")}”)`;

type Row = Pick<ChatItem, "id" | "kind"> & { text?: string; title?: string; detail?: string; result?: string; status?: string };
/** The workers a step wrote to (their ids' first characters). Those it started, the core notes itself. */
function messaged(it: Row): string[] {
  if (it.kind !== "tool" || it.status === "error") return [];
  return [...`${it.detail ?? ""}\n${it.title ?? ""}`.matchAll(/(?:^|[\s/;&|(])(?:ade['"]?|"?\$\{?\w+\}?"?)\s+message\s+((?:[a-z0-9][a-z0-9-]*:)?[0-9a-f]{6,})/g)].map((m) => m[1]!);
}
const isAde = (it: Row) => /^\s*\[ADE\]/.test(it.text ?? "");
export const sameWorker = (a: string, b: string) => !!a && !!b && (a.startsWith(b) || b.startsWith(a));
/** The worker an ADE note brings news of. */
export const newsFrom = (text: string): string | undefined => WORKER.exec(text)?.[1];
/** Whether a thread's chat (or its queue) has what came of a question: its answer, or that there is none. */
export const bringsAnswer = (text: string, id: string) => OUTCOME.exec(text)?.[1] === id;
export const questionId = (text: string): string | undefined => QUESTION.exec(text)?.[1];

export type AskState =
  /** The transcript doesn't have the question. */
  | { state: "missing" }
  /** It is at work on it, or `workers` are; `soFar`: what it said to the news of those that are done. */
  | { state: "waiting"; workers: string[]; soFar?: Said }
  /** The user wrote before it was done, so what it said may be for them (`said`): to be asked again. */
  | { state: "skipped"; said?: Said }
  | { state: "stopped" }
  /** Over without a last word; `said`: what it had said on the way. */
  | { state: "silent"; said?: Said }
  | ({ state: "answered" } & Said);
export type Said = { text: string; item: string };

/** How the turn that row `at` started ended. Text with more steps after it ("Let me look.") isn't its end,
 * nor is a message that came in the middle; `theirs`: that one was the user's own. */
function endOf(at: number, items: readonly Row[], resting: boolean): { state: "waiting" | "stopped" | "skipped" } | { state: "silent"; said?: Said } | { state: "said"; said: Said; theirs: boolean } {
  const news = !questionId(items[at]!.text ?? "");
  let begun = false;
  let theirs = false;
  for (;;) {
    let end = at + 1;
    while (end < items.length && items[end]!.kind !== "user") end++;
    const last = end >= items.length;
    if (last && !resting) return { state: "waiting" };
    const turn = items.slice(at + 1, end);
    if (turn.some((it) => it.kind === "system" && it.text === "Interrupted")) return { state: "stopped" };
    const steps = turn.findLastIndex((it) => it.kind === "tool");
    const words = turn.filter((it) => it.kind === "assistant" && !!it.text?.trim()).at(-1);
    // (It had it looked into, and had nothing to add: the answer is what was found.)
    const found = words && isQuietReply(words.text) ? lookIn(items[at]!.text) : undefined;
    const said = words && { text: found?.answer ?? words.text!, item: words.id };
    if (said && turn.indexOf(words!) > steps) return { state: "said", said, theirs };
    if (last) return { state: "silent", ...(said ? { said } : {}) };
    begun ||= turn.length > 0;
    // (Two pieces of news at once are answered together.)
    if (!begun && !(news && isAde(items[end]!))) return { state: "skipped" };
    theirs ||= !isAde(items[end]!);
    at = end;
  }
}

/** Where a question stands in the thread it was put to. `resting`: that thread's turn is over. `given`: the
 * workers it started for the question. The answer is what its turn ends with; with workers, what it says
 * once the last of them has reported, or as soon as it needs the user to decide. */
export function replyTo(id: string, items: readonly Row[], resting: boolean, decides: (text: string) => boolean, given: readonly string[] = []): AskState {
  const at = items.findLastIndex((it) => it.kind === "user" && questionId(it.text ?? "") === id);
  if (at < 0) return { state: "missing" };
  // Each worker, and the row its news must come after: a message to it asks for more.
  const since = new Map<string, number>(given.map((w) => [w, at]));
  const known = (w: string) => [...since.keys()].find((x) => sameWorker(x, w));
  for (let i = at + 1, ours = true; i < items.length; i++) {
    const it = items[i]!;
    if (it.kind === "user") ours = isAde(it) && !!known(newsFrom(it.text ?? "") ?? "");
    else if (ours) for (const w of messaged(it)) since.set(known(w) ?? w, i);
  }
  const first = endOf(at, items, resting);
  const over = (e: ReturnType<typeof endOf>): AskState =>
    e.state === "said" ? (e.theirs ? { state: "skipped", said: e.said } : { state: "answered", ...e.said }) : e.state === "waiting" ? { state: "waiting", workers: [] } : e;
  if (!since.size) return over(first);
  if (first.state === "waiting") return { state: "waiting", workers: [...since.keys()] };
  if (first.state === "stopped") return first;
  if (first.state === "said" && decides(first.said.text)) return { state: "answered", ...first.said };
  const left = new Set(since.keys());
  let latest = -1;
  for (let i = at + 1; i < items.length; i++) {
    const m = items[i]!.kind === "user" ? WORKER.exec(items[i]!.text ?? "") : null;
    const w = m && known(m[1]!);
    if (!w) continue;
    // A question of its own is news only when it ends up with the user.
    const e = endOf(i, items, resting);
    if (e.state === "said" && !e.theirs && decides(e.said.text)) return { state: "answered", ...e.said };
    if (m![2] === "is waiting for an answer" || i < since.get(w)!) continue;
    left.delete(w);
    latest = i;
  }
  const last = latest < 0 ? undefined : endOf(latest, items, resting);
  if (left.size) return { state: "waiting", workers: [...left], ...(last?.state === "said" ? { soFar: last.said } : {}) };
  return over(last!);
}
