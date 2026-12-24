import { expect, open, test, type App } from "nsh/test";

const OPTS = { platform: "macos", width: 1280, height: 780 } as const;
const read = (app: App, k: string) => JSON.parse(app.texts().find((t) => t.startsWith(`${k}: `))!.slice(k.length + 2));
const pick = async (app: App, title: string) => {
  await app.waitUntil(() => app.texts().includes(title));
  await app.press(`text:${title} >> nth=0`);
};

test("the map: areas and blocks, what the turn touched, what it no longer says; a block chosen shows its ties", async () => {
  const app = await open("test/ArchHarness.tsx", OPTS);
  await pick(app, "Fix the login form");
  await app.press("label:Show Architecture");
  await app.waitFor("text:Storefront");
  expect(app.texts()).toContain("3 blocks touched of 11 · +96 −24 · 1 file outside the map");
  expect(app.shows("label:Cart, 84 lines added, 21 removed")).toBe(true);
  expect(app.shows("label:Payments, 12 lines added, 3 removed, to fix in the map")).toBe(true);
  expect(app.shows("label:Returns, New")).toBe(true);
  await app.press("label:Cart, 84 lines added, 21 removed");
  await app.waitFor("text:What is being bought, until it is paid for.");
  // Checkout and Goods it uses; Payments uses it, as their code says.
  expect(app.shows("label:Goods, used by Cart")).toBe(true);
  expect(app.shows("label:Payments, 12 lines added, 3 removed, to fix in the map, uses Cart")).toBe(true);
  expect(app.texts()).toContain("Used by Cart");
  expect(app.texts()).toContain("Uses Cart");
  expect(app.shows("label:Database")).toBe(true);
  expect(app.shows("label:Goods. src/cart/lines.ts")).toBe(true);
  expect(app.shows("label:Payments. src/payments/refund.ts")).toBe(true);
  expect(app.shows("label:src/cart/undo.ts, 24 lines added, 0 removed")).toBe(true);
  // A change starts in the message field, for the user to finish.
  await app.press("label:Change…");
  await app.press("label:Change…");
  expect(read(app, "draft")).toBe("Change Cart (src/cart/**): ");
  expect(read(app, "sends")).toEqual([]);
  await app.press("label:Close Block");
  // Uncommitted: another scope, nothing touched.
  await app.press("label:Uncommitted");
  await app.waitFor("text:/^11 blocks, none touched/");
  // A scope that can't be read: said, and no marks of another under its name.
  await app.press("Play broken");
  await app.press("label:This Turn");
  await app.waitFor("text:/^Couldn't read the changes: git is busy/");
  expect(app.texts().some((t) => /touched/.test(t))).toBe(false);
  await app.press("Play mended");
  await app.press("label:Try Again");
  await app.waitFor("text:/^3 blocks touched of 11/");
});

test("no map: said what one is; a press asks the agent once, and it shows when written", async () => {
  const app = await open("test/ArchHarness.tsx", OPTS);
  await pick(app, "Port the parser");
  await app.press("label:Show Architecture");
  await app.waitFor("text:No architecture map yet");
  expect(app.shows("label:Create Architecture")).toBe(true);
  // A document of the project's own form is converted, on a press.
  await app.press("Play foreign");
  await app.waitFor("text:docs/ARCHITECTURE.md isn't a map yet");
  await app.press("label:Convert to a Map");
  await app.waitUntil(() => read(app, "sends").length === 1);
  expect(read(app, "sends")[0]).toEqual(["buildbox:b1", "[convert] the architecture map"]);
  await app.waitFor("text:Claude Code is writing the map…");
  await app.press("Play written");
  await app.waitFor("text:/^11 blocks, none touched/");
});

test("Update Map sends what is behind, and says it was asked", async () => {
  const app = await open("test/ArchHarness.tsx", OPTS);
  await pick(app, "Fix the login form");
  await app.press("label:Show Architecture");
  await app.waitFor("text:2 things to fix in the map");
  await app.press("label:2 things to fix in the map");
  await app.waitFor("text:/^2 files in src.gifts/");
  await app.press("label:Update Map");
  await app.waitUntil(() => read(app, "sends").length === 1);
  expect(read(app, "sends")[0]).toEqual(["a1", "[update] the architecture map"]);
  await app.waitFor("text:Asked");
});
