import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, realpathSync, writeFileSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { commitFiles, discardFile, push, repoState, restoreSnapshot, rollup, snapshot, snapshotDiff } from "../src/git.ts";

function repo(): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "ade-git-")));
  const g = (...a: string[]) => execFileSync("git", ["-C", dir, ...a], { stdio: "pipe" });
  g("init", "-q", "-b", "main");
  g("config", "user.email", "t@example.com");
  g("config", "user.name", "T");
  writeFileSync(join(dir, "a.txt"), "one\n");
  writeFileSync(join(dir, ".gitignore"), "build/\n");
  g("add", ".");
  g("commit", "-qm", "first");
  return dir;
}
const git = (dir: string, ...a: string[]) => execFileSync("git", ["-C", dir, ...a], { stdio: "pipe" }).toString().trim();

test("repo state: branch, dirt, and ahead of a remote it never pushed to", async () => {
  const r = repo();
  writeFileSync(join(r, "a.txt"), "two\n");
  writeFileSync(join(r, "new.txt"), "n\n");
  const st = await repoState(r);
  assert.equal(st?.branch, "main");
  assert.equal(st?.detached, false);
  assert.equal(st?.dirty, 2);
  assert.equal(st?.remote, undefined);
  assert.equal(await repoState(tmpdir()), null);
});

test("commit takes only the chosen files, new and deleted ones included; other staged work stays staged", async () => {
  const r = repo();
  writeFileSync(join(r, "a.txt"), "two\n");
  writeFileSync(join(r, "new.txt"), "n\n");
  writeFileSync(join(r, "other.txt"), "o\n");
  git(r, "add", "other.txt");
  const { sha } = await commitFiles(r, ["a.txt", "new.txt"], "Change a, add new");
  assert.match(sha, /^[0-9a-f]{7,}$/);
  assert.deepEqual(git(r, "show", "--name-only", "--format=", "HEAD").split("\n").sort(), ["a.txt", "new.txt"]);
  assert.equal(git(r, "diff", "--cached", "--name-only"), "other.txt");
  unlinkSync(join(r, "a.txt"));
  await commitFiles(r, ["a.txt"], "Remove a");
  assert.equal(existsSync(join(r, "a.txt")), false);
  await assert.rejects(commitFiles(r, [], "x"), /Choose/);
  await assert.rejects(commitFiles(r, ["other.txt"], "  "), /message/);
});

test("push: the first one sets the upstream; then ahead and behind follow it", async () => {
  const r = repo();
  const remote = realpathSync(mkdtempSync(join(tmpdir(), "ade-remote-")));
  execFileSync("git", ["init", "-q", "--bare", remote]);
  git(r, "remote", "add", "origin", remote);
  assert.equal((await repoState(r))?.ahead, 1);
  assert.deepEqual(await push(r), { upstream: "origin/main" });
  writeFileSync(join(r, "b.txt"), "b\n");
  await commitFiles(r, ["b.txt"], "b");
  const st = await repoState(r);
  assert.equal(st?.upstream, "origin/main");
  assert.equal(st?.ahead, 1);
  assert.equal(st?.behind, 0);
  await push(r);
  assert.equal((await repoState(r))?.ahead, 0);
  git(r, "checkout", "-q", "--detach");
  await assert.rejects(push(r), /detached/);
});

test("discard: a changed file goes back, a new one goes away", async () => {
  const r = repo();
  writeFileSync(join(r, "a.txt"), "changed\n");
  writeFileSync(join(r, "new.txt"), "n\n");
  await discardFile(r, "a.txt");
  await discardFile(r, "new.txt");
  assert.equal(readFileSync(join(r, "a.txt"), "utf8"), "one\n");
  assert.equal(existsSync(join(r, "new.txt")), false);
  assert.equal(git(r, "status", "--porcelain"), "");
});

test("checkpoints: a turn's diff, and restoring its files without touching the index or branch", async () => {
  const r = repo();
  writeFileSync(join(r, "draft.txt"), "user's own untracked work\n");
  writeFileSync(join(r, "staged.txt"), "s\n");
  git(r, "add", "staged.txt");
  const before = (await snapshot(r))!;
  const head = git(r, "rev-parse", "HEAD");
  // The turn: edits a tracked file, the user's untracked draft, adds a file, deletes one.
  writeFileSync(join(r, "a.txt"), "edited by the agent\n");
  writeFileSync(join(r, "draft.txt"), "overwritten\n");
  writeFileSync(join(r, "added.txt"), "x\n");
  unlinkSync(join(r, ".gitignore"));
  const after = (await snapshot(r))!;
  const diff = await snapshotDiff(r, before, after);
  for (const f of ["a.txt", "draft.txt", "added.txt", ".gitignore"]) assert.ok(diff.includes(`b/${f}`) || diff.includes(`a/${f}`), f);
  assert.equal(git(r, "rev-parse", "HEAD"), head, "a snapshot makes no commit on the branch");
  assert.equal(git(r, "diff", "--cached", "--name-only"), "staged.txt", "the index is untouched");
  const r2 = await restoreSnapshot(r, before);
  assert.deepEqual(r2, { restored: 3, removed: 1 });
  assert.equal(readFileSync(join(r, "a.txt"), "utf8"), "one\n");
  assert.equal(readFileSync(join(r, "draft.txt"), "utf8"), "user's own untracked work\n");
  assert.equal(existsSync(join(r, "added.txt")), false);
  assert.equal(existsSync(join(r, ".gitignore")), true);
  assert.equal(git(r, "diff", "--cached", "--name-only"), "staged.txt");
  assert.equal(await snapshot(tmpdir()), null);
});

test("checks roll up as GitHub shows them", () => {
  assert.equal(rollup([]), "none");
  assert.equal(rollup([{ status: "COMPLETED", conclusion: "SUCCESS" }, { state: "SUCCESS" }]), "pass");
  assert.equal(rollup([{ status: "IN_PROGRESS", conclusion: "" }, { status: "COMPLETED", conclusion: "SUCCESS" }]), "pending");
  assert.equal(rollup([{ status: "IN_PROGRESS" }, { status: "COMPLETED", conclusion: "FAILURE" }]), "fail");
});
