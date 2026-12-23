import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.ADE_HOME = mkdtempSync(join(tmpdir(), "ade-users-"));
const { AgentManager } = await import("../src/agents.ts");

test("chat.users: every message of the user's, held or not, numbered, first line shortened", () => {
  const items = [
    { id: "u1", kind: "user", text: "\n  fix the parser\nand the tests" },
    { id: "a1", kind: "assistant", text: "done" },
    { id: "u2", kind: "user", text: "", images: 2 },
    { id: "u3", kind: "user", text: "x".repeat(200) },
    { id: "u4", kind: "user", text: "> The fix is in.\n\nShip it" },
    { id: "u5", kind: "user", text: "> only a quote" },
    { id: "u6", kind: "user", text: "> The fix is in.", images: 1 },
  ];
  const s: any = { order: items.map((i) => i.id), items: new Map(items.map((i) => [i.id, i])) };
  const mgr: any = Object.create(AgentManager.prototype);
  Object.assign(mgr, { need: () => s, unshelve: () => {} });
  const { users } = mgr.chatUsers("a");
  assert.deepEqual(users.slice(0, 2), [
    { id: "u1", text: "fix the parser", n: 1 },
    { id: "u2", text: "", n: 2, images: 2 },
  ]);
  assert.equal(users[2].n, 3);
  // A reply to a message: its own words, not the quote.
  assert.deepEqual(users.slice(3).map((u: any) => u.text), ["Ship it", "> only a quote", ""]);
  assert.equal(users[2].text, `${"x".repeat(120)}…`);
});
