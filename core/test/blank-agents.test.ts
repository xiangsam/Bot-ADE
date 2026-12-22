// A new session no one has written to is "blank": the sidebar leaves it out, and leaving it
// drops it without an archive entry. One that got a message stays.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = mkdtempSync(join(process.env.ADE_TEST_TMP ?? tmpdir(), "ade-blank-"));
process.env.ADE_HOME = join(root, "ade");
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
