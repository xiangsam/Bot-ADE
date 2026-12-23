// Which core this is: version.json in a packed core, else the newest "vX.Y.Z: …" commit.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { readVersion, versionText } from "../src/version.ts";

const scratch = () => {
  const base = process.env.ADE_TEST_TMP ?? "/private/tmp/ade-hook";
  mkdirSync(base, { recursive: true });
  return mkdtempSync(join(base, "version-"));
};

test("a packed core reads its version.json", () => {
  const dir = scratch();
  try {
    writeFileSync(join(dir, "version.json"), JSON.stringify({ version: "0.18.15", commit: "1a2b3c4" }));
    assert.deepEqual(readVersion(dir), { version: "0.18.15", commit: "1a2b3c4" });
    assert.equal(versionText(readVersion(dir)), "0.18.15 (1a2b3c4)");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a checkout takes the newest vX.Y.Z commit subject, and HEAD's commit", () => {
  const dir = scratch();
  const git = (...a: string[]) => execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", ...a], { stdio: "ignore" });
  try {
    git("init", "-q");
    git("commit", "-q", "--allow-empty", "-m", "v0.3.1: first");
    git("commit", "-q", "--allow-empty", "-m", "v0.3.2: second");
    git("commit", "-q", "--allow-empty", "-m", "threads: no version on this one");
    const v = readVersion(dir);
    assert.equal(v.version, "0.3.2");
    assert.match(v.commit ?? "", /^[0-9a-f]{7}$/);
    writeFileSync(join(dir, "x.txt"), "x");
    assert.match(readVersion(dir).commit ?? "", /^[0-9a-f]{7}-dirty$/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("no version.json and no git: 0.0.0", () => {
  const dir = scratch();
  try {
    assert.deepEqual(readVersion(dir), { version: "0.0.0" });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the daemon sees a core installed over it: version.json's, none in a checkout", async () => {
  const { installedVersion, RESTART_EXIT } = await import("../src/remote/cli.ts");
  const { mkdtempSync, writeFileSync, rmSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = mkdtempSync(join(process.env.ADE_TEST_TMP ?? tmpdir(), "installed-"));
  try {
    assert.equal(installedVersion(dir), undefined);
    writeFileSync(join(dir, "version.json"), JSON.stringify({ version: "0.18.88", commit: "465df36" }));
    assert.equal(installedVersion(dir), "0.18.88 (465df36)");
    assert.equal(RESTART_EXIT, 75);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
