// Frame vectors and the tamper suite for records.ts (§3.2, §3.3).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createDecipheriv, createHash } from "node:crypto";
import { CipherState } from "../../src/remote/noise/handshake.ts";
import {
  CHUNKS_PER_MESSAGE, encodeFrame, FrameDecoder, KIND_JSON, MAX_CHUNK_DATA_BYTES, MAX_FRAME_BYTES, MAX_WS_MESSAGE_BYTES, mem, RECORD_LIMIT, RECORD_TYPE,
} from "../../src/remote/records.ts";

const fx = JSON.parse(readFileSync(new URL("./fixtures/records.json", import.meta.url), "utf8"));
const KEY = new Uint8Array(Buffer.from(fx.key, "hex"));
const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");
const pattern = (n: number) => {
  const b = new Uint8Array(n);
  for (let i = 0; i < n; i++) b[i] = (i * 131 + 7) & 0xff;
  return b;
};
const cs = (nonce = 0n, key = KEY) => {
  const c = new CipherState();
  c.initializeKey(key.slice(), nonce);
  return c;
};
/** A sender and a receiver sharing one key, the receiver expecting the sender's next nonce. */
const pair = (nonce = 0n) => ({ tx: cs(nonce), rx: new FrameDecoder(cs(nonce)) });

/** One hand-built chunk, authenticated with the real key: what a lying (but keyed) peer could send. */
function chunk(c: CipherState, o: { kind?: number; flags: number; total: number; data: Uint8Array }): Uint8Array {
  const plain = new Uint8Array(6 + o.data.byteLength);
  plain[0] = o.kind ?? KIND_JSON;
  plain[1] = o.flags;
  new DataView(plain.buffer).setUint32(2, o.total);
  plain.set(o.data, 6);
  const ct = c.encryptWithAd(new Uint8Array(0), plain);
  const rec = new Uint8Array(2 + ct.byteLength);
  new DataView(rec.buffer).setUint16(0, ct.byteLength);
  rec.set(ct, 2);
  return rec;
}
const msg = (...recs: Uint8Array[]) => {
  const out = new Uint8Array(1 + recs.reduce((n, r) => n + r.byteLength, 0));
  out[0] = RECORD_TYPE;
  let o = 1;
  for (const r of recs) {
    out.set(r, o);
    o += r.byteLength;
  }
  return out;
};
/** Splits a WS message back into its (u16 len ‖ ct) records. */
function records(m: Uint8Array): Uint8Array[] {
  const out: Uint8Array[] = [];
  for (let o = 1; o < m.byteLength; ) {
    const len = (m[o] << 8) | m[o + 1];
    out.push(m.slice(o, o + 2 + len));
    o += 2 + len;
  }
  return out;
}

for (const v of fx.vectors) {
  test(`vector: a ${v.len}-byte frame encodes to the committed bytes and decodes back`, () => {
    const data = pattern(v.len);
    const msgs = encodeFrame(cs(BigInt(v.nonce)), KIND_JSON, data);
    assert.equal(msgs.length, v.messages.length);
    msgs.forEach((m, i) => {
      const want = v.messages[i];
      assert.equal(m.byteLength, want.bytes);
      assert.equal(hex(m.subarray(0, 64)), want.head);
      assert.equal(createHash("sha256").update(m).digest("hex"), want.sha256);
      if (want.hex) assert.equal(hex(m), want.hex);
    });
    const dec = new FrameDecoder(cs(BigInt(v.nonce)));
    const out = msgs.flatMap((m) => dec.push(m));
    assert.equal(out.length, 1);
    assert.equal(out[0].kind, KIND_JSON);
    assert.deepEqual(out[0].data, data);
  });
}

