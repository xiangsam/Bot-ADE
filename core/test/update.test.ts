// Shepherd updating itself (src/update.ts), against a local server standing in for GitHub's
// releases: the newest version from releases/latest's redirect, a real DMG (macOS) downloaded,
// checked and unpacked, and the swap script putting it in place of the "running" app.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { appBundle, latestVersion, newer, sumFor, Updater } from "../src/update.ts";

const root = mkdtempSync(join(process.env.ADE_TEST_TMP ?? tmpdir(), "ade-update-"));
const mac = process.platform === "darwin";

function serve(files: Record<string, Buffer | string>, latest: string | (() => string)): Promise<{ url: string; server: Server }> {
  const server = createServer((req, res) => {
    if (req.url === "/releases/latest") {
      res.writeHead(302, { location: `https://example.invalid/owner/repo/releases/tag/v${typeof latest === "string" ? latest : latest()}` });
      return res.end();
    }
    const body = files[req.url ?? ""];
    if (body === undefined) {
      res.writeHead(404);
      return res.end();
    }
    res.writeHead(200, { "content-length": Buffer.byteLength(body) });
    res.end(body);
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve({ url: `http://127.0.0.1:${(server.address() as any).port}/releases`, server })));
}

/** A minimal app bundle, ad-hoc signed, that says it is `version`. */
function fakeApp(dir: string, version: string): string {
  const app = join(dir, "Shepherd.app");
  mkdirSync(join(app, "Contents", "MacOS"), { recursive: true });
  mkdirSync(join(app, "Contents", "Resources", "core"), { recursive: true });
  writeFileSync(
    join(app, "Contents", "Info.plist"),
    `<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd"><plist version="1.0"><dict><key>CFBundleExecutable</key><string>Shepherd</string><key>CFBundleIdentifier</key><string>dev.example.test</string><key>CFBundlePackageType</key><string>APPL</string></dict></plist>`,
  );
  writeFileSync(join(app, "Contents", "MacOS", "Shepherd"), "#!/bin/sh\nexit 0\n");
  chmodSync(join(app, "Contents", "MacOS", "Shepherd"), 0o755);
  writeFileSync(join(app, "Contents", "Resources", "core", "version.json"), JSON.stringify({ version }));
  execFileSync("codesign", ["--force", "--deep", "--sign", "-", app]);
  return app;
}

test("update: versions compare by their numbers; sums and the app bundle are found", () => {
  assert.equal(newer("0.18.10", "0.18.9"), true);
  assert.equal(newer("0.18.9", "0.18.10"), false);
  assert.equal(newer("0.19.0", "0.18.52"), true);
  assert.equal(newer("0.18.52", "0.18.52"), false);
  assert.equal(newer("1.0", "0.99.99"), true);
  const sums = `${"a".repeat(64)}  ade-core.tar.gz\n${"b".repeat(64)}  Shepherd-0.19.0.dmg\n`;
  assert.equal(sumFor(sums, "Shepherd-0.19.0.dmg"), "b".repeat(64));
  assert.equal(sumFor(sums, "Shepherd-0.18.0.dmg"), undefined);
  assert.equal(appBundle("/Applications/Shepherd.app/Contents/Resources/core/src/update.ts"), "/Applications/Shepherd.app");
  assert.equal(appBundle("/Users/x/ade/core/src/update.ts"), undefined);
  // A checkout can't update itself.
  assert.equal(new Updater("0.18.52", { bundle: undefined }).state.installable, false);
});

test("update: the newest version is releases/latest's redirect; a check says whether it is newer", async () => {
  const { url, server } = await serve({}, "0.19.0");
  try {
    assert.equal(await latestVersion(url), "0.19.0");
    const u = new Updater("0.18.52", { releases: url, bundle: "/Applications/Shepherd.app", cacheDir: join(root, "c1") });
    const seen: string[] = [];
    u.onChange = (s) => seen.push(s.status);
    assert.deepEqual([(await u.check()).status, u.state.latest], ["available", "0.19.0"]);
    assert.deepEqual(seen, ["checking", "available"]);
    const same = new Updater("0.19.0", { releases: url, bundle: "/Applications/Shepherd.app", cacheDir: join(root, "c2") });
    assert.equal((await same.check()).status, "current");
  } finally {
    server.close();
  }
});

