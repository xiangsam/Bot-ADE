// This Mac as a machine of the user's other Macs (docs/remote.md, "Your other Macs"). With the switch in
// Settings ▸ Machines on, the core hosts a route of its own on the user's relay, as `ade-core serve` does
// on a Linux machine, and another Mac adds it with a pairing link. What answers is the same Daemon, over the
// core that runs here already: its agents, terminals and files, for the user on their other Mac.
//
// What stays here, whoever asks: Shepherd (its threads, their archives, what is found in them), the machines
// this Mac is paired with (only its own agents have an id here), and this Mac's upkeep settings. A worker the
// other Mac's Shepherd starts here is that Shepherd's, not this one's.
//
// Its state is apart, in $ADE_HOME/remote/macs (0700, files 0600): host.json (keys, route, the switch),
// devices.json, pairing/, seen.json. The relay and its operator token are the ones of Settings ▸ Phone (phone.ts).
import { randomBytes } from "node:crypto";
import { chmodSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import type { WebSocket } from "ws";
import type { AgentManager } from "../agents.ts";
import { portableHandlers, type Handler } from "../handlers.ts";
import { searchArchived } from "../sessions.ts";
import { b64url, CLOSE, fingerprint, fromB64url, generateKeypair, respond, routeId, wsSocket, type ClientAuth, type Keypair } from "./channel.ts";
import { Daemon, MAX_HANDSHAKES } from "./daemon.ts";
import { cleanName, createPairing, DEFAULT_TTL_MS, deviceByKey, encodeLink, enrollDevice, ensurePairingDir, MAX_TTL_MS, openPairings, readDevices, redeem, revokeDevice } from "./pairing.ts";
import type { ChatShare } from "./phone.ts";
import { RelayServerLink, type RelayLinkTiming, type RelayState } from "./relay-server-link.ts";
import { readJson, remoteDir, writeJson0600 } from "./store.ts";
import type { TunnelOptions } from "./tunnel.ts";

export interface Relay { endpoint: string; useTls: boolean; token?: string }
interface HostConfig { v: 1; static: { pub: string; sec: string }; routeSecret: string; enabled: boolean }
export interface MacDevice { id: string; name: string; fingerprint: string; addedMs: number; lastSeenMs?: number; online: boolean }
/** Settings ▸ Machines, as `macs.get` and the `macs` event give it. Never the relay's token. */
export interface MacsSettings {
  enabled: boolean;
  state: "off" | RelayState;
  error?: string;
  /** The relay this Mac knows, and whether its operator token is kept here: both are needed. */
  relay: { endpoint: string; useTls: boolean } | null;
  hasToken: boolean;
  fingerprint?: string;
  devices: MacDevice[];
}

export interface MacHostOptions {
  home: string;
  mgr: AgentManager;
  share: ChatShare;
  /** The relay and its token, as Settings ▸ Phone has them; and to change them. */
  relay: () => Relay | undefined;
  setRelay: (p: { endpoint?: string; useTls?: boolean; token?: string }) => Promise<unknown>;
  name: () => string;
  emit: (ev: string, d: unknown) => void;
  log: (s: string) => void;
  now?: () => number;
  timing?: Partial<RelayLinkTiming> & { pollMs?: number; tickMs?: number; handshakeTimeoutMs?: number };
  tunnel?: Partial<TunnelOptions>;
  skipHealth?: boolean;
}

/** The Mac app's methods for it; never a phone's, another Mac's or the bot's. */
export const MACS_APP_METHODS: ReadonlySet<string> = new Set(["macs.get", "macs.set", "macs.pair", "macs.remove"]);

const fail = (message: string, kind: string) => Object.assign(new Error(message), { kind });
const gone = (id: string) => fail(`No agent ${id}.`, "not_found");
const HOLDER = "macs";
/** Calls after which the core may give a message back to a field: to that of the Mac that asked. */
const GIVES_BACK = new Set(["agents.unqueue", "agents.rewind", "agents.interrupt", "agents.send", "agents.queue", "agents.sendQueued", "agents.keys"]);

/** The manager as another Mac meets it: without Shepherd's threads, and without what is this Mac's to set. */
function outward(mgr: AgentManager, share: ChatShare): AgentManager {
  const over: Record<string, unknown> = {
    list: () => mgr.list().filter((a) => a.role !== "bot"),
    archived: () => mgr.archived().filter((a) => a.role !== "bot"),
    search: async (q: string, limit?: number) => (await mgr.search(q, limit, HOLDER)).filter((h) => !mgr.isThread(h.id)),
    searchSaid: async (p: any) => ((await mgr.searchSaid(p)) as any[]).filter((h) => h?.chat !== "thread"),
    // Held by the app here and by phones too: closed when the last lets go.
    closeChat: (id: string) => void share.request(HOLDER, "chat.close", { id }, "app").catch(() => {}),
    closeSubagent: (key: string) => void share.request(HOLDER, "chat.subagent.close", { key }, "app").catch(() => {}),
    importSession: (p: any) => mgr.importSession(p, true),
    resumeSession: (p: any) => mgr.resumeSession(p, true),
    // The other Mac's own profiles and rules go with what it starts; its upkeep settings aren't this Mac's.
    applyWorkerProfile: undefined,
    workerProfiles: undefined,
    setUpkeepRules: undefined,
  };
  return new Proxy(mgr, {
    get(t, k) {
      if (typeof k === "string" && Object.hasOwn(over, k)) return over[k];
      const v = Reflect.get(t, k, t);
      return typeof v === "function" ? v.bind(t) : v;
    },
  });
}

export class MacHost {
  #o: MacHostOptions;
  #now: () => number;
  #dir: string;
  #cfg: HostConfig | null;
  #daemon: Daemon | null = null;
  #link: RelayServerLink | null = null;
  #used: string | undefined; // the relay it is on, to see a change
  #state: "off" | RelayState = "off";
  #error: string | undefined;
  #tokens = new Map<string, string>(); // device → relayToken, until its hello
  #fresh = new Set<string>();
  #handshakes = 0;
  #live = new Map<string, string>();
  #seen: Record<string, number>;
  #timers: NodeJS.Timeout[] = [];
  #since = new Map<string, number>(); // device → when it was paired
  /** Shepherd's threads, seen here so far. */
  #threads = new Set<string>();
  #actor = new Map<string, string>(); // agent → who last did something that may give a message back
  #stopped = false;

  constructor(o: MacHostOptions) {
    this.#o = o;
    this.#now = o.now ?? Date.now;
    this.#dir = join(remoteDir(o.home), "macs");
    const c = readJson<HostConfig | null>(join(this.#dir, "host.json"), null);
    this.#cfg = c && c.v === 1 && c.static?.pub && c.static?.sec && c.routeSecret ? c : null;
    this.#seen = { ...readJson<Record<string, number>>(join(this.#dir, "seen.json"), {}) };
    if (this.#cfg?.enabled) this.#start();
  }

  // ---- the app's methods ------------------------------------------------------------------

  async appCall(m: string, p: any): Promise<unknown> {
    p = p && typeof p === "object" && !Array.isArray(p) ? p : {};
    switch (m) {
      case "macs.get":
        return this.settings();
      case "macs.set":
        return this.set(p);
      case "macs.pair":
        return this.pair(p);
      case "macs.remove":
        return this.remove(String(p.id ?? ""));
    }
    throw fail(`unknown method ${m}`, "unknown_method");
  }

  settings(): MacsSettings {
    const r = this.#o.relay();
    const c = this.#cfg;
    return {
      enabled: !!c?.enabled,
      state: this.#link ? this.#state : "off",
      ...(this.#link && this.#error ? { error: this.#error } : {}),
      relay: r ? { endpoint: r.endpoint, useTls: r.useTls } : null,
      hasToken: !!r?.token,
      ...(c ? { fingerprint: fingerprint(fromB64url(c.static.pub)) } : {}),
      devices: this.devices(),
    };
  }

  /** {enabled?, endpoint?, useTls?, token?}: the switch, and the relay with its token when not known yet. */
  async set(p: any): Promise<MacsSettings> {
    if (p.endpoint !== undefined || p.useTls !== undefined || p.token !== undefined) await this.#o.setRelay({ endpoint: p.endpoint, useTls: p.useTls, token: p.token });
    if (p.enabled !== undefined) {
      const on = !!p.enabled;
      const r = this.#o.relay();
      if (on && (!r || !r.token)) throw fail("Enter the relay's address and its operator token first.", "macs_setup");
      const cfg = this.#identity();
      if (cfg.enabled !== on) {
        cfg.enabled = on;
        this.#save();
        if (on) this.#start();
        else await this.#stopLink();
      }
    }
    this.relayChanged();
    this.#changed();
    return this.settings();
  }

  /** The relay or its token was set somewhere: on the new one, if this Mac is reachable at all. */
  relayChanged(): void {
    const r = this.#o.relay();
    if (this.#cfg?.enabled && this.#used !== JSON.stringify(r ?? null)) this.#start();
    this.#changed();
  }

  async pair(p: any): Promise<{ link: string; fingerprint: string; expMs: number; name: string }> {
    const cfg = this.#cfg;
    const relay = this.#o.relay();
    if (!cfg?.enabled || !relay || !this.#link) throw fail("Turn on access for your other Macs first.", "macs_off");
    const ttl = p?.ttlMs == null ? DEFAULT_TTL_MS : Math.floor(Number(p.ttlMs));
    if (!Number.isFinite(ttl) || ttl < 10_000 || ttl > MAX_TTL_MS) throw fail("A pairing link lasts between 10 seconds and an hour.", "bad_request");
    const name = cleanName(this.#o.name()) || "Mac";
    const t = createPairing(this.#dir, { ttlMs: ttl, now: this.#now() });
    const link = encodeLink({ v: 1, name, sid: this.#route(), dk: cfg.static.pub, relay: { endpoint: relay.endpoint, useTls: relay.useTls }, pt: t.pt, ct: t.ct, exp: t.exp, kind: "mac" });
    this.#refresh();
    return { link, fingerprint: fingerprint(fromB64url(cfg.static.pub)), expMs: t.exp, name };
  }

  devices(): MacDevice[] {
    const online = new Set([...(this.#daemon?.sessions.values() ?? [])].map((s) => s.device));
    return readDevices(this.#dir)
      .filter((d) => !d.revokedMs)
      .map((d) => {
        const last = online.has(d.id) ? this.#now() : this.#seen[d.id];
        return { id: d.id, name: cleanName(d.name) || "Mac", fingerprint: fingerprint(fromB64url(d.pub)), addedMs: d.addedMs, ...(last ? { lastSeenMs: last } : {}), online: online.has(d.id) };
      });
  }

  /** Revokes a Mac: its session ends at once and the relay stops admitting it. */
  remove(id: string): { removed: true } {
    if (!readDevices(this.#dir).some((d) => d.id === id && !d.revokedMs)) throw fail("There's no such Mac.", "not_found");
    revokeDevice(this.#dir, id, this.#now());
    this.#refresh();
    this.#changed();
    return { removed: true };
  }

  /** This Mac's key as a machine: a link with it is this Mac's own. */
  key(): string | undefined {
    return this.#cfg?.static.pub;
  }

  /** A terminal's stream another Mac has attached: not for the app here. */
  owns(stream: string): boolean {
    return !!this.#daemon?.owns(stream);
  }

  /** The app (or a phone) here did something to this agent: a message given back is its own again. */
  acted(m: string, id: unknown): void {
    if (GIVES_BACK.has(m)) this.#actor.delete(String(id));
  }
  /** Whether another Mac takes this agent's message back to its field. */
  takes(id: unknown): boolean {
    const device = this.#actor.get(String(id));
    return !!device && [...(this.#daemon?.sessions.values() ?? [])].some((s) => s.device === device);
  }

  async stop(): Promise<void> {
    this.#stopped = true;
    await this.#stopLink();
  }

  // ---- what another Mac may ask, and hears ------------------------------------------------------

  /** An agent as `device` sees it: a worker is Shepherd's there only if that Mac's Shepherd started it, and then its
   * news is that one's; any other is an agent like the rest, whose news is the user's. */
  #seenBy(a: any, device: string): any {
    if (!a || typeof a !== "object") return a;
    const { dispatched: _d, managed: _m, by, workProject, fresh, marked, ...rest } = a;
    if (by === `hub:${device}`) return { ...rest, by, dispatched: true, managed: true, unread: !!marked, ...(workProject ? { workProject } : {}) };
    // (From before that Mac was paired, it is old news.)
    return { ...rest, unread: !!a.unread || (!!fresh && a.activityMs > (this.#since.get(device) ?? Infinity)) };
  }
  /** The same for whatever a call answers with: an agent, or something with one in it. */
  #answer(r: any, device: string): any {
    if (Array.isArray(r)) return r.some((x) => x && typeof x === "object" && "dispatcher" in x) ? r.map((x) => this.#archived(x, device)) : r;
    if (!r || typeof r !== "object") return r;
    if (typeof r.terminal === "string" && typeof r.provider === "string") return this.#seenBy(r, device);
    return r.agent && typeof r.agent === "object" ? { ...r, agent: this.#seenBy(r.agent, device) } : r;
  }
  /** (Who dispatched an archived one names a thread here.) */
  #archived(a: any, device: string): any {
    const { dispatcher, ...rest } = a;
    return dispatcher === `hub:${device}` ? a : rest;
  }

  #shape(ev: string, d: any, device: string): unknown {
    switch (ev) {
      case "agents":
        return { ...d, agents: (Array.isArray(d?.agents) ? d.agents : []).filter((a: any) => a?.role !== "bot" || (this.#threads.add(a.id), false)).map((a: any) => this.#seenBy(a, device)) };
      case "turns":
      case "agent.removed":
        // (Gone by now, one that is removed: known from before.)
        return this.#threads.has(d?.id) || this.#o.mgr.isThread(String(d?.id ?? "")) ? undefined : d;
      case "composer.fill":
        return this.#actor.get(String(d?.id)) === device ? d : undefined;
      case "notice":
        // Said here, in this Mac's app: its words may be of a thread, or what this Mac did for itself.
        return undefined;
    }
    return d;
  }

  /** Before any handler: an id of one of Shepherd's threads, or of a machine paired here, is nobody's. Only ids as
   * they are given out: another spelling of one (a space before it) must not mean something further on. */
  #guard(m: string, p: any, device: string): void {
    // (A sub-agent's chat is named by its agent: `<id>/sub/…`. Another method's `key` is a queued message's.)
    for (const id of [p.id, m.startsWith("chat.subagent") ? p.key : undefined]) {
      if (id === undefined || id === null) continue;
      const own = String(id).split("/sub/")[0]!;
      if (!/^[\w-]{1,80}$/.test(own) || this.#o.mgr.isThread(own)) throw gone(own.slice(0, 80));
    }
    if (GIVES_BACK.has(m) && p.id) this.#actor.set(String(p.id), device);
  }

  #make(): Daemon {
    const { mgr, share } = this.#o;
    const out = outward(mgr, share);
    const base = portableHandlers(out, { dispatcher: (_p, c) => (c.device ? `hub:${c.device}` : undefined) });
    for (const a of mgr.list()) if (a.role === "bot") this.#threads.add(a.id);
    const own: Record<string, Handler> = {
      ...base,
      "agents.list": (_p, c) => out.list().map((a) => this.#seenBy(a, c.device ?? "")),
      "archived.search": (p) => searchArchived(out.archived(), String(p.q ?? "")),
      "chat.open": (p) => share.request(HOLDER, "chat.open", { id: p.id }, "app"),
      "chat.subagent": (p) => share.request(HOLDER, "chat.subagent", { id: p.id, ref: p.ref, limit: p.limit }, "app"),
    };
    const handlers = Object.fromEntries(Object.entries(own).map(([m, f]): [string, Handler] => [m, async (p, c) => this.#answer(await f(p, c), c.device ?? "")]));
    const daemon = new Daemon({
      mgr: out,
      log: this.#o.log,
      now: this.#now,
      tunnel: this.#o.tunnel,
      handlers,
      guard: (m, p, device) => this.#guard(m, p, device),
      shape: (ev, d, device) => this.#shape(ev, d, device),
      hello: () => ({ host: this.#o.name(), kind: "mac", peer: true }),
    });
    daemon.swarms = !mgr.swarms?.off;
    daemon.onChange = () => this.#changed();
    daemon.onSeen = (device, ms) => {
      this.#seen[device] = ms;
      try {
        writeJson0600(join(this.#dir, "seen.json"), this.#seen);
      } catch {}
    };
    daemon.onUnclaimed = (device) => this.#drop(device);
    daemon.revokeSelf = (device) => {
      revokeDevice(this.#dir, device, this.#now());
      setImmediate(() => (this.#refresh(), this.#changed()));
    };
    return daemon;
  }

  // ---- the relay ------------------------------------------------------------------------------

  #start(): void {
    void this.#stopLink();
    const cfg = this.#cfg;
    const relay = this.#o.relay();
    this.#used = JSON.stringify(relay ?? null);
    if (this.#stopped || !cfg?.enabled || !relay?.token) return;
    try {
      ensurePairingDir(this.#dir);
    } catch {}
    const t = this.#o.timing ?? {};
    const local: Keypair = { pub: fromB64url(cfg.static.pub), sec: fromB64url(cfg.static.sec) };
    const route = this.#route();
    const daemon = (this.#daemon = this.#make());
    this.#live = new Map();
    this.#state = "connecting";
    this.#error = undefined;
    const onDataSocket = (_cid: string, ws: WebSocket) => {
      if (this.#handshakes >= MAX_HANDSHAKES) return ws.close(1013, "Busy");
      this.#handshakes++;
      let made: string | undefined; // paired by this very handshake
      const authorize = async (rs: Uint8Array, auth: ClientAuth) => {
        const id = await this.#authorize(rs, auth);
        if (id && this.#tokens.has(id)) made = id;
        return id;
      };
      respond(wsSocket(ws), { route, local, authorize, timeoutMs: t.handshakeTimeoutMs })
        .then(({ channel, device }) => {
          const token = this.#tokens.get(device);
          this.#tokens.delete(device);
          if (link !== this.#link) {
            if (made) this.#drop(made);
            return channel.close(1001, "Going away");
          }
          daemon.addSession(channel, device, token);
          if (this.#fresh.delete(device)) {
            const d = this.devices().find((x) => x.id === device);
            if (d) this.#o.emit("macs.paired", { id: d.id, name: d.name, fingerprint: d.fingerprint });
          }
        })
        .catch(() => made && this.#drop(made))
        .finally(() => this.#handshakes--);
    };
    const link = new RelayServerLink({
      endpoint: relay.endpoint,
      useTls: relay.useTls,
      serverId: route,
      routeSecret: cfg.routeSecret,
      operatorToken: relay.token,
      onDataSocket,
      onState: (s, err) => {
        if (link !== this.#link) return;
        this.#state = s;
        this.#error = err;
        this.#changed();
      },
      log: (s) => this.#o.log(`macs host: ${s}`),
      now: this.#now,
      timing: t,
      skipHealth: this.#o.skipHealth,
    });
    this.#link = link;
    link.start();
    this.#refresh();
    const tickMs = t.tickMs ?? 5_000;
    let last = this.#now();
    this.#timers = [
      setInterval(() => this.#refresh(), t.pollMs ?? 5_000),
      // A jump in the clock means this Mac slept: every socket is dead, start over at once.
      setInterval(() => {
        const n = this.#now();
        if (n - last > tickMs * 3) {
          this.#o.log("macs host: woke from sleep, reconnecting");
          daemon.endAll(CLOSE.WAKE, "wake");
          link.wake();
        }
        last = n;
      }, tickMs),
    ];
    for (const x of this.#timers) x.unref?.();
  }

  async #stopLink(): Promise<void> {
    for (const x of this.#timers) clearInterval(x);
    this.#timers = [];
    const daemon = this.#daemon;
    const link = this.#link;
    this.#daemon = null;
    this.#link = null;
    this.#state = "off";
    this.#error = undefined;
    this.#actor.clear();
    daemon?.stop(1001, "Going away");
    if (link) await link.stop();
  }

  async #authorize(rs: Uint8Array, auth: ClientAuth): Promise<string | null> {
    const known = deviceByKey(this.#dir, rs);
    if (known) return known.id;
    const by = auth.pair ? redeem(this.#dir, auth.pair, this.#now()) : null;
    if (!by) return null;
    const relayToken = b64url(randomBytes(32));
    const d = enrollDevice(this.#dir, { pub: rs, name: auth.name ?? "Mac", pairedBy: by, relayToken, now: this.#now() });
    this.#tokens.set(d.id, relayToken);
    this.#fresh.add(d.id);
    this.#o.log(`macs host: ${d.id} paired`);
    this.#refresh();
    return d.id;
  }

  /** A Mac whose pairing broke off: it has nothing to come back with, so it isn't listed as paired. */
  #drop(device: string): void {
    this.#tokens.delete(device);
    this.#fresh.delete(device);
    revokeDevice(this.#dir, device, this.#now());
    this.#refresh();
    this.#changed();
  }

  /** Who the relay lets onto the route: the paired Macs and unexpired links; a removed one is cut off. */
  #refresh(): void {
    const link = this.#link;
    if (!link) return;
    const devices = readDevices(this.#dir);
    this.#since = new Map(devices.map((d) => [d.id, d.addedMs]));
    const live = new Map(devices.filter((d) => !d.revokedMs).map((d) => [d.id, d.relayTokenHash]));
    const revoke: string[] = [];
    for (const d of devices) {
      if (!d.revokedMs) continue;
      if (this.#live.has(d.id)) revoke.push(d.relayTokenHash);
      this.#daemon?.closeDevice(d.id, CLOSE.REVOKED, "revoked");
    }
    this.#live = live;
    link.setAdmission([...live.values(), ...openPairings(this.#dir, this.#now())], revoke);
  }

  // ---- files ------------------------------------------------------------------------------------

  #identity(): HostConfig {
    if (this.#cfg) return this.#cfg;
    const kp = generateKeypair();
    this.#cfg = { v: 1, static: { pub: b64url(kp.pub), sec: b64url(kp.sec) }, routeSecret: b64url(randomBytes(32)), enabled: false };
    this.#save();
    return this.#cfg;
  }
  #save(): void {
    mkdirSync(this.#dir, { recursive: true, mode: 0o700 });
    chmodSync(this.#dir, 0o700);
    writeJson0600(join(this.#dir, "host.json"), this.#cfg);
  }
  #route = () => routeId(fromB64url(this.#cfg!.routeSecret));
  #changed(): void {
    if (!this.#stopped) this.#o.emit("macs", this.settings());
  }
}
