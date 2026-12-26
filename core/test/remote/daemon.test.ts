import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { testRoot } from "./tmp.ts";

const root = testRoot();
const scratch = mkdtempSync(join(root, "daemon-"));
const home = join(scratch, "home");
mkdirSync(join(home, "proj"), { recursive: true });
mkdirSync(join(scratch, "elsewhere"), { recursive: true });
process.env.HOME = home;
process.env.ADE_HOME = join(home, ".ade");
const children: ReturnType<typeof spawn>[] = [];
after(() => {
  for (const c of children) c.kill("SIGKILL");
  rmSync(scratch, { recursive: true, force: true });
});

const { Daemon, REMOTE_METHODS, startDaemon } = await import("../../src/remote/daemon.ts");
const { memoryFrames, Tunnel, RemoteError } = await import("../../src/remote/tunnel.ts");
const { takeDaemonLock, readJson, remoteDir } = await import("../../src/remote/store.ts");
const { runServe } = await import("../../src/remote/cli.ts");

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
async function until(f: () => boolean, ms = 5000) {
  const end = Date.now() + ms;
  while (!f()) {
    if (Date.now() > end) throw new Error("timed out waiting");
    await tick(5);
  }
}

/** Just enough AgentManager for the session layer: records what it was asked. */
class StubMgr extends EventEmitter {
  connected = true;
  hc = { version: "0.0.0-test" };
  calls: [string, ...unknown[]][] = [];
  created: any[] = [];
  #stream = 0;
  list() {
    return [{ id: "a1", title: "t", providerLabel: "Shell" }];
  }
  projects() {
    return [];
  }
  openChat(id: string) {
    this.calls.push(["openChat", id]);
    return { items: [{ id: "i1" }, { id: "i2" }], more: 0, agent: { id } };
  }
  chatPage(id: string) {
    this.calls.push(["chatPage", id]);
    return { items: [{ id: "old1" }], more: 0 };
  }
  closeChat(id: string) {
    this.calls.push(["closeChat", id]);
  }
  closeSubagent(key: string) {
    this.calls.push(["closeSubagent", key]);
  }
  async attach(id: string) {
    const stream = `st${++this.#stream}`;
    // hc hands the history over before attach answers.
    this.emit("term.data", { stream, data: `history of ${id}` });
    // A short script can end before the attach answers.
    if (id === "short") this.emit("term.closed", { stream, reason: "exited" });
    return { stream };
  }
  termInput(stream: string, data: string) {
    this.calls.push(["termInput", stream, data]);
  }
  termResize() {}
  termFocus() {}
  detach(stream: string) {
    this.calls.push(["detach", stream]);
  }
  async readScreen() {
    return "SCREEN";
  }
  async create(p: any) {
    this.created.push(p);
    return { id: "new", title: "x", cwd: p.cwd, state: "starting" };
  }
  staleStatus() {}
}

function setup() {
  const mgr = new StubMgr();
  const logs: string[] = [];
  const daemon = new Daemon({ mgr: mgr as any, log: (s) => logs.push(s) });
  const connect = (device: string) => {
    const [a, b] = memoryFrames();
    const session = daemon.addSession(b, device);
    const hub = new Tunnel(a, { role: "hub", pingMs: 1e9 });
    const events: [string, any][] = [];
    hub.onEvent((ev, d) => events.push([ev, d]));
    const closed: number[] = [];
    hub.onClose((c) => closed.push(c));
    return { hub, session, events, closed };
  };
  return { mgr, daemon, logs, connect };
}

test("chat rows: each session gets what it knows plus rows nobody has seen", async () => {
  const { mgr, connect } = setup();
  const A = connect("d_aaaaaaaa");
  const B = connect("d_bbbbbbbb");
  await A.hub.call("chat.open", { id: "a1" });
  await B.hub.call("chat.open", { id: "a1" });
  // A pages in an old row; B never had it.
  await A.hub.call("chat.page", { id: "a1" });
  mgr.emit("chat.items", { id: "a1", items: [{ id: "old1", text: "edited" }, { id: "i2" }, { id: "new1" }] });
  await until(() => A.events.length === 1 && B.events.length === 1);
  assert.deepEqual(A.events[0][1].items.map((i: any) => i.id), ["old1", "i2", "new1"]);
  assert.deepEqual(B.events[0][1].items.map((i: any) => i.id), ["i2", "new1"]);
  // new1 is known to both now; a reset replaces each holder's set.
  mgr.emit("chat.reset", { id: "a1", items: [{ id: "r1" }], more: 0 });
  await until(() => A.events.length === 2 && B.events.length === 2);
  mgr.emit("chat.items", { id: "a1", items: [{ id: "old1" }, { id: "r1" }] });
  await until(() => A.events.length === 3 && B.events.length === 3);
  assert.deepEqual(A.events[2][1].items.map((i: any) => i.id), ["r1"]);
  // A chat nobody holds: nothing.
  mgr.emit("chat.items", { id: "zz", items: [{ id: "x" }] });
  await tick(20);
  assert.equal(A.events.length, 3);
});

