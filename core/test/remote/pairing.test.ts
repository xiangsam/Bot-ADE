import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { b64url, generateKeypair, tokenHash } from "../../src/remote/channel.ts";
import { runServe } from "../../src/remote/cli.ts";
import { cleanName, createPairing, decodeLink, DEFAULT_TTL_MS, encodeLink, enrollDevice, openPairings, parseTtl, readDevices, redeem, revokeDevice, type PairLink } from "../../src/remote/pairing.ts";
import { remoteDir } from "../../src/remote/store.ts";
import { testRoot } from "./tmp.ts";

const root = testRoot();
const scratch = mkdtempSync(join(root, "pairing-"));
after(() => rmSync(scratch, { recursive: true, force: true }));
const home = () => mkdtempSync(join(scratch, "h-"));
const src = (p: string) => fileURLToPath(new URL(`../../src/${p}`, import.meta.url));

const link: PairLink = {
  v: 1,
  name: "buildbox",
  sid: "3_-NvzMDWQd4MOW-mXT-wbW9DOlVHFQsgvT8oTVHihc",
  dk: b64url(new Uint8Array(32).fill(7)),
  relay: { endpoint: "relay.example.net:7440", useTls: false },
  pt: "cHQ",
  ct: "Y3Q",
  exp: 2_000_000_000_000,
};

test("a link round-trips, and expired or damaged ones are refused by kind", () => {
  const s = encodeLink(link);
  assert.ok(s.startsWith("ade://pair#"));
  assert.deepEqual(decodeLink(s, 1_000), link);
  assert.deepEqual(decodeLink(`  ${s}\n`, 1_000), link);
  assert.throws(() => decodeLink(s, link.exp), (e: any) => e.kind === "link_expired");
  assert.throws(() => decodeLink("ade://pair#%%%"), (e: any) => e.kind === "link_invalid");
  assert.throws(() => decodeLink("https://example.net"), (e: any) => e.kind === "link_invalid");
  assert.throws(() => decodeLink(encodeLink({ ...link, v: 2 as 1 }), 1_000), (e: any) => e.kind === "link_invalid" && /version/.test(e.message));
  assert.throws(() => decodeLink(encodeLink({ ...link, sid: "short" }), 1_000), (e: any) => e.kind === "link_invalid");
  // A name with escapes in it arrives clean.
  assert.equal(decodeLink(encodeLink({ ...link, name: "box\u001b[31m\u200b" }), 1_000).name, "box[31m");
});

test("a pairing lasts 5 minutes by default and at most an hour", () => {
  assert.equal(parseTtl(undefined), DEFAULT_TTL_MS);
  assert.equal(DEFAULT_TTL_MS, 300_000);
  assert.equal(parseTtl("90s"), 90_000);
  // A bare number is minutes; anything under 10 s is refused.
  assert.equal(parseTtl("5"), 300_000);
  assert.throws(() => parseTtl("5ms"));
  assert.throws(() => parseTtl("0"));
  assert.equal(parseTtl("1h"), 3_600_000);
  assert.throws(() => parseTtl("61m"));
  assert.throws(() => parseTtl("soon"));
  const dir = remoteDir(home());
  const p = createPairing(dir, { now: 1_000 });
  assert.equal(p.exp, 1_000 + 300_000);
  assert.equal(p.hash, tokenHash(p.pt));
  assert.deepEqual(openPairings(dir, 1_000), [tokenHash(p.ct)]);
  // Expired: no longer admitted, and its file goes.
  assert.deepEqual(openPairings(dir, p.exp), []);
  assert.equal(redeem(dir, p.pt, p.exp + 1), null);
});

test("names: control and format characters stripped, at most 64 characters", () => {
  assert.equal(cleanName("  Sam's\u0007 Mac\u202e\n "), "Sam's Mac");
  assert.equal(cleanName("x".repeat(100)).length, 64);
  assert.equal(cleanName("😀".repeat(70)), "😀".repeat(64));
});

/** Runs `code` in `n` processes at once; their stdout lines. */
async function race(n: number, code: string): Promise<string[]> {
  const file = join(scratch, `race-${Math.random().toString(16).slice(2)}.ts`);
  writeFileSync(file, code);
  const outs = await Promise.all(
    Array.from({ length: n }, (_, i) =>
      new Promise<string>((res, rej) => {
        const c = spawn(process.execPath, [file, String(i)], { stdio: ["ignore", "pipe", "inherit"] });
        let out = "";
        c.stdout.on("data", (d) => (out += d));
        c.on("exit", (code) => (code === 0 ? res(out) : rej(new Error(`race child exited ${code}`))));
      }),
    ),
  );
  return outs.flatMap((o) => o.split("\n").filter(Boolean));
}

