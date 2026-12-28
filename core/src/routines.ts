// The bot's routines: a prompt sent to one of its threads at a time, once (a reminder) or on a schedule
// (daily, on weekdays, on some days of the week, or every N minutes), while ADE's core runs. The user makes
// them in Shepherd's Routines, or asks Shepherd, which runs `ade routine`. Kept in state.json; times are local.

export type Schedule =
  | { kind: "once"; at: number }
  | { kind: "daily"; time: string }
  | { kind: "weekdays"; time: string }
  /** `days`: 0 (Sunday) to 6, in order. */
  | { kind: "weekly"; days: number[]; time: string }
  | { kind: "every"; minutes: number };
type Clocked = Extract<Schedule, { time: string }>;

export interface Routine {
  id: string;
  title: string;
  prompt: string;
  schedule: Schedule;
  enabled: boolean;
  /** A reminder that has come but waits in its thread's queue: gone only once the thread has it. */
  queued?: boolean;
  /** The user has been told that it came: once, however often it is sent. */
  told?: boolean;
  /** The thread it goes to, when not the main chat: the one it was asked for in. */
  thread?: string;
  /** When it last went to the bot, and whether it got there. */
  /** (`unsure`: typed into that thread or not, herdr-core never said; looked for in its chat before it goes again.) */
  last?: { at: number; ok: boolean; error?: string; unsure?: string };
  createdAt: number;
}

const TIME = /^([01]?\d|2[0-3]):([0-5]\d)$/;
const clock = (s: unknown) => {
  const m = String(s ?? "").trim().match(TIME);
  return m ? `${m[1]!.padStart(2, "0")}:${m[2]}` : undefined;
};

/** A schedule as given, made safe: a valid HH:MM, minutes 5…1440, known days. Null when it can't be. */
export function cleanSchedule(raw: any): Schedule | null {
  if (!raw || typeof raw !== "object") return null;
  if (raw.kind === "once") {
    const at = Math.round(Number(raw.at));
    return Number.isFinite(at) && at > 0 && at < 8.64e15 ? { kind: "once", at } : null;
  }
  if (raw.kind === "daily" || raw.kind === "weekdays") {
    const time = clock(raw.time);
    return time ? { kind: raw.kind, time } : null;
  }
  if (raw.kind === "weekly") {
    const time = clock(raw.time);
    const days = [...new Set((Array.isArray(raw.days) ? raw.days : []).map(Number))].filter((d) => Number.isInteger(d) && d >= 0 && d <= 6).sort() as number[];
    if (!time || !days.length) return null;
    return days.length === 7 ? { kind: "daily", time } : days.join() === "1,2,3,4,5" ? { kind: "weekdays", time } : { kind: "weekly", days, time };
  }
  if (raw.kind === "every") {
    const n = Math.round(Number(raw.minutes));
    return Number.isFinite(n) && n >= 5 && n <= 1440 ? { kind: "every", minutes: n } : null;
  }
  return null;
}

const runsOn = (s: Clocked, day: number) => (s.kind === "daily" ? true : s.kind === "weekdays" ? day !== 0 && day !== 6 : s.days.includes(day));

/** The next time it runs after `after` (ms), given when it last ran (for "every"). */
export function nextRun(s: Schedule, after: number, lastAt?: number, createdAt = after): number {
  if (s.kind === "once") return s.at;
  if (s.kind === "every") {
    const step = s.minutes * 60_000;
    const from = lastAt ?? createdAt;
    return Math.max(from + step, after + 1);
  }
  const [h, m] = s.time.split(":").map(Number) as [number, number];
  const d = new Date(after);
  d.setSeconds(0, 0);
  d.setHours(h, m);
  // (The time again for each day: one the clocks skip moved it an hour.)
  const on = () => (d.setDate(d.getDate() + 1), d.setHours(h, m));
  if (d.getTime() <= after) on();
  while (!runsOn(s, d.getDay())) on();
  return d.getTime();
}

