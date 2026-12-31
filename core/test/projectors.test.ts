import { pathToFileURL } from "node:url";
import { test } from "node:test";
import assert from "node:assert/strict";
import { ClaudeProjector } from "../src/claude.ts";
import { CodexProjector, execCommand } from "../src/codex.ts";
import { PiProjector } from "../src/pi.ts";
import { mkdtempSync, writeFileSync } from "node:fs";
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

test("claude: what it said before a tool call, kept as a summary, is a message and not a thought", () => {
  // (The start of a signature as Claude Code writes it: its kind, by name.)
  const signed = (kind: string, rest = "") => Buffer.concat([Buffer.from([8, 4, 18, 91, 10, 17, 8, 36, 24, 2, 56, 1, 66, kind.length]), Buffer.from(kind), Buffer.from(rest)]).toString("base64");
  const p = new ClaudeProjector();
  const row = (uuid: string, block: object) => p.push(j({ type: "assistant", uuid, message: { id: "m1", role: "assistant", stop_reason: "tool_use", content: [block] } })).upserts;
  assert.deepEqual(row("t", { type: "thinking", thinking: "Hmm, the narration can wait.", signature: signed("thinking", "\tnarration".padStart(80)) }).map((x) => [x.kind, (x as any).summary]), [["thinking", undefined]]);
  const [said] = row("n", { type: "thinking", thinking: "The login test fails; I'm fixing it now.\n\n", signature: signed("narration") });
  assert.deepEqual([said!.kind, (said as any).text, (said as any).summary], ["assistant", "The login test fails; I'm fixing it now.", true]);
  // Not signed, or by an older Claude Code: a thought, as ever.
  assert.equal(row("o", { type: "thinking", thinking: "Hm" })[0]!.kind, "thinking");
});

test("claude: a message queued while working shows as a user message", () => {
  const p = new ClaudeProjector();
  const u = p.push(j({ type: "attachment", uuid: "x1", attachment: { type: "queued_command", prompt: "also add tests", source_uuid: "s1", commandMode: "prompt" } }));
  assert.deepEqual([u.upserts[0].kind, (u.upserts[0] as any).text, u.upserts[0].id], ["user", "also add tests", "s1"]);
  assert.equal(p.push(j({ type: "attachment", uuid: "x2", attachment: { type: "hook_success" } })).upserts.length, 0);
});

