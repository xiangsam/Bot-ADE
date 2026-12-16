import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
test("pasted files land under ADE_HOME/files/<agent>, renamed on collision and sanitised", async () => {
  process.env.ADE_HOME = mkdtempSync(join(tmpdir(), "ade-put-"));
  const { AgentManager } = await import("../src/agents.ts");
  const mgr: any = Object.create(AgentManager.prototype);
  mgr.need = () => ({});
  const a = await mgr.putFile("abc", "shot 1.png", Buffer.from("x").toString("base64"));
  const b = await mgr.putFile("abc", "shot 1.png", Buffer.from("y").toString("base64"));
  const c = await mgr.putFile("abc", "../../etc/passwd", Buffer.from("z").toString("base64"));
  assert.equal(a.path, join(process.env.ADE_HOME!, "files", "abc", "shot-1.png"));
  assert.equal(b.path, join(process.env.ADE_HOME!, "files", "abc", "shot-1-2.png"));
  assert.equal(c.path, join(process.env.ADE_HOME!, "files", "abc", "passwd"));
  assert.equal(readFileSync(b.path, "utf8"), "y");
});
