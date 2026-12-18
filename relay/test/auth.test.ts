import { test } from "node:test";
import assert from "node:assert/strict";
import { routeIdOf, startRelay, tokenHash, operatorHash } from "../src/main.ts";
import {
  OP_TOKEN, client, closeAll, config, control, data, dial, must, newRoute, newToken, roundTrip, serverHeaders, start,
} from "./helpers.ts";

// Shared with core's routeId (U2): secret = bytes 0x00..0x1f, and 32 zero bytes.
test("route id matches the shared vector", () => {
  const seq = Buffer.from(Array.from({ length: 32 }, (_, i) => i));
  assert.equal(routeIdOf(seq), "3_-NvzMDWQd4MOW-mXT-wbW9DOlVHFQsgvT8oTVHihc");
  assert.equal(routeIdOf(Buffer.alloc(32)), "kDPA4ULkga55hYWq0x7DB8ibm9yXJrsS8E17AEFwDIE");
  assert.equal(routeIdOf(seq).length, 43);
  assert.equal(tokenHash("abc"), "ungWv48Bz-pBQUDeXa4iI7ADYaOWF3qctBD_YfIAFa0");
});

test("the relay refuses to start without operator token hashes", async () => {
  await assert.rejects(startRelay(config({}, { operatorTokenHashes: [] })), /operatorTokenHashes is empty/);
  await assert.rejects(startRelay(config({}, { operatorTokenHashes: ["nothex"] })), /hex SHA-256/);
});

test("a daemon needs both the operator token and the route secret", async () => {
  const h = await start();
  const r = newRoute();
  const other = newRoute();
  const q = { role: "server", serverId: r.id, v: "2" };
  try {
    assert.equal((await dial(h.port, q, { Authorization: `Bearer ${r.secret}` })).status, 401, "no operator token");
    assert.equal((await dial(h.port, q, serverHeaders(r.secret, "wrong-operator-token"))).status, 401, "wrong operator token");
    assert.equal((await dial(h.port, q, serverHeaders(other.secret))).status, 401, "another route's secret");
    // Five failures block the IP, so start fresh for the success path.
  } finally {
    await h.close();
  }
  const h2 = await start();
  try {
    assert.equal((await dial(h2.port, q, { "X-Ade-Relay-Token": OP_TOKEN })).status, 401, "no route secret");
    assert.equal((await dial(h2.port, q, serverHeaders("short"))).status, 401, "malformed route secret");
    const ok = await must(dial(h2.port, q, serverHeaders(r.secret)));
    assert.deepEqual(await ok.nextJson(), { type: "sync", connectionIds: [] });
    closeAll(ok);
  } finally {
    await h2.close();
  }
});

test("data sockets need the same credentials", async () => {
  const h = await start();
  const r = newRoute();
  const t = newToken();
  try {
    const ctl = await control(h.port, r, [t.hash]);
    const c = await must(client(h.port, r.id, t.token));
    const { connectionId } = await ctl.peer.nextJson();
    const q = { role: "server", serverId: r.id, v: "2", connectionId };
    assert.equal((await dial(h.port, q, { Authorization: `Bearer ${r.secret}` })).status, 401);
    assert.equal((await dial(h.port, q, serverHeaders(newRoute().secret))).status, 401);
    const d = await must(data(h.port, r, connectionId));
    closeAll(ctl.peer, c, d);
  } finally {
    await h.close();
  }
});

test("a new authenticated control socket replaces the old one with 1008", async () => {
  const h = await start();
  const r = newRoute();
  const t = newToken();
  try {
    const first = await control(h.port, r, [t.hash]);
    const c = await must(client(h.port, r.id, t.token));
    const { connectionId } = await first.peer.nextJson();
    const second = await control(h.port, r, [t.hash]);
    assert.deepEqual(await first.peer.closed, { code: 1008, reason: "Replaced" });
    // The live client survives and the new control socket learns it from sync.
    assert.deepEqual(second.sync, { type: "sync", connectionIds: [connectionId] });
    assert.equal(c.ws.readyState, c.ws.OPEN);
    closeAll(second.peer, c);
  } finally {
    await h.close();
  }
});

