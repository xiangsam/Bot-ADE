// The E2EE channel over memorySockets and over a real ws pair on 127.0.0.1 (§3).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { WebSocketServer, WebSocket } from "ws";
import { Handshake } from "../../src/remote/noise/handshake.ts";
import {
  b64url, ChannelError, CLOSE, fingerprint, fromB64url, generateKeypair, initiate, MAX_FRAME_BYTES, MAX_WS_MESSAGE_BYTES, memorySockets,
  PROLOGUE_PREFIX, respond, routeId, tokenHash, wsSocket, type Channel, type ClientAuth, type WireSocket,
} from "../../src/remote/channel.ts";

const ROUTE = routeId(new Uint8Array(32).fill(3));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Records every frame and the close of a channel. */
function watch(ch: Channel) {
  const frames: string[] = [];
  const closed = new Promise<[number, string]>((r) => ch.onClose((c, why) => r([c, why])));
  ch.onFrame((t) => frames.push(t));
  return { frames, closed };
}

async function until(f: () => boolean, ms = 2000) {
  const end = Date.now() + ms;
  while (!f()) {
    if (Date.now() > end) throw new Error("timed out waiting");
    await sleep(2);
  }
}

/** A hub and a daemon over one memory socket pair. */
async function connect(o: {
  authorize?: (rs: Uint8Array, a: ClientAuth) => Promise<string | null>;
  auth?: ClientAuth; route?: string; daemonRoute?: string; pinned?: Uint8Array; sockets?: [WireSocket, WireSocket]; timeoutMs?: number;
} = {}) {
  const daemonKey = generateKeypair();
  const hubKey = generateKeypair();
  const [hs, ds] = o.sockets ?? memorySockets();
  const seen: { rs?: Uint8Array; auth?: ClientAuth } = {};
  const daemon = respond(ds, {
    route: o.daemonRoute ?? o.route ?? ROUTE, local: daemonKey, timeoutMs: o.timeoutMs,
    authorize: o.authorize ?? (async (rs, auth) => {
      seen.rs = rs;
      seen.auth = auth;
      return "d_0001";
    }),
  });
  const hub = initiate(hs, { route: o.route ?? ROUTE, local: hubKey, remoteStatic: o.pinned ?? daemonKey.pub, auth: o.auth ?? { v: 1, name: "Studio Mac" }, timeoutMs: o.timeoutMs });
  return { daemonKey, hubKey, hs, ds, daemon, hub, seen };
}

test("initiate and respond deliver frames both ways, in order, with each side's static key", async () => {
  const c = await connect({ auth: { v: 1, pair: "cGFpcg", name: "Studio Mac" } });
  const hub = await c.hub;
  const { channel: daemon, device } = await c.daemon;
  assert.equal(device, "d_0001");
  assert.deepEqual(c.seen.rs, c.hubKey.pub);
  assert.deepEqual(c.seen.auth, { v: 1, pair: "cGFpcg", name: "Studio Mac" });
  assert.deepEqual(hub.remoteStatic, c.daemonKey.pub);
  assert.deepEqual(daemon.remoteStatic, c.hubKey.pub);
  const h = watch(hub);
  const d = watch(daemon);
  for (let i = 0; i < 20; i++) hub.sendFrame(JSON.stringify({ id: i, m: "tunnel.ping", p: { t: i } }));
  daemon.sendFrame('{"ev":"agents","d":{"agents":[]}}');
  daemon.sendFrame("ünïcödé ✓ 🐑");
  await until(() => d.frames.length === 20 && h.frames.length === 2);
  assert.deepEqual(d.frames.map((f) => JSON.parse(f).id), [...Array(20).keys()]);
  assert.deepEqual(h.frames, ['{"ev":"agents","d":{"agents":[]}}', "ünïcödé ✓ 🐑"]);
  hub.close(1000, "bye");
  assert.deepEqual(await d.closed, [1000, "bye"]);
  assert.deepEqual(await h.closed, [1000, "bye"]);
});

