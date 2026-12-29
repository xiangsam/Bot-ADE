// Everything the phone asks of the Mac's core, in one place: the method names, their params and
// the events, exactly as the Mac app uses them (app/src/lib/core.ts, app/src/store.ts). When the
// Mac side's docs/phone.md settles the phone's surface, adjust the names here and nowhere else.
//
// Ids are the Mac hub's: this Mac's agents bare ("1a2b3c4d"), another machine's namespaced
// ("buildbox:1a2b3c4d"); the hub routes each call to the machine an id names. The app may hold
// several Macs, so here, and only here, each id (and machine slug, and decision key) gets its Mac's
// key before it on the way in and loses it on the way out (lib/ids.ts).
import type { MacLink } from "./remote/session.ts";
import { appId, isLocalSlug, ownId } from "./lib/ids.ts";
import type { Agent, ChatItem, Machine, ProviderId } from "./lib/types.ts";

/** One of Shepherd's threads, as `threads.list` gives it. */
export interface ThreadInfo {
  id: string;
  title: string;
  kind: "general" | "project" | "custom";
  project?: string;
  state: Agent["state"];
  unread: boolean;
  activity: string;
  lastReply?: string;
}

export type ModeSet = { label: string; options: { id: string; label: string }[] };
export interface ModelChoice { id: string; label: string; group?: string; efforts?: string[]; defaultEffort?: string; fast?: boolean }
export interface ModelList { models: ModelChoice[]; default?: string }
export type EffortChoice = { id: string; label: string };
export interface ProviderLists {
  models: Partial<Record<ProviderId, ModelList>>;
  modes: Partial<Record<ProviderId, ModeSet>>;
  efforts: Partial<Record<ProviderId, EffortChoice[]>>;
}

export interface CreateParams {
  provider: Exclude<ProviderId, "shell">;
  cwd: string;
  prompt?: string;
  model?: string;
  mode?: string;
  effort?: string;
  /** Where: the Mac itself or a machine it reaches (an app id, which says which Mac). */
  machine: string;
}

export interface MacHello {
  version?: string;
  connected?: boolean;
  hc?: string;
  home?: string;
  machines?: Machine[];
}

/** A worktree and a CLI on another machine take a while. */
const MAKE_MS = 60_000;

/** What the store does with the Mac's events, ids as the app holds them. */
export interface MacEvents {
  open(): void;
  agents(d: { agents: Agent[]; full?: boolean }): void;
  removed(id: string): void;
  items(d: { id: string; items: ChatItem[] }): void;
  reset(d: { id: string; items: ChatItem[]; more?: number }): void;
  machines(list: Machine[]): void;
  notice(text: string): void;
  managed(d: ManagedSets): void;
  decisions(read: Record<string, number>): void;
  /** Whether its notifications can come is another matter now. */
  push(): void;
}
/** Agents handed over to Shepherd, and workers it dispatched that the user took over. */
export type ManagedSets = { ids?: string[]; released?: string[] };

const onMachine = (machine: string) => (isLocalSlug(machine) ? {} : { machine: ownId(machine) });

export class MacApi {
  /** `mac`: the Mac's key, before every id of its own. */
  constructor(readonly mac: string, readonly link: MacLink) {}

