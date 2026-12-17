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

test("a Codex fork's chat starts with its parent's conversation up to the fork", async () => {
  const { mkdirSync } = await import("node:fs");
  const home = mkdtempSync(join(tmpdir(), "ade-cxhome-"));
  const day = join(home, "sessions", "2026", "12", "17");
  mkdirSync(day, { recursive: true });
  const parent = "01a281f1-eeab-77a3-aa37-cf4c3f14e395";
  const um = (ordinal: number, text: string) => ({ ordinal, type: "event_msg", payload: { type: "item_completed", item: { type: "UserMessage", id: `u${ordinal}`, content: [{ type: "text", text }] } } });
  writeFileSync(join(day, `rollout-2026-12-17T12-00-00-${parent}.jsonl`), [{ ordinal: 0, type: "session_meta", payload: { id: parent, cwd: "/w" } }, um(1, "before the fork"), um(2, "after the fork, in the parent")].map(j).join("\n") + "\n");
  const prev = process.env.CODEX_HOME;
  process.env.CODEX_HOME = home;
  try {
    const { codexForkPrefix } = await import("../src/codex.ts");
    const meta = j({ type: "session_meta", payload: { id: "child", cwd: "/w", forked_from_id: parent, forked_from_ordinal_exclusive: 2 } });
    const lines = codexForkPrefix(meta);
    assert.equal(lines.length, 1);
    assert.match(lines[0], /before the fork/);
    assert.deepEqual(codexForkPrefix(j({ type: "session_meta", payload: { id: "x" } })), []);
  } finally {
    if (prev === undefined) delete process.env.CODEX_HOME;
    else process.env.CODEX_HOME = prev;
  }
});
