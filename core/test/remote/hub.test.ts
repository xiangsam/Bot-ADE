// The hub against fake machines (stub methods behind a real Tunnel over memoryFrames): routing by
// the method table, merged agents, offline caches, reconnects, images, URLs, notices, sleep, and
// removal while offline.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { b64url, fingerprint, fromB64url, generateKeypair } from "../../src/remote/channel.ts";
import { METHODS } from "../../src/remote/ids.ts";
import { encodeLink } from "../../src/remote/pairing.ts";
import { readJson } from "../../src/remote/store.ts";
import { FakeMachine, makeHub, record, state, tick, until } from "./hubkit.ts";

const agent = (id: string, o: any = {}) => ({ id, title: id, terminal: "t1", provider: "claude", state: "idle", turn: 1, cwd: "/home/ade/app", project: "app", ...o });

async function online(k: ReturnType<typeof makeHub>, slug = "buildbox") {
  await until(() => state(k, slug) === "online", 3_000, `${slug} online`);
  await tick(10);
}

test("agents: this Mac's first, then each machine's, namespaced and tagged, in one full list", async () => {
  const box = new FakeMachine({ "agents.list": () => [agent("a1", { worktree: { id: "w1", branch: "b", repo: "/r", repoName: "r", path: "/p" } })] });
  const k = makeHub({ recs: [record("buildbox")], machines: { buildbox: box } });
  try {
    await online(k);
    const full = k.of("agents").filter((d) => d.full).at(-1);
    assert.deepEqual(full.agents.map((a: any) => [a.id, a.machine]), [["l1", "local"], ["buildbox:a1", "buildbox"]]);
    const a = full.agents[1];
    assert.equal(a.terminal, "buildbox/t1");
    assert.equal(a.worktree.id, "buildbox:w1");
    // A local full event is merged the same way; a remote partial passes rewritten.
    k.hub.localEvent("agents", { agents: [{ id: "l1" }, { id: "l2" }], full: true });
    assert.deepEqual(k.of("agents").at(-1).agents.map((x: any) => x.id), ["l1", "l2", "buildbox:a1"]);
    box.emit("agents", { agents: [agent("a2")] });
    await until(() => k.of("agents").at(-1).agents[0]?.id === "buildbox:a2");
    assert.equal(k.of("agents").at(-1).full, undefined);
    // agents.list answers the machine's agents as last heard at once, then asks it afresh: what
    // changed comes as a full agents event.
    const list: any = await k.hub.request("agents.list", {}, "app");
    assert.deepEqual(list.map((x: any) => x.id), ["l1", "buildbox:a1", "buildbox:a2"]);
    await until(() => k.of("agents").at(-1).full && k.of("agents").at(-1).agents.length === 2);
    assert.deepEqual(k.of("agents").at(-1).agents.map((x: any) => x.id), ["l1", "buildbox:a1"]);
  } finally {
    await k.done();
  }
});

test("offline: the machine's agents stay, marked; F methods answer from the cache; calls get machine_offline", async () => {
  const box = new FakeMachine({ "agents.list": () => [agent("a1")], "bot.overview": () => [{ id: "a1", title: "x" }] });
  const k = makeHub({ recs: [record("buildbox")], machines: { buildbox: box }, local: { "agents.list": () => [{ id: "l1" }], "bot.overview": () => [] } });
  try {
    await online(k);
    await k.hub.request("bot.overview", {}, "cli");
    box.refuse = "route_offline";
    box.tunnel!.close(1012, "");
    await until(() => state(k, "buildbox") === "offline");
    const full = k.of("agents").filter((d) => d.full).at(-1);
    assert.equal(full.agents[1].id, "buildbox:a1");
    assert.equal(full.agents[1].machineState, "offline");
    const list: any = await k.hub.request("agents.list", {}, "app");
    assert.equal(list[1].machineState, "offline");
    const ov: any = await k.hub.request("bot.overview", {}, "cli");
    assert.deepEqual(ov, [{ id: "buildbox:a1", title: "x", yours: false, machine: "buildbox", machineOffline: true }]);
    await assert.rejects(k.hub.request("agents.send", { id: "buildbox:a1", text: "hi" }, "app"), (e: any) => e.kind === "machine_offline" && /buildbox is offline/.test(e.message));
  } finally {
    await k.done();
  }
});

