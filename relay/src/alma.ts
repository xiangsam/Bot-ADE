// Alma's phone app and the Mac it is paired with, joined here (alma-relay's wire protocol 1, the part
// Shepherd uses: github.com/yetone/alma-relay, docs/PROTOCOL.md). The Mac holds one socket, and every
// phone's messages go over it, each marked with the phone's id. What they say is end-to-end encrypted
// between the two: the relay reads the envelope and nothing in it.
//
// A pairing exists only while its Mac is connected, and is known by the SHA-256 of the token in the
// phone's address. Nothing is kept for one that isn't there.
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { WebSocket } from "ws";
import type { IpGate, Limits } from "./limits.ts";
import type { Logger } from "./log.ts";

export const ALMA_HASH = /^[0-9a-f]{64}$/;
/** A phone's message: a piece of an upload at most (8 MiB, then base64). */
export const PHONE_FRAME = 16 << 20;
/** The same in the Mac's envelope, base64 again. */
export const MAC_FRAME = 24 << 20;
const REGISTER_MS = 10_000;
const CLOSE_GRACE_MS = 2_000;
const MISSED_PONGS = 2;

export type AlmaPath = { token: string; what: "tunnel" | "presence" };
/** `/c/<token>/__alma_e2e__` and `/c/<token>/__alma_presence__`: all the app asks of a relay. */
export function almaPath(path: string): AlmaPath | null {
  const m = /^\/c\/([A-Za-z0-9_-]{16,128})\/__alma_(e2e|presence)__$/.exec(path);
  return m ? { token: m[1]!, what: m[2] === "e2e" ? "tunnel" : "presence" } : null;
}
export const almaHash = (token: string): string => createHash("sha256").update(token).digest("hex");

/** How far a Mac's clock may be off. */
const PROOF_MS = 10 * 60_000;
/** A Mac proves that it has the operator token and never sends it, as the way here may not be encrypted:
 * "<ms>.<b64url(HMAC-SHA-256(SHA-256(token), "ade-alma/1\n" hash "\n" ms))>", for this pairing and this
 * time. The same formula as the core's (alma/ways.ts). */
export function almaProof(tokenHash: Buffer, hash: string, ms: number): string {
  return `${ms}.${createHmac("sha256", tokenHash).update(`ade-alma/1\n${hash}\n${ms}`).digest("base64url")}`;
}
export function almaProofOk(proof: string | undefined, hash: string, tokenHashes: Buffer[], now: number): boolean {
  const ms = Number(/^(\d{13})\.[A-Za-z0-9_-]{43}$/.exec(proof ?? "")?.[1]);
  if (!ms || Math.abs(now - ms) > PROOF_MS) return false;
  let ok = false;
  for (const t of tokenHashes) ok = timingSafeEqual(Buffer.from(almaProof(t, hash, ms)), Buffer.from(proof!)) || ok;
  return ok;
}

interface Peer {
  ws: WebSocket;
  opened: number;
  bytesIn: number;
  bytesOut: number;
  missed: number;
  heard: number;
  /** Its socket at the last ping: bytes read, bytes sent, and whether any waited to go. */
  moved: { read: number; sent: number; waited: boolean };
  paused: boolean;
  reason?: string;
}
interface Phone extends Peer {
  id: string;
  /** The Mac has taken it. Until then what it says waits. */
  open: boolean;
  waiting: { data: Buffer; binary: boolean }[];
  waitingBytes: number;
  since: number;
  /** Since when, and at how much, what waits to go to it hasn't shrunk. */
  slow: { at: number; bytes: number } | null;
}
interface Mac extends Peer {
  hash: string;
  phones: Map<string, Phone>;
}

export class AlmaBridge {
  readonly counters = { bytesPhoneToMac: 0, bytesMacToPhone: 0, stalled: 0, shed: 0 };
  #macs = new Map<string, Mac>();
  /** Every Mac's socket, registered or being replaced. */
  #all = new Set<Mac>();
  #limits: () => Limits;
  #log: Logger;
  #gate: IpGate;
  #now: () => number;
  #pingMs: number;
  #lastPing: number;

