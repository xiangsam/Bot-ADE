import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Scratch folders go under ADE_HOME: a temporary one, never the user's.
const home = mkdtempSync(join(tmpdir(), "ade-scratch-home-"));
process.env.ADE_HOME = home;
const { inScratch, initGit, newScratch, scratchName, scratchRoot } = await import("../src/scratch.ts");

test("a scratch folder is named from the day and the task's first words", () => {
  const day = new Date(2026, 11, 7);
  assert.equal(scratchName("Fix the login bug in the settings pane\nmore", day, "a3f9"), "2026-12-07-fix-the-login-bug-in-the-a3f9");
  assert.equal(scratchName("/review Tidy it", day, "0001"), "2026-12-07-tidy-it-0001");
  assert.equal(scratchName(undefined, day, "beef"), "2026-12-07-scratch-beef");
  assert.equal(scratchName("!!!", day, "beef"), "2026-12-07-scratch-beef");
});

test("new scratch folders are empty, apart, and only they count as scratch", async () => {
  const a = await newScratch("Try a thing");
  const b = await newScratch("Try a thing");
  assert.notEqual(a, b);
  assert.ok(existsSync(a) && readdirSync(a).length === 0);
  assert.equal(inScratch(a), true);
  assert.equal(inScratch(scratchRoot()), false);
  assert.equal(inScratch(join(a, "sub")), false);
  assert.equal(inScratch(home), false);
  // Turned into a project: a git repository where it is, made once.
  assert.equal(await initGit(a), true);
  assert.ok(existsSync(join(a, ".git")));
  assert.equal(await initGit(a), false);
});

test("no scratch folder inside a git repository", async () => {
  const repoHome = mkdtempSync(join(tmpdir(), "ade-scratch-repo-"));
  mkdirSync(join(repoHome, "inner"));
  await initGit(repoHome);
  process.env.ADE_HOME = join(repoHome, "inner");
  try {
    await assert.rejects(newScratch("x"), /inside the git repository/);
  } finally {
    process.env.ADE_HOME = home;
  }
});

test("a promoted scratch folder's project name drops its date and id", async () => {
  const { projectName } = await import("../src/scratch.ts");
  const dir = await newScratch("Try the parser");
  assert.equal(projectName(dir), "try-the-parser");
  assert.equal(projectName("/somewhere/2026-12-17-keep-a3f9"), "2026-12-17-keep-a3f9");
});
