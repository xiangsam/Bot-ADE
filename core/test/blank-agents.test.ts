// A new session no one has written to is "blank": the sidebar leaves it out, and leaving it
// drops it without an archive entry. One that got a message stays.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = mkdtempSync(join(process.env.ADE_TEST_TMP ?? tmpdir(), "ade-blank-"));
process.env.ADE_HOME = join(root, "ade");
process.env.CLAUDE_CONFIG_DIR = join(root, "claude");
mkdirSync(join(root, "ade", "sessions"), { recursive: true });
const { AgentManager, Session, L } = await import("../src/agents.ts");

const labels = (id: string, provider = "claude", extra: Record<string, string> = {}) => ({ [L.kind]: "agent", [L.id]: id, [L.provider]: provider, ...extra });
function manager() {
  const mgr: any = new AgentManager();
  const calls: string[] = [];
  mgr.hc = { call: async (m: string, p: any) => (calls.push(`${m} ${p.terminal}`), {}) };
  mgr.connected = true;
  return { mgr, calls };
}
const add = (mgr: any, id: string, provider = "claude", extra: Record<string, string> = {}, created_ms = Date.now()) => {
  const s = new Session(id, provider as any, { address: `t-${id}`, cwd: "/w", state: "live", labels: labels(id, provider, extra), created_ms } as any);
  mgr.sessions.set(id, s);
  return s;
};

test("blank: a coding agent with no message is blank; a terminal, a bot or a titled one isn't", () => {
  const { mgr } = manager();
  assert.equal(mgr.view(add(mgr, "a1")).blank, true);
  assert.equal(mgr.view(add(mgr, "a2", "shell")).blank, undefined);
  assert.equal(mgr.view(add(mgr, "a3", "claude", { [L.role]: "bot" })).blank, undefined);
  assert.equal(mgr.view(add(mgr, "a4", "codex", { [L.dispatcher]: "x" })).blank, undefined);
  const named = add(mgr, "a5", "pi");
  named.customTitle = "Mine";
  assert.equal(mgr.view(named).blank, undefined);
  const queued = add(mgr, "a6");
  mgr.state.state.queue = { a6: [{ id: "q", text: "hi" }] };
  assert.equal(mgr.view(queued).blank, undefined);
  // Sent to, before its transcript shows the message.
  const sent = add(mgr, "a7");
  sent.written = true;
  assert.equal(mgr.view(sent).blank, undefined);
});

test("blank: discard drops a blank agent without an archive entry, and keeps one with a message", async () => {
  const { mgr, calls } = manager();
  add(mgr, "b1");
  const told = add(mgr, "b2");
  told.title = "Fix the build";
  assert.deepEqual(await mgr.discardBlank("b1"), { discarded: true });
  assert.deepEqual(calls, ["terminal.kill t-b1", "terminal.rm t-b1"]);
  assert.equal(mgr.state.state.archived.length, 0);
  assert.deepEqual(await mgr.discardBlank("b2"), { discarded: false });
  assert.deepEqual(await mgr.discardBlank("nope"), { discarded: false });
});

test("blank: housekeeping drops a blank agent left a day, not a fresh one", async () => {
  const { mgr, calls } = manager();
  add(mgr, "c1", "claude", {}, Date.now() - 25 * 3600_000);
  add(mgr, "c2");
  mgr.dropStaleBlanks();
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(calls, ["terminal.kill t-c1", "terminal.rm t-c1"]);
});

test("blank: a core just started keeps the agents whose transcripts it hasn't read, and those that lost theirs", async () => {
  const { claudeTranscriptPath } = await import("../src/claude.ts");
  const { mgr, calls } = manager();
  mgr.state.state.kept = {};
  const sid = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
  const T = Date.now();
  const found = (n: number, live = false) =>
    mgr.adopt({ address: `t-d${n}`, cwd: "/w", state: live ? "live" : "finished", created_ms: T - 30 * 3600_000, finished_ms: T - 29 * 3600_000, exit_code: 0, status: live ? { state: "idle" } : null, labels: labels(`d${n}`, "claude", { [L.session]: sid(n) }) });
  for (const n of [1, 2, 3, 4]) {
    const p = claudeTranscriptPath("/w", sid(n));
    mkdirSync(join(p, ".."), { recursive: true });
    writeFileSync(p, `${JSON.stringify({ type: "user", uuid: `u${n}`, sessionId: sid(n), timestamp: new Date(T).toISOString(), message: { role: "user", content: `Task ${n}` } })}\n`);
  }
  for (const n of [1, 2, 3]) found(n);
  found(4, true);
  // One nobody ever wrote to has no transcript: still dropped.
  found(5);
  // The app leaves one it was told is new: it stays, and the app hears of it again.
  assert.equal(mgr.view(mgr.sessions.get("d1")).blank, undefined);
  assert.deepEqual(await mgr.discardBlank("d1"), { discarded: false });
  mgr.dropStaleBlanks();
  await new Promise((r) => setTimeout(r, 200));
  assert.deepEqual([...mgr.sessions.keys()], ["d1", "d2", "d3", "d4"]);
  assert.deepEqual(calls.filter((c) => /kill|rm/.test(c)), ["terminal.rm t-d5"]);
  mgr.keepAgents();
  assert.equal(mgr.state.state.kept.d1.used, true);
  // Its transcript gone (Claude Code deletes old ones), after another start.
  for (const s of mgr.sessions.values()) s.tail?.stop();
  mgr.sessions.clear();
  rmSync(claudeTranscriptPath("/w", sid(1)));
  found(1);
  mgr.dropStaleBlanks();
  await new Promise((r) => setTimeout(r, 50));
  assert.ok(mgr.sessions.has("d1"));
  for (const s of mgr.sessions.values()) s.tail?.stop();
});

test("blank: any sign of use is enough for one from before that was kept; a message during a discard saves it", async () => {
  const { mgr } = manager();
  mgr.state.state.kept = {};
  const old = Date.now() - 30 * 3600_000;
  add(mgr, "e1", "codex", {}, old).term.turn = 2;
  add(mgr, "e2", "claude", {}, old);
  mgr.state.state.seenTurn = { e2: 1 };
  add(mgr, "e3", "claude", {}, old).upsert({ id: "r1", kind: "assistant", text: "Done." } as any);
  add(mgr, "e4", "claude", {}, old);
  mgr.dropStaleBlanks();
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual([...mgr.sessions.keys()], ["e1", "e2", "e3"]);
  const s = add(mgr, "e5");
  mgr.hc.call = async (m: string) => (m === "terminal.kill" && (s.written = true), {});
  assert.deepEqual(await mgr.discardBlank("e5"), { discarded: false });
  assert.ok(mgr.sessions.has("e5"));
});

test("blank: a transcript that couldn't be read says nothing about use; an empty one is no use", async () => {
  const { JsonlTail } = await import("../src/tail.ts");
  const p = join(root, "t.jsonl");
  writeFileSync(p, "{}\n");
  const bad = new JsonlTail(p, () => {
    throw new Error("no");
  });
  assert.equal(bad.unread, true);
  bad.poll();
  bad.poll();
  assert.equal(bad.unread, true);
  writeFileSync(p, "");
  const empty = new JsonlTail(p, () => {});
  empty.poll();
  assert.equal(empty.unread, false);
  assert.equal(new JsonlTail(join(root, "none"), () => {}).unread, false);
});
