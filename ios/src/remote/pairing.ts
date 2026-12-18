// Pairing links (`ade://pair#…`), read as core/src/remote/pairing.ts's `decodeLink` reads them.
// The link comes from the Mac's "Pair iPhone…" QR code (the iPhone's Camera opens it here
// through the `ade` scheme) or from the clipboard.
import { fingerprint, fromB64url, fromUtf8 } from "./bytes.ts";

export interface PairLink { v: 1; name: string; sid: string; dk: string; relay: { endpoint: string; useTls: boolean }; pt: string; ct: string; exp: number }

export const LINK_PREFIX = "ade://pair#";

export class LinkError extends Error {
  kind: "link_invalid" | "link_expired";
  constructor(kind: "link_invalid" | "link_expired", message: string) {
    super(message);
    this.kind = kind;
  }
}

/** A name another machine sent: no control or format characters, at most 64 characters. */
export function cleanName(s: string): string {
  return [...String(s ?? "").replace(/[\p{Cc}\p{Cf}]/gu, "").trim()].slice(0, 64).join("").trim();
}

/** Throws a LinkError. Leading and trailing whitespace (a pasted line) is ignored. */
export function decodeLink(s: string, now = Date.now()): PairLink {
  const text = String(s ?? "").trim();
  if (!text.startsWith(LINK_PREFIX)) throw new LinkError("link_invalid", "That isn't a Shepherd pairing link.");
  let l: any;
  try {
    l = JSON.parse(fromUtf8(fromB64url(text.slice(LINK_PREFIX.length))));
  } catch {
    throw new LinkError("link_invalid", "That pairing link is damaged.");
  }
  const str = (x: unknown, max = 256) => typeof x === "string" && x.length > 0 && x.length <= max;
  const ok =
    l && typeof l === "object" && l.v === 1 && str(l.name) && /^[A-Za-z0-9_-]{43}$/.test(l.sid ?? "") && /^[A-Za-z0-9_-]{43}$/.test(l.dk ?? "") &&
    l.relay && str(l.relay.endpoint) && typeof l.relay.useTls === "boolean" && str(l.pt, 128) && str(l.ct, 128) && Number.isFinite(l.exp);
  if (!ok) throw new LinkError("link_invalid", l?.v !== undefined && l?.v !== 1 ? "This pairing link is from another version of Shepherd." : "That pairing link is damaged.");
  if (l.exp <= now) throw new LinkError("link_expired", "This pairing link has expired. Show a new QR code on your Mac.");
  return { v: 1, name: cleanName(l.name), sid: l.sid, dk: l.dk, relay: { endpoint: l.relay.endpoint, useTls: l.relay.useTls }, pt: l.pt, ct: l.ct, exp: l.exp };
}

/** What the welcome screen shows before Pair: compare the fingerprint with the Mac's. */
export interface PairPreview {
  name: string;
  relay: { endpoint: string; useTls: boolean };
  fingerprint: string;
  expMs: number;
}

export const previewLink = (l: PairLink): PairPreview => ({ name: l.name, relay: l.relay, fingerprint: fingerprint(fromB64url(l.dk)), expMs: l.exp });
