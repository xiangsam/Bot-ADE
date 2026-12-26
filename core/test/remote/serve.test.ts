// The daemon for real, in-process: our relay on 127.0.0.1, `serve init` and `serve pair` on a
// scratch ADE_HOME, a real AgentManager on its own herdr-core session (scratch HC_SESSION and XDG
// dirs, stopped afterwards), and a fake hub that pairs, reconnects with its relay token, drives a
// shell agent, and is cut off by `serve devices rm`.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { WebSocket } from "ws";
import { testRoot } from "./tmp.ts";

const root = testRoot();
const scratch = mkdtempSync(join(root, "serve-"));
const hcBin = process.env.ADE_HC ?? [join(homedir(), ".local", "bin", "hc"), "/opt/homebrew/bin/hc", "/usr/local/bin/hc"].find((p) => existsSync(p));
const home = join(scratch, "home");
const ade = join(home, ".ade");
const xdg = join(scratch, "xdg");
// hc's socket path must stay short (macOS allows 103 bytes): its own runtime dir, a short session.
const run = mkdtempSync(join(root, "r"));
const env: Record<string, string> = {
  HOME: home,
  ADE_HOME: ade,
  HC_SESSION: `ard-${process.pid}`,
  XDG_CONFIG_HOME: join(xdg, "config"),
  XDG_STATE_HOME: join(xdg, "state"),
  XDG_DATA_HOME: join(xdg, "data"),
  XDG_RUNTIME_DIR: run,
  SHELL: "/bin/sh",
};
for (const d of ["config", "state", "data"]) mkdirSync(join(xdg, d), { recursive: true, mode: 0o700 });
mkdirSync(ade, { recursive: true });
if (hcBin) env.ADE_HC = hcBin;
Object.assign(process.env, env);

let stopDaemon: (() => Promise<void>) | undefined;
let stopRelay: (() => Promise<void>) | undefined;
after(async () => {
  await stopDaemon?.().catch(() => {});
  await stopRelay?.().catch(() => {});
  // Only this test's own herdr-core: its session and XDG dirs, never a bare `hc`.
  if (hcBin) {
    try {
      execFileSync(hcBin, ["server", "stop"], { env: { ...process.env, ...env }, timeout: 20_000, stdio: "ignore" });
    } catch {}
  }
  rmSync(scratch, { recursive: true, force: true });
  rmSync(run, { recursive: true, force: true });
  // The manager's reconnect timers would keep this file's process waiting for an hc that is gone.
  setTimeout(() => process.exit(process.exitCode ?? 0), 200).unref();
});

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
async function until(f: () => boolean, ms = 10_000, what = "condition") {
  const end = Date.now() + ms;
  while (!f()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await tick(20);
  }
}

