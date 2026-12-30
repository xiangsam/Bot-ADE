// The Linux daemon (`ade-core serve`): an AgentManager served to paired Macs through the relay.
//
// Several hub sessions can share the one AgentManager, which keeps a single set of open chats and
// streams and tells every listener everything. So a session layer sits on top (FINAL §6.3):
//   - chats are reference-counted: closed in the manager only when no session holds them;
//   - each session gets the chat rows it knows, plus rows no session has seen yet;
//   - a terminal stream belongs to the session that attached it, and only it hears or types there;
//   - a device's new session ends its old one at once (a laptop that slept leaves a dead one).
import { randomBytes } from "node:crypto";
import { accessSync, constants as fsConstants, readFileSync, realpathSync, statSync, watch, type FSWatcher } from "node:fs";
import { arch, homedir, hostname, platform } from "node:os";
import { join } from "node:path";
import type { WebSocket } from "ws";
import type { AgentManager } from "../agents.ts";
import { CHANGES_GIT, expandHome, portableHandlers, within, type CallCtx, type Handler } from "../handlers.ts";
import { cliSocketLive, openCliSocket } from "../cli-socket.ts";
import { LEADER_EVENTS, leaderAnswer, leaderCalls, leaderHandlers } from "../leaders.ts";
import { mailDir, SwarmMail, workerLimit } from "../swarm.ts";
import { b64url, CLOSE, fromB64url, respond, routeId, wsSocket, type ClientAuth, type FrameChannel, type Keypair } from "./channel.ts";
import { deviceByKey, enrollDevice, ensurePairingDir, openPairings, readDevices, redeem, revokeDevice } from "./pairing.ts";
import { defaultShell } from "./platform.ts";
import { RelayServerLink, type RelayLinkTiming, type RelayState } from "./relay-server-link.ts";
import { readJson, remoteDir, takeDaemonLock, writeJson0600 } from "./store.ts";
import { NetConns } from "./forward.ts";
import { MIN_PROTO, PROTO, Tunnel, type HelloReply, type TunnelOptions } from "./tunnel.ts";

/** The D column of §7.3, exactly. */
export const REMOTE_METHODS: ReadonlySet<string> = new Set([
  "agents.list", "agents.create", "agents.send", "agents.keys", "agents.cycleMode", "agents.setMode", "agents.setEffort", "agents.goal",
  "agents.setPlan", "agents.stopShells", "agents.rewind", "agents.interrupt", "agents.stop", "agents.resume", "agents.archive", "agents.discard", "agents.rename", "agents.seen", "agents.rest",
  "agents.unread", "agents.pin", "agents.resumeAt", "agents.queue", "agents.unqueue", "agents.sendQueued", "agents.put",
  "agents.putChunk", "agents.screen", "agents.fork", "agents.commands", "agents.search", "cli.search", "agents.answer", "agents.inspect", "files.list", "files.read", "files.page", "web.ports", "web.page", "arch.get", "arch.request", "arch.owners", "arch.folder", "arch.ask", "files.stageChunk",
  "chat.open", "chat.page", "chat.around", "chat.users", "chat.later", "chat.close", "chat.output", "chat.markdown", "chat.subagent", "chat.subagent.page",
  "chat.subagent.close", "term.attach", "term.input", "term.resize", "term.focus", "term.detach", "projects.list", "projects.recent",
  "projects.promote", "scripts.list", "scripts.run", "clis.installed", "worktrees.list", "worktrees.branches", "worktrees.cleanup",
  "worktrees.pullRequest", "worktrees.diff", "worktrees.merge", "worktrees.setup", "worktrees.remove", "changes.diff", "turns.list",
  "turns.restore", "git.state", "git.commit", "git.push", "git.discard", "git.pr", "git.createPr", "archive.list", "archive.restore",
  "archived.search", "sessions.list", "sessions.import", "sessions.resume", "commands.forget", "providers.models", "providers.efforts", "providers.modes",
  "fs.isDir", "fs.listDirs", "images.get", "bot.overview", "cli.dispatch", "cli.message", "cli.archive",
  "swarms.list", "swarm.start", "swarm.board", "swarm.post", "swarm.dismiss", "swarm.pause", "swarm.resume", "swarm.end", "swarm.remove",
  "net.open", "net.read", "net.write", "net.close",
  "tunnel.hello", "tunnel.ping", "tunnel.revokeSelf", "tunnel.upkeep",
]);

/** AgentManager events every session hears; chat and terminal events are routed (see above). */
const BROADCAST = ["agents", "worktrees", "turns", "agent.removed", "composer.fill", "notice", "connection", "swarms"];
const ROUTED = ["chat.items", "chat.reset", "term.data", "term.closed"];
/** At most this many handshakes at once, as many as the relay lets clients onto a route. */
export const MAX_HANDSHAKES = 8;
/** Terminal output held for a stream whose attach hasn't answered yet. */
const UNOWNED_MAX = 1 << 20;

