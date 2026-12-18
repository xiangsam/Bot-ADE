// scripts/deploy-us2vps.sh, read through --dry-run (which prints every step script and runs
// nothing). Root's step scripts come from a fresh mktemp folder under /root, never a fixed shared
// path the ade user could take over; ade's steps are copied out and run by ade itself; and the
// operator token is written by ade, so a symlink ade planted can't make root overwrite a file.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { testRoot } from "./tmp.ts";

const SCRIPT = resolve(import.meta.dirname, "../../../scripts/deploy-us2vps.sh");
const scratch = mkdtempSync(join(testRoot(), "deploy-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

function dryRun(stage: string): string {
  const r = spawnSync("sh", [SCRIPT, "--dry-run", "--public", "relay.example.net:7440", "root@relay.example.net", stage], {
    encoding: "utf8",
    env: { ...process.env, TMPDIR: scratch },
  });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout;
}
/** The body of one step script, as --dry-run prints it. */
function body(out: string, name: string): string {
  const m = out.match(new RegExp(`^--- ${name.replace(".", "\\.")} ---\\n([\\s\\S]*?)^---$`, "m"));
  assert.ok(m, `no ${name} in the dry run`);
  return m[1];
}

// A runuser for this machine: `-u ade -- cmd…` runs cmd, `-l ade -c str` runs str, as us.
const bin = join(scratch, "bin");
mkdirSync(bin);
writeFileSync(join(bin, "runuser"), '#!/bin/sh\nif [ "$1" = -u ]; then shift 3; exec "$@"; fi\nexec sh -c "$4"\n');
chmodSync(join(bin, "runuser"), 0o755);
const sh = (script: string, args: string[], cwd = scratch) =>
  spawnSync("sh", ["-eu", script, ...args], { encoding: "utf8", cwd, env: { ...process.env, PATH: `${bin}:${process.env.PATH}` } });

test("every stage stages its scripts in a fresh root-only mktemp folder, never a fixed shared path", () => {
  for (const stage of ["stage0", "stage1", "stage2", "stage3", "stage4", "remove"]) {
    const out = dryRun(stage);
    assert.doesNotMatch(out, /\/var\/tmp\/ade-deploy/, stage);
    assert.match(out, /mktemp -d \/root\/ade-deploy\.XXXXXX/, stage);
    for (const line of out.split("\n").filter((l) => /^\[\S+ (root|ade)\]\$ sh /.test(l))) {
      assert.match(line, /^\[\S+ root\]\$ sh \/root\/ade-deploy\.XXXXXX\/[a-z-]+\.sh/, `${stage}: ${line}`);
    }
  }
});

test("run-ade.sh: ade copies its step and the core tarball into its own folder, runs it there, and cleans up", () => {
  const out = dryRun("stage1");
  const R = join(scratch, "r");
  mkdirSync(R);
  // Its own folder goes in the scratch area here, not the real /tmp.
  const run = body(out, "run-ade.sh").replaceAll("/tmp/ade-deploy.", `${scratch}/ade-deploy.`);
  writeFileSync(join(R, "run-ade.sh"), run);
  writeFileSync(join(R, "ade-core-1.0.0.tar.gz"), "tarball");
  const seen = join(scratch, "seen");
  writeFileSync(join(R, "step.sh"), `{ pwd; echo "$@"; ls; } > ${seen}\n[ "$1" != fail ] || exit 3\n`);

  const ok = sh(join(R, "run-ade.sh"), ["step.sh", "a", "-"]);
  assert.equal(ok.status, 0, ok.stderr);
  const [cwd, args, ...files] = readFileSync(seen, "utf8").trim().split("\n");
  assert.match(cwd, /\/ade-deploy\.[A-Za-z0-9]+$/);
  assert.notEqual(resolve(cwd), resolve(R));
  assert.equal(args, "a -");
  assert.deepEqual(files.sort(), ["ade-core-1.0.0.tar.gz", "step.sh"]);
  assert.equal(existsSync(cwd), false, "ade's copy is removed after the step");

  const bad = sh(join(R, "run-ade.sh"), ["step.sh", "fail"]);
  assert.equal(bad.status, 3, "a failing step fails the run");
  assert.deepEqual(readdirSync(scratch).filter((f) => f.startsWith("ade-deploy.")), []);
});

test("stage2 writes the operator token as ade, replacing a planted symlink instead of following it", () => {
  const relay = body(dryRun("stage2"), "relay.sh");
  assert.doesNotMatch(relay, /^\s*(step )?chown /m);
  assert.doesNotMatch(relay, /writeFileSync\([^)]*tokdir/);
  const line = relay.split("\n").find((l) => l.trimStart().startsWith("runuser -u ade -- sh -c 'umask 077"));
  assert.ok(line, "the token is written through runuser as ade");

  const victim = join(scratch, "passwd");
  writeFileSync(victim, "root:x:0:0\n");
  const tokdir = join(scratch, "home", ".config", "ade-relay");
  mkdirSync(tokdir, { recursive: true });
  symlinkSync(victim, join(tokdir, "token"));
  const k = join(scratch, "k");
  writeFileSync(k, "tok_secret\n");
  const step = join(scratch, "token.sh");
  writeFileSync(step, `tokdir="$1"; k="$2"\n${line}\n`);

  const r = sh(step, [tokdir, k]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(readFileSync(victim, "utf8"), "root:x:0:0\n", "the symlink's target is untouched");
  const st = lstatSync(join(tokdir, "token"));
  assert.ok(st.isFile());
  assert.equal(st.mode & 0o777, 0o600);
  assert.equal(statSync(tokdir).mode & 0o777, 0o700);
  assert.equal(readFileSync(join(tokdir, "token"), "utf8"), "tok_secret\n");
});
