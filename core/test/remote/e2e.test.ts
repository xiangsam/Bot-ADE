// End to end on this computer, 127.0.0.1 only (FINAL §11.2): our relay, a daemon (`ade-core
// serve`) and two hub cores (`ade-core` as the Mac app runs it, over stdio), each a process of
// its own with its own ADE_HOME, HOME, herdr-core session and XDG dirs. The hubs pair from real
// links and drive a Terminal agent on the machine; then the relay is killed and restarted, and
// each side revokes the other. Skipped unless ADE_E2E=1: it starts herdr-core servers.
//
//   ADE_E2E=1 node --test test/remote/e2e.test.ts
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { WebSocket } from "ws";

const on = process.env.ADE_E2E === "1";
const hcBin = process.env.ADE_HC ?? [join(homedir(), ".local", "bin", "hc"), "/opt/homebrew/bin/hc", "/usr/local/bin/hc"].find((p) => existsSync(p));
const skip = !on ? "set ADE_E2E=1 to run" : !hcBin ? "no hc binary" : false;

const repo = fileURLToPath(new URL("../../../", import.meta.url));
const node = process.execPath;
// Short: herdr-core's socket path under XDG_RUNTIME_DIR must fit in 103 bytes on macOS.
const root = join(process.env.ADE_E2E_ROOT ?? "/private/tmp/ade-hook/relay-e2e", String(process.pid));

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
async function until<T>(f: () => T | undefined | false | Promise<T | undefined | false>, ms: number, what: string): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await f();
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out after ${ms} ms waiting for ${what}`);
    await tick(50);
  }
}

/** One side's own world: HOME, ADE_HOME, herdr-core session and XDG dirs. */
function world(name: string): Record<string, string> {
  const home = join(root, name);
  const xdg = join(root, `x${name}`);
  for (const d of ["config", "state", "data", "run"]) mkdirSync(join(xdg, d), { recursive: true, mode: 0o700 });
  mkdirSync(join(home, ".ade"), { recursive: true });
  return {
    PATH: process.env.PATH ?? "/usr/bin:/bin",
    HOME: home,
    ADE_HOME: join(home, ".ade"),
    ADE_HC: hcBin!,
    ADE_BOT_DIR: join(home, "bot"),
    HC_SESSION: `ade-e2e-${name}-${process.pid}`,
    XDG_CONFIG_HOME: join(xdg, "config"),
    XDG_STATE_HOME: join(xdg, "state"),
    XDG_DATA_HOME: join(xdg, "data"),
    XDG_RUNTIME_DIR: join(xdg, "run"),
    SHELL: "/bin/sh",
    LANG: "en_US.UTF-8",
  };
}

const procs: ChildProcess[] = [];
const worlds: Record<string, string>[] = [];
function start(args: string[], env: Record<string, string>, stdio: "pipe" | "ignore" = "pipe"): ChildProcess {
  const p = spawn(node, ["--no-warnings", ...args], { env, stdio: ["pipe", stdio, stdio] });
  procs.push(p);
  return p;
}
const gone = (p: ChildProcess) => p.exitCode !== null || p.signalCode !== null;
async function stop(p: ChildProcess, sig: NodeJS.Signals = "SIGTERM") {
  if (gone(p)) return;
  p.kill(sig);
  await until(() => gone(p), 10_000, "a process to exit").catch(() => p.kill("SIGKILL"));
}

/** `ade-core serve …` on the daemon's world, to the end. */
function serve(env: Record<string, string>, args: string[], input?: string): string {
  return execFileSync(node, ["--no-warnings", join(repo, "core/src/serve.ts"), ...args], { env, input, encoding: "utf8", timeout: 30_000 });
}

/** A hub core over stdio, as the app runs it. */
class Core {
  p: ChildProcess;
  events: { ev: string; d: any }[] = [];
  #n = 0;
  #pending = new Map<number, (m: any) => void>();
  constructor(env: Record<string, string>) {
    this.p = start([join(repo, "core/src/main.ts")], env);
    this.p.stderr!.on("data", () => {});
    createInterface({ input: this.p.stdout! }).on("line", (line) => {
      const m = JSON.parse(line);
      if (m.id != null && this.#pending.has(m.id)) {
        this.#pending.get(m.id)!(m);
        this.#pending.delete(m.id);
      } else if (m.ev) this.events.push({ ev: m.ev, d: m.d });
    });
  }
  /** The whole reply: {r} or {e}. */
  raw(m: string, p: unknown = {}, ms = 30_000): Promise<any> {
    const id = ++this.#n;
    this.p.stdin!.write(JSON.stringify({ id, m, p }) + "\n");
    return Promise.race([
      new Promise((res) => this.#pending.set(id, res)),
      tick(ms).then(() => ({ e: { message: `${m} timed out`, kind: "test_timeout" } })),
    ]);
  }
  async call(m: string, p: unknown = {}, ms?: number): Promise<any> {
    const r = await this.raw(m, p, ms);
    if (r.e) throw Object.assign(new Error(`${m}: ${r.e.message}`), { kind: r.e.kind });
    return r.r;
  }
  notify(m: string, p: unknown) {
    this.p.stdin!.write(JSON.stringify({ m, p }) + "\n");
  }
  /** Everything a stream has shown since event `from`. */
  screen(stream: string, from = 0) {
    return this.events.slice(from).filter((e) => e.ev === "term.data" && e.d.stream === stream).map((e) => e.d.data).join("");
  }
  machine(slug: string) {
    return this.call("machines.list").then((l: any[]) => l.find((m) => m.slug === slug));
  }
  /** `ade …` as the bot runs it, against this core's socket. */
  ade(env: Record<string, string>, args: string[]): { code: number; out: string } {
    try {
      return { code: 0, out: execFileSync(node, ["--no-warnings", join(repo, "core/src/cli.ts"), ...args], { env, encoding: "utf8", timeout: 60_000, stdio: ["ignore", "pipe", "pipe"] }) };
    } catch (e: any) {
      return { code: e.status ?? 1, out: `${e.stdout ?? ""}${e.stderr ?? ""}` };
    }
  }
  async close() {
    if (gone(this.p)) return;
    this.p.stdin!.end();
    await until(() => gone(this.p), 10_000, "the core to exit").catch(() => this.p.kill("SIGKILL"));
  }
}

/** Our relay on 127.0.0.1: port 0 the first time, then the same port again. */
async function startRelay(port: number): Promise<{ p: ChildProcess; port: number }> {
  const conf = join(root, "relay", "relay.json");
  const c = JSON.parse(readFileSync(conf, "utf8"));
  c.listen.port = port;
  writeFileSync(conf, JSON.stringify(c));
  const p = start([join(repo, "relay/src/main.ts"), "--config", conf], { PATH: process.env.PATH ?? "" });
  p.stderr!.on("data", () => {});
  const first = await new Promise<string>((res, rej) => {
    createInterface({ input: p.stdout! }).once("line", res);
    p.once("exit", (code) => rej(new Error(`relay exited ${code}`)));
  });
  p.stdout!.resume();
  const ev = JSON.parse(first);
  assert.equal(ev.ev, "listening");
  return { p, port: ev.port };
}

after(async () => {
  for (const p of procs) if (!gone(p)) p.kill("SIGTERM");
  await tick(500);
  for (const p of procs) if (!gone(p)) p.kill("SIGKILL");
  // Only this test's own herdr-core servers: each session with its own XDG dirs, never a bare `hc`.
  for (const env of worlds) {
    try {
      execFileSync(hcBin!, ["server", "stop"], { env, timeout: 20_000, stdio: "ignore" });
    } catch {}
  }
  rmSync(root, { recursive: true, force: true });
  try {
    rmdirSync(dirname(root)); // only when no other run is using it
  } catch {}
});

/** What the relay says to a client socket with this admission token: 101 (open) or the refusal. */
function admit(port: number, sid: string, token: string): Promise<number> {
  return new Promise((res) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?role=client&serverId=${sid}&v=2`, { headers: { Authorization: `Bearer ${token}` } });
    ws.on("unexpected-response", (_q, r) => {
      res(r.statusCode ?? 0);
      ws.terminate();
    });
    ws.on("error", () => {});
    ws.on("open", () => {
      res(101);
      ws.close();
    });
  });
}
/** A hub's record of the machine: its route and relay token. */
const recordOf = (env: Record<string, string>) => JSON.parse(readFileSync(join(env.ADE_HOME, "remote", "machines.json"), "utf8")).find((m: any) => m.slug === "build-box");

