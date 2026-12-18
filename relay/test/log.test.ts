import { test } from "node:test";
import assert from "node:assert/strict";
import { createLogger, redactIp } from "../src/log.ts";
import { OP_TOKEN, client, closeAll, config, control, data, dial, must, newRoute, newToken, roundTrip, serverHeaders, start, until } from "./helpers.ts";

test("the log never holds a route id, connection id, token, hash, query or header", async () => {
  const h = await start(config({ authFailures: 100 }));
  const r = newRoute();
  const t = newToken();
  const stranger = newToken();
  const payload = "PAYLOAD-MARKER-" + "z".repeat(20);
  try {
    const ctl = await control(h.port, r, [t.hash]);
    const c = await must(client(h.port, r.id, t.token, { connectionId: "conn_ffffffffffffffff" }));
    const { connectionId } = await ctl.peer.nextJson();
    const d = await must(data(h.port, r, connectionId));
    c.ws.send(payload);
    await d.next();
    d.ws.send(payload);
    await c.next();
    // Denials of every kind, carrying the secrets in the request.
    await client(h.port, r.id, stranger.token);
    await dial(h.port, { role: "server", serverId: r.id, v: "2" }, serverHeaders(r.secret, "wrong-op"));
    await dial(h.port, { role: "server", serverId: r.id, v: "2", connectionId: "conn_0000000000000000" }, serverHeaders(r.secret));
    await dial(h.port, { role: "server", serverId: r.id, v: "3" }, serverHeaders(r.secret));
    // A revoke, a 4003, and the control socket going away.
    ctl.peer.ws.send(JSON.stringify({ type: "clients", hashes: [t.hash], revoke: [t.hash] }));
    await c.closed;
    const c2 = await must(client(h.port, r.id, t.token));
    const id2 = (await roundTrip(ctl.peer)).find((m) => m.type === "connected").connectionId;
    const d2 = await must(data(h.port, r, id2));
    d2.ws.close(4003, "unauthorized");
    await c2.closed;
    ctl.peer.ws.close();
    await until(() => h.logs.filter((l) => l.includes('"role":"control"') && l.includes('"close"')).length === 1);

    const all = h.logs.join("\n");
    const secrets = {
      routeId: r.id, routeSecret: r.secret, token: t.token, tokenHash: t.hash, stranger: stranger.token, strangerHash: stranger.hash,
      connectionId, id2, sentId: "conn_ffffffffffffffff", operator: OP_TOKEN, payload,
      query: "serverId", queryRole: "role=", auth: "Authorization", bearer: "Bearer", header: "X-Ade-Relay-Token", url: "/ws",
    };
    for (const [name, v] of Object.entries(secrets)) assert.ok(!all.includes(v), `log contains ${name}`);
    assert.ok(!/authorization|x-ade-relay-token/i.test(all));

    const lines = h.logs.map((l) => JSON.parse(l));
    const evs = new Set(lines.map((l) => l.ev));
    for (const ev of ["open", "close", "deny"]) assert.ok(evs.has(ev), `has ${ev} lines`);
    for (const l of lines) {
      assert.equal(typeof l.t, "string");
      assert.ok(["open", "close", "deny", "shed"].includes(l.ev), l.ev);
      if (l.route !== undefined) assert.match(l.route, /^r:[0-9a-f]{8}$/);
      if (l.ev !== "deny") assert.equal(l.ip, undefined, "IPs only on deny lines");
      const keys = Object.keys(l).filter((k) => !["t", "ev", "role", "route", "code", "reason", "ms", "bytesIn", "bytesOut", "ip"].includes(k));
      assert.deepEqual(keys, []);
    }
    // One route, one tag.
    assert.equal(new Set(lines.filter((l) => l.route).map((l) => l.route)).size, 1);
    const denies = lines.filter((l) => l.ev === "deny");
    assert.deepEqual(denies.map((l) => l.code).sort(), [400, 401, 401, 404]);
    for (const l of denies) assert.equal(l.ip, "127.0.0.0/24");
    // Close lines carry sizes and our own reasons only.
    const dataClose = lines.find((l) => l.ev === "close" && l.role === "data");
    assert.equal(dataClose.bytesIn, payload.length);
    assert.equal(dataClose.bytesOut, payload.length);
    assert.ok(lines.some((l) => l.ev === "close" && l.reason === "Revoked"));
    assert.ok(!all.includes("unauthorized"), "a peer's close reason is not logged");
    closeAll(d);
  } finally {
    await h.close();
  }
});

