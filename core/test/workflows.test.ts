import { test } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ClaudeProjector } from "../src/claude.ts";
import { parseTaskNotification } from "../src/notifications.ts";
import { ClaudeWorkflows, parseWorkflowMeta } from "../src/workflows.ts";
import { mergeWorkflow } from "../src/agents.ts";
import type { ChatItem } from "../src/chat.ts";

// Built from the shapes Claude Code writes (ids, paths and text are made up).
const j = (o: unknown) => JSON.stringify(o);
const SCRIPT = `export const meta = {
  name: 'review-changes',
  description: 'Four reviewers, each followed by a verifier',
  phases: [
    { title: 'Review', detail: 'functional, design, UX, performance' },
    { title: "Verify", detail: "one verifier per reviewer" },
  ],
}
export default async function run({ agent }) { return agent('x', { label: 'name: nope' }) }`;

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "ade-wf-"));
  const S = join(root, "sess");
  const dir = join(S, "subagents", "workflows", "wf_0000-aaa");
  mkdirSync(dir, { recursive: true });
  mkdirSync(join(S, "workflows"), { recursive: true });
  return { root, S, dir };
}

const launch = (dir: string) => [
  j({ type: "call-started", toolUseId: "toolu_WF", name: "Workflow", input: { script: SCRIPT } }),
  j({ type: "assistant", uuid: "a1", parentUuid: "u0", timestamp: "2026-01-01T00:00:00.000Z", message: { content: [{ type: "tool_use", id: "toolu_WF", name: "Workflow", input: { script: SCRIPT } }] } }),
  j({
    type: "user", uuid: "u1", parentUuid: "a1", timestamp: "2026-01-01T00:00:01.000Z",
    message: { role: "user", content: [{ tool_use_id: "toolu_WF", type: "tool_result", is_error: false, content: `Workflow launched in background. Task ID: wtask1\nSummary: Review the diff\nTranscript dir: ${dir}\nRun ID: wf_0000-aaa\n\nYou will be notified when it completes.` }] },
    toolUseResult: { status: "async_launched", taskId: "wtask1", taskType: "local_workflow", workflowName: "review-changes", runId: "wf_0000-aaa", summary: "Review the diff", transcriptDir: dir, scriptPath: "/tmp/x/review-changes-wf_0000-aaa.js" },
  }),
];

const note = (status: string, result: string, id = "toolu_WF", usage = "<usage><agent_count>2</agent_count><agents_done>2</agents_done><agents_error>0</agents_error><subagent_tokens>1234</subagent_tokens><tool_uses>9</tool_uses><duration_ms>65000</duration_ms></usage>") =>
  `<task-notification>\n<task-id>wtask1</task-id>\n<tool-use-id>${id}</tool-use-id>\n<output-file>/tmp/x/tasks/wtask1.output</output-file>\n<status>${status}</status>\n<summary>Dynamic workflow "Review the diff" ${status}</summary>\n${result}\n${usage}\n</task-notification>`;

const notification = (text: string, uuid = "u9") =>
  j({ type: "user", uuid, parentUuid: "u1", isSidechain: false, promptSource: "system", turnOrigin: "task_notification", origin: { kind: "task-notification" }, message: { role: "user", content: text } });

function feed(p: ClaudeProjector, lines: string[]): ChatItem[] {
  const out: ChatItem[] = [];
  for (const l of lines) out.push(...p.push(l).upserts);
  return out;
}
const tool = (items: ChatItem[], id = "toolu_WF") => items.filter((i) => i.id === id).pop() as Extract<ChatItem, { kind: "tool" }>;

test("workflow meta: name, description and phases, read without running the script", () => {
  const m = parseWorkflowMeta(SCRIPT);
  assert.equal(m.name, "review-changes");
  assert.equal(m.description, "Four reviewers, each followed by a verifier");
  assert.deepEqual(m.phases, [
    { title: "Review", detail: "functional, design, UX, performance" },
    { title: "Verify", detail: "one verifier per reviewer" },
  ]);
  assert.deepEqual(parseWorkflowMeta("no meta here"), { phases: [] });
  assert.equal(parseWorkflowMeta("export const meta = { name: 'a \\'b\\' c', phases: [] }").name, "a 'b' c");
});

