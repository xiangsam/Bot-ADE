// Where a page puts things: the list beside the chat follows it, New Agent stays over the keyboard, Reply and
// Edit put the cursor in the field, a held row has its menu, and the line by the collie is one line.
import { expect, open, test } from "nsh/test";
import type { Agent } from "./src/lib/types";

const WIDE = { width: 1180, height: 820 };

test("the list shows the open chat's row, wherever it was opened from; the side the user chose stays", async () => {
  const app = await open("test/PairedHarness.tsx", WIDE);
  await app.waitFor("label:Connected to Studio");
  const on = (side: string) => app.shows(`label:${side}`);
  expect(on("Shepherd's threads")).toBe(true);
  // From the page of those that wait: one of the user's own.
  await app.press("label:Deploy the site, Needs you");
  await app.waitFor("label:Your agents");
  // Chosen by hand: it stays, though the open chat's row is on the other.
  await app.press("label:/^Threads(, needs you)?$/");
  await app.press("Play stream a1");
  await app.wait(900);
  expect(on("Shepherd's threads")).toBe(true);
  // A thread's own row keeps its side, and an agent from the Inbox's words by the collie turns it again.
  await app.press("label:/^Release notes, Thread/");
  await app.wait(100);
  expect(on("Shepherd's threads")).toBe(true);
  await app.press("label:/need you. Show$/");
  await app.press("label:/^Port the docs, Needs you/ >> nth=0");
  await app.waitFor("label:Your agents");
});

test("a worker opened from a search has its thread's side", async () => {
  const app = await open("test/CrewHarness.tsx", WIDE);
  await app.waitFor("label:Connected to Studio");
  await app.press("label:/^Agents(, needs you)?$/");
  await app.type("label:Search threads and agents", "flaky");
  await app.press("label:Flaky login tests, Working");
  await app.press("label:Clear Search");
  await app.waitFor("label:Shepherd's threads");
});

test("New Agent on an iPad stays over the keyboard, with Start", async () => {
  const app = await open("test/CrewHarness.tsx", WIDE);
  await app.waitFor("label:Connected to Studio");
  await app.press("label:/^Agents(, needs you)?$/");
  await app.press("label:New Agent");
  await app.waitFor("label:Project: app");
  const start = () => app.layout("label:Start")!;
  const field = () => app.layout("label:First message")!;
  expect(start().y + start().height).toBeGreaterThan(420);
  await app.setKeyboardHeight(400);
  await app.waitUntil(() => start().y + start().height <= 420);
  expect(field().y).toBeGreaterThan(0);
  expect(field().y + field().height).toBeLessThan(start().y);
  await app.setKeyboardHeight(0);
  await app.waitUntil(() => start().y > 420);
});

test("Reply and Edit put the cursor in the field", async () => {
  const app = await open("test/PairedHarness.tsx");
  await app.press("label:Inbox, Inbox, Idle");
  await app.press("label:Reply in Release notes");
  await app.keyboard.press("a");
  expect(app.value("label:Message")).toBe("a");
  const chat = await open("test/CrewHarness.tsx");
  await chat.press("label:/^Agents(, needs you)?$/");
  await chat.press("label:Search the docs, Working");
  await chat.press("label:Edit");
  await chat.waitUntil(() => chat.value("label:Message") === "Then add a test");
  await chat.keyboard.press("x");
  expect(chat.value("label:Message")).toContain("x");
});

test("what a held row offers: an agent, one of Shepherd's threads, running or ended", async () => {
  // (The menu itself is the system's, which a headless run can't open.)
  const { actionsFor } = await import("./src/ui/Row");
  const a = { id: "m/a", title: "Fix it", provider: "claude", providerLabel: "Claude Code", cwd: "/w", project: "w", state: "idle", turn: 1, unread: false, createdMs: 1, activityMs: 1, items: 1, terminal: "t" } as Agent;
  const labels = (x: Partial<Agent>) => actionsFor({ ...a, ...x }).flatMap((i) => (i.items ?? [i]).map((y) => y.label));
  expect(labels({})).toEqual(["Rename…", "Pin", "Mark as Unread", "Hand Over to Shepherd", "Stop Agent…"]);
  expect(labels({ role: "bot", thread: { kind: "custom" }, state: "ended" } as Partial<Agent>)).toEqual(["Rename…", "Pin", "Mark as Unread", "Resume"]);
});

test("who needs you and who works is one line on any width; the number that needs you is whole", async () => {
  for (const o of [{ width: 320, height: 568, fontScale: 1.35 }, WIDE]) {
    const app = await open("test/CrewHarness.tsx", o);
    const line = "text:/^2 need you/ >> nth=0";
    await app.waitFor(line);
    expect(app.layout(line)!.height).toBeLessThan(18 * (("fontScale" in o && o.fontScale) || 1) + 2);
  }
});