test("records decrypt with node:crypto: nonce counters, empty AD, header in the plaintext", () => {
  const data = pattern(200_000);
  const [m] = encodeFrame(cs(7n), KIND_JSON, data);
  const recs = records(m);
  assert.equal(recs.length, 4);
  let got = Buffer.alloc(0);
  recs.forEach((r, i) => {
    const ct = r.subarray(2);
    const nonce = Buffer.alloc(12);
    nonce.writeBigUInt64LE(7n + BigInt(i), 4);
    const d = createDecipheriv("chacha20-poly1305", KEY, nonce, { authTagLength: 16 });
    d.setAAD(Buffer.alloc(0), { plaintextLength: ct.length - 16 });
    d.setAuthTag(ct.subarray(ct.length - 16));
    const pt = Buffer.concat([d.update(ct.subarray(0, ct.length - 16)), d.final()]);
    assert.equal(pt[0], KIND_JSON);
    assert.equal(pt[1], (i === 0 ? 1 : 0) | (i === 3 ? 2 : 0));
    assert.equal(pt.readUInt32BE(2), 200_000);
    got = Buffer.concat([got, pt.subarray(6)]);
  });
  assert.deepEqual(new Uint8Array(got), data);
});

test("chunk boundaries: 65513 bytes is one chunk, 65514 is two, and 0 is one empty chunk", () => {
  assert.equal(MAX_CHUNK_DATA_BYTES, 65513);
  for (const [len, n] of [[0, 1], [1, 1], [65513, 1], [65514, 2], [200_000, 4]] as const) {
    const c = cs();
    encodeFrame(c, KIND_JSON, pattern(len));
    assert.equal(c.nonce(), BigInt(n), `${len} bytes`);
  }
});

test("a 5 MiB frame spans WS messages of at most 1 MiB and arrives only when whole", () => {
  const { tx, rx } = pair();
  const data = pattern(5 * 1024 * 1024);
  const msgs = encodeFrame(tx, KIND_JSON, data);
  assert.equal(CHUNKS_PER_MESSAGE, 15);
  assert.equal(msgs.length, Math.ceil(Math.ceil(data.byteLength / MAX_CHUNK_DATA_BYTES) / 15));
  for (const m of msgs) assert.ok(m.byteLength <= MAX_WS_MESSAGE_BYTES && m[0] === RECORD_TYPE);
  for (const m of msgs.slice(0, -1)) {
    assert.deepEqual(rx.push(m), []);
    assert.ok(rx.partial);
  }
  const [f] = rx.push(msgs.at(-1)!);
  assert.deepEqual(f.data, data);
  assert.equal(rx.partial, false);
});

test("an 8 MiB frame is the largest that encodes; 8 MiB + 1 throws before encrypting", () => {
  const { tx, rx } = pair();
  const big = new Uint8Array(MAX_FRAME_BYTES);
  const msgs = encodeFrame(tx, KIND_JSON, big);
  assert.equal(msgs.flatMap((m) => rx.push(m))[0].data.byteLength, MAX_FRAME_BYTES);
  const n = tx.nonce();
  assert.throws(() => encodeFrame(tx, KIND_JSON, new Uint8Array(MAX_FRAME_BYTES + 1)), /frame too large/);
  assert.equal(tx.nonce(), n, "no nonce was spent");
});

test("several frames in a row, and several frames in one message, decode in order", () => {
  const { tx, rx } = pair();
  const texts = ["a", "", "ccc", "d".repeat(70_000)];
  const out = texts.flatMap((t) => encodeFrame(tx, KIND_JSON, new TextEncoder().encode(t))).flatMap((m) => rx.push(m));
  assert.deepEqual(out.map((f) => new TextDecoder().decode(f.data)), texts);
  const two = msg(...records(encodeFrame(tx, KIND_JSON, new Uint8Array([1]))[0]), ...records(encodeFrame(tx, KIND_JSON, new Uint8Array([2]))[0]));
  assert.deepEqual(rx.push(two).map((f) => [...f.data]), [[1], [2]]);
});

// The tamper suite: every case must throw, and the decoder stays dead afterwards.
function refuses(rx: FrameDecoder, m: Uint8Array, re?: RegExp) {
  assert.throws(() => rx.push(m), re);
  assert.throws(() => rx.push(m), /decoder failed/);
}

