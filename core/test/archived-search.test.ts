import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("archived agents are found by what was said in them, not by tool output", async () => {
  const conf = mkdtempSync(join(tmpdir(), "ade-claude-conf-"));
  process.env.CLAUDE_CONFIG_DIR = conf;
  const { claudeSlug } = await import("../src/claude.ts");
  const { searchArchived } = await import("../src/sessions.ts");
  const dir = join(conf, "projects", claudeSlug("/work/app"));
  mkdirSync(dir, { recursive: true });
  const line = (o: object) => JSON.stringify(o);
  writeFileSync(
    join(dir, "s1.jsonl"),
    [
      line({ type: "user", uuid: "u1", cwd: "/work/app", message: { role: "user", content: "Make the Pomegranate banner bigger" } }),
      line({ type: "assistant", uuid: "a1", message: { content: [{ type: "tool_use", id: "t1", name: "Bash", input: { command: "grep -r zebrafish ." } }] } }),
      line({ type: "assistant", uuid: "a2", message: { content: [{ type: "text", text: "Done: the banner is 48 pt now." }] } }),
    ].join("\n") + "\n",
  );
  const list = [
    { id: "A", provider: "claude", cwd: "/work/app", sessionId: "s1", archivedMs: 2 },
    { id: "B", provider: "claude", cwd: "/work/app", sessionId: "missing", archivedMs: 3 },
    { id: "C", provider: "codex", cwd: "/work/app", archivedMs: 4 }, // no session id
  ];
  assert.deepEqual(await searchArchived(list, "pomegranate"), [{ id: "A", snippet: "Make the Pomegranate banner bigger" }]);
  assert.deepEqual((await searchArchived(list, "48 pt")).map((h) => h.id), ["A"]);
  assert.deepEqual(await searchArchived(list, "zebrafish"), []); // a tool's command, not a message
  assert.deepEqual(await searchArchived(list, '"pomegranate"'), []); // exact case
  assert.deepEqual(await searchArchived(list, "po"), []); // too short
});
