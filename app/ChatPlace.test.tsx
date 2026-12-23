import { expect, open, test } from "nsh/test";

const OPTS = { platform: "macos", width: 1100, height: 760 } as const;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

test("a chat left scrolled up is back there when opened again; one left at its end opens at its end", async () => {
  const app = await open("test/ChatPlaceHarness.tsx", OPTS);
  await app.waitFor("text:Port the parser");
  await app.press("text:Port the parser");
  await wait(2500);
  expect(app.shows("label:Jump to latest")).toBe(false);
  await app.scroll("id:chat-list", -1500);
  await app.waitFor("label:Jump to latest");
  // The other chat, left at its end.
  await app.press("text:Fix the login form");
  await wait(2500);
  expect(app.shows("label:Jump to latest")).toBe(false);
  // Back: where it was read to, not its end.
  await app.press("text:Port the parser");
  await app.waitFor("label:Jump to latest");
  await wait(2500);
  expect(app.shows("label:Jump to latest")).toBe(true);
  // Jump to Latest forgets the place: opened again, it is at its end.
  await app.press("label:Jump to latest");
  await wait(800);
  await app.press("text:Fix the login form");
  await wait(800);
  await app.press("text:Port the parser");
  await wait(2500);
  expect(app.shows("label:Jump to latest")).toBe(false);
});

test("scrolled up just after it opens, a chat isn't pulled back to its end", async () => {
  const app = await open("test/ChatPlaceHarness.tsx", OPTS);
  await app.waitFor("text:Port the parser");
  await app.press("text:Port the parser");
  await wait(300);
  await app.scroll("id:chat-list", -1500);
  await wait(2500);
  expect(app.shows("label:Jump to latest")).toBe(true);
});

test("a chat whose window comes in seconds after it opens (from another machine) stays at its end", async () => {
  const app = await open("test/ChatPlaceHarness.tsx", OPTS);
  await app.waitFor("text:Fix the login form");
  await app.press("text:Fix the login form");
  await wait(6000);
  expect(app.shows("label:Jump to latest")).toBe(false);
});
