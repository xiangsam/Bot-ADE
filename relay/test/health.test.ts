import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { connect } from "node:net";
import { mkdirSync, readFileSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import { request as httpsRequest } from "node:https";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import WebSocket from "ws";
import { DEFAULT_LIMITS } from "../src/limits.ts";
import { FEATURES, loadConfig, operatorHash, startRelay } from "../src/main.ts";
import { OP_TOKEN, closeAll, config, dial, must, newRoute, serverHeaders, start } from "./helpers.ts";

const RELAY = fileURLToPath(new URL("..", import.meta.url));
const MAIN = join(RELAY, "src", "main.ts");
// Scratch files live under the shared scratch root and are removed afterwards.
const SCRATCH_ROOT = "/private/tmp/ade-hook/relay-relay";
const SCRATCH = join(SCRATCH_ROOT, `${process.pid}-${randomBytes(4).toString("hex")}`);
mkdirSync(SCRATCH, { recursive: true });
after(() => {
  rmSync(SCRATCH, { recursive: true, force: true });
  try { rmdirSync(SCRATCH_ROOT); } catch {} // only when no other run is using it
});

function writeJson(name: string, v: unknown): string {
  const p = join(SCRATCH, name);
  writeFileSync(p, JSON.stringify(v));
  return p;
}

test("/health lists the features; /ready is 200; other paths are refused", async () => {
  const h = await start();
  const base = `http://127.0.0.1:${h.port}`;
  try {
    const res = await fetch(`${base}/health`);
    assert.equal(res.status, 200);
    const { version, commit, ...rest } = await res.json();
    assert.deepEqual(rest, { ok: true, impl: "ade-relay", proto: 2, features: ["server-auth", "operator-token", "client-admission", "alma"] });
    // Which relay this is (version.json when packed, else the checkout's newest vX.Y.Z commit).
    assert.match(version, /^\d+\.\d+\.\d+$/);
    assert.ok(commit === undefined || /^[0-9a-f]{7}(-dirty)?$/.test(commit));
    assert.deepEqual(FEATURES, ["server-auth", "operator-token", "client-admission", "alma"]);
    assert.equal((await fetch(`${base}/ready`)).status, 200);
    assert.equal((await fetch(`${base}/metrics`)).status, 404, "metrics are never on the public listener");
    assert.equal((await fetch(`${base}/ws?role=client`)).status, 426);
    assert.equal((await fetch(`${base}/nope`)).status, 404);
    assert.equal((await fetch(`${base}/health`, { method: "POST" })).status, 405);
    assert.equal(h.metricsPort, null);
  } finally {
    await h.close();
  }
});

test("/metrics is served only on the metrics listener, with no per-route labels", async () => {
  const h = await start(config({}, { metrics: { listen: "127.0.0.1:0" } }));
  const r = newRoute();
  try {
    const ctl = await must(dial(h.port, { role: "server", serverId: r.id, v: "2" }, serverHeaders(r.secret)));
    await ctl.next();
    await dial(h.port, { role: "client", serverId: newRoute().id, v: "2" });
    assert.notEqual(h.metricsPort, h.port);
    const res = await fetch(`http://127.0.0.1:${h.metricsPort}/metrics`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get("content-type") ?? "", /^text\/plain/);
    const text = await res.text();
    assert.match(text, /^ade_relay_routes 1$/m);
    assert.match(text, /^ade_relay_sockets 1$/m);
    assert.match(text, /^ade_relay_upgrades_total\{status="101"\} 1$/m);
    assert.match(text, /^ade_relay_upgrades_total\{status="404"\} 1$/m);
    assert.ok(!text.includes(r.id));
    assert.ok(!/route|serverId|conn_/.test(text.replace(/ade_relay_routes/g, "")));
    assert.equal((await fetch(`http://127.0.0.1:${h.metricsPort}/health`)).status, 404);
    closeAll(ctl);
  } finally {
    await h.close();
  }
});

test("loadConfig fills defaults and takes ADE_RELAY_PORT and ADE_RELAY_HOST", () => {
  const hash = operatorHash("t");
  const p = writeJson("min.json", { operatorTokenHashes: [hash], limits: { routes: 3 } });
  const cfg = loadConfig(p, {});
  assert.deepEqual(cfg.listen, { host: "0.0.0.0", port: 7440 });
  assert.equal(cfg.tls, null);
  assert.deepEqual(cfg.metrics, { listen: "127.0.0.1:7441" });
  assert.equal(cfg.trustProxy, false);
  assert.deepEqual(cfg.log, { level: "info", ip: "prefix" });
  assert.deepEqual(cfg.limits, { ...DEFAULT_LIMITS, routes: 3 });
  const env = loadConfig(p, { ADE_RELAY_PORT: "9000", ADE_RELAY_HOST: "127.0.0.1" });
  assert.deepEqual(env.listen, { host: "127.0.0.1", port: 9000 });
  assert.throws(() => loadConfig(p, { ADE_RELAY_PORT: "nope" }), /port/);
  assert.throws(() => loadConfig(writeJson("empty.json", { operatorTokenHashes: [] }), {}), /empty/);
  assert.throws(() => loadConfig(writeJson("nohash.json", {}), {}), /empty/);
  assert.throws(() => loadConfig(writeJson("lvl.json", { operatorTokenHashes: [hash], log: { level: "loud" } }), {}), /log.level/);
  assert.throws(() => loadConfig(writeJson("lim.json", { operatorTokenHashes: [hash], limits: { routes: "many" } }), {}), /limits.routes/);
  const off = loadConfig(writeJson("off.json", { operatorTokenHashes: [hash], metrics: null }), {});
  assert.equal(off.metrics, null);
});

test("config.example.json carries the default limits and refuses to start as shipped", () => {
  const example = JSON.parse(readFileSync(join(RELAY, "config.example.json"), "utf8"));
  assert.deepEqual(example.limits, DEFAULT_LIMITS);
  assert.deepEqual(example.listen, { host: "0.0.0.0", port: 7440 });
  assert.throws(() => loadConfig(join(RELAY, "config.example.json"), {}), /empty/);
  const filled = writeJson("example.json", { ...example, operatorTokenHashes: [operatorHash("x")] });
  assert.equal(loadConfig(filled, {}).limits.routes, 256);
});

function node(args: string[]) {
  return spawn(process.execPath, ["--no-warnings", MAIN, ...args], { stdio: ["ignore", "pipe", "pipe"] });
}

test("`token` prints a fresh token and its hash", () => {
  const out = spawnSync(process.execPath, ["--no-warnings", MAIN, "token"], { encoding: "utf8", timeout: 20_000 });
  assert.equal(out.status, 0);
  const { token, hash } = JSON.parse(out.stdout);
  assert.match(token, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(Buffer.from(token, "base64url").length, 32);
  assert.equal(hash, createHash("sha256").update(token).digest("hex"));
  const again = JSON.parse(spawnSync(process.execPath, ["--no-warnings", MAIN, "token"], { encoding: "utf8", timeout: 20_000 }).stdout);
  assert.notEqual(again.token, token);
});

test("the CLI refuses an empty operator list and a missing --config", () => {
  const p = writeJson("cli-empty.json", { listen: { host: "127.0.0.1", port: 0 }, metrics: null, operatorTokenHashes: [] });
  const out = spawnSync(process.execPath, ["--no-warnings", MAIN, "--config", p], { encoding: "utf8", timeout: 20_000 });
  assert.equal(out.status, 1);
  assert.match(out.stderr, /operatorTokenHashes is empty/);
  const usage = spawnSync(process.execPath, ["--no-warnings", MAIN], { encoding: "utf8", timeout: 20_000 });
  assert.equal(usage.status, 2);
});

test("the CLI prints the listening line first, reloads on SIGHUP and stops on SIGTERM", async () => {
  const p = writeJson("cli.json", { listen: { host: "127.0.0.1", port: 0 }, metrics: null, operatorTokenHashes: [operatorHash(OP_TOKEN)] });
  const child = node(["--config", p]);
  const lines = createInterface({ input: child.stdout! })[Symbol.asyncIterator]();
  try {
    const first = JSON.parse((await lines.next()).value);
    assert.deepEqual(Object.keys(first), ["ev", "port", "version"]);
    assert.match(first.version, /^\d+\.\d+\.\d+/);
    assert.equal(first.ev, "listening");
    const port = first.port as number;
    assert.equal((await fetch(`http://127.0.0.1:${port}/health`)).status, 200);
    const r = newRoute();
    const q = { role: "server", serverId: r.id, v: "2" };
    closeAll(await must(dial(port, q, serverHeaders(r.secret))));
    // Rotate the operator token, then reload.
    writeFileSync(p, JSON.stringify({ listen: { host: "127.0.0.1", port: 0 }, metrics: null, operatorTokenHashes: [operatorHash("rotated")] }));
    child.kill("SIGHUP");
    for (;;) {
      const l = JSON.parse((await lines.next()).value);
      if (l.ev === "reload") break;
    }
    assert.equal((await dial(port, q, serverHeaders(r.secret))).status, 401);
    closeAll(await must(dial(port, q, serverHeaders(r.secret, "rotated"))));
    const exited = new Promise<number | null>((res) => child.on("exit", (code) => res(code)));
    child.kill("SIGTERM");
    assert.equal(await exited, 0);
  } finally {
    child.kill("SIGKILL");
  }
});

test("with tls the relay serves https and wss", async (t) => {
  const key = join(SCRATCH, "key.pem");
  const cert = join(SCRATCH, "cert.pem");
  const gen = spawnSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", key, "-out", cert, "-days", "1", "-subj", "/CN=relay.example.net"], { timeout: 30_000 });
  if (gen.status !== 0) return t.skip("openssl is not available");
  const relay = await startRelay(config({}, { tls: { cert, key } }), { logSink: () => {} });
  try {
    const status = await new Promise<number>((res, rej) => {
      httpsRequest({ host: "127.0.0.1", port: relay.port, path: "/health", rejectUnauthorized: false }, (r) => { r.resume(); res(r.statusCode!); })
        .on("error", rej).end();
    });
    assert.equal(status, 200);
    const r = newRoute();
    const ws = new WebSocket(`wss://127.0.0.1:${relay.port}/ws?role=server&serverId=${r.id}&v=2`, { headers: serverHeaders(r.secret), rejectUnauthorized: false });
    const sync = await new Promise<string>((res, rej) => { ws.once("message", (d) => res(d.toString())); ws.once("error", rej); });
    assert.deepEqual(JSON.parse(sync), { type: "sync", connectionIds: [] });
    ws.terminate();
    relay.reload(config({}, { tls: { cert, key } })); // SIGHUP's certificate reload path
  } finally {
    await relay.close();
  }
});

test("a half-sent upgrade is dropped after the timeout; an open socket is not", async () => {
  const relay = await startRelay(config(), { logSink: () => {}, upgradeTimeoutMs: 300 });
  try {
    const r = newRoute();
    const ok = await must(dial(relay.port, { role: "server", serverId: r.id, v: "2" }, serverHeaders(r.secret)));
    const sock = connect(relay.port, "127.0.0.1");
    sock.on("error", () => {});
    sock.resume(); // read the 408, or "close" never comes
    sock.write("GET /ws?role=client&serverId=" + r.id + "&v=2 HTTP/1.1\r\nHost: 127.0.0.1\r\nUpgrade: websocket\r\n");
    const t0 = Date.now();
    await new Promise((res) => sock.on("close", res));
    const took = Date.now() - t0;
    assert.ok(took >= 250 && took < 3_000, `closed after ${took} ms`);
    await new Promise((res) => setTimeout(res, 700));
    assert.equal(ok.ws.readyState, ok.ws.OPEN, "upgraded sockets are not subject to the request timeout");
    closeAll(ok);
  } finally {
    await relay.close();
  }
});

test("an upgrade whose path doesn't parse gets a 400; the relay goes on", async () => {
  const h = await start();
  try {
    const answer = await new Promise<string>((res, rej) => {
      const s = connect(h.port, "127.0.0.1", () => s.write("GET // HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n"));
      s.once("data", (d) => (res(String(d)), s.destroy()));
      s.once("error", rej);
    });
    assert.match(answer, /^HTTP\/1\.1 400/);
    assert.equal((await fetch(`http://127.0.0.1:${h.port}/ready`)).status, 200);
  } finally {
    await h.close();
  }
});
