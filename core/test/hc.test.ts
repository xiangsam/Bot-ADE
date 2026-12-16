import { test } from "node:test";
import assert from "node:assert/strict";
import { FrameDecoder, encodeFrame, Kind } from "../src/hc.ts";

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