test("task notifications: ids, status, the result decoded and its cut marker gone, usage", () => {
  const n = parseTaskNotification(note("completed", '<result>"Line one\\nA &lt;b&gt; &amp; c\n... (truncated 19697 chars, full result in /tmp/x/tasks/wtask1.output)</result>'))!;
  assert.equal(n.toolUseId, "toolu_WF");
  assert.equal(n.taskId, "wtask1");
  assert.equal(n.status, "completed");
  assert.equal(n.result, "Line one\nA <b> & c");
  assert.equal(n.truncated, true);
  assert.deepEqual(n.usage, { tokens: 1234, toolUses: 9, durationMs: 65000, agents: 2, agentsError: 0 });
  const obj = parseTaskNotification(note("completed", '<result>{"findings":[]}</result>'))!;
  assert.equal(obj.result, '{\n  "findings": []\n}');
  const killed = parseTaskNotification(note("killed", "", "toolu_AG", ""))!;
  assert.equal(killed.status, "killed");
  assert.equal(killed.result, undefined);
  assert.equal(killed.usage, undefined);
  assert.equal(parseTaskNotification("hello"), undefined);
});

test("workflow: launch → journal → agents' transcripts → run file → notification", () => {
  const { dir, S } = fixture();
  const p = new ClaudeProjector();
  const items = feed(p, launch(dir));
  let row = tool(items);
  assert.equal(row.title, "review-changes");
  assert.equal(row.detail, "Four reviewers, each followed by a verifier");
  assert.equal(row.status, "running", "the launch note doesn't end it");
  assert.equal(row.result, undefined);
  assert.ok(p.background.has("toolu_WF"));
  assert.equal(row.workflow?.status, "running");
  assert.equal(row.workflow?.runId, "wf_0000-aaa");
  assert.equal(row.workflow?.taskId, "wtask1");
  assert.equal(row.workflow?.dir, dir);
  assert.equal(row.workflow?.phases.length, 2);
  assert.ok(!JSON.stringify(row).includes("export default"), "the script isn't on the row");

  const wfs = new ClaudeWorkflows();
  assert.equal(wfs.look("toolu_WF", row.workflow!, true), undefined, "no journal yet");
  writeFileSync(join(dir, "journal.jsonl"), j({ type: "launched" }) + "\n" + j({ type: "started", key: "v2:k1", agentId: "a01", label: "review:functional", phase: "Review" }) + "\n");
  writeFileSync(join(dir, "agent-a01.jsonl"), j({ parentUuid: null, isSidechain: true, agentId: "a01", type: "user", message: { content: "task" } }) + "\n");
  let wf = wfs.look("toolu_WF", row.workflow!, true)!.workflow;
  assert.deepEqual(wf.agents, [{ id: "a01", label: "review:functional", phase: "Review", state: "running", tools: 0 }]);
  // The agent works: its own transcript gives its tools; request logs are skipped unparsed.
  appendFileSync(join(dir, "agent-a01.jsonl"), j({ type: "api-request-blob", data: "assistant".repeat(10) }) + "\n");
  appendFileSync(join(dir, "agent-a01.jsonl"), j({ type: "assistant", isSidechain: true, message: { content: [{ type: "tool_use", id: "x1", name: "Read", input: { file_path: "/tmp/x/main.ts" } }] } }) + "\n");
  wf = wfs.look("toolu_WF", wf, true)!.workflow;
  assert.equal(wf.agents[0].tools, 1);
  assert.equal(wf.agents[0].last, "Read main.ts");
  assert.equal(wfs.look("toolu_WF", wf, true), undefined, "nothing new");
  // A second agent, in pieces; the first ends.
  const started = j({ type: "started", key: "v2:k2", agentId: "a02", label: "verify:functional", phase: "Verify" }) + "\n";
  appendFileSync(join(dir, "journal.jsonl"), started.slice(0, 30));
  assert.equal(wfs.look("toolu_WF", wf, true), undefined);
  appendFileSync(join(dir, "journal.jsonl"), started.slice(30) + j({ type: "result", key: "v2:k1", agentId: "a01", result: { findings: [] }, toolsUsed: ["Read"], sessionId: "s" }) + "\n");
  wf = wfs.look("toolu_WF", wf, true)!.workflow;
  assert.deepEqual(wf.agents.map((a) => [a.label, a.state, a.last]), [["review:functional", "done", undefined], ["verify:functional", "running", undefined]]);
  assert.ok((wfs.quietMs("toolu_WF") ?? 99) < 1000);

  // The run's final file: authoritative, with totals and the whole result.
  const long = "R".repeat(9000);
  writeFileSync(join(S, "workflows", "wf_0000-aaa.json"), j({
    runId: "wf_0000-aaa", taskId: "wtask1", workflowName: "review-changes", summary: "Review the diff", status: "completed", startTime: 1790000000000, durationMs: 65000,
    agentCount: 2, totalTokens: 1234, totalToolCalls: 9, script: SCRIPT,
    phases: [{ title: "Review", detail: "functional, design, UX, performance" }, { title: "Verify", detail: "one verifier per reviewer" }],
    workflowProgress: [
      { type: "workflow_phase", index: 1, title: "Review" },
      { type: "workflow_agent", index: 1, label: "review:functional", phaseTitle: "Review", agentId: "a01", state: "done", durationMs: 30000, tokens: 600, toolCalls: 4 },
      { type: "workflow_agent", index: 2, label: "verify:functional", phaseTitle: "Verify", agentId: "a02", state: "done", durationMs: 20000, tokens: 634, toolCalls: 5 },
    ],
    result: long,
  }));
  const fin = wfs.look("toolu_WF", wf, true)!;
  assert.equal(fin.workflow.final, true);
  assert.equal(fin.workflow.status, "completed");
  assert.equal(fin.workflow.tokens, 1234);
  assert.equal(fin.workflow.toolCalls, 9);
  assert.equal(fin.workflow.durationMs, 65000);
  assert.deepEqual(fin.workflow.agents.map((a) => [a.label, a.state, a.tools]), [["review:functional", "done", 4], ["verify:functional", "done", 5]]);
  assert.equal(fin.result, long);
  assert.ok(!JSON.stringify(fin.workflow).includes("RRRR"), "the result is not on the card");

  // The core settled it from the file: the notification after it changes nothing, and is no bubble.
  p.finalized.add("toolu_WF");
  const after = feed(p, [notification(note("completed", '<result>"short"</result>'))]);
  assert.equal(after.length, 0);
});