export { CORE_VERSION } from "../version.ts";
import { CORE_VERSION_TEXT } from "../version.ts";

export interface DaemonConfig {
  v: 1;
  static: { pub: string; sec: string };
  routeSecret: string;
  operatorToken: string;
  relay: { endpoint: string; useTls: boolean };
  publicRelay: { endpoint: string; useTls: boolean };
  name: string;
}

export function readDaemonConfig(dir: string): DaemonConfig {
  const c = readJson<DaemonConfig | null>(join(dir, "daemon.json"), null);
  if (!c || c.v !== 1 || !c.static?.pub || !c.routeSecret || !c.relay?.endpoint) throw Object.assign(new Error("This machine isn't set up: run `ade-core serve init` first."), { kind: "not_initialized" });
  return c;
}

export const keypairOf = (c: DaemonConfig): Keypair => ({ pub: fromB64url(c.static.pub), sec: fromB64url(c.static.sec) });
export const routeOf = (c: DaemonConfig): string => routeId(fromB64url(c.routeSecret));

const fail = (message: string, kind: string) => Object.assign(new Error(message), { kind });
const ids = (items: unknown): string[] => (Array.isArray(items) ? items.map((it) => it?.id).filter((x): x is string => typeof x === "string") : []);
const realOr = (p: string) => {
  try {
    return realpathSync(p);
  } catch {
    return null;
  }
};

/** The rows of a `chat.items` one client is sent: those it has (`known`, which gains the rest), and
 * those from where its chat ended (`end`) on. Without places (an older core), those nobody has
 * `seen`. */
export function rowsFor(d: any, known: Set<string>, end: number, seen: Set<string>): { items: any[]; at?: number[]; end: number } {
  const items: any[] = Array.isArray(d?.items) ? d.items : [];
  const at: number[] | undefined = Array.isArray(d?.at) && d.at.length === items.length ? d.at : undefined;
  const out: any[] = [];
  const places: number[] = [];
  let last = end;
  items.forEach((it, i) => {
    if (!known.has(it?.id) && (at ? at[i] < end : seen.has(it?.id))) return;
    out.push(it);
    known.add(it?.id);
    if (at) {
      places.push(at[i]);
      last = Math.max(last, at[i] + 1);
    }
  });
  return { items: out, ...(at ? { at: places } : {}), end: last };
}

/** One authenticated tunnel. */
export interface Session {
  id: number;
  device: string;
  tunnel: Tunnel;
  sinceMs: number;
  chats: Set<string>;
  subs: Set<string>;
  streams: Set<string>;
  known: Map<string, Set<string>>;
  /** Where the chat ended for this session: a row from there on is new to it. */
  end: Map<string, number>;
  relayToken?: string;
  /** Its connections to this machine's own servers (the browser pane). */
  net: NetConns;
  ended: boolean;
}

type Mgr = Pick<AgentManager, "on" | "off" | "list" | "projects" | "readScreen" | "closeChat" | "closeSubagent" | "detach" | "connected" | "hc" | "hcProblem"> &
  Partial<Pick<AgentManager, "staleStatus" | "startUpkeep" | "stopUpkeep" | "setUpkeepRules" | "swarms" | "swarmMail" | "swarmMailOpen" | "swarmCommand">>;

export class Daemon {
  readonly sessions = new Map<number, Session>();
  #mgr: Mgr;
  #handlers: Record<string, Handler>;
  #log: (s: string) => void;
  #now: () => number;
  #tunnel: Partial<TunnelOptions>;
  #nextId = 1;
  #open = new Map<string, Set<Session>>(); // chat id or sub-agent key → holders
  #seen = new Map<string, Set<string>>(); // chat → item ids some session has had
  #owner = new Map<string, Session>(); // stream → its session
  #streamAgent = new Map<string, string>();
  #attaching = 0;
  #unowned = new Map<string, { ev: string; d: unknown }[]>();
  #unownedBytes = 0;
  #listeners: [string, (d: any) => void][] = [];
  /** It runs swarms: their members' `ade` command is installed and answered (startDaemon). */
  swarms = false;
  /** The leaders of the projects here, as the apps ask of them (startDaemon). */
  leaders?: Record<string, Handler>;
  /** Revokes this device for good (tunnel.revokeSelf): saved before it returns; set by startDaemon. */
  revokeSelf: (device: string) => void = () => {};
  /** A session started or ended (status.json). */
  onChange: () => void = () => {};
  /** A session ended: when its device was last seen. */
  onSeen: (device: string, ms: number) => void = () => {};
  /** A device just paired left before it took its token (its first hello): it can't come back. */
  onUnclaimed: (device: string) => void = () => {};
  /** On a Mac (mac-host.ts): what is refused before any handler, an event as a device hears it (undefined: it
   * doesn't), and what its hello says besides. */
  #refuse: (m: string, p: any, device: string) => void;
  #shape: (ev: string, d: any, device: string) => unknown;
  #about: () => Partial<HelloReply>;

