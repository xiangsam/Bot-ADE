// What a Claude Code session has scheduled for itself: its next wakeup (ScheduleWakeup, as /loop uses it)
// and its cron jobs. They run in the CLI's process (its jobs are back once it is resumed), so an agent with
// one coming isn't snoozed though it rests. Read from the transcript alone.

/** ScheduleWakeup waits a minute to an hour, whatever it is given. */
const WAIT_MIN_MS = 60_000;
const WAIT_MAX_MS = 3_600_000;
/** A wakeup this late isn't coming any more (an Escape cancels one without a word). */
const LATE_MS = 10 * 60_000;
/** Claude Code ends a repeating job after some days, which it says (a week, when it doesn't); a single one is gone once it ran (a day, when its time can't be read). */
const REPEATING_MS = 7 * 86_400_000;
const ONCE_MS = 24 * 3_600_000;

/** `until`: when it is over, unless it is deleted before. */
type Job = { until: number };
const job = (at: number, repeats: boolean, cron: unknown, lasts = REPEATING_MS): Job => {
  const due = repeats ? undefined : nextRun(cron, at);
  return { until: repeats ? at + lasts : due ? due + LATE_MS : at + ONCE_MS };
};

/** The minutes, hours, … a cron field stands for ("*", "5", "1-5", "*" with a step, lists of these). */
function field(f: string, min: number, max: number): Set<number> | undefined {
  const out = new Set<number>();
  for (const part of f.split(",")) {
    const m = /^(?:\*|(\d+)(?:-(\d+))?)(?:\/(\d+))?$/.exec(part);
    const step = Number(m?.[3] ?? 1);
    if (!m || !step) return undefined;
    const from = m[1] === undefined ? min : Number(m[1]);
    const to = m[2] !== undefined ? Number(m[2]) : m[1] === undefined || m[3] ? max : from;
    for (let n = from; n <= Math.min(to, max); n += step) out.add(n);
  }
  return out;
}

/** The first time after `from` that a five-field cron expression names, on this machine's clock (as
 * Claude Code reads it), within a year. */
export function nextRun(cron: unknown, from: number): number | undefined {
  const f = typeof cron === "string" ? cron.trim().split(/\s+/) : [];
  if (f.length !== 5) return undefined;
  const [min, hour, dom, mon, dow] = [field(f[0]!, 0, 59), field(f[1]!, 0, 23), field(f[2]!, 1, 31), field(f[3]!, 1, 12), field(f[4]!, 0, 7)];
  if (!min || !hour || !dom || !mon || !dow) return undefined;
  if (dow.has(7)) dow.add(0);
  const start = new Date(from);
  for (let n = 0; n <= 366; n++) {
    const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + n);
    // Cron's own rule: with both a day of the month and a weekday, either will do.
    const [md, wd] = [dom.has(d.getDate()), dow.has(d.getDay())];
    if (!mon.has(d.getMonth() + 1) || !(f[2] !== "*" && f[4] !== "*" ? md || wd : md && wd)) continue;
    for (const h of [...hour].sort((a, b) => a - b))
      for (const m of [...min].sort((a, b) => a - b)) {
        const t = new Date(d.getFullYear(), d.getMonth(), d.getDate(), h, m).getTime();
        if (t > from) return t;
      }
  }
  return undefined;
}
const ms = (v: unknown): number | undefined => {
  const t = typeof v === "number" ? v : typeof v === "string" ? (/^\d+$/.test(v) ? Number(v) : Date.parse(v)) : NaN;
  return Number.isFinite(t) && t > 0 ? t : undefined;
};

export class Scheduled {
  private wakeup?: { call?: string; at: number; due: number };
  private jobs = new Map<string, Job>();
  private asked = new Map<string, { name: string; at: number; job?: string; cron?: unknown }>();

  /** A tool call of the session's own. */
  call(id: string, name: string, input: any, ts: string | undefined) {
    const at = ms(ts);
    if (at === undefined) return;
    if (name === "ScheduleWakeup") {
      if (input?.stop === true) return void (this.wakeup = undefined);
      const wait = Number(input?.delaySeconds) * 1000;
      this.wakeup = { call: id, at, due: at + Math.min(WAIT_MAX_MS, Math.max(WAIT_MIN_MS, Number.isFinite(wait) ? wait : 0)) };
      this.asked.set(id, { name, at });
    } else if (name === "CronCreate") this.asked.set(id, { name, at, cron: input?.cron });
    else if (name === "CronDelete" && typeof input?.id === "string") this.asked.set(id, { name, at, job: input.id });
  }

  /** Its result. */
  result(id: string, failed: boolean, text: string) {
    const c = this.asked.get(id);
    if (!c) return;
    this.asked.delete(id);
    if (c.name === "ScheduleWakeup") {
      if (failed && this.wakeup?.call === id) this.wakeup = undefined;
    } else if (failed) return;
    else if (c.name === "CronDelete") this.jobs.delete(c.job!);
    else {
      const m = /Scheduled (recurring job|one-shot task) ([^\s(]+)/.exec(text);
      const days = Number(/expires after (\d+) days?/i.exec(text)?.[1]);
      if (m) this.jobs.set(m[2]!.replace(/\.$/, ""), job(c.at, m[1] === "recurring job", c.cron, days ? days * 86_400_000 : undefined));
    }
  }

  /** Claude Code's own list of what it has armed (`session_cron_carry`): it takes the place of the rest. */
  carried(a: any, ts: string | undefined) {
    const at = ms(ts) ?? Date.now();
    this.jobs = new Map((Array.isArray(a?.tasks) ? a.tasks : []).filter((t: any) => typeof t?.id === "string").map((t: any) => [t.id, t.recurring === true ? job(ms(t.createdAt) ?? at, true, t.cron, ms(t.maxAgeMs)) : job(at, false, t.cron)]));
    const due = ms(a?.wakeup?.scheduledFor);
    this.wakeup = due ? { at, due } : undefined;
  }

  /** Something is still coming, for a CLI that runs since `since`: a wakeup of the one before it is gone. */
  pending(now: number, since = 0): boolean {
    if (this.wakeup && this.wakeup.at >= since && now < this.wakeup.due + LATE_MS) return true;
    return [...this.jobs.values()].some((j) => now < j.until);
  }
}
