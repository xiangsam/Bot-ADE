import { test } from "node:test";
import assert from "node:assert/strict";
import { client, closeAll, config, control, data, must, newRoute, newToken, roundTrip, sleep, start, until, type Peer } from "./helpers.ts";

/** A control socket, one admitted client and its data socket. */
async function linked(port: number) {
  const r = newRoute();
  const t = newToken();
  const ctl = await control(port, r, [t.hash]);
  const c = await must(client(port, r.id, t.token));
  const { connectionId } = await ctl.peer.nextJson();
  const d = await must(data(port, r, connectionId));
  return { r, t, ctl: ctl.peer, c, d, connectionId };
}

test("sync, connected and disconnected arrive in order", async () => {
  const h = await start();
  const r = newRoute();
  const t = newToken();
  try {
    const ctl = await control(h.port, r, [t.hash]);
    assert.deepEqual(ctl.sync, { type: "sync", connectionIds: [] });
    const c = await must(client(h.port, r.id, t.token));
    const connected = await ctl.peer.nextJson();
    assert.equal(connected.type, "connected");
    assert.match(connected.connectionId, /^conn_[0-9a-f]{16}$/);
    const d = await must(data(h.port, r, connected.connectionId));
    c.ws.close(1000);
    assert.deepEqual(await ctl.peer.nextJson(), { type: "disconnected", connectionId: connected.connectionId });
    assert.deepEqual(await d.closed, { code: 1000, reason: "Client disconnected" });
    closeAll(ctl.peer);
  } finally {
    await h.close();
  }
});

test("frames pass byte for byte with their opcode, both ways", async () => {
  const h = await start();
  try {
    const { ctl, c, d } = await linked(h.port);
    const bin = Buffer.from([0, 1, 2, 255, 254, 0x80]);
    c.ws.send(bin);
    c.ws.send("héllo text");
    let m = await d.next();
    assert.equal(m.binary, true);
    assert.deepEqual(m.data, bin);
    m = await d.next();
    assert.equal(m.binary, false);
    assert.equal(m.data.toString(), "héllo text");
    d.ws.send(Buffer.from("from daemon"), { binary: true });
    d.ws.send("{\"ev\":1}");
    m = await c.next();
    assert.equal(m.binary, true);
    assert.equal(m.data.toString(), "from daemon");
    m = await c.next();
    assert.equal(m.binary, false);
    assert.equal(m.data.toString(), "{\"ev\":1}");
    closeAll(ctl, c, d);
  } finally {
    await h.close();
  }
});

test("frames sent before the data socket are queued and flushed in order", async () => {
  const h = await start();
  const r = newRoute();
  const t = newToken();
  try {
    const ctl = await control(h.port, r, [t.hash]);
    const c = await must(client(h.port, r.id, t.token));
    const { connectionId } = await ctl.peer.nextJson();
    for (let i = 0; i < 10; i++) c.ws.send(i % 2 ? Buffer.from([i]) : `text ${i}`);
    await roundTrip(ctl.peer); // the relay has read them all by now (same IP, ordered)
    const d = await must(data(h.port, r, connectionId));
    for (let i = 0; i < 10; i++) {
      const m = await d.next();
      if (i % 2) assert.deepEqual([m.binary, [...m.data]], [true, [i]]);
      else assert.deepEqual([m.binary, m.data.toString()], [false, `text ${i}`]);
    }
    c.ws.send("after");
    assert.equal((await d.next()).data.toString(), "after");
    closeAll(ctl.peer, c, d);
  } finally {
    await h.close();
  }
});

test("pending overflow by frames or bytes closes the client with 1013", async () => {
  const h = await start(config({ pendingFrames: 3, pendingBytes: 1000 }));
  try {
    for (const [name, send] of [
      ["frames", (p: Peer) => { for (let i = 0; i < 4; i++) p.ws.send("x"); }],
      ["bytes", (p: Peer) => { p.ws.send(Buffer.alloc(600)); p.ws.send(Buffer.alloc(600)); }],
    ] as const) {
      const r = newRoute();
      const t = newToken();
      const ctl = await control(h.port, r, [t.hash]);
      const c = await must(client(h.port, r.id, t.token));
      const { connectionId } = await ctl.peer.nextJson();
      send(c);
      assert.deepEqual(await c.closed, { code: 1013, reason: "Pending overflow" }, name);
      assert.deepEqual(await ctl.peer.nextJson(), { type: "disconnected", connectionId }, name);
      assert.equal((await data(h.port, r, connectionId)).status, 404, "the connection is gone");
      closeAll(ctl.peer);
    }
  } finally {
    await h.close();
  }
});

test("a late data socket gets a nudge at 10 s and the client 1013 at 15 s", async () => {
  const h = await start();
  const r = newRoute();
  const t = newToken();
  try {
    const ctl = await control(h.port, r, [t.hash]);
    const c = await must(client(h.port, r.id, t.token));
    const first = await ctl.peer.nextJson();
    h.clock.t += 9_900;
    await sleep(50); // several ticks
    assert.deepEqual(await roundTrip(ctl.peer), [], "nothing before 10 s");
    h.clock.t += 100;
    assert.deepEqual(await ctl.peer.nextJson(), first, "the nudge repeats connected");
    h.clock.t += 4_000;
    await sleep(50);
    assert.deepEqual(await roundTrip(ctl.peer), [], "one nudge only");
    h.clock.t += 1_000;
    assert.deepEqual(await c.closed, { code: 1013, reason: "No server" });
    assert.deepEqual(await ctl.peer.nextJson(), { type: "disconnected", connectionId: first.connectionId });
    closeAll(ctl.peer);
  } finally {
    await h.close();
  }
});

