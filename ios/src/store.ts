// The phone's state: the paired Mac, where the link stands, and the Mac's agents, threads,
// machines and open chats as its events keep them. Every call goes through MacApi (mac.ts).
import { batch, computed, effect, lifecycle, network, signal, untracked, UrlScheme } from "nsh";
import { getConnector, getVault } from "./connector.ts";
import { isLocalSlug, MacApi, type CreateParams, type ProviderLists, type ThreadInfo } from "./mac.ts";
import { decodeLink, LINK_PREFIX, previewLink, type PairPreview } from "./remote/pairing.ts";
import type { MacRecord } from "./remote/link.ts";
import type { LinkStatus, MacLink } from "./remote/session.ts";
import type { Agent, ChatItem, Machine } from "./lib/types.ts";
import { hasFeed, isBoardItem, standing, stripFeed } from "./lib/format.ts";

export const DEVICE_NAME = "iPhone";

// ---- toasts ---------------------------------------------------------------------------------
export type Toast = { id: number; text: string; tone: "info" | "error" };
export const toasts = signal<Toast[]>([]);
let toastIds = 0;
export function toast(text: string, tone: Toast["tone"] = "info") {
  const t = { id: ++toastIds, text, tone };
  toasts.update((l) => [...l.slice(-2), t]);
  setTimeout(() => toasts.update((l) => l.filter((x) => x.id !== t.id)), 4000);
}

/** The words for an error from the Mac (its `kind`), else its message. */
export function errorText(e: unknown): string {
  const err = e as { message?: string; kind?: string };
  if (err?.kind === "machine_offline") return "Your Mac is offline";
  if (err?.kind === "timeout") return "Your Mac didn't answer in time";
  return err?.message ?? String(e);
}

async function run<T>(what: string, fn: () => Promise<T>): Promise<T | undefined> {
  try {
    return await fn();
  } catch (e) {
    toast(`${what}: ${errorText(e)}`, "error");
    return undefined;
  }
}

// ---- pairing --------------------------------------------------------------------------------
export type Phase = "loading" | "welcome" | "paired";
export const phase = signal<Phase>("loading");
export const record = signal<MacRecord | null>(null);
/** A link waiting on the welcome screen (scanned, opened or pasted), with its preview. */
export const pending = signal<{ link: string; preview: PairPreview } | null>(null);
export const pairError = signal<string | null>(null);
export const pairing = signal(false);

let link: MacLink | null = null;
let api: MacApi | null = null;
let unlisten: (() => void)[] = [];
export const status = signal<LinkStatus>({ state: "connecting", since: Date.now() });

/** A link the user brought (Camera, Paste Link): checked and previewed, never used without Pair. */
export function offerLink(text: string): boolean {
  pairError.set(null);
  const t = String(text ?? "").trim();
  try {
    const l = decodeLink(t);
    pending.set({ link: t, preview: previewLink(l) });
    return true;
  } catch (e) {
    pending.set(null);
    pairError.set((e as Error).message);
    return false;
  }
}

export async function pairPending() {
  const p = pending();
  if (!p || pairing()) return;
  pairing.set(true);
  pairError.set(null);
  try {
    const r = await getConnector().pair(p.link, DEVICE_NAME);
    await getVault().save(r.record);
    pending.set(null);
    adopt(r.record, r.link);
  } catch (e) {
    pairError.set(errorText(e));
  } finally {
    pairing.set(false);
  }
}

/** Forget This Mac: drops the connection and the keys here. The Mac keeps this iPhone listed
 * until it is removed there; the keys it would need are gone from this phone. */
export async function forgetMac() {
  link?.close();
  link = null;
  api = null;
  for (const f of unlisten) f();
  unlisten = [];
  await getVault().clear();
  batch(() => {
    record.set(null);
    agentsById.set({});
    machines.set([]);
    threadList.set([]);
    chats.set({});
    chatMore.set({});
    openChatId.set(null);
    phase.set("welcome");
  });
}

