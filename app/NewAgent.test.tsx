import { expect, open, test } from "nsh/test";

test("⇧-click picks several harnesses; Start names how many; a plain click goes back to one", async () => {
  const app = await open("test/NewAgentHarness.tsx", { platform: "macos", width: 720, height: 760 });
  expect(app.texts()).toContain("⇧-click another to run the same message in several, side by side.");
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
