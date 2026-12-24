// A message sent again under its own id goes once (see once.ts).
import assert from "node:assert/strict";
import { test } from "node:test";
import { SendOnce } from "../src/once.ts";

const MID = "0123456789abcdef";

test("the same id: one send, on its way or done, and the first one's answer; another id or agent is another message", async () => {
  const sends = new SendOnce();
  let n = 0;
  let go!: () => void;
  const held = new Promise<void>((r) => (go = r));
  const send = async () => (n++, await held, { started: true });
  const first = sends.run("a1", MID, send);
  const again = sends.run("a1", MID, send);
  go();
  assert.deepEqual(await first, { started: true });
  assert.deepEqual(await again, { started: true, already: true });
  assert.deepEqual(await sends.run("a1", MID, send), { started: true, already: true });
  assert.equal(n, 1);
  await sends.run("a2", MID, send);
  await sends.run("a1", "fedcba9876543210", send);
  assert.equal(n, 3);
});

test("one that failed is sent again; without an id (an older app) every one is sent; ids are let go after an hour", async () => {
  let now = 0;
  const sends = new SendOnce(() => now);
  let n = 0;
  await assert.rejects(sends.run("a1", MID, () => (n++, Promise.reject(new Error("no terminal")))), /no terminal/);
  assert.deepEqual(await sends.run("a1", MID, () => (n++, null)), null);
  assert.equal(n, 2);
  for (const mid of [undefined, "", "x", 5]) await sends.run("a1", mid, () => n++);
  assert.equal(n, 6);
  now = 61 * 60_000;
  await sends.run("a1", "another-id", () => n++);
  await sends.run("a1", MID, () => n++);
  assert.equal(n, 8);
});

test("one whose result is gone since is made again, once", async () => {
  const sends = new SendOnce();
  let n = 0;
  const gone = new Set([1]);
  const start = () => sends.run("swarm.start", "0123456789abcdef", async () => ({ id: ++n }), (r) => !gone.has(r.id));
  assert.equal((await start()).id, 1);
  assert.deepEqual((await Promise.all([start(), start()])).map((r) => r.id), [2, 2]);
  assert.equal((await start()).id, 2);
});
