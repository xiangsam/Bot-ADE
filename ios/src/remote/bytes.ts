// Bytes, base64 and hashes without Node's Buffer or crypto, so the same code runs on the phone
// (NSH's QuickJS) and under node (core/test/remote/phone-client-interop.test.ts).
import { sha256 as nobleSha256 } from "@noble/hashes/sha2.js";

const enc = new TextEncoder();
const dec = new TextDecoder("utf-8", { fatal: true });

export const utf8 = (s: string): Uint8Array => enc.encode(s);
export const fromUtf8 = (b: Uint8Array): string => dec.decode(b);

export function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.byteLength, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.byteLength;
  }
  return out;
}

export const sha256 = (...parts: Uint8Array[]): Uint8Array => nobleSha256(concat(...parts));

const ALPHA = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const LOOKUP = new Int16Array(128).fill(-1);
for (let i = 0; i < ALPHA.length; i++) LOOKUP[ALPHA.charCodeAt(i)] = i;
LOOKUP["-".charCodeAt(0)] = 62;
LOOKUP["_".charCodeAt(0)] = 63;

/** Standard base64 with padding, as Node's `toString("base64")`. */
export function b64(b: Uint8Array): string {
  let out = "";
  let i = 0;
  for (; i + 2 < b.length; i += 3) {
    const n = (b[i] << 16) | (b[i + 1] << 8) | b[i + 2];
    out += ALPHA[(n >> 18) & 63] + ALPHA[(n >> 12) & 63] + ALPHA[(n >> 6) & 63] + ALPHA[n & 63];
  }
  if (i < b.length) {
    const n = (b[i] << 16) | ((b[i + 1] ?? 0) << 8);
    out += ALPHA[(n >> 18) & 63] + ALPHA[(n >> 12) & 63] + (i + 1 < b.length ? ALPHA[(n >> 6) & 63] : "=") + "=";
  }
  return out;
}

export const b64url = (b: Uint8Array): string => b64(b).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

/** Lenient decode of base64 or base64url, padded or not; throws on any other character. */
function decode64(s: string): Uint8Array {
  const t = s.replace(/=+$/, "");
  if (t.length % 4 === 1) throw new Error("invalid base64");
  const out = new Uint8Array(Math.floor((t.length * 3) / 4));
  let bits = 0;
  let acc = 0;
  let o = 0;
  for (let i = 0; i < t.length; i++) {
    const c = t.charCodeAt(i);
    const v = c < 128 ? LOOKUP[c] : -1;
    if (v < 0) throw new Error("invalid base64");
    acc = (acc << 6) | v;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[o++] = (acc >> bits) & 0xff;
    }
  }
  return out;
}

/** Strict, as core's `fromB64url`: only the unpadded url alphabet, and only the canonical spelling. */
export function fromB64url(s: string): Uint8Array {
  if (typeof s !== "string" || !/^[A-Za-z0-9_-]*$/.test(s) || s.length % 4 === 1) throw new Error("invalid base64url");
  const b = decode64(s);
  if (b64url(b) !== s) throw new Error("invalid base64url");
  return b;
}

const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");

/** "sha256:" + hex SHA-256 of the standard base64 of the key: what `ade-core serve` and the Mac print. */
export const fingerprint = (pub: Uint8Array): string => "sha256:" + hex(sha256(utf8(b64(pub))));

/** The hash the relay admits a client by: b64url(SHA-256(utf8(token))). */
export const tokenHash = (token: string): string => b64url(sha256(utf8(token)));
