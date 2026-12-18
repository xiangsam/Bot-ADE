import { test } from "node:test";
import assert from "node:assert/strict";
import { checkHello, memoryFrames, RemoteError, Tunnel, type HelloReply } from "../../src/remote/tunnel.ts";

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
async function until(f: () => boolean, ms = 3000) {
  const end = Date.now() + ms;
  while (!f()) {
    if (Date.now() > end) throw new Error("timed out waiting");
    await tick(2);
  }
}

function pair(o: { extra?: [() => number, () => number]; daemon?: Partial<ConstructorParameters<typeof Tunnel>[1]>; hub?: Partial<ConstructorParameters<typeof Tunnel>[1]> } = {}) {
  const [a, b] = memoryFrames({ extra: o.extra });
  const hub = new Tunnel(a, { role: "hub", pingMs: 60_000, ...o.hub });
  const daemon = new Tunnel(b, { role: "daemon", ...o.daemon });
  return { hub, daemon };
}

test("requests, replies, errors, events and notifies round-trip", async () => {
  const { hub, daemon } = pair();
  const notes: unknown[] = [];
  daemon.onRequest(async (m, p) => {
    if (m === "boom") throw Object.assign(new Error("nope"), { kind: "not_found" });
    return { m, p };
  });
  daemon.onNotify((m, p) => notes.push([m, p]));
  const events: unknown[] = [];
  hub.onEvent((ev, d) => events.push([ev, d]));
  assert.deepEqual(await hub.call("agents.list", { a: 1 }), { m: "agents.list", p: { a: 1 } });
  await assert.rejects(hub.call("boom"), (e: RemoteError) => e instanceof RemoteError && e.kind === "not_found" && e.message === "nope");
  hub.notify("term.input", { stream: "s", data: "x" });
  daemon.emit("agents", { agents: [] });
  await until(() => notes.length === 1 && events.length === 1);
  assert.deepEqual(notes[0], ["term.input", { stream: "s", data: "x" }]);
  assert.deepEqual(events[0], ["agents", { agents: [] }]);
  // The ping is answered by the tunnel itself.
  assert.deepEqual(await hub.call("tunnel.ping", { t: 5 }), { t: 5 });
  hub.close();
});

test("a reply overtakes 5 MiB of queued terminal output", async () => {
  let slow = 0;
  const { hub, daemon } = pair({ extra: [() => 0, () => slow], daemon: { streamQueueBytes: 8 << 20 } });
  daemon.onRequest(async () => "pong");
  const order: string[] = [];
  hub.onEvent((ev) => order.push(ev));
  slow = 5 << 20; // the hub reads slowly: output waits behind the soft limit
  const chunk = "x".repeat(64 * 1024);
  for (let i = 0; i < 80; i++) daemon.emit("term.data", { stream: "s1", data: chunk });
  await tick(30);
  const r = hub.call("q").then(() => order.push("reply"));
  await r;
  assert.equal(order[0], "reply", "the reply came before any output");
  slow = 0;
  await until(() => order.filter((e) => e === "term.data").length >= 80);
  hub.close();
});

test("output waits above the soft limit, events above the hard one", async () => {
  let buffered = 0;
  const { hub, daemon } = pair({ extra: [() => 0, () => buffered], daemon: { softHighWater: 1000, hardHighWater: 2000 } });
  const got: string[] = [];
  hub.onEvent((ev) => got.push(ev));
  buffered = 1500;
  daemon.emit("term.data", { stream: "s", data: "hello" });
  daemon.emit("agents", { agents: [] });
  await tick(60);
  assert.deepEqual(got, ["agents"], "the event went, the output waited");
  buffered = 2500;
  daemon.emit("worktrees", {});
  await tick(60);
  assert.deepEqual(got, ["agents"]);
  buffered = 0;
  await until(() => got.length === 3);
  assert.deepEqual(got, ["agents", "worktrees", "term.data"]);
  hub.close();
});

