// The whole topology on 127.0.0.1, every hop through our relay: a Linux-style daemon (`ade-core
// serve`'s code, a stub manager in place of herdr-core) ⇄ relay ⇄ the Mac's hub ⇄ relay ⇄ a phone
// the Mac hosts. The phone sees the machine only through the Mac: lists it and its agents, opens
// and follows a chat there, sends to it, starts an agent on it, is refused a terminal at the Mac,
// and hears it go offline and come back.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { DEFAULT_LIMITS } from "../../../relay/src/limits.ts";
import { operatorHash, startRelay } from "../../../relay/src/main.ts";
import { b64url, generateKeypair } from "../../src/remote/channel.ts";
import { runServe } from "../../src/remote/cli.ts";
import { startDaemon } from "../../src/remote/daemon.ts";
import { Hub } from "../../src/remote/hub.ts";
import { decodeLink } from "../../src/remote/pairing.ts";
import { ChatShare, PhoneHost } from "../../src/remote/phone.ts";
import { connectMachine, type MachineTarget } from "../../src/remote/relay-client-link.ts";
import type { Tunnel } from "../../src/remote/tunnel.ts";
import { testRoot } from "./tmp.ts";
import { tick, until } from "./hubkit.ts";

const scratch = mkdtempSync(join(testRoot(), "phonemach-"));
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

test("a phone sees and drives the Mac's machines through the Mac, every hop over the relay", async () => {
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
  const l = decodeLink(((await phones.appCall("phone.pair", {})) as any).link);
  const kp = generateKeypair();
  const target: MachineTarget = { relay: l.relay, sid: l.sid, dk: l.dk, device: { pub: b64url(kp.pub), sec: b64url(kp.sec) }, admission: l.ct, auth: { v: 1, pair: l.pt, name: "Test iPhone" } };
  let phone: Tunnel | undefined;
  for (let i = 0; !phone; i++) {
    try {
      phone = await connectMachine(target, { timeoutMs: 3_000 });
    } catch (e: any) {
      if (i > 20 || !(e?.kind === "unauthorized" && e?.status === 401)) throw e;
      await tick(50);
    }
  }
  stops.push(() => phone!.close(1000));
  const events: { ev: string; d: any }[] = [];
  phone.onEvent((ev, d) => events.push({ ev, d }));
  await phone.call("tunnel.hello", { proto: 1, minProto: 1 });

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