test("chat rows with their places: each session's window is its own, and new rows reach them all", async () => {
  const { mgr, connect } = setup();
  mgr.openChat = (id: string) => ({ items: [{ id: "i10" }, { id: "i11" }], more: 10, agent: { id } }) as any;
  mgr.chatPage = () => ({ items: [{ id: "i8" }, { id: "i9" }], more: 8 }) as any;
  const A = connect("d_aaaaaaaa");
  const B = connect("d_bbbbbbbb");
  await A.hub.call("chat.open", { id: "a1" });
  await B.hub.call("chat.open", { id: "a1" });
  await A.hub.call("chat.page", { id: "a1" });
  // i3 nobody was ever given (it used to be taken for a new one), i8 only A has.
  mgr.emit("chat.items", { id: "a1", items: [{ id: "i3" }, { id: "i8" }, { id: "i11" }, { id: "i12" }], at: [3, 8, 11, 12] });
  await until(() => A.events.length === 1 && B.events.length === 1);
  assert.deepEqual(A.events[0][1], { id: "a1", items: [{ id: "i8" }, { id: "i11" }, { id: "i12" }], at: [8, 11, 12] });
  assert.deepEqual(B.events[0][1], { id: "a1", items: [{ id: "i11" }, { id: "i12" }], at: [11, 12] });
  // The Mac's phone opens the chat its app has paged back in (one session): the app's rows still come.
  await A.hub.call("chat.open", { id: "a1", at: true });
  mgr.emit("chat.items", { id: "a1", items: [{ id: "i8" }], at: [8] });
  await until(() => A.events.length === 2);
  assert.deepEqual(A.events[1][1].at, [8]);
  // An older Mac's app takes any row it doesn't hold for a new one: reopened, only its window's.
  await A.hub.call("chat.open", { id: "a1" });
  mgr.emit("chat.items", { id: "a1", items: [{ id: "i8" }, { id: "i11" }], at: [8, 11] });
  await until(() => A.events.length === 3);
  assert.deepEqual(A.events[2][1].at, [11]);
});

test("chats are reference-counted: closed in the manager when the last session lets go", async () => {
  const { mgr, connect } = setup();
  const A = connect("d_aaaaaaaa");
  const B = connect("d_bbbbbbbb");
  await A.hub.call("chat.open", { id: "a1" });
  await B.hub.call("chat.open", { id: "a1" });
  await A.hub.call("chat.close", { id: "a1" });
  assert.ok(!mgr.calls.some(([m]) => m === "closeChat"));
  await B.hub.call("chat.close", { id: "a1" });
  assert.deepEqual(mgr.calls.filter(([m]) => m === "closeChat"), [["closeChat", "a1"]]);
  // A session that ends lets go too.
  await A.hub.call("chat.open", { id: "a1" });
  A.hub.close();
  await until(() => mgr.calls.filter(([m]) => m === "closeChat").length === 2);
});