test("the hub's first frame, sent while authorize is still running, is held for the daemon", async () => {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const c = await connect({ authorize: async () => (await gate, "d_slow") });
  const hub = await c.hub;
  hub.sendFrame('{"id":1,"m":"tunnel.hello","p":{"proto":1}}');
  hub.sendFrame('{"id":2,"m":"tunnel.ping","p":{"t":0}}');
  await sleep(20);
  release();
  const { channel } = await c.daemon;
  await sleep(10); // frames may land before anyone listens
  const d = watch(channel);
  assert.equal(d.frames.length, 2);
  assert.match(d.frames[0], /tunnel.hello/);
});

test("authorize returning null closes with 4003, which the hub sees as its channel's close", async () => {
  const c = await connect({ authorize: async () => null });
  const hub = await c.hub; // resolves once msg3 is sent
  const h = watch(hub);
  await assert.rejects(c.daemon, (e: ChannelError) => e instanceof ChannelError && e.kind === "unauthorized" && e.code === CLOSE.UNAUTHORIZED);
  assert.deepEqual(await h.closed, [CLOSE.UNAUTHORIZED, "unauthorized"]);
  assert.throws(() => hub.sendFrame("{}"), (e: ChannelError) => e.kind === "closed");
});

test("authorize throwing closes with 1011, not 4003, so the hub doesn't think it was revoked", async () => {
  const c = await connect({ authorize: async () => {
    throw new Error("lock busy");
  } });
  const h = watch(await c.hub);
  await assert.rejects(c.daemon, (e: ChannelError) => e.kind === "closed" && e.code === 1011);
  assert.equal((await h.closed)[0], 1011);
});

test("a tampered record closes both sides with 4004", async () => {
  const [hs, ds] = memorySockets();
  let tamper = false;
  const send = hs.send.bind(hs);
  hs.send = (data) => {
    const d = data.slice();
    if (tamper && d[0] === 0x10) d[d.byteLength - 1] ^= 1;
    send(d);
  };
  const c = await connect({ sockets: [hs, ds] });
  const h = watch(await c.hub);
  const d = watch((await c.daemon).channel);
  const hub = await c.hub;
  hub.sendFrame('{"ok":1}');
  await until(() => d.frames.length === 1);
  tamper = true;
  hub.sendFrame('{"ok":2}');
  assert.deepEqual(await d.closed, [CLOSE.PROTOCOL, "protocol"]);
  assert.deepEqual(await h.closed, [CLOSE.PROTOCOL, "protocol"]);
  assert.equal(d.frames.length, 1);
});

test("a replayed record and a text message each close with 4004", async () => {
  for (const evil of ["replay", "text"] as const) {
    const [hs, ds] = memorySockets();
    let last: Uint8Array | undefined;
    const send = hs.send.bind(hs);
    hs.send = (data) => {
      if (data[0] === 0x10) last = data.slice();
      send(data);
    };
    const c = await connect({ sockets: [hs, ds] });
    const hub = await c.hub;
    const d = watch((await c.daemon).channel);
    hub.sendFrame('{"n":1}');
    await until(() => d.frames.length === 1);
    if (evil === "replay") send(last!);
    else {
      // Reach under the adapter: a text frame where only binary belongs.
      (ds as any).msg.forEach((f: any) => f(new TextEncoder().encode('{"n":2}'), false));
    }
    assert.deepEqual(await d.closed, [CLOSE.PROTOCOL, "protocol"], evil);
    assert.equal(d.frames.length, 1);
  }
});

test("a frame over 8 MiB throws too_large and leaves the channel open", async () => {
  const c = await connect();
  const hub = await c.hub;
  const d = watch((await c.daemon).channel);
  assert.throws(() => hub.sendFrame("x".repeat(MAX_FRAME_BYTES + 1)), (e: ChannelError) => e instanceof ChannelError && e.kind === "too_large");
  // Under 8 Mi characters but over 8 MiB of UTF-8.
  assert.throws(() => hub.sendFrame("é".repeat(MAX_FRAME_BYTES / 2 + 1)), (e: ChannelError) => e.kind === "too_large");
  hub.sendFrame('"still open"');
  await until(() => d.frames.length === 1);
});

