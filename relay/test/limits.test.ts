import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_LIMITS, IpGate, Pump, type Limits } from "../src/limits.ts";
import {
  client, closeAll, config, control, data, dial, must, newRoute, newToken, roundTrip, serverHeaders, sleep, start, until,
} from "./helpers.ts";

async function linked(port: number, o: { maxPayload?: number } = {}) {
  const r = newRoute();
  const t = newToken();
  const ctl = await control(port, r, [t.hash]);
  const c = await must(dial(port, { role: "client", serverId: r.id, v: "2" }, { Authorization: `Bearer ${t.token}` }, o));
  const { connectionId } = await ctl.peer.nextJson();
  const d = await must(data(port, r, connectionId));
  return { r, t, ctl: ctl.peer, c, d, connectionId };
}

async function metric(port: number, name: string): Promise<number> {
  const text = await (await fetch(`http://127.0.0.1:${port}/metrics`)).text();
  const line = text.split("\n").find((l) => l.startsWith(name + " "));
  return Number(line?.split(" ")[1]);
}

test("IpGate: bucket, burst and refill", () => {
  let t = 0;
  const l: Limits = { ...DEFAULT_LIMITS, ipUpgradeBurst: 3, ipUpgradesPerMin: 60 };
  const g = new IpGate(() => l, () => t);
  assert.deepEqual([1, 2, 3, 4].map(() => g.takeUpgrade("a")), [true, true, true, false]);
  assert.equal(g.takeUpgrade("b"), true, "per IP");
  t += 1_000;
  assert.equal(g.takeUpgrade("a"), true, "one per second at 60/min");
  assert.equal(g.takeUpgrade("a"), false);
  t += 60_000;
  assert.deepEqual([1, 2, 3, 4].map(() => g.takeUpgrade("a")), [true, true, true, false], "refill caps at the burst");
});

test("IpGate: failures inside the window block for a window", () => {
  let t = 0;
  const l: Limits = { ...DEFAULT_LIMITS, authFailures: 3, authFailureWindowMs: 1_000 };
  const g = new IpGate(() => l, () => t);
  g.failAuth("a");
  g.failAuth("a");
  t += 1_000; // the first two age out
  g.failAuth("a");
  assert.equal(g.blocked("a"), false);
  g.failAuth("a");
  g.failAuth("a");
  assert.equal(g.blocked("a"), true);
  assert.equal(g.blocked("b"), false);
  t += 999;
  assert.equal(g.blocked("a"), true);
  t += 1;
  assert.equal(g.blocked("a"), false);
});

test("IpGate: a route's failures block that route; many routes' block the IP", () => {
  let t = 0;
  const l: Limits = { ...DEFAULT_LIMITS, authFailures: 2, authFailuresPerIp: 5, authFailureWindowMs: 1_000 };
  const g = new IpGate(() => l, () => t);
  g.failAuth("a", "revoked");
  g.failAuth("a", "revoked");
  assert.equal(g.blocked("a", "revoked"), true);
  assert.equal(g.blocked("a", "healthy"), false);
  for (const r of ["x", "y", "z"]) g.failAuth("a", r);
  assert.equal(g.blocked("a", "healthy"), true);
  t += 1_000;
  assert.equal(g.blocked("a", "healthy"), false);
  g.sweep();
  assert.equal(g.size, 0, "nothing left to remember");
});

test("IpGate: socket counts and sweep forget idle IPs", () => {
  let t = 0;
  const l: Limits = { ...DEFAULT_LIMITS, ipSockets: 2, ipUpgradeBurst: 1, ipUpgradesPerMin: 60 };
  const g = new IpGate(() => l, () => t);
  g.opened("a");
  assert.equal(g.socketsFull("a"), false);
  g.opened("a");
  assert.equal(g.socketsFull("a"), true);
  g.closed("a");
  assert.equal(g.socketsFull("a"), false);
  g.takeUpgrade("b");
  g.failAuth("c");
  g.sweep();
  assert.equal(g.size, 3, "a holds a socket, b's bucket is low, c failed recently");
  t += DEFAULT_LIMITS.authFailureWindowMs;
  g.closed("a");
  g.sweep();
  assert.equal(g.size, 0);
  g.closed("never-seen"); // no throw, no entry
  assert.equal(g.size, 0);
});