test("streams belong to the session that attached them", async () => {
  const { mgr, connect } = setup();
  const A = connect("d_aaaaaaaa");
  const B = connect("d_bbbbbbbb");
  const { stream } = await A.hub.call<{ stream: string }>("term.attach", { id: "a1", cols: 80, rows: 24 });
  // The history that came before the attach answered reaches its owner.
  await until(() => A.events.some(([ev, d]) => ev === "term.data" && d.data === "history of a1"));
  await assert.rejects(B.hub.call("term.input", { stream, data: "x" }), (e: any) => e.kind === "not_found");
  await assert.rejects(B.hub.call("term.detach", { stream }), (e: any) => e.kind === "not_found");
  A.hub.notify("term.input", { stream, data: "ls\r" });
  await until(() => mgr.calls.some(([m]) => m === "termInput"));
  B.hub.notify("term.input", { stream, data: "rm -rf ~\r" });
  await tick(20);
  assert.deepEqual(mgr.calls.filter(([m]) => m === "termInput"), [["termInput", stream, "ls\r"]]);
  mgr.emit("term.data", { stream, data: "out" });
  await until(() => A.events.some(([, d]) => d.data === "out"));
  assert.ok(!B.events.some(([ev]) => ev.startsWith("term.")));
  // Other events reach everyone.
  mgr.emit("agents", { agents: [] });
  await until(() => B.events.some(([ev]) => ev === "agents"));
  // The session ends: its stream is detached.
  A.hub.close();
  await until(() => mgr.calls.some(([m, s]) => m === "detach" && s === stream));
});

test("a terminal that ends while it attaches still says so, after its history", async () => {
  const { connect } = setup();
  const A = connect("d_aaaaaaaa");
  const { stream } = await A.hub.call<{ stream: string }>("term.attach", { id: "short" });
  await until(() => A.events.some(([ev]) => ev === "term.closed"));
  assert.deepEqual(A.events.filter(([ev]) => ev.startsWith("term.")).map(([ev, d]) => [ev, d.stream]), [["term.data", stream], ["term.closed", stream]]);
  // It's gone: no input reaches it.
  await assert.rejects(A.hub.call("term.input", { stream, data: "x" }), (e: any) => e.kind === "not_found");
});

test("a device's new session ends its old one at once", async () => {
  const { daemon, connect } = setup();
  const first = connect("d_aaaaaaaa");
  await first.hub.call("chat.open", { id: "a1" });
  const second = connect("d_aaaaaaaa");
  assert.equal(daemon.sessions.size, 1);
  assert.ok(first.session.ended);
  await until(() => first.closed.length === 1);
  assert.equal(first.closed[0], 4000);
  assert.ok(await second.hub.call("agents.list"));
});

test("the allowlist runs first", async () => {
  const { connect } = setup();
  const A = connect("d_aaaaaaaa");
  for (const m of ["fs.reveal", "fs.openIn", "prefs.set", "routines.save", "bot.ensure", "chat.copy", "hello", "nope"]) {
    await assert.rejects(A.hub.call(m, {}), (e: any) => e instanceof RemoteError && e.kind === "unknown_method", m);
  }
  assert.ok(!REMOTE_METHODS.has("fs.chooseFolder"));
});

test("agents.create loses role, dispatcher and scratch; any folder the account can open", async () => {
  const { mgr, connect } = setup();
  const A = connect("d_aaaaaaaa");
  await A.hub.call("agents.create", { provider: "shell", cwd: "~/proj", role: "bot", dispatcher: "x", scratch: true, mode: "bypass" });
  assert.equal(mgr.created.length, 1);
  assert.equal(mgr.created[0].role, undefined);
  assert.equal(mgr.created[0].dispatcher, undefined);
  assert.equal(mgr.created[0].scratch, undefined);
  assert.equal(mgr.created[0].cwd, join(home, "proj"));
  assert.equal(mgr.created[0].mode, "bypass", "the app has full control");
  // Outside the home folder (a mounted disk, /data, /workspace): allowed.
  mkdirSync(join(scratch, "elsewhere"), { recursive: true });
  await A.hub.call("agents.create", { provider: "shell", cwd: join(scratch, "elsewhere") });
  assert.equal(mgr.created.length, 2);
  await assert.rejects(A.hub.call("agents.create", { provider: "shell", cwd: "relative" }), (e: any) => e.kind === "forbidden");
  await assert.rejects(A.hub.call("agents.create", { provider: "shell", cwd: join(scratch, "nowhere") }), (e: any) => e.kind === "not_found");
  // A file is no folder; one the account can't enter is refused (as root, every folder opens).
  writeFileSync(join(scratch, "a-file"), "x");
  await assert.rejects(A.hub.call("agents.create", { provider: "shell", cwd: join(scratch, "a-file") }), (e: any) => e.kind === "not_found");
  if (process.getuid?.() !== 0) {
    mkdirSync(join(scratch, "locked"), { recursive: true, mode: 0o000 });
    await assert.rejects(A.hub.call("agents.create", { provider: "shell", cwd: join(scratch, "locked") }), (e: any) => e.kind === "forbidden");
    chmodSync(join(scratch, "locked"), 0o755);
  }
  // The root and /etc too: the account's permissions are the limit.
  await A.hub.call("worktrees.branches", { cwd: "/" }).catch((e: any) => assert.notEqual(e.kind, "forbidden"));
  assert.equal(mgr.created.length, 2);
});

