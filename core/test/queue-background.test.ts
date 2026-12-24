// A queued message waits for the turn's end; Claude Code keeps a turn open (reporting working)
// while its background sub-agents or shells run, though its prompt takes messages meanwhile.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.ADE_HOME = mkdtempSync(join(process.env.ADE_TEST_TMP ?? tmpdir(), "ade-queue-bg-"));
const { AgentManager, Session } = await import("../src/agents.ts");

function rig() {
  const mgr: any = new AgentManager();
  mgr.hc = { async call() { return {}; } };
  mgr.connected = true;
  const sent: string[] = [];
  mgr.send = async (_id: string, text: string) => void sent.push(text);
  const s: any = new Session("a", "claude", { id: "a", address: "t-a", cwd: "/tmp/p", state: "live", labels: { "ade-session": "sid" }, created_ms: 0, status: { state: "working" } } as any);
  s.projector = { background: new Set<string>() };
  mgr.sessions.set("a", s);
  mgr.state.state.queue = { a: [{ key: "k", text: "looks fine", images: [], ms: Date.now() }] };
  const flush = () => {
    s.lastLinesMs = Date.now() - 3000;
    mgr.followBackgroundWaits();
    s.restSince = Date.now() - 2000;
    mgr.followQueues();
  };
  return { mgr, s, sent, flush };
}

test("a queued message goes while Claude Code only waits on its background sub-agents", async () => {
  const r = rig();
  r.s.upsert({ id: "u", kind: "user", text: "keep them alive" });
  r.s.upsert({ id: "ag", kind: "tool", name: "Agent", title: "Agent · A", status: "running" });
  r.s.projector.background.add("ag");
  // The launch, before the reply: still mid-turn.
  r.flush();
  assert.deepEqual(r.sent, []);
  r.s.upsert({ id: "x", kind: "assistant", text: "Both started; I'll report when they finish." });
  // Quiet for a moment only: still mid-turn as far as anyone can tell.
  r.s.lastLinesMs = Date.now();
  r.mgr.followBackgroundWaits();
  assert.equal(r.mgr.viewState(r.s), "working");
  r.flush();
  // Its prompt is open, as the terminal shows: done, and the queued message goes.
  assert.equal(r.mgr.viewState(r.s), "done");
  await new Promise((f) => setImmediate(f));
  assert.deepEqual(r.sent, ["looks fine"]);
  // The sub-agent ends and Claude takes the turn up again: working once more.
  r.s.upsert({ id: "ag", kind: "tool", name: "Agent", title: "Agent · A", status: "done" });
  r.flush();
  assert.equal(r.mgr.viewState(r.s), "working");
});

test("a foreground tool still running, or nothing in the background, keeps the message queued", () => {
  const r = rig();
  r.s.upsert({ id: "u", kind: "user", text: "go" });
  r.s.upsert({ id: "ag", kind: "tool", name: "Agent", title: "Agent · A", status: "running" });
  r.s.projector.background.add("ag");
  r.s.upsert({ id: "b", kind: "tool", name: "Bash", title: "npm test", status: "running" });
  r.s.upsert({ id: "x", kind: "assistant", text: "Tests running." });
  r.flush();
  assert.deepEqual(r.sent, []);
  assert.equal(r.mgr.viewState(r.s), "working");
  const q = rig();
  q.s.upsert({ id: "u", kind: "user", text: "go" });
  q.s.upsert({ id: "x", kind: "assistant", text: "Thinking it over…" });
  q.flush();
  assert.deepEqual(q.sent, []);
});

test("a resumed CLI's transcript that never says a shell ended: it ended with the CLI before it", () => {
  const r = rig();
  const started = Date.parse("2026-12-24T10:00:00Z");
  r.s.term.created_ms = started;
  const shell = (id: string, ms: number) => r.s.upsert({ id, kind: "tool", name: "exec_command", title: id, status: "running", bg: "shell", ts: new Date(ms).toISOString() });
  shell("old", started - 60_000);
  shell("new", started + 60_000);
  r.mgr.housekeeping();
  assert.deepEqual([r.s.items.get("old").status, r.s.items.get("new").status], ["error", "running"]);
});

test("Stop Background Terminals on a Pi that works: the rows of what ended stop at once", async () => {
  const r = rig();
  r.s.provider = "pi";
  r.mgr.hc = { async call(_m: string, p: any) { if (p.terminal === "t2") throw new Error("no"); return {}; } };
  const shell = (id: string, term: string) => r.s.upsert({ id, kind: "tool", name: "background_run", title: id, status: "running", bg: "shell", term });
  shell("one", "t1");
  shell("two", "t2");
  await r.mgr.stopShells("a");
  assert.deepEqual([r.s.items.get("one").status, r.s.items.get("one").result, r.s.items.get("two").status], ["error", "Stopped", "running"]);
});