test("routing: every I and M row reaches the machine with its ids stripped; L and X refuse remote ids; the rest is denied", async () => {
  const box = new FakeMachine();
  // Any method answers null, except the few whose answer the hub reads.
  const fallback = new Proxy(box.methods, { get: (t, m: string) => t[m] ?? (() => null) });
  box.methods = fallback;
  box.methods["term.attach"] = () => ({ stream: "d9" });
  box.methods["chat.output"] = () => ({ text: "x", kept: true, total: 1 });
  box.methods["swarm.start"] = () => ({ agent: { id: "a7" } });
  const k = makeHub({ recs: [record("buildbox")], machines: { buildbox: box } });
  try {
    await online(k);
    let { stream } = (await k.hub.request("term.attach", { id: "buildbox:a1", cols: 80, rows: 24 }, "app")) as any;
    assert.equal(stream, "buildbox:1");
    for (const [m, spec] of Object.entries(METHODS)) {
      if (spec.route !== "I" && spec.route !== "M") continue;
      if (m === "term.attach") continue;
      const p: any = { text: "hello", task: "do it", provider: "claude", data: "", name: "f" };
      for (const [k2, kind] of Object.entries(spec.params ?? {})) p[k2] = kind === "S" ? stream : `buildbox:${kind}1`;
      if (spec.route === "M") p.machine = "buildbox";
      box.calls = [];
      await k.hub.request(m, p, "app");
      if (m === "term.detach") {
        assert.deepEqual(box.last(m), { stream: "d9" }, m);
        stream = ((await k.hub.request("term.attach", { id: "buildbox:a1", cols: 80, rows: 24 }, "app")) as any).stream;
        assert.equal(stream, "buildbox:2");
        continue;
      }
      const got = box.last(m);
      assert.ok(got, `${m} reached the machine`);
      assert.equal(got.machine, undefined, `${m} drops machine`);
      for (const [k2, kind] of Object.entries(spec.params ?? {})) assert.equal(got[k2], kind === "S" ? "d9" : `${kind}1`, `${m}.${k2}`);
    }
    for (const [m, spec] of Object.entries(METHODS)) {
      if (spec.route === "L" || spec.route === "X") {
        const p = spec.params ? Object.fromEntries(Object.keys(spec.params).map((x) => [x, "buildbox:z"])) : { machine: "buildbox" };
        await assert.rejects(k.hub.request(m, p, "app"), (e: any) => e.kind === "remote_unsupported", m);
      }
    }
    for (const m of ["nope", "tunnel.hello", "tunnel.revokeSelf", "images.get"]) await assert.rejects(k.hub.request(m, {}, "app"), (e: any) => e.kind === "unknown_method", m);
    await assert.rejects(k.hub.request("agents.send", { id: "elsewhere:a1" }, "app"), (e: any) => e.kind === "unknown_machine");
    await assert.rejects(k.hub.request("fs.reveal", { id: "buildbox:a1", worktree: "w1" }, "app"), (e: any) => e.kind === "bad_request");
    // A queue key passes as it is; a sub-agent key is a namespaced id.
    await k.hub.request("agents.unqueue", { id: "buildbox:a1", key: "q:1" }, "app");
    assert.deepEqual(box.last("agents.unqueue"), { id: "a1", key: "q:1" });
    await k.hub.request("chat.subagent.page", { key: "buildbox:a1/sub/r1" }, "app");
    assert.equal(box.last("chat.subagent.page").key, "a1/sub/r1");
  } finally {
    await k.done();
  }
});

test("local calls stay local and gain machine:\"local\" only on agents and worktrees", async () => {
  const k = makeHub({
    local: {
      "agents.list": () => [{ id: "l1" }],
      "agents.create": (p: any) => ({ id: "l9", cwd: p.cwd, machine: p.machine }),
      "worktrees.list": () => [{ id: "w1", agentId: "l1" }],
      "bot.overview": () => [{ id: "l1" }],
      hello: () => ({ version: "0.1.0" }),
    },
  });
  try {
    assert.deepEqual(await k.hub.request("agents.create", { cwd: "/x", machine: "local" }, "app"), { id: "l9", cwd: "/x", machine: "local" });
    assert.deepEqual(await k.hub.request("worktrees.list", {}, "app"), [{ id: "w1", agentId: "l1", machine: "local" }]);
    assert.deepEqual(await k.hub.request("bot.overview", {}, "cli"), [{ id: "l1" }]);
    const hello: any = await k.hub.request("hello", {}, "app");
    assert.deepEqual(hello.machines, [{ slug: "local", name: "Studio", state: "local", caps: { reveal: true, openIn: true, pickers: true, clipboard: true } }]);
  } finally {
    await k.done();
  }
});

test("agents.put over 4 MiB is too_large; a long chat.output is fetched in pages and put together", async () => {
  const long = "x".repeat(2_500_000);
  const box = new FakeMachine({
    "agents.put": () => ({ path: "/p" }),
    "chat.output": (p: any) => ({ text: long.slice(p.offset, p.offset + p.limit), kept: true, total: long.length }),
  });
  const k = makeHub({ recs: [record("buildbox")], machines: { buildbox: box } });
  try {
    await online(k);
    await assert.rejects(k.hub.request("agents.put", { id: "buildbox:a1", name: "f", data: "A".repeat((4 << 20) + 1) }, "app"), (e: any) => e.kind === "too_large");
    assert.equal(box.last("agents.put"), undefined);
    await assert.rejects(k.hub.request("agents.putChunk", { id: "buildbox:a1", upload: "0011223344556677", seq: 0, name: "f", data: "A".repeat(1_400_000) }, "app"), (e: any) => e.kind === "too_large");
    const r: any = await k.hub.request("chat.output", { id: "buildbox:a1", item: "i1" }, "app");
    assert.equal(r.text.length, long.length);
    assert.equal(r.text, long);
    assert.deepEqual(box.calls.filter((c) => c.m === "chat.output").map((c) => c.p.offset), [0, 1_000_000, 2_000_000]);
  } finally {
    await k.done();
  }
});

