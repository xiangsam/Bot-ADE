import { test } from "node:test";
import assert from "node:assert/strict";
import { FrameDecoder, encodeFrame, HcClient, Kind } from "../src/hc.ts";

test("frames round-trip across chunk boundaries", () => {
  const a = encodeFrame(3, Kind.DATA, Buffer.from("hello"));
  const b = encodeFrame(0, Kind.CREDIT, Buffer.from([1, 0, 0, 0]));
  const all = Buffer.concat([a, b]);
  const d = new FrameDecoder();
  const got = [...d.push(all.subarray(0, 7)), ...d.push(all.subarray(7, 15)), ...d.push(all.subarray(15))];
  assert.equal(got.length, 2);
  assert.equal(got[0].channel, 3);
  assert.equal(got[0].payload.toString(), "hello");
  assert.equal(got[1].kind, Kind.CREDIT);
});

test("frames that come before their stream is registered (an attach's history) are handed over, not dropped", () => {
  const hc: any = new HcClient();
  const sent: Buffer[] = [];
  hc.write = (b: Buffer) => sent.push(b);
  // herdr-core's reply and the stream's first frames arrive together, before the caller registers.
  hc.onFrame(7, Kind.DATA, Buffer.from("history\r\n"));
  hc.onFrame(7, Kind.DATA, Buffer.from("screen"));
  const got: string[] = [];
  hc.registerStream(7, { onData: (b: Buffer) => got.push(b.toString()), onClose: () => {} });
  assert.deepEqual(got, ["history\r\n", "screen"]);
  // And credited, so herdr-core keeps streaming.
  assert.equal(sent.length, 2);
  // Later frames go straight through.
  hc.onFrame(7, Kind.DATA, Buffer.from("more"));
  assert.deepEqual(got.at(-1), "more");
});