export async function boot() {
  // A pairing link the Camera opened, at launch or later.
  UrlScheme.on("open", ({ url }) => {
    if (!url.startsWith(LINK_PREFIX)) return;
    if (untracked(phase) === "paired") return toast("This iPhone is already paired. Forget the Mac in Settings to pair another.");
    offerLink(url);
  });
  const rec = await getVault().load();
  if (rec) adopt(rec, getConnector().connect(rec));
  else phase.set("welcome");
  // Back in the foreground, or the network came back: reconnect now, not after the backoff.
  let wasActive = true;
  effect(() => {
    const active = lifecycle() === "active";
    if (active && !wasActive) link?.kick();
    wasActive = active;
  });
  let wasOnline = true;
  effect(() => {
    const online = network().online;
    if (online && !wasOnline) link?.kick();
    wasOnline = online;
  });
}

function adopt(rec: MacRecord, l: MacLink) {
  link = l;
  api = new MacApi(l);
  batch(() => {
    record.set(rec);
    status.set(l.status());
    phase.set("paired");
  });
  unlisten = [
    l.onStatus((s) => status.set(s)),
    l.on("link.open", () => void refreshAll()),
    l.on("agents", (d: { agents: Agent[]; full?: boolean }) => onAgents(d)),
    l.on("agent.removed", (d: { id: string }) => removeAgent(d.id)),
    l.on("chat.items", (d: { id: string; items: ChatItem[] }) => onItems(d)),
    l.on("chat.reset", (d: { id: string; items: ChatItem[]; more?: number }) => onReset(d)),
    l.on("machines", (d: { machines: Machine[] }) => Array.isArray(d?.machines) && machines.set(d.machines)),
    l.on("notice", (d: { text: string }) => d?.text && toast(d.text)),
    l.on("managed", (d: { ids?: string[]; released?: string[] }) => setManaged(d)),
    l.on("inbox.decisions", (d: { read?: Record<string, number> }) => d?.read && decisionsRead.set(d.read)),
  ];
  // A link already open when adopted (pairing hands one over) said link.open before we listened.
  if (l.status().state === "online") void refreshAll();
}

export const macApi = () => api;
/** Reconnect now (pull to refresh, Try Again); online: fetch everything again. */
export function reconnect() {
  if (status().state === "online") return refreshAll();
  link?.kick();
}

// ---- the Mac's data -------------------------------------------------------------------------
export const agentsById = signal<Record<string, Agent>>({});
export const machines = signal<Machine[]>([]);
const threadList = signal<ThreadInfo[]>([]);
export const refreshing = signal(false);

export async function refreshAll() {
  const a = api;
  if (!a) return;
  refreshing.set(true);
  try {
    const [list, ms] = await Promise.all([a.agents(), a.machines().catch(() => null), a.hello().catch(() => null)]);
    batch(() => {
      agentsById.set(Object.fromEntries((list ?? []).map((x) => [x.id, x])));
      if (Array.isArray(ms)) machines.set(ms);
    });
    void refreshThreads();
    void loadDecisions();
    void api?.managed().then((d) => setManaged(d as never), () => {});
    const open = untracked(openChatId);
    if (open) void openChat(open);
    // Back online: the Inbox's threads read again.
    for (const id of feeds) void openFeed(id);
  } catch (e) {
    toast(`Couldn't load your Mac's agents: ${errorText(e)}`, "error");
  } finally {
    refreshing.set(false);
  }
}

let threadsTimer: ReturnType<typeof setTimeout> | null = null;
async function refreshThreads() {
  const r = await api?.threads().catch(() => null);
  if (Array.isArray(r)) threadList.set(r);
}
const refreshThreadsSoon = () => {
  if (threadsTimer) return;
  threadsTimer = setTimeout(() => {
    threadsTimer = null;
    void refreshThreads();
  }, 300);
};

function onAgents(d: { agents: Agent[]; full?: boolean }) {
  if (!Array.isArray(d?.agents)) return;
  agentsById.update((m) => {
    const next = d.full ? {} : { ...m };
    for (const a of d.agents) next[a.id] = a;
    return next;
  });
  if (d.agents.some((a) => a.role === "bot")) refreshThreadsSoon();
  const open = untracked(openChatId);
  if (open && d.agents.some((a) => a.id === open && a.unread)) void api?.seen(open).catch(() => {});
}

function removeAgent(id: string) {
  batch(() => {
    agentsById.update(({ [id]: _, ...rest }) => rest);
    chats.update(({ [id]: _, ...rest }) => rest);
    if (untracked(openChatId) === id) openChatId.set(null);
  });
  refreshThreadsSoon();
}

