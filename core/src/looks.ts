// A project's thread leads its project and knows it through others: a worker looks into the code and answers,
// the thread keeps the question and the answer. `ade look` puts a question to a worker that only looks; its
// last message goes to the user as it is. The first look of all is the survey: what was agreed before the
// thread was there, from what the user told earlier agents and from the project's own record, each with its
// source. What was agreed goes with every task and every look from then on (agents.ts withProjectRules).
// (After pstack's how, why, recall, session-pickup, attack-the-premise and worker.md.)
import { snippet } from "./bot.ts";

export interface Look {
  /** The thread that asked, and its project. */
  thread: string;
  project: string;
  question: string;
  at: number;
  /** Its answer got to the thread (or that there is none). */
  done?: number;
  answer?: string;
  /** Where it looked. */
  repo: string;
  machine?: string;
  survey?: true;
  /** Its worker's turn has come to its end since: what it said last is an answer, whatever became of it then. */
  rested?: true;
  /** A survey: where the notes are as they were before it. */
  kept?: string;
  /** On another machine: it was seen at work since. */
  worked?: true;
}
export interface Survey {
  /** When the one before it was done, for one asked for anew. */
  before?: number;
  at: number;
  /** The worker on it. */
  worker?: string;
  done?: number;
  tries: number;
}

/** A question on what a worker has read goes back to it within this long: later, all it read is paid for again,
 * as if it began anew (the CLIs' cache lasts an hour). */
export const WARM_MS = 55 * 60_000;
/** A worker that only looked, and was asked nothing since, is put away. */
export const LOOK_KEPT_MS = 24 * 3_600_000;
export const SURVEY_TRIES = 2;
const QUESTION_MAX = 4_000;
const ANSWER_MAX = 12_000;

const one = (s: string, max: number) => snippet(s, max).replace(/\s*\n\s*/g, " ").trim();
export const lookTitle = (question: string) => one(question, 60);
export function cleanQuestion(q: unknown): string {
  const s = String(q ?? "").trim();
  if (!s) throw new Error("Say what to find out.");
  if (s.length > QUESTION_MAX) throw new Error(`Keep a question under ${QUESTION_MAX.toLocaleString("en")} characters.`);
  return s;
}

const ONLY_LOOK = "You only look. This is the user's own folder, perhaps with work of theirs not committed: change, build, install, fetch, check out or commit nothing.";
const HOW = `- Size it to the question. For a single fact (a value, a place, a name): search for it, read the line that sets it, answer in a sentence or two with that one link, and stop; two or three steps do. Only a question about how or why something works takes a wider look. Don't go after exceptions, other readings or history nobody asked about.
- What is there, the code says, as it is now: open it for each thing you claim. A document, a comment or an earlier answer may be out of date; where one disagrees with the code, say so.
- If they ask why, the record says: the commit that brought it (git log -S, git blame), its pull request, and what was agreed (below, if anything is). What you infer, call a guess.
- If the answer rests on something nobody told you (which mode, which environment, which stage), say so in a line at its start: an answer on a wrong assumption is worth less than none.
- Your last message goes to the user as it is, in the language of the question: first the answer in a sentence or two, then what it rests on, with the one to three places that carry it as links with the whole path: [retry.ts:12](/full/path/src/retry.ts:12). As long as it needs and no longer. Say what you couldn't find. Nothing about how you looked.`;

export function lookTask(question: string, before?: { question: string; answer: string; at: number }): string {
  const old = before ? `\n\nAnswered earlier, on ${new Date(before.at).toISOString().slice(0, 10)}, to “${one(before.question, 300)}” (the code may have moved since; look again at what you use of it):\n${snippet(before.answer, 6_000)}` : "";
  return `${question}\n\nFind this out in this project and answer it. ${ONLY_LOOK}\n${HOW}${old}`;
}
/** How the message a look sent its worker begins: what comes after that message is the answer to it. */
export const lookOpens = (l: Look): string => flat(l.survey ? surveyTask(l.project) : l.question).slice(0, 80);
const flat = (s: string) => s.replace(/\s+/g, " ").trim();
/** Its latest message is the one that asked. */
export function askedIn(rows: readonly { kind: string; text?: string; ts?: string }[], opens: string, since = 0): boolean {
  const last = rows.findLast((r) => r.kind === "user");
  return !!last && flat(last.text ?? "").startsWith(opens) && !(last.ts && Date.parse(last.ts) < since);
}
/** The answer among a worker's rows: its last words after the message that asked, with no step after them. Undefined: that
 * message isn't there yet, or it hasn't said anything since. `since`: when it was sent, by this Mac's clock. */
