// What the hub may do with each method and event (FINAL §7.3), and how ids cross it.
// Remote ids are "<slug>:<id>"; local ids stay bare. A method that isn't in METHODS is refused
// (deny by default), and so is an event that isn't in EVENTS.
//
// Everything a remote sends back is data from a machine the Mac doesn't trust (C1): replies and
// events are rebuilt here field by field, image paths never pass through as they are, and URLs
// keep only http(s).

/** A: agent; K: sub-agent key; S: terminal stream; W: worktree; R: archived agent; T: swarm (team). */
export type IdKind = "A" | "K" | "S" | "W" | "R" | "T";
/** I: by its id; M: by `machine`; F: fanned out; L: this Mac only; X: local ids only; H: the hub's own. */
export type Route = "I" | "M" | "F" | "L" | "X" | "H" | "control";

/** What a rewrite needs from the hub: a remote image path → a cached local one (or ""), and a
 * daemon stream → the app's stream (undefined: not one the app holds). */
export interface Rewrite {
  image?: (remotePath: string, item: any) => string;
  stream?: (daemonStream: string) => string | undefined;
}
type ReplyFn = (r: any, slug: string, name: string, x?: Rewrite) => unknown;

export interface MethodSpec {
  route: Route;
  /** Params that hold ids, by kind; each is rewritten (stripped of its slug, or mapped). */
  params?: Record<string, IdKind>;
  reply?: ReplyFn;
  /** In the daemon's REMOTE_METHODS. */
  daemon?: boolean;
  /** In the `ade` socket's CLI_METHODS. */
  cli?: boolean;
  /** Takes an id or an id prefix (the bot's shortened ids). */
  prefix?: boolean;
  /** The only params forwarded (the rest are the hub's or the caller's business). */
  keep?: string[];
}

const SLUG = /^([a-z0-9][a-z0-9-]{0,31}):([\s\S]+)$/;
export const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,31}$/;

export function ns(slug: string, id: string): string {
  return `${slug}:${id}`;
}

/** null for a bare (local) id. */
export function split(id: string): { slug: string; id: string } | null {
  const m = typeof id === "string" ? SLUG.exec(id) : null;
  return m ? { slug: m[1], id: m[2] } : null;
}

const str = (x: unknown): x is string => typeof x === "string";
const nsIf = (slug: string, x: unknown) => (str(x) ? ns(slug, x) : undefined);
const arr = (x: unknown): any[] => (Array.isArray(x) ? x : []);
const obj = (x: unknown): any => (x && typeof x === "object" && !Array.isArray(x) ? x : null);

/** Only http(s), without spaces; a machine's own localhost is marked, since this Mac can't open it. */
export function checkUrl(u: unknown): { url?: string; remoteLocal?: true } {
  if (!str(u) || !/^https?:\/\/[^\s]+$/i.test(u)) return {};
  let host = "";
  try {
    host = new URL(u).hostname.toLowerCase();
  } catch {
    return {};
  }
  return loopback(host) ? { url: u, remoteLocal: true } : { url: u };
}

/** A host that, opened on this Mac, reaches this Mac: localhost, 127/8, ::1, the unspecified addresses. */
export function loopback(host: string): boolean {
  const h = host.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  return h === "localhost" || h.endsWith(".localhost") || /^127(\.\d{1,3}){3}$/.test(h) || h === "0.0.0.0" || h === "::1" || h === "::" || /^::ffff:(127\.|7f)/.test(h);
}

// ---- objects --------------------------------------------------------------------

