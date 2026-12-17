import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanupReason, cleanupText, MERGED_IDLE_MS, type CleanupFacts } from "../src/cleanup.ts";

const now = Date.UTC(2026, 11, 17);
const day = 86_400_000;
const base: CleanupFacts = {
  sessions: [],
  lastUsedMs: now - 30 * day,
  exists: true,
  dirty: 0,
  ignored: 0,
  detached: false,
  head: "abc",
  upstream: { ahead: 0, behind: 0 },
  aheadOfBase: 2,
  mergedLocally: false,
  pr: { state: "MERGED", headOid: "abc" },
};
const f = (o: Partial<CleanupFacts>): CleanupFacts => ({ ...base, ...o });

test("off unless turned on", () => {
  assert.equal(cleanupReason(base, undefined, now), null);
  assert.equal(cleanupReason(base, {}, now), null);
  assert.equal(cleanupReason(base, { merged: false, unusedDays: 0 }, now), null);
});

test("merged: only when the merged head is what it has, clean and in step", () => {
  const p = { merged: true };
  assert.equal(cleanupReason(base, p, now), "merged");
  assert.equal(cleanupReason(f({ upstream: undefined }), p, now), "merged", "its remote branch deleted on merge");
  assert.equal(cleanupReason(f({ pr: { state: "OPEN", headOid: "abc" } }), p, now), null);
  assert.equal(cleanupReason(f({ pr: { state: "MERGED", headOid: "def" } }), p, now), null, "commits after the merged head");
  assert.equal(cleanupReason(f({ dirty: 1 }), p, now), null);
  assert.equal(cleanupReason(f({ ignored: 1 }), p, now), null, "a local .env of its own");
  assert.equal(cleanupReason(f({ unremovable: true }), p, now), null, "submodules or locked");
  assert.equal(cleanupReason(f({ upstream: { ahead: 1, behind: 0 } }), p, now), null);
  assert.equal(cleanupReason(f({ upstream: { ahead: 0, behind: 2 } }), p, now), null);
  assert.equal(cleanupReason(f({ detached: true }), p, now), null);
  assert.equal(cleanupReason(f({ exists: false }), p, now), null);
  assert.equal(cleanupReason(f({ pr: null }), p, now), null);
});

test("merged: resting agents are archived with it; one at work keeps it", () => {
  const p = { merged: true };
  assert.equal(cleanupReason(f({ sessions: [{ state: "idle", activityMs: now - MERGED_IDLE_MS }] }), p, now), "merged");
  assert.equal(cleanupReason(f({ sessions: [{ state: "idle", activityMs: now - 60_000 }] }), p, now), null, "used a minute ago");
  for (const state of ["working", "starting", "blocked"]) assert.equal(cleanupReason(f({ sessions: [{ state, activityMs: now - day }] }), p, now), null, state);
  assert.equal(cleanupReason(f({ sessions: [{ state: "ended", activityMs: now - 1000 }] }), p, now), "merged");
});

test("unused: after N days with no agent in it, unless it has local work", () => {
  const p = { unusedDays: 7 };
  const old = f({ pr: null });
  assert.equal(cleanupReason(old, p, now), "unused");
  assert.equal(cleanupReason(f({ pr: null, lastUsedMs: now - 6 * day }), p, now), null);
  assert.equal(cleanupReason(f({ pr: null, sessions: [{ state: "idle", activityMs: now - 30 * day }] }), p, now), null, "an agent still in it");
  assert.equal(cleanupReason(f({ pr: null, sessions: [{ state: "ended", activityMs: now - 30 * day }] }), p, now), "unused");
  assert.equal(cleanupReason(f({ pr: null, dirty: 3 }), p, now), null);
  assert.equal(cleanupReason(f({ pr: null, upstream: { ahead: 1, behind: 0 } }), p, now), null, "unpushed commits");
  assert.equal(cleanupReason(f({ pr: null, upstream: undefined, aheadOfBase: 2 }), p, now), null, "never pushed, not merged");
  assert.equal(cleanupReason(f({ pr: null, upstream: undefined, aheadOfBase: 2, mergedLocally: true }), p, now), "unused");
  assert.equal(cleanupReason(f({ pr: null, upstream: undefined, aheadOfBase: 0 }), p, now), "unused", "no commits of its own");
});

test("one toast for a sweep", () => {
  assert.equal(cleanupText([{ branch: "ade/x", reason: "merged" }]), "Removed “ade/x”: its pull request was merged.");
  assert.equal(cleanupText([{ branch: "ade/y", reason: "unused", days: 7 }]), "Removed “ade/y”: unused for 7 days.");
  assert.equal(cleanupText([{ branch: "ade/x", reason: "merged" }, { branch: "ade/y", reason: "unused", days: 7 }]), "Removed 2 worktrees: ade/x, ade/y.");
  assert.equal(cleanupText([{ branch: "ade/x", reason: "merged", archived: ["Fix login"] }]), "Removed “ade/x”: its pull request was merged. Archived “Fix login”.");
});
