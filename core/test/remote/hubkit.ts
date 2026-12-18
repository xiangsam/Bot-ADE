// A hub against fake machines, for hub.test, bot-remote.test and sinks.test: each machine is a
// real Tunnel over memoryFrames with stub methods behind it, reached through an injected connect.
// Its scratch home goes under testRoot() and is removed by `done()`.
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { b64url, generateKeypair, type FrameChannel } from "../../src/remote/channel.ts";
import { Hub, type HubOptions, type MachineRecord } from "../../src/remote/hub.ts";
import type { MachineTarget } from "../../src/remote/relay-client-link.ts";
import { writeJson0600, remoteDir } from "../../src/remote/store.ts";
import { memoryFrames, RemoteError, Tunnel } from "../../src/remote/tunnel.ts";
import { testRoot } from "./tmp.ts";

export const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
export async function until(f: () => boolean, ms = 3_000, what = "condition"): Promise<void> {
  const end = Date.now() + ms;
  while (!f()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await tick(5);
  }
}

export type Stub = (p: any) => unknown;

/** One machine's daemon: answers with `methods`, records every call, can emit events. */
export class FakeMachine {
  calls: { m: string; p: any; notify?: boolean }[] = [];
  methods: Record<string, Stub>;
  tunnel: Tunnel | null = null;
  targets: MachineTarget[] = [];
  /** When each connect reached it (Date.now()). */
  dialedAt: number[] = [];
  /** The next connects fail with this kind (and, for the relay's own answer, this status). */
  refuse: string | null = null;
  refuseStatus: number | undefined;
  device = "d_0000beef";
  /** A link gone quiet with its sockets open: nothing reaches the machine, nothing comes back. */
  frozen = false;
  constructor(methods: Record<string, Stub> = {}) {
    this.methods = {
      "tunnel.hello": () => ({ proto: 1, minProto: 1, core: "0.1.0", os: "linux", arch: "x64", host: "box", home: "/home/ade", hc: "1.0", hcConnected: true, caps: { reveal: false, openIn: false, pickers: false, clipboard: false }, device: this.device }),
      "agents.list": () => [],
      "worktrees.list": () => [],
      ...methods,
    };
  }
  serve(raw: FrameChannel): void {
    const ch: FrameChannel = {
      sendFrame: (text) => {
        if (!this.frozen) raw.sendFrame(text);
      },
      onFrame: (fn) =>
        raw.onFrame((text) => {
          if (!this.frozen) fn(text);
        }),
      onClose: (fn) => raw.onClose(fn),
      close: (code, reason) => raw.close(code, reason),
      get bufferedAmount() {
        return raw.bufferedAmount;
      },
    };
    const t = new Tunnel(ch, { role: "daemon" });
    this.tunnel = t;
    t.onRequest(async (m, p) => {
      this.calls.push({ m, p });
      const f = this.methods[m];
      if (!f) throw new RemoteError("unknown_method", `unknown method ${m}`);
      return f(p);
    });
    t.onNotify((m, p) => {
      this.calls.push({ m, p, notify: true });
    });
  }
  emit(ev: string, d: unknown): void {
    this.tunnel?.emit(ev, d);
  }
  names(): string[] {
    return this.calls.map((c) => c.m).filter((m) => m !== "tunnel.ping");
  }
  last(m: string): any {
    return [...this.calls].reverse().find((c) => c.m === m)?.p;
  }
}

export function record(slug: string, extra: Partial<MachineRecord> = {}): MachineRecord {
  const dk = generateKeypair();
  const dev = generateKeypair();
  return {
    slug,
    name: slug,
    sid: "S".repeat(43),
    dk: b64url(dk.pub),
    relay: { endpoint: "relay.example.net:7440", useTls: false },
    device: { id: "d_0000beef", pub: b64url(dev.pub), sec: b64url(dev.sec) },
    relayToken: "tok-" + slug,
    addedMs: 1,
    ...extra,
  };
}

export interface Kit {
  hub: Hub;
  home: string;
  events: { ev: string; d: any }[];
  logs: string[];
  machines: Map<string, FakeMachine>;
  of(ev: string): any[];
  done(): Promise<void>;
}

/** A hub whose machines.json holds `recs`; each record's slug picks its FakeMachine. */
export function makeHub(o: {
  recs?: MachineRecord[];
  machines?: Record<string, FakeMachine>;
  local?: HubOptions["local"];
  mgr?: HubOptions["mgr"];
  now?: () => number;
  timing?: HubOptions["timing"];
  /** Which machine a pairing target reaches (by sid). */
  bySid?: Record<string, FakeMachine>;
}): Kit {
  const home = mkdtempSync(join(testRoot(), "hub-"));
  const machines = new Map(Object.entries(o.machines ?? {}));
  if (o.recs?.length) writeJson0600(join(remoteDir(home), "machines.json"), o.recs);
  const events: { ev: string; d: any }[] = [];
  const logs: string[] = [];
  const slugOf = new Map((o.recs ?? []).map((r) => [r.relayToken, r.slug]));
  const connect = async (t: MachineTarget): Promise<Tunnel> => {
    const fake = o.bySid?.[t.sid] ?? machines.get(slugOf.get(t.admission) ?? "") ?? [...machines.values()].find((m) => m.targets.some((x) => x.admission === t.admission));
    if (!fake) throw new RemoteError("route_offline", "no such machine");
    fake.targets.push(t);
    fake.dialedAt.push(Date.now());
    if (fake.refuse) throw Object.assign(new RemoteError(fake.refuse, fake.refuse), fake.refuseStatus ? { status: fake.refuseStatus } : {});
    const [a, b] = memoryFrames();
    fake.serve(b);
    return new Tunnel(a, { role: "hub" });
  };
  const hub = new Hub({
    mgr: o.mgr ?? ({ list: () => [], followRemote: () => {} } as any),
    local: o.local ?? { "agents.list": () => [{ id: "l1", title: "local one" }], hello: () => ({ version: "0.1.0" }) },
    home,
    emit: (ev, d) => events.push({ ev, d }),
    log: (s) => logs.push(s),
    now: o.now,
    connect,
    timing: { baseBackoffMs: 20, maxBackoffMs: 50, staggerMs: 0, unauthMs: [20, 40], revokeAfterMs: 0, pairRetryMs: [10, 10], random: () => 0.5, ...o.timing },
    macName: "Studio",
  });
  return {
    hub,
    home,
    events,
    logs,
    machines,
    of: (ev) => events.filter((e) => e.ev === ev).map((e) => e.d),
    async done() {
      await hub.stop();
      for (const m of machines.values()) m.tunnel?.close(1000, "");
      await tick(5);
      rmSync(home, { recursive: true, force: true });
    },
  };
}

export const state = (k: Kit, slug: string) => k.hub.machines().find((m) => m.slug === slug)?.state;
