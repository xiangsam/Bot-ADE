// Shepherd's workers on the phone (test/fake-mac.ts, `crowded`): under their threads and never among the
// user's agents; what waits for the user in sight; a swarm as one row; the menu, folds and search.
import { expect, open, test } from "nsh/test";
import { groupCrew } from "./src/lib/crew";
import { says, stands } from "./src/lib/stands";
import type { Agent } from "./src/lib/types";

const busy = async (o?: { width: number; height: number; platform?: "macos" }) => {
  const app = await open("test/CrewHarness.tsx", o);
  await app.waitFor("label:Connected to Studio");
  await app.waitFor("label:app, Project thread, Working, 1 needs you, 2 working, 4 workers");
  return app;
};

test("workers are under their threads, not among the user's agents; the one that asks is in sight", async () => {
  const app = await busy();
  expect(app.shows("label:website, Project thread, Idle, 1 worker")).toBe(true);
  expect(app.shows("label:Shepherd, Main chat, New reply, 1 worker")).toBe(true);
  expect(app.shows("label:Rebuild the archive, Needs you")).toBe(true);
  expect(app.shows("label:Flaky login tests, Working")).toBe(false);
  await app.press("label:/^Agents(, needs you)?$/");
  await app.waitFor("label:Settings redesign, New reply");
  // (The one that asks is in the block over both sides.)
  expect(app.count("label:Rebuild the archive, Needs you")).toBe(1);
  expect(app.count("label:Ship relay 1.4, Needs you")).toBe(1);
  for (const w of ["Flaky login tests", "Port the parser", "Fix the login form", "Pricing page", "Compare three note apps"]) expect(app.texts()).not.toContain(w);
  await app.press("label:/^6 working for Shepherd/");
  await app.waitFor("label:Shepherd's threads");
});

test("a thread's line opens its workers, one opens its chat, and back leads the same way", async () => {
  const app = await busy();
  await app.press("label:/^app, Project thread/");
  await app.press("label:Workers: 1 needs you · 2 working · 4 workers");
  await app.waitFor("label:Port the parser, Working");
  expect(app.shows("label:Rebuild the archive, Needs you")).toBe(true);
  // Finished and unread: its thread tells the news, not its row.
  expect(app.shows("label:Fix the login form, Idle")).toBe(true);
  expect(app.texts()).not.toContain("Pricing page");
  await app.press("label:Fix the login form, Idle");
  await app.waitFor("label:Take Over");
  await app.press("label:Workers");
  await app.press("label:app");
  await app.press("label:Home");
  await app.waitFor("label:Shepherd's threads");
});

test("a swarm is one row, and a member that asks speaks through it", async () => {
  const app = await busy();
  await app.press("label:/^Agents(, needs you)?$/");
  await app.waitFor("label:Search the docs, Working");
  expect(app.texts()).not.toContain("Index builder");
  await app.press("label:Search the docs, Working");
  await app.press("label:Swarm: 1 working · 1 worker");
  await app.waitFor("label:Index builder, Working");
});

test("the menu narrows the agents; what is older than yesterday starts folded", async () => {
  // (The iPhone's menu is the system's, which a headless run can't open; the desktop's it can.)
  const app = await busy({ width: 390, height: 844, platform: "macos" });
  await app.press("label:/^Agents(, needs you)?$/");
  await app.press("text:All Agents");
  await app.chooseMenuItem("website");
  expect(app.shows("label:Landing page copy, Idle")).toBe(true);
  expect(app.shows("label:Settings redesign, New reply")).toBe(false);
  await app.press("text:website >> nth=0");
  await app.chooseMenuItem("buildbox");
  expect(app.shows("label:Nightly benchmarks, Idle")).toBe(true);
  expect(app.shows("label:Landing page copy, Idle")).toBe(false);
  await app.press("text:buildbox >> nth=0");
  await app.chooseMenuItem("All Agents");
  expect(app.shows("label:Settings redesign, New reply")).toBe(true);
  expect(app.shows("label:Old import script, Idle")).toBe(false);
  await app.press("label:Earlier, folded");
  expect(app.shows("label:Old import script, Idle")).toBe(true);
  await app.press("label:Earlier, open");
  expect(app.shows("label:Old import script, Idle")).toBe(false);
});