/** An Agent from a machine: namespaced, tagged, its terminal for display only. */
export function remoteAgent(a: any, slug: string): any {
  const o = obj(a);
  if (!o || !str(o.id)) return null;
  const out = { ...o, id: ns(slug, o.id), terminal: str(o.terminal) ? `${slug}/${o.terminal}` : `${slug}/`, machine: slug };
  if (obj(o.worktree)) out.worktree = { ...o.worktree, id: nsIf(slug, o.worktree.id) };
  // A queued message's images are files on that machine: placeholders here, never a local path.
  if (Array.isArray(o.queued)) out.queued = o.queued.map((q: any) => (obj(q) ? { ...q, images: arr(q.images).map(() => "") } : q));
  // Of Shepherd's threads only a project's leader lives on a machine (leaders.ts): nothing there can look like another.
  const lead = obj(o.thread);
  if (out.role === "bot" && lead?.kind === "project" && str(lead.project) && lead.project) out.thread = { kind: "project", project: lead.project };
  else {
    if (out.role === "bot") delete out.role;
    delete out.thread;
  }
  // Its worker names it; one that a Mac's Shepherd started names that Mac.
  if (str(o.by) && !o.by.startsWith("hub:")) {
    out.by = ns(slug, o.by);
    // (Taken over by the user, on whichever Mac.)
    if (!o.managed) delete out.dispatched;
  }
  if (Array.isArray(o.asking)) out.asking = o.asking.filter(obj).map((x: any) => ({ ...x, ...(Array.isArray(x.workers) ? { workers: x.workers.filter(str).map((w: string) => ns(slug, w)) } : {}) }));
  const sw = obj(o.swarm);
  if (sw && str(sw.id) && str(sw.name)) out.swarm = { id: ns(slug, sw.id), name: sw.name, ...(sw.quiet === true ? { quiet: true } : {}), ...(str(sw.ask) ? { ask: sw.ask } : {}) };
  else delete out.swarm;
  delete out.machineState;
  return out;
}

export function remoteWorktree(w: any, slug: string): any {
  const o = obj(w);
  if (!o || !str(o.id)) return null;
  const out = { ...o, id: ns(slug, o.id), machine: slug };
  if (o.agentId !== undefined) out.agentId = nsIf(slug, o.agentId);
  return out;
}

export function remoteArchived(a: any, slug: string): any {
  const o = obj(a);
  if (!o || !str(o.id)) return null;
  const out = { ...o, id: ns(slug, o.id), machine: slug };
  if (o.dispatcher !== undefined) out.dispatcher = nsIf(slug, o.dispatcher);
  return out;
}

const num = (x: unknown): number => (typeof x === "number" && Number.isFinite(x) ? x : 0);
const numIf = (x: unknown) => (typeof x === "number" && Number.isFinite(x) ? x : undefined);
const objs = (x: unknown): any[] => arr(x).filter(obj);
const KINDS = new Set(["brief", "done", "reply", "monitor"]);

/** A swarm that runs on a machine: its members are that machine's agents. */
export function remoteSwarm(s: any, slug: string): any {
  const o = obj(s);
  if (!o || !str(o.id) || !str(o.coordinator)) return null;
  const ask = obj(o.ask);
  return {
    id: ns(slug, o.id),
    machine: slug,
    title: str(o.title) ? o.title : "Swarm",
    goal: str(o.goal) ? o.goal : "",
    status: o.status === "paused" || o.status === "done" ? o.status : "active",
    createdMs: num(o.createdMs),
    updatedMs: num(o.updatedMs),
    endedMs: numIf(o.endedMs),
    summary: str(o.summary) ? o.summary : undefined,
    coordinator: ns(slug, o.coordinator),
    seq: num(o.seq),
    members: objs(o.members)
      .filter((m) => str(m.name))
      .map((m) => ({
        name: m.name,
        type: str(m.type) ? m.type.slice(0, 40) : undefined,
        agent: nsIf(slug, m.agent),
        removed: m.removed === true || undefined,
        heard: numIf(m.heard),
        last: obj(m.last) && str(m.last.text) ? { seq: num(m.last.seq), ms: num(m.last.ms), text: m.last.text } : undefined,
      })),
    // (A task's id is its number on that board.)
    tasks: objs(o.tasks)
      .filter((t) => str(t.title) && typeof t.id === "number")
      .map((t) => ({ id: t.id, title: t.title, owner: str(t.owner) ? t.owner : "", doneMs: numIf(t.doneMs), ...(t.dropped === true ? { dropped: true } : {}) })),
    links: objs(o.links)
      .filter((l) => str(l.from) && str(l.to))
      .map((l) => ({ from: l.from, to: l.to, n: num(l.n) })),
    ask: ask && str(ask.from) && str(ask.text) ? { seq: num(ask.seq), from: ask.from, text: ask.text, ...(numIf(ask.of) ? { of: ask.of } : {}) } : undefined,
    stopped: o.stopped === true || undefined,
    stalled: o.stalled === true || undefined,
    behind: str(o.behind) ? String(o.behind).slice(0, 600) : undefined,
  };
}

