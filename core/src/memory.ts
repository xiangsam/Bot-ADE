// What Shepherd remembers of the user, a line at a time: `ade remember` and `ade forget` change MEMORY.md and
// keep what they did, so the user can take it back from the chat. The nightly dream sorts the lines (dream.ts).
import { accessSync, constants, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { localDate } from "./dream.ts";

export interface MemoryChange {
  id: string;
  at: number;
  /** The line now there, and the one that was there before: one of them alone when it was added or forgotten. */
  text?: string;
  old?: string;
  /** The line one that was forgotten stood under. */
  after?: string;
  /** The blank lines between. */
  gap?: number;
  undone?: true;
  /** The thread that made it, and whether it has heard that the user undid it. */
  by?: string;
  told?: true;
}
/** Changes kept to take back. */
export const CHANGES_KEPT = 100;
export const FACT_MAX = 300;
const FILE = "MEMORY.md";
const HEAD = "# Memory\n\nWhat every thread should know about the user and their work.\n";
const NEW = "## Remembered";
/** Keys by their form, whatever stands around them. */
const KEYS = /\b(?:sk|pk|rk)[-_][A-Za-z0-9_-]{16,}|\bgh[pousr]_[A-Za-z0-9]{20,}|\bgithub_pat_\w{20,}|\bglpat-[\w-]{16,}|\bAIza[\w-]{30,}|\bnpm_[A-Za-z0-9]{30,}|\bhf_[A-Za-z0-9]{20,}|\bAKIA[0-9A-Z]{12,}|\bxox[abps]-[A-Za-z0-9-]{10,}|-----BEGIN [A-Z ]*PRIVATE KEY|\beyJ[A-Za-z0-9_-]{20,}\.|\bbearer\s+[\w.~+/-]{16,}|\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@]+:[^\s/@]+@/i;
/** A word for a secret, and what follows it closely. */
const NAMED = /(\b(?:password|passwd|passphrase|passcode|pwd|pin(?:\s*(?:code|number))?|secret(?:\s+key)?|api[ _-]?key|access[ _-]?(?:key|token|code)|token|(?:door|gate|entry|alarm|security|unlock)\s+code|cvv|(?:bank\s+)?account\s+(?:number|no\.?)|bank\s+account|card\s+number|iban|ssn)\b|密码|口令|密钥|秘钥|令牌|验证码|门禁码|卡号|账号|账户)(.{0,60})/giu;
/** Whether digits are a payment card's, by its check digit. */
function isCard(digits: string): boolean {
  let sum = 0;
  [...digits].reverse().forEach((c, i) => {
    const d = Number(c) * (i % 2 ? 2 : 1);
    sum += d > 9 ? d - 9 : d;
  });
  return digits.length >= 13 && digits.length <= 19 && sum % 10 === 0;
}
/** Looks like a password, a code or a key: never written down. */
export function isSecret(text: string): boolean {
  if (KEYS.test(text)) return true;
  // (Not a phone's number, nor days.)
  const numbers = text.replace(/\+\d[\d -]*/g, " ").replace(/\b\d{4}-\d{2}-\d{2}\b/g, " ");
  for (const m of numbers.matchAll(/(?<!\d)\d(?:[ -]?\d){12,18}(?!\d)/g)) if (isCard(m[0].replace(/\D/g, ""))) return true;
  for (const m of text.matchAll(NAMED)) {
    const what = m[1]!, rest = m[2]!;
    // "to pin notes" is no PIN: that one is written so, or has its number right after it.
    if (/^pin$/i.test(what) && what !== "PIN" && !/^\s*(?:is|=|:|为|是)?\s*\d{4,8}\b/i.test(rest)) continue;
    const account = /^(?:账号|账户)$/.test(what);
    // "… is X", X the end of it: said to be the secret, whatever it looks like. (An account's name isn't one.)
    if (!account && /^\s*(?:is|=|:|：|是|为)\s*["'“`]?[^\s"'”`]{4,}["'”`]?[.。!！]?\s*$/iu.test(rest)) return true;
    // Else a word with a digit in it, not a year, a time, nor a product's name ("1Password", "2FA").
    for (const w of rest.split(/[\s,，。;；"'“”`()（）]+/u)) {
      const v = w.replace(/^[:：=是为]+|[.!?:]+$/gu, "");
      if (v.length < 4 || !/\d/.test(v) || /^(?:19|20)\d\d$/.test(v) || /^\d{1,2}:\d\d/.test(v) || /^1password$/i.test(v) || /^\d+(?:st|nd|rd|th|[a-z]{1,4})$/i.test(v)) continue;
      if (account && v.replace(/\D/g, "").length < 6) continue;
      // ("A token limit of 200000": a token has letters too.)
      if (/^token$/i.test(what) && !/[a-z]/i.test(v)) continue;
      return true;
    }
  }
  return false;
}

