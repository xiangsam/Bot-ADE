// Ported from Paseo packages/relay/src/noise/noise.test.ts@19a228f (Apache-2.0, (c) Mohamed Boudra). Modified for Shepherd: vitest → node:test; XK cases and an independent node:crypto XK reference added.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createCipheriv, createDecipheriv, createHash, createHmac, createPrivateKey, createPublicKey, diffieHellman, type KeyObject } from "node:crypto";
import { CipherState, Handshake, NoiseProtocolError, generateKeypair, keypairFromSecret, protocolName, type Keypair } from "../../src/remote/noise/handshake.ts";

const fixture = (name: string) => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8"));
const nk = fixture("noise-nk.json");
const xk = fixture("noise-xk.json");
const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");
const fromHex = (h: string) => new Uint8Array(Buffer.from(h, "hex"));
const kp = (secHex: string) => keypairFromSecret(fromHex(secHex));
const EMPTY = new Uint8Array(0);
const utf8 = (s: string) => new TextEncoder().encode(s);
const keyOf = (cs: CipherState) => hex((cs as any).k);

for (const v of nk.vectors) {
  test(`NK matches the noise-c vector from ${v.source.split("/").pop()}`, () => {
    assert.equal(v.name, protocolName("NK"));
    const rstatic = kp(v.resp_static);
    assert.equal(hex(rstatic.pub), v.init_remote_static);
    const i = new Handshake("NK", true, { prologue: fromHex(v.init_prologue), rs: fromHex(v.init_remote_static), e: kp(v.init_ephemeral) });
    const r = new Handshake("NK", false, { prologue: fromHex(v.resp_prologue), s: rstatic, e: kp(v.resp_ephemeral) });
    const [m1, m2, ...transport] = v.messages;
    const msg1 = i.writeMessage(fromHex(m1.payload));
    assert.equal(hex(msg1), m1.ciphertext);
    assert.equal(hex(r.readMessage(msg1)), m1.payload);
    const msg2 = r.writeMessage(fromHex(m2.payload));
    assert.equal(hex(msg2), m2.ciphertext);
    assert.equal(hex(i.readMessage(msg2)), m2.payload);
    assert.ok(i.complete && r.complete);
    if (v.handshake_hash) {
      assert.equal(hex(i.handshakeHash), v.handshake_hash);
      assert.equal(hex(r.handshakeHash), v.handshake_hash);
    }
    const [isend, irecv] = i.split();
    const [rsend, rrecv] = r.split();
    transport.forEach((m: any, n: number) => {
      const [tx, rx] = n % 2 === 0 ? [isend, rrecv] : [rsend, irecv];
      const ct = tx.encryptWithAd(EMPTY, fromHex(m.payload));
      assert.equal(hex(ct), m.ciphertext);
      assert.equal(hex(rx.decryptWithAd(EMPTY, ct)), m.payload);
    });
  });
}

// An independent Noise_XK_25519_ChaChaPoly_SHA256 written only on node:crypto, sharing no code with the port.
class RefXK {
  private h: Buffer;
  private ck: Buffer;
  private k: Buffer | null = null;
  private n = 0n;
  private readonly init: boolean;
  private readonly s: KeyObject;
  private readonly e: KeyObject;
  private rs: Buffer | null;
  private re: Buffer | null = null;
  private msg = 0;

