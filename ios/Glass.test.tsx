// The Liquid Glass style: the chat runs on under the header and the message field, and what is hidden there is not
// in sight (ui/Latest.tsx).
import { expect, open, test, type App } from "nsh/test";
import { between, createLatest } from "./src/ui/Latest";

const box = (app: App, sel: string) => app.layout(sel)!;
const chat = async (o: { width: number; height: number }) => {
  const app = await open("test/GlassHarness.tsx", o);
  await app.waitFor("label:Settings");
  await app.press("label:/^app, Project thread/");
  await app.waitFor("text:Part 13 is tidy.");
  return app;
};

test("of the rows, those behind what floats over the list's ends are not in sight", () => {
  const rows = [
    { key: "under the header", y: 40, height: 90 },
    { key: "its edge shows", y: 60, height: 90 },
    { key: "its end shows", y: 60, height: 130 },
    { key: "whole", y: 300, height: 40 },
    { key: "a low one, whole", y: 340, height: 18 },
    { key: "longer than the list", y: -500, height: 3000 },
    { key: "under the field", y: 700, height: 60 },
    { key: "not laid out", y: 300, height: 0 },
  ];
  expect(between(rows, { y: 0, height: 800 }, { top: 140, bottom: 110 })).toEqual(["its end shows", "whole", "a low one, whole", "longer than the list"]);
});

test("a question hidden by the header has its line over the field, and a press brings it out below the header", async () => {
  const app = await chat({ width: 390, height: 844 });
  await app.waitFor("label:/^Waits for you: which plan leads the page/");
  await app.press("label:/^Waits for you/");
  await app.waitUntil(() => !app.shows("label:/^Waits for you/"));
  const head = box(app, "text:1 needs you · 2 working · 5 workers");
  const question = box(app, "text:which plan leads the page?");
  expect(question.y > head.y + head.height).toBe(true);
  expect(question.y < 600).toBe(true);
});

test("the main chat's line for a question out of sight stands over the field too, not behind it", async () => {
  const app = await open("test/GlassHarness.tsx", { width: 390, height: 844 });
  await app.waitFor("label:Settings");
  await app.wait(1500);
  await app.press("label:/^Shepherd, / >> nth=1");
  await app.waitFor("label:/^Waits for you: which goes out first/");
  const line = box(app, "label:/^Waits for you/");
  expect(line.y + line.height <= box(app, "label:Message").y).toBe(true);
  await app.press("label:/^Waits for you/");
  await app.waitUntil(() => !app.shows("label:/^Waits for you/"));
});

test("what is in sight is looked at while it scrolls or a reply grows, not only once that rests", async () => {
  const latest = createLatest(() => ({ top: 100, bottom: 100 }));
  const at = (y: number, height: number) => ({ measure: async () => ({ pagePosition: { x: 0, y }, bounds: { size: { width: 300, height } } }) }) as any;
  latest.ref(at(0, 800));
  latest.row(at(20, 60), () => "hidden");
  latest.row(at(200, 60), () => "shown");
  latest.onSight(["hidden", "shown"]);
  for (let i = 0; i < 12; i++) {
    latest.onScroll({ offset: { x: 0, y: i }, size: { width: 300, height: 800 }, contentSize: { width: 300, height: 2000 } } as any);
    await new Promise((r) => setTimeout(r, 40));
  }
  expect([...(latest.sight() ?? [])]).toEqual(["shown"]);
});

test("a tall question never covers the way back: it scrolls in what the header and the field leave", async () => {
  for (const o of [{ width: 375, height: 667 }, { width: 375, height: 667, keyboardHeight: 260 }, { width: 375, height: 667, fontScale: 1.5 }, { width: 390, height: 844, fontScale: 1.5, keyboardHeight: 336 }].map((o) => ({ ...o, safeArea: { top: 47, bottom: 20 } }))) {
    const app = await open("test/GlassHarness.tsx", o);
    await app.waitFor("label:Settings");
    await app.wait(1500);
    await app.press("label:/^Agents/");
    await app.press("label:/^Ship relay 1.4/");
    await app.waitFor("label:The agent asks");
    await app.waitFor("text:/^Which region first, now/");
    if ("keyboardHeight" in o) await app.type("label:Message", "Hm");
    await app.wait(500);
    const card = box(app, "label:The agent asks");
    const back = box(app, "label:Home");
    expect(card.y >= back.y + back.height).toBe(true);
    expect(card.y + card.height <= box(app, "label:Message").y).toBe(true);
    await app.press("label:Home");
    await app.waitFor("label:Settings");
  }
});

test("what is new begins below the header, however tall it turns out, and a chat opens again where it was left", async () => {
  const app = await open("test/GlassPairedHarness.tsx", { width: 390, height: 1180, safeArea: { top: 47, bottom: 20 } });
  await app.waitFor("label:Connected to Studio");
  await app.press("Play a long day");
  await app.press("label:/^app, Project thread/");
  await app.waitFor("text:Part 13 is tidy.");
  await app.wait(600);
  await app.press("label:Home");
  await app.press("Play news while away");
  await app.press("label:/^app, Project thread/");
  await app.waitFor("label:New since you were here");
  await app.wait(500);
  const head = () => box(app, "label:/^Workers/");
  const fresh = box(app, "label:New since you were here").y;
  expect(fresh >= head().y + head().height).toBe(true);
  expect(fresh < 400).toBe(true);
  // All of it read, then up a little, out and in again.
  await app.press("label:/^Latest Messages/");
  await app.wait(800);
  await app.scroll("text:/^Later part 7 is tidy/", -400);
  await app.wait(600);
  const was = box(app, "text:/^Later part 3 is tidy/").y;
  await app.press("label:Home");
  await app.press("label:/^app, Project thread/");
  await app.waitFor("text:/^Later part 3 is tidy/");
  await app.wait(600);
  expect(Math.round(box(app, "text:/^Later part 3 is tidy/").y - was)).toBe(0);
});

test("a question that comes in another's place is read from its start", async () => {
  const app = await open("test/GlassHarness.tsx", { width: 375, height: 667, fontScale: 1.5, safeArea: { top: 20, bottom: 0 } });
  await app.waitFor("label:Settings");
  await app.wait(1500);
  await app.press("label:/^Agents/");
  await app.press("label:/^Ship relay 1.4/");
  await app.waitFor("text:/^Which region first, now/");
  await app.wait(500);
  const top = (q: string) => box(app, q).y - box(app, "label:The agent asks").y;
  const was = top("text:/^Which region first, now/");
  await app.scroll("label:The agent asks", 200);
  await app.wait(400);
  expect(top("text:/^Which region first, now/") < was).toBe(true);
  await app.press("label:Neither yet");
  await app.waitFor("text:/^And which one after that/");
  await app.wait(400);
  expect(top("text:/^And which one after that/")).toBe(was);
});
