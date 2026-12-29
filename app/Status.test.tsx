// How an agent stands (src/lib/status.ts): one rule, its order, and the notes and counts that follow it.
import { expect, test } from "nsh/test";
import type { Agent } from "./src/lib/core";
import { asksUser, isBusy, standingOf, statusOf, type Seen, type Standing } from "./src/lib/status";

const shell = { kind: "shell" as const, title: "npm run bench", n: 1 };
const limit = { question: "What do you want to do?", options: [{ label: "Stop and wait for limit to reset", keys: ["1"] }] };
const other = { question: "Run this?", options: [{ label: "Yes", keys: ["1"] }] };

test("each standing, and which holds when several could", () => {
  const cases: [Seen, Standing][] = [
    [{ state: "ended" }, "ended"],
    [{ state: "ended", asleep: true, unread: true, resumeAtMs: 1 }, "snoozed"],
    [{ state: "blocked", waitsFor: shell, unread: true }, "needs"],
    [{ state: "done", asks: "k", waitsFor: shell }, "needs"],
    [{ state: "working", asks: "k" }, "working"],
    [{ state: "error" }, "error"],
    // Shepherd continues it: nothing for the user to do, unless it asks something else.
    [{ state: "error", resumeAtMs: 1 }, "paused"],
    [{ state: "blocked", resumeAtMs: 1, prompt: limit }, "paused"],
    [{ state: "blocked", resumeAtMs: 1, prompt: other }, "needs"],
    [{ state: "blocked", prompt: limit }, "needs"],
    [{ state: "working", resumeAtMs: 1 }, "working"],
    [{ state: "starting" }, "starting"],
    [{ state: "done", queued: [{ key: "q", text: "go", images: [], ms: 1 }], waitsFor: shell }, "working"],
    [{ state: "done", queued: [] }, "idle"],
    [{ state: "done", waitsFor: shell, unread: true }, "waiting"],
    [{ state: "idle", waiting: true }, "waiting"],
    [{ state: "working", waitsFor: shell }, "working"],
    [{ state: "done", unread: true }, "new"],
    [{ state: "done" }, "idle"],
  ];
  for (const [a, s] of cases) expect([a, standingOf(a)]).toEqual([a, s]);
});

test("its words, its sign and whether it is busy", () => {
  const says = (a: Seen) => [statusOf(a).words, statusOf(a).vars?.n];
  expect(says({ state: "done", waitsFor: shell })).toEqual(["Waiting on a shell", undefined]);
  expect(says({ state: "done", waitsFor: { ...shell, n: 2 } })).toEqual(["Waiting on %{n} shells", 2]);
  expect(says({ state: "done", waitsFor: { ...shell, kind: "agent" } })).toEqual(["Waiting on a sub-agent", undefined]);
  expect(says({ state: "done", waitsFor: { ...shell, kind: "agent", n: 2 } })).toEqual(["Waiting on %{n} sub-agents", 2]);
  expect(says({ state: "done", waiting: true })).toEqual(["Waiting on its helpers", undefined]);
  // Told apart by more than colour: no two that show together share a sign and a colour, and waiting has its own.
  const all: Seen[] = [{ state: "blocked" }, { state: "error" }, { state: "working" }, { state: "done", waitsFor: shell }, { state: "error", resumeAtMs: 1 }, { state: "done", unread: true }];
  expect(all.map((a) => statusOf(a).mark)).toEqual(["dot", "dot", "spin", "ring", "pause", "dot"]);
  expect(all.map(isBusy)).toEqual([false, false, true, true, true, false]);
  expect(all.map(asksUser)).toEqual([true, true, false, false, false, false]);
});

test("one that waits isn't done: no note and no badge until what it started has ended, then one", async () => {
  const { attentionNotes, badgeCount, remember } = await import("./src/features/attention");
  const one = (x: object) => [{ id: "c", title: "Bench", provider: "codex", providerLabel: "Codex", project: "app", state: "working", unread: false, ...x } as unknown as Agent];
  const run = (first: object, ...steps: object[]) => {
    const prev = new Map();
    remember(prev, one(first));
    return steps.map((x) => {
      const kinds = attentionNotes(prev, one(x), () => false).map((n) => n.kind);
      remember(prev, one(x));
      return kinds.join();
    });
  };
  const waits = { state: "done", unread: true, waitsFor: shell };
  // Codex: its turn ended, its shell ended later, and no turn follows: told then, once.
  expect(run({}, waits, waits, { state: "done", unread: true }, { state: "done", unread: true })).toEqual(["", "", "done", ""]);
  // Claude Code goes on by itself: told at the end of that turn.
  expect(run({}, waits, { state: "working" }, { state: "done", unread: true })).toEqual(["", "", "done"]);
  // Seen first while it waits (the app was opened meanwhile): its end is still news.
  expect(run(waits, { state: "done", unread: true })).toEqual(["done"]);
  // It asks, or fails, while something runs.
  expect(run({}, waits, { state: "blocked", waitsFor: shell }, { state: "error" })).toEqual(["", "needs", "error"]);
  // Paused at its limit: Shepherd goes on with it.
  expect(run({}, { state: "error", resumeAtMs: 1 }, { state: "working" }, { state: "done" })).toEqual(["", "", "done"]);
  expect([badgeCount(one(waits)), badgeCount(one({ state: "done", unread: true }))]).toEqual([0, 1]);
});
