import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Worktrees go under ADE_HOME: a temporary one, never the user's.
const home = mkdtempSync(join(tmpdir(), "ade-wt-home-"));
process.env.ADE_HOME = home;
const { copyIncluded, createWorktree, freePort, mergeWorktree, portFree, readConfig, removeWorktree, renameBranch, cleanPrefix, repoOf, slugify, titledBranch, worktreeDiff, worktreeStatus, worktreesRoot } = await import(
  "../src/worktrees.ts"
);

function repo(): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "ade-wt-repo-")));
  const g = (...a: string[]) => execFileSync("git", ["-C", dir, ...a], { stdio: "pipe" });
  g("init", "-q", "-b", "main");
  g("config", "user.email", "t@example.com");
  g("config", "user.name", "T");
  writeFileSync(join(dir, "a.txt"), "one\n");
  g("add", ".");
  g("commit", "-qm", "first");
  return dir;
}
const git = (dir: string, ...a: string[]) => execFileSync("git", ["-C", dir, ...a], { stdio: "pipe" }).toString().trim();

test("slugify", () => {
  assert.equal(slugify("Fix the login bug!"), "fix-the-login-bug");
  assert.equal(slugify("  "), "work");
  assert.equal(slugify("修复 登录"), "修复-登录");
  assert.ok(slugify("x".repeat(80)).length <= 40);
  assert.equal(slugify("Fix the login bug — just reply OK, change nothing"), "fix-the-login-bug-just-reply-ok-change");
});

test("a new worktree on its own branch, under ADE_HOME", async () => {
  const r = repo();
  const w = await createWorktree({ repo: r, name: "Fix login" });
  assert.equal(w.repo, r);
  assert.equal(w.branch, "ade/fix-login");
  assert.equal(w.baseBranch, "main");
  assert.ok(w.newBranch);
  assert.ok(w.path.startsWith(join(home, "worktrees")));
  assert.equal(w.path, join(worktreesRoot(r), "fix-login"));
  assert.equal(git(w.path, "rev-parse", "--abbrev-ref", "HEAD"), "ade/fix-login");
  // From inside the worktree, the repo is still the main checkout.
  assert.equal(await repoOf(w.path), r);
  // The same name again gets its own folder and branch.
  const w2 = await createWorktree({ repo: r, name: "Fix login" });
  assert.equal(w2.branch, "ade/fix-login-2");
  assert.notEqual(w2.path, w.path);
});

test("status, diff (untracked included), merge and remove", async () => {
  const r = repo();
  const w = await createWorktree({ repo: r, name: "feature" });
  assert.deepEqual(await worktreeStatus(w), { dirty: 0, ahead: 0, merged: false, exists: true, detached: false });
  writeFileSync(join(w.path, "a.txt"), "two\n");
  writeFileSync(join(w.path, "new.txt"), "fresh\n");
  const st = await worktreeStatus(w);
  assert.equal(st.dirty, 2);
  const diff = await worktreeDiff(w);
  assert.match(diff, /\+two/);
  assert.match(diff, /new\.txt/);
  assert.match(diff, /\+fresh/);
  // The index the agent commits from is left as it was.
  assert.equal(git(w.path, "status", "--porcelain"), "M a.txt\n?? new.txt");
  await assert.rejects(removeWorktree(w), /uncommitted/);
  await assert.rejects(mergeWorktree(w), /uncommitted/);
  git(w.path, "add", ".");
  git(w.path, "-c", "user.email=t@example.com", "-c", "user.name=T", "commit", "-qm", "work");
  assert.equal((await worktreeStatus(w)).ahead, 1);
  assert.deepEqual(await mergeWorktree(w), { into: "main" });
  assert.equal(execFileSync("cat", [join(r, "a.txt")]).toString(), "two\n");
  assert.equal((await worktreeStatus(w)).merged, true);
  const gone = await removeWorktree(w);
  assert.equal(gone.branchDeleted, true);
  assert.ok(!existsSync(w.path));
});