/** Posts of a machine's board. */
const remotePosts = (r: any, slug: string) => {
  const o = obj(r);
  if (!o || !str(o.id)) return null;
  const posts = objs(o.posts)
    .filter((p) => str(p.from) && str(p.text) && typeof p.seq === "number")
    .map((p) => ({ seq: p.seq, from: p.from, to: arr(p.to).filter(str), text: p.text, ms: num(p.ms), ...(KINDS.has(p.kind) ? { kind: p.kind } : {}) }));
  return { id: ns(slug, o.id), seq: num(o.seq), posts };
};

const list = (f: (x: any, slug: string) => any) => (r: any, slug: string) => arr(r).map((x) => f(x, slug)).filter(Boolean);

/** A chat row: its image paths become cached local files, or "" until fetched (never the remote
 * path). Item ids, `sub.ref` and `workflow.dir` stay as they are. */
export function remoteItem(it: any, x?: Rewrite): any {
  const o = obj(it);
  if (!o) return null;
  if (!Array.isArray(o.imagePaths)) return o;
  const image = x?.image ?? (() => "");
  return { ...o, imagePaths: o.imagePaths.map((p: unknown) => (str(p) ? image(p, o) : "")) };
}

const items = (r: any, x?: Rewrite) => arr(r).map((it) => remoteItem(it, x)).filter(Boolean);
/** `{items, …}` with its rows rewritten. */
const withItems = (r: any, _slug: string, _name: string, x?: Rewrite) => {
  const o = obj(r);
  return o ? { ...o, items: items(o.items, x) } : r;
};
const agentReply: ReplyFn = (r, slug) => remoteAgent(r, slug);
const idEntries = (r: any, slug: string) => arr(r).map((e) => (obj(e) && str(e.id) ? { ...e, id: ns(slug, e.id), machine: slug } : null)).filter(Boolean);
const urlOf = (r: any) => {
  const o = obj(r);
  if (!o || !("url" in o)) return r;
  const u = checkUrl(o.url);
  const out = { ...o, url: u.url };
  if (u.remoteLocal) out.remoteLocal = true;
  else delete out.remoteLocal;
  return out;
};
/** A script's last run: its terminal is an agent of that machine, and its address is checked. */
const scriptsReply = (r: any, slug: string) =>
  arr(r)
    .map((sc) => {
      const o = obj(sc);
      if (!o) return null;
      if (!obj(o.run)) return o;
      const u = checkUrl(o.run.url);
      const run: any = { ...o.run, id: nsIf(slug, o.run.id), url: u.url };
      if (u.remoteLocal) run.remoteLocal = true;
      else delete run.remoteLocal;
      return { ...o, run };
    })
    .filter(Boolean);

// ---- the table ------------------------------------------------------------------

const A = { id: "A" } as const;
const I = (o: Partial<MethodSpec> = {}): MethodSpec => ({ route: "I", params: A, daemon: true, ...o });
const M = (o: Partial<MethodSpec> = {}): MethodSpec => ({ route: "M", daemon: true, ...o });
const F = (o: Partial<MethodSpec> = {}): MethodSpec => ({ route: "F", daemon: true, ...o });
/** By a swarm's id. What it answers is of no use here: the `swarms` event says what changed. */
const T = (o: Partial<MethodSpec> = {}): MethodSpec => I({ params: { id: "T" }, reply: () => null, ...o });
const LOCAL: MethodSpec = { route: "L" };
const HUB = (cli = false): MethodSpec => ({ route: "H", ...(cli ? { cli } : {}) });
const CONTROL: MethodSpec = { route: "control", daemon: true };

/** Said with what an older core's `inspect` gives: it cuts every message, and says nothing of it. */
const OLD_INSPECT =
  "This machine runs an older Shepherd core: messages over 2,000 characters are cut, and --full does nothing there. Tell the user to update Shepherd's core on it. If you need the missing part now, ask the worker for just that part, in messages under 2,000 characters.";

/** No prototype: a name like "constructor" or "__proto__" is no row (deny by default). */
const table = <T>(o: Record<string, T>): Record<string, T> => Object.assign(Object.create(null), o);

