import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { projectPath } from "../src/projectfiles.ts";

test("only a regular file inside the agent's folder may be opened", () => {
  const top = mkdtempSync(join(tmpdir(), "ade-pp-"));
  const cwd = join(top, "repo");
  mkdirSync(join(cwd, "src"), { recursive: true });
  mkdirSync(join(cwd, "Tool.app"));
  writeFileSync(join(cwd, "src/a.ts"), "x");
  writeFileSync(join(top, "secret.txt"), "s");
  symlinkSync(join(top, "secret.txt"), join(cwd, "out.txt"));
  try {
    assert.ok(projectPath(cwd, "src/a.ts")?.endsWith("/repo/src/a.ts"));
    assert.equal(projectPath(cwd, "../secret.txt"), null); // outside
    assert.equal(projectPath(cwd, "src/../../secret.txt"), null);
    assert.equal(projectPath(cwd, "out.txt"), null); // a link leading outside
    assert.equal(projectPath(cwd, join(cwd, "src/a.ts")), null); // absolute
    assert.equal(projectPath(cwd, "Tool.app"), null); // a bundle is a folder
    assert.equal(projectPath(cwd, "missing.ts"), null);
    assert.equal(projectPath(cwd, ""), null);
  } finally {
    rmSync(top, { recursive: true, force: true });
  }
});
