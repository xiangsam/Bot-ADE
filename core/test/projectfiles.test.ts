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

test("the Files pane reads text, cut at its cap; binary files and others' files are refused", async () => {
  const { readProjectFile, READ_MAX } = await import("../src/projectfiles.ts");
  const top = mkdtempSync(join(tmpdir(), "ade-rf-"));
  const cwd = join(top, "repo");
  mkdirSync(cwd, { recursive: true });
  writeFileSync(join(cwd, "a.ts"), "const a = 1;\n");
  writeFileSync(join(cwd, "pic.png"), Buffer.from([0x89, 0x50, 0x00, 0x01]));
  // A big file whose cut falls inside a three-byte character.
  writeFileSync(join(cwd, "big.txt"), "x".repeat(READ_MAX - 1) + "€€");
  writeFileSync(join(top, "secret.txt"), "s");
  try {
    assert.deepEqual(readProjectFile(cwd, "a.ts"), { path: "a.ts", size: 13, text: "const a = 1;\n" });
    assert.deepEqual(readProjectFile(cwd, "pic.png"), { path: "pic.png", size: 4, binary: true });
    const big = readProjectFile(cwd, "big.txt");
    assert.equal(big.truncated, true);
    assert.equal(big.text, "x".repeat(READ_MAX - 1));
    assert.throws(() => readProjectFile(cwd, "../secret.txt"), /isn't one of this project's files/);
    assert.throws(() => readProjectFile(cwd, "nope.ts"), /isn't one of this project's files/);
  } finally {
    rmSync(top, { recursive: true, force: true });
  }
});

test("a fresh file list skips the cache", async () => {
  const { projectFiles } = await import("../src/projectfiles.ts");
  const cwd = mkdtempSync(join(tmpdir(), "ade-pf-"));
  writeFileSync(join(cwd, "a.txt"), "a");
  try {
    assert.deepEqual(await projectFiles(cwd), ["a.txt"]);
    writeFileSync(join(cwd, "b.txt"), "b");
    assert.deepEqual(await projectFiles(cwd), ["a.txt"]);
    assert.deepEqual((await projectFiles(cwd, true)).sort(), ["a.txt", "b.txt"]);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

test("files.list with the hash of the list the caller has: {same:true} while it's unchanged", async () => {
  const { listFiles } = await import("../src/projectfiles.ts");
  const cwd = mkdtempSync(join(tmpdir(), "ade-pf-"));
  writeFileSync(join(cwd, "a.txt"), "a");
  try {
    // An older app sends no hash: the plain list, as before.
    assert.deepEqual(await listFiles(cwd), ["a.txt"]);
    const first = (await listFiles(cwd, { hash: "" })) as { files: string[]; hash: string };
    assert.deepEqual(first.files, ["a.txt"]);
    assert.equal(typeof first.hash, "string");
    assert.deepEqual(await listFiles(cwd, { hash: first.hash }), { same: true, hash: first.hash });
    writeFileSync(join(cwd, "b.txt"), "b");
    const next = (await listFiles(cwd, { hash: first.hash, fresh: true })) as { files: string[]; hash: string };
    assert.deepEqual(next.files.sort(), ["a.txt", "b.txt"]);
    assert.notEqual(next.hash, first.hash);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});
