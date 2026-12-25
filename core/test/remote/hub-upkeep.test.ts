// The hub keeping a remote machine in step and in reach: this Mac's worktree rules sent to it,
// forwarded calls that time out, a frozen link noticed in seconds, agents.list answered from what
// was last heard, the first redial at once, errors that say what is wrong, and the commands a
// Remove that couldn't reach its machine leaves to run there.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Hub } from "../../src/remote/hub.ts";
import { remoteDir } from "../../src/remote/store.ts";
import { checkHello, RemoteError } from "../../src/remote/tunnel.ts";
import { CORE_VERSION } from "../../src/version.ts";
import { FakeMachine, makeHub, record, state, tick, until } from "./hubkit.ts";

const agent = (id: string) => ({ id, title: id, terminal: "t1", provider: "claude", providerLabel: "Claude Code", state: "idle" });
const online = (k: ReturnType<typeof makeHub>, slug = "buildbox") => until(() => state(k, slug) === "online", 3_000, `${slug} online`);
const hang = () => new Promise(() => {});

test("this Mac's upkeep rules (worktrees, auto-snooze) reach each machine after its hello and when they change; an older daemon is left alone quietly", async () => {
  const prefs: any = { cleanup: { merged: true, unusedDays: 7 }, branchPrefix: "sam/", snoozeIdleMinutes: 60, theme: "dark" };
  const local = {
    "agents.list": () => [],
    hello: () => ({}),
    "prefs.get": () => prefs,
    "prefs.set": (p: any) => Object.assign(prefs, p),
  };
  const box = new FakeMachine({ "tunnel.upkeep": () => ({ ok: true }) });
  const old = new FakeMachine();
  const k = makeHub({ recs: [record("buildbox"), record("oldbox")], machines: { buildbox: box, oldbox: old }, local });
  try {
    await online(k);
    await online(k, "oldbox");
    await until(() => box.names().includes("tunnel.upkeep") && old.names().includes("tunnel.upkeep"));
    assert.deepEqual(box.last("tunnel.upkeep"), { cleanup: { merged: true, unusedDays: 7 }, branchPrefix: "sam/", snoozeIdleMinutes: 60 });
    await k.hub.request("prefs.set", { branchPrefix: "x/" }, "app");
    await until(() => box.last("tunnel.upkeep").branchPrefix === "x/");
    // Auto-snooze's limit goes too, so idle agents there are snoozed as they are here.
    await k.hub.request("prefs.set", { snoozeIdleMinutes: 0 }, "app");
    await until(() => box.last("tunnel.upkeep").snoozeIdleMinutes === 0);
    // The most workers of a swarm: each machine is told its own, and nothing when none was set for it.
    assert.equal("swarmWorkers" in box.last("tunnel.upkeep"), false);
    await k.hub.request("prefs.set", { swarmWorkers: { local: 8, buildbox: 24 } }, "app");
    await until(() => box.last("tunnel.upkeep").swarmWorkers === 24);
    await until(() => old.names().filter((m) => m === "tunnel.upkeep").length > 3);
    assert.equal("swarmWorkers" in old.last("tunnel.upkeep"), false);
    // Other prefs aren't the machine's business.
    const n = box.names().filter((m) => m === "tunnel.upkeep").length;
    await k.hub.request("prefs.set", { theme: "light" }, "app");
    await tick(20);
    assert.equal(box.names().filter((m) => m === "tunnel.upkeep").length, n);
    assert.ok(!k.logs.some((l) => /upkeep/.test(l)), k.logs.join("\n"));
    assert.equal(state(k, "oldbox"), "online");
  } finally {
    await k.done();
  }
});

test("a forwarded call nobody answers times out, named for the machine; one that does work there is given longer", async () => {
  const box = new FakeMachine({ "agents.send": hang, "agents.create": hang });
  const k = makeHub({ recs: [record("buildbox")], machines: { buildbox: box }, timing: { forwardMs: 60, slowForwardMs: 300, stallMs: 60_000 } });
  try {
    await online(k);
    await assert.rejects(k.hub.request("agents.send", { id: "buildbox:a1", text: "hi" }, "app"), (e: any) => e instanceof RemoteError && e.kind === "timeout" && e.message === "buildbox didn't answer in time.");
    const t0 = Date.now();
    await assert.rejects(k.hub.request("agents.create", { machine: "buildbox", cwd: "/home/ade/p" }, "app"), (e: any) => e.kind === "timeout");
    assert.ok(Date.now() - t0 >= 250, "agents.create waits its longer time");
    // The link itself answers its pings: still online.
    assert.equal(state(k, "buildbox"), "online");
  } finally {
    await k.done();
  }
});