test("redeeming one token from many processes at once: exactly one rename wins", async () => {
  const dir = remoteDir(home());
  const p = createPairing(dir);
  const lines = await race(8, `
    import { redeem } from ${JSON.stringify(src("remote/pairing.ts"))};
    await new Promise((r) => setTimeout(r, 200 - (Date.now() % 200)));
    console.log(redeem(${JSON.stringify(dir)}, ${JSON.stringify(p.pt)}) ?? "lost");
  `);
  assert.equal(lines.length, 8);
  assert.deepEqual(lines.filter((l) => l !== "lost"), [p.hash]);
  assert.equal(redeem(dir, p.pt), null, "and it can't be spent again");
});

test("devices rm racing enrollments loses no write (devices.lock)", async () => {
  const dir = remoteDir(home());
  const first = enrollDevice(dir, { pub: generateKeypair().pub, name: "first", pairedBy: "x", relayToken: "t0" });
  const lines = await race(4, `
    import { enrollDevice, revokeDevice } from ${JSON.stringify(src("remote/pairing.ts"))};
    import { generateKeypair } from ${JSON.stringify(src("remote/channel.ts"))};
    const i = Number(process.argv[2]);
    for (let n = 0; n < 15; n++) {
      if (i === 0) revokeDevice(${JSON.stringify(dir)}, ${JSON.stringify(first.id)}, 1000 + n);
      else enrollDevice(${JSON.stringify(dir)}, { pub: generateKeypair().pub, name: "w" + i + "-" + n, pairedBy: "x", relayToken: "t" + i + n });
    }
    console.log("done");
  `);
  assert.equal(lines.length, 4);
  const all = readDevices(dir);
  assert.equal(all.length, 1 + 3 * 15);
  assert.equal(new Set(all.map((d) => d.id)).size, all.length, "ids are unique");
  assert.ok(all.find((d) => d.id === first.id)!.revokedMs, "the revoke survived");
  assert.equal(all.filter((d) => d.revokedMs).length, 1);
});

test("the remote directory is 0700 and its files 0600", () => {
  const dir = remoteDir(home());
  assert.equal(statSync(dir).mode & 0o777, 0o700);
  const p = createPairing(dir);
  enrollDevice(dir, { pub: generateKeypair().pub, name: "m", pairedBy: p.hash, relayToken: "r" });
  assert.equal(statSync(join(dir, "pairing")).mode & 0o777, 0o700);
  assert.equal(statSync(join(dir, "pairing", `${p.hash}.json`)).mode & 0o777, 0o600);
  assert.equal(statSync(join(dir, "devices.json")).mode & 0o777, 0o600);
  revokeDevice(dir, readDevices(dir)[0].id);
  assert.equal(statSync(join(dir, "devices.json")).mode & 0o777, 0o600);
});