  constructor(init: boolean, prologue: Buffer, s: Buffer, e: Buffer, rs: Buffer | null) {
    const name = Buffer.from("Noise_XK_25519_ChaChaPoly_SHA256");
    this.h = name.length <= 32 ? Buffer.concat([name, Buffer.alloc(32 - name.length)]) : RefXK.hash(name);
    this.ck = Buffer.from(this.h);
    this.init = init;
    this.s = RefXK.priv(s);
    this.e = RefXK.priv(e);
    this.rs = rs;
    this.mixHash(prologue);
    this.mixHash(init ? rs! : RefXK.pub(this.s));
  }
  static hash = (b: Buffer) => createHash("sha256").update(b).digest();
  static priv(sec: Buffer): KeyObject {
    // PKCS#8 for X25519 is this fixed prefix plus the 32 raw bytes.
    return createPrivateKey({ key: Buffer.concat([Buffer.from("302e020100300506032b656e04220420", "hex"), sec]), format: "der", type: "pkcs8" });
  }
  static pub(k: KeyObject): Buffer {
    return Buffer.from(createPublicKey(k).export({ format: "jwk" }).x!, "base64url");
  }
  static dh(k: KeyObject, pub: Buffer): Buffer {
    const key = createPublicKey({ key: { kty: "OKP", crv: "X25519", x: pub.toString("base64url") }, format: "jwk" });
    return diffieHellman({ privateKey: k, publicKey: key });
  }
  static hkdf(ck: Buffer, ikm: Buffer): [Buffer, Buffer] {
    const temp = createHmac("sha256", ck).update(ikm).digest();
    const o1 = createHmac("sha256", temp).update(Buffer.from([1])).digest();
    const o2 = createHmac("sha256", temp).update(Buffer.concat([o1, Buffer.from([2])])).digest();
    return [o1, o2];
  }
  static nonce(n: bigint): Buffer {
    const b = Buffer.alloc(12);
    b.writeBigUInt64LE(n, 4);
    return b;
  }
  static seal(k: Buffer, n: bigint, ad: Buffer, pt: Buffer): Buffer {
    const c = createCipheriv("chacha20-poly1305", k, RefXK.nonce(n), { authTagLength: 16 });
    c.setAAD(ad, { plaintextLength: pt.length });
    return Buffer.concat([c.update(pt), c.final(), c.getAuthTag()]);
  }
  static open(k: Buffer, n: bigint, ad: Buffer, ct: Buffer): Buffer {
    const d = createDecipheriv("chacha20-poly1305", k, RefXK.nonce(n), { authTagLength: 16 });
    d.setAAD(ad, { plaintextLength: ct.length - 16 });
    d.setAuthTag(ct.subarray(ct.length - 16));
    return Buffer.concat([d.update(ct.subarray(0, ct.length - 16)), d.final()]);
  }
  private mixHash(d: Buffer) {
    this.h = RefXK.hash(Buffer.concat([this.h, d]));
  }
  private mixKey(ikm: Buffer) {
    [this.ck, this.k] = RefXK.hkdf(this.ck, ikm);
    this.n = 0n;
  }
  private encryptAndHash(pt: Buffer): Buffer {
    const ct = this.k ? RefXK.seal(this.k, this.n++, this.h, pt) : pt;
    this.mixHash(ct);
    return ct;
  }
  private decryptAndHash(ct: Buffer): Buffer {
    const pt = this.k ? RefXK.open(this.k, this.n++, this.h, ct) : ct;
    this.mixHash(ct);
    return pt;
  }
  write(payload: Buffer): Buffer {
    const out: Buffer[] = [];
    const ePub = RefXK.pub(this.e);
    if (this.msg === 0) {
      out.push(ePub); this.mixHash(ePub); this.mixKey(RefXK.dh(this.e, this.rs!));
    } else if (this.msg === 1) {
      out.push(ePub); this.mixHash(ePub); this.mixKey(RefXK.dh(this.e, this.re!));
    } else {
      out.push(this.encryptAndHash(RefXK.pub(this.s))); this.mixKey(RefXK.dh(this.s, this.re!));
    }
    out.push(this.encryptAndHash(payload));
    this.msg++;
    return Buffer.concat(out);
  }
  read(m: Buffer): Buffer {
    let off = 0;
    if (this.msg === 0) {
      this.re = m.subarray(0, 32); off = 32; this.mixHash(this.re); this.mixKey(RefXK.dh(this.s, this.re));
    } else if (this.msg === 1) {
      this.re = m.subarray(0, 32); off = 32; this.mixHash(this.re); this.mixKey(RefXK.dh(this.e, this.re));
    } else {
      this.rs = this.decryptAndHash(m.subarray(0, 48)); off = 48; this.mixKey(RefXK.dh(this.e, this.rs));
    }
    const p = this.decryptAndHash(m.subarray(off));
    this.msg++;
    return p;
  }
  get hash() { return this.h; }
  split(): [Buffer, Buffer] { return RefXK.hkdf(this.ck, Buffer.alloc(0)); }
}