test("five auth failures from one IP give 429 for the window", async () => {
  const h = await start(config({ authFailures: 5, authFailureWindowMs: 60_000, ipUpgradeBurst: 100 }));
  const r = newRoute();
  const q = { role: "server", serverId: r.id, v: "2" };
  try {
    for (let i = 0; i < 5; i++) assert.equal((await dial(h.port, q, serverHeaders(r.secret, "bad"))).status, 401, `attempt ${i}`);
    // Even the right credentials are refused while blocked, and clients too.
    assert.equal((await dial(h.port, q, serverHeaders(r.secret))).status, 429);
    assert.equal((await client(h.port, r.id, "x")).status, 429);
    h.clock.t += 59_000;
    assert.equal((await dial(h.port, q, serverHeaders(r.secret))).status, 429);
    h.clock.t += 2_000;
    const ok = await must(dial(h.port, q, serverHeaders(r.secret)));
    closeAll(ok);
  } finally {
    await h.close();
  }
});

test("client auth failures count too", async () => {
  const h = await start(config({ authFailures: 3, ipUpgradeBurst: 100 }));
  const r = newRoute();
  try {
    const ctl = await control(h.port, r, []);
    for (let i = 0; i < 3; i++) assert.equal((await client(h.port, r.id, "nope")).status, 401);
    assert.equal((await client(h.port, r.id, "nope")).status, 429);
    closeAll(ctl.peer);
  } finally {
    await h.close();
  }
});

test("authenticated servers are exempt from the upgrade bucket", async () => {
  const h = await start(config({ ipUpgradeBurst: 2, ipUpgradesPerMin: 0, authFailures: 100 }));
  try {
    const ctls = [];
    const live = newRoute();
    for (let i = 0; i < 6; i++) ctls.push(await control(h.port, i ? newRoute() : live));
    // The bucket is still full: two unauthenticated tries, then 429.
    assert.equal((await client(h.port, live.id, "t")).status, 401);
    assert.equal((await client(h.port, live.id, "t")).status, 401);
    assert.equal((await client(h.port, live.id, "t")).status, 429);
    // A server with bad credentials does take from the bucket.
    const r = newRoute();
    assert.equal((await dial(h.port, { role: "server", serverId: r.id, v: "2" }, serverHeaders(r.secret, "bad"))).status, 429);
    closeAll(...ctls.map((c) => c.peer));
  } finally {
    await h.close();
  }
});

test("the upgrade bucket refills over time", async () => {
  const h = await start(config({ ipUpgradeBurst: 1, ipUpgradesPerMin: 30, authFailures: 100 }));
  const r = newRoute();
  try {
    const ctl = await control(h.port, r, []);
    assert.equal((await client(h.port, r.id, "t")).status, 401);
    assert.equal((await client(h.port, r.id, "t")).status, 429);
    h.clock.t += 2_000; // 30/min is one per 2 s
    assert.equal((await client(h.port, r.id, "t")).status, 401);
    closeAll(ctl.peer);
  } finally {
    await h.close();
  }
});

test("malformed requests get 400 before any auth", async () => {
  const h = await start(config({ ipUpgradeBurst: 100 }));
  const r = newRoute();
  const hd = serverHeaders(r.secret);
  try {
    assert.equal((await dial(h.port, { role: "admin", serverId: r.id, v: "2" }, hd)).status, 400);
    assert.equal((await dial(h.port, { serverId: r.id, v: "2" }, hd)).status, 400);
    assert.equal((await dial(h.port, { role: "server", serverId: r.id }, hd)).status, 400, "missing v");
    assert.equal((await dial(h.port, { role: "server", serverId: r.id, v: "1" }, hd)).status, 400, "v1");
    assert.equal((await dial(h.port, { role: "server", serverId: r.id.slice(1), v: "2" }, hd)).status, 400, "short id");
    assert.equal((await dial(h.port, { role: "server", serverId: r.id.slice(1) + "!", v: "2" }, hd)).status, 400, "bad chars");
    assert.equal((await dial(h.port, { role: "server", serverId: r.id, v: "2", connectionId: "conn_XYZ" }, hd)).status, 400);
    assert.equal((await dial(h.port, { role: "server", serverId: r.id, v: "2", connectionId: "" }, hd)).status, 400);
    const ws = await dial(h.port, { role: "server", serverId: r.id, v: "2" }, hd);
    assert.ok(ws.peer, "the same request with valid params works");
    closeAll(ws.peer);
  } finally {
    await h.close();
  }
});

