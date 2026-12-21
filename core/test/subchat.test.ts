import { test } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { zstdCompressSync } from "node:zlib";
import { ClaudeProjector } from "../src/claude.ts";
import { CodexProjector } from "../src/codex.ts";
import { claudeSubagentFile, parseSubRef } from "../src/subchat.ts";
import { AgentManager, Session } from "../src/agents.ts";
import { JsonlTail } from "../src/tail.ts";

// Fixtures follow the real shapes (CC 2.1.35x, Codex 0.174) with made-up ids, paths and text.
const j = (o: unknown) => JSON.stringify(o);
const side = (o: any) => j({ isSidechain: true, agentId: "aaa111", ...o });
const notice = (call: string, status: string, result = "") =>
  `<task-notification>\n<task-id>bbb222</task-id>\n<tool-use-id>${call}</tool-use-id>\n<status>${status}</status>\n<summary>Agent "x" finished</summary>\n` +
  (result ? `<result>${result}</result>\n<usage><subagent_tokens>1200</subagent_tokens><tool_uses>3</tool_uses><duration_ms>4500</duration_ms></usage>\n` : "") +
  `</task-notification>`;

/** A sub-agent transcript: its prompt, a tool call, a nested Agent, its parent's message, a
 * compaction, request logs and hidden meta lines, and its reply. */
function sidechainLines(): string[] {
  return [
    side({ type: "user", uuid: "s0", parentUuid: null, message: { content: "Look at the parser" }, promptId: "p1" }),
    side({ type: "attachment", uuid: "s1", parentUuid: "s0", attachment: { type: "skill_listing" } }),
    j({ type: "api-request-blob", isSidechain: true, body: "x".repeat(5000) }),
    side({ type: "assistant", uuid: "s2", parentUuid: "s1", message: { model: "model-a", usage: { input_tokens: 10, output_tokens: 5 }, content: [{ type: "tool_use", id: "tu1", name: "Read", input: { file_path: "/tmp/x/parse.ts" } }] } }),
    side({ type: "user", uuid: "s3", parentUuid: "s2", message: { content: [{ type: "tool_result", tool_use_id: "tu1", content: "export const a = 1;" }] } }),
    side({ type: "assistant", uuid: "s4", parentUuid: "s3", message: { content: [{ type: "tool_use", id: "tu2", name: "Agent", input: { description: "Check tests", prompt: "p", subagent_type: "general-purpose" } }] } }),
    side({ type: "user", uuid: "s5", parentUuid: "s4", message: { content: [{ type: "tool_result", tool_use_id: "tu2", content: [{ type: "text", text: "Async agent launched successfully.\nagentId: ccc333 (internal ID x)" }] }] }, toolUseResult: { isAsync: true, status: "async_launched", agentId: "ccc333" } }),
    side({ type: "user", uuid: "s6", isMeta: true, message: { content: "[Image: source /tmp/x/a.png]" } }),
    side({ type: "user", uuid: "s7", isMeta: true, origin: { kind: "coordinator" }, message: { content: "The coordinator sent a message while you were working:\nAlso check the lexer" } }),
    side({ type: "user", uuid: "s8", isMeta: true, origin: { kind: "task-notification" }, message: { content: `[SYSTEM NOTIFICATION - NOT USER INPUT]\n${notice("tu2", "completed", "Tests pass")}` } }),
    side({ type: "system", subtype: "compact_boundary", uuid: "s9", parentUuid: null }),
    side({ type: "user", uuid: "s10", parentUuid: "s9", isCompactSummary: true, isVisibleInTranscriptOnly: true, message: { content: "This session is being continued from a previous conversation" } }),
    side({ type: "assistant", uuid: "s11", parentUuid: "s10", message: { stop_reason: "end_turn", content: [{ type: "text", text: "The parser is fine." }] } }),
  ];
}

