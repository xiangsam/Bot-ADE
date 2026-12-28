// Pairing links, one-time pairing tokens and the device list on the daemon (FINAL §4).
//   pairing/<tokenHash(pt)>.json  {expMs, ctHash, createdMs}, burned by renaming it to .used
//   devices.json                  [{id, pub, name, addedMs, relayTokenHash, pairedBy, revokedMs?}]
// devices.json is only ever changed under devices.lock; a token is spent by whoever's rename wins.
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { b64url, fromB64url, tokenHash } from "./channel.ts";
import { readJson, readJsonToWrite, withLock, writeJson0600 } from "./store.ts";

export interface PairLink { v: 1; name: string; sid: string; dk: string; relay: { endpoint: string; useTls: boolean }; pt: string; ct: string; exp: number; /** Another Mac's (Settings ▸ Machines there). */ kind?: "mac" }

export interface Device {
  id: string;
  pub: string;
  name: string;
  addedMs: number;
  relayTokenHash: string;
  pairedBy: string;
  revokedMs?: number;
}

export const DEFAULT_TTL_MS = 5 * 60_000;
export const MAX_TTL_MS = 60 * 60_000;
const LINK_PREFIX = "ade://pair#";

const linkError = (kind: "link_invalid" | "link_expired", message: string) => Object.assign(new Error(message), { kind });

export function encodeLink(l: PairLink): string {
  return LINK_PREFIX + Buffer.from(JSON.stringify(l)).toString("base64url");
}

/** Throws {kind:"link_invalid"|"link_expired"}. */
export function decodeLink(s: string, now = Date.now()): PairLink {
  const text = String(s ?? "").trim();
  if (!text.startsWith(LINK_PREFIX)) throw linkError("link_invalid", "That isn't a Shepherd pairing link.");
  let l: any;
  try {
    l = JSON.parse(Buffer.from(fromB64url(text.slice(LINK_PREFIX.length))).toString("utf8"));
  } catch {
    throw linkError("link_invalid", "That pairing link is damaged.");
  }
  const str = (x: unknown, max = 256) => typeof x === "string" && x.length > 0 && x.length <= max;
  const ok =
    l && typeof l === "object" && l.v === 1 && str(l.name) && /^[A-Za-z0-9_-]{43}$/.test(l.sid ?? "") && /^[A-Za-z0-9_-]{43}$/.test(l.dk ?? "") &&
    l.relay && str(l.relay.endpoint) && typeof l.relay.useTls === "boolean" && str(l.pt, 128) && str(l.ct, 128) && Number.isFinite(l.exp);
  if (!ok) throw linkError("link_invalid", l?.v !== undefined && l?.v !== 1 ? "This pairing link is from another version of Shepherd." : "That pairing link is damaged.");
  if (l.exp <= now) throw linkError("link_expired", l.kind === "mac" ? "This pairing link has expired. Make a new one on the other Mac." : "This pairing link has expired. Run `ade-core serve pair` again.");
  return { v: 1, name: cleanName(l.name), sid: l.sid, dk: l.dk, relay: { endpoint: l.relay.endpoint, useTls: l.relay.useTls }, pt: l.pt, ct: l.ct, exp: l.exp, ...(l.kind === "mac" ? { kind: "mac" as const } : {}) };
}

/** A name another machine sent: no control or format characters (no terminal escapes), ≤ 64 chars. */
export function cleanName(s: string): string {
  return [...String(s ?? "").replace(/[\p{Cc}\p{Cf}]/gu, "").trim()].slice(0, 64).join("").trim();
}

/** "5m", "90s", "1h" or plain milliseconds; at most an hour. */
export function parseTtl(s: string | undefined): number {
  if (s === undefined) return DEFAULT_TTL_MS;
  const m = /^(\d+)(ms|s|m|h)?$/.exec(s.trim());
  if (!m) throw new Error(`--ttl takes a time like 5m (got “${s}”)`);
  // A bare number is minutes (\`--ttl 5\`), not milliseconds: a link that expired before it was printed helps no one.
  const ms = Number(m[1]) * { ms: 1, s: 1000, m: 60_000, h: 3_600_000 }[(m[2] ?? "m") as "ms"];
  if (ms < 10_000) throw new Error("--ttl is at least 10s");
  if (ms > MAX_TTL_MS) throw new Error("--ttl is at most 60m");
  return ms;
}

const pairingDir = (dir: string) => join(dir, "pairing");
const devicesPath = (dir: string) => join(dir, "devices.json");
const devicesLock = (dir: string) => join(dir, "devices.lock");