export const agentOf = (id: string | null | undefined) => (id ? agentsById()[id] : undefined);
export const macName = () => machines().find((m) => m.slug === "local")?.name ?? record()?.name ?? "Mac";
export const machineName = (slug: string | undefined) => (isLocalSlug(slug) ? macName() : machines().find((m) => m.slug === slug)?.name ?? slug!);

/** Shepherd's threads: the Inbox first, then the latest active. From `threads.list` when the Mac
 * answers it, else from the bot's agents (role "bot"). */
export type ThreadRow = { id: string; title: string; kind: ThreadInfo["kind"]; state: Agent["state"]; unread: boolean; activityMs: number; lastReply?: string };
export const threads = computed((): ThreadRow[] => {
  const byId = agentsById();
  const listed = threadList();
  const rows: ThreadRow[] = listed.length
    ? listed.map((t) => {
        const a = byId[t.id];
        return { id: t.id, title: t.title, kind: t.kind, state: a?.state ?? t.state, unread: a?.unread ?? t.unread, activityMs: a?.activityMs ?? Date.parse(t.activity), lastReply: t.lastReply };
      })
    : Object.values(byId)
        .filter((a) => a.role === "bot")
        .map((a) => ({ id: a.id, title: (a.thread?.kind ?? "general") === "general" ? "Inbox" : a.title, kind: a.thread?.kind ?? "general", state: a.state, unread: a.unread, activityMs: a.activityMs, lastReply: a.lastText }));
  const rank = (k: ThreadRow["kind"]) => (k === "general" ? 0 : 1);
  return rows.sort((x, y) => rank(x.kind) - rank(y.kind) || y.activityMs - x.activityMs);
});

const HIDDEN_ROLES = new Set(["bot", "setup", "service", "script"]);
const needs = (a: Agent) => standing(a) === "blocked";
const busy = (a: Agent) => a.state === "working" || a.state === "starting";
/** Sent to from this phone: not blank, whatever the Mac's list still says. */
const written = new Set<string>();
/** A new agent no one has written to stays off the list, except while its chat is open or it needs you. */
const unlisted = (a: Agent) => !!a.blank && !written.has(a.id) && a.id !== openChatId() && !needs(a);
/** The agents by machine: the Mac first, then the others by name; each needing-you, then working,
 * then pinned, then the latest. Terminals are left out (the phone has no terminal). */
export const agentGroups = computed(() => {
  const groups = new Map<string, Agent[]>();
  for (const a of Object.values(agentsById())) {
    if (a.role && HIDDEN_ROLES.has(a.role)) continue;
    if (a.provider === "shell") continue;
    if (unlisted(a)) continue;
    const k = isLocalSlug(a.machine) ? "local" : a.machine!;
    groups.set(k, [...(groups.get(k) ?? []), a]);
  }
  const score = (a: Agent) => (needs(a) ? 3 : busy(a) ? 2 : a.pinned ? 1 : 0);
  return [...groups.entries()]
    .map(([slug, list]) => ({ slug, name: machineName(slug), offline: !isLocalSlug(slug) && machines().find((m) => m.slug === slug)?.state !== "online", agents: list.sort((x, y) => score(y) - score(x) || y.activityMs - x.activityMs) }))
    .sort((x, y) => (x.slug === "local" ? -1 : y.slug === "local" ? 1 : x.name.localeCompare(y.name)));
});

// ---- chats ------------------------------------------------------------------------------------
export const chats = signal<Record<string, ChatItem[]>>({});
export const chatMore = signal<Record<string, number>>({});
export const openChatId = signal<string | null>(null);
export const chatLoading = signal(false);

/** The Inbox's feed block before the user's words is context for the bot, not the user's text. */
const feedless = (items: ChatItem[]) => items.map((it) => (it.kind === "user" && hasFeed(it.text) ? { ...it, text: stripFeed(it.text) } : it));