  #id = (own: string) => appId(this.mac, own);
  #agent = (a: Agent): Agent => ({ ...a, id: this.#id(a.id), machine: this.#id(a.machine || "local"), ...(a.by ? { by: this.#id(a.by) } : {}) });
  #machines = (l: Machine[]): Machine[] => l.map((m) => ({ ...m, slug: this.#id(m.slug) }));
  #keys = (m: Record<string, number>) => Object.fromEntries(Object.entries(m).map(([k, v]) => [this.#id(k), v]));
  #managed = (d: ManagedSets | string[] | null | undefined): ManagedSets => {
    const x = Array.isArray(d) ? { ids: d } : (d ?? {});
    return { ids: Array.isArray(x.ids) ? x.ids.map(this.#id) : undefined, released: Array.isArray(x.released) ? x.released.map(this.#id) : undefined };
  };

  /** Hears the Mac's events; returns what stops it. */
  listen(on: MacEvents): () => void {
    const l = this.link;
    const off = [
      l.on("link.open", () => on.open()),
      l.on("agents", (d: { agents: Agent[]; full?: boolean }) => Array.isArray(d?.agents) && on.agents({ agents: d.agents.map(this.#agent), full: d.full })),
      l.on("agent.removed", (d: { id: string }) => d?.id && on.removed(this.#id(d.id))),
      l.on("chat.items", (d: { id: string; items: ChatItem[] }) => d?.id && Array.isArray(d.items) && on.items({ ...d, id: this.#id(d.id) })),
      l.on("chat.reset", (d: { id: string; items: ChatItem[]; more?: number }) => d?.id && on.reset({ ...d, id: this.#id(d.id) })),
      l.on("machines", (d: { machines: Machine[] }) => Array.isArray(d?.machines) && on.machines(this.#machines(d.machines))),
      l.on("notice", (d: { text: string }) => d?.text && on.notice(d.text)),
      l.on("push.changed", () => on.push()),
      l.on("managed", (d: ManagedSets) => on.managed(this.#managed(d))),
      l.on("inbox.decisions", (d: { read?: Record<string, number> }) => d?.read && on.decisions(this.#keys(d.read))),
    ];
    return () => off.forEach((f) => f());
  }

  /** Notifications (docs/phone.md): a Mac from before them refuses these. */
  pushRegister = (p: { token: string; app: string; sandbox: boolean; done: boolean; card: boolean }) => this.link.call<{ on: boolean; reason?: string }>("push.register", p);
  pushUnregister = () => this.link.call("push.unregister");
  pushFront = (on: boolean) => this.link.call("push.front", { on });
  pushCard = (on: boolean) => this.link.call("push.card", { on });
  hello = () => this.link.call<MacHello>("hello");
  agents = async () => ((await this.link.call<Agent[] | null>("agents.list")) ?? []).map(this.#agent);
  machines = async () => {
    const r = await this.link.call<Machine[]>("machines.list");
    return Array.isArray(r) ? this.#machines(r) : null;
  };
  threads = async () => {
    const r = await this.link.call<ThreadInfo[]>("threads.list");
    return Array.isArray(r) ? r.map((t) => ({ ...t, id: this.#id(t.id) })) : null;
  };
  /** `mid`: this one press; asked again with it after a drop, the Mac answers with what it made then. */
  createThread = async (title: string, mid?: string) => this.#agent(await this.link.call<Agent>("threads.create", { title: title.trim() || undefined, mid }, { timeoutMs: MAKE_MS }));

  openChat = async (id: string) => {
    const r = await this.link.call<{ items: ChatItem[]; more?: number; agent?: Agent }>("chat.open", { id: ownId(id) });
    return { ...r, agent: r.agent && this.#agent(r.agent) };
  };
  pageChat = (id: string, before: string | undefined) => this.link.call<{ items: ChatItem[]; more: number }>("chat.page", { id: ownId(id), before });
  closeChat = (id: string) => this.link.call("chat.close", { id: ownId(id) });
  /** Agents handed over to Shepherd (the Mac keeps which); hand one over, or take it back. */
  managed = async () => this.#managed(await this.link.call<ManagedSets | string[]>("agents.managed"));
  /** `view`: another machine's agent as this app holds it, which the Mac may not. */
  handOver = (id: string, view?: Agent) => this.link.call<{ project?: string }>("agents.handOver", { id: ownId(id), view: view && { ...view, id: ownId(view.id), machine: ownId(view.machine ?? "local"), ...(view.by ? { by: ownId(view.by) } : {}) } });
  release = (id: string) => this.link.call("agents.release", { id: ownId(id) });
  /** The Inbox's decisions read (or unread again), kept by the Mac; and one marked. */
  decisions = async () => this.#keys((await this.link.call<Record<string, number> | null>("inbox.decisions")) ?? {});
  markDecision = async (key: string, read: boolean) => {
    const m = await this.link.call<Record<string, number> | null>("inbox.markDecision", { key: ownId(key), read });
    return m && this.#keys(m);
  };
  /** Drops a new agent left with no message (the Mac keeps it if one came in). */
  discard = (id: string) => this.link.call("agents.discard", { id: ownId(id) });

  /** `mid`: the message's own id; sent again under it, the Mac sends it only if it hadn't yet. */
  send = (id: string, text: string, mid?: string) => this.link.call("agents.send", { id: ownId(id), text, images: [], mid });
  /** While it works: into the Mac's queue, sent when the turn ends. */
  queue = (id: string, text: string, mid?: string) => this.link.call<{ key?: string } | null>("agents.queue", { id: ownId(id), text, images: [], mid });
  /** What runs it. A Mac from before these refuses them ("phone_refused"). */
  setMode = (id: string, mode: string) => this.link.call<{ mode?: string; queued?: boolean; confirming?: boolean } | null>("agents.setMode", { id: ownId(id), mode });
  setEffort = (id: string, effort: string) => this.link.call<{ effort?: string; queued?: boolean } | null>("agents.setEffort", { id: ownId(id), effort });
  setPlan = (id: string, on: boolean) => this.link.call<{ plan?: boolean } | null>("agents.setPlan", { id: ownId(id), on });
  /** Takes a queued message back; or sends it now. */
  unqueue = (id: string, key: string) => this.link.call("agents.unqueue", { id: ownId(id), key });
  sendQueued = (id: string, key: string) => this.link.call("agents.sendQueued", { id: ownId(id), key });
  interrupt = (id: string) => this.link.call("agents.interrupt", { id: ownId(id) });
  /** A prompt card's option (permission prompts and questions alike): its keys, and the label so
   * the core re-reads an arrow menu before moving; `text` for a row that takes a typed answer. */
  pressKeys = (id: string, keys: string[], option?: string, text?: string, question?: string, ask?: string) => this.link.call("agents.keys", { id: ownId(id), keys, option, text, question, ask });

  seen = (id: string) => this.link.call("agents.seen", { id: ownId(id) });
  unread = (id: string) => this.link.call("agents.unread", { id: ownId(id) });
  rename = (id: string, title: string) => this.link.call("agents.rename", { id: ownId(id), title });
  pin = (id: string, pinned: boolean) => this.link.call("agents.pin", { id: ownId(id), pinned });
  stop = (id: string) => this.link.call("agents.stop", { id: ownId(id) });
  resume = (id: string) => this.link.call("agents.resume", { id: ownId(id) });

  create = async (p: CreateParams, mid?: string) => this.#agent(await this.link.call<Agent>("agents.create", { ...p, mid, machine: isLocalSlug(p.machine) ? undefined : ownId(p.machine) }, { timeoutMs: MAKE_MS }));
  /** Off this Mac's list of devices, with its notifications. */
  leave = () => this.link.call("tunnel.revokeSelf", {}, { timeoutMs: 3_000 });
  projects = (machine: string) => this.link.call<Array<{ path: string; name: string }>>("projects.list", onMachine(machine));

  /** A list that didn't come is left out; one its core doesn't know of is empty. */
  async providers(machine: string): Promise<Partial<ProviderLists>> {
    const p = onMachine(machine);
    const list = async <K extends keyof ProviderLists>(k: K): Promise<Partial<ProviderLists>> => {
      try {
        return { [k]: (await this.link.call<ProviderLists[K]>(`providers.${k}`, p)) ?? {} };
      } catch (e) {
        return ["unknown_method", "phone_refused", "remote_unsupported"].includes((e as { kind?: string })?.kind ?? "") ? { [k]: {} } : {};
      }
    };
    return Object.assign({}, ...(await Promise.all([list("models"), list("modes"), list("efforts")])));
  }
}