const path = (dir: string) => {
  // (A link leads to the real one, which is changed; the link stays.)
  try {
    return realpathSync(join(dir, FILE));
  } catch {
    return join(dir, FILE);
  }
};
const read = (dir: string) => {
  try {
    return readFileSync(path(dir), "utf8");
  } catch (e: any) {
    if (e?.code === "ENOENT") return HEAD;
    throw e;
  }
};
const write = (dir: string, text: string) => {
  const to = path(dir);
  try {
    let mode: number | undefined;
    try {
      mode = statSync(to).mode;
      accessSync(to, constants.W_OK);
    } catch (e: any) {
      if (e?.code !== "ENOENT") throw e;
    }
    writeFileSync(`${to}.new`, text, mode === undefined ? {} : { mode });
    renameSync(`${to}.new`, to);
  } catch (e: any) {
    if (["EACCES", "EPERM", "EROFS"].includes(e?.code)) throw new Error("Shepherd's notes can't be changed: MEMORY.md is read-only.");
    throw e;
  }
};
const flat = (t: unknown) => String(t ?? "").replace(/\s+/g, " ").trim().replace(/^[-*+]\s+/, "");
/** A fact without its bullet and the date it was written, on one line. */
const words = (fact: string) => fact.replace(/\s+/g, " ").replace(/^\s*(?:[-*+]|\d+[.)])\s+/, "").replace(/\s*\(\d{4}-\d{2}-\d{2}\)\s*$/, "").trim();
const BULLET = /^\s*(?:[-*+]|\d+[.)])\s+\S/;
const isHead = (l: string) => /^\s{0,3}#{1,6}\s/.test(l);

/** A fact: its own lines (`at` to `own`), and with the bullets under it (to `end`). An item in a list is one of its
 * own, whatever it stands under. */
interface Fact { at: number; own: number; end: number; text: string }
const depth = (l: string) => /^\s*/.exec(l)![0].replace(/\t/g, "    ").length;
function facts(lines: string[]): Fact[] {
  const out: Fact[] = [];
  for (let i = 0; i < lines.length; ) {
    const l = lines[i]!;
    if (!l.trim() || isHead(l)) {
      i++;
      continue;
    }
    let own = i + 1;
    if (BULLET.test(l)) while (own < lines.length && lines[own]!.trim() && !isHead(lines[own]!) && !BULLET.test(lines[own]!)) own++;
    let end = own;
    if (BULLET.test(l)) while (end < lines.length && lines[end]!.trim() && !isHead(lines[end]!) && depth(lines[end]!) > depth(l)) end++;
    out.push({ at: i, own, end, text: lines.slice(i, own).join("\n") });
    i = own;
  }
  return out;
}

/** The one fact that has these words. */
function find(lines: string[], want: string): Fact {
  const w = flat(want).toLowerCase();
  if (w.length < 2) throw new Error("Say which line: a few of its words.");
  const has = (f: Fact) => f.text.replace(/\s+/g, " ").toLowerCase().includes(w);
  const all = facts(lines).filter(has);
  // (Its words alone, or a list's item, before a line of prose that has them too.)
  const exact = all.filter((f) => words(f.text).toLowerCase() === w);
  const listed = all.filter((f) => BULLET.test(f.text));
  const hits = exact.length === 1 ? exact : listed.length ? listed : all;
  if (!hits.length) throw new Error(`Nothing in MEMORY.md says “${flat(want)}”. Read it, and give some of the line's own words.`);
  if (hits.length > 1) throw new Error(`${hits.length} lines say that; give more of the one you mean:\n${hits.slice(0, 5).map((f) => f.text).join("\n")}`);
  return hits[0]!;
}
/** Where a text stands as it was written, whole lines of it. */
function where(lines: string[], text: string): number {
  const own = text.split("\n");
  return lines.findIndex((_, i) => own.every((l, k) => lines[i + k] === l));
}

