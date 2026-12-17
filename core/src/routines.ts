// The bot's routines: a prompt sent to the bot on a schedule (daily at a time, on weekdays at a
// time, or every N minutes), while ADE's core runs. Kept in state.json; the times are local.

export type Schedule = { kind: "daily"; time: string } | { kind: "weekdays"; time: string } | { kind: "every"; minutes: number };

export interface Routine {
  id: string;
  title: string;
  prompt: string;
  schedule: Schedule;
  enabled: boolean;
  /** When it last went to the bot, and whether it got there. */
  last?: { at: number; ok: boolean; error?: string };
  createdAt: number;
}

const TIME = /^([01]?\d|2[0-3]):([0-5]\d)$/;

/** A schedule as given, made safe: a valid HH:MM, minutes 5…1440. Null when it can't be. */
export function cleanSchedule(raw: any): Schedule | null {
  if (!raw || typeof raw !== "object") return null;
  if (raw.kind === "daily" || raw.kind === "weekdays") {
    const m = String(raw.time ?? "").trim().match(TIME);
    return m ? { kind: raw.kind, time: `${m[1]!.padStart(2, "0")}:${m[2]}` } : null;
  }
  if (raw.kind === "every") {
    const n = Math.round(Number(raw.minutes));
    return Number.isFinite(n) && n >= 5 && n <= 1440 ? { kind: "every", minutes: n } : null;
  }
  return null;
}

/** The next time it runs after `after` (ms), given when it last ran (for "every"). */
export function nextRun(s: Schedule, after: number, lastAt?: number, createdAt = after): number {
  if (s.kind === "every") {
    const step = s.minutes * 60_000;
    const from = lastAt ?? createdAt;
    return Math.max(from + step, after + 1);
  }
  const [h, m] = s.time.split(":").map(Number) as [number, number];
  const d = new Date(after);
  d.setSeconds(0, 0);
  d.setHours(h, m);
  if (d.getTime() <= after) d.setDate(d.getDate() + 1);
  if (s.kind === "weekdays") while (d.getDay() === 0 || d.getDay() === 6) d.setDate(d.getDate() + 1);
  return d.getTime();
}

/** The latest time it was scheduled at or before `at` (daily and weekdays). */
export function prevRun(s: Extract<Schedule, { time: string }>, at: number): number {
  const [h, m] = s.time.split(":").map(Number) as [number, number];
  const d = new Date(at);
  d.setSeconds(0, 0);
  d.setHours(h, m);
  if (d.getTime() > at) d.setDate(d.getDate() - 1);
  if (s.kind === "weekdays") while (d.getDay() === 0 || d.getDay() === 6) d.setDate(d.getDate() - 1);
  return d.getTime();
}

/** Whether it is due at `now`. Daily and weekdays: its latest scheduled time is today, and came
 * after it was last looked at or run — so a run missed while ADE was closed (however long) happens
 * once on opening the same day, never a day late. Every N minutes: N since it last ran. */
export function isDue(r: Routine, now: number, lastCheck: number): boolean {
  if (!r.enabled) return false;
  if (r.schedule.kind === "every") return now >= nextRun(r.schedule, r.last?.at ?? r.createdAt, r.last?.at, r.createdAt);
  const since = Math.max(lastCheck, r.last?.at ?? 0, r.createdAt);
  const prev = prevRun(r.schedule, now);
  return prev > since && new Date(prev).toDateString() === new Date(now).toDateString();
}

/** "Daily at 09:00", "Weekdays at 18:30", "Every 30 minutes", "Every 2 hours". */
export function scheduleText(s: Schedule): string {
  if (s.kind === "every") return s.minutes % 60 === 0 ? (s.minutes === 60 ? "Every hour" : `Every ${s.minutes / 60} hours`) : `Every ${s.minutes} minutes`;
  return `${s.kind === "daily" ? "Daily" : "Weekdays"} at ${s.time}`;
}
