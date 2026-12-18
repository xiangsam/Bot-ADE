// The hub's links to its machines when things go wrong: the relay's 401 or 503 on a reconnect,
// a route that went away (rekey, rotate-route), a Remove that can't reach the machine, pairing a
// machine again, many machines dialing at once, images cut off or not images at all, and names
// that only an object's prototype has.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { b64url, generateKeypair } from "../../src/remote/channel.ts";
import { Hub } from "../../src/remote/hub.ts";
import { encodeLink } from "../../src/remote/pairing.ts";
import { readJson } from "../../src/remote/store.ts";
import { FakeMachine, makeHub, record, state, tick, until } from "./hubkit.ts";

const agent = (id: string, o: any = {}) => ({ id, title: id, terminal: "t1", provider: "claude", state: "idle", turn: 1, cwd: "/home/ade/app", project: "app", ...o });

async function online(k: ReturnType<typeof makeHub>, slug = "buildbox") {
  await until(() => state(k, slug) === "online", 3_000, `${slug} online`);
  await tick(10);
}

const machine = (k: ReturnType<typeof makeHub>, slug = "buildbox") => k.hub.machines().find((m) => m.slug === slug)!;

test("the relay's 401 on a reconnect is not a revocation: offline, tried again, and back online", async () => {
  const box = new FakeMachine();
  const k = makeHub({ recs: [record("buildbox")], machines: { buildbox: box }, timing: { revokeAfterMs: 60_000 } });
  try {
    await online(k);
    // A relay restart: the route is back before the machine has re-admitted this Mac's token.
    box.refuse = "unauthorized";
    box.refuseStatus = 401;
    box.tunnel!.close(1012, "");
    await until(() => box.targets.length >= 4, 3_000, "tried again");
    assert.equal(state(k, "buildbox"), "offline");
    assert.match(machine(k).error ?? "", /Trying again/);
    box.refuse = null;
    box.refuseStatus = undefined;
    await online(k);
    assert.equal(readJson<any[]>(join(k.home, "remote", "machines.json"), [])[0].revoked, undefined);
  } finally {
    await k.done();
  }
});