test("upgrades on other paths get 404", async () => {
  const h = await start();
  try {
    const { default: WebSocket } = await import("ws");
    const status = await new Promise<number>((res) => {
      const ws = new WebSocket(`ws://127.0.0.1:${h.port}/other`);
      ws.on("unexpected-response", (_q, r) => { res(r.statusCode!); ws.terminate(); });
      ws.on("error", () => {});
    });
    assert.equal(status, 404);
  } finally {
    await h.close();
  }
});

test("a data socket for an unknown connection gets 404", async () => {
  const h = await start();
  const r = newRoute();
  try {
    assert.equal((await data(h.port, r, "conn_0123456789abcdef")).status, 404, "no route");
    const ctl = await control(h.port, r);
    assert.equal((await data(h.port, r, "conn_0123456789abcdef")).status, 404, "no such client");
    closeAll(ctl.peer);
  } finally {
    await h.close();
  }
});

test("admission: unknown route 404, no or unknown token 401, admitted works", async () => {
  const h = await start(config({ authFailures: 100 }));
  const r = newRoute();
  const t = newToken();
  try {
    assert.equal((await client(h.port, r.id, t.token)).status, 404);
    const ctl = await control(h.port, r, [t.hash]);
    assert.equal((await client(h.port, r.id)).status, 401, "no token");
    assert.equal((await client(h.port, r.id, newToken().token)).status, 401, "token not admitted");
    assert.equal((await client(h.port, r.id, t.hash)).status, 401, "the hash itself is not a token");
    const c = await must(client(h.port, r.id, t.token));
    const m = await ctl.peer.nextJson();
    assert.equal(m.type, "connected");
    closeAll(ctl.peer, c);
  } finally {
    await h.close();
  }
});

test("a hashes update without revoke keeps the live client; revoke closes it with 1008", async () => {
  const h = await start(config({ authFailures: 100 }));
  const r = newRoute();
  const a = newToken();
  const b = newToken();
  try {
    const ctl = await control(h.port, r, [a.hash, b.hash]);
    const ca = await must(client(h.port, r.id, a.token));
    const cb = await must(client(h.port, r.id, b.token));
    await ctl.peer.nextJson();
    await ctl.peer.nextJson();
    // Burn a: new admissions with it stop, the live session stays.
    ctl.peer.ws.send(JSON.stringify({ type: "clients", hashes: [b.hash] }));
    await roundTrip(ctl.peer);
    assert.equal(ca.ws.readyState, ca.ws.OPEN);
    assert.equal((await client(h.port, r.id, a.token)).status, 401);
    // Revoke b: its live client goes, and the daemon hears it disconnected.
    ctl.peer.ws.send(JSON.stringify({ type: "clients", hashes: [], revoke: [b.hash] }));
    assert.deepEqual(await cb.closed, { code: 1008, reason: "Revoked" });
    const seen = await roundTrip(ctl.peer);
    assert.equal(seen.length, 1);
    assert.equal(seen[0].type, "disconnected");
    assert.equal(ca.ws.readyState, ca.ws.OPEN);
    closeAll(ctl.peer, ca);
  } finally {
    await h.close();
  }
});

test("the same token twice closes the older client", async () => {
  const h = await start();
  const r = newRoute();
  const t = newToken();
  try {
    const ctl = await control(h.port, r, [t.hash]);
    const first = await must(client(h.port, r.id, t.token));
    const c1 = (await ctl.peer.nextJson()).connectionId;
    const second = await must(client(h.port, r.id, t.token));
    assert.deepEqual(await first.closed, { code: 1008, reason: "Replaced" });
    const seen = [await ctl.peer.nextJson(), await ctl.peer.nextJson()];
    assert.deepEqual(seen[0], { type: "disconnected", connectionId: c1 });
    assert.equal(seen[1].type, "connected");
    assert.notEqual(seen[1].connectionId, c1);
    assert.equal(second.ws.readyState, second.ws.OPEN);
    closeAll(ctl.peer, second);
  } finally {
    await h.close();
  }
});