  constructor(o: { mgr: Mgr; log: (s: string) => void; now?: () => number; handlers?: Record<string, Handler>; tunnel?: Partial<TunnelOptions>; guard?: (m: string, p: any, device: string) => void; shape?: (ev: string, d: any, device: string) => unknown; hello?: () => Partial<HelloReply> }) {
    this.#mgr = o.mgr;
    this.#refuse = o.guard ?? (() => {});
    this.#shape = o.shape ?? ((_ev, d) => d);
    this.#about = o.hello ?? (() => ({}));
    this.#log = o.log;
    this.#now = o.now ?? Date.now;
    this.#tunnel = o.tunnel ?? {};
    // The daemon's workers report to the hub, never to a bot on this machine.
    this.#handlers = o.handlers ?? portableHandlers(o.mgr as AgentManager, { dispatcher: (_p, c) => (c.device ? `hub:${c.device}` : undefined) });
    for (const ev of [...BROADCAST, ...ROUTED]) {
      const fn = (d: any) => (ev === "swarms" && !this.swarms ? undefined : this.#event(ev, d));
      this.#listeners.push([ev, fn]);
      this.#mgr.on(ev, fn);
    }
    for (const [ev, name] of Object.entries(LEADER_EVENTS)) {
      const fn = (d: any) => {
        if (this.leaders) for (const s of this.sessions.values()) s.tunnel.emit(name, d);
      };
      this.#listeners.push([ev, fn]);
      this.#mgr.on(ev as "agents", fn);
    }
  }

  /** A new authenticated channel for `device`: its older session ends first. */
  addSession(ch: FrameChannel, device: string, relayToken?: string): Session {
    for (const old of [...this.sessions.values()]) if (old.device === device) this.endSession(old, CLOSE.WAKE, "replaced");
    const s: Session = {
      id: this.#nextId++,
      device,
      tunnel: new Tunnel(ch, { ...this.#tunnel, role: "daemon" }),
      sinceMs: this.#now(),
      chats: new Set(),
      subs: new Set(),
      streams: new Set(),
      known: new Map(),
      end: new Map(),
      relayToken,
      net: new NetConns(),
      ended: false,
    };
    this.sessions.set(s.id, s);
    s.tunnel.onRequest((m, p) => this.#call(s, m, p));
    s.tunnel.onNotify((m, p) => {
      this.#call(s, m, p).catch(() => {});
    });
    s.tunnel.onStreamOverflow((stream) => this.#overflow(s, stream));
    s.tunnel.onClose(() => this.endSession(s));
    this.#log(`remote ${device} connected`);
    this.onChange();
    return s;
  }

  /** Ends a session and lets go of what it held: streams detached, chats released. */
  endSession(s: Session, code?: number, reason?: string): void {
    if (s.ended) return;
    s.ended = true;
    this.sessions.delete(s.id);
    if (s.relayToken) this.onUnclaimed(s.device);
    if (code !== undefined) s.tunnel.close(code, reason);
    for (const stream of s.streams) {
      if (this.#owner.get(stream) === s) this.#owner.delete(stream);
      this.#streamAgent.delete(stream);
      try {
        this.#mgr.detach(stream);
      } catch {}
    }
    s.streams.clear();
    for (const id of s.chats) this.#release(s, id, false);
    for (const key of s.subs) this.#release(s, key, true);
    s.chats.clear();
    s.subs.clear();
    s.known.clear();
    s.end.clear();
    s.net.end();
    this.onSeen(s.device, this.#now());
    this.#log(`remote ${s.device} disconnected`);
    this.onChange();
  }

  /** A terminal's stream one of its sessions attached. */
  owns(stream: string): boolean {
    return this.#owner.has(stream);
  }

  /** Ends every session of a device (revoked: 4009). */
  closeDevice(device: string, code: number, reason: string): void {
    for (const s of [...this.sessions.values()]) if (s.device === device) this.endSession(s, code, reason);
  }

  /** Ends every session (a wake from sleep, or the daemon stopping). */
  endAll(code: number, reason: string): void {
    for (const s of [...this.sessions.values()]) this.endSession(s, code, reason);
  }

  stop(code = 1001, reason = "Going away"): void {
    this.endAll(code, reason);
    for (const [ev, fn] of this.#listeners) this.#mgr.off(ev, fn);
    this.#listeners = [];
  }

  // ---- requests -----------------------------------------------------------

  async #call(s: Session, m: string, p: any): Promise<unknown> {
    if (m.startsWith("leader.") && this.leaders && Object.hasOwn(this.leaders, m.slice(7))) {
      if (s.ended) throw fail("This session has ended.", "machine_offline");
      this.#log(`remote ${s.device} ${m}`);
      return this.leaders[m.slice(7)]!(p && typeof p === "object" && !Array.isArray(p) ? { ...p } : {}, { via: "remote", device: s.device });
    }
    if (!REMOTE_METHODS.has(m)) throw fail(`unknown method ${m}`, "unknown_method");
    if (s.ended) throw fail("This session has ended.", "machine_offline");
    // (A page makes hundreds: not each in the log.)
    if (m.startsWith("net.")) return s.net.call(m, p && typeof p === "object" ? p : {});
    if (m !== "tunnel.ping" && m !== "term.input" && m !== "term.resize") this.#log(`remote ${s.device} ${m}`);
    p = p && typeof p === "object" && !Array.isArray(p) ? { ...p } : {};
    const ctx: CallCtx = { via: "remote", device: s.device };
    const h = (name: string) => {
      const f = this.#handlers[name];
      if (!f) throw fail(`unknown method ${name}`, "unknown_method");
      return f;
    };
    switch (m) {
      case "tunnel.hello":
        return this.#hello(s);
      case "tunnel.ping":
        return { t: p.t ?? null };
      case "tunnel.revokeSelf":
        this.revokeSelf(s.device);
        // After the reply has gone: the tunnel sends what it holds before it closes.
        setImmediate(() => this.endSession(s, CLOSE.REVOKED, "revoked"));
        return { revoked: true };
      case "tunnel.upkeep":
        // The Mac's upkeep rules (cleanup, branch prefix, auto-snooze): this machine's prefs are never set otherwise.
        if (!this.#mgr.setUpkeepRules) throw fail("unknown method tunnel.upkeep", "unknown_method");
        this.#mgr.setUpkeepRules({ cleanup: p.cleanup, branchPrefix: p.branchPrefix, snoozeIdleMinutes: p.snoozeIdleMinutes, archKeep: p.archKeep, swarmWorkers: p.swarmWorkers, workerProfiles: p.workerProfiles, dream: p.dream });
        return { ok: true };
    }
    this.#refuse(m, p, s.device);
    this.#guard(m, p);
    if (this.leaders && (m === "agents.send" || m === "agents.queue")) (this.#mgr as Partial<AgentManager>).wroteFrom?.(String(p.id), s.device);
    switch (m) {
      case "chat.open": {
        const r: any = await h(m)(p, ctx);
        // (A Mac whose app knows rows by their places; an older one would put the old rows at the end.)
        const again = p.at === true && s.chats.has(String(p.id));
        this.#hold(s, String(p.id), false);
        this.#has(s, String(p.id), r, again);
        return r;
      }
      case "chat.subagent": {
        const r: any = await h(m)(p, ctx);
        const key = String(r?.key ?? `${p.id}/sub/${p.ref}`);
        const again = s.subs.has(key);
        this.#hold(s, key, true);
        this.#has(s, key, r, again);
        return r;
      }
      case "chat.page":
      case "chat.around":
      case "chat.later":
      case "chat.subagent.page": {
        const r: any = await h(m)(p, ctx);
        const id = String(m === "chat.subagent.page" ? p.key : p.id);
        const got = ids(r?.items);
        let k = s.known.get(id);
        if (!k) s.known.set(id, (k = new Set()));
        for (const x of got) k.add(x);
        this.#see(id, got);
        return r;
      }
      case "chat.close":
        this.#release(s, String(p.id), false);
        s.chats.delete(String(p.id));
        return null;
      case "chat.subagent.close":
        this.#release(s, String(p.key), true);
        s.subs.delete(String(p.key));
        return null;
      case "term.attach": {
        this.#attaching++;
        try {
          const r: any = await h(m)(p, ctx);
          const stream = String(r?.stream);
          if (s.ended) {
            this.#mgr.detach(stream);
            throw fail("This session has ended.", "machine_offline");
          }
          this.#owner.set(stream, s);
          this.#streamAgent.set(stream, String(p.id));
          s.streams.add(stream);
          // Output that came before the attach answered (its history) goes first, in order.
          for (const e of this.#unowned.get(stream) ?? []) this.#event(e.ev, e.d);
          this.#unowned.delete(stream);
          return r;
        } finally {
          if (--this.#attaching === 0) {
            this.#unowned.clear();
            this.#unownedBytes = 0;
          }
        }
      }
      case "term.input":
      case "term.resize":
      case "term.focus":
      case "term.detach": {
        const stream = String(p.stream);
        if (this.#owner.get(stream) !== s) throw fail("No such terminal stream.", "not_found");
        // The stream being typed in: its echo goes ahead of other agents' bulk output.
        if (m === "term.input" || (m === "term.focus" && p.focused)) s.tunnel.prioritize(stream);
        const r = await h(m)(p, ctx);
        if (m === "term.detach") {
          this.#owner.delete(stream);
          this.#streamAgent.delete(stream);
          s.streams.delete(stream);
        }
        return r;
      }
    }
    const r = await h(m)(p, ctx);
    if (CHANGES_GIT.has(m)) this.#mgr.staleStatus?.();
    return r;
  }

  /** What a remote caller may not do whatever the method: the checks before any handler runs. */
  #guard(m: string, p: any): void {
    // (Asked each time: another core may have taken them over since the last look.)
    if (m.startsWith("swarm.") && (!this.swarms || this.#mgr.swarms?.given?.())) throw fail("Swarms can't run on this machine now: ade-core's log there says why.", "refused");
    switch (m) {
      case "agents.create":
        // The bot's role, a dispatcher and scratch folders are this machine's own business.
        delete p.role;
        delete p.dispatcher;
        delete p.scratch;
        p.cwd = this.#folder(p.cwd);
        break;
      case "swarm.start": {
        if (p.agent !== undefined) {
          delete p.create;
          break;
        }
        // As agents.create, by what the start screen chooses and nothing else.
        const c = p.create && typeof p.create === "object" ? p.create : {};
        p.create = { provider: c.provider, cwd: this.#folder(c.cwd), model: c.model, mode: c.mode, effort: c.effort, fast: c.fast, worktree: c.worktree, images: c.images, files: c.files };
        break;
      }
      case "sessions.import":
        p.cwd = this.#folder(p.cwd);
        break;
      case "sessions.resume":
        // The folder is optional: found from the session's transcript there.
        if (p.cwd) p.cwd = this.#folder(p.cwd);
        break;
      case "projects.promote":
        p.path = this.#folder(p.path);
        break;
      case "worktrees.branches":
      case "worktrees.pullRequest":
        p.cwd = this.#folder(p.cwd);
        break;
      case "cli.dispatch":
        // The bot never picks a mode, effort or fast tier, here as on the Mac; nor who dispatched.
        delete p.mode;
        delete p.effort;
        delete p.fast;
        delete p.caller;
        // No project: a new folder here, named by this machine's core.
        if (p.scratch === true) delete p.repo;
        else p.repo = this.#folder(p.repo);
        break;
    }
  }

  /** A folder a remote caller names: any folder on this machine this account may enter (a mounted
   * disk, /data, /workspace): the agents run as this user, so its permissions are the limit. */
  #folder(path: unknown): string {
    const p = expandHome(String(path ?? ""));
    if (!p.startsWith("/")) throw fail("A folder on this machine must be an absolute path or start with ~/.", "forbidden");
    const r = realOr(p);
    if (!r) throw fail(`Folder not found: ${p}`, "not_found");
    try {
      if (!statSync(r).isDirectory()) throw fail(`${p} isn't a folder.`, "not_found");
      accessSync(r, fsConstants.R_OK | fsConstants.X_OK);
    } catch (e: any) {
      if (e?.kind) throw e;
      throw fail(`This machine's account can't open ${p}.`, "forbidden");
    }
    return p;
  }

  #hello(s: Session): HelloReply {
    const r: HelloReply = {
      proto: PROTO,
      minProto: MIN_PROTO,
      core: CORE_VERSION_TEXT,
      os: platform(),
      arch: arch(),
      host: hostname(),
      home: homedir(),
      hc: this.#mgr.hc?.version,
      hcConnected: !!this.#mgr.connected,
      ...(this.#mgr.hcProblem ? { hcProblem: this.#mgr.hcProblem.error } : {}),
      caps: { reveal: false, openIn: false, pickers: false, clipboard: false },
      swarms: this.swarms,
      ...(this.leaders ? { leaders: true } : {}),
      web: true,
      swarmModels: true,
      swarmLimit: workerLimit((this.#mgr as Partial<AgentManager>).state?.state.prefs),
      device: s.device,
      ...this.#about(),
    };
    // Only once, right after enrollment: the hub keeps it and uses it to reach the relay.
    if (s.relayToken) {
      r.relayToken = s.relayToken;
      s.relayToken = undefined;
    }
    return r;
  }

  // ---- chats ----------------------------------------------------------------

  #hold(s: Session, id: string, sub: boolean): void {
    let set = this.#open.get(id);
    if (!set) this.#open.set(id, (set = new Set()));
    set.add(s);
    (sub ? s.subs : s.chats).add(id);
  }

  /** The rows a session was given (its whole window, or a reset). Opened `again` it keeps what it
   * had: a Mac's app and its phones share one session, each with its own window of the chat. */
  #has(s: Session, id: string, r: any, again: boolean): void {
    const got = ids(r?.items);
    const k = again ? (s.known.get(id) ?? new Set<string>()) : new Set<string>();
    for (const x of got) k.add(x);
    s.known.set(id, k);
    s.end.set(id, (Number(r?.more) || 0) + got.length);
    this.#see(id, got);
  }

  /** The session lets go of a chat; the manager closes it when nobody holds it. */
  #release(s: Session, id: string, sub: boolean): void {
    s.known.delete(id);
    s.end.delete(id);
    const set = this.#open.get(id);
    if (!set) return;
    set.delete(s);
    if (set.size) return;
    this.#open.delete(id);
    this.#seen.delete(id);
    try {
      if (sub) this.#mgr.closeSubagent(id);
      else this.#mgr.closeChat(id);
    } catch {}
  }

  #see(id: string, got: string[]): void {
    let seen = this.#seen.get(id);
    if (!seen) this.#seen.set(id, (seen = new Set()));
    for (const x of got) seen.add(x);
  }

  // ---- events ---------------------------------------------------------------

  #event(ev: string, d: any): void {
    if (ev === "chat.items") return this.#items(d);
    if (ev === "chat.reset") return this.#reset(d);
    if (ev === "term.data" || ev === "term.closed") {
      const stream = String(d?.stream);
      const o = this.#owner.get(stream);
      if (!o) {
        // An attach in flight: its history comes before its answer, and so may its end (uncapped).
        if (this.#attaching && (ev !== "term.data" || this.#unownedBytes < UNOWNED_MAX)) {
          const list = this.#unowned.get(stream) ?? [];
          list.push({ ev, d });
          this.#unowned.set(stream, list);
          this.#unownedBytes += String(d?.data ?? "").length;
        }
        return;
      }
      if (ev === "term.closed") {
        this.#owner.delete(stream);
        this.#streamAgent.delete(stream);
        o.streams.delete(stream);
      }
      return o.tunnel.emit(ev, d);
    }
    for (const s of this.sessions.values()) {
      const x = this.#shape(ev, d, s.device);
      if (x !== undefined) s.tunnel.emit(ev, x);
    }
  }

  /** Rows a session knows, and those after where its chat ended; an old row outside its window
   * waits for its page. */
  #items(d: any): void {
    const id = String(d?.id);
    const holders = this.#open.get(id);
    const items: any[] = Array.isArray(d?.items) ? d.items : [];
    if (!holders?.size || !items.length) return;
    const seen = this.#seen.get(id) ?? new Set<string>();
    for (const s of holders) {
      let k = s.known.get(id);
      if (!k) s.known.set(id, (k = new Set()));
      const out = rowsFor(d, k, s.end.get(id) ?? 0, seen);
      s.end.set(id, out.end);
      if (out.items.length) s.tunnel.emit("chat.items", { ...d, items: out.items, ...(out.at ? { at: out.at } : {}) });
    }
    this.#see(id, ids(items));
  }

  #reset(d: any): void {
    const id = String(d?.id);
    const holders = this.#open.get(id);
    if (!holders?.size) return;
    for (const s of holders) {
      this.#has(s, id, d, false);
      s.tunnel.emit("chat.reset", d);
    }
  }

  /** The hub fell a megabyte behind on a stream: its screen instead of what it missed. */
  #overflow(s: Session, stream: string): void {
    const agent = this.#streamAgent.get(stream);
    const done = (snap: string) => {
      if (this.#owner.get(stream) === s) s.tunnel.resetStream(stream, snap);
    };
    if (!agent) return done("");
    this.#mgr.readScreen(agent).then(done, () => done(""));
  }
}

/** One `ade` request on a machine: `ade swarm …` from a member's terminal, and what a project's leader asks (leaders.ts). */
export async function swarmLine(mgr: Mgr, line: string, reply: (msg: unknown) => void, leader?: (m: string, p: Record<string, unknown>) => Promise<unknown>): Promise<void> {
  if (!line.trim()) return;
  let id: unknown;
  try {
    const msg = JSON.parse(line);
    id = msg?.id;
    if (msg?.m !== "cli.swarm" && leader) {
      const p = msg?.p && typeof msg.p === "object" && !Array.isArray(msg.p) ? msg.p : {};
      return void reply({ id, r: (await leader(String(msg?.m), { ...p, caller: typeof msg.from === "string" ? msg.from : p.caller })) ?? null });
    }
    if (msg?.m !== "cli.swarm") throw fail("On this machine `ade` only runs `ade swarm …`. Shepherd runs on the user's Mac.", "unknown_method");
    const p = msg.p && typeof msg.p === "object" && !Array.isArray(msg.p) ? msg.p : {};
    const r = await mgr.swarmCommand!(p);
    reply({ id, r: r ?? null });
  } catch (e: any) {
    reply({ id, e: { message: String(e?.message ?? e), kind: e?.kind ?? "error" } });
  }
}

// ---- the daemon process ---------------------------------------------------

export interface DaemonOptions {
  home: string;
  log: (s: string) => void;
  now?: () => number;
  /** Tests: a stub manager (not started) instead of a real one. */
  mgr?: Mgr & { start?: () => Promise<void> };
  timing?: Partial<RelayLinkTiming> & { pollMs?: number; statusMs?: number; tickMs?: number; handshakeTimeoutMs?: number; resumeMs?: number; cleanupFirstMs?: number; cleanupMs?: number; snoozeMs?: number };
  tunnel?: Partial<TunnelOptions>;
  skipHealth?: boolean;
}

export async function startDaemon(o: DaemonOptions): Promise<{ stop(): Promise<void>; daemon: Daemon; link: RelayServerLink }> {
  const now = o.now ?? Date.now;
  const dir = remoteDir(o.home);
  const cfg = readDaemonConfig(dir);
  const unlock = takeDaemonLock(join(dir, "daemon.lock"), now());
  const t = o.timing ?? {};
  try {
    // A systemd unit may start us without $SHELL; agents.ts and friends read it.
    if (!process.env.SHELL) process.env.SHELL = defaultShell();
    if (!o.mgr && process.env.ADE_HOME !== o.home) process.env.ADE_HOME = o.home;
    let mgr = o.mgr;
    if (!mgr) {
      const { AgentManager } = await import("../agents.ts");
      mgr = new AgentManager();
    }
    if (!o.mgr) mgr.on("log", (s: string) => o.log(s));
    // What a swarm's members talk through, before any agent runs: `ade` here takes `ade swarm …`
    // from their terminals and nothing else (Shepherd, and what it may do, is on the Mac).
    let closeSwarms = () => {};
    let leader: ((m: string, p: Record<string, unknown>) => Promise<unknown>) | undefined;
    let running: Daemon | undefined;
    const team = mgr;
    let swarms = false;
    if (team.swarms && team.swarmCommand) {
      try {
        if (await cliSocketLive()) o.log("swarms: another Shepherd core answers `ade` on this account; no swarms here");
        else {
          const cli = await openCliSocket((line, reply) => void swarmLine(team, line, reply, leader), o.log);
          const mail = new SwarmMail({ dir: mailDir(), open: () => !!team.swarmMailOpen?.(), answer: (p) => team.swarmMail!(p), log: o.log });
          mail.start();
          // Shepherd started on this account later takes the socket: the swarms, their file and the
          // mailbox are its own from then on.
          team.swarms.mine = () => {
            if (cli.mine()) return true;
            mail.stop(false);
            if (running) running.swarms = false;
            o.log("swarms: another Shepherd core has taken over `ade` on this account; it runs them now");
            // A Mac connected now was told this machine runs swarms: it comes back and asks again.
            // (In a moment: what it asks now is answered first.)
            setTimeout(() => running?.endAll(CLOSE.WAKE, "wake"), 250).unref();
            return false;
          };
          closeSwarms = () => {
            if (!cli.mine()) return mail.stop(false);
            try {
              team.swarms?.flush();
            } finally {
              mail.stop();
              cli.close();
            }
          };
          swarms = true;
          // The leaders of the projects here: only with `ade` theirs to call.
          if (!o.mgr) {
            const own = mgr as AgentManager;
            const call = leaderCalls(own, CORE_VERSION_TEXT);
            own.leads = true;
            own.hubCall = call;
            // (The Macs dial, not this machine: what a leader says to their threads waits for one.)
            own.far = { threads: () => [], send: async (to, m) => (own.postMail({ ...m, to }), running?.sessions.size ? {} : { later: true as const }) };
            leader = (m, p) => leaderAnswer(own, call, m, p);
          }
        }
      } catch (e) {
        o.log(`swarms: ${(e as Error).message}`);
      }
      // Another core's to run (or none's): this one neither acts on them nor writes their file.
      team.swarms.off = !swarms;
    }
    await mgr.start?.();
    // "Continue at" resumes and worktree cleanup, as on the Mac; routines and the dream stay there.
    mgr.startUpkeep?.({ resumeMs: t.resumeMs, cleanupFirstMs: t.cleanupFirstMs, cleanupMs: t.cleanupMs, snoozeMs: t.snoozeMs });
    const daemon = new Daemon({ mgr, log: o.log, now, tunnel: o.tunnel });
    daemon.swarms = swarms && !team.swarms?.off;
    if (leader) {
      daemon.leaders = leaderHandlers(mgr as AgentManager);
      (mgr as AgentManager).startLeading();
    }
    running = daemon;
    const local = keypairOf(cfg);
    const route = routeOf(cfg);
    const tokens = new Map<string, string>(); // device → relayToken, until its hello
    let failures = 0;
    let handshakes = 0;

    // ---- status.json ----
    const statusPath = join(dir, "status.json");
    const lastSeen: Record<string, number> = { ...readJson<{ lastSeen?: Record<string, number> }>(statusPath, {}).lastSeen };
    let relay: RelayState = "connecting";
    let relayError: string | undefined;
    let since = now();
    const writeStatus = () => {
      for (const s of daemon.sessions.values()) lastSeen[s.device] = now();
      try {
        writeJson0600(statusPath, {
          pid: process.pid,
          version: CORE_VERSION_TEXT,
          relay,
          since,
          sessions: [...daemon.sessions.values()].map((s) => ({ device: s.device, sinceMs: s.sinceMs })),
          lastSeen,
          ...(relayError ? { error: relayError } : {}),
        });
      } catch (e) {
        o.log(`status: ${(e as Error).message}`);
      }
    };
    daemon.onChange = writeStatus;
    daemon.onSeen = (device, ms) => {
      lastSeen[device] = ms;
    };

    // ---- admission: who the relay lets onto this route ----
    let live = new Map(readDevices(dir).filter((d) => !d.revokedMs).map((d) => [d.id, d.relayTokenHash]));
    const refresh = () => {
      const devices = readDevices(dir);
      const revoke: string[] = [];
      const nowLive = new Map(devices.filter((d) => !d.revokedMs).map((d) => [d.id, d.relayTokenHash]));
      for (const d of devices) {
        if (!d.revokedMs) continue;
        if (live.has(d.id)) revoke.push(d.relayTokenHash);
        if ([...daemon.sessions.values()].some((s) => s.device === d.id)) {
          o.log(`remote ${d.id} revoked`);
          daemon.closeDevice(d.id, CLOSE.REVOKED, "revoked");
        }
      }
      live = nowLive;
      link.setAdmission([...nowLive.values(), ...openPairings(dir, now())], revoke);
    };

    // Saved before the hub hears {revoked:true}; the relay is told, and the session closed, after.
    daemon.revokeSelf = (device) => {
      revokeDevice(dir, device, now());
      setImmediate(refresh);
    };

    const authorize = async (rs: Uint8Array, auth: ClientAuth): Promise<string | null> => {
      const known = deviceByKey(dir, rs);
      if (known) return known.id;
      if (auth.pair) {
        const by = redeem(dir, auth.pair, now());
        if (by) {
          const relayToken = b64url(randomBytes(32));
          const d = enrollDevice(dir, { pub: rs, name: auth.name ?? "", pairedBy: by, relayToken, now: now() });
          tokens.set(d.id, relayToken);
          o.log(`remote ${d.id} paired`);
          refresh();
          return d.id;
        }
      }
      failures++;
      return null;
    };

    const onDataSocket = (_cid: string, ws: WebSocket) => {
      if (handshakes >= MAX_HANDSHAKES) {
        ws.close(1013, "Busy");
        return;
      }
      handshakes++;
      respond(wsSocket(ws), { route, local, authorize, timeoutMs: t.handshakeTimeoutMs }).then(
        ({ channel, device }) => {
          handshakes--;
          const token = tokens.get(device);
          tokens.delete(device);
          daemon.addSession(channel, device, token);
        },
        (e) => {
          handshakes--;
          if (e?.kind !== "unauthorized") failures++;
        },
      );
    };

    const link = new RelayServerLink({
      endpoint: cfg.relay.endpoint,
      useTls: cfg.relay.useTls,
      serverId: route,
      routeSecret: cfg.routeSecret,
      operatorToken: cfg.operatorToken,
      onDataSocket,
      onState: (s, err) => {
        relay = s;
        relayError = err;
        since = now();
        writeStatus();
      },
      log: o.log,
      now,
      timing: t,
      skipHealth: o.skipHealth,
    });

    // ---- watching devices.json and pairing/ (no IPC with the CLI) ----
    const watchers: FSWatcher[] = [];
    let soon: NodeJS.Timeout | null = null;
    const changed = () => {
      if (soon) return;
      soon = setTimeout(() => {
        soon = null;
        refresh();
      }, 50);
    };
    // Made before the watch: a watch on a missing folder throws, and new links would then only
    // reach the relay on the poll, seconds after `serve pair` printed them.
    try {
      ensurePairingDir(dir);
    } catch (e) {
      o.log(`remote: can't make ${join(dir, "pairing")}: ${(e as Error).message}`);
    }
    for (const w of [dir, join(dir, "pairing")]) {
      try {
        const fw = watch(w, (_e, name) => {
          if (!name || name.startsWith("devices.json") || name === "pairing" || w.endsWith("pairing")) changed();
        });
        fw.on("error", () => {});
        watchers.push(fw);
      } catch {}
    }
    const poll = setInterval(refresh, t.pollMs ?? 5_000);
    const status = setInterval(writeStatus, t.statusMs ?? 10_000);
    const failureLog = setInterval(() => {
      if (failures) o.log(`remote: ${failures} failed handshake${failures === 1 ? "" : "s"} in the last minute`);
      failures = 0;
    }, 60_000);
    // A jump in the clock means this machine slept: every socket is dead, start over at once.
    let lastTick = now();
    const tickMs = t.tickMs ?? 5_000;
    const ticker = setInterval(() => {
      const n = now();
      if (n - lastTick > tickMs * 3) {
        o.log("remote: woke from sleep, reconnecting");
        daemon.endAll(CLOSE.WAKE, "wake");
        link.wake();
      }
      lastTick = n;
    }, tickMs);

    writeStatus();
    link.start();
    refresh();

    let stopped = false;
    return {
      daemon,
      link,
      async stop() {
        if (stopped) return;
        stopped = true;
        for (const x of [poll, status, failureLog, ticker]) clearInterval(x);
        mgr.stopUpkeep?.();
        if (soon) clearTimeout(soon);
        for (const w of watchers) w.close();
        daemon.stop(1001, "Going away");
        await link.stop();
        relay = "connecting";
        writeStatus();
        // (A disk that is full must not keep it from stopping.)
        for (const f of [closeSwarms, () => (mgr as Partial<AgentManager>).state?.flush()])
          try {
            f();
          } catch (e) {
            o.log(`stopping: ${(e as Error).message}`);
          }
        unlock();
      },
    };
  } catch (e) {
    unlock();
    throw e;
  }
}