test("Pump: pauses over the high-water mark, resumes on drain, reports a stall", () => {
  let t = 0;
  const l: Limits = { ...DEFAULT_LIMITS, highWaterBytes: 100, stallMs: 1_000 };
  const fake = (name: string) => ({
    name, OPEN: 1, readyState: 1, bufferedAmount: 0, paused: false, sent: [] as Buffer[],
    send(d: Buffer) { this.sent.push(d); this.bufferedAmount += d.length; },
    pause() { this.paused = true; },
    resume() { this.paused = false; },
  });
  const src = fake("src");
  const dst = fake("dst");
  const p = new Pump(() => l, () => t);
  const send = (n: number) => p.send(src as any, dst as any, Buffer.alloc(n), true);
  send(100);
  assert.equal(src.paused, false, "at the mark is fine");
  send(1);
  assert.equal(src.paused, true);
  assert.equal(p.size, 1);
  dst.bufferedAmount = 50;
  p.sweep(() => assert.fail("no stall"));
  assert.equal(src.paused, false);
  assert.equal(p.size, 0);
  send(200);
  t += 1_001;
  const stalls: string[] = [];
  p.sweep((s: any, d: any) => stalls.push(`${s.name}->${d.name}`));
  assert.deepEqual(stalls, ["src->dst"]);
  assert.equal(p.size, 0);
  send(200);
  assert.equal(src.paused, true);
  dst.readyState = 3; // the destination went away while src was paused
  p.sweep(() => assert.fail("no stall"));
  assert.equal(src.paused, false, "src is resumed, not left paused");
  send(10);
  assert.equal(dst.sent.length, 4, "nothing is sent to a closing socket");
});

test("clients per route are capped with 1013", async () => {
  const h = await start(config({ clientsPerRoute: 2 }));
  const r = newRoute();
  const ts = [newToken(), newToken(), newToken()];
  try {
    const ctl = await control(h.port, r, ts.map((t) => t.hash));
    const a = await must(client(h.port, r.id, ts[0].token));
    const b = await must(client(h.port, r.id, ts[1].token));
    const c = await must(client(h.port, r.id, ts[2].token));
    assert.deepEqual(await c.closed, { code: 1013, reason: "Too many clients" });
    // Replacing a token's own client does not count against the cap.
    const a2 = await must(client(h.port, r.id, ts[0].token));
    assert.equal((await a.closed).code, 1008);
    assert.equal(a2.ws.readyState, a2.ws.OPEN);
    closeAll(ctl.peer, b, a2);
  } finally {
    await h.close();
  }
});

test("routes per relay are capped with 503; replacing a route is allowed at the cap", async () => {
  const h = await start(config({ routes: 2 }));
  try {
    const a = newRoute();
    const ca = await control(h.port, a);
    const cb = await control(h.port, newRoute());
    const r = newRoute();
    assert.equal((await dial(h.port, { role: "server", serverId: r.id, v: "2" }, serverHeaders(r.secret))).status, 503);
    const ca2 = await control(h.port, a);
    await ca.peer.closed;
    cb.peer.ws.close();
    await cb.peer.closed;
    await until(() => h.logs.filter((l) => l.includes('"close"')).length >= 2);
    const cr = await control(h.port, r);
    closeAll(ca2.peer, cr.peer);
  } finally {
    await h.close();
  }
});

test("concurrent sockets per IP are capped with 429", async () => {
  const h = await start(config({ ipSockets: 3 }));
  try {
    const ps = [await control(h.port, newRoute()), await control(h.port, newRoute()), await control(h.port, newRoute())];
    const r = newRoute();
    const q = { role: "server", serverId: r.id, v: "2" };
    assert.equal((await dial(h.port, q, serverHeaders(r.secret))).status, 429);
    ps[0].peer.ws.close();
    await ps[0].peer.closed;
    await sleep(20);
    const ok = await must(dial(h.port, q, serverHeaders(r.secret)));
    closeAll(ok, ps[1].peer, ps[2].peer);
  } finally {
    await h.close();
  }
});

test("reload changes maxPayload for new sockets", async () => {
  const h = await start(config({ maxMessageBytes: 1024 }));
  try {
    h.reload(config({ maxMessageBytes: 4096 }));
    const l = await linked(h.port);
    l.c.ws.send(Buffer.alloc(4000));
    assert.equal((await l.d.next()).data.length, 4000);
    closeAll(l.ctl, l.c, l.d);
  } finally {
    await h.close();
  }
});

test("messages over maxPayload close the sender with 1009", async () => {
  const h = await start(config({ maxMessageBytes: 1024 }));
  try {
    let l = await linked(h.port);
    l.c.ws.send(Buffer.alloc(1024));
    assert.equal((await l.d.next()).data.length, 1024, "exactly the cap passes");
    l.c.ws.send(Buffer.alloc(1025));
    assert.equal((await l.c.closed).code, 1009);
    closeAll(l.ctl, l.d);

    l = await linked(h.port);
    l.d.ws.send(Buffer.alloc(2000));
    assert.equal((await l.d.closed).code, 1009);
    // The relay saw the data socket go and moved the client on.
    assert.equal((await l.c.closed).code, 1012);
    closeAll(l.ctl);
  } finally {
    await h.close();
  }
});