test("update: with one known or downloaded, a newer one is still found, and what is downloaded is the newest", async () => {
  let latest = "0.19.0";
  const { url, server } = await serve({}, () => latest);
  const u = new Updater("0.18.52", { releases: url, bundle: "/Applications/Shepherd.app", cacheDir: join(root, "c6") });
  const seen: string[] = [];
  try {
    await u.check();
    u.onChange = (s) => seen.push(`${s.status} ${s.latest}${s.looking ? " looking" : ""}`);
    latest = "0.19.1";
    await u.check();
    assert.deepEqual(seen, ["available 0.19.0 looking", "available 0.19.1"], "the one known stays on offer meanwhile");
    // Another came out before Update was pressed: that is the one asked for. (No checksum here: it goes no further.)
    latest = "0.19.2";
    assert.match((await u.download()).error!, /Shepherd 0\.19\.2's release has no checksum/);
    // One is downloaded: it stays ready while none is newer, and gives way to one that is.
    Object.assign(u as any, { staged: join(root, "c6", "stage-0.19.2", "Shepherd.app"), stagedVersion: "0.19.2" });
    u.state = { ...u.state, status: "ready", latest: "0.19.2", error: undefined };
    assert.deepEqual([(await u.check()).status, u.state.latest], ["ready", "0.19.2"]);
    latest = "0.20.0";
    // (Two at once look once.)
    const [x, y] = await Promise.all([u.check(), u.check()]);
    assert.deepEqual([x.status, y.latest], ["available", "0.20.0"]);
    // That one can't be had (its files aren't there yet): the one downloaded can still go in.
    mkdirSync((u as any).staged, { recursive: true });
    const back = await u.download();
    assert.deepEqual([back.status, back.latest], ["ready", "0.19.2"]);
    assert.match(back.error!, /0\.20\.0's release has no checksum/);
    await u.check();
  } finally {
    server.close();
  }
  // Out of reach: what is known stays on offer, with the reason beside it.
  const off = await u.check();
  assert.equal(off.status, "available");
  assert.ok(off.error && !off.looking);
});

test("update: a release with no checksum for its DMG, or a DMG that doesn't match, is not installed", async () => {
  const dmg = Buffer.from("not really a disk image");
  const { url, server } = await serve({ "/releases/download/v0.19.0/Shepherd-0.19.0.dmg": dmg, "/releases/download/v0.19.0/SHA256SUMS": `${"0".repeat(64)}  ade-core.tar.gz\n` }, "0.19.0");
  try {
    const u = new Updater("0.18.52", { releases: url, bundle: join(root, "Apps", "Shepherd.app"), cacheDir: join(root, "c3") });
    assert.equal((await u.download()).status, "error");
    assert.match(u.state.error!, /no checksum/);
  } finally {
    server.close();
  }
  const bad = await serve({ "/releases/download/v0.19.0/Shepherd-0.19.0.dmg": dmg, "/releases/download/v0.19.0/SHA256SUMS": `${"0".repeat(64)}  Shepherd-0.19.0.dmg\n` }, "0.19.0");
  try {
    const u = new Updater("0.18.52", { releases: bad.url, bundle: join(root, "Apps", "Shepherd.app"), cacheDir: join(root, "c4") });
    assert.equal((await u.download()).status, "error");
    assert.match(u.state.error!, /doesn't match its checksum/);
    assert.throws(() => u.apply(), /No update is ready/);
  } finally {
    bad.server.close();
  }
});

test("update: the DMG downloaded, checked and unpacked; once the app quits, the new one is in its place and opened", { skip: !mac && "needs macOS (hdiutil, codesign)" }, async () => {
  const build = join(root, "build");
  mkdirSync(build, { recursive: true });
  fakeApp(join(build, "src"), "0.19.0");
  const dmgPath = join(build, "Shepherd-0.19.0.dmg");
  execFileSync("hdiutil", ["create", "-volname", "Shepherd 0.19.0", "-srcfolder", join(build, "src"), "-fs", "HFS+", "-format", "UDZO", dmgPath], { stdio: "ignore" });
  const dmg = readFileSync(dmgPath);
  const sum = createHash("sha256").update(dmg).digest("hex");
  const { url, server } = await serve({ "/releases/download/v0.19.0/Shepherd-0.19.0.dmg": dmg, "/releases/download/v0.19.0/SHA256SUMS": `${sum}  Shepherd-0.19.0.dmg\n` }, "0.19.0");
  // The "installed" app, at an older version.
  const apps = join(root, "Apps");
  mkdirSync(apps, { recursive: true });
  const installed = fakeApp(apps, "0.18.52");
  try {
    const u = new Updater("0.18.52", { releases: url, bundle: installed, cacheDir: join(root, "c5") });
    const progress: number[] = [];
    u.onChange = (s) => s.status === "downloading" && s.progress !== undefined && progress.push(s.progress);
    const s = await u.download();
    assert.equal(s.status, "ready", s.error);
    assert.equal(s.progress, 1);
    // `open` stood in for: it says what it was asked to open.
    const bin = join(root, "bin");
    mkdirSync(bin, { recursive: true });
    writeFileSync(join(bin, "open"), `#!/bin/sh\necho "$1" > ${JSON.stringify(join(root, "opened"))}\n`);
    chmodSync(join(bin, "open"), 0o755);
    const path = process.env.PATH;
    process.env.PATH = `${bin}:${path}`;
    // The app's process: one that has already ended, so the swap goes at once.
    const gone = spawnSync("/bin/sh", ["-c", "echo $$"]).stdout.toString().trim();
    try {
      assert.deepEqual(u.apply(Number(gone)), { ok: true });
    } finally {
      process.env.PATH = path;
    }
    const until = Date.now() + 20_000;
    while (!existsSync(join(root, "opened")) && Date.now() < until) await new Promise((r) => setTimeout(r, 100));
    assert.equal(readFileSync(join(root, "opened"), "utf8").trim(), installed);
    assert.equal(JSON.parse(readFileSync(join(installed, "Contents", "Resources", "core", "version.json"), "utf8")).version, "0.19.0");
    assert.equal(spawnSync("codesign", ["--verify", "--deep", "--strict", installed]).status, 0);
  } finally {
    server.close();
  }
});