test("a stream queue over its limit: reset, then the snapshot, then new output", async () => {
  let buffered = 0;
  const { hub, daemon } = pair({ extra: [() => 0, () => buffered], daemon: { streamQueueBytes: 1 << 20 } });
  const got: [string, any][] = [];
  hub.onEvent((ev, d) => got.push([ev, d]));
  daemon.onStreamOverflow((stream) => {
    // Covered by the snapshot: dropped while the screen is read.
    daemon.emit("term.data", { stream, data: "lost" });
    setTimeout(() => daemon.resetStream(stream, "SCREEN"), 5);
  });
  buffered = 10 << 20;
  const chunk = "y".repeat(256 * 1024);
  for (let i = 0; i < 5; i++) daemon.emit("term.data", { stream: "s", data: chunk });
  await tick(30);
  daemon.emit("term.data", { stream: "s", data: "after" });
  buffered = 0;
  await until(() => got.some(([, d]) => d.data?.endsWith("after")));
  // Nothing of the old output, then the reset, then the snapshot and what followed (one batch).
  assert.equal(got[0][0], "term.reset");
  assert.equal(got.slice(1).map(([, d]) => d.data).join(""), "SCREENafter");
  hub.close();
});

test("terminal output is cut into events of at most 64K characters, and a closed stream's close comes after its output", async () => {
  const { hub, daemon } = pair();
  const got: [string, any][] = [];
  hub.onEvent((ev, d) => got.push([ev, d]));
  daemon.emit("term.data", { stream: "s", data: "z".repeat(150_000) });
  daemon.emit("term.closed", { stream: "s", reason: "exit" });
  await until(() => got.some(([ev]) => ev === "term.closed"));
  assert.deepEqual(got.map(([ev, d]) => (ev === "term.data" ? d.data.length : ev)), [65536, 65536, 150_000 - 131072, "term.closed"]);
});

test("no frame for deadMs closes the tunnel, and pending calls fail machine_offline", async () => {
  const [a, b] = memoryFrames();
  b.onFrame(() => {}); // a peer that never answers
  const hub = new Tunnel(a, { role: "hub", pingMs: 20, deadMs: 120 });
  const closed = new Promise<number>((r) => hub.onClose((c) => r(c)));
  const call = hub.call("agents.list");
  await assert.rejects(call, (e: RemoteError) => e.kind === "machine_offline");
  assert.equal(await closed, 1001);
  assert.ok(hub.closed);
  await assert.rejects(hub.call("x"), (e: RemoteError) => e.kind === "machine_offline");
});

test("pings measure the round trip", async () => {
  const { hub, daemon } = pair({ hub: { pingMs: 15 } });
  await until(() => hub.rttMs !== undefined);
  assert.ok(hub.rttMs! >= 0);
  hub.close();
  await until(() => daemon.closed);
});

test("a peer's close reaches both ends", async () => {
  const { hub, daemon } = pair();
  const codes: number[] = [];
  hub.onClose((c) => codes.push(c));
  daemon.onClose((c) => codes.push(c));
  daemon.close(4009, "revoked");
  await until(() => codes.length === 2);
  assert.deepEqual(codes, [4009, 4009]);
});

test("a reply over 8 MiB becomes too_large", async () => {
  const { hub, daemon } = pair();
  daemon.onRequest(async () => "x".repeat(9 << 20));
  await assert.rejects(hub.call("chat.output"), (e: RemoteError) => e.kind === "too_large");
  hub.close();
});

test("a version mismatch shows up to the caller", async () => {
  const { hub, daemon } = pair();
  const base: HelloReply = { proto: 1, minProto: 1, core: "0.1.0", os: "linux", arch: "x64", host: "h", home: "/home/ade", hcConnected: true, caps: { reveal: false, openIn: false, pickers: false, clipboard: false }, device: "d_00000000" };
  daemon.onRequest(async () => ({ ...base, proto: 3, minProto: 2, core: "9.0.0" }));
  const r = await hub.call<HelloReply>("tunnel.hello", { proto: 1, minProto: 1, core: "0.1.0" });
  assert.throws(() => checkHello(r, "buildbox"), (e: RemoteError) => e.kind === "incompatible" && /this Mac/.test(e.message));
  assert.throws(() => checkHello({ ...base, proto: 0, minProto: 0, core: "0.0.1" }, "buildbox"), (e: RemoteError) => e.kind === "incompatible" && /on buildbox/.test(e.message));
  assert.equal(checkHello(base).device, "d_00000000");
  hub.close();
});

test("an event backlog over the limit closes with 1013", async () => {
  const { hub, daemon } = pair({ extra: [() => 0, () => 1 << 30], daemon: { eventQueueLimit: 4096 } });
  const codes: number[] = [];
  daemon.onClose((c) => codes.push(c));
  for (let i = 0; i < 10; i++) daemon.emit("agents", { agents: ["x".repeat(1000)] });
  await until(() => codes.length === 1);
  assert.equal(codes[0], 1013);
  assert.ok(hub);
});