for (const [n, v] of xk.vectors.entries()) {
  test(`XK vector ${n + 1}: the port matches the committed transcript`, () => {
    assert.equal(v.name, protocolName("XK"));
    const rstatic = kp(v.resp_static);
    assert.equal(hex(rstatic.pub), v.init_remote_static);
    const i = new Handshake("XK", true, { prologue: fromHex(v.init_prologue), s: kp(v.init_static), rs: fromHex(v.init_remote_static), e: kp(v.init_ephemeral) });
    const r = new Handshake("XK", false, { prologue: fromHex(v.resp_prologue), s: rstatic, e: kp(v.resp_ephemeral) });
    for (let k = 0; k < 3; k++) {
      const [w, rd] = k % 2 === 0 ? [i, r] : [r, i];
      const ct = w.writeMessage(fromHex(v.messages[k].payload));
      assert.equal(hex(ct), v.messages[k].ciphertext, `msg${k + 1}`);
      assert.equal(hex(rd.readMessage(ct)), v.messages[k].payload);
    }
    assert.equal(hex(r.rs!), hex(kp(v.init_static).pub), "the responder learns the initiator's static");
    assert.equal(hex(i.handshakeHash), v.handshake_hash);
    assert.equal(hex(r.handshakeHash), v.handshake_hash);
    const [isend, irecv] = i.split();
    const [rsend, rrecv] = r.split();
    assert.deepEqual([keyOf(isend), keyOf(irecv)], [v.split.k1, v.split.k2]);
    assert.deepEqual([keyOf(rrecv), keyOf(rsend)], [v.split.k1, v.split.k2]);
    v.messages.slice(3).forEach((m: any, k: number) => {
      const [tx, rx] = k % 2 === 0 ? [isend, rrecv] : [rsend, irecv];
      const ct = tx.encryptWithAd(EMPTY, fromHex(m.payload));
      assert.equal(hex(ct), m.ciphertext);
      assert.equal(hex(rx.decryptWithAd(EMPTY, ct)), m.payload);
    });
  });

  test(`XK vector ${n + 1}: the node:crypto reference produces the same bytes`, () => {
    const B = (h: string) => Buffer.from(h, "hex");
    const i = new RefXK(true, B(v.init_prologue), B(v.init_static), B(v.init_ephemeral), B(v.init_remote_static));
    const r = new RefXK(false, B(v.resp_prologue), B(v.resp_static), B(v.resp_ephemeral), null);
    for (let k = 0; k < 3; k++) {
      const [w, rd] = k % 2 === 0 ? [i, r] : [r, i];
      const ct = w.write(B(v.messages[k].payload));
      assert.equal(ct.toString("hex"), v.messages[k].ciphertext, `msg${k + 1}`);
      assert.equal(rd.read(ct).toString("hex"), v.messages[k].payload);
    }
    assert.equal(i.hash.toString("hex"), v.handshake_hash);
    assert.equal(r.hash.toString("hex"), v.handshake_hash);
    const [k1, k2] = i.split();
    assert.deepEqual([k1.toString("hex"), k2.toString("hex")], [v.split.k1, v.split.k2]);
    v.messages.slice(3).forEach((m: any, k: number) => {
      const ct = RefXK.seal(k % 2 === 0 ? k1 : k2, BigInt(k >> 1), Buffer.alloc(0), B(m.payload));
      assert.equal(ct.toString("hex"), m.ciphertext);
    });
  });
}

function xkPair(o: { prologue?: Uint8Array; rprologue?: Uint8Array; pinned?: Uint8Array } = {}) {
  const daemon = generateKeypair();
  const hub = generateKeypair();
  const prologue = o.prologue ?? utf8("ade-relay-e2ee/1\x00route");
  const i = new Handshake("XK", true, { prologue, s: hub, rs: o.pinned ?? daemon.pub });
  const r = new Handshake("XK", false, { prologue: o.rprologue ?? prologue, s: daemon });
  return { daemon, hub, i, r };
}

test("XK round trip with random keys: payloads, mutual static keys, transport both ways", () => {
  const { hub, i, r } = xkPair();
  assert.equal(r.rs, null);
  assert.deepEqual(r.readMessage(i.writeMessage(EMPTY)), EMPTY);
  assert.deepEqual(i.readMessage(r.writeMessage(utf8('{"v":1}'))), utf8('{"v":1}'));
  assert.deepEqual(r.readMessage(i.writeMessage(utf8('{"v":1,"pair":"x"}'))), utf8('{"v":1,"pair":"x"}'));
  assert.deepEqual(r.rs, hub.pub);
  assert.deepEqual(i.handshakeHash, r.handshakeHash);
  const [isend, irecv] = i.split();
  const [rsend, rrecv] = r.split();
  assert.deepEqual(rrecv.decryptWithAd(EMPTY, isend.encryptWithAd(EMPTY, utf8("up"))), utf8("up"));
  assert.deepEqual(irecv.decryptWithAd(EMPTY, rsend.encryptWithAd(EMPTY, utf8("down"))), utf8("down"));
});