test("sub-agent chat: a Claude sidechain transcript projects as its own chat", () => {
  const p = new ClaudeProjector({ sidechain: true });
  const items = new Map<string, any>();
  for (const l of sidechainLines()) for (const u of p.push(l).upserts) items.set(u.id, u);
  const shown = [...items.values()].map((it) => [it.kind, it.text ?? it.title, it.status, it.from].filter((x) => x !== undefined));
  assert.deepEqual(shown, [
    ["user", "Look at the parser"],
    ["tool", "Read parse.ts", "done"],
    // The nested sub-agent's row: settled by its notification, and it opens too.
    ["tool", "Agent · Check tests", "done"],
    ["user", "Also check the lexer", "parent"],
    ["system", "Conversation compacted"],
    ["assistant", "The parser is fine."],
  ]);
  const nested = items.get("tu2");
  assert.equal(nested.sub.ref, "claude:ccc333");
  assert.equal(nested.sub.type, "general-purpose");
  assert.equal(nested.sub.tokens, 1200);
  assert.equal(nested.result, "Tests pass");
  assert.equal(p.usage?.model, "model-a");
  // The main thread's projector shows none of a sidechain.
  const main = new ClaudeProjector();
  assert.equal(sidechainLines().flatMap((l) => main.push(l).upserts).length, 0);
});

test("sub-agent chat: the parent's Agent row names its sub-agent; its notice settles it", () => {
  const p = new ClaudeProjector();
  p.push(j({ type: "assistant", uuid: "a", message: { content: [{ type: "tool_use", id: "ag", name: "Agent", input: { description: "Review", prompt: "x", subagent_type: "Explore" } }] } }));
  // The result's text names it when toolUseResult doesn't.
  const r = p.push(j({ type: "user", uuid: "u", message: { content: [{ type: "tool_result", tool_use_id: "ag", content: [{ type: "text", text: "Async agent launched successfully.\nagentId: ddd444 (internal ID y)" }] }] } }));
  assert.deepEqual((r.upserts[0] as any).sub, { ref: "claude:ddd444", type: "Explore" });
  const k = p.push(j({ type: "user", uuid: "n", message: { content: notice("ag", "killed") } }));
  assert.deepEqual([(k.upserts[0] as any).status, (k.upserts[0] as any).result], ["error", "Stopped"]);
  assert.deepEqual(parseSubRef("claude:ddd444"), { provider: "claude", id: "ddd444" });
  assert.equal(parseSubRef("claude:../../etc"), undefined, "no paths in a ref");
});

test("sub-agent chat: a ref resolves to its file, a workflow's agent and a nested one included", () => {
  const root = mkdtempSync(join(tmpdir(), "ade-subchat-"));
  const session = join(root, "sess.jsonl");
  const sub = join(root, "sess", "subagents");
  const wf = join(sub, "workflows", "wf_run1");
  mkdirSync(wf, { recursive: true });
  writeFileSync(join(sub, "agent-aaa111.jsonl"), "");
  writeFileSync(join(sub, "agent-ccc333.meta.json"), j({ parentAgentId: "aaa111", spawnDepth: 2 }));
  writeFileSync(join(wf, "agent-eee555.jsonl"), "");
  assert.equal(claudeSubagentFile(session, "aaa111"), join(sub, "agent-aaa111.jsonl"));
  // Its meta file is written first: the transcript to wait for.
  assert.equal(claudeSubagentFile(session, "ccc333"), join(sub, "agent-ccc333.jsonl"));
  assert.equal(claudeSubagentFile(session, "eee555"), join(wf, "agent-eee555.jsonl"));
  assert.equal(claudeSubagentFile(session, "eee555", [wf]), join(wf, "agent-eee555.jsonl"));
  assert.equal(claudeSubagentFile(session, "fff666"), undefined);
  rmSync(root, { recursive: true, force: true });
});

