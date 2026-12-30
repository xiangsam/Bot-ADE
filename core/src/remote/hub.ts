// The Mac core as hub (FINAL §7): this Mac's agents plus every paired machine's, behind the one
// stdio protocol the app already speaks. The app never opens a socket; it only sees a `machine`
// on agents and worktrees, namespaced ids ("buildbox:1a2b…"), and the machines.* methods.
//
//   request → METHODS row (deny by default) → target (an id's slug, else `machine`, else local)
//           → local handler | the machine's tunnel (ids stripped, reply rebuilt) | fan-out | hub
//
// A machine is not trusted: what it sends is data (C1). Its image paths become files in our own
// cache (an image's extension, from a fixed list), its URLs keep only http(s), and nothing it
// names reaches Finder or Open In.
//
// Only the machine says this Mac is cut off: a revocation close of a tunnel (4003, 4009, 1008
// "Revoked") or its refusal in the handshake. The relay's 401 alone is not that (it answers 401
// while a route is still starting): only 401s that keep coming over minutes make a machine revoked.
import { lookup } from "node:dns";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { extname, join } from "node:path";
import type { AgentManager } from "../agents.ts";
import type { CallCtx, Handler } from "../handlers.ts";
import { b64url, fingerprint, fromB64url, generateKeypair } from "./channel.ts";
import { CORE_VERSION } from "./daemon.ts";
import { EVENTS, loopback, METHODS, ns, remoteAgent, remoteItem, split, SLUG_RE, type MethodSpec, type Rewrite } from "./ids.ts";
import { cleanName, decodeLink } from "./pairing.ts";
import { connectMachine, type ConnectOptions, type MachineTarget } from "./relay-client-link.ts";
import { backoffMs } from "./relay-server-link.ts";
import { readJson, readJsonToWrite, remoteDir, writeJson0600 } from "./store.ts";
import { FileDoor, throughDoor } from "../door.ts";
import { answers, isService } from "../ports.ts";
import { FILE_PAGE_MAX, SHOW_MAX } from "../projectfiles.ts";
import { projectKey, workerProfiles } from "../bot.ts";
import { cleanMail, type Far } from "../mail.ts";
import { harnessNames, isHarness } from "../providers.ts";
import { Forwards } from "./forward.ts";
import { checkHello, MIN_PROTO, PROTO, RemoteError, type HelloReply, type Tunnel, type TunnelOptions } from "./tunnel.ts";

export type MachineState = "local" | "connecting" | "online" | "offline" | "revoked" | "incompatible" | "removing";
export interface MachineCaps { reveal: boolean; openIn: boolean; pickers: boolean; clipboard: boolean }
/** As the app's lib/core.ts declares it. */
export interface Machine {
  slug: string;
  name: string;
  state: MachineState;
  error?: string;
  since?: number;
  lastSeenMs?: number;
  rttMs?: number;
  os?: string;
  arch?: string;
  core?: string;
  hc?: string;
  hcConnected?: boolean;
  /** Its herdr-core is missing or too old (what to do there). */
  hcProblem?: string;
  /** Its core runs swarms (false: it is new enough, but can't now). */
  swarms?: boolean;
  /** The leaders of its projects run there. */
  leaders?: true;
  /** Its core lets the browser pane reach its ports (a core before v0.18.111 can't). */
  web?: boolean;
  /** Its core lets a swarm's workers run on models the user allows (one before v0.18.113 can't). */
  swarmModels?: boolean;
  /** The most workers a swarm has there, when it connected (a core before v0.18.118 doesn't say, and has 12). */
  swarmLimit?: number;
  fingerprint?: string;
  /** Another Mac, not a machine that runs `ade-core serve`. */
  mac?: true;
  deviceFingerprint?: string;
  device?: string;
  relay?: { endpoint: string; useTls: boolean };
  caps: MachineCaps;
}

/** A machine removed while this Mac couldn't reach it: its key for this Mac is still there until
 * `command` runs on it. Kept in ~/.ade/remote/pending-revokes.json until dismissed. */
export interface PendingRevoke {
  slug: string;
  name: string;
  device: string;
  /** What to run there; on another Mac (`mac`), where to look. */
  command: string;
  mac?: true;
  atMs: number;
}

/** One entry of ~/.ade/remote/machines.json (0600), written only by the hub. */
export interface MachineRecord {
  slug: string;
  name: string;
  sid: string;
  dk: string;
  relay: { endpoint: string; useTls: boolean };
  device: { id: string; pub: string; sec: string };
  relayToken: string;
  addedMs: number;
  lastSeenMs?: number;
  removing?: boolean;
  /** Another Mac, paired from its Settings ▸ Machines. */
  mac?: true;
  /** The machine cut this Mac off: not dialed again until Reconnect, or a new pairing. */
  revoked?: boolean;
  botWorkers?: string[];
}

export interface HubTiming {
  tickMs: number; // the clock-jump check (and rtt updates)
  baseBackoffMs: number;
  maxBackoffMs: number;
  resetAfterMs: number;
  fanoutMs: number; // each machine's share of a fan-out
  quickMs: number; // the same for a list someone is waiting on (QUICK): a stalled machine's cache sooner
  callMs: number; // hello, revokeSelf
  imageMs: number; // one image fetch, all its pages
  staggerMs: number; // between machines dialed at once (start, wake, a relay restart)
  unauthMs: number[]; // the waits after the relay's 1st, 2nd… 401 in a row
  revokeAfterMs: number; // 401s for this long (and more of them than unauthMs) mean revoked
  routeGoneMs: number; // the route missing this long: say its keys may have changed
  removeMs: number; // a Remove that can't reach the machine: forgotten here after this
  pairRetryMs: number[]; // a pairing link the relay doesn't admit yet: tried again after these
  forwardMs: number; // a forwarded call's answer, most methods
  slowForwardMs: number; // the same for those that do real work there (SLOW)
  stallMs: number; // a call outstanding this long: the link is pinged at once
  probeMs: number; // and is dead without a pong in this long
  random: () => number;
}
const DEFAULT_TIMING: HubTiming = {
  tickMs: 5_000,
  baseBackoffMs: 1_000,
  maxBackoffMs: 30_000,
  resetAfterMs: 60_000,
  fanoutMs: 10_000,
  quickMs: 3_000,
  callMs: 15_000,
  imageMs: 20_000,
  staggerMs: 250,
  unauthMs: [10_000, 120_000],
  revokeAfterMs: 120_000,
  routeGoneMs: 300_000,
  removeMs: 30_000,
  // One more try: each 401 counts against this Mac's auth-failure budget at the relay (5 in 10 min).
  pairRetryMs: [4_000],
  forwardMs: 30_000,
  slowForwardMs: 120_000,
  stallMs: 5_000,
  probeMs: 5_000,
  random: Math.random,
};

type HubMgr = Pick<AgentManager, "list" | "followRemote"> & Partial<Pick<AgentManager, "recordRemoteWorker" | "isManaged" | "isReleased" | "applyWorkerProfile" | "withProjectRules" | "noteRemoteDay" | "repoAt" | "remoteWorker" | "botHeard" | "receiveMail" | "threads">>;

export interface HubOptions {
  mgr: HubMgr;
  local: Record<string, Handler>;
  home: string;
  emit: (ev: string, d: unknown) => void;
  log: (s: string) => void;
  now?: () => number;
  connect?: (m: MachineTarget, o?: ConnectOptions) => Promise<Tunnel>;
  timing?: Partial<HubTiming>;
  tunnel?: Partial<TunnelOptions>;
  /** This Mac's own key as a machine of the user's other Macs: a link with it isn't another's. */
  ownKey?: () => string | undefined;
  /** This Mac's name, as machines see it (tests). */
  macName?: string;
}

const NO_CAPS: MachineCaps = { reveal: false, openIn: false, pickers: false, clipboard: false };
const ALL_CAPS: MachineCaps = { reveal: true, openIn: true, pickers: true, clipboard: true };
const BOT_WORKERS_MAX = 500;
const PUT_MAX_B64 = 4 << 20;
/** One agents.putChunk carries at most 1 MiB raw: its base64, rounded up. */
const CHUNK_MAX_B64 = 4 * Math.ceil((1 << 20) / 3);
const OUTPUT_PAGE = 1_000_000;
const OUTPUT_PAGES_MAX = 64;
const IMAGE_EXTS = ["png", "jpg", "jpeg", "gif", "webp", "heic", "heif", "bmp", "tif", "tiff"];
/** Small pages: a keystroke's echo never waits behind megabytes of an image. */
const IMAGE_PAGE = 256 << 10;
const IMAGE_MAX = 10 << 20;
const IMAGES_IN_FLIGHT = 2;
const IMAGE_PAGES_IN_FLIGHT = 4;
/** What a reconnect reopens at once (terminals, chats, sub-agents). */
const REBUILD_IN_FLIGHT = 4;
/** Pictures and PDFs the file viewer shows. */
const SHOWN_EXT = new Set([...IMAGE_EXTS, "pdf", "svg"]);
const CACHE_MAX = 200 << 20;
const UNMAPPED_MAX = 1 << 20;
/** The only extensions a cached image gets: types that are shown, never run (C1). */
const IMAGE_EXT = new Set(IMAGE_EXTS);
/** A fetch the machine refused is not asked for again; one cut off (offline, too slow) is. */
const REFUSED = new Set(["forbidden", "not_found", "too_large", "protocol", "unknown_method", "bad_request"]);
/** F replies kept for when the machine is offline (query-less only: a search's cache is no answer). */
const CACHED = new Set(["agents.list", "worktrees.list", "archive.list", "bot.overview"]);
/** F lists someone is waiting on (Archived Sessions, search): a stalled machine is given less time. */
const QUICK = new Set(["archive.list", "archived.search", "agents.search", "worktrees.list"]);
/** Forwarded calls that do real work on the machine (git, a CLI starting, uploads): given longer. */
const SLOW = new Set([
  // (A message waits its turn at the terminal, up to 45 s: failed sooner, a Retry sends it twice.)
  "agents.send", "agents.sendQueued", "cli.message",
  "swarm.start", "swarm.pause", "swarm.resume", "swarm.end", "swarm.remove",
  "agents.create", "agents.put", "agents.putChunk", "files.stageChunk", "agents.fork", "agents.resume", "archive.restore", "sessions.import", "sessions.resume", "scripts.run", "cli.dispatch",
  "worktrees.cleanup", "worktrees.merge", "worktrees.setup", "worktrees.remove", "worktrees.pullRequest", "worktrees.diff", "changes.diff", "arch.get", "arch.request", "arch.folder", "arch.ask",
  "git.commit", "git.push", "git.pr", "git.createPr", "git.discard", "turns.restore", "term.attach", "chat.output",
]);
/** Forwarded calls that answer with an agent: it joins the machine's cached list at once (its
 * `agents` event may come after the reply, and agents.list answers from that list). */
const REMOTE_AGENT = new Set(["agents.create", "agents.resume", "agents.fork", "archive.restore", "sessions.import", "sessions.resume", "scripts.run"]);
/** Agent-shaped replies of local calls, which gain machine:"local". */
const LOCAL_AGENT = new Set(["threads.create", "agents.create", "agents.resume", "agents.fork", "archive.restore", "sessions.import", "sessions.resume", "scripts.run"]);

const err = (message: string, kind: string) => new RemoteError(kind, message);
const fail = (e: unknown): never => {
  throw e;
};
const str = (x: unknown): x is string => typeof x === "string";
const obj = (x: unknown): any => (x && typeof x === "object" && !Array.isArray(x) ? x : null);

interface StreamMap { daemon: string | null; agent: string; cols: number; rows: number }

class Link {
  /** Pages of files the viewer asked for: how many are on their way, and those that wait. */
  pages: { busy: number; waiting: { me: { turn: number }; start: () => void }[] } = { busy: 0, waiting: [] };
  rec: MachineRecord;
  state: MachineState;
  error?: string;
  since: number;
  rttMs?: number;
  info?: HelloReply;
  hcConnected?: boolean;
  hcProblem?: string;
  tunnel: Tunnel | null = null;
  connecting = false;
  gen = 0;
  attempt = 0;
  connectedAt = 0;
  retry: NodeJS.Timeout | null = null;
  /** The relay's 401s in a row: how many, and since when. */
  unauthN = 0;
  unauthSince = 0;
  /** Since when the relay hasn't known the machine's route (0: it has). */
  routeGoneSince = 0;
  /** A Remove's deadline: then the machine is forgotten here, told or not. */
  giveUp: NodeJS.Timeout | null = null;
  /** This machine's agents as last heard (namespaced); null before the first list. */
  agents: any[] | null = null;
  /** Its swarms, the same way. */
  swarms: any[] = [];
  /** Its projects' leaders: the instructions of their projects, and which decisions are read. */
  rules: Record<string, any> = {};
  decisions: Record<string, number> = {};
  /** Its leaders' messages are being taken; "again": more came meanwhile. */
  mailing?: "on" | "again";
  cache = new Map<string, any[]>();
  /** What the app holds open: chats (namespaced id) and sub-agent chats (namespaced key). */
  chats = new Set<string>();
  subs = new Map<string, { id: string; ref: string }>();
  /** App stream → the daemon's, and back. */
  streams = new Map<string, StreamMap>();
  byDaemon = new Map<string, string>();
  /** Workers told they may rest, and the turn (see #rest). */
  rested = new Map<string, number>();
  /** Daemon streams whose output waits until the app has the attach's answer. */
  holding = new Map<string, any[]>();
  attaching = 0;
  unmapped = new Map<string, any[]>();
  unmappedBytes = 0;
  fetching = 0;
  dropped = new Set<string>();
  /** Its ports, reached from here (the browser pane). */
  forwards = new Forwards(() => (this.state === "online" ? this.tunnel : null));
  /** A liveness ping in flight after a call stalled. */
  probing = false;
  /** A background agents.list in flight (the app was answered from `agents`). */
  listing = false;
  constructor(rec: MachineRecord, now: number) {
    this.rec = rec;
    this.state = rec.removing ? "removing" : rec.revoked ? "revoked" : "connecting";
    this.since = now;
  }
}

