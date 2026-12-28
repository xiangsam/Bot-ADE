// What came of each day, for Today beside the main chat and `ade today`: a row for each agent that finished a
// turn that day, in any project and on any machine, with the start of its last result; a row for each routine that
// had something to say, and a count of the checks that didn't. Kept a week, also of agents archived since.
import { localDate } from "./dream.ts";

export interface DayRow {
  /** The agent's (or the thread's) id; a machine's starts with its slug. */
  id: string;
  /** "2026-12-28", local. */
  day: string;
  /** When its last turn that day ended. */
  at: number;
  title: string;
  /** Where: a project's name, and the machine when it isn't this Mac. */
  project?: string;
  machine?: string;
  provider?: string;
  /** Set for a routine's or a reminder's turn in one of Shepherd's threads: its name. */
  routine?: string;
  once?: boolean;
  /** It stopped with an error. */
  failed?: boolean;
  /** The start of what it said; "" when it said nothing. */
  text: string;
  /** The turns it ended that day. */
  turns: number;
  /** What it said came with work (steps, not words alone): talk after it doesn't take its place. */
  work?: boolean;
  /** The message it is, in a thread of Shepherd's: a press goes there. */
  item?: string;
  /** A routine's turn that had nothing to report. */
  quiet?: boolean;
}
/** The last turn noted of an agent: its message, when it ended and what it said (more may come after). For one on a
 * machine whose core doesn't say (`key`): its terminal and turn. */
export interface Seen {
  item?: string;
  key?: string;
  at: number;
  text: string;
  /** A routine's: whether it had nothing to report, and the day's row as it was before this turn. */
  quiet?: boolean;
  before?: DayRow;
}
export interface Days {
  rows: DayRow[];
  seen: Record<string, Seen>;
}
export const DAYS_KEPT = 8;
export const ROWS_KEPT = 1_000;
export const GIST_MAX = 160;

/** A result's first line with words in it, without its markdown. A lead-in ("Here is what I found:") gives way
 * to what it introduces. */
export function gist(text: string | undefined, max = GIST_MAX): string {
  let code = false;
  const lines: string[] = [];
  for (const raw of (text ?? "").slice(0, 8_000).split("\n")) {
    if (/^\s*(```|~~~)/.test(raw)) {
      code = !code;
      continue;
    }
    if (code || /^\s*\|/.test(raw)) continue;
    const l = raw
      .replace(/^\s*(?:#{1,6}\s+|>\s?|[-*+]\s+|\d+[.)]\s+)+/, "")
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/(\*\*|__|`)/g, "")
      .replace(/\s+/g, " ")
      .trim();
    if (/[\p{L}\p{N}]/u.test(l)) lines.push(l);
    if (lines.length === 2) break;
  }
  const line = lines[1] && /[:：]$/.test(lines[0]!) ? lines[1] : (lines[0] ?? "");
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line;
}

interface Row { id: string; kind: string; text?: string; ts?: string }
export interface Turn { user: string; asked: string; reply: string; item?: string; work: boolean; at?: number; /** Nothing was asked after it. */ last: boolean }
/** The turns since the one noted last (that one too: it may have said more), from a chat's rows, the oldest first.
 * One that isn't there (another session, a first look) gives the latest alone. */
export function turnsSince(order: readonly string[], items: { get(id: string): unknown }, seen: string | undefined, max = 5_000): { turns: Turn[]; found: boolean; /** Rows gone through. */ walked: number } {
  const users: number[] = [];
  let found = false;
  // (Never short of the latest: one long turn may be more than that.)
  for (let i = order.length - 1; i >= 0 && (i >= order.length - max || !users.length); i--) {
    const it = items.get(order[i]!) as Row | undefined;
    if (it?.kind !== "user") continue;
    users.unshift(i);
    if ((found = it.id === seen)) break;
  }
  // Steps before a message sent in the middle of them are of the turn that goes on after it.
  let carried = false;
  const turns = (found ? users : users.slice(-1)).map((from, k, all): Turn => {
    const to = all[k + 1] ?? order.length;
    const user = items.get(order[from]!) as Row;
    const t: Turn = { user: user.id, asked: user.text ?? "", reply: "", work: carried, last: k === all.length - 1 };
    for (let i = from; i < to; i++) {
      const it = items.get(order[i]!) as Row | undefined;
      if (!it) continue;
      if (it.kind === "tool") t.work = true;
      if (it.kind === "assistant" && it.text?.trim()) (t.reply = it.text), (t.item = it.id);
      const ms = it.ts ? Date.parse(it.ts) : NaN;
      if (Number.isFinite(ms)) t.at = ms;
    }
    carried = t.work && !t.reply;
    return t;
  });
  return { turns, found, walked: order.length - (users[0] ?? 0) };
}

/** A turn that ended, put with the day's others of the same agent (a routine's by its name). `more`: turns it adds
 * (0: the same one said more). */
export function noteTurn(days: Days, r: Omit<DayRow, "day" | "turns">, more = 1): void {
  const day = localDate(r.at);
  const was = days.rows.find((x) => x.day === day && x.id === r.id && x.routine === r.routine && !!x.quiet === !!r.quiet);
  const turns = Math.max(1, (was?.turns ?? 0) + more);
  // Stopped before a word, or only talk after its work: what came of the day is still what it was.
  // (Not a failure, once anything was said after it.)
  const stays = was && !r.failed && (!r.text || (!was.failed && was.work && !r.work && more > 0));
  const row: DayRow = stays ? { ...was, title: r.title, turns } : { ...r, day, turns };
  if (was) days.rows.splice(days.rows.indexOf(was), 1);
  days.rows.push(row);
}

/** A routine's turn. `seen`: the same turn as noted before, when it said more since: what it said on the way,
 * before it was known that there was nothing (or that there was something), gives the day's earlier row back.
 * Returns what to keep of it for the next time. */
export function noteRoutine(days: Days, r: Omit<DayRow, "day" | "turns">, seen?: Seen): Pick<Seen, "quiet" | "before"> {
  const quiet = !!r.quiet;
  const rowOf = (day: string, q: boolean) => days.rows.find((x) => x.day === day && x.id === r.id && x.routine === r.routine && !!x.quiet === q);
  const turned = seen?.quiet !== undefined && seen.quiet !== quiet;
  if (turned) {
    const said = rowOf(localDate(seen.at), !quiet);
    if (said) days.rows.splice(days.rows.indexOf(said), 1, ...(seen.before ? [seen.before] : []));
  }
  const before = seen && !turned ? seen.before : rowOf(localDate(r.at), quiet);
  noteTurn(days, r, seen && !turned ? 0 : 1);
  return { quiet, ...(before ? { before: { ...before } } : {}) };
}

/** The first day kept. */
export function firstDay(now: number): string {
  const d = new Date(now);
  d.setDate(d.getDate() - (DAYS_KEPT - 1));
  return localDate(d.getTime());
}
/** The days past keeping go, and what was noted of agents that are gone. */
export function pruneDays(days: Days, now: number, known: (id: string) => boolean): boolean {
  const from = firstDay(now);
  const rows = days.rows.filter((r) => r.day >= from).slice(-ROWS_KEPT);
  const has = new Set(rows.map((r) => r.id));
  const gone = Object.keys(days.seen).filter((id) => !known(id) && !has.has(id));
  for (const id of gone) delete days.seen[id];
  const changed = rows.length !== days.rows.length || gone.length > 0;
  days.rows = rows;
  return changed;
}