  constructor(o: { limits: () => Limits; log: Logger; gate: IpGate; now: () => number; pingMs: number }) {
    this.#limits = o.limits;
    this.#log = o.log;
    this.#gate = o.gate;
    this.#now = o.now;
    this.#pingMs = o.pingMs;
    this.#lastPing = o.now();
  }

  online(hash: string): boolean {
    return this.#macs.has(hash);
  }
  canHold(hash: string): boolean {
    return this.#macs.has(hash) || this.#macs.size < this.#limits().routes;
  }

  attachMac(hash: string, ws: WebSocket, ip: string): void {
    const m: Mac = { ...this.#peer(ws), hash, phones: new Map() };
    this.#all.add(m);
    this.#track(m, "alma-mac", hash, ip, () => {
      this.#all.delete(m);
      if (this.#macs.get(hash) === m) this.#macs.delete(hash);
      // They dial again, and find the Mac or learn that it is gone.
      for (const p of m.phones.values()) this.#shut(p, 1012, "Mac disconnected");
      m.phones.clear();
    });
    const late = setTimeout(() => this.#shut(m, 4002, "No registration"), REGISTER_MS);
    late.unref();
    ws.on("close", () => clearTimeout(late));
    ws.on("message", (data: Buffer, binary: boolean) => {
      m.heard = this.#now();
      m.bytesIn += data.length;
      const f = binary ? undefined : parse(data);
      if (this.#macs.get(hash) !== m) {
        if (m.reason) return; // replaced, or on its way out
        if (f?.t !== "register" || f.tokenHash !== hash) return this.#shut(m, 4002, "Bad registration");
        clearTimeout(late);
        const old = this.#macs.get(hash);
        this.#macs.set(hash, m);
        if (old) this.#shut(old, 4000, "Replaced");
        return this.#say(m, { t: "registered" });
      }
      if (f) this.#fromMac(m, f);
    });
  }

  attachPhone(hash: string, ws: WebSocket, ip: string): void {
    const now = this.#now();
    const p: Phone = { ...this.#peer(ws), id: randomBytes(8).toString("hex"), open: false, waiting: [], waitingBytes: 0, since: now, slow: null };
    const m = this.#macs.get(hash);
    this.#track(p, "alma-phone", hash, ip, () => {
      if (m?.phones.delete(p.id)) this.#say(m, { t: "wclose", id: p.id, code: 1000 });
    });
    if (!m) return this.#shut(p, 1012, "Mac disconnected");
    // A phone that changed networks leaves its old socket behind for a while: the one silent longest gives way.
    if (m.phones.size >= this.#limits().clientsPerRoute) {
      const quiet = [...m.phones.values()].reduce((a, b) => (b.heard < a.heard ? b : a));
      this.#endPhone(m, quiet, 1013, "Too many phones");
    }
    m.phones.set(p.id, p);
    ws.on("message", (data: Buffer, binary: boolean) => {
      p.heard = this.#now();
      p.bytesIn += data.length;
      if (m.phones.get(p.id) !== p) return;
      if (p.open) return this.#toMac(m, p, data, binary);
      p.waiting.push({ data, binary });
      p.waitingBytes += data.length;
      const l = this.#limits();
      if (p.waiting.length > l.pendingFrames || p.waitingBytes > l.pendingBytes) this.#endPhone(m, p, 1009, "Too much before the Mac answered");
    });
    this.#say(m, { t: "wopen", id: p.id, path: "/__alma_e2e__" });
  }

