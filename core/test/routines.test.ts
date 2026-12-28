import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanSchedule, isDue, isQuietReply, nextRun, RETRY_MS, routineNote, routineOf, scheduleOf, scheduleText, stamp, type Routine } from "../src/routines.ts";

const at = (s: string) => new Date(s).getTime();

test("schedules are cleaned: valid times and minute ranges only", () => {
  assert.deepEqual(cleanSchedule({ kind: "daily", time: "9:05" }), { kind: "daily", time: "09:05" });
  assert.equal(cleanSchedule({ kind: "daily", time: "25:00" }), null);
  assert.deepEqual(cleanSchedule({ kind: "every", minutes: "30" }), { kind: "every", minutes: 30 });
  assert.equal(cleanSchedule({ kind: "every", minutes: 1 }), null);
  assert.equal(cleanSchedule({ kind: "cron" }), null);
});

test("next run: later today, else tomorrow; weekdays skip the weekend", () => {
  const fri = at("2026-12-18T10:00:00"); // a Friday
  assert.equal(nextRun({ kind: "daily", time: "09:00" }, fri), at("2026-12-19T09:00:00"));
  assert.equal(nextRun({ kind: "daily", time: "18:30" }, fri), at("2026-12-18T18:30:00"));
  assert.equal(nextRun({ kind: "weekdays", time: "09:00" }, fri), at("2026-12-21T09:00:00"));
  assert.equal(nextRun({ kind: "every", minutes: 30 }, fri, fri - 10 * 60_000), fri + 20 * 60_000);
});

test("due: once at its time, a missed daily run the same day only", () => {
  const r: Routine = { id: "r", title: "t", prompt: "p", schedule: { kind: "daily", time: "09:00" }, enabled: true, createdAt: at("2026-12-17T08:00:00") };
  assert.equal(isDue(r, at("2026-12-17T08:59:30"), at("2026-12-17T08:59:00")), false);
  assert.equal(isDue(r, at("2026-12-17T09:00:10"), at("2026-12-17T08:59:40")), true);
  // Ran at 09:00: not again that day.
  assert.equal(isDue({ ...r, last: { at: at("2026-12-17T09:00:10"), ok: true } }, at("2026-12-17T15:00:00"), at("2026-12-17T14:59:30")), false);
  // ADE was closed at 09:00 and opens at 11:00 the same day: runs once.
  assert.equal(isDue(r, at("2026-12-17T11:00:00"), at("2026-12-17T08:30:00")), true);
  // Opens the next day after missing it: not yesterday's run.
  assert.equal(isDue(r, at("2026-12-18T08:00:00"), at("2026-12-17T08:30:00")), false);
  assert.equal(isDue({ ...r, enabled: false }, at("2026-12-17T09:00:10"), at("2026-12-17T08:59:40")), false);
});

test("schedule text", () => {
  assert.equal(scheduleText({ kind: "daily", time: "09:00" }), "Daily at 09:00");
  assert.equal(scheduleText({ kind: "every", minutes: 120 }), "Every 2 hours");
  assert.equal(scheduleText({ kind: "every", minutes: 45 }), "Every 45 minutes");
});

test("due after days closed: today's missed run happens once, whatever the gap", () => {
  const daily: Routine = { id: "r", title: "t", prompt: "p", schedule: { kind: "daily", time: "09:00" }, enabled: true, createdAt: at("2026-12-01T08:00:00") };
  const wed10 = at("2026-12-16T10:00:00"); // a Wednesday
  assert.equal(isDue(daily, wed10, at("2026-12-15T20:00:00")), true);
  assert.equal(isDue(daily, wed10, at("2026-12-14T20:00:00")), true);
  assert.equal(isDue(daily, wed10, at("2026-12-09T20:00:00")), true);
  // Before today's time: nothing (yesterday's is never run late).
  assert.equal(isDue(daily, at("2026-12-16T08:00:00"), at("2026-12-14T20:00:00")), false);
  const wk: Routine = { ...daily, schedule: { kind: "weekdays", time: "09:00" } };
  const mon10 = at("2026-12-21T10:00:00");
  assert.equal(isDue(wk, mon10, at("2026-12-17T20:00:00")), true); // Thursday → Monday
  assert.equal(isDue(wk, mon10, at("2026-12-18T20:00:00")), true); // Friday → Monday
  assert.equal(isDue(wk, at("2026-12-19T10:00:00"), at("2026-12-17T20:00:00")), false); // a Saturday
  // Already ran today.
  assert.equal(isDue({ ...daily, last: { at: at("2026-12-16T09:00:20"), ok: true } }, wed10, at("2026-12-14T20:00:00")), false);
});

test("once: due from its time until it has gone, however late; a failed send is tried again, not every tick", () => {
  const due = at("2026-12-17T09:00:00");
  const r: Routine = { id: "1a2b3c4d-x", title: "Bank", prompt: "Say it", schedule: { kind: "once", at: due }, enabled: true, createdAt: due - 1e6 };
  assert.equal(isDue(r, due - 1, 0), false);
  assert.equal(isDue(r, due, due - 30_000), true);
  assert.equal(isDue(r, at("2026-12-20T12:00:00"), at("2026-12-20T11:59:30")), true);
  assert.equal(isDue({ ...r, last: { at: due, ok: true } }, due + 1e7, 0), false);
  assert.equal(isDue({ ...r, last: { at: due, ok: false } }, due + 30_000, 0), false);
  assert.equal(isDue({ ...r, last: { at: due, ok: false } }, due + RETRY_MS, 0), true);
  // What the bot gets, and how it is known again; one that is late says so.
  assert.equal(routineNote(r, due), "[ADE] Reminder “Bank” (1a2b3c4d, due Thu 2026-12-17 09:00): Say it");
  assert.match(routineNote(r, due - 1), /tried early by the user/);
  assert.equal(routineOf(routineNote({ ...r, title: "a” (deadbeef): x" }, due))!.short, "1a2b3c4d");
  assert.equal(isDue({ ...r, queued: true }, due, 0), false);
  assert.deepEqual(routineOf(routineNote(r, due + 86_400_000)), { title: "Bank", short: "1a2b3c4d", once: true });
  assert.equal(routineOf("Routine “x”: y"), undefined);
});