export function answerIn(rows: readonly { kind: string; text?: string; ts?: string }[], opens: string, since = 0): string | undefined {
  let words: string | undefined;
  for (let i = rows.length - 1; i >= 0; i--) {
    const r = rows[i]!;
    // (The same question asked before is another.)
    if (r.kind === "user") return flat(r.text ?? "").startsWith(opens) && !(r.ts && Date.parse(r.ts) < since) ? words : undefined;
    if ((r.kind === "tool" || r.kind === "step") && !words) return undefined;
    if (r.kind === "assistant" && r.text?.trim() && !words) words = r.text;
  }
  return undefined;
}
export const lookMore = (question: string) => `${question}\n\n(As before: only look, open the code again as it may have moved, and answer in your last message, which goes to the user as it is.)`;

/** Where the first record goes in a survey's task: known only on the machine the worker starts on, whose chats they are. */
export const SAID = "1. (What the user told earlier agents here is put in by the machine this runs on.)\n";
/** The task with that record: a file with what the user told earlier agents there, or that there is none. */
export const withSaid = (task: string, file: string | undefined): string =>
  task.replace(SAID, () => (file ? `1. What the user told earlier agents here: ${file} (their own words, newest first). Decisions, corrections ("no, only at release"), and exceptions are often only there.\n` : "1. (Of earlier chats here nothing is kept.)\n"));

export function surveyTask(project: string): string {
  return `Get to know the project “${project}” for the one who leads it from now on. They have never seen it and will hand its work to others, so what counts most is what was agreed before they came: a rule missed here is broken in every task that follows.

${ONLY_LOOK}

Two records hold it, and you need both:
${SAID}2. The project's own: every document in it, CLAUDE.md or AGENTS.md, the commits and pull requests that decide or revert something, and the code itself with its tests, configuration and release scripts.

What the user decided is decided: report it, don't judge or reargue it. Their own words count over any document, and their later words over their earlier ones; a document that says otherwise is out of date, no contradiction. An agreement often holds in one place only (locally, in tests, at release, for one kind of data): that is what gets lost, so look for it each time. A search that finds nothing is a finding too.

Answer in the language the user writes in, with these parts, every line with its source (a date for something the user said, a path, a commit):
**What it is**: what it is for and how it is put together, in at most five lines.
**Agreed**: each decision, rule or exception that still matters in six months and would change what someone does here. One line each: what; where it holds and where it doesn't; its source; whether the code does it (yes / no / not built yet / can't tell); and what holds it, a test or a check, or nothing. Leave out what is undecided, and what anyone sees at once from the code.
**Open**: only what the user's words don't settle and someone has to: the code does otherwise than was agreed, or two sources disagree and neither is the user. Each side with its source.
**Documents**: which there are, which are out of date, doubled or only a log of progress, and in at most six lines how you'd put them in order.
**Not found**: what a leader would need and you couldn't find.`;
}

// ---- what the thread hears --------------------------------------------------------------------

const place = (id: string, title: string, where: string) => `[ADE] Worker “${title}” (${id.includes(":") ? id.slice(0, id.indexOf(":") + 9) : id.slice(0, 8)}, ${where})`;
const short = (id: string) => (id.includes(":") ? id.slice(0, id.indexOf(":") + 9) : id.slice(0, 8));

