import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync, unlinkSync } from "node:fs";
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
  const r2 = await restoreSnapshot(r, before, after, "refs/ade/checkpoints/t/1-undo");
  assert.deepEqual(r2, { restored: 3, removed: 1, skipped: [] });
  assert.ok(git(r, "rev-parse", "refs/ade/checkpoints/t/1-undo"), "the tree before the undo is kept");
  assert.equal(readFileSync(join(r, "a.txt"), "utf8"), "one\n");
  assert.equal(readFileSync(join(r, "draft.txt"), "utf8"), "user's own untracked work\n");
  assert.equal(existsSync(join(r, "added.txt")), false);
  assert.equal(existsSync(join(r, ".gitignore")), true);
  assert.equal(git(r, "diff", "--cached", "--name-only"), "staged.txt");
  assert.equal(await snapshot(tmpdir()), null);
});

test("undo leaves files the turn didn't touch, and refuses when its own files changed again", async () => {
  const r = repo();
  writeFileSync(join(r, "b.txt"), "b\n");
  git(r, "add", "b.txt");
  git(r, "commit", "-qm", "b");
  const start = (await snapshot(r))!;
  writeFileSync(join(r, "a.txt"), "agent\n");
  writeFileSync(join(r, "made.txt"), "m\n");
  const end = (await snapshot(r))!;
  // After the turn, the user edits another file and writes a note.
  writeFileSync(join(r, "b.txt"), "user\n");
  writeFileSync(join(r, "notes.md"), "mine\n");
  assert.deepEqual(await restoreSnapshot(r, start, end), { restored: 1, removed: 1, skipped: [] });
  assert.equal(readFileSync(join(r, "b.txt"), "utf8"), "user\n");
  assert.equal(readFileSync(join(r, "notes.md"), "utf8"), "mine\n");
  assert.equal(readFileSync(join(r, "a.txt"), "utf8"), "one\n");
  // A turn whose file the user changed afterwards: nothing is put back.
  const s2 = (await snapshot(r))!;
  writeFileSync(join(r, "a.txt"), "agent again\n");
  const e2 = (await snapshot(r))!;
  writeFileSync(join(r, "a.txt"), "user fixed it\n");
  await assert.rejects(restoreSnapshot(r, s2, e2), /Changed again since the turn ended.*a\.txt/);
  assert.equal(readFileSync(join(r, "a.txt"), "utf8"), "user fixed it\n");
  // A nested repository made in a turn is left alone.
  const s3 = (await snapshot(r))!;
  mkdirSync(join(r, "inner"));
  execFileSync("git", ["-C", join(r, "inner"), "init", "-q"]);
  execFileSync("git", ["-C", join(r, "inner"), "-c", "user.email=t@e", "-c", "user.name=T", "commit", "-q", "--allow-empty", "-m", "i"]);
  writeFileSync(join(r, "c.txt"), "c\n");
  const e3 = (await snapshot(r))!;
  assert.deepEqual(await restoreSnapshot(r, s3, e3), { restored: 0, removed: 1, skipped: ["inner"] });
  assert.ok(existsSync(join(r, "inner", ".git")));
});

test("undo: a file the turn made into a folder; the user's file inside it stops the undo", async () => {
  const r = repo();
  writeFileSync(join(r, "foo"), "file\n");
  writeFileSync(join(r, "z.txt"), "z\n");
  git(r, "add", ".");
  git(r, "commit", "-qm", "foo");
  const start = (await snapshot(r))!;
  unlinkSync(join(r, "foo"));
  mkdirSync(join(r, "foo"));
  writeFileSync(join(r, "foo", "bar"), "b\n");
  writeFileSync(join(r, "z.txt"), "turn\n");
  const end = (await snapshot(r))!;
  writeFileSync(join(r, "foo", "mine.txt"), "mine\n");
  await assert.rejects(restoreSnapshot(r, start, end), /foo\/mine\.txt/);
  assert.equal(readFileSync(join(r, "foo", "mine.txt"), "utf8"), "mine\n");
  // Without the user's file, the folder goes and the file comes back, and so does z.txt.
  unlinkSync(join(r, "foo", "mine.txt"));
  assert.deepEqual(await restoreSnapshot(r, start, end), { restored: 2, removed: 1, skipped: [] });
  assert.equal(readFileSync(join(r, "foo"), "utf8"), "file\n");
  assert.equal(readFileSync(join(r, "z.txt"), "utf8"), "z\n");
  assert.equal(git(r, "status", "--porcelain"), "");
});

