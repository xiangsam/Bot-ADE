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
  // A thread opened from the Inbox has a way back to it.
  await app.press("label:/^Threads(, needs you)?$/");
  await app.press("label:Inbox, Inbox, Idle");
  await app.waitFor("label:Open Release notes");
  await app.press("label:Open Release notes >> nth=0");
  await app.waitFor("label:Inbox");
  await app.press("label:Inbox");
  await app.waitFor("label:Open Release notes");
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