  #fromMac(m: Mac, f: any): void {
    const p = typeof f.id === "string" ? m.phones.get(f.id) : undefined;
    if (!p) return;
    switch (f.t) {
      case "wopened":
        if (p.open) return;
        p.open = true;
        for (const w of p.waiting) this.#toMac(m, p, w.data, w.binary);
        p.waiting = [];
        p.waitingBytes = 0;
        return;
      case "werr":
        m.phones.delete(p.id);
        return this.#shut(p, 1011, "The Mac refused");
      case "wclose":
        m.phones.delete(p.id);
        return this.#shut(p, Number.isInteger(f.code) && f.code >= 4000 && f.code <= 4999 ? f.code : 1000, "Closed by the Mac");
      case "wmsg": {
        const data = typeof f.s === "string" ? f.s : typeof f.b === "string" ? Buffer.from(f.b, "base64") : null;
        if (data === null || p.ws.readyState !== p.ws.OPEN) return;
        p.ws.send(data);
        const n = Buffer.byteLength(data);
        p.bytesOut += n;
        this.counters.bytesMacToPhone += n;
        // One socket carries every phone's: a slow one holds the Mac back until it has caught up, or is let go (sweep).
        if (p.ws.bufferedAmount > this.#limits().highWaterBytes && !p.slow) {
          p.slow = { at: this.#now(), bytes: p.ws.bufferedAmount };
          this.#pause(m);
        }
      }
    }
  }

  #toMac(m: Mac, p: Phone, data: Buffer, binary: boolean): void {
    this.counters.bytesPhoneToMac += data.length;
    if (binary) {
      // Written straight into its envelope: an upload's piece is large, and each copy of it counts.
      const head = `{"t":"wmsg","id":"${p.id}","b":"`;
      const n = Math.ceil(data.length / 3) * 4;
      const f = Buffer.allocUnsafe(head.length + n + 2);
      f.write(head, 0, "latin1");
      f.write(data.toString("base64"), head.length, "latin1");
      f.write('"}', head.length + n, "latin1");
      this.#put(m, f);
    } else this.#say(m, { t: "wmsg", id: p.id, s: data.toString("utf8") });
    // All of them wait: each with a piece in hand would be as much again.
    if (m.ws.bufferedAmount > this.#limits().highWaterBytes) for (const x of m.phones.values()) this.#pause(x);
  }

  /** Bytes held for phones and Macs. */
  bufferedBytes(): number {
    let n = 0;
    for (const m of this.#all) {
      n += m.ws.bufferedAmount;
      for (const p of m.phones.values()) n += p.ws.bufferedAmount + p.waitingBytes;
    }
    return n;
  }
  stats(): { macs: number; phones: number } {
    let phones = 0;
    for (const m of this.#macs.values()) phones += m.phones.size;
    return { macs: this.#macs.size, phones };
  }

  /** `others`: what the rest of the relay holds, which counts toward the same budget. */
  sweep(others: number): void {
    const l = this.#limits();
    const now = this.#now();
    const ping = now - this.#lastPing >= this.#pingMs;
    if (ping) this.#lastPing = now;
    for (const m of this.#all) {
      const full = m.ws.bufferedAmount > l.highWaterBytes;
      for (const p of [...m.phones.values()]) {
        if (!p.open && now - p.since >= l.dataSocketTimeoutMs) {
          this.#endPhone(m, p, 1013, "The Mac didn't answer");
          continue;
        }
        if (!full) this.#resume(p);
        if (p.slow) {
          const left = p.ws.bufferedAmount;
          if (left <= l.highWaterBytes) p.slow = null;
          else if (left < p.slow.bytes) p.slow = { at: now, bytes: left };
          else if (now - p.slow.at > l.stallMs) {
            this.counters.stalled++;
            this.#endPhone(m, p, 1013, "Stalled");
            continue;
          }
        }
        if (ping) this.#ping(p);
      }
      if (![...m.phones.values()].some((p) => p.slow)) this.#resume(m);
      if (ping) this.#ping(m);
    }
    this.#shed(others);
  }

  #shed(others: number): void {
    const budget = this.#limits().processBufferBytes;
    let over = others + this.bufferedBytes() - budget;
    if (over <= 0) return;
    const held = (p: Phone) => p.ws.bufferedAmount + p.waitingBytes;
    const all = [...this.#all].flatMap((m) => [...m.phones.values()].map((p) => ({ m, p, bytes: held(p) }))).sort((a, b) => b.bytes - a.bytes);
    for (const x of all) {
      if (over <= 0 || !x.bytes) return;
      over -= x.bytes;
      this.counters.shed++;
      this.#endPhone(x.m, x.p, 1013, "Overloaded");
    }
  }

  closeAll(): void {
    for (const m of this.#all) {
      for (const p of m.phones.values()) p.ws.terminate();
      m.ws.terminate();
    }
  }

  #endPhone(m: Mac, p: Phone, code: number, why: string): void {
    if (m.phones.delete(p.id)) this.#say(m, { t: "wclose", id: p.id, code });
    this.#shut(p, code, why);
  }

  #peer(ws: WebSocket): Peer {
    const now = this.#now();
    return { ws, opened: now, bytesIn: 0, bytesOut: 0, missed: 0, heard: now, moved: { read: 0, sent: 0, waited: false }, paused: false };
  }

