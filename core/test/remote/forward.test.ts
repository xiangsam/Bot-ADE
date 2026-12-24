import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { once } from "node:events";
import { createServer as http, request } from "node:http";
import { connect, createServer, type AddressInfo, type Server } from "node:net";
import { Forwards, NetConns } from "../../src/remote/forward.ts";
import { memoryFrames, Tunnel } from "../../src/remote/tunnel.ts";
import { FakeMachine, makeHub, record, tick, until } from "./hubkit.ts";

const listen = (s: Server, host = "127.0.0.1") => new Promise<number>((d) => s.listen(0, host, () => d((s.address() as AddressInfo).port)));
function pair() {
  const [a, b] = memoryFrames();
  const hub = new Tunnel(a, { role: "hub" });
  const daemon = new Tunnel(b, { role: "daemon" });
  const net = new NetConns();
  daemon.onRequest((m, p) => net.call(m, p));
  daemon.onNotify((m, p) => void net.call(m, p).catch(() => {}));
  const f = new Forwards(() => (hub.closed ? null : hub));
  return { hub, net, f, end: () => (f.stop(), net.end(), hub.close(1000, "x"), daemon.close(1000, "x")) };
}
const fetchVia = (port: number, path = "/", body?: Buffer) =>
  new Promise<{ status: number; body: Buffer }>((done, fail) => {
    const q = request({ host: "127.0.0.1", port, path, method: body ? "POST" : "GET", agent: false }, (r) => {
      const got: Buffer[] = [];
      r.on("data", (d) => got.push(d)).on("end", () => done({ status: r.statusCode!, body: Buffer.concat(got) })).on("error", fail);
    });
    q.on("error", fail);
    q.end(body);
  });
const sha = (b: Buffer) => createHash("sha1").update(b).digest("hex");

test("a page, a big download, a big upload and many at once come through whole; every connection is let go", async () => {
  const k = pair();
  const big = randomBytes(5 << 20);
  const s = http((q, r) => {
    if (q.url === "/big") return void r.end(big);
    const got: Buffer[] = [];
    q.on("data", (d) => got.push(d)).on("end", () => r.end(q.method === "POST" ? sha(Buffer.concat(got)) : `you asked ${q.url}`));
  });
  const there = await listen(s as any);
  try {
    const here = (await k.f.open(there))!;
    // (Both ends are this machine: the number is taken, so another is used.)
    assert.notEqual(here, there);
    assert.deepEqual(await k.f.map(), { [here]: there });
    assert.equal(await k.f.open(there, true), null);
    assert.equal((await fetchVia(here, "/x")).body.toString(), "you asked /x");
    assert.equal(sha((await fetchVia(here, "/big")).body), sha(big));
    assert.equal((await fetchVia(here, "/", big)).body.toString(), sha(big));
    const all = await Promise.all(Array.from({ length: 40 }, (_, i) => fetchVia(here, `/${i}`)));
    assert.deepEqual(all.map((r) => r.body.toString()), Array.from({ length: 40 }, (_, i) => `you asked /${i}`));
    await until(() => k.net.size === 0, 3_000, "connections let go");
  } finally {
    k.end();
    s.close();
  }
});

test("both ways stay open for a socket; half-closed ends arrive; a cut tunnel ends it", async () => {
  const k = pair();
  // Answers each line, and says bye once the other side has said it's done.
  const s = createServer({ allowHalfOpen: true }, (c) => void c.on("data", (d) => c.write(`<${d}>`)).on("end", () => c.end("bye")).on("error", () => {}));
  const there = await listen(s, "::1").catch(() => listen(s));
  try {
    const here = (await k.f.open(there))!;
    const c = connect({ port: here, host: "127.0.0.1", allowHalfOpen: true });
    let got = "";
    c.on("data", (d) => (got += d));
    c.write("a");
    await until(() => got === "<a>");
    await tick(30);
    c.write("b");
    await until(() => got === "<a><b>");
    c.end();
    await until(() => got === "<a><b>bye");
    const d = connect({ port: here, host: "127.0.0.1" });
    d.on("error", () => {});
    await until(() => k.net.size === 1);
    let closed = false;
    d.on("close", () => (closed = true)).resume();
    k.hub.close(1001, "gone");
    await until(() => closed);
  } finally {
    k.end();
    s.close();
  }
});