/** The latest time it was scheduled at or before `at` (those with a time of day). */
export function prevRun(s: Clocked, at: number): number {
  const [h, m] = s.time.split(":").map(Number) as [number, number];
  const d = new Date(at);
  d.setSeconds(0, 0);
  d.setHours(h, m);
  const back = () => (d.setDate(d.getDate() - 1), d.setHours(h, m));
  if (d.getTime() > at) back();
  while (!runsOn(s, d.getDay())) back();
  return d.getTime();
}

/** One that couldn't be sent goes again after this long: it isn't lost to a passing failure. */
export const RETRY_MS = 5 * 60_000;
/** A reminder that has gone stays in the list this long. */
export const ONCE_KEPT_MS = 7 * 86_400_000;

/** Long enough since it failed (or the clock was set back since). */
const rested = (r: Routine, now: number) => !r.last || now - r.last.at >= RETRY_MS || r.last.at > now;

/** Whether it is due at `now`. Once: from its time until it has gone, however late (it was asked for).
 * Those with a time of day: its latest scheduled time is today, and came
 * after it was last looked at or run — so a run missed while ADE was closed (however long) happens
 * once on opening the same day, never a day late; one that couldn't be sent is tried again that day. Every N
 * minutes: N since it last ran. */
export function isDue(r: Routine, now: number, lastCheck: number): boolean {
  if (!r.enabled || r.last?.unsure) return false;
  if (r.schedule.kind === "once") return now >= r.schedule.at && !r.queued && !r.last?.ok && rested(r, now);
  if (r.schedule.kind === "every") return now >= nextRun(r.schedule, r.last?.at ?? r.createdAt, r.last?.at, r.createdAt);
  const prev = prevRun(r.schedule, now);
  if (r.last && !r.last.ok && r.last.at >= prev && prev > r.createdAt && new Date(prev).toDateString() === new Date(now).toDateString()) return rested(r, now);
  const since = Math.max(lastCheck, r.last?.at ?? 0, r.createdAt);
  return prev > since && new Date(prev).toDateString() === new Date(now).toDateString();
}

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const two = (n: number) => String(n).padStart(2, "0");
/** "Mon 2026-12-28 09:00", in local time: how the bot is told a time. */
export function stamp(ms: number): string {
  const d = new Date(ms);
  return `${DAYS[d.getDay()]} ${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`;
}

/** "Daily at 09:00", "Mon, Thu at 18:30", "Every 30 minutes", "Once, Mon 2026-12-28 09:00". */
export function scheduleText(s: Schedule): string {
  if (s.kind === "once") return `Once, ${stamp(s.at)}`;
  if (s.kind === "every") return s.minutes % 60 === 0 ? (s.minutes === 60 ? "Every hour" : `Every ${s.minutes / 60} hours`) : `Every ${s.minutes} minutes`;
  return `${s.kind === "daily" ? "Daily" : s.kind === "weekdays" ? "Weekdays" : s.days.map((d) => DAYS[d]).join(", ")} at ${s.time}`;
}

// ---- when, as `ade routine` is told it ------------------------------------------------------------

export const WHEN_FLAGS = ["at", "in", "every", "daily", "weekdays", "weekly"] as const;

const NAMES = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
/** A day by its name, or the start of it ("thu", "thurs"): 0 to 6, or -1. */
const dayOf = (d: string) => (d.length < 3 ? -1 : NAMES.findIndex((n) => n.startsWith(d.replace(/s$/, "")) || n === d));

/** "20m", "2h", "1h30m", "3d", in minutes. */
function minutesOf(text: string): number | undefined {
  const m = /^(?:(\d+)d)?(?:(\d+)h)?(?:(\d+)m(?:in)?)?$/.exec(text.trim().toLowerCase().replace(/\s+/g, ""));
  if (!m || !(m[1] || m[2] || m[3])) return undefined;
  return Number(m[1] ?? 0) * 1440 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0);
}

