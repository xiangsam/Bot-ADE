// Antigravity, the fourth CLI, in the app: its menus, its marks and going back.
import { expect, open, test, type App } from "nsh/test";
import { modeIcon } from "./src/lib/modeicons";
import { promptKind } from "./src/lib/promptkind";
import { HARNESSES, PROVIDER_LABEL } from "./src/lib/core";

const OPTS = { platform: "macos", width: 1280, height: 820 } as const;
const line = (app: App, name: string) => (app.texts().find((t) => t.startsWith(`${name}: `)) ?? "").slice(name.length + 2);
const start = async () => {
  const app = await open("test/AgyHarness.tsx", OPTS);
  await app.waitUntil(() => app.texts().includes("Dated.") && line(app, "model").includes("Gemini Neon"));
  return app;
};

test("its modes, its model's efforts and its models, picked from the footer", async () => {
  const app = await start();
  expect(line(app, "mode")).toContain("✓Request review | Plan | Auto | Accept edits | —");
  expect(line(app, "effort")).toBe("Reasoning effort (off) | Low | ✓Medium | High | — | Also used for new sessions. (off)");
  expect(line(app, "model")).toContain("✓Gemini Carbon");
  expect(app.shows("text:Gemini Carbon")).toBe(true);
  await app.press("Pick Plan");
  await app.press("Pick High");
  await app.waitUntil(() => line(app, "calls").includes("setEffort"));
  // Mid-turn it takes a model at once, for its next turn: nothing waits in the queue.
  await app.press("Set working");
  await app.waitUntil(() => line(app, "effort").length > 0);
  await app.press("Pick Neon");
  await app.waitUntil(() => line(app, "calls").includes("/model gemini-4-neon"));
  expect(JSON.parse(line(app, "calls"))).toEqual([["agents.setMode", "Plan"], ["agents.setEffort", "high"], ["agents.send", "/model gemini-4-neon"]]);
  // The efforts are that model's; one picked now is said to come after the turn.
  await app.waitUntil(() => line(app, "effort").includes("Extra High"));
  await app.press("Pick Extra High");
  expect(app.shows("text:Switches to Gemini Neon after this turn")).toBe(true);
  await app.waitFor("text:Switches to Extra High after this turn");
});

test("started to always proceed, it stays so; a model without efforts offers none", async () => {
  const app = await start();
  await app.press("Set always proceed");
  await app.waitUntil(() => line(app, "mode").includes("✓Always proceed"));
  expect(line(app, "mode")).toContain("✓Always proceed | Request review (off) | Plan (off)");
  expect(line(app, "mode")).toContain("Set when it started. Start a new agent for another mode. (off)");
  expect(line(app, "mode")).not.toContain("Terminal");
  await app.press("Set orchestrator");
  await app.waitUntil(() => line(app, "effort").includes("Model default"));
  expect(line(app, "effort")).toBe("Reasoning effort (off) | ✓Model default (off)");
});

test("a model that couldn't be sent isn't promised; asleep, none can be picked", async () => {
  const app = await start();
  await app.press("Set working");
  await app.waitUntil(() => line(app, "effort").length > 0);
  await app.press("Sends fail");
  await app.press("Pick Neon");
  await app.waitUntil(() => line(app, "calls").includes("/model gemini-4-neon"));
  await app.waitUntil(() => !app.shows("text:Switches to Gemini Neon after this turn"));
  await app.press("Set snoozed");
  await app.press("label:Model: Gemini Carbon. Change");
  await app.waitFor("label:Gemini Neon");
  await app.press("label:Gemini Neon").catch(() => {});
  expect(JSON.parse(line(app, "calls")).length).toBe(1);
});

test("a model picked and at once changed back: the footer never goes there and back again", async () => {
  const app = await start();
  await app.press("Pick Neon, Carbon");
  await app.waitUntil(() => JSON.parse(line(app, "calls")).length === 2);
  await new Promise((r) => setTimeout(r, 900));
  expect(line(app, "named")).toBe("Gemini Carbon > Gemini Neon > Gemini Carbon");
});

