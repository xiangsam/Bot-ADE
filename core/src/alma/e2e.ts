// Alma's phone app talks to its computer end to end encrypted, whatever carries the bytes. This is
// the computer's side of that channel ("alma-relay-e2e/v1", from Alma's MIT-licensed
// shared/lib/relayE2E): a P-256 handshake that proves both ends know the connect code, then
// AES-256-GCM frames numbered per direction.
//
//   phone → hi {epk, n}          text frames
//         ← hi {epk, n, cr}      cr proves this end has the code
//         → ok {ci}              ci proves the phone has it
//   ═══ binary: nonce(12) ‖ ciphertext ‖ tag(16), the plaintext one JSON frame ═══
//
// The phone also offers binary frames, compression and streamed bodies; none is accepted here, so
// it falls back to JSON with base64 bytes.
import { createCipheriv, createDecipheriv, createECDH, createHash, hkdfSync, randomBytes, timingSafeEqual } from "node:crypto";

const PROTOCOL = "alma-relay-e2e/v1";
/** How far behind the newest frame a late one may arrive. */
const REPLAY_WINDOW = 1024;

const b64 = (b: Uint8Array) => Buffer.from(b).toString("base64url");
const unb64 = (s: unknown) => Buffer.from(typeof s === "string" ? s : "", "base64url");
const hkdf = (ikm: Uint8Array, salt: string, info: Uint8Array, n: number) => Buffer.from(hkdfSync("sha256", ikm, Buffer.from(salt), info, n));

/** What stands in the relay's URL for the code: names this Mac, and doesn't give the code away. */
export const routingToken = (code: string): string => b64(hkdf(Buffer.from(code), `${PROTOCOL}/routing`, Buffer.alloc(0), 16));

export interface Keys { c2s: Buffer; s2c: Buffer; confirmR: Buffer; confirmI: Buffer }

export function sessionKeys(o: { shared: Buffer; code: string; initiatorPub: Buffer; responderPub: Buffer; initiatorNonce: Buffer; responderNonce: Buffer }): Keys {
  const transcript = createHash("sha256").update(PROTOCOL).update(o.initiatorPub).update(o.responderPub).update(o.initiatorNonce).update(o.responderNonce).digest();
  const key = (label: string) => hkdf(o.shared, o.code, Buffer.concat([Buffer.from(`${label}|`), transcript]), 32);
  return { c2s: key("c2s"), s2c: key("s2c"), confirmR: key("confirm-r"), confirmI: key("confirm-i") };
}

/** Frames sealed one way: the nonce is a counter, so none is used twice. */
export class Sealer {
  #key: Buffer;
  #n = 0n;
  constructor(key: Buffer) {
    this.#key = key;
  }
  seal(plain: Uint8Array): Buffer {
    const nonce = Buffer.alloc(12);
    nonce.writeBigUInt64BE(this.#n++, 4);
    const c = createCipheriv("aes-256-gcm", this.#key, nonce);
    return Buffer.concat([nonce, c.update(plain), c.final(), c.getAuthTag()]);
  }
}

/** Frames opened one way. A frame seen before, or older than the window, gives null: dropped, not an
 * error, or whoever carries the bytes could end the session by repeating one. */
export class Opener {
  #key: Buffer;
  #next = 0n;
  #seen = new Set<bigint>();
  constructor(key: Buffer) {
    this.#key = key;
  }
  open(frame: Buffer): Buffer | null {
    if (frame.length < 28) throw new Error("frame too short");
    const n = frame.readBigUInt64BE(4);
    if (n + BigInt(REPLAY_WINDOW) < this.#next || this.#seen.has(n)) return null;
    const d = createDecipheriv("aes-256-gcm", this.#key, frame.subarray(0, 12));
    d.setAuthTag(frame.subarray(frame.length - 16));
    const plain = Buffer.concat([d.update(frame.subarray(12, frame.length - 16)), d.final()]);
    this.#seen.add(n);
    if (n >= this.#next) {
      this.#next = n + 1n;
      if (this.#seen.size > REPLAY_WINDOW * 2) for (const x of this.#seen) if (x + BigInt(REPLAY_WINDOW) < this.#next) this.#seen.delete(x);
    }
    return plain;
  }
}

export type Inner = Record<string, any>;

/** One phone's channel, this end the responder. Feed it what arrives; it calls back with frames. */
export class Responder {
  #code: string;
  #send: (data: string | Buffer) => void;
  #onFrame: (f: Inner) => void;
  #onReady: () => void;
  #onFail: (why: string) => void;
  #state: "hi" | "ok" | "ready" | "failed" = "hi";
  #keys?: Keys;
  #out?: Sealer;
  #in?: Opener;

  constructor(o: { code: string; send: (data: string | Buffer) => void; onFrame: (f: Inner) => void; onReady?: () => void; onFail: (why: string) => void }) {
    this.#code = o.code;
    this.#send = o.send;
    this.#onFrame = o.onFrame;
    this.#onReady = o.onReady ?? (() => {});
    this.#onFail = o.onFail;
  }

  get ready(): boolean {
    return this.#state === "ready";
  }

  send(f: Inner): void {
    if (this.#state !== "ready") return;
    this.#send(this.#out!.seal(Buffer.from(JSON.stringify(f))));
  }

  message(data: string | Buffer): void {
    if (this.#state === "failed") return;
    try {
      if (typeof data === "string") return this.#handshake(JSON.parse(data));
      if (this.#state !== "ready") return; // stray, before the keys
      const plain = this.#in!.open(data);
      if (plain) this.#onFrame(JSON.parse(plain.toString("utf8")));
    } catch (e: any) {
      this.#fail(e?.message ?? String(e));
    }
  }

  #handshake(m: any): void {
    if (m?.t === "hi" && this.#state === "hi") {
      const initiatorPub = unb64(m.epk);
      const initiatorNonce = unb64(m.n);
      if (initiatorPub.length !== 65 || initiatorNonce.length !== 16) throw new Error("malformed handshake");
      const ecdh = createECDH("prime256v1");
      const responderPub = ecdh.generateKeys();
      const responderNonce = randomBytes(16);
      this.#keys = sessionKeys({ shared: ecdh.computeSecret(initiatorPub), code: this.#code, initiatorPub, responderPub, initiatorNonce, responderNonce });
      this.#state = "ok";
      this.#send(JSON.stringify({ t: "hi", epk: b64(responderPub), n: b64(responderNonce), cr: b64(this.#keys.confirmR) }));
      return;
    }
    if (m?.t === "ok" && this.#state === "ok") {
      const ci = unb64(m.ci);
      if (ci.length !== 32 || !timingSafeEqual(ci, this.#keys!.confirmI)) throw new Error("wrong code");
      this.#out = new Sealer(this.#keys!.s2c);
      this.#in = new Opener(this.#keys!.c2s);
      this.#state = "ready";
      this.#onReady();
      return;
    }
    if (m?.t === "err") throw new Error(`the phone refused: ${String(m.message ?? "unknown").slice(0, 80)}`);
  }

  #fail(why: string): void {
    if (this.#state === "failed") return;
    this.#state = "failed";
    this.#onFail(why);
  }
}