test("XK msg1 carries 32 bytes of e and a 16-byte tag; msg3 hides the initiator's static", () => {
  const { hub, i, r } = xkPair();
  const m1 = i.writeMessage(EMPTY);
  assert.equal(m1.byteLength, 48);
  r.readMessage(m1);
  i.readMessage(r.writeMessage(EMPTY));
  const m3 = i.writeMessage(EMPTY);
  assert.equal(m3.byteLength, 32 + 16 + 16);
  assert.equal(Buffer.from(m3).indexOf(Buffer.from(hub.pub)), -1);
});

test("a wrong pinned daemon key fails: the real daemon can't read msg1, and an impostor's msg2 fails", () => {
  const impostor = generateKeypair();
  const { i, r } = xkPair({ pinned: impostor.pub });
  assert.throws(() => r.readMessage(i.writeMessage(EMPTY)), NoiseProtocolError);

  // An impostor holding some other key answers anyway; the hub refuses its msg2.
  const daemon = generateKeypair();
  const prologue = utf8("p");
  const hub = new Handshake("XK", true, { prologue, s: generateKeypair(), rs: daemon.pub });
  const fake = new Handshake("XK", false, { prologue, s: impostor });
  const m1 = hub.writeMessage(EMPTY);
  assert.throws(() => fake.readMessage(m1), NoiseProtocolError);
  // Without the daemon's secret it can only guess msg2's tag.
  const forged = new Uint8Array(48);
  forged.set(generateKeypair().pub);
  assert.throws(() => hub.readMessage(forged), NoiseProtocolError);
});

test("a prologue (route) mismatch fails at msg1", () => {
  const { i, r } = xkPair({ prologue: utf8("ade-relay-e2ee/1\x00routeA"), rprologue: utf8("ade-relay-e2ee/1\x00routeB") });
  assert.throws(() => r.readMessage(i.writeMessage(EMPTY)), /authentication failed/);
});

test("a tampered msg3 (the initiator's static) is refused", () => {
  const { i, r } = xkPair();
  r.readMessage(i.writeMessage(EMPTY));
  i.readMessage(r.writeMessage(EMPTY));
  const m3 = i.writeMessage(EMPTY);
  m3[5] ^= 1;
  assert.throws(() => r.readMessage(m3), /authentication failed/);
  assert.equal(r.rs, null);
});

test("XK needs both static keys and refuses out-of-turn, truncated and oversized messages", () => {
  const d = generateKeypair();
  assert.throws(() => new Handshake("XK", true, { prologue: EMPTY, rs: d.pub }), /initiator static/);
  assert.throws(() => new Handshake("XK", false, { prologue: EMPTY }), /responder static/);
  assert.throws(() => new Handshake("XK", true, { prologue: EMPTY, s: d, rs: new Uint8Array(31) }), /32 bytes/);
  assert.throws(() => new Handshake("XX" as any, true, { prologue: EMPTY }), /unknown pattern/);
  const { i, r } = xkPair();
  assert.throws(() => r.writeMessage(EMPTY), /out of turn/);
  assert.throws(() => r.readMessage(new Uint8Array(10)), /truncated/);
  assert.throws(() => xkPair().r.readMessage(new Uint8Array(65536)), /too large/);
  r.readMessage(i.writeMessage(EMPTY));
  i.readMessage(r.writeMessage(EMPTY));
  assert.throws(() => i.split(), /incomplete/);
  r.readMessage(i.writeMessage(EMPTY));
  assert.throws(() => i.writeMessage(EMPTY), /complete/);
  i.split();
  assert.throws(() => i.split(), /already split/);
});

