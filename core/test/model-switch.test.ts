// Codex's and Pi's /model <id>: the model shows at once, until a reply names another.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.ADE_HOME = mkdtempSync(join(process.env.ADE_TEST_TMP ?? tmpdir(), "ade-model-switch-"));
const { AgentManager, Session } = await import("../src/agents.ts");

test("a /model sent to Codex or Pi is its model now; a reply naming another ends that; Claude Code's isn't", async () => {
  const mgr: any = new AgentManager();
  const labels: any[] = [];
  mgr.hc = { async call(m: string, p: any) { if (m === "terminal.label") labels.push(p.labels); return {}; } };
  mgr.sendNow = async () => ({ started: true });
  const mk = (id: string, provider: string) => {
    const s: any = new Session(id, provider as any, { id, address: `t-${id}`, cwd: "/tmp/p", state: "live", labels: { "ade-model": "old" }, created_ms: 0 } as any);
    s.projector = { usage: { context: 1, model: "old" } };
    mgr.sessions.set(id, s);
    return s;
  };
  const cx = mk("cx", "codex");
  await mgr.send("cx", "/model gpt-new");
  assert.deepEqual(mgr.view(cx).modelChoice, { id: "gpt-new", label: "gpt-new" });
  assert.equal(cx.term.labels["ade-model"], "gpt-new");
  // The next reply names the new model: the transcript says it from now on.
  cx.projector.usage = { context: 2, model: "gpt-new" };
  mgr.onLines(cx, []);
  assert.equal(mgr.view(cx).modelChoice, undefined);
  const pi = mk("pi", "pi");
  await mgr.send("pi", "/model magpie/auto/flash");
  assert.equal(mgr.view(pi).modelChoice?.id, "magpie/auto/flash");
  // Not a model switch: a message that starts with the word, or Claude Code (its reply says it).
  const c2 = mk("c2", "codex");
  await mgr.send("c2", "/model");
  assert.equal(mgr.view(c2).modelChoice, undefined);
  const cl = mk("cl", "claude");
  await mgr.send("cl", "/model opus");
  assert.equal(cl.modelAsked, undefined);
});

test("Pi's thinking level is set with /thinking <level>, by its label or id, without reading the screen", async () => {
  const mgr: any = new AgentManager();
  const typed: string[] = [];
  mgr.hc = { async call(m: string) { if (m === "terminal.read") throw new Error("not read"); return {}; } };
  mgr.sendNow = async (_s: any, text: string) => (typed.push(text), { started: false });
  const s: any = new Session("p", "pi", { id: "p", address: "t-p", cwd: "/tmp/p", state: "live", labels: {}, created_ms: 0 } as any);
  mgr.sessions.set("p", s);
  assert.deepEqual(await mgr.setMode("p", "High"), { mode: "High" });
  assert.deepEqual(await mgr.setMode("p", "off"), { mode: "Thinking off" });
  assert.deepEqual(typed, ["/thinking high", "/thinking off"]);
  assert.equal(mgr.view(s).modeLabel, "Thinking off");
  await assert.rejects(mgr.setMode("p", "Turbo"), /isn't one of Pi's thinking levels/);
});