test("route tags are salted per process start", async () => {
  const a = createLogger({ sink: () => {}, level: "info", ip: "prefix" });
  const b = createLogger({ sink: () => {}, level: "info", ip: "prefix" });
  const id = newRoute().id;
  assert.equal(a.routeTag(id), a.routeTag(id));
  assert.notEqual(a.routeTag(id), b.routeTag(id));
  assert.match(a.routeTag(id), /^r:[0-9a-f]{8}$/);
});

test("levels filter lines; ip modes", () => {
  const out: string[] = [];
  const l = createLogger({ sink: (s) => out.push(s), level: "warn", ip: "none", now: () => 0 });
  l.log({ ev: "open", role: "client" });
  l.log({ ev: "close", role: "client", code: 1000 });
  l.log({ ev: "deny", code: 401, ip: "203.0.113.7" });
  assert.deepEqual(out, []);
  l.log({ ev: "shed", role: "client", code: 1013 });
  assert.deepEqual(JSON.parse(out[0]), { t: "1970-01-01T00:00:00.000Z", ev: "shed", role: "client", code: 1013 });
  l.configure({ level: "info", ip: "none" });
  l.log({ ev: "deny", code: 401, ip: "203.0.113.7" });
  assert.equal(JSON.parse(out[1]).ip, undefined);
  l.configure({ level: "info", ip: "full" });
  l.log({ ev: "deny", code: 401, ip: "203.0.113.7" });
  assert.equal(JSON.parse(out[2]).ip, "203.0.113.7");
});

test("redactIp keeps a /24 or /48 prefix", () => {
  assert.equal(redactIp("203.0.113.7", "prefix"), "203.0.113.0/24");
  assert.equal(redactIp("::ffff:203.0.113.7", "prefix"), "203.0.113.0/24");
  assert.equal(redactIp("2001:db8:1234:5678::1", "prefix"), "2001:db8:1234::/48");
  assert.equal(redactIp("2001:db8::1", "prefix"), "2001:db8:0::/48");
  assert.equal(redactIp("::1", "prefix"), "0:0:0::/48");
  assert.equal(redactIp("fe80::1%en0", "prefix"), "fe80:0:0::/48");
  assert.equal(redactIp("203.0.113.7", "none"), undefined);
  assert.equal(redactIp("203.0.113.7", "full"), "203.0.113.7");
  assert.equal(redactIp("", "full"), undefined);
});

test("trustProxy reads only the last X-Forwarded-For hop", async () => {
  const xff = { "X-Forwarded-For": "198.51.100.9, 203.0.113.7" };
  const run = async (trustProxy: boolean) => {
    const h = await start(config({ authFailures: 2 }, { trustProxy, log: { level: "info", ip: "full" } }));
    const unknown = newRoute().id;
    const r = newRoute();
    const q = { role: "server", serverId: r.id, v: "2" };
    try {
      await dial(h.port, { role: "client", serverId: unknown, v: "2" }, xff);
      const ip = JSON.parse(h.logs[0]).ip;
      // Two failures behind one proxy hop block that hop, not other hops.
      await dial(h.port, q, { ...serverHeaders(r.secret, "bad"), ...xff });
      await dial(h.port, q, { ...serverHeaders(r.secret, "bad"), ...xff });
      const other = (await dial(h.port, q, { ...serverHeaders(r.secret), "X-Forwarded-For": "203.0.113.8" })).status;
      closeAll();
      return { ip, other };
    } finally {
      await h.close();
    }
  };
  const trusted = await run(true);
  assert.equal(trusted.ip, "203.0.113.7");
  assert.equal(trusted.other, undefined, "a different hop is not blocked");
  const direct = await run(false);
  assert.match(direct.ip, /127\.0\.0\.1$/);
  assert.equal(direct.other, 429, "without trustProxy the header is ignored");
});
