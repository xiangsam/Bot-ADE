import { test } from "node:test";
import assert from "node:assert/strict";
import { resumeDue } from "../src/agents.ts";

test("a planned resume waits, sends, or is dropped once 12 hours past", () => {
  const now = 1_000_000_000;
  assert.equal(resumeDue(now + 1, now), "wait");
  assert.equal(resumeDue(now, now), "send");
  assert.equal(resumeDue(now - 11 * 3_600_000, now), "send");
  assert.equal(resumeDue(now - 13 * 3_600_000, now), "stale");
});
