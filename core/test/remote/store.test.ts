import { test, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { readJson, remoteDir, withLock, writeJson0600 } from "../../src/remote/store.ts";
import { defaultShell, lsofPath, pidAlive } from "../../src/remote/platform.ts";
import { shortcutText, systemUnitText, unitText } from "../../src/remote/cli.ts";
import { homedir } from "node:os";
import { testRoot } from "./tmp.ts";

const root = testRoot();
const scratch = mkdtempSync(join(root, "store-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

test("writeJson0600 replaces the file whole, 0600, and leaves no tmp file", () => {
  const dir = remoteDir(mkdtempSync(join(scratch, "h-")));
  const p = join(dir, "x.json");
  writeJson0600(p, { a: 1 });
  writeJson0600(p, { a: 2 });
  assert.deepEqual(readJson(p, null), { a: 2 });
  assert.equal(statSync(p).mode & 0o777, 0o600);
  assert.deepEqual(readdirSync(dir), ["x.json"]);
  assert.deepEqual(readJson(join(dir, "missing.json"), []), []);
});

test("withLock: held while f runs, released after, even when f throws", () => {
  const lock = join(scratch, "a.lock");
  assert.equal(withLock(lock, () => {
    assert.ok(existsSync(lock));
    assert.equal(JSON.parse(readFileSync(lock, "utf8")).pid, process.pid);
    return 5;
  }), 5);
  assert.ok(!existsSync(lock));
  assert.throws(() => withLock(lock, () => {
    throw new Error("x");
  }), /x/);
  assert.ok(!existsSync(lock));
});

test("withLock: a live holder makes others wait, then fail busy", () => {
  const lock = join(scratch, "b.lock");
  writeFileSync(lock, JSON.stringify({ pid: process.pid, ms: Date.now() }));
  const t = Date.now();
  assert.throws(() => withLock(lock, () => 1, { waitMs: 60 }), (e: any) => e.kind === "busy");
  assert.ok(Date.now() - t >= 50);
  rmSync(lock);
});

test("withLock: a dead pid's or an old lock is taken over", () => {
  const lock = join(scratch, "c.lock");
  writeFileSync(lock, JSON.stringify({ pid: 2 ** 22 + 12345, ms: Date.now() }));
  assert.equal(withLock(lock, () => "dead pid"), "dead pid");
  writeFileSync(lock, JSON.stringify({ pid: process.pid, ms: Date.now() - 11_000 }));
  assert.equal(withLock(lock, () => "old"), "old");
  assert.ok(!existsSync(lock));
});

test("platform fallbacks", () => {
  const was = process.env.SHELL;
  try {
    delete process.env.SHELL;
    assert.ok(defaultShell().startsWith("/"));
    process.env.SHELL = "/bin/custom";
    assert.equal(defaultShell(), "/bin/custom");
  } finally {
    if (was === undefined) delete process.env.SHELL;
    else process.env.SHELL = was;
  }
  const l = lsofPath();
  assert.ok(l === null || existsSync(l));
  assert.ok(pidAlive(process.pid));
  assert.ok(!pidAlive(2 ** 22 + 12345));
});

test("the systemd unit: never kills hc's core on restart, and waits for hc's unit when there is one", () => {
  const u = unitText({ bin: join(homedir(), ".local/share/ade-core/bin/ade-core") });
  assert.match(u, /^ExecStart=%h\/\.local\/share\/ade-core\/bin\/ade-core serve$/m);
  assert.match(u, /^KillMode=process$/m);
  assert.match(u, /^Environment=SHELL=\/bin\/bash$/m);
  assert.ok(!/^Wants=/m.test(u));
  const w = unitText({ bin: "/opt/ade-core/bin/ade-core", after: "herdr-core.service" });
  assert.match(w, /^ExecStart=\/opt\/ade-core\/bin\/ade-core serve$/m);
  assert.match(w, /^After=network-online.target herdr-core.service$/m);
  assert.match(w, /^Wants=herdr-core.service$/m);
});


test("the system unit runs the daemon as its user, beside that user's hc, and logs to the journal", () => {
  const o = { bin: "/home/ade/.local/share/ade-core/bin/ade-core", user: "ade", uid: 1001, home: "/home/ade" };
  const u = systemUnitText(o);
  assert.match(u, /^User=ade$/m);
  assert.match(u, /^ExecStart=\/home\/ade\/\.local\/share\/ade-core\/bin\/ade-core serve$/m);
  assert.match(u, /^Environment=XDG_RUNTIME_DIR=\/run\/user\/1001$/m);
  assert.match(u, /^Environment=HOME=\/home\/ade$/m);
  assert.match(u, /^Wants=network-online.target user@1001.service$/m);
  assert.match(u, /^KillMode=process$/m);
  assert.match(u, /^WantedBy=multi-user.target$/m);
  assert.ok(!/%h/.test(u), "a system unit has no %h for the user");
  const w = shortcutText(o);
  assert.match(w, /^#!\/bin\/sh$/m);
  assert.match(w, /exec runuser -u ade -- env HOME=\/home\/ade USER=ade XDG_RUNTIME_DIR=\/run\/user\/1001 ADE_NODE=\/home\/ade\/\.local\/opt\/node\/bin\/node \/home\/ade\/\.local\/share\/ade-core\/bin\/ade-core "\$@"/);
});