test("a link frozen with its sockets open is noticed within seconds of a stalled call, and dialed again", async () => {
  const box = new FakeMachine({ "agents.send": () => ({ ok: true }) });
  const k = makeHub({ recs: [record("buildbox")], machines: { buildbox: box }, timing: { stallMs: 50, probeMs: 100, forwardMs: 10_000, callMs: 200 } });
  try {
    await online(k);
    const dials = box.dialedAt.length;
    box.frozen = true;
    const t0 = Date.now();
    await assert.rejects(k.hub.request("agents.send", { id: "buildbox:a1", text: "hi" }, "app"), (e: any) => e.kind === "machine_offline");
    // stallMs + probeMs, not the tunnel's 45 s.
    assert.ok(Date.now() - t0 < 1_000, `noticed after ${Date.now() - t0} ms`);
    assert.ok(k.logs.some((l) => /no answer to a ping/.test(l)));
    box.frozen = false;
    await online(k);
    assert.ok(box.dialedAt.length > dials);
    assert.deepEqual(await k.hub.request("agents.send", { id: "buildbox:a1", text: "hi" }, "app"), { ok: true });
  } finally {
    await k.done();
  }
});

test("agents.list answers a stalled machine's agents as last heard at once, and doesn't wait for it", async () => {
  const box = new FakeMachine({ "agents.list": () => [agent("a1")] });
  const k = makeHub({ recs: [record("buildbox")], machines: { buildbox: box }, timing: { fanoutMs: 5_000, quickMs: 5_000, stallMs: 60_000 } });
  try {
    await online(k);
    await until(() => k.of("agents").some((d) => d.full && d.agents.some((a: any) => a.id === "buildbox:a1")));
    box.methods["agents.list"] = hang;
    const t0 = Date.now();
    const list: any = await k.hub.request("agents.list", {}, "app");
    assert.ok(Date.now() - t0 < 200, `answered after ${Date.now() - t0} ms`);
    assert.deepEqual(list.map((a: any) => a.id), ["l1", "buildbox:a1"]);
    // Asked again behind the answer, once at a time.
    await k.hub.request("agents.list", {}, "app");
    await tick(10);
    assert.equal(box.names().filter((m) => m === "agents.list").length, 2); // the rebuild's, and one in the background
    // An agent just started there is in the list before its event comes.
    box.methods["agents.create"] = () => agent("a9");
    await k.hub.request("agents.create", { machine: "buildbox", cwd: "/home/ade/p" }, "app");
    const after: any = await k.hub.request("agents.list", {}, "app");
    assert.deepEqual(after.map((a: any) => a.id), ["l1", "buildbox:a1", "buildbox:a9"]);
  } finally {
    await k.done();
  }
});

test("the first redial after a drop goes at once; the next ones back off", async () => {
  const box = new FakeMachine();
  const k = makeHub({ recs: [record("buildbox")], machines: { buildbox: box }, timing: { baseBackoffMs: 5_000, maxBackoffMs: 5_000 } });
  try {
    await online(k);
    const n = box.dialedAt.length;
    const t0 = Date.now();
    box.tunnel!.close(1012, "");
    await until(() => box.dialedAt.length === n + 1, 1_000, "a redial");
    assert.ok(box.dialedAt[n] - t0 < 500);
    await online(k);
    // Dropped again soon after: now it waits.
    box.tunnel!.close(1012, "");
    await until(() => state(k, "buildbox") === "offline");
    await tick(200);
    assert.equal(box.dialedAt.length, n + 1);
  } finally {
    await k.done();
  }
});

