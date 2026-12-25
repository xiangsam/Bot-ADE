// Everything the phone asks of the Mac's core, in one place: the method names, their params and
// the events, exactly as the Mac app uses them (app/src/lib/core.ts, app/src/store.ts). When the
// Mac side's docs/phone.md settles the phone's surface, adjust the names here and nowhere else.
//
// Ids are the Mac hub's: this Mac's agents bare ("1a2b3c4d"), another machine's namespaced
// ("buildbox:1a2b3c4d"); the hub routes each call to the machine an id names.
import type { MacLink } from "./remote/session.ts";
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
  /** Another machine's slug; absent for the Mac itself. */
  machine?: string;
}

export interface MacHello {
  version?: string;
  connected?: boolean;
  hc?: string;
  home?: string;
  machines?: Machine[];
}

/** The events the phone listens to (the Mac app's names). */
export const EVENTS = ["agents", "agent.removed", "chat.items", "chat.reset", "machines", "notice", "connection"] as const;

/** "local" (or absent) is the Mac itself. */
export const isLocalSlug = (m: string | undefined) => !m || m === "local";
const onMachine = (machine: string | undefined) => (isLocalSlug(machine) ? {} : { machine });

export class MacApi {
  constructor(readonly link: MacLink) {}

  hello = () => this.link.call<MacHello>("hello");
  agents = () => this.link.call<Agent[]>("agents.list");
  machines = () => this.link.call<Machine[]>("machines.list");
  threads = () => this.link.call<ThreadInfo[]>("threads.list");
  createThread = (title: string) => this.link.call<Agent>("threads.create", { title: title.trim() || undefined });

  openChat = (id: string) => this.link.call<{ items: ChatItem[]; more?: number; agent: Agent }>("chat.open", { id });
  pageChat = (id: string, before: string | undefined) => this.link.call<{ items: ChatItem[]; more: number }>("chat.page", { id, before });
  closeChat = (id: string) => this.link.call("chat.close", { id });
  /** The Inbox's decisions read (or unread again), kept by the Mac; and one marked. */
  /** Agents handed over to Shepherd (the Mac keeps which); hand one over, or take it back. */
  managed = () => this.link.call<{ ids: string[]; released: string[] } | string[]>("agents.managed");
  handOver = (id: string, view?: unknown) => this.link.call<{ project?: string }>("agents.handOver", { id, view });
  release = (id: string) => this.link.call("agents.release", { id });
  decisions = () => this.link.call<Record<string, number>>("inbox.decisions");
  markDecision = (key: string, read: boolean) => this.link.call<Record<string, number>>("inbox.markDecision", { key, read });
  /** Drops a new agent left with no message (the Mac keeps it if one came in). */
  discard = (id: string) => this.link.call("agents.discard", { id });

  /** `mid`: the message's own id; sent again under it, the Mac sends it only if it hadn't yet. */
  send = (id: string, text: string, mid?: string) => this.link.call("agents.send", { id, text, images: [], mid });
  /** While it works: into the Mac's queue, sent when the turn ends. */
  queue = (id: string, text: string, mid?: string) => this.link.call<{ key?: string } | null>("agents.queue", { id, text, images: [], mid });
  interrupt = (id: string) => this.link.call("agents.interrupt", { id });
  /** A prompt card's option (permission prompts and questions alike): its keys, and the label so
   * the core re-reads an arrow menu before moving; `text` for a row that takes a typed answer. */
  pressKeys = (id: string, keys: string[], option?: string, text?: string, question?: string) => this.link.call("agents.keys", { id, keys, option, text, question });

  seen = (id: string) => this.link.call("agents.seen", { id });
  unread = (id: string) => this.link.call("agents.unread", { id });
  rename = (id: string, title: string) => this.link.call("agents.rename", { id, title });
  pin = (id: string, pinned: boolean) => this.link.call("agents.pin", { id, pinned });
  stop = (id: string) => this.link.call("agents.stop", { id });
  resume = (id: string) => this.link.call("agents.resume", { id });

  create = (p: CreateParams) => this.link.call<Agent>("agents.create", { ...p, machine: isLocalSlug(p.machine) ? undefined : p.machine });
  projects = (machine?: string) => this.link.call<Array<{ path: string; name: string }>>("projects.list", onMachine(machine));

  async providers(machine?: string): Promise<ProviderLists> {
    const p = onMachine(machine);
    const [models, modes, efforts] = await Promise.all([
      this.link.call<ProviderLists["models"]>("providers.models", p).catch(() => ({})),
      this.link.call<ProviderLists["modes"]>("providers.modes", p).catch(() => ({})),
      this.link.call<ProviderLists["efforts"]>("providers.efforts", p).catch(() => ({})),
    ]);
    return { models: models ?? {}, modes: modes ?? {}, efforts: efforts ?? {} };
  }
}
