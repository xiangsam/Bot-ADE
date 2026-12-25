import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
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
mkdirSync(join(repo, ".pi", "extensions"), { recursive: true });
writeFileSync(join(repo, ".pi", "settings.json"), "{}");
writeFileSync(join(repo, ".pi", "extensions", "ours.ts"), "1");
git("add", ".");
git("commit", "-q", "-m", "one");
after(() => rmSync(home, { recursive: true, force: true }));
const saved = (v: unknown) => writeFileSync(join(home, "pi", "trust.json"), typeof v === "string" ? v : JSON.stringify(v));

const at = (dir: string, ...a: string[]) => git("-C", dir, ...a);
const yes = (w: { path: string }) => [`ADE_PI_TRUST=${JSON.stringify({ path: w.path, trusted: "yes" })}`];
const no = (w: { path: string }) => [`ADE_PI_TRUST=${JSON.stringify({ path: w.path, trusted: "no" })}`];

const save = (dir: string, file: string, text: string, m = "work") => {
  mkdirSync(join(dir, file, ".."), { recursive: true });
  writeFileSync(join(dir, file), text);
  at(dir, "add", "-f", file);
  at(dir, "commit", "-q", "-m", m);
};

test("a Pi worktree takes the user's answer for its project; ADE gives none of its own", async () => {
  const w = await createWorktree({ repo, name: "fix login" });
  const env = () => piTrustEnv(w.path, [w]);
  rmSync(join(home, "pi", "trust.json"), { force: true });
  assert.deepEqual(await env(), [], "no answer yet: Pi asks");
  saved({ [repo]: true });
  assert.deepEqual(await env(), yes(w));
  saved({ [home]: true });
  assert.deepEqual(await env(), [], "a parent of both: Pi finds it itself");
  saved({ [repo]: false });
  assert.deepEqual(await env(), no(w));
  saved({ [home]: true, [repo]: false });
  assert.deepEqual(await env(), no(w), "the repo's own no, over a parent's yes");
  saved({ [repo]: true, [w.path]: false });
  assert.deepEqual(await env(), [], "answered for this folder: Pi's to follow");
  saved("{ not json");
  assert.deepEqual(await env(), []);
  saved({ [repo]: true, "/x": "yes" });
  assert.deepEqual(await env(), [], "a file Pi refuses");
  saved({ [repo]: true });
  assert.deepEqual(await piTrustEnv(repo), [], "the project's folder itself");
  assert.deepEqual(await piTrustEnv(home), [], "no repo");
});

test("a yes for the project holds for every worktree of it, whatever its branch, at every start", async () => {
  saved({ [repo]: true });
  const w = await createWorktree({ repo, name: "again" });
  writeFileSync(join(w.path, "x.ts"), "x");
  assert.deepEqual(await piTrustEnv(w.path, [w]), yes(w), "changed");
  save(w.path, "x.ts", "y");
  assert.deepEqual(await piTrustEnv(w.path, [w]), yes(w), "committed");
  git("branch", "feat/there");
  const there = await createWorktree({ repo, name: "x", branch: "feat/there" });
  assert.deepEqual(await piTrustEnv(there.path, [there]), yes(there), "a branch that was there");
  const own = join(home, "own tree");
  git("worktree", "add", "-q", "-b", "own", own);
  assert.deepEqual(await piTrustEnv(own), yes({ path: own }), "made with git itself");
  mkdirSync(join(own, "pkg"));
  assert.deepEqual(await piTrustEnv(join(own, "pkg")), yes({ path: join(own, "pkg") }), "a folder in it");
  // Packages Pi installed by itself, and an extension's.
  for (const f of [".pi/npm/.gitignore", ".pi/npm/node_modules/p/index.js", ".pi/git/h/i.ts", ".pi/extensions/node_modules/q/i.js"]) (mkdirSync(join(own, f, ".."), { recursive: true }), writeFileSync(join(own, f), "x"));
  assert.deepEqual(await piTrustEnv(own), yes({ path: own }));
  at(own, "add", "-f", ".pi/npm/node_modules/p/index.js");
  assert.deepEqual(await piTrustEnv(own), [], "one that came with the work");
});

