import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readSession } from "../src/sessions.ts";

const j = (o: object) => JSON.stringify(o);
function file(name: string, lines: object[]): string {
  const dir = mkdtempSync(join(tmpdir(), "ade-sessions-"));
  const p = join(dir, name);
  writeFileSync(p, lines.map(j).join("\n") + "\n");
  return p;
}

test("a CLI's session: its folder, first message (or the CLI's own title), and messages", () => {
  const claude = file("1111-2222.jsonl", [
    { type: "permission-mode", permissionMode: "default" },
    { type: "user", uuid: "u1", cwd: "/work/app", message: { role: "user", content: "fix the login page\nplease" } },
    { type: "assistant", uuid: "a1", message: { content: [{ type: "text", text: "Done." }] } },
    { type: "user", uuid: "u2", cwd: "/work/app", message: { role: "user", content: "thanks" } },
  ]);
  assert.deepEqual(readSession("claude", claude, 5), { provider: "claude", sessionId: "1111-2222", cwd: "/work/app", title: "fix the login page", mtimeMs: 5, messages: 2 });

  const named = file("3333.jsonl", [{ type: "user", uuid: "u1", cwd: "/w", message: { role: "user", content: "x" } }, { type: "ai-title", aiTitle: "Fix the thing" }]);
  assert.equal(readSession("claude", named, 0)?.title, "Fix the thing");

  const pi = file("2026-12-17T00-00-00-000Z_abcd.jsonl", [
    { type: "session", version: 3, id: "abcd", cwd: "/work/pi" },
    { type: "message", id: "1", message: { role: "user", content: [{ type: "text", text: "draw a cat" }] } },
  ]);
  assert.deepEqual(readSession("pi", pi, 1), { provider: "pi", sessionId: "abcd", cwd: "/work/pi", title: "draw a cat", mtimeMs: 1, messages: 1 });

  const codex = file("rollout-2026-12-17T05-10-53-01a2807a-adb3-7661-9c7f-e424dcd1d20a.jsonl", [
    { type: "session_meta", payload: { id: "01a2807a-adb3-7661-9c7f-e424dcd1d20a", cwd: "/work/cx", thread_source: "user" } },
    { type: "event_msg", payload: { type: "item_completed", item: { type: "UserMessage", id: "u1", content: [{ type: "text", text: "add tests" }] } } },
  ]);
  const cx = readSession("codex", codex, 2);
  assert.equal(cx?.sessionId, "01a2807a-adb3-7661-9c7f-e424dcd1d20a");
  assert.equal(cx?.cwd, "/work/cx");
  assert.equal(cx?.title, "add tests");

  // Nothing said, or one of Codex's own threads: not a session to offer.
  assert.equal(readSession("claude", file("4444.jsonl", [{ type: "permission-mode", cwd: "/w" }]), 0), null);
  const sub = file("rollout-x-01a2807a-adb3-7661-9c7f-e424dcd1d20b.jsonl", [
    { type: "session_meta", payload: { id: "01a2807a-adb3-7661-9c7f-e424dcd1d20b", cwd: "/w", thread_source: "subagent" } },
    { type: "event_msg", payload: { type: "item_completed", item: { type: "UserMessage", id: "u1", content: [{ type: "text", text: "hi" }] } } },
  ]);
  assert.equal(readSession("codex", sub, 0), null);
  // A first message too big to read: still listed, untitled.
  const huge = file("5555.jsonl", [{ type: "user", uuid: "u1", cwd: "/work/big", message: { role: "user", content: "x".repeat(2 << 20) } }]);
  assert.deepEqual(readSession("claude", huge, 0), { provider: "claude", sessionId: "5555", cwd: "/work/big", title: "", mtimeMs: 0, messages: 1 });
});
