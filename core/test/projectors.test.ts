import { test } from "node:test";
import assert from "node:assert/strict";
import { ClaudeProjector } from "../src/claude.ts";
import { CodexProjector, execCommand } from "../src/codex.ts";
import { PiProjector } from "../src/pi.ts";

const j = (o: unknown) => JSON.stringify(o);

test("claude: user, tool lifecycle, text, title, interrupt", () => {
  const p = new ClaudeProjector();
  assert.equal(p.push(j({ type: "user", uuid: "u1", message: { role: "user", content: "fix it" } })).upserts[0].kind, "user");
  assert.equal(p.push(j({ type: "user", uuid: "m", isMeta: true, message: { content: "meta" } })).upserts.length, 0);
  const t = p.push(j({ type: "assistant", uuid: "a1", message: { content: [{ type: "tool_use", id: "tu1", name: "Bash", input: { command: "ls -la", description: "List files" } }] } }));
  assert.deepEqual([t.upserts[0].kind, (t.upserts[0] as any).title, (t.upserts[0] as any).status], ["tool", "List files", "running"]);
  const r = p.push(j({ type: "user", uuid: "u2", message: { content: [{ type: "tool_result", tool_use_id: "tu1", content: "a\nb", is_error: false }] } }));
  assert.equal((r.upserts[0] as any).status, "done");
  assert.equal(p.push(j({ type: "assistant", uuid: "a2", message: { content: [{ type: "text", text: "Done." }] } })).upserts[0].kind, "assistant");
  p.push(j({ type: "ai-title", aiTitle: "Fix the thing" }));
  assert.equal(p.title, "Fix the thing");
  p.push(j({ type: "assistant", uuid: "a3", message: { content: [{ type: "tool_use", id: "tu2", name: "Read", input: { file_path: "/x/y.ts" } }] } }));
  const i = p.push(j({ type: "user", uuid: "u3", message: { content: [{ type: "text", text: "[Request interrupted by user]" }] } }));
  assert.equal(i.upserts[0].kind, "system");
  assert.equal((i.upserts[1] as any).status, "error");
});

test("claude: slash command with output", () => {
  const p = new ClaudeProjector();
  const a = p.push(j({ type: "system", subtype: "local_command", uuid: "s1", content: "<command-name>/model</command-name>\n<command-args></command-args>" }));
  assert.equal((a.upserts[0] as any).text, "/model");
  const b = p.push(j({ type: "system", subtype: "local_command", uuid: "s2", content: "<local-command-stdout>Kept model</local-command-stdout>" }));
  assert.equal((b.upserts[0] as any).output, "Kept model");
});

test("codex: items and turn state", () => {
  const p = new CodexProjector();
  p.push(j({ type: "session_meta", payload: { id: "abc", cwd: "/x" } }));
  assert.equal(p.sessionId, "abc");
  p.push(j({ type: "event_msg", payload: { type: "task_started" } }));
  assert.equal(p.turnState, "working");
  const u = p.push(j({ type: "event_msg", payload: { type: "item_completed", item: { type: "UserMessage", id: "u", content: [{ type: "text", text: "hello" }] } } }));
  assert.equal(u.upserts[0].kind, "user");
  const env = p.push(j({ type: "event_msg", payload: { type: "item_completed", item: { type: "UserMessage", id: "e", content: [{ type: "text", text: "<environment_context>x" }] } } }));
  assert.equal(env.upserts.length, 0);
  const call = p.push(j({ type: "response_item", payload: { type: "custom_tool_call", call_id: "c1", name: "exec", input: 'const r = await tools.exec_command({cmd:"cat README.md",yield_time_ms:1});' } }));
  assert.equal((call.upserts[0] as any).title, "cat README.md");
  const outp = p.push(j({ type: "response_item", payload: { type: "custom_tool_call_output", call_id: "c1", output: [{ type: "input_text", text: "ok" }] } }));
  assert.equal((outp.upserts[0] as any).status, "done");
  p.push(j({ type: "response_item", payload: { type: "message", role: "assistant", id: "m1", content: [{ type: "output_text", text: "Hi" }] } }));
  p.push(j({ type: "event_msg", payload: { type: "task_complete" } }));
  assert.equal(p.turnState, "done");
  assert.equal(p.title, "hello");
});

