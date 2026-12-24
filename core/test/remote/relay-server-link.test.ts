// The daemon's relay link against our own relay (relay/), in-process on 127.0.0.1.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { WebSocket } from "ws";
import { DEFAULT_LIMITS } from "../../../relay/src/limits.ts";
import { operatorHash, startRelay } from "../../../relay/src/main.ts";
import { b64url, routeId, tokenHash } from "../../src/remote/channel.ts";
import { backoffMs, RelayServerLink, type RelayState } from "../../src/remote/relay-server-link.ts";

const OP = "op-token-link-test-0123456789abcdef";
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
async function until(f: () => boolean, ms = 5000) {
  const end = Date.now() + ms;
  while (!f()) {
    if (Date.now() > end) throw new Error("timed out waiting");
    await tick(5);
  }
}

async function relay(port = 0) {
  return startRelay(
    { listen: { host: "127.0.0.1", port }, tls: null, metrics: null, operatorTokenHashes: [operatorHash(OP)], trustProxy: false, log: { level: "warn", ip: "none" }, limits: { ...DEFAULT_LIMITS } },
    { logSink: () => {}, tickMs: 20 },
  );
}

function route() {
  const secret = randomBytes(32);
  return { secret: b64url(secret), id: routeId(secret) };
}

function link(port: number, r: { secret: string; id: string }, o: { token?: string; timing?: object } = {}) {
  const states: RelayState[] = [];
  const data: { id: string; ws: WebSocket }[] = [];
  const logs: string[] = [];
  const l = new RelayServerLink({
    endpoint: `127.0.0.1:${port}`,
    useTls: false,
    serverId: r.id,
    routeSecret: r.secret,
    operatorToken: o.token ?? OP,
    onDataSocket: (id, ws) => data.push({ id, ws }),
    onState: (s) => states.push(s),
    log: (s) => logs.push(s),
    timing: { baseBackoffMs: 20, maxBackoffMs: 100, refusedMs: 60_000, ...o.timing },
  });
  return { l, states, data, logs };
}

