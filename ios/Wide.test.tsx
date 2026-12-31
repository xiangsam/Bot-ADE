// A wide window (an iPad): the list beside the open page, one page taking the other's place, and
// back to the phone's one page at a time when the window narrows, with what was typed kept.
import { expect, open, test } from "nsh/test";

test("the list stays beside the chat; another row takes its place; its row is marked", async () => {
  const app = await open("test/PairedHarness.tsx", { width: 1180, height: 820 });
  await app.waitFor("label:Connected to Studio");
  // Nothing is open yet: beside the list are those that wait.
  await app.waitFor("text:Needs You");
  expect(app.shows("label:Port the docs, Needs you")).toBe(true);
  await app.press("label:/^Agents(, needs you)?$/");
  await app.press("label:Fix the login form, Idle");
  await app.waitFor("text:Claude Code · Studio · Idle");
  expect(app.shows("label:Agents and threads")).toBe(true);
  // Nothing to go back to: the list is there.
  expect(app.shows("label:Home")).toBe(false);
  await app.press("label:Port the parser, Working");
  await app.waitFor("text:Codex · buildbox · Working");
  expect(app.shows("text:Claude Code · Studio · Idle")).toBe(false);
  // A thread opened from the main chat has a way back to it.
  await app.press("label:/^Threads(, needs you)?$/");
  await app.press("label:Shepherd, Main chat, Idle");
  await app.press("Play a mixed main chat");
  await app.press("label:/^From #app. Open/ >> nth=0");
  await app.waitFor("label:Shepherd");
  await app.press("label:Shepherd");
  await app.waitFor("label:/^From #app. Open/");
  await app.press("label:Settings");
  await app.waitFor("label:Paired Macs");
  expect(app.shows("label:Agents and threads")).toBe(true);
});

test("with nobody waiting for an answer that can be given, the empty page says what to do", async () => {
  const app = await open("test/PairedHarness.tsx", { width: 1180, height: 820 });
  await app.waitFor("label:Connected to Studio");
  await app.press("Play offline");
  await app.waitFor("text:Choose a thread or an agent.");
});

test("narrowed and widened again, the chat stays open with what was typed", async () => {
  const app = await open("test/PairedHarness.tsx", { width: 1180, height: 820 });
  await app.waitFor("label:Connected to Studio");
  await app.press("label:/^Agents(, needs you)?$/");
  await app.press("label:Fix the login form, Idle");
  await app.waitFor("label:Message");
  await app.type("label:Message", "Half a thou");
  await app.setViewport(390, 820);
  await app.waitFor("label:Home");
  expect(app.shows("label:Agents and threads")).toBe(false);
  expect(app.enabled("label:Send")).toBe(true);
  await app.setViewport(1180, 820);
  await app.waitFor("label:Agents and threads");
  await app.press("label:Send");
  await app.waitFor("text:Half a thou");
});

test("a new agent left without a message goes when another row is chosen", async () => {
  const app = await open("test/PairedHarness.tsx", { width: 1180, height: 820 });
  await app.waitFor("label:Connected to Studio");
  await app.press("label:/^Agents(, needs you)?$/");
  await app.press("label:New Agent");
  await app.waitFor("label:Project: app");
  await app.press("label:Start");
  await app.waitFor("label:Message");
  await app.press("label:Fix the login form, Idle");
  await app.waitUntil(() => app.texts().some((t) => t.startsWith("calls: ") && t.includes("agents.discard")));
});

test("both side panes are made wider and narrower by their edge, and the chat keeps its room", async () => {
  const app = await open("test/CrewHarness.tsx", { width: 1180, height: 820 });
  await app.waitFor("label:Connected to Studio");
  await app.press("label:/^app, Project thread/");
  await app.waitFor("label:Hide Workers");
  const width = (l: string) => Math.round(app.layout(`label:${l}`)!.width);
  expect([width("Agents and threads"), width("Workers")]).toEqual([340, 300]);
  await app.drag("label:List width", { x: 60, y: 0 });
  await app.waitUntil(() => width("Agents and threads") === 400);
  await app.drag("label:Workers width", { x: -40, y: 0 });
  await app.waitUntil(() => width("Workers") === 340);
  // Never past what the chat needs, nor under what a row needs.
  await app.drag("label:Workers width", { x: -400, y: 0 });
  await app.waitUntil(() => width("Workers") === 340);
  await app.drag("label:List width", { x: -130, y: 0 });
  await app.waitUntil(() => width("Agents and threads") === 304);
  expect(app.shows("label:Agents and threads")).toBe(true);
});

test("the workers' pane is put away and comes back by the line over the chat; dragged shut too", async () => {
  const app = await open("test/CrewHarness.tsx", { width: 1180, height: 820 });
  await app.waitFor("label:Connected to Studio");
  await app.press("label:/^app, Project thread/");
  await app.press("label:Hide Workers");
  // Who needs you is still said.
  await app.press("label:/^Workers: 1 needs you/");
  await app.waitFor("label:Hide Workers");
  expect(app.shows("label:/^Workers: 1 needs you/")).toBe(false);
  await app.drag("label:Workers width", { x: 200, y: 0 });
  await app.waitFor("label:/^Workers: 1 needs you/");
  // Back with the width it had.
  await app.press("label:/^Workers: 1 needs you/");
  await app.waitUntil(() => Math.round(app.layout("label:Workers")?.width ?? 0) === 300);
  // The list the same way.
  await app.drag("label:List width", { x: -300, y: 0 });
  await app.press("label:Show List");
  await app.waitUntil(() => Math.round(app.layout("label:Agents and threads")?.width ?? 0) === 340);
});

test("no page is a dead end, the open chat is the one marked, and Settings is there once", async () => {
  const app = await open("test/PairedHarness.tsx", { width: 1180, height: 820 });
  await app.waitFor("label:Connected to Studio");
  const marked = (l: string) => !!app.accessibility(`label:${l}`)?.selected;
  // From the empty page there is a way back, with the list put away too.
  await app.press("label:Settings");
  await app.press("label:Home");
  await app.press("label:/^Threads(, needs you)?$/");
  await app.press("label:Shepherd, Main chat, Idle");
  await app.press("Play a mixed main chat");
  await app.press("label:/^From #app. Open/ >> nth=0");
  await app.waitUntil(() => marked("app, Project thread, Working"));
  expect(marked("Shepherd, Main chat, Idle")).toBe(false);
  // Its own row makes it the page chosen: nothing to go back to.
  expect(app.shows("label:Shepherd")).toBe(true);
  await app.press("label:/^Release notes, Thread/");
  await app.waitUntil(() => !app.shows("label:Shepherd"));
  // The gear again, from a page of Settings: Settings, not a second one.
  await app.press("label:Settings >> nth=0");
  await app.press("label:Studio, Online");
  await app.waitFor("label:Pairing");
  await app.press("label:Settings >> nth=0");
  await app.waitFor("label:Paired Macs");
  await app.press("label:Release notes");
  await app.waitFor("label:Message");
});

test("widened on the page of workers: the thread's chat with its pane", async () => {
  const app = await open("test/CrewHarness.tsx", { width: 507, height: 820 });
  await app.waitFor("label:Connected to Studio");
  await app.press("label:/^app, Project thread/");
  await app.press("label:/^Workers: 1 needs you/");
  await app.waitFor("label:Port the parser, Working");
  await app.setViewport(1180, 820);
  await app.waitFor("label:Hide Workers");
  await app.waitFor("label:Message");
});
