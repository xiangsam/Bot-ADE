import { expect, open, test } from "nsh/test";

test("Claude Code's recap shows as a card headed Recap", async () => {
  const app = await open("test/RecapHarness.tsx", { platform: "macos" });
  expect(app.texts()).toContain("Recap");
  expect(app.texts()).toContain("You're fixing the login flow: validation is done and the tests pass. Next, review the error copy and send the change for review.");
});
