// Ported from Paseo packages/server/src/server/relay-transport.ts@19a228f (Apache-2.0, (c) Mohamed Boudra). Modified for Shepherd: auth headers, `clients` frames, core `log`, no serverId in logs.
/**
 * The daemon's side of the relay: one control socket per route, and one data socket per hub
 * session the relay tells us about (`sync` / `connected`). The control socket also carries the
 * route's admitted client hashes (`clients`), which the relay checks every client against.
 *
 * Our relay accepts only `ping` and `clients` on control, so nothing else is ever sent there.
 */
import { request as httpGet } from "node:http";
import { request as httpsGet } from "node:https";
import { WebSocket } from "ws";

export type RelayState = "connecting" | "connected" | "displaced" | "refused";

export interface RelayLinkTiming {
  pingMs: number; // JSON ping on control
  staleMs: number; // control without a frame this long is dead
  readyMs: number; // open but no `sync` this long: start again
  dataOpenMs: number; // a data socket that never opens
  baseBackoffMs: number;
  maxBackoffMs: number;
  resetAfterMs: number; // connected this long: backoff starts over
  displacedMs: number; // after 1008 "Replaced": another daemon holds the route
  refusedMs: number; // after 401, or a relay that isn't ours
  random: () => number;
}

export const DEFAULT_TIMING: RelayLinkTiming = {
  pingMs: 10_000,
  staleMs: 30_000,
  readyMs: 8_000,
  dataOpenMs: 15_000,
  baseBackoffMs: 1_000,
  maxBackoffMs: 30_000,
  resetAfterMs: 60_000,
  displacedMs: 5 * 60_000,
  refusedMs: 5 * 60_000,
  random: Math.random,
};

export const REQUIRED_FEATURES = ["server-auth", "operator-token", "client-admission"];
/** What our relay takes in one `clients` frame. */
export const MAX_HASHES = 1024;

export interface RelayServerLinkOptions {
  endpoint: string; // "host:port"
  useTls: boolean;
  serverId: string;
  routeSecret: string; // b64url
  operatorToken: string;
  /** A data socket for hub session `connectionId` is open: run the handshake on it. */
  onDataSocket(connectionId: string, ws: WebSocket): void;
  onState?(state: RelayState, error?: string): void;
  log(s: string): void;
  now?: () => number;
  timing?: Partial<RelayLinkTiming>;
  /** Tests: skip the /health check. */
  skipHealth?: boolean;
}

/** 1 s × attempt, at most 30 s, ±20 %. */
export function backoffMs(attempt: number, t: Pick<RelayLinkTiming, "baseBackoffMs" | "maxBackoffMs" | "random">): number {
  const base = Math.min(t.maxBackoffMs, t.baseBackoffMs * Math.max(1, attempt));
  return Math.round(base * (0.8 + 0.4 * t.random()));
}

export class RelayServerLink {
  #o: RelayServerLinkOptions;
  #t: RelayLinkTiming;
  #now: () => number;
  #stopped = false;
  #checking = false;
  #control: WebSocket | null = null;
  #ready = false;
  #connectedAt = 0;
  #lastRx = 0;
  #attempt = 0;
  #retry: NodeJS.Timeout | null = null;
  #keepalive: NodeJS.Timeout | null = null;
  #readyTimer: NodeJS.Timeout | null = null;
  #data = new Map<string, WebSocket>();
  #hashes: string[] = [];
  #sent = "";
  #state: RelayState = "connecting";
  #error: string | undefined;

  constructor(o: RelayServerLinkOptions) {
    this.#o = o;
    this.#t = { ...DEFAULT_TIMING, ...o.timing };
    this.#now = o.now ?? Date.now;
  }

  get state(): RelayState {
    return this.#state;
  }
  get error(): string | undefined {
    return this.#error;
  }
  /** Hub sessions with a data socket. */
  get dataSockets(): number {
    return this.#data.size;
  }

  start(): void {
    this.#connect();
  }

  /** The route's admitted client hashes; `revoke` also closes the live clients admitted by them. */
  setAdmission(hashes: string[], revoke: string[] = []): void {
    const uniq = [...new Set(hashes)];
    if (uniq.length > MAX_HASHES) this.#o.log(`relay: ${uniq.length} admission hashes, sending the newest ${MAX_HASHES}`);
    this.#hashes = uniq.slice(-MAX_HASHES);
    this.#sendClients([...new Set(revoke)].slice(0, MAX_HASHES));
  }