test("401s that keep coming over time do mean revoked; revoked is kept, and not dialed again on the next start", async () => {
  const box = new FakeMachine();
  const k = makeHub({ recs: [record("buildbox")], machines: { buildbox: box }, timing: { unauthMs: [20, 40], revokeAfterMs: 50 } });
  try {
    await online(k);
    box.refuse = "unauthorized";
    box.refuseStatus = 401;
    const t0 = Date.now();
    box.tunnel!.close(1012, "");
    await until(() => state(k, "buildbox") === "revoked", 3_000, "revoked");
    assert.ok(Date.now() - t0 >= 50, "not before revokeAfterMs");
    assert.ok(box.targets.length >= 4, "after more 401s than unauthMs");
    const path = join(k.home, "remote", "machines.json");
    assert.equal(readJson<any[]>(path, [])[0].revoked, true);
    // A core started again shows it revoked and leaves the relay alone.
    let dials = 0;
    const again = new Hub({ mgr: { list: () => [], followRemote: () => {} } as any, local: {}, home: k.home, emit: () => {}, log: () => {}, connect: async () => (dials++, Promise.reject(new Error("no"))), timing: { staggerMs: 0 } });
    await tick(50);
    assert.equal(again.machines()[1].state, "revoked");
    assert.match(again.machines()[1].error ?? "", /revoked this Mac's access/);
    assert.equal(dials, 0);
    await again.stop();
    // Reconnect after the machine said so: one more 401 is enough.
    const n = box.targets.length;
    await k.hub.request("machines.reconnect", { slug: "buildbox" }, "app");
    await until(() => box.targets.length === n + 1 && state(k, "buildbox") === "revoked");
    await tick(100);
    assert.equal(box.targets.length, n + 1, "no retry");
  } finally {
    await k.done();
  }
});

test("a 503 (the route is starting) is tried again", async () => {
  const box = new FakeMachine();
  const k = makeHub({ recs: [record("buildbox")], machines: { buildbox: box } });
  try {
    await online(k);
    box.refuse = "route_starting";
    box.tunnel!.close(1012, "");
    await until(() => box.targets.length >= 3, 3_000, "tried again");
    assert.equal(state(k, "buildbox"), "offline");
    box.refuse = null;
    await online(k);
  } finally {
    await k.done();
  }
});

test("a route gone for long (rekey, rotate-route) says so; Remove then forgets it here without hanging", async () => {
  const box = new FakeMachine();
  const k = makeHub({ recs: [record("buildbox")], machines: { buildbox: box }, timing: { routeGoneMs: 60, removeMs: 100 } });
  try {
    await online(k);
    box.refuse = "route_offline";
    box.tunnel!.close(1012, "");
    await until(() => /serve rekey/.test(machine(k).error ?? ""), 3_000, "the rekey hint");
    assert.match(machine(k).error!, /remove it here and pair it again/);
    assert.equal(state(k, "buildbox"), "offline");
    const r = await k.hub.request("machines.remove", { slug: "buildbox" }, "app");
    assert.deepEqual(r, { removed: true, pending: true });
    assert.equal(state(k, "buildbox"), "removing");
    await until(() => !k.hub.machines().some((m) => m.slug === "buildbox"), 3_000, "forgotten");
    assert.match(k.of("notice").at(-1).text, /couldn't reach it.*serve devices rm d_0000beef/);
    assert.deepEqual(readJson<any[]>(join(k.home, "remote", "machines.json"), [null]), []);
  } finally {
    await k.done();
  }
});

test("a tombstone left by an earlier run is forgotten after removeMs too", async () => {
  const k = makeHub({ recs: [record("gone", { removing: true })], timing: { removeMs: 50 } });
  try {
    assert.equal(state(k, "gone"), "removing");
    await until(() => !k.hub.machines().some((m) => m.slug === "gone"), 3_000, "forgotten");
    assert.ok(k.of("notice").some((n) => /serve devices rm/.test(n.text)));
  } finally {
    await k.done();
  }
});

test("pairing a revoked machine again takes its place: one entry, its agents once", async () => {
  const dk = generateKeypair();
  const sid = "Q".repeat(43);
  const box = new FakeMachine({ "agents.list": () => [agent("a1")] });
  const rec = record("box", { dk: b64url(dk.pub), sid, name: "Box" });
  const k = makeHub({ recs: [rec], machines: { box }, bySid: { [sid]: box } });
  try {
    await online(k, "box");
    box.tunnel!.close(4009, "revoked");
    await until(() => state(k, "box") === "revoked");
    box.methods["tunnel.hello"] = () => ({ proto: 1, minProto: 1, core: "0.1.0", os: "linux", arch: "x64", host: "h", home: "/home/ade", hcConnected: true, caps: {}, device: "d_22222222", relayToken: "RT-new" });
    const link = encodeLink({ v: 1, name: "box", sid, dk: b64url(dk.pub), relay: rec.relay, pt: "PT", ct: "CT", exp: Date.now() + 60_000 });
    const m: any = await k.hub.request("machines.pair", { link }, "app");
    assert.equal(m.slug, "box");
    assert.equal(m.name, "Box");
    assert.equal(m.state, "online");
    const recs = readJson<any[]>(join(k.home, "remote", "machines.json"), []);
    assert.equal(recs.length, 1);
    assert.equal(recs[0].revoked, undefined);
    assert.equal(recs[0].relayToken, "RT-new");
    const list: any = await k.hub.request("agents.list", {}, "app");
    assert.deepEqual(list.map((a: any) => a.id), ["l1", "box:a1"]);
  } finally {
    await k.done();
  }
});

test("two pairings in flight for machines with the same name get their own slugs", async () => {
  const [a, b] = [new FakeMachine(), new FakeMachine()];
  for (const [f, dev] of [[a, "d_aaaaaaaa"], [b, "d_bbbbbbbb"]] as const) {
    const hello = f.methods["tunnel.hello"];
    f.methods["tunnel.hello"] = async (p) => {
      await tick(30);
      return { ...(hello(p) as any), device: dev, relayToken: `RT-${dev}` };
    };
  }
  const k = makeHub({ bySid: { ["A".repeat(43)]: a, ["B".repeat(43)]: b } });
  const link = (sid: string) => encodeLink({ v: 1, name: "ubuntu", sid, dk: b64url(generateKeypair().pub), relay: { endpoint: "relay.example.net:7440", useTls: false }, pt: "PT", ct: "CT", exp: Date.now() + 60_000 });
  try {
    const [m1, m2]: any[] = await Promise.all([k.hub.request("machines.pair", { link: link("A".repeat(43)) }, "app"), k.hub.request("machines.pair", { link: link("B".repeat(43)) }, "app")]);
    assert.deepEqual([m1.slug, m2.slug].sort(), ["ubuntu", "ubuntu-2"]);
    assert.equal(readJson<any[]>(join(k.home, "remote", "machines.json"), []).length, 2);
  } finally {
    await k.done();
  }
});

test("many machines at start are dialed spread out, not all at once", async () => {
  const slugs = ["m1", "m2", "m3", "m4", "m5", "m6"];
  const machines = Object.fromEntries(slugs.map((s) => [s, new FakeMachine()]));
  const k = makeHub({ recs: slugs.map((s) => record(s)), machines, timing: { staggerMs: 40 } });
  try {
    for (const s of slugs) await online(k, s);
    const at = slugs.map((s) => machines[s].dialedAt[0]).sort((x, y) => x - y);
    assert.ok(at.at(-1)! - at[0] >= 150, `spread over ${at.at(-1)! - at[0]} ms`);
  } finally {
    await k.done();
  }
});

test("images: a path that isn't an image's is never fetched; one cut off by a disconnect is fetched again", async () => {
  const png = Buffer.from("png bytes");
  let hang = true;
  const box = new FakeMachine({
    "chat.open": () => ({ items: [{ id: "u1", kind: "user", text: "x", imagePaths: ["/x/shot.term", "/x/a.png"] }], more: 0, agent: agent("a1") }),
    "images.get": () => (hang ? new Promise(() => {}) : { data: png.toString("base64"), total: png.length }),
  });
  const k = makeHub({ recs: [record("buildbox")], machines: { buildbox: box } });
  try {
    await online(k);
    const r: any = await k.hub.request("chat.open", { id: "buildbox:a1" }, "app");
    assert.deepEqual(r.items[0].imagePaths, ["", ""]);
    await until(() => box.names().includes("images.get"));
    assert.deepEqual(box.calls.filter((c) => c.m === "images.get").map((c) => c.p.path), ["/x/a.png"]);
    // The tunnel closes mid-fetch.
    hang = false;
    box.tunnel!.close(1012, "");
    await online(k);
    await until(() => k.of("chat.items").length > 0, 3_000, "the image after the reconnect");
    const paths = k.of("chat.items").at(-1).items[0].imagePaths;
    assert.equal(paths[0], "");
    assert.match(paths[1], /\/remote\/cache\/buildbox\/[0-9a-f]{64}\.png$/);
    assert.deepEqual(readdirSync(join(k.home, "remote", "cache", "buildbox")).filter((n) => !n.endsWith(".png")), []);
    assert.equal(box.calls.filter((c) => c.m === "images.get" && c.p.path === "/x/shot.term").length, 0);
    assert.ok(existsSync(paths[1]));
  } finally {
    await k.done();
  }
});

test("names only Object.prototype has are no method and no event", async () => {
  const box = new FakeMachine();
  const k = makeHub({ recs: [record("buildbox")], machines: { buildbox: box } });
  try {
    await online(k);
    for (const m of ["constructor", "toString", "__proto__", "hasOwnProperty"]) {
      await assert.rejects(k.hub.request(m, { machine: "buildbox" }, "app"), (e: any) => e.kind === "unknown_method", m);
    }
    assert.equal(box.names().filter((m) => !["tunnel.hello", "agents.list", "worktrees.list"].includes(m)).length, 0);
    for (const ev of ["constructor", "isPrototypeOf", "__proto__", "toString"]) box.emit(ev, { id: "x" });
    box.emit("turns", { id: "a1" });
    await until(() => k.of("turns").length === 1);
    for (const ev of ["constructor", "isPrototypeOf", "__proto__", "toString"]) assert.equal(k.of(ev).length, 0, ev);
    assert.ok(k.logs.some((l) => /dropped event constructor/.test(l)));
  } finally {
    await k.done();
  }
});