test("bad control frames close the control socket with 1008", async () => {
  const h = await start();
  const many = Array.from({ length: 1025 }, () => newToken().hash);
  const cases: [string, (ws: import("ws").WebSocket) => void][] = [
    ["more than 1024 hashes", (ws) => ws.send(JSON.stringify({ type: "clients", hashes: many }))],
    ["more than 1024 revokes", (ws) => ws.send(JSON.stringify({ type: "clients", hashes: [], revoke: many }))],
    ["frame over 64 KiB", (ws) => ws.send(JSON.stringify({ type: "clients", hashes: [], pad: "x".repeat(65 << 10) }))],
    ["not JSON", (ws) => ws.send("{nope")],
    ["bad hash", (ws) => ws.send(JSON.stringify({ type: "clients", hashes: ["short"] }))],
    ["hashes missing", (ws) => ws.send(JSON.stringify({ type: "clients" }))],
    ["unknown type", (ws) => ws.send(JSON.stringify({ type: "relay-me" }))],
    ["binary frame", (ws) => ws.send(Buffer.from([1, 2, 3]))],
  ];
  try {
    for (const [name, send] of cases) {
      const r = newRoute();
      const ctl = await control(h.port, r);
      send(ctl.peer.ws);
      assert.deepEqual(await ctl.peer.closed, { code: 1008, reason: "Bad control frame" }, name);
    }
    // 1024 exactly is fine.
    const r = newRoute();
    const ctl = await control(h.port, r, many.slice(0, 1024));
    const ok = await roundTrip(ctl.peer);
    assert.deepEqual(ok, []);
    closeAll(ctl.peer);
  } finally {
    await h.close();
  }
});

test("reload swaps the operator token list", async () => {
  const h = await start(config({ authFailures: 100 }));
  const r = newRoute();
  const q = { role: "server", serverId: r.id, v: "2" };
  try {
    const before = await must(dial(h.port, q, serverHeaders(r.secret)));
    h.reload(config({ authFailures: 100 }, { operatorTokenHashes: [operatorHash("next-token")] }));
    assert.equal((await dial(h.port, q, serverHeaders(r.secret))).status, 401);
    const after = await must(dial(h.port, q, serverHeaders(r.secret, "next-token")));
    assert.throws(() => h.reload(config({}, { operatorTokenHashes: [] })), /empty/);
    closeAll(before, after);
  } finally {
    await h.close();
  }
});

test("a client for an unknown route takes no upgrade token and counts no failure", async () => {
  const h = await start(config({ ipUpgradeBurst: 1, ipUpgradesPerMin: 0, authFailures: 1 }));
  const r = newRoute();
  const t = newToken();
  try {
    // A hub redialling while its daemons reconnect after a relay restart.
    for (let i = 0; i < 12; i++) assert.equal((await client(h.port, r.id, t.token)).status, 404, `attempt ${i}`);
    const ctl = await control(h.port, r, [t.hash]);
    const c = await must(client(h.port, r.id, t.token));
    closeAll(ctl.peer, c);
  } finally {
    await h.close();
  }
});

test("a route whose daemon hasn't sent `clients` yet gives 503, not 401", async () => {
  const h = await start(config({ ipUpgradeBurst: 1, ipUpgradesPerMin: 0, authFailures: 1 }));
  const r = newRoute();
  const t = newToken();
  try {
    const p = await must(dial(h.port, { role: "server", serverId: r.id, v: "2" }, serverHeaders(r.secret)));
    assert.equal((await p.nextJson()).type, "sync");
    // The empty admitted set isn't a verdict: no 401, no token taken, no block.
    for (let i = 0; i < 6; i++) assert.equal((await client(h.port, r.id, t.token)).status, 503, `attempt ${i}`);
    p.ws.send(JSON.stringify({ type: "clients", hashes: [t.hash] }));
    await roundTrip(p);
    const c = await must(client(h.port, r.id, t.token));
    closeAll(p, c);
  } finally {
    await h.close();
  }
});

test("a replacement control socket starts the route again until its `clients`", async () => {
  const h = await start(config({ authFailures: 1, ipUpgradeBurst: 100 }));
  const r = newRoute();
  const t = newToken();
  const gone = newToken();
  try {
    const old = await control(h.port, r, [t.hash, gone.hash]);
    const p = await must(dial(h.port, { role: "server", serverId: r.id, v: "2" }, serverHeaders(r.secret)));
    await p.nextJson(); // sync
    // The old set might still hold a token the daemon has since dropped.
    assert.equal((await client(h.port, r.id, gone.token)).status, 503);
    p.ws.send(JSON.stringify({ type: "clients", hashes: [t.hash] }));
    await roundTrip(p);
    const c = await must(client(h.port, r.id, t.token));
    assert.equal((await client(h.port, r.id, gone.token)).status, 401);
    closeAll(old.peer, p, c);
  } finally {
    await h.close();
  }
});
