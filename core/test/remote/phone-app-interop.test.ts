// The iPhone app's own protocol code (ios/src/remote: pairWithLink, MacSession) against the Mac's
// phone host, with a Linux-style daemon behind the Mac, every hop over our relay on 127.0.0.1:
// the app pairs from the Mac's QR link, then sees the machine only through the Mac, follows a chat
// there, sends to it, starts an agent on it, is refused a terminal, and hears it go and come back.
// Needs the app's own deps (`cd ios && npm ci`): skipped, saying so, without them.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocket } from "ws";
import { DEFAULT_LIMITS } from "../../../relay/src/limits.ts";
import { operatorHash, startRelay } from "../../../relay/src/main.ts";
import { runServe } from "../../src/remote/cli.ts";
import { startDaemon } from "../../src/remote/daemon.ts";
import { Hub } from "../../src/remote/hub.ts";
import { ChatShare, PhoneHost } from "../../src/remote/phone.ts";
import { testRoot } from "./tmp.ts";
import { tick, until } from "./hubkit.ts";

const iosDeps = fileURLToPath(new URL("../../../ios/node_modules/@noble/curves", import.meta.url));
const skip = existsSync(iosDeps) ? false : "the iPhone app's deps aren't installed (cd ios && npm ci)";

const scratch = mkdtempSync(join(testRoot(), "phoneapp-"));
const daemonHome = join(scratch, "d");
const macHome = join(scratch, "m");
const work = join(scratch, "work");
mkdirSync(daemonHome, { recursive: true });
mkdirSync(work, { recursive: true });
const stops: (() => Promise<unknown> | unknown)[] = [];
after(async () => {
  for (const s of stops.reverse()) await s();
  rmSync(scratch, { recursive: true, force: true });
});

/** The machine's AgentManager: what herdr-core would run, recorded. */
class MachineMgr extends EventEmitter {
  connected = true;
  hc = { version: "0.0.0-test" };
  agents: any[] = [{ id: "1a2b3c4d", provider: "claude", providerLabel: "Claude Code", title: "remote one", terminal: "t1", state: "idle", turn: 1, cwd: work }];
  sent: { id: string; text: string }[] = [];
  created: any[] = [];
  other: string[] = [];
  list() {
    return this.agents;
  }
  projects() {
    return [{ path: work }];
  }
  openChat(id: string) {
    return { items: [{ id: "r1", kind: "user", text: "hello there" }], more: 0, agent: this.agents.find((a) => a.id === id) };
  }
  closeChat() {}
  closeSubagent() {}
  detach() {}
  noteUserActivity() {}
  async readScreen() {
    return "";
  }
  async send(id: string, text: string) {
    this.sent.push({ id, text });
  }
  async create(p: any) {
    this.created.push(p);
    const a = { id: "5e6f7a8b", provider: p.provider, providerLabel: "Codex", title: "started from the phone", terminal: "t2", state: "starting", turn: 0, cwd: p.cwd };
    this.agents.push(a);
    return a;
  }
  termInput() {
    this.other.push("term.input");
  }
  async attach() {
    this.other.push("term.attach");
    return { stream: "s1" };
  }
}

/** The phone's OpenSocket on node's `ws`: the relay's HTTP status maps as the app's would. */
async function nodeSocket(upgradeError: (status: number) => Error) {
  return (url: string, headers: Record<string, string>, timeoutMs: number) =>
    new Promise<any>((resolve, reject) => {
      const ws = new WebSocket(url, { headers, perMessageDeflate: false, handshakeTimeout: timeoutMs, maxPayload: 2 << 20 });
      ws.on("unexpected-response", (_req, res) => {
        res.resume();
        ws.terminate();
        reject(upgradeError(res.statusCode ?? 0));
      });
      ws.on("error", (e) => reject(Object.assign(new Error(`Couldn't reach the relay: ${e.message}`), { kind: "relay_unreachable" })));
      ws.on("open", () =>
        resolve({
          send: (d: Uint8Array) => ws.send(d, { binary: true }, () => {}),
          close: (code?: number, reason?: string) => {
            try {
              ws.close(code, reason);
            } catch {
              ws.terminate();
            }
          },
          get bufferedAmount() {
            return ws.bufferedAmount;
          },
          onMessage: (fn: (d: Uint8Array, b: boolean) => void) =>
            ws.on("message", (data, binary) => {
              const b = Array.isArray(data) ? Buffer.concat(data) : Buffer.isBuffer(data) ? data : Buffer.from(data as ArrayBuffer);
              fn(new Uint8Array(b.buffer, b.byteOffset, b.byteLength), binary);
            }),
          onClose: (fn: (c: number, r: string) => void) => ws.on("close", (c, r) => fn(c, r.toString())),
        }),
      );
    });
}

