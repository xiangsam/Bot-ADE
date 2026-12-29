// The Mac's core as a host for phones (docs/phone.md). With Phone access on, the core hosts a
// route of its own on the user's relay, as `ade-core serve` does on a Linux machine, and a paired
// iPhone dials it: Noise XK, the same pairing links, devices and revocation. What a phone may call
// is PHONE_METHODS (phone-api.ts); its calls go through the hub, so it reaches this Mac's agents and
// every paired machine's, as the user.
//
// Its state is apart from everything else, in $ADE_HOME/remote/host (0700, files 0600):
//   host.json        {v, static, routeSecret, relay?, enabled}
//   operator-token   the relay's operator token: never logged, never sent to the app
//   devices.json, devices.lock, pairing/   as on a daemon (pairing.ts)
//   seen.json        when each phone was last connected
import { randomBytes } from "node:crypto";
import { chmodSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { WebSocket } from "ws";
import { expandHome, within } from "../handlers.ts";
import { harnessNames } from "../providers.ts";
import { b64url, CLOSE, fingerprint, fromB64url, generateKeypair, respond, routeId, wsSocket, type ClientAuth, type FrameChannel, type Keypair } from "./channel.ts";
import { CORE_VERSION, MAX_HANDSHAKES, rowsFor } from "./daemon.ts";
import { DEFAULT_TTL_MS, MAX_TTL_MS, cleanName, createPairing, deviceByKey, encodeLink, enrollDevice, ensurePairingDir, openPairings, readDevices, redeem, revokeDevice } from "./pairing.ts";
import { isTerminalAgent, PHONE_EVENTS, PHONE_METHODS, PHONE_PROVIDERS, phoneParams, phoneRefused } from "./phone-api.ts";
import { SendOnce } from "../once.ts";
import { PushHost, type PushHostOptions, type PushSettings } from "./push/host.ts";
import { RelayServerLink, type RelayLinkTiming, type RelayState } from "./relay-server-link.ts";
import { readJson, remoteDir, writeJson0600 } from "./store.ts";
import { MIN_PROTO, PROTO, Tunnel, type HelloReply, type TunnelOptions } from "./tunnel.ts";

type Via = "app" | "cli";
type Call = (m: string, p: any, via: Via) => Promise<unknown>;

const fail = (message: string, kind: string) => Object.assign(new Error(message), { kind });
const obj = (x: unknown): any => (x && typeof x === "object" && !Array.isArray(x) ? x : null);
const ids = (items: unknown): string[] => (Array.isArray(items) ? items.map((it) => it?.id).filter((x): x is string => typeof x === "string") : []);
const realOr = (p: string) => {
  try {
    return realpathSync(p);
  } catch {
    return null;
  }
};

// ---- chats shared by the app and the phones -------------------------------------------

/** The manager keeps one copy of each open chat. The app and each phone hold it open apart: it is
 * closed only when the last of them lets go. Each has a window of its own (rowsFor). A machine on an
 * older core doesn't say where its rows are: there, every row any of them was given is "seen", so
 * a phone isn't sent an old row someone else paged in. */
export class ChatShare {
  #call: Call;
  #holders = new Map<string, Set<string>>();
  #seen = new Map<string, Set<string>>();

  constructor(call: Call) {
    this.#call = call;
  }

  /** A request by `holder` ("app", or a phone's): chat.open/close counted, pages' rows seen. */
  async request(holder: string, m: string, p: any, via: Via): Promise<unknown> {
    switch (m) {
      case "chat.open": {
        const r: any = await this.#call(m, p, via);
        const id = String(p?.id);
        let set = this.#holders.get(id);
        if (!set) this.#holders.set(id, (set = new Set()));
        set.add(holder);
        this.see(id, ids(r?.items));
        return r;
      }
      case "chat.page":
      case "chat.around":
      case "chat.later": {
        const r: any = await this.#call(m, p, via);
        this.see(String(p?.id), ids(r?.items));
        return r;
      }
      case "chat.close":
        if (this.release(holder, String(p?.id))) return null;
        return this.#call(m, p, via);
      case "chat.subagent": {
        const r: any = await this.#call(m, p, via);
        const key = String(r?.key ?? `${p?.id}/sub/${p?.ref}`);
        this.#holders.set(key, (this.#holders.get(key) ?? new Set()).add(holder));
        return r;
      }
      case "chat.subagent.close":
        if (this.release(holder, String(p?.key))) return null;
        return this.#call(m, p, via);
    }
    return this.#call(m, p, via);
  }

  /** Lets go of a chat; true while someone else still holds it (so it stays open). */
  release(holder: string, id: string): boolean {
    const set = this.#holders.get(id);
    if (!set) return false;
    set.delete(holder);
    if (set.size) return true;
    this.#holders.delete(id);
    this.#seen.delete(id);
    return false;
  }

  /** A phone went away: each chat only it held is closed. */
  releaseAll(holder: string): void {
    for (const [id, set] of [...this.#holders]) {
      if (!set.has(holder)) continue;
      if (this.release(holder, id)) continue;
      const sub = id.includes("/sub/");
      this.#call(sub ? "chat.subagent.close" : "chat.close", sub ? { key: id } : { id }, "app").catch(() => {});
    }
  }

  holds(id: string): boolean {
    return this.#holders.has(id);
  }

  seen(id: string): Set<string> {
    return this.#seen.get(id) ?? new Set();
  }

  see(id: string, got: string[]): void {
    if (!this.#holders.has(id)) return;
    let s = this.#seen.get(id);
    if (!s) this.#seen.set(id, (s = new Set()));
    for (const x of got) s.add(x);
  }
}

// ---- the host ----------------------------------------------------------------------------

export interface HostConfig {
  v: 1;
  static: { pub: string; sec: string };
  routeSecret: string;
  relay?: { endpoint: string; useTls: boolean };
  enabled: boolean;
}

export interface PhoneDevice { id: string; name: string; fingerprint: string; addedMs: number; lastSeenMs?: number; online: boolean }

/** Settings ▸ Phone, as `phone.get` and the `phone` event give it. Never the operator token. */
export interface PhoneSettings {
  enabled: boolean;
  relay: { endpoint: string; useTls: boolean } | null;
  hasToken: boolean;
  state: "off" | RelayState;
  error?: string;
  fingerprint?: string;
  /** The relay a paired machine uses: offered when no relay is set. */
  suggestedRelay?: { endpoint: string; useTls: boolean };
  devices: PhoneDevice[];
  /** Notifications: whether a push certificate is set, and for which app. */
  push: PushSettings;
}

export interface PairResult { link: string; png: string; svg: string; fingerprint: string; expMs: number; name: string }

/** What the host needs from the hub. */
export interface PhoneHub {
  request(m: string, p: any, via: Via): Promise<unknown>;
  machines(): { slug: string; name: string; relay?: { endpoint: string; useTls: boolean } }[];
  agent(id: string): any | undefined;
}

export interface PhoneHostOptions {
  home: string;
  hub: PhoneHub;
  share: ChatShare;
  /** To the Mac app: `phone` (settings) and `phone.paired`. */
  emit: (ev: string, d: unknown) => void;
  log: (s: string) => void;
  /** Known project folders: a phone starts a local agent only in one of these or the home folder. */
  projects?: () => { path: string }[];
  /** After each of a phone's calls that went through (main.ts: a worktree's status goes stale). */
  onCall?: (m: string, id?: unknown) => void;
  now?: () => number;
  timing?: Partial<RelayLinkTiming> & { pollMs?: number; tickMs?: number; handshakeTimeoutMs?: number };
  tunnel?: Partial<TunnelOptions>;
  skipHealth?: boolean;
  /** The push sender's, in tests. */
  push?: Pick<PushHostOptions, "idleMs" | "timing" | "apns">;
}

/** What makes an agent: never twice for one press. */
const MAKES = new Set(["agents.create", "threads.create"]);

interface Session {
  id: number;
  device: string;
  holder: string;
  tunnel: Tunnel;
  chats: Set<string>;
  known: Map<string, Set<string>>;
  /** Where the chat ended for this phone: a row from there on is new to it. */
  end: Map<string, number>;
  relayToken?: string;
  /** The app is in front there: it says so as it connects, and when it isn't any more. */
  front: boolean;
  ended: boolean;
}

const ENDPOINT_RE = /^(?:[A-Za-z0-9](?:[A-Za-z0-9.-]{0,251}[A-Za-z0-9])?|\[[0-9A-Fa-f:.]{2,45}\]):(\d{1,5})$/;
const TOKEN_MAX = 512;
/** The Mac app's methods for this pane; never a phone's. */
export const HOST_APP_METHODS: ReadonlySet<string> = new Set(["phone.get", "phone.set", "phone.pair", "phone.devices", "phone.remove", "phone.push"]);

/** Whole or not at all, 0600: a reader never sees half a token. */
function write0600(path: string, text: string): void {
  const tmp = `${path}.tmp-${process.pid}-${randomBytes(4).toString("hex")}`;
  try {
    writeFileSync(tmp, text, { mode: 0o600 });
    chmodSync(tmp, 0o600);
    renameSync(tmp, path);
  } catch (e) {
    rmSync(tmp, { force: true });
    throw e;
  }
}

/** A row's images are files on this Mac (or its cache of a machine's): a phone gets placeholders. */
function phoneItem(it: any): any {
  const o = obj(it);
  if (!o || !Array.isArray(o.imagePaths)) return it;
  return { ...o, imagePaths: o.imagePaths.map(() => "") };
}
const phoneItems = (items: unknown) => (Array.isArray(items) ? items.map(phoneItem) : []);
const withPhoneItems = (r: any) => (obj(r) && Array.isArray(r.items) ? { ...r, items: phoneItems(r.items) } : r);

export class PhoneHost {
  #o: PhoneHostOptions;
  #now: () => number;
  #dir: string;
  #cfg: HostConfig | null;
  #link: RelayServerLink | null = null;
  #state: "off" | RelayState = "off";
  #error: string | undefined;
  #sessions = new Map<number, Session>();
  #nextId = 1;
  #tokens = new Map<string, string>(); // device → relayToken, until its hello
  #fresh = new Set<string>(); // devices paired in this handshake: told to the app once it's up
  #handshakes = 0;
  #live = new Map<string, string>(); // device → relayTokenHash
  #seen: Record<string, number>;
  #timers: NodeJS.Timeout[] = [];
  #lastTick = 0;
  #stopped = false;
  #push: PushHost;
  #made = new SendOnce();

  constructor(o: PhoneHostOptions) {
    this.#o = o;
    this.#now = o.now ?? Date.now;
    this.#dir = join(remoteDir(o.home), "host");
    this.#cfg = this.#read();
    this.#seen = { ...readJson<Record<string, number>>(join(this.#dir, "seen.json"), {}) };
    this.#push = new PushHost({
      dir: this.#dir,
      mac: () => (this.#cfg ? fingerprint(fromB64url(this.#cfg.static.pub)).slice(-16) : ""),
      machineName: (slug) => o.hub.machines().find((m) => m.slug === slug)?.name ?? "",
      inFront: (device) => [...this.#sessions.values()].some((s) => s.device === device && s.front && !s.ended),
      paired: (device) => readDevices(this.#dir).some((d) => d.id === device && !d.revokedMs),
      write: (path, text) => (this.#mkdir(), write0600(path, text)),
      changed: () => this.#changed(),
      log: o.log,
      now: this.#now,
      ...o.push,
    });
    // What there is now: from here on, only what changes is news.
    setImmediate(() => {
      o.hub.request("agents.managed", {}, "app").then((d) => this.#push.setManaged(d)).catch(() => {});
      o.hub.request("agents.list", {}, "app").then((l) => Array.isArray(l) && this.#push.agents(l, true)).catch(() => {});
    });
    if (this.#cfg?.enabled && this.#cfg.relay && this.#token()) this.#startLink();
  }

  // ---- the Mac app's methods ----------------------------------------------------------

  /** phone.get / phone.set / phone.pair / phone.devices / phone.remove (the Mac app only). */
  async appCall(m: string, p: any): Promise<unknown> {
    p = obj(p) ?? {};
    switch (m) {
      case "phone.get":
        return this.settings();
      case "phone.set":
        return this.set(p);
      case "phone.pair":
        return this.pair(p);
      case "phone.devices":
        return this.devices();
      case "phone.remove":
        return this.remove(String(p.id ?? ""));
      // {file, password?}: the push certificate, as a .p12; {remove: true}; {test: true}.
      case "phone.push":
        // (Each phone asks again whether its notifications can come.)
        if (!p.test) setTimeout(() => [...this.#sessions.values()].forEach((s) => s.tunnel.emit("push.changed", {})), 0);
        if (p.remove) this.#push.removeCert();
        else if (p.test) return this.#push.test();
        else {
          if (typeof p.file !== "string" || !p.file) throw fail("Choose the push certificate's file.", "bad_request");
          await this.#push.setCert(p.file, typeof p.password === "string" ? p.password : "");
        }
        return this.settings();
    }
    throw fail(`unknown method ${m}`, "unknown_method");
  }

  settings(): PhoneSettings {
    const c = this.#cfg;
    const suggested = this.#o.hub.machines().find((x) => x.relay)?.relay;
    return {
      enabled: !!c?.enabled,
      relay: c?.relay ? { ...c.relay } : null,
      hasToken: !!this.#token(),
      state: this.#link ? this.#state : "off",
      ...(this.#link && this.#error ? { error: this.#error } : {}),
      ...(c ? { fingerprint: fingerprint(fromB64url(c.static.pub)) } : {}),
      ...(suggested ? { suggestedRelay: { endpoint: suggested.endpoint, useTls: suggested.useTls } } : {}),
      devices: this.devices(),
      push: this.#push.settings(),
    };
  }

  /** The relay this Mac knows, for its own use (alma/host.ts): its operator token goes nowhere else. */
  knownRelay(): { endpoint: string; useTls: boolean; token?: string } | undefined {
    if (this.#cfg?.relay) return { ...this.#cfg.relay, token: this.#token() || undefined };
    const r = this.#o.hub.machines().find((x) => x.relay)?.relay;
    return r ? { endpoint: r.endpoint, useTls: !!r.useTls } : undefined;
  }

  /** Every relay of Shepherd's this Mac uses, as host:port. */
  relays(): string[] {
    return [this.#cfg?.relay?.endpoint, ...this.#o.hub.machines().map((m) => m.relay?.endpoint)].filter((x): x is string => !!x);
  }

  /** {endpoint?, useTls?, token?, enabled?}: the relay, its operator token (kept 0600, never given
   * back), and the switch. A change of relay or token reconnects. */
  async set(p: any): Promise<PhoneSettings> {
    const cfg = this.#identity();
    let restart = false;
    if (p.endpoint !== undefined || p.useTls !== undefined) {
      const endpoint = p.endpoint === undefined ? cfg.relay?.endpoint : String(p.endpoint).trim();
      if (!endpoint) throw fail("Enter the relay's address as host:port.", "bad_request");
      const m = ENDPOINT_RE.exec(endpoint);
      if (!m || Number(m[1]) < 1 || Number(m[1]) > 65535) throw fail("The relay's address is host:port, as in relay.example.net:7440.", "bad_request");
      const useTls = p.useTls === undefined ? !!cfg.relay?.useTls : !!p.useTls;
      if (cfg.relay?.endpoint !== endpoint || cfg.relay?.useTls !== useTls) restart = true;
      cfg.relay = { endpoint, useTls };
    }
    if (typeof p.token === "string" && p.token.trim()) {
      const token = p.token.trim();
      if (token.length > TOKEN_MAX || /\s/.test(token)) throw fail("That doesn't look like a relay operator token.", "bad_request");
      if (token !== this.#token()) restart = true;
      write0600(join(this.#dir, "operator-token"), token);
    }
    if (p.enabled !== undefined) {
      const on = !!p.enabled;
      if (on && (!cfg.relay || !this.#token())) throw fail("Enter the relay's address and its operator token first.", "phone_setup");
      if (on !== cfg.enabled) restart = true;
      cfg.enabled = on;
    }
    this.#save();
    if (restart) {
      if (cfg.enabled) this.#startLink();
      else await this.#stopLink();
    }
    this.#changed();
    return this.settings();
  }

  /** A one-time link (and its QR code) for this Mac's host identity: `ade://pair#…`, as
   * `ade-core serve pair` prints. {ttlMs?}: 5 minutes by default, at most an hour. */
  async pair(p: any): Promise<PairResult> {
    const cfg = this.#cfg;
    if (!cfg?.enabled || !cfg.relay || !this.#link) throw fail("Turn on Phone access first.", "phone_off");
    const ttl = p?.ttlMs == null ? DEFAULT_TTL_MS : Math.floor(Number(p.ttlMs));
    if (!Number.isFinite(ttl) || ttl < 10_000 || ttl > MAX_TTL_MS) throw fail("A pairing link lasts between 10 seconds and an hour.", "bad_request");
    const name = this.#name();
    const t = createPairing(this.#dir, { ttlMs: ttl, now: this.#now() });
    const link = encodeLink({ v: 1, name, sid: this.#route(), dk: cfg.static.pub, relay: cfg.relay, pt: t.pt, ct: t.ct, exp: t.exp });
    this.#refresh();
    const QR = (await import("qrcode")).default;
    const qr = { margin: 1, errorCorrectionLevel: "M" as const };
    const [png, svg] = await Promise.all([QR.toDataURL(link, { ...qr, width: 480 }), QR.toString(link, { ...qr, type: "svg" })]);
    return { link, png, svg, fingerprint: fingerprint(fromB64url(cfg.static.pub)), expMs: t.exp, name };
  }

  devices(): PhoneDevice[] {
    const online = new Set([...this.#sessions.values()].map((s) => s.device));
    return readDevices(this.#dir)
      .filter((d) => !d.revokedMs)
      .map((d) => {
        const last = online.has(d.id) ? this.#now() : this.#seen[d.id];
        return { id: d.id, name: cleanName(d.name), fingerprint: fingerprint(fromB64url(d.pub)), addedMs: d.addedMs, ...(last ? { lastSeenMs: last } : {}), online: online.has(d.id) };
      });
  }

  /** Revokes a phone: its session closes at once and the relay stops admitting it. */
  remove(id: string): { removed: true } {
    if (!readDevices(this.#dir).some((d) => d.id === id && !d.revokedMs)) throw fail("There's no such phone.", "not_found");
    revokeDevice(this.#dir, id, this.#now());
    this.#push.unregister(id);
    this.#refresh();
    this.#changed();
    return { removed: true };
  }

  async stop(): Promise<void> {
    this.#stopped = true;
    this.#push.stop();
    await this.#stopLink();
  }

  // ---- events: the hub's, to the phones -----------------------------------------------------

  event(ev: string, d: any): void {
    // (A row a machine sent broken costs its notification, never the event itself.)
    try {
      if (ev === "agents" && Array.isArray(d?.agents)) this.#push.agents(d.agents, !!d.full);
      else if (ev === "agent.removed" && d?.id) this.#push.removed(String(d.id));
      else if (ev === "managed") this.#push.setManaged(d);
      else if (ev === "reminder") this.#push.reminder(d);
    } catch (e: any) {
      this.#o.log(`push: ${e?.message ?? e}`);
    }
    const share = this.#o.share;
    const chat = (ev === "chat.items" || ev === "chat.reset") && obj(d) && typeof d.id === "string";
    const kind = PHONE_EVENTS[ev];
    if (kind === "all") for (const s of this.#sessions.values()) s.tunnel.emit(ev, d);
    if (kind === "chat" && chat) {
      const id: string = d.id;
      const items: any[] = Array.isArray(d.items) ? d.items : [];
      const seen = share.seen(id);
      for (const s of this.#sessions.values()) {
        if (!s.chats.has(id)) continue;
        if (ev === "chat.reset") {
          s.known.set(id, new Set(ids(items)));
          s.end.set(id, (Number(d.more) || 0) + items.length);
          s.tunnel.emit(ev, { ...d, items: phoneItems(items) });
          continue;
        }
        let k = s.known.get(id);
        if (!k) s.known.set(id, (k = new Set()));
        const out = rowsFor(d, k, s.end.get(id) ?? 0, seen);
        s.end.set(id, out.end);
        if (out.items.length) s.tunnel.emit(ev, { id, items: phoneItems(out.items) });
      }
    }
    if (chat) share.see(d.id, ids(d.items));
  }

  // ---- a phone's requests ---------------------------------------------------------------

  async #call(s: Session, m: string, p: any): Promise<unknown> {
    const spec = PHONE_METHODS[m];
    if (!spec) throw phoneRefused(m);
    if (s.ended) throw fail("This session has ended.", "machine_offline");
    if (m !== "tunnel.ping") this.#o.log(`phone ${s.device} ${m}`);
    const q: any = phoneParams(spec, p);
    if (spec.host) return this.#hostMethod(s, m, q);
    if (spec.act) {
      const a = this.#o.hub.agent(String(q.id ?? ""));
      if (!a) throw fail(`No agent ${q.id}.`, "not_found");
      if (isTerminalAgent(a)) throw fail("A phone can't type into a terminal.", "phone_refused");
    }
    if (m === "agents.create") this.#guardCreate(q);
    if (m.startsWith("chat.")) {
      const id = String(q.id ?? "");
      if (m === "chat.close") {
        s.chats.delete(id);
        s.known.delete(id);
        s.end.delete(id);
        return this.#o.share.request(s.holder, m, q, "app");
      }
      const r: any = await this.#o.share.request(s.holder, m, q, "app");
      if (s.ended) {
        if (m === "chat.open") this.#o.share.releaseAll(s.holder);
        throw fail("This session has ended.", "machine_offline");
      }
      if (m === "chat.open") {
        s.chats.add(id);
        s.known.set(id, new Set(ids(r?.items)));
        s.end.set(id, (Number(r?.more) || 0) + ids(r?.items).length);
      } else if (m !== "chat.users") {
        let k = s.known.get(id);
        if (!k) s.known.set(id, (k = new Set()));
        for (const x of ids(r?.items)) k.add(x);
      }
      return withPhoneItems(r);
    }
    // (Before it: what it gives back is this phone's.)
    this.#o.onCall?.(m, q.id);
    // (Started once: a phone whose link gave out before the answer asks again with the same id.)
    const { mid, ...rest } = q;
    const go = () => this.#o.hub.request(m, MAKES.has(m) ? rest : q, "app");
    const r = MAKES.has(m) ? await this.#made.run(m, mid, go, (x) => !!x?.id && !!this.#o.hub.agent(x.id)) : await go();
    this.#o.onCall?.(m, q.id);
    return r;
  }

  async #hostMethod(s: Session, m: string, p: any): Promise<unknown> {
    switch (m) {
      case "tunnel.hello":
        return this.#hello(s);
      case "tunnel.ping":
        return { t: p.t ?? null };
      case "tunnel.revokeSelf":
        revokeDevice(this.#dir, s.device, this.#now());
        this.#push.unregister(s.device);
        setImmediate(() => {
          this.#refresh();
          this.#changed();
        });
        return { revoked: true };
      case "push.register":
        return this.#push.register(s.device, p);
      case "push.unregister":
        this.#push.unregister(s.device);
        return null;
      case "push.front":
        const was = s.front;
        s.front = p.on !== false;
        if (s.front) this.#push.seen(s.device);
        else if (was) this.#push.left(s.device);
        return null;
      case "push.card":
        return this.#push.card(s.device, !!p.on);
      case "hello": {
        const r: any = await this.#o.hub.request("hello", {}, "app").catch(() => ({}));
        return { version: r?.version, core: CORE_VERSION, connected: !!r?.connected, hc: r?.hc, machines: this.#o.hub.machines(), device: s.device };
      }
    }
    throw phoneRefused(m);
  }

  /** A phone starts coding agents only, and on this Mac only in the home folder or a known project. */
  #guardCreate(q: any): void {
    const provider = String(q.provider ?? "");
    if (!PHONE_PROVIDERS.has(provider)) throw fail(`A phone can start ${harnessNames()}, not “${provider || "nothing"}”.`, "phone_refused");
    const local = q.machine == null || q.machine === "" || q.machine === "local";
    if (local && !q.scratch) q.cwd = this.#folder(q.cwd);
    if (q.worktree !== undefined && !obj(q.worktree)) delete q.worktree;
  }

  #folder(path: unknown): string {
    const p = expandHome(String(path ?? ""));
    if (!p.startsWith("/")) throw fail("A folder must be an absolute path or start with ~/.", "forbidden");
    const r = realOr(p);
    if (!r) throw fail(`Folder not found: ${p}`, "not_found");
    const roots = [realOr(homedir()), ...(this.#o.projects?.() ?? []).map((x) => realOr(x.path))].filter((x): x is string => !!x);
    if (!roots.some((root) => within(r, root))) throw fail("That folder is outside the home folder and the known projects.", "forbidden");
    return p;
  }

  #hello(s: Session): HelloReply & { kind: "mac" } {
    const mac = this.#o.hub.machines()[0];
    const r: HelloReply & { kind: "mac" } = {
      proto: PROTO,
      minProto: MIN_PROTO,
      core: CORE_VERSION,
      os: process.platform,
      arch: process.arch,
      host: mac?.name ?? "Mac",
      home: homedir(),
      hcConnected: true,
      caps: { reveal: false, openIn: false, pickers: false, clipboard: false },
      device: s.device,
      kind: "mac",
    };
    // Only once, right after pairing: the phone keeps it and uses it to reach the relay.
    if (s.relayToken) {
      r.relayToken = s.relayToken;
      s.relayToken = undefined;
    }
    return r;
  }

  // ---- sessions -----------------------------------------------------------------------

  #addSession(ch: FrameChannel, device: string, relayToken?: string): Session {
    for (const old of [...this.#sessions.values()]) if (old.device === device) this.#endSession(old, CLOSE.WAKE, "replaced");
    const id = this.#nextId++;
    const s: Session = { id, device, holder: `phone:${id}`, tunnel: new Tunnel(ch, { ...this.#o.tunnel, role: "daemon" }), chats: new Set(), known: new Map(), end: new Map(), relayToken, front: false, ended: false };
    this.#sessions.set(id, s);
    s.tunnel.onRequest((m, p) => this.#call(s, m, p));
    s.tunnel.onNotify((m, p) => {
      this.#call(s, m, p).catch(() => {});
    });
    s.tunnel.onClose(() => this.#endSession(s));
    this.#o.log(`phone ${device} connected`);
    this.#changed();
    return s;
  }

  #endSession(s: Session, code?: number, reason?: string): void {
    if (s.ended) return;
    s.ended = true;
    this.#sessions.delete(s.id);
    if (s.front) this.#push.left(s.device, true);
    if (code !== undefined) s.tunnel.close(code, reason);
    this.#o.share.releaseAll(s.holder);
    s.chats.clear();
    s.known.clear();
    s.end.clear();
    this.#seen[s.device] = this.#now();
    try {
      writeJson0600(join(this.#dir, "seen.json"), this.#seen);
    } catch {}
    this.#o.log(`phone ${s.device} disconnected`);
    this.#changed();
  }

  // ---- the relay ------------------------------------------------------------------------

  #startLink(): void {
    void this.#stopLink();
    const cfg = this.#cfg;
    const token = this.#token();
    if (this.#stopped || !cfg?.enabled || !cfg.relay || !token) return;
    try {
      ensurePairingDir(this.#dir);
    } catch {}
    const t = this.#o.timing ?? {};
    const local: Keypair = { pub: fromB64url(cfg.static.pub), sec: fromB64url(cfg.static.sec) };
    const route = this.#route();
    this.#live = new Map();
    this.#state = "connecting";
    this.#error = undefined;
    const onDataSocket = (_cid: string, ws: WebSocket) => {
      if (this.#handshakes >= MAX_HANDSHAKES) {
        ws.close(1013, "Busy");
        return;
      }
      this.#handshakes++;
      respond(wsSocket(ws), { route, local, authorize: (rs, auth) => this.#authorize(rs, auth), timeoutMs: t.handshakeTimeoutMs }).then(
        ({ channel, device }) => {
          this.#handshakes--;
          const token = this.#tokens.get(device);
          this.#tokens.delete(device);
          if (link !== this.#link) return channel.close(1001, "Going away");
          this.#addSession(channel, device, token);
          if (this.#fresh.delete(device)) {
            const d = readDevices(this.#dir).find((x) => x.id === device);
            if (d) this.#o.emit("phone.paired", { id: d.id, name: cleanName(d.name), fingerprint: fingerprint(fromB64url(d.pub)) });
          }
        },
        () => {
          this.#handshakes--;
        },
      );
    };
    const link = new RelayServerLink({
      endpoint: cfg.relay.endpoint,
      useTls: cfg.relay.useTls,
      serverId: route,
      routeSecret: cfg.routeSecret,
      operatorToken: token,
      onDataSocket,
      onState: (s, err) => {
        if (link !== this.#link) return;
        this.#state = s;
        this.#error = err;
        this.#changed();
      },
      log: (s) => this.#o.log(`phone host: ${s}`),
      now: this.#now,
      timing: t,
      skipHealth: this.#o.skipHealth,
    });
    this.#link = link;
    link.start();
    this.#refresh();
    const tickMs = t.tickMs ?? 5_000;
    this.#lastTick = this.#now();
    this.#timers = [
      setInterval(() => this.#refresh(), t.pollMs ?? 5_000),
      // A jump in the clock means this Mac slept: every socket is dead, start over at once.
      setInterval(() => {
        const n = this.#now();
        if (n - this.#lastTick > tickMs * 3) {
          this.#o.log("phone host: woke from sleep, reconnecting");
          for (const s of [...this.#sessions.values()]) this.#endSession(s, CLOSE.WAKE, "wake");
          link.wake();
        }
        this.#lastTick = n;
      }, tickMs),
    ];
    for (const x of this.#timers) x.unref?.();
  }

  async #stopLink(): Promise<void> {
    for (const x of this.#timers) clearInterval(x);
    this.#timers = [];
    for (const s of [...this.#sessions.values()]) this.#endSession(s, 1001, "Going away");
    const link = this.#link;
    this.#link = null;
    this.#state = "off";
    this.#error = undefined;
    if (link) await link.stop();
  }

  async #authorize(rs: Uint8Array, auth: ClientAuth): Promise<string | null> {
    const known = deviceByKey(this.#dir, rs);
    if (known) return known.id;
    if (!auth.pair) return null;
    const by = redeem(this.#dir, auth.pair, this.#now());
    if (!by) return null;
    const relayToken = b64url(randomBytes(32));
    const d = enrollDevice(this.#dir, { pub: rs, name: auth.name ?? "iPhone", pairedBy: by, relayToken, now: this.#now() });
    this.#tokens.set(d.id, relayToken);
    this.#fresh.add(d.id);
    this.#o.log(`phone ${d.id} paired`);
    this.#refresh();
    return d.id;
  }

  /** Who the relay lets onto the route: live phones and unexpired links; a revoked phone is cut off. */
  #refresh(): void {
    const link = this.#link;
    if (!link) return;
    const devices = readDevices(this.#dir);
    const live = new Map(devices.filter((d) => !d.revokedMs).map((d) => [d.id, d.relayTokenHash]));
    const revoke: string[] = [];
    for (const d of devices) {
      if (!d.revokedMs) continue;
      if (this.#live.has(d.id)) revoke.push(d.relayTokenHash);
      for (const s of [...this.#sessions.values()]) {
        if (s.device !== d.id) continue;
        this.#o.log(`phone ${d.id} revoked`);
        this.#endSession(s, CLOSE.REVOKED, "revoked");
      }
    }
    this.#live = live;
    link.setAdmission([...live.values(), ...openPairings(this.#dir, this.#now())], revoke);
  }

  // ---- files --------------------------------------------------------------------------

  #read(): HostConfig | null {
    const c = readJson<HostConfig | null>(join(this.#dir, "host.json"), null);
    return c && c.v === 1 && c.static?.pub && c.static?.sec && c.routeSecret ? c : null;
  }

  #save(): void {
    this.#mkdir();
    writeJson0600(join(this.#dir, "host.json"), this.#cfg);
  }

  #mkdir(): void {
    mkdirSync(this.#dir, { recursive: true, mode: 0o700 });
    chmodSync(this.#dir, 0o700);
  }

  /** This Mac's host key and route, made the first time they're needed. */
  #identity(): HostConfig {
    if (this.#cfg) return this.#cfg;
    const kp = generateKeypair();
    this.#cfg = { v: 1, static: { pub: b64url(kp.pub), sec: b64url(kp.sec) }, routeSecret: b64url(randomBytes(32)), enabled: false };
    this.#save();
    return this.#cfg;
  }

  #token(): string {
    try {
      return readFileSync(join(this.#dir, "operator-token"), "utf8").trim();
    } catch {
      return "";
    }
  }

  #route(): string {
    return routeId(fromB64url(this.#cfg!.routeSecret));
  }

  /** This Mac's name as a link carries it: short, so the QR code stays easy to scan. */
  #name(): string {
    return [...(cleanName(this.#o.hub.machines()[0]?.name ?? "") || "Mac")].slice(0, 32).join("").trim();
  }

  #changed(): void {
    if (this.#stopped) return;
    this.#o.emit("phone", this.settings());
  }
}