test("images: \"\" at first, then a chat.items with the cached copy; a failed fetch stays \"\"", async () => {
  const png = Buffer.from("not really a png, but bytes");
  const box = new FakeMachine({
    "tunnel.revokeSelf": () => ({ revoked: true }),
    "chat.open": () => ({
      items: [
        { id: "u1", kind: "user", text: "look", imagePaths: ["/home/ade/.ade/images/shot.PNG"] },
        { id: "u2", kind: "user", text: "and", imagePaths: ["/home/ade/.ade/images/gone.png"] },
      ],
      more: 0,
      agent: agent("a1"),
    }),
    "images.get": (p: any) => {
      if (p.path.endsWith("gone.png")) throw Object.assign(new Error("no"), { kind: "not_found" });
      return { data: png.toString("base64"), total: png.length, ext: "png" };
    },
  });
  const k = makeHub({ recs: [record("buildbox")], machines: { buildbox: box } });
  try {
    await online(k);
    const r: any = await k.hub.request("chat.open", { id: "buildbox:a1" }, "app");
    assert.deepEqual(r.items.map((i: any) => i.imagePaths), [[""], [""]]);
    assert.equal(r.agent.id, "buildbox:a1");
    await until(() => k.of("chat.items").length > 0);
    await tick(30);
    const fills = k.of("chat.items");
    assert.equal(fills.length, 1, "only the one that arrived");
    assert.equal(fills[0].id, "buildbox:a1");
    assert.deepEqual(fills[0].at, [-1], "only for a client that holds the row");
    const path = fills[0].items[0].imagePaths[0];
    assert.match(path, /\/remote\/cache\/buildbox\/[0-9a-f]{64}\.png$/);
    assert.ok(path.startsWith(k.home));
    assert.deepEqual(readFileSync(path), png);
    assert.equal(statSync(path).mode & 0o777, 0o600);
    // Next time it's there at once; the failed one is still "", never the remote path.
    box.emit("chat.items", { id: "a1", items: [{ id: "u1", kind: "user", text: "look", imagePaths: ["/home/ade/.ade/images/shot.PNG"] }, { id: "u2", kind: "user", text: "and", imagePaths: ["/home/ade/.ade/images/gone.png"] }] });
    await until(() => k.of("chat.items").length > 1);
    assert.deepEqual(k.of("chat.items").at(-1).items.map((i: any) => i.imagePaths[0]), [path, ""]);
    // A remove takes the cache with it.
    await k.hub.request("machines.remove", { slug: "buildbox" }, "app");
    assert.equal(existsSync(path), false);
  } finally {
    await k.done();
  }
});

test("URLs from a machine: only http(s); its localhost is marked remoteLocal", async () => {
  let url = "javascript:alert(1)";
  const box = new FakeMachine({
    "git.pr": () => ({ number: 1, url }),
    "scripts.list": () => [{ name: "dev", run: { id: "s1", state: "running", url: "http://localhost:3000/" } }, { name: "x", run: { id: "s2", state: "running", url: "file:///etc/passwd" } }],
  });
  const k = makeHub({ recs: [record("buildbox")], machines: { buildbox: box } });
  try {
    await online(k);
    assert.equal(((await k.hub.request("git.pr", { id: "buildbox:a1" }, "app")) as any).url, undefined);
    url = "https://example.com/pr/1 ";
    assert.equal(((await k.hub.request("git.pr", { id: "buildbox:a1" }, "app")) as any).url, undefined);
    url = "https://example.com/pr/1";
    assert.equal(((await k.hub.request("git.pr", { id: "buildbox:a1" }, "app")) as any).url, url);
    const s: any = await k.hub.request("scripts.list", { id: "buildbox:a1" }, "app");
    assert.deepEqual(s[0].run, { id: "buildbox:s1", state: "running", url: "http://localhost:3000/", remoteLocal: true });
    assert.equal(s[1].run.url, undefined);
  } finally {
    await k.done();
  }
});

test("events: notices are tagged with the machine; unknown and local-only events are dropped", async () => {
  const box = new FakeMachine();
  const k = makeHub({ recs: [record("buildbox")], machines: { buildbox: box } });
  try {
    await online(k);
    box.emit("notice", { text: "Removed 2 worktrees." });
    box.emit("routines", {});
    box.emit("secret.thing", { id: "x" });
    box.emit("connection", { connected: false });
    box.emit("turns", { id: "a1" });
    await until(() => k.of("turns").length === 1);
    assert.deepEqual(k.of("notice"), [{ text: "buildbox: Removed 2 worktrees.", machine: "buildbox" }]);
    assert.equal(k.of("routines").length, 0);
    assert.equal(k.of("secret.thing").length, 0);
    assert.equal(k.of("connection").length, 0);
    assert.deepEqual(k.of("turns"), [{ id: "buildbox:a1" }]);
    assert.equal(k.hub.machines()[1].hcConnected, false);
    assert.ok(k.logs.some((l) => /dropped event secret\.thing/.test(l)));
  } finally {
    await k.done();
  }
});