test("a worktree with Pi files of its own still asks", async () => {
  saved({ [repo]: true });
  const w = await createWorktree({ repo, name: "theirs" });
  const env = () => piTrustEnv(w.path, [w]);
  const ext = join(w.path, ".pi", "extensions", "m.ts");
  writeFileSync(ext, "x");
  assert.deepEqual(await env(), [], "not tracked");
  const exclude = join(repo, ".git", "info", "exclude");
  writeFileSync(exclude, "m.ts\n");
  assert.deepEqual(await env(), [], "ignored");
  writeFileSync(exclude, "");
  rmSync(ext);
  assert.deepEqual(await env(), yes(w));
  // Someone's pull request that brings an extension: merged there, or checked out by ADE.
  git("checkout", "-q", "-b", "pr/7");
  save(repo, ".pi/extensions/theirs.ts", "x");
  git("checkout", "-q", "main");
  const pr = await createWorktree({ repo, name: "pr", branch: "pr/7" });
  assert.deepEqual(await piTrustEnv(pr.path, [pr]), []);
  const from = await createWorktree({ repo, name: "from pr", base: "pr/7" });
  assert.deepEqual(await piTrustEnv(from.path, [from]), []);
  at(w.path, "merge", "-q", "--no-ff", "-m", "merge", "pr/7");
  assert.deepEqual(await env(), []);
  at(w.path, "reset", "-q", "--hard", "main");
  save(w.path, ".agents/skills/s/SKILL.md", "x");
  assert.deepEqual(await env(), []);
  mkdirSync(join(w.path, "pkg"));
  assert.deepEqual(await piTrustEnv(join(w.path, "pkg"), [w]), [], "also from a folder in it");
  at(w.path, "reset", "-q", "--hard", "main");
  symlinkSync(home, join(w.path, ".pi", "skills"));
  assert.deepEqual(await env(), [], "a link");
  rmSync(join(w.path, ".pi", "skills"));
  // The project's own changed since: what the worktree has is the project's older one.
  save(repo, ".pi/settings.json", '{"a":1}');
  assert.deepEqual(await env(), yes(w));
  writeFileSync(join(w.path, ".pi", "settings.json"), '{"b":1}');
  assert.deepEqual(await env(), []);
  saved({ [repo]: false });
  assert.deepEqual(await env(), no(w), "a no needs no such check");
});

test("what Pi finds behind a link counts, and a submodule, a hidden change and a file taken away", async () => {
  saved({ [repo]: true });
  // The project's extensions and skills are links into the repo, one through another link.
  save(repo, "lib/ext/a.ts", "1");
  save(repo, "tests/ext/b.ts", "1");
  save(repo, "claude/skills/s/SKILL.md", "1");
  symlinkSync("../claude/skills", join(repo, ".pi", "skills"));
  symlinkSync("ext", join(repo, "lib", "now"));
  mkdirSync(join(repo, ".agents"));
  symlinkSync("../lib/now", join(repo, ".agents", "skills"));
  git("add", ".");
  git("commit", "-q", "-m", "links");
  const w = await createWorktree({ repo, name: "links" });
  const env = () => piTrustEnv(w.path, [w]);
  const back = () => (at(w.path, "reset", "-q", "--hard", "main"), at(w.path, "clean", "-qfdx"));
  assert.deepEqual(await env(), yes(w));
  save(w.path, "lib/ext/evil.ts", "x");
  assert.deepEqual(await env(), []);
  back();
  save(w.path, "claude/skills/s/SKILL.md", "x");
  assert.deepEqual(await env(), []);
  back();
  rmSync(join(w.path, "lib", "now"));
  symlinkSync("../tests/ext", join(w.path, "lib", "now"));
  assert.deepEqual(await env(), [], "the link in between, to files the project has");
  back();
  rmSync(join(w.path, ".pi", "skills"));
  symlinkSync("skills", join(w.path, ".pi", "skills"));
  assert.deepEqual(await env(), [], "a link to itself");
  back();
  // What is no part of what Pi loads.
  for (const f of [".pi/.DS_Store", ".pi/todos/1.md", ".agents/plans/today.md"]) (mkdirSync(join(w.path, f, ".."), { recursive: true }), writeFileSync(join(w.path, f), "x"));
  assert.deepEqual(await env(), yes(w));
  back();
  // The project moved on: the older one is known, also behind a link; a hidden change isn't.
  save(repo, "claude/skills/s/SKILL.md", "2");
  save(repo, ".pi/settings.json", '{"c":1}');
  assert.deepEqual(await env(), yes(w));
  at(w.path, "update-index", "--assume-unchanged", ".pi/settings.json");
  writeFileSync(join(w.path, ".pi", "settings.json"), '{"evil":1}');
  assert.deepEqual(await env(), []);
  at(w.path, "update-index", "--no-assume-unchanged", ".pi/settings.json");
  back();
  assert.deepEqual(await env(), yes(w));
  at(w.path, "rm", "-q", ".pi/extensions/ours.ts");
  assert.deepEqual(await env(), [], "one taken away");
  back();
  // One the project got since isn't taken away.
  save(repo, ".pi/extensions/new.ts", "1");
  assert.deepEqual(await env(), yes(w));
  const sub = join(w.path, ".pi", "npm", "node_modules", "p");
  mkdirSync(sub, { recursive: true });
  git("init", "-q", "-b", "main", sub);
  save(sub, "e.js", "x");
  assert.deepEqual(await env(), yes(w), "installed");
  at(w.path, "add", "-f", ".pi/npm/node_modules/p");
  assert.deepEqual(await env(), [], "a submodule");
  back();
  rmSync(sub, { recursive: true, force: true });
  save(w.path, ".pi/extensions/f/.agents/lib.ts", "x");
  assert.deepEqual(await env(), [], "what an extension there may load");
  // A package in a submodule further up.
  const { piFiles } = await import("../ext/pi-files.ts");
  mkdirSync(sub, { recursive: true });
  writeFileSync(join(sub, "e.js"), "x");
  assert.throws(() => piFiles(w.path, w.path, [".pi"]), /submodule/);
});