test("a slow reader holds the server back instead of filling the tunnel", async () => {
  const k = pair();
  let sent = 0;
  const s = createServer((c) => {
    c.on("error", () => {});
    const go = () => {
      while (sent < 200 << 20) {
        sent += 1 << 16;
        if (!c.write(Buffer.alloc(1 << 16))) return void c.once("drain", go);
      }
    };
    go();
  });
  const there = await listen(s);
  try {
    const here = (await k.f.open(there))!;
    const c = connect({ port: here, host: "127.0.0.1" });
    c.on("error", () => {});
    c.pause();
    await tick(400);
    const at = sent;
    await tick(300);
    assert.equal(sent, at);
    assert.ok(sent < 24 << 20, `${sent}`);
    c.destroy();
  } finally {
    k.end();
    s.close();
  }
});

test("web.open: this Mac's address as it is; a machine's through a port here; what can't be is said", async () => {
  const s = http((_q, r) => r.end("from the box"));
  const there = await listen(s as any);
  const net = new NetConns();
  const hello = (web: boolean) => () => ({ proto: 1, minProto: 1, core: "0.1.0", os: "linux", arch: "x64", host: "box", home: "/h", hcConnected: true, caps: {}, device: "d_0000beef", ...(web ? { web: true } : {}) });
  const nets = Object.fromEntries(["net.open", "net.read", "net.write", "net.close"].map((m) => [m, (p: any) => net.call(m, p)]));
  const box = new FakeMachine({ "tunnel.hello": hello(true), ...nets, "web.ports": () => [{ port: there, project: true }], "web.page": () => ({ port: there, path: "/__shepherd/k/a.html" }) });
  const old = new FakeMachine({ "tunnel.hello": hello(false) });
  const k = makeHub({ recs: [record("box"), record("old")], machines: { box, old } });
  try {
    await until(() => k.hub.machines().filter((m) => m.state === "online").length === 2);
    assert.equal(k.hub.machines().find((m) => m.slug === "box")!.web, true);
    const open = (p: any) => k.hub.request("web.open", p, "app") as Promise<any>;
    assert.deepEqual(await open({ id: "a1", url: `http://0.0.0.0:${there}/x` }), { url: `http://localhost:${there}/x`, listening: true });
    const r = await open({ id: "box:a1", url: `http://localhost:${there}/x?y#z` });
    const here = Number(new URL(r.url).port);
    assert.notEqual(here, there);
    assert.deepEqual(r, { url: `http://localhost:${here}/x?y#z`, listening: true, ports: { [here]: there } });
    // A service's port is never taken here for a machine's.
    assert.notEqual(new URL((await open({ id: "box:a1", url: "http://localhost:11434/" })).url).port, "11434");
    assert.equal((await fetchVia(here)).body.toString(), "from the box");
    assert.equal(new URL((await open({ id: "box:a1", path: "a.html" })).url).pathname, "/__shepherd/k/a.html");
    // This Mac's own page isn't the machine's, though it came through that port.
    const other = http((_q, r) => r.end("x"));
    const held = await listen(other as any);
    const hold = await open({ id: "box:a1", url: `http://localhost:${held}/` });
    const at = Number(new URL(hold.url).port);
    const on = connect({ port: at, host: "127.0.0.1" });
    on.on("error", () => {});
    await once(on, "connect");
    await tick(50);
    assert.deepEqual(await open({ id: "a1", url: `http://localhost:${at}/` }), { url: `http://localhost:${at}/`, listening: false, heldBy: "box" });
    on.destroy();
    other.close();
    await tick(200);
    // (Its page is gone: the port is this Mac's again.)
    assert.deepEqual(await open({ id: "a1", url: `http://localhost:${at}/` }), { url: `http://localhost:${at}/`, listening: false });
    // Nothing there: said, and the port is ready for when there is.
    assert.equal((await open({ id: "box:a1", url: "http://localhost:1/" })).listening, false);
    assert.deepEqual(await open({ id: "box:a1", url: "https://example.com/a" }), { url: "https://example.com/a", listening: true });
    await assert.rejects(open({ id: "old:a1", url: "http://localhost:3000" }), (e: any) => e.kind === "refused" && /Update/.test(e.message));
    await assert.rejects(open({ id: "box:a1", url: "file:///etc/passwd" }), (e: any) => e.kind === "bad_request");
    await assert.rejects(k.hub.request("web.open", { id: "a1", url: "http://localhost:1" }, "cli"), (e: any) => e.kind === "unknown_method");
    await assert.rejects(k.hub.request("net.open", { conn: 1, port: 22 }, "app"), (e: any) => e.kind === "unknown_method");
  } finally {
    net.end();
    await k.done();
    s.close();
  }
});
