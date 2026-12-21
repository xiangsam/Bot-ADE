// Claude Code 2.1.35x: a compacted conversation goes on in a new transcript (`continued-in`), and
// an internal agent's SessionStart (agent_type set, no transcript) reaches the same hook file.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = mkdtempSync(join(process.env.ADE_TEST_TMP ?? tmpdir(), "ade-claude-cont-"));
process.env.ADE_HOME = join(root, "ade");
process.env.CLAUDE_CONFIG_DIR = join(root, "claude");
const { AgentManager, Session, claudeContinuedIn } = await import("../src/agents.ts");
const { sessionHookFile } = await import("../src/providers.ts");
const { claudeSlug } = await import("../src/claude.ts");

const A = "aaaaaaaa-0000-4000-8000-000000000001";
const B = "bbbbbbbb-0000-4000-8000-000000000002";
const X = "cccccccc-0000-4000-8000-000000000003";
const cwd = "/w/proj";
const dir = join(root, "claude", "projects", claudeSlug(cwd));
mkdirSync(dir, { recursive: true });
mkdirSync(join(root, "ade", "sessions"), { recursive: true });
const j = (o: unknown) => JSON.stringify(o);

function agent(mgr: any, sid: string) {
  const s: any = new Session("c1", "claude", { id: "t", address: "t", cwd, state: "live", labels: {}, created_ms: 0 } as any);
  s.sessionId = sid;
  s.createdMs = 0;
  mgr.sessions.set("c1", s);
  mgr.switchSession = (x: any, id: string) => (x.sessionId = id);
  return s;
}

test("claude: a continued-in record names where the conversation went on", () => {
  writeFileSync(join(dir, `${A}.jsonl`), [j({ type: "user", message: { role: "user", content: "hi" } }), j({ type: "continued-in", sessionId: A, continuedInSessionId: B })].join("\n") + "\n");
  assert.equal(claudeContinuedIn(join(dir, `${A}.jsonl`)), B);
  assert.equal(claudeContinuedIn(join(dir, "none.jsonl")), undefined);
});

test("claude: an internal agent's SessionStart (agent_type) doesn't move the agent off its conversation", () => {
  const mgr: any = new AgentManager();
  const s = agent(mgr, B);
  writeFileSync(join(dir, `${B}.jsonl`), j({ type: "user", message: { role: "user", content: "go on" } }) + "\n");
  writeFileSync(sessionHookFile("c1"), j({ session_id: X, source: "startup", agent_type: "claude", hook_event_name: "SessionStart" }));
  assert.equal(mgr.readSessionHook(s), false);
  assert.equal(s.sessionId, B);
  // A real one (/clear) still moves it.
  writeFileSync(sessionHookFile("c1"), j({ session_id: X, source: "clear", hook_event_name: "SessionStart" }));
  utimesSync(sessionHookFile("c1"), new Date(), new Date(Date.now() + 5000));
  assert.equal(mgr.readSessionHook(s), true);
  assert.equal(s.sessionId, X);
});

test("claude: an agent already taken to such a session finds its conversation again", () => {
  const mgr: any = new AgentManager();
  const s = agent(mgr, X);
  // A (older) went on in B, B is written to now.
  utimesSync(join(dir, `${A}.jsonl`), new Date(), new Date(Date.now() + 1000));
  utimesSync(join(dir, `${B}.jsonl`), new Date(), new Date(Date.now() + 500));
  writeFileSync(sessionHookFile("c1"), j({ session_id: X, source: "startup", agent_type: "claude" }));
  utimesSync(sessionHookFile("c1"), new Date(), new Date(Date.now() + 9000));
  mgr.readSessionHook(s);
  assert.equal(s.sessionId, B);
});