test("cli.dispatch: no shell, no mode, and the hub's device as dispatcher", async () => {
  const { mgr, connect } = setup();
  const A = connect("d_aaaaaaaa");
  await assert.rejects(A.hub.call("cli.dispatch", { provider: "shell", repo: "~/proj", task: "x" }), /Claude Code, Codex, Pi or Antigravity/);
  await assert.rejects(A.hub.call("cli.dispatch", { provider: "claude", repo: "~/proj", task: "!rm -rf /" }), (e: any) => e.kind === "refused");
  await A.hub.call("cli.dispatch", { provider: "claude", repo: "~/proj", task: "fix it", mode: "bypass", effort: "max", fast: true, caller: "t9" });
  assert.equal(mgr.created.length, 1);
  const c = mgr.created[0];
  assert.equal(c.mode, undefined);
  assert.equal(c.effort, undefined);
  assert.equal(c.fast, undefined);
  assert.equal(c.dispatcher, "hub:d_aaaaaaaa");
  assert.equal(c.cwd, join(home, "proj"));
});

test("tunnel.hello says what this machine can't do, and the relay token only once", async () => {
  const { daemon } = setup();
  const [a, b] = memoryFrames();
  daemon.addSession(b, "d_cccccccc", "the-token");
  const hub = new Tunnel(a, { role: "hub", pingMs: 1e9 });
  const r: any = await hub.call("tunnel.hello", { proto: 1, minProto: 1, core: "0.1.0" });
  assert.equal(r.device, "d_cccccccc");
  assert.equal(r.relayToken, "the-token");
  assert.deepEqual(r.caps, { reveal: false, openIn: false, pickers: false, clipboard: false });
  assert.equal(r.hcConnected, true);
  assert.equal((await hub.call<any>("tunnel.hello", {})).relayToken, undefined);
});

test("stream overflow answers with the screen", async () => {
  const mgr = new StubMgr();
  const daemon = new Daemon({ mgr: mgr as any, log: () => {}, tunnel: { streamQueueBytes: 1000 } });
  let slow = 1 << 30;
  const [a, b] = memoryFrames({ extra: [() => 0, () => slow] });
  daemon.addSession(b, "d_aaaaaaaa");
  const hub = new Tunnel(a, { role: "hub", pingMs: 1e9 });
  const got: [string, any][] = [];
  hub.onEvent((ev, d) => got.push([ev, d]));
  const { stream } = await hub.call<{ stream: string }>("term.attach", { id: "a1" });
  for (let i = 0; i < 20; i++) mgr.emit("term.data", { stream, data: "z".repeat(100) });
  await tick(20);
  slow = 0;
  await until(() => got.some(([, d]) => d.data === "SCREEN"));
  assert.deepEqual(got.map(([ev]) => ev), ["term.reset", "term.data"]);
});

test("daemon.lock: a second daemon is refused, a stale lock is taken over", async () => {
  const dir = remoteDir(join(scratch, "lockhome"));
  const lock = join(dir, "daemon.lock");
  const release = takeDaemonLock(lock);
  assert.throws(() => takeDaemonLock(lock), /already running \(pid \d+\)/);
  release();
  assert.ok(!existsSync(lock));
  // A live process that is some other program: stale.
  writeFileSync(lock, JSON.stringify({ pid: 1, startedMs: 0 }));
  takeDaemonLock(lock)();
  // A dead pid: stale.
  writeFileSync(lock, JSON.stringify({ pid: 2 ** 22 + 4321, startedMs: 0 }));
  takeDaemonLock(lock)();
  // A live ade-core serve in another process: refused.
  const c = spawn(process.execPath, ["-e", "setTimeout(() => {}, 60000)", "serve.ts"], { stdio: "ignore" });
  children.push(c);
  await tick(150);
  writeFileSync(lock, JSON.stringify({ pid: c.pid, startedMs: 0 }));
  assert.throws(() => takeDaemonLock(lock), new RegExp(`already running \\(pid ${c.pid}\\)`));
  c.kill("SIGKILL");
  await new Promise((r) => c.once("exit", r));
  takeDaemonLock(lock)();
});