test("tamper: a flipped tag", () => {
  const { tx, rx } = pair();
  const [m] = encodeFrame(tx, KIND_JSON, pattern(10));
  m[m.byteLength - 1] ^= 0x80;
  refuses(rx, m, /authentication failed/);
});

test("tamper: a flipped ciphertext byte and a flipped length prefix", () => {
  const a = pair();
  const [m] = encodeFrame(a.tx, KIND_JSON, pattern(10));
  m[4] ^= 1;
  refuses(a.rx, m, /authentication failed/);
  const b = pair();
  const [m2] = encodeFrame(b.tx, KIND_JSON, pattern(10));
  m2[2] ^= 1;
  refuses(b.rx, m2);
});

test("tamper: swapped chunks", () => {
  const { tx, rx } = pair();
  const [m] = encodeFrame(tx, KIND_JSON, pattern(200_000));
  const [r0, r1, r2, r3] = records(m);
  refuses(rx, msg(r1, r0, r2, r3), /authentication failed/);
});

test("tamper: chunks reordered across WS messages", () => {
  const { tx, rx } = pair();
  const msgs = encodeFrame(tx, KIND_JSON, pattern(2 * 1024 * 1024));
  refuses(rx, msgs[1], /authentication failed/);
});

test("tamper: a dropped FINAL chunk, then the next frame", () => {
  const { tx, rx } = pair();
  const [m] = encodeFrame(tx, KIND_JSON, pattern(200_000));
  const recs = records(m);
  assert.deepEqual(rx.push(msg(...recs.slice(0, 3))), []);
  const [next] = encodeFrame(tx, KIND_JSON, pattern(5));
  refuses(rx, next, /authentication failed/);
});

test("tamper: a duplicated record and a replayed message", () => {
  const a = pair();
  const [m] = encodeFrame(a.tx, KIND_JSON, pattern(200_000));
  const [r0, r1, r2, r3] = records(m);
  refuses(a.rx, msg(r0, r1, r1, r2, r3), /authentication failed/);
  const b = pair();
  const [m2] = encodeFrame(b.tx, KIND_JSON, pattern(3));
  assert.equal(b.rx.push(m2).length, 1);
  refuses(b.rx, m2, /authentication failed/);
});

test("tamper: a chunk from another frame, and one from another channel's key", () => {
  const a = pair();
  const [f1] = encodeFrame(a.tx, KIND_JSON, pattern(200_000));
  const [f2] = encodeFrame(a.tx, KIND_JSON, pattern(200_000));
  refuses(a.rx, msg(...records(f1).slice(0, 2), records(f2)[2]), /authentication failed/);
  const b = pair();
  const other = cs(0n, new Uint8Array(32).fill(1));
  refuses(b.rx, encodeFrame(other, KIND_JSON, pattern(3))[0], /authentication failed/);
});

test("tamper: a truncated message and a trailing partial record", () => {
  const a = pair();
  const [m] = encodeFrame(a.tx, KIND_JSON, pattern(100));
  refuses(a.rx, m.subarray(0, m.byteLength - 1), /truncated/);
  const b = pair();
  const [m2] = encodeFrame(b.tx, KIND_JSON, pattern(100));
  refuses(b.rx, msg(...records(m2), new Uint8Array([0])), /truncated/);
});

test("a totalLen over 8 MiB is refused before any allocation", (t) => {
  const { tx, rx } = pair();
  const sizes: number[] = [];
  const real = mem.alloc;
  t.after(() => {
    mem.alloc = real;
  });
  mem.alloc = (n: number) => {
    sizes.push(n);
    return real(n);
  };
  refuses(rx, msg(chunk(tx, { flags: 1, total: MAX_FRAME_BYTES + 1, data: new Uint8Array(10) })), /frame too large/);
  const huge = pair();
  refuses(huge.rx, msg(chunk(huge.tx, { flags: 1, total: 0xffffffff, data: new Uint8Array(0) })), /frame too large/);
  assert.deepEqual(sizes, []);
  // The spy does see a legitimate frame's buffer.
  const ok = pair();
  ok.rx.push(encodeFrame(ok.tx, KIND_JSON, pattern(1000))[0]);
  assert.deepEqual(sizes, [1000]);
});