/** A daemon tunnel and a bare hub end: what reached the hub, and acks sent by hand. */
function bareHub(o: Partial<ConstructorParameters<typeof Tunnel>[1]> = {}) {
  const [a, b] = memoryFrames();
  const daemon = new Tunnel(b, { role: "daemon", ...o });
  const got: any[] = [];
  let chars = 0;
  a.onFrame((t) => {
    chars += t.length;
    got.push(JSON.parse(t));
  });
  const ack = (n: number) => a.sendFrame(JSON.stringify({ m: "tunnel.ack", p: { n } }));
  return { daemon, got, ack, chars: () => chars, end: a };
}
const immediates = async (n = 4) => {
  for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r));
};

test("a hub that acknowledges holds the daemon to the flow window, and its acks let more through", async () => {
  const { daemon, got, ack, chars } = bareHub({ flowWindow: 100_000 });
  ack(0); // the hub says it acknowledges
  await tick(5);
  const chunk = "x".repeat(16 * 1024);
  for (let i = 0; i < 64; i++) daemon.emit("term.data", { stream: "s1", data: chunk }); // 1 MiB
  await tick(60);
  const first = chars();
  assert.ok(first >= 100_000 && first < 100_000 + 70_000, `held to the window, got ${first}`);
  ack(first);
  await until(() => chars() > first + 90_000);
  // A hub that keeps acknowledging gets it all.
  await until(() => {
    ack(chars());
    return got.filter((m) => m.ev === "term.data").reduce((n, m) => n + m.d.data.length, 0) === 64 * chunk.length;
  });
  daemon.close();
});

test("a peer that never acknowledges is never held up (no window without an ack)", async () => {
  const { daemon, got } = bareHub({ flowWindow: 10_000 });
  daemon.emit("term.data", { stream: "s", data: "y".repeat(200_000) });
  await until(() => got.filter((m) => m.ev === "term.data").reduce((n, m) => n + m.d.data.length, 0) === 200_000);
  daemon.close();
});

test("the stream being typed in goes ahead of bulk output, past a full window", async () => {
  const { daemon, got, ack } = bareHub({ flowWindow: 100_000 });
  ack(0);
  await tick(5);
  for (let i = 0; i < 32; i++) daemon.emit("term.data", { stream: "bulk", data: "b".repeat(32 * 1024) });
  await tick(40);
  daemon.emit("term.data", { stream: "other", data: "o" });
  daemon.prioritize("typed");
  daemon.emit("term.data", { stream: "typed", data: "echo" });
  await tick(40);
  const streams = got.filter((m) => m.ev === "term.data").map((m) => m.d.stream);
  assert.ok(streams.includes("typed"), "the echo went although the window is full");
  assert.ok(!streams.includes("other"), "other output waits for the window");
  daemon.close();
});

test("terminal output after a quiet spell goes at once; output close behind it is batched", async () => {
  const t = 1_000;
  const { daemon, got } = bareHub({ now: () => t });
  daemon.emit("term.data", { stream: "s", data: "a" });
  await immediates();
  assert.equal(got.length, 1, "no 16 ms wait for a lone echo");
  daemon.emit("term.data", { stream: "s", data: "b" });
  await immediates();
  assert.equal(got.length, 1, "within the batch window it waits");
  await until(() => got.length === 2);
  assert.equal(got[1].d.data, "b");
  daemon.close();
});

test("a stream that keeps overflowing is reset at most once a second", async () => {
  let buffered = 1 << 30;
  const [a, b] = memoryFrames({ extra: [() => 0, () => buffered] });
  const daemon = new Tunnel(b, { role: "daemon", streamQueueBytes: 1000 });
  a.onFrame(() => {});
  const overflows: number[] = [];
  daemon.onStreamOverflow((stream) => {
    overflows.push(Date.now());
    daemon.resetStream(stream, "SCREEN");
  });
  const flood = setInterval(() => {
    for (let i = 0; i < 5; i++) daemon.emit("term.data", { stream: "s", data: "z".repeat(400) });
  }, 5);
  await tick(400);
  assert.equal(overflows.length, 1, "one reset, then the rest coalesced");
  await until(() => overflows.length === 2, 3_000);
  assert.ok(overflows[1] - overflows[0] >= 950, `${overflows[1] - overflows[0]} ms apart`);
  clearInterval(flood);
  buffered = 0;
  daemon.close();
});

