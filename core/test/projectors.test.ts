import { test } from "node:test";
import assert from "node:assert/strict";
import { ClaudeProjector } from "../src/claude.ts";
import { CodexProjector, execCommand } from "../src/codex.ts";
import { PiProjector } from "../src/pi.ts";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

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

test("claude: a /model that took is the model until the next reply names its own", () => {
  const p = new ClaudeProjector();
  p.push(j({ type: "system", subtype: "local_command", uuid: "m1", content: "<command-name>/model</command-name>\n<command-args>remote-magpie/cursor/gemini-4-hydrogen@300k</command-args>" }));
  p.push(j({ type: "system", subtype: "local_command", uuid: "m2", content: "<local-command-stdout>Set model to `Gemini 4 Hydrogen @ 300k · Remote magpie › Cursor` and saved as your default for new sessions</local-command-stdout>" }));
  assert.deepEqual(p.modelChoice, { id: "remote-magpie/cursor/gemini-4-hydrogen@300k", label: "Gemini 4 Hydrogen @ 300k" });
  // Chosen in Claude's own picker (no argument): its name as Claude said it.
  p.push(j({ type: "system", subtype: "local_command", uuid: "m3", content: "<command-name>/model</command-name>\n<command-args></command-args>" }));
  p.push(j({ type: "system", subtype: "local_command", uuid: "m4", content: "<local-command-stdout>Set model to Opus 5.5</local-command-stdout>" }));
  assert.deepEqual(p.modelChoice, { label: "Opus 5.5" });
  // Kept, or a failure: no change.
  p.push(j({ type: "system", subtype: "local_command", uuid: "m5", content: "<command-name>/model</command-name>\n<command-args>nope</command-args>" }));
  p.push(j({ type: "system", subtype: "local_command", uuid: "m6", content: "<local-command-stdout>Model 'nope' not found</local-command-stdout>" }));
  assert.deepEqual(p.modelChoice, { label: "Opus 5.5" });
  p.push(j({ type: "assistant", uuid: "a1", message: { id: "x", model: "claude-opus-5-5", content: [{ type: "text", text: "Hi" }], usage: { input_tokens: 10, output_tokens: 2 } } }));
  assert.equal(p.modelChoice, undefined);
  assert.equal(p.usage?.model, "claude-opus-5-5");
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
  // An attached image: Codex's "[Image #1]" placeholder leaves the text; the bubble counts it.
  const img = p.push(j({ type: "event_msg", payload: { type: "item_completed", item: { type: "UserMessage", id: "i", content: [{ type: "local_image", path: "/t/a.png" }, { type: "text", text: "[Image #1] What is this?" }] } } }));
  assert.deepEqual([(img.upserts[0] as any).text, (img.upserts[0] as any).images], ["What is this?", 1]);
  const only = p.push(j({ type: "event_msg", payload: { type: "item_completed", item: { type: "UserMessage", id: "o", content: [{ type: "local_image", path: "/t/b.png" }, { type: "text", text: "[Image #1]" }] } } }));
  assert.deepEqual([(only.upserts[0] as any).text, (only.upserts[0] as any).images], ["", 1]);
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

test("diffs: Claude Edit/Write, Pi edits[], Codex apply_patch merged with its FileChange", () => {
  const ts = "2026-12-16T18:20:41.439Z";
  const claude = new ClaudeProjector();
  const edit = claude.push(j({ type: "assistant", uuid: "a1", message: { role: "assistant", content: [{ type: "tool_use", id: "e1", name: "Edit", input: { file_path: "/w/a.ts", old_string: "let x = 1", new_string: "let x = 2\nlet y = 3" } }] } })).upserts[0] as any;
  assert.equal(edit.title, "Edit a.ts");
  assert.equal(edit.diff, "-let x = 1\n+let x = 2\n+let y = 3");
  const write = claude.push(j({ type: "assistant", uuid: "a2", message: { role: "assistant", content: [{ type: "tool_use", id: "w1", name: "Write", input: { file_path: "/w/b.md", content: "# hi\nthere" } }] } })).upserts[0] as any;
  assert.equal(write.diff, "+# hi\n+there");

  const pi = new PiProjector();
  const pe = pi.push(j({ type: "message", id: "m1", timestamp: ts, message: { role: "assistant", content: [{ type: "toolCall", id: "p1", name: "edit", arguments: { path: "/w/c.toml", edits: [{ oldText: "a = 1", newText: "a = 2" }, { oldText: "b", newText: "c" }] } }] } })).upserts.find((u: any) => u.kind === "tool") as any;
  assert.equal(pe.title, "Edit c.toml");
  assert.equal(pe.diff, "-a = 1\n+a = 2\n@@\n-b\n+c");

  const codex = new CodexProjector();
  const patch = "*** Begin Patch\n*** Update File: /w/d.py\n@@ def f():\n-    return 1\n+    return 2\n*** Add File: /w/e.txt\n+hi\n*** End Patch\n";
  const call = codex.push(j({ timestamp: ts, type: "response_item", payload: { type: "custom_tool_call", name: "apply_patch", input: patch, call_id: "c1" } })).upserts[0] as any;
  assert.equal(call.title, "Edit d.py, e.txt");
  assert.equal(call.diff, "@@ /w/d.py\n@@ def f():\n-    return 1\n+    return 2\n@@ Add /w/e.txt\n+hi");
  const done = codex.push(j({ timestamp: ts, type: "event_msg", payload: { type: "item_completed", item: { type: "FileChange", id: "c1", changes: { "/w/d.py": { type: "update" }, "/w/e.txt": { type: "add", content: "hi\n" } }, status: "completed" } } })).upserts[0] as any;
  assert.equal(done.id, "c1");
  assert.equal(done.status, "done");
  assert.equal(done.diff, call.diff);
});

test("usage: context tokens per provider, Codex's window, Pi's running cost", async () => {
  const { ClaudeProjector } = await import("../src/claude.ts");
  const { CodexProjector } = await import("../src/codex.ts");
  const { PiProjector } = await import("../src/pi.ts");
  const c = new ClaudeProjector();
  c.push(JSON.stringify({ type: "assistant", uuid: "a", message: { role: "assistant", content: [{ type: "text", text: "hi" }], usage: { input_tokens: 2, cache_creation_input_tokens: 30000, cache_read_input_tokens: 1000, output_tokens: 700 } } }));
  assert.deepEqual(c.usage, { context: 31702, input: 30002, cached: 1000, output: 700, lastCache: 1000 / 31002 });
  const x = new CodexProjector();
  x.push(JSON.stringify({ type: "event_msg", payload: { type: "token_count", info: { last_token_usage: { input_tokens: 19463, output_tokens: 192, total_tokens: 19655 }, model_context_window: 258400 } } }));
  assert.deepEqual(x.usage, { context: 19655, window: 258400, lastCache: 0 });
  x.push(JSON.stringify({ type: "event_msg", payload: { type: "token_count", info: null } }));
  assert.deepEqual(x.usage, { context: 19655, window: 258400, lastCache: 0 });
  const p = new PiProjector();
  const turn = (id: string, total: number, cost: number) =>
    p.push(JSON.stringify({ type: "message", id, message: { role: "assistant", content: [{ type: "text", text: "ok" }], usage: { totalTokens: total, cost: { total: cost } } } }));
  turn("1", 8796, 0.0005);
  turn("2", 9100, 0.0007);
  assert.equal(p.usage?.context, 9100);
  assert.ok(Math.abs((p.usage?.cost ?? 0) - 0.0012) < 1e-9);
});
test("usage totals: Claude counts a message once across its blocks; Codex's running total; Pi sums", async () => {
  const { ClaudeProjector } = await import("../src/claude.ts");
  const { CodexProjector } = await import("../src/codex.ts");
  const { PiProjector } = await import("../src/pi.ts");
  const c = new ClaudeProjector();
  const block = (uuid: string, id: string, out: number) =>
    c.push(JSON.stringify({ type: "assistant", uuid, message: { id, role: "assistant", content: [{ type: "text", text: "x" }], usage: { input_tokens: 10, cache_creation_input_tokens: 100, cache_read_input_tokens: 1000, output_tokens: out } } }));
  block("a1", "m1", 5);
  block("a2", "m1", 50); // the same message's next block: its latest usage replaces the first
  block("a3", "m2", 7);
  assert.equal(c.usage?.input, 220);
  assert.equal(c.usage?.cached, 2000);
  assert.equal(c.usage?.output, 57);
  const x = new CodexProjector();
  x.push(JSON.stringify({ type: "event_msg", payload: { type: "token_count", info: { last_token_usage: { total_tokens: 500 }, total_token_usage: { input_tokens: 9000, cached_input_tokens: 6000, output_tokens: 400 } } } }));
  assert.deepEqual([x.usage?.input, x.usage?.cached, x.usage?.output], [3000, 6000, 400]);
  const p = new PiProjector();
  const turn = (id: string) => p.push(JSON.stringify({ type: "message", id, message: { role: "assistant", content: [{ type: "text", text: "ok" }], usage: { input: 10, output: 3, cacheRead: 100, cacheWrite: 20, totalTokens: 133 } } }));
  turn("1");
  turn("2");
  assert.deepEqual([p.usage?.input, p.usage?.cached, p.usage?.output], [60, 200, 6]);
  // The latest request's cached share: Pi's cache reads over all it sent.
  assert.equal(p.usage?.lastCache, 100 / 130);
  x.push(JSON.stringify({ type: "event_msg", payload: { type: "token_count", info: { last_token_usage: { input_tokens: 1000, cached_input_tokens: 750, total_tokens: 1100 } } } }));
  assert.equal(x.usage?.lastCache, 0.75);
});
test("usage names the model the transcript reports", async () => {
  const { ClaudeProjector } = await import("../src/claude.ts");
  const { CodexProjector } = await import("../src/codex.ts");
  const c = new ClaudeProjector();
  c.push(JSON.stringify({ type: "assistant", uuid: "a", message: { role: "assistant", model: "claude-opus-5-5", content: [{ type: "text", text: "hi" }], usage: { input_tokens: 5, output_tokens: 5 } } }));
  assert.equal(c.usage?.model, "claude-opus-5-5");
  // A synthetic reply ("<synthetic>") keeps the last real model.
  c.push(JSON.stringify({ type: "assistant", uuid: "b", message: { role: "assistant", model: "<synthetic>", content: [{ type: "text", text: "x" }], usage: { input_tokens: 6, output_tokens: 6 } } }));
  assert.equal(c.usage?.model, "claude-opus-5-5");
  const x = new CodexProjector();
  x.push(JSON.stringify({ type: "turn_context", payload: { model: "gpt-5.5-codex" } }));
  x.push(JSON.stringify({ type: "event_msg", payload: { type: "token_count", info: { last_token_usage: { total_tokens: 10 } } } }));
  assert.equal(x.usage?.model, "gpt-5.5-codex");
});


test("long tool output: the row carries the start, the projector keeps all of it", () => {
  const p = new ClaudeProjector();
  p.push(j({ type: "assistant", uuid: "a", message: { content: [{ type: "tool_use", id: "big", name: "Bash", input: { command: "seq 1 5000" } }] } }));
  const out = Array.from({ length: 5000 }, (_, i) => String(i + 1)).join("\n");
  const r = p.push(j({ type: "user", uuid: "u", message: { content: [{ type: "tool_result", tool_use_id: "big", content: out }] } }));
  const row = r.upserts[0] as any;
  assert.equal(row.result.length, 4000);
  assert.equal(row.resultChars, out.length);
  assert.equal(p.full.get("big"), out);
  // A short output keeps nothing extra.
  const pi = new PiProjector();
  const b = pi.push(j({ type: "message", id: "b1", message: { role: "bashExecution", command: "echo hi", output: "hi\n", exitCode: 0 } }));
  assert.deepEqual([(b.upserts[0] as any).result, (b.upserts[0] as any).resultChars, pi.full.size], ["hi", undefined, 0]);
});

test("claude: a background Agent call keeps running after its launch note", () => {
  const p = new ClaudeProjector();
  p.push(j({ type: "assistant", uuid: "a", message: { content: [{ type: "tool_use", id: "ag", name: "Agent", input: { description: "Review", prompt: "x" } }] } }));
  const r = p.push(j({ type: "user", uuid: "u", message: { content: [{ type: "tool_result", tool_use_id: "ag", content: [{ type: "text", text: "Async agent launched successfully.\nagentId: a1" }] }] } }));
  // The row names its sub-agent (to open its chat), still running, with no output.
  assert.deepEqual(r.upserts.map((u: any) => [u.status, u.sub?.ref, u.result]), [["running", "claude:a1", undefined]]);
  assert.ok(p.background.has("ag"));
  // Interrupting the parent's turn leaves the background row alone.
  const i = p.push(j({ type: "user", uuid: "i", message: { content: "[Request interrupted by user]" } }));
  assert.deepEqual(i.upserts.map((x) => x.kind), ["system"]);
});

test("claude: a pasted image's [Image #1] marker leaves the text; the image is a file", () => {
  process.env.ADE_HOME = mkdtempSync(join(tmpdir(), "ade-proj-"));
  const p = new ClaudeProjector();
  const png = Buffer.from("89504e470d0a1a0a", "hex").toString("base64");
  const r = p.push(j({ type: "user", uuid: "u", message: { content: [{ type: "text", text: "[Image #1] what is this?" }, { type: "image", source: { type: "base64", media_type: "image/png", data: png } }] } }));
  const u = r.upserts[0] as any;
  assert.deepEqual([u.text, u.images, u.imagePaths.length], ["what is this?", 1, 1]);
});

test("claude: a long paste's <pasted_content> markers leave the text, so the dream and the feed are known", () => {
  const p = new ClaudeProjector();
  const said = (uuid: string, content: string) => p.push(j({ type: "user", uuid, message: { role: "user", content } })).upserts[0] as any;
  // As Claude Code writes a message ADE pasted in: the dream reads as the dream.
  const dream = said("d", '\n\n<pasted_content id="e30c">\n<shepherd-dream date="2026-12-18">\nThreads: none\n</shepherd-dream>\n\nThis is your nightly dream.\n</pasted_content id="e30c">\n');
  assert.equal(dream.text, '<shepherd-dream date="2026-12-18">\nThreads: none\n</shepherd-dream>\n\nThis is your nightly dream.');
  // Typed words around a paste stay; two pastes each lose their markers.
  const mixed = said("m", 'see this:\n<pasted_content id="a1">\nline one\n</pasted_content id="a1">\nand <pasted_content id="b2">two</pasted_content id="b2">');
  assert.equal(mixed.text, "see this:\nline one\nand two");
  // Text that only mentions the tag is left alone.
  assert.equal(said("x", "what is <pasted_content>?").text, "what is <pasted_content>?");
});

test("claude /rewind: a prompt that branches from an earlier line drops what came after it", () => {
  const p = new ClaudeProjector();
  const L = (o: object) => p.push(JSON.stringify(o));
  const user = (uuid: string, parentUuid: string | null, content: string) => ({ type: "user", uuid, parentUuid, message: { role: "user", content } });
  const said = (uuid: string, parentUuid: string, text: string) => ({ type: "assistant", uuid, parentUuid, message: { content: [{ type: "text", text }] } });
  L(user("u1", null, "Reply with just: ALPHA"));
  L({ type: "attachment", uuid: "x1", parentUuid: "u1", attachment: { type: "other" } });
  L(said("a1", "x1", "ALPHA"));
  L({ type: "system", uuid: "s1", parentUuid: "a1", subtype: "turn_duration" });
  L(user("u2", "s1", "Reply with just: BETA"));
  L(said("a2", "u2", "BETA"));
  L({ type: "system", uuid: "s2", parentUuid: "a2", subtype: "turn_duration" });
  // Rewound to before BETA: the next prompt's parent is the line before u2.
  const r = L(user("u3", "s1", "Reply with just: GAMMA"));
  assert.deepEqual(r.removes, ["u2", "a2:0"]);
  assert.deepEqual(r.upserts.map((u) => u.id), ["u3"]);
  // Back to the very start (a null parent) drops everything.
  const r2 = L(user("u4", null, "start over"));
  assert.deepEqual(r2.removes, ["u1", "a1:0", "u3"]);
  // A tool's result whose parent isn't the last line is not a rewind.
  const q = new ClaudeProjector();
  q.push(JSON.stringify(user("v1", null, "go")));
  q.push(JSON.stringify({ type: "assistant", uuid: "b1", parentUuid: "v1", message: { content: [{ type: "tool_use", id: "T1", name: "Bash", input: { command: "ls" } }] } }));
  q.push(JSON.stringify({ type: "assistant", uuid: "b2", parentUuid: "b1", message: { content: [{ type: "text", text: "running" }] } }));
  const t = q.push(JSON.stringify({ type: "user", uuid: "v2", parentUuid: "b1", message: { content: [{ type: "tool_result", tool_use_id: "T1", content: "ok" }] } }));
  assert.equal(t.removes, undefined);
  // Nor is a prompt whose parent is a recent line with no prompt between.
  const n = q.push(JSON.stringify(user("v3", "b2", "next")));
  assert.equal(n.removes, undefined);
});

test("Claude Code's recap (its away summary) is a recap card, without the hint to turn recaps off", () => {
  const p = new ClaudeProjector();
  const r = p.push(j({ type: "system", subtype: "away_summary", uuid: "r1", content: "You're fixing the login flow; next, run the tests. (turn off recaps in /config)", isMeta: false }));
  assert.deepEqual(r.upserts.map((x: any) => [x.kind, x.tone, x.text]), [["system", "recap", "You're fixing the login flow; next, run the tests."]]);
  assert.equal(p.push(j({ type: "system", subtype: "away_summary", uuid: "r2", content: " (turn off recaps in /config)" })).upserts.length, 0);
});

test("claude: a /effort that took is the effort, from ADE or typed in the terminal", () => {
  const p = new ClaudeProjector();
  p.push(j({ type: "system", subtype: "local_command", uuid: "e1", content: "<command-name>/effort</command-name>\n<command-args>high</command-args>" }));
  p.push(j({ type: "system", subtype: "local_command", uuid: "e2", content: "<local-command-stdout>Set effort level to high (saved as your default)</local-command-stdout>" }));
  assert.equal(p.effortChoice, "high");
  // One that didn't take leaves it.
  p.push(j({ type: "system", subtype: "local_command", uuid: "e3", content: "<command-name>/effort</command-name>\n<command-args>huge</command-args>" }));
  p.push(j({ type: "system", subtype: "local_command", uuid: "e4", content: "<local-command-stdout>Unknown effort level</local-command-stdout>" }));
  assert.equal(p.effortChoice, "high");
});

test("codex: its reasoning is a Thought row: the summary, else the raw text, nothing when encrypted", () => {
  const x = new CodexProjector();
  const r = (payload: unknown) => x.push(j({ timestamp: "2026-12-18T06:27:44.491Z", type: "response_item", payload }));
  const a = r({ type: "reasoning", id: "rs1", summary: [{ type: "summary_text", text: "Tribonacci: a(12)=927." }], content: null });
  assert.deepEqual(a.upserts.map((u: any) => [u.kind, u.text]), [["thinking", "Tribonacci: a(12)=927."]]);
  const b = r({ type: "reasoning", id: "rs2", summary: [], content: [{ type: "reasoning_text", text: "Raw steps." }] });
  assert.deepEqual(b.upserts.map((u: any) => [u.kind, u.text]), [["thinking", "Raw steps."]]);
  assert.equal(r({ type: "reasoning", id: "rs3", summary: [], encrypted_content: "gAAAA" }).upserts.length, 0);
});

test("claude: a background shell runs until its notification, through an interrupt", () => {
  const p = new ClaudeProjector();
  p.push(j({ type: "assistant", uuid: "a", message: { content: [{ type: "tool_use", id: "sh", name: "Bash", input: { command: "npm test", description: "Run tests", run_in_background: true } }] } }));
  const r = p.push(j({ type: "user", uuid: "u", toolUseResult: { stdout: "", backgroundTaskId: "b1" }, message: { content: [{ type: "tool_result", tool_use_id: "sh", content: "Command running in background with ID: b1. Output is being written to: /tmp/x/b1.output" }] } }));
  assert.deepEqual([(r.upserts[0] as any).status, (r.upserts[0] as any).bg], ["running", "shell"]);
  const i = p.push(j({ type: "user", uuid: "u2", message: { content: "[Request interrupted by user]" } }));
  assert.ok(!i.upserts.some((u: any) => u.id === "sh"));
  const n = p.push(j({ type: "user", uuid: "u3", message: { content: '<task-notification>\n<task-id>b1</task-id>\n<tool-use-id>sh</tool-use-id>\n<status>completed</status>\n<summary>Background command "Run tests" completed (exit code 1)</summary>\n</task-notification>' } }));
  const row = n.upserts.find((u: any) => u.id === "sh") as any;
  assert.deepEqual([row.status, row.result], ["error", 'Background command "Run tests" completed (exit code 1)']);
});

test("codex: an exec_command left running is a background shell until write_stdin reads its end", () => {
  const p = new CodexProjector();
  const call = (id: string, name: string, args: unknown) => j({ type: "response_item", payload: { type: "function_call", call_id: id, name, arguments: JSON.stringify(args) } });
  const out = (id: string, output: string) => j({ type: "response_item", payload: { type: "function_call_output", call_id: id, output } });
  p.push(call("e1", "exec_command", { cmd: "npm run dev" }));
  const r = p.push(out("e1", "Chunk ID: 1\nWall time: 10.0 seconds\nProcess running with session ID 7\nOutput:\nready"));
  const row = r.upserts.find((u: any) => u.id === "e1") as any;
  assert.deepEqual([row.status, row.bg], ["running", "shell"]);
  p.push(j({ type: "event_msg", payload: { type: "turn_aborted" } }));
  p.push(call("w1", "write_stdin", { session_id: 7, chars: "" }));
  const e = p.push(out("w1", "Chunk ID: 2\nWall time: 0.1 seconds\nProcess exited with code 0\nOutput:\n"));
  assert.equal((e.upserts.find((u: any) => u.id === "e1") as any).status, "done");
});

test("pi: an aborted turn settles its running tools", () => {
  const p = new PiProjector();
  p.push(j({ type: "message", id: "1", message: { role: "assistant", stopReason: "toolUse", content: [{ type: "toolCall", id: "t1", name: "bash", arguments: { command: "sleep 9" } }] } }));
  const a = p.push(j({ type: "message", id: "2", message: { role: "assistant", stopReason: "aborted", content: [] } }));
  const tool = a.upserts.find((u) => u.kind === "tool") as any;
  assert.deepEqual([tool.id, tool.status, tool.result], ["t1", "error", "Interrupted"]);
  assert.equal(p.turnState, "done");
});
