import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import WebSocket from "ws";
import { createHash } from "node:crypto";
import { almaHash, almaProof } from "../src/alma.ts";
import type { Limits } from "../src/limits.ts";
import { client, closeAll, config, control, data, must, newRoute, newToken, OP_TOKEN, sleep, start, until } from "./helpers.ts";

interface P { ws: WebSocket; said: any[]; closed: number | null }
function open(url: string, headers: Record<string, string> = {}): Promise<P | { status: number; offline: boolean }> {
  const ws = new WebSocket(url, { headers, perMessageDeflate: false });
  const p: P = { ws, said: [], closed: null };
  ws.on("message", (d, binary) => p.said.push(binary ? d : String(d)));
  ws.on("close", (code) => (p.closed = code));
  return new Promise((ok, no) => {
    ws.on("open", () => ok(p));
    ws.on("unexpected-response", (_q, r) => (ok({ status: r.statusCode!, offline: r.headers["x-alma-tunnel-offline"] === "1" }), ws.terminate()));
    ws.on("error", (e) => no(e));
  });
}
const newPairing = () => {
  const token = randomBytes(16).toString("base64url");
  return { token, hash: almaHash(token) };
};
const proof = (key: string, hash: string, ms: number) => almaProof(createHash("sha256").update(key).digest(), hash, ms);
/** The relay's clock in these tests (helpers.ts). */
const T = 1_800_000_000_000;
const agent = (port: number, hash: string, key: string | null = OP_TOKEN, ms = T) => open(`ws://127.0.0.1:${port}/agent?th=${hash}`, key ? { "X-Ade-Relay-Proof": proof(key, hash, ms) } : {});
const phone = (port: number, token: string) => open(`ws://127.0.0.1:${port}/c/${token}/__alma_e2e__`) as Promise<P>;
const frames = (m: P, t: string) => m.said.map((x) => JSON.parse(x)).filter((x) => x.t === t);
async function mac(port: number, hash: string, o: { answer?: boolean } = {}): Promise<P> {
  const m = (await agent(port, hash)) as P;
  if (o.answer !== false) m.ws.on("message", (d) => { const f = JSON.parse(String(d)); if (f.t === "wopen") m.ws.send(JSON.stringify({ t: "wopened", id: f.id })); });
  m.ws.send(JSON.stringify({ t: "register", tokenHash: hash }));
  await until(() => frames(m, "registered").length === 1);
  return m;
}
async function up(limits: Partial<Limits> = {}, o = {}) {
  const h = await start(config({ ipUpgradeBurst: 1000, ...limits }), o);
  return { ...h, h, pair: newPairing() };
}

test("a Mac needs the operator token, before it has a socket", async () => {
  const { h, port, pair } = await up();
  try {
    assert.deepEqual(await agent(port, pair.hash, null), { status: 401, offline: false });
    assert.equal(((await agent(port, pair.hash, "wrong")) as any).status, 401);
    assert.equal(((await agent(port, "short")) as any).status, 400);
    const other = newPairing();
    const put = (p: string) => open(`ws://127.0.0.1:${port}/agent?th=${pair.hash}`, { "X-Ade-Relay-Proof": p }) as any;
    assert.equal((await put(proof(OP_TOKEN, other.hash, T))).status, 401, "one for another pairing");
    assert.equal((await put(proof(OP_TOKEN, pair.hash, T - 11 * 60_000))).status, 401, "one from before");
    const m = (await agent(port, pair.hash)) as P;
    m.ws.send(JSON.stringify({ t: "register", tokenHash: other.hash }));
    await until(() => m.closed === 4002);
    assert.equal(((await phone(port, other.token)) as any).status, 502, "nor may it take another's place");
    await agent(port, pair.hash, "wrong");
    assert.equal(((await agent(port, pair.hash, "wrong")) as any).status, 429);
    assert.equal((await (await fetch(`http://127.0.0.1:${port}/health`)).json()).features.includes("alma"), true);
  } finally {
    await h.close();
  }
});

test("a phone whose Mac is away hears so; other addresses are nothing here", async () => {
  const { h, port, pair, logs } = await up();
  try {
    const here = (what = "presence") => fetch(`http://127.0.0.1:${port}/c/${pair.token}/__alma_${what}__`);
    let r = await here();
    assert.deepEqual([r.status, r.headers.get("x-alma-tunnel-offline")], [502, "1"]);
    assert.deepEqual(await phone(port, pair.token), { status: 502, offline: true });
    const m = await mac(port, pair.hash);
    r = await here();
    assert.deepEqual([r.status, r.headers.get("x-alma-tunnel-offline")], [204, null]);
    assert.equal((await fetch(`http://127.0.0.1:${port}/c/${pair.token}/api/health`)).status, 404, "nothing in the clear");
    assert.equal(((await open(`ws://127.0.0.1:${port}/c/${pair.token}/ws/herdr`)) as any).status, 404);
    m.ws.close();
    await until(() => m.closed !== null);
    await sleep(20);
    assert.equal((await here()).status, 502);
    assert.ok(!logs.join().includes(pair.token) && !logs.join().includes(pair.hash) && !logs.join().includes(OP_TOKEN));
  } finally {
    await h.close();
  }
});