test("rejects a replayed, reflected, or out-of-order transport message", () => {
  const { i, r } = xkPair();
  r.readMessage(i.writeMessage(EMPTY));
  i.readMessage(r.writeMessage(EMPTY));
  r.readMessage(i.writeMessage(EMPTY));
  const [csend, crecv] = i.split();
  const [, srecv] = r.split();
  const first = csend.encryptWithAd(EMPTY, new Uint8Array([1]));
  const second = csend.encryptWithAd(EMPTY, new Uint8Array([2]));
  assert.deepEqual(srecv.decryptWithAd(EMPTY, first), new Uint8Array([1]));
  assert.throws(() => srecv.decryptWithAd(EMPTY, first), NoiseProtocolError); // duplicate
  // A failed attempt doesn't advance the counter: the genuine next record still decrypts.
  assert.deepEqual(srecv.decryptWithAd(EMPTY, second), new Uint8Array([2]));
  assert.throws(() => crecv.decryptWithAd(EMPTY, second), NoiseProtocolError); // reflected
  const third = csend.encryptWithAd(EMPTY, new Uint8Array([3]));
  const fourth = csend.encryptWithAd(EMPTY, new Uint8Array([4]));
  assert.throws(() => srecv.decryptWithAd(EMPTY, fourth), NoiseProtocolError);
  assert.deepEqual(srecv.decryptWithAd(EMPTY, third), new Uint8Array([3]));
  assert.deepEqual(srecv.decryptWithAd(EMPTY, fourth), new Uint8Array([4]));
});

test("a recorded msg1 replayed to a fresh responder can't complete or read the session", () => {
  const { daemon, i, r } = xkPair();
  const prologue = utf8("ade-relay-e2ee/1\x00route");
  const m1 = i.writeMessage(EMPTY);
  r.readMessage(m1);
  i.readMessage(r.writeMessage(EMPTY));
  const m3 = i.writeMessage(utf8("secret"));
  r.readMessage(m3);
  const replay = new Handshake("XK", false, { prologue, s: daemon });
  replay.readMessage(m1);
  replay.writeMessage(EMPTY); // a fresh ephemeral: the recorded msg3 no longer fits
  assert.throws(() => replay.readMessage(m3), NoiseProtocolError);
});

test("rejects a low-order (all-zero) remote ephemeral", () => {
  const { r } = xkPair();
  assert.throws(() => r.readMessage(new Uint8Array(48)), /invalid DH public key/);
});

test("the nonce overflow guard: stops at the last nonce both ways and keeps state on a failed tag", () => {
  const MAX = (1n << 64n) - 1n;
  const key = new Uint8Array(32).map((_, i) => i + 1);
  const sender = new CipherState();
  const receiver = new CipherState();
  sender.initializeKey(key.slice(), MAX - 1n);
  receiver.initializeKey(key.slice(), MAX - 1n);
  const last = sender.encryptWithAd(EMPTY, new Uint8Array([1, 2, 3]));
  assert.equal(sender.nonce(), MAX);
  assert.throws(() => sender.encryptWithAd(EMPTY, new Uint8Array([4])), /nonce exhausted/);
  assert.equal(sender.nonce(), MAX);
  const tampered = last.slice();
  tampered[0] ^= 1;
  assert.throws(() => receiver.decryptWithAd(EMPTY, tampered), /authentication failed/);
  assert.equal(receiver.nonce(), MAX - 1n);
  assert.deepEqual([...receiver.decryptWithAd(EMPTY, last)], [1, 2, 3]);
  assert.equal(receiver.nonce(), MAX);
  assert.throws(() => receiver.decryptWithAd(EMPTY, last), /nonce exhausted/);
});

test("the port's nonce layout matches node:crypto (4 zero bytes, then 64-bit little-endian)", () => {
  const key = new Uint8Array(32).fill(9);
  const cs = new CipherState();
  cs.initializeKey(key.slice(), 0x0102030405060708n);
  const ct = cs.encryptWithAd(utf8("ad"), utf8("hello"));
  assert.equal(hex(ct), RefXK.seal(Buffer.from(key), 0x0102030405060708n, Buffer.from("ad"), Buffer.from("hello")).toString("hex"));
});

test("generateKeypair gives distinct 32-byte keys whose public half matches the secret", () => {
  const a: Keypair = generateKeypair();
  const b = generateKeypair();
  assert.equal(a.pub.byteLength, 32);
  assert.equal(a.sec.byteLength, 32);
  assert.notDeepEqual(a.sec, b.sec);
  assert.deepEqual(keypairFromSecret(a.sec).pub, a.pub);
  assert.equal(RefXK.pub(RefXK.priv(Buffer.from(a.sec))).toString("hex"), hex(a.pub));
});
