// The Liquid Glass style: the chat runs on under the header and the message field, and what is hidden there is not
// in sight (ui/Latest.tsx).
import { expect, open, test, type App } from "nsh/test";
import { between } from "./src/ui/Latest";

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