test("a Mac pairs with a machine through the relay, drives it, survives a relay restart, and each side can revoke", { skip, timeout: 300_000 }, async (t) => {
  mkdirSync(join(root, "relay"), { recursive: true });
  const D = world("d");
  const A = world("a");
  const B = world("b");
  worlds.push(D, A, B);

  // The relay, with a fresh operator token.
  const tok = JSON.parse(execFileSync(node, ["--no-warnings", join(repo, "relay/src/main.ts"), "token"], { encoding: "utf8" }));
  writeFileSync(
    join(root, "relay", "relay.json"),
    JSON.stringify({ listen: { host: "127.0.0.1", port: 0 }, tls: null, metrics: null, operatorTokenHashes: [tok.hash], log: { level: "info", ip: "none" } }),
  );
  let relay = await startRelay(0);
  const port = relay.port;

  // The machine: init with the token on stdin, a pairing link per Mac, then the daemon.
  serve(D, ["init", "--relay", `127.0.0.1:${port}`, "--relay-token-file", "-", "--name", "Build Box"], tok.token);
  const linkOf = (s: string) => s.split("\n").map((l) => l.trim()).find((l) => l.startsWith("ade://pair#"))!;
  const linkA = linkOf(serve(D, ["pair", "--no-qr"]));
  const linkB = linkOf(serve(D, ["pair", "--no-qr"]));
  assert.ok(linkA && linkB && linkA !== linkB);
  const daemon = start([join(repo, "core/test/remote/e2e-daemon.ts")], D);
  daemon.stdout!.resume();
  const daemonLog: string[] = [];
  daemon.stderr!.on("data", (b) => daemonLog.push(String(b)));
  const status = () => {
    try {
      return JSON.parse(readFileSync(join(D.ADE_HOME, "remote", "status.json"), "utf8"));
    } catch {
      return {};
    }
  };
  await until(() => status().relay === "connected", 20_000, "the daemon on the relay");

  const a = new Core(A);
  const slug = "build-box";
  let agentId = "";
  let stream = "";

  await t.test("pairing with a real link brings the machine online", async () => {
    const hello = await a.call("hello");
    assert.deepEqual(hello.machines.map((m: any) => m.slug), ["local"]);
    const preview = await a.call("machines.parse", { link: linkA });
    assert.equal(preview.name, "Build Box");
    assert.match(preview.fingerprint, /^sha256:[0-9a-f]{64}$/);
    const m = await a.call("machines.pair", { link: linkA });
    assert.equal(m.slug, slug);
    assert.equal(m.state, "online");
    assert.ok(a.events.some((e) => e.ev === "machines" && e.d.machines.some((x: any) => x.slug === slug && x.state === "online")));
    // The link works once. The relay no longer admits it, which the hub can't tell from a link
    // the machine hasn't picked up yet: it tries once more, then says both.
    const again = await a.raw("machines.pair", { link: linkA });
    assert.ok(["link_pending", "link_used"].includes(again.e?.kind), again.e?.kind);
    assert.match(again.e?.message ?? "", /already used/);
  });

  await t.test("a Terminal agent on the machine: namespaced in the list, its output streams", async () => {
    const created = await a.call("agents.create", { machine: slug, provider: "shell", cwd: D.HOME, title: "remote shell" });
    agentId = created.id;
    assert.match(agentId, new RegExp(`^${slug}:`));
    assert.equal(created.machine, slug);
    const list = await a.call("agents.list");
    const mine = list.find((x: any) => x.id === agentId);
    assert.ok(mine, "the remote agent is in the merged list");
    assert.equal(mine.machine, slug);
    assert.match(mine.terminal ?? "", new RegExp(`^${slug}/`));
    assert.ok(list.every((x: any) => x.machine === "local" || x.id.startsWith(`${slug}:`)));
    // The herdr-core of the machine may take a moment to connect before the shell is live.
    const r = await a.call("term.attach", { id: agentId, cols: 80, rows: 24 });
    stream = r.stream;
    assert.match(stream, new RegExp(`^${slug}:\\d+$`));
    a.notify("term.input", { stream, data: "echo hi-$((40+2))\r" });
    await until(() => a.screen(stream).includes("hi-42"), 20_000, "the shell's output");
  });

  await t.test("a chat opens and a message is delivered", async () => {
    const chat = await a.call("chat.open", { id: agentId });
    assert.ok(Array.isArray(chat.items));
    assert.equal(chat.agent.id, agentId);
    assert.equal(chat.agent.machine, slug);
    const from = a.events.length;
    await a.call("agents.send", { id: agentId, text: "echo sent-$((6*7))" });
    await until(() => a.screen(stream, from).includes("sent-42"), 20_000, "the message to run");
    const md = await a.call("chat.markdown", { id: agentId });
    assert.equal(typeof md.markdown, "string");
  });

  await t.test("a 3 MiB upload in 3 chunks lands in the machine's files", async () => {
    const bytes = Buffer.alloc(3 << 20);
    for (let i = 0; i < bytes.length; i++) bytes[i] = i % 251;
    const upload = "0123456789abcdef";
    let path = "";
    for (let seq = 0; seq < 3; seq++) {
      const r = await a.call("agents.putChunk", { id: agentId, upload, seq, name: "big.bin", data: bytes.subarray(seq << 20, (seq + 1) << 20).toString("base64"), final: seq === 2 });
      if (seq < 2) assert.deepEqual(r, { ok: true });
      else path = r.path;
    }
    assert.ok(path.startsWith(join(D.ADE_HOME, "files") + "/"), path);
    assert.ok(readFileSync(path).equals(bytes));
  });

  await t.test("URLs from the machine: https passes, localhost is marked, anything else is dropped", async () => {
    const pr = async (url: string) => {
      writeFileSync(join(D.ADE_HOME, "pr-url"), url);
      return a.call("git.pr", { id: agentId, fresh: true });
    };
    const ok = await pr("https://git.example.net/o/r/pull/7");
    assert.equal(ok.url, "https://git.example.net/o/r/pull/7");
    assert.equal(ok.remoteLocal, undefined);
    const local = await pr("http://localhost:5173/");
    assert.equal(local.url, "http://localhost:5173/");
    assert.equal(local.remoteLocal, true);
    for (const bad of ["file:///etc/passwd", "/etc/passwd", "javascript:alert(1)", "x-apple.systempreferences:"]) assert.equal((await pr(bad)).url, undefined, bad);
    // Nothing the machine names reaches Finder or Open In on the Mac.
    for (const m of ["fs.reveal", "fs.openIn", "fs.openAt"]) assert.equal((await a.raw(m, { id: agentId, path: "/etc" })).e?.kind, "remote_unsupported", m);
  });

  await t.test("the bot sees the machine's agents with its local limits", async () => {
    const ov = a.ade(A, ["overview"]);
    assert.equal(ov.code, 0, ov.out);
    assert.ok(ov.out.includes(agentId.slice(0, slug.length + 1)), ov.out);
    const machines = a.ade(A, ["machines"]);
    assert.ok(machines.out.includes(slug), machines.out);
    const shell = a.ade(A, ["dispatch", "--machine", slug, "--provider", "shell", "--repo", "~/", "list files"]);
    assert.notEqual(shell.code, 0, shell.out);
    assert.match(shell.out, /Claude Code, Codex, Pi or Antigravity/);
    const typed = a.ade(A, ["message", `${slug}:${agentId.slice(slug.length + 1, slug.length + 9)}`, "rm -rf ~"]);
    assert.notEqual(typed.code, 0, typed.out);
    assert.match(typed.out, /can't type into a terminal/);
  });

  const b = new Core(B);
  let streamB = "";
  await t.test("a second Mac's session doesn't break the first's", async () => {
    const m = await b.call("machines.pair", { link: linkB });
    assert.equal(m.state, "online");
    assert.notEqual(m.device, (await a.machine(slug)).device);
    const list = await b.call("agents.list");
    assert.ok(list.some((x: any) => x.id === agentId));
    streamB = (await b.call("term.attach", { id: agentId, cols: 80, rows: 24 })).stream;
    await b.call("chat.open", { id: agentId });
    // The first Mac is still online, and its terminal still works; the second sees it too.
    assert.equal((await a.machine(slug)).state, "online");
    const fromA = a.events.length;
    const fromB = b.events.length;
    a.notify("term.input", { stream, data: "echo still-$((1+1))\r" });
    await until(() => a.screen(stream, fromA).includes("still-2"), 20_000, "the first Mac's output");
    await until(() => b.screen(streamB, fromB).includes("still-2"), 20_000, "the second Mac's view of it");
    // And the second Mac types into its own stream without taking the first's away.
    b.notify("term.input", { stream: streamB, data: "echo from-b-$((3*3))\r" });
    await until(() => a.screen(stream, fromA).includes("from-b-9"), 20_000, "the first Mac seeing the second's input");
  });

  await t.test("killing the relay and starting it again reconnects, onto the same stream", async () => {
    await stop(relay.p, "SIGKILL");
    await until(async () => (await a.machine(slug)).state !== "online", 60_000, "the machine to drop");
    const from = a.events.length;
    relay = await startRelay(port);
    await until(async () => (await a.machine(slug)).state === "online", 60_000, "the machine back online");
    await until(async () => (await b.machine(slug)).state === "online", 60_000, "the second Mac back online");
    await until(() => a.events.slice(from).some((e) => e.ev === "term.reset" && e.d.stream === stream), 20_000, "term.reset on the same stream");
    await until(() => a.screen(stream, from).includes("hi-42"), 20_000, "the replay");
    const later = a.events.length;
    a.notify("term.input", { stream, data: "echo back-$((2+3))\r" });
    await until(() => a.screen(stream, later).includes("back-5"), 20_000, "the shell after the restart");
    await a.call("agents.stop", { id: agentId });
  });

  await t.test("the Mac revokes itself: its token stops working, the other Mac is untouched", async () => {
    const devB = (await b.machine(slug)).device;
    const recB = recordOf(B);
    const r = await b.call("machines.remove", { slug });
    assert.deepEqual(r, { removed: true, pending: false });
    assert.equal(await b.machine(slug), undefined);
    assert.ok(!(await b.call("agents.list")).some((x: any) => x.machine === slug));
    const devs = JSON.parse(readFileSync(join(D.ADE_HOME, "remote", "devices.json"), "utf8"));
    assert.ok(devs.find((d: any) => d.id === devB)?.revokedMs);
    assert.ok(!existsSync(join(B.ADE_HOME, "remote", "machines.json")) || !recordOf(B), "the key is gone from the Mac");
    // The daemon tells the relay just after it answers. One try only: each 401 counts against
    // 127.0.0.1's auth-failure budget at the relay.
    await tick(500);
    assert.equal(await admit(relay.port, recB.sid, recB.relayToken), 401);
    assert.equal((await a.machine(slug)).state, "online");
    assert.ok((await a.call("agents.list")).some((x: any) => x.id === agentId));
  });

  await t.test("the machine revokes a Mac with `serve devices rm`: cut off within 6 s, and stays out", async () => {
    const devA = (await a.machine(slug)).device;
    const recA = recordOf(A);
    const t0 = Date.now();
    serve(D, ["devices", "rm", devA]);
    await until(async () => (await a.machine(slug)).state === "revoked", 6_000, "revoked");
    assert.ok(Date.now() - t0 < 6_000);
    await a.call("machines.reconnect", { slug });
    await tick(1500);
    assert.equal((await a.machine(slug)).state, "revoked");
    assert.equal(await admit(relay.port, recA.sid, recA.relayToken), 401);
    assert.equal((await a.raw("chat.open", { id: agentId })).e?.kind, "machine_offline");
    assert.ok(!daemonLog.join("").includes("still-2"), "the daemon never logs terminal input");
  });

  await a.close();
  await b.close();
  await stop(daemon);
  assert.ok(!existsSync(join(D.ADE_HOME, "remote", "daemon.lock")));
  await stop(relay.p);
});