// The reader stops reading; the relay's buffer toward it fills, so it stops
// reading the daemon's data socket, and picks up again once the reader drains.
test("backpressure pauses the source and resumes it when the reader drains", async () => {
  const h = await start(config({ highWaterBytes: 64 << 10 }, { metrics: { listen: "127.0.0.1:0" } }));
  try {
    const { ctl, c, d } = await linked(h.port);
    c.ws.pause();
    const frame = Buffer.alloc(256 << 10, 7);
    const n = 64; // 16 MiB: more than loopback buffers hold
    for (let i = 0; i < n; i++) {
      frame.writeUInt32BE(i, 0);
      d.ws.send(frame);
    }
    await waitFor(async () => (await metric(h.metricsPort!, "ade_relay_paused_flows")) === 1);
    // The daemon's own buffer grows because the relay stopped reading it.
    await until(() => d.ws.bufferedAmount > 0);
    c.ws.resume();
    for (let i = 0; i < n; i++) {
      const m = await c.next();
      assert.equal(m.data.readUInt32BE(0), i);
      assert.equal(m.data.length, 256 << 10);
    }
    // The last frames may re-pause the flow; the next tick sees it drained.
    await waitFor(async () => (await metric(h.metricsPort!, "ade_relay_paused_flows")) === 0);
    assert.equal(c.ws.readyState, c.ws.OPEN);
    closeAll(ctl, c, d);
  } finally {
    await h.close();
  }
});

test("a source paused longer than stallMs closes both sides with 1013", async () => {
  const h = await start(config({ highWaterBytes: 64 << 10, stallMs: 30_000 }, { metrics: { listen: "127.0.0.1:0" } }));
  try {
    const { ctl, c, d } = await linked(h.port);
    c.ws.pause();
    for (let i = 0; i < 64; i++) d.ws.send(Buffer.alloc(256 << 10));
    await waitFor(async () => (await metric(h.metricsPort!, "ade_relay_paused_flows")) === 1);
    h.clock.t += 29_000;
    await sleep(50);
    assert.equal(d.ws.readyState, d.ws.OPEN, "not yet");
    h.clock.t += 1_001;
    assert.deepEqual(await d.closed, { code: 1013, reason: "Stalled" });
    c.ws.resume(); // the reader drains its backlog, then sees the close (or the cut after the grace)
    assert.ok([1013, 1006].includes((await c.closed).code));
    assert.equal(await metric(h.metricsPort!, "ade_relay_closed_total{why=\"stalled\"}"), 1);
    closeAll(ctl);
  } finally {
    await h.close();
  }
});

test("over the process budget: upgrades get 503 and /ready says 503", async () => {
  // A slow tick keeps the relay over budget long enough to look at it.
  const h = await start(config({ processBufferBytes: 64 << 10, highWaterBytes: 64 << 20 }), { tickMs: 60_000 });
  try {
    const { ctl, c, d } = await linked(h.port);
    c.ws.pause();
    for (let i = 0; i < 64; i++) d.ws.send(Buffer.alloc(256 << 10));
    const ready = () => fetch(`http://127.0.0.1:${h.port}/ready`).then((r) => r.status);
    await waitFor(async () => (await ready()) === 503);
    const r = newRoute();
    assert.equal((await dial(h.port, { role: "server", serverId: r.id, v: "2" }, serverHeaders(r.secret))).status, 503);
    closeAll(ctl, c, d);
    await waitFor(async () => (await ready()) === 200);
  } finally {
    await h.close();
  }
});

test("over the process budget the largest holder is shed with 1013", async () => {
  const h = await start(config({ processBufferBytes: 1 << 20, highWaterBytes: 64 << 20 }, { metrics: { listen: "127.0.0.1:0" } }));
  try {
    const small = await linked(h.port);
    const big = await linked(h.port);
    big.c.ws.pause();
    for (let i = 0; i < 64; i++) big.d.ws.send(Buffer.alloc(256 << 10));
    await waitFor(async () => (await metric(h.metricsPort!, "ade_relay_closed_total{why=\"shed\"}")) >= 1);
    big.c.ws.resume();
    assert.ok([1013, 1006].includes((await big.c.closed).code));
    // Its data socket follows (client gone), and the small route is untouched.
    assert.equal((await big.d.closed).code, 1000);
    small.c.ws.send("fine");
    assert.equal((await small.d.next()).data.toString(), "fine");
    assert.ok(h.logs.some((l) => JSON.parse(l).ev === "shed"));
    closeAll(small.ctl, small.c, small.d, big.ctl);
  } finally {
    await h.close();
  }
});

async function waitFor(cond: () => Promise<boolean>, ms = 5000): Promise<void> {
  const end = Date.now() + ms;
  while (!(await cond())) {
    if (Date.now() > end) throw new Error("timed out waiting");
    await sleep(10);
  }
}