test("its plan waits on a card that shows it: approved, or changed in words", async () => {
  const app = await start();
  await app.press("Plan waits");
  await app.waitFor("label:Approve and start");
  expect(app.shows("text:Plan")).toBe(true);
  expect(app.shows("label:Your answer (Ask for changes)")).toBe(false);
  await app.press("label:Ask for changes");
  await app.type("label:Your answer (Ask for changes)", "Skip step 3");
  await app.press("label:Send Answer");
  await app.waitUntil(() => line(app, "calls").includes("Ask for changes"));
  const again = await start();
  await again.press("Plan waits");
  await again.press("label:Approve and start");
  await again.waitUntil(() => line(again, "calls").includes("Approve and start"));
});

test("in a small window the sidebar gives way to a side pane, and comes back with it closed", async () => {
  const app = await open("test/AgyHarness.tsx", { ...OPTS, width: 820 });
  await app.waitUntil(() => app.texts().includes("Dated.") && line(app, "sidebar") === "true");
  await app.press("Open changes");
  await app.waitUntil(() => line(app, "sidebar") === "false");
  // Shown again by hand, it stays through another pane; with none on screen it is there.
  await app.press("Toggle sidebar");
  await app.waitUntil(() => line(app, "sidebar") === "true");
  await app.press("Open files");
  await new Promise((r) => setTimeout(r, 100));
  expect(line(app, "sidebar")).toBe("true");
  await app.press("Open files");
  await app.press("Open changes");
  await app.waitUntil(() => line(app, "sidebar") === "false");
  await app.press("Show new agent");
  await app.waitUntil(() => line(app, "sidebar") === "true");
});

test("the sidebar dragged wider beside a pane stays under the pointer", async () => {
  const app = await open("test/AgyHarness.tsx", { ...OPTS, width: 980 });
  await app.waitUntil(() => app.texts().includes("Dated."));
  await app.press("Open changes");
  expect(line(app, "sidebar")).toBe("true");
  await app.press("Widen sidebar");
  await new Promise((r) => setTimeout(r, 100));
  expect(line(app, "sidebar")).toBe("true");
});

test("while a plan waits, a model goes at once and a message is the reply, not queued", async () => {
  const app = await start();
  await app.press("Plan waits");
  await app.waitFor("label:Approve and start");
  await app.press("Pick Neon");
  await app.press("Send reply");
  await app.waitUntil(() => JSON.parse(line(app, "calls")).length === 2);
  expect(JSON.parse(line(app, "calls"))).toEqual([["agents.send", "/model gemini-4-neon"], ["agents.send", "Skip step 2"]]);
});

test("the start page lists what is installed only when the CLI you use isn't", async () => {
  const app = await start();
  await app.press("Show new agent");
  await app.waitUntil(() => !app.shows("text:Hand Over"));
  await app.press("Lacks Pi");
  await new Promise((r) => setTimeout(r, 100));
  expect(app.shows("text:Agents on this Mac")).toBe(false);
  await app.press("Lacks Claude");
  await app.waitFor("text:Agents on this Mac");
});

test("its message can be edited: it goes back to before it", async () => {
  const app = await start();
  await app.press("label:Edit: go back to before this message and put it in the composer >> nth=1");
  await app.waitUntil(() => line(app, "calls").includes("agents.rewind"));
  expect(JSON.parse(line(app, "calls"))).toEqual([["agents.rewind", "a6"]]);
  // Another one instead: the field holds that one, not both.
  await app.waitUntil(() => line(app, "draft") === '"Now date it"');
  await app.press("label:Edit: go back to before this message and put it in the composer >> nth=0");
  await app.waitUntil(() => line(app, "draft") === '"Add a changelog"');
});

test("it is one of the harnesses everywhere, its modes and tools read like the others'", () => {
  expect(HARNESSES.map((h) => PROVIDER_LABEL[h])).toEqual(["Claude Code", "Codex", "Pi", "Antigravity"]);
  expect(["Request review", "Plan", "Auto", "Accept edits", "Always proceed"].map((m) => modeIcon("agy", m))).toEqual(["shield", "pause", "shield-check", "pencil", "bolt"]);
  expect(promptKind("Allow creation of this file?\n\n/w/zz.txt", { name: "write_file" })).toBe("edit");
  expect(promptKind("Run this command?\n\n$ ls", { name: "run_command" })).toBe("command");
  expect(promptKind("Approve this plan?")).toBe("plan");
  expect(promptKind("Do you trust the contents of this project?\n\n/w")).toBe("trust");
});
