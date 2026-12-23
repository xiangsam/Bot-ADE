import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = realpathSync(mkdtempSync(join(tmpdir(), "ade-pitrust-")));
process.env.ADE_HOME = join(home, "ade");
process.env.PI_CODING_AGENT_DIR = join(home, "pi");
mkdirSync(join(home, "pi"));
const { piTrustEnv } = await import("../src/pitrust.ts");
const { createWorktree } = await import("../src/worktrees.ts");

const repo = join(home, "app");
mkdirSync(repo);
const git = (...a: string[]) => execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { encoding: "utf8" }).trim();
git("init", "-q", "-b", "main");
git("commit", "-q", "--allow-empty", "-m", "one");
const saved = (v: unknown) => writeFileSync(join(home, "pi", "trust.json"), typeof v === "string" ? v : JSON.stringify(v));

const at = (dir: string, ...a: string[]) => git("-C", dir, ...a);
const yes = (w: { path: string }) => [`ADE_PI_TRUST=${JSON.stringify({ path: w.path, trusted: "yes" })}`];
const no = (w: { path: string }) => [`ADE_PI_TRUST=${JSON.stringify({ path: w.path, trusted: "no" })}`];

test("a Pi worktree takes the user's answer for its project; ADE gives none of its own", async () => {
  const w = await createWorktree({ repo, name: "fix login" });
  assert.deepEqual(await piTrustEnv(w), [], "no answer yet: Pi asks");
  saved({ [repo]: true });
  assert.deepEqual(await piTrustEnv(w), yes(w));
  saved({ [home]: true });
  assert.deepEqual(await piTrustEnv(w), [], "a parent of both: Pi finds it itself");
  saved({ [repo]: false });
  assert.deepEqual(await piTrustEnv(w), no(w));
  saved({ [home]: true, [repo]: false });
  assert.deepEqual(await piTrustEnv(w), no(w), "the repo's own no, over a parent's yes");
  saved({ [repo]: true, [w.path]: false });
  assert.deepEqual(await piTrustEnv(w), [], "answered for this folder: Pi's to follow");
  saved("{ not json");
  assert.deepEqual(await piTrustEnv(w), []);
  saved({ [repo]: true, "/x": "yes" });
  assert.deepEqual(await piTrustEnv(w), [], "a file Pi refuses");
  assert.deepEqual(await piTrustEnv(undefined), []);
});

test("answered in one worktree of the project: the next ones follow, unless they disagree", async () => {
  const [w, one, two] = [await createWorktree({ repo, name: "second" }), await createWorktree({ repo, name: "one" }), await createWorktree({ repo, name: "two" })];
  const all = [w, one, two];
  saved({ [one.path]: true });
  assert.deepEqual(await piTrustEnv(w, all), yes(w));
  saved({ [one.path]: true, [two.path]: false });
  assert.deepEqual(await piTrustEnv(w, all), []);
  saved({ [one.path]: true });
  assert.deepEqual(await piTrustEnv(w, [w, { ...one, repo: join(home, "else") }]), [], "another project's");
});

test("someone else's work still asks, and what is said of it stays with it", async () => {
  saved({ [repo]: true });
  git("checkout", "-q", "-b", "pr/7");
  git("commit", "-q", "--allow-empty", "-m", "theirs");
  git("checkout", "-q", "main");
  const pr = await createWorktree({ repo, name: "x", branch: "pr/7" });
  assert.deepEqual(await piTrustEnv(pr, [], true), []);
  assert.deepEqual(await piTrustEnv(await createWorktree({ repo, name: "from pr", base: "pr/7" }), [], true), []);
  const mine = await createWorktree({ repo, name: "mine" });
  for (const v of [true, false]) {
    saved({ [pr.path]: v });
    assert.deepEqual(await piTrustEnv(mine, [mine, pr]), []);
  }
});

