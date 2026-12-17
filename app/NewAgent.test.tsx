import { expect, open, test } from "nsh/test";

test("⇧-click picks several harnesses; Start names how many; a plain click goes back to one", async () => {
  const app = await open("test/NewAgentHarness.tsx", { platform: "macos", width: 720, height: 760 });
  expect(app.texts()).toContain("⇧-click to start several side by side.");
  await app.keyboard.down("shift");
  await app.press("Codex");
  await app.press("Pi");
  await app.keyboard.up("shift");
  expect(app.texts()).toContain("3 agents get the same first message, each in its own worktree with its default model.");
  expect(app.texts()).toContain("Start 3 Agents");
  // Model fields are each CLI's own default when several start.
  expect(app.texts()).not.toContain("Model");
  // A plain click goes back to one.
  await app.press("Codex");
  expect(app.texts()).toContain("Start");
  expect(app.texts()).not.toContain("Start 3 Agents");
});