export const METHODS: Record<string, MethodSpec> = table({
  hello: { route: "L", cli: true },
  "agents.list": F({ reply: list(remoteAgent) }),
  "agents.create": M({ reply: agentReply }),
  "agents.send": I(),
  "agents.keys": I(),
  "agents.cycleMode": I(),
  "agents.setMode": I(),
  "agents.setEffort": I(),
  "agents.goal": I(),
  "agents.setPlan": I(),
  "agents.stopShells": I(),
  "agents.rewind": I(),
  "agents.interrupt": I(),
  "agents.stop": I(),
  "agents.resume": I({ reply: agentReply }),
  "agents.archive": I(),
  "agents.discard": I(),
  "agents.rename": I(),
  "agents.seen": I(),
  "agents.rest": I(),
  "agents.unread": I(),
  "agents.pin": I(),
  "agents.resumeAt": I(),
  "agents.queue": I(),
  "agents.unqueue": I(),
  "agents.sendQueued": I(),
  "agents.put": I(),
  "agents.putChunk": I(),
  "agents.screen": I(),
  "agents.fork": I({ reply: agentReply }),
  "agents.commands": I(),
  "agents.search": F({ reply: idEntries }),
  "agents.answer": I({ cli: true, prefix: true }),
  "agents.inspect": I({ cli: true, prefix: true, reply: (r, slug) => (obj(r) && str(r.id) ? { ...r, id: ns(slug, r.id), machine: slug, ...("shortened" in r ? {} : { shortened: OLD_INSPECT }) } : r) }),
  "files.list": I(),
  "files.read": I(),
  // A picture or a PDF for the viewer: the hub asks for its pages and hands the app a copy here.
  "files.page": CONTROL,
  "files.show": HUB(),
  // The browser pane: a machine's listening ports, a page of a project there.
  "web.ports": I(),
  "web.page": I(),
  // The architecture page: a project's map, and what the agent's work touched of it. (Its ids are
  // block names, not agents'.)
  "arch.get": I(),
  "arch.request": I(),
  "arch.owners": I(),
  "arch.folder": M(),
  "arch.ask": M(),
  "arch.last": LOCAL,
  "arch.keep": LOCAL,
  // Where the app finds an address of an agent's machine: forwarded here when it isn't this Mac's.
  "web.open": HUB(),
  "chat.open": I({
    reply: (r, slug, name, x) => {
      const o = withItems(r, slug, name, x);
      return obj(o) && o.agent ? { ...o, agent: remoteAgent(o.agent, slug) } : o;
    },
  }),
  "chat.page": I({ reply: withItems }),
  "chat.around": I({ reply: withItems }),
  // Chat item ids, as `items` carry them: not namespaced.
  "chat.users": I({ reply: (r) => r }),
  "chat.later": I({ reply: withItems }),
  "chat.close": I(),
  "chat.output": I({ params: { id: "A" } }),
  "chat.markdown": I(),
  "chat.copy": { route: "X", params: A },
  "chat.subagent": I({
    reply: (r, slug, name, x) => {
      const o = withItems(r, slug, name, x);
      return obj(o) && str(o.key) ? { ...o, key: ns(slug, o.key) } : o;
    },
  }),
  "chat.subagent.page": I({ params: { key: "K" }, reply: withItems }),
  "chat.subagent.close": I({ params: { key: "K" } }),
  // The hub maps streams itself (§7.4): `reply` is never used for term.attach.
  "term.attach": I(),
  "term.input": I({ params: { stream: "S" } }),
  "term.resize": I({ params: { stream: "S" } }),
  "term.focus": I({ params: { stream: "S" } }),
  "term.detach": I({ params: { stream: "S" } }),
  "projects.list": M({ cli: true }),
  "projects.recent": M(),
  "projects.promote": M(),
  "routines.list": LOCAL,
  "routines.save": LOCAL,
  "routines.remove": LOCAL,
  "routines.run": LOCAL,
  // Shepherd's nightly dream: the bot lives on this Mac.
  "dream.get": LOCAL,
  "dream.set": LOCAL,
  "dream.run": LOCAL,
  // Swarms: each runs whole on one machine, its members that machine's agents (the hub keeps each
  // machine's list as its events say, and never asks for it to answer the app).
  "swarms.list": F({ reply: list(remoteSwarm) }),
  // By the agent that is to coordinate it, or by `machine` for one in a new chat.
  "swarm.start": M({
    params: { agent: "A" },
    keep: ["agent", "create", "task", "images", "mid", "models"],
    reply: (r, slug) => (obj(r) ? { swarm: remoteSwarm(r.swarm, slug) ?? undefined, agent: remoteAgent(r.agent, slug) } : null),
  }),
  "swarm.board": T({ reply: remotePosts }),
  "swarm.post": T(),
  "swarm.dismiss": T(),
  "swarm.pause": T(),
  "swarm.resume": T(),
  "swarm.end": T(),
  "swarm.remove": T(),
  // `ade swarm …` reaches the core of the machine it runs on, by its own socket: never forwarded.
  "cli.swarm": { route: "L", cli: true },
  "scripts.list": I({ reply: scriptsReply }),
  "scripts.run": I({ reply: (r, slug) => remoteAgent(urlOf(r), slug) }),
  "clis.installed": M(),
  "worktrees.list": F({ cli: true, reply: list(remoteWorktree) }),
  "worktrees.branches": M({ cli: true }),
  "worktrees.cleanup": M(),
  "worktrees.pullRequest": M(),
  "worktrees.diff": I({ params: { id: "W" } }),
  "worktrees.merge": I({ params: { id: "W" } }),
  "worktrees.setup": I({ params: { id: "W" } }),
  "worktrees.remove": I({ params: { id: "W" } }),
  "changes.diff": I(),
  "turns.list": I(),
  "turns.restore": I(),
  "git.state": I(),
  "git.commit": I(),
  "git.push": I(),
  "git.discard": I(),
  "git.pr": I({ reply: urlOf }),
  "git.createPr": I({ reply: urlOf }),
  "archive.list": F({ reply: list(remoteArchived) }),
  "archive.restore": I({ params: { id: "R" }, reply: agentReply }),
  "archived.search": F({ reply: idEntries }),
  "sessions.list": M(),
  "sessions.import": M({ reply: agentReply }),
  "sessions.resume": M({ reply: agentReply }),
  "commands.forget": M(),
  "providers.models": M(),
  "providers.efforts": M(),
  "providers.modes": M(),
  "fs.isDir": M(),
  "fs.listDirs": M(),
  "fs.chooseFolder": LOCAL,
  "fs.chooseFiles": LOCAL,
  // The start page's attachments, before there is an agent; it starts agents on this Mac only.
  "files.stage": LOCAL,
  // The first message's files for an agent about to start on a machine.
  "files.stageChunk": M(),
  "fs.apps": LOCAL,
  "fs.fonts": LOCAL,
  "fs.reveal": { route: "X", params: { id: "A", worktree: "W" } },
  "fs.openIn": { route: "X", params: { id: "A", worktree: "W" } },
  "fs.openAt": { route: "X", params: A },
  // Hub → daemon only: the app never asks for a remote file by its path.
  "images.get": CONTROL,
  "images.clear": LOCAL,
  "app.info": LOCAL,
  "hc.install": LOCAL,
  // Shepherd updating itself: this Mac's app (a Linux machine has `ade-core update`).
  "update.status": LOCAL,
  "update.check": LOCAL,
  "update.download": LOCAL,
  "update.apply": LOCAL,
  "translate.text": LOCAL,
  "translate.sent": LOCAL,
  "translate.state": LOCAL,
  "translate.setKey": LOCAL,
  "translate.models": LOCAL,
  "prefs.get": LOCAL,
  "prefs.set": LOCAL,
  "bot.ensure": LOCAL,
  // Shepherd's threads live on this Mac, with the bot.
  "threads.list": LOCAL,
  "inbox.decisions": LOCAL,
  "agents.managed": LOCAL,
  "agents.handOver": LOCAL,
  "agents.release": LOCAL,
  "inbox.markDecision": LOCAL,
  "threads.create": LOCAL,
  "threads.archive": LOCAL,
  "threads.stopAsk": LOCAL,
  // Project instructions: the user's, kept with the bot.
  "projects.rules": LOCAL,
  "projects.setRules": LOCAL,
  "projects.answerRule": LOCAL,
  "projects.notes": LOCAL,
  "cli.rules": { route: "L", cli: true },
  "cli.suggestRule": { route: "L", cli: true },
  "cli.threads": { route: "L", cli: true },
  "cli.threadRead": { route: "L", cli: true },
  "cli.threadRoute": { route: "L", cli: true },
  "cli.threadSend": { route: "L", cli: true },
  "cli.threadAsk": { route: "L", cli: true },
  "cli.decisions": { route: "L", cli: true },
  "cli.profiles": { route: "L", cli: true },
  "cli.decisionsRead": { route: "L", cli: true },
  "cli.routine": { route: "L", cli: true },
  "cli.memory": { route: "L", cli: true },
  "cli.look": { route: "L", cli: true },
  "cli.today": { route: "L", cli: true },
  "memory.changes": LOCAL,
  "memory.undo": LOCAL,
  "today.get": LOCAL,
  "cli.search": F({ cli: true, reply: idEntries }),
  "bot.overview": F({ cli: true, reply: idEntries }),
  "cli.dispatch": M({
    cli: true,
    keep: ["repo", "scratch", "task", "worktree", "branch", "base", "provider", "model", "title", "profileEffort", "read"],
    reply: (r, slug) => (obj(r) && str(r.id) ? { ...r, id: ns(slug, r.id), machine: slug } : r),
  }),
  "cli.message": I({ cli: true, prefix: true }),
  "cli.archive": I({ cli: true, prefix: true }),
  "machines.list": HUB(true),
  "machines.parse": HUB(),
  "machines.pair": HUB(),
  "machines.remove": HUB(),
  "machines.reconnect": HUB(),
  "machines.rename": HUB(),
  // Machines removed while unreachable: the command that drops this Mac's key there.
  "machines.revokes": HUB(),
  "machines.dismissRevoke": HUB(),
  // A forwarded connection's bytes (forward.ts).
  "net.open": CONTROL,
  "net.read": CONTROL,
  "net.write": CONTROL,
  "net.close": CONTROL,
  "tunnel.hello": CONTROL,
  "tunnel.ping": CONTROL,
  // The phone host answers these itself (phone.ts): no machine has them.
  "push.register": LOCAL,
  "push.unregister": LOCAL,
  "push.front": LOCAL,
  "push.card": LOCAL,
  "tunnel.revokeSelf": CONTROL,
  // Hub → daemon only: this Mac's worktree rules (cleanup, branch prefix).
  "tunnel.upkeep": CONTROL,
});