test("codex exec command extraction", () => {
  assert.equal(execCommand('tools.exec_command({cmd:"echo \\"hi\\""})'), 'echo "hi"');
  assert.equal(execCommand("nothing"), undefined);
});

test("pi: messages, tools, stop reasons", () => {
  const p = new PiProjector();
  p.push(j({ type: "message", id: "1", message: { role: "user", content: [{ type: "text", text: "draw" }] } }));
  const a = p.push(j({ type: "message", id: "2", message: { role: "assistant", stopReason: "toolUse", content: [{ type: "thinking", thinking: "hmm" }, { type: "toolCall", id: "t1", name: "bash", arguments: { command: "ls" } }] } }));
  assert.deepEqual(a.upserts.map((x) => x.kind), ["thinking", "tool"]);
  assert.equal(p.turnState, "working");
  const r = p.push(j({ type: "message", id: "3", message: { role: "toolResult", toolCallId: "t1", content: [{ type: "text", text: "x" }], isError: true } }));
  assert.equal((r.upserts[0] as any).status, "error");
  p.push(j({ type: "message", id: "4", message: { role: "assistant", stopReason: "stop", content: [{ type: "text", text: "done" }] } }));
  assert.equal(p.turnState, "done");
});

test("claude: a message queued while working shows as a user message", () => {
  const p = new ClaudeProjector();
  const u = p.push(j({ type: "attachment", uuid: "x1", attachment: { type: "queued_command", prompt: "also add tests", source_uuid: "s1", commandMode: "prompt" } }));
  assert.deepEqual([u.upserts[0].kind, (u.upserts[0] as any).text, u.upserts[0].id], ["user", "also add tests", "s1"]);
  assert.equal(p.push(j({ type: "attachment", uuid: "x2", attachment: { type: "hook_success" } })).upserts.length, 0);
});

test("codex: an exec call and its CommandExecution are one row", () => {
  const p = new CodexProjector();
  const script = 'const r = await tools.exec_command({ cmd: "ls -la" }); text(r.output);';
  const call = p.push(j({ type: "response_item", payload: { type: "custom_tool_call", name: "exec", call_id: "call_1", input: script } }));
  const id = call.upserts[0].id;
  const cmd = (call.upserts[0] as any).detail as string;
  const done = p.push(j({ type: "event_msg", payload: { type: "item_completed", item: { type: "CommandExecution", id: "exec-1", command: ["bash", "-lc", cmd], status: "completed", exit_code: 0, aggregated_output: "a b" } } }));
  assert.equal(done.upserts[0].id, id);
  assert.equal((done.upserts[0] as any).status, "done");
  assert.equal(p.push(j({ type: "response_item", payload: { type: "custom_tool_call_output", call_id: "call_1", output: "a b" } })).upserts.length, 0);
});

test("codex: a failed exec_command output marks the tool row as an error", () => {
  const p = new CodexProjector();
  const ts = "2026-12-16T18:20:41.439Z";
  const call = (id: string, cmd: string) => j({ timestamp: ts, type: "response_item", payload: { type: "function_call", name: "exec_command", arguments: JSON.stringify({ cmd }), call_id: id } });
  const out = (id: string, output: string) => j({ timestamp: ts, type: "response_item", payload: { type: "function_call_output", call_id: id, output } });
  p.push(call("a", "mkdir /x"));
  const failed = p.push(out("a", "Chunk ID: 5ab705\nWall time: 0.0000 seconds\nProcess exited with code 1\nOutput:\nmkdir: /x: Operation not permitted\n"));
  assert.equal(failed.upserts.at(-1)?.status, "error");
  p.push(call("b", "ls"));
  assert.equal(p.push(out("b", "Process exited with code 0\nOutput:\na\n")).upserts.at(-1)?.status, "done");
});