test("messages pass whole, both ways, each phone its own; one said early waits", async () => {
  const { h, port, pair } = await up();
  try {
    const m = await mac(port, pair.hash, { answer: false });
    const [a, b] = [await phone(port, pair.token), await phone(port, pair.token)];
    a.ws.send("hi");
    a.ws.send(Buffer.from([0, 255, 1]));
    await until(() => frames(m, "wopen").length === 2);
    await sleep(30);
    assert.equal(frames(m, "wmsg").length, 0);
    const [ia, ib] = frames(m, "wopen").map((f) => f.id);
    assert.equal(frames(m, "wopen")[0].path, "/__alma_e2e__");
    for (const id of [ia, ib]) m.ws.send(JSON.stringify({ t: "wopened", id }));
    await until(() => frames(m, "wmsg").length === 2);
    assert.deepEqual(frames(m, "wmsg"), [{ t: "wmsg", id: ia, s: "hi" }, { t: "wmsg", id: ia, b: "AP8B" }]);
    const big = randomBytes(9 << 20);
    b.ws.send(big);
    await until(() => frames(m, "wmsg").length === 3, 8000);
    assert.ok(Buffer.from(frames(m, "wmsg")[2].b, "base64").equals(big), "an upload's piece, over the 1 MiB of a daemon's frame");
    m.ws.send(JSON.stringify({ t: "wmsg", id: ib, s: "yo" }));
    m.ws.send(JSON.stringify({ t: "wmsg", id: ib, b: "AP8B" }));
    await until(() => b.said.length === 2);
    assert.deepEqual([b.said[0], [...b.said[1]], a.said.length], ["yo", [0, 255, 1], 0]);
    a.ws.close();
    await until(() => frames(m, "wclose").some((f) => f.id === ia));
    m.ws.send(JSON.stringify({ t: "wclose", id: ib, code: 1000 }));
    await until(() => b.closed === 1000);
  } finally {
    await h.close();
  }
});

test("a Mac that dials again takes over; its phones dial again; one past the limit pushes out the quietest", async () => {
  const { h, port, pair, clock } = await up({ clientsPerRoute: 2 });
  try {
    const old = await mac(port, pair.hash);
    const a = await phone(port, pair.token);
    clock.t += 1000;
    const b = await phone(port, pair.token);
    clock.t += 1000;
    a.ws.send("still here");
    await until(() => frames(old, "wmsg").length === 1);
    const c = await phone(port, pair.token);
    await until(() => b.closed === 1013);
    assert.deepEqual([a.closed, c.closed], [null, null]);
    const now = await mac(port, pair.hash);
    await until(() => old.closed === 4000 && a.closed === 1012 && c.closed === 1012);
    const d = await phone(port, pair.token);
    d.ws.send("x");
    await until(() => frames(now, "wmsg").length === 1);
  } finally {
    await h.close();
  }
});

test("a phone that stops reading is let go, and the others and the Mac go on", async () => {
  const { h, port, pair, clock } = await up({ highWaterBytes: 64 << 10, stallMs: 5000 });
  try {
    const m = await mac(port, pair.hash);
    const [slow, ok] = [await phone(port, pair.token), await phone(port, pair.token)];
    await until(() => frames(m, "wopen").length === 2);
    const [is, io] = frames(m, "wopen").map((f) => f.id);
    slow.ws.pause();
    const part = randomBytes(1 << 20).toString("base64");
    for (let i = 0; i < 12; i++) m.ws.send(JSON.stringify({ t: "wmsg", id: is, b: part }));
    m.ws.send(JSON.stringify({ t: "wmsg", id: io, s: "you too" }));
    await sleep(300);
    clock.t += 6000;
    await until(() => ok.said.includes("you too"), 5000);
    await until(() => frames(m, "wclose").some((f) => f.id === is));
    assert.equal(ok.closed, null);
    // One that catches up stays.
    ok.ws.pause();
    for (let i = 0; i < 6; i++) m.ws.send(JSON.stringify({ t: "wmsg", id: io, b: part }));
    await sleep(100);
    ok.ws.resume();
    await until(() => ok.said.length === 7, 5000);
    clock.t += 6000;
    await sleep(50);
    assert.deepEqual([ok.closed, m.closed], [null, null]);
  } finally {
    await h.close();
  }
});

test("a peer that answers no ping goes", async () => {
  const { h, port, pair, clock } = await up({}, { pingMs: 1000 });
  try {
    const m = await mac(port, pair.hash);
    const dead = await phone(port, pair.token);
    const live = await phone(port, pair.token);
    dead.ws.pause();
    for (let i = 0; i < 4; i++) {
      clock.t += 1000;
      await sleep(60);
    }
    await until(() => frames(m, "wclose").length === 1);
    assert.deepEqual([live.closed, m.closed], [null, null]);
  } finally {
    await h.close();
  }
});

test("the same relay, both kinds at once: a machine's link and a phone's", async () => {
  const { h, port, pair } = await up();
  const r = newRoute(), t = newToken();
  try {
    const m = await mac(port, pair.hash);
    const p = await phone(port, pair.token);
    const ctl = await control(port, r, [t.hash]);
    const c = await must(client(port, r.id, t.token));
    const d = await must(data(port, r, (await ctl.peer.nextJson()).connectionId));
    p.ws.send("from the phone");
    c.ws.send("from the hub");
    assert.equal((await d.next()).data.toString(), "from the hub");
    await until(() => frames(m, "wmsg").length === 1);
    m.ws.terminate();
    await until(() => p.closed === 1012);
    d.ws.send("still");
    assert.equal((await c.next()).data.toString(), "still", "one going leaves the other be");
    closeAll(ctl.peer, c, d);
  } finally {
    await h.close();
  }
});