/** A hub's client socket: open, or the HTTP status it was refused with. */
function client(port: number, serverId: string, token: string): Promise<{ ws?: WebSocket; status?: number; closed?: Promise<{ code: number; reason: string }> }> {
  return new Promise((res) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?role=client&serverId=${serverId}&v=2`, { headers: { Authorization: `Bearer ${token}` } });
    const closed = new Promise<{ code: number; reason: string }>((r) => ws.on("close", (code, reason) => r({ code, reason: reason.toString() })));
    ws.on("unexpected-response", (_q, r) => {
      res({ status: r.statusCode });
      ws.terminate();
    });
    ws.on("error", () => {});
    ws.on("open", () => res({ ws, closed }));
  });
}

test("backoff: 1 s × attempt, at most 30 s, ±20 %", () => {
  const t = { baseBackoffMs: 1000, maxBackoffMs: 30_000 };
  assert.equal(backoffMs(1, { ...t, random: () => 0.5 }), 1000);
  assert.equal(backoffMs(3, { ...t, random: () => 0 }), 2400);
  assert.equal(backoffMs(3, { ...t, random: () => 1 }), 3600);
  assert.equal(backoffMs(100, { ...t, random: () => 0.5 }), 30_000);
});

test("the link registers the route, opens a data socket per admitted client, and admission and revoke reach the relay", async () => {
  const r = await relay();
  const rt = route();
  const L = link(r.port, rt);
  L.l.start();
  await until(() => L.l.state === "connected");
  // No hashes yet: the client is refused.
  const tok = b64url(randomBytes(32));
  assert.equal((await client(r.port, rt.id, tok)).status, 401);
  L.l.setAdmission([tokenHash(tok)]);
  await tick(50);
  const c = await client(r.port, rt.id, tok);
  assert.ok(c.ws, "admitted");
  await until(() => L.data.length === 1);
  assert.match(L.data[0].id, /^conn_[0-9a-f]{16}$/);
  // Bytes flow both ways through the data socket.
  const back = new Promise<string>((res) => c.ws!.once("message", (d) => res(String(d))));
  L.data[0].ws.on("message", (d) => L.data[0].ws.send(`echo ${d}`));
  c.ws!.send("hi");
  assert.equal(await back, "echo hi");
  // Dropping the hash keeps the live client; revoking it closes it.
  L.l.setAdmission([]);
  await tick(50);
  assert.equal(c.ws!.readyState, WebSocket.OPEN);
  L.l.setAdmission([], [tokenHash(tok)]);
  assert.deepEqual(await c.closed, { code: 1008, reason: "Revoked" });
  // A 4xxx close of the data socket reaches the client as is.
  L.l.setAdmission([tokenHash(tok)]);
  await tick(50);
  const c2 = await client(r.port, rt.id, tok);
  await until(() => L.data.length === 2);
  L.data[1].ws.close(4003, "unauthorized");
  assert.deepEqual(await c2.closed, { code: 4003, reason: "unauthorized" });
  await L.l.stop();
  await r.close();
});

test("a wrong operator token: 401, the link says refused and waits", async () => {
  const r = await relay();
  const L = link(r.port, route(), { token: "wrong-token" });
  L.l.start();
  await until(() => L.states.includes("refused"));
  assert.match(L.l.error!, /refused/);
  await tick(100);
  assert.equal(L.states.filter((s) => s === "refused").length, 1, "no retry before refusedMs");
  await L.l.stop();
  await r.close();
});

test("it sends the operator token and the route secret as headers, and refuses a relay that isn't ours", async () => {
  const seen: Record<string, string | undefined>[] = [];
  let features: string[] = ["server-auth", "operator-token", "client-admission"];
  let proxy502 = false;
  const srv = createServer((req, res) => {
    if (proxy502) return void res.writeHead(502, { "content-type": "text/html" }).end("<html>Bad Gateway</html>");
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ ok: true, features }));
  });
  srv.on("upgrade", (req, sock) => {
    seen.push({ url: req.url, token: req.headers["x-ade-relay-token"] as string, auth: req.headers.authorization });
    sock.on("error", () => {}); // (The link may drop it first.)
    sock.end("HTTP/1.1 503 Service Unavailable\r\nContent-Length: 0\r\n\r\n");
  });
  await new Promise<void>((res) => srv.listen(0, "127.0.0.1", res));
  const port = (srv.address() as { port: number }).port;
  const rt = route();
  const L = link(port, rt);
  L.l.start();
  await until(() => seen.length >= 2);
  assert.equal(seen[0].url, `/ws?role=server&serverId=${rt.id}&v=2`);
  assert.equal(seen[0].token, OP);
  assert.equal(seen[0].auth, `Bearer ${rt.secret}`);
  await L.l.stop();
  // A relay without our features is never dialled.
  features = ["something-else"];
  seen.length = 0;
  const L2 = link(port, rt);
  L2.l.start();
  await until(() => L2.states.includes("refused"));
  assert.equal(L2.l.error, "not a Shepherd relay");
  assert.equal(seen.length, 0);
  await L2.l.stop();
  // A proxy's 502 page while the relay restarts is "unreachable": it backs off, never refuses.
  proxy502 = true;
  const L3 = link(port, rt);
  L3.l.start();
  await until(() => L3.logs.filter((s) => s.includes("unreachable")).length >= 2);
  assert.ok(!L3.states.includes("refused"));
  assert.equal(L3.l.error, "relay unreachable");
  await L3.l.stop();
  srv.close();
});

test("it comes back after the relay restarts, and wake() reconnects at once", async () => {
  const r1 = await relay();
  const port = r1.port;
  const rt = route();
  const L = link(port, rt);
  L.l.start();
  await until(() => L.l.state === "connected");
  await r1.close();
  await until(() => L.l.state === "connecting");
  const r2 = await relay(port);
  await until(() => L.l.state === "connected");
  const before = L.states.length;
  L.l.wake();
  await until(() => L.states.length > before && L.l.state === "connected");
  await L.l.stop();
  await r2.close();
});