test("weekly: the next and the missed run fall on its days", () => {
  const s = cleanSchedule({ kind: "weekly", days: [4, "1", 1, 9], time: "9:00" })!;
  assert.deepEqual(s, { kind: "weekly", days: [1, 4], time: "09:00" });
  assert.equal(cleanSchedule({ kind: "weekly", days: [], time: "09:00" }), null);
  assert.equal(nextRun(s, at("2026-12-17T10:00:00")), at("2026-12-21T09:00:00")); // Thursday after 9 → Monday
  const r: Routine = { id: "r", title: "t", prompt: "p", schedule: s, enabled: true, createdAt: at("2026-12-01T00:00:00") };
  assert.equal(isDue(r, at("2026-12-17T09:00:10"), at("2026-12-17T08:59:40")), true);
  assert.equal(isDue(r, at("2026-12-18T09:00:10"), at("2026-12-18T08:59:40")), false);
  assert.equal(scheduleText(s), "Mon, Thu at 09:00");
});

test("the times `ade routine` takes, and what it says to the rest", () => {
  const now = at("2026-12-17T10:00:00");
  const once = (f: object) => stamp((scheduleOf(f as any, now) as any).at);
  assert.equal(once({ at: "2026-12-31 09:00" }), "Thu 2026-12-31 09:00");
  assert.equal(once({ at: "09:00" }), "Fri 2026-12-18 09:00");
  assert.equal(once({ at: "10:30" }), "Thu 2026-12-17 10:30");
  assert.equal(once({ in: "1h30m" }), "Thu 2026-12-17 11:30");
  assert.equal(once({ in: "3d" }), "Sun 2026-12-20 10:00");
  assert.deepEqual(scheduleOf({ every: "2h" }), { kind: "every", minutes: 120 });
  assert.deepEqual(scheduleOf({ weekly: "mon, Thursday 9:00" }), { kind: "weekly", days: [1, 4], time: "09:00" });
  for (const [say, days] of [["mon-wed 09:00", [1, 2, 3]], ["fri-mon 09:00", [0, 1, 5, 6]], ["mon/thurs 09:00", [1, 4]], ["Tuesdays and Sunday at 09:00", [0, 2]]] as const) assert.deepEqual(scheduleOf({ weekly: say }), { kind: "weekly", days, time: "09:00" }, say);
  assert.deepEqual(scheduleOf({ weekly: "mon-fri 09:00" }), { kind: "weekdays", time: "09:00" });
  assert.deepEqual(scheduleOf({ weekly: "mon-sun 09:00" }), { kind: "daily", time: "09:00" });
  for (const bad of ["mon-funday 09:00", "monkey 09:00", "mo 09:00", "mon-wed-fri 09:00"]) assert.throws(() => scheduleOf({ weekly: bad }), /days and a time/, bad);
  assert.deepEqual(scheduleOf({ weekdays: "18:30" }), { kind: "weekdays", time: "18:30" });
  assert.equal(scheduleOf({ title: "x" }), undefined);
  for (const [f, say] of [[{ at: "2026-12-17 09:00" }, /has passed: it is Thu 2026-12-17 10:00 now/], [{ at: "2027-02-30 09:00" }, /There is no/], [{ at: "soon" }, /local time/], [{ in: "0m" }, /length/], [{ every: "1m" }, /5 minutes/], [{ every: true }, /length/], [{ weekly: "someday 09:00" }, /days and a time/], [{ daily: "25:00" }, /a time like/], [{ in: "5m", daily: "09:00" }, /one time only/]] as const)
    assert.throws(() => scheduleOf(f as any, now), say);
});

test("only a reply that is nothing else is quiet", () => {
  for (const t of ["(nothing to report)", "Nothing to report.", "`(nothing to report)`", "（nothing to report）"]) assert.ok(isQuietReply(t), t);
  for (const t of ["", undefined, "Nothing to report, but the build is slow.", "The build failed. (nothing to report)"]) assert.ok(!isQuietReply(t), String(t));
});

test("a daily run that couldn't be sent is tried again that day, and not the next", () => {
  const r: Routine = { id: "r", title: "t", prompt: "p", schedule: { kind: "daily", time: "09:00" }, enabled: true, createdAt: at("2026-12-01T00:00:00"), last: { at: at("2026-12-17T09:00:10"), ok: false } };
  assert.equal(isDue(r, at("2026-12-17T09:01:00"), at("2026-12-17T09:00:40")), false);
  assert.equal(isDue(r, at("2026-12-17T09:05:20"), at("2026-12-17T09:04:50")), true);
  assert.equal(isDue(r, at("2026-12-18T08:00:00"), at("2026-12-17T10:00:00")), false);
});
