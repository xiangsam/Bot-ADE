import { expect, open, test } from "nsh/test";


test("an Agent row opens its sub-agent's chat in a sheet: header, rows, Show All, nested breadcrumbs, Escape", async () => {
  const app = await open("test/SubagentHarness.tsx", { platform: "macos", width: 1100, height: 760 });
  expect(app.texts()).toContain("Agent · Review the parser");
  expect(app.texts()).not.toContain("Look at the parser and report what breaks.");
  await app.press("Open Sub-agent Review the parser");
  await app.waitFor("Close");
  const t = app.texts();
  expect(t).toContain("Review the parser");
  expect(t).toContain("general-purpose · model-a · Running");
  expect(t).toContain("Look at the parser and report what breaks.");
  expect(t).toContain("From the parent agent");
  expect(t).toContain("Also check the lexer");
  expect(t).toContain("Show Earlier (12 more)");
  // Read-only: no composer in the sheet.
  expect(app.shows("Message Claude Code")).toBe(false);
  // Its rows open in place, and Show All asks the core with the sheet's key.
  await app.press("Read parse.ts, done");
  await app.press("Show All");
  expect(app.texts().some((x) => x.includes("line 300 of the parser"))).toBe(true);
  await app.press("Show Earlier (12 more)");
  expect(app.texts()).toContain("An earlier message");
  // A nested sub-agent goes on top, with breadcrumbs back.
  await app.press("Open Sub-agent Check the tests");
  await app.waitFor("Back to Review the parser");
  expect(app.texts()).toContain("Explore · model-a · Done · 12k tokens · 45s");
  expect(app.texts()).toContain("Tests pass.");
  await app.press("Back to Review the parser");
  expect(app.texts()).toContain("Also check the lexer");
  expect(app.texts()).toContain("closed: 1");
  // Escape closes it, and the core lets go of its chat.
  await app.keyboard.press("escape");
  await app.wait(400);
  expect(app.texts()).not.toContain("Also check the lexer");
  expect(app.texts()).toContain("closed: 2");
});

test("a workflow's agent opens too; not written yet, and a sub-agent that can't open", async () => {
  const app = await open("test/SubagentHarness.tsx", { platform: "macos", width: 1100, height: 760 });
  await app.press("Workflow review-changes, 0 of 1 agent done");
  await app.press("Open Sub-agent research:parser");
  await app.waitFor("Close");
  expect(app.texts()).toContain("Not written yet");
  expect(app.texts()).toContain("review-changes · Research · Running");
  await app.press("Close");
  await app.wait(400);
  expect(app.texts()).not.toContain("Not written yet");
  await app.press("Open Sub-agent Gone");
  await app.wait(300);
  expect(app.shows("Close")).toBe(false);
});

test("screenshots: the sheet, light and dark, and a nested one", async () => {
  for (const scheme of ["light", "dark"] as const) {
    const app = await open("test/SubagentHarness.tsx", { platform: "macos", width: 1100, height: 760, colorScheme: scheme });
    await app.press("Open Sub-agent Review the parser");
    await app.waitFor("Close");
    await app.press("Open Sub-agent Check the tests");
    await app.waitFor("Back to Review the parser");
  }
});
