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
  assert.deepEqual(await mgr.setMode("c", "Full Access"), { mode: "Full Access" });
  assert.deepEqual(await mgr.setEffort("c", "high"), { effort: "high" });
  assert.deepEqual(typed, [
    "/permissions :read-only",
    "/permissions :workspace --approval-policy=on-request --reviewer=auto_review",
    "/permissions :danger-full-access --approval-policy=never",
    "/model gpt-a --reasoning=high",
  ]);
  const v = mgr.view(s);
  assert.deepEqual([v.modeLabel, v.effort, s.term.labels["ade-mode"]], ["Full Access", "high", "full-access"]);
  // Mid-turn: into the queue, not typed into a CLI that refuses it.
  s.term.status = { state: "working" };
  assert.deepEqual(await mgr.setMode("c", "Ask for approval"), { mode: "Ask for approval", queued: true });
  assert.deepEqual(await mgr.setEffort("c", "low"), { effort: "low", queued: true });
  assert.deepEqual(mgr.state.state.queue.c.map((m: any) => m.text), ["/permissions :workspace --approval-policy=on-request --reviewer=user", "/model gpt-a --reasoning=low"]);
  assert.equal(typed.length, 4);
  await assert.rejects(mgr.setMode("c", "Turbo"), /isn't one of Codex's access levels/);
});