test("Codex: access levels by /permissions <profile>, effort by /model <slug> --reasoning; queued mid-turn", async () => {
  const mgr: any = new AgentManager();
  mgr.hc = { async call() { return {}; } };
  const typed: string[] = [];
  mgr.sendNow = async (_s: any, text: string) => (typed.push(text), { started: false });
  mgr.connected = true;
  const s: any = new Session("c", "codex", { id: "c", address: "t-c", cwd: "/tmp/p", state: "live", labels: { "ade-model": "gpt-a" }, created_ms: 0, status: { state: "idle" } } as any);
  s.projector = { usage: { context: 1, model: "gpt-a" } };
  mgr.sessions.set("c", s);
  assert.deepEqual(await mgr.setMode("c", "Read Only"), { mode: "Read Only" });
  assert.deepEqual(await mgr.setMode("c", "Approve for me"), { mode: "Approve for me" });
  assert.deepEqual(await mgr.setMode("c", "Full Access"), { mode: "Full Access", confirming: true });
  assert.deepEqual(await mgr.setEffort("c", "high"), { effort: "high" });
  assert.deepEqual(typed, [
    "/permissions :read-only",
    "/permissions :workspace --approval-policy=on-request --reviewer=auto_review",
    "/permissions :danger-full-access --approval-policy=never",
    "/model gpt-a --reasoning=high",
  ]);
  // Full Access waits for Codex's "Enable full access?" to be answered: the level Codex had stays.
  const v = mgr.view(s);
  assert.deepEqual([v.modeLabel, v.effort, s.term.labels["ade-mode"]], ["Approve for me", "high", "approve-for-me"]);
  // Mid-turn: into the queue, not typed into a CLI that refuses it.
  s.term.status = { state: "working" };
  assert.deepEqual(await mgr.setMode("c", "Ask for approval"), { mode: "Ask for approval", queued: true });
  assert.deepEqual(await mgr.setEffort("c", "low"), { effort: "low", queued: true });
  assert.deepEqual(mgr.state.state.queue.c.map((m: any) => m.text), ["/permissions :workspace --approval-policy=on-request --reviewer=user", "/model gpt-a --reasoning=low"]);
  assert.equal(typed.length, 4);
  await assert.rejects(mgr.setMode("c", "Turbo"), /isn't one of Codex's access levels/);
});

test("Codex: its rollout's settings are what the view shows, over its footer and ADE's own commands", async () => {
  const { CodexProjector } = await import("../src/codex.ts");
  const mgr: any = new AgentManager();
  const labels: any[] = [];
  mgr.hc = { async call(m: string, p: any) { if (m === "terminal.label") labels.push(p.labels); return {}; } };
  mgr.sendNow = async () => ({ started: false });
  mgr.connected = true;
  const s: any = new Session("r", "codex", { id: "r", address: "t-r", cwd: "/tmp/p", state: "live", labels: { "ade-mode": "on-request", "ade-model": "gpt-x" }, created_ms: 0, status: { state: "idle" } } as any);
  s.projector = new CodexProjector();
  mgr.sessions.set("r", s);
  const footer = (line: string) => `› \n\n  ${line}`;
  // No settings line yet: the footer says it.
  mgr.noteScreen(s, footer("Model X · kr-x high · /tmp/x"));
  assert.equal(mgr.view(s).effort, "high");
  // Codex's own /permissions menu chose Read Only, and its effort and Plan mode are in the rollout.
  const settings = (t: unknown) => JSON.stringify({ type: "event_msg", payload: { type: "thread_settings_applied", thread_settings: t } });
  mgr.onLines(s, [settings({ approval_policy: "on-request", approvals_reviewer: "user", active_permission_profile: { id: ":read-only" }, reasoning_effort: "low", service_tier: "fast", collaboration_mode: { mode: "plan" } })]);
  let v = mgr.view(s);
  assert.deepEqual([v.modeLabel, v.effort, v.plan, v.fast], ["Read Only", "low", true, true]);
  assert.equal(s.term.labels["ade-mode"], "read-only");
  assert.ok(labels.some((l) => l["ade-mode"] === "read-only"));
  // A footer still showing what it showed before (drawn before the change) doesn't override it.
  mgr.noteScreen(s, footer("Model X · kr-x high · /tmp/x"));
  v = mgr.view(s);
  assert.deepEqual([v.effort, v.plan], ["low", true]);
  // A footer that changes does (an effort picked in Codex's own menu, written to the rollout later).
  mgr.noteScreen(s, footer("Model X · kr-x xhigh · /tmp/x"));
  assert.equal(mgr.view(s).effort, "xhigh");
  // A turn's context changes them again.
  mgr.onLines(s, [JSON.stringify({ type: "turn_context", payload: { effort: "medium", approval_policy: "on-request", approvals_reviewer: "auto_review", active_permission_profile: { id: ":workspace" }, collaboration_mode: { mode: "default" } } })]);
  v = mgr.view(s);
  assert.deepEqual([v.modeLabel, v.effort, v.plan], ["Approve for me", "medium", undefined]);
  // ⇧⇥ into Plan in the terminal: its footer says so before any rollout line does.
  mgr.noteScreen(s, "› \n\n  Plan mode (⇧tab to cycle)");
  assert.equal(mgr.view(s).plan, true);
  // An effort ADE just set holds over an older one the rollout still says, until it catches up.
  await mgr.setEffort("r", "high");
  mgr.onLines(s, [JSON.stringify({ type: "turn_context", payload: { effort: "medium", approval_policy: "never", active_permission_profile: { id: ":danger-full-access" } } })]);
  v = mgr.view(s);
  assert.deepEqual([v.effort, v.modeLabel], ["high", "Full Access"]);
});

