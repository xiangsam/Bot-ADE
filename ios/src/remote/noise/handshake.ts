// Ported from Paseo packages/relay/src/noise/index.ts@19a228f (Apache-2.0, (c) Mohamed Boudra). Modified for Shepherd: s/se/ss tokens, a pattern table (NK, XK), three-message state.
// Copied into the iPhone app from core/src/remote/noise (keep the two in step: the node interop test runs this copy against the daemon).
/**
 * Conforming Noise_{NK,XK}_25519_ChaChaPoly_SHA256 (Noise Protocol Framework rev 34).
 *
 * The pattern runs token by token from its table, so the vector tests exercise
 * the same code path as production. Shepherd's channel uses XK only; NK stays
 * because its noise-c vectors prove the shared primitives are faithful.
 *
 *   NK:  <- s                XK:  <- s
 *        ...                      ...
 *        -> e, es                 -> e, es
 *        <- e, ee                 <- e, ee
 *                                 -> s, se
 */
import { x25519 } from "@noble/curves/ed25519.js";
import { CipherState, NoiseProtocolError, NOISE_MAX_MESSAGE_BYTES, NOISE_TAG_BYTES } from "./cipher-state.ts";
import { SymmetricState, concat } from "./symmetric-state.ts";

export { CipherState, NoiseProtocolError, NOISE_MAX_MESSAGE_BYTES, NOISE_TAG_BYTES } from "./cipher-state.ts";

export const DH_BYTES = 32;

export interface Keypair { pub: Uint8Array; sec: Uint8Array }

export function generateKeypair(): Keypair {
  const sec = x25519.utils.randomSecretKey();
  return { pub: x25519.getPublicKey(sec), sec };
}

export function keypairFromSecret(sec: Uint8Array): Keypair {
  if (sec.byteLength !== DH_BYTES) throw new NoiseProtocolError("secret key must be 32 bytes");
  return { pub: x25519.getPublicKey(sec), sec };
}

export type Pattern = "NK" | "XK";
type Token = "e" | "s" | "ee" | "es" | "se" | "ss";

// Both patterns have the responder's static as their only pre-message ("<- s").
const PATTERNS: Record<Pattern, ReadonlyArray<ReadonlyArray<Token>>> = {
  NK: [["e", "es"], ["e", "ee"]],
  XK: [["e", "es"], ["e", "ee"], ["s", "se"]],
};

export const protocolName = (p: Pattern) => `Noise_${p}_25519_ChaChaPoly_SHA256`;

export class Handshake {
  private readonly sym: SymmetricState;
  private readonly messages: ReadonlyArray<ReadonlyArray<Token>>;
  private readonly initiator: boolean;
  private readonly s: Keypair | null;
  private e: Keypair | null;
  private remoteStatic: Uint8Array | null;
  private re: Uint8Array | null = null;
  private index = 0;
  private finished = false;

  /** `s` is this side's static (the responder always, the XK initiator too); `rs` the
   * responder's static as the initiator knows it; `e` is for test vectors only. */
  constructor(pattern: Pattern, initiator: boolean, o: { prologue: Uint8Array; s?: Keypair; rs?: Uint8Array; e?: Keypair }) {
    const messages = PATTERNS[pattern];
    if (!messages) throw new NoiseProtocolError(`unknown pattern ${pattern}`);
    this.messages = messages;
    this.sym = new SymmetricState(protocolName(pattern));
    this.initiator = initiator;
    this.s = o.s ?? null;
    this.e = o.e ?? null;
    this.remoteStatic = o.rs ?? null;
    if (this.s) {
      requireKeyLength(this.s.pub, "local static public key");
      requireKeyLength(this.s.sec, "local static secret key");
    }
    if (initiator) {
      if (!this.remoteStatic) throw new NoiseProtocolError("missing responder static key");
      requireKeyLength(this.remoteStatic, "remote static key");
      if (pattern === "XK" && !this.s) throw new NoiseProtocolError("missing initiator static key");
    } else if (!this.s) throw new NoiseProtocolError("missing responder static key");
    this.sym.mixHash(o.prologue);
    // Pre-message "<- s": the responder's static public key.
    this.sym.mixHash(initiator ? this.remoteStatic! : this.s!.pub);
  }

