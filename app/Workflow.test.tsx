import { expect, open, test } from "nsh/test";


test("a running workflow: one line with its progress; opened, its phases and agents", async () => {
  const app = await open("test/WorkflowHarness.tsx", { platform: "macos", width: 760, height: 900 });
  const texts = app.texts();
  expect(texts).toContain("review-changes");
  expect(texts).toContain("1 of 3 agents done");
  // Closed, the busiest agent's latest step shows under the line.
  expect(texts).toContain("verify:functional · 1 tool · Search “TODO”");
  expect(texts).not.toContain("review:design");
  await app.press("Workflow review-changes, 1 of 3 agents done");
  const open1 = app.texts();
  expect(open1).toContain("Four reviewers, each followed by a verifier");
  expect(open1).toContain("Review");
  expect(open1).toContain("functional, design, UX, performance");
  expect(open1).toContain("review:design");
  expect(open1).toContain("3 tools · Read ChatView.tsx");
  expect(open1).toContain("12 tools");
  // A phase no agent reached yet.
  expect(open1).toContain("Report");
  expect(open1).toContain("Waiting");
  // It moves on in place.
  await app.press("Advance");
  expect(app.texts()).toContain("2 of 4 agents done");
  expect(app.texts()).toContain("5 tools");
  expect(app.texts()).not.toContain("Waiting");
});

test("a finished workflow: totals on its line; its result clipped with Show All; a stopped one", async () => {
  const app = await open("test/WorkflowHarness.tsx", { platform: "macos", width: 760, height: 900 });
  expect(app.texts()).toContain("3 agents · 8m 19s · 468k tokens");
  expect(app.texts()).toContain("Stopped");
  await app.press("Workflow review-changes, 3 agents · 8m 19s · 468k tokens");
  const t = app.texts();
  expect(t).toContain("22 tools · 4m 24s");
  expect(t).toContain("Verify");
  expect(t.some((x) => x.startsWith("Showing the first 4,000 of"))).toBe(true);
  await app.press("Show All");
  expect(app.texts().some((x) => x.includes("finding 400: all clear"))).toBe(true);
  await app.press("Workflow migrate-tests, Stopped");
  expect(app.texts()).toContain("port:app");
  expect(app.texts()).toContain("The CLI ended before its workflow finished");
});

test("screenshots: running and finished, light and dark", async () => {
  for (const scheme of ["light", "dark"] as const) {
    const app = await open("test/WorkflowHarness.tsx", { platform: "macos", width: 760, height: 900, colorScheme: scheme });
    await app.press("Workflow review-changes, 1 of 3 agents done");
    await app.press("Workflow review-changes, 3 agents · 8m 19s · 468k tokens");
  }
});
