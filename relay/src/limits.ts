// Per-IP gates and the backpressure pump. Everything is in memory: a restart
// forgets rate limits and blocks, which is fine for a relay this size.
import type { WebSocket } from "ws";

export interface Limits {
  routes: number;
  clientsPerRoute: number;
  ipSockets: number;
  ipUpgradesPerMin: number;
  ipUpgradeBurst: number;
  authFailures: number;
  authFailureWindowMs: number;
  maxMessageBytes: number;
  highWaterBytes: number;
  stallMs: number;
  pendingFrames: number;
  pendingBytes: number;
  processBufferBytes: number;
  nudgeMs: number;
  dataSocketTimeoutMs: number;
}

export const DEFAULT_LIMITS: Limits = {
  routes: 256,
  clientsPerRoute: 8,
  ipSockets: 64,
  ipUpgradesPerMin: 30,
  ipUpgradeBurst: 10,
  authFailures: 5,
  authFailureWindowMs: 600_000,
  maxMessageBytes: 1 << 20,
  highWaterBytes: 4 << 20,
  stallMs: 30_000,
  pendingFrames: 16,
  pendingBytes: 256 << 10,
  processBufferBytes: 256 << 20,
  nudgeMs: 10_000,
  dataSocketTimeoutMs: 15_000,
};

interface IpState {
  tokens: number;
  refilled: number;
  failures: number[]; // timestamps inside the window
  blockedUntil: number;
  sockets: number;
}

/** Upgrade token bucket, auth-failure blocks and concurrent sockets, per IP. */
export class IpGate {
  #ips = new Map<string, IpState>();
  #limits: () => Limits;
  #now: () => number;

  constructor(limits: () => Limits, now: () => number) {
    this.#limits = limits;
    this.#now = now;
  }

  #get(ip: string): IpState {
    let s = this.#ips.get(ip);
    if (!s) {
      s = { tokens: this.#limits().ipUpgradeBurst, refilled: this.#now(), failures: [], blockedUntil: 0, sockets: 0 };
      this.#ips.set(ip, s);
    }
    return s;
  }

  #refill(s: IpState): void {
    const l = this.#limits();
    const t = this.#now();
    s.tokens = Math.min(l.ipUpgradeBurst, s.tokens + ((t - s.refilled) * l.ipUpgradesPerMin) / 60_000);
    s.refilled = t;
  }

  /** Takes one upgrade token; false means 429. */
  takeUpgrade(ip: string): boolean {
    const s = this.#get(ip);
    this.#refill(s);
    if (s.tokens < 1) return false;
    s.tokens -= 1;
    return true;
  }

  blocked(ip: string): boolean {
    return (this.#ips.get(ip)?.blockedUntil ?? 0) > this.#now();
  }

  /** Counts a failed credential; the Nth inside the window blocks the IP for a window. */
  failAuth(ip: string): void {
    const l = this.#limits();
    const t = this.#now();
    const s = this.#get(ip);
    s.failures = s.failures.filter((f) => t - f < l.authFailureWindowMs);
    s.failures.push(t);
    if (s.failures.length >= l.authFailures) {
      s.blockedUntil = t + l.authFailureWindowMs;
      s.failures = [];
    }
  }

  socketsFull(ip: string): boolean {
    return (this.#ips.get(ip)?.sockets ?? 0) >= this.#limits().ipSockets;
  }

  opened(ip: string): void {
    this.#get(ip).sockets++;
  }

  closed(ip: string): void {
    const s = this.#ips.get(ip);
    if (s && s.sockets > 0) s.sockets--;
  }

  /** Drops IPs that hold nothing worth remembering, so the map can't grow forever. */
  sweep(): void {
    const l = this.#limits();
    const t = this.#now();
    for (const [ip, s] of this.#ips) {
      this.#refill(s);
      const idle = s.sockets === 0 && s.blockedUntil <= t && s.tokens >= l.ipUpgradeBurst;
      if (idle && s.failures.every((f) => t - f >= l.authFailureWindowMs)) this.#ips.delete(ip);
    }
  }

  get size(): number {
    return this.#ips.size;
  }
}

/**
 * Forwards frames and applies backpressure: when the destination holds more
 * than the high-water mark, the source's TCP socket stops being read until it
 * drains. A source paused longer than stallMs is reported so both get closed.
 */
export class Pump {
  #paused = new Map<WebSocket, { dst: WebSocket; since: number }>();
  #limits: () => Limits;
  #now: () => number;

  constructor(limits: () => Limits, now: () => number) {
    this.#limits = limits;
    this.#now = now;
  }

  send(src: WebSocket, dst: WebSocket, data: Buffer, binary: boolean): void {
    if (dst.readyState !== dst.OPEN) return; // closing: its close cascades to src
    dst.send(data, { binary });
    if (dst.bufferedAmount > this.#limits().highWaterBytes && !this.#paused.has(src)) {
      src.pause();
      this.#paused.set(src, { dst, since: this.#now() });
    }
  }

  isPaused(src: WebSocket): boolean {
    return this.#paused.has(src);
  }

  /** Resumes drained flows; calls onStall for flows paused too long. */
  sweep(onStall: (src: WebSocket, dst: WebSocket) => void): void {
    const l = this.#limits();
    for (const [src, f] of this.#paused) {
      if (src.readyState !== src.OPEN) {
        this.#paused.delete(src);
      } else if (f.dst.readyState !== f.dst.OPEN) {
        // Its destination went (a replaced data socket): don't leave it paused.
        this.#paused.delete(src);
        src.resume();
      } else if (f.dst.bufferedAmount <= l.highWaterBytes) {
        this.#paused.delete(src);
        src.resume();
      } else if (this.#now() - f.since > l.stallMs) {
        this.#paused.delete(src);
        onStall(src, f.dst);
      }
    }
  }

  forget(ws: WebSocket): void {
    this.#paused.delete(ws);
  }

  get size(): number {
    return this.#paused.size;
  }
}
