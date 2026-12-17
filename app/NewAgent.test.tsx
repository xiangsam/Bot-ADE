import { expect, open, test } from "nsh/test";

test("⇧-click picks several harnesses; Start names how many; a plain click goes back to one", async () => {
  const app = await open("test/NewAgentHarness.tsx", { platform: "macos", width: 720, height: 760 });
  expect(app.texts()).toContain("⇧-click (or ⇧Space) another to run the same message in several, side by side.");
  await app.keyboard.down("shift");
  await app.press("Codex");
  await app.press("Pi");
  await app.keyboard.up("shift");
  expect(app.texts()).toContain("3 agents get the same first message, each in its own worktree with its default model (Settings ▸ Agents).");
  expect(app.texts()).toContain("Start 3 Agents");
  expect(app.texts()).toContain("First message");
  // They all get one message: Start waits for it.
  await expect(app.press("Start 3 Agents")).rejects.toMatchObject({ code: "ERR_NSH_TEST_DISABLED" });
  await app.type("First message", "Fix the login");
  await app.press("Start 3 Agents");
  // Without a folder (no core here), it says what's missing and starts nothing.
  expect(app.texts()).toContain("Choose a project folder.");
  // Model fields are each CLI's own default when several start.
  expect(app.texts()).not.toContain("Model");
  // A plain click goes back to one.
  await app.press("Codex");
  expect(app.texts()).toContain("Start");
  expect(app.texts()).not.toContain("Start 3 Agents");
});

test("a branch preview is cut on a whole word, as the core names it", async () => {
  const { branchPreview } = await import("./src/features/NewAgent");
  expect(branchPreview("Fix the login bug — just reply OK, change nothing")).toBe("ade/fix-the-login-bug-just-reply-ok-change");
  expect(branchPreview("")).toBe("ade/work");
});

test("No Project starts in a scratch folder; several agents still need a repository", async () => {
  const app = await open("test/NewAgentHarness.tsx", { platform: "macos", width: 720, height: 760 });
  await app.press("No project");
  expect(app.texts()).toContain("No Project");
  expect(app.texts()).toContain("A new empty folder in ~/.ade/scratch. Turn it into a project later from the agent's menu.");
  // No repository, so no worktree choice.
  expect(app.texts()).not.toContain("New Worktree");
  await app.keyboard.down("shift");
  await app.press("Codex");
  await app.keyboard.up("shift");
  await app.type("First message", "Try a thing");
  await app.press("Start 2 Agents");
  expect(app.texts()).toContain("Several agents need a git repository, so each can have its own worktree.");
  expect(app.texts()).not.toContain("Choose a project folder.");
});

test("a pull request typed as the branch: its number or link", async () => {
  const { prNumber } = await import("./src/features/NewAgent");
  expect(prNumber("#12")).toBe(12);
  expect(prNumber("https://github.com/o/r/pull/9/files")).toBe(9);
  expect(prNumber("fix-12")).toBe(null);
  expect(prNumber("#")).toBe(null);
});

test("Effort beside the model; Pi's seven thinking levels are a pop-up; Codex's fast tier where its model has it", async () => {
  const app = await open("test/NewAgentModesHarness.tsx", { platform: "macos", width: 720, height: 760 });
  expect(app.texts()).toContain("Effort");
  // Claude Code's four permission modes and Default stay a segmented control.
  expect(app.texts()).toContain("AcceptEdits");
  expect(app.texts()).not.toContain("Fast");
  await app.press("Pi");
  expect(app.texts()).toContain("Thinking");
  expect(app.texts()).not.toContain("Minimal");
  expect(app.texts()).not.toContain("Effort");
  await app.press("Thinking: Default. Change");
  await app.press("Codex");
  expect(app.texts()).toContain("Effort");
  expect(app.texts()).toContain("Fast");
});
