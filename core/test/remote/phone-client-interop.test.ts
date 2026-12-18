// The iPhone app's protocol code (ios/src/remote, no NSH in it) against our relay and a real
// daemon, in-process on 127.0.0.1: pair from a link, call agents.list, hear an event, reconnect
// with the relay token the pairing gave, and be cut off by `serve devices rm`. The phone's socket
// is node's `ws` here, adapted to the same WireSocket the app gives NSH's WebSocket.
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
import { fingerprint as coreFingerprint, fromB64url as coreFromB64url } from "../../src/remote/channel.ts";
import { startDaemon } from "../../src/remote/daemon.ts";
import { testRoot } from "./tmp.ts";
import { tick, until } from "./hubkit.ts";

const iosDeps = fileURLToPath(new URL("../../../ios/node_modules/@noble/curves", import.meta.url));
const skip = existsSync(iosDeps) ? false : "the iPhone app's deps aren't installed (cd ios && npm ci)";

const scratch = mkdtempSync(join(testRoot(), "phone-"));
const daemonHome = join(scratch, "d");
mkdirSync(daemonHome, { recursive: true });
const stops: (() => Promise<void> | void)[] = [];
after(async () => {
  for (const s of stops.reverse()) await Promise.resolve(s()).catch(() => {});
  rmSync(scratch, { recursive: true, force: true });
});

class StubMgr extends EventEmitter {
  connected = true;
  hc = { version: "0.0.0-test" };
  list() {
    return [{ id: "a1", title: "remote one", terminal: "t1", provider: "claude", providerLabel: "Claude Code", state: "idle", turn: 0 }];
  }
  projects() {
    return [];
  }
  closeChat() {}
  closeSubagent() {}
  detach() {}
  async readScreen() {
    return "";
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

test("the phone client pairs, calls, hears events and is revoked, against the real daemon", { skip }, async () => {
  const { pairWithLink, upgradeError, readRecord } = await import("../../../ios/src/remote/link.ts");
  const { previewLink, decodeLink } = await import("../../../ios/src/remote/pairing.ts");
  const { MacSession } = await import("../../../ios/src/remote/session.ts");
  const bytes = await import("../../../ios/src/remote/bytes.ts");

  const op = "op-token-phone-interop-test-0123456789";
  const relay = await startRelay(
    { listen: { host: "127.0.0.1", port: 0 }, tls: null, metrics: null, operatorTokenHashes: [operatorHash(op)], trustProxy: false, log: { level: "warn", ip: "none" }, limits: { ...DEFAULT_LIMITS } },
    { logSink: () => {}, tickMs: 50 },
  );
  stops.push(() => relay.close());
  const out: string[] = [];
  const io = { home: daemonHome, out: (s: string) => out.push(s), err: (s: string) => out.push(s), stdin: async () => op, isTTY: false };
  assert.equal(await runServe(["init", "--relay", `127.0.0.1:${relay.port}`, "--relay-token-file", "-", "--name", "Studio"], io), 0, out.join("\n"));
  assert.equal(await runServe(["pair", "--no-qr"], io), 0);
  const link = out.find((s) => s.includes("ade://pair#"))!.trim();

  // The link reads the same on the phone as in core, fingerprint included.
  const l = decodeLink(link);
  assert.equal(previewLink(l).fingerprint, coreFingerprint(coreFromB64url(l.dk)));
  assert.equal(bytes.b64url(bytes.fromB64url(l.sid)), l.sid);

  const mgr = new StubMgr();
  const d = await startDaemon({ home: daemonHome, log: () => {}, mgr: mgr as any, timing: { pollMs: 200, baseBackoffMs: 50 } });
  stops.push(() => d.stop());
  const status = () => JSON.parse(readFileSync(join(daemonHome, "remote", "status.json"), "utf8"));
  await until(() => status().relay === "connected", 10_000, "the daemon on the relay");

  const open = await nodeSocket(upgradeError);
  // 1. Pair: enrolled under the phone's name, with a device id and relay token for later.
  const paired = await pairWithLink(link, { open, deviceName: "Test iPhone", retryMs: [200, 400, 800] });
  assert.equal(paired.record.name, "Studio");
  assert.ok(readRecord(JSON.parse(JSON.stringify(paired.record))));
  const devices = JSON.parse(readFileSync(join(daemonHome, "remote", "devices.json"), "utf8"));
  assert.equal(devices.length, 1);
  assert.equal(devices[0].name, "Test iPhone");
  assert.equal(devices[0].id, paired.record.device.id);
  assert.equal(devices[0].pub, paired.record.device.pub);
  assert.equal(paired.hello.device, devices[0].id);

  // 2. agents.list over the tunnel, then an event the daemon broadcasts.
  const list: any[] = await paired.tunnel.call("agents.list", {}, { timeoutMs: 5_000 });
  assert.deepEqual(list.map((a) => a.id), ["a1"]);
  const heard: any[] = [];
  paired.tunnel.onEvent((ev, dd) => heard.push({ ev, d: dd }));
  mgr.emit("agents", { agents: [{ id: "a1", title: "renamed", state: "working" }] });
  await until(() => heard.some((e) => e.ev === "agents"), 3_000, "the agents event");
  assert.equal(heard.find((e) => e.ev === "agents").d.agents[0].title, "renamed");
  paired.tunnel.close(1000, "");

  // 3. The link is spent: a second pairing with it is refused.
  await tick(300);
  await assert.rejects(pairWithLink(link, { open, deviceName: "Other", retryMs: [] }), (e: any) => e.kind === "link_pending" || e.kind === "link_used");

  // 4. A session with the stored record reconnects with the relay token, not the link.
  const s = new MacSession(paired.record, { open, timing: { baseBackoffMs: 50, maxBackoffMs: 200 } });
  stops.push(() => s.close());
  await until(() => s.status().state === "online", 5_000, "online with the relay token");
  const again: any[] = await s.call("agents.list");
  assert.equal(again[0].id, "a1");
  const later: any[] = [];
  s.on("agents", (dd) => later.push(dd));
  mgr.emit("agents", { agents: [{ id: "a1", title: "again" }] });
  await until(() => later.length > 0, 3_000, "an event on the session");

  // 5. `serve devices rm` on the Mac's side: the session says revoked, and stops dialing.
  assert.equal(await runServe(["devices", "rm", devices[0].id], io), 0);
  await until(() => s.status().state === "revoked", 8_000, "revoked");
  await assert.rejects(s.call("agents.list"), (e: any) => e.kind === "machine_offline");
});