test("1008 Replaced from the relay: status.json says displaced", async () => {
  const relay = await import("../../../relay/src/main.ts");
  const token = "op-token-daemon-test-0123456789";
  const r = await relay.startRelay(
    { listen: { host: "127.0.0.1", port: 0 }, tls: null, metrics: null, operatorTokenHashes: [relay.operatorHash(token)], trustProxy: false, log: { level: "warn", ip: "none" }, limits: { ...(await import("../../../relay/src/limits.ts")).DEFAULT_LIMITS } },
    { logSink: () => {} },
  );
  const h1 = join(scratch, "d1");
  const io = { home: h1, out: () => {}, err: (s: string) => assert.fail(s), stdin: async () => token, isTTY: false };
  assert.equal(await runServe(["init", "--relay", `127.0.0.1:${r.port}`, "--relay-token-file", "-"], io), 0);
  // A second machine with the same daemon.json (a copied home): it takes the route.
  const h2 = join(scratch, "d2");
  cpSync(join(h1, "remote", "daemon.json"), join(remoteDir(h2), "daemon.json"));
  const logs: string[] = [];
  const timing = { baseBackoffMs: 20, displacedMs: 60_000 };
  const d1 = await startDaemon({ home: h1, log: (s) => logs.push(s), mgr: new StubMgr() as any, timing });
  const status1 = () => readJson<any>(join(h1, "remote", "status.json"), {});
  await until(() => status1().relay === "connected");
  assert.equal(status1().pid, process.pid);
  const d2 = await startDaemon({ home: h2, log: () => {}, mgr: new StubMgr() as any, timing });
  await until(() => status1().relay === "displaced");
  assert.match(status1().error, /another daemon/);
  assert.equal(readJson<any>(join(h2, "remote", "status.json"), {}).relay, "connected");
  await d2.stop();
  await d1.stop();
  assert.ok(!existsSync(join(h1, "remote", "daemon.lock")));
  await r.close();
});

test("a jump in the clock (the machine slept) drops every link and reconnects at once", async () => {
  const relay = await import("../../../relay/src/main.ts");
  const token = "op-token-wake-test-0123456789abc";
  const r = await relay.startRelay(
    { listen: { host: "127.0.0.1", port: 0 }, tls: null, metrics: null, operatorTokenHashes: [relay.operatorHash(token)], trustProxy: false, log: { level: "warn", ip: "none" }, limits: { ...(await import("../../../relay/src/limits.ts")).DEFAULT_LIMITS } },
    { logSink: () => {} },
  );
  const h = join(scratch, "wake");
  const io = { home: h, out: () => {}, err: (s: string) => assert.fail(s), stdin: async () => token, isTTY: false };
  assert.equal(await runServe(["init", "--relay", `127.0.0.1:${r.port}`, "--relay-token-file", "-"], io), 0);
  let skew = 0;
  const logs: string[] = [];
  const d = await startDaemon({ home: h, log: (s) => logs.push(s), mgr: new StubMgr() as any, now: () => Date.now() + skew, timing: { tickMs: 20, baseBackoffMs: 5_000 } });
  await until(() => d.link.state === "connected");
  const [a, b] = memoryFrames();
  const s = d.daemon.addSession(b, "d_aaaaaaaa");
  const hub = new Tunnel(a, { role: "hub", pingMs: 1e9 });
  const closed: number[] = [];
  hub.onClose((c) => closed.push(c));
  skew += 3_600_000;
  await until(() => logs.some((l) => /woke from sleep/.test(l)));
  await until(() => closed.length === 1);
  assert.equal(closed[0], 4000);
  assert.ok(s.ended);
  // Without waiting out the 5 s backoff.
  await until(() => d.link.state === "connected", 2_000);
  await d.stop();
  await r.close();
});

test("tunnel.revokeSelf: the hub hears {revoked:true} before the 4009 close", async () => {
  const { daemon, connect } = setup();
  const revoked: string[] = [];
  // As startDaemon does: saved now, the relay told and the device cut off right after.
  daemon.revokeSelf = (d) => {
    revoked.push(d);
    setImmediate(() => daemon.closeDevice(d, 4009, "revoked"));
  };
  const A = connect("d_aaaaaaaa");
  assert.deepEqual(await A.hub.call("tunnel.revokeSelf"), { revoked: true });
  assert.deepEqual(revoked, ["d_aaaaaaaa"]);
  await until(() => A.closed.length === 1);
  assert.equal(A.closed[0], 4009);
  assert.equal(daemon.sessions.size, 0);
});


