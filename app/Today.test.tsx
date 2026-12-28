// The main chat's Today tab and the lines of what Shepherd wrote down, on the fake core (play.today).
import { expect, open, test } from "nsh/test";

const OPTS = { platform: "macos", width: 1200, height: 860 } as const;

test("what was remembered shows under the reply, and is taken back there", async () => {
  const app = await open("test/RemoteAgentHarness.tsx", OPTS);
  await app.waitFor("text:Port the parser");
  await app.press("Play today");
  await app.waitFor("text:Tea it is. Where do you live now?");
  await app.waitFor("label:Remembered: Prefers tea to coffee (was: Drinks coffee)");
  await app.waitFor("label:Forgot: Lives in Seoul");
  await app.press("label:Undo: Prefers tea to coffee");
  await app.waitFor("label:Kept: Drinks coffee");
  expect(app.shows("label:Undo: Lives in Seoul")).toBe(true);
  const { keptIn } = await import("./src/lib/kept");
  const it = (detail: string, result: string) => keptIn({ id: "t", kind: "tool", name: "Bash", title: "", detail, result, status: "done" } as any);
  expect(it('ade remember "a {b}" && ade forget "c"', '{"change": {"id": "1", "text": "a {b} \\"q\\""}}\n{"change": {"id": "2", "old": "c"}}').map((k) => k.text ?? k.old)).toEqual(['a {b} "q"', "c"]);
  expect(it("ade remember x", '{"already": true}')).toEqual([]);
  expect(it("cat log", '{"change": {"id": "1", "text": "a"}}')).toEqual([]);
});

test("Today: by the part of the day, where and what; the checks that found nothing counted; yesterday a press away", async () => {
  const app = await open("test/RemoteAgentHarness.tsx", OPTS);
  await app.waitFor("text:Port the parser");
  await app.press("Play today");
  await app.waitFor("text:Tea it is. Where do you live now?");
  await app.press("Today");
  await app.waitFor("label:Afternoon");
  await app.waitFor("label:/^Port the parser, .*10:05.*, app · buildbox, All 214 cases pass/");
  await app.waitFor("label:/^Build check, .*, The nightly build failed/");
  await app.waitFor("label:/^Try the new cache, .*, Archived, app, Stopped with an error/");
  await app.waitFor("text:/^4 checks had nothing to report/");
  // One of the user's that asks is here, with where it is; the thread that asks to decide too.
  await app.press("label:Day: Today");
  await app.press("text:Yesterday");
  await app.waitFor("label:/^Fix the login form, .*, app, Found the cause/");
  expect(app.shows("label:/^Build check/")).toBe(false);
});

test("a day's rows in their parts", async () => {
  const { partsOf } = await import("./src/features/Today");
  const at = (h: number) => new Date(2026, 11, 28, h).getTime();
  const r = (h: number, x: object = {}) => ({ id: String(h), day: "2026-12-28", at: at(h), title: "", text: "", turns: 1, ...x }) as any;
  const p = partsOf([r(3), r(9), r(12), r(17), r(23), r(8, { quiet: true, turns: 3 })]);
  expect(p.parts.map((x) => [x.title, x.rows.map((y) => y.id)])).toEqual([["Evening", ["23"]], ["Afternoon", ["17", "12"]], ["Morning", ["9"]], ["Night", ["3"]]]);
  expect(p.quiet).toBe(3);
});