test("pair through the relay, reconnect with the relay token, drive a shell agent, then be revoked", { skip: !hcBin && "no hc binary" }, async () => {
  const { DEFAULT_LIMITS } = await import("../../../relay/src/limits.ts");
  const { operatorHash, startRelay } = await import("../../../relay/src/main.ts");
  const { runServe } = await import("../../src/remote/cli.ts");
  const { startDaemon } = await import("../../src/remote/daemon.ts");
  const { decodeLink } = await import("../../src/remote/pairing.ts");
  const { fromB64url, generateKeypair, initiate, wsSocket } = await import("../../src/remote/channel.ts");
  const { checkHello, Tunnel } = await import("../../src/remote/tunnel.ts");

  const op = "op-token-serve-test-0123456789abcdef";
  const relay = await startRelay(
    { listen: { host: "127.0.0.1", port: 0 }, tls: null, metrics: null, operatorTokenHashes: [operatorHash(op)], trustProxy: false, log: { level: "warn", ip: "none" }, limits: { ...DEFAULT_LIMITS } },
    { logSink: () => {}, tickMs: 50 },
  );
  stopRelay = () => relay.close();

  const out: string[] = [];
  const io = { home: ade, out: (s: string) => out.push(s), err: (s: string) => out.push(s), stdin: async () => op, isTTY: false };
  assert.equal(await runServe(["init", "--relay", `127.0.0.1:${relay.port}`, "--relay-token-file", "-", "--name", "linuxbox"], io), 0, out.join("\n"));
  assert.equal(await runServe(["pair", "--no-qr"], io), 0);
  const link = decodeLink(out.find((s) => s.includes("ade://pair#"))!.trim());

  const logs: string[] = [];
  const d = await startDaemon({ home: ade, log: (s) => logs.push(s), timing: { pollMs: 200, baseBackoffMs: 50 } });
  stopDaemon = () => d.stop();
  const status = () => JSON.parse(readFileSync(join(ade, "remote", "status.json"), "utf8"));
  await until(() => status().relay === "connected", 10_000, "the daemon on the relay");

  const device = generateKeypair();
  const dial = (token: string) =>
    new Promise<{ ws?: WebSocket; status?: number }>((res) => {
      const ws = new WebSocket(`ws://127.0.0.1:${relay.port}/ws?role=client&serverId=${link.sid}&v=2`, { headers: { Authorization: `Bearer ${token}` } });
      ws.on("unexpected-response", (_q, r) => {
        res({ status: r.statusCode });
        ws.terminate();
      });
      ws.on("error", () => {});
      ws.on("open", () => res({ ws }));
    });
  const connect = async (token: string, auth: { v: 1; pair?: string; name?: string }) => {
    const { ws, status } = await dial(token);
    assert.ok(ws, `client refused ${status}`);
    const ch = await initiate(wsSocket(ws), { route: link.sid, local: device, remoteStatic: fromB64url(link.dk), auth });
    const t = new Tunnel(ch, { role: "hub", pingMs: 60_000 });
    const events: [string, any][] = [];
    t.onEvent((ev, dd) => events.push([ev, dd]));
    const closed: number[] = [];
    t.onClose((c) => closed.push(c));
    return { t, events, closed };
  };

  // 1. Pair: the link's ct admits us, msg3 carries pt.
  const first = await connect(link.ct, { v: 1, pair: link.pt, name: "Test\u001b[2J Mac" });
  const hello: any = checkHello(await first.t.call("tunnel.hello", { proto: 1, minProto: 1, core: "0.1.0" }));
  assert.match(hello.device, /^d_[0-9a-f]{8}$/);
  assert.equal(typeof hello.relayToken, "string");
  assert.deepEqual(hello.caps, { reveal: false, openIn: false, pickers: false, clipboard: false });
  const devices = JSON.parse(readFileSync(join(ade, "remote", "devices.json"), "utf8"));
  assert.equal(devices[0].name, "Test[2J Mac");
  // The link is spent: its ct no longer admits anyone new.
  await until(() => !existsSync(join(ade, "remote", "pairing", `${devices[0].pairedBy}.json`)));
  await tick(300);
  assert.equal((await dial(link.ct)).status, 401);

  // 2. Reconnect with the relay token: the old session is replaced at once.
  const s = await connect(hello.relayToken, { v: 1 });
  const again: any = await s.t.call("tunnel.hello", {});
  assert.equal(again.device, hello.device);
  assert.equal(again.relayToken, undefined);
  await until(() => first.closed.length > 0, 5000, "the old session to close");

  // 3. A shell agent on the daemon's own herdr-core.
  const connected = async () => ((await s.t.call<any>("tunnel.hello", {})).hcConnected ? 1 : 0);
  for (let i = 0; i < 100 && !(await connected()); i++) await tick(100);
  assert.ok(await connected(), `herdr-core never connected:\n${logs.join("\n")}`);
  const a: any = await s.t.call("agents.create", { provider: "shell", cwd: "~", title: "remote shell" });
  assert.equal(a.cwd, home);
  const { stream } = await s.t.call<{ stream: string }>("term.attach", { id: a.id, cols: 80, rows: 24 });
  s.t.notify("term.input", { stream, data: "echo hi-from-$((40+2))\r" });
  await until(() => s.events.some(([ev, dd]) => ev === "term.data" && dd.stream === stream && String(dd.data).includes("hi-from-42")), 15_000, "the shell's output");
  const up = "00112233aabbccdd";
  assert.deepEqual(await s.t.call("agents.putChunk", { id: a.id, upload: up, seq: 0, name: "notes.txt", data: Buffer.from("hello ").toString("base64") }), { ok: true });
  const put: any = await s.t.call("agents.putChunk", { id: a.id, upload: up, seq: 1, name: "notes.txt", data: Buffer.from("world").toString("base64"), final: true });
  assert.equal(put.path, join(ade, "files", a.id, "notes.txt"));
  assert.equal(readFileSync(put.path, "utf8"), "hello world");
  const md: any = await s.t.call("chat.markdown", { id: a.id });
  assert.match(md.markdown, /^# /);
  const dirs: any = await s.t.call("fs.listDirs", { path: "~", all: true });
  assert.ok(dirs.dirs.includes(".ade"));
  await assert.rejects(s.t.call("fs.reveal", { path: "/" }), (e: any) => e.kind === "unknown_method");
  await assert.rejects(s.t.call("agents.create", { provider: "shell", cwd: "/no/such/folder" }), (e: any) => e.kind === "not_found");
  await assert.rejects(s.t.call("cli.dispatch", { provider: "shell", repo: "~", task: "x" }), /Claude Code, Codex, Pi or Antigravity/);
  await s.t.call("agents.stop", { id: a.id });
  assert.match(logs.join("\n"), new RegExp(`remote ${hello.device} agents.create`));
  assert.ok(!logs.join("\n").includes("hi-from"), "params are never logged");

  // 4. `serve devices rm`: the session is cut within 6 s, and the relay token stops working.
  const pushed: [string[], string[] | undefined][] = [];
  const setAdmission = d.link.setAdmission.bind(d.link);
  d.link.setAdmission = (h: string[], r?: string[]) => {
    pushed.push([h, r]);
    setAdmission(h, r);
  };
  const t0 = Date.now();
  assert.equal(await runServe(["devices", "rm", hello.device], io), 0);
  await until(() => s.closed.length > 0, 6_000, "the revoked session to close");
  assert.ok(Date.now() - t0 < 6_000);
  assert.ok([4009, 1008].includes(s.closed[0]), `closed with ${s.closed[0]}`);
  // The relay is told to cut it too, and no longer admits its token.
  const { tokenHash } = await import("../../src/remote/channel.ts");
  assert.ok(pushed.some(([h, r]) => r?.includes(tokenHash(hello.relayToken)) && !h.includes(tokenHash(hello.relayToken))));
  await tick(300);
  assert.equal((await dial(hello.relayToken)).status, 401);

  await d.stop();
  stopDaemon = undefined;
  assert.ok(!existsSync(join(ade, "remote", "daemon.lock")));
});
