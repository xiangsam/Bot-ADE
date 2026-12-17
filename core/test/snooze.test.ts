import { test } from "node:test";
import assert from "node:assert/strict";
import { resumeDue, snoozeLeft } from "../src/agents.ts";

test("a snooze holds until its time, a later turn, or the agent needing you", () => {
  const now = 1_000_000;
  const z = { until: now + 3_600_000, turn: 4 };
  assert.equal(snoozeLeft(z, 4, "done", now), z.until);
  assert.equal(snoozeLeft(z, 4, "idle", now), z.until);
  assert.equal(snoozeLeft(z, 4, "working", now), z.until);
  assert.equal(snoozeLeft(z, 5, "done", now), undefined, "a new turn ended");
  assert.equal(snoozeLeft(z, 4, "blocked", now), undefined, "it needs you");
  assert.equal(snoozeLeft(z, 4, "error", now), undefined);
  assert.equal(snoozeLeft(z, 4, "done", z.until), undefined, "its time came");
  assert.equal(snoozeLeft(undefined, 4, "done", now), undefined);
  assert.equal(snoozeLeft(z, 9, "idle", now, true), z.until, "a shell's commands don't wake it");
});

test("a planned resume waits, sends, or is dropped once 12 hours past", () => {
  const now = 1_000_000_000;
  assert.equal(resumeDue(now + 1, now), "wait");
  assert.equal(resumeDue(now, now), "send");
  assert.equal(resumeDue(now - 11 * 3_600_000, now), "send");
  assert.equal(resumeDue(now - 13 * 3_600_000, now), "stale");
});