test("reconnect: chats reopen as chat.reset, terminals come back on the same app stream after term.reset", async () => {
  let n = 0;
  const box = new FakeMachine({
    "chat.open": () => ({ items: [{ id: `i${n}`, kind: "assistant", text: "hi" }], more: 0, agent: agent("a1") }),
    "chat.subagent": (p: any) => ({ key: `${p.id}/sub/${p.ref}`, items: [], more: 0, title: "sub", sub: { ref: p.ref, title: "sub" } }),
    "term.attach": () => ({ stream: `d${++n}` }),
  });
  const k = makeHub({ recs: [record("buildbox")], machines: { buildbox: box } });
  try {
    await online(k);
    await k.hub.request("chat.open", { id: "buildbox:a1" }, "app");
    const sub: any = await k.hub.request("chat.subagent", { id: "buildbox:a1", ref: "r1" }, "app");
    assert.equal(sub.key, "buildbox:a1/sub/r1");
    const { stream } = (await k.hub.request("term.attach", { id: "buildbox:a1", cols: 100, rows: 30 }, "app")) as any;
    k.hub.notify("term.resize", { stream, cols: 120, rows: 40 });
    box.emit("term.data", { stream: "d1", data: "before" });
    await until(() => k.of("term.data").length === 1);
    assert.deepEqual(k.of("term.data")[0], { stream, data: "before" });
    k.hub.notify("term.input", { stream, data: "ls\r" });
    await until(() => box.calls.some((c) => c.m === "term.input" && c.notify));
    assert.deepEqual(box.last("term.input"), { stream: "d1", data: "ls\r" });

    // Redialed at once: the offline spell may be too short to poll for, but the event says it.
    const seen = k.of("machines").length;
    box.tunnel!.close(1012, "");
    await until(() => k.of("machines").slice(seen).some((d) => d.machines.find((m: any) => m.slug === "buildbox")?.state !== "online"));
    await online(k);
    await until(() => k.of("term.reset").length === 1);
    assert.deepEqual(k.of("term.reset"), [{ stream }]);
    const re = box.last("term.attach");
    assert.deepEqual(re, { id: "a1", cols: 120, rows: 40 });
    const resets = k.of("chat.reset");
    assert.deepEqual(resets.map((r) => r.id), ["buildbox:a1", "buildbox:a1/sub/r1"]);
    // The new daemon stream reaches the app as the same stream.
    box.emit("term.data", { stream: "d2", data: "after" });
    await until(() => k.of("term.data").length === 2);
    assert.deepEqual(k.of("term.data")[1], { stream, data: "after" });
    // The old one is gone, and a closed chat isn't reopened next time.
    box.emit("term.data", { stream: "d1", data: "stale" });
    await k.hub.request("chat.close", { id: "buildbox:a1" }, "app");
    await tick(20);
    assert.equal(k.of("term.data").length, 2);
  } finally {
    await k.done();
  }
});

test("reconnect: a chat closed while it reopens is closed on the machine; a terminal that ends mid-attach says so", async () => {
  let n = 0;
  let gate: (() => void) | null = null;
  const box = new FakeMachine({
    "chat.open": async () => {
      if (n > 0) await new Promise<void>((r) => (gate = r));
      return { items: [], more: 0, agent: agent("a1") };
    },
    "chat.close": () => null,
    "term.attach": () => {
      const stream = `d${++n}`;
      // The reattached one ends before its attach answers.
      if (n === 2) box.emit("term.closed", { stream, reason: "exited" });
      return { stream };
    },
  });
  const k = makeHub({ recs: [record("buildbox")], machines: { buildbox: box } });
  try {
    await online(k);
    await k.hub.request("chat.open", { id: "buildbox:a1" }, "app");
    const { stream } = (await k.hub.request("term.attach", { id: "buildbox:t1", cols: 80, rows: 24 }, "app")) as any;
    const seen = k.of("machines").length;
    box.tunnel!.close(1012, "");
    await until(() => k.of("machines").slice(seen).some((d) => d.machines.find((m: any) => m.slug === "buildbox")?.state !== "online"));
    await online(k);
    await until(() => k.of("term.closed").length === 1);
    assert.deepEqual(k.of("term.closed")[0], { stream, reason: "exited" });
    await until(() => gate !== null);
    // The app lets go while the machine is still reopening it; the close may reach it first.
    await k.hub.request("chat.close", { id: "buildbox:a1" }, "app");
    const closes = box.calls.filter((c) => c.m === "chat.close").length;
    gate!();
    await until(() => box.calls.filter((c) => c.m === "chat.close").length === closes + 1);
    assert.equal(box.last("chat.close").id, "a1");
    assert.equal(k.of("chat.reset").length, 0);
  } finally {
    await k.done();
  }
});

test("reconnect: terminals reopen first, then chats and sub-agents, four at a time", async () => {
  let n = 0;
  let inFlight = 0;
  let most = 0;
  const started: string[] = [];
  const slow = (what: string, r: () => unknown) => async () => {
    started.push(what);
    most = Math.max(most, ++inFlight);
    await tick(40);
    inFlight--;
    return r();
  };
  const box = new FakeMachine({
    "chat.open": (p: any) => slow(`chat ${p.id}`, () => ({ items: [], more: 0, agent: agent(p.id) }))(),
    "chat.subagent": (p: any) => slow(`sub ${p.ref}`, () => ({ key: `${p.id}/sub/${p.ref}`, items: [], more: 0, title: "sub", sub: { ref: p.ref, title: "sub" } }))(),
    "term.attach": (p: any) => slow(`term ${p.id}`, () => ({ stream: `d${++n}` }))(),
  });
  const k = makeHub({ recs: [record("buildbox")], machines: { buildbox: box } });
  try {
    await online(k);
    for (const id of ["c1", "c2", "c3", "c4", "c5"]) await k.hub.request("chat.open", { id: `buildbox:${id}` }, "app");
    await k.hub.request("chat.subagent", { id: "buildbox:c1", ref: "r1" }, "app");
    for (const id of ["t1", "t2"]) await k.hub.request("term.attach", { id: `buildbox:${id}`, cols: 80, rows: 24 }, "app");
    started.length = 0;
    most = 0;
    // Redialed at once: wait on the machines event rather than polling for the short offline spell.
    const seen = k.of("machines").length;
    box.tunnel!.close(1012, "");
    await until(() => k.of("machines").slice(seen).some((d) => d.machines.find((m: any) => m.slug === "buildbox")?.state !== "online"));
    const at = Date.now();
    await online(k);
    await until(() => k.of("chat.reset").length === 6 && k.of("term.reset").length === 2);
    assert.deepEqual(started.slice(0, 2), ["term t1", "term t2"], "terminals first");
    assert.deepEqual(started.slice(2).sort(), ["chat c1", "chat c2", "chat c3", "chat c4", "chat c5", "sub r1"]);
    assert.equal(most, 4, "four at a time");
    // Eight things at 40 ms each: two rounds, not eight.
    assert.ok(Date.now() - at < 8 * 40, `${Date.now() - at} ms`);
  } finally {
    await k.done();
  }
});

