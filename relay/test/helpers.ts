// Test helpers: an in-process relay on 127.0.0.1:0 and small `ws` peers.
import { randomBytes } from "node:crypto";
import WebSocket from "ws";
import { DEFAULT_LIMITS, type Limits } from "../src/limits.ts";
import { operatorHash, routeIdOf, startRelay, tokenHash, type RelayConfig } from "../src/main.ts";

export const OP_TOKEN = "op-token-for-tests-only-0123456789abcdefghij";

export function config(limits: Partial<Limits> = {}, over: Partial<RelayConfig> = {}): RelayConfig {
  return {
    listen: { host: "127.0.0.1", port: 0 },
    tls: null,
    metrics: null,
    operatorTokenHashes: [operatorHash(OP_TOKEN)],
    trustProxy: false,
    log: { level: "info", ip: "prefix" },
    limits: { ...DEFAULT_LIMITS, ...limits },
    ...over,
  };
}

export interface Harness {
  port: number;
  metricsPort: number | null;
  logs: string[];
  clock: { t: number };
  close(): Promise<void>;
  reload(cfg: RelayConfig): void;
}

/** Starts a relay with a fake clock (advance `clock.t`) and a fast tick. */
export async function start(cfg: RelayConfig = config(), o: { pingMs?: number; tickMs?: number } = {}): Promise<Harness> {
  const logs: string[] = [];
  const clock = { t: 1_800_000_000_000 };
  const r = await startRelay(cfg, { logSink: (l) => logs.push(l), now: () => clock.t, tickMs: o.tickMs ?? 10, pingMs: o.pingMs });
  return { ...r, logs, clock };
}

export function newRoute(): { secret: string; id: string } {
  const raw = randomBytes(32);
  return { secret: raw.toString("base64url"), id: routeIdOf(raw) };
}

export function newToken(): { token: string; hash: string } {
  const token = randomBytes(32).toString("base64url");
  return { token, hash: tokenHash(token) };
}

export interface Peer {
  ws: WebSocket;
  msgs: { data: Buffer; binary: boolean }[];
  next(): Promise<{ data: Buffer; binary: boolean }>;
  nextJson(): Promise<any>;
  closed: Promise<{ code: number; reason: string }>;
}

function peer(ws: WebSocket): Peer {
  const msgs: { data: Buffer; binary: boolean }[] = [];
  const waiters: ((m: { data: Buffer; binary: boolean }) => void)[] = [];
  ws.on("message", (data: Buffer, binary: boolean) => {
    const m = { data, binary };
    const w = waiters.shift();
    if (w) w(m);
    else msgs.push(m);
  });
  ws.on("error", () => {});
  const closed = new Promise<{ code: number; reason: string }>((res) => ws.on("close", (code, reason) => res({ code, reason: reason.toString() })));
  const next = () => {
    const m = msgs.shift();
    if (m) return Promise.resolve(m);
    return new Promise<{ data: Buffer; binary: boolean }>((res, rej) => {
      waiters.push(res);
      closed.then((c) => rej(new Error(`closed ${c.code} ${c.reason}`)));
    });
  };
  return { ws, msgs, next, nextJson: async () => JSON.parse((await next()).data.toString()), closed };
}

/** Opens a socket; resolves with the peer, or with the HTTP status of a refusal. */
export function dial(port: number, query: Record<string, string>, headers: Record<string, string> = {}, o: { maxPayload?: number } = {}): Promise<{ peer?: Peer; status?: number }> {
  const qs = new URLSearchParams(query).toString();
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?${qs}`, { headers, perMessageDeflate: false, maxPayload: o.maxPayload });
  const p = peer(ws);
  return new Promise((res, rej) => {
    ws.once("open", () => res({ peer: p }));
    ws.once("unexpected-response", (_req, r) => {
      res({ status: r.statusCode });
      ws.terminate();
    });
    ws.once("error", (e) => rej(e));
  });
}

export async function must(p: Promise<{ peer?: Peer; status?: number }>): Promise<Peer> {
  const r = await p;
  if (!r.peer) throw new Error(`refused with ${r.status}`);
  return r.peer;
}

export const serverHeaders = (secret: string, op = OP_TOKEN) => ({ "X-Ade-Relay-Token": op, Authorization: `Bearer ${secret}` });

/** A daemon's control socket that admits the given hashes. Waits for `sync`. */
export async function control(port: number, route: { secret: string; id: string }, hashes: string[] = []): Promise<{ peer: Peer; sync: any }> {
  const p = await must(dial(port, { role: "server", serverId: route.id, v: "2" }, serverHeaders(route.secret)));
  const sync = await p.nextJson();
  p.ws.send(JSON.stringify({ type: "clients", hashes }));
  // A ping round trip proves the clients frame was applied.
  p.ws.send(JSON.stringify({ type: "ping" }));
  const pong = await p.nextJson();
  if (pong.type !== "pong") throw new Error("expected pong, got " + JSON.stringify(pong));
  return { peer: p, sync };
}

export function client(port: number, routeId: string, token?: string, extra: Record<string, string> = {}) {
  return dial(port, { role: "client", serverId: routeId, v: "2", ...extra }, token ? { Authorization: `Bearer ${token}` } : {});
}

export function data(port: number, route: { secret: string; id: string }, connectionId: string) {
  return dial(port, { role: "server", serverId: route.id, v: "2", connectionId }, serverHeaders(route.secret));
}

/** Pings the control socket and waits for the pong, flushing anything sent before. */
export async function roundTrip(ctl: Peer): Promise<any[]> {
  ctl.ws.send(JSON.stringify({ type: "ping" }));
  const seen: any[] = [];
  for (;;) {
    const m = await ctl.nextJson();
    if (m.type === "pong") return seen;
    seen.push(m);
  }
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function until(cond: () => boolean, ms = 3000): Promise<void> {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error("timed out waiting");
    await sleep(5);
  }
}

export function closeAll(...peers: (Peer | undefined)[]): void {
  for (const p of peers) p?.ws.terminate();
}