/** Whether this Mac finds names under localhost (macOS does by itself; an old one may not). */
let localNames: Promise<boolean> | null = null;
const namesLocal = () => (localNames ??= new Promise((done) => lookup("p0.localhost", { all: true }, (e, l) => done(!e && l.length > 0 && l.every((x) => loopback(x.address))))));

export class Hub {
  #o: HubOptions;
  #t: HubTiming;
  #now: () => number;
  #connect: (m: MachineTarget, o?: ConnectOptions) => Promise<Tunnel>;
  #links = new Map<string, Link>();
  #path: string;
  #cacheRoot: string;
  /** The file viewer's copies, apart: a few large files don't push the chats' images out. */
  #shownRoot: string;
  #door = new FileDoor();
  #macName: string;
  #streamN = 0;
  #stopped = false;
  #ticker: NodeJS.Timeout;
  #lastTick: number;
  #machinesSent = 0;
  #machinesSoon: NodeJS.Timeout | null = null;
  /** Image fetches: cache file → who waits for it (chat id + item, the latest copy). */
  #fetches = new Map<string, { link: Link; remote: string; waiters: Map<string, { chat: string; item: any }> }>();
  #fetchQueue: string[] = [];
  #failed = new Set<string>();
  /** Slugs taken by pairings still in flight. */
  #reserved = new Set<string>();
  /** When the next of several dials at once may go (they're spread out, M7). */
  #nextSlot = 0;
  /** Machines removed while unreachable: what to run there to drop this Mac's key. */
  #revokes: PendingRevoke[];
  #revokesPath: string;

  #keepFile = false;

