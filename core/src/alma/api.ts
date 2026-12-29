// What Alma's phone app asks its computer, answered with Shepherd's agents: this Mac's and those of
// every machine it reaches, all through the hub. The app's API isn't published; the routes here are
// the ones its sources call for agents, their chats and starting new ones. Anything else is a 404,
// which the app takes as an older computer and leaves that part out.
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, extname } from "node:path";
import type { ChatItem } from "../chat.ts";
import { HARNESSES } from "../providers.ts";
import { isTerminalAgent } from "../remote/phone-api.ts";
import type { Backend, Req, Res, Sock, SockEnd } from "./session.ts";
import { answerOf, askedOn, drawCard, wordsOf, type Answer, type Asked } from "./ask.ts";
import { accessOf, agentPlace, deltaOf, itemsOf, levelOf, placeId, placeOf, queuedOf, SEND_NOW, sessionOf, settingsOf, snapshotOf, todosOf, type Access, type Place, type Snapshot, type WorktreeChoice } from "./shapes.ts";

export interface AlmaHub {
  /** A request as the app makes it; chats are held open apart from the app's (remote/phone.ts's ChatShare). */
  request(m: string, p: any): Promise<any>;
  /** The terminal's input and detach: nothing is answered. */
  notify(m: string, p: any): void;
  machines(): { slug: string; name: string; state?: string; hcConnected?: boolean }[];
  /** Rows a chat's readers were given: an older core's old row isn't new. */
  seen(chat: string): ReadonlySet<string>;
}
export interface AlmaApiOptions {
  hub: AlmaHub;
  name: () => string;
  deviceId: string;
  version: string;
  log: (s: string) => void;
  /** What was asked for already, kept by the host over a restart of the way in: a phone asks again. */
  asked?: { once: Map<string, { at: number; done: Promise<Res> }>; launches: Map<string, { at: number; done: Promise<Res> }> };
  timing?: { tickMs?: number; lingerMs?: number; settleMs?: number; typeMs?: number; emptyMs?: number; backMs?: number; freshMs?: number };
}

