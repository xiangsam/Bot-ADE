import { expect, open, test } from "nsh/test";

test("the toolbar Background menu lists sub-agents and shells; a sub-agent opens, a shell shows in the chat", async () => {
  const app = await open("test/TasksHarness.tsx", { platform: "macos", width: 720, height: 520 });
  expect(app.texts()).not.toContain("Run the dev server");
  await app.press("Background, 1 sub-agent · 1 shell running");
  expect(app.texts()).toContain("Sub-agents");
  expect(app.texts()).toContain("Background shells");
  expect(app.texts()).toContain("Explorer");
  await app.press("Review the parser");
  const calls = app.texts().find((t) => t.startsWith("calls:"))!;
  expect(calls).toContain("chat.subagent claude:a1");
  await app.press("Step finish");
  await app.press("Background, Finished, some stopped");
  expect(app.texts()).toContain("Stopped");
  await app.press("Step next");
  expect(app.count("Background, Finished, some stopped")).toBe(0);
});

test("Codex with shells running offers Stop Background Terminals, which sends its /stop", async () => {
  const app = await open("test/TasksHarness.tsx", { platform: "macos", width: 720, height: 520 });
  // Claude Code has no such command.
  await app.press("Background, 1 sub-agent · 1 shell running");
  expect(app.texts()).not.toContain("Stop Background Terminals");
  await app.keyboard.press("escape");
  await app.press("Step codex");
  await app.press("Background, 1 sub-agent · 1 shell running");
  await app.press("Stop Background Terminals");
  expect(app.texts().find((t) => t.startsWith("calls:"))).toContain("agents.stopShells c1");
  // None running: nothing to stop.
  await app.press("Step finish");
  await app.press("Background, Finished, some stopped");
  expect(app.texts()).not.toContain("Stop Background Terminals");
});

test("a shell picked from the menu in Terminal view brings the chat back, where its row is", async () => {
  const app = await open("test/TasksHarness.tsx", { platform: "macos", width: 720, height: 520 });
  await app.press("Step terminal");
  expect(app.texts()).toContain("view: terminal");
  await app.press("Background, 1 sub-agent · 1 shell running");
  await app.press("Run the dev server");
  await app.wait(200);
  expect(app.texts()).toContain("view: chat");
});

test("screenshots: the menu open, light and dark", async () => {
  for (const scheme of ["light", "dark"] as const) {
    const app = await open("test/TasksHarness.tsx", { platform: "macos", width: 720, height: 520, colorScheme: scheme });
    await app.press("Background, 1 sub-agent · 1 shell running");
  }
});