test("search finds threads, agents and Shepherd's workers alike", async () => {
  const app = await busy();
  await app.type("label:Search threads and agents", "login");
  await app.waitFor("label:Flaky login tests, Working");
  expect(app.shows("label:/^Shepherd, Main chat/")).toBe(true);
  expect(app.shows("label:/^website, Project/")).toBe(false);
  await app.press("label:Clear Search");
  expect(app.shows("label:/^website, Project/")).toBe(true);
});

test("on an iPad the workers stand beside the thread's chat; the list can be put away", async () => {
  const app = await busy({ width: 1180, height: 820 });
  await app.press("label:/^app, Project thread/");
  await app.waitFor("label:Port the parser, Working");
  expect(app.shows("label:/^Workers: /")).toBe(false);
  await app.press("label:Hide List");
  expect(app.shows("label:Agents and threads")).toBe(false);
  expect(app.shows("label:Port the parser, Working")).toBe(true);
  await app.press("label:Show List");
  expect(app.shows("label:Agents and threads")).toBe(true);
  // Narrower, the line over the chat has them instead.
  await app.setViewport(820, 1180);
  await app.waitFor("label:/^Workers: /");
});

test("the words by the collie open what waits; one that is answered elsewhere leaves the list", async () => {
  const app = await busy();
  await app.press("label:2 need you. Show");
  await app.waitFor("label:Rebuild the archive, Needs you");
  expect(app.shows("label:Ship relay 1.4, Needs you")).toBe(true);
  await app.press("label:Ship relay 1.4, Needs you");
  await app.waitFor("label:The agent asks");
  await app.press("label:Needs You");
  await app.waitFor("label:Rebuild the archive, Needs you");
});

test("marked as unread from its chat, it is left and stays unread", async () => {
  const app = await busy({ width: 390, height: 844, platform: "macos" });
  await app.press("label:/^Agents(, needs you)?$/");
  await app.press("label:Nightly benchmarks, Idle");
  await app.press("label:Agent Actions");
  await app.chooseMenuItem("Mark as Unread");
  await app.waitFor("label:Nightly benchmarks, New reply");
  expect(app.shows("label:Your agents")).toBe(true);
});

test("on an iPad a worker opened from the pane keeps the pane, and takes the last one's place", async () => {
  const app = await busy({ width: 1180, height: 820 });
  await app.press("label:/^app, Project thread/");
  await app.press("label:Port the parser, Working");
  await app.waitFor("text:Codex · buildbox · Working");
  await app.press("label:Fix the login form, Idle");
  await app.waitFor("text:Claude Code · Studio · New reply");
  // One step back is the thread, however many were read.
  await app.press("label:app");
  await app.waitFor("text:Shepherd · Working");
});

test("a worker whose shell or sub-agent still runs is at work, not idle or finished", () => {
  const a = { id: "w", title: "Train the ranker", provider: "claude", providerLabel: "Claude Code", state: "done", unread: true, activityMs: 1, cwd: "/w", project: "w", turn: 1, items: 1, createdMs: 1, terminal: "t" } as Agent;
  const shell = { ...a, waitsFor: { kind: "shell" as const, title: "python train.py", n: 1 } };
  expect(groupCrew([shell]).working.length).toBe(1);
  expect(says(stands(shell))).toBe("Waiting on a shell");
  expect(says(stands({ ...a, waitsFor: { kind: "agent", title: "x", n: 2 } }))).toBe("Waiting on 2 sub-agents");
  expect(groupCrew([a]).done.length).toBe(1);
  expect(says(stands(a))).toBe("New reply");
});