test("a snapshot from a copy of the index leaves the index and staged work alone", async () => {
  const r = repo();
  writeFileSync(join(r, "s.txt"), "s\n");
  git(r, "add", "s.txt");
  writeFileSync(join(r, "a.txt"), "unstaged\n");
  const idx = readFileSync(join(r, ".git", "index"));
  const snap = (await snapshot(r))!;
  assert.deepEqual(readFileSync(join(r, ".git", "index")), idx);
  assert.equal(git(r, "show", `${snap}:a.txt`), "unstaged");
  assert.equal(git(r, "show", `${snap}:s.txt`), "s");
});

test("snapshots see edits to files git was told not to watch, and files outside a sparse cone", async () => {
  const r = repo();
  mkdirSync(join(r, "in"));
  mkdirSync(join(r, "out"));
  writeFileSync(join(r, "in", "x.txt"), "x\n");
  writeFileSync(join(r, "out", "y.txt"), "y\n");
  writeFileSync(join(r, "conf.local"), "orig\n");
  writeFileSync(join(r, "skip.local"), "orig\n");
  git(r, "add", ".");
  git(r, "commit", "-qm", "files");
  git(r, "update-index", "--assume-unchanged", "conf.local");
  git(r, "update-index", "--skip-worktree", "skip.local");
  const idx = readFileSync(join(r, ".git", "index"));
  const start = (await snapshot(r))!;
  writeFileSync(join(r, "conf.local"), "agent\n");
  writeFileSync(join(r, "skip.local"), "agent\n");
  const end = (await snapshot(r))!;
  assert.equal(git(r, "show", `${end}:conf.local`), "agent");
  assert.equal(git(r, "show", `${end}:skip.local`), "agent");
  assert.deepEqual(readFileSync(join(r, ".git", "index")), idx, "the user's flags stay");
  assert.deepEqual(await restoreSnapshot(r, start, end), { restored: 2, removed: 0, skipped: [] });
  assert.equal(readFileSync(join(r, "conf.local"), "utf8"), "orig\n");
  // Sparse: out/ isn't checked out; the agent writes a file there anyway.
  git(r, "sparse-checkout", "set", "--cone", "in");
  const s2 = (await snapshot(r))!;
  assert.equal(git(r, "show", `${s2}:out/y.txt`), "y", "files not checked out aren't taken as deleted");
  mkdirSync(join(r, "out"), { recursive: true });
  writeFileSync(join(r, "out", "new.txt"), "n\n");
  const e2 = (await snapshot(r))!;
  assert.equal(git(r, "show", `${e2}:out/new.txt`), "n");
  assert.equal(git(r, "show", `${e2}:out/y.txt`), "y");
});

test("renames: commit moves the file instead of copying it; discard brings back the old name", async () => {
  const r = repo();
  git(r, "mv", "a.txt", "renamed.txt");
  await commitFiles(r, ["renamed.txt"], "Rename");
  assert.deepEqual(git(r, "ls-tree", "--name-only", "HEAD").split("\n").sort(), [".gitignore", "renamed.txt"]);
  assert.equal(git(r, "status", "--porcelain"), "");
  git(r, "mv", "renamed.txt", "moved.txt");
  await discardFile(r, "moved.txt");
  assert.equal(readFileSync(join(r, "renamed.txt"), "utf8"), "one\n");
  assert.equal(existsSync(join(r, "moved.txt")), false);
  assert.equal(git(r, "status", "--porcelain"), "");
  await assert.rejects(discardFile(r, "../outside.txt"), /isn't in this repository/);
});

test("checks roll up as GitHub shows them", () => {
  assert.equal(rollup([]), "none");
  assert.equal(rollup([{ status: "COMPLETED", conclusion: "SUCCESS" }, { state: "SUCCESS" }]), "pass");
  assert.equal(rollup([{ status: "IN_PROGRESS", conclusion: "" }, { status: "COMPLETED", conclusion: "SUCCESS" }]), "pending");
  assert.equal(rollup([{ status: "IN_PROGRESS" }, { status: "COMPLETED", conclusion: "FAILURE" }]), "fail");
});

test("discard and commit take [id].tsx as that file, not as a pattern", async () => {
  const r = repo();
  writeFileSync(join(r, "[id].tsx"), "one\n");
  writeFileSync(join(r, "i.tsx"), "one\n");
  git(r, "add", ".");
  git(r, "commit", "-qm", "both");
  writeFileSync(join(r, "[id].tsx"), "two\n");
  writeFileSync(join(r, "i.tsx"), "two\n");
  await discardFile(r, "[id].tsx");
  assert.equal(readFileSync(join(r, "[id].tsx"), "utf8"), "one\n");
  assert.equal(readFileSync(join(r, "i.tsx"), "utf8"), "two\n");
  writeFileSync(join(r, "[id].tsx"), "three\n");
  await commitFiles(r, ["[id].tsx"], "one file");
  assert.equal(git(r, "show", "--name-only", "--format=", "HEAD"), "[id].tsx");
});
