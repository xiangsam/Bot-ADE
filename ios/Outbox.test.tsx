// What the phone sends goes one message after another (src/remote/outbox.ts).
import { expect, test } from "nsh/test";
import { oneByOne } from "./src/remote/outbox";

const tick = (ms = 0) => new Promise<void>((r) => setTimeout(r, ms));

test("a burst of requests arrives whole and in order over a socket that takes one more write only", async () => {
  const got: number[] = [];
  let busy = 0, failed = 0;
  // As NSH's: more at once than it holds are refused.
  const out = oneByOne(async (d) => {
    if (busy >= 1) throw new Error("WebSocket command queue is full");
    busy++;
    await tick(d[0]! % 3);
    busy--;
    got.push(d[0]!);
  }, () => failed++);
  for (let i = 0; i < 40; i++) out.send(new Uint8Array([i, 0]));
  expect(out.waiting).toBe(80);
  await tick(20);
  // (More while the first are on their way.)
  for (let i = 40; i < 50; i++) out.send(new Uint8Array([i, 0]));
  for (let i = 0; i < 100 && out.waiting; i++) await tick(10);
  expect(got).toEqual(Array.from({ length: 50 }, (_, i) => i));
  expect([failed, out.waiting]).toEqual([0, 0]);
});

test("one that can't be written ends the connection: nothing goes after a gap", async () => {
  const got: number[] = [];
  const why: string[] = [];
  const out = oneByOne(async (d) => {
    if (d[0] === 2) throw new Error("gone");
    got.push(d[0]!);
  }, (e) => why.push(e.message));
  for (let i = 0; i < 5; i++) out.send(new Uint8Array([i]));
  await tick(10);
  expect([got, why, out.waiting]).toEqual([[0, 1], ["gone"], 0]);
});