// ---- Shepherd's Inbox: every thread's results in one timeline (see lib/inbox.ts) ---------------
/** The other threads' chats, held while the Inbox shows: opened without becoming the open chat. */
const feeds = new Set<string>();
export function followFeeds(ids: readonly string[]) {
  for (const id of ids) {
    if (feeds.has(id)) continue;
    feeds.add(id);
    void openFeed(id);
  }
  for (const id of [...feeds]) {
    if (ids.includes(id)) continue;
    feeds.delete(id);
    if (untracked(openChatId) !== id) void api?.closeChat(id).catch(() => {});
  }
}
async function openFeed(id: string) {
  if (!api || untracked(status).state !== "online") return;
  try {
    const r = await api.openChat(id);
    if (!feeds.has(id)) return void api.closeChat(id).catch(() => {});
    batch(() => {
      chats.update((c) => ({ ...c, [id]: feedless(r.items ?? []) }));
      chatMore.update((m) => ({ ...m, [id]: r.more ?? 0 }));
      if (r.agent) agentsById.update((m) => ({ ...m, [id]: r.agent }));
    });
    forgetArrived(id);
  } catch {
    // A thread the Mac can't open now: the Inbox goes on without it.
  }
}

/** Agents handed over to Shepherd ("托管"): it follows them until the user writes to one. */
export const managed = signal<ReadonlySet<string>>(new Set());
/** Workers Shepherd dispatched that the user took over. */
export const released = signal<ReadonlySet<string>>(new Set());
/** Shepherd's: handed over, or a worker it dispatched not taken over since. */
export const isManaged = (id: string) => {
  if (released().has(id) && !managed().has(id)) return false;
  if (managed().has(id)) return true;
  const a = agentsById()[id];
  return !!(a?.managed || a?.dispatched);
};
function setManaged(d: { ids?: string[]; released?: string[] } | string[] | null | undefined) {
  if (!d) return;
  const x = Array.isArray(d) ? { ids: d } : d;
  batch(() => {
    if (Array.isArray(x.ids)) managed.set(new Set(x.ids));
    if (Array.isArray(x.released)) released.set(new Set(x.released));
  });
}
export async function handOver(a: Agent) {
  managed.update((s) => new Set([...s, a.id]));
  released.update((s) => new Set([...s].filter((x) => x !== a.id)));
  const r = await run("Couldn't hand it over to Shepherd", () => api!.handOver(a.id, isLocalSlug(a.machine) ? undefined : a));
  if (r === undefined) managed.update((s) => new Set([...s].filter((x) => x !== a.id)));
  else toast(r?.project ? `Handed over to Shepherd · #${r.project} reports on it` : "Handed over to Shepherd");
}
export function takeBack(id: string) {
  if (!untracked(() => isManaged(id))) return;
  const a = untracked(agentsById)[id];
  managed.update((s) => new Set([...s].filter((x) => x !== id)));
  if (a?.dispatched || a?.managed) released.update((s) => new Set([...s, id]));
  void api?.release(id).catch(() => {});
}

/** Where the Inbox's composer sends: the thread of a bubble replied to (with its quote). */
export type InboxTarget = { id: string; title: string; quote?: string; decision?: string };
export const inboxTarget = signal<InboxTarget | null>(null);

/** The Inbox's replies that need the user's call: read by the user, here or on the Mac, or by the bot. */
export const decisionsRead = signal<Record<string, number>>({});
export const isDecisionRead = (key: string) => (decisionsRead()[key] ?? 0) > 0;
export function markDecision(key: string, read: boolean) {
  decisionsRead.update((m) => ({ ...m, [key]: read ? Date.now() : -Date.now() }));
  void api?.markDecision(key, read).then((m) => m && decisionsRead.set(m), () => {});
}
export async function loadDecisions() {
  const m = await api?.decisions().catch(() => null);
  if (m) decisionsRead.set(m);
}
/** Open decisions by thread, as the Inbox shows them: an answer to the thread clears its only one. */
export const openDecisions = signal<Record<string, string[]>>({});
export function answeredIn(thread: string, quoted?: string) {
  if (quoted) return markDecision(quoted, true);
  const open = untracked(openDecisions)[thread] ?? [];
  if (open.length === 1) markDecision(open[0], true);
}