  #track(x: Peer, role: "alma-mac" | "alma-phone", route: string, ip: string, gone: () => void): void {
    this.#gate.opened(ip);
    this.#log.log({ ev: "open", role, route });
    x.ws.on("pong", () => ((x.missed = 0), (x.heard = this.#now())));
    x.ws.on("error", () => {}); // ws closes the socket itself
    x.ws.on("close", (code: number) => {
      this.#gate.closed(ip);
      gone();
      this.#log.log({ ev: "close", role, route, code, reason: x.reason, ms: this.#now() - x.opened, bytesIn: x.bytesIn, bytesOut: x.bytesOut });
    });
  }

  #ping(x: Peer): void {
    if (x.ws.readyState !== x.ws.OPEN) return;
    // Its answer isn't read while it is held back, nor asked for while what goes before is still on its way.
    if (x.paused || (x as Partial<Phone>).slow) return void (x.missed = 0);
    // In the middle of a long message no pong gets through, but its bytes do.
    const s = (x.ws as unknown as { _socket?: { bytesRead: number; bytesWritten: number; writableLength: number } })._socket;
    if (s) {
      const sent = s.bytesWritten - s.writableLength;
      if (s.bytesRead > x.moved.read || (x.moved.waited && sent > x.moved.sent)) x.missed = 0;
      x.moved = { read: s.bytesRead, sent, waited: s.writableLength > 0 };
    }
    if (x.missed >= MISSED_PONGS) {
      x.reason ??= "No pong";
      return x.ws.terminate();
    }
    x.missed++;
    x.ws.ping();
  }
  #pause(x: Peer): void {
    if (x.paused || x.ws.readyState !== x.ws.OPEN) return;
    x.paused = true;
    x.ws.pause();
  }
  #resume(x: Peer): void {
    if (!x.paused) return;
    x.paused = false;
    x.ws.resume();
  }

  #say(m: Mac, f: unknown): void {
    this.#put(m, Buffer.from(JSON.stringify(f)));
  }
  #put(m: Mac, f: Buffer): void {
    if (m.ws.readyState !== m.ws.OPEN) return;
    m.bytesOut += f.length;
    m.ws.send(f, { binary: false });
  }

  #shut(x: Peer, code: number, reason: string): void {
    x.reason ??= reason;
    this.#resume(x); // or it never reads the other side's goodbye
    if (x.ws.readyState === x.ws.CLOSED) return;
    x.ws.close(code, reason);
    setTimeout(() => x.ws.readyState !== x.ws.CLOSED && x.ws.terminate(), CLOSE_GRACE_MS).unref();
  }
}

function parse(data: Buffer): any {
  try {
    const v = JSON.parse(data.toString("utf8"));
    return v && typeof v === "object" ? v : undefined;
  } catch {
    return undefined;
  }
}
