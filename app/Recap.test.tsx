import { expect, open, test } from "nsh/test";

test("Claude Code's recap shows as a card headed Recap", async () => {
  const app = await open("test/RecapHarness.tsx", { platform: "macos" });
  expect(app.texts()).toContain("Recap");
  expect(app.texts()).toContain("You're fixing the login flow: validation is done and the tests pass. Next, review the error copy and send the change for review.");
});

test("a message kept only as a summary is a message, marked so; a whole one isn't", async () => {
  const app = await open("test/RecapHarness.tsx", { platform: "macos" });
  expect(app.texts()).toContain("The form checks too late; I'm moving that to blur.");
  expect(app.texts().filter((t) => t === "Summary").length).toBe(1);
});