  /** The peer's static key: pinned on the initiator, learnt from XK msg3 on the responder. */
  get rs(): Uint8Array | null {
    return this.remoteStatic;
  }

  get handshakeHash(): Uint8Array {
    return this.sym.handshakeHash();
  }

  get complete(): boolean {
    return this.index >= this.messages.length;
  }

  writeMessage(payload: Uint8Array): Uint8Array {
    const parts: Uint8Array[] = [];
    for (const token of this.next(this.initiator)) {
      if (token === "e") {
        if (!this.e) this.e = generateKeypair();
        parts.push(this.e.pub);
        this.sym.mixHash(this.e.pub);
      } else if (token === "s") {
        if (!this.s) throw new NoiseProtocolError("missing local static key");
        parts.push(this.sym.encryptAndHash(this.s.pub));
      } else this.dh(token);
    }
    parts.push(this.sym.encryptAndHash(payload));
    const message = concat(...parts);
    if (message.byteLength > NOISE_MAX_MESSAGE_BYTES) throw new NoiseProtocolError("handshake message too large");
    this.index += 1;
    return message;
  }

  readMessage(message: Uint8Array): Uint8Array {
    if (message.byteLength > NOISE_MAX_MESSAGE_BYTES) throw new NoiseProtocolError("handshake message too large");
    let offset = 0;
    const take = (n: number) => {
      if (message.byteLength < offset + n) throw new NoiseProtocolError("handshake message truncated");
      const out = message.slice(offset, offset + n);
      offset += n;
      return out;
    };
    for (const token of this.next(!this.initiator)) {
      if (token === "e") {
        this.re = take(DH_BYTES);
        this.sym.mixHash(this.re);
      } else if (token === "s") {
        // Encrypted once a key exists, which is always true where XK sends it.
        const len = DH_BYTES + (this.sym.cipher.hasKey() ? NOISE_TAG_BYTES : 0);
        const rs = this.sym.decryptAndHash(take(len));
        requireKeyLength(rs, "remote static key");
        this.remoteStatic = rs;
      } else this.dh(token);
    }
    const payload = this.sym.decryptAndHash(message.slice(offset));
    this.index += 1;
    return payload;
  }

  /** Transport keys oriented for this side: [send, receive]. Ends the handshake state. */
  split(): [CipherState, CipherState] {
    if (!this.complete) throw new NoiseProtocolError("handshake incomplete");
    if (this.finished) throw new NoiseProtocolError("handshake already split");
    this.finished = true;
    const [c1, c2] = this.sym.split();
    this.e?.sec.fill(0);
    this.e = null;
    return this.initiator ? [c1, c2] : [c2, c1];
  }

  private next(writerIsInitiator: boolean): ReadonlyArray<Token> {
    if (this.complete || this.finished) throw new NoiseProtocolError("handshake complete");
    if ((this.index % 2 === 0) !== writerIsInitiator) throw new NoiseProtocolError("handshake message out of turn");
    return this.messages[this.index];
  }

  // The first letter names the initiator's key, the second the responder's.
  private dh(token: "ee" | "es" | "se" | "ss"): void {
    const mine = token[this.initiator ? 0 : 1] === "e" ? this.e : this.s;
    const theirs = token[this.initiator ? 1 : 0] === "e" ? this.re : this.remoteStatic;
    if (!mine || !theirs) throw new NoiseProtocolError("missing DH key");
    let shared: Uint8Array;
    try {
      shared = x25519.getSharedSecret(mine.sec, theirs);
    } catch {
      throw new NoiseProtocolError("invalid DH public key");
    }
    if (isAllZero(shared)) throw new NoiseProtocolError("invalid DH public key");
    this.sym.mixKey(shared);
    shared.fill(0);
  }
}

function requireKeyLength(key: Uint8Array, label: string): void {
  if (key.byteLength !== DH_BYTES) throw new NoiseProtocolError(`${label} must be 32 bytes`);
}

function isAllZero(bytes: Uint8Array): boolean {
  let acc = 0;
  for (const byte of bytes) acc |= byte;
  return acc === 0;
}