test("a data socket in time stops the nudge and the timeout", async () => {
  const h = await start();
  try {
    const { ctl, c, d } = await linked(h.port);
    h.clock.t += 60_000;
    await sleep(50);
    assert.deepEqual(await roundTrip(ctl), []);
    assert.equal(c.ws.readyState, c.ws.OPEN);
    closeAll(ctl, c, d);
  } finally {
    await h.close();
  }
});

test("a client-supplied connectionId is ignored", async () => {
  const h = await start();
  const r = newRoute();
  const t = newToken();
  try {
    const ctl = await control(h.port, r, [t.hash]);
    const mine = "conn_aaaaaaaaaaaaaaaa";
    const c = await must(client(h.port, r.id, t.token, { connectionId: mine }));
    const m = await ctl.peer.nextJson();
    assert.notEqual(m.connectionId, mine);
    assert.match(m.connectionId, /^conn_[0-9a-f]{16}$/);
    // Even a malformed one is ignored rather than refused.
    const t2 = newToken();
    ctl.peer.ws.send(JSON.stringify({ type: "clients", hashes: [t.hash, t2.hash] }));
    await roundTrip(ctl.peer);
    const c2 = await must(client(h.port, r.id, t2.token, { connectionId: "../../etc" }));
    assert.match((await ctl.peer.nextJson()).connectionId, /^conn_[0-9a-f]{16}$/);
    closeAll(ctl.peer, c, c2);
  } finally {
    await h.close();
  }
});

test("a data socket's 4xxx close reaches the client unchanged; others become 1012", async () => {
  const h = await start();
  try {
    let l = await linked(h.port);
    l.d.ws.close(4003, "unauthorized");
    assert.deepEqual(await l.c.closed, { code: 4003, reason: "unauthorized" });
    closeAll(l.ctl);

    l = await linked(h.port);
    l.d.ws.close(1000, "bye");
    assert.deepEqual(await l.c.closed, { code: 1012, reason: "Server disconnected" });
    closeAll(l.ctl);

    l = await linked(h.port);
    l.d.ws.terminate(); // 1006 on the relay's side
    assert.deepEqual(await l.c.closed, { code: 1012, reason: "Server disconnected" });
    // The daemon closed it, so the connection is simply gone.
    assert.equal((await data(h.port, l.r, l.connectionId)).status, 404);
    closeAll(l.ctl);
  } finally {
    await h.close();
  }
});

test("a second data socket for a connection replaces the first", async () => {
  const h = await start();
  try {
    const { r, ctl, c, d, connectionId } = await linked(h.port);
    const d2 = await must(data(h.port, r, connectionId));
    assert.deepEqual(await d.closed, { code: 1008, reason: "Replaced" });
    assert.equal(c.ws.readyState, c.ws.OPEN, "the client survives the replacement");
    c.ws.send("to the new one");
    assert.equal((await d2.next()).data.toString(), "to the new one");
    closeAll(ctl, c, d2);
  } finally {
    await h.close();
  }
});

test("closing the control socket closes everything and forgets the route", async () => {
  const h = await start();
  try {
    const { r, t, ctl, c, d } = await linked(h.port);
    ctl.ws.close(1000);
    assert.deepEqual(await c.closed, { code: 1012, reason: "Server disconnected" });
    assert.deepEqual(await d.closed, { code: 1001, reason: "Server disconnected" });
    assert.equal((await client(h.port, r.id, t.token)).status, 404);
    // A new control socket starts from nothing: no old admissions.
    const ctl2 = await control(h.port, r, []);
    assert.deepEqual(ctl2.sync, { type: "sync", connectionIds: [] });
    assert.equal((await client(h.port, r.id, t.token)).status, 401);
    closeAll(ctl2.peer);
  } finally {
    await h.close();
  }
});

test("the control socket answers JSON pings", async () => {
  const h = await start();
  try {
    const ctl = await control(h.port, newRoute());
    ctl.peer.ws.send(JSON.stringify({ type: "ping" }));
    assert.deepEqual(await ctl.peer.nextJson(), { type: "pong" });
    closeAll(ctl.peer);
  } finally {
    await h.close();
  }
});

test("routes are independent", async () => {
  const h = await start();
  try {
    const a = await linked(h.port);
    const b = await linked(h.port);
    a.c.ws.send("for a");
    b.c.ws.send("for b");
    assert.equal((await a.d.next()).data.toString(), "for a");
    assert.equal((await b.d.next()).data.toString(), "for b");
    // A's token does not open B.
    assert.equal((await client(h.port, b.r.id, a.t.token)).status, 401);
    a.ctl.ws.close();
    await a.c.closed;
    b.c.ws.send("still");
    assert.equal((await b.d.next()).data.toString(), "still");
    closeAll(b.ctl, b.c, b.d);
  } finally {
    await h.close();
  }
});

test("a socket that stops answering pings is terminated after two misses", async () => {
  const h = await start(config(), { pingMs: 1_000 });
  try {
    const { ctl, c, d } = await linked(h.port);
    // ws answers pings itself; stop the client from reading so it never pongs.
    c.ws.pause();
    for (let i = 0; i < 3; i++) {
      h.clock.t += 1_000;
      await roundTrip(ctl); // a tick has passed and the live sockets ponged
      await new Promise((r) => setTimeout(r, 30));
    }
    // The relay terminated the client's socket; the daemon hears it left.
    const m = await ctl.nextJson();
    assert.equal(m.type, "disconnected");
    await d.closed;
    await until(() => h.logs.some((l) => l.includes('"No pong"')));
    assert.equal(ctl.ws.readyState, ctl.ws.OPEN, "the answering control socket stays");
    closeAll(ctl, c);
  } finally {
    await h.close();
  }
});