test("claude: one queued with images is in parts, and shows like any other", () => {
  // (Dropped, its bubble was called "Not sent" though Claude had it.)
  const p = new ClaudeProjector();
  const png = { type: "image", source: { type: "base64", media_type: "image/png", data: "iVBORw0KGgo=" } };
  const at = (uuid: string, prompt: unknown) => p.push(j({ type: "attachment", uuid, attachment: { type: "queued_command", prompt, source_uuid: `s-${uuid}`, commandMode: "prompt", imagePasteIds: [6], origin: { kind: "human" } } })).upserts as any[];
  const [one] = at("a", [{ type: "text", text: "[Image #6] Besides, this is wrong" }, png]);
  assert.deepEqual([one.kind, one.text, one.id, one.images, one.imagePaths?.length], ["user", "Besides, this is wrong", "s-a", 1, 1]);
  const [two] = at("b", [{ type: "text", text: "[Image #7] [Image #8] Here too" }, png, png]);
  assert.deepEqual([two.text, two.images], ["Here too", 2]);
  // Pictures alone, and nothing at all.
  assert.deepEqual(at("c", [{ type: "text", text: "[Image #9]" }, png]).map((x) => [x.text, x.images]), [["", 1]]);
  assert.equal(at("d", []).length, 0);
  assert.equal(at("e", undefined).length, 0);
  // A task's note in parts is still no message.
  assert.equal(p.push(j({ type: "attachment", uuid: "f", attachment: { type: "queued_command", prompt: [{ type: "text", text: "<task-notification><task-id>x</task-id></task-notification>" }], commandMode: "task-notification" } })).upserts.filter((x) => x.kind === "user").length, 0);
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

test("claude: a task ended by TaskStop, or from /tasks while Claude rests, is stopped at once", () => {
  const p = new ClaudeProjector();
  let n = 0;
  const use = (id: string, name: string, input: unknown) => p.push(j({ type: "assistant", uuid: `a${++n}`, message: { content: [{ type: "tool_use", id, name, input }] } }));
  const result = (id: string, content: string, toolUseResult?: unknown, is_error = false) => p.push(j({ type: "user", uuid: `u${++n}`, toolUseResult, message: { content: [{ type: "tool_result", tool_use_id: id, content, is_error }] } }));
  const shell = (id: string, task: string) => (use(id, "Bash", { command: "sleep 9", run_in_background: true }), result(id, `Command running in background with ID: ${task}. Output is being written to: /tmp/x`, { backgroundTaskId: task }));
  const row = (r: any, id: string) => { const t = r.upserts.find((u: any) => u.id === id); return t && [t.status, t.result]; };
  const stopped = (task: string, type: string) => JSON.stringify({ message: `Successfully stopped task: ${task} (sleep 9)`, task_id: task, task_type: type });
  shell("s1", "b1");
  shell("s2", "b2");
  shell("s3", "b3");
  use("w", "Workflow", { script: "x" });
  result("w", "Workflow launched", { status: "async_launched", taskId: "w1", runId: "r" });
  // A shell and a workflow get no notification; a sub-agent transcript has only the result's text.
  use("t1", "TaskStop", { task_id: "b1" });
  const r = result("t1", stopped("b1", "local_bash"), JSON.parse(stopped("b1", "local_bash")));
  assert.deepEqual([row(r, "s1"), row(r, "s2"), row(r, "t1")![0]], [["error", "Stopped"], undefined, "done"]);
  use("t2", "TaskStop", { task_id: "b2" });
  assert.deepEqual(row(result("t2", stopped("b2", "local_bash")), "s2"), ["error", "Stopped"]);
  use("t3", "TaskStop", { task_id: "w1" });
  const w = result("t3", stopped("w1", "local_workflow")).upserts.find((u: any) => u.id === "w") as any;
  assert.deepEqual([w.status, w.workflow.status], ["error", "killed"]);
  // One that failed, or that names nothing here, stops nothing.
  use("t4", "TaskStop", { task_id: "b3" });
  assert.equal(row(result("t4", "No task found with ID: b3", undefined, true), "s3"), undefined);
  use("t5", "TaskStop", { task_id: "zz" });
  assert.equal(result("t5", stopped("zz", "local_bash")).upserts.length, 1);
  // Stopped from Claude's own /tasks: queued, and delivered only with the next message.
  const note = "<task-notification>\n<task-id>b3</task-id>\n<tool-use-id>s3</tool-use-id>\n<status>killed</status>\n<summary>Task \"x\" was stopped by the user</summary>\n</task-notification>";
  assert.deepEqual(row(p.push(j({ type: "queue-operation", operation: "enqueue", content: note })), "s3"), ["error", 'Task "x" was stopped by the user']);
  // What the user queues is no notification.
  assert.equal(p.push(j({ type: "queue-operation", operation: "enqueue", content: "go on" })).upserts.length, 0);
});

test("codex: a background shell Codex no longer knows has ended", () => {
  const p = new CodexProjector();
  const out = (id: string, output: string) => p.push(j({ type: "response_item", payload: { type: "function_call_output", call_id: id, output } }));
  p.push(cx.call("e1", "exec_command", { cmd: "npm run dev" }));
  out("e1", "Process running with session ID 7\nOutput:\n");
  p.push(cx.call("w0", "write_stdin", { session_id: 8, chars: "" }));
  assert.ok(!out("w0", "write_stdin failed: Unknown process id 8").upserts.some((u) => u.id === "e1"));
  p.push(cx.call("w1", "write_stdin", { session_id: 7, chars: "" }));
  const e = out("w1", "write_stdin failed: Unknown process id 7").upserts.find((u) => u.id === "e1") as any;
  assert.equal(e.status, "error");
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

// Pi's session is a tree: each entry names its parent.
const pe = (id: string, parentId: string | null, message: unknown, extra: Record<string, unknown> = {}) => j({ type: "message", id, parentId, message, ...extra });
const pu = (id: string, parentId: string | null, text: string) => pe(id, parentId, { role: "user", content: [{ type: "text", text }] });
const pa = (id: string, parentId: string | null, text: string, usage?: unknown) => pe(id, parentId, { role: "assistant", stopReason: "stop", content: [{ type: "text", text }], ...(usage ? { usage } : {}) });

test("pi: a branch (/tree, Go back) drops what is off the path; going back to it brings it back", () => {
  const p = new PiProjector();
  p.push(j({ type: "session", id: "sess", version: 3 }));
  p.push(j({ type: "thinking_level_change", id: "t0", parentId: null, thinkingLevel: "high" }));
  p.push(pu("u1", "t0", "first"));
  p.push(pa("a1", "u1", "one", { totalTokens: 100 }));
  p.push(pu("u2", "a1", "second"));
  p.push(pe("a2", "u2", { role: "assistant", stopReason: "toolUse", content: [{ type: "toolCall", id: "c1", name: "bash", arguments: { command: "ls" } }], usage: { totalTokens: 300 } }));
  p.push(pe("r2", "a2", { role: "toolResult", toolCallId: "c1", content: [{ type: "text", text: "x" }] }));
  // The next prompt hangs off a1: u2 and all after it are another branch now.
  const b = p.push(pu("u3", "a1", "second, again"));
  assert.deepEqual(new Set(b.removes), new Set(["u2", "c1"]));
  assert.deepEqual(b.upserts.map((u) => u.id), ["u3"]);
  assert.equal(p.usage?.context, 100);
  p.push(pa("a3", "u3", "three"));
  // A summary of the abandoned branch, then back to it: its rows come back, the other branch's go.
  const s = p.push(j({ type: "branch_summary", id: "bs", parentId: "r2", fromId: "a3", summary: "Tried again." }));
  assert.deepEqual(new Set(s.removes), new Set(["u3", "a3:0"]));
  assert.deepEqual(s.upserts.map((u) => u.id), ["u2", "c1", "c1", "bs"]);
  assert.equal((s.upserts.at(-2) as any).status, "done");
  assert.deepEqual([s.upserts.at(-1)!.kind, (s.upserts.at(-1) as any).text], ["system", "Tried again."]);
  // Back to the very start (the first message re-edited): everything goes.
  const r = p.push(pu("u4", null, "redo"));
  assert.deepEqual(new Set(r.removes), new Set(["u1", "a1:0", "u2", "c1", "bs"]));
  // Entries without parents (older files, tests) read top to bottom as before.
  const q = new PiProjector();
  q.push(j({ type: "message", id: "x", message: { role: "user", content: "hi" } }));
  assert.equal(q.push(j({ type: "message", id: "y", message: { role: "user", content: "hi" } })).removes, undefined);
});

test("pi: Go back cuts the chat before a message at once; Pi's next entry agrees", () => {
  const p = new PiProjector();
  p.push(pu("u1", null, "first"));
  p.push(pa("a1", "u1", "one", { totalTokens: 100 }));
  p.push(pu("u2", "a1", "second"));
  p.push(pa("a2", "u2", "two", { totalTokens: 200 }));
  assert.equal(p.entryOf("a2:0"), "a2");
  assert.deepEqual(p.cutBefore("u2"), ["u2", "a2:0"]);
  assert.equal(p.usage?.context, 100);
  assert.equal(p.cutBefore("u2"), undefined);
  const n = p.push(pu("u3", "a1", "edited"));
  assert.equal(n.removes, undefined);
  assert.deepEqual(n.upserts.map((u) => u.id), ["u3"]);
});

test("pi: compaction, model and thinking changes, extension messages, usage entries", () => {
  const p = new PiProjector();
  p.push(j({ type: "model_change", id: "m0", parentId: null, provider: "anthropic", modelId: "claude-opus-5-5" }));
  assert.equal(p.usage?.model, "claude-opus-5-5");
  p.push(j({ type: "thinking_level_change", id: "t0", parentId: "m0", thinkingLevel: "medium" }));
  assert.equal(p.thinkingLevel, "medium");
  p.push(pu("u1", "t0", "go"));
  p.push(pa("a1", "u1", "ok", { totalTokens: 5000, cost: { total: 0.5 } }));
  const c = p.push(j({ type: "compaction", id: "k1", parentId: "a1", summary: "...", firstKeptEntryId: "u1", tokensBefore: 5000, usage: { cost: { total: 0.25 } } }));
  assert.deepEqual([c.upserts[0].kind, (c.upserts[0] as any).text], ["system", "Conversation compacted"]);
  assert.equal(p.usage?.context, 0);
  assert.equal(p.usage?.cost, 0.75);
  p.push(j({ type: "usage", id: "w1", parentId: "k1", kind: "cache_warm", provider: "anthropic", model: "claude-opus-5-5", usage: { cost: { total: 0.25 } } }));
  assert.equal(p.usage?.cost, 1);
  p.push(j({ type: "model_change", id: "m1", parentId: "w1", provider: "openai", modelId: "gpt-x" }));
  p.push(j({ type: "thinking_level_change", id: "t1", parentId: "m1", thinkingLevel: "off" }));
  assert.deepEqual([p.usage?.model, p.thinkingLevel, p.usage?.cost], ["gpt-x", "off", 1]);
  const shown = p.push(j({ type: "custom_message", id: "x1", parentId: "t1", customType: "goal", content: [{ type: "text", text: "Goal met" }], display: true }));
  assert.deepEqual([shown.upserts[0].kind, (shown.upserts[0] as any).text], ["system", "Goal met"]);
  assert.equal(p.push(j({ type: "custom_message", id: "x2", parentId: "x1", customType: "state", content: "hidden", display: false })).upserts.length, 0);
  assert.equal(p.push(pe("s1", "x2", { role: "system", content: "You are Pi" })).upserts.length, 0);
});

// Codex rollout events beyond messages and tools (synthetic lines, field names as Codex 0.174 writes them).
const cx = {
  ev: (payload: unknown) => j({ type: "event_msg", payload }),
  item: (item: unknown) => j({ type: "event_msg", payload: { type: "item_completed", item } }),
  user: (id: string, text: string) => j({ type: "event_msg", payload: { type: "item_completed", item: { type: "UserMessage", id, content: [{ type: "text", text }] } } }),
  say: (id: string, text: string) => j({ type: "response_item", payload: { type: "message", role: "assistant", id, content: [{ type: "output_text", text }] } }),
  call: (id: string, name: string, args: unknown) => j({ type: "response_item", payload: { type: "function_call", call_id: id, name, arguments: JSON.stringify(args) } }),
};

test("codex: settings from thread_settings_applied and turn_context: access level, effort, Plan, fast", async () => {
  const { codexAccessId } = await import("../src/codex.ts");
  assert.equal(codexAccessId(":read-only", "on-request", "user"), "read-only");
  assert.equal(codexAccessId(":workspace", "on-request", "user"), "on-request");
  assert.equal(codexAccessId(":workspace", { granular: { rules: false } }, "user"), "on-request");
  assert.equal(codexAccessId(":workspace", "on-request", "auto_review"), "approve-for-me");
  assert.equal(codexAccessId(":danger-full-access", "never", "user"), "full-access");
  assert.equal(codexAccessId(":workspace", "never", "user"), undefined);
  assert.equal(codexAccessId("my-profile", "on-request", "user"), undefined);
  const p = new CodexProjector();
  assert.deepEqual([p.settings, p.settingsSeq], [{}, 0]);
  p.push(cx.ev({
    type: "thread_settings_applied",
    thread_id: "t",
    thread_settings: {
      model: "gpt-x", service_tier: "default", approval_policy: "on-request", approvals_reviewer: "user", active_permission_profile: { id: ":workspace" },
      reasoning_effort: "medium", collaboration_mode: { mode: "default", settings: { model: "gpt-x", reasoning_effort: "medium" } },
    },
  }));
  assert.deepEqual(p.settings, { access: "on-request", effort: "medium", plan: false, fast: false });
  assert.equal(p.settingsSeq, 1);
  // Changed in Codex's own /permissions menu, then Plan mode and the fast tier.
  p.push(cx.ev({ type: "thread_settings_applied", thread_settings: { approval_policy: "on-request", approvals_reviewer: "auto_review", active_permission_profile: { id: ":workspace" }, service_tier: "fast", collaboration_mode: { mode: "plan", settings: { reasoning_effort: "high" } } } }));
  assert.deepEqual(p.settings, { access: "approve-for-me", effort: "high", plan: true, fast: true });
  // A turn's context: its effort, policy and profile; no collaboration mode leaves Plan as it was.
  p.push(j({ type: "turn_context", payload: { model: "gpt-x", effort: "low", approval_policy: "never", approvals_reviewer: "user", active_permission_profile: { id: ":danger-full-access" } } }));
  assert.deepEqual(p.settings, { access: "full-access", effort: "low", plan: true, fast: true });
  const seq = p.settingsSeq;
  p.push(j({ type: "turn_context", payload: { model: "gpt-x", effort: "low", approval_policy: "never", active_permission_profile: { id: ":danger-full-access" } } }));
  assert.equal(p.settingsSeq, seq);
  // A custom provider's null effort is no effort.
  p.push(cx.ev({ type: "thread_settings_applied", thread_settings: { collaboration_mode: { mode: "default", settings: { reasoning_effort: null } } } }));
  assert.deepEqual(p.settings, { access: "full-access", effort: "low", plan: false, fast: true });
});

test("codex: a backtrack (thread_rolled_back) takes back its last user turns and all after them", () => {
  const p = new CodexProjector();
  p.push(cx.user("u1", "first"));
  p.push(cx.say("a1", "one"));
  p.push(cx.user("u2", "second"));
  p.push(cx.call("c2", "exec_command", { cmd: "ls" }));
  p.push(cx.say("a2", "two"));
  p.push(cx.user("u3", "third"));
  p.push(cx.say("a3", "three"));
  const r = p.push(cx.ev({ type: "thread_rolled_back", num_turns: 2 }));
  assert.deepEqual(r.removes, ["u2", "c2", "a2", "u3", "a3"]);
  // The next turn goes on from the first: one more back takes only it.
  p.push(cx.user("u4", "again"));
  p.push(cx.say("a4", "four"));
  assert.deepEqual(p.push(cx.ev({ type: "thread_rolled_back", num_turns: 1 })).removes, ["u4", "a4"]);
  // Nothing to take back: no removes.
  assert.equal(p.push(cx.ev({ type: "thread_rolled_back", num_turns: 0 })).removes, undefined);
  assert.deepEqual(p.push(cx.ev({ type: "thread_rolled_back", num_turns: 9 })).removes, ["u1", "a1"]);
});

test("codex: a backtrack drops the to-do list its turns wrote", () => {
  const p = new CodexProjector();
  p.push(cx.user("u1", "plan it"));
  p.push(cx.call("p1", "update_plan", { plan: [{ step: "a", status: "pending" }] }));
  p.push(cx.user("u2", "more"));
  p.push(cx.call("p2", "update_plan", { plan: [{ step: "a", status: "completed" }, { step: "b", status: "pending" }] }));
  assert.equal(p.todos.current()?.toolId, "p2");
  p.push(cx.ev({ type: "thread_rolled_back", num_turns: 1 }));
  assert.equal(p.todos.current()?.toolId, "p1");
});

test("codex: compaction is one row (item or event) and the context starts over", () => {
  const p = new CodexProjector();
  p.push(cx.ev({ type: "token_count", info: { last_token_usage: { input_tokens: 900, output_tokens: 100, total_tokens: 1000 }, model_context_window: 4000 } }));
  assert.equal(p.usage?.context, 1000);
  p.push(cx.ev({ type: "task_started" }));
  const a = p.push(cx.item({ type: "ContextCompaction", id: "cc1" }));
  assert.deepEqual(a.upserts, [{ id: "cc1", kind: "system", text: "Conversation compacted", tone: "info", ts: undefined }]);
  assert.equal(p.usage?.context, 0);
  assert.equal(p.push(cx.ev({ type: "context_compacted" })).upserts.length, 0);
  // A later compaction, in its own turn, from its event alone.
  p.push(cx.ev({ type: "task_started" }));
  assert.equal((p.push(cx.ev({ type: "context_compacted" })).upserts[0] as any)?.text, "Conversation compacted");
});

test("codex: image views and generated images are tool rows with their pictures", () => {
  const dir = mkdtempSync(join(process.env.ADE_TEST_TMP ?? tmpdir(), "ade-cx-img-"));
  const pic = join(dir, "shot.png");
  writeFileSync(pic, "png");
  const p = new CodexProjector();
  p.push(cx.call("v1", "view_image", { path: pic }));
  const v = p.push(cx.item({ type: "ImageView", id: "v1", path: pic })).upserts[0] as any;
  assert.deepEqual([v.id, v.title, v.status, v.imagePaths], ["v1", "View shot.png", "done", [pic]]);
  // Codex 0.179 writes the path as a file:// URL.
  const u = p.push(cx.item({ type: "ImageView", id: "v2", path: pathToFileURL(pic).href })).upserts[0] as any;
  assert.deepEqual([u.title, u.detail, u.imagePaths], ["View shot.png", pic, [pic]]);
  const g = p.push(cx.item({ type: "ImageGeneration", id: "g1", status: "completed", revised_prompt: "A red fox in snow", result: "", saved_path: pic })).upserts[0] as any;
  assert.deepEqual([g.name, g.title, g.detail, g.status, g.imagePaths], ["image_generation", "Generated “A red fox in snow”", "A red fox in snow", "done", [pic]]);
  // A file that is gone shows no picture; a failed one says so.
  const f = p.push(cx.item({ type: "ImageGeneration", id: "g2", status: "failed", saved_path: join(dir, "none.png") })).upserts[0] as any;
  assert.deepEqual([f.status, f.imagePaths, f.title], ["error", undefined, "Couldn't generate an image"]);
});

test("codex 0.179: a command's item comes before its call's output; the item's clean output stands", () => {
  const p = new CodexProjector();
  p.push(cx.call("c1", "exec_command", { cmd: "cat a.txt" }));
  const done = p.push(cx.item({ type: "CommandExecution", id: "c1", command: ["/bin/zsh", "-lc", "cat a.txt"], status: "completed", exit_code: 0, aggregated_output: "notes" })).upserts[0] as any;
  assert.deepEqual([done.id, done.name, done.status], ["c1", "exec_command", "done"]);
  const raw = j({ type: "response_item", payload: { type: "function_call_output", call_id: "c1", output: "Chunk ID: 1\nWall time: 0.0 seconds\nProcess exited with code 0\nOutput:\nnotes" } });
  assert.equal(p.push(raw).upserts.length, 0);
});

test("codex: an MCP call's item settles its row with the tool's answer", () => {
  const p = new CodexProjector();
  p.push(j({ type: "response_item", payload: { type: "function_call", call_id: "m1", namespace: "mcp__docs", name: "search", arguments: JSON.stringify({ q: "x" }) } }));
  const done = p.push(cx.item({ type: "McpToolCall", id: "m1", server: "docs", tool: "search", arguments: { q: "x" }, status: "completed", result: { content: [{ type: "text", text: "3 hits" }], isError: false } })).upserts[0] as any;
  assert.deepEqual([done.id, done.status, done.result, done.name], ["m1", "done", "3 hits", "search"]);
  // No call row before it: a row of its own; a failed one is an error.
  const bad = p.push(cx.item({ type: "McpToolCall", id: "m2", server: "docs", tool: "fetch", arguments: { title: "Fetch the page" }, status: "failed", result: { content: [{ type: "text", text: "blocked" }], isError: true } })).upserts[0] as any;
  assert.deepEqual([bad.title, bad.status, bad.result], ["Fetch the page", "error", "blocked"]);
});

test("codex: a review shows its start, its end and its findings", () => {
  const p = new CodexProjector();
  p.push(cx.ev({ type: "task_started" }));
  const s = p.push(cx.item({ type: "EnteredReviewMode", id: "r1", target: { type: "uncommittedChanges" } }));
  assert.equal((s.upserts[0] as any).text, "Code review started");
  assert.equal(p.push(cx.ev({ type: "entered_review_mode", target: {} })).upserts.length, 0);
  const review_output = {
    findings: [{ title: "Off by one", body: "The loop skips the last row.", confidence_score: 0.8, priority: 1, code_location: { absolute_file_path: "/w/a.ts", line_range: { start: 4, end: 6 } } }],
    overall_correctness: "patch is incorrect",
    overall_explanation: "One bug.",
    overall_confidence_score: 0.7,
  };
  const e = p.push(cx.item({ type: "ExitedReviewMode", id: "r2", review_output }));
  assert.equal((e.upserts[0] as any).text, "Code review finished");
  const found = e.upserts[1] as any;
  assert.equal(found.kind, "assistant");
  assert.match(found.text, /^\*\*Patch is incorrect\.\*\* One bug\./);
  assert.match(found.text, /\[P1\] \*\*Off by one\*\* — `\/w\/a\.ts:4-6`\n  The loop skips the last row\./);
  assert.equal(p.push(cx.ev({ type: "exited_review_mode", review_output })).upserts.length, 0);
});

test("codex: Plan mode's proposed plan is a plan row, once, from its item or its <proposed_plan> block", () => {
  const p = new CodexProjector();
  const r = p.push(cx.say("a1", "Here it is.\n<proposed_plan>\n# Ship it\n- step one\n</proposed_plan>"));
  assert.deepEqual(r.upserts.map((u: any) => [u.kind, u.name ?? u.text]), [["assistant", "Here it is."], ["tool", "proposed_plan"]]);
  const plan = r.upserts[1] as any;
  assert.deepEqual([plan.title, plan.detail, plan.status], ["Proposed a plan", "# Ship it\n- step one", "done"]);
  assert.equal(p.push(cx.item({ type: "Plan", id: "pl1", text: "# Ship it\n- step one" })).upserts.length, 0);
  const only = p.push(cx.item({ type: "Plan", id: "pl2", text: "# Another" })).upserts[0] as any;
  assert.deepEqual([only.id, only.name, only.detail], ["pl2", "proposed_plan", "# Another"]);
  // A reply that is only the plan shows no empty bubble.
  assert.deepEqual(p.push(cx.say("a2", "<proposed_plan>\n# Third\n</proposed_plan>")).upserts.map((u) => u.kind), ["tool"]);
});

test("codex: rate limits ride on the usage; nulls (custom providers) leave them out", () => {
  const p = new CodexProjector();
  const info = { last_token_usage: { input_tokens: 10, output_tokens: 5, total_tokens: 15 } };
  p.push(cx.ev({ type: "token_count", info, rate_limits: { limit_id: "codex", primary: null, secondary: null, credits: null } }));
  assert.equal(p.usage?.limits, undefined);
  p.push(cx.ev({ type: "token_count", info, rate_limits: { primary: { used_percent: 42, window_minutes: 300, resets_at: 1797600000 }, secondary: { used_percent: 7.5, window_minutes: 10080, resets_at: null } } }));
  assert.deepEqual(p.usage?.limits, [{ usedPercent: 42, windowMinutes: 300, resetsAt: 1797600000000 }, { usedPercent: 7.5, windowMinutes: 10080 }]);
  // A count with no usage info still updates them; the next usage keeps them.
  p.push(cx.ev({ type: "token_count", info: null, rate_limits: { primary: { used_percent: 50, window_minutes: 300 } } }));
  assert.deepEqual(p.usage?.limits, [{ usedPercent: 50, windowMinutes: 300 }]);
  p.push(cx.ev({ type: "token_count", info, rate_limits: null }));
  assert.deepEqual(p.usage?.limits, [{ usedPercent: 50, windowMinutes: 300 }]);
});

test("codex: a background shell settles when its CommandExecution ends, or when /stop ends them all", () => {
  const p = new CodexProjector();
  const out = (id: string, output: string) => j({ type: "response_item", payload: { type: "function_call_output", call_id: id, output } });
  p.push(cx.call("e1", "exec_command", { cmd: "npm run dev" }));
  p.push(out("e1", "Process running with session ID 7\nOutput:\nready"));
  p.push(cx.call("e2", "exec_command", { cmd: "npm run watch" }));
  p.push(out("e2", "Process running with session ID 8\nOutput:\n"));
  // Still running: nothing changes.
  assert.equal(p.push(cx.item({ type: "CommandExecution", id: "e1", process_id: "7", command: ["/bin/zsh", "-lc", "npm run dev"], status: "in_progress" })).upserts.length, 0);
  const end = p.push(cx.item({ type: "CommandExecution", id: "e1", process_id: "7", command: ["/bin/zsh", "-lc", "npm run dev"], status: "completed", exit_code: 1, aggregated_output: "crashed" })).upserts[0] as any;
  assert.deepEqual([end.id, end.status, end.bg, end.title, end.result], ["e1", "error", "shell", "npm run dev", "crashed"]);
  const stopped = p.stopShells() as any[];
  assert.deepEqual(stopped.map((t) => [t.id, t.status, t.bg]), [["e2", "error", "shell"]]);
  assert.deepEqual(p.stopShells(), []);
});

test("codex: sub-agent control calls read as what they do", () => {
  const p = new CodexProjector();
  p.push(cx.call("s1", "spawn_agent", { task_name: "explore" }));
  p.push(cx.item({ type: "SubAgentActivity", id: "s1", kind: "started", agent_thread_id: "th1", agent_path: "/root/explore", agent_nickname: "Ada" }));
  const title = (name: string, args: unknown) => (p.push(cx.call(`c-${name}`, name, args)).upserts[0] as any).title;
  assert.equal(title("send_input", { id: "th1", message: "also check b" }), "Message Ada");
  assert.equal(title("send_message", { target: "/root/explore", message: "hi" }), "Message Ada");
  assert.equal(title("followup_task", { target: "explore", message: "next" }), "New task for explore");
  assert.equal(title("wait_agent", { targets: ["th1"] }), "Wait for Ada");
  assert.equal(title("wait", { ids: ["th1", "th2"] }), "Wait for agents");
  assert.equal(title("close_agent", { id: "th1" }), "Close Ada");
  assert.equal(title("interrupt_agent", { target: "th1" }), "Interrupt Ada");
  assert.equal(title("list_agents", {}), "List agents");
  assert.equal(title("resume_agent", { id: "th9" }), "Resume th9");
  // The call's item settles its row (a spawn's own end settles the spawn).
  const settled = p.push(cx.item({ type: "CollabAgentToolCall", id: "c-close_agent", tool: "close_agent", status: "completed", receiver_thread_ids: ["th1"] })).upserts[0] as any;
  assert.deepEqual([settled.title, settled.status], ["Close Ada", "done"]);
  assert.equal(p.push(cx.item({ type: "CollabAgentToolCall", id: "s1", tool: "spawn_agent", status: "completed" })).upserts.length, 0);
});
