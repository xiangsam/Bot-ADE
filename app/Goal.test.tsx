import { expect, open, test } from "nsh/test";

const line = (texts: string[], start: string) => texts.find((t) => t.startsWith(start)) ?? "";

test("a goal is set from the composer's target button", async () => {
  const app = await open("test/GoalHarness.tsx", { platform: "macos", width: 720, height: 420 });
  await app.press("Add a Goal");
  expect(app.texts()).toContain("Set Goal");
  // Nothing typed: nothing to set.
  await expect(app.press("Set Goal")).rejects.toMatchObject({ code: "ERR_NSH_TEST_DISABLED" });
  await app.type("label:Goal", "  All   tests pass ");
  await app.press("Set Goal");
  expect(line(app.texts(), "calls:")).toBe('calls: agents.goal {"id":"c1","action":"set","text":"All tests pass"}');
  // The goal is now a banner with its status; Claude Code's has no pause.
  expect(app.texts()).toContain("Goal · Active");
  expect(app.texts()).toContain("All tests pass");
  expect(app.texts()).not.toContain("Pause");
  await app.press("Clear");
  expect(line(app.texts(), "calls:")).toContain('agents.goal {"id":"c1","action":"clear"}');
  expect(app.texts()).not.toContain("Goal · Active");
});

test("a paused Codex goal offers Resume; an achieved one only closes", async () => {
  const app = await open("test/GoalHarness.tsx", { platform: "macos", width: 720, height: 420 });
  await app.press("Show x1");
  expect(app.texts()).toContain("Goal · Paused");
  await app.press("Resume");
  expect(line(app.texts(), "calls:")).toBe('calls: agents.goal {"id":"x1","action":"resume"}');
  expect(app.texts()).toContain("Goal · Active");
  expect(app.texts()).toContain("Pause");
  await app.press("Show c2");
  expect(app.texts()).toContain("Goal · Achieved");
  expect(app.texts()).not.toContain("Clear");
  expect(app.texts()).not.toContain("Edit");
  await app.press("Close");
  expect(app.texts()).not.toContain("Goal · Achieved");
});

test("the effort menus: titled, Fast Mode only for an Opus model; Codex's access levels and Plan Mode", async () => {
  const app = await open("test/GoalHarness.tsx", { platform: "macos", width: 720, height: 420 });
  expect(line(app.texts(), "claude effort:")).toBe(
    "claude effort: Reasoning effort (off) | Low | Medium | ✓High | Extra High | Max | — | Also used for new sessions. (off)",
  );
  expect(line(app.texts(), "codex effort:")).toBe(
    "codex effort: Reasoning effort (off) | ✓Persistent (off) | ✓Fast mode (off) | — | Change in Terminal…",
  );
  expect(line(app.texts(), "codex mode:")).toBe(
    "codex mode: Access (off) | ✓Default access | Read Only | Ask for approval | Approve for me | Full Access | — | ✓Plan Mode | — | Change in Terminal…",
  );
  // Snoozed: nothing reaches its CLI until a message wakes it.
  expect(line(app.texts(), "snoozed effort:")).toBe(
    "snoozed effort: Reasoning effort (off) | Low (off) | Medium (off) | ✓High (off) | Extra High (off) | Max (off) | — | Also used for new sessions. (off)",
  );
  // A model just picked counts before its first reply names it.
  expect(line(app.texts(), "opus pick effort:")).toContain("Fast Mode…");
});