test("a machine's worktrees event names it, and worktrees.list with a machine asks only that one", async () => {
  let localAsked = 0;
  const box = new FakeMachine({ "worktrees.list": () => [{ id: "w9", agentId: "b1" }] });
  const other = new FakeMachine();
  const k = makeHub({
    recs: [record("buildbox"), record("lab")],
    machines: { buildbox: box, lab: other },
    local: { "agents.list": () => [], "worktrees.list": () => (localAsked++, [{ id: "w1" }]) },
  });
  try {
    await online(k);
    await online(k, "lab");
    box.emit("worktrees", {});
    await until(() => k.of("worktrees").some((d) => d.machine === "buildbox"));
    const before = { box: box.names().filter((m) => m === "worktrees.list").length, lab: other.names().filter((m) => m === "worktrees.list").length, local: localAsked };
    assert.deepEqual(await k.hub.request("worktrees.list", { machine: "buildbox" }, "app"), [{ id: "buildbox:w9", agentId: "buildbox:b1", machine: "buildbox" }]);
    assert.equal(box.names().filter((m) => m === "worktrees.list").length, before.box + 1);
    assert.equal(other.names().filter((m) => m === "worktrees.list").length, before.lab, "the other machine isn't asked");
    assert.equal(localAsked, before.local, "nor this Mac");
    assert.deepEqual(await k.hub.request("worktrees.list", { machine: "local" }, "app"), [{ id: "w1", machine: "local" }]);
    assert.equal(other.names().filter((m) => m === "worktrees.list").length, before.lab);
  } finally {
    await k.done();
  }
});

test("a jump in the clock means the Mac slept: every link closes with 4000 and dials again at once", async () => {
  let now = 1_000_000;
  const box = new FakeMachine();
  const k = makeHub({ recs: [record("buildbox")], machines: { buildbox: box }, now: () => now, timing: { tickMs: 20, baseBackoffMs: 60_000, maxBackoffMs: 60_000 } });
  try {
    await online(k);
    const first = box.tunnel!;
    let code = 0;
    first.onClose((c) => (code = c));
    now += 3_600_000;
    await until(() => code !== 0);
    assert.equal(code, 4000);
    await until(() => box.tunnel !== first && state(k, "buildbox") === "online", 2_000, "back online without backoff");
    assert.equal(box.targets.length, 2);
  } finally {
    await k.done();
  }
});

test("revocation: 4003 or 4009 → revoked, no retry until Reconnect; an old daemon → incompatible", async () => {
  const box = new FakeMachine();
  const old = new FakeMachine({ "tunnel.hello": () => ({ proto: 0, minProto: 0, core: "0.0.1" }) });
  const k = makeHub({ recs: [record("buildbox"), record("oldbox")], machines: { buildbox: box, oldbox: old } });
  try {
    await online(k);
    await until(() => state(k, "oldbox") === "incompatible");
    assert.match(k.hub.machines()[2].error ?? "", /Update Shepherd on oldbox/);
    box.tunnel!.close(4009, "revoked");
    await until(() => state(k, "buildbox") === "revoked");
    await tick(100);
    assert.equal(box.targets.length, 1, "no retry");
    await k.hub.request("machines.reconnect", { slug: "buildbox" }, "app");
    await online(k);
    assert.equal(box.targets.length, 2);
    box.refuse = "unauthorized";
    box.tunnel!.close(1012, "");
    await until(() => state(k, "buildbox") === "revoked");
  } finally {
    await k.done();
  }
});

test("remove: online it revokes at once; offline it leaves a tombstone that revokes on the next connect", async () => {
  const box = new FakeMachine({ "tunnel.revokeSelf": () => ({ revoked: true }), "agents.list": () => [agent("a1")] });
  const k = makeHub({ recs: [record("buildbox", { botWorkers: [] })], machines: { buildbox: box } });
  try {
    await online(k);
    box.refuse = "route_offline";
    box.tunnel!.close(1012, "");
    await until(() => state(k, "buildbox") === "offline");
    const r = await k.hub.request("machines.remove", { slug: "buildbox" }, "app");
    assert.deepEqual(r, { removed: true, pending: true });
    assert.equal(state(k, "buildbox"), "removing");
    // Its agents leave the list at once, and the key stays on disk.
    assert.deepEqual(k.of("agents").at(-1).agents.map((a: any) => a.id), ["l1"]);
    const recs = readJson<any[]>(join(k.home, "remote", "machines.json"), []);
    assert.equal(recs[0].removing, true);
    assert.ok(recs[0].device.sec);
    box.calls = [];
    box.refuse = null;
    await until(() => !k.hub.machines().some((m) => m.slug === "buildbox"), 3_000, "the entry goes");
    assert.deepEqual(box.names(), ["tunnel.revokeSelf"]);
    assert.deepEqual(readJson<any[]>(join(k.home, "remote", "machines.json"), [null]), []);
  } finally {
    await k.done();
  }
});

