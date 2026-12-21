// Shepherd keeps each agent's terminal record itself: herdr-core forgetting a finished terminal
// doesn't take the agent out of the list; archiving does.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = mkdtempSync(join(process.env.ADE_TEST_TMP ?? tmpdir(), "ade-kept-"));
process.env.ADE_HOME = join(root, "ade");
mkdirSync(join(root, "ade", "sessions"), { recursive: true });
const { AgentManager, Session, L } = await import("../src/agents.ts");
const { sessionHookFile } = await import("../src/providers.ts");

const labels = (id: string, provider = "claude") => ({ [L.kind]: "agent", [L.id]: id, [L.provider]: provider, [L.session]: `s-${id}` });
const removed = (mgr: any, address: string) => mgr.onEvent({ method: "event", params: { type: "removed", terminal: address } });

test("kept: an agent's terminal is recorded, and stays when herdr-core forgets it", () => {
  const mgr: any = new AgentManager();
  mgr.connected = true;
  const s = new Session("a1", "claude", { address: "t7", cwd: "/w", state: "finished", labels: labels("a1"), created_ms: 5, finished_ms: 9, exit_code: 0 } as any);
  mgr.sessions.set("a1", s);
  mgr.keepAgents();
  assert.deepEqual(mgr.state.state.kept.a1, { address: "t7", cwd: "/w", labels: labels("a1"), created_ms: 5, finished_ms: 9, exit_code: 0 });
  removed(mgr, "t7");
  assert.ok(mgr.sessions.has("a1"));
  // A live one whose terminal goes is ended, not gone.
  const live = new Session("a2", "pi", { address: "t8", cwd: "/w", state: "live", labels: labels("a2", "pi") } as any);
  mgr.sessions.set("a2", live);
  mgr.keepAgents();
  removed(mgr, "t8");
  assert.equal(mgr.sessions.get("a2").term.state, "finished");
});

test("kept: after a restart, kept agents with no terminal come back ended; archived ones don't", () => {
  const mgr: any = new AgentManager();
  mgr.state.state.kept = {
    b1: { address: "t9", cwd: "/w", labels: labels("b1", "codex"), created_ms: 1, finished_ms: 2 },
    b2: { address: "t10", cwd: "/w", labels: labels("b2") },
  };
  mgr.state.state.archived = [{ id: "b2" }];
  mgr.restoreKept();
  const b1 = mgr.sessions.get("b1");
  assert.deepEqual([b1.provider, b1.term.state, b1.sessionId, b1.term.cwd], ["codex", "finished", "s-b1", "/w"]);
  assert.equal(mgr.sessions.has("b2"), false);
  assert.equal(mgr.state.state.kept.b2, undefined);
});

test("kept: agents lost before Shepherd kept records come back from their CLI's last session report", () => {
  const mgr: any = new AgentManager();
  const transcript = join(root, "c1.jsonl");
  writeFileSync(transcript, "{}\n");
  const piFile = join(root, ".pi", "agent", "sessions", "--w--", "x_c2.jsonl");
  mkdirSync(join(piFile, ".."), { recursive: true });
  writeFileSync(piFile, JSON.stringify({ type: "session", cwd: "/w/pi" }) + "\n");
  writeFileSync(sessionHookFile("c1"), JSON.stringify({ session_id: "sc1", transcript_path: transcript, cwd: "/w/c", model: "m1" }));
  writeFileSync(sessionHookFile("c2"), JSON.stringify({ session_id: "sc2", transcript_path: piFile }));
  // An internal agent's report, and one whose transcript is gone: not rebuilt.
  writeFileSync(sessionHookFile("c3"), JSON.stringify({ session_id: "sc3", transcript_path: transcript, cwd: "/w", agent_type: "claude" }));
  writeFileSync(sessionHookFile("c4"), JSON.stringify({ session_id: "sc4", transcript_path: join(root, "none.jsonl"), cwd: "/w" }));
  mgr.state.state.asleep = ["c1", "c2"];
  mgr.state.state.seenTurn = { c3: 1, c4: 1 };
  mgr.recoverFromHooks();
  mgr.restoreKept();
  const c1 = mgr.sessions.get("c1");
  const c2 = mgr.sessions.get("c2");
  assert.deepEqual([c1.provider, c1.sessionId, c1.term.cwd, c1.term.labels[L.model], c1.term.state], ["claude", "sc1", "/w/c", "m1", "finished"]);
  assert.deepEqual([c2.provider, c2.sessionId, c2.term.cwd], ["pi", "sc2", "/w/pi"]);
  assert.equal(mgr.sessions.has("c3"), false);
  assert.equal(mgr.sessions.has("c4"), false);
});