test("merge refuses a repo on another branch, and takes back a conflict", async () => {
  const r = repo();
  const w = await createWorktree({ repo: r, name: "clash" });
  writeFileSync(join(w.path, "a.txt"), "theirs\n");
  git(w.path, "-c", "user.email=t@example.com", "-c", "user.name=T", "commit", "-qam", "theirs");
  writeFileSync(join(r, "a.txt"), "ours\n");
  git(r, "commit", "-qam", "ours");
  await assert.rejects(mergeWorktree(w), /doesn't merge cleanly/);
  assert.equal(git(r, "status", "--porcelain"), "");
  git(r, "checkout", "-qb", "other");
  await assert.rejects(mergeWorktree(w), /has other checked out/);
  // Unmerged: the worktree goes, its branch stays.
  const gone = await removeWorktree(w);
  assert.equal(gone.branchDeleted, false);
  assert.equal(git(r, "rev-parse", "--verify", "--quiet", "refs/heads/ade/clash").length > 0, true);
});

test("an existing branch, and a bad branch name", async () => {
  const r = repo();
  git(r, "branch", "topic");
  const w = await createWorktree({ repo: r, name: "x", branch: "topic" });
  assert.equal(w.branch, "topic");
  assert.equal(w.newBranch, false);
  await assert.rejects(createWorktree({ repo: r, name: "x", branch: "bad..name" }), /valid branch/);
  await assert.rejects(createWorktree({ repo: tmpdir(), name: "x" }), /git repository/);
});

test("config: ade.json first, then paseo.json; .worktreeinclude adds files", () => {
  const r = repo();
  const none = { setup: [], teardown: [], terminals: [], include: [], setupAsync: false };
  assert.deepEqual(readConfig(r), none);
  writeFileSync(join(r, "paseo.json"), JSON.stringify({ worktree: { setup: "npm i", terminals: [{ name: "web", command: "npm run dev" }, { command: " " }] } }));
  assert.deepEqual(readConfig(r), { ...none, setup: ["npm i"], terminals: [{ name: "web", command: "npm run dev" }] });
  writeFileSync(join(r, "ade.json"), JSON.stringify({ worktree: { setup: ["a", "b"], teardown: "c", include: ".env", setupAsync: true } }));
  writeFileSync(join(r, ".worktreeinclude"), "# secrets\n.env.local\n");
  assert.deepEqual(readConfig(r), { ...none, setup: ["a", "b"], teardown: ["c"], include: [".env", ".env.local"], setupAsync: true });
});

test("included files: copied once, only from inside the repo", async () => {
  const r = repo();
  const w = await createWorktree({ repo: r, name: "inc" });
  writeFileSync(join(r, ".env"), "KEY=1\n");
  writeFileSync(join(w.path, "a.txt"), "theirs\n");
  const copied = copyIncluded(r, w.path, [".env", "a.txt", "../outside", "missing"]);
  assert.deepEqual(copied, [".env"]);
  assert.equal(readFileSync(join(w.path, ".env"), "utf8"), "KEY=1\n");
  assert.equal(readFileSync(join(w.path, "a.txt"), "utf8"), "theirs\n");
});

test("free ports skip taken ones", async () => {
  const p = await freePort(3900, 3999);
  assert.ok(p >= 3900 && p <= 3999);
  const q = await freePort(3900, 3999, [p]);
  assert.notEqual(q, p);
});

test("own work only: merging the base branch in doesn't count main's commits", async () => {
  const r = repo();
  const w = await createWorktree({ repo: r, name: "mine" });
  const c = (dir: string, f: string) => {
    writeFileSync(join(dir, f), f);
    git(dir, "add", f);
    git(dir, "-c", "user.email=t@example.com", "-c", "user.name=T", "commit", "-qm", f);
  };
  c(w.path, "mine.txt");
  c(r, "main-only.txt");
  git(w.path, "-c", "user.email=t@example.com", "-c", "user.name=T", "merge", "-q", "--no-edit", "main");
  assert.equal((await worktreeStatus(w)).ahead, 2); // its commit and the merge
  const diff = await worktreeDiff(w);
  assert.match(diff, /mine\.txt/);
  assert.doesNotMatch(diff, /main-only\.txt/);
});

test("names with spaces and non-ASCII come through unquoted", async () => {
  const r = repo();
  const w = await createWorktree({ repo: r, name: "names" });
  writeFileSync(join(w.path, "with space.txt"), "x\n");
  writeFileSync(join(w.path, "日本 語.txt"), "y\n");
  const diff = await worktreeDiff(w);
  assert.match(diff, /diff --git a\/日本 語\.txt b\/日本 語\.txt/);
  assert.match(diff, /with space\.txt/);
});

test("a port a server holds on any address isn't free", async () => {
  const { createServer } = await import("node:net");
  for (const host of ["::", "0.0.0.0"]) {
    const srv = createServer();
    const port: number = await new Promise((res) => srv.listen(0, host, () => res((srv.address() as any).port)));
    assert.equal(await portFree(port), false, host);
    await new Promise((res) => srv.close(res));
  }
});

test("restoring keeps what the worktree was", async () => {
  const r = repo();
  const w = await createWorktree({ repo: r, name: "back" });
  await removeWorktree(w, true).catch(() => {});
  git(r, "branch", "-f", w.branch, "main"); // its branch survived (unmerged work, say)
  const again = await createWorktree({ repo: r, name: "x", branch: w.branch, path: w.path, restore: { newBranch: true, baseBranch: "main", base: w.base } });
  assert.equal(again.path, w.path);
  assert.equal(again.newBranch, true);
  assert.equal(again.baseBranch, "main");
  assert.equal(again.base, w.base);
});

test("slugs drop accents instead of splitting on them", () => {
  assert.equal(slugify("Résumé café"), "resume-cafe");
});

test("a folder an archived conversation will come back to isn't given to a new worktree", async () => {
  const r = repo();
  const w = await createWorktree({ repo: r, name: "Restore me" });
  await removeWorktree(w, true).catch(() => {});
  const next = await createWorktree({ repo: r, name: "Restore me", reserved: [w.path] });
  assert.notEqual(next.path, w.path);
  assert.ok(next.path.endsWith("restore-me-2"));
});

test("a detached worktree is never called merged", async () => {
  const r = repo();
  const w = await createWorktree({ repo: r, name: "detach" });
  writeFileSync(join(w.path, "b.txt"), "b\n");
  git(w.path, "add", ".");
  git(w.path, "commit", "-qm", "b");
  git(r, "merge", "-q", "--no-ff", "-m", "m", w.branch);
  git(w.path, "checkout", "-q", "--detach");
  writeFileSync(join(w.path, "c.txt"), "c\n");
  git(w.path, "add", ".");
  git(w.path, "commit", "-qm", "c");
  const st = await worktreeStatus(w);
  assert.equal(st.detached, true);
  assert.equal(st.merged, false);
});

test("a provisional branch takes the agent's title, unless it was pushed or moved", async () => {
  assert.equal(titledBranch("Fix the login bug\nmore"), "ade/fix-the-login-bug");
  assert.equal(titledBranch("/review Tidy the parser"), "ade/tidy-the-parser");
  assert.equal(titledBranch("  "), null);
  assert.equal(titledBranch("!!!"), null);
  const r = repo();
  const w = await createWorktree({ repo: r, name: "work", provisional: true });
  assert.equal(w.branch, "ade/work");
  assert.equal(w.provisional, true);
  // Another branch already has the name: a number is added.
  git(r, "branch", "ade/fix-login");
  assert.equal(await renameBranch(w, "Fix login"), "ade/fix-login-2");
  assert.equal(git(w.path, "symbolic-ref", "--short", "HEAD"), "ade/fix-login-2");
  // Named once there is a title; never one given, existing, or pushed.
  assert.equal((await createWorktree({ repo: r, name: "x", provisional: true, branch: "ade/fix-login" })).provisional, undefined);
  assert.equal((await createWorktree({ repo: r, name: "work", provisional: true, branch: "feature-x" })).provisional, undefined);
  const pushed = await createWorktree({ repo: r, name: "work", provisional: true });
  git(r, "update-ref", `refs/remotes/origin/${pushed.branch}`, "HEAD");
  assert.equal(await renameBranch(pushed, "Something"), null);
  const moved = await createWorktree({ repo: r, name: "work", provisional: true });
  git(moved.path, "switch", "-q", "-c", "elsewhere");
  assert.equal(await renameBranch(moved, "Something"), null);
  const theirs = { ...(await createWorktree({ repo: r, name: "work", provisional: true })), newBranch: false };
  assert.equal(await renameBranch(theirs, "Something"), null);
});

test("what would be lost: untracked files whatever status shows, ignored files of its own", async () => {
  const { ignoredWork } = await import("../src/worktrees.ts");
  const r = repo();
  writeFileSync(join(r, ".gitignore"), "*.env\nbuild/\n*.db\nsecrets/\nnode_modules/\n.DS_Store\n");
  writeFileSync(join(r, "shared.env"), "A=1\n");
  git(r, "add", ".gitignore");
  git(r, "commit", "-qm", "ignore");
  git(r, "config", "status.showUntrackedFiles", "no");
  const w = await createWorktree({ repo: r, name: "lose" });
  writeFileSync(join(w.path, "notes.md"), "mine\n");
  assert.equal((await worktreeStatus(w)).dirty, 1, "untracked counts although status hides it");
  // A copy of the repo's own ignored file isn't lost; a build folder is made again; a file of its own is.
  copyIncluded(r, w.path, ["shared.env"]);
  execFileSync("mkdir", ["-p", join(w.path, "build")]);
  writeFileSync(join(w.path, "build", "out.js"), "x");
  assert.equal(await ignoredWork(w), 0);
  writeFileSync(join(w.path, "local.env"), "SECRET=1\n");
  assert.equal(await ignoredWork(w), 1);
  // Inside folders too: a database in a new folder, an ignored secrets/ folder; not node_modules/.
  execFileSync("mkdir", ["-p", join(w.path, "data"), join(w.path, "secrets"), join(w.path, "node_modules", "x")]);
  writeFileSync(join(w.path, "data", "app.db"), "rows");
  writeFileSync(join(w.path, "secrets", "key.pem"), "key");
  writeFileSync(join(w.path, "node_modules", "x", "i.js"), "x");
  writeFileSync(join(w.path, "data", ".DS_Store"), "finder");
  assert.equal(await ignoredWork(w), 3);
  execFileSync("rm", ["-r", join(w.path, "data"), join(w.path, "secrets")]);
  // Removed without force: git refuses while the untracked file is there, and the branch can stay.
  await assert.rejects(removeWorktree(w, false, { keepBranch: true }), /uncommitted/);
  execFileSync("rm", [join(w.path, "notes.md"), join(w.path, "local.env")]);
  assert.deepEqual(await removeWorktree(w, false, { keepBranch: true }), { branchDeleted: false });
  assert.equal(git(r, "branch", "--list", w.branch), w.branch);
});

test("restored after its branch went: made again from the pushed branch, tracking it", async () => {
  const origin = realpathSync(mkdtempSync(join(tmpdir(), "ade-wt-origin-")));
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", origin]);
  const r = repo();
  git(r, "remote", "add", "origin", origin);
  git(r, "push", "-q", "origin", "main");
  const w = await createWorktree({ repo: r, name: "pushed" });
  writeFileSync(join(w.path, "a.txt"), "agent work\n");
  git(w.path, "commit", "-qam", "agent work");
  git(w.path, "push", "-q", "-u", "origin", w.branch);
  const work = git(w.path, "rev-parse", "HEAD");
  // Pushed, so `git branch -d` takes it: the case the user's own Remove leaves.
  assert.deepEqual(await removeWorktree(w, true), { branchDeleted: true });
  const again = await createWorktree({ repo: r, name: "x", branch: w.branch, path: w.path, restore: { newBranch: true, baseBranch: "main", base: w.base } });
  assert.equal(git(again.path, "rev-parse", "HEAD"), work);
  assert.equal(git(again.path, "rev-parse", "--abbrev-ref", "@{upstream}"), `origin/${w.branch}`);
});

test("a branch prefix of the user's", async () => {
  assert.equal(cleanPrefix(undefined), "ade/");
  assert.equal(cleanPrefix(""), "");
  assert.equal(cleanPrefix(" sam/ "), "sam/");
  assert.equal(cleanPrefix("bad prefix"), "ade/");
  assert.equal(cleanPrefix("../x"), "ade/");
  assert.equal(cleanPrefix("a/.b/"), "ade/");
  assert.equal(cleanPrefix("x.lock/"), "ade/");
  assert.equal(cleanPrefix("feat."), "feat.");
  assert.equal(titledBranch("Fix login", "sam/"), "sam/fix-login");
  const r = repo();
  const w = await createWorktree({ repo: r, name: "Fix login", prefix: "sam/" });
  assert.equal(w.branch, "sam/fix-login");
  // "main/" beside a branch main: git can't make main/x, so ade/ it is.
  assert.equal((await createWorktree({ repo: r, name: "Beside", prefix: "main/" })).branch, "ade/beside");
  const bare = await createWorktree({ repo: r, name: "Plain", prefix: "" });
  assert.equal(bare.branch, "plain");
  // A typed name with the prefix doesn't get it twice in its folder's name.
  const typed = await createWorktree({ repo: r, name: "x", branch: "sam/typed", prefix: "sam/" });
  assert.ok(typed.path.endsWith("/typed"));
});

test("a worktree git can't check is never taken for clean: it isn't removed", async () => {
  const r = repo();
  const w = await createWorktree({ repo: r, name: "Broken index" });
  writeFileSync(join(w.path, "work.txt"), "not committed\n");
  writeFileSync(join(git(w.path, "rev-parse", "--absolute-git-dir"), "index"), "garbage");
  await assert.rejects(worktreeStatus(w), /Couldn't check/);
  await assert.rejects(removeWorktree(w, false), /Couldn't check/);
  assert.ok(existsSync(join(w.path, "work.txt")));
});
