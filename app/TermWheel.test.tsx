import { expect, open, test } from "nsh/test";

const inputs = (app: any): string[] => JSON.parse(app.texts().find((t: string) => t.startsWith("input: "))!.slice(7));

test("the mouse reaches a program that turned it on (Claude Code's fullscreen TUI), as a terminal gives it", async () => {
  const app = await open("test/TermWheelHarness.tsx", { platform: "macos", width: 700, height: 420 });
  await app.waitFor("text:attached: 1");
  await app.waitFor("label:Claude Code terminal");
  // A plain program: the terminal keeps its own scrolling and selection, nothing is sent.
  await app.wheel("label:Claude Code terminal", { y: 3 });
  await app.press("label:Claude Code terminal");
  expect(inputs(app)).toEqual([]);
  expect(app.count("label:Terminal mouse")).toBe(0);

  await app.press("Mouse on");
  await app.waitFor("label:Terminal mouse");
  // The wheel: two notches up, one down.
  await app.wheel("label:Terminal mouse", { y: -48 });
  await app.wheel("label:Terminal mouse", { y: 24 });
  expect(inputs(app).join("")).toMatch(/^(\x1b\[<64;\d+;\d+M){2}\x1b\[<65;\d+;\d+M$/);
  // A click: press and release.
  const n = inputs(app).length;
  await app.press("label:Terminal mouse");
  expect(inputs(app).slice(n).join("")).toMatch(/^\x1b\[<0;(\d+);(\d+)M\x1b\[<0;\1;\2m$/);
  // A drag (?1002): press, motion with the button held, release where it ended.
  const m = inputs(app).length;
  await app.drag("label:Terminal mouse", { x: 60, y: 0 });
  const drag = inputs(app).slice(m).join("");
  expect(drag).toMatch(/^\x1b\[<0;\d+;\d+M/);
  expect(drag).toMatch(/\x1b\[<32;\d+;\d+M/);
  expect(drag).toMatch(/\x1b\[<0;\d+;\d+m$/);

  // Shift held: the layer steps aside for the terminal's own selection.
  await app.keyboard.down("shift");
  await app.hover("label:Terminal mouse");
  expect(app.count("label:Terminal mouse")).toBe(0);
  await app.keyboard.up("shift");
  await app.hover("label:Claude Code terminal");
  expect(app.count("label:Terminal mouse")).toBe(1);

  // The program copies (OSC 52): the clipboard has it.
  await app.press("Copy");
  expect(app.clipboard()).toBe("复制 copy");

  // Turned off again: nothing more.
  await app.press("Mouse off");
  expect(app.count("label:Terminal mouse")).toBe(0);
  const before = inputs(app).length;
  await app.wheel("label:Claude Code terminal", { y: 48 });
  expect(inputs(app).length).toBe(before);
});
