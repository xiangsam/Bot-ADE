import { expect, open, test } from "nsh/test";

test("the wheel reaches a program that turned the mouse on (Claude Code's fullscreen TUI), and only then", async () => {
  const app = await open("test/TermWheelHarness.tsx", { platform: "macos", width: 700, height: 420 });
  await app.waitFor("text:attached: 1");
  // A plain program: the terminal scrolls its own history, nothing is sent.
  await app.wheel("label:Claude Code terminal", { y: 3 });
  expect(app.texts()).toContain("input: []");
  await app.press("Mouse on");
  // A layer over the terminal takes the wheel: the terminal itself doesn't scroll.
  await app.waitFor("label:Terminal scroll");
  await app.wheel("label:Claude Code terminal", { y: -48 });
  const up = app.texts().find((t) => t.startsWith("input: "))!;
  expect(up).toMatch(/^input: \["(\\u001b\[<64;\d+;\d+M){2}"\]$/);
  await app.wheel("label:Claude Code terminal", { y: 24 });
  expect(app.texts().find((t) => t.startsWith("input: "))).toMatch(/\\u001b\[<65;\d+;\d+M"\]$/);
  // Turned off again: nothing more.
  await app.press("Mouse off");
  expect(app.count("label:Terminal scroll")).toBe(0);
  const before = app.texts().find((t) => t.startsWith("input: "));
  await app.wheel("label:Claude Code terminal", { y: 48 });
  expect(app.texts().find((t) => t.startsWith("input: "))).toBe(before);
});
