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
  assert.deepEqual(r, { branch: "feature/login", number: 7, title: "Login", existing: false });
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
