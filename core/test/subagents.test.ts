import { test } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ClaudeSubagents } from "../src/subagents.ts";

const use = (name: string, input: unknown) => JSON.stringify({ type: "assistant", isSidechain: true, message: { content: [{ type: "tool_use", id: "x", name, input }] } }) + "\n";

test("sub-agents: a running Agent call's own transcript gives its progress", () => {
  const root = mkdtempSync(join(tmpdir(), "ade-sub-"));
  const transcript = join(root, "sess.jsonl");
  writeFileSync(transcript, "");
  const dir = join(root, "sess", "subagents");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "agent-old.meta.json"), JSON.stringify({ toolUseId: "call-old" }));
  writeFileSync(join(dir, "agent-old.jsonl"), use("Read", { file_path: "/x/old.ts" }));
  writeFileSync(join(dir, "agent-a1.meta.json"), JSON.stringify({ toolUseId: "call-1", description: "Review" }));
  writeFileSync(join(dir, "agent-a1.jsonl"), JSON.stringify({ type: "user", isSidechain: true, message: { content: "Review it" } }) + "\n");

  const subs = new ClaudeSubagents(() => transcript);
  assert.equal(subs.scan(["call-1"]).size, 0, "nothing done yet");
  appendFileSync(join(dir, "agent-a1.jsonl"), use("Read", { file_path: "/repo/src/main.ts" }));
  assert.deepEqual(subs.scan(["call-1"]).get("call-1"), { tools: 1, last: "Read main.ts", done: false, summary: undefined });
  // Unchanged: nothing to report.
  assert.equal(subs.scan(["call-1"]).size, 0);
  // A line written in two pieces counts once it is whole.
  const line = use("Grep", { pattern: "TODO" });
  appendFileSync(join(dir, "agent-a1.jsonl"), line.slice(0, 20));
  assert.equal(subs.scan(["call-1"]).size, 0);
  appendFileSync(join(dir, "agent-a1.jsonl"), line.slice(20));
  assert.equal(subs.scan(["call-1"]).get("call-1")?.tools, 2);
  // Its turn ends with a reply: done, with the reply as its summary.
  appendFileSync(join(dir, "agent-a1.jsonl"), JSON.stringify({ type: "assistant", message: { stop_reason: "end_turn", content: [{ type: "text", text: "All good." }] } }) + "\n");
  assert.deepEqual(subs.scan(["call-1"]).get("call-1"), { tools: 2, last: "Search “TODO”", done: true, summary: "All good." });
  // A meta file seen before its call is a wanted row is followed once it is.
  writeFileSync(join(dir, "agent-a2.meta.json"), JSON.stringify({ toolUseId: "call-2" }));
  writeFileSync(join(dir, "agent-a2.jsonl"), use("Read", { file_path: "/r/a.ts" }));
  assert.equal(subs.scan(["call-1"]).has("call-2"), false);
  assert.equal(subs.scan(["call-2"]).get("call-2")?.tools, 1);
  assert.ok((subs.quietMs("call-2") ?? 99) < 1000);
  // No sub-agents folder, no running calls: nothing.
  assert.equal(new ClaudeSubagents(() => join(root, "none.jsonl")).scan(["call-1"]).size, 0);
  assert.equal(subs.scan([]).size, 0);
});
