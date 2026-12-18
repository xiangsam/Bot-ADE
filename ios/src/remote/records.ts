// Ported from Paseo packages/relay/src/protected-records.ts@19a228f (Apache-2.0, (c) Mohamed Boudra). Modified for Shepherd: frames span WS messages, 8 MiB frame cap checked before allocation.
// Copied into the iPhone app from core/src/remote/records.ts (keep the two in step).
/**
 * Authenticated frame framing over Noise transport messages.
 *
 * Every chunk carries, inside its authenticated plaintext, the frame kind, FIRST
 * and FINAL flags and the frame's total length, so a relay can't merge, split,
 * truncate or re-chunk frames without an authentication or framing failure.
 * Nonces are counters and the transport AD is empty (Noise §5), so a dropped,
 * swapped, replayed or foreign chunk fails to decrypt.
 *
 *   chunk plaintext = kind(1) ‖ flags(1: FIRST=1, FINAL=2) ‖ totalLen(u32 BE) ‖ data(≤ 65513)
 *   WS message      = 0x10 ‖ (ciphertextLen(u16 BE) ‖ ciphertext)+, at most 1 MiB
 *
 * A frame's chunks are contiguous and may span several WS messages.
 */
import { CipherState, NoiseProtocolError, NOISE_MAX_MESSAGE_BYTES, NOISE_TAG_BYTES } from "./noise/handshake.ts";

export const RECORD_TYPE = 0x10;
/** One UTF-8 JSON message; the only kind v1 sends. 0x01 is reserved. */
export const KIND_JSON = 0x00;
export const MAX_FRAME_BYTES = 8 * 1024 * 1024;
export const MAX_WS_MESSAGE_BYTES = 1024 * 1024;
/** A channel closes once this many records have gone one way (v1 has no Rekey). */
export const RECORD_LIMIT = 1n << 32n;

const FLAG_FIRST = 0x01;
const FLAG_FINAL = 0x02;
const HEADER_BYTES = 6;
const LEN_BYTES = 2;
const EMPTY_AD = new Uint8Array(0);

export const MAX_CHUNK_DATA_BYTES = NOISE_MAX_MESSAGE_BYTES - NOISE_TAG_BYTES - HEADER_BYTES; // 65513
const CHUNK_OVERHEAD = LEN_BYTES + HEADER_BYTES + NOISE_TAG_BYTES;
/** Full chunks that fit in one WS message after the type byte (15). */
export const CHUNKS_PER_MESSAGE = Math.floor((MAX_WS_MESSAGE_BYTES - 1) / (MAX_CHUNK_DATA_BYTES + CHUNK_OVERHEAD));

/** Frame buffers come from here, so a test can prove a hostile length never allocates. */
export const mem = { alloc: (n: number) => new Uint8Array(n) };

export const chunkCount = (frameBytes: number) => Math.max(1, Math.ceil(frameBytes / MAX_CHUNK_DATA_BYTES));

/** The WS messages carrying one frame. Throws "frame too large" before encrypting anything. */
export function encodeFrame(cs: CipherState, kind: number, data: Uint8Array): Uint8Array[] {
  if (data.byteLength > MAX_FRAME_BYTES) throw new NoiseProtocolError("frame too large");
  if (kind !== (kind & 0xff)) throw new NoiseProtocolError("invalid frame kind");
  const chunks = chunkCount(data.byteLength);
  if (cs.nonce() + BigInt(chunks) > RECORD_LIMIT) throw new NoiseProtocolError("record limit");
  const out: Uint8Array[] = [];
  for (let first = 0; first < chunks; first += CHUNKS_PER_MESSAGE) {
    const last = Math.min(chunks, first + CHUNKS_PER_MESSAGE);
    const bytes = data.byteLength - first * MAX_CHUNK_DATA_BYTES;
    const msg = new Uint8Array(1 + Math.min(bytes, (last - first) * MAX_CHUNK_DATA_BYTES) + (last - first) * CHUNK_OVERHEAD);
    msg[0] = RECORD_TYPE;
    let offset = 1;
    for (let i = first; i < last; i++) {
      const part = data.subarray(i * MAX_CHUNK_DATA_BYTES, Math.min(data.byteLength, (i + 1) * MAX_CHUNK_DATA_BYTES));
      const plain = new Uint8Array(HEADER_BYTES + part.byteLength);
      plain[0] = kind;
      plain[1] = (i === 0 ? FLAG_FIRST : 0) | (i === chunks - 1 ? FLAG_FINAL : 0);
      writeU32(plain, 2, data.byteLength);
      plain.set(part, HEADER_BYTES);
      const ct = cs.encryptWithAd(EMPTY_AD, plain);
      msg[offset] = ct.byteLength >>> 8;
      msg[offset + 1] = ct.byteLength & 0xff;
      msg.set(ct, offset + LEN_BYTES);
      offset += LEN_BYTES + ct.byteLength;
    }
    out.push(msg);
  }
  return out;
}

