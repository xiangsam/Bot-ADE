// The hub for real against our relay and a daemon (a stub AgentManager behind it), in-process on
// 127.0.0.1: pair from a link, see the machine's agents, attach a terminal whose history comes
// before the attach's answer, find a spent link refused, and be cut off by `serve devices rm`.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { DEFAULT_LIMITS } from "../../../relay/src/limits.ts";
import { operatorHash, startRelay } from "../../../relay/src/main.ts";
import { runServe } from "../../src/remote/cli.ts";
import { startDaemon } from "../../src/remote/daemon.ts";
import { Hub } from "../../src/remote/hub.ts";
import { testRoot } from "./tmp.ts";
import { tick, until } from "./hubkit.ts";

const scratch = mkdtempSync(join(testRoot(), "hubrelay-"));
const daemonHome = join(scratch, "d");
const hubHome = join(scratch, "h");
mkdirSync(daemonHome, { recursive: true });
const stops: (() => Promise<void>)[] = [];
after(async () => {
  for (const s of stops.reverse()) await s().catch(() => {});
  rmSync(scratch, { recursive: true, force: true });
});

class StubMgr extends EventEmitter {
  connected = true;
  hc = { version: "0.0.0-test" };
  #n = 0;
  list() {
    return [{ id: "a1", title: "remote one", terminal: "t1", providerLabel: "Shell", state: "idle", turn: 0 }];
  }
  projects() {
    return [];
  }
  closeChat() {}
  closeSubagent() {}
  async attach(id: string) {
    const stream = `st${++this.#n}`;
    // hc hands the history over before attach answers.
    this.emit("term.data", { stream, data: `history of ${id}` });
    return { stream };
  }
  termInput() {}
  termResize() {}
  termFocus() {}
  detach() {}
  async readScreen() {
    return "";
  }
}

test("pair over the relay, use the machine, then be revoked by it", async () => {
  const op = "op-token-hub-relay-test-0123456789ab";
  const relay = await startRelay(
    { listen: { host: "127.0.0.1", port: 0 }, tls: null, metrics: null, operatorTokenHashes: [operatorHash(op)], trustProxy: false, log: { level: "warn", ip: "none" }, limits: { ...DEFAULT_LIMITS } },
    { logSink: () => {}, tickMs: 50 },
  );
  stops.push(() => relay.close());
  const out: string[] = [];
  const io = { home: daemonHome, out: (s: string) => out.push(s), err: (s: string) => out.push(s), stdin: async () => op, isTTY: false };
  assert.equal(await runServe(["init", "--relay", `127.0.0.1:${relay.port}`, "--relay-token-file", "-", "--name", "Linux Box"], io), 0, out.join("\n"));
  assert.equal(await runServe(["pair", "--no-qr"], io), 0);
  const link = out.find((s) => s.includes("ade://pair#"))!.trim();

  const d = await startDaemon({ home: daemonHome, log: () => {}, mgr: new StubMgr() as any, timing: { pollMs: 200, baseBackoffMs: 50 } });
  stops.push(() => d.stop());
  const status = () => JSON.parse(readFileSync(join(daemonHome, "remote", "status.json"), "utf8"));
  await until(() => status().relay === "connected", 10_000, "the daemon on the relay");

  const events: { ev: string; d: any }[] = [];
  const hub = new Hub({
    mgr: { list: () => [], followRemote: () => {} } as any,
    local: { "agents.list": () => [{ id: "l1" }] },
    home: hubHome,
    emit: (ev, dd) => events.push({ ev, d: dd }),
    log: () => {},
    macName: "Test Mac",
    timing: { baseBackoffMs: 50, maxBackoffMs: 100, pairRetryMs: [50, 50] },
  });
  stops.push(() => hub.stop());

  // 1. Pair: the daemon enrolls this Mac and hands over its relay token.
  const m: any = await hub.request("machines.pair", { link }, "app");
  assert.equal(m.slug, "linux-box");
  assert.equal(m.state, "online");
  assert.equal(m.os, process.platform);
  const devices = JSON.parse(readFileSync(join(daemonHome, "remote", "devices.json"), "utf8"));
  assert.equal(devices[0].name, "Test Mac");
  assert.equal(m.device, devices[0].id);
  const list: any = await hub.request("agents.list", {}, "app");
  assert.deepEqual(list.map((a: any) => [a.id, a.machine]), [["l1", "local"], ["linux-box:a1", "linux-box"]]);

  // 2. A terminal: its history arrives on the app's stream, after the attach's answer.
  const r: any = await hub.request("term.attach", { id: "linux-box:a1", cols: 80, rows: 24 }, "app");
  assert.equal(r.stream, "linux-box:1");
  await until(() => events.some((e) => e.ev === "term.data"), 3_000, "the history");
  assert.deepEqual(events.find((e) => e.ev === "term.data")!.d, { stream: "linux-box:1", data: "history of a1" });

  // 3. The link is spent: the relay no longer admits it, which the hub can't tell from a link the
  // machine hasn't picked up yet, so it says both.
  await tick(300);
  await assert.rejects(hub.request("machines.pair", { link }, "app"), (e: any) => e.kind === "link_pending" && /already used/.test(e.message));

  // 4. A new hub (the app restarted) reconnects with the relay token, not the link.
  await hub.stop();
  const hub2 = new Hub({ mgr: { list: () => [], followRemote: () => {} } as any, local: { "agents.list": () => [] }, home: hubHome, emit: () => {}, log: () => {}, timing: { baseBackoffMs: 50, maxBackoffMs: 100 } });
  stops.push(() => hub2.stop());
  const st2 = () => hub2.machines().find((x) => x.slug === "linux-box")?.state;
  await until(() => st2() === "online", 5_000, "back online with the relay token");

  // 5. `serve devices rm` on the machine: revoked within 6 s, and a reconnect is refused.
  const t0 = Date.now();
  assert.equal(await runServe(["devices", "rm", devices[0].id], io), 0);
  await until(() => st2() === "revoked", 6_000, "revoked");
  assert.ok(Date.now() - t0 < 6_000);
  await tick(300);
  await hub2.request("machines.reconnect", { slug: "linux-box" }, "app");
  await until(() => st2() === "revoked" && hub2.machines()[1].error !== undefined, 3_000);
});