test("workflow: the notification settles the row and is never a bubble; queued ones too", () => {
  const { dir } = fixture();
  const p = new ClaudeProjector();
  feed(p, launch(dir));
  const items = feed(p, [notification(note("completed", '<result>"All four reviews passed."</result>'))]);
  assert.ok(!items.some((i) => i.kind === "user"), "no bubble");
  const row = tool(items);
  assert.equal(row.status, "done");
  assert.equal(row.result, "All four reviews passed.");
  assert.equal(row.workflow?.status, "completed");
  assert.equal(row.workflow?.tokens, 1234);
  assert.equal(row.workflow?.durationMs, 65000);

  // Mid-turn, it waits in Claude's queue as an attachment: no bubble either.
  const q = new ClaudeProjector();
  feed(q, launch(dir));
  const queued = feed(q, [j({ type: "attachment", uuid: "at1", parentUuid: "u1", attachment: { type: "queued_command", commandMode: "task-notification", prompt: note("failed", ""), source_uuid: "s1", origin: { kind: "task-notification" } } })]);
  assert.ok(!queued.some((i) => i.kind === "user"));
  assert.equal(tool(queued).status, "error");
  assert.equal(tool(queued).result, "Stopped");
  assert.equal(tool(queued).workflow?.status, "failed");
  // An unknown call's notification: still no bubble.
  assert.deepEqual(feed(q, [notification(note("completed", "<result>x</result>", "toolu_NONE"), "u10")]), []);
});

test("agent notifications: completed gives the result, killed gives Stopped; compact summaries are hidden", () => {
  const p = new ClaudeProjector();
  feed(p, [
    j({ type: "assistant", uuid: "a1", message: { content: [{ type: "tool_use", id: "toolu_AG", name: "Agent", input: { description: "Find it", prompt: "p" } }, { type: "tool_use", id: "toolu_AH", name: "Agent", input: { description: "Other", prompt: "p" } }] } }),
    j({ type: "user", uuid: "u1", parentUuid: "a1", message: { content: [{ type: "tool_result", tool_use_id: "toolu_AG", content: [{ type: "text", text: "Async agent launched successfully.\nagentId: a1" }] }, { type: "tool_result", tool_use_id: "toolu_AH", content: [{ type: "text", text: "Async agent launched successfully.\nagentId: a2" }] }] } }),
  ]);
  const killed = feed(p, [notification(`<task-notification>\n<task-id>a1</task-id>\n<tool-use-id>toolu_AG</tool-use-id>\n<status>killed</status>\n<summary>Agent "Find it" was stopped</summary>\n</task-notification>`, "u2")]);
  assert.deepEqual(killed.map((i) => [i.kind, (i as any).status, (i as any).result]), [["tool", "error", "Stopped"]]);
  const done = feed(p, [notification(`<task-notification>\n<task-id>a2</task-id>\n<tool-use-id>toolu_AH</tool-use-id>\n<status>completed</status>\n<summary>Agent "Other" finished</summary>\n<result>It's the drag test.</result>\n<usage><subagent_tokens>5</subagent_tokens></usage>\n</task-notification>`, "u3")]);
  assert.deepEqual(done.map((i) => [i.kind, (i as any).status, (i as any).result]), [["tool", "done", "It's the drag test."]]);
  // The summary opening a compacted conversation is not the user's message.
  const compact = feed(p, [
    j({ type: "system", subtype: "compact_boundary", uuid: "c1", parentUuid: null }),
    j({ type: "user", uuid: "c2", parentUuid: "c1", isCompactSummary: true, isVisibleInTranscriptOnly: true, message: { content: "This session is being continued from a previous conversation…" } }),
  ]);
  assert.deepEqual(compact.map((i) => i.kind), ["system"]);
});