test("pairing: parse shows a preview; pair connects with ct, enrolls with pt, saves the machine with its relay token", async () => {
  const dk = generateKeypair();
  const sid = "R".repeat(43);
  const box = new FakeMachine();
  box.methods["tunnel.hello"] = () => ({ proto: 1, minProto: 1, core: "0.1.0", os: "linux", arch: "x64", host: "h", home: "/home/ade", hcConnected: true, caps: {}, device: "d_12345678", relayToken: "RT" });
  const k = makeHub({ bySid: { [sid]: box } });
  const link = encodeLink({ v: 1, name: "Build Box", sid, dk: b64url(dk.pub), relay: { endpoint: "relay.example.net:7440", useTls: false }, pt: "PT", ct: "CT", exp: Date.now() + 60_000 });
  try {
    const prev: any = await k.hub.request("machines.parse", { link }, "app");
    assert.deepEqual(prev, { name: "Build Box", relay: { endpoint: "relay.example.net:7440", useTls: false }, fingerprint: fingerprint(dk.pub), expMs: prev.expMs });
    await assert.rejects(k.hub.request("machines.parse", { link: "ade://pair#nope" }, "app"), (e: any) => e.kind === "link_invalid");
    const m: any = await k.hub.request("machines.pair", { link }, "app");
    assert.equal(m.slug, "build-box");
    assert.equal(m.state, "online");
    assert.equal(m.device, "d_12345678");
    assert.equal(box.targets[0].admission, "CT");
    assert.deepEqual(box.targets[0].auth, { v: 1, pair: "PT", name: "Studio" });
    const path = join(k.home, "remote", "machines.json");
    assert.equal(statSync(path).mode & 0o777, 0o600);
    assert.equal(statSync(join(k.home, "remote")).mode & 0o777, 0o700);
    const rec = readJson<any[]>(path, [])[0];
    assert.equal(rec.relayToken, "RT");
    assert.equal(m.deviceFingerprint, fingerprint(fromB64url(rec.device.pub)));
    // The machine turning a link away says it was spent; the relay not admitting it yet is
    // tried again, then said as that (not "used").
    box.refuse = "unauthorized";
    await assert.rejects(k.hub.request("machines.pair", { link }, "app"), (e: any) => e.kind === "link_used" && /serve devices/.test(e.message));
    const before = box.targets.length;
    box.refuseStatus = 401;
    await assert.rejects(k.hub.request("machines.pair", { link }, "app"), (e: any) => e.kind === "link_pending" && /hasn't let this link in yet/.test(e.message));
    assert.equal(box.targets.length - before, 3, "two more tries");
    box.refuse = null;
    box.refuseStatus = undefined;
    const renamed: any = await k.hub.request("machines.rename", { slug: "build-box", name: "Spare\u0007" }, "app");
    assert.equal(renamed.name, "Spare");
    // The same machine paired again is the same entry: its slug and name stay, its keys are new.
    box.methods["tunnel.hello"] = () => ({ proto: 1, minProto: 1, core: "0.1.0", os: "linux", arch: "x64", host: "h", home: "/home/ade", hcConnected: true, caps: {}, device: "d_99999999", relayToken: "RT2" });
    const m2: any = await k.hub.request("machines.pair", { link }, "app");
    assert.equal(m2.slug, "build-box");
    assert.equal(m2.name, "Spare");
    assert.equal(m2.device, "d_99999999");
    assert.deepEqual(k.hub.machines().map((x) => x.slug), ["local", "build-box"]);
    const recs = readJson<any[]>(path, []);
    assert.equal(recs.length, 1);
    assert.equal(recs[0].relayToken, "RT2");
    // The old device was online: it was told to drop itself there.
    await until(() => box.names().includes("tunnel.revokeSelf"), 3_000, "old device revoked");
  } finally {
    await k.done();
  }
});

const SW = (id: string, lead: string, extra: any = {}) => ({ id, title: id, goal: "g", status: "active", createdMs: 1, updatedMs: 1, coordinator: lead, seq: 1, members: [{ name: "coordinator", agent: lead }, { name: "p", agent: `${lead}w` }], tasks: [], links: [], ...extra });

test("swarms: each machine's beside this Mac's, kept by its events, and still there while it is away", async () => {
  const box = new FakeMachine({ "swarms.list": () => [SW("sw1", "a1")], "agents.list": () => [{ id: "a1", swarm: { id: "sw1", name: "coordinator" } }] });
  const hello = box.methods["tunnel.hello"]!;
  box.methods["tunnel.hello"] = (p) => ({ ...(hello(p) as any), swarms: true });
  const old = new FakeMachine();
  const local = { "agents.list": () => [], "swarms.list": () => [SW("sw9", "l1")], hello: () => ({}) };
  const k = makeHub({ recs: [record("buildbox"), record("oldbox")], machines: { buildbox: box, oldbox: old }, local });
  const ids = (l: any) => l.map((s: any) => s.id);
  try {
    await until(() => state(k, "buildbox") === "online" && state(k, "oldbox") === "online");
    await until(() => k.of("swarms").some((d) => ids(d.swarms).includes("buildbox:sw1")));
    const m = (s: string) => k.hub.machines().find((x) => x.slug === s)!;
    assert.equal(m("buildbox").swarms, true);
    assert.equal(m("oldbox").swarms, undefined);
    assert.ok(!old.names().includes("swarms.list"), "a core that has none isn't asked");
    // Before its agents, so its workers aren't rows of their own first.
    const evs = k.events.filter((e) => (e.ev === "swarms" && ids(e.d.swarms).includes("buildbox:sw1")) || (e.ev === "agents" && e.d.agents.some((a: any) => a.id === "buildbox:a1")));
    assert.equal(evs[0]!.ev, "swarms");
    // The app's list waits for no machine.
    box.calls = [];
    assert.deepEqual(ids(await k.hub.request("swarms.list", {}, "app")), ["sw9", "buildbox:sw1"]);
    assert.deepEqual(box.calls, []);
    // This Mac's news doesn't drop the machine's, nor the other way round.
    k.hub.localEvent("swarms", { swarms: [SW("sw8", "l1")] });
    assert.deepEqual(ids(k.of("swarms").at(-1).swarms), ["sw8", "buildbox:sw1"]);
    box.emit("swarms", { swarms: [SW("sw2", "a1"), SW("sw1", "a1", { status: "done" })] });
    await until(() => ids(k.of("swarms").at(-1).swarms).includes("buildbox:sw2"));
    assert.deepEqual(ids(k.of("swarms").at(-1).swarms), ["sw9", "buildbox:sw2", "buildbox:sw1"]);
    // Out of reach: kept, but nothing can be done with it.
    box.refuse = "route_offline";
    box.tunnel!.close(1001, "");
    await until(() => state(k, "buildbox") === "offline");
    assert.deepEqual(ids(await k.hub.request("swarms.list", {}, "app")), ["sw9", "buildbox:sw2", "buildbox:sw1"]);
    await assert.rejects(k.hub.request("swarm.post", { id: "buildbox:sw2", text: "x" }, "app"), (e: any) => e.kind === "machine_offline");
  } finally {
    await k.done();
  }
});

test("a swarm started on a machine: from an agent there or in a new one; its commands go there by its id", async () => {
  const box = new FakeMachine({
    "swarm.start": (p) => ({ swarm: SW("sw3", p.agent ?? "n1"), agent: { id: p.agent ?? "n1", swarm: { id: "sw3", name: "coordinator" } } }),
    "swarm.post": () => ({ seq: 2 }),
    "swarm.board": (p) => ({ id: p.id, seq: 1, posts: [] }),
  });
  let here = 0;
  const local = { "agents.list": () => [], "swarms.list": () => [], hello: () => ({}), "swarm.start": () => void here++ };
  const k = makeHub({ recs: [record("buildbox")], machines: { buildbox: box }, local });
  try {
    await until(() => k.of("agents").length > 0);
    const r: any = await k.hub.request("swarm.start", { machine: "buildbox", create: { provider: "claude", cwd: "~/app" }, task: "Port it", models: [{ provider: "codex", model: "gpt-5" }] }, "app");
    assert.deepEqual(box.last("swarm.start"), { create: { provider: "claude", cwd: "~/app" }, task: "Port it", models: [{ provider: "codex", model: "gpt-5" }] });
    assert.deepEqual([r.swarm.id, r.agent.id, r.agent.swarm.id, r.agent.machine], ["buildbox:sw3", "buildbox:n1", "buildbox:sw3", "buildbox"]);
    // Both are in the lists at once, whenever their events come.
    assert.deepEqual(((await k.hub.request("swarms.list", {}, "app")) as any[]).map((s) => s.id), ["buildbox:sw3"]);
    assert.ok(((await k.hub.request("agents.list", {}, "app")) as any[]).some((a) => a.id === "buildbox:n1"));
    await k.hub.request("swarm.start", { agent: "buildbox:a1", task: "Go", images: ["/f/x.png"] }, "app");
    assert.deepEqual(box.last("swarm.start"), { agent: "a1", task: "Go", images: ["/f/x.png"] });
    await k.hub.request("swarm.post", { id: "buildbox:sw3", text: "hi", ask: 4, mid: "m1" }, "app");
    assert.deepEqual(box.last("swarm.post"), { id: "sw3", text: "hi", ask: 4, mid: "m1" });
    assert.equal(((await k.hub.request("swarm.board", { id: "buildbox:sw3", since: 0 }, "app")) as any).id, "buildbox:sw3");
    assert.equal(here, 0);
    await k.hub.request("swarm.start", { create: { provider: "claude", cwd: "/x" }, task: "Here" }, "app");
    assert.equal(here, 1);
    // The bot starts none, there or here.
    await assert.rejects(k.hub.request("swarm.start", { machine: "buildbox", task: "x" }, "cli"), (e: any) => e.kind === "unknown_method");
    await assert.rejects(k.hub.request("cli.swarm", { machine: "buildbox" }, "cli"), (e: any) => e.kind === "remote_unsupported");
  } finally {
    await k.done();
  }
});

test("files.show: a machine's picture or PDF as a copy here, a PDF from an address; one written again is fetched anew", async () => {
  let bytes = Buffer.alloc(600 * 1024, 7);
  let stamp = "1-a";
  let torn = false;
  const page = (p: any) => ({ data: bytes.subarray(p.offset, p.offset + (p.limit ?? 4 << 20)).toString("base64"), total: bytes.length, stamp: torn && p.offset ? "9-z" : stamp });
  const box = new FakeMachine({ "files.page": page });
  const k = makeHub({ recs: [record("buildbox")], machines: { buildbox: box }, local: { "files.page": page } });
  const show = (id: string, path: string): Promise<any> => k.hub.request("files.show", { id, path }, "app") as Promise<any>;
  const asked = () => box.calls.filter((c) => c.m === "files.page");
  try {
    await online(k);
    const r = await show("buildbox:a1", "out/plot.png");
    assert.match(r.path, /\/remote\/shown\/buildbox\/[0-9a-f]{64}\.png$/);
    assert.deepEqual([readFileSync(r.path).equals(bytes), r.size, r.url], [true, bytes.length, undefined]);
    assert.deepEqual(asked().map((c) => [c.p.id, c.p.path, c.p.offset]), [["a1", "out/plot.png", 0], ["a1", "out/plot.png", 256 << 10], ["a1", "out/plot.png", 512 << 10]]);
    // Again: only a look at whether it changed.
    assert.equal((await show("buildbox:a1", "out/plot.png")).path, r.path);
    assert.equal(asked().length, 4);
    bytes = Buffer.from("%PDF-1.4 new");
    stamp = "2-b";
    assert.notEqual((await show("buildbox:a1", "out/plot.png")).path, r.path);
    // A PDF on this Mac: the web view's, under a key.
    const pdf = await show("l1", "/w/paper.pdf");
    assert.match(pdf.url, /^http:\/\/127\.0\.0\.1:\d+\/[\w-]{24}$/);
    const got = await fetch(pdf.url);
    assert.deepEqual([got.headers.get("content-type"), await got.text()], ["application/pdf", "%PDF-1.4 new"]);
    assert.equal((await fetch(new URL("/nope", pdf.url))).status, 404);
    // An SVG: a picture in a page, which runs nothing; nor does it by its own address.
    const svg = (await show("l1", "a.svg")).url;
    const doc = await fetch(svg);
    assert.match(doc.headers.get("content-security-policy")!, /^default-src 'none'; img-src 'self'/);
    const img = /<img src="([^"]+)"/.exec(await doc.text())![1]!;
    assert.match((await fetch(new URL(img, svg))).headers.get("content-security-policy")!, /^sandbox; default-src 'none'/);
    // Not a PDF, whatever its name says.
    bytes = Buffer.from("plain words");
    stamp = "2-c";
    await assert.rejects(show("l1", "/w/paper.pdf"), (e: any) => e.kind === "damaged");
    await assert.rejects(show("l1", "a.sh"), (e: any) => e.kind === "bad_request");
    bytes = Buffer.alloc(600 * 1024, 8);
    stamp = "3-c";
    torn = true;
    await assert.rejects(show("buildbox:a1", "out/plot.png"), (e: any) => e.kind === "changed");
    await assert.rejects(k.hub.request("files.show", { id: "l1", path: "a.png" }, "cli"), (e: any) => e.kind === "unknown_method");
  } finally {
    await k.done();
  }
});

