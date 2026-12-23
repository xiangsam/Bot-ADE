import { expect, open, test } from "nsh/test";

const line = (app: any, head: string): string => app.texts().find((t: string) => t.startsWith(head)) ?? "";
async function until(f: () => boolean) {
  for (let i = 0; i < 60 && !f(); i++) await new Promise((r) => setTimeout(r, 50));
  expect(f()).toBe(true);
}

test("a new session shows only while open until its first message; left blank, it goes", async () => {
  const app = await open("test/BlankHarness.tsx");
  await app.waitFor("text:listed: buildbox:b1,a1,buildbox:s1");
  await app.press("New");
  await until(() => line(app, "listed: ").includes("n3"));
  await app.press("Back");
  await app.waitFor("text:calls: agents.discard");
  await app.waitFor("text:listed: buildbox:b1,a1,buildbox:s1");
  // One written to stays after you leave it.
  await app.press("New");
  await until(() => line(app, "listed: ").includes("n3"));
  await app.press("Send");
  await new Promise((r) => setTimeout(r, 800));
  await app.press("Back");
  await new Promise((r) => setTimeout(r, 300));
  expect(line(app, "listed: ")).toContain("n3");
  expect(line(app, "calls: ")).toBe("calls: agents.discard");
});
