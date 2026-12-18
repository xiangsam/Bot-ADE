// scripts/deploy-us2vps.sh, read through --dry-run (which prints every command and runs none). It
// runs only the two install scripts, from a fresh root-only mktemp folder on the host, and never
// puts the operator token on a command line.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { testRoot } from "./tmp.ts";

const SCRIPT = resolve(import.meta.dirname, "../../../scripts/deploy-us2vps.sh");
const scratch = mkdtempSync(join(testRoot(), "deploy-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

function dryRun(stage: string, extra: string[] = ["--public", "relay.example.net:7440"]) {
  return spawnSync("sh", [SCRIPT, "--dry-run", ...extra, "root@relay.example.net", stage], {
    encoding: "utf8",
    env: { ...process.env, TMPDIR: scratch },
  });
}

test("install and update run the install scripts from a fresh root-only folder", () => {
  for (const stage of ["install", "update"]) {
    const r = dryRun(stage);
    assert.equal(r.status, 0, r.stderr);
    const remote = r.stdout.split("\n").filter((l) => l.startsWith("[root@relay.example.net]# "));
    const scripts = remote.filter((l) => / sh \//.test(l));
    assert.ok(scripts.length >= 2, stage);
    for (const l of scripts) assert.match(l, / sh \/root\/ade-deploy\.XXXXXX\/install-(relay|linux)\.sh --from \/root\/ade-deploy\.XXXXXX\/ade-(relay|core)-/, `${stage}: ${l}`);
    // The token is read from its file there, never written on a command line.
    assert.doesNotMatch(r.stdout, /tok_|--token [^-]/);
  }
  const install = dryRun("install").stdout;
  assert.match(install, /install-linux\.sh .* --relay 127\.0\.0\.1:7440 --public relay\.example\.net:7440 --token-file \/etc\/ade-relay\/operator-token/);
  assert.match(install, /ade-core serve pair --no-qr --wait/);
});

test("install needs --public; a bad host or stage is refused", () => {
  assert.notEqual(dryRun("install", []).status, 0);
  assert.equal(dryRun("status", []).status, 0);
  assert.notEqual(dryRun("stage1").status, 0);
  const bad = spawnSync("sh", [SCRIPT, "--dry-run", "-oProxyCommand=x", "status"], { encoding: "utf8" });
  assert.notEqual(bad.status, 0);
});
