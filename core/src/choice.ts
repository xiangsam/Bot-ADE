// What a Shepherd reply says, taken apart: the outcome, a few facts, and a question with its options, which the
// apps draw as buttons. Shepherd is told the shape (core/src/bot.ts, "Telling the user"), but models write it
// their own way, so a question is known by what it is and not by one spelling. A reply that has none stays
// text, and what doesn't fit is kept in `body` and `after`: nothing is left out.
// One rule, three copies: core/src, app/src/lib and ios/src/lib (core/test/phone-copies.test.ts). No imports.

export interface Option {
  /** "A", "2" */
  key: string;
  /** As an answer names it: "Option", "方案". */
  word: string;
  title: string;
  detail?: string;
  recommended?: true;
}
export interface Ask { question: string; options: Option[] }
export interface Report {
  headline?: string;
  facts: { label: string; text: string }[];
  /** Markdown between those and the question. */
  body?: string;
  ask?: Ask;
  /** Markdown after the options. */
  after?: string;
}

const HEADLINE = /^\s*(?:\*\*((?:(?!\*\*).)+)\*\*[.。]?|#{1,4}\s+(.+?)\s*#*)\s*$/;
const FACT = /^[-*+]\s+(?:\*\*([^*\n]{1,24}?)\s*[:：]\s*\*\*|\*\*([^*\n]{1,24}?)\*\*\s*[:：]|([^\s*`:：][^*`:：\n]{0,15}?)\s*[:：](?!\/\/))\s*(\S.*)$/;
/** The words that put a question to the user, at a line's start (after its marks) or anywhere in it. */
const WORDS = "Needs your (?:call|decision|choice)|需要你(?:来)?(?:拍板|决定|决策|确认|选择)|请你?(?:拍板|选择|决定|确认)|待拍板";
const ASKS = new RegExp(`^[^\\p{L}\\p{N}|\`]{0,12}(${WORDS})(.*)$`, "iu");
const ASKS_IN = new RegExp(WORDS, "i");
/** Words that ask which of several, for a question without those: right over its options, or right under them. */
const WHICH = /\bwhich(?: one| option| of (?:these|them|the two)| (?:do|would) you| should (?:I|we))\b|\bdo you prefer\b|选哪|用哪|走哪|怎么选|哪一?(?:个|种)(?:方案|更|好|呢|[?？])/i;
/** A question about what was done, not about what to do. */
const PAST = /\b(?:did|was|were|tried)\b|试[过了]|做了/i;
/** A question that is then explained, not one of what to choose. */
const EXPLAINS = /\b(?:what (?:do|does|is|are)|how (?:does|fast|much|big|many))\b|\bdifferen|\bcompare|区别|不同|差异|结果|怎么样|分别|什么/i;
/** Over what was turned down. */
const RULED_OUT = /ruled out|rejected|discarded|not recommended|排除|不推荐|不建议|放弃|否决/i;
/** An option's name: "Option A", "方案 B", "方案一"; or the letter alone, only right under a question. */
const KEY = "[A-H]|[1-9]|[一二三四五六]";
const MARKS = "^\\s*(?:#{1,6}\\s+)?(?:(?:[-*+•]|\\d+[.)、])\\s*)?(\\*\\*|__)?\\s*";
const NAMED = new RegExp(`${MARKS}(Option|方案|选项)\\s*(${KEY})(?![A-Za-z0-9一二三四五六七八九十])(.*)$`, "i");
const LETTER = new RegExp(`${MARKS}()([A-H])(?![A-Za-z0-9])(.*)$`);
const NOTE = "(?:[(（][^()（）]{1,60}[)）])?";
/** What sets an option's name off from what it does: a colon, a dash, a full stop; or the end of its bold, or of the line.
 * A letter alone needs more: "E-mail", "E.g." and "C-level" are words. */
const NAME_END = `^\\s*(?:\\*\\*|__)?\\s*${NOTE}\\s*(?:\\*\\*|__)?`;
const SET_OFF = new RegExp(`${NAME_END}\\s*(?:[:：.、—–)）-]|$)`);
const LETTER_OFF = new RegExp(`${NAME_END}(?:\\s*(?:[:：、)）]|\\.(?![A-Za-z]\\.)|$)|\\s+[—–-]+\\s)`);
const BOLD_END = new RegExp(`^\\s*${NOTE}\\s*(?:\\*\\*|__)\\s*${NOTE}\\s*\\S`);
const ADVISED = /recommended|推荐|建议/i;
const NOT_ADVISED = /(?:\bnot?\b|n['’]t\b|\bnever\b|\bun|不|非|没)[^,，;；。.]{0,16}(?:recommended|推荐|建议)/i;
const advises = (s: string) => ADVISED.test(s) && !NOT_ADVISED.test(s);
const QUESTION_MAX = 400;

const clean = (s: string) => s.replace(/\*\*|__/g, "").trim();
const text = (lines: readonly string[]) => lines.join("\n").replace(/^\s*\n/, "").trimEnd() || undefined;
const size = (s: string) => [...s].length;

interface Begun { word: string; key: string; rest: string }
function optionAt(line: string): Begun | undefined {
  const m = NAMED.exec(line);
  return m && (SET_OFF.test(m[4]!) || (m[1] && BOLD_END.test(m[4]!))) ? { word: m[2]!, key: m[3]!.toUpperCase(), rest: m[4]! } : undefined;
}
/** The same for a letter alone, which has to be the next one: A, then B. */
function letterAt(line: string, next: number): Begun | undefined {
  const m = LETTER.exec(line);
  return m && m[3] === "ABCDEFGH"[next] && (LETTER_OFF.test(m[4]!) || (m[1] && BOLD_END.test(m[4]!))) ? { word: "", key: m[3]!, rest: m[4]! } : undefined;
}
/** "**Option A** (recommended, the smallest change): merge now — the callback keeps None", from after its letter. `more`:
 * the lines under it. */
function optionOf(b: Begun, more: readonly string[], word: string): Option | undefined {
  let r = clean(b.rest);
  let recommended = false;
  const notes: string[] = [];
  /** Words in brackets: that it is recommended, and what else they say. */
  const bracket = (said: string) => {
    if (!advises(said)) return void notes.push(said.trim());
    recommended = true;
    const rest = said.replace(new RegExp(ADVISED, "gi"), "").replace(/^[\s,，;；、:：—–-]+|[\s,，;；、:：—–-]+$/g, "");
    if (rest) notes.push(rest);
  };
  const take = (any: boolean) => {
    const m = /^\s*[(（]([^()（）]{1,60})[)）]\s*/.exec(r);
    if (!m || !(any || advises(m[1]!))) return;
    r = r.slice(m[0].length);
    bracket(m[1]!);
  };
  take(true);
  r = r.replace(/^[:：.、,，)）—–-]+\s*/, "");
  take(false);
  r = r.replace(/^[:：]\s*/, "");
  const under = more.map((l) => clean(l.replace(/^\s*(?:[-*+•]|#{1,6})\s+/, ""))).filter((l) => /[\p{L}\p{N}]/u.test(l));
  if (!r) r = under.shift() ?? "";
  const m = /^(.+?)(?:\s+[—–]+\s*|\s*——\s*|\s+-\s+)(.+)$/.exec(r);
  let title = (m ? m[1]! : r).trim();
  const end = /\s*[(（]([^()（）]{1,60})[)）]\s*$/.exec(title);
  if (end && advises(end[1]!)) (title = title.slice(0, end.index).trim()), bracket(end[1]!);
  if (!title) return undefined;
  const detail = [notes.join(", "), [m?.[2]!.trim(), ...under].filter(Boolean).join(" ")].filter(Boolean).join(" · ");
  return { key: b.key, word: /^option$/i.test(b.word) ? "Option" : b.word || word, title, ...(detail ? { detail } : {}), ...(recommended ? { recommended: true as const } : {}) };
}

/** The question and its options among the lines: `at` where it begins, `end` after its last option, `extra` what was said
 * between the question and its options. */
interface Found { ask: Ask; at: number; end: number; extra: string[] }
/** Options further below a question than this aren't its. */
const NEAR = 12;
const bare = (l: string) => clean(l.replace(/^\s*(?:#{1,6}|[-*+>])\s+/, ""));
const isBlock = (l: string) => /^\s*(?:[-*+•>|]|#{1,6}\s|\d+[.)、]\s)/.test(l);
function findAsk(lines: readonly string[], inCode: readonly boolean[]): Found | undefined {
  const after = (i: number) => {
    let k = i;
    while (k < lines.length && !lines[k]!.trim()) k++;
    return k;
  };
  for (let i = 0; i < lines.length; i++) {
    if (inCode[i]) continue;
    let at = i;
    let from = i + 1;
    const question: string[] = [];
    let named = "";
    /** The question itself is still to come. */
    let open = false;
    /** A letter alone may be an option. (What is to be confirmed is often a list of points: only when it is asked.) */
    let letters = false;
    /** How it is known to ask, without the words for it: the line over the options does, or the one under them has to. */
    let by: "words" | "above" | "below" = "words";
    const m = ASKS.exec(lines[i]!);
    if (m) {
      const rest = clean(m[2]!);
      const colon = /^([^:：?？]{0,40})[:：]\s*(.*)$/.exec(rest);
      const whole = clean(lines[i]!.replace(/^[^\p{L}\p{N}]+/u, ""));
      const next = after(i + 1);
      // "Needs your call: <question>"; those words alone; or a line that says more, kept whole.
      if (colon && !colon[1]!.trim()) question.push(colon[2]!), (open = !colon[2]);
      else if (colon) question.push(whole), (open = !colon[2]);
      else if (/[?？]\s*$/.test(rest)) question.push(whole);
      else if (/^[(（][^()（）]*[)）][.。!！]?$/.test(rest)) question.push(whole), (open = true);
      else if (!/[\p{L}\p{N}]/u.test(rest)) open = true;
      else if (next < lines.length && !inCode[next] && optionAt(lines[next]!)) question.push(whole);
      else continue;
      named = m[1]!;
      letters = !/确认/.test(named) || /[?？]/.test(lines[i]!);
    } else {
      if (!optionAt(lines[i]!)) continue;
      let up = i - 1;
      while (up >= 0 && !lines[up]!.trim()) up--;
      const said = up < 0 || inCode[up] || optionAt(lines[up]!) ? "" : bare(lines[up]!);
      from = i;
      by = "below";
      if (said && (/[?？]$/.test(said) || (/[:：]$/.test(said) && (ASKS_IN.test(said) || WHICH.test(said))))) (by = "above"), (at = up), question.push(said);
    }
    /** `gap`: a blank line stands between it and what is said under it. */
    const begun: { b: Begun; more: string[]; gap?: boolean }[] = [];
    /** Blank lines stand between the options. */
    let spaced = false;
    let gap = false;
    /** What stands under an option and not in it: more of it if another option follows, else what comes after them all. */
    let loose: string[] = [];
    let extra: string[] = [];
    let end = from;
    let blank = false;
    let near = 0;
    let j = from;
    for (; j < lines.length; j++) {
      const l = lines[j]!;
      if (!l.trim()) {
        blank = true;
        continue;
      }
      if (inCode[j] || (ASKS.test(l))) break;
      // (Once the options have names, a letter that begins a line is only a letter.)
      const b = begun.length && !begun[0]!.b.word ? letterAt(l, begun.length) : (optionAt(l) ?? (letters && !begun.length ? letterAt(l, 0) : undefined));
      if (b) {
        // Named again: the list is over, and more is said of it.
        if (begun.some((x) => x.b.key === b.key)) break;
        // (A letter further down than the others stood apart: a word of what comes after.)
        if (!b.word && begun.length > 1 && blank && !spaced) break;
        const had = begun.at(-1);
        if (had) {
          if (blank) spaced = true;
          if (loose.length) had.more.push(...loose), (had.gap = gap);
        }
        loose = [];
        begun.push({ b, more: [] });
        end = j + 1;
      } else if (!begun.length) {
        if (++near > NEAR) break;
        if (isBlock(l) || extra.length || (!open && blank)) extra.push(...(blank || !extra.length ? [""] : []), l);
        else question.push(clean(l));
        open = false;
      } else if (/^\s+\S/.test(l) && !loose.length) {
        begun.at(-1)!.more.push(l);
        end = j + 1;
      } else {
        // A new heading after the options: what it is over isn't among them ("Ruled out:"), unless each option has it.
        const t = clean(l);
        const heads = !/^\s/.test(l) && (/[:：]$/.test(t) || /^#{1,6}\s/.test(l) || /^\*\*[^*]+\*\*$/.test(l.trim()));
        if (begun.length > 1 && heads && (blank || RULED_OUT.test(t)) && !begun.some((x) => x.more.some((y) => clean(y) === t))) break;
        if (!loose.length) gap = blank;
        loose.push(l);
      }
      blank = false;
    }
    // The last option has the same kind of lines under it as the others before it.
    const others = begun.slice(0, -1).filter((x) => x.gap !== undefined);
    if (others.length && begun.length > 1) {
      let k = others.every((x) => x.gap) ? after(end) : end;
      for (; k < j && lines[k]!.trim(); k++) begun.at(-1)!.more.push(lines[k]!), (end = k + 1);
    }
    const skip = () => {
      if (by !== "words") i = Math.max(i, j - 1);
    };
    if (begun.length < 2) {
      skip();
      continue;
    }
    if (by === "above") {
      // Asked in no such words: a list of what was tried looks the same. It asks which, or is the reply's last word, or
      // one of the options is recommended.
      const said = question[0]!;
      const last = after(end) >= lines.length;
      if (!(WHICH.test(said) || ASKS_IN.test(said) || (!PAST.test(said) && ((last && !EXPLAINS.test(said)) || begun.some((x) => advises(x.b.rest)))))) {
        skip();
        continue;
      }
    } else if (by === "below") {
      const k = after(end);
      const l = k < lines.length && !inCode[k] && !optionAt(lines[k]!) ? bare(lines[k]!) : "";
      // (One that has options of its own under it isn't about these.)
      if (!l || size(l) > 80 || !(WHICH.test(l) || ASKS.test(l)) || lines.slice(k + 1).some((x) => optionAt(x))) {
        skip();
        continue;
      }
      question.push(l);
      end = k + 1;
    }
    // Another option behind a block of code: with some of them missing, better none.
    if (inCode[j])
      for (; j < lines.length && !ASKS.test(lines[j]!); j++) {
        const b = inCode[j] ? undefined : begun[0]!.b.word ? optionAt(lines[j]!) : letterAt(lines[j]!, begun.length);
        if (b && !begun.some((x) => x.b.key === b.key)) return undefined;
      }
    const said = question.filter(Boolean);
    let q = said.join(" ") || named;
    if (size(q) > QUESTION_MAX) (q = said[0]!), (extra = ["", ...said.slice(1), ...extra]);
    if (size(q) > QUESTION_MAX) return undefined;
    q = q.replace(/\s*[:：]$/, "");
    const word = /[\u4e00-\u9fff]/.test(q) ? "方案" : "Option";
    const options = begun.map((x) => optionOf(x.b, x.more, word));
    return options.every(Boolean) ? { ask: { question: q, options: options as Option[] }, at, end, extra } : undefined;
  }
  return undefined;
}

const MAX = 20_000;
function linesOf(markdown: string): { lines: string[]; inCode: boolean[] } {
  // A long run of spaces says no more than a short one, and would take the patterns above very long.
  const lines = markdown.trim().replace(/[^\S\n]{9,}/g, "        ").split(/\r?\n/);
  const inCode: boolean[] = [];
  let fence = false;
  for (const l of lines) {
    const mark = /^\s*(```|~~~)/.test(l);
    inCode.push(fence || mark);
    if (mark) fence = !fence;
  }
  return { lines, inCode };
}
function parse(markdown: string): Report | undefined {
  const { lines, inCode } = linesOf(markdown);
  const found = findAsk(lines, inCode);
  const till = found?.at ?? lines.length;
  let at = 0;
  let headline: string | undefined;
  const first = !till || inCode[0] || ASKS.test(lines[0]!) ? null : HEADLINE.exec(lines[0]!);
  const said = first ? (first[1] ?? first[2] ?? "").trim() : "";
  if (said && size(said) <= 160) (headline = clean(said)), at++;
  const facts: Report["facts"] = [];
  if (headline) {
    let i = at;
    while (i < till && !lines[i]!.trim()) i++;
    for (; i < till; i++) {
      const m = inCode[i] || optionAt(lines[i]!) ? null : FACT.exec(lines[i]!);
      // One with more under it (a nested list, a second line) isn't a short fact: it and the rest stay text.
      if (!m || (lines[i + 1]?.trim() && /^\s/.test(lines[i + 1]!))) break;
      facts.push({ label: clean(m[1] ?? m[2] ?? m[3]!), text: m[4]!.trim() });
      at = i + 1;
    }
  }
  if (!found) return headline ? { headline, facts, body: text(lines.slice(at)) } : undefined;
  return { ...(headline ? { headline } : {}), facts, body: text([...lines.slice(at, till), ...found.extra]), ask: found.ask, after: text(lines.slice(found.end)) };
}

const cache = new Map<string, Report | null>();
const CACHED = 300;
/** The reply taken apart, or undefined when it has neither an outcome on its own line nor a question
 * with options. (The cards on screen ask by text; what goes through a whole chat asks by item: `reportOf`.) */
export function parseReport(markdown: string): Report | undefined {
  if (markdown.length > MAX) return undefined;
  const hit = cache.get(markdown);
  if (hit !== undefined) return hit ?? undefined;
  const r = parse(markdown);
  if (cache.size >= CACHED) cache.delete(cache.keys().next().value!);
  cache.set(markdown, r ?? null);
  return r;
}
const parsed = new WeakMap<object, { text: string; report?: Report }>();
/** The same for a chat's item, kept as long as the item is: a long chat is gone through on every update. */
export function reportOf(it: { text: string }): Report | undefined {
  let p = parsed.get(it);
  if (!p || p.text !== it.text) parsed.set(it, (p = { text: it.text, report: it.text.length > MAX ? undefined : parse(it.text) }));
  return p.report;
}
/** Only the question: the reply's own Markdown before it and after it. */
export function choiceIn(markdown: string): { before?: string; ask: Ask; after?: string } | undefined {
  if (!parseReport(markdown)?.ask) return undefined;
  const { lines, inCode } = linesOf(markdown);
  const f = findAsk(lines, inCode)!;
  return { before: text([...lines.slice(0, f.at), ...f.extra]), ask: f.ask, after: text(lines.slice(f.end)) };
}

// ---- an answer to a question ------------------------------------------------------------------------

/** "方案 A", "方案一". */
export const optionName = (o: Pick<Option, "word" | "key">) => `${o.word}${/[一-六]/.test(o.key) ? "" : " "}${o.key}`;
/** What an option sends: "方案 A：现在合并". */
export const answerText = (o: Option) => `${optionName(o)}${o.word === "Option" ? ": " : "："}${o.title}`;
const TAKES = "(?:我?(?:选择?|用|走|要|按|就)|(?:let['’]s )?go with|pick|choose|take)?\\s*";
/** (Not "方案一样", "方案一直": a numeral ends there, or a word that takes it follows.) */
const NAMES = new RegExp(`^${TAKES}(?:Option|方案|选项)\\s*(?:([A-H]|[1-9])(?![A-Za-z0-9])|([一二三四五六])(?=$|[\\s\\p{P}]|吧|就行|就好))`, "iu");
/** Whether a message begins with an option's name. */
export const namesOption = (said: string) => NAMES.test(said.slice(0, 300));
/** The letter alone: "B", "选 B 吧", "B，先通知我"; not "A new idea". */
const ALONE = new RegExp(`^${TAKES}([A-H])\\s*(?:方案|选项)?\\s*(?:吧|就行|就好|please)?\\s*(?:$|[。.,，;；!！\\n])`, "i");
/** The option a message picks: it starts with its name ("Option A", "方案A，但…") or its letter, and names no other. */
export function pickedIn(message: string, options: readonly Option[]): Option | undefined {
  const t = message.trim().slice(0, 300);
  const named = NAMES.exec(t);
  const m = named ?? ALONE.exec(t);
  if (!m) return undefined;
  const key = (m[1] ?? m[2])!.toUpperCase();
  if (!named && [...t.slice(m[0].length).matchAll(/(?<![A-Za-z0-9])[A-H](?![A-Za-z0-9])/g)].some((x) => x[0] !== key && options.some((o) => o.key === x[0]))) return undefined;
  return options.find((o) => o.key === key);
}
/** Whether what the user wrote settles a question: a command doesn't, nor a question back. */
export const decides = (said: string) =>
  !!said.trim() && !/^\s*\//.test(said) && (!/[?？]\s*$/.test(said) || /^\s*(?:Option|方案|选项)\s*(?:[A-H]|[1-9]|[一二三四五六])\s*[.,:;。，：；]/i.test(said));