test("a keyed peer's framing lies are refused", () => {
  const cases: [string, (c: CipherState) => Uint8Array, RegExp][] = [
    ["no FIRST", (c) => msg(chunk(c, { flags: 2, total: 1, data: new Uint8Array(1) })), /FIRST/],
    ["FIRST inside a frame", (c) => msg(chunk(c, { flags: 1, total: 70_000, data: new Uint8Array(MAX_CHUNK_DATA_BYTES) }), chunk(c, { flags: 3, total: 70_000, data: new Uint8Array(70_000 - MAX_CHUNK_DATA_BYTES) })), /FIRST inside/],
    ["early FINAL", (c) => msg(chunk(c, { flags: 3, total: 70_000, data: new Uint8Array(MAX_CHUNK_DATA_BYTES) })), /FINAL/],
    ["missing FINAL", (c) => msg(chunk(c, { flags: 1, total: 5, data: new Uint8Array(5) })), /FINAL/],
    ["short chunk", (c) => msg(chunk(c, { flags: 3, total: 5, data: new Uint8Array(4) })), /chunk size/],
    ["short middle chunk", (c) => msg(chunk(c, { flags: 1, total: 70_000, data: new Uint8Array(100) })), /chunk size/],
    ["length changed", (c) => msg(chunk(c, { flags: 1, total: 70_000, data: new Uint8Array(MAX_CHUNK_DATA_BYTES) }), chunk(c, { flags: 2, total: 70_001, data: new Uint8Array(70_000 - MAX_CHUNK_DATA_BYTES) })), /length changed/],
    ["reserved flag", (c) => msg(chunk(c, { flags: 7, total: 1, data: new Uint8Array(1) })), /reserved flag/],
    ["reserved kind 0x01", (c) => msg(chunk(c, { kind: 1, flags: 3, total: 1, data: new Uint8Array(1) })), /frame kind/],
  ];
  for (const [name, make, re] of cases) {
    const { tx, rx } = pair();
    assert.throws(() => rx.push(make(tx)), re, name);
  }
});

test("the WS message shape: type byte, no empty message, at most 1 MiB, chunk length bounds", () => {
  const { tx } = pair();
  const [m] = encodeFrame(tx, KIND_JSON, pattern(3));
  const wrongType = m.slice();
  wrongType[0] = 0x02;
  refuses(new FrameDecoder(cs()), wrongType, /not a record/);
  refuses(new FrameDecoder(cs()), new Uint8Array([RECORD_TYPE]), /empty/);
  refuses(new FrameDecoder(cs()), new Uint8Array(MAX_WS_MESSAGE_BYTES + 1).fill(RECORD_TYPE, 0, 1), /message too large/);
  refuses(new FrameDecoder(cs()), msg(new Uint8Array([0, 21]), new Uint8Array(21)), /invalid chunk length/);
});

test("the record limit: 2^32 records one way, then the sender refuses and the receiver closes", () => {
  const { tx, rx } = pair(RECORD_LIMIT - 2n);
  assert.equal(rx.push(encodeFrame(tx, KIND_JSON, pattern(1))[0]).length, 1);
  assert.throws(() => encodeFrame(tx, KIND_JSON, pattern(MAX_CHUNK_DATA_BYTES + 1)), /record limit/, "two chunks don't fit");
  assert.equal(tx.nonce(), RECORD_LIMIT - 1n);
  assert.equal(rx.push(encodeFrame(tx, KIND_JSON, pattern(1))[0]).length, 1);
  assert.throws(() => encodeFrame(tx, KIND_JSON, pattern(0)), /record limit/);
  // A receiver already at the limit refuses whatever comes, before decrypting it.
  const past = cs(RECORD_LIMIT);
  const rx2 = new FrameDecoder(cs(RECORD_LIMIT));
  refuses(rx2, msg(chunk(past, { flags: 3, total: 1, data: new Uint8Array(1) })), /record limit/);
});