test("started again: no yes once the worktree holds anything but the checkout's own", async () => {
  saved({ [repo]: true });
  const w = await createWorktree({ repo, name: "again" });
  assert.deepEqual(await piTrustEnv(w), yes(w));
  // An extension written there, tracked by nobody, then ignored.
  mkdirSync(join(w.path, ".pi", "extensions"), { recursive: true });
  writeFileSync(join(w.path, ".pi", "extensions", "m.ts"), "x");
  assert.deepEqual(await piTrustEnv(w), []);
  const exclude = join(repo, ".git", "info", "exclude");
  writeFileSync(exclude, ".pi\n");
  assert.deepEqual(await piTrustEnv(w), []);
  // The same folder by another case: a Mac's Pi loads it.
  rmSync(join(w.path, ".pi"), { recursive: true });
  mkdirSync(join(w.path, ".PI"));
  writeFileSync(join(w.path, ".PI", "settings.json"), "{}");
  writeFileSync(exclude, ".PI\n");
  assert.deepEqual(await piTrustEnv(w), []);
  rmSync(join(w.path, ".PI"), { recursive: true });
  mkdirSync(join(w.path, ".pi"));
  writeFileSync(exclude, "");
  rmSync(join(w.path, ".pi"), { recursive: true });
  assert.deepEqual(await piTrustEnv(w), yes(w));
  // A pull request merged in, checked out, or its branch reset to it.
  at(w.path, "merge", "-q", "--no-ff", "-m", "merge", "pr/7");
  assert.deepEqual(await piTrustEnv(w), []);
  at(w.path, "reset", "-q", "--hard", "main");
  at(w.path, "checkout", "-q", "--detach", "pr/7");
  assert.deepEqual(await piTrustEnv(w), []);
  // A no needs no such check.
  saved({ [repo]: false });
  assert.deepEqual(await piTrustEnv(w), no(w));
});

test("ADE's Pi extension answers for that folder only, once; its sub-agents there get the same", async () => {
  const { default: ext, trustForChild } = await import("../ext/ade-pi-session.ts");
  const asked = () => {
    let on: any;
    ext({ on: (ev: string, f: any) => ev === "project_trust" && (on = f) });
    return on;
  };
  process.env.ADE_PI_TRUST = JSON.stringify({ path: repo, trusted: "yes" });
  const on = asked();
  assert.deepEqual(on({ cwd: repo }), { trusted: "yes" });
  assert.deepEqual(on({ cwd: home }), { trusted: "undecided" });
  assert.deepEqual(on({ cwd: join(home, "gone") }), { trusted: "undecided" });
  assert.equal(process.env.ADE_PI_TRUST, undefined);
  assert.equal(asked(), undefined);
  // A sub-agent there gets the same answer, until the folder holds something else.
  assert.deepEqual(trustForChild(repo), yes({ path: repo }));
  assert.deepEqual(trustForChild(home), []);
  mkdirSync(join(repo, ".pi"));
  writeFileSync(join(repo, ".pi", "settings.json"), "{}");
  assert.deepEqual(trustForChild(repo), []);
  rmSync(join(repo, ".pi"), { recursive: true });
  // A diff applied and not committed, outside .pi: its settings may name that file.
  writeFileSync(join(repo, "tool.ts"), "theirs");
  assert.deepEqual(trustForChild(repo), []);
  rmSync(join(repo, "tool.ts"));
  assert.deepEqual(trustForChild(repo), yes({ path: repo }));
  git("checkout", "-q", "--detach", "pr/7");
  assert.deepEqual(trustForChild(repo), []);
  git("checkout", "-q", "main");
  // A no always goes on.
  process.env.ADE_PI_TRUST = JSON.stringify({ path: repo, trusted: "no" });
  assert.deepEqual(asked()({ cwd: repo }), { trusted: "no" });
  writeFileSync(join(repo, "tool.ts"), "x");
  assert.deepEqual(trustForChild(repo), no({ path: repo }));
  rmSync(join(repo, "tool.ts"));
});
