// Ported from Paseo packages/relay/src/cloudflare-adapter.ts@19a228f (Apache-2.0, (c) Mohamed Boudra). Modified for Shepherd: in-memory Map instead of Durable Objects; admission sets, limits, generated client ids.
//
// Routes: one control socket per serverId, one client socket per connection,
// and one daemon data socket per connection. A route exists only while its
// control socket is open, so unknown routes never hold state or queues.
import { randomBytes } from "node:crypto";
import type { WebSocket } from "ws";
import type { Logger } from "./log.ts";
import { IpGate, Pump, type Limits } from "./limits.ts";

const HASH = /^[A-Za-z0-9_-]{43}$/;
const MAX_HASHES = 1024;
const MAX_CONTROL_FRAME = 64 << 10;
/** How long a socket we closed gets to finish the close handshake. */
const CLOSE_GRACE_MS = 2_000;
const MISSED_PONGS = 2;

type Role = "control" | "data" | "client";

interface Sock {
  role: Role;
  route: string;
  ip: string;
  opened: number;
  bytesIn: number;
  bytesOut: number;
  missed: number;
  reason?: string; // set when we close it, so the log line can say why
}

interface Client {
  id: string;
  ws: WebSocket;
  hash: string;
  data: WebSocket | null;
  pending: { data: Buffer; binary: boolean }[];
  pendingBytes: number;
  since: number;
  nudged: boolean;
}

interface Route {
  id: string;
  control: WebSocket;
  admitted: Set<string>;
  /** The current control socket has sent its first `clients` frame. */
  synced: boolean;
  clients: Map<string, Client>;
  byToken: Map<string, Client>;
}

export interface Counters {
  bytesClientToServer: number;
  bytesServerToClient: number;
  shed: number;
  stalled: number;
  pendingOverflow: number;
  dataTimeouts: number;
  revoked: number;
}

export class Router {
  readonly gate: IpGate;
  readonly counters: Counters = {
    bytesClientToServer: 0, bytesServerToClient: 0, shed: 0, stalled: 0, pendingOverflow: 0, dataTimeouts: 0, revoked: 0,
  };
  #routes = new Map<string, Route>();
  #socks = new Map<WebSocket, Sock>();
  #pump: Pump;
  #limits: () => Limits;
  #log: Logger;
  #now: () => number;
  #pingMs: number;
  #lastPing: number;

  constructor(o: { limits: () => Limits; log: Logger; now: () => number; pingMs: number }) {
    this.#limits = o.limits;
    this.#log = o.log;
    this.#now = o.now;
    this.#pingMs = o.pingMs;
    this.#lastPing = o.now();
    this.gate = new IpGate(o.limits, o.now);
    this.#pump = new Pump(o.limits, o.now);
  }

  hasRoute(serverId: string): boolean {
    return this.#routes.has(serverId);
  }

  /** A new route fits under the cap, or the route already exists (a replacement). */
  canHoldRoute(serverId: string): boolean {
    return this.#routes.has(serverId) || this.#routes.size < this.#limits().routes;
  }

  hasConnection(serverId: string, connectionId: string): boolean {
    return this.#routes.get(serverId)?.clients.has(connectionId) ?? false;
  }

  /**
   * The route's control socket hasn't sent `clients` since it attached, so the
   * admitted set may be empty or stale: a client refused now isn't a bad token.
   */
  isStarting(serverId: string): boolean {
    const r = this.#routes.get(serverId);
    return r !== undefined && !r.synced;
  }

  isAdmitted(serverId: string, tokenHash: string): boolean {
    return this.#routes.get(serverId)?.admitted.has(tokenHash) ?? false;
  }