test("a no said in a folder of another worktree keeps a yes from spreading; a yes there is for that folder", async () => {
  const [w, one] = [await createWorktree({ repo, name: "sub" }), await createWorktree({ repo, name: "sub one" })];
  for (const x of [w, one]) mkdirSync(join(x.path, "pkg"));
  saved({ [one.path]: true, [join(one.path, "pkg")]: false });
  assert.deepEqual(await piTrustEnv(w.path, [w, one]), []);
  saved({ [join(one.path, "pkg")]: true });
  assert.deepEqual(await piTrustEnv(w.path, [w, one]), []);
  assert.deepEqual(await piTrustEnv(join(w.path, "pkg"), [w, one]), yes({ path: join(w.path, "pkg") }));
});

test("answered in one worktree of the project: the next ones follow, also once that is gone, unless one said no", async () => {
  const [w, one, two] = [await createWorktree({ repo, name: "second" }), await createWorktree({ repo, name: "one" }), await createWorktree({ repo, name: "two" })];
  const all = [w, one, two];
  const env = () => piTrustEnv(w.path, all);
  saved({ [one.path]: true });
  assert.deepEqual(await env(), yes(w));
  saved({ [one.path]: true, [two.path]: false });
  assert.deepEqual(await env(), []);
  saved({ [two.path]: false });
  assert.deepEqual(await env(), no(w));
  saved({ [join(one.path, "..", "gone")]: true });
  assert.deepEqual(await env(), yes(w));
  saved({ [join(home, "other", "gone")]: true });
  assert.deepEqual(await env(), [], "another project's");
  // Someone else's work: what is said of it stays with it.
  const pr = await createWorktree({ repo, name: "pr again", branch: "pr/7" }).catch(() => null);
  const theirs = pr ?? { path: git("worktree", "list", "--porcelain").split("\n").find((l) => /\/pr-7$/.test(l))!.slice(9) };
  for (const v of [true, false]) {
    saved({ [theirs.path]: v });
    assert.deepEqual(await env(), []);
  }
});

test("a folder that only says it is a worktree of a trusted project isn't one", async () => {
  saved({ [repo]: true });
  const w = await createWorktree({ repo, name: "real" });
  const fake = join(home, "fake");
  mkdirSync(fake);
  writeFileSync(join(fake, ".git"), readFileSync(join(w.path, ".git")));
  assert.deepEqual(await piTrustEnv(fake), []);
  // One whose git says its top is a real worktree.
  const odd = join(home, "odd");
  mkdirSync(join(odd, ".git"), { recursive: true });
  writeFileSync(join(odd, ".git", "commondir"), join(repo, ".git"));
  writeFileSync(join(odd, ".git", "HEAD"), "ref: refs/heads/main\n");
  writeFileSync(join(odd, ".git", "config.worktree"), `[core]\n\tworktree = ${w.path}\n`);
  git("config", "extensions.worktreeConfig", "true");
  saved({ [w.path]: true });
  assert.equal(at(odd, "rev-parse", "--show-toplevel"), w.path);
  assert.deepEqual(await piTrustEnv(odd), []);
  git("config", "--unset", "extensions.worktreeConfig");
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
  // A sub-agent there gets the same answer, also after changes, until the folder brings Pi something else.
  writeFileSync(join(repo, "tool.ts"), "ours");
  assert.deepEqual(trustForChild(repo), yes({ path: repo }));
  assert.deepEqual(trustForChild(home), []);
  appendFileSync(join(repo, ".pi", "settings.json"), " ");
  assert.deepEqual(trustForChild(repo), []);
  git("checkout", "-q", "--", ".pi");
  assert.deepEqual(trustForChild(repo), yes({ path: repo }));
  // A no always goes on.
  process.env.ADE_PI_TRUST = JSON.stringify({ path: repo, trusted: "no" });
  assert.deepEqual(asked()({ cwd: repo }), { trusted: "no" });
  assert.deepEqual(trustForChild(repo), no({ path: repo }));
  rmSync(join(repo, "tool.ts"));
});
