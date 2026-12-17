import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanSchedule, isDue, nextRun, scheduleText, type Routine } from "../src/routines.ts";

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