test("files.show: asked for twice, fetched once; a file asked for later goes first; crumbs are refused", async () => {
  const size = 3 << 20;
  let hold: (() => void)[] = [];
  let held = false;
  let crumbs = false;
  const box = new FakeMachine({
    "files.page": async (p: any) => {
      if (held && p.offset) await new Promise<void>((r) => hold.push(r));
      const total = p.path === "small.png" ? 1000 : size;
      if (p.have === `s-${p.path}`) return { data: "", total, stamp: p.have };
      return { data: Buffer.alloc(crumbs ? 1 : Math.min(p.limit, total - p.offset), 5).toString("base64"), total, stamp: `s-${p.path}`, file: `/r/${p.path}` };
    },
  });
  const k = makeHub({ recs: [record("buildbox")], machines: { buildbox: box } });
  const show = (path: string, id = "a1"): Promise<any> => k.hub.request("files.show", { id: `buildbox:${id}`, path }, "app") as Promise<any>;
  const asked = (path: string) => box.calls.filter((c) => c.m === "files.page" && c.p.path === path);
  try {
    await online(k);
    held = true;
    const big = [show("big.png"), show("big.png")];
    await until(() => hold.length === 4);
    // The big one has all the places; the small one takes the next that is free, before its other pages.
    const small = show("small.png");
    await tick(20);
    assert.equal(asked("small.png").length, 0);
    hold.shift()!();
    assert.equal((await small).size, 1000);
    held = false;
    const free = () => (hold.splice(0).forEach((f) => f()), hold.length);
    free();
    const [a, b] = await Promise.all(big);
    assert.equal(a.path, b.path);
    assert.equal(asked("big.png").length, 12);
    // Again: no bytes. For another agent: its first page alone, and the same copy.
    await show("big.png");
    assert.deepEqual(asked("big.png").slice(12).map((c) => c.p.have), ["s-big.png"]);
    assert.equal((await show("big.png", "a2")).path, a.path);
    assert.equal(asked("big.png").length, 14);
    crumbs = true;
    await assert.rejects(show("other.png"), (e: any) => e.kind === "protocol");
    assert.equal(asked("other.png").length, 1);
  } finally {
    hold.forEach((f) => f());
    await k.done();
  }
});