export async function openChat(id: string) {
  const prev = untracked(openChatId);
  if (prev && prev !== id) void api?.closeChat(prev).catch(() => {});
  openChatId.set(id);
  // Offline: what was loaded stays; the chat opens again once the link is back (refreshAll).
  if (!api || untracked(status).state !== "online") return;
  if (!untracked(chats)[id]) chatLoading.set(true);
  try {
    const r = await api.openChat(id);
    batch(() => {
      chats.update((c) => ({ ...c, [id]: feedless(r.items ?? []) }));
      chatMore.update((m) => ({ ...m, [id]: r.more ?? 0 }));
      if (r.agent) agentsById.update((m) => ({ ...m, [id]: r.agent }));
    });
    forgetArrived(id);
    void api.seen(id).catch(() => {});
  } catch (e) {
    toast(`Couldn't open the chat: ${errorText(e)}`, "error");
  } finally {
    chatLoading.set(false);
  }
}

export function closeChat(id: string) {
  if (untracked(openChatId) !== id) return;
  openChatId.set(null);
  // A thread the Inbox follows stays open on the Mac.
  if (!feeds.has(id)) void api?.closeChat(id).catch(() => {});
  // Left with no message: it goes (the Mac keeps it if one came in meanwhile).
  const a = untracked(agentsById)[id];
  if (a && unlisted(a)) {
    removeAgent(id);
    void api?.discard(id).catch(() => {});
  }
}

export async function loadEarlier(id: string) {
  if (!api || !(untracked(chatMore)[id] > 0)) return;
  const before = untracked(chats)[id]?.[0]?.id;
  const r = await api.pageChat(id, before).catch(() => null);
  if (!r) return;
  batch(() => {
    chats.update((c) => {
      const held = c[id] ?? [];
      const have = new Set(held.map((it) => it.id));
      return { ...c, [id]: [...feedless(r.items).filter((it) => !have.has(it.id)), ...held] };
    });
    chatMore.update((m) => ({ ...m, [id]: r.more }));
  });
}

function onItems(d: { id: string; items: ChatItem[] }) {
  if (!d?.id || !Array.isArray(d.items) || !untracked(chats)[d.id]) return;
  let arrived = 0;
  chats.update((c) => {
    const list = [...(c[d.id] ?? [])];
    const index = new Map(list.map((it, i) => [it.id, i]));
    for (const it of feedless(d.items)) {
      const i = index.get(it.id);
      if (i === undefined) {
        index.set(it.id, list.length);
        list.push(it);
        if (it.kind === "user" && !isBoardItem(it)) arrived++;
      } else list[i] = it;
    }
    return { ...c, [d.id]: list };
  });
  forgetArrived(d.id);
  if (arrived) sending.update((m) => (m[d.id]?.length ? { ...m, [d.id]: m[d.id].slice(arrived) } : m));
}

function onReset(d: { id: string; items: ChatItem[]; more?: number }) {
  if (!d?.id || !untracked(chats)[d.id]) return;
  batch(() => {
    chats.update((c) => ({ ...c, [d.id]: feedless(d.items ?? []) }));
    chatMore.update((m) => ({ ...m, [d.id]: d.more ?? 0 }));
  });
  forgetArrived(d.id);
}

/** Messages shown at once, until the transcript's own row comes. */
export const sending = signal<Record<string, { key: number; text: string }[]>>({});
let sendKeys = 0;

/** The last message that failed with no answer: the same one sent again soon keeps its id, so the
 * Mac doesn't send it twice (the link gave out after it got there). */
let lost: { id: string; text: string; mid: string; ms: number; sentMs: number; after?: string } | undefined;
const words = (t: string) => t.replace(/\s+/g, " ").trim().slice(0, 80);
/** Its row is in the chat: it got there, and the same words again are a new message. */
function forgetArrived(id: string) {
  const l = lost;
  if (!l || l.id !== id) return;
  const items = untracked(chats)[id] ?? [];
  const at = l.after ? items.findIndex((it) => it.id === l.after) + 1 : 0;
  // Its place isn't held: the latest rows, by when they were written (clocks a minute apart).
  const since = at > 0 ? items.slice(at) : items.slice(-12).filter((it) => !(Date.parse(it.ts ?? "") < l.sentMs - 60_000));
  if (since.some((it) => it.kind === "user" && !isBoardItem(it) && words(it.text).startsWith(words(l.text)))) lost = undefined;
}
const newMid = () => Array.from({ length: 16 }, () => Math.floor(Math.random() * 16).toString(16)).join("");