  /** After a sleep: drop every socket (4000 "wake") and connect again at once. */
  wake(): void {
    if (this.#stopped) return;
    for (const ws of this.#data.values()) close(ws, 4000, "wake");
    this.#data.clear();
    const c = this.#control;
    this.#control = null;
    this.#ready = false;
    this.#clearTimers();
    if (c) close(c, 4000, "wake");
    this.#attempt = 0;
    this.#connect();
  }

  async stop(): Promise<void> {
    this.#stopped = true;
    this.#clearTimers();
    const all = [...this.#data.values(), ...(this.#control ? [this.#control] : [])];
    this.#data.clear();
    this.#control = null;
    await Promise.all(
      all.map(
        (ws) =>
          new Promise<void>((res) => {
            if (ws.readyState === WebSocket.CLOSED) return res();
            const t = setTimeout(() => {
              ws.terminate();
              res();
            }, 1_000);
            ws.once("close", () => {
              clearTimeout(t);
              res();
            });
            close(ws, 1001, "Going away");
          }),
      ),
    );
  }

  // ---- control ------------------------------------------------------------

  #url(connectionId?: string): string {
    const q = new URLSearchParams({ role: "server", serverId: this.#o.serverId, v: "2" });
    if (connectionId) q.set("connectionId", connectionId);
    return `${this.#o.useTls ? "wss" : "ws"}://${this.#o.endpoint}/ws?${q}`;
  }

  #socket(connectionId?: string): WebSocket {
    return new WebSocket(this.#url(connectionId), {
      headers: { "X-Ade-Relay-Token": this.#o.operatorToken, Authorization: `Bearer ${this.#o.routeSecret}` },
      perMessageDeflate: false,
      handshakeTimeout: 10_000,
      maxPayload: 2 << 20,
    });
  }

  #setState(s: RelayState, error?: string): void {
    if (s === this.#state && error === this.#error) return;
    this.#state = s;
    this.#error = error;
    this.#o.onState?.(s, error);
  }

  async #connect(): Promise<void> {
    if (this.#stopped || this.#control || this.#checking) return;
    if (this.#state !== "connecting") this.#setState("connecting");
    if (!this.#o.skipHealth) {
      this.#checking = true;
      const h = await health(this.#o.endpoint, this.#o.useTls).catch((e: Error) => ({ error: e.message }) as const);
      this.#checking = false;
      if (this.#stopped || this.#control) return;
      if ("error" in h) {
        this.#o.log(`relay: unreachable (${h.error})`);
        return this.#schedule(backoffMs(++this.#attempt, this.#t), "connecting", "relay unreachable");
      }
      if (!REQUIRED_FEATURES.every((f) => h.features.includes(f))) {
        this.#o.log("relay: not a Shepherd relay");
        return this.#schedule(this.#t.refusedMs, "refused", "not a Shepherd relay");
      }
    }
    const ws = this.#socket();
    this.#control = ws;
    this.#ready = false;
    let status = 0;
    ws.on("unexpected-response", (_req, res) => {
      status = res.statusCode ?? 0;
      res.resume();
      ws.terminate();
    });
    ws.on("error", () => {}); // the close that follows says what happened
    ws.on("open", () => {
      if (this.#control !== ws) return;
      this.#lastRx = this.#now();
      this.#readyTimer = setTimeout(() => {
        if (this.#control === ws && !this.#ready) ws.terminate();
      }, this.#t.readyMs);
      this.#keepalive = setInterval(() => {
        if (this.#control !== ws || ws.readyState !== WebSocket.OPEN) return;
        if (this.#now() - this.#lastRx > this.#t.staleMs) {
          this.#o.log("relay: control socket stale, reconnecting");
          return ws.terminate();
        }
        ws.send(JSON.stringify({ type: "ping" }));
      }, this.#t.pingMs);
    });
    ws.on("message", (data, binary) => {
      if (this.#control !== ws) return;
      this.#lastRx = this.#now();
      if (binary) return;
      const msg = parse(data);
      if (!msg) return;
      if (msg.type === "sync") {
        this.#markReady();
        this.#sent = "";
        this.#sendClients([]);
        const live = new Set(msg.connectionIds);
        // Data sockets for sessions the relay no longer has are dead.
        for (const [id, d] of this.#data) if (!live.has(id)) close(d, 1000, "Gone");
        for (const id of live) this.#ensureData(id);
      } else if (msg.type === "connected") {
        this.#ensureData(msg.connectionId);
      } else if (msg.type === "disconnected") {
        const d = this.#data.get(msg.connectionId);
        this.#data.delete(msg.connectionId);
        if (d) close(d, 1000, "Client disconnected");
      }
    });
    ws.on("close", (code, reason) => {
      if (this.#control !== ws) return;
      this.#control = null;
      this.#ready = false;
      this.#clearTimers();
      if (this.#stopped) return;
      if (this.#connectedAt && this.#now() - this.#connectedAt >= this.#t.resetAfterMs) this.#attempt = 0;
      this.#connectedAt = 0;
      const why = reason.toString();
      if (code === 1008 && why === "Replaced") {
        this.#o.log("relay: another daemon took this route; waiting 5 min");
        return this.#schedule(this.#t.displacedMs, "displaced", "another daemon is using this machine's route");
      }
      if (status === 401) {
        this.#o.log("relay: refused (401), check the relay token");
        return this.#schedule(this.#t.refusedMs, "refused", "the relay refused this machine's token");
      }
      this.#o.log(`relay: control closed ${status ? `(${status})` : code}`);
      this.#schedule(backoffMs(++this.#attempt, this.#t), "connecting", status ? `relay answered ${status}` : undefined);
    });
  }

  #markReady(): void {
    if (this.#ready) return;
    this.#ready = true;
    this.#connectedAt = this.#now();
    if (this.#readyTimer) clearTimeout(this.#readyTimer);
    this.#readyTimer = null;
    this.#o.log("relay: connected");
    this.#setState("connected");
  }

  #schedule(ms: number, state: RelayState, error?: string): void {
    this.#setState(state, error);
    if (this.#stopped || this.#retry) return;
    this.#retry = setTimeout(() => {
      this.#retry = null;
      this.#connect();
    }, ms);
  }

  #sendClients(revoke: string[]): void {
    const ws = this.#control;
    if (!ws || !this.#ready || ws.readyState !== WebSocket.OPEN) return;
    const key = JSON.stringify(this.#hashes);
    if (key === this.#sent && !revoke.length) return;
    this.#sent = key;
    ws.send(JSON.stringify({ type: "clients", hashes: this.#hashes, revoke }));
  }

  #clearTimers(): void {
    if (this.#keepalive) clearInterval(this.#keepalive);
    if (this.#readyTimer) clearTimeout(this.#readyTimer);
    if (this.#retry) clearTimeout(this.#retry);
    this.#keepalive = this.#readyTimer = this.#retry = null;
  }

  // ---- data ---------------------------------------------------------------

  #ensureData(connectionId: string): void {
    if (this.#stopped || this.#data.has(connectionId) || !/^conn_[0-9a-f]{16}$/.test(connectionId)) return;
    const ws = this.#socket(connectionId);
    this.#data.set(connectionId, ws);
    const timer = setTimeout(() => {
      if (ws.readyState !== WebSocket.OPEN) ws.terminate();
    }, this.#t.dataOpenMs);
    ws.on("unexpected-response", (_req, res) => {
      res.resume();
      ws.terminate();
    });
    ws.on("error", () => {});
    ws.on("open", () => {
      clearTimeout(timer);
      if (this.#data.get(connectionId) !== ws) return close(ws, 1000, "Gone");
      this.#o.onDataSocket(connectionId, ws);
    });
    ws.on("close", () => {
      clearTimeout(timer);
      if (this.#data.get(connectionId) === ws) this.#data.delete(connectionId);
    });
  }
}

function close(ws: WebSocket, code: number, reason: string): void {
  try {
    if (ws.readyState === WebSocket.CONNECTING) ws.terminate();
    else if (ws.readyState === WebSocket.OPEN) ws.close(code, reason);
  } catch {
    ws.terminate();
  }
}

type ControlMessage = { type: "sync"; connectionIds: string[] } | { type: "connected" | "disconnected"; connectionId: string } | { type: "pong" };

function parse(data: unknown): ControlMessage | null {
  try {
    const m = JSON.parse(String(data));
    if (m?.type === "sync" && Array.isArray(m.connectionIds)) return { type: "sync", connectionIds: m.connectionIds.filter((x: unknown) => typeof x === "string") };
    if ((m?.type === "connected" || m?.type === "disconnected") && typeof m.connectionId === "string") return { type: m.type, connectionId: m.connectionId };
    if (m?.type === "pong") return { type: "pong" };
  } catch {}
  return null;
}

/** GET /health: the relay's features, or why it couldn't be asked. A non-2xx
 *  or a body that isn't JSON (a proxy's 502 page while the relay restarts) is
 *  "unreachable", not "not ours": only real JSON without our features refuses. */
export function health(endpoint: string, useTls: boolean, timeoutMs = 5_000): Promise<{ features: string[] }> {
  return new Promise((resolve, reject) => {
    const get = useTls ? httpsGet : httpGet;
    const req = get(`${useTls ? "https" : "http"}://${endpoint}/health`, { method: "GET", timeout: timeoutMs }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (c) => {
        if (body.length < 4096) body += c;
      });
      res.on("end", () => {
        const status = res.statusCode ?? 0;
        if (status < 200 || status >= 300) return reject(new Error(`HTTP ${status}`));
        try {
          const j = JSON.parse(body);
          resolve({ features: Array.isArray(j?.features) ? j.features.filter((f: unknown) => typeof f === "string") : [] });
        } catch {
          reject(new Error("not JSON"));
        }
      });
    });
    req.on("timeout", () => req.destroy(new Error("timed out")));
    req.on("error", reject);
    req.end();
  });
}