test("serve init, then pair --wait prints who paired, with control characters stripped", async () => {
  const h = home();
  const out: string[] = [];
  const err: string[] = [];
  const io = { home: h, out: (s: string) => out.push(s), err: (s: string) => err.push(s), stdin: async () => "op-token-for-tests\n", isTTY: false, pollMs: 10 };
  assert.equal(await runServe(["init", "--relay", "127.0.0.1:7440", "--public", "relay.example.net:7440", "--relay-token-file", "-", "--name", "box"], io), 0, err.join("\n"));
  assert.match(out.join("\n"), /fingerprint: sha256:[0-9a-f]{64}/);
  assert.equal(await runServe(["init", "--relay", "127.0.0.1:7440", "--relay-token-file", "-"], io), 1, "refuses to overwrite");
  const dir = remoteDir(h);
  assert.equal(statSync(join(dir, "daemon.json")).mode & 0o777, 0o600);
  out.length = 0;
  const waiting = runServe(["pair", "--wait", "--no-qr"], io);
  await new Promise((r) => setTimeout(r, 50));
  const l = decodeLink(out.find((s) => s.includes("ade://pair#"))!.trim());
  assert.equal(l.relay.endpoint, "relay.example.net:7440");
  assert.equal(l.name, "box");
  // The Mac's button, as it is written there.
  assert.ok(out.some((s) => s.includes("Settings ▸ Machines ▸ Add Machine…")));
  // What the daemon does when a Mac redeems the link.
  const by = redeem(dir, l.pt)!;
  const kp = generateKeypair();
  enrollDevice(dir, { pub: kp.pub, name: "Sam's\u001b]0;pwned\u0007 Mac\u200b", pairedBy: by, relayToken: "rt" });
  assert.equal(await waiting, 0);
  const paired = out.find((s) => s.startsWith("Paired:"))!;
  assert.match(paired, /^Paired: "Sam's\]0;pwned Mac" sha256:[0-9a-f]{64}$/);
  assert.ok(!/[\u0000-\u001f\u200b]/.test(paired));
  // devices lists it; devices rm revokes it.
  out.length = 0;
  assert.equal(await runServe(["devices"], io), 0);
  assert.match(out[0], /^d_[0-9a-f]{8} {2}“Sam's\]0;pwned Mac” {2}sha256:/);
  const id = out[0].split(" ")[0];
  assert.equal(await runServe(["devices", "rm", id], io), 0);
  assert.ok(readDevices(dir)[0].revokedMs);
  assert.equal(await runServe(["devices", "rm", "d_00000000"], io), 1);
});

test("pair --wait gives up when the link expires", async () => {
  const h = home();
  let t = 1_000_000;
  const io = { home: h, out: () => {}, err: () => {}, stdin: async () => "tok", isTTY: false, pollMs: 5, now: () => t };
  assert.equal(await runServe(["init", "--relay", "127.0.0.1:7440", "--relay-token-file", "-"], io), 0);
  const p = runServe(["pair", "--wait", "--ttl", "10s"], io);
  await new Promise((r) => setTimeout(r, 30));
  t += 10_001;
  assert.equal(await p, 1);
});

test("serve init makes pairing/ and names install-unit before pair; pair warns while no daemon runs", async () => {
  const h = home();
  const out: string[] = [];
  const err: string[] = [];
  const io = { home: h, out: (s: string) => out.push(s), err: (s: string) => err.push(s), stdin: async () => "tok", isTTY: false, pollMs: 5 };
  assert.equal(await runServe(["init", "--relay", "127.0.0.1:7440", "--relay-token-file", "-"], io), 0);
  const dir = remoteDir(h);
  assert.equal(statSync(join(dir, "pairing")).mode & 0o777, 0o700);
  assert.match(out.join("\n"), /Next: ade-core serve install-unit .*then ade-core serve pair/);
  assert.equal(await runServe(["pair", "--no-qr"], io), 0);
  assert.match(err.join("\n"), /daemon isn't running/);
  // A daemon that runs (this process holds the lock) but isn't on the relay.
  err.length = 0;
  writeFileSync(join(dir, "daemon.lock"), JSON.stringify({ pid: process.pid, startedMs: 0 }));
  writeFileSync(join(dir, "status.json"), JSON.stringify({ pid: process.pid, relay: "refused", error: "operator token refused" }));
  assert.equal(await runServe(["pair", "--no-qr"], io), 0);
  assert.match(err.join("\n"), /isn't connected to the relay \(refused: operator token refused\)/);
  err.length = 0;
  writeFileSync(join(dir, "status.json"), JSON.stringify({ pid: process.pid, relay: "connected" }));
  assert.equal(await runServe(["pair", "--no-qr"], io), 0);
  assert.deepEqual(err, []);
});

test("rotate-route revokes every paired Mac, and says so", async () => {
  const h = home();
  const out: string[] = [];
  const io = { home: h, out: (s: string) => out.push(s), err: () => {}, stdin: async () => "tok", isTTY: false };
  assert.equal(await runServe(["init", "--relay", "127.0.0.1:7440", "--relay-token-file", "-"], io), 0);
  const dir = remoteDir(h);
  for (const name of ["a", "b"]) enrollDevice(dir, { pub: generateKeypair().pub, name, pairedBy: createPairing(dir).hash, relayToken: name });
  out.length = 0;
  assert.equal(await runServe(["rotate-route"], io), 0);
  assert.ok(readDevices(dir).every((d) => d.revokedMs), "no old key or relay token stays admitted on the new route");
  assert.match(out.join("\n"), /Revoked all 2 paired Macs: each must pair again/);
});