/** The schedule its flags ask for: undefined when none is given. Throws, in words the bot can act on. */
export function scheduleOf(flags: Record<string, unknown>, now = Date.now()): Schedule | undefined {
  const given = WHEN_FLAGS.filter((k) => flags[k] !== undefined);
  if (!given.length) return undefined;
  if (given.length > 1) throw new Error(`Give one time only (got ${given.map((k) => `--${k}`).join(" and ")}).`);
  const k = given[0]!;
  const v = String(flags[k] === true ? "" : flags[k]).trim();
  if (k === "at") {
    const m = /^(?:(\d{4})-(\d{1,2})-(\d{1,2})[T ]+)?(\d{1,2}):(\d{2})$/.exec(v);
    const [h, min] = m ? [Number(m[4]), Number(m[5])] : [99, 99];
    if (!m || h > 23 || min > 59) throw new Error('--at needs a local time: "2026-12-31 09:00", or "09:00" for the next time it is 9.');
    const d = m[1] ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), h, min) : new Date(now);
    if (m[1] && (d.getMonth() !== Number(m[2]) - 1 || d.getDate() !== Number(m[3]))) throw new Error(`There is no ${m[1]}-${m[2]}-${m[3]}.`);
    if (!m[1]) {
      d.setHours(h, min, 0, 0);
      if (d.getTime() <= now) d.setDate(d.getDate() + 1);
    }
    if (d.getTime() <= now) throw new Error(`${stamp(d.getTime())} has passed: it is ${stamp(now)} now.`);
    return { kind: "once", at: d.getTime() };
  }
  if (k === "in" || k === "every") {
    const n = minutesOf(v);
    if (!n || (k === "in" && n > 366 * 1440)) throw new Error(`--${k} needs a length like 20m, 2h or 1h30m${k === "in" ? " or 3d" : ""}.`);
    if (k === "in") return { kind: "once", at: now + n * 60_000 };
    const s = cleanSchedule({ kind: "every", minutes: n });
    if (!s) throw new Error("--every takes 5 minutes to 24 hours.");
    return s;
  }
  if (k === "weekly") {
    const m = /^(.+?)[\s@]+(\d{1,2}:\d{2})$/.exec(v);
    const days = (m?.[1] ?? "").toLowerCase().replace(/\s*[-–]\s*/g, "-").split(/[\s,/&]+/).filter((d) => d && d !== "and" && d !== "at").flatMap((d) => {
      const [a, b] = d.split("-").map(dayOf) as [number, number?];
      if (b === undefined || a < 0 || b < 0 || d.split("-").length > 2) return b === undefined ? [a] : [-1];
      return Array.from({ length: ((b - a + 7) % 7) + 1 }, (_, i) => (a + i) % 7);
    });
    const s = days.includes(-1) ? null : cleanSchedule({ kind: "weekly", days, time: m?.[2] });
    if (!s) throw new Error('--weekly needs days and a time: "mon,thu 09:00" or "mon-fri 09:00".');
    return s;
  }
  const s = cleanSchedule({ kind: k, time: v });
  if (!s) throw new Error(`--${k} needs a time like 09:00.`);
  return s;
}

// ---- the message, and a turn with nothing to say ----------------------------------------------------

/** What the bot replies when a routine found nothing the user should know: the app folds that turn away. */
export const QUIET_REPLY = "(nothing to report)";
/** (With or without the brackets, quotes or a full stop; nothing else beside it.) */
export const isQuietReply = (text: string | undefined) => !!text && text.length < 60 && /^[\s(（*_`"“]*nothing to report[\s)）*_`"”.。]*$/i.test(text);

const NOTE = /^\s*\[ADE\] (Routine|Reminder) “([\s\S]*?)” \(([0-9a-f]{8})(?:, [^)]*)?\): /;
/** (It may wait behind the thread's turn: a reminder says when it was due, not only that it is late.) */
export function routineNote(r: Routine, now: number): string {
  const once = r.schedule.kind === "once" ? r.schedule.at : undefined;
  const when = once === undefined ? "" : now < once ? `, tried early by the user; due ${stamp(once)}` : `, due ${stamp(once)}`;
  return `[ADE] ${once === undefined ? "Routine" : "Reminder"} “${r.title.replace(/[“”]/g, '"')}” (${r.id.slice(0, 8)}${when}): ${r.prompt}`;
}
/** The routine a message to the bot is of. */
export function routineOf(text: string | undefined): { title: string; short: string; once: boolean } | undefined {
  const m = text ? NOTE.exec(text) : null;
  return m ? { title: m[2]!, short: m[3]!, once: m[1] === "Reminder" } : undefined;
}