/** `fact` added at the end of the section for new ones, made when there is none. */
function added(text: string, fact: string): string {
  const lines = text.replace(/\s+$/, "").split("\n");
  const at = lines.findIndex((l) => l.trim() === NEW);
  if (at < 0) return `${lines.join("\n")}\n\n${NEW}\n${fact}\n`;
  let end = lines.findIndex((l, i) => i > at && /^#{1,2} /.test(l));
  if (end < 0) end = lines.length;
  while (end > at + 1 && !lines[end - 1]!.trim()) end--;
  lines.splice(end, 0, fact);
  return `${lines.join("\n")}\n`;
}

/** Write a fact down, or in the place of an older one. Undefined when it is there already. */
export function remember(dir: string, fact: unknown, replace?: unknown, now = Date.now()): MemoryChange | undefined {
  const text = flat(fact);
  if (!text) throw new Error("Say what to remember.");
  if (text.length > FACT_MAX) throw new Error(`Keep it to one fact in a sentence (${FACT_MAX} characters at most).`);
  if (isSecret(text)) throw new Error("That looks like a password, a code or a key: never write those down. Tell the user it wasn't saved.");
  const file = read(dir);
  const lines = file.split("\n");
  const line = `- ${text} (${localDate(now)})`;
  const there = facts(lines).find((f) => words(f.text).toLowerCase() === words(line).toLowerCase());
  if (replace !== undefined) {
    const f = find(lines, String(replace));
    if (there?.at === f.at) return undefined;
    if (there) throw new Error("MEMORY.md says so already, on a line of its own. If the older line is wrong, use `forget` for it.");
    // (Where it stood, as far in; what stands under it stays.)
    const put = `${/^\s*/.exec(lines[f.at]!)![0]}${line}`;
    lines.splice(f.at, f.own - f.at, put);
    write(dir, lines.join("\n"));
    return { id: randomUUID(), at: now, text: put, old: f.text };
  }
  if (there) return undefined;
  write(dir, added(file, line));
  return { id: randomUUID(), at: now, text: line };
}

export function forget(dir: string, which: unknown, now = Date.now()): MemoryChange {
  const lines = read(dir).split("\n");
  const f = find(lines, String(which ?? ""));
  // What stands above it, over the blank lines between.
  let up = f.at - 1;
  while (up >= 0 && !lines[up]!.trim()) up--;
  const old = lines.slice(f.at, f.end).join("\n");
  const after = up >= 0 ? { after: lines[up]!, gap: f.at - 1 - up } : {};
  lines.splice(f.at, f.end - f.at);
  write(dir, lines.join("\n"));
  return { id: randomUUID(), at: now, old, ...after };
}

/** Take a change back. Throws when what it wrote isn't there as it was: the dream, or a later change, moved on.
 * `all`: every change kept, to say which. */
export function undo(dir: string, c: MemoryChange, all: readonly MemoryChange[] = []): void {
  if (c.undone) return;
  const file = read(dir);
  const lines = file.split("\n");
  if (c.text === undefined) {
    // (Said again since: it is there.)
    if (where(lines, c.old!) >= 0 || (!c.old!.includes("\n") && facts(lines).some((f) => words(f.text).toLowerCase() === words(c.old!).toLowerCase()))) return;
    // Where it stood, when what it stood under is still there once.
    const under = c.after === undefined ? -1 : lines.indexOf(c.after);
    if (under < 0 || lines.lastIndexOf(c.after!) !== under) return write(dir, added(file, c.old!));
    let gap = 0;
    while (gap < (c.gap ?? 0) && under + 1 + gap < lines.length && !lines[under + 1 + gap]!.trim()) gap++;
    lines.splice(under + 1 + gap, 0, ...c.old!.split("\n"));
    return write(dir, lines.join("\n"));
  }
  const at = where(lines, c.text);
  if (at < 0) {
    if (all.some((x) => !x.undone && x.at >= c.at && x.id !== c.id && x.old === c.text)) throw new Error("That line was changed again since: undo the later change first.");
    throw new Error("Shepherd's notes have changed since. Tell Shepherd what to forget.");
  }
  lines.splice(at, 1, ...(c.old === undefined ? [] : c.old.split("\n")));
  // An empty section goes with its only line.
  const head = lines.findIndex((l) => l.trim() === NEW);
  const next = head < 0 ? -1 : lines.findIndex((l, i) => i > head && l.trim());
  if (head >= 0 && (next < 0 || /^#{1,2} /.test(lines[next]!))) lines.splice(head, (next < 0 ? lines.length : next) - head);
  write(dir, `${lines.join("\n").replace(/\s+$/, "")}\n`);
}

/** A change as the chat shows it. */
export const shownChange = (c: MemoryChange) => ({ id: c.id, ...(c.text === undefined ? {} : { text: words(c.text) }), ...(c.old === undefined ? {} : { old: words(c.old) }), ...(c.undone ? { undone: true } : {}) });