test("the iPhone app pairs with the Mac and drives a Linux machine through it, every hop over the relay", { skip }, async () => {
  const { pairWithLink, upgradeError } = await import("../../../ios/src/remote/link.ts");
  const { MacSession } = await import("../../../ios/src/remote/session.ts");
  const op = "op-token-phone-machines-test-0123456789";
  const relay = await startRelay(
    { listen: { host: "127.0.0.1", port: 0 }, tls: null, metrics: null, operatorTokenHashes: [operatorHash(op)], trustProxy: false, log: { level: "warn", ip: "none" }, limits: { ...DEFAULT_LIMITS } },
    { logSink: () => {}, tickMs: 50 },
  );
  stops.push(() => relay.close());
  const endpoint = `127.0.0.1:${relay.port}`;

  // ---- the Linux machine: `serve init`, `serve pair`, the daemon ----
  const out: string[] = [];
  const io = { home: daemonHome, out: (s: string) => out.push(s), err: (s: string) => out.push(s), stdin: async () => op, isTTY: false };
  assert.equal(await runServe(["init", "--relay", endpoint, "--relay-token-file", "-", "--name", "Linux Box"], io), 0, out.join("\n"));
  assert.equal(await runServe(["pair", "--no-qr"], io), 0);
  const machineLink = out.find((s) => s.includes("ade://pair#"))!.trim();
  const mmgr = new MachineMgr();
  const startMachine = () => startDaemon({ home: daemonHome, log: () => {}, mgr: mmgr as any, timing: { pollMs: 200, baseBackoffMs: 50 } });
  let daemon = await startMachine();
  stops.push(() => daemon.stop());

  // ---- the Mac: its hub, paired with the machine, and hosting phones ----
  let phones: PhoneHost | undefined;
  const hub = new Hub({
    mgr: { list: () => [], followRemote: () => {} } as any,
    local: { hello: () => ({ version: "9.9.9", connected: true }), "agents.list": () => [] },
    home: macHome,
    emit: (ev, d) => phones?.event(ev, d),
    log: () => {},
    macName: "Test Mac",
    timing: { baseBackoffMs: 50, maxBackoffMs: 100, pairRetryMs: [100, 200, 400] },
  });
  stops.push(() => hub.stop());
  await until(() => readyStatus(), 10_000, "the daemon on the relay");
  const m: any = await hub.request("machines.pair", { link: machineLink }, "app");
  assert.equal(m.slug, "linux-box");
  assert.equal(m.state, "online");

  const share = new ChatShare((mm, p, via) => hub.request(mm, p, via));
  phones = new PhoneHost({ home: macHome, hub, share, emit: () => {}, log: () => {}, timing: { pollMs: 100, baseBackoffMs: 50, tickMs: 600_000 } });
  stops.push(() => phones!.stop());
  await phones.appCall("phone.set", { endpoint, token: op, enabled: true });
  await until(() => phones!.settings().state === "connected", 10_000, "the Mac's phone route on the relay");

  // ---- the phone pairs with the Mac (it knows nothing of the machine) ----
  const link: string = ((await phones.appCall("phone.pair", {})) as any).link;
  const open = await nodeSocket(upgradeError);
  const paired = await pairWithLink(link, { open, deviceName: "Test iPhone", retryMs: [100, 200, 400, 800] });
  assert.equal(paired.record.name, "Test Mac");
  paired.tunnel.close(1000, "");
  // From here on, as the app runs: a session from the stored record, with the relay token.
  const s = new MacSession(paired.record, { open, timing: { baseBackoffMs: 50, maxBackoffMs: 200 } });
  stops.push(() => s.close());
  await until(() => s.status().state === "online", 10_000, "the app online with the Mac");
  const events: { ev: string; d: any }[] = [];
  for (const ev of ["agents", "machines", "chat.items"]) s.on(ev, (d: any) => events.push({ ev, d }));
  const phone = { call: (m: string, p?: any) => s.call(m, p) };

  // ---- the machine, through the Mac ----
  const machines: any = await phone.call("machines.list");
  assert.deepEqual(machines.map((x: any) => [x.slug, x.state]), [["local", "local"], ["linux-box", "online"]]);
  const list: any = await phone.call("agents.list");
  assert.deepEqual(list.map((a: any) => [a.id, a.machine]), [["linux-box:1a2b3c4d", "linux-box"]]);

  const chat: any = await phone.call("chat.open", { id: "linux-box:1a2b3c4d" });
  assert.deepEqual(chat.items.map((it: any) => it.text), ["hello there"]);
  assert.equal(chat.agent.id, "linux-box:1a2b3c4d");
  // A new row on the machine reaches the phone, by way of the Mac's hub.
  mmgr.emit("chat.items", { id: "1a2b3c4d", items: [{ id: "r2", kind: "assistant", text: "on it" }] });
  await until(() => events.some((e) => e.ev === "chat.items"), 5_000, "the machine's chat row on the phone");
  assert.deepEqual(events.find((e) => e.ev === "chat.items")!.d, { id: "linux-box:1a2b3c4d", items: [{ id: "r2", kind: "assistant", text: "on it" }] });

  await phone.call("agents.send", { id: "linux-box:1a2b3c4d", text: "run the tests" });
  await until(() => mmgr.sent.length > 0, 3_000, "the send on the machine");
  assert.deepEqual(mmgr.sent, [{ id: "1a2b3c4d", text: "run the tests" }]);

  const made: any = await phone.call("agents.create", { provider: "codex", machine: "linux-box", cwd: work, mode: "auto", effort: "high" });
  assert.equal(made.id, "linux-box:5e6f7a8b");
  assert.equal(made.machine, "linux-box");
  assert.equal(mmgr.created.length, 1);
  assert.equal(mmgr.created[0].provider, "codex");
  assert.equal(mmgr.created[0].cwd, work);
  assert.equal(mmgr.created[0].mode, "auto");

  // A terminal on the machine is refused at the Mac: the machine never hears of it.
  for (const [mm, p] of [["term.input", { stream: "linux-box:1", data: "ls\n" }], ["term.attach", { id: "linux-box:1a2b3c4d" }]] as const) {
    await assert.rejects(phone.call(mm, p), (e: any) => e.kind === "phone_refused", mm);
  }
  await assert.rejects(phone.call("agents.create", { provider: "shell", machine: "linux-box", cwd: work }), (e: any) => e.kind === "phone_refused");
  await tick(100);
  assert.deepEqual(mmgr.other, []);
  assert.equal(mmgr.created.length, 1);

  // ---- the machine goes away, and comes back ----
  const state = () => events.filter((e) => e.ev === "machines").at(-1)?.d.machines.find((x: any) => x.slug === "linux-box")?.state;
  await daemon.stop();
  await until(() => state() === "offline", 10_000, "the phone told the machine is offline");
  daemon = await startMachine();
  await until(() => state() === "online", 15_000, "the phone told the machine is back");
  assert.deepEqual((((await phone.call("machines.list")) as any) as any[]).map((x) => [x.slug, x.state]), [["local", "local"], ["linux-box", "online"]]);
});

/** The daemon's relay state, as it writes it to status.json. */
function readyStatus(): boolean {
  try {
    return JSON.parse(readFileSync(join(daemonHome, "remote", "status.json"), "utf8")).relay === "connected";
  } catch {
    return false;
  }
}