/** Its answer. It begins as any worker's news does: what waits for that (a question of another thread's) hears it. */
export function foundNote(bin: string, id: string, title: string, where: string, question: string, answer: string): string {
  return `${place(id, title, where)} finished its turn. It looked into “${one(question, 240)}” and the user has its answer:\n\n${snippet(answer, ANSWER_MAX)}\n\n(The user reads this answer as it is. So don't repeat or sum it up. Add a sentence only for what it couldn't know: something agreed that it goes against, or what you will do next if they asked for more than an answer. With nothing to add, reply exactly (nothing to report). More on this: ${bin} look --after ${short(id)} "<question>")`;
}
export function noAnswer(id: string, title: string, where: string, question: string, why: string): string {
  return `${place(id, title, where)} ended. It looked into “${one(question, 240)}” and there is no answer: ${why}\n\n(Tell the user in a line, and offer to have it looked into again.)`;
}
/** `kept`: where the notes are as they were. */
export function surveyNote(bin: string, id: string, title: string, where: string, project: string, answer: string, kept?: string): string {
  return `${place(id, title, where)} finished its turn. It got to know the project for you, who lead it:\n\n${snippet(answer, 24_000)}\n\n(The user doesn't see this text. Now:
1. Write your section “## ${project}” of PROJECTS.md anew, as “Notes and instructions” in CLAUDE.md says: ### Purpose, ### Agreed, ### Next. Under Agreed each line says what, where it holds and where not, since when and from which source. Keep every decision that is there already; leave progress out.${kept ? ` (As they are now they are kept in ${kept}.)` : ""} ADE gives the Agreed lines to every worker, so they must be right and short.
2. Tell the user, in their language and at most ten lines: that you know the project now, and the agreements that matter most, each with where it holds, for them to correct.
3. Never ask again about something they decided. If something under Open needs their decision, ask about the one that would do most harm, as “Telling the user” says; the others come after it. What only has to be put right (the code or a document behind what was agreed), offer to have done.
4. If its documents are in disorder, offer once to have a worker put them in order in a worktree, with nothing merged: one place for what was agreed, that every agent reads.
More on this: ${bin} look --after ${short(id)} "<question>")`;
}

const LOOKED = /^\s*\[ADE\] Worker “[\s\S]*?” \([^,\n]+, [^\n]*?\) finished its turn\. It looked into “([\s\S]*?)” and the user has its answer:\n\n([\s\S]*?)\n\n\(The user reads this answer as it is\./;
/** The question and the answer in such a note. */
export function lookIn(text: string | undefined): { question: string; answer: string } | undefined {
  const m = text?.includes("It looked into “") ? LOOKED.exec(text) : null;
  return m ? { question: m[1]!, answer: m[2]! } : undefined;
}

// ---- what was agreed ----------------------------------------------------------------------------

export const AGREED_MAX = 4_000;
/** The “Agreed” part of a project's notes. */
export function agreedIn(notes: string): string {
  const lines = notes.split("\n");
  const at = lines.findIndex((l) => /^\s{0,3}#{3,4}\s+(?:agreed|约定|已约定|决定|decisions?)\s*[:：]?\s*$/i.test(l));
  if (at < 0) return "";
  const end = lines.findIndex((l, i) => i > at && /^\s{0,3}#{1,4}\s/.test(l));
  const text = lines.slice(at + 1, end < 0 ? undefined : end).join("\n").trim();
  if (text.length <= AGREED_MAX) return text;
  // Whole lines, and that there are more.
  const cut = text.slice(0, AGREED_MAX);
  return `${cut.slice(0, Math.max(cut.lastIndexOf("\n"), AGREED_MAX / 2))}\n- (There are more: ask before you rely on something not named here.)`;
}
/** The user's instructions for a project with what was agreed, as they go with a task. */
export function rulesWith(instructions: string | undefined, agreed: string): string {
  if (!agreed) return instructions ?? "";
  return [instructions?.trim(), `Agreed with the user before, for this project (each line says where it holds):\n${agreed}\nThese hold unless the task says otherwise. If what you find or were told goes against one, or your work rests on something none of them says (which environment, which stage), say so before you build on it.`].filter(Boolean).join("\n\n");
}