/** Send, or queue while it works (the Mac sends it when the turn ends). */
export async function sendMessage(id: string, text: string): Promise<boolean> {
  const t = text.trim();
  if (!t || !api) return false;
  written.add(id);
  // Writing to an agent takes it back from Shepherd.
  takeBack(id);
  const again = lost && lost.id === id && lost.text === t && Date.now() - lost.ms < 5 * 60_000 ? lost : undefined;
  const mid = again?.mid ?? newMid();
  const sentMs = again?.sentMs ?? Date.now();
  const after = again ? again.after : untracked(chats)[id]?.at(-1)?.id;
  lost = undefined;
  // (Not a command or a shell line: no row says it got there, and a second one is meant.)
  const failed = () => {
    if (/^[/!]/.test(t)) return;
    lost = { id, text: t, mid, ms: Date.now(), sentMs, after };
    forgetArrived(id);
  };
  const a = untracked(agentsById)[id];
  // (Antigravity's waiting plan, put aside or not: a message is the reply to it, and its queue waits for that.)
  const planWaits = a?.provider === "agy" && (a.state === "blocked" || a.state === "done") && /^Approve plan\b/i.test(a.statusMsg ?? "");
  if (a && !planWaits && (a.state === "working" || a.state === "starting" || (a.queued?.length ?? 0) > 0)) {
    const r = await run("Couldn't queue the message", () => api!.queue(id, t, mid));
    if (r === undefined) failed();
    if (r !== undefined) toast("Queued: it goes when the turn ends.");
    return r !== undefined;
  }
  const key = ++sendKeys;
  sending.update((m) => ({ ...m, [id]: [...(m[id] ?? []), { key, text: t }] }));
  const r = await run("Couldn't send", () => api!.send(id, t, mid));
  // Shown until the transcript's own row comes (onItems), or at most 15 s; at once if it failed.
  const drop = () => sending.update((m) => ({ ...m, [id]: (m[id] ?? []).filter((x) => x.key !== key) }));
  if (r === undefined) {
    failed();
    drop();
    return false;
  }
  setTimeout(drop, 15_000);
  return true;
}

export const interrupt = (id: string) => run("Couldn't stop", () => api!.interrupt(id));
export const pressKeys = (id: string, keys: string[], option?: string, text?: string, question?: string) => run("Couldn't answer", () => api!.pressKeys(id, keys, option, text, question));
export const stopAgent = (id: string) => run("Couldn't stop", () => api!.stop(id));
export const resumeAgent = (id: string) => run("Couldn't resume", () => api!.resume(id));
export const markUnread = (id: string) => run("Couldn't mark as unread", () => api!.unread(id));

function patch(id: string, p: Partial<Agent>) {
  agentsById.update((m) => (m[id] ? { ...m, [id]: { ...m[id], ...p } } : m));
}
export async function renameAgent(id: string, title: string) {
  const before = untracked(agentsById)[id]?.title;
  if (title.trim()) patch(id, { title: title.trim() });
  const r = await run("Couldn't rename", () => api!.rename(id, title));
  if (r === undefined && before !== undefined) patch(id, { title: before });
}
export async function pinAgent(id: string, pinned: boolean) {
  patch(id, { pinned: pinned || undefined });
  const r = await run(pinned ? "Couldn't pin" : "Couldn't unpin", () => api!.pin(id, pinned));
  if (r === undefined) patch(id, { pinned: !pinned || undefined });
}

export async function createAgent(p: CreateParams): Promise<Agent | undefined> {
  const a = await run("Couldn't start the agent", () => api!.create(p));
  if (a) agentsById.update((m) => ({ ...m, [a.id]: a }));
  return a;
}
export async function createThread(title: string): Promise<Agent | undefined> {
  const a = await run("Couldn't make the thread", () => api!.createThread(title));
  if (a) {
    agentsById.update((m) => ({ ...m, [a.id]: a }));
    refreshThreadsSoon();
  }
  return a;
}

const listsCache = signal<Record<string, ProviderLists>>({});
export const providerLists = (machine: string) => listsCache()[machine];
export async function loadProviders(machine: string) {
  const r = await api?.providers(isLocalSlug(machine) ? undefined : machine).catch(() => null);
  if (r) listsCache.update((m) => ({ ...m, [machine]: r }));
}
export const projectsOn = (machine: string) => api?.projects(isLocalSlug(machine) ? undefined : machine).catch(() => []) ?? Promise.resolve([]);