/** pairing/ (0700): made at init and when the daemon starts, so the daemon can watch it from the
 * first link on rather than finding new links only on its poll. */
export function ensurePairingDir(dir: string): string {
  mkdirSync(pairingDir(dir), { recursive: true, mode: 0o700 });
  return pairingDir(dir);
}

/** A new pairing file; the tokens themselves are only in the link. */
export function createPairing(dir: string, o: { ttlMs?: number; now?: number } = {}): { pt: string; ct: string; exp: number; hash: string } {
  const now = o.now ?? Date.now();
  const pt = b64url(randomBytes(16));
  const ct = b64url(randomBytes(32));
  const exp = now + (o.ttlMs ?? DEFAULT_TTL_MS);
  const hash = tokenHash(pt);
  ensurePairingDir(dir);
  writeJson0600(join(pairingDir(dir), `${hash}.json`), { expMs: exp, ctHash: tokenHash(ct), createdMs: now });
  return { pt, ct, exp, hash };
}

/** Spends pairing token `pt`: its hash when this caller's rename won, else null (unknown,
 * expired or already used). */
export function redeem(dir: string, pt: string, now = Date.now()): string | null {
  const hash = tokenHash(pt);
  const path = join(pairingDir(dir), `${hash}.json`);
  const f = readJson<{ expMs?: number } | null>(path, null);
  if (!f || !(Number(f.expMs) > now)) return null;
  try {
    renameSync(path, join(pairingDir(dir), `${hash}.used`));
    return hash;
  } catch {
    return null;
  }
}

export const pairingUsed = (dir: string, hash: string) => existsSync(join(pairingDir(dir), `${hash}.used`));

/** The relay admission hashes (ctHash) of unexpired, unused pairing links. Expired files and
 * day-old .used files are removed on the way. */
export function openPairings(dir: string, now = Date.now()): string[] {
  const out: string[] = [];
  let names: string[] = [];
  try {
    names = readdirSync(pairingDir(dir));
  } catch {
    return out;
  }
  for (const n of names) {
    const path = join(pairingDir(dir), n);
    if (n.endsWith(".json")) {
      const f = readJson<{ expMs?: number; ctHash?: string } | null>(path, null);
      if (f && Number(f.expMs) > now && typeof f.ctHash === "string") out.push(f.ctHash);
      else if (f) rmSync(path, { force: true });
    } else if (n.endsWith(".used")) {
      try {
        if (now - statSync(path).mtimeMs > 86_400_000) rmSync(path, { force: true });
      } catch {}
    }
  }
  return out.sort();
}

export function readDevices(dir: string, read: typeof readJson = readJson): Device[] {
  const d = read<unknown>(devicesPath(dir), []);
  return Array.isArray(d) ? (d as Device[]) : [];
}

const newDeviceId = (taken: Set<string>) => {
  for (;;) {
    const id = "d_" + randomBytes(4).toString("hex");
    if (!taken.has(id)) return id;
  }
};

/** Adds a device; the caller gives it `relayToken` inside the tunnel. */
export function enrollDevice(dir: string, o: { pub: Uint8Array; name: string; pairedBy: string; relayToken: string; now?: number }): Device {
  return withLock(devicesLock(dir), () => {
    const all = readDevices(dir, readJsonToWrite);
    const d: Device = {
      id: newDeviceId(new Set(all.map((x) => x.id))),
      pub: b64url(o.pub),
      name: cleanName(o.name) || "Shepherd",
      addedMs: o.now ?? Date.now(),
      relayTokenHash: tokenHash(o.relayToken),
      pairedBy: o.pairedBy,
    };
    writeJson0600(devicesPath(dir), [...all, d]);
    return d;
  });
}

/** Marks a device revoked; null when there's no such device. Already revoked stays as it was. */
export function revokeDevice(dir: string, id: string, now = Date.now()): Device | null {
  return withLock(devicesLock(dir), () => {
    const all = readDevices(dir, readJsonToWrite);
    const d = all.find((x) => x.id === id);
    if (!d) return null;
    if (!d.revokedMs) {
      d.revokedMs = now;
      writeJson0600(devicesPath(dir), all);
    }
    return d;
  });
}

/** The live device with this static key. */
export function deviceByKey(dir: string, pub: Uint8Array): Device | undefined {
  const k = b64url(pub);
  return readDevices(dir).find((d) => d.pub === k && !d.revokedMs);
}