const json = (body: unknown, status = 200): Res => ({ status, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const fail = (code: string, message: string, status = 200): Res => json({ error: { code, message } }, status);
const err = (code: string, message: string) => Object.assign(new Error(message), { kind: code });
const str = (x: unknown): x is string => typeof x === "string";
const parse = (b: Buffer): any => {
  try {
    const v = JSON.parse(b.toString("utf8") || "{}");
    return v && typeof v === "object" ? v : {};
  } catch {
    throw err("bad_request", "That isn't JSON.");
  }
};

/** The rows of one chat as the phones hold them, by place: `start` is the first row's, `end` one past
 * the last. The app takes both for offsets in a file. */
interface Chat {
  id: string;
  start: number;
  rows: ChatItem[];
  at: Map<string, number>;
  opening: Promise<void> | null;
  sinks: Set<Follower>;
  linger?: NodeJS.Timeout;
}
interface Follower { sock: Sock; said: { queued: string; todos: string; settings: string } }

const PAGE = 60;
const PAGE_MAX = 400;
const KEPT_MS = 60 * 60_000;
/** As the Mac app's own attachments. */
const UPLOAD_MAX = 25 << 20;
const CHUNK = 512 * 1024;
const IMAGE = /\.(png|jpe?g|gif|webp|heic|heif|bmp|tiff?)$/i;
const MIME: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", heic: "image/heic", heif: "image/heif", bmp: "image/bmp", tif: "image/tiff", tiff: "image/tiff" };

const bare = (x: string) => x.replace(/\s+/g, "");
/** The rows of a message Claude Code put back in its box after a Stop; 0 for a hint, or an empty box. */
export function gaveBack(screen: string, said: string[]): number {
  const lines = screen.split("\n");
  const at = lines.findLastIndex((l) => l.startsWith("❯"));
  const text = at < 0 ? "" : bare(lines[at]!.slice(1));
  if (!text || !said.some((x) => bare(x).startsWith(text))) return 0;
  const end = lines.findIndex((l, i) => i > at && /^\s*[─━]{3,}/.test(l));
  return (end < 0 ? lines.length : end) - at;
}

/** Claude Code's input box, where it holds a hint and not a message of the user's, drawn faint again.
 * herdr-core's screens have no colors, and after Stop the app takes what isn't faint there back into
 * its own box, as the message Claude Code gave back. */
export function dimHint(screen: string, said: string[]): string {
  const lines = screen.split("\n");
  const at = lines.findLastIndex((l) => l.startsWith("❯"));
  if (at < 0 || !bare(lines[at]!.slice(1)) || gaveBack(screen, said)) return screen;
  lines[at] = `❯\x1b[2m${lines[at]!.slice(1)}\x1b[22m`;
  return lines.join("\n");
}

/** A mode's id for the app's two choices, by CLI. */
const MODE_FOR: Record<string, Record<"ask" | "bypass", string>> = {
  claude: { ask: "manual", bypass: "bypassPermissions" },
  codex: { ask: "on-request", bypass: "full-access" },
  agy: { ask: "default", bypass: "always-proceed" },
};
/** The same as a running agent's mode is named. */
const LABEL_FOR: Record<string, Record<"ask" | "bypass", string>> = {
  claude: { ask: "Manual", bypass: "Bypass permissions" },
  codex: { ask: "Ask for approval", bypass: "Full Access" },
  agy: { ask: "Request review", bypass: "Always proceed" },
};
/** How a message of the core's, or of another agent's, starts. */
const NOTE = /^\s*(\[(ADE\]|From )|<shepherd-)/;
const PI_ASKS = "Pi works without asking and has no setting for it. Choose Full access.";
/** What the app shows of Alma that Shepherd has no part in: its buttons go. (An agent's own terminal page stays.) */
const HIDDEN = ["bots", "boards", "legion", "goals", "scheduledSend", "promptOptimize", "ship", "git", "browser", "outputs", "simulator", "terminal"];
/** After a Stop the app presses again by itself, twice, while the screen looks busy. Codex quits on a second. */
const STOP_MS = 8_000;
/** A question that took another's place just now: a tap meant for the other may be on its way. */
const FRESH_MS = 1_000;
/** A question that went is still what a tap this late was for. */
const GONE_MS = 3_000;
/** An answer in words comes in steps. Cut off or refused on the way, what is left of it would choose something else. */
const CUT_MS = 10_000;
const REFUSED_MS = 1_500;
/** An upload whose next piece never comes. */
const UPLOAD_MS = 10 * 60_000;
const changed = () => err("prompt", "The question changed. Look at it again before you answer.");
/** Antigravity's plan waits with its input open: words go to it at once, as the Mac's composer has it. */
const planWaits = (a: any) => a.provider === "agy" && (a.state === "blocked" || a.state === "done") && /^Approve plan\b/i.test(a.statusMsg ?? "");
const nameOf = (a: any): string => a.providerLabel || a.provider;

/** The question a phone's chat page last read. `asked`: null where its keys can't be told apart, and go as they are. */
interface Look { asked: Asked | null; question: string; since: number; read: number; inPlace: boolean; answered?: boolean; gone?: number }

export class AlmaApi implements Backend {
  #o: AlmaApiOptions;
  #hub: AlmaHub;
  #agents = new Map<string, any>();
  #loaded: Promise<void> | null = null;
  #projects: { machine: string; path: string; name?: string; real?: string; git?: boolean }[] = [];
  #projectsAt = 0;
  #snap: Snapshot | null = null;
  #watchers = new Map<Sock, { seq: number }>();
  #soon?: NodeJS.Timeout;
  #chats = new Map<string, Chat>();
  /** Keyed requests, run once however often they arrive. */
  #once: Map<string, { at: number; done: Promise<Res> }>;
  #launches: Map<string, { at: number; done: Promise<Res> }>;
  #made = new Set<string>();
  /** A pane the phone was given before it had an agent, and the agent it got. */
  #paneAgent = new Map<string, string>();
  #agentPane = new Map<string, string>();
  #empty = new Map<string, { pane: string; place: Place; label?: string; at: number }>();
  #uploads = new Map<string, { parts: Buffer[]; size: number; timer?: NodeJS.Timeout }>();
  #shown = new Set<string>();
  /** Attachments staged here, on their way to a chat. */
  #staged = new Set<string>();
  #paneNo = 0;
  /** By phone and agent (`#at`): two phones may look at one agent, and each answers what it saw itself. */
  #looks = new Map<string, Look>();
  /** Agents an answer was cut short for, until when. */
  #cut = new Map<string, number>();
  /** Agents a phone last read as a terminal: its keys go there as they are. */
  #asTerminal = new Set<string>();
  #stopped = new Map<string, number>();
  /** By phone and agent: Antigravity's panel over a sub-agent's command was opened (alt+j), and the keys that follow
   * are for it. */
  #panel = new Map<string, number>();
  /** Agents going back to before a message, and who waits for the message. */
  #back = new Map<string, (d: any) => void>();
  /** The mode each CLI starts in by itself, by machine: null for a core that doesn't say. */
  #own = new Map<string, Record<string, string> | null>();
  #prefs: any = {};
  /** The chats of sub-agents held open, let go a while after they were last looked at. */
  #subs = new Map<string, NodeJS.Timeout>();
  #online = true;
  #archived = -1;

  constructor(o: AlmaApiOptions) {
    this.#o = o;
    this.#hub = o.hub;
    this.#once = o.asked?.once ?? new Map();
    this.#launches = o.asked?.launches ?? new Map();
  }

  // ---- the hub's events ----------------------------------------------------------------

  event(ev: string, d: any): void {
    if (!this.#loaded) return; // nobody has asked yet
    switch (ev) {
      case "agents": {
        if (!Array.isArray(d?.agents)) return;
        if (d.agents.some((a: any) => a?.id && !this.#agents.has(a.id))) void this.#sayArchived();
        if (d.full) this.#agents.clear();
        for (const a of d.agents) if (a?.id) this.#took(a);
        return this.#changed();
      }
      case "agent.removed":
        this.#left(String(d?.id));
        return this.#changed();
      case "machines":
        this.#projectsAt = 0;
        void Promise.all([this.#readProjects(), this.#readOwn()]).then(() => this.#changed());
        return this.#sayOnline();
      case "connection":
        return this.#sayOnline(!!d?.connected);
      case "chat.items":
        return this.#rows(d);
      case "chat.reset": {
        const c = this.#chats.get(d?.id);
        if (!c || c.opening) return;
        this.#window(c, d);
        for (const f of c.sinks) f.sock.send(JSON.stringify({ type: "session_changed" }));
      }
    }
  }

  #left(id: string): void {
    this.#agents.delete(id);
    for (const m of [this.#stopped, this.#cut, this.#made]) m.delete(id);
    for (const m of [this.#looks, this.#asTerminal, this.#panel]) for (const k of [...m.keys()]) if (k.endsWith(` ${id}`)) m.delete(k);
    this.#paneAgent.delete(this.#paneOf(id));
    this.#agentPane.delete(id);
    this.#drop(id);
    void this.#sayArchived();
  }

  gone(phone: string): void {
    for (const [k, l] of this.#looks) if (l.asked?.typing && k.startsWith(`${phone} `)) this.#cut.set(k.slice(phone.length + 1), Date.now() + CUT_MS);
    for (const m of [this.#looks, this.#asTerminal, this.#panel]) for (const k of [...m.keys()]) if (k.startsWith(`${phone} `)) m.delete(k);
  }
  #at(phone: string, agent: string): string {
    return `${phone} ${agent}`;
  }

  /** How many chats are archived: the app has its Archive only once it heard. */
  async #sayArchived(to?: Sock): Promise<void> {
    if (!this.#watchers.size) return;
    const list = await this.#hub.request("archive.list", {}).catch(() => null);
    if (!Array.isArray(list)) return;
    const said = JSON.stringify({ type: "archived", count: list.length });
    if (to) to.send(said);
    if (list.length === this.#archived) return;
    this.#archived = list.length;
    for (const s of this.#watchers.keys()) if (s !== to) s.send(said);
  }

  /** The message of a chat going back is the app's: it sends it again itself. */
  takes(d: any): boolean {
    const f = this.#back.get(String(d?.id));
    f?.(d);
    return !!f;
  }

  stop(): void {
    clearTimeout(this.#soon);
    for (const u of this.#uploads.values()) clearTimeout(u.timer);
    this.#uploads.clear();
    for (const [key, t] of this.#subs) {
      clearTimeout(t);
      this.#hub.request("chat.subagent.close", { key }).catch(() => {});
    }
    this.#subs.clear();
    for (const w of [...this.#watchers.keys()]) w.close(1001, "Going away");
    for (const id of [...this.#chats.keys()]) this.#drop(id);
  }

  #took(a: any): void {
    this.#agents.set(a.id, a);
    const c = this.#chats.get(a.id);
    if (!c) return;
    for (const f of c.sinks) this.#tellState(f, a);
    // Its chat is on the phone's screen: the turn that just ended was seen.
    if (c.sinks.size && a.unread && a.state !== "working") this.#seen(a.id);
  }

  #seen(id: string): void {
    this.#hub.request("agents.seen", { id }).catch(() => {});
  }

  async #load(): Promise<void> {
    this.#loaded ??= (async () => {
      this.#online = this.#reaches();
      const [list] = await Promise.all([this.#hub.request("agents.list", {}), this.#readProjects(), this.#readOwn(), this.#readPrefs()]);
      for (const a of Array.isArray(list) ? list : []) if (a?.id && !this.#agents.has(a.id)) this.#agents.set(a.id, a);
    })().catch((e) => {
      this.#loaded = null;
      throw e;
    });
    return this.#loaded;
  }

  async #readPrefs(): Promise<any> {
    this.#prefs = (await this.#hub.request("prefs.get", {}).catch(() => null)) ?? this.#prefs;
    return this.#prefs;
  }
  #worktrees(): Record<string, WorktreeChoice> {
    return this.#prefs.almaWorktrees ?? {};
  }

  async #readOwn(): Promise<void> {
    await Promise.all(
      this.#hub.machines().map(async (m) => {
        if (this.#own.has(m.slug) || (m.slug !== "local" && m.state && m.state !== "online")) return;
        const r = await this.#hub.request("providers.modes", { machine: m.slug }).catch(() => undefined);
        if (r === undefined) return;
        const own = Object.fromEntries(Object.entries(r ?? {}).flatMap(([k, v]: [string, any]) => (str(v?.own) ? [[k, v.own]] : [])));
        this.#own.set(m.slug, Object.keys(own).length ? own : null);
      }),
    );
  }

  /** Whether any agent can be reached: herdr-core is up here, or a machine is. */
  #reaches(here?: boolean): boolean {
    const all = this.#hub.machines();
    const mac = here ?? all.find((m) => m.slug === "local")?.hcConnected !== false;
    return mac || all.some((m) => m.slug !== "local" && m.state === "online");
  }
  #sayOnline(here?: boolean): void {
    const now = this.#reaches(here);
    if (now === this.#online) return;
    this.#online = now;
    const more = now ? {} : { reason: "herdr-core isn't running on this Mac." };
    if (now) this.#snap = this.#snapshot();
    for (const [s, w] of this.#watchers) {
      s.send(JSON.stringify({ type: "herdr", online: now, ...more }));
      // The app dropped its list when it heard.
      if (now) s.send(JSON.stringify({ type: "snapshot", seq: ++w.seq, snapshot: this.#snap }));
    }
  }

  async #readProjects(): Promise<void> {
    if (Date.now() - this.#projectsAt < 60_000) return;
    this.#projectsAt = Date.now();
    const lists = await Promise.all(
      this.#hub.machines().map(async (m) => {
        if (m.slug !== "local" && m.state && m.state !== "online") return [];
        const r = await this.#hub.request("projects.list", { machine: m.slug }).catch(() => []);
        return (Array.isArray(r) ? r : []).filter((p) => str(p?.path)).map((p) => ({ machine: m.slug, path: p.path as string, name: p.name, real: p.real, git: p.git === true }));
      }),
    );
    this.#projects = lists.flat();
  }

  // ---- the agent list --------------------------------------------------------------------

  #snapshot(): Snapshot {
    // One going back to before a message shows a menu of its CLI's on the way: ours to answer, not the user's.
    const agents = [...this.#agents.values()].map((a) => (this.#back.has(a.id) ? { ...a, state: "working", prompt: null } : a));
    return snapshotOf({
      agents,
      machines: this.#hub.machines(),
      projects: this.#projects,
      version: this.#o.version,
      made: this.#made,
      own: (machine, provider) => this.#own.get(machine)?.[provider],
      worktrees: this.#worktrees(),
      pane: (id) => this.#paneOf(id),
      empty: [...this.#empty.values()],
    });
  }
  #paneOf(id: string): string {
    return this.#agentPane.get(id) ?? id;
  }

  /** The app shows some picks at once, before they hold: this agent's row again, as it is. */
  #again(id: string): void {
    const t = setTimeout(() => {
      const pane = this.#snapshot().panes.find((p) => p.pane_id === this.#paneOf(id));
      if (!pane) return;
      for (const [s, w] of this.#watchers) s.send(JSON.stringify({ type: "snapshot_delta", seq: ++w.seq, lists: { panes: { upsert: [pane] } } }));
    }, (this.#o.timing?.settleMs ?? 100) * 8);
    t.unref?.();
  }

  /** Several changes at once are one frame to the phone. */
  #changed(): void {
    if (!this.#watchers.size || this.#soon) return;
    this.#soon = setTimeout(() => {
      this.#soon = undefined;
      const next = this.#snapshot();
      const d = this.#snap && deltaOf(this.#snap, next);
      this.#snap = next;
      if (!d) return;
      for (const [s, w] of this.#watchers) s.send(JSON.stringify({ type: "snapshot_delta", seq: ++w.seq, ...d }));
    }, this.#o.timing?.settleMs ?? 100);
    this.#soon.unref?.();
  }

  #watch(s: Sock): SockEnd {
    let gone = false;
    void this.#load().then(
      () => {
        if (gone) return;
        void this.#readProjects().then(() => this.#changed());
        // All watchers hold the same snapshot: what is waiting to go out goes with this one.
        if (!this.#watchers.size || !this.#snap) this.#snap = this.#snapshot();
        this.#watchers.set(s, { seq: 1 });
        s.send(JSON.stringify({ type: "snapshot", seq: 1, snapshot: this.#snap }));
        if (!this.#online) s.send(JSON.stringify({ type: "herdr", online: false, reason: "herdr-core isn't running on this Mac." }));
        void this.#sayArchived(s);
      },
      (e) => s.close(1011, String(e?.message ?? e).slice(0, 100)),
    );
    return {
      closed: () => {
        gone = true;
        this.#watchers.delete(s);
      },
    };
  }

  /** The agent behind a pane; a terminal is none. */
  #agent(pane: unknown): any {
    const p = String(pane ?? "");
    const id = this.#paneAgent.get(p) ?? p;
    const a = this.#agents.get(id);
    if (!a || isTerminalAgent(a)) throw err("pane_not_found", "That chat is gone.");
    return a;
  }

  // ---- chats -----------------------------------------------------------------------------

  #window(c: Chat, r: any): void {
    c.rows = (Array.isArray(r?.items) ? r.items : []).slice();
    c.start = Number(r?.more) || 0;
    this.#index(c);
  }
  #index(c: Chat): void {
    c.at = new Map(c.rows.map((it, i) => [it.id, i]));
  }

  async #chat(id: string): Promise<Chat> {
    let c = this.#chats.get(id);
    if (!c) {
      const fresh: Chat = (c = { id, start: 0, rows: [], at: new Map(), opening: null, sinks: new Set() });
      this.#chats.set(id, fresh);
      fresh.opening = this.#hub.request("chat.open", { id }).then(
        (r) => {
          this.#window(fresh, r);
          fresh.opening = null;
        },
        (e) => {
          if (this.#chats.get(id) === fresh) this.#chats.delete(id);
          throw e;
        },
      );
    }
    if (c.opening) await c.opening;
    this.#linger(c);
    return c;
  }

  /** A chat nobody follows is let go a while later: the app comes back to one often. */
  #linger(c: Chat): void {
    clearTimeout(c.linger);
    if (c.sinks.size) return;
    c.linger = setTimeout(() => {
      if (c.sinks.size || this.#chats.get(c.id) !== c) return;
      this.#chats.delete(c.id);
      this.#hub.request("chat.close", { id: c.id }).catch(() => {});
    }, this.#o.timing?.lingerMs ?? 60_000);
    c.linger.unref?.();
  }

  #drop(id: string): void {
    const c = this.#chats.get(id);
    if (!c) return;
    this.#chats.delete(id);
    clearTimeout(c.linger);
    for (const f of [...c.sinks]) f.sock.close(4404, "pane_not_found");
    this.#hub.request("chat.close", { id }).catch(() => {});
  }

  #rows(d: any): void {
    const c = this.#chats.get(d?.id);
    if (!c || c.opening || !Array.isArray(d.items)) return;
    const places: unknown[] | undefined = Array.isArray(d.at) && d.at.length === d.items.length ? d.at : undefined;
    const seen = this.#hub.seen(c.id);
    const out: ChatItem[] = [];
    d.items.forEach((it: ChatItem, i: number) => {
      const held = c.at.get(it.id);
      if (held !== undefined) c.rows[held] = it;
      // An old row, from before what the phone holds.
      else if (places ? Number(places[i]) < c.start + c.rows.length : seen.has(it.id)) return;
      else {
        c.at.set(it.id, c.rows.length);
        c.rows.push(it);
      }
      out.push(it);
    });
    if (!out.length) return;
    const msg = JSON.stringify({ type: "items", items: this.#items(out), end: c.start + c.rows.length });
    for (const f of c.sinks) f.sock.send(msg);
  }

  #items(rows: ChatItem[]): unknown[] {
    for (const it of rows) for (const p of ("imagePaths" in it && it.imagePaths) || []) if (p) this.#shown.add(p);
    return rows.flatMap(itemsOf);
  }

  async #page(q: URLSearchParams): Promise<Res> {
    let a: any;
    try {
      a = this.#agent(q.get("pane"));
    } catch (e: any) {
      // Its tab is there, its agent isn't yet.
      return fail(this.#empty.has(q.get("pane") ?? "") ? "no_agent_session" : "pane_not_found", e.message);
    }
    const c = await this.#chat(a.id);
    const n = (k: string) => (q.has(k) && Number.isFinite(Number(q.get(k))) ? Number(q.get(k)) : null);
    const limit = Math.max(1, Math.min(PAGE_MAX, n("limit") ?? PAGE));
    const end = () => c.start + c.rows.length;
    const since = n("since");
    const to = Math.min(n("before") ?? end(), end());
    let from = since !== null && since <= end() && since >= c.start ? since : Math.max(0, to - limit);
    while (from < c.start && c.rows.length) {
      const r = await this.#hub.request("chat.page", { id: c.id, limit: Math.max(PAGE, c.start - from), before: c.rows[0]!.id });
      const got: ChatItem[] = (Array.isArray(r?.items) ? r.items : []).filter((it: ChatItem) => !c.at.has(it.id));
      // No further back than Shepherd holds: the chat starts here.
      if (!got.length) {
        from = c.start;
        break;
      }
      c.rows = [...got, ...c.rows];
      c.start = Math.max(0, c.start - got.length);
      this.#index(c);
    }
    from = Math.min(from, to);
    const none = since === null && from >= to && from > 0;
    return json({
      page: { items: this.#items(c.rows.slice(from - c.start, to - c.start)), start: none ? 0 : from, end: to },
      session_id: a.id,
      queued: queuedOf(a),
      todos: todosOf(a),
      settings: settingsOf(a),
    });
  }

  #follow(q: URLSearchParams, s: Sock): SockEnd {
    const f: Follower = { sock: s, said: { queued: "", todos: "", settings: "" } };
    let chat: Chat | null = null;
    let gone = false;
    let tick: NodeJS.Timeout | undefined;
    void (async () => {
      await this.#load();
      const a = this.#agent(q.get("pane"));
      const c = await this.#chat(a.id);
      if (gone) return;
      chat = c;
      c.sinks.add(f);
      clearTimeout(c.linger);
      const end = () => c.start + c.rows.length;
      const from = Number(q.get("from"));
      if (from > end()) return s.send(JSON.stringify({ type: "session_changed" }));
      // The last few again: one may have changed between the page and this.
      const rows = c.rows.slice(Math.max(0, Math.min(from, end() - 12) - c.start));
      s.send(JSON.stringify({ type: "items", items: this.#items(rows), end: end() }));
      this.#tellState(f, a);
      const say = () => s.send(JSON.stringify({ type: "tick", end: end() }));
      say();
      tick = setInterval(say, this.#o.timing?.tickMs ?? 10_000);
      tick.unref?.();
      if (a.unread) this.#seen(a.id);
    })().catch((e) => s.close(4404, e?.kind ?? "error"));
    return {
      closed: () => {
        gone = true;
        clearInterval(tick);
        chat?.sinks.delete(f);
        if (chat && this.#chats.get(chat.id) === chat) this.#linger(chat);
      },
    };
  }

  /** What waits, the to-dos and the model, when they changed. */
  #tellState(f: Follower, a: any): void {
    const now = { queued: queuedOf(a), todos: todosOf(a), settings: settingsOf(a) };
    for (const k of ["queued", "todos", "settings"] as const) {
      const said = JSON.stringify(now[k]);
      if (f.said[k] === said) continue;
      f.said[k] = said;
      f.sock.send(JSON.stringify({ type: k, [k]: now[k] }));
    }
  }

  // ---- sockets ----------------------------------------------------------------------------

  socket(path: string, s: Sock): SockEnd | null {
    const u = new URL(path, "http://x");
    if (u.pathname === "/ws/herdr") return this.#watch(s);
    if (u.pathname === "/ws/herdr/chat") return this.#follow(u.searchParams, s);
    // Alma's own chats and questions: open, and nothing ever comes. Refused, the app would keep
    // dialing and say the computer is offline.
    if (u.pathname === "/ws/threads" || u.pathname === "/ws/handoff/user-questions" || u.pathname === "/ws/handoff/tool-approvals") return { closed() {} };
    return null;
  }

  // ---- requests ---------------------------------------------------------------------------

  async http(r: Req): Promise<Res> {
    const key = r.headers["x-alma-idempotency-key"];
    if (!key) return this.#route(r);
    const first = this.#once.get(key);
    if (first) return first.done;
    this.#forget(this.#once);
    const done = this.#route(r);
    const mine = { at: Date.now(), done };
    this.#once.set(key, mine);
    // One that failed did nothing: asked again, it is tried again.
    const failed = () => this.#once.get(key) === mine && this.#once.delete(key);
    done.then((x) => (x.status >= 400 || String(x.body ?? "").startsWith('{"error"')) && failed(), failed);
    return done;
  }

  #forget(m: Map<string, { at: number }>): void {
    const old = Date.now() - KEPT_MS;
    for (const [k, v] of m) if (v.at < old) m.delete(k);
  }

  async #route(r: Req): Promise<Res> {
    const u = new URL(r.path, "http://x");
    const q = u.searchParams;
    try {
      switch (`${r.method} ${u.pathname}`) {
        case "GET /api/health":
          return json({ status: "ok", name: this.#o.name(), deviceId: this.#o.deviceId, display: false, version: this.#o.version });
        // Alma's own chats, models and projects: this computer has none, and the app needs no tab for them.
        case "GET /api/settings":
          return json({ general: { almaEnabled: false, herdrEnabled: true, hiddenFeatures: HIDDEN } });
        // Only Alma's own servers can reach its app while it is closed.
        case "POST /api/mobile/push-devices":
          return json({ pushCapable: false, pushBlocked: "relay" });
        case "GET /api/models":
          return json({ data: [] });
        case "GET /api/threads":
        case "GET /api/workspaces":
        case "GET /api/thread-labels":
          return json([]);
        case "GET /api/herdr/info":
          return json({ online: this.#reaches() });
        case "GET /api/herdr/agents":
          return json({ installed: HARNESSES, accounts: [] });
        case "POST /api/herdr/rpc": {
          await this.#load();
          const b = parse(r.body);
          return json({ result: (await this.#rpc(String(b.method ?? ""), b.params ?? {}, r.phone ?? "", r.headers["x-alma-idempotency-key"])) ?? {} });
        }
        case "GET /api/herdr/chat":
          await this.#load();
          return await this.#page(q);
        case "GET /api/herdr/chat/turns": {
          await this.#load();
          const users = await this.#hub.request("chat.users", { id: this.#agent(q.get("pane")).id });
          return json({ turns: (users?.users ?? []).map((x: any) => ({ id: x.id, text: x.text })) });
        }
        case "GET /api/herdr/subagent":
          await this.#load();
          return await this.#subagent(q);
        case "GET /api/herdr/pins":
          await this.#load();
          return this.#pins();
        case "PUT /api/herdr/pins":
          await this.#load();
          return await this.#pin(parse(r.body));
        case "PUT /api/herdr/worktree-settings":
          await this.#load();
          return await this.#setWorktree(parse(r.body));
        case "POST /api/herdr/permission-mode":
          await this.#load();
          return await this.#permit(parse(r.body));
        case "GET /api/herdr/rewind/points":
          await this.#load();
          return await this.#points(q);
        case "POST /api/herdr/rewind":
          await this.#load();
          return await this.#rewind(parse(r.body));
        case "POST /api/herdr/cancel-resume": {
          await this.#load();
          await this.#hub.request("agents.resumeAt", { id: this.#agent(parse(r.body).pane_id).id, at: null });
          return json({});
        }
        case "POST /api/herdr/resume-now": {
          await this.#load();
          const b = parse(r.body);
          const a = this.#agent(b.pane_id);
          const text = str(b.text) && b.text.trim() ? b.text : "continue";
          if (b.send !== false) await this.#hub.request(a.state === "working" ? "agents.queue" : "agents.send", { id: a.id, text });
          await this.#hub.request("agents.resumeAt", { id: a.id, at: null });
          return json({});
        }
        case "POST /api/herdr/branch":
          await this.#load();
          return await this.#branch(parse(r.body));
        case "GET /api/herdr/search": {
          await this.#load();
          const hits = await this.#hub.request("agents.search", { q: q.get("q") ?? "" });
          return json({ hits: (Array.isArray(hits) ? hits : []).map((h: any) => ({ pane: this.#paneOf(String(h.id)), snippet: String(h.snippet ?? "") })) });
        }
        case "GET /api/herdr/archive":
          return await this.#archive();
        case "POST /api/herdr/archive":
          await this.#load();
          return await this.#close(this.#agent(parse(r.body).pane)), json({});
        case "POST /api/herdr/archive/reopen": {
          await this.#load();
          const a = await this.#hub.request("archive.restore", { id: String(parse(r.body).id ?? "") });
          this.#agents.set(a.id, a);
          this.#changed();
          void this.#sayArchived();
          return json({ pane_id: this.#paneOf(a.id) });
        }
        case "GET /api/herdr/commands":
          return await this.#commands(q);
        case "GET /api/herdr/models":
          return await this.#models(q);
        case "POST /api/herdr/launch":
          await this.#load();
          return await this.#launch(parse(r.body));
        case "POST /api/herdr/upload":
          return await this.#upload(q, r);
        case "GET /api/herdr/file":
          return this.#file(q.get("path") ?? "");
        case "GET /api/fs/browse":
          return await this.#browse(q);
      }
    } catch (e: any) {
      this.#o.log(`alma ${r.method} ${u.pathname}: ${e?.message ?? e}`);
      // The app shows the question instead, for one that waits on it.
      return fail(e?.kind === "prompt" ? "agent_blocked" : String(e?.kind ?? "error"), String(e?.message ?? e));
    }
    return json({ error: "not found" }, 404);
  }

  async #rpc(m: string, p: any, phone: string, key?: string): Promise<unknown> {
    switch (m) {
      case "ping":
        return {};
      case "agent.prompt": {
        const a = this.#agent(p.target);
        if (!str(p.text) || !p.text.trim()) throw err("bad_request", "Nothing to send.");
        const text = await this.#carry(p.text, "agents.putChunk", { id: a.id });
        // As the Mac's composer has it: while it works, or behind what waits already, a message waits. A command
        // goes at once, but for those a working Codex or Pi refuses.
        const busy = a.state === "working" || a.queued?.length > 0;
        // What it does next is a turn of its own, to be stopped by itself.
        this.#stopped.delete(a.id);
        const waits = !text.startsWith("/") || ((a.provider === "codex" || a.provider === "pi") && /^\/(model|permissions|thinking)\b/.test(text));
        return this.#hub.request(busy && waits && !planWaits(a) ? "agents.queue" : "agents.send", { id: a.id, text, ...(key ? { mid: key } : {}) });
      }
      case "pane.read": {
        const a = this.#agent(p.pane_id);
        const text = String((await this.#hub.request("agents.screen", { id: a.id })) ?? "").replace(/\n+$/, "");
        // Its terminal page asks for the cursor, or for what scrolled by: that one gets the screen, always.
        const at = this.#at(phone, a.id);
        if (p.cursor === true || p.source === "recent") this.#asTerminal.add(at);
        else {
          this.#asTerminal.delete(at);
          const card = this.#back.has(a.id) ? null : this.#agents.get(a.id)?.prompt;
          const was = this.#looks.get(at);
          const now = Date.now();
          const asked = (card && askedOn(a.provider, card, text)) || null;
          if (card) {
            // As the screen has it: the agent's record may be a moment behind.
            const question = asked && !asked.drawn ? asked.card.question : card.question;
            const same = !!was && bare(was.question) === bare(question);
            // An answer in words under way goes on.
            if (same && asked && was!.asked?.typing) asked.typing = was!.asked.typing;
            this.#looks.set(at, same ? { ...was!, asked, read: now, gone: undefined } : { asked, question, since: now, read: now, inPlace: !!was && !was.answered && now - was.read < GONE_MS });
          } else if (was && now - (was.gone ??= now) > GONE_MS) this.#looks.delete(at);
          if (asked?.drawn) return { read: { pane_id: p.pane_id, text: drawCard(card) } };
        }
        return { read: { pane_id: p.pane_id, text: p.format === "ansi" && a.provider === "claude" && !a.prompt ? dimHint(text, this.#lastSaid(a.id)) : text } };
      }
      case "pane.send_keys":
        return this.#keys(this.#agent(p.pane_id), p.keys, phone);
      case "pane.send_text":
        return this.#type(this.#agent(p.pane_id), String(p.text ?? ""), phone);
      case "pane.get": {
        const a = this.#agent(p.pane_id);
        return { pane: { pane_id: p.pane_id, cwd: a.cwd, foreground_cwd: a.cwd, agent: a.provider, agent_session: sessionOf(a) } };
      }
      case "tab.rename":
        await this.#hub.request("agents.rename", { id: this.#tab(p.tab_id).id, title: String(p.label ?? "") });
        return {};
      case "tab.close": {
        const pane = String(p.tab_id ?? "").replace(/^tab:/, "");
        if (this.#empty.delete(pane)) return this.#changed(), {};
        await this.#close(this.#tab(p.tab_id));
        return {};
      }
      case "workspace.create": {
        const cwd = String(p.cwd ?? "") || homedir();
        return this.#tabIn({ kind: "project", machine: "local", folder: cwd }, str(p.label) ? p.label : undefined);
      }
      case "tab.create": {
        const place = this.#place(p.workspace_id);
        if (place.kind === "project" && str(p.cwd) && p.cwd) place.folder = p.cwd;
        return this.#tabIn(place);
      }
      case "agent.start": {
        const pane = String(p.pane_id ?? "");
        const e = this.#empty.get(pane);
        if (!e) throw err("pane_not_found", "That tab is gone.");
        const a = await this.#create(e.place, { provider: String(p.kind ?? ""), args: p.args, permission: p.permission_mode });
        this.#paneAgent.set(pane, a.id);
        this.#agentPane.set(a.id, pane);
        this.#empty.delete(pane);
        this.#changed();
        return {};
      }
    }
    throw err("unsupported", `Shepherd doesn't do ${m || "that"} from the phone.`);
  }

  /** Archived, as closing it on the Mac does: it can be brought back. */
  async #close(a: any): Promise<void> {
    if (a.swarm?.name === "coordinator") {
      const all = await this.#hub.request("swarms.list", {}).catch(() => []);
      const sw = (Array.isArray(all) ? all : []).find((x: any) => x.coordinator === a.id);
      if (!sw || sw.status !== "done") throw err("swarm_active", "It leads a swarm that isn't finished. End the swarm in Shepherd on your Mac first.");
    }
    await this.#hub.request(a.thread ? "threads.archive" : "agents.archive", { id: a.id });
    // Before it closes a workspace's last chat, the app opens an empty one there to keep the workspace. Ours stay by themselves.
    const id = placeId(agentPlace(a));
    for (const [k, e] of this.#empty) if (placeId(e.place) === id && Date.now() - e.at < 10_000) this.#empty.delete(k);
    this.#changed();
  }

  /** The user's latest messages in a chat the phone holds. */
  #lastSaid(id: string): string[] {
    return (this.#chats.get(id)?.rows ?? []).filter((it) => it.kind === "user").slice(-6).map((it) => (it as { text: string }).text);
  }

  #tab(id: unknown): any {
    return this.#agent(String(id ?? "").replace(/^tab:/, ""));
  }
  #place(id: unknown): Place {
    const p = placeOf(String(id ?? ""));
    if (!p) throw err("workspace_not_found", "That workspace is gone.");
    return p;
  }
  #tabIn(place: Place, label?: string): unknown {
    const pane = `new:${Date.now().toString(36)}${++this.#paneNo}`;
    this.#empty.set(pane, { pane, place, label, at: Date.now() });
    // One that gets no agent (the app's bare terminal) has nothing to show.
    setTimeout(() => this.#empty.delete(pane) && this.#changed(), this.#o.timing?.emptyMs ?? 30_000).unref?.();
    this.#changed();
    return { pane_id: pane, tab_id: `tab:${pane}`, workspace_id: placeId(place) };
  }

  /** Keys, as the app presses them: an answer to the question it read, Stop, or the terminal's own. */
  /** The rest of an answer that was cut short: a Return alone, or words, would answer something else. */
  #uncut(a: any, lone: boolean, phone: string): void {
    if (!lone || !a.prompt) return;
    const now = Date.now();
    // Or its phone is back over another network, before the old connection is known to be gone.
    const elsewhere = [...this.#looks].some(([k, l]) => k.endsWith(` ${a.id}`) && !k.startsWith(`${phone} `) && l.asked?.typing && now - l.asked.typing.ms < CUT_MS);
    if (elsewhere || now < (this.#cut.get(a.id) ?? 0)) throw this.#refuse(a);
  }
  #refuse(a: any): Error {
    this.#cut.set(a.id, Math.max(this.#cut.get(a.id) ?? 0, Date.now() + (this.#o.timing?.freshMs ? this.#o.timing.freshMs * 1.5 : REFUSED_MS)));
    return changed();
  }

  async #keys(a: any, keys: unknown, phone: string): Promise<unknown> {
    const list = (Array.isArray(keys) ? keys : []).filter(str);
    if (!list.length) return {};
    const press = (question?: string) => this.#hub.request("agents.keys", { id: a.id, keys: list, ...(question ? { question } : {}) });
    const now = Date.now();
    const at = this.#at(phone, a.id);
    if (list.includes("alt+j")) this.#panel.set(at, now);
    // The panel's own question may not have been read by anyone yet.
    if (now - (this.#panel.get(at) ?? 0) < 5_000) {
      if (list.includes("esc")) this.#panel.delete(at);
      return press();
    }
    if (list.join() === SEND_NOW.join() && a.queued?.length) {
      // (Tapped twice, or its turn came: it went already.)
      for (const q of a.queued)
        await this.#hub.request("agents.sendQueued", { id: a.id, key: q.key }).catch((e) => {
          if (!/already sent/i.test(e?.message ?? "")) throw e;
        });
      return {};
    }
    const terminal = this.#asTerminal.has(at);
    if (!terminal) {
      this.#uncut(a, list.join() === "enter", phone);
      // The one it read, even when that one is gone by now: the core refuses the answer then.
      // But for Esc once it works again: that is Stop.
      const l = a.state === "working" && !a.prompt && list.join() === "esc" ? undefined : this.#look(a, at, now);
      const q = l?.asked;
      if (q) return this.#answer(a, q, answerOf(q, list, now), () => press(q.typing?.raw && list.join() === "enter" ? undefined : q.card.question));
      if (l) return press(l.question);
      // One is up that this phone hasn't read yet.
      if (a.prompt) throw this.#refuse(a);
    }
    if (list.join() !== "esc") return press();
    if (now - (this.#stopped.get(a.id) ?? 0) < STOP_MS) return terminal ? press() : {};
    if (a.state !== "working") return press();
    this.#stopped.set(a.id, now);
    try {
      // Stop, which knows each CLI's own key.
      return await this.#hub.request("agents.interrupt", { id: a.id });
    } catch (e) {
      this.#stopped.delete(a.id);
      throw e;
    }
  }

  /** The question a phone's answer is for. */
  #look(a: any, at: string, now: number): Look | undefined {
    const l = this.#looks.get(at);
    if (!l) return undefined;
    if (l.inPlace && now - l.since < (this.#o.timing?.freshMs ?? FRESH_MS)) throw this.#refuse(a);
    l.answered = true;
    return l;
  }

  async #answer(a: any, q: Asked, to: Answer, raw: () => Promise<unknown>): Promise<unknown> {
    if (to.do === "wait") return {};
    if (to.do === "raw") return raw();
    const question = q.card.question;
    const ask = q.card.id ? { ask: q.card.id } : {};
    q.typing = undefined;
    if (to.do === "cancel") return this.#hub.request("agents.keys", { id: a.id, keys: ["esc"], question, ...ask });
    return this.#hub.request("agents.keys", { id: a.id, keys: to.keys, option: to.option, question, ...ask, ...(to.text ? { text: to.text } : {}) });
  }

  /** Words typed with no Return after them, as the app's answer to a question goes. */
  async #type(a: any, text: string, phone: string): Promise<unknown> {
    if (!text) return {};
    const at = this.#at(phone, a.id);
    const terminal = this.#asTerminal.has(at);
    if (!terminal) this.#uncut(a, true, phone);
    const l = terminal ? undefined : this.#look(a, at, Date.now());
    if (!l && !terminal && a.prompt) throw this.#refuse(a);
    const q = l?.asked;
    if (q) return this.#answer(a, q, wordsOf(q, text), () => this.#write(a, text));
    if (/^[a-z0-9]$/.test(text)) return this.#keys(a, [text], phone);
    return this.#write(a, text);
  }
  async #write(a: any, text: string): Promise<unknown> {
    // hc's own size for a terminal nobody watches, so the CLI's screen doesn't shrink.
    const { stream } = await this.#hub.request("term.attach", { id: a.id, cols: 200, rows: 120 });
    try {
      this.#hub.notify("term.input", { stream, data: text });
      await new Promise((r) => setTimeout(r, this.#o.timing?.typeMs ?? 250));
    } finally {
      this.#hub.notify("term.detach", { stream });
    }
    return {};
  }

  // ---- starting a chat ----------------------------------------------------------------------

  /** How Shepherd starts a CLI: the user's own picks in New Agent, and what its mode comes to. */
  async #defaults(machine: string, provider: string): Promise<{ model?: string; mode?: string; effort?: string; fast?: boolean; access: Access }> {
    await Promise.all([this.#readPrefs(), this.#readOwn()]);
    const pick = this.#prefs.launch?.[provider] ?? {};
    const mode = str(pick.mode) && pick.mode ? pick.mode : undefined;
    return {
      ...(str(pick.model) && pick.model ? { model: pick.model } : {}),
      ...(str(pick.effort) && pick.effort ? { effort: pick.effort } : {}),
      ...(pick.fast === true ? { fast: true } : {}),
      ...(mode ? { mode } : {}),
      access: provider === "pi" ? "bypass" : mode ? levelOf(mode) : accessOf({ provider }, this.#own.get(machine)?.[provider]),
    };
  }

  /** The mode to start in. What the app sends unasked is the default it was told: that one starts as Shepherd's
   * New Agent would, in the user's own mode. */
  #startMode(place: Place, provider: string, want: unknown, d: { mode?: string; access: Access }): string | undefined {
    if (want !== "ask" && want !== "bypass") return d.mode;
    if (d.mode && want === d.access) return d.mode;
    if (provider === "pi") {
      if (want === "ask") throw err("unsupported", PI_ASKS);
      return d.mode;
    }
    // Said outright, even where the CLI's settings seem to come to the same: a project's own may differ.
    // An older core drops a mode it doesn't know, and the agent would start with whatever its settings give.
    if (want === "ask" && (provider === "claude" || provider === "codex") && !this.#own.get(place.machine)) {
      const name = this.#hub.machines().find((m) => m.slug === place.machine)?.name ?? place.machine;
      throw err("machine_outdated", `Shepherd on ${name} is too old to start ${provider === "codex" ? "Codex" : "Claude Code"} asking every time. Update it there, or choose Full access.`);
    }
    return MODE_FOR[provider]?.[want];
  }

  async #create(place: Place, o: { provider: string; args?: unknown; permission?: unknown; prompt?: string; worktree?: boolean; cwd?: string }): Promise<any> {
    let a: any;
    if (place.kind === "threads") {
      const bot = [...this.#agents.values()].find((x) => x.thread)?.provider ?? "claude";
      if (o.provider && o.provider !== bot) throw err("unsupported", "Shepherd's own threads run on Claude Code. For another agent, start the chat in a project.");
      // The user's picks for New Agent aren't a thread's: only what was chosen here.
      const args = Array.isArray(o.args) ? o.args.map(String) : [];
      const after = (k: string) => (args.includes(k) ? args[args.indexOf(k) + 1] : undefined);
      const [model, effort] = [after("--model"), after("--effort")];
      const mode = o.permission === "ask" || o.permission === "bypass" ? MODE_FOR.claude![o.permission] : undefined;
      a = await this.#hub.request("threads.create", { ...(mode ? { mode } : {}), ...(model ? { model } : {}), ...(effort ? { effort } : {}) });
      if (o.prompt) await this.#hub.request("agents.send", { id: a.id, text: await this.#carry(o.prompt, "agents.putChunk", { id: a.id }) });
    } else {
      if (!(HARNESSES as readonly string[]).includes(o.provider)) throw err("unsupported", `Shepherd starts Claude Code, Codex, Pi and Antigravity, not “${o.provider || "a terminal"}”.`);
      const args = Array.isArray(o.args) ? o.args.map(String) : [];
      const after = (k: string) => (args.includes(k) ? args[args.indexOf(k) + 1] : undefined);
      const d = await this.#defaults(place.machine, o.provider);
      let mode = this.#startMode(place, o.provider, o.permission, d);
      const model = after("--model") ?? (await this.#hasModel(place.machine, o.provider, d.model));
      let effort = after("--effort") ?? (after("--model") ? undefined : d.effort);
      // Pi's level is its mode.
      if (o.provider === "pi") [mode, effort] = [effort ?? mode, undefined];
      const fast = o.provider === "codex" && !!d.fast && !after("--model");
      const setting = this.#worktrees()[placeId(place)];
      let prompt = o.prompt ?? "";
      const files = [...this.#staged].filter((f) => prompt.includes(f));
      if (files.length && place.machine !== "local") prompt = await this.#carry(prompt, "files.stageChunk", { machine: place.machine }, (f, there) => (files[files.indexOf(f)] = there));
      a = await this.#hub.request("agents.create", {
        provider: o.provider,
        cwd: place.kind === "scratch" ? "" : (o.cwd ?? place.folder),
        ...(place.kind === "scratch" ? { scratch: true } : {}),
        ...(place.machine !== "local" ? { machine: place.machine } : {}),
        ...(prompt ? { prompt } : {}),
        ...(files.length ? { files } : {}),
        ...(model ? { model } : {}),
        ...(effort ? { effort } : {}),
        ...(fast ? { fast } : {}),
        ...(mode ? { mode } : {}),
        ...(o.worktree && place.kind === "project" ? { worktree: setting?.base ? { base: setting.base } : {} } : {}),
      });
    }
    if (!a?.id) throw err("error", "The agent didn't start.");
    this.#made.add(a.id);
    if (!this.#agents.has(a.id)) this.#agents.set(a.id, a);
    this.#changed();
    return a;
  }

  /** The user's model, where that machine has it. */
  async #hasModel(machine: string, provider: string, model?: string): Promise<string | undefined> {
    if (!model || machine === "local") return model;
    const all = await this.#hub.request("providers.models", { machine }).catch(() => null);
    return all?.[provider]?.models?.some((x: any) => x.id === model) ? model : undefined;
  }

  /** The app asks again under the same id until it hears how it went: one chat, however often. */
  async #launch(b: any): Promise<Res> {
    const id = String(b.id ?? "");
    if (!id) throw err("bad_request", "A launch needs an id.");
    let l = this.#launches.get(id);
    if (!l) {
      this.#forget(this.#launches);
      const place = this.#place(b.workspace_id);
      const done = this.#create(place, { provider: String(b.agent ?? ""), args: b.args, permission: b.permission_mode, prompt: str(b.prompt) ? b.prompt : "", worktree: b.worktree === true, cwd: str(b.cwd) && b.cwd ? b.cwd : undefined }).then(
        (a) => json({ state: "done", pane_id: this.#agentPane.get(a.id) ?? a.id }),
        (e) => json({ state: "failed", error: { code: e?.kind ?? "error", message: String(e?.message ?? e) } }),
      );
      this.#launches.set(id, (l = { at: Date.now(), done }));
    }
    let slow: NodeJS.Timeout | undefined;
    const wait = new Promise<Res>((r) => (slow = setTimeout(() => r(json({ state: "running" })), 20_000)));
    return Promise.race([l.done, wait]).finally(() => clearTimeout(slow));
  }

  async #models(q: URLSearchParams): Promise<Res> {
    const agent = q.get("agent") ?? "";
    await this.#load();
    // The folder says which machine: each has its own CLIs.
    const cwd = q.get("cwd");
    const near = cwd ? (this.#projects.find((p) => p.path === cwd || p.real === cwd) ?? [...this.#agents.values()].find((a) => [a.cwd, a.realCwd, a.worktree?.repo].includes(cwd))) : undefined;
    const machine: string = near?.machine ?? "local";
    const [all, efforts, d] = await Promise.all([this.#hub.request("providers.models", { machine }), this.#hub.request("providers.efforts", { machine }).catch(() => ({})), this.#defaults(machine, agent)]);
    const m = all?.[agent];
    let levels: string[] = (efforts?.[agent] ?? []).map((e: any) => (str(e) ? e : e?.id)).filter(str);
    let models: any[] = (m?.models ?? []).map((x: any) => ({ id: x.id, label: x.label, group: x.group, efforts: x.efforts, defaultEffort: x.defaultEffort }));
    const model = d.model && models.some((x) => x.id === d.model) ? d.model : m?.default;
    let effort = d.effort ?? models.find((x) => x.id === model)?.defaultEffort;
    if (agent === "pi") {
      const modes = await this.#hub.request("providers.modes", { machine }).catch(() => null);
      levels = (modes?.pi?.options ?? []).map((x: any) => x.id);
      effort = d.mode;
    }
    // Antigravity's own list has a model once for each level, and the app puts them together again.
    if (agent === "agy") models = models.flatMap((x) => (x.efforts?.length ? x.efforts.map((e: string) => ({ id: `${x.id}-${e}`, label: `${x.label ?? x.id} (${e[0]!.toUpperCase()}${e.slice(1)})`, group: x.group })) : [x]));
    return json({
      models,
      efforts: levels,
      launch: { model: ["--model", "{model}"], effort: ["--effort", "{effort}"] },
      ...(model || effort ? { current: { ...(model ? { model } : {}), ...(effort ? { effort } : {}) } } : {}),
      // The app has no word for Auto: a chat it says will ask does ask (#startMode).
      defaultPermissionMode: d.access === "auto" ? "ask" : d.access,
    });
  }

  // ---- what a running agent may do ------------------------------------------------------------

  async #permit(b: any): Promise<Res> {
    const a = this.#agent(b.pane_id);
    const want: unknown = b.mode;
    if (want !== "ask" && want !== "bypass") throw err("bad_request", "Choose Ask every time or Full access.");
    // Whatever comes of it: the app shows some picks before they hold.
    this.#again(a.id);
    if (a.provider === "pi") {
      if (want === "ask") throw err("unsupported", PI_ASKS);
      return json({});
    }
    if (a.state === "ended") throw err("agent_stopped", `${nameOf(a)} isn't running. Send it a message first, then change this.`);
    const target = LABEL_FOR[a.provider]?.[want];
    if (!target) throw err("unsupported", `${nameOf(a)} has no such setting.`);
    if (a.modeLabel && accessOf(a) === want) return json({});
    const r = await this.#hub.request("agents.setMode", { id: a.id, mode: target }).catch((e) => {
      // Claude Code has it only in a session started with it.
      if (a.provider === "claude" && want === "bypass" && /isn't available in this session/.test(e?.message ?? "")) throw err("unsupported", "Claude Code gives full access only to a chat that started with it. Start a new chat with Full access.");
      throw e;
    });
    this.#again(a.id);
    if (r?.queued) throw err("queued", `${nameOf(a)} is working. It changes to “${target}” when this turn ends.`);
    return json({});
  }

  // ---- going back, and a copy ---------------------------------------------------------------------

  async #points(q: URLSearchParams): Promise<Res> {
    const a = this.#agent(q.get("pane"));
    if (a.provider === "codex") return json({ supported: false, reason: "unsupported_agent", points: [] });
    const r = await this.#hub.request("chat.users", { id: a.id });
    const own = (r?.users ?? []).filter((x: any) => !NOTE.test(x.text ?? ""));
    return json({ supported: true, points: own.map((x: any) => ({ id: x.id, text: x.text, ...(x.ts ? { time: x.ts } : {}), modes: ["conversation"] })) });
  }

  /** To before one of the user's messages, for Retry, Edit and Rewind. Claude Code asks what to put back: the
   * conversation, as the app does. */
  async #rewind(b: any): Promise<Res> {
    const a = this.#agent(b.pane_id);
    const item = String(b.message_id ?? "");
    if (b.mode && b.mode !== "conversation") throw err("only_conversation", "From the phone, Shepherd puts back the conversation only. Go back on your Mac to put back the files too.");
    if (a.provider === "codex") throw err("cant_go_back", "Codex can't go back in its conversation. Send the message again instead.");
    if (a.state === "working") throw err("agent_busy", `${nameOf(a)} is still working.`);
    if (this.#back.has(a.id)) throw err("agent_busy", `${nameOf(a)} is already going back.`);
    // What Shepherd told it since would go too, and a request it already acted on would be made again.
    const all: any[] = (await this.#hub.request("chat.users", { id: a.id }))?.users ?? [];
    const from = all.findIndex((x) => x.id === item);
    const c = await this.#chat(a.id);
    const at = c.at.get(item);
    const noted = (from >= 0 && all.slice(from + 1).some((x) => NOTE.test(x.text ?? ""))) || (at !== undefined && c.rows.slice(at + 1).some((x) => x.kind === "user" && itemsOf(x)[0]?.kind === "teammate"));
    if (noted) throw err("cant_go_back", "Shepherd told it more after that message, and going back would drop it. Send a new message instead, or go back on your Mac.");
    // Its pictures: the core gives back only how many there were.
    const row = at === undefined ? undefined : (c.rows[at] as Extract<ChatItem, { kind: "user" }>);
    const shown = (row?.imagePaths ?? []).filter((f) => str(f) && f.startsWith("/") && existsSync(f));
    if ((row?.images ?? all[from]?.images ?? 0) > shown.length) throw err("cant_go_back", "Its pictures can't be sent again from here. Go back on your Mac instead.");
    const limit = this.#o.timing?.backMs ?? 12_000;
    let filled: any;
    this.#back.set(a.id, (d) => (filled = d));
    this.#changed();
    const until = async (ok: () => boolean) => {
      for (const end = Date.now() + limit; !ok() && Date.now() < end; ) await new Promise((r) => setTimeout(r, 50));
      return ok();
    };
    try {
      // Stopped before it said anything, Claude Code puts the message back in its box: "/rewind" would be typed after it.
      if (a.provider === "claude" && Date.now() - (this.#stopped.get(a.id) ?? 0) < 20_000) {
        await new Promise((r) => setTimeout(r, Math.min(600, limit / 20)));
        const rows = gaveBack(String((await this.#hub.request("agents.screen", { id: a.id })) ?? ""), this.#lastSaid(a.id));
        if (rows) await this.#hub.request("agents.keys", { id: a.id, keys: Array(rows * 2 + 1).fill("ctrl+u") });
      }
      await this.#hub.request("agents.rewind", { id: a.id, item });
      if (a.provider === "claude") {
        const card = () => this.#agents.get(a.id)?.prompt;
        const up = () => /point before/i.test(card()?.question ?? "");
        await until(() => !!filled || up());
        if (!filled && up()) {
          const o = card().options.find((x: any) => /^Restore conversation$/i.test(x.label));
          const pick = o ?? card().options.find((x: any) => /^Never mind/i.test(x.label));
          if (pick) await this.#hub.request("agents.keys", { id: a.id, keys: pick.keys, option: pick.label });
          if (!o) throw err("cant_go_back", "Claude Code can't put back the conversation from there.");
        }
      }
      if (!(await until(() => !!filled))) throw err("cant_go_back", `${nameOf(a)} didn't say it went back. Look at the chat before you send again.`);
      // A machine's are this Mac's copies: they go there again with the message (#carry).
      if (a.machine && a.machine !== "local") for (const f of shown) this.#staged.add(f);
      return json({ text: [String(filled.text ?? ""), ...shown].filter(Boolean).join("\n"), session_id: a.id });
    } catch (e: any) {
      if (/^Wait until\b/.test(e?.message ?? "")) throw err("agent_busy", e.message);
      throw e;
    } finally {
      this.#back.delete(a.id);
      this.#changed();
    }
  }

  /** The CLIs copy a whole chat: only from its last reply. */
  async #branch(b: any): Promise<Res> {
    const a = this.#agent(b.pane_id);
    const c = await this.#chat(a.id);
    const id = String(b.message_id ?? "");
    const at = c.at.get(id) ?? c.at.get(id.replace(/:\w+$/, ""));
    if (b.mode !== "after" || at === undefined || c.rows.slice(at + 1).some((x) => x.kind === "user")) throw err("whole_only", "Shepherd copies a whole chat. Branch from its latest reply.");
    const n = await this.#hub.request("agents.fork", { id: a.id });
    this.#made.add(n.id);
    this.#agents.set(n.id, n);
    this.#changed();
    return json({ pane_id: n.id, session_id: n.id });
  }

  /** A sub-agent's own chat, by the row that started it. */
  async #subagent(q: URLSearchParams): Promise<Res> {
    const a = this.#agent(q.get("pane"));
    const c = await this.#chat(a.id);
    const it = c.rows[c.at.get(q.get("tool") ?? "") ?? -1];
    if (it?.kind !== "tool" || !it.sub?.ref) return fail("subagent_not_found", "It keeps no chat of its own.");
    const r = await this.#hub.request("chat.subagent", { id: a.id, ref: it.sub.ref, limit: Math.max(1, Math.min(PAGE_MAX, Number(q.get("limit")) || PAGE)) });
    const key = String(r?.key ?? `${a.id}/sub/${it.sub.ref}`);
    clearTimeout(this.#subs.get(key));
    const t = setTimeout(() => {
      this.#subs.delete(key);
      this.#hub.request("chat.subagent.close", { key }).catch(() => {});
    }, this.#o.timing?.lingerMs ?? 60_000);
    t.unref?.();
    this.#subs.set(key, t);
    const rows: ChatItem[] = Array.isArray(r?.items) ? r.items : [];
    const start = Number(r?.more) || 0;
    return json({ page: { items: this.#items(rows), start, end: start + rows.length }, agent: { type: it.sub.type ?? it.sub.name, finished: it.status !== "running" } });
  }

  // ---- the list's own settings --------------------------------------------------------------------

  /** Pinned chats, Shepherd's main one before them. (Pinned workspaces are the phone's own.) */
  #pins(): Res {
    const all = [...this.#agents.values()].filter((a) => !isTerminalAgent(a));
    const first = all.filter((a) => a.thread?.kind === "general");
    const rest = all.filter((a) => a.pinned && !first.includes(a)).sort((a, b) => (a.createdMs ?? 0) - (b.createdMs ?? 0));
    return json({ tabs: [...first, ...rest].map((a) => `tab:${this.#paneOf(a.id)}`) });
  }
  async #pin(b: any): Promise<Res> {
    const set = async (a: any, pinned: boolean) => {
      if (!a || !!a.pinned === pinned || a.thread?.kind === "general") return;
      await this.#hub.request("agents.pin", { id: a.id, pinned });
      this.#agents.set(a.id, { ...(this.#agents.get(a.id) ?? a), pinned });
    };
    if (str(b.tab)) await set(this.#tab(b.tab), b.pinned === true);
    else if (Array.isArray(b.tabs)) {
      const want = new Set(b.tabs.map((t: unknown) => String(t).replace(/^tab:/, "")));
      for (const a of [...this.#agents.values()]) await set(a, want.has(this.#paneOf(a.id)));
    }
    return this.#pins();
  }

  async #setWorktree(b: any): Promise<Res> {
    const id = placeId(this.#place(b.workspace));
    const all = (await this.#readPrefs()).almaWorktrees ?? {};
    const now: WorktreeChoice = { on: false, base: "", ...all[id] };
    if (typeof b.on === "boolean") now.on = b.on;
    if (str(b.base)) now.base = b.base.trim();
    this.#prefs = { ...this.#prefs, almaWorktrees: { ...all, [id]: now } };
    await this.#hub.request("prefs.set", { almaWorktrees: this.#prefs.almaWorktrees });
    this.#changed();
    return json(now);
  }

  async #archive(): Promise<Res> {
    const list = await this.#hub.request("archive.list", {});
    const chats = (Array.isArray(list) ? list : []).map((x: any) => {
      const place = agentPlace({ ...x, thread: x.role === "bot" ? x.thread : undefined });
      return { id: x.id, archived_at: x.archivedMs, workspace_id: placeId(place), workspace: place.kind === "threads" ? "Shepherd" : basename(place.folder ?? ""), title: x.customTitle || x.title || "", agent: x.provider };
    });
    return json({ chats: chats.sort((a, b) => b.archived_at - a.archived_at) });
  }

  async #commands(q: URLSearchParams): Promise<Res> {
    if (q.get("kind") === "mentions" || !q.get("pane")) return json({ commands: [] });
    await this.#load();
    const list = await this.#hub.request("agents.commands", { id: this.#agent(q.get("pane")).id });
    return json({ commands: (Array.isArray(list) ? list : []).map((c: any) => ({ name: c.name, description: c.description })) });
  }

  // ---- files -------------------------------------------------------------------------------

  /** An attachment, whole or in parts. The app doesn't say which chat it is for, so it is staged on
   * this Mac; its path goes in the message. */
  async #upload(q: URLSearchParams, r: Req): Promise<Res> {
    const ext = /^image\/([a-z]+)/.exec(r.headers["content-type"] ?? "")?.[1];
    const name = q.get("name") || `image.${ext === "jpeg" ? "jpg" : (ext ?? "png")}`;
    const id = q.get("upload");
    let whole = r.body;
    if (id) {
      const u: { parts: Buffer[]; size: number; timer?: NodeJS.Timeout } = this.#uploads.get(id) ?? { parts: [], size: 0 };
      if (Number(q.get("offset")) !== u.size) return json({ error: "Parts of the file arrived out of order." }, 409);
      if (u.size + r.body.length > UPLOAD_MAX) return json({ error: "That file is over 25 MB." }, 413);
      u.parts.push(r.body);
      u.size += r.body.length;
      clearTimeout(u.timer);
      u.timer = setTimeout(() => this.#uploads.delete(id), UPLOAD_MS);
      u.timer.unref?.();
      this.#uploads.set(id, u);
      if (q.get("done") !== "1") return json({ received: u.size });
      clearTimeout(u.timer);
      this.#uploads.delete(id);
      whole = Buffer.concat(u.parts);
    }
    const done = await this.#hub.request("files.stage", { name, data: whole.toString("base64") });
    this.#staged.add(done.path);
    return json({ path: done.path });
  }

  /** `text` with its attachments moved from this Mac to where its agent can read them. */
  async #carry(text: string, m: "agents.putChunk" | "files.stageChunk", to: Record<string, unknown>, moved?: (from: string, there: string) => void): Promise<string> {
    // The longest first: one's path can start another's.
    for (const path of [...this.#staged].filter((f) => text.includes(f)).sort((a, b) => b.length - a.length)) {
      const bytes = readFileSync(path);
      const upload = randomBytes(8).toString("hex");
      let there = "";
      for (let at = 0, seq = 0; !there; seq++, at += CHUNK) {
        const final = at + CHUNK >= bytes.length;
        const r = await this.#hub.request(m, { ...to, upload, seq, name: basename(path), data: bytes.subarray(at, at + CHUNK).toString("base64"), final });
        if (final) there = r.path;
      }
      text = text.replaceAll(path, there);
      moved?.(path, there);
    }
    return text;
  }

  /** An image a chat shows (a machine's is this Mac's copy of it), nothing else. */
  #file(path: string): Res {
    if (!this.#shown.has(path) || !IMAGE.test(path) || !existsSync(path) || !statSync(path).isFile()) return json({ error: "not found" }, 404);
    return { status: 200, headers: { "content-type": MIME[extname(path).slice(1).toLowerCase()] ?? "application/octet-stream" }, body: readFileSync(path) };
  }

  async #browse(q: URLSearchParams): Promise<Res> {
    const r = await this.#hub.request("fs.listDirs", { path: q.get("path") || "~", all: q.get("showHidden") === "true" });
    const at: string = r.path;
    return json({ path: at, home: homedir(), ...(at !== "/" ? { parent: dirname(at) } : {}), entries: r.dirs.map((n: string) => ({ name: n, path: at === "/" ? `/${n}` : `${at}/${n}` })), truncated: !!r.truncated });
  }
}
