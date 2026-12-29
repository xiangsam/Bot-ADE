// New Agent on the fake Mac (test/fake-mac.ts): machine, folder, CLI and that machine's own model,
// mode and effort lists, then the first message; the new agent's chat opens.
import { expect, open, test, type App } from "nsh/test";

const readout = (app: App, name: string) => (app.texts().find((t) => t.startsWith(`${name}: `)) ?? "").slice(name.length + 2);

test("start a Claude Code agent on the Mac with a model, mode and effort", async () => {
  const app = await open("test/PairedHarness.tsx");
  await app.waitFor("label:Connected to Studio");
  await app.press("label:/^Agents(, needs you)?$/");
  await app.press("label:New Agent");
  await app.waitFor("label:Folder: app");
  // The Mac's lists; no terminal among the CLIs.
  expect(app.shows("label:Agent: Terminal")).toBe(false);
  await app.waitFor("label:Model: Opus");
  await app.press("label:Folder: site");
  await app.press("label:Model: Sonnet");
  await app.press("label:Mode: Plan");
  await app.press("label:Effort: Max");
  await app.type("label:First message", "Tidy the footer");
  await app.press("Start");
  await app.waitFor("text:Claude Code · Studio · Starting");
  expect(JSON.parse(readout(app, "create"))).toEqual({ provider: "claude", cwd: "/Users/me/src/site", model: "sonnet", mode: "plan", effort: "max", prompt: "Tidy the footer" });
  await app.waitFor("text:Tidy the footer >> nth=1");
});

test("on buildbox: its folders and Codex's models and efforts from there", async () => {
  const app = await open("test/PairedHarness.tsx");
  await app.waitFor("label:Connected to Studio");
  await app.press("label:/^Agents(, needs you)?$/");
  await app.press("label:New Agent");
  await app.waitFor("label:Machine: buildbox");
  await app.press("label:Machine: buildbox");
  await app.waitFor("label:Folder: parser");
  await app.press("label:Agent: Codex");
  await app.waitFor("label:Model: GPT-5.5 Codex");
  await app.press("label:Model: GPT-5.5 Codex");
  await app.waitFor("label:Effort: Medium");
  await app.press("label:Effort: Medium");
  await app.press("Start");
  await app.waitFor("text:Codex · buildbox · Starting");
  expect(JSON.parse(readout(app, "create"))).toEqual({ provider: "codex", cwd: "/home/ade/parser", machine: "buildbox", model: "gpt-5.5-codex", effort: "medium" });
});

test("Antigravity: its models, modes and the model's efforts; not on a machine whose core doesn't know it", async () => {
  const app = await open("test/PairedHarness.tsx");
  await app.waitFor("label:Connected to Studio");
  await app.press("label:/^Agents(, needs you)?$/");
  await app.press("label:New Agent");
  await app.waitFor("label:Agent: Antigravity");
  await app.press("label:Agent: Antigravity");
  await app.waitFor("label:Effort: Medium");
  await app.press("label:Model: Orchestrator (Carbon)");
  await app.waitUntil(() => !app.shows("label:Effort: Medium"));
  await app.press("label:Model: Gemini Carbon");
  await app.press("label:Mode: Auto");
  await app.press("label:Effort: High");
  await app.press("Start");
  await app.waitFor("text:Antigravity · Studio · Starting");
  expect(JSON.parse(readout(app, "create"))).toEqual({ provider: "agy", cwd: "/Users/me/src/app", model: "gemini-4-carbon", mode: "auto", effort: "high" });
  await app.press("label:Home");
  await app.press("label:New Agent");
  await app.waitFor("label:Agent: Antigravity");
  await app.press("label:Agent: Antigravity");
  await app.press("label:Machine: buildbox");
  await app.waitUntil(() => !app.shows("label:Agent: Antigravity") && app.shows("label:Agent: Codex"));
  // Not started there though it was chosen here.
  await app.waitFor("label:Mode: Manual");
  await app.press("Start");
  await app.waitFor("text:Claude Code · buildbox · Starting");
  expect(JSON.parse(readout(app, "create")).provider).toBe("claude");
});

test("an agent started with no message is listed only while its chat is open; left so, it goes", async () => {
  const app = await open("test/PairedHarness.tsx");
  await app.waitFor("label:Connected to Studio");
  await app.press("label:/^Agents(, needs you)?$/");
  await app.press("label:New Agent");
  await app.waitFor("label:Folder: app");
  await app.press("Start");
  await app.waitFor("text:Claude Code · Studio · Starting");
  await app.press("label:Home");
  await app.waitFor("label:Your agents");
  await new Promise((r) => setTimeout(r, 200));
  expect(readout(app, "calls").split(" ")).toContain("agents.discard");
  expect(app.texts()).not.toContain("New agent");
  // One given a message stays.
  await app.press("label:New Agent");
  await app.waitFor("label:Folder: app");
  await app.press("Start");
  await app.waitFor("text:Claude Code · Studio · Starting");
  await app.type("label:Message", "Hello there");
  await app.press("label:Send");
  await new Promise((r) => setTimeout(r, 200));
  await app.press("label:Home");
  await app.waitFor("label:Your agents");
  expect(readout(app, "calls").split(" ").filter((m) => m === "agents.discard").length).toBe(1);
  expect(app.texts()).toContain("New agent");
});