test("a 5 MiB frame arrives intact, split across WS messages of at most 1 MiB", async () => {
  const [hs, ds] = memorySockets();
  const sizes: number[] = [];
  const send = hs.send.bind(hs);
  hs.send = (data) => {
    sizes.push(data.byteLength);
    send(data);
  };
  const c = await connect({ sockets: [hs, ds] });
  const hub = await c.hub;
  const d = watch((await c.daemon).channel);
  sizes.length = 0;
  const big = JSON.stringify({ ev: "chat.items", d: { text: "abcdefghij".repeat(512 * 1024) } });
  assert.ok(big.length > 5 * 1024 * 1024);
  hub.sendFrame(big);
  await until(() => d.frames.length === 1, 10_000);
  assert.equal(d.frames[0], big);
  assert.ok(sizes.length >= 6);
  for (const s of sizes) assert.ok(s <= MAX_WS_MESSAGE_BYTES, `${s}`);
});

test("a handshake timeout closes with 4004 on both ends", async () => {
  // The daemon waits for a msg1 that never comes.
  const [a, b] = memorySockets();
  const closed = new Promise<number>((r) => a.onClose((code) => r(code)));
  await assert.rejects(respond(b, { route: ROUTE, local: generateKeypair(), timeoutMs: 30, authorize: async () => "x" }), (e: ChannelError) => e.kind === "timeout" && e.code === CLOSE.PROTOCOL);
  assert.equal(await closed, CLOSE.PROTOCOL);
  // The hub waits for a msg2 that never comes.
  const [c, d] = memorySockets();
  const closed2 = new Promise<number>((r) => d.onClose((code) => r(code)));
  await assert.rejects(initiate(c, { route: ROUTE, local: generateKeypair(), remoteStatic: generateKeypair().pub, auth: { v: 1 }, timeoutMs: 30 }), (e: ChannelError) => e.kind === "timeout");
  assert.equal(await closed2, CLOSE.PROTOCOL);
});

test("the other side's handshake timeout reads as a timeout, not a changed key", async () => {
  const [a, b] = memorySockets();
  const hub = initiate(a, { route: ROUTE, local: generateKeypair(), remoteStatic: generateKeypair().pub, auth: { v: 1 }, timeoutMs: 1_000 });
  b.close(CLOSE.PROTOCOL, "timeout");
  await assert.rejects(hub, (e: ChannelError) => e.kind === "timeout" && e.code === CLOSE.PROTOCOL);
});

test("a slow authorize still hits the handshake timeout", async () => {
  const c = await connect({ timeoutMs: 40, authorize: () => new Promise(() => {}) });
  const h = watch(await c.hub);
  await assert.rejects(c.daemon, (e: ChannelError) => e.kind === "timeout");
  assert.equal((await h.closed)[0], CLOSE.PROTOCOL);
});

test("a wrong pinned daemon key fails the handshake with 4004 on both sides", async () => {
  let asked = false;
  const c = await connect({ pinned: generateKeypair().pub, authorize: async () => ((asked = true), "x") });
  await assert.rejects(c.daemon, (e: ChannelError) => e.kind === "protocol" && e.code === CLOSE.PROTOCOL);
  await assert.rejects(c.hub, (e: ChannelError) => e.kind === "protocol" && e.code === CLOSE.PROTOCOL);
  assert.equal(asked, false, "the daemon acts on nothing before the handshake proves the hub");
});

test("a route mismatch (the prologue) fails the handshake", async () => {
  const c = await connect({ daemonRoute: routeId(new Uint8Array(32).fill(4)) });
  await assert.rejects(c.daemon, (e: ChannelError) => e.kind === "protocol");
  await assert.rejects(c.hub, (e: ChannelError) => e.kind === "protocol");
});