  constructor(o: HubOptions) {
    this.#o = o;
    this.#t = { ...DEFAULT_TIMING, ...o.timing };
    this.#now = o.now ?? Date.now;
    this.#connect = o.connect ?? connectMachine;
    const dir = remoteDir(o.home);
    this.#path = join(dir, "machines.json");
    this.#cacheRoot = join(dir, "cache");
    this.#shownRoot = join(dir, "shown");
    this.#revokesPath = join(dir, "pending-revokes.json");
    const pend = readJson<unknown>(this.#revokesPath, []);
    this.#revokes = (Array.isArray(pend) ? pend : []).filter((r): r is PendingRevoke => !!r && str(r.name) && str(r.device) && str(r.command));
    this.#macName = cleanName(o.macName ?? hostname().replace(/\.local$/, "")) || "Mac";
    let recs: unknown = [];
    try {
      recs = readJsonToWrite<unknown>(this.#path, []);
    } catch (e: any) {
      // There, but unreadable: left alone, never written over with an empty list.
      this.#keepFile = true;
      o.log(`machines.json: ${e?.message ?? e}`);
    }
    for (const r of Array.isArray(recs) ? recs : []) {
      if (validRecord(r) && !this.#links.has(r.slug)) this.#links.set(r.slug, new Link(r, this.#now()));
    }
    for (const l of this.#links.values()) {
      if (l.rec.revoked) l.error = `${l.rec.name} revoked this Mac's access.`;
      if (l.rec.removing) this.#deadline(l);
    }
    this.#lastTick = this.#now();
    this.#ticker = setInterval(() => this.#tick(), this.#t.tickMs);
    this.#ticker.unref?.();
    // After the caller has wired its events.
    setImmediate(() => {
      for (const l of this.#links.values()) if (l.state !== "revoked") this.#soon(l);
    });
  }

  // ---- the app's and the bot's requests ------------------------------------------

  /** One request from the app (via "app") or the ade socket (via "cli", already allowlisted). */
  async request(m: string, p: any, via: "app" | "cli"): Promise<unknown> {
    const spec = Object.hasOwn(METHODS, m) ? METHODS[m] : undefined;
    p = obj(p) ? { ...p } : {};
    // The bot's limits are the method set: checked again here, before any routing.
    if (!spec || spec.route === "control" || (via === "cli" && !spec.cli)) throw err(`unknown method ${m}`, "unknown_method");
    if (spec.route === "H") return this.#hubMethod(m, p);
    if (via === "app") {
      const led = this.#led(m, p);
      if (led) return led;
    }
    if (spec.route === "F") return this.#fanout(m, p, via, spec);
    if (spec.prefix && str(p.id) && !split(p.id)) this.#resolvePrefix(p);
    // The bot's dispatch, on any machine: the user's worker profile says what runs it.
    if (m === "cli.dispatch" && via === "cli" && this.#o.mgr.applyWorkerProfile) p = this.#o.mgr.applyWorkerProfile(p);
    // And what the user wrote for every worker in that project goes with the task (in it, so a machine
    // with an older core has it too).
    const link = this.#target(spec, p);
    if (m === "cli.dispatch" && via === "cli" && this.#o.mgr.withProjectRules) p = this.#o.mgr.withProjectRules(p, link ? this.#trees(link) : undefined);
    if (!link) return this.#local(m, p, via);
    if (spec.route === "L" || spec.route === "X") throw err("That works only for agents on this Mac.", "remote_unsupported");
    return this.#forward(link, m, p, spec, via);
  }

  // ---- projects' leaders on the machines (leaders.ts) ---------------------------------------------
  // What is named by a project or a decision has its machine in front, as an id does: `buildbox:app`.

  /** A call of the app's that is about a leader on a machine; undefined: it is this Mac's. */
  #led(m: string, p: any): Promise<unknown> | undefined {
    const at = (x: unknown) => {
      const s = str(x) ? split(x) : null;
      const link = s ? this.#links.get(s.slug) : undefined;
      return link && s ? { link, id: s.id } : undefined;
    };
    const ask = async (link: Link, name: string, q: any) => {
      if (link.state !== "online" || !link.tunnel) throw this.#offline(link);
      if (!link.info?.leaders) throw err(`Shepherd on ${link.rec.name} is too old for a project's leader: update it there.`, "remote_unsupported");
      return this.#call(link, link.tunnel, `leader.${name}`, q);
    };
    const ruled = async (x: { link: Link; id: string }, name: string) => {
      x.link.rules = obj(await ask(x.link, name, { ...p, project: x.id })) ?? {};
      return this.#allRules(((await this.#local("projects.rules", {}, "app")) as any) ?? {});
    };
    // (Named by what it is about, never by a machine beside it: that is refused as ever.)
    if (m !== "threads.create" && str(p.machine) && p.machine !== "local") return undefined;
    switch (m) {
      case "projects.setRules":
      case "projects.answerRule": {
        const x = at(p.project);
        return x && ruled(x, m === "projects.setRules" ? "setRules" : "answerRule");
      }
      case "projects.notes": {
        const x = at(p.project);
        return x && ask(x.link, "notes", { project: x.id }).then((r: any) => ({ text: str(r?.text) ? r.text : "", project: p.project }));
      }
      case "dream.run": {
        const x = at(p.project);
        return x && ask(x.link, "dream", { project: x.id });
      }
      case "dream.get":
        return this.#local(m, p, "app").then((r) => this.#allDreams(r as any));
      case "dream.set": {
        const x = at(p.project);
        if (!x) return this.#local(m, p, "app").then((r) => this.#allDreams(r as any));
        return ask(x.link, "setDream", { project: x.id, enabled: p.enabled }).then(() => this.#local("dream.get", {}, "app")).then((r) => this.#allDreams(r as any));
      }
      // (The phones list the threads by this.)
      case "threads.list":
        return this.#local(m, p, "app").then((r) => [...(Array.isArray(r) ? r : []), ...[...this.#links.values()].flatMap((l) => this.#slice(l).filter((a) => a?.role === "bot").map((a) => ({ id: a.id, title: a.title, kind: "project", project: a.thread.project, state: a.state, unread: !!a.unread, activity: new Date(Number(a.activityMs) || 0).toISOString(), ...(str(a.lastText) ? { lastReply: a.lastText.slice(0, 300) } : {}) })))]);
      case "projects.rules":
        return this.#local(m, p, "app").then((r) => this.#allRules(r as any));
      case "inbox.decisions":
        return this.#local(m, p, "app").then((r) => this.#allDecisions(r as any));
      case "inbox.markDecision": {
        const x = at(p.key);
        if (!x) return this.#local(m, p, "app").then((r) => this.#allDecisions(r as any));
        return ask(x.link, "markDecision", { key: x.id, read: p.read }).then(async (r) => {
          x.link.decisions = obj(r) ?? {};
          return this.#allDecisions(((await this.#local("inbox.decisions", {}, "app")) as any) ?? {});
        });
      }
      case "threads.create": {
        if (!str(p.machine) || p.machine === "local") return undefined;
        const link = this.#links.get(p.machine);
        if (!link) throw err(`There's no machine “${p.machine}”.`, "unknown_machine");
        const { project, mode, model, effort } = p;
        return ask(link, "create", { project, mode, model, effort }).then((r) => {
          const a = remoteAgent(r, link.rec.slug);
          if (a && link.agents) link.agents = [...link.agents.filter((x) => x?.id !== a.id), a];
          return a;
        });
      }
      case "threads.archive": {
        const x = at(p.id);
        return x && ask(x.link, "archive", { id: x.id });
      }
      case "threads.stopAsk": {
        const link = [...this.#links.values()].find((l) => l.agents?.some((a) => a?.asking?.some((q: any) => q?.id === p.id)));
        return link && ask(link, "stopAsk", { id: p.id });
      }
      case "agents.release":
      case "agents.handOver": {
        // (One that a leader there answers for; any other is this Mac's Shepherd's to follow.)
        const x = at(p.id);
        const a = x?.link.agents?.find((y) => y?.id === p.id);
        if (!x || !a || !x.link.info?.leaders) return undefined;
        const mine = x.link.rec.botWorkers?.includes(p.id) || this.#o.mgr.isManaged?.(p.id);
        // (With no thread of its project on this Mac either, its leader is made there.)
        const key = a.scratch ? undefined : projectKey(a.worktree?.repo ?? a.project ?? "");
        const here = !key || !this.#o.mgr.threads || this.#o.mgr.threads().some((t) => t.project === key);
        const theirs = m === "agents.release" ? !mine && !!(a.managed || a.dispatched) : this.#leaderOf(x.link, a) || !here;
        return theirs ? ask(x.link, m === "agents.release" ? "release" : "handOver", { id: x.id }) : undefined;
      }
    }
    return undefined;
  }
  /** The way from this Mac's threads to the leaders on the machines. */
  farWay(): Far {
    // (A project goes by its key: a machine's own words name nothing here.)
    const leads = () => [...this.#links.values()].flatMap((l) => (l.info?.leaders ? (l.agents ?? []).filter((a) => a?.role === "bot" && projectKey(a.thread?.project) === a.thread?.project).map((a) => ({ l, a })) : []));
    return {
      threads: () => leads().map(({ l, a }) => ({ id: a.id, title: String(a.title ?? "").slice(0, 80), project: a.thread.project, on: l.rec.name, online: l.state === "online", state: String(a.state), unread: !!a.unread, activityMs: Number(a.activityMs) || 0, ...(str(a.lastText) ? { lastText: a.lastText } : {}) })),
      send: async (to, m) => {
        const s = split(to);
        const link = s ? this.#links.get(s.slug) : undefined;
        if (!s || !link) throw err("That thread's machine isn't paired with this Mac any more.", "not_found");
        if (link.state !== "online" || !link.tunnel) throw this.#offline(link);
        return (await this.#call(link, link.tunnel, "leader.mail", { mail: { ...m, to: s.id } })) as { queued?: boolean };
      },
      machines: () => [...this.#links.values()].filter((l) => !l.rec.mac).map((l) => ({ slug: l.rec.slug, name: l.rec.name, online: l.state === "online", leaders: !!l.info?.leaders })),
      call: async (machine, name, q) => {
        const link = this.#links.get(machine);
        if (!link || link.state !== "online" || !link.tunnel) throw link ? this.#offline(link) : err(`There's no machine “${machine}”.`, "unknown_machine");
        return this.#call(link, link.tunnel, `leader.${name}`, q, 60_000);
      },
      forget: (ids) => {
        for (const l of this.#links.values()) if (l.rec.botWorkers?.some((x) => ids.includes(x))) l.rec.botWorkers = l.rec.botWorkers.filter((x) => !ids.includes(x));
        this.#save();
        this.#emitAgents();
      },
      read: async (to, items, full) => {
        const s = split(to);
        const link = s ? this.#links.get(s.slug) : undefined;
        if (!s || !link) throw err("That thread's machine isn't paired with this Mac any more.", "not_found");
        if (link.state !== "online" || !link.tunnel) throw this.#offline(link);
        return this.#call(link, link.tunnel, "leader.read", { id: s.id, items, full });
      },
    };
  }
  /** What the leaders there have to say to threads on this Mac: taken one after another, each gone from there once it
   * got where it goes. */
  async #takeMail(link: Link): Promise<void> {
    const receive = this.#o.mgr.receiveMail?.bind(this.#o.mgr);
    if (!receive || !link.info?.leaders) return;
    if (link.mailing) return void (link.mailing = "again");
    link.mailing = "on";
    let left = false;
    try {
      const t = link.tunnel;
      if (!t || link.state !== "online") return;
      const list = await this.#call(link, t, "leader.mails", {});
      for (const x of Array.isArray(list) ? list : []) {
        const m = cleanMail(x);
        try {
          if (m) await receive(m, link.rec.slug, link.rec.name);
          await this.#call(link, t, "leader.mailed", { ids: [String(x?.id ?? "")] });
        } catch (e: any) {
          left = true;
          this.#o.log(`${link.rec.slug} message ${x?.id}: ${e?.message ?? e}`);
        }
      }
    } catch (e: any) {
      this.#o.log(`${link.rec.slug} messages: ${e?.message ?? e}`);
    } finally {
      const again = link.mailing === "again";
      link.mailing = undefined;
      if (again) void this.#takeMail(link);
      else if (left && !this.#stopped) setTimeout(() => void this.#takeMail(link), 30_000).unref?.();
    }
  }
  /** Whether the project this agent works in has its leader on that machine. */
  #leaderOf(link: Link, a: any): boolean {
    const key = projectKey(a?.worktree?.repo ?? a?.project ?? "");
    return !!key && !!link.agents?.some((t) => t?.role === "bot" && t.thread?.project === key);
  }
  #allRules(local: Record<string, any>): Record<string, any> {
    const out = { ...local };
    for (const l of this.#links.values()) for (const [k, r] of Object.entries(l.rules)) if (obj(r)) out[ns(l.rec.slug, k)] = r;
    return out;
  }
  #allDecisions(local: Record<string, number>): Record<string, number> {
    const out = { ...local };
    for (const l of this.#links.values()) for (const [k, n] of Object.entries(l.decisions)) if (typeof n === "number") out[ns(l.rec.slug, k)] = n;
    return out;
  }
  /** The nightly tidy of every project's notes, wherever its leader is. */
  async #allDreams(local: any): Promise<any> {
    if (!obj(local)) return local;
    const far = await Promise.all(
      [...this.#links.values()].map(async (l) => {
        if (!l.info?.leaders || l.state !== "online" || !l.tunnel) return [];
        const r = await l.tunnel.call<any>("leader.dreams", {}, { timeoutMs: 5_000 }).catch(() => []);
        return (Array.isArray(r) ? r : []).filter((x) => str(x?.project)).map((x) => ({ ...x, project: ns(l.rec.slug, x.project) }));
      }),
    );
    return { ...local, projects: [...(Array.isArray(local.projects) ? local.projects : []), ...far.flat()] };
  }
  /** What the app holds of these is whole each time: this Mac's and every machine's. */
  async #emitLed(what: "rules" | "decisions"): Promise<void> {
    if (what === "rules") this.#o.emit("projectRules", { rules: this.#allRules(((await this.#local("projects.rules", {}, "app").catch(() => ({}))) as any) ?? {}) });
    else this.#o.emit("inbox.decisions", { read: this.#allDecisions(((await this.#local("inbox.decisions", {}, "app").catch(() => ({}))) as any) ?? {}) });
  }

  /** A machine's worktrees as last heard. */
  #trees(link: Link): { path: string; repo: string }[] {
    return ((link.cache.get("worktrees.list") as any[]) ?? []).filter((w) => obj(w) && str(w.path) && str(w.repo));
  }

  /** A remote agent with what this Mac knows of it: the thread that started it, and its project. */
  #known(a: any): any {
    const w = obj(a) && str(a.id) ? this.#o.mgr.remoteWorker?.(a.id) : undefined;
    return w ? { ...a, ...w } : a;
  }

  /** A request without an id (the terminal's input, resize and detach): nothing is answered. */
  notify(m: string, p: any): void {
    const s = str(p?.stream) ? split(p.stream) : null;
    const link = s ? this.#links.get(s.slug) : undefined;
    const map = link?.streams.get(p.stream);
    if (link && map && (m === "term.input" || m === "term.resize" || m === "term.focus" || m === "term.detach")) {
      if (m === "term.resize") {
        map.cols = Number(p.cols) || map.cols;
        map.rows = Number(p.rows) || map.rows;
      }
      if (m === "term.detach") this.#dropStream(link, p.stream);
      if (map.daemon && link.tunnel && link.state === "online") link.tunnel.notify(m, { ...p, stream: map.daemon });
      return;
    }
    this.request(m, p, "app").catch((e) => this.#o.log(`notify ${m}: ${e?.message ?? e}`));
  }

  /** Local AgentManager events, before they reach the app. */
  localEvent(ev: string, d: any): void {
    if (ev === "agents" && obj(d)) {
      if (d.full) return this.#emitAgents(tagLocal(d.agents));
      return this.#o.emit("agents", { ...d, agents: tagLocal(d.agents) });
    }
    if (ev === "swarms" && obj(d) && Array.isArray(d.swarms)) return this.#emitSwarms(d.swarms);
    if (ev === "projectRules" && obj(d?.rules)) return this.#o.emit(ev, { ...d, rules: this.#allRules(d.rules) });
    if (ev === "inbox.decisions" && obj(d?.read)) return this.#o.emit(ev, { ...d, read: this.#allDecisions(d.read) });
    this.#o.emit(ev, d);
  }

  machines(): Machine[] {
    return [{ slug: "local", name: this.#macName, state: "local", caps: ALL_CAPS }, ...[...this.#links.values()].map((l) => this.#view(l))];
  }

  /** Machines removed while unreachable, each with the command that drops this Mac's key there. */
  pendingRevokes(): PendingRevoke[] {
    return this.#revokes.map((r) => ({ ...r }));
  }

  /** An agent as last heard: this Mac's (a bare or "local:" id) or a paired machine's. */
  agent(id: string): any | undefined {
    const s = split(id);
    if (!s || s.slug === "local") {
      const bare = s ? s.id : id;
      return this.#o.mgr.list().find((a) => a.id === bare);
    }
    return this.#links.get(s.slug)?.agents?.find((a) => a?.id === id);
  }

  async stop(): Promise<void> {
    this.#stopped = true;
    clearInterval(this.#ticker);
    this.#door.stop();
    if (this.#machinesSoon) clearTimeout(this.#machinesSoon);
    for (const l of this.#links.values()) {
      if (l.retry) clearTimeout(l.retry);
      if (l.giveUp) clearTimeout(l.giveUp);
      l.gen++;
      l.forwards.stop();
      if (l.tunnel) {
        l.rec.lastSeenMs = this.#now();
        l.tunnel.close(1001, "Going away");
        l.tunnel = null;
      }
    }
    this.#save();
  }

  // ---- routing --------------------------------------------------------------------

  /** The machine a call goes to, or null for this Mac. All its ids must agree. */
  #target(spec: MethodSpec, p: any): Link | null {
    let slug: string | undefined;
    for (const k of Object.keys(spec.params ?? {})) {
      const v = p[k];
      if (!str(v)) continue;
      const s = split(v)?.slug ?? "local";
      if (slug !== undefined && slug !== s) throw err("Those ids are on different machines.", "bad_request");
      slug = s;
    }
    if (slug === undefined && p.machine != null && p.machine !== "") slug = String(p.machine);
    if (slug === undefined || slug === "local") {
      // "local:" is this Mac too: the handlers take bare ids.
      for (const k of Object.keys(spec.params ?? {})) if (str(p[k]) && split(p[k])?.slug === "local") p[k] = split(p[k])!.id;
      return null;
    }
    const link = this.#links.get(slug);
    if (!link) throw err(`There's no machine “${slug}”.`, "unknown_machine");
    return link;
  }

  async #local(m: string, p: any, via: "app" | "cli"): Promise<unknown> {
    delete p.machine;
    const h = this.#o.local[m];
    if (!h) throw err(`unknown method ${m}`, "unknown_method");
    const ctx: CallCtx = { via };
    const r: any = await h(p, ctx);
    if (m === "hello" && obj(r)) return { ...r, machines: this.machines(), pendingRevokes: this.pendingRevokes() };
    // The upkeep rules every machine keeps too.
    if (m === "prefs.set" && ("cleanup" in p || "branchPrefix" in p || "snoozeIdleMinutes" in p || "archKeep" in p || "swarmWorkers" in p || "workerProfiles" in p)) for (const l of this.#links.values()) void this.#sendUpkeep(l);
    if (m === "dream.set") for (const l of this.#links.values()) void this.#sendUpkeep(l);
    if (m === "agents.list") return tagLocal(r);
    if (m === "worktrees.list") return Array.isArray(r) ? r.map((w) => (obj(w) ? { ...w, machine: "local" } : w)) : r;
    if (LOCAL_AGENT.has(m) && obj(r) && str(r.id)) return { ...r, machine: "local" };
    if (m === "chat.open" && obj(r) && obj(r.agent)) return { ...r, agent: { ...r.agent, machine: "local" } };
    return r;
  }

  /** The bot's shortened ids: a local match first, else a unique one among the machines' agents. */
  #resolvePrefix(p: any): void {
    const q = String(p.id).trim();
    const hit = (id: string) => id === q || (q.length >= 4 && id.startsWith(q));
    const local = this.#o.mgr.list().filter((a) => hit(a.id));
    if (local.length) return; // the local handler resolves it (or says it's ambiguous)
    const remote: string[] = [];
    for (const l of this.#links.values()) for (const a of l.agents ?? []) if (str(a?.id) && hit(split(a.id)!.id)) remote.push(a.id);
    if (remote.length === 1) p.id = remote[0];
    else if (remote.length > 1) throw err(`“${q}” matches ${remote.length} agents; give more of the id.`, "not_found");
  }

  /** The params as the daemon takes them: ids stripped, streams mapped, hub-only params dropped. */
  #strip(link: Link, spec: MethodSpec, p: any): any {
    let q: any = { ...p };
    delete q.machine;
    for (const [k, kind] of Object.entries(spec.params ?? {})) {
      const v = q[k];
      if (!str(v)) continue;
      if (kind === "S") {
        const d = link.streams.get(v)?.daemon;
        if (!d) throw err("No such terminal stream.", "not_found");
        q[k] = d;
      } else q[k] = split(v)?.id ?? v;
    }
    if (spec.keep) q = Object.fromEntries(spec.keep.filter((k) => q[k] !== undefined).map((k) => [k, q[k]]));
    return q;
  }

  /** Why a call can't reach the machine, in what brings it back. */
  #offline(link: Link): RemoteError {
    const name = link.rec.name;
    if (link.state === "revoked") return err(`${name} revoked this Mac's access. Pair it again to use it.`, "machine_offline");
    if (link.state === "incompatible") return err(link.error ?? `Update Shepherd on ${name}: its core and this Mac's can't talk to each other.`, "machine_offline");
    if (link.state === "removing") return err(`${name} is being removed from this Mac.`, "machine_offline");
    return err(`${name} is offline.`, "machine_offline");
  }

  /** One call to the machine, given its time; a call that stalls has the link checked at once. */
  async #call(link: Link, t: Tunnel, m: string, q: any, timeoutMs?: number): Promise<any> {
    const ms = timeoutMs ?? (SLOW.has(m) ? this.#t.slowForwardMs : this.#t.forwardMs);
    const stall = setTimeout(() => this.#probe(link, t), Math.min(this.#t.stallMs, ms));
    stall.unref?.();
    try {
      return await t.call(m, q, { timeoutMs: ms });
    } catch (e: any) {
      if (e?.kind === "timeout" && /took too long$/.test(String(e?.message))) throw err(`${link.rec.name} didn't answer in time.`, "timeout");
      throw e;
    } finally {
      clearTimeout(stall);
    }
  }

  /** A ping now: no pong within probeMs and the link is dead (as the tunnel's own ping timeout),
   * so it is redialed instead of waiting out deadMs. */
  #probe(link: Link, t: Tunnel): void {
    if (link.probing || link.tunnel !== t || t.closed) return;
    link.probing = true;
    t.call("tunnel.ping", { t: this.#now() }, { timeoutMs: this.#t.probeMs }).then(
      () => {
        link.probing = false;
      },
      (e: any) => {
        link.probing = false;
        if (e?.kind !== "timeout" || link.tunnel !== t || t.closed) return;
        this.#o.log(`${link.rec.slug}: no answer to a ping, reconnecting`);
        t.close(1001, "timeout");
      },
    );
  }

  async #forward(link: Link, m: string, p: any, spec: MethodSpec, via: "app" | "cli"): Promise<unknown> {
    const slug = link.rec.slug;
    // Letting go works whatever the machine's state: nothing is reopened or reattached later.
    if (m === "chat.close" || m === "chat.subagent.close" || m === "term.detach") {
      const key = String(m === "chat.subagent.close" ? p.key : m === "term.detach" ? p.stream : p.id);
      const daemon = m === "term.detach" ? link.streams.get(key)?.daemon : undefined;
      if (m === "chat.close") link.chats.delete(key);
      else if (m === "chat.subagent.close") link.subs.delete(key);
      else this.#dropStream(link, key);
      if (link.state !== "online" || !link.tunnel) return null;
      const q = m === "term.detach" ? (daemon ? { stream: daemon } : null) : this.#strip(link, spec, p);
      if (q) await this.#call(link, link.tunnel, m, q).catch(() => {});
      return null;
    }
    if (m === "term.resize") {
      const map = link.streams.get(String(p.stream));
      if (map) {
        map.cols = Number(p.cols) || map.cols;
        map.rows = Number(p.rows) || map.rows;
      }
    }
    if (link.state !== "online" || !link.tunnel) throw this.#offline(link);
    const t = link.tunnel;
    if (m === "agents.put" && String(p.data ?? "").length > PUT_MAX_B64) throw err("That file is over 4 MiB; attach it again to upload it in parts.", "too_large");
    if ((m === "agents.putChunk" || m === "files.stageChunk") && String(p.data ?? "").length > CHUNK_MAX_B64) throw err("A part of an upload is at most 1 MiB.", "too_large");
    if (m === "cli.dispatch") {
      const provider = String(p.provider ?? "claude");
      if (!isHarness(provider)) throw err(`The bot can start ${harnessNames()}, not “${provider}”.`, "refused");
      botText(p.task);
    }
    if (m === "cli.message") botText(p.text);
    const q = this.#strip(link, spec, p);
    if (m === "term.attach") return this.#attach(link, String(p.id), q);
    // Its app places rows by their `at` (see the daemon's chat.open).
    if (m === "chat.open") q.at = true;
    if (m === "chat.output" && q.offset == null && q.limit == null) return this.#output(link, t, q);
    const r = await this.#call(link, t, m, q).catch((e: any) => {
      // A core from before work without a project asks for a folder.
      if (m === "cli.dispatch" && p.scratch === true && /must be an absolute path/.test(String(e?.message))) throw err(`ADE on ${link.rec.name} is too old for work with no project: update it there, or start this on another machine.`, "remote_unsupported");
      throw e;
    });
    const chat = m === "chat.subagent" ? ns(slug, `${q.id}/sub/${q.ref}`) : m === "chat.subagent.page" ? String(p.key) : str(p.id) ? p.id : "";
    const out: any = spec.reply ? spec.reply(r, slug, link.rec.name, this.#rewrite(link, chat)) : r;
    if (REMOTE_AGENT.has(m) && obj(out) && str(out.id) && link.agents) link.agents = [...link.agents.filter((a) => a?.id !== out.id), out];
    if (m === "swarm.start") {
      if (!out?.agent) throw err(`${link.rec.name} didn't say what it started.`, "error");
      // As an agent made there: both are in what is held here before their events come.
      if (link.agents) link.agents = [...link.agents.filter((a) => a?.id !== out.agent.id), out.agent];
      if (out.swarm) link.swarms = [out.swarm, ...link.swarms.filter((s) => s.id !== out.swarm.id)];
    }
    if (m === "chat.open") link.chats.add(String(p.id));
    if (m === "chat.subagent" && obj(out) && str(out.key)) link.subs.set(out.key, { id: q.id, ref: String(q.ref) });
    if (m === "cli.dispatch" && obj(out) && str(out.id)) {
      this.#recordWorker(link, out.id);
      // Which of Shepherd's threads dispatched it, and its project's thread: where its news goes.
      const repo = String(p.repo ?? "");
      this.#o.mgr.recordRemoteWorker?.(out.id, str(p.caller) ? p.caller : undefined, this.#o.mgr.repoAt?.(repo, this.#trees(link)) ?? repo, String(p.task ?? ""), p.read && str(p.project) ? p.project : undefined);
      // Its first events came before this was known.
      this.#emitAgents();
    }
    if (via === "cli") this.#o.log(`bot ${m} → ${slug}`);
    return REMOTE_AGENT.has(m) ? this.#known(out) : out;
  }

  /** A long tool output, a page at a time, put together as the app has always had it. */
  async #output(link: Link, t: Tunnel, q: any): Promise<unknown> {
    let text = "";
    let kept = true;
    let total = 0;
    for (let page = 0; page < OUTPUT_PAGES_MAX; page++) {
      const r: any = await this.#call(link, t, "chat.output", { ...q, offset: text.length, limit: OUTPUT_PAGE });
      const part = str(r?.text) ? r.text : "";
      text += part;
      kept = r?.kept !== false;
      total = Number(r?.total) || 0;
      if (!part || text.length >= total) break;
    }
    return { text, kept, total };
  }

  async #fanout(m: string, p: any, via: "app" | "cli", spec: MethodSpec): Promise<unknown> {
    // One machine's worktrees (its `worktrees` event said they changed): only it is asked.
    if (m === "worktrees.list" && str(p.machine)) {
      const one = p.machine;
      delete p.machine;
      if (one === "local") return this.#local(m, p, via);
      const link = this.#links.get(one);
      return link && link.state !== "removing" ? this.#fanoutOne(link, m, p, spec) : [];
    }
    // As their events keep them: no machine is waited for.
    if (m === "swarms.list") return this.#allSwarms((await this.#local(m, { ...p }, via)) as any[]);
    // One chat: only its machine is asked. And a machine gets only the words: the terminal it is asked from is
    // this Mac's.
    if (m === "cli.search") {
      const at = str(p.in) ? split(p.in) : null;
      if (at) {
        const link = this.#links.get(at.slug);
        // (No machine of that name: a thread's title with a colon in it.)
        if (link && link.state !== "removing") return this.#fanoutOne(link, m, { q: p.q, limit: p.limit, in: at.id }, spec);
      }
      const here = this.#local(m, { ...p }, via) as Promise<any[]>;
      if (str(p.in)) return here;
      const links = [...this.#links.values()].filter((l) => l.state !== "removing");
      return (await Promise.all([here, ...links.map((l) => this.#fanoutOne(l, m, { q: p.q, limit: p.limit }, spec))])).flat();
    }
    // The local answer and the machines' together: the slower of them, not the sum.
    const links = [...this.#links.values()].filter((l) => l.state !== "removing");
    const [local, ...parts] = await Promise.all([this.#local(m, { ...p }, via), ...links.map((l) => this.#fanoutOne(l, m, p, spec))]);
    // As they are by now: a machine that came online while a slower one was waited for has sent its agents
    // to the app already, and this answer takes the place of that list.
    if (m === "agents.list") return [...((await this.#local(m, { ...p }, via)) as any[]), ...[...this.#links.values()].flatMap((l) => this.#slice(l))];
    // Whose a remote agent is, this Mac knows: Shepherd runs here.
    if (m === "bot.overview") parts.forEach((rows, i) => (parts[i] = rows.map((a: any) => ({ ...a, yours: this.#shepherds(links[i]!, a.id) }))));
    return [...(Array.isArray(local) ? local : []), ...parts.flat()];
  }

  async #fanoutOne(link: Link, m: string, p: any, spec: MethodSpec): Promise<any[]> {
    if (link.state === "online" && link.tunnel) {
      // The agents as last heard (events keep them current): at once, checked again behind it, so
      // one slow machine never holds up the sidebar.
      if (m === "agents.list" && link.agents) {
        this.#listAgain(link, spec);
        return this.#slice(link);
      }
      try {
        return await this.#fanoutCall(link, m, p, spec, QUICK.has(m) || m === "agents.list" ? this.#t.quickMs : m === "cli.search" ? this.#t.forwardMs : this.#t.fanoutMs);
      } catch (e: any) {
        // It answered: there is no such chat there.
        if (m === "cli.search" && e?.kind === "not_found") throw e;
        this.#o.log(`${link.rec.slug} ${m}: ${e?.message ?? e}`);
      }
    }
    if (m === "agents.list") return this.#slice(link);
    // Said, so the bot doesn't take its silence for "never said".
    if (m === "cli.search") return [{ id: link.rec.slug, machine: link.rec.slug, notSearched: true }];
    const cached = CACHED.has(m) ? link.cache.get(m) : undefined;
    return cached ? cached.map((x) => ({ ...x, machineOffline: true })) : [];
  }

  async #fanoutCall(link: Link, m: string, p: any, spec: MethodSpec, timeoutMs: number): Promise<any[]> {
    const t = link.tunnel!;
    let r: unknown;
    // One given long is checked on the way: a dead link doesn't hold the others' answers all that time.
    const stall = timeoutMs > this.#t.fanoutMs ? setTimeout(() => this.#probe(link, t), this.#t.stallMs) : undefined;
    stall?.unref?.();
    try {
      r = await t.call(m, this.#strip(link, spec, p), { timeoutMs }).finally(() => clearTimeout(stall));
    } catch (e: any) {
      // Too slow for a list: is the link itself still there?
      if (e?.kind === "timeout") this.#probe(link, t);
      throw e;
    }
    const out = (spec.reply ? spec.reply(r, link.rec.slug, link.rec.name, this.#rewrite(link, "")) : r) as any[];
    if (!Array.isArray(out)) return [];
    if (m === "agents.list") {
      link.agents = out;
      return out.map((a) => this.#known(a));
    }
    if (CACHED.has(m)) link.cache.set(m, out);
    return out;
  }

  /** agents.list behind the cached answer: what changed reaches the app as the `agents` event. */
  #listAgain(link: Link, spec: MethodSpec): void {
    if (link.listing || !link.tunnel) return;
    link.listing = true;
    const before = JSON.stringify(link.agents);
    this.#fanoutCall(link, "agents.list", {}, spec, this.#t.fanoutMs).then(
      () => {
        link.listing = false;
        if (JSON.stringify(link.agents) !== before) this.#emitAgents();
      },
      (e: any) => {
        link.listing = false;
        this.#o.log(`${link.rec.slug} agents.list: ${e?.message ?? e}`);
      },
    );
  }

  // ---- terminals ------------------------------------------------------------------

  async #attach(link: Link, appAgent: string, q: any): Promise<{ stream: string }> {
    const cols = Number(q.cols) || 80;
    const rows = Number(q.rows) || 24;
    link.attaching++;
    try {
      const r: any = await this.#call(link, link.tunnel!, "term.attach", q);
      if (!str(r?.stream)) throw err("The machine didn't attach the terminal.", "error");
      const app = ns(link.rec.slug, String(++this.#streamN));
      link.streams.set(app, { daemon: r.stream, agent: split(appAgent)?.id ?? appAgent, cols, rows });
      this.#hold(link, r.stream, app);
      // The app has the stream once this answer is out: its history follows it.
      setImmediate(() => this.#release(link, r.stream));
      return { stream: app };
    } finally {
      if (--link.attaching === 0) {
        link.unmapped.clear();
        link.unmappedBytes = 0;
      }
    }
  }

  /** Maps a daemon stream to the app's, holding its output (and what came before) until released. */
  #hold(link: Link, daemon: string, app: string): void {
    link.byDaemon.set(daemon, app);
    link.holding.set(daemon, link.unmapped.get(daemon) ?? []);
    link.unmapped.delete(daemon);
  }

  #release(link: Link, daemon: string): void {
    const held = link.holding.get(daemon);
    link.holding.delete(daemon);
    for (const [ev, d] of held ?? []) this.#streamEvent(link, ev, d);
  }

  #dropStream(link: Link, app: string): void {
    const map = link.streams.get(app);
    link.streams.delete(app);
    if (map?.daemon) {
      link.byDaemon.delete(map.daemon);
      link.holding.delete(map.daemon);
    }
  }

  #streamEvent(link: Link, ev: string, d: any): void {
    const daemon = str(d?.stream) ? d.stream : "";
    const app = link.byDaemon.get(daemon);
    if (!app) {
      // An attach in flight: its history may come before its answer.
      // Its end or reset too, uncapped, so a terminal that exits mid-attach still says so.
      if (link.attaching && (ev !== "term.data" || link.unmappedBytes < UNMAPPED_MAX)) {
        const list = link.unmapped.get(daemon) ?? [];
        list.push([ev, d]);
        link.unmapped.set(daemon, list);
        link.unmappedBytes += String(d?.data ?? "").length;
      }
      return;
    }
    const held = link.holding.get(daemon);
    if (held) return void held.push([ev, d]);
    const out = Object.hasOwn(EVENTS, ev) ? EVENTS[ev]?.(d, link.rec.slug, link.rec.name, { stream: () => app }) : undefined;
    if (!out) return;
    if (ev === "term.closed") this.#dropStream(link, app);
    this.#o.emit(ev, out);
  }

  // ---- events from a machine --------------------------------------------------------

  #remoteEvent(link: Link, ev: string, d: any): void {
    link.rec.lastSeenMs = this.#now();
    if (ev === "term.data" || ev === "term.closed" || ev === "term.reset") return this.#streamEvent(link, ev, d);
    if (ev === "connection") {
      link.hcConnected = !!d?.connected;
      link.hcProblem = !d?.connected && (d?.kind === "hc_missing" || d?.kind === "hc_too_old") ? String(d.error ?? "") : undefined;
      return this.#machinesChanged();
    }
    if (ev === "leader.mail") return void this.#takeMail(link);
    if (ev === "leader.dreams") return void (link.info?.leaders && this.#o.emit("routines", {}));
    if (ev === "leader.rules" || ev === "leader.decisions") {
      if (!link.info?.leaders) return;
      if (ev === "leader.rules") link.rules = obj(d?.rules) ?? {};
      else link.decisions = obj(d?.read) ?? {};
      return void this.#emitLed(ev === "leader.rules" ? "rules" : "decisions");
    }
    const fn = Object.hasOwn(EVENTS, ev) ? EVENTS[ev] : undefined;
    if (fn === undefined) {
      if (!link.dropped.has(ev)) this.#o.log(`${link.rec.slug}: dropped event ${ev}`);
      link.dropped.add(ev);
      return;
    }
    if (fn === null) return;
    const out = fn(d, link.rec.slug, link.rec.name, this.#rewrite(link, str(d?.id) ? ns(link.rec.slug, d.id) : ""));
    if (out === undefined) return;
    if (ev === "agents") {
      const fresh: any[] = out.agents;
      if (out.full) {
        link.agents = fresh;
        this.#emitAgents();
      } else {
        const byId = new Map((link.agents ?? []).map((a) => [a.id, a]));
        for (const a of fresh) byId.set(a.id, a);
        link.agents = [...byId.values()];
        this.#o.emit("agents", { agents: fresh.map((a) => this.#known(a)) });
      }
      this.#followWorkers(link, fresh);
      return;
    }
    if (ev === "swarms") {
      if (!link.info?.swarms) return;
      link.swarms = out.swarms;
      return this.#emitSwarms();
    }
    if (ev === "agent.removed" && link.agents) link.agents = link.agents.filter((a) => a.id !== out.id);
    this.#o.emit(ev, out);
  }

  /** Shepherd's to follow there: handed over, or dispatched by it and not taken over since. */
  #shepherds(link: Link, id: string): boolean {
    return !!this.#o.mgr.isManaged?.(id) || (!!link.rec.botWorkers?.includes(id) && !this.#o.mgr.isReleased?.(id));
  }

  /** Wake notes for the bot's workers on this machine (the bot runs here, on the Mac). */
  #followWorkers(link: Link, agents: any[]): void {
    if (link.state !== "online") return;
    for (const a of agents) {
      this.#o.mgr.noteRemoteDay?.(a, link.rec.name);
      if (!this.#shepherds(link, a.id)) continue;
      try {
        this.#o.mgr.followRemote(a, link.rec.name, () => this.#rest(link, a));
      } catch (e: any) {
        this.#o.log(`bot note: ${e?.message ?? e}`);
      }
      this.#rest(link, a);
    }
  }

  /** The bot has this worker's result: its machine lets it rest as soon as one here would. Told
   * once per turn (a core too old for it just keeps its own limit). */
  #rest(link: Link, a: any): void {
    const heard = this.#o.mgr.botHeard?.(a.id);
    const turn = Number(a.turn ?? 0);
    if (!heard || heard.turn !== turn || (heard.state !== "done" && heard.state !== "idle") || a.state !== heard.state) return;
    if (link.rested.get(a.id) === turn || !link.tunnel) return;
    const id = split(a.id)?.id;
    if (!id) return;
    link.rested.set(a.id, turn);
    this.#call(link, link.tunnel, "agents.rest", { id, turn }).catch((e: any) => {
      // Only a call that never got there is tried again; an old core or a gone agent is left be.
      if (e?.kind === "timeout" || e?.kind === "machine_offline") link.rested.delete(a.id);
    });
  }

  #recordWorker(link: Link, id: string): void {
    const list = (link.rec.botWorkers ?? []).filter((x) => x !== id);
    list.push(id);
    link.rec.botWorkers = list.slice(-BOT_WORKERS_MAX);
    this.#save();
  }

  /** One `agents {full}` for the app: this Mac's, then each machine's in machines.json order. */
  #emitAgents(local?: any[]): void {
    let mine = local;
    if (!mine) {
      try {
        mine = tagLocal((this.#o.local["agents.list"]?.({}, { via: "app" }) as any[]) ?? []);
      } catch {
        mine = [];
      }
    }
    const remote = [...this.#links.values()].flatMap((l) => this.#slice(l));
    this.#o.emit("agents", { agents: [...mine, ...remote], full: true });
  }

  /** This Mac's swarms, then each machine's as last heard (one out of reach keeps its own). */
  #allSwarms(local: any[]): any[] {
    return [...(Array.isArray(local) ? local : []), ...[...this.#links.values()].flatMap((l) => (l.state === "removing" ? [] : l.swarms))];
  }
  #emitSwarms(local?: any[]): void {
    let mine = local;
    if (!mine) {
      try {
        mine = (this.#o.local["swarms.list"]?.({}, { via: "app" }) as any[]) ?? [];
      } catch {
        mine = [];
      }
    }
    this.#o.emit("swarms", { swarms: this.#allSwarms(mine) });
  }

  /** A machine's agents as the app sees them: marked when it is out of reach, gone once removed. */
  #slice(link: Link): any[] {
    if (link.state === "removing" || !link.agents) return [];
    if (link.state === "online") return link.agents.map((a) => this.#known(a));
    return link.agents.map((a) => ({ ...this.#known(a), machineState: "offline" }));
  }

  // ---- images (C1, M6) --------------------------------------------------------------

  #rewrite(link: Link, chat: string): Rewrite {
    return { image: (remote, item) => this.#image(link, chat, item, remote) };
  }

  /** Where a machine's image is kept here; null for a path that isn't an image's (never fetched). */
  #cacheFile(slug: string, remote: string): string | null {
    const ext = extname(remote).slice(1).toLowerCase();
    if (!IMAGE_EXT.has(ext)) return null;
    return join(this.#cacheRoot, slug, `${createHash("sha256").update(remote).digest("hex")}.${ext}`);
  }

  /** The cached copy now, else "" and a fetch whose chat.items fills it in. */
  #image(link: Link, chat: string, item: any, remote: string): string {
    const file = this.#cacheFile(link.rec.slug, remote);
    if (!file) return "";
    if (existsSync(file)) {
      try {
        const t = new Date(this.#now());
        utimesSync(file, t, t); // the LRU's "used"
      } catch {}
      return file;
    }
    if (!remote.startsWith("/") || this.#failed.has(file) || !chat || !obj(item) || !str(item.id)) return "";
    let f = this.#fetches.get(file);
    if (!f) {
      f = { link, remote, waiters: new Map() };
      this.#fetches.set(file, f);
      this.#fetchQueue.push(file);
    }
    f.waiters.set(`${chat}\n${item.id}`, { chat, item });
    queueMicrotask(() => this.#pump());
    return "";
  }

  #pump(): void {
    for (let i = 0; i < this.#fetchQueue.length; ) {
      const file = this.#fetchQueue[i];
      const f = this.#fetches.get(file);
      if (!f) {
        this.#fetchQueue.splice(i, 1);
        continue;
      }
      if (f.link.fetching >= IMAGES_IN_FLIGHT) {
        i++;
        continue;
      }
      this.#fetchQueue.splice(i, 1);
      f.link.fetching++;
      this.#fetch(f.link, f.remote, file).then(
        () => {
          f.link.fetching--;
          this.#fetches.delete(file);
          for (const w of f.waiters.values()) {
            if (!f.link.chats.has(w.chat) && !f.link.subs.has(w.chat)) continue;
            const it = remoteItem(w.item, this.#rewrite(f.link, w.chat));
            // (-1: a row to update where it is held, never a new one.)
            this.#o.emit("chat.items", { id: w.chat, items: [it], at: [-1] });
          }
          this.#pump();
        },
        (e) => {
          f.link.fetching--;
          this.#fetches.delete(file);
          if (REFUSED.has(e?.kind)) this.#failed.add(file);
          this.#o.log(`${f.link.rec.slug} image: ${e?.message ?? e}`);
          this.#pump();
        },
      );
    }
  }

  async #fetch(link: Link, remote: string, file: string): Promise<void> {
    const t = link.tunnel;
    if (!t || link.state !== "online") throw this.#offline(link);
    const deadline = this.#now() + this.#t.imageMs;
    const page = async (offset: number, limit: number) => {
      const left = deadline - this.#now();
      if (left <= 0) throw err("The image took too long.", "timeout");
      const r: any = await t.call("images.get", { path: remote, offset, limit }, { timeoutMs: left });
      const total = Number(r?.total);
      if (!Number.isFinite(total) || total < 0 || total > IMAGE_MAX) throw err("That image is too large.", "too_large");
      return { total, b: Buffer.from(String(r?.data ?? ""), "base64") };
    };
    // The first page says how long it is; the rest are asked for a few at a time, each page
    // asked for as one comes back.
    const first = await page(0, IMAGE_PAGE);
    const total = first.total;
    if (first.b.length > total) throw err("The image came back longer than it said.", "protocol");
    if (first.b.length < total && !first.b.length) throw err("The image came back short.", "protocol");
    const parts = new Map<number, Buffer>([[0, first.b]]);
    // A machine that pages smaller than asked: the rest from where its first page ended.
    const step = first.b.length < total ? first.b.length : IMAGE_PAGE;
    const offsets: number[] = [];
    for (let o = first.b.length; o < total; o += step) offsets.push(o);
    const lane = async () => {
      for (let o = offsets.shift(); o !== undefined; o = offsets.shift()) {
        const want = Math.min(step, total - o);
        const p = await page(o, want);
        if (p.total !== total) throw err("The image changed while it was read.", "protocol");
        if (p.b.length !== want) throw err(p.b.length > want ? "The image came back longer than it said." : "The image came back short.", "protocol");
        parts.set(o, p.b);
      }
    };
    await Promise.all(Array.from({ length: Math.min(IMAGE_PAGES_IN_FLIGHT, offsets.length) }, lane));
    mkdirSync(join(this.#cacheRoot, link.rec.slug), { recursive: true, mode: 0o700 });
    const tmp = `${file}.tmp-${process.pid}`;
    writeFileSync(tmp, Buffer.concat([...parts.keys()].sort((x, y) => x - y).map((o) => parts.get(o)!)), { mode: 0o600 });
    renameSync(tmp, file);
    this.#pruneCache();
  }

  /** The image cache stays under CACHE_MAX: the least recently used go first. */
  #pruneCache(root = this.#cacheRoot): void {
    const files: { path: string; size: number; at: number }[] = [];
    let total = 0;
    try {
      for (const slug of readdirSync(root)) {
        const dir = join(root, slug);
        for (const n of readdirSync(dir)) {
          const st = statSync(join(dir, n));
          if (!st.isFile()) continue;
          files.push({ path: join(dir, n), size: st.size, at: st.mtimeMs });
          total += st.size;
        }
      }
    } catch {}
    if (total <= CACHE_MAX) return;
    for (const f of files.sort((a, b) => a.at - b.at)) {
      if (total <= CACHE_MAX) break;
      rmSync(f.path, { force: true });
      total -= f.size;
    }
  }

  // ---- links -------------------------------------------------------------------------

  #target_(rec: MachineRecord, auth: MachineTarget["auth"], admission = rec.relayToken): MachineTarget {
    return { relay: rec.relay, sid: rec.sid, dk: rec.dk, device: { pub: rec.device.pub, sec: rec.device.sec }, admission, auth };
  }

  async #dial(link: Link): Promise<void> {
    if (this.#stopped || link.connecting || link.tunnel || !this.#links.has(link.rec.slug)) return;
    if (link.retry) clearTimeout(link.retry);
    link.retry = null;
    link.connecting = true;
    const gen = ++link.gen;
    if (!link.rec.removing && link.state !== "connecting") this.#setState(link, "connecting");
    let t: Tunnel;
    try {
      t = await this.#connect(this.#target_(link.rec, { v: 1 }), { tunnel: this.#o.tunnel, timeoutMs: this.#t.callMs });
    } catch (e: any) {
      // Overtaken (removed, forgotten, stopped): a newer attempt owns the link now.
      if (gen !== link.gen || this.#stopped) return;
      link.connecting = false;
      return this.#failed_(link, e);
    }
    if (gen !== link.gen || this.#stopped) return t.close(1000, "");
    this.#adopt(link, t);
    // A removed machine is told only that: this Mac is gone.
    if (link.rec.removing) {
      link.connecting = false;
      try {
        await t.call("tunnel.revokeSelf", {}, { timeoutMs: this.#t.callMs });
        this.#o.log(`${link.rec.slug}: revoked this Mac's key`);
        this.#forget(link);
      } catch (e: any) {
        this.#o.log(`${link.rec.slug} revokeSelf: ${e?.message ?? e}`);
        t.close(1000, "");
      }
      return;
    }
    let hello: HelloReply;
    try {
      hello = checkHello(await t.call<HelloReply>("tunnel.hello", { proto: PROTO, minProto: MIN_PROTO, core: CORE_VERSION }, { timeoutMs: this.#t.callMs }), link.rec.name);
    } catch (e: any) {
      link.connecting = false;
      if (e?.kind === "incompatible") {
        link.error = e.message;
        this.#setState(link, "incompatible");
        t.close(4008, "incompatible");
      } else if (!t.closed) t.close(1000, "");
      return;
    }
    // A pairing that replaced this machine's record in the meantime owns the link now.
    if (gen !== link.gen) return;
    link.connecting = false;
    await this.#online(link, hello);
  }

  #adopt(link: Link, t: Tunnel): void {
    const gen = link.gen;
    link.tunnel = t;
    t.onEvent((ev, d) => {
      if (link.gen === gen && link.tunnel === t) this.#remoteEvent(link, ev, d);
    });
    t.onClose((code, reason) => this.#closed(link, t, code, reason));
  }

  async #online(link: Link, hello: HelloReply): Promise<void> {
    link.info = hello;
    link.hcConnected = hello.hcConnected;
    link.hcProblem = hello.hcConnected ? undefined : hello.hcProblem;
    link.connectedAt = this.#now();
    link.rec.lastSeenMs = this.#now();
    link.error = undefined;
    link.rttMs = undefined;
    link.unauthN = 0;
    link.unauthSince = 0;
    link.routeGoneSince = 0;
    if (link.rec.revoked) {
      delete link.rec.revoked;
      this.#save();
    }
    // Images cut off by the last disconnect are asked for again when the chats reopen.
    const mine = join(this.#cacheRoot, link.rec.slug) + "/";
    for (const f of this.#failed) if (f.startsWith(mine)) this.#failed.delete(f);
    this.#setState(link, "online");
    this.#o.log(`${link.rec.slug}: online`);
    void this.#sendUpkeep(link);
    await this.#rebuild(link).catch((e) => this.#o.log(`${link.rec.slug} rebuild: ${e?.message ?? e}`));
  }

  /** What the leaders there go by: the user's worker profiles as they are for that machine, and when the night's tidying is. */
  async #forLeaders(link: Link, prefs: any): Promise<Record<string, unknown>> {
    const profiles = workerProfiles(obj(prefs) ?? {}).map(({ machines, ...w }) => ({ ...w, ...(machines?.[link.rec.slug] ?? {}) }));
    const dream: any = await this.#o.local["dream.get"]?.({}, { via: "app" });
    return { workerProfiles: profiles, ...(obj(dream) ? { dream: { enabled: dream.enabled !== false, next: dream.next } } : {}) };
  }

  /** This Mac's upkeep rules (cleanup, branch prefix, auto-snooze) to the machine: its own prefs are never set
   * from the app, and its daemon cleans up by them. An older daemon doesn't know the method. */
  async #sendUpkeep(link: Link): Promise<void> {
    const t = link.tunnel;
    const get = this.#o.local["prefs.get"];
    if (!t || link.state !== "online" || !get) return;
    try {
      const prefs: any = await get({}, { via: "app" });
      const snooze = typeof prefs?.snoozeIdleMinutes === "number" ? prefs.snoozeIdleMinutes : undefined;
      await t.call("tunnel.upkeep", { cleanup: obj(prefs?.cleanup) ?? undefined, branchPrefix: str(prefs?.branchPrefix) ? prefs.branchPrefix : undefined, snoozeIdleMinutes: snooze, ...(prefs?.archKeep === false ? { archKeep: false } : {}), ...(typeof prefs?.swarmWorkers?.[link.rec.slug] === "number" ? { swarmWorkers: prefs.swarmWorkers[link.rec.slug] } : {}), ...(link.info?.leaders ? await this.#forLeaders(link, prefs) : {}) }, { timeoutMs: this.#t.callMs });
    } catch (e: any) {
      if (e?.kind !== "unknown_method") this.#o.log(`${link.rec.slug} upkeep: ${e?.message ?? e}`);
    }
  }

  /** After a (re)connect: lists again, then what the app held open, reopened (§5.5). */
  async #rebuild(link: Link): Promise<void> {
    const t = link.tunnel;
    if (!t) return;
    const slug = link.rec.slug;
    // Taken as it comes: an event right behind it has a newer list. (And before the agents, so a
    // swarm's workers aren't drawn first as rows of their own.)
    const swarms = !link.info?.swarms
      ? (link.swarms.length ? ((link.swarms = []), this.#emitSwarms()) : undefined)
      : t.call("swarms.list").then(
          (r) => {
            if (link.tunnel !== t) return;
            link.swarms = METHODS["swarms.list"].reply!(r, slug, link.rec.name) as any[];
            this.#emitSwarms();
          },
          (e: any) => this.#o.log(`${slug} swarms.list: ${e?.message ?? e}`),
        );
    if (link.info?.leaders)
      for (const what of ["rules", "decisions"] as const)
        void t.call(`leader.${what}`).then(
          (r) => {
            if (link.tunnel !== t) return;
            link[what] = obj(r) ?? {};
            void this.#emitLed(what);
          },
          (e: any) => this.#o.log(`${slug} leader.${what}: ${e?.message ?? e}`),
        );
    // Held as soon as they come, for the same reason: what an event says behind them stays.
    const agents = t.call("agents.list").then((r) => {
      if (link.tunnel === t) link.agents = METHODS["agents.list"].reply!(r, slug, link.rec.name) as any[];
    });
    // (A slow list of worktrees holds nothing else up.)
    void t.call("worktrees.list").catch(() => null).then((trees) => {
      if (link.tunnel !== t) return;
      if (trees) link.cache.set("worktrees.list", METHODS["worktrees.list"].reply!(trees, slug, link.rec.name) as any[]);
      this.#o.emit("worktrees", { machine: slug });
    });
    await Promise.all([agents, swarms]);
    if (link.tunnel !== t) return;
    this.#emitAgents();
    this.#followWorkers(link, link.agents ?? []);
    void this.#takeMail(link);
    // Cut off or too slow: kept, to be reopened on the next connect; only a real refusal drops it.
    // Once one is cut off, nothing more is asked of this tunnel.
    let cut = false;
    const lost = (e: any) => (cut ||= link.tunnel !== t || t.closed || e?.kind === "timeout");
    const gone = () => cut || link.tunnel !== t;
    // The same app stream, a new daemon stream: the app clears its pane, then gets the replay.
    const terminal = async (app: string, map: StreamMap) => {
      link.attaching++;
      try {
        const r: any = await t.call("term.attach", { id: map.agent, cols: map.cols, rows: map.rows });
        if (!link.streams.has(app)) {
          t.notify("term.detach", { stream: r?.stream });
          return;
        }
        map.daemon = String(r?.stream);
        this.#hold(link, map.daemon, app);
        this.#o.emit("term.reset", { stream: app });
        this.#release(link, map.daemon);
      } catch (e: any) {
        if (lost(e)) return;
        this.#dropStream(link, app);
        this.#o.emit("term.closed", { stream: app, reason: e?.message ?? "ended" });
      } finally {
        if (--link.attaching === 0) {
          link.unmapped.clear();
          link.unmappedBytes = 0;
        }
      }
    };
    const chat = async (id: string) => {
      try {
        const r: any = await t.call("chat.open", { id: split(id)!.id, at: true });
        // Closed while it reopened: the close may have reached the daemon first, so close it again.
        if (!link.chats.has(id)) {
          if (link.tunnel === t) await t.call("chat.close", { id: split(id)!.id }).catch(() => {});
          return;
        }
        const o: any = METHODS["chat.open"].reply!(r, slug, link.rec.name, this.#rewrite(link, id));
        this.#o.emit("chat.reset", { id, items: o?.items ?? [], more: o?.more ?? 0 });
      } catch (e: any) {
        if (lost(e)) return;
        link.chats.delete(id);
        this.#o.log(`${slug} chat.open: ${e?.message ?? e}`);
      }
    };
    const sub = async (key: string, s: { id: string; ref: string }) => {
      try {
        const r: any = await t.call("chat.subagent", { id: s.id, ref: s.ref });
        if (!link.subs.has(key)) {
          if (link.tunnel === t && str(r?.key)) await t.call("chat.subagent.close", { key: r.key }).catch(() => {});
          return;
        }
        const o: any = METHODS["chat.subagent"].reply!(r, slug, link.rec.name, this.#rewrite(link, key));
        this.#o.emit("chat.reset", { id: key, items: o?.items ?? [], more: o?.more ?? 0, sub: o?.sub });
      } catch (e: any) {
        if (lost(e)) return;
        link.subs.delete(key);
        this.#o.log(`${slug} chat.subagent: ${e?.message ?? e}`);
      }
    };
    // Terminals first (someone may be typing), then the chats, a few at a time: a reconnect costs
    // a round trip or two, not one per thing held open.
    const work: (() => Promise<void>)[] = [
      ...[...link.streams].map(([app, map]) => () => terminal(app, map)),
      ...[...link.chats].map((id) => () => chat(id)),
      ...[...link.subs].map(([key, s]) => () => sub(key, s)),
    ];
    let next = 0;
    const runner = async () => {
      while (next < work.length && !gone()) await work[next++]();
    };
    await Promise.all(Array.from({ length: Math.min(REBUILD_IN_FLIGHT, work.length) }, runner));
  }

  #closed(link: Link, t: Tunnel, code: number, reason: string): void {
    if (link.tunnel !== t) return;
    link.tunnel = null;
    link.connecting = false;
    link.byDaemon.clear();
    link.holding.clear();
    link.unmapped.clear();
    link.unmappedBytes = 0;
    for (const m of link.streams.values()) m.daemon = null;
    if (this.#stopped || !this.#links.has(link.rec.slug)) return;
    const now = this.#now();
    link.rec.lastSeenMs = now;
    this.#save();
    if (link.connectedAt && now - link.connectedAt >= this.#t.resetAfterMs) link.attempt = 0;
    link.connectedAt = 0;
    this.#o.log(`${link.rec.slug}: closed ${code}`);
    // The machine let this Mac go (devices rm, or a rekey): nothing to retry until asked.
    if (code === 4003 || code === 4009 || (code === 1008 && reason === "Revoked")) {
      if (link.rec.removing) return this.#forget(link);
      this.#revoked(link);
      return this.#emitAgents();
    }
    if (link.state === "incompatible" || code === 4008) {
      this.#setState(link, "incompatible");
      return this.#emitAgents();
    }
    if (!link.rec.removing) this.#setState(link, "offline");
    this.#emitAgents();
    // The first redial after a drop goes at once (most drops are a moment's); then backoff.
    if (code === 4000 || !link.attempt) {
      link.attempt = code === 4000 ? 0 : 1;
      return this.#soon(link);
    }
    this.#schedule(link);
  }

  /** The machine cut this Mac off: kept (its agents shown as offline) until Reconnect or Remove. */
  #revoked(link: Link): void {
    link.error = `${link.rec.name} revoked this Mac's access.`;
    if (!link.rec.revoked) {
      link.rec.revoked = true;
      this.#save();
    }
    this.#setState(link, "revoked");
  }

  #failed_(link: Link, e: any): void {
    const kind = String(e?.kind ?? "relay_unreachable");
    const now = this.#now();
    link.error = String(e?.message ?? e);
    this.#o.log(`${link.rec.slug}: ${kind}${e?.status ? ` ${e.status}` : ""}`);
    if (kind === "unauthorized" && e?.status !== 401) {
      // The machine itself refused this Mac in the handshake.
      if (link.rec.removing) return this.#forget(link);
      return this.#revoked(link);
    }
    if (kind === "unauthorized") {
      // The relay's 401: a revocation only when it keeps coming, or after the machine said so.
      if (link.rec.removing) return this.#giveUp(link);
      if (!link.unauthN++) link.unauthSince = now;
      if (link.rec.revoked || (link.unauthN > this.#t.unauthMs.length && now - link.unauthSince >= this.#t.revokeAfterMs)) return this.#revoked(link);
      link.error = `${link.error} Trying again; if it keeps refusing, ${link.rec.name} has revoked this Mac.`;
      this.#setState(link, "offline");
      const wait = this.#t.unauthMs[Math.min(link.unauthN, this.#t.unauthMs.length) - 1] ?? this.#t.maxBackoffMs;
      return this.#schedule(link, Math.round(wait * (0.8 + 0.4 * this.#t.random())));
    }
    // Reconnect on a machine that cut this Mac off, and it didn't work: it still has.
    if (link.rec.revoked && !link.rec.removing) return this.#revoked(link);
    if (kind === "route_offline" && link.rec.mac) link.error = `${link.rec.name} isn't on the relay. It has to be awake with Shepherd open, and its Settings ▸ Machines has to let your other Macs in.`;
    else if (kind === "route_offline") {
      // `serve rekey` and `rotate-route` move the machine to a new route: this one never comes back.
      if (!link.routeGoneSince) link.routeGoneSince = now;
      if (now - link.routeGoneSince >= this.#t.routeGoneMs && link.rec.lastSeenMs) {
        const min = Math.round((now - link.routeGoneSince) / 60_000);
        link.error = `${link.rec.name}'s daemon hasn't been on the relay for ${min} min. If its keys changed there (\`ade-core serve rekey\` or \`rotate-route\`), remove it here and pair it again.`;
      }
    } else link.routeGoneSince = 0;
    if (!link.rec.removing) this.#setState(link, "offline");
    else this.#machinesChanged();
    this.#schedule(link);
  }

  #schedule(link: Link, ms?: number): void {
    if (this.#stopped || link.retry) return;
    link.retry = setTimeout(() => {
      link.retry = null;
      void this.#dial(link);
    }, ms ?? backoffMs(++link.attempt, this.#t));
    link.retry.unref?.();
  }

  /** A dial now, or a moment later when others go at once (start, wake): spread, with jitter. */
  #soon(link: Link): void {
    if (this.#stopped) return;
    const now = this.#now();
    const slot = Math.max(now, this.#nextSlot);
    this.#nextSlot = slot + this.#t.staggerMs;
    const wait = slot - now + Math.round(this.#t.staggerMs * this.#t.random());
    if (link.retry) clearTimeout(link.retry);
    link.retry = null;
    if (wait <= 0) return void this.#dial(link);
    this.#schedule(link, wait);
  }

  /** A Remove waits for the machine at most removeMs; then this Mac forgets it anyway. */
  #deadline(link: Link): void {
    if (link.giveUp) clearTimeout(link.giveUp);
    link.giveUp = setTimeout(() => {
      link.giveUp = null;
      if (link.rec.removing) this.#giveUp(link);
    }, this.#t.removeMs);
    link.giveUp.unref?.();
  }

  /** Forgotten without the machine hearing it: what to run there to cut this Mac off. */
  #giveUp(link: Link): void {
    if (this.#links.get(link.rec.slug) !== link) return;
    const name = link.rec.name;
    const mac = link.rec.mac;
    const command = mac ? "Settings ▸ Machines ▸ Your other Macs" : `ade-core serve devices rm ${link.rec.device.id}`;
    this.#revokes = [...this.#revokes.filter((r) => r.device !== link.rec.device.id), { slug: link.rec.slug, name, device: link.rec.device.id, command, ...(mac ? { mac } : {}), atMs: this.#now() }];
    this.#saveRevokes();
    this.#forget(link);
    this.#o.emit("notice", { text: `Removed ${name} from this Mac, but couldn't reach it to drop this Mac's key. On ${name}, ${mac ? `remove this Mac in ${command}` : `run \`${command}\``}.`, tone: "error" });
  }

  #saveRevokes(): void {
    try {
      if (this.#revokes.length || existsSync(this.#revokesPath)) writeJson0600(this.#revokesPath, this.#revokes);
    } catch (e: any) {
      this.#o.log(`pending-revokes.json: ${e?.message ?? e}`);
    }
  }

  #setState(link: Link, s: MachineState): void {
    if (link.state !== s) {
      link.state = s;
      link.since = this.#now();
    }
    this.#machinesChanged(true);
  }

  /** The `machines` event: at once for a state change, at most once a second otherwise. */
  #machinesChanged(now = false): void {
    if (this.#stopped) return;
    const send = () => {
      this.#machinesSoon = null;
      this.#machinesSent = this.#now();
      this.#o.emit("machines", { machines: this.machines(), pendingRevokes: this.pendingRevokes() });
    };
    if (now) {
      if (this.#machinesSoon) clearTimeout(this.#machinesSoon);
      return send();
    }
    if (this.#machinesSoon) return;
    const wait = Math.max(0, 1_000 - (this.#now() - this.#machinesSent));
    if (!wait) return send();
    this.#machinesSoon = setTimeout(send, wait);
    this.#machinesSoon.unref?.();
  }

  /** Every tickMs: a jump in the clock means the Mac slept, and every link is dead (M7). */
  #tick(): void {
    const n = this.#now();
    const jumped = n - this.#lastTick > this.#t.tickMs * 3;
    this.#lastTick = n;
    for (const l of this.#links.values()) {
      if (jumped && l.tunnel) {
        this.#o.log(`${l.rec.slug}: woke from sleep, reconnecting`);
        l.tunnel.close(4000, "wake");
        continue;
      }
      if (jumped && l.retry && l.state !== "revoked" && l.state !== "incompatible") {
        l.attempt = 0;
        this.#soon(l);
        continue;
      }
      if (l.state === "online" && l.tunnel) {
        l.rec.lastSeenMs = n;
        if (l.tunnel.rttMs !== undefined && l.tunnel.rttMs !== l.rttMs) {
          l.rttMs = l.tunnel.rttMs;
          this.#machinesChanged();
        }
      }
    }
  }

  // ---- machines.* -------------------------------------------------------------------

  async #hubMethod(m: string, p: any): Promise<unknown> {
    switch (m) {
      case "files.show":
        return this.#show(p);
      case "web.open":
        return this.#web(p);
      case "machines.list":
        return this.machines();
      case "machines.revokes":
        return this.pendingRevokes();
      case "machines.dismissRevoke": {
        const device = String(p.device ?? "");
        const left = this.#revokes.filter((r) => r.device !== device);
        if (left.length !== this.#revokes.length) {
          this.#revokes = left;
          this.#saveRevokes();
          this.#machinesChanged(true);
        }
        return this.pendingRevokes();
      }
      case "machines.parse": {
        const l = decodeLink(String(p.link ?? ""), this.#now());
        return { name: l.name, relay: l.relay, fingerprint: fingerprint(fromB64url(l.dk)), expMs: l.exp, ...(l.kind ? { kind: l.kind } : {}) };
      }
      case "machines.pair":
        return this.#pair(String(p.link ?? ""));
      case "machines.remove":
        return this.#remove(this.#need(p.slug));
      case "machines.reconnect": {
        const link = this.#need(p.slug);
        link.attempt = 0;
        if (link.retry) clearTimeout(link.retry);
        link.retry = null;
        if (!link.tunnel) void this.#dial(link);
        return null;
      }
      case "machines.rename": {
        const link = this.#need(p.slug);
        const name = cleanName(String(p.name ?? ""));
        if (!name) throw err("Give the machine a name.", "bad_request");
        link.rec.name = name;
        this.#save();
        this.#machinesChanged(true);
        return this.#view(link);
      }
    }
    throw err(`unknown method ${m}`, "unknown_method");
  }

  /** A picture or a PDF of an agent's machine (this Mac too), for the app's viewer: a copy in the cache,
   * named by when it was written, so one drawn again is seen anew. A picture is shown from its path; a PDF
   * or an SVG by a web view, from an address (door.ts). */
  async #show(p: any): Promise<{ size: number; path?: string; url?: string }> {
    const at = split(String(p.id ?? ""));
    const link = at && at.slug !== "local" ? this.#need(at.slug) : null;
    if (link && (link.state !== "online" || !link.tunnel)) throw this.#offline(link);
    const path = String(p.path ?? "");
    const ext = extname(path).slice(1).toLowerCase();
    if (!SHOWN_EXT.has(ext)) throw err("Only pictures and PDFs are shown here.", "bad_request");
    const id = at?.id ?? p.id;
    // Asked for twice before it is here (the pane and the sheet, or pressed again): fetched once.
    const key = `${link ? link.rec.slug : "local"}\n${id}\n${path}`;
    let f = this.#showing.get(key);
    if (f) f.turn = ++this.#shows;
    else {
      f = { turn: ++this.#shows } as { turn: number; done: Promise<{ file: string; size: number }> };
      this.#showing.set(key, f);
      f.done = this.#fetchShown(link, id, path, ext, key, f).finally(() => this.#showing.delete(key));
    }
    const { file, size } = await f.done;
    return { size, ...(throughDoor(ext) ? { url: await this.#door.url(file) } : { path: file }) };
  }
  #shows = 0;
  #showing = new Map<string, { turn: number; done: Promise<{ file: string; size: number }> }>();
  /** The copy each file has here, by when it was written: asked about, not fetched again. */
  #shownAs = new Map<string, { stamp: string; file: string }>();

  async #fetchShown(link: Link | null, id: string, path: string, ext: string, key: string, me: { turn: number }): Promise<{ file: string; size: number }> {
    const had = this.#shownAs.get(key);
    const have = had && existsSync(had.file) ? had : undefined;
    // (Small pages from another machine, as an image's.)
    const size = link ? IMAGE_PAGE : FILE_PAGE_MAX;
    const page = async (offset: number, limit: number) => {
      const q = { id, path, offset, limit, ...(offset || !have ? {} : { have: have.stamp }) };
      const r: any = link ? await this.#paged(link, me, () => this.#call(link, link.tunnel ?? fail(this.#offline(link)), "files.page", q)) : await this.#o.local["files.page"](q, { via: "app" });
      const total = Number(r?.total);
      const b = Buffer.from(String(r?.data ?? ""), "base64");
      if (!Number.isInteger(total) || total < 0 || total > SHOW_MAX || !str(r.stamp)) throw err("That file came back wrong.", "protocol");
      return { total, stamp: r.stamp as string, name: str(r.file) ? (r.file as string) : `${id}\n${path}`, b };
    };
    const used = (file: string) => {
      const t = new Date(this.#now());
      utimesSync(file, t, t); // the LRU's "used"
    };
    const first = await page(0, size);
    if (have && first.stamp === have.stamp) {
      used(have.file);
      return { file: have.file, size: first.total };
    }
    // (Whole pages only: a machine that sends crumbs would be asked for millions of them.)
    if (first.b.length !== Math.min(size, first.total)) throw err("That file came back wrong.", "protocol");
    if (ext === "pdf" && !first.b.subarray(0, 1024).includes("%PDF-")) throw err("This file can't be shown: it may be damaged, or of another kind than its name says.", "damaged");
    const dir = join(this.#shownRoot, link ? link.rec.slug : "local");
    const file = join(dir, `${createHash("sha256").update(`${first.name}\n${first.stamp}`).digest("hex")}.${ext}`);
    const here = () => {
      this.#shownAs.delete(key);
      this.#shownAs.set(key, { stamp: first.stamp, file });
      for (const k of [...this.#shownAs.keys()].slice(0, -200)) this.#shownAs.delete(k);
      return { file, size: first.total };
    };
    if (existsSync(file)) return used(file), here();
    const offsets: number[] = [];
    for (let o = size; o < first.total; o += size) offsets.push(o);
    const parts = new Map<number, Buffer>([[0, first.b]]);
    const lane = async () => {
      for (let o = offsets.shift(); o !== undefined; o = offsets.shift()) {
        const want = Math.min(size, first.total - o);
        const r = await page(o, want);
        if (r.stamp !== first.stamp || r.b.length !== want) throw err("The file is being written just now. Open it again in a moment.", "changed");
        parts.set(o, r.b);
      }
    };
    await Promise.all(Array.from({ length: Math.min(link ? IMAGE_PAGES_IN_FLIGHT : 1, offsets.length) }, () => lane().catch((e) => ((offsets.length = 0), Promise.reject(e)))));
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const tmp = `${file}.tmp-${process.pid}-${++this.#shows}`;
    writeFileSync(tmp, Buffer.concat([...parts.keys()].sort((x, y) => x - y).map((o) => parts.get(o)!)), { mode: 0o600 });
    renameSync(tmp, file);
    this.#pruneCache(this.#shownRoot);
    return here();
  }

  /** A page of a shown file, a few at a time from each machine, the file asked for last first: one closed again
   * doesn't hold up the next. */
  async #paged<T>(link: Link, me: { turn: number }, go: () => Promise<T>): Promise<T> {
    const q = link.pages;
    if (q.busy >= IMAGE_PAGES_IN_FLIGHT) await new Promise<void>((start) => q.waiting.push({ me, start }));
    else q.busy++;
    try {
      return await go();
    } finally {
      // (The place is handed on, not given back, to one that waits.)
      let n = -1;
      q.waiting.forEach((w, i) => (n < 0 || w.me.turn > q.waiting[n]!.me.turn) && (n = i));
      if (n >= 0) q.waiting.splice(n, 1)[0]!.start();
      else q.busy--;
    }
  }

  /** An address as the browser pane may load it here. One of the agent's machine (localhost there)
   * is reached through a port of this Mac; the project's other servers come too, at their own
   * numbers, for the page that calls its API at localhost:8080. Asked again while the pane shows
   * it, which keeps the ports open. */
  async #web(p: any): Promise<{ url: string; listening: boolean; ports?: Record<string, number>; taken?: number[]; heldBy?: string }> {
    const at = split(String(p.id ?? ""));
    const link = at && at.slug !== "local" ? this.#need(at.slug) : null;
    if (link) {
      if (link.state !== "online" || !link.tunnel) throw this.#offline(link);
      if (!link.info?.web) throw err(`Update Shepherd's core on ${link.rec.name} to see its pages here.`, "refused");
    }
    let u: URL;
    if (str(p.path)) {
      const r: any = link ? await this.#call(link, link.tunnel!, "web.page", { id: at!.id, path: p.path }) : await this.#o.local["web.page"]({ id: at?.id ?? p.id, path: p.path }, { via: "app" });
      if (!Number.isInteger(r?.port) || !str(r.path) || !r.path.startsWith("/")) throw err("That page can't be opened.", "protocol");
      // (A name of the project's own, where this Mac knows such names: see pages.ts.)
      const host = str(r.host) && /^p[0-9a-f]{12}\.localhost$/.test(r.host) && (await namesLocal()) ? r.host : "127.0.0.1";
      u = new URL(`http://${host}:${r.port}`);
      u.pathname = r.path;
    } else {
      try {
        u = new URL(String(p.url ?? ""));
      } catch {
        throw err("That isn't a web address.", "bad_request");
      }
      if (u.protocol !== "http:" && u.protocol !== "https:") throw err("Only http and https pages open here.", "bad_request");
    }
    // Any other host is reached from this Mac, as its browser would.
    if (!loopback(u.hostname)) return { url: u.href, listening: true };
    // 0.0.0.0 and :: are what a server says it listens on, not where it is.
    if (/^(0\.0\.0\.0|\[::\])$/.test(u.hostname)) u.hostname = "localhost";
    const port = Number(u.port) || (u.protocol === "https:" ? 443 : 80);
    if (!link) {
      // A machine's page may be on that port of this Mac just now: it isn't this Mac's.
      for (const l of this.#links.values()) if (await l.forwards.holds(port)) return { url: u.href, listening: false, heldBy: l.rec.name };
      return { url: u.href, listening: await answers(port) };
    }
    // (Listening here on 127.0.0.1 only.)
    if (u.hostname === "[::1]") u.hostname = "localhost";
    const others = this.#call(link, link.tunnel!, "web.ports", { id: at!.id }).catch(() => []);
    const listening = await link.forwards.probe(port);
    const local = (await link.forwards.open(port))!;
    const taken: number[] = [];
    if (listening) {
      const mine = (Array.isArray(await others) ? ((await others) as any[]) : []).filter((x) => x?.project === true && Number.isInteger(x.port) && x.port !== port && !isService(x.port)).slice(0, 12);
      await Promise.all(mine.map(async (x) => (await link.forwards.open(x.port, true)) === null && taken.push(x.port)));
    }
    u.port = String(local);
    return { url: u.href, listening, ports: await link.forwards.map(), ...(taken.length ? { taken: taken.sort((a, b) => a - b) } : {}) };
  }

  #need(slug: unknown): Link {
    const link = this.#links.get(String(slug ?? ""));
    if (!link) throw err(`There's no machine “${slug}”.`, "unknown_machine");
    return link;
  }

  async #pair(text: string): Promise<Machine> {
    const l = decodeLink(text, this.#now());
    if (l.dk === this.#o.ownKey?.()) throw err("This link is this Mac's own. Paste it in Shepherd on your other Mac.", "own_link");
    // Taken now, before any wait: a second pairing in flight gets its own.
    const slug = this.#slugFor(l.name);
    this.#reserved.add(slug);
    try {
      return await this.#pairAs(l, slug);
    } finally {
      this.#reserved.delete(slug);
    }
  }

  async #pairAs(l: ReturnType<typeof decodeLink>, slug: string): Promise<Machine> {
    const kp = generateKeypair();
    const device = { pub: b64url(kp.pub), sec: b64url(kp.sec) };
    const target: MachineTarget = { relay: l.relay, sid: l.sid, dk: l.dk, device, admission: l.ct, auth: { v: 1, pair: l.pt, name: this.#macName } };
    const used = () => err("This link was already used. On the machine, run `ade-core serve devices` to see who paired.", "link_used");
    let t: Tunnel;
    for (let i = 0; ; i++) {
      try {
        t = await this.#connect(target, { tunnel: this.#o.tunnel, timeoutMs: this.#t.callMs });
        break;
      } catch (e: any) {
        // The relay doesn't admit the link (yet): the machine may not have picked it up.
        const early = (e?.kind === "unauthorized" && e?.status === 401) || e?.kind === "route_starting";
        if (early && i < this.#t.pairRetryMs.length) {
          await new Promise((r) => setTimeout(r, this.#t.pairRetryMs[i]));
          continue;
        }
        if (e?.kind === "unauthorized" && e?.status === 401) {
          throw err("The machine hasn't let this link in yet. Wait a few seconds and try again; if it still fails, the link was already used (on the machine, `ade-core serve devices` shows who paired).", "link_pending");
        }
        // The machine itself turned the unexpired link away: it was spent.
        if (e?.kind === "unauthorized") throw used();
        throw e;
      }
    }
    let closedWith = 0;
    t.onClose((code) => {
      closedWith = code;
    });
    let hello: HelloReply;
    try {
      hello = checkHello(await t.call<HelloReply>("tunnel.hello", { proto: PROTO, minProto: MIN_PROTO, core: CORE_VERSION }, { timeoutMs: this.#t.callMs }), l.name);
    } catch (e: any) {
      await new Promise((r) => setImmediate(r));
      if (e?.kind === "incompatible") t.close(4008, "incompatible");
      else t.close(1000, "");
      if (closedWith === 4003) throw used();
      throw e?.kind === "machine_offline" ? err("The machine closed the connection while pairing.", "relay_unreachable") : e;
    }
    // A code for a phone: that host answers, but has nothing for a Mac.
    if (hello.kind === "mac" && !hello.peer) {
      await t.call("tunnel.revokeSelf", {}, { timeoutMs: this.#t.callMs }).catch(() => {});
      t.close(1000, "");
      throw err("That link is for an iPhone. On the other Mac, open Settings ▸ Machines and choose Pair a Mac….", "phone_link");
    }
    if (!str(hello.relayToken) || !str(hello.device)) {
      t.close(1000, "");
      throw err("The machine didn't enroll this Mac.", "unauthorized");
    }
    const now = this.#now();
    const fresh = { sid: l.sid, dk: l.dk, relay: l.relay, device: { id: hello.device, ...device }, relayToken: hello.relayToken, lastSeenMs: now, ...(hello.peer ? { mac: true as const } : {}) };
    // A machine paired before (its key is the same): its record, slug, name and open chats stay,
    // with this Mac's new device key and token; the old device is dropped there if it can be.
    let link = [...this.#links.values()].find((x) => x.rec.dk === l.dk);
    if (link) {
      const old = link.tunnel;
      const oldDevice = link.rec.device.id;
      if (link.retry) clearTimeout(link.retry);
      if (link.giveUp) clearTimeout(link.giveUp);
      link.retry = link.giveUp = null;
      link.gen++;
      link.tunnel = null;
      link.connecting = false;
      link.attempt = 0;
      const { removing: _r, revoked: _v, ...keep } = link.rec;
      link.rec = { ...keep, ...fresh };
      if (old) {
        void old
          .call("tunnel.revokeSelf", {}, { timeoutMs: this.#t.callMs })
          .catch((e: any) => this.#o.log(`${link!.rec.slug}: old device ${oldDevice}: ${e?.message ?? e}`))
          .finally(() => old.close(1000, ""));
      }
      this.#o.log(`${link.rec.slug}: paired again`);
    } else {
      link = new Link({ slug, name: l.name, ...fresh, addedMs: now }, now);
      this.#links.set(slug, link);
      this.#o.log(`${slug}: paired`);
    }
    this.#save();
    link.gen++;
    this.#adopt(link, t);
    await this.#online(link, hello);
    return this.#view(link);
  }

  /** From the name a machine gave: lowercase, dashes, unique, never "local". */
  #slugFor(name: string): string {
    let base = name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 28).replace(/-+$/, "");
    if (!SLUG_RE.test(base)) base = "machine";
    for (let n = 1; ; n++) {
      const s = n === 1 ? base : `${base}-${n}`;
      if (s !== "local" && !this.#links.has(s) && !this.#reserved.has(s)) return s;
    }
  }

  async #remove(link: Link): Promise<{ removed: true; pending: boolean }> {
    if (link.state === "online" && link.tunnel) {
      try {
        await link.tunnel.call("tunnel.revokeSelf", {}, { timeoutMs: this.#t.callMs });
        this.#forget(link);
        return { removed: true, pending: false };
      } catch (e: any) {
        this.#o.log(`${link.rec.slug} revokeSelf: ${e?.message ?? e}`);
      }
    }
    // Already cut off there: nothing left to tell it.
    if (link.state === "revoked") {
      this.#forget(link);
      return { removed: true, pending: false };
    }
    // A tombstone: the key stays until the machine hears that this Mac is gone (I5).
    link.rec.removing = true;
    this.#save();
    link.gen++;
    const t = link.tunnel;
    link.tunnel = null;
    t?.close(1000, "");
    link.connecting = false;
    this.#setState(link, "removing");
    this.#emitAgents();
    this.#emitSwarms();
    for (const app of [...link.streams.keys()]) {
      this.#dropStream(link, app);
      this.#o.emit("term.closed", { stream: app, reason: "removed" });
    }
    link.chats.clear();
    link.subs.clear();
    link.attempt = 0;
    this.#deadline(link);
    void this.#dial(link);
    return { removed: true, pending: true };
  }

  /** The machine is gone from this Mac: its entry, key and image cache. */
  #forget(link: Link): void {
    const slug = link.rec.slug;
    if (this.#links.get(slug) !== link) return;
    this.#links.delete(slug);
    link.forwards.stop();
    if (link.retry) clearTimeout(link.retry);
    if (link.giveUp) clearTimeout(link.giveUp);
    link.retry = link.giveUp = null;
    link.gen++;
    const t = link.tunnel;
    link.tunnel = null;
    t?.close(1000, "");
    for (const app of link.streams.keys()) this.#o.emit("term.closed", { stream: app, reason: "removed" });
    link.streams.clear();
    for (const [file, f] of this.#fetches) if (f.link === link) this.#fetches.delete(file);
    this.#save();
    rmSync(join(this.#cacheRoot, slug), { recursive: true, force: true });
    rmSync(join(this.#shownRoot, slug), { recursive: true, force: true });
    this.#o.log(`${slug}: removed`);
    this.#emitAgents();
    this.#emitSwarms();
    this.#machinesChanged(true);
  }

  #save(): void {
    if (this.#keepFile) return;
    try {
      writeJson0600(this.#path, [...this.#links.values()].map((l) => l.rec));
    } catch (e: any) {
      this.#o.log(`machines.json: ${e?.message ?? e}`);
    }
  }

  #view(l: Link): Machine {
    const fp = (k: string) => {
      try {
        return fingerprint(fromB64url(k));
      } catch {
        return undefined;
      }
    };
    return {
      slug: l.rec.slug,
      name: l.rec.name,
      state: l.state,
      ...(l.error && l.state !== "online" ? { error: l.error } : {}),
      since: l.since,
      lastSeenMs: l.rec.lastSeenMs,
      rttMs: l.state === "online" ? l.rttMs : undefined,
      os: l.info?.os,
      arch: l.info?.arch,
      core: l.info?.core,
      hc: l.info?.hc,
      hcConnected: l.hcConnected,
      hcProblem: l.state === "online" ? l.hcProblem : undefined,
      fingerprint: fp(l.rec.dk),
      deviceFingerprint: fp(l.rec.device.pub),
      device: l.rec.device.id,
      relay: l.rec.relay,
      mac: l.rec.mac,
      swarms: typeof l.info?.swarms === "boolean" ? l.info.swarms : undefined,
      leaders: l.info?.leaders === true || undefined,
      web: l.info?.web === true || undefined,
      swarmModels: l.info?.swarmModels === true || undefined,
      swarmLimit: typeof l.info?.swarmLimit === "number" ? l.info.swarmLimit : undefined,
      caps: NO_CAPS,
    };
  }
}

/** This Mac's agents, tagged. */
function tagLocal(list: unknown): any[] {
  return Array.isArray(list) ? list.map((a) => (obj(a) ? { ...a, machine: "local" } : a)) : [];
}

/** The bot's text, checked here too before it leaves the Mac (the machine checks it again). */
function botText(text: unknown): void {
  if (/^\s*!/.test(String(text ?? ""))) throw err("Text that starts with “!” runs a shell command; the bot can't send that.", "refused");
}

function validRecord(r: any): r is MachineRecord {
  return (
    !!r && SLUG_RE.test(r.slug ?? "") && r.slug !== "local" && str(r.name) && str(r.sid) && str(r.dk) && obj(r.relay) && str(r.relay.endpoint) &&
    obj(r.device) && str(r.device.id) && str(r.device.pub) && str(r.device.sec) && str(r.relayToken)
  );
}