interface Assembly { kind: number; total: number; expected: number; frame: Uint8Array; written: number; index: number }

/** Reassembles frames from WS messages in order. Any violation throws, and the decoder
 * then refuses everything after: the caller closes the channel with 4004. */
export class FrameDecoder {
  private readonly cs: CipherState;
  private cur: Assembly | null = null;
  private failed = false;

  constructor(cs: CipherState) {
    this.cs = cs;
  }

  /** True while a frame is half received. */
  get partial(): boolean {
    return this.cur !== null;
  }

  push(msg: Uint8Array): { kind: number; data: Uint8Array }[] {
    if (this.failed) throw new NoiseProtocolError("decoder failed");
    try {
      return this.read(msg);
    } catch (e) {
      this.failed = true;
      this.cur = null;
      throw e;
    }
  }

  private read(msg: Uint8Array): { kind: number; data: Uint8Array }[] {
    if (msg.byteLength > MAX_WS_MESSAGE_BYTES) throw new NoiseProtocolError("message too large");
    if (msg[0] !== RECORD_TYPE) throw new NoiseProtocolError("not a record message");
    if (msg.byteLength === 1) throw new NoiseProtocolError("empty record message");
    const done: { kind: number; data: Uint8Array }[] = [];
    let offset = 1;
    while (offset < msg.byteLength) {
      if (msg.byteLength - offset < LEN_BYTES) throw new NoiseProtocolError("record truncated");
      const len = (msg[offset] << 8) | msg[offset + 1];
      const start = offset + LEN_BYTES;
      if (len < NOISE_TAG_BYTES + HEADER_BYTES) throw new NoiseProtocolError("invalid chunk length");
      if (msg.byteLength - start < len) throw new NoiseProtocolError("record truncated");
      if (this.cs.nonce() >= RECORD_LIMIT) throw new NoiseProtocolError("record limit");
      const plain = this.cs.decryptWithAd(EMPTY_AD, msg.subarray(start, start + len));
      offset = start + len;
      const kind = plain[0];
      const flags = plain[1];
      const total = readU32(plain, 2);
      const data = plain.subarray(HEADER_BYTES);
      if (flags & ~(FLAG_FIRST | FLAG_FINAL)) throw new NoiseProtocolError("reserved flag set");
      if (kind !== KIND_JSON) throw new NoiseProtocolError("invalid frame kind");
      let a = this.cur;
      if (!a) {
        if (!(flags & FLAG_FIRST)) throw new NoiseProtocolError("frame does not start with FIRST");
        // A tiny authenticated header must not make us allocate gigabytes.
        if (total > MAX_FRAME_BYTES) throw new NoiseProtocolError("frame too large");
        a = { kind, total, expected: chunkCount(total), frame: mem.alloc(total), written: 0, index: 0 };
        this.cur = a;
      } else {
        if (flags & FLAG_FIRST) throw new NoiseProtocolError("FIRST inside a frame");
        if (kind !== a.kind) throw new NoiseProtocolError("frame kind changed inside a frame");
        if (total !== a.total) throw new NoiseProtocolError("frame length changed inside a frame");
      }
      const last = a.index === a.expected - 1;
      if (Boolean(flags & FLAG_FINAL) !== last) throw new NoiseProtocolError("FINAL flag mismatch");
      const want = last ? a.total - a.index * MAX_CHUNK_DATA_BYTES : MAX_CHUNK_DATA_BYTES;
      if (data.byteLength !== want) throw new NoiseProtocolError("chunk size mismatch");
      a.frame.set(data, a.written);
      a.written += data.byteLength;
      a.index += 1;
      if (last) {
        done.push({ kind: a.kind, data: a.frame });
        this.cur = null;
      }
    }
    return done;
  }
}

function writeU32(target: Uint8Array, offset: number, value: number): void {
  target[offset] = (value >>> 24) & 0xff;
  target[offset + 1] = (value >>> 16) & 0xff;
  target[offset + 2] = (value >>> 8) & 0xff;
  target[offset + 3] = value & 0xff;
}

function readU32(source: Uint8Array, offset: number): number {
  return ((source[offset] << 24) >>> 0) + (source[offset + 1] << 16) + (source[offset + 2] << 8) + source[offset + 3];
}
