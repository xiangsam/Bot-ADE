import { expect, open, test } from "nsh/test";

test("the Background menu lists sub-agents and shells; a sub-agent opens, a shell shows in the chat", async () => {
  const app = await open("test/TasksHarness.tsx", { platform: "macos", width: 720, height: 520 });
  // A mark in the footer, not a list over the composer.
  expect(app.texts()).toContain("2 running");
  expect(app.texts()).not.toContain("Run the dev server");
  await app.press("Background, 1 sub-agent · 1 shell running");
  expect(app.texts()).toContain("Sub-agents");
  expect(app.texts()).toContain("Background shells");
  expect(app.texts()).toContain("Explorer");
  await app.press("Review the parser");
  const calls = app.texts().find((t) => t.startsWith("calls:"))!;
  expect(calls).toContain("chat.subagent claude:a1");
  await app.press("Step finish");
  expect(app.texts()).toContain("Done");
  await app.press("Step next");
  expect(app.texts()).not.toContain("Done");
});

test("screenshots: the menu open, light and dark", async () => {
  for (const scheme of ["light", "dark"] as const) {
    const app = await open("test/TasksHarness.tsx", { platform: "macos", width: 720, height: 520, colorScheme: scheme });
    await app.press("Background, 1 sub-agent · 1 shell running");
  }
});