test("sub-agent chat: Codex spawn_agent is an Agent row that runs until its child ends", () => {
  const p = new CodexProjector();
  const ev = (item: any) => j({ type: "event_msg", payload: { type: "item_completed", thread_id: "parent-1", item } });
  const rows = (l: string) => p.push(l).upserts as any[];
  const call = rows(j({ type: "response_item", payload: { type: "function_call", name: "spawn_agent", namespace: "collaboration", call_id: "call_9", arguments: j({ task_name: "draft_svg", fork_turns: "all", message: "gAAAAAB-encrypted" }) } }))[0];
  assert.deepEqual([call.title, call.detail, call.status], ["Agent · draft_svg", undefined, "running"]);
  const started = rows(ev({ type: "SubAgentActivity", id: "call_9", kind: "started", agent_thread_id: "0000-child-1", agent_path: "/root/draft_svg", model: "model-b" }))[0];
  assert.deepEqual(started.sub, { ref: "codex:0000-child-1", name: "/root/draft_svg", type: undefined });
  // Its output only says it was spawned: still running.
  assert.equal(rows(j({ type: "response_item", payload: { type: "function_call_output", call_id: "call_9", output: j({ task_name: "/root/draft_svg" }) } })).length, 0);
  // An interrupted parent turn leaves a started child alone.
  p.push(j({ type: "event_msg", payload: { type: "turn_aborted" } }));
  const done = rows(ev({ type: "SubAgentActivity", id: "subagent-completed-t1", kind: "completed", agent_thread_id: "0000-child-1", agent_path: "/root/draft_svg" }))[0];
  assert.equal(done.status, "done");
  const answer = rows(j({ type: "response_item", payload: { type: "agent_message", author: "/root/draft_svg", recipient: "/root", content: [{ type: "input_text", text: "Message Type: FINAL_ANSWER\nTask name: /root\nSender: /root/draft_svg\nPayload:\nDrew it." }] } }))[0];
  assert.deepEqual([answer.status, answer.result], ["done", "Drew it."]);
});

test("sub-agent chat: Codex 0.179's sub-agent runs again when given more, and stops when interrupted", () => {
  const p = new CodexProjector();
  const ev = (item: any) => j({ type: "event_msg", payload: { type: "item_completed", thread_id: "parent-1", item } });
  const rows = (l: string) => p.push(l).upserts as any[];
  rows(j({ type: "response_item", payload: { type: "function_call", name: "spawn_agent", namespace: "collaboration", call_id: "call_1", arguments: j({ task_name: "sleeper", message: "sleep 300" }) } }));
  rows(ev({ type: "SubAgentActivity", id: "call_1", kind: "started", agent_thread_id: "0000-child-2", agent_path: "/root/sleeper" }));
  assert.equal(rows(ev({ type: "SubAgentActivity", id: "subagent-completed-1", kind: "completed", agent_thread_id: "0000-child-2", agent_path: "/root/sleeper" }))[0].status, "done");
  // send_input to it: running again.
  const again = rows(ev({ type: "SubAgentActivity", id: "call_2", kind: "interacted", agent_thread_id: "0000-child-2", agent_path: "/root/sleeper" }))[0];
  assert.deepEqual([again.id, again.status], ["call_1", "running"]);
  // interrupt_agent: stopped (the menu and the sheet follow the row's status).
  const stopped = rows(ev({ type: "SubAgentActivity", id: "call_3", kind: "interrupted", agent_thread_id: "0000-child-2", agent_path: "/root/sleeper" }))[0];
  assert.deepEqual([stopped.id, stopped.status, stopped.result], ["call_1", "error", "Interrupted"]);
});

test("sub-agent chat: a forked Codex child skips its parent's replayed turn", () => {
  const p = new CodexProjector({ child: true });
  const meta = (id: string) => j({ type: "session_meta", payload: { id, cwd: "/tmp/x" } });
  const lines = [
    meta("child-1"),
    meta("parent-1"),
    j({ type: "event_msg", payload: { type: "item_completed", item: { type: "UserMessage", id: "pu", content: [{ type: "text", text: "the parent's prompt" }] } } }),
    j({ type: "event_msg", payload: { type: "turn_aborted" } }),
    j({ type: "event_msg", payload: { type: "task_started", turn_attribution: { turn_trigger: "composer", initiating_agent_path: "/root" } } }),
    j({ type: "response_item", payload: { type: "agent_message", author: "/root", recipient: "/root/draft_svg", content: [{ type: "input_text", text: "Message Type: NEW_TASK\nPayload:\ngAAAAB-encrypted" }] } }),
    j({ type: "response_item", payload: { type: "message", role: "assistant", id: "m1", content: [{ type: "output_text", text: "On it." }] } }),
  ];
  const out = lines.flatMap((l) => p.push(l).upserts) as any[];
  assert.deepEqual(out.map((u) => [u.kind, u.text]), [["user", "Task from /root"], ["assistant", "On it."]]);
});

