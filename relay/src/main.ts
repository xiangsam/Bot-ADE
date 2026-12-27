// Shepherd relay: config, the HTTP(S) listener, credential checks before every
// upgrade, /health /ready /metrics, and the `token` subcommand.
//
// Every check happens before the upgrade, so a refused request never becomes a
// socket and an unknown route never gets state.
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer as createHttp, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { createServer as createHttps } from "node:https";
import type { Duplex } from "node:stream";
import { fileURLToPath } from "node:url";
import { WebSocketServer, type WebSocket } from "ws";
import { ALMA_HASH, almaHash, almaPath, almaProofOk, AlmaBridge, MAC_FRAME, PHONE_FRAME } from "./alma.ts";
import { DEFAULT_LIMITS, type Limits } from "./limits.ts";
import { createLogger, type IpMode, type LogLevel } from "./log.ts";
import { Router } from "./router.ts";
import { RELAY_COMMIT, RELAY_VERSION, RELAY_VERSION_TEXT } from "./version.ts";

export interface RelayConfig {
  listen: { host: string; port: number };
  tls: { cert: string; key: string } | null;
  metrics: { listen: string } | null;
  operatorTokenHashes: string[];
  trustProxy: boolean;
  log: { level: LogLevel; ip: IpMode };
  limits: Limits;
}

export const FEATURES = ["server-auth", "operator-token", "client-admission", "alma"];
const SERVER_ID = /^[A-Za-z0-9_-]{43}$/;
const CONNECTION_ID = /^conn_[0-9a-f]{16}$/;
const ROUTE_SECRET = /^[A-Za-z0-9_-]{43}$/; // 32 bytes, b64url
const HEX_HASH = /^[0-9a-f]{64}$/;
const UPGRADE_TIMEOUT_MS = 10_000;
const PING_MS = 20_000;
const TICK_MS = 100;

/** b64url(SHA-256("ade-route/1" ‖ secret)); the same formula as core's routeId. */
export function routeIdOf(routeSecret: Buffer): string {
  return createHash("sha256").update("ade-route/1").update(routeSecret).digest("base64url");
}

/** The admission hash a daemon pushes in `clients` frames. */
export function tokenHash(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("base64url");
}