test("a link made while the daemon runs reaches the relay's admission at once, not on the poll", async () => {
  const h = join(scratch, "pairnow");
  const io = { home: h, out: () => {}, err: () => {}, stdin: async () => "op-token-pairnow-0123456789abcdef", isTTY: false };
  assert.equal(await runServe(["init", "--relay", "127.0.0.1:9", "--relay-token-file", "-"], io), 0);
  const dir = remoteDir(h);
  // A home set up before init made pairing/: the daemon makes it before it watches.
  rmSync(join(dir, "pairing"), { recursive: true, force: true });
  const d = await startDaemon({ home: h, log: () => {}, mgr: new StubMgr() as any, timing: { pollMs: 60_000, baseBackoffMs: 60_000 } });
  try {
    assert.equal(statSync(join(dir, "pairing")).mode & 0o777, 0o700);
    const admitted: string[][] = [];
    const set = d.link.setAdmission.bind(d.link);
    d.link.setAdmission = (a: string[], r: string[]) => {
      admitted.push(a);
      return set(a, r);
    };
    const { createPairing } = await import("../../src/remote/pairing.ts");
    const { tokenHash } = await import("../../src/remote/channel.ts");
    // macOS's fs.watch (FSEvents) can miss a change made in its first moments; a real `serve
    // pair` comes long after the daemon started, so the watcher gets that moment here too.
    await new Promise((r) => setTimeout(r, 500));
    const p = createPairing(dir);
    await until(() => admitted.some((a) => a.includes(tokenHash(p.ct))), 2_000);
  } finally {
    await d.stop();
  }
});

test("the daemon runs the upkeep the Mac does: a due Continue at is sent, worktree cleanup ticks; the Mac's rules are kept", async () => {
  const { AgentManager } = await import("../../src/agents.ts");
  const h = join(scratch, "upkeep");
  const io = { home: h, out: () => {}, err: () => {}, stdin: async () => "op-token-upkeep-0123456789abcdef", isTTY: false };
  assert.equal(await runServe(["init", "--relay", "127.0.0.1:9", "--relay-token-file", "-"], io), 0);
  const mgr: any = new AgentManager();
  // No herdr-core here: one agent, idle, and what it is sent.
  const sent: [string, string][] = [];
  let cleanups = 0;
  mgr.start = async () => {};
  mgr.list = () => [];
  mgr.connected = true;
  mgr.sessions.set("a1", {});
  mgr.viewState = () => "idle";
  mgr.markDirty = () => {};
  mgr.send = async (id: string, text: string) => void sent.push([id, text]);
  mgr.tickCleanup = async () => {
    cleanups++;
    return [];
  };
  mgr.state.state.resumeAt = { a1: { at: Date.now() - 1_000, text: "carry on" } };
  const d = await startDaemon({ home: h, log: () => {}, mgr, timing: { pollMs: 60_000, baseBackoffMs: 60_000, resumeMs: 20, cleanupFirstMs: 20, cleanupMs: 60_000 } });
  try {
    await until(() => sent.length === 1 && cleanups >= 1);
    assert.deepEqual(sent, [["a1", "carry on"]]);
    assert.equal(mgr.state.state.resumeAt, undefined);
    // The hub sends the Mac's cleanup rules and branch prefix; the daemon's prefs keep them.
    const [a, b] = memoryFrames();
    d.daemon.addSession(b, "d_upkeep1");
    const hub = new Tunnel(a, { role: "hub", pingMs: 1e9 });
    assert.deepEqual(await hub.call("tunnel.upkeep", { cleanup: { merged: true, unusedDays: 5, junk: 1 }, branchPrefix: "sam/", snoozeIdleMinutes: 60 }), { ok: true });
    assert.deepEqual(mgr.state.state.prefs.cleanup, { merged: true, unusedDays: 5 });
    assert.equal(mgr.branchPrefix(), "sam/");
    assert.equal(mgr.snoozeIdleMinutes(), 60);
    await hub.call("tunnel.upkeep", { snoozeIdleMinutes: 0 });
    assert.equal(mgr.snoozeIdleMinutes(), 0, "auto-snooze off on the Mac: off here");
    // Turned off on the Mac: off here too, and the defaults back.
    await hub.call("tunnel.upkeep", {});
    assert.equal(mgr.state.state.prefs.cleanup, undefined);
    assert.equal(mgr.branchPrefix(), "ade/");
    assert.equal(mgr.snoozeIdleMinutes(), 240);
    // The most workers a swarm has here; a Mac that never set it leaves what another one did.
    await hub.call("tunnel.upkeep", { swarmWorkers: 24 });
    assert.deepEqual(mgr.state.state.prefs.swarmWorkers, { local: 24 });
    await hub.call("tunnel.upkeep", {});
    assert.deepEqual(mgr.state.state.prefs.swarmWorkers, { local: 24 });
    await hub.call("tunnel.upkeep", { swarmWorkers: 12 });
    assert.deepEqual(mgr.state.state.prefs.swarmWorkers, { local: 12 });
    hub.close();
  } finally {
    await d.stop();
  }
  const n = cleanups;
  await tick(60);
  assert.equal(cleanups, n, "stopped with the daemon");
});