test("an impostor daemon without the pinned key can't get past msg2", async () => {
  const [hs, ds] = memorySockets();
  const real = generateKeypair();
  const hub = initiate(hs, { route: ROUTE, local: generateKeypair(), remoteStatic: real.pub, auth: { v: 1 } });
  ds.onMessage(() => {
    const fake = new Uint8Array(1 + 48 + 7);
    fake[0] = 0x02;
    fake.set(generateKeypair().pub, 1);
    ds.send(fake);
  });
  await assert.rejects(hub, (e: ChannelError) => e.kind === "protocol");
});

/** A hand-driven hub that sends `payload` as msg3 verbatim. */
async function rawHub(sock: WireSocket, daemonPub: Uint8Array, payload: string) {
  const hs = new Handshake("XK", true, { prologue: new TextEncoder().encode(PROLOGUE_PREFIX + ROUTE), s: generateKeypair(), rs: daemonPub });
  const typed = (t: number, b: Uint8Array) => new Uint8Array([t, ...b]);
  sock.onMessage((m) => {
    if (m[0] !== 0x02) return;
    hs.readMessage(m.subarray(1));
    sock.send(typed(0x03, hs.writeMessage(new TextEncoder().encode(payload))));
  });
  sock.send(typed(0x01, hs.writeMessage(new Uint8Array(0))));
}

test("bad msg3 payloads are refused before authorize runs", async () => {
  for (const payload of ['{"v":2}', '{"v":1,"pair":5}', JSON.stringify({ v: 1, name: "x".repeat(300) }), JSON.stringify({ v: 1, pair: "p".repeat(200) }), "[1]", "not json", "\xff"]) {
    let asked = false;
    const [a, b] = memorySockets();
    const key = generateKeypair();
    const p = respond(b, { route: ROUTE, local: key, authorize: async () => ((asked = true), "x") });
    await rawHub(a, key.pub, payload);
    await assert.rejects(p, (e: ChannelError) => e.kind === "protocol", payload.slice(0, 40));
    assert.equal(asked, false);
  }
  // And a good one through the same path, to show the harness itself works.
  const [a, b] = memorySockets();
  const key = generateKeypair();
  const p = respond(b, { route: ROUTE, local: key, authorize: async (_rs, auth) => (assert.deepEqual(auth, { v: 1, name: "n" }), "ok") });
  await rawHub(a, key.pub, '{"v":1,"name":"n","extra":true}');
  assert.equal((await p).device, "ok");
});

test("a message out of order during the handshake closes with 4004", async () => {
  const [a, b] = memorySockets();
  const p = respond(b, { route: ROUTE, local: generateKeypair(), authorize: async () => "x" });
  a.send(new Uint8Array([0x10, 0, 0]));
  await assert.rejects(p, (e: ChannelError) => e.kind === "protocol");
});

test("a close during the handshake rejects with the code; 4003 reads as unauthorized", async () => {
  const [a, b] = memorySockets();
  const p = initiate(a, { route: ROUTE, local: generateKeypair(), remoteStatic: generateKeypair().pub, auth: { v: 1 } });
  b.close(CLOSE.UNAUTHORIZED, "unauthorized");
  await assert.rejects(p, (e: ChannelError) => e.kind === "unauthorized" && e.code === 4003);
  const [c, d] = memorySockets();
  const q = respond(d, { route: ROUTE, local: generateKeypair(), authorize: async () => "x" });
  c.close(1001, "going away");
  await assert.rejects(q, (e: ChannelError) => e.kind === "closed" && e.code === 1001);
});

test("onClose after the close still fires, and close is idempotent", async () => {
  const c = await connect();
  const hub = await c.hub;
  const { channel } = await c.daemon;
  channel.close(CLOSE.REVOKED, "revoked");
  channel.close(1000, "again");
  const got = await new Promise<[number, string]>((r) => hub.onClose((code, why) => r([code, why])));
  assert.deepEqual(got, [CLOSE.REVOKED, "revoked"]);
  const late = await new Promise<number>((r) => channel.onClose((code) => r(code)));
  assert.equal(late, CLOSE.REVOKED);
});