test("the hub end acknowledges on its own: output well past the window gets through", async () => {
  const { hub, daemon } = pair({ daemon: { flowWindow: 100_000, streamQueueBytes: 8 << 20 } });
  let n = 0;
  hub.onEvent((ev, d) => {
    if (ev === "term.data") n += d.data.length;
  });
  for (let i = 0; i < 32; i++) daemon.emit("term.data", { stream: "s", data: "q".repeat(64 * 1024) });
  await until(() => n === 32 * 64 * 1024);
  hub.close();
});

test("a keystroke echo is not held behind a big reply: the reply goes as pieces, behind it", async () => {
  const { hub, daemon } = pair();
  await hub.call("tunnel.ping", { t: 1 }); // the hub says it takes pieces on the first frame back; the daemon answers
  await tick(10);
  const big = "é😀x".repeat(700_000); // ~2.8 Mi characters, surrogate pairs on piece edges
  daemon.onRequest(async (m) => {
    if (m !== "files.list") return null;
    // The reply is queued; then a key comes in and its echo goes out.
    queueMicrotask(() => {
      daemon.prioritize("s");
      daemon.emit("term.data", { stream: "s", data: "k" });
    });
    return { files: big };
  });
  const order: string[] = [];
  hub.onEvent((ev) => order.push(ev));
  const r = await hub.call<{ files: string }>("files.list").then((x) => (order.push("reply"), x));
  assert.equal(r.files, big, "the reply arrives whole and intact");
  assert.deepEqual(order, ["term.data", "reply"], "the echo came before the reply was done");
  hub.close();
});

test("events emitted after a big reply come after it", async () => {
  const { hub, daemon } = pair();
  await hub.call("tunnel.ping", { t: 1 }); // the hub says it takes pieces on the first frame back; the daemon answers
  await tick(10);
  daemon.onRequest(async (m) => {
    if (m !== "chat.open") return null;
    setImmediate(() => daemon.emit("chat.items", { n: 1 })); // once the reply is queued
    return { rows: "r".repeat(3 << 20) };
  });
  const order: string[] = [];
  hub.onEvent((ev) => order.push(ev));
  await hub.call("chat.open").then(() => order.push("reply"));
  await until(() => order.length === 2);
  assert.deepEqual(order, ["reply", "chat.items"]);
  hub.close();
});

test("a peer that never said it takes pieces gets a big reply whole", async () => {
  const { daemon, got, end } = bareHub();
  daemon.onRequest(async () => "z".repeat(200_000));
  end.sendFrame(JSON.stringify({ m: "tunnel.ack", p: { n: 0 } })); // an older hub: acks, no split
  end.sendFrame(JSON.stringify({ id: 1, m: "q", p: {} }));
  await until(() => got.some((m) => m.id === 1));
  assert.equal(got.find((m) => m.id === 1).r.length, 200_000);
  daemon.close();
});

test("pieces keep to the window: it grows while acks come back quickly, and shrinks once they queue", async () => {
  let t = 1_000;
  const [a, b] = memoryFrames();
  const daemon = new Tunnel(b, { role: "daemon", bulkWindow: 256 * 1024, now: () => t });
  const P = 64 * 1024;
  let pieceChars = 0;
  const said: any[] = [];
  a.onFrame((f) => {
    if (f.charCodeAt(0) <= 2) pieceChars += f.length - 1;
    else said.push(JSON.parse(f));
  });
  const ackEach = async (from: number, to: number) => {
    for (let n = from + P; n <= to; n += P) a.sendFrame(JSON.stringify({ m: "tunnel.ack", p: { n: 0, b: n } }));
    await tick(40);
  };
  daemon.onRequest(async () => "p".repeat(2 << 20));
  a.sendFrame(JSON.stringify({ m: "tunnel.ack", p: { n: 0, split: 1 } }));
  await until(() => said.some((m) => m.m === "tunnel.ack" && m.p.split === 1)); // the daemon answers in kind
  a.sendFrame(JSON.stringify({ id: 1, m: "q", p: {} }));
  await tick(60);
  assert.equal(pieceChars, 4 * P, "held to the first window without acks");
  // Acks as quick as can be: a piece more for each.
  await ackEach(0, 4 * P);
  assert.equal(pieceChars, 12 * P, "the window grew to 8 pieces");
  // Acks 100 ms slower than the quickest: pieces are queuing, the window shrinks (to 0.85 of it).
  t += 100;
  await ackEach(4 * P, 12 * P);
  assert.equal(pieceChars - 12 * P, 7 * P, "6.8 pieces' window: 7 in flight");
  daemon.close();
});
