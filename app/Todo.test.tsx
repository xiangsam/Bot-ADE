import { expect, open, test } from "nsh/test";


test("to-do rows: a whole list shows under its row; one item's change shows its list once opened", async () => {
  const app = await open("test/TodoHarness.tsx", { platform: "macos", width: 720, height: 760 });
  const t = app.texts();
  expect(t).toContain("To-dos · 1/3");
  // TodoWrite's list, with what it does now in place of the in-progress item's text.
  expect(t).toContain("Writing the summary");
  expect(t).toContain("check spelling");
  // Codex's explanation above its plan.
  expect(t).toContain("Notes first, then the summary");
  expect(t).toContain("read the notes");
  // The Task change: its line only, and no output text even when opened.
  expect(t).toContain("Completed “read notes” · 1/3");
  await app.press("Completed “read notes” · 1/3, done");
  expect(app.texts()).not.toContain("Updated task #1 status");
});

test("the to-do strip: pinned while the turn runs, kept when all are done, gone after the next message", async () => {
  const app = await open("test/TodoHarness.tsx", { platform: "macos", width: 720, height: 760 });
  expect(app.texts()).toContain("1/8");
  expect(app.texts()).not.toContain("tell the team");
  await app.press("To-dos, 1/8 done, Writing the summary");
  expect(app.texts()).toContain("tell the team");
  expect(app.texts()).toContain("Show in Chat");
  await app.press("Step finish");
  expect(app.texts()).toContain("All done");
  expect(app.texts()).toContain("8/8");
  await app.press("Step next");
  expect(app.texts()).not.toContain("All done");
  expect(app.texts()).not.toContain("8/8");
  // An older list with work left: hidden while idle, back once a turn runs.
  await app.press("Step old");
  expect(app.texts()).not.toContain("1/3");
  await app.press("Step work");
  expect(app.texts()).toContain("1/3");
});

test("screenshots: the rows and the strip, closed and open, light and dark", async () => {
  for (const scheme of ["light", "dark"] as const) {
    const app = await open("test/TodoHarness.tsx", { platform: "macos", width: 720, height: 760, colorScheme: scheme });
    await app.press("To-dos, 1/8 done, Writing the summary");
    await app.press("Completed “read notes” · 1/3, done");
  }
});