test("workflow: rebuilt from a finished run's file; a run the CLI left reads as stopped", () => {
  const { dir, S } = fixture();
  writeFileSync(join(S, "workflows", "wf_0000-aaa.json"), j({ runId: "wf_0000-aaa", workflowName: "review-changes", status: "completed", durationMs: 5000, totalTokens: 10, totalToolCalls: 1, workflowProgress: [{ type: "workflow_agent", label: "review:ux", phaseTitle: "Review", agentId: "a03", state: "done" }], result: { ok: true } }));
  // Replay: the transcript has launch and notification; the row is done, then the file fills it.
  const p = new ClaudeProjector();
  const items = feed(p, [...launch(dir), notification(note("completed", '<result>{"ok":tr\n... (truncated 3 chars, full result in /tmp/x)</result>'))]);
  const row = tool(items);
  assert.equal(row.status, "done");
  assert.equal(row.result, '{"ok":tr', "a cut JSON result shows as it is");
  const fin = new ClaudeWorkflows().look(row.id, row.workflow!, false)!;
  assert.equal(fin.workflow.final, true);
  assert.equal(fin.result, '{\n  "ok": true\n}');
  assert.deepEqual(fin.workflow.agents.map((a) => a.label), ["review:ux"]);

  // No file: a last look marks the agents that never ended.
  const { dir: d2 } = fixture();
  writeFileSync(join(d2, "journal.jsonl"), [j({ type: "launched" }), j({ type: "started", agentId: "b1", label: "one", phase: "Review" }), j({ type: "started", agentId: "b2", label: "two", phase: "Review" }), j({ type: "result", agentId: "b1", result: "ok" })].join("\n") + "\n");
  const wfs = new ClaudeWorkflows();
  const base = { ...row.workflow!, dir: d2, final: undefined, agents: [], status: "running" as const };
  const last = wfs.look("w", base, false)!.workflow;
  assert.deepEqual(last.agents.map((a) => [a.label, a.state]), [["one", "done"], ["two", "error"]]);

  // The transcript's next look at the row keeps what the core followed.
  const merged = mergeWorkflow(last, { ...base, agents: [], status: "completed", tokens: 7 });
  assert.equal(merged.agents.length, 2);
  assert.equal(merged.status, "completed");
  assert.equal(merged.tokens, 7);
  assert.equal(mergeWorkflow(fin.workflow, base), fin.workflow, "a final card stays");
});

test("workflow: a killed run's null result gives its error, never an empty result", () => {
  const { dir, S } = fixture();
  const p = new ClaudeProjector();
  const row = tool(feed(p, launch(dir)));
  const wfs = new ClaudeWorkflows();
  const file = (extra: object) => writeFileSync(join(S, "workflows", "wf_0000-aaa.json"), j({ runId: "wf_0000-aaa", taskId: "wtask1", status: "killed", workflowProgress: [], result: null, ...extra }));
  file({ error: "Workflow stopped by user" });
  const fin = wfs.look("toolu_WF", row.workflow!, true)!;
  assert.equal(fin.workflow.status, "killed");
  assert.equal(fin.result, "Workflow stopped by user");
  file({});
  assert.equal(new ClaudeWorkflows().look("toolu_WF", row.workflow!, true)!.result, undefined, "no error: the caller says Stopped");
});

test("workflow: a scriptPath that isn't an absolute regular file is never opened", () => {
  const p = new ClaudeProjector();
  for (const scriptPath of ["/dev/zero", "relative/flow.js"]) {
    const items = feed(p, [j({ type: "assistant", uuid: `a-${scriptPath}`, message: { content: [{ type: "tool_use", id: `toolu_${scriptPath.length}`, name: "Workflow", input: { scriptPath } }] } })]);
    assert.ok(items.some((i) => i.kind === "tool" && i.workflow), scriptPath);
  }
});

test("task notifications: a long run of whitespace inside the result parses in linear time", () => {
  const t0 = performance.now();
  const n = parseTaskNotification(`<task-notification>\n<task-id>a</task-id>\n<status>completed</status>\n<result>${" ".repeat(200_000)}x  \n</result>\n</task-notification>`)!;
  assert.ok(n.result!.endsWith("x"));
  assert.ok(performance.now() - t0 < 500);
});