export function operatorHash(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

export function loadConfig(path: string, env: Record<string, string | undefined> = process.env): RelayConfig {
  const raw = JSON.parse(readFileSync(path, "utf8"));
  const cfg: RelayConfig = {
    listen: { host: raw.listen?.host ?? "0.0.0.0", port: raw.listen?.port ?? 7440 },
    tls: raw.tls ?? null,
    metrics: raw.metrics === undefined ? { listen: "127.0.0.1:7441" } : raw.metrics,
    operatorTokenHashes: raw.operatorTokenHashes ?? [],
    trustProxy: raw.trustProxy === true,
    log: { level: raw.log?.level ?? "info", ip: raw.log?.ip ?? "prefix" },
    limits: { ...DEFAULT_LIMITS, ...raw.limits },
  };
  if (env.ADE_RELAY_PORT) cfg.listen.port = Number(env.ADE_RELAY_PORT);
  if (env.ADE_RELAY_HOST) cfg.listen.host = env.ADE_RELAY_HOST;
  checkConfig(cfg);
  return cfg;
}

function checkConfig(cfg: RelayConfig): void {
  // An open relay is never a valid deployment.
  if (!cfg.operatorTokenHashes.length) throw new Error("operatorTokenHashes is empty: run `node src/main.ts token` and add the hash");
  for (const h of cfg.operatorTokenHashes) if (!HEX_HASH.test(h)) throw new Error("operatorTokenHashes must be hex SHA-256 values");
  if (!Number.isInteger(cfg.listen.port) || cfg.listen.port < 0 || cfg.listen.port > 65535) throw new Error("listen.port is not a port");
  if (cfg.tls && (!cfg.tls.cert || !cfg.tls.key)) throw new Error("tls needs cert and key");
  if (!["debug", "info", "warn"].includes(cfg.log.level)) throw new Error("log.level is debug, info or warn");
  if (!["none", "prefix", "full"].includes(cfg.log.ip)) throw new Error("log.ip is none, prefix or full");
  for (const [k, v] of Object.entries(cfg.limits)) if (!(typeof v === "number" && v >= 0)) throw new Error(`limits.${k} is not a number`);
}

function hostPort(s: string): { host: string; port: number } {
  const i = s.lastIndexOf(":");
  return { host: s.slice(0, i).replace(/^\[|\]$/g, ""), port: Number(s.slice(i + 1)) };
}

/** Constant-time membership of a token's hash in the operator list. */
function operatorOk(token: string | undefined, hashes: Buffer[]): boolean {
  if (!token) return false;
  const h = createHash("sha256").update(token, "utf8").digest();
  let ok = false;
  for (const x of hashes) ok = timingSafeEqual(h, x) || ok;
  return ok;
}

function routeSecretOk(bearer: string | undefined, serverId: string): boolean {
  if (!bearer || !ROUTE_SECRET.test(bearer)) return false;
  return timingSafeEqual(Buffer.from(routeIdOf(Buffer.from(bearer, "base64url"))), Buffer.from(serverId));
}

function bearer(req: IncomingMessage): string | undefined {
  const m = /^Bearer ([^\s]+)$/i.exec(req.headers.authorization ?? "");
  return m?.[1];
}

const STATUS: Record<number, string> = {
  400: "Bad Request", 401: "Unauthorized", 404: "Not Found", 426: "Upgrade Required", 429: "Too Many Requests", 502: "Bad Gateway", 503: "Service Unavailable",
};

/** How Alma's app is told that its Mac isn't connected here. */
const OFFLINE = "x-alma-tunnel-offline";

function refuse(socket: Duplex, status: number): void {
  if (socket.writable) socket.end(`HTTP/1.1 ${status} ${STATUS[status]}\r\n${status === 502 ? `${OFFLINE}: 1\r\n` : ""}Date: ${new Date().toUTCString()}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
  socket.destroy();
}

function json(res: ServerResponse, status: number, body: unknown, type = "application/json"): void {
  const text = typeof body === "string" ? body : JSON.stringify(body);
  res.writeHead(status, { "Content-Type": type, "Cache-Control": "no-store" }).end(text);
}

export async function startRelay(
  cfg: RelayConfig,
  o: { logSink?: (line: string) => void; now?: () => number; tickMs?: number; pingMs?: number; upgradeTimeoutMs?: number } = {},
): Promise<{ port: number; metricsPort: number | null; close(): Promise<void>; reload(cfg: RelayConfig): void }> {
  checkConfig(cfg);
  let conf = cfg;
  let opHashes = conf.operatorTokenHashes.map((h) => Buffer.from(h, "hex"));
  const now = o.now ?? Date.now;
  const log = createLogger({ sink: o.logSink ?? ((l) => process.stdout.write(l + "\n")), level: conf.log.level, ip: conf.log.ip, now });
  const router = new Router({ limits: () => conf.limits, log, now, pingMs: o.pingMs ?? PING_MS });
  const alma = new AlmaBridge({ limits: () => conf.limits, log, gate: router.gate, now, pingMs: o.pingMs ?? PING_MS });
  const overBudget = () => router.bufferedBytes() + alma.bufferedBytes() > conf.limits.processBufferBytes;
  const upgrades: Record<string, number> = {};
  let listening = false;

  const wss = new WebSocketServer({ noServer: true, maxPayload: conf.limits.maxMessageBytes, perMessageDeflate: false, clientTracking: false });
  const almaMacs = new WebSocketServer({ noServer: true, maxPayload: MAC_FRAME, perMessageDeflate: false, clientTracking: false });
  // So the Mac knows not to send the token in "register", where an alma-relay wants it.
  almaMacs.on("headers", (headers) => headers.push("X-Ade-Relay: 1"));
  const almaPhones = new WebSocketServer({ noServer: true, maxPayload: PHONE_FRAME, perMessageDeflate: false, clientTracking: false });

  const onRequest = (req: IncomingMessage, res: ServerResponse) => {
    const path = (req.url ?? "/").split("?")[0];
    if (req.method !== "GET" && req.method !== "HEAD") return json(res, 405, { ok: false });
    if (path === "/health") return json(res, 200, { ok: true, impl: "ade-relay", version: RELAY_VERSION, ...(RELAY_COMMIT ? { commit: RELAY_COMMIT } : {}), proto: 2, features: FEATURES });
    if (path === "/ready") {
      const ok = listening && !overBudget();
      return json(res, ok ? 200 : 503, { ok });
    }
    if (path === "/ws" || path === "/agent") return json(res, 426, { ok: false });
    const phone = almaPath(path!);
    if (phone?.what === "presence") {
      if (alma.online(almaHash(phone.token))) return void res.writeHead(204, { "Cache-Control": "no-store" }).end();
      res.setHeader(OFFLINE, "1");
      return json(res, 502, { ok: false });
    }
    json(res, 404, { ok: false });
  };

  // Slow or half-sent upgrade requests are dropped. Node only checks these
  // timeouts every connectionsCheckingInterval, so check often.
  const timeout = o.upgradeTimeoutMs ?? UPGRADE_TIMEOUT_MS;
  const httpOpts = { headersTimeout: timeout, requestTimeout: timeout, connectionsCheckingInterval: Math.min(1_000, timeout) };
  const server: Server = conf.tls
    ? createHttps({ ...httpOpts, cert: readFileSync(conf.tls.cert), key: readFileSync(conf.tls.key) }, onRequest)
    : createHttp(httpOpts, onRequest);

  const clientIp = (req: IncomingMessage): string => {
    if (conf.trustProxy) {
      const xff = req.headers["x-forwarded-for"];
      const last = (Array.isArray(xff) ? xff.join(",") : xff ?? "").split(",").pop()?.trim();
      if (last) return last;
    }
    return req.socket.remoteAddress ?? "";
  };

  server.on("upgrade", (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    socket.on("error", () => socket.destroy());
    const ip = clientIp(req);
    const deny = (status: number, reason: string, role?: "control" | "data" | "client" | "alma-mac" | "alma-phone", route?: string) => {
      upgrades[status] = (upgrades[status] ?? 0) + 1;
      log.log({ ev: "deny", role, route, code: status, reason, ip });
      refuse(socket, status);
    };
    // "//" and the like don't parse, and a throw here would end the relay for everyone.
    let url: URL;
    try {
      url = new URL(req.url ?? "/", "http://relay.invalid");
    } catch {
      return deny(400, "bad-request");
    }
    const q = url.searchParams;
    const joined = (server: WebSocketServer, attach: (ws: WebSocket) => void) =>
      server.handleUpgrade(req, socket, head, (ws) => {
        upgrades[101] = (upgrades[101] ?? 0) + 1;
        attach(ws);
      });
    // The Mac Alma's app talks to (alma.ts), which proves that it has the operator token.
    if (url.pathname === "/agent") {
      const hash = q.get("th") ?? "";
      if (!ALMA_HASH.test(hash)) return deny(400, "bad-request", "alma-mac");
      if (router.gate.socketsFull(ip)) return deny(429, "ip-sockets", "alma-mac", hash);
      if (router.gate.blocked(ip, hash)) return deny(429, "auth-blocked", "alma-mac", hash);
      if (overBudget()) return deny(503, "budget", "alma-mac", hash);
      if (!almaProofOk(req.headers["x-ade-relay-proof"] as string | undefined, hash, opHashes, now())) {
        if (!router.gate.takeUpgrade(ip)) return deny(429, "rate", "alma-mac", hash);
        router.gate.failAuth(ip, hash);
        return deny(401, "auth", "alma-mac", hash);
      }
      if (!alma.canHold(hash)) return deny(503, "route-cap", "alma-mac", hash);
      return joined(almaMacs, (ws) => alma.attachMac(hash, ws, ip));
    }
    // Alma's app. The token in its address names its Mac; the two check each other's code themselves.
    const phone = almaPath(url.pathname);
    if (phone?.what === "tunnel") {
      const hash = almaHash(phone.token);
      if (router.gate.socketsFull(ip)) return deny(429, "ip-sockets", "alma-phone", hash);
      if (overBudget()) return deny(503, "budget", "alma-phone", hash);
      if (!alma.online(hash)) return deny(502, "mac-offline", "alma-phone", hash);
      // A bucket of their own: a phone that dials and dials doesn't keep the machines' links on its network out.
      if (!router.gate.takeUpgrade(`phone ${ip}`)) return deny(429, "rate", "alma-phone", hash);
      return joined(almaPhones, (ws) => alma.attachPhone(hash, ws, ip));
    }
    if (url.pathname !== "/ws") return deny(404, "path");
    const roleQ = q.get("role");
    const serverId = q.get("serverId") ?? "";
    const connectionId = q.get("connectionId");
    if ((roleQ !== "server" && roleQ !== "client") || q.get("v") !== "2" || !SERVER_ID.test(serverId)) return deny(400, "bad-request");
    // A client's connectionId is ignored: the relay always picks it.
    if (roleQ === "server" && connectionId !== null && !CONNECTION_ID.test(connectionId)) return deny(400, "bad-request");
    const role = roleQ === "client" ? "client" : connectionId ? "data" : "control";
    if (router.gate.socketsFull(ip)) return deny(429, "ip-sockets", role, serverId);
    if (router.gate.blocked(ip, serverId)) return deny(429, "auth-blocked", role, serverId);
    if (overBudget()) return deny(503, "budget", role, serverId);

    if (role !== "client") {
      const authed = operatorOk(req.headers["x-ade-relay-token"] as string | undefined, opHashes) && routeSecretOk(bearer(req), serverId);
      if (!authed) {
        // Only authenticated daemons skip the upgrade bucket.
        if (!router.gate.takeUpgrade(ip)) return deny(429, "rate", role, serverId);
        router.gate.failAuth(ip, serverId);
        return deny(401, "auth", role, serverId);
      }
      if (role === "control" && !router.canHoldRoute(serverId)) return deny(503, "route-cap", role, serverId);
      if (role === "data" && !router.hasConnection(serverId, connectionId!)) return deny(404, "unknown-connection", role, serverId);
    } else {
      // Neither of these reads a credential, so neither takes an upgrade token
      // or counts an auth failure: a hub redialling a relay that just restarted
      // waits here instead of draining its bucket. Route ids are 256-bit, so a
      // free 404 doesn't help anyone guess one.
      if (!router.hasRoute(serverId)) return deny(404, "unknown-route", role, serverId);
      // Between attach and the daemon's first `clients` frame the admitted set
      // is empty; a 401 now would tell a paired Mac it was revoked.
      if (router.isStarting(serverId)) return deny(503, "route-starting", role, serverId);
      if (!router.gate.takeUpgrade(ip)) return deny(429, "rate", role, serverId);
      const token = bearer(req);
      // Only a token missing from the admitted set counts toward the IP block.
      if (!token || !router.isAdmitted(serverId, tokenHash(token))) {
        router.gate.failAuth(ip, serverId);
        return deny(401, "auth", role, serverId);
      }
    }

    joined(wss, (ws) => {
      if (role === "control") router.attachControl(serverId, ws, ip);
      else if (role === "data") router.attachData(serverId, connectionId!, ws, ip);
      else router.attachClient(serverId, tokenHash(bearer(req)!), ws, ip);
    });
  });

  const metricsText = (): string => {
    const s = router.stats();
    const c = router.counters;
    const lines = [
      "# TYPE ade_relay_upgrades_total counter",
      ...Object.entries(upgrades).map(([k, v]) => `ade_relay_upgrades_total{status="${k}"} ${v}`),
      "# TYPE ade_relay_forwarded_bytes_total counter",
      `ade_relay_forwarded_bytes_total{dir="client_to_server"} ${c.bytesClientToServer}`,
      `ade_relay_forwarded_bytes_total{dir="server_to_client"} ${c.bytesServerToClient}`,
      "# TYPE ade_relay_closed_total counter",
      `ade_relay_closed_total{why="shed"} ${c.shed}`,
      `ade_relay_closed_total{why="stalled"} ${c.stalled}`,
      `ade_relay_closed_total{why="pending_overflow"} ${c.pendingOverflow}`,
      `ade_relay_closed_total{why="data_timeout"} ${c.dataTimeouts}`,
      `ade_relay_closed_total{why="revoked"} ${c.revoked}`,
      `ade_relay_closed_total{why="alma_shed"} ${alma.counters.shed}`,
      `ade_relay_closed_total{why="alma_stalled"} ${alma.counters.stalled}`,
      "# TYPE ade_relay_alma_bytes_total counter",
      `ade_relay_alma_bytes_total{dir="phone_to_mac"} ${alma.counters.bytesPhoneToMac}`,
      `ade_relay_alma_bytes_total{dir="mac_to_phone"} ${alma.counters.bytesMacToPhone}`,
      "# TYPE ade_relay_alma_macs gauge", `ade_relay_alma_macs ${alma.stats().macs}`,
      "# TYPE ade_relay_alma_phones gauge", `ade_relay_alma_phones ${alma.stats().phones}`,
      "# TYPE ade_relay_routes gauge", `ade_relay_routes ${s.routes}`,
      "# TYPE ade_relay_clients gauge", `ade_relay_clients ${s.clients}`,
      "# TYPE ade_relay_sockets gauge", `ade_relay_sockets ${s.sockets}`,
      "# TYPE ade_relay_paused_flows gauge", `ade_relay_paused_flows ${s.paused}`,
      "# TYPE ade_relay_tracked_ips gauge", `ade_relay_tracked_ips ${s.ips}`,
      "# TYPE ade_relay_buffered_bytes gauge", `ade_relay_buffered_bytes ${router.bufferedBytes() + alma.bufferedBytes()}`,
    ];
    return lines.join("\n") + "\n";
  };

  let metrics: Server | null = null;
  if (conf.metrics) {
    metrics = createHttp((req, res) => {
      if ((req.url ?? "").split("?")[0] === "/metrics") return json(res, 200, metricsText(), "text/plain; version=0.0.4");
      json(res, 404, { ok: false });
    });
    const m = hostPort(conf.metrics.listen);
    await new Promise<void>((resolve, reject) => {
      metrics!.once("error", reject).listen(m.port, m.host, () => resolve());
    });
  }

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject).listen(conf.listen.port, conf.listen.host, () => resolve());
  }).catch((e) => {
    metrics?.close();
    throw e;
  });
  listening = true;

  let lastGateSweep = now();
  const tick = setInterval(() => {
    router.sweep();
    alma.sweep(router.bufferedBytes());
    if (now() - lastGateSweep >= 10_000) {
      lastGateSweep = now();
      router.gate.sweep();
    }
  }, o.tickMs ?? TICK_MS);

  const addr = server.address();
  const maddr = metrics?.address();
  return {
    port: typeof addr === "object" && addr ? addr.port : conf.listen.port,
    metricsPort: typeof maddr === "object" && maddr ? maddr.port : null,
    reload(next) {
      checkConfig(next);
      conf = { ...next, listen: conf.listen, metrics: conf.metrics };
      opHashes = conf.operatorTokenHashes.map((h) => Buffer.from(h, "hex"));
      wss.options.maxPayload = conf.limits.maxMessageBytes; // read at each upgrade
      log.configure(conf.log);
      if (conf.tls && "setSecureContext" in server) {
        (server as ReturnType<typeof createHttps>).setSecureContext({ cert: readFileSync(conf.tls.cert), key: readFileSync(conf.tls.key) });
      }
      log.log({ ev: "reload" });
    },
    async close() {
      listening = false;
      clearInterval(tick);
      router.closeAll();
      alma.closeAll();
      server.closeAllConnections();
      await Promise.all([
        new Promise((r) => server.close(r)),
        metrics ? new Promise((r) => { metrics!.closeAllConnections(); metrics!.close(r); }) : null,
      ]);
    },
  };
}

async function cli(argv: string[]): Promise<void> {
  if (argv[0] === "--version") {
    process.stdout.write(`ade-relay ${RELAY_VERSION_TEXT}\n`);
    return;
  }
  if (argv[0] === "token") {
    const token = randomBytes(32).toString("base64url");
    process.stdout.write(JSON.stringify({ token, hash: operatorHash(token) }) + "\n");
    return;
  }
  const i = argv.indexOf("--config");
  if (i < 0 || !argv[i + 1]) {
    process.stderr.write("usage: node src/main.ts --config PATH | node src/main.ts token\n");
    process.exit(2);
  }
  const path = argv[i + 1];
  let cfg: RelayConfig;
  try {
    cfg = loadConfig(path);
  } catch (e) {
    process.stderr.write(`ade-relay: ${(e as Error).message}\n`);
    process.exit(1);
  }
  const relay = await startRelay(cfg);
  process.stdout.write(JSON.stringify({ ev: "listening", port: relay.port, version: RELAY_VERSION_TEXT }) + "\n");
  // SIGHUP reloads operator hashes, limits, logging and the certificate.
  process.on("SIGHUP", () => {
    try {
      relay.reload(loadConfig(path));
    } catch (e) {
      process.stderr.write(`ade-relay: reload failed: ${(e as Error).message}\n`);
    }
  });
  const stop = () => void relay.close().then(() => process.exit(0));
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  cli(process.argv.slice(2)).catch((e) => {
    process.stderr.write(`ade-relay: ${(e as Error).message}\n`);
    process.exit(1);
  });
}