/** A manager with one ended Claude agent whose transcript is `file`. */
async function managerWith(dir: string, lines: string[]) {
  const file = join(dir, "sess.jsonl");
  writeFileSync(file, lines.map((l) => l + "\n").join(""));
  const mgr = new AgentManager();
  const s = new Session("e", "claude", { id: "t", address: "t", cwd: dir, state: "finished", labels: {} } as any);
  (mgr as any).sessions.set("e", s);
  const { PROVIDERS } = await import("../src/providers.ts");
  s.projector = PROVIDERS.claude.projector();
  s.tail = new JsonlTail(file, (ls) => (mgr as any).onLines(s, ls));
  s.tail.poll();
  return { mgr, s, file };
}

test("sub-agent chat: the route opens a sub-agent's chat, follows it while open, and lets go on close", async () => {
  const dir = mkdtempSync(join(tmpdir(), "ade-subroute-"));
  const sub = join(dir, "sess", "subagents");
  mkdirSync(sub, { recursive: true });
  const { mgr } = await managerWith(dir, [
    j({ type: "assistant", uuid: "a", parentUuid: null, message: { content: [{ type: "tool_use", id: "ag", name: "Agent", input: { description: "Review the parser", prompt: "p", subagent_type: "general-purpose" } }] } }),
    j({ type: "user", uuid: "u", parentUuid: "a", message: { content: [{ type: "tool_result", tool_use_id: "ag", content: [{ type: "text", text: "Async agent launched successfully." }] }] }, toolUseResult: { status: "async_launched", agentId: "aaa111" } }),
  ]);
  writeFileSync(join(sub, "agent-aaa111.meta.json"), j({ agentType: "general-purpose", description: "Review the parser", toolUseId: "ag", spawnDepth: 1, model: "model-a" }));
  const big = "y".repeat(6000);
  const lines = sidechainLines();
  lines.splice(4, 1, side({ type: "user", uuid: "s3", parentUuid: "s2", message: { content: [{ type: "tool_result", tool_use_id: "tu1", content: big }] } }));
  writeFileSync(join(sub, "agent-aaa111.jsonl"), lines.slice(0, 5).map((l) => l + "\n").join(""));

  const events: any[] = [];
  mgr.on("chat.items", (d) => events.push(["items", d]));
  mgr.on("chat.reset", (d) => events.push(["reset", d]));
  const r = mgr.openSubagent("e", "claude:aaa111");
  assert.equal(r.key, "e/sub/claude:aaa111");
  assert.equal(r.title, "Review the parser");
  assert.deepEqual([r.sub.type, r.sub.model, r.sub.depth, r.sub.status, r.sub.missing], ["general-purpose", "model-a", 1, "running", false]);
  assert.deepEqual(r.items.map((i: any) => i.kind), ["user", "tool"]);
  // Show All in the sheet: chat.output takes the key.
  assert.deepEqual(mgr.toolOutput(r.key, "tu1"), { text: big, kept: true });
  // It grows while open: the new rows come as chat.items with the key as id.
  appendFileSync(join(sub, "agent-aaa111.jsonl"), lines.slice(5).map((l) => l + "\n").join(""));
  await new Promise((res) => setTimeout(res, 1300));
  const grew = events.filter(([k, d]) => k === "items" && d.id === r.key).flatMap(([, d]) => d.items.map((i: any) => i.id));
  assert.ok(grew.includes("tu2") && grew.includes("s11:0"), `new rows ${grew}`);
  // A page before the window.
  assert.deepEqual(mgr.subagentPage(r.key, "s0").items, []);
  // Closed: the kept output is let go, and nothing more is followed.
  mgr.closeSubagent(r.key);
  assert.throws(() => mgr.subagentPage(r.key), /isn't open/);
  assert.throws(() => mgr.toolOutput(r.key, "tu1"));
  rmSync(dir, { recursive: true, force: true });
});

test("sub-agent chat: a workflow's agent opens from the run's folder; a missing file waits", async () => {
  const dir = mkdtempSync(join(tmpdir(), "ade-subwf-"));
  const wfDir = join(dir, "sess", "subagents", "workflows", "wf_run1");
  mkdirSync(wfDir, { recursive: true });
  const { mgr, s } = await managerWith(dir, []);
  s.upsert({ id: "wf", kind: "tool", name: "Workflow", title: "Review", status: "running", workflow: { name: "Review", status: "running", dir: wfDir, runId: "wf_run1", phases: [], agents: [{ id: "eee555", label: "research:parser", phase: "Research", state: "running" }] } });
  writeFileSync(join(wfDir, "agent-eee555.jsonl"), side({ type: "user", uuid: "w0", parentUuid: null, message: { content: "Research the parser" } }) + "\n");
  const r = mgr.openSubagent("e", "claude:eee555");
  assert.deepEqual([r.title, r.sub.phase, r.sub.name, r.sub.status], ["research:parser", "Research", "Review", "running"]);
  assert.deepEqual(r.items.map((i: any) => i.text), ["Research the parser"]);
  mgr.closeSubagent(r.key);

  // Not written yet: an empty chat that says so, and a reset once the file comes.
  const events: any[] = [];
  mgr.on("chat.reset", (d) => events.push(d));
  const m = mgr.openSubagent("e", "claude:ggg777");
  assert.deepEqual([m.items.length, m.sub.missing], [0, true]);
  writeFileSync(join(dir, "sess", "subagents", "agent-ggg777.jsonl"), side({ type: "user", uuid: "g0", parentUuid: null, message: { content: "Late start" } }) + "\n");
  await new Promise((res) => setTimeout(res, 1300));
  const reset = events.find((d) => d.id === m.key);
  assert.ok(reset, "a reset came");
  assert.deepEqual([reset.items.map((i: any) => i.text), reset.sub.missing], [["Late start"], false]);
  mgr.closeSubagent(m.key);
  assert.throws(() => mgr.openSubagent("e", "nope"), /can open/);
  rmSync(dir, { recursive: true, force: true });
});

test("sub-agent chat: a finished Codex child is read from its packed rollout", async () => {
  const home = mkdtempSync(join(tmpdir(), "ade-subcodex-"));
  const day = join(home, "sessions", "2026", "01", "02");
  mkdirSync(day, { recursive: true });
  const was = process.env.CODEX_HOME;
  process.env.CODEX_HOME = home;
  try {
    const body = [
      j({ type: "session_meta", payload: { id: "0000-child-2", cwd: "/tmp/x" } }),
      j({ type: "event_msg", payload: { type: "task_started", turn_attribution: { initiating_agent_path: "/root" } } }),
      j({ type: "response_item", payload: { type: "message", role: "assistant", id: "m1", content: [{ type: "output_text", text: "Done drawing." }] } }),
    ].join("\n");
    writeFileSync(join(day, "rollout-2026-01-02T00-00-00-0000-child-2.jsonl.zst"), zstdCompressSync(Buffer.from(body)));
    const mgr = new AgentManager();
    (mgr as any).sessions.set("c", new Session("c", "codex", { id: "t", address: "t", cwd: "/tmp/x", state: "finished", labels: {} } as any));
    const r = mgr.openSubagent("c", "codex:0000-child-2");
    assert.deepEqual(r.items.map((i: any) => i.text), ["Done drawing."]);
    mgr.closeSubagent(r.key);
  } finally {
    if (was === undefined) delete process.env.CODEX_HOME;
    else process.env.CODEX_HOME = was;
    rmSync(home, { recursive: true, force: true });
  }
});
