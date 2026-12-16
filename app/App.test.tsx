import { expect, open, test } from "nsh/test";

test("shows the empty state before any agent is selected", async () => {
  const app = await open("./App.tsx");
  expect(app.texts()).toContain("Your agents, one window");
  expect(app.texts()).toContain("New Agent");
});
