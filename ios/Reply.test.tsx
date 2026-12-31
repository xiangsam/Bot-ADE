// What can be done with a reply on the phone (test/fake-mac.ts, `crowded`): its links, its code and itself
// copied; pictures that came without words; a queued message taken back; the appearance chosen here.
import { expect, open, test } from "nsh/test";

const chat = async (row: string) => {
  const app = await open("test/CrewHarness.tsx");
  await app.waitFor("label:Connected to Studio");
  await app.press("label:/^Agents(, needs you)?$/");
  await app.press(`label:${row}`);
  return app;
};

test("a web link opens, a file's path is copied, and so is the reply", async () => {
  const app = await chat("Landing page copy, Idle");
  await app.waitFor("text:2 images attached");
  await app.press("text:guide");
  expect(app.openedUrls()).toEqual(["https://example.com/guide"]);
  await app.press("text:hero.tsx");
  await app.waitFor("text:Path copied");
  expect(app.clipboard()).toBe("/Users/me/src/website/src/hero.tsx");
  await app.press("label:Copy Reply");
  await app.waitFor("text:Reply copied");
  expect(app.clipboard()).toContain("Shorter now");
});

test("a queued message goes back into the field, or at once", async () => {
  const app = await chat("Search the docs, Working");
  await app.waitFor("text:Then add a test");
  await app.press("label:Edit");
  await app.waitUntil(() => !app.shows("label:Send Now"));
  expect(app.enabled("label:Send")).toBe(true);
});

test("light, dark or the system's: chosen in Settings", async () => {
  const app = await open("test/CrewHarness.tsx");
  await app.waitFor("label:Connected to Studio");
  await app.press("label:Settings");
  await app.press("label:Dark");
  await app.waitUntil(() => app.storage().appearance === "dark");
});
