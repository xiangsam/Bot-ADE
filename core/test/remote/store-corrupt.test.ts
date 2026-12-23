// A list of pairings that can't be read is never written over with an empty one.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { testRoot } from "./tmp.ts";
import { enrollDevice, readDevices } from "../../src/remote/pairing.ts";
import { withLock } from "../../src/remote/store.ts";

const device = { pub: new Uint8Array(32), name: "Mac", pairedBy: "x", relayToken: "t" };

test("a damaged devices.json is moved aside when the next device pairs", () => {
  const dir = mkdtempSync(join(testRoot(), "corrupt-"));
  writeFileSync(join(dir, "devices.json"), '[{"id":"d_1"');
  enrollDevice(dir, device);
  assert.equal(readDevices(dir).length, 1);
  const aside = readdirSync(dir).find((n) => n.startsWith("devices.json.corrupt-"));
  assert.ok(aside);
  assert.equal(readFileSync(join(dir, aside), "utf8"), '[{"id":"d_1"');
});

test("an empty lock a crash left is taken over once it is old", () => {
  const dir = mkdtempSync(join(testRoot(), "lock-"));
  const lock = join(dir, "x.lock");
  writeFileSync(lock, "");
  const old = new Date(Date.now() - 60_000);
  utimesSync(lock, old, old);
  assert.equal(withLock(lock, () => 7, { waitMs: 200 }), 7);
});