test("a call to a revoked or outdated machine says which, not only that it is offline", async () => {
  const outdated = new FakeMachine();
  const hello = outdated.methods["tunnel.hello"];
  outdated.methods["tunnel.hello"] = (p) => ({ ...(hello(p) as object), proto: 0, minProto: 0, core: "0.0.1" });
  const k = makeHub({ recs: [record("cutoff", { revoked: true }), record("oldbox")], machines: { oldbox: outdated } });
  try {
    await until(() => state(k, "oldbox") === "incompatible");
    await assert.rejects(k.hub.request("agents.send", { id: "cutoff:a1", text: "hi" }, "app"), (e: any) => e.kind === "machine_offline" && /cutoff revoked this Mac's access/.test(e.message));
    await assert.rejects(k.hub.request("agents.send", { id: "oldbox:a1", text: "hi" }, "app"), (e: any) => e.message === `Update Shepherd on oldbox (needs core ≥ ${CORE_VERSION}, as on this Mac).`);
  } finally {
    await k.done();
  }
});

test("an outdated machine is told this Mac's version, not its own", () => {
  const r: any = { proto: 0, minProto: 0, core: "0.0.1" };
  assert.throws(() => checkHello(r, "box"), (e: any) => e.kind === "incompatible" && e.message.includes(`≥ ${CORE_VERSION}`) && !e.message.includes("0.0.1"));
});

test("a Remove that couldn't reach its machine leaves the command to run there, kept until dismissed", async () => {
  const box = new FakeMachine();
  const k = makeHub({ recs: [record("buildbox")], machines: { buildbox: box }, timing: { removeMs: 50 } });
  try {
    await online(k);
    box.refuse = "route_offline";
    box.tunnel!.close(1012, "");
    await until(() => state(k, "buildbox") === "offline");
    assert.deepEqual(await k.hub.request("machines.remove", { slug: "buildbox" }, "app"), { removed: true, pending: true });
    await until(() => k.hub.pendingRevokes().length === 1);
    const [p] = k.hub.pendingRevokes();
    assert.deepEqual({ ...p, atMs: 0 }, { slug: "buildbox", name: "buildbox", device: "d_0000beef", command: "ade-core serve devices rm d_0000beef", atMs: 0 });
    const notice = k.of("notice").at(-1);
    assert.equal(notice.tone, "error");
    assert.match(notice.text, /ade-core serve devices rm d_0000beef/);
    assert.deepEqual(k.of("machines").at(-1).pendingRevokes, [p]);
    assert.deepEqual(await k.hub.request("machines.revokes", {}, "app"), [p]);
    assert.deepEqual(((await k.hub.request("hello", {}, "app")) as any).pendingRevokes, [p]);
    // Kept across a restart.
    const file = join(remoteDir(k.home), "pending-revokes.json");
    assert.ok(existsSync(file));
    const again = new Hub({ mgr: { list: () => [], followRemote: () => {} } as any, local: {}, home: k.home, emit: () => {}, log: () => {}, connect: async () => Promise.reject(new RemoteError("route_offline")) });
    assert.deepEqual(again.pendingRevokes(), [p]);
    await again.stop();
    // Done there: dismissed here.
    assert.deepEqual(await k.hub.request("machines.dismissRevoke", { device: "d_0000beef" }, "app"), []);
    assert.deepEqual(k.of("machines").at(-1).pendingRevokes, []);
    assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), []);
    // Not for the bot.
    await assert.rejects(k.hub.request("machines.dismissRevoke", { device: "x" }, "cli"), (e: any) => e.kind === "unknown_method");
  } finally {
    await k.done();
  }
});

test("a machine that comes online while agents.list waits for a slower one is in the answer", async () => {
  let answer: (v: unknown) => void = () => {};
  const slow = new FakeMachine();
  const quick = new FakeMachine({ "agents.list": () => [agent("q1")] });
  quick.refuse = "route_offline";
  slow.methods["agents.list"] = () => new Promise((r) => (answer = r));
  const k = makeHub({ recs: [record("quickbox"), record("slowbox")], machines: { quickbox: quick, slowbox: slow }, timing: { baseBackoffMs: 30, maxBackoffMs: 30, quickMs: 1_500, stallMs: 60_000 } });
  try {
    await online(k, "slowbox");
    const asked = k.hub.request("agents.list", {}, "app") as Promise<any[]>;
    await tick(10);
    quick.refuse = null;
    await until(() => k.of("agents").some((d) => d.agents.some((a: any) => a.id === "quickbox:q1")));
    answer([agent("s1")]);
    const ids = (await asked).map((a) => a.id);
    assert.ok(ids.includes("quickbox:q1"), ids.join(" "));
  } finally {
    await k.done();
  }
});

test("on a connect, an event behind the agents' list isn't undone while the swarms are waited for; slow worktrees hold nothing up", async () => {
  let swarms: (v: unknown) => void = () => {};
  const box = new FakeMachine({ "agents.list": () => [{ ...agent("a1"), state: "ended", blank: true }], "worktrees.list": hang, "swarms.list": () => new Promise((r) => (swarms = r)) });
  const hello = box.methods["tunnel.hello"]!;
  box.methods["tunnel.hello"] = (p: any) => ({ ...(hello(p) as object), swarms: 1 });
  const k = makeHub({ recs: [record("buildbox")], machines: { buildbox: box }, timing: { stallMs: 60_000 } });
  try {
    await online(k);
    await until(() => box.names().includes("swarms.list") && box.names().includes("agents.list"));
    await tick(20);
    box.emit("agents", { agents: [agent("a1"), agent("a2")] });
    await until(() => k.of("agents").some((d) => d.agents.some((a: any) => a.id === "buildbox:a2")));
    const full = () => k.of("agents").filter((d) => d.full && d.agents.some((a: any) => a.machine === "buildbox"));
    const n = full().length;
    swarms([]);
    await until(() => full().length > n);
    const last = full().at(-1)!.agents.filter((a: any) => a.machine === "buildbox");
    assert.deepEqual(last.map((a: any) => [a.id, a.state, a.blank]), [["buildbox:a1", "idle", undefined], ["buildbox:a2", "idle", undefined]]);
  } finally {
    await k.done();
  }
});
