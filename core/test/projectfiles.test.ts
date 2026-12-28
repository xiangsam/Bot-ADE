import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, renameSync, rmSync, statSync, symlinkSync, truncateSync, utimesSync, writeFileSync } from "node:fs";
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

test("the Files pane reads text, cut at its cap; any file the account can read, wherever it is", async () => {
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
    assert.deepEqual((await readProjectFile(cwd, "a.ts")), { path: "a.ts", size: 13, text: "const a = 1;\n" });
    assert.deepEqual((await readProjectFile(cwd, "pic.png")), { path: "pic.png", size: 4, binary: true });
    const big = await readProjectFile(cwd, "big.txt");
    assert.equal(big.truncated, true);
    assert.equal(big.text, "x".repeat(READ_MAX - 1));
    // Outside the project: the system's permissions decide, nothing else.
    assert.equal((await readProjectFile(cwd, "../secret.txt")).text, "s");
    assert.equal((await readProjectFile(cwd, join(top, "secret.txt"))).text, "s");
    symlinkSync(join(top, "secret.txt"), join(cwd, "link.txt"));
    assert.equal((await readProjectFile(cwd, "link.txt")).text, "s");
    const home = process.env.HOME;
    process.env.HOME = top;
    try {
      assert.equal((await readProjectFile(cwd, "~/secret.txt")).text, "s");
    } finally {
      process.env.HOME = home;
    }
    await assert.rejects(() => readProjectFile(cwd, "nope.ts"), /There is no file nope\.ts/);
    await assert.rejects(() => readProjectFile(cwd, top), /is a folder/);
    await assert.rejects(() => readProjectFile(cwd, ""), /Say which file/);
    symlinkSync("loop", join(cwd, "loop"));
    await assert.rejects(() => readProjectFile(cwd, "loop"), /leads back to itself/);
    await assert.rejects(() => readProjectFile(cwd, "x".repeat(5000)), /There is no file x+…/);
    await assert.rejects(() => readProjectFile(cwd, "a\0b"), /There is no file/);
    // (It would never end.)
    await assert.rejects(() => readProjectFile(cwd, "/dev/zero"), /isn't a file that can be shown/);
    if (process.getuid?.() !== 0) {
      chmodSync(join(top, "secret.txt"), 0);
      await assert.rejects(() => readProjectFile(cwd, "../secret.txt"), /isn't allowed to read/);
    }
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

test("files that never answer are given up on, and only two are waited for at once", async () => {
  const { inTime } = await import("../src/projectfiles.ts");
  const ends: (() => void)[] = [];
  let started = 0;
  const stuck = () => (started++, new Promise<void>((r) => ends.push(r)));
  const all = [1, 2, 3].map((n) => inTime(`f${n}`, stuck, 40));
  for (const p of all) await assert.rejects(p, /takes too long/);
  assert.equal(started, 2);
  ends.forEach((f) => f());
  await new Promise((r) => setImmediate(r));
  assert.equal(await inTime("ok", async () => 7, 1000), 7);
  assert.equal(started, 2, "the one given up on never starts");
});

test("a picture's bytes come in pages, marked by when it was written; one too large says its size", async () => {
  const { filePage, SHOW_MAX } = await import("../src/projectfiles.ts");
  const cwd = mkdtempSync(join(tmpdir(), "ade-pg-"));
  const png = Buffer.from([0x89, 0x50, 0, 1, 2, 3, 4]);
  writeFileSync(join(cwd, "a.png"), png);
  try {
    const all = await filePage(cwd, "a.png");
    assert.deepEqual([Buffer.from(all.data, "base64"), all.total], [png, 7]);
    const end = await filePage(cwd, "a.png", 5, 100);
    assert.deepEqual([[...Buffer.from(end.data, "base64")], end.stamp], [[3, 4], all.stamp]);
    assert.equal((await filePage(cwd, "a.png", 99)).data, "");
    assert.equal((await filePage(cwd, "a.png", 0, 100, all.stamp)).data, "");
    // Another file put there with the same time and size.
    writeFileSync(join(cwd, "b.png"), Buffer.alloc(7, 9));
    const { atime, mtime } = statSync(join(cwd, "a.png"));
    utimesSync(join(cwd, "b.png"), atime, mtime);
    await new Promise((r) => setTimeout(r, 5));
    renameSync(join(cwd, "b.png"), join(cwd, "a.png"));
    assert.notEqual((await filePage(cwd, "a.png", 0, 100, all.stamp)).data, "");
    writeFileSync(join(cwd, "a.png"), Buffer.concat([png, png]));
    assert.notEqual((await filePage(cwd, "a.png")).stamp, all.stamp);
    writeFileSync(join(cwd, "big.pdf"), "");
    truncateSync(join(cwd, "big.pdf"), SHOW_MAX + 1);
    await assert.rejects(() => filePage(cwd, "big.pdf"), (e: any) => e.kind === "too_big" && /26 MB: files up to 25 MB/.test(e.message));
    await assert.rejects(() => filePage(cwd, "gone.png"), /There is no file gone\.png/);
    await assert.rejects(() => filePage(cwd, "."), /is a folder/);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

test("files.list says when it left files out", async () => {
  const { listFiles } = await import("../src/projectfiles.ts");
  const cwd = mkdtempSync(join(tmpdir(), "ade-cut-"));
  try {
    mkdirSync(join(cwd, "1/2/3/4/5/6/7/8/9"), { recursive: true });
    writeFileSync(join(cwd, "a.txt"), "a");
    assert.equal(((await listFiles(cwd, { hash: "" })) as any).cut, true);
    rmSync(join(cwd, "1"), { recursive: true });
    assert.equal(((await listFiles(cwd, { hash: "", fresh: true })) as any).cut, undefined);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});