test("an older manager without upkeep rules answers tunnel.upkeep with unknown_method", async () => {
  const d = new Daemon({ mgr: new StubMgr() as any, log: () => {} });
  const [a, b] = memoryFrames();
  d.addSession(b, "d_old00001");
  const hub = new Tunnel(a, { role: "hub", pingMs: 1e9 });
  await assert.rejects(hub.call("tunnel.upkeep", {}), (e: any) => e.kind === "unknown_method");
  hub.close();
  d.stop();
});

test("swarms on a machine: `ade swarm` from a member's terminal is answered there, and nothing else is", async () => {
  const { AgentManager } = await import("../../src/agents.ts");
  const { cliPath, socketPath } = await import("../../src/bot.ts");
  const h = join(scratch, "swarms");
  const io = { home: h, out: () => {}, err: () => {}, stdin: async () => "op-token-swarms-0123456789abcdef", isTTY: false };
  assert.equal(await runServe(["init", "--relay", "127.0.0.1:9", "--relay-token-file", "-"], io), 0);
  const mgr: any = new AgentManager();
  mgr.start = async () => {};
  mgr.connected = true;
  let n = 0;
  const runs: any[] = [];
  mgr.hc = {
    async call(m: string, p: any) {
      if (m !== "terminal.run") return {};
      runs.push(p);
      return { address: `t${++n}`, state: "live", labels: p.labels, cwd: p.cwd, created_ms: Date.now() - 60_000, status: { state: "idle" } };
    },
  };
  const d = await startDaemon({ home: h, log: () => {}, mgr, timing: { pollMs: 60_000, baseBackoffMs: 60_000 } });
  const ade = (terminal: string, ...args: string[]) =>
    new Promise<{ code: number | null; out: string }>((res) => {
      const c = spawn(cliPath(), args, { env: { ...process.env, HC_TERMINAL_ID: terminal, HERDR_PANE_ID: "" }, stdio: ["ignore", "pipe", "pipe"] });
      children.push(c);
      let out = "";
      c.stdout!.on("data", (b) => (out += b));
      c.stderr!.on("data", (b) => (out += b));
      c.on("close", (code) => res({ code, out }));
    });
  try {
    const [a, b] = memoryFrames();
    d.daemon.addSession(b, "d_swarm1");
    const hub = new Tunnel(a, { role: "hub", pingMs: 1e9 });
    const events: any[] = [];
    hub.onEvent((ev, x) => ev === "swarms" && events.push(x));
    assert.equal(((await hub.call("tunnel.hello", {})) as any).swarms, true);
    await until(() => existsSync(socketPath()));
    assert.equal(statSync(socketPath()).mode & 0o777, 0o600);
    // What the start screen doesn't choose is dropped; the folder is checked as for any agent.
    const r: any = await hub.call("swarm.start", { create: { provider: "claude", cwd: "~/proj", mode: "plan", role: "bot", dispatcher: "x", swarm: "sw0/x", scratch: true }, task: "Port it" });
    assert.equal(r.agent.swarm.name, "coordinator");
    assert.equal(r.agent.role, undefined);
    assert.equal(runs[0].cwd, join(home, "proj"));
    assert.equal(runs[0].labels["ade-swarm"], undefined);
    assert.ok(runs[0].argv.includes(`Bash(${cliPath()} swarm:*)`), "its `ade swarm` needs no asking");
    await assert.rejects(hub.call("swarm.start", { create: { provider: "claude", cwd: join(scratch, "nowhere") }, task: "x" }), (e: any) => e.kind === "not_found");
    await assert.rejects(hub.call("swarm.start", { create: { provider: "shell", cwd: "~/proj" }, task: "x" }), /can coordinate/);
    const add = await ade("t1", "swarm", "add", "parser", "Write the parser");
    assert.equal(add.code, 0, add.out);
    assert.equal(mgr.swarms.views()[0].members[1].name, "parser");
    await until(() => events.some((e) => e.swarms[0]?.members.length === 2));
    const board: any = await hub.call("swarm.board", { id: r.swarm.id, since: 0 });
    assert.ok(board.posts.some((p: any) => /Write the parser/.test(p.text)));
    // Posted again under the same id (its answer was lost): once on the board.
    for (let i = 0; i < 2; i++) await hub.call("swarm.post", { id: r.swarm.id, text: "Use Rust", mid: "0123456789abcdef" });
    assert.equal(((await hub.call("swarm.board", { id: r.swarm.id })) as any).posts.filter((p: any) => p.text === "Use Rust").length, 1);
    // Not a member; not a swarm's command.
    assert.notEqual((await ade("t99", "swarm", "status")).code, 0);
    const other = await ade("t1", "overview");
    assert.notEqual(other.code, 0);
    assert.match(other.out, /only runs `ade swarm/);
    hub.close();
  } finally {
    await d.stop();
    for (const x of mgr.sessions.values()) x.tail?.stop();
  }
  assert.equal(existsSync(socketPath()), false, "gone with the daemon");
  // Posted while the daemon starts again (an update): it gets there, though its agents are found later still.
  const late = ade("t1", "swarm", "post", "said during the restart");
  await tick(700);
  mgr.connected = false;
  const d2 = await startDaemon({ home: h, log: () => {}, mgr, timing: { pollMs: 60_000, baseBackoffMs: 60_000 } });
  setTimeout(() => (mgr.connected = true), 600);
  const got = await late;
  assert.equal(got.code, 0, got.out);
  assert.ok(mgr.swarms.list[0].posts.some((p: any) => p.text === "said during the restart"));
  await d2.stop();
  // Shepherd itself runs on this account: its socket, mailbox and swarms are its own.
  const { openCliSocket } = await import("../../src/cli-socket.ts");
  const own = await openCliSocket(() => {}, () => {});
  const file = join(process.env.ADE_HOME!, "swarms.json");
  writeFileSync(file, "[]");
  const d3 = await startDaemon({ home: h, log: () => {}, mgr, timing: { pollMs: 60_000, baseBackoffMs: 60_000 } });
  assert.equal(d3.daemon.swarms, false);
  await d3.stop();
  assert.equal(statSync(file).size, 2, "left as the other core has it");
  assert.equal(own.mine(), true, "still its own socket");
  own.close();
  // Started while the daemon runs, it takes them over: the daemon stops saving and running them at once.
  const d4 = await startDaemon({ home: h, log: () => {}, mgr, timing: { pollMs: 60_000, baseBackoffMs: 60_000 } });
  assert.equal(d4.daemon.swarms, true);
  const [x, y] = memoryFrames();
  d4.daemon.addSession(y, "d_swarm2");
  const hub = new Tunnel(x, { role: "hub", pingMs: 1e9 });
  const app = await openCliSocket(() => {}, () => {});
  writeFileSync(file, "[]");
  mgr.swarms.userPost(mgr.swarms.list[0].id, "changed here too late");
  mgr.swarms.flush();
  assert.equal(statSync(file).size, 2, "not written over");
  assert.equal(d4.daemon.swarms, false);
  await assert.rejects(hub.call("swarm.post", { id: mgr.swarms.list[0].id, text: "x" }), /can't run on this machine now/);
  // Its Mac is let go a moment later: it comes back, and is told there are no swarms here.
  await tick(400);
  assert.equal(d4.daemon.sessions.size, 0);
  hub.close();
  await d4.stop();
  assert.equal(app.mine(), true);
  app.close();
  mgr.swarms.off = false;
  mgr.swarms.mine = () => true;
  mgr.swarms.flush();
  for (const x of mgr.sessions.values()) x.tail?.stop();
  assert.ok(existsSync(join(process.env.ADE_HOME!, "swarms.json")), "the swarms are saved");
});