/** Methods that take `machine` (route M, and the fan-outs' targets are all machines). */
export const takesMachine = (m: string) => METHODS[m]?.route === "M";

// ---- events (daemon → hub → app) -----------------------------------------------------

type EventFn = (d: any, slug: string, name: string, x?: Rewrite) => any;
const idEvent: EventFn = (d, slug) => (obj(d) && str(d.id) ? { ...d, id: ns(slug, d.id) } : undefined);
const streamEvent: EventFn = (d, _slug, _name, x) => {
  const o = obj(d);
  const stream = o && str(o.stream) ? x?.stream?.(o.stream) : undefined;
  return stream ? { ...o, stream } : undefined;
};

/** null: dropped. A function returning undefined drops that one event. */
export const EVENTS: Record<string, EventFn | null> = table<EventFn | null>({
  agents: (d, slug) => {
    const o = obj(d);
    return o ? { ...o, agents: list(remoteAgent)(o.agents, slug) } : undefined;
  },
  // Every swarm of that machine: the hub puts them beside the others'.
  swarms: (d, slug) => (obj(d) && Array.isArray(d.swarms) ? { swarms: list(remoteSwarm)(d.swarms, slug) } : undefined),
  // The app fetches that machine's list again (worktrees.list with its `machine`).
  worktrees: (_d, slug) => ({ machine: slug }),
  turns: idEvent,
  "agent.removed": idEvent,
  "composer.fill": idEvent,
  "chat.items": (d, slug, _name, x) => {
    if (!obj(d) || !str(d.id)) return undefined;
    const rows = items(d.items, x);
    // Each row's place (an older machine sends none): only as long as they are the rows' own.
    const { at, ...rest } = d;
    const placed = Array.isArray(at) && at.length === rows.length && at.every((n) => Number.isInteger(n));
    return { ...rest, id: ns(slug, d.id), items: rows, ...(placed ? { at } : {}) };
  },
  "chat.reset": (d, slug, _name, x) => (obj(d) && str(d.id) ? { ...d, id: ns(slug, d.id), items: items(d.items, x) } : undefined),
  "term.data": streamEvent,
  "term.closed": streamEvent,
  "term.reset": streamEvent,
  // Not forwarded: it becomes Machine.hcConnected.
  connection: null,
  // The daemon runs none.
  routines: null,
  reminder: null,
  memory: null,
  today: null,
  notice: (d, slug, name) => (obj(d) && str(d.text) ? { text: `${name}: ${d.text}`, machine: slug } : undefined),
});
