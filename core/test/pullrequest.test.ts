import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fetchPullRequest, prNumber } from "../src/git.ts";

const g = (dir: string, ...a: string[]) => execFileSync("git", ["-C", dir, ...a], { stdio: "pipe" }).toString().trim();

/** A local "origin" with pull request 7 (from its branch feature/login) and a clone of it. */
function setup() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "ade-pr-")));
  const origin = join(root, "origin.git");
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", origin]);
  const work = join(root, "author");
  execFileSync("git", ["clone", "-q", origin, work], { stdio: "pipe" });
  g(work, "config", "user.email", "t@example.com");
  g(work, "config", "user.name", "T");
  writeFileSync(join(work, "a.txt"), "one\n");
  g(work, "add", ".");
  g(work, "commit", "-qm", "first");
  g(work, "push", "-q", "origin", "HEAD:main");
  g(work, "switch", "-q", "-c", "feature/login");
  writeFileSync(join(work, "a.txt"), "two\n");
  g(work, "commit", "-qam", "login");
  g(work, "push", "-q", "origin", "HEAD:feature/login", "HEAD:refs/pull/7/head");
  const head = g(work, "rev-parse", "HEAD");
  const repo = join(root, "repo");
  execFileSync("git", ["clone", "-q", origin, repo], { stdio: "pipe" });
  return { repo, head };
}

test("a pull request's number from what was typed", () => {
  assert.equal(prNumber("7"), 7);
  assert.equal(prNumber(" #123 "), 123);
  assert.equal(prNumber("https://github.com/o/r/pull/45"), 45);
  assert.equal(prNumber("https://github.com/o/r/pull/45/files?x=1"), 45);
  assert.equal(prNumber("feature/login"), null);
  assert.equal(prNumber("#0"), null);
  assert.equal(prNumber("https://github.com/o/r/issues/45"), null);
});

test("a pull request from this repository: its own branch, tracking the remote's", async () => {
  const { repo, head } = setup();
  const r = await fetchPullRequest(repo, 7, { number: 7, title: "Login", headRefName: "feature/login", crossRepo: false });
  assert.deepEqual(r, { branch: "feature/login", number: 7, title: "Login", existing: false, note: undefined });
  assert.equal(g(repo, "rev-parse", "feature/login"), head);
  assert.equal(g(repo, "rev-parse", "--abbrev-ref", "feature/login@{upstream}"), "origin/feature/login");
  // Again: the local branch is used as it is.
  assert.equal((await fetchPullRequest(repo, 7, { number: 7, headRefName: "feature/login", crossRepo: false })).existing, true);
});

test("a pull request from a fork, or one gh can't describe: pr/<n>, no upstream", async () => {
  const { repo, head } = setup();
  const r = await fetchPullRequest(repo, 7, { number: 7, headRefName: "main", crossRepo: true });
  assert.equal(r.branch, "pr/7");
  assert.equal(g(repo, "rev-parse", "pr/7"), head);
  assert.throws(() => g(repo, "rev-parse", "--abbrev-ref", "pr/7@{upstream}"));
  await assert.rejects(fetchPullRequest(repo, 8, { number: 8 }), /Couldn't fetch pull request #8 from origin/);
});

test("checked out again: brought up to the pull request, or kept and said so", async () => {
  const { repo, head } = setup();
  const own = { number: 7, headRefName: "feature/login", crossRepo: false };
  await fetchPullRequest(repo, 7, own);
  // Behind: the PR moved on, the local branch is fast-forwarded.
  g(repo, "update-ref", "refs/heads/feature/login", `${head}~1`);
  const r = await fetchPullRequest(repo, 7, own);
  assert.equal(r.existing, true);
  assert.equal(r.note, undefined);
  assert.equal(g(repo, "rev-parse", "feature/login"), head);
  // Diverged: a local commit of the user's is never moved.
  const wt = join(repo, "..", "wt");
  g(repo, "worktree", "add", "-q", wt, "feature/login");
  g(wt, "config", "user.email", "t@example.com");
  g(wt, "config", "user.name", "T");
  writeFileSync(join(wt, "b.txt"), "mine\n");
  g(wt, "add", ".");
  g(wt, "commit", "-qm", "mine");
  const mine = g(wt, "rev-parse", "HEAD");
  const d = await fetchPullRequest(repo, 7, own);
  assert.match(d.note ?? "", /differs from the pull request/);
  assert.equal(g(repo, "rev-parse", "feature/login"), mine);
});

test("a pull request from the main line gets pr/<n>, and pr/<n> says a push won't reach it", async () => {
  const { repo, head } = setup();
  const r = await fetchPullRequest(repo, 7, { number: 7, headRefName: "main", crossRepo: false });
  assert.equal(r.branch, "pr/7");
  assert.equal(g(repo, "rev-parse", "pr/7"), head);
  assert.equal(r.note, "Pushing pr/7 won't update pull request #7.");
  assert.notEqual(g(repo, "rev-parse", "main"), head, "main is left alone");
});