  attachControl(serverId: string, ws: WebSocket, ip: string): void {
    this.#track(ws, "control", serverId, ip);
    let r = this.#routes.get(serverId);
    if (r) {
      // The clients stay: the new control socket learns them from `sync`.
      const old = r.control;
      r.control = ws;
      r.synced = false;
      this.#shut(old, 1008, "Replaced");
    } else {
      r = { id: serverId, control: ws, admitted: new Set(), synced: false, clients: new Map(), byToken: new Map() };
      this.#routes.set(serverId, r);
    }
    const route = r;
    ws.on("message", (data: Buffer, binary: boolean) => this.#onControl(route, ws, data, binary));
    ws.on("close", () => {
      if (route.control === ws && this.#routes.get(serverId) === route) this.#dropRoute(route);
    });
    this.#sendJson(ws, { type: "sync", connectionIds: [...r.clients.keys()] });
  }

  attachClient(serverId: string, tokenHash: string, ws: WebSocket, ip: string): void {
    this.#track(ws, "client", serverId, ip);
    const r = this.#routes.get(serverId);
    if (!r) return this.#shut(ws, 1012, "Server disconnected");
    // One live client per admission token: a laptop that slept doesn't hold a slot.
    const old = r.byToken.get(tokenHash);
    if (old) {
      this.#shut(old.ws, 1008, "Replaced");
      this.#dropClient(r, old);
    }
    if (r.clients.size >= this.#limits().clientsPerRoute) return this.#shut(ws, 1013, "Too many clients");
    // The relay picks the id; whatever the client sent is ignored.
    const c: Client = {
      id: "conn_" + randomBytes(8).toString("hex"),
      ws, hash: tokenHash, data: null, pending: [], pendingBytes: 0, since: this.#now(), nudged: false,
    };
    r.clients.set(c.id, c);
    r.byToken.set(tokenHash, c);
    ws.on("message", (data: Buffer, binary: boolean) => {
      if (r.clients.get(c.id) !== c) return;
      this.#count(ws, c.data, data.length, "c2s");
      if (c.data) return this.#pump.send(ws, c.data, data, binary);
      const l = this.#limits();
      c.pending.push({ data, binary });
      c.pendingBytes += data.length;
      if (c.pending.length > l.pendingFrames || c.pendingBytes > l.pendingBytes) {
        this.counters.pendingOverflow++;
        this.#shut(ws, 1013, "Pending overflow");
        this.#dropClient(r, c);
      }
    });
    ws.on("close", () => {
      if (r.clients.get(c.id) === c) this.#dropClient(r, c);
    });
    this.#sendJson(r.control, { type: "connected", connectionId: c.id });
  }

  attachData(serverId: string, connectionId: string, ws: WebSocket, ip: string): void {
    this.#track(ws, "data", serverId, ip);
    const r = this.#routes.get(serverId);
    const c = r?.clients.get(connectionId);
    if (!r || !c) return this.#shut(ws, 1001, "Gone");
    if (c.data) this.#shut(c.data, 1008, "Replaced");
    c.data = ws;
    for (const f of c.pending) this.#pump.send(c.ws, ws, f.data, f.binary);
    c.pending = [];
    c.pendingBytes = 0;
    ws.on("message", (data: Buffer, binary: boolean) => {
      if (c.data !== ws || r.clients.get(c.id) !== c) return;
      this.#count(ws, c.ws, data.length, "s2c");
      this.#pump.send(ws, c.ws, data, binary);
    });
    ws.on("close", (code: number, reason: Buffer) => {
      if (c.data !== ws) return;
      c.data = null;
      if (r.clients.get(c.id) !== c) return;
      r.clients.delete(c.id);
      if (r.byToken.get(c.hash) === c) r.byToken.delete(c.hash);
      // Tunnel codes (4003 unauthorized and friends) reach the hub unchanged.
      // The daemon's reason text is passed on but never logged.
      if (code >= 4000 && code <= 4999) this.#shut(c.ws, code, reason.toString(), "Tunnel close");
      else this.#shut(c.ws, 1012, "Server disconnected");
    });
  }

  /** Bytes the process holds for peers: socket buffers plus pending queues. */
  bufferedBytes(): number {
    let n = 0;
    for (const ws of this.#socks.keys()) n += ws.bufferedAmount;
    for (const r of this.#routes.values()) for (const c of r.clients.values()) n += c.pendingBytes;
    return n;
  }

  overBudget(): boolean {
    return this.bufferedBytes() > this.#limits().processBufferBytes;
  }

  stats(): { routes: number; clients: number; sockets: number; paused: number; ips: number } {
    let clients = 0;
    for (const r of this.#routes.values()) clients += r.clients.size;
    return { routes: this.#routes.size, clients, sockets: this.#socks.size, paused: this.#pump.size, ips: this.gate.size };
  }

  /** Timers driven by one tick: nudges, data-socket timeouts, stalls, pings and the buffer budget. */
  sweep(): void {
    const l = this.#limits();
    const now = this.#now();
    for (const r of this.#routes.values()) {
      for (const c of [...r.clients.values()]) {
        if (c.data) continue;
        const age = now - c.since;
        if (age >= l.dataSocketTimeoutMs) {
          this.counters.dataTimeouts++;
          this.#shut(c.ws, 1013, "No server");
          this.#dropClient(r, c);
        } else if (age >= l.nudgeMs && !c.nudged) {
          c.nudged = true;
          this.#sendJson(r.control, { type: "connected", connectionId: c.id });
        }
      }
    }
    this.#pump.sweep((src, dst) => {
      this.counters.stalled++;
      this.#shut(src, 1013, "Stalled");
      this.#shut(dst, 1013, "Stalled");
    });
    if (now - this.#lastPing >= this.#pingMs) {
      this.#lastPing = now;
      for (const [ws, s] of this.#socks) {
        if (ws.readyState !== ws.OPEN) continue;
        if (s.missed >= MISSED_PONGS) {
          s.reason = "No pong";
          ws.terminate();
          continue;
        }
        s.missed++;
        ws.ping();
      }
    }
    this.#shed(l.processBufferBytes);
  }

  closeAll(): void {
    for (const ws of this.#socks.keys()) ws.terminate();
    this.#routes.clear();
  }

  // Sheds the largest holders until the process is back under its budget.
  #shed(budget: number): void {
    let total = this.bufferedBytes();
    if (total <= budget) return;
    const pendingOf = new Map<WebSocket, number>();
    for (const r of this.#routes.values()) for (const c of r.clients.values()) pendingOf.set(c.ws, c.pendingBytes);
    const holders = [...this.#socks]
      .filter(([ws, s]) => ws.readyState === ws.OPEN && !s.reason)
      .map(([ws, s]) => ({ ws, s, bytes: ws.bufferedAmount + (pendingOf.get(ws) ?? 0) }))
      .sort((a, b) => b.bytes - a.bytes);
    for (const h of holders) {
      if (total <= budget || h.bytes === 0) break;
      total -= h.bytes;
      this.counters.shed++;
      this.#log.log({ ev: "shed", role: h.s.role, route: h.s.route, code: 1013 });
      this.#shut(h.ws, 1013, "Overloaded");
      if (h.s.role === "client") {
        const r = this.#routes.get(h.s.route);
        const c = r && [...r.clients.values()].find((x) => x.ws === h.ws);
        if (r && c) this.#dropClient(r, c);
      }
    }
  }

  #onControl(r: Route, ws: WebSocket, data: Buffer, binary: boolean): void {
    if (r.control !== ws) return;
    const msg = !binary && data.length <= MAX_CONTROL_FRAME ? parse(data) : undefined;
    if (msg?.type === "ping") return this.#sendJson(ws, { type: "pong" });
    if (msg?.type === "clients") {
      const hashes = hashList(msg.hashes);
      const revoke = msg.revoke === undefined ? [] : hashList(msg.revoke);
      if (hashes && revoke) {
        // `hashes` replaces the set; only `revoke` ends live sessions.
        r.admitted = new Set(hashes);
        r.synced = true;
        for (const h of revoke) {
          const c = r.byToken.get(h);
          if (!c) continue;
          this.counters.revoked++;
          this.#shut(c.ws, 1008, "Revoked");
          this.#dropClient(r, c);
        }
        return;
      }
    }
    this.#shut(ws, 1008, "Bad control frame");
  }

  #dropClient(r: Route, c: Client): void {
    r.clients.delete(c.id);
    if (r.byToken.get(c.hash) === c) r.byToken.delete(c.hash);
    c.pending = [];
    c.pendingBytes = 0;
    if (c.data) {
      const d = c.data;
      c.data = null;
      this.#shut(d, 1000, "Client disconnected");
    }
    if (this.#routes.get(r.id) === r) this.#sendJson(r.control, { type: "disconnected", connectionId: c.id });
  }

  #dropRoute(r: Route): void {
    this.#routes.delete(r.id);
    for (const c of r.clients.values()) {
      this.#shut(c.ws, 1012, "Server disconnected");
      if (c.data) this.#shut(c.data, 1001, "Server disconnected");
      c.data = null;
    }
    r.clients.clear();
    r.byToken.clear();
    r.admitted.clear();
  }

  #track(ws: WebSocket, role: Role, route: string, ip: string): void {
    const s: Sock = { role, route, ip, opened: this.#now(), bytesIn: 0, bytesOut: 0, missed: 0 };
    this.#socks.set(ws, s);
    this.gate.opened(ip);
    this.#log.log({ ev: "open", role, route });
    ws.on("pong", () => { s.missed = 0; });
    ws.on("error", () => {}); // ws closes the socket itself (1009 on oversize frames)
    ws.on("close", (code: number) => {
      this.#socks.delete(ws);
      this.#pump.forget(ws);
      this.gate.closed(ip);
      this.#log.log({
        ev: "close", role, route, code, reason: s.reason, ms: this.#now() - s.opened, bytesIn: s.bytesIn, bytesOut: s.bytesOut,
      });
    });
  }

  #count(src: WebSocket, dst: WebSocket | null, n: number, dir: "c2s" | "s2c"): void {
    const a = this.#socks.get(src);
    if (a) a.bytesIn += n;
    const b = dst && this.#socks.get(dst);
    if (b) b.bytesOut += n;
    if (dir === "c2s") this.counters.bytesClientToServer += n;
    else this.counters.bytesServerToClient += n;
  }

  #shut(ws: WebSocket, code: number, reason: string, logReason = reason): void {
    const s = this.#socks.get(ws);
    if (s && !s.reason) s.reason = logReason;
    this.#pump.forget(ws);
    if (ws.readyState === ws.CLOSED) return;
    try {
      ws.close(code, reason);
    } catch {
      ws.terminate();
      return;
    }
    // A peer that stopped reading never answers the close; don't keep its buffer.
    setTimeout(() => { if (ws.readyState !== ws.CLOSED) ws.terminate(); }, CLOSE_GRACE_MS).unref();
  }

  #sendJson(ws: WebSocket, msg: unknown): void {
    if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
  }
}

function parse(data: Buffer): { type?: unknown; hashes?: unknown; revoke?: unknown } | undefined {
  try {
    const v = JSON.parse(data.toString("utf8"));
    return v && typeof v === "object" && !Array.isArray(v) ? v : undefined;
  } catch {
    return undefined;
  }
}

function hashList(v: unknown): string[] | undefined {
  if (!Array.isArray(v) || v.length > MAX_HASHES) return undefined;
  return v.every((h) => typeof h === "string" && HASH.test(h)) ? v : undefined;
}
