import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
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

test("the start page's files: staged before there is an agent, moved into its folder when it starts", async () => {
  process.env.ADE_HOME = realpathSync(mkdtempSync(join(tmpdir(), "ade-stage-")));
  const { AgentManager } = await import("../src/agents.ts");
  const mgr: any = Object.create(AgentManager.prototype);
  const a = mgr.stageFile("shot 1.png", Buffer.from("x").toString("base64"));
  const b = mgr.stageFile("shot 1.png", Buffer.from("y").toString("base64"));
  assert.equal(a.path, join(process.env.ADE_HOME!, "files", "new", "shot-1.png"));
  assert.equal(b.path, join(process.env.ADE_HOME!, "files", "new", "shot-1-2.png"));
  assert.throws(() => mgr.stageFile("big.bin", Buffer.alloc(25 * 1024 * 1024 + 1).toString("base64")), /over 25 MiB/);
  // A dropped file elsewhere stays where it is; a relative path or a missing file is no file.
  const other = join(process.env.ADE_HOME!, "notes.txt");
  writeFileSync(other, "n");
  const got = mgr.claimStaged("ag1", [a.path, b.path, other, "relative.png", join(process.env.ADE_HOME!, "gone.png")]);
  const home = realpathSync(process.env.ADE_HOME!);
  assert.deepEqual(got, [join(home, "files", "ag1", "shot-1.png"), join(home, "files", "ag1", "shot-1-2.png"), other]);
  assert.equal(readFileSync(got[1], "utf8"), "y");
  assert.ok(!existsSync(a.path), "moved, not copied");
  assert.deepEqual(mgr.claimStaged("ag1", "not a list"), []);
  // One the message names by path moves too, and the message follows it; one elsewhere stays.
  const doc = mgr.stageFile("spec.pdf", Buffer.from("p").toString("base64"));
  assert.equal(mgr.claimNamed("ag1", `Read\n${doc.path} ${other}`, [doc.path, other]), `Read\n${join(home, "files", "ag1", "spec.pdf")} ${other}`);
  assert.ok(!existsSync(doc.path));
  assert.equal(mgr.claimNamed("ag1", "hi", undefined), "hi");
  const [ts, tsx] = ["a.ts", "a.tsx"].map((n) => mgr.stageFile(n, Buffer.from(n).toString("base64")).path);
  assert.equal(mgr.claimNamed("ag2", `${ts} ${tsx}`, [ts, tsx]), `${join(home, "files", "ag2", "a.ts")} ${join(home, "files", "ag2", "a.tsx")}`);
  assert.equal(readFileSync(join(home, "files", "ag2", "a.tsx"), "utf8"), "a.tsx");
});