test("bufferedAmount reports the socket's", async () => {
  const c = await connect();
  const hub = await c.hub;
  await c.daemon;
  hub.sendFrame("x".repeat(100_000));
  assert.ok(hub.bufferedAmount >= 100_000);
  await sleep(10);
  assert.equal(hub.bufferedAmount, 0);
});

test("over real ws sockets on 127.0.0.1: handshake, frames both ways, 4xxx close codes", async (t) => {
  const wss = new WebSocketServer({ host: "127.0.0.1", port: 0, perMessageDeflate: false });
  t.after(() => wss.close());
  await once(wss, "listening");
  const port = (wss.address() as { port: number }).port;
  const daemonKey = generateKeypair();
  const served = new Promise<{ channel: Channel; device: string }>((resolve, reject) => {
    wss.on("connection", (ws) => respond(wsSocket(ws), { route: ROUTE, local: daemonKey, authorize: async () => "d_ws" }).then(resolve, reject));
  });
  const ws = new WebSocket(`ws://127.0.0.1:${port}/`, { perMessageDeflate: false });
  await once(ws, "open");
  const hub = await initiate(wsSocket(ws), { route: ROUTE, local: generateKeypair(), remoteStatic: daemonKey.pub, auth: { v: 1 } });
  const { channel, device } = await served;
  assert.equal(device, "d_ws");
  const h = watch(hub);
  const d = watch(channel);
  const big = "y".repeat(3 * 1024 * 1024);
  hub.sendFrame('{"id":1}');
  hub.sendFrame(big);
  channel.sendFrame('{"id":1,"r":{}}');
  await until(() => d.frames.length === 2 && h.frames.length === 1, 10_000);
  assert.equal(d.frames[1], big);
  channel.close(CLOSE.REVOKED, "revoked");
  assert.deepEqual(await h.closed, [CLOSE.REVOKED, "revoked"]);
  assert.deepEqual(await d.closed, [CLOSE.REVOKED, "revoked"]);
});

test("b64url and fromB64url: unpadded, canonical only", () => {
  const bytes = new Uint8Array([0xfb, 0xff, 0x00, 0x10]);
  assert.equal(b64url(bytes), "-_8AEA");
  assert.deepEqual(fromB64url("-_8AEA"), bytes);
  assert.deepEqual(fromB64url(""), new Uint8Array(0));
  for (const bad of ["-_8AEA==", "+/8AEA", "-_8AEB", "a", "ab c", "AB", 5 as any]) assert.throws(() => fromB64url(bad), /invalid base64url/, String(bad));
  const sub = new Uint8Array([9, 9, 1, 2, 3]).subarray(2);
  assert.equal(b64url(sub), "AQID");
});

test("routeId, tokenHash and fingerprint follow their formulas", () => {
  const secret = new Uint8Array(32).map((_, i) => i);
  const want = createHash("sha256").update("ade-route/1").update(secret).digest("base64url");
  assert.equal(routeId(secret), want);
  assert.match(routeId(secret), /^[A-Za-z0-9_-]{43}$/);
  // Shared constant vector: the relay's routeIdOf must give the same.
  assert.equal(routeId(secret), "3_-NvzMDWQd4MOW-mXT-wbW9DOlVHFQsgvT8oTVHihc");
  assert.equal(tokenHash("tok"), createHash("sha256").update("tok").digest("base64url"));
  const pub = new Uint8Array(32).fill(7);
  assert.equal(fingerprint(pub), "sha256:" + createHash("sha256").update(Buffer.from(pub).toString("base64")).digest("hex"));
  assert.match(fingerprint(generateKeypair().pub), /^sha256:[0-9a-f]{64}$/);
  assert.equal(PROLOGUE_PREFIX, "ade-relay-e2ee/1\x00");
});