test("Codex: slash commands it took show as command rows; /stop settles the background shells; a backtrack takes rows back", async () => {
  const { CodexProjector } = await import("../src/codex.ts");
  const mgr: any = new AgentManager();
  mgr.hc = { async call() { return {}; } };
  const typed: string[] = [];
  mgr.sendNow = async (_s: any, text: string) => (typed.push(text), { started: false });
  mgr.connected = true;
  const s: any = new Session("k", "codex", { id: "k", address: "t-k", cwd: "/tmp/p", state: "live", labels: { "ade-model": "gpt-a" }, created_ms: 0, status: { state: "idle" } } as any);
  s.projector = new CodexProjector();
  mgr.sessions.set("k", s);
  const line = (o: unknown) => JSON.stringify(o);
  mgr.onLines(s, [
    line({ type: "event_msg", payload: { type: "item_completed", item: { type: "UserMessage", id: "u1", content: [{ type: "text", text: "start the server" }] } } }),
    line({ type: "response_item", payload: { type: "function_call", call_id: "e1", name: "exec_command", arguments: JSON.stringify({ cmd: "npm run dev" }) } }),
    line({ type: "response_item", payload: { type: "function_call_output", call_id: "e1", output: "Process running with session ID 3\nOutput:\nready" } }),
  ]);
  assert.deepEqual(mgr.view(s).tasks?.map((t: any) => [t.kind, t.status]), [["shell", "running"]]);
  await mgr.setMode("k", "Read Only");
  await mgr.setEffort("k", "high");
  await mgr.send("k", "/compact");
  await mgr.send("k", "/tmp is full");
  const commands = () => [...s.items.values()].filter((it: any) => it.kind === "command").map((it: any) => it.text);
  assert.deepEqual(commands(), ["/permissions Read Only", "/model gpt-a --reasoning=high"]);
  // Mid-turn, /stop waits in the queue; its row comes when it is sent.
  s.term.status = { state: "working" };
  assert.deepEqual(await mgr.stopShells("k"), { queued: true });
  assert.equal(commands().length, 2);
  s.term.status = { state: "idle" };
  await mgr.sendQueuedNow("k", mgr.state.state.queue.k[0].key);
  assert.equal(typed.at(-1), "/stop");
  assert.deepEqual(commands().at(-1), "/stop");
  assert.deepEqual(mgr.view(s).tasks?.map((t: any) => [t.kind, t.status]), [["shell", "error"]]);
  // Command rows have ids of their own: a second /stop is a second row.
  await mgr.stopShells("k");
  assert.equal(commands().length, 4);
  assert.equal(new Set([...s.items.values()].map((it: any) => it.id)).size, s.items.size);
  await assert.rejects(mgr.stopShells("nope"));
  // Esc Esc in Codex took the turn back: its rows leave the chat.
  mgr.onLines(s, [line({ type: "event_msg", payload: { type: "thread_rolled_back", num_turns: 1 } })]);
  assert.ok(!s.items.has("u1") && !s.items.has("e1"));
});
