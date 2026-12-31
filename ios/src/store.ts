// The app's state: the paired Macs, where the link to each stands, and their agents, threads,
// machines and open chats as their events keep them. Every id here says which Mac it belongs to
// (lib/ids.ts); every call goes through that Mac's MacApi (mac.ts). One Mac out of reach never
// holds up the others.
import { batch, computed, effect, lifecycle, network, signal, Storage, untracked, UrlScheme } from "nsh";
import { choiceIn } from "./lib/choice";
import { getConnector, getVault } from "./connector.ts";
import { appId, idOnMachine, isLocalSlug, macOf, ownId } from "./lib/ids.ts";
import { MacApi, type CreateParams, type ManagedSets, type ProviderLists, type ThreadInfo } from "./mac.ts";
import { CARD_ROWS, readOpenLink, type CardRow, type MacCard } from "./lib/flock.ts";
import { promptKind, type PromptKind } from "./lib/promptkind.ts";
import { DEVICE } from "./platform/device.ts";
import { startNotify, tellMacs } from "./platform/notify.ts";
import { fingerprint, fromB64url } from "./remote/bytes.ts";
import { decodeLink, LINK_PREFIX, previewLink, type PairPreview } from "./remote/pairing.ts";
import type { MacRecord } from "./remote/link.ts";
import type { LinkStatus, MacLink } from "./remote/session.ts";
import type { Agent, ChatItem, Machine } from "./lib/types.ts";
import { firstLine, hasFeed, isBoardItem, stripFeed } from "./lib/format.ts";
import { asksYou, says, stands } from "./lib/stands.ts";
import type { Status } from "./lib/status.ts";
import { groupCrew, isMember, matchesAgent, projectName, sections, threadFor } from "./lib/crew.ts";

// ---- toasts ---------------------------------------------------------------------------------
export type Toast = { id: number; text: string; tone: "info" | "error" };
export const toasts = signal<Toast[]>([]);
let toastIds = 0;
export function toast(text: string, tone: Toast["tone"] = "info") {
  const t = { id: ++toastIds, text, tone };
  toasts.update((l) => [...l.slice(-2), t]);
  setTimeout(() => toasts.update((l) => l.filter((x) => x.id !== t.id)), 4000);
}

/** The words for an error from a Mac (its `kind`), else its message. `id`: what it was about. */
export function errorText(e: unknown, id?: string): string {
  const err = e as { message?: string; kind?: string };
  if (err?.kind === "machine_offline") {
    const a = agentOf(id);
    // Its Mac answers, so it is the machine the agent runs on that doesn't.
    if (a && !isLocalSlug(a.machine) && statusOf(a.id).state === "online") return `${machineName(a.machine)} is offline`;
    return `${yourMac(id)} is offline`;
  }
  if (err?.kind === "timeout") return `${yourMac(id)} didn't answer in time`;
  return err?.message ?? String(e);
}

/** Asks the Mac that `id` belongs to; a failure is a toast, and undefined. */
async function run<T>(what: string, id: string, fn: (api: MacApi) => Promise<T>): Promise<T | undefined> {
  const m = untracked(() => macAt(id));
  if (!m) return void toast(`${what}: its Mac is no longer paired.`, "error");
  try {
    return await fn(m.api);
  } catch (e) {
    toast(`${what}: ${untracked(() => errorText(e, id))}`, "error");
    return undefined;
  }
}

// ---- the paired Macs --------------------------------------------------------------------------
export type Phase = "loading" | "welcome" | "paired";
export const phase = signal<Phase>("loading");
/** A link waiting on the pairing screen (scanned, opened or pasted), with its Mac's key and preview. */
export const pending = signal<{ link: string; key: string; preview: PairPreview } | null>(null);
/** Its Mac is paired already: the new pairing takes the old one's place. */
export const pendingAgain = () => macs().some((m) => m.key === pending()?.key);
export const pairError = signal<string | null>(null);
export const pairing = signal(false);
/** A pairing link was opened while a Mac is paired: the pairing screen is to show. */
export const pairAsked = signal(false);

function newMac(record: MacRecord, link: MacLink) {
  return {
    /** The Mac's own key, which stays its own however often it is paired. */
    key: record.dk,
    record,
    link,
    api: new MacApi(record.dk, link),
    status: signal<LinkStatus>(link.status()),
    machines: signal<Machine[]>([]),
    threads: signal<ThreadInfo[]>([]),
    loading: signal(false),
    /** Its agents and threads have come at least once: only then is nothing really nothing. */
    heard: signal(false),
    /** When its list of agents last came. */
    listedMs: signal(0),
    threadsTimer: null as ReturnType<typeof setTimeout> | null,
    stop: () => {},
  };
}
export type Mac = ReturnType<typeof newMac>;

/** In the order they were paired. */
export const macs = signal<Mac[]>([]);
/** More than one: then the app says which Mac each thing is on. */
export const several = () => macs().length > 1;
/** The Mac an app id belongs to. */
const macAt = (id: string | undefined) => (id ? macs().find((m) => m.key === macOf(id)) : undefined);
const apiAt = (id: string) => untracked(() => macAt(id))?.api;

const GONE: LinkStatus = { state: "offline", since: 0 };
/** Where the link to an id's Mac stands. */
export const statusOf = (id: string | undefined): LinkStatus => macAt(id)?.status() ?? GONE;
const online = (m: Mac) => m.status().state === "online";
export const anyOnline = () => macs().some(online);

const plainName = (m: Mac) => m.machines().find((x) => isLocalSlug(x.slug))?.name ?? m.record.name ?? "Mac";
/** A Mac's name; a second Mac of the same name is "Studio (2)". */
export function macName(m: Mac | undefined): string {
  if (!m) return "Mac";
  const name = plainName(m);
  const same = macs().filter((x) => plainName(x) === name);
  const n = same.indexOf(m);
  return n > 0 ? `${name} (${n + 1})` : name;
}
export const macNameOf = (id: string | undefined) => macName(macAt(id));
/** A Mac by its name, as the banners say it; "Your Mac" where it isn't known which. */
const yourMac = (id: string | undefined) => (macAt(id) ? macNameOf(id) : "Your Mac");
/** Shepherd, and on which Mac when there are several: each Mac has its own. */
export const shepherdOf = (id: string) => (several() ? `Shepherd on ${macNameOf(id)}` : "Shepherd");
/** "Studio", "Studio and Laptop", "Studio, Laptop and Mini"; longer than `max`: "3 Macs". */
export const listed = (names: string[], max = Infinity) => {
  const all = names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
  return names.length > 1 && all.length > max ? `${names.length} Macs` : all;
};
/** A name where there is little room, so what follows it still shows. */
export const short = (name: string, max = 22) => (name.length > max ? `${name.slice(0, max - 1).trimEnd()}…` : name);

/** A link the user brought (Camera, Paste Link): checked and previewed, never used without Pair. */
export function offerLink(text: string): boolean {
  pairError.set(null);
  const t = String(text ?? "").trim();
  try {
    const l = decodeLink(t);
    pending.set({ link: t, key: l.dk, preview: previewLink(l) });
    return true;
  } catch (e) {
    pending.set(null);
    pairError.set((e as Error).message);
    return false;
  }
}

/** The pairing screen shows: what a pairing says goes there, else in a toast. */
export const pairPage = signal(false);
/** Links opened while another is pairing: offered in turn once that is done. */
let nextLinks: string[] = [];
/** Offers the next link that still works; one that doesn't (it expired while it waited) is said. */
function offerNext(): boolean {
  for (let next = nextLinks.shift(); next; next = nextLinks.shift()) {
    if (offerLink(next)) return true;
    const why = untracked(pairError);
    pairError.set(null);
    let name = "";
    try {
      name = decodeLink(next, 0).name;
    } catch {}
    toast(`Couldn't use ${name ? `${name}'s link` : "the next link"}: ${why}`, "error");
  }
  return false;
}
/** Cancel on a link: the next one, if any waits. */
export function skipPending() {
  pending.set(null);
  offerNext();
}
/** The pairing page was left: nothing is offered again. */
export function dropPending() {
  nextLinks = [];
  pending.set(null);
}

/** Pairs with the Mac of the pending link; true once it is one of the paired Macs. */
export async function pairPending(): Promise<boolean> {
  const p = pending();
  if (!p || pairing()) return false;
  pairing.set(true);
  pairError.set(null);
  try {
    const r = await getConnector().pair(p.link, DEVICE);
    const m = newMac(r.record, r.link);
    const list = untracked(macs);
    const next = list.some((x) => x.key === m.key) ? list.map((x) => (x.key === m.key ? m : x)) : [...list, m];
    try {
      await getVault().save(next.map((x) => x.record));
    } catch (e) {
      r.link.close();
      throw e;
    }
    const before = list.find((x) => x.key === m.key);
    if (before) {
      // (Its old entry on the Mac goes with it.)
      if (untracked(before.status).state === "online") await before.api.leave().catch(() => {});
      before.stop();
    }
    batch(() => {
      pending.set(null);
      pairAsked.set(false);
      macs.set(next);
      phase.set("paired");
    });
    follow(m);
    if (next.length > 1) toast(`Paired with ${untracked(() => macName(m))}`);
    return true;
  } catch (e) {
    // (The next link takes the page: said over it.)
    if (untracked(pairPage) && !nextLinks.length) pairError.set(errorText(e));
    else {
      pending.set(null);
      toast(`Couldn't pair with ${p.preview.name}: ${errorText(e)}`, "error");
    }
    return false;
  } finally {
    pairing.set(false);
    if (nextLinks.length && offerNext()) pairAsked.set(true);
  }
}
/** A link from outside the pairing screen: shown there, whatever shows now. */
function askToPair(url: string) {
  offerLink(url);
  pairAsked.set(true);
}

const without = <T,>(all: Record<string, T>, mac: string) => Object.fromEntries(Object.entries(all).filter(([id]) => macOf(id) !== mac));

/** Forgets one Mac: drops the connection, its keys and all it showed here. The Mac keeps this
 * device listed until it is removed there; the keys it would need are gone from here. */
export async function forgetMac(m: Mac) {
  // (Told while it can be: else it would go on sending notifications here.)
  if (untracked(m.status).state === "online") await m.api.leave().catch(() => {});
  m.stop();
  for (const id of [...feeds]) if (macOf(id) === m.key) feeds.delete(id);
  for (const id of [...written]) if (macOf(id) === m.key) written.delete(id);
  shown = shown.filter((id) => macOf(id) !== m.key);
  lost = lost.filter((l) => macOf(l.id) !== m.key);
  awaited = awaited.filter((l) => macOf(l.id) !== m.key);
  flying = flying.filter((f) => macOf(f.id) !== m.key);
  for (const x of [...wantedLists]) if (macOf(x) === m.key) wantedLists.delete(x);
  batch(() => {
    macs.update((l) => l.filter((x) => x.key !== m.key));
    agentsById.update((x) => without(x, m.key));
    chats.update((x) => without(x, m.key));
    chatMore.update((x) => without(x, m.key));
    sending.update((x) => without(x, m.key));
    queueing.update((x) => without(x, m.key));
    answers.update((x) => without(x, m.key));
    // (One to an agent on another machine goes by that machine's key: by the Mac it was typed through.)
    drafts.update((x) => Object.fromEntries(Object.entries(without(x, m.key)).filter(([k]) => k === INBOX || draftMac[k] !== m.key)));
    unsent.update((l) => l.filter((u) => macOf(u.id) !== m.key));
    listsCache.update((x) => without(x, m.key));
    decisionsRead.update((x) => without(x, m.key));
    setManaged(m.key, { ids: [], released: [] });
    if (macOf(untracked(openChatId) ?? "") === m.key) openChatId.set(null);
    // Words meant for it go with it, never to another.
    if (macOf(untracked(inboxTarget)?.id ?? untracked(inboxDraftTo)?.id ?? "") === m.key) {
      inboxTarget.set(null);
      setInboxDraft("", "");
    }
    if (!untracked(macs).length) phase.set("welcome");
  });
  keepNow();
  try {
    await getVault().save(untracked(macs).map((x) => x.record));
  } catch (e) {
    toast(`Couldn't delete the keys kept here: ${errorText(e)}`, "error");
  }
}

/** The pairings kept here couldn't be read (a locked device): said, never taken for none. */
export const loadError = signal<string | null>(null);
let loadingMacs = false;
export async function loadMacs() {
  if (loadingMacs || untracked(phase) !== "loading") return;
  loadingMacs = true;
  loadError.set(null);
  let kept: MacRecord[];
  try {
    kept = await getVault().load();
    // (Before the first page: what wasn't sent is there with it.)
    await restoreUnsent(kept.map((rec) => rec.dk));
  } catch (e) {
    return loadError.set(errorText(e));
  } finally {
    loadingMacs = false;
  }
  const list = kept.map((rec) => newMac(rec, getConnector().connect(rec)));
  batch(() => {
    macs.set(list);
    phase.set(list.length ? "paired" : "welcome");
  });
  for (const m of list) follow(m);
}

/** A chat to open, asked for from outside the app: a notification, or the lock screen's card ("" is home). */
export const openAsked = signal<string | null>(null);

/** How each connected Mac's flock stands, for the lock screen: names and kinds, nothing an agent said. */
const macCards = computed(() => {
  const out: Record<string, MacCard> = {};
  for (const m of macs()) {
    if (!online(m) || !m.heard()) continue;
    const all = agentList().filter((a) => macOf(a.id) === m.key && !agentOff(a));
    const ask = all.filter(asksItself).sort((x, y) => y.activityMs - x.activityMs);
    const at = shepherdNeeds().threads.filter((t) => macOf(t.id) === m.key);
    const work = all.filter((a) => busy(a) && !asksItself(a)).sort((x, y) => (x.workingSinceMs ?? x.activityMs) - (y.workingSinceMs ?? y.activityMs));
    const words = (a: Agent) => (a.state === "error" ? "Stopped with an error" : ASK_WORDS[promptKind(a.prompt?.question ?? "")]);
    const row = (a: Agent, asks: boolean): CardRow => ({ agent: a.id, title: a.title.slice(0, 60), ...(a.scratch ? {} : { place: projectName(a).slice(0, 40) }), ...(asks ? { ask: words(a), ...(a.state === "error" ? { failed: true as const } : {}) } : stands(a).standing === "waiting" ? { wait: says(stands(a)) } : a.workingSinceMs ? { since: a.workingSinceMs } : {}) });
    out[m.key] = {
      at: Date.now(),
      needs: ask.length + at.length,
      working: work.length,
      rows: [...ask.map((a) => row(a, true)), ...at.map((t) => ({ agent: t.id, title: t.title.slice(0, 60), ask: t.state === "error" ? "Stopped with an error" : "Asks you to choose", ...(t.state === "error" ? { failed: true as const } : {}) })), ...work.map((a) => row(a, false))].slice(0, CARD_ROWS),
      ...(all.length ? { ended: Math.max(...all.map((a) => a.activityMs)) } : {}),
    };
  }
  return out;
});
const ASK_WORDS: Record<PromptKind, string> = { trust: "Asks for permission", command: "Wants to run a command", edit: "Wants to change a file", read: "Wants to read something", plan: "Has a plan to approve", question: "Has a question for you", permission: "Asks for permission" };

export async function boot() {
  // A pairing link the Camera opened, at launch or later; or the lock screen's card.
  UrlScheme.on("open", ({ url }) => {
    const to = readOpenLink(url);
    if (to !== undefined) return openAsked.set(to);
    if (!url.startsWith(LINK_PREFIX)) return;
    if (untracked(pairing)) {
      nextLinks = [...nextLinks.filter((l) => l !== url), url];
      return toast(nextLinks.length > 1 ? "That link comes after the others." : "That link comes next.");
    }
    askToPair(url);
  });
  effect(() => {
    void [drafts(), inboxTarget(), inboxDraftTo(), unsent()];
    keepSoon();
  });
  await loadMacs();
  void startNotify({
    macs: () => macs().map((m) => ({ key: m.key, tag: fingerprint(fromB64url(m.record.dk)).slice(-16), online: () => m.status().state === "online", register: m.api.pushRegister, unregister: m.api.pushUnregister, front: m.api.pushFront, cardUp: m.api.pushCard })),
    cards: () => macCards(),
    agentId: appId,
    open: (agent) => openAsked.set(agent),
  });
  // Back in the foreground, or the network came back: reconnect now, not after the backoff.
  const kickAll = () => untracked(macs).forEach((m) => m.link.kick());
  let wasActive = true;
  effect(() => {
    const active = lifecycle() === "active";
    if (!active) untracked(keepNow);
    if (active && !wasActive) {
      kickAll();
      untracked(lookAgain);
      if (untracked(loadError)) void loadMacs();
    }
    wasActive = active;
  });
  // (From Wi-Fi to cellular the old connection is dead without a word of it.)
  let route = "";
  effect(() => {
    const { online, kind } = network();
    const now = online ? kind : "";
    if (now && route !== now) kickAll();
    route = now;
  });
}

/** Hears a paired Mac's link and events, until it is forgotten or paired again. */
function follow(m: Mac) {
  const off = [
    m.link.onStatus((s) => m.status.set(s)),
    m.api.listen({
      open: () => void refreshMac(m),
      agents: (d) => onAgents(m, d),
      removed: removeAgent,
      items: onItems,
      reset: onReset,
      machines: (l) => m.machines.set(l),
      notice: (text) => toast(untracked(several) ? `${untracked(() => macName(m))}: ${text}` : text),
      managed: (d) => setManaged(m.key, d),
      decisions: (read) => setDecisions(m.key, read),
      push: () => void tellMacs(),
    }),
  ];
  m.stop = () => {
    for (const f of off) f();
    if (m.threadsTimer) clearTimeout(m.threadsTimer);
    m.link.close();
  };
  m.status.set(m.link.status());
  // A link already open when followed (pairing hands one over) said link.open before we listened.
  if (m.link.status().state === "online") void refreshMac(m);
}
/** Still one of the paired Macs, on this very link: an answer that comes later is dropped. */
const current = (m: Mac) => untracked(macs).includes(m);

/** Reconnect now (pull to refresh, Try Again); online: fetch everything again. One Mac, or all. */
export function reconnect(only?: Mac) {
  for (const m of only ? [only] : untracked(macs)) {
    const s = untracked(m.status);
    if (s.state === "online") {
      void refreshMac(m);
      continue;
    }
    if (s.state === "offline") retried.update((x) => ({ ...x, [m.key]: s }));
    m.link.kick();
  }
}
/** The word of each Mac's link that the user answered with Try Again: until its next, it is being dialed. */
const retried = signal<Record<string, LinkStatus>>({});
export const dialing = (m: Mac | undefined) => !!m && (m.status().state === "connecting" || retried()[m.key] === m.status());

// ---- the Macs' data -------------------------------------------------------------------------
export const agentsById = signal<Record<string, Agent>>({});
/** Every machine of every Mac, each Mac itself among them. */
export const machines = computed(() => macs().flatMap((m) => m.machines()));
/** Every Mac that is connected has said what it has. */
export const heardAll = () => macs().some((m) => m.heard()) && macs().every((m) => m.heard() || m.status().state !== "online");
export const refreshing = () => macs().some((m) => m.loading());

/** How long until something a Mac didn't answer is asked for again. */
const WAITS = [1000, 3000, 8000, 20_000];
/** Asked again, these would be refused again. */
const REFUSED = new Set(["not_found", "forbidden", "bad_request", "unknown_method", "phone_refused"]);
let askings = 0;
/** The latest asking for each thing, and the latest one answered. */
const asked = new Map<string, number>();
const answered = new Map<string, number>();
/** Something the app needs of a Mac without the user having asked for it: tried again, without a word, while the
 * link is the one it was asked over (the next one asks for everything), nobody has asked since, and it is still
 * `wanted`. `failed`: the first try did; `gaveUp`: the last. Undefined: it didn't come, or a later asking's did. */
async function fetched<T>(m: Mac, what: string, go: () => Promise<T>, o: { wanted?: () => boolean; failed?: () => void; gaveUp?: (e: unknown) => void } = {}): Promise<T | undefined> {
  const key = `${m.key} ${what}`;
  const link = untracked(m.status);
  const n = ++askings;
  asked.set(key, n);
  const ours = () => {
    const s = untracked(m.status);
    return current(m) && s.state === "online" && s.since === link.since && asked.get(key) === n && (o.wanted?.() ?? true);
  };
  for (let i = 0; ; i++) {
    try {
      const r = await go();
      if (!current(m) || (answered.get(key) ?? 0) > n) return undefined;
      answered.set(key, n);
      return r;
    } catch (e) {
      if (!i) o.failed?.();
      const last = i === WAITS.length || REFUSED.has(String((e as { kind?: string })?.kind));
      if (!last) await new Promise((res) => setTimeout(res, WAITS[i]));
      if (!ours()) return undefined;
      if (!last) continue;
      o.gaveUp?.(e);
      return undefined;
    }
  }
}

async function refreshMac(m: Mac) {
  const a = m.api;
  m.loading.set(true);
  let threadsSaid = false;
  const hear = () => threadsSaid && untracked(m.listedMs) && m.heard.set(true);
  let begun = false;
  /** What doesn't have to wait for the agents, should they not come at first. */
  const rest = () => {
    if (begun) return;
    begun = true;
    const said = () => {
      threadsSaid = true;
      hear();
    };
    void refreshThreads(m, said).then(said);
    void fetched(m, "decisions", a.decisions).then((d) => d && setDecisions(m.key, d));
    void fetched(m, "managed", a.managed).then((d) => d && setManaged(m.key, d));
    const open = untracked(openChatId);
    if (open && macOf(open) === m.key) void loadChat(open);
    // Back online: the Inbox's threads read again.
    for (const id of feeds) if (macOf(id) === m.key) void openFeed(id);
    for (const x of wantedLists) if (macOf(x) === m.key) void loadProviders(x);
  };
  // Its names and states; the agents don't wait for them.
  void fetched(m, "machines", a.machines).then((ms) => ms && m.machines.set(ms));
  const list = await fetched(m, "agents", a.agents, {
    failed: () => {
      m.loading.set(false);
      rest();
    },
    gaveUp: (e) => toast(`Couldn't load ${untracked(() => macName(m))}'s agents: ${untracked(() => errorText(e, appId(m.key, "")))}`, "error"),
  });
  if (list) {
    batch(() => {
      agentsById.update((x) => ({ ...without(x, m.key), ...Object.fromEntries(list.map((g) => [g.id, g])) }));
      list.forEach(heard);
      m.listedMs.set(Date.now());
    });
    hear();
    rest();
  }
  m.loading.set(false);
}

async function refreshThreads(m: Mac, failed?: () => void) {
  const r = await fetched(m, "threads", m.api.threads, { failed });
  if (r) m.threads.set(r);
}
const refreshThreadsSoon = (m: Mac | undefined) => {
  if (!m || m.threadsTimer) return;
  m.threadsTimer = setTimeout(() => {
    m.threadsTimer = null;
    void refreshThreads(m);
  }, 300);
};

/** What was held here for an agent until its Mac spoke of it again. */
function heard(a: Agent) {
  settleQueued(a);
  settleLost(a);
  settleAct(a);
  settleAnswer(a);
  turnOver(a);
}

function onAgents(m: Mac, d: { agents: Agent[]; full?: boolean }) {
  batch(() => {
    agentsById.update((x) => {
      const next = d.full ? without(x, m.key) : { ...x };
      for (const a of d.agents) next[a.id] = a;
      return next;
    });
    d.agents.forEach(heard);
  });
  for (const a of d.agents) {
    // (Only when the Mac agrees: an update on its way from before the pick isn't its answer.)
    const p = untracked(picks)[a.id];
    if (p?.modeLabel && p.modeLabel === a.modeLabel) setPick(a.id, "modeLabel", undefined);
    if (p?.effort && p.effort === a.effort) setPick(a.id, "effort", undefined);
    if (p?.modelChoice && p.modelChoice.id === a.modelChoice?.id) setPick(a.id, "modelChoice", undefined);
    if (p?.plan !== undefined && p.plan === !!a.plan) setPick(a.id, "plan", undefined);
  }
  if (d.agents.some((a) => a.role === "bot")) refreshThreadsSoon(m);
  for (const a of d.agents) if (a.unread && untracked(() => inView(a.id))) void m.api.seen(a.id).catch(() => {});
}

function removeAgent(id: string) {
  shown = shown.filter((x) => x !== id);
  batch(() => {
    // (Not left to the next reading of the threads: the Mac may drop before it.)
    untracked(() => macAt(id))?.threads.update((l) => (l.some((t) => t.id === id) ? l.filter((t) => t.id !== id) : l));
    agentsById.update(({ [id]: _, ...rest }) => rest);
    chats.update(({ [id]: _, ...rest }) => rest);
    if (untracked(openChatId) === id) openChatId.set(null);
  });
  refreshThreadsSoon(untracked(() => macAt(id)));
}

export const agentOf = (id: string | null | undefined) => (id ? agentsById()[id] : undefined);
const machineAt = (machine: string | undefined) => machines().find((m) => m.slug === machine);
export const machineName = (machine: string | undefined) => (!machine ? "Mac" : isLocalSlug(machine) ? macNameOf(machine) : machineAt(machine)?.name ?? ownId(machine));

/** Shepherd's threads on every Mac: the main chats first, then the latest active. From `threads.list`
 * when a Mac answers it, else from its bot's agents (role "bot"). */
export type ThreadRow = { id: string; title: string; kind: ThreadInfo["kind"]; state: Agent["state"]; stands: Status; unread: boolean; activityMs: number; lastReply?: string; project?: string };
/** As each Mac has them: a leader on a machine several Macs reach is here once for each. */
const everyThread = computed((): ThreadRow[] => {
  const byId = agentsById();
  const rows = macs().flatMap((m): ThreadRow[] => {
    const known = m.threads();
    return known.length
      ? known.map((t) => {
          const a = byId[t.id];
          return { id: t.id, title: t.kind === "general" ? "Shepherd" : t.title, kind: t.kind, state: a?.state ?? t.state, stands: stands(a ?? { state: t.state, unread: t.unread }), unread: a?.unread ?? t.unread, activityMs: a?.activityMs ?? Date.parse(t.activity), lastReply: t.lastReply, project: t.project ?? a?.thread?.project };
        })
      : Object.values(byId)
          .filter((a) => a.role === "bot" && macOf(a.id) === m.key)
          .map((a) => ({ id: a.id, title: (a.thread?.kind ?? "general") === "general" ? "Shepherd" : a.title, kind: a.thread?.kind ?? "general", state: a.state, stands: stands(a), unread: a.unread, activityMs: a.activityMs, lastReply: a.lastText, project: a.thread?.project }));
  });
  return rows;
});
export const threads = computed((): ThreadRow[] => {
  const byId = agentsById();
  // One leader on a machine that several Macs reach is one thread: through a Mac that reaches it now.
  const once = new Map<string, ThreadRow>();
  const good = (t: ThreadRow) => (byId[t.id] && reachable(byId[t.id]!) ? 2 : 0) + (t.id === openChatId() ? 1 : 0);
  for (const t of everyThread()) {
    const key = agentKey(t.id);
    const x = once.get(key);
    if (!x || good(t) > good(x)) once.set(key, t);
  }
  const rank = (k: ThreadRow["kind"]) => (k === "general" ? 0 : 1);
  return [...once.values()].sort((x, y) => rank(x.kind) - rank(y.kind) || (x.kind === "general" ? 0 : y.activityMs - x.activityMs));
});
const called = (t: ThreadRow) => ({ id: t.id, kind: t.kind, label: t.kind === "general" ? shepherdOf(t.id) : t.kind === "project" ? `#${t.project ?? t.title}` : t.title });
/** On the Mac `near` is on: the thread of that name ("": the main chat), and the one with that id of its Mac's. */
export const threadNamed = (near: string, name: string) => {
  const its = everyThread().filter((t) => macOf(t.id) === macOf(near));
  const t = name ? (its.find((x) => x.kind === "project" && (x.title === name || x.project === name.toLowerCase())) ?? its.find((x) => x.title === name)) : its.find((x) => x.kind === "general");
  return t && called(t);
};
export const threadWith = (near: string, own: string) => {
  // (A leader on another machine names one there without that machine in front.)
  const t = everyThread().find((x) => x.id === appId(macOf(near), own)) ?? everyThread().find((x) => macOf(x.id) === macOf(near) && idOnMachine(x.id) === own);
  return t && called(t);
};
/** Where a thread is, when that needs saying: a project's leader is on its project's machine, whichever Mac reaches it. */
export const threadPlace = (id: string) => {
  const a = agentOf(id);
  return a && !isLocalSlug(a.machine) ? machineName(a.machine) : several() ? macNameOf(id) : undefined;
};
/** Each Mac's main chat. The app shows them as one, Shepherd's. */
export const generals = computed(() => threads().filter((t) => t.kind === "general"));
export const isGeneral = (id: string | null | undefined) => {
  const a = agentOf(id);
  return a?.role === "bot" && (a.thread?.kind ?? "general") === "general";
};
/** The threads as Home lists them: one main chat for all the Macs, with the most pressing state. */
export const threadRows = computed((): ThreadRow[] => {
  const all = generals();
  if (all.length < 2) return threads();
  const latest = all.reduce((x, y) => (y.activityMs > x.activityMs ? y : x));
  const most = all.find((t) => t.stands.standing === "needs") ?? all.find((t) => t.stands.busy) ?? all.find((t) => t.stands.standing === "error") ?? all.find((t) => t.unread) ?? latest;
  const inbox: ThreadRow = {
    // Opened on a Mac that answers.
    ...(all.find((t) => statusOf(t.id).state === "online") ?? all[0]),
    state: most.state,
    stands: most.stands,
    unread: all.some((t) => t.unread),
    activityMs: latest.activityMs,
    lastReply: latest.lastReply,
  };
  return [inbox, ...threads().filter((t) => t.kind !== "general")];
});

const HIDDEN_ROLES = new Set(["bot", "setup", "service", "script"]);
const busy = (a: Agent) => stands(a).busy;
/** Sent to from this phone: not blank, whatever the Mac's list still says. */
const written = new Set<string>();
/** A new agent no one has written to stays off the list, except while its chat is open, words wait in its field, or it needs you. */
const unlisted = (a: Agent) => !!a.blank && !written.has(a.id) && a.id !== openChatId() && stands(a).standing !== "needs" && !draftOf(a.id);
/** One machine, however many of the Macs reach it: by its key, else by its place on its Mac. */
const machineKey = (machine: string) => machineAt(machine)?.fingerprint ?? machine;
const reachable = (a: Agent) => statusOf(a.id).state === "online" && a.machineState !== "offline";
/** An agent, by whichever Mac it is reached. */
export const agentKey = (id: string) => {
  const a = agentOf(id);
  const k = a && machineKey(a.machine!);
  return a && k !== a.machine ? `${k}/${idOnMachine(id)}` : id;
};
/** Out of reach through its Mac: the same agent through one that reaches it now. */
export const otherPath = (id: string) => {
  const a = agentOf(id);
  if (!a || reachable(a) || agentKey(id) === id) return undefined;
  return Object.values(agentsById()).find((x) => x.id !== id && reachable(x) && agentKey(x.id) === agentKey(id))?.id;
};
/** Every coding agent once. Terminals are left out (the app has no terminal). One on a machine that
 * several Macs reach comes through a Mac that reaches it now, and whose Shepherd has it if one does. */
const agentList = computed(() => {
  const held = new Map<string, Agent>();
  const better = (a: Agent) => (reachable(a) ? 4 : 0) + (isManaged(a.id) ? 2 : 0) + (a.id === openChatId() ? 1 : 0);
  const inReach = new Set(machines().filter((m) => m.state === "online" && statusOf(m.slug).state === "online").map((m) => machineKey(m.slug)));
  for (const a of Object.values(agentsById())) {
    if (a.role && HIDDEN_ROLES.has(a.role)) continue;
    if (a.provider === "shell") continue;
    if (unlisted(a)) continue;
    const k = machineKey(a.machine!);
    // What a Mac out of reach last knew of a machine another reaches now is old.
    if (k !== a.machine && inReach.has(k) && !reachable(a)) continue;
    const key = agentKey(a.id);
    const x = held.get(key);
    if (!x || better(a) > better(x)) held.set(key, a);
  }
  return [...held.values()];
});

/** Whose each agent is: the user's own, a worker under the Shepherd thread its news goes to, or a
 * swarm's member under its coordinator. The user's own are the only ones the Agents list has. */
const crew = computed(() => {
  const own: Agent[] = [];
  const workers: Agent[] = [];
  const under = new Map<string, Agent[]>();
  const home = new Map<string, string>();
  const put = (id: string, a: Agent) => void under.set(id, [...(under.get(id) ?? []), a]);
  const all = agentList();
  const swarmKey = (a: Agent) => `${machineKey(a.machine!)}/${a.swarm!.id}`;
  const leads = new Map(all.filter((a) => a.swarm && !isMember(a)).map((a) => [swarmKey(a), a.id]));
  const byMac = new Map<string, ThreadRow[]>();
  const shown = new Map(threads().map((t) => [agentKey(t.id), t.id]));
  const one = (id: string) => shown.get(agentKey(id)) ?? id;
  for (const t of everyThread()) byMac.set(macOf(t.id), [...(byMac.get(macOf(t.id)) ?? []), t]);
  for (const a of all) {
    const lead = isMember(a) ? leads.get(swarmKey(a)) : undefined;
    // (Without a Shepherd on its Mac there is no thread to stand under: it is listed.)
    const its = lead ? undefined : isManaged(a.id) ? threadFor(a, byMac.get(macOf(a.id)) ?? []) : undefined;
    const at = its && { home: one(its.home), also: its.also && one(its.also) };
    if (lead) put(lead, a);
    else if (at) {
      workers.push(a);
      put(at.home, a);
      if (at.also) put(at.also, a);
      // One the user pinned is theirs to see among their own too.
      if (a.pinned) own.push(a);
    } else own.push(a);
    const place = lead ?? at?.home;
    if (place) home.set(a.id, place);
  }
  return { own, workers, under, home };
});
/** The agents under this one: a thread's workers (the main chat: every Mac's), or a swarm's members. */
export const crewOf = (id: string | undefined): Agent[] => (!id ? [] : isGeneral(id) ? generals().flatMap((g) => crew().under.get(g.id) ?? []) : (crew().under.get(id) ?? []));
/** (One that looked something up and has told its thread is behind that answer.) */
export const crewGroups = (id: string | undefined) => groupCrew(crewOf(id).filter((a) => !a.look?.done || a.pinned || asksItself(a) || a.state === "working"));
/** Whoever gets to know the project of this thread now. */
export const surveying = (thread: string) => Object.values(agentsById()).filter((a) => a.look?.survey && !a.look.done && macOf(a.id) === macOf(thread) && (a.by === thread || a.by === ownId(thread)));
/** On the Mac `near` is on: a worker by its own id, or its first characters. */
export const workerWith = (near: string, own: string) => agentsById()[appId(macOf(near), own)] ?? Object.values(agentsById()).find((a) => macOf(a.id) === macOf(near) && (ownId(a.id).startsWith(own) || idOnMachine(a.id).startsWith(own)));
/** The thread (or coordinator) a worker stands under. */
export const crewHome = (id: string | undefined) => (id ? crew().home.get(id) : undefined);
export const workerCount = () => crew().workers.length;

// ---- out of reach, for more than a moment ----
/** Macs that have been out of reach for more than a moment, by key. Most reconnects are over before anyone
 * needs to hear of them: until then the page stays as it is. (Counted in ticks: the time the app was
 * suspended isn't time without the Mac.) */
const gone = signal("");
const BRIEF = 3;
const missed = new Map<string, number>();
setInterval(
  () =>
    untracked(() => {
      for (const m of macs()) m.status().state === "online" ? missed.delete(m.key) : missed.set(m.key, (missed.get(m.key) ?? 0) + 1);
      gone.set(macs().filter((m) => (missed.get(m.key) ?? 0) > BRIEF).map((m) => m.key).join(" "));
    }),
  500,
);
export const macAway = (m: Mac) => {
  const s = m.status().state;
  return s === "connecting" || s === "offline" ? gone().split(" ").includes(m.key) : s !== "online";
};
/** Every Mac is away: what shows is old, and nobody can be answered. */
export const allAway = () => macs().length > 0 && macs().every(macAway);
/** What an id's Mac last said of it is old. */
export const away = (id: string) => macs().some((m) => m.key === macOf(id) && macAway(m));

/** Out of reach: its Mac (said on the row only with several: one Mac's banner says it), or its machine. */
export const agentOff = (a: Agent) => (several() && away(a.id)) || (!isLocalSlug(a.machine) && machineAt(a.machine)?.state !== "online");
/** Waits for the user, and can hear the answer. */
const asksItself = (a: Agent) => asksYou(stands(a)) && !agentOff(a);
/** The first of its swarm that waits for the user: its row is away, so the coordinator's says it. */
export const askingMember = (a: Agent) => crew().under.get(a.id)?.find(asksItself);
const asks = (a: Agent) => asksItself(a) || !!askingMember(a);
/** What of Shepherd's waits for the user: its workers, and its threads. */
export const shepherdNeeds = computed(() => ({
  workers: crew().workers.filter(asks).sort((x, y) => y.activityMs - x.activityMs),
  threads: threads().filter((t) => asksYou(t.stands) && !away(t.id)),
}));

// ---- the Agents list: narrowed to a project or a machine, by what the user does next ------------
export type AgentFilter = { kind: "project" | "machine"; id: string };
const chosenFilter = signal<AgentFilter | null>(null);
export const setAgentFilter = (f: AgentFilter | null) => chosenFilter.set(f);
/** The machine, whichever Mac reaches it. */
const placeOf = (a: Agent) => machineKey(a.machine!);
const filterHas = (f: AgentFilter, a: Agent) => (f.kind === "project" ? projectName(a) === f.id : placeOf(a) === f.id);
/** What the list can be narrowed to: projects, then machines, each only when there are several to choose from. */
export const agentFilters = computed((): (AgentFilter & { label: string; asks: boolean; off: boolean })[] => {
  const list = [...crew().own].sort((x, y) => y.activityMs - x.activityMs);
  const chips = (kind: AgentFilter["kind"], idOf: (a: Agent) => string, label: (a: Agent) => string) => {
    const by = new Map<string, Agent[]>();
    for (const a of list) by.set(idOf(a), [...(by.get(idOf(a)) ?? []), a]);
    return by.size < 2 ? [] : [...by].map(([id, l]) => ({ kind, id, label: label(l[0]), asks: l.some(asks), off: kind === "machine" && l.every(agentOff) }));
  };
  const byName = (x: { label: string }, y: { label: string }) => x.label.localeCompare(y.label);
  return [...chips("project", projectName, projectName).sort(byName), ...chips("machine", placeOf, (a) => machineName(a.machine)).sort(byName)];
});
/** The one chosen, while it is still there. */
export const agentFilter = computed(() => {
  const f = chosenFilter();
  return f && agentFilters().some((x) => x.kind === f.kind && x.id === f.id) ? f : null;
});
export const manyMachines = computed(() => new Set(crew().own.map(placeOf)).size > 1);
export const ownAgents = () => crew().own;
export const agentSections = computed(() => {
  const f = agentFilter();
  return sections(f ? crew().own.filter((a) => filterHas(f, a)) : crew().own, asks);
});
/** All that waits for the user, wherever it is: Shepherd's first, then the user's own. */
export const waiting = computed(() => ({ threads: shepherdNeeds().threads, agents: [...shepherdNeeds().workers, ...crew().own.filter((a) => asks(a) && !crew().home.has(a.id)).sort((x, y) => y.activityMs - x.activityMs)] }));
const whyFailed = (a: Agent | undefined) => firstLine(a?.exitReason ?? "", 200) || "Stopped with an error";
const promptLine = (a: Agent | undefined) => (a?.prompt ? firstLine(a.prompt.question, 200) : undefined);
/** The question a thread waits on: as its Mac says it, else in the chat held here, else in its last words. */
function asksWhat(a: Agent | undefined): string | undefined {
  if (a?.asksWhat) return a.asksWhat;
  const it = a?.asks ? chats()[a.id]?.find((x) => a.asks!.endsWith(`:${x.id}`)) : undefined;
  return choiceIn((it as { text?: string } | undefined)?.text ?? a?.lastText ?? "")?.ask.question;
}
/** The same as one list, each with what it asks in a line, and how it stands. */
export const waitingList = computed(() => [
  ...waiting().threads.map((t) => {
    const a = agentsById()[t.id];
    return { id: t.id, title: t.title, failed: t.state === "error", says: says(t.stands), ask: t.state === "error" ? whyFailed(a) : (promptLine(a) ?? asksWhat(a) ?? "Asks you to choose") };
  }),
  ...waiting().agents.map((a) => {
    const w = asksItself(a) ? a : (askingMember(a) ?? a);
    const ask = w.state === "error" ? whyFailed(w) : (w.swarm?.ask ?? promptLine(w) ?? (w.statusMsg ? firstLine(w.statusMsg, 200) : "Waiting for your answer"));
    // (A member speaks through its coordinator's row: whose words they are. A board's question names them itself.)
    return { id: a.id, title: a.title, failed: w.state === "error", says: says(stands(w)), ask: w === a || w.swarm?.ask ? ask : `${w.swarm?.name ?? w.title}: ${ask}` };
  }),
]);
export const agentsAsk = computed(() => crew().own.some(asks));
/** The whole flock, for the line under the app's name: who waits for the user, who is at work. */
export const flock = computed(() => {
  const all = agentList().filter((a) => !agentOff(a));
  const needs = all.filter(asksItself).length + shepherdNeeds().threads.length;
  return { needs, working: all.filter((a) => busy(a) && !asksItself(a)).length, reachable: anyOnline() };
});

/** Every thread and agent a search finds, Shepherd's workers too. */
export function searchAll(text: string) {
  const q = text.trim().toLowerCase();
  if (!q) return { threads: [], agents: [] };
  return {
    threads: threadRows().filter((t) => `${t.title} ${t.lastReply ?? ""}`.toLowerCase().includes(q)),
    agents: agentList().filter((a) => matchesAgent(a, q, machineName(a.machine))).sort((x, y) => y.activityMs - x.activityMs),
  };
}

/** A new agent can start there now: that very way to the machine is up. */
export const canStart = (machine: string) => statusOf(machine).state === "online" && (isLocalSlug(machine) || machineAt(machine)?.state === "online");
/** The machines to choose from, the chosen one always among them, by the way it was chosen. One that
 * drops out stays, marked: the choice never moves to another machine by itself. */
export const startChoices = (chosen: string) => {
  const list = startable().map((m) => (chosen && canStart(chosen) && machineKey(m.id) === machineKey(chosen) ? { ...m, id: chosen } : m));
  return !chosen || list.some((m) => m.id === chosen) ? list : [...list, { id: chosen, label: `${machineName(chosen)} (offline)` }];
};
/** Where a new agent can start: each Mac online and the machines it reaches now, each once. */
export const startable = computed(() => {
  const seen = new Set<string>();
  const list = macs().filter(online).flatMap((m) => {
    const others = m.machines().filter((x) => !isLocalSlug(x.slug) && x.state === "online").map((x) => x.slug);
    return [appId(m.key, "local"), ...others];
  }).filter((id) => !seen.has(machineKey(id)) && seen.add(machineKey(id)));
  const named = (id: string) => list.filter((x) => machineName(x) === machineName(id)).length;
  // Two machines of one name: each with its Mac's.
  return list.map((id) => ({ id, label: named(id) > 1 && !isLocalSlug(id) ? `${machineName(id)} · ${macNameOf(id)}` : machineName(id) }));
});

// ---- chats ------------------------------------------------------------------------------------
export const chats = signal<Record<string, ChatItem[]>>({});
export const chatMore = signal<Record<string, number>>({});
export const openChatId = signal<string | null>(null);
export const chatLoading = signal(false);

/** The feed block before the user's words in the main chat is context for the bot, not the user's text. */
const feedless = (items: ChatItem[]) => items.map((it) => (it.kind === "user" && hasFeed(it.text) ? { ...it, text: stripFeed(it.text) } : it));

// ---- Shepherd's main chat (the "Inbox" of the code): every Mac's in one timeline (see lib/inbox.ts) ----
/** The other Macs' main chats, held while it shows: opened without becoming the open chat. */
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
    if (untracked(openChatId) !== id) void apiAt(id)?.closeChat(id).catch(() => {});
  }
}
async function openFeed(id: string) {
  const m = untracked(() => macAt(id));
  if (!m || untracked(m.status).state !== "online") return;
  // (One its Mac can't open now: the others go on without it.)
  const r = await fetched(m, `chat ${id}`, () => m.api.openChat(id), { wanted: () => feeds.has(id) || untracked(openChatId) === id });
  if (r) chatCame(m, id, r);
}
/** How often each chat came whole from its Mac. */
export const chatsCame = signal<Record<string, number>>({});
/** Of what was loaded before the page that came, this much stays. */
const KEPT_EARLIER = 480;
/** Its latest page, with the earlier ones held before it: whoever reads up there keeps their place. */
function joined(held: readonly ChatItem[], more: number, page: ChatItem[], pageMore: number): { items: ChatItem[]; more: number } {
  const at = page.length ? held.findIndex((it) => it.id === page[0]!.id) : -1;
  if (at <= 0) return { items: page, more: pageMore };
  const from = Math.max(0, at - KEPT_EARLIER);
  return { items: [...held.slice(from, at), ...page], more: more + from };
}
/** A chat as its Mac just gave it. */
function chatCame(m: Mac, id: string, r: Awaited<ReturnType<MacApi["openChat"]>>) {
  // Left meanwhile: the Mac needn't send its news.
  if (untracked(openChatId) !== id && !feeds.has(id)) return void m.api.closeChat(id).catch(() => {});
  batch(() => {
    const now = joined(untracked(chats)[id] ?? [], untracked(chatMore)[id] ?? 0, feedless(r.items ?? []), r.more ?? 0);
    chats.update((c) => ({ ...c, [id]: now.items }));
    chatMore.update((x) => ({ ...x, [id]: now.more }));
    chatsCame.update((c) => ({ ...c, [id]: (c[id] ?? 0) + 1 }));
    if (r.agent) {
      agentsById.update((x) => ({ ...x, [id]: r.agent! }));
      heard(r.agent);
    }
    forgetArrived(id);
    if (untracked(openChatId) === id) chatLoading.set(false);
  });
  if (untracked(() => inView(id)) && (untracked(openChatId) === id || r.agent?.unread)) void m.api.seen(id).catch(() => {});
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
/** What one Mac says of its own; the other Macs' stay. */
function setManaged(mac: string, d: ManagedSets) {
  const mine = (s: ReadonlySet<string>, ids: string[]) => new Set([...[...s].filter((id) => macOf(id) !== mac), ...ids]);
  batch(() => {
    if (d.ids) managed.update((s) => mine(s, d.ids!));
    if (d.released) released.update((s) => mine(s, d.released!));
  });
}
export async function handOver(a: Agent) {
  const was = untracked(released).has(a.id);
  managed.update((s) => new Set([...s, a.id]));
  released.update((s) => new Set([...s].filter((x) => x !== a.id)));
  const r = await run("Couldn't hand it over to Shepherd", a.id, (api) => api.handOver(a.id, isLocalSlug(a.machine) ? undefined : a));
  const to = untracked(() => shepherdOf(a.id));
  if (r === undefined) {
    managed.update((s) => new Set([...s].filter((x) => x !== a.id)));
    if (was) released.update((s) => new Set([...s, a.id]));
  } else toast(r?.project ? `Handed over to ${to} · #${r.project} reports on it` : `Handed over to ${to}`);
}
/** `quiet`: a message to it does it, and says itself what fails. */
export function takeBack(id: string, quiet = false) {
  if (!untracked(() => isManaged(id))) return;
  const a = untracked(agentsById)[id];
  const had = { managed: untracked(managed).has(id), released: untracked(released).has(id) };
  batch(() => {
    managed.update((s) => new Set([...s].filter((x) => x !== id)));
    if (a?.dispatched || a?.managed) released.update((s) => new Set([...s, id]));
  });
  const api = apiAt(id);
  if (!api) return;
  api.release(id).catch((e) => {
    if (!apiAt(id)) return;
    // Still Shepherd's.
    batch(() => {
      if (had.managed) managed.update((s) => new Set([...s, id]));
      if (!had.released) released.update((s) => new Set([...s].filter((x) => x !== id)));
    });
    if (!quiet) toast(`Couldn't take over: ${untracked(() => errorText(e, id))}`, "error");
  });
}

/** Where the main chat's composer sends: the Shepherd of a bubble replied to (with its quote). */
export type InboxTarget = { id: string; title: string; quote?: string; decision?: string };
export const inboxTarget = signal<InboxTarget | null>(null);
/** The Mac whose Shepherd hears what is written in the Inbox itself, as the user chose it. */
const inboxMac = signal<string | null>(null);
/** Whom the words in the Inbox's field are for, when they aren't a reply: held from the first one
 * typed, so nothing but the user's own choice gives them to another. */
export const inboxDraftTo = signal<{ id: string; title: string } | null>(null);
/** The user chose a Mac's Shepherd: for what comes, and for what is typed. */
export function writeTo(general: string) {
  batch(() => {
    inboxMac.set(macOf(general));
    inboxTarget.set(null);
    inboxDraftTo.set(untracked(drafts)[INBOX] ? { id: general, title: untracked(() => shepherdOf(general)) } : null);
  });
}
/** A message went to this Shepherd: the next one is for it too, until the user chooses. */
export const wroteTo = (general: string) => inboxMac.set(macOf(general));
/** Its Mac is still paired. */
export const isPaired = (id: string) => !!macAt(id);
/** What is typed in the Inbox's field, whomever it is for. */
export const inboxDraft = () => drafts()[INBOX] ?? "";
/** The General thread the Inbox writes to: whom the draft is for, else the chosen Mac's, else the
 * one the Inbox opened on. It may be gone: then nothing can be sent until the user chooses. */
export const inboxThread = (opened: string) => inboxDraftTo()?.id ?? generals().find((t) => macOf(t.id) === inboxMac())?.id ?? opened;

/** Replies in Shepherd's threads that need the user's call: read by the user, here or on the Mac, or by the bot. */
export const decisionsRead = signal<Record<string, number>>({});
export const isDecisionRead = (key: string) => (decisionsRead()[key] ?? 0) > 0;
export function markDecision(key: string, read: boolean) {
  const api = apiAt(key);
  if (!api) return;
  const before = untracked(decisionsRead)[key];
  const mine = read ? Date.now() : -Date.now();
  decisionsRead.update((m) => ({ ...m, [key]: mine }));
  api.markDecision(key, read).then(
    (m) => m && setDecisions(macOf(key), m),
    (e) => {
      // (Marked again since, or the Mac has said: that stands.)
      if (!apiAt(key) || untracked(decisionsRead)[key] !== mine) return;
      decisionsRead.update(({ [key]: _, ...rest }) => (before === undefined ? rest : { ...rest, [key]: before }));
      toast(`Couldn't mark it as ${read ? "read" : "needing your call"}: ${untracked(() => errorText(e, key))}`, "error");
    },
  );
}
function setDecisions(mac: string, read: Record<string, number>) {
  if (untracked(macs).some((m) => m.key === mac)) decisionsRead.update((x) => ({ ...without(x, mac), ...read }));
}
/** Open decisions by Shepherd, as the main chat shows them: an answer to it clears its only one. */
export const openDecisions = signal<Record<string, string[]>>({});
/** The decision a message to a thread answers: the one quoted, else its only open one. */
export function decisionAnswered(thread: string, quoted?: string): string | undefined {
  const open = untracked(openDecisions)[thread] ?? [];
  return quoted ?? (open.length === 1 ? open[0] : undefined);
}

/** The chats on screen, the one on top last: a chat opened from another goes back to it. */
let shown: string[] = [];
/** The user has it before them: the open chat, or any Mac's General thread while the Inbox is open. Not while the
 * app is behind another, or the phone locked: what comes then is read once they are back (lookAgain). */
const inView = (id: string) => lifecycle() === "active" && (id === openChatId() || (feeds.has(id) && isGeneral(id) && isGeneral(openChatId())));
function lookAgain() {
  const open = openChatId();
  for (const id of new Set([...(open ? [open] : []), ...feeds])) if (inView(id) && (id === open || agentOf(id)?.unread)) void apiAt(id)?.seen(id).catch(() => {});
}

export async function openChat(id: string) {
  const prev = untracked(openChatId);
  if (prev && prev !== id && !feeds.has(prev)) void apiAt(prev)?.closeChat(prev).catch(() => {});
  shown = [...shown.filter((x) => x !== id), id];
  openChatId.set(id);
  // The other Macs' part of the Inbox is read with it.
  for (const f of feeds) if (untracked(() => agentOf(f)?.unread && inView(f))) void apiAt(f)?.seen(f).catch(() => {});
  await loadChat(id);
}

async function loadChat(id: string) {
  const m = untracked(() => macAt(id));
  // Offline: what was loaded stays; the chat opens again once the link is back (refreshMac).
  const up = !!m && untracked(m.status).state === "online";
  chatLoading.set(up && !untracked(chats)[id]);
  if (!up) return;
  let gone = false;
  const r = await fetched(m, `chat ${id}`, () => m.api.openChat(id), {
    wanted: () => untracked(openChatId) === id || feeds.has(id),
    gaveUp: (e) => {
      gone = true;
      // (Its machine is away: the page says so.)
      if (untracked(openChatId) === id && untracked(agentsById)[id]?.machineState !== "offline") toast(`Couldn't open the chat: ${untracked(() => errorText(e, id))}`, "error");
    },
  });
  if (r) chatCame(m, id, r);
  // (Asked for again since: that one says when.)
  else if (untracked(openChatId) === id && (gone || untracked(m.status).state !== "online")) chatLoading.set(false);
}

export function closeChat(id: string) {
  const held = shown.includes(id);
  shown = shown.filter((x) => x !== id);
  // Removed on its Mac while it showed: only what is under it is left to open.
  if (!held) return reopenUnder();
  const top = untracked(openChatId) === id;
  if (top) {
    // A thread the Inbox follows stays open on its Mac.
    if (!feeds.has(id)) void apiAt(id)?.closeChat(id).catch(() => {});
    openChatId.set(null);
  }
  // Left with no message: it goes (the Mac keeps it if one came in meanwhile).
  const a = untracked(agentsById)[id];
  if (a && untracked(() => unlisted(a))) {
    removeAgent(id);
    void apiAt(id)?.discard(id).catch(() => {});
  }
  reopenUnder();
}
function reopenUnder() {
  const under = shown.at(-1);
  if (under && !untracked(openChatId)) void openChat(under);
}
/** An agent started after all, once its sheet was gone: one with no message isn't kept. */
export function dropBlank(id: string) {
  const a = untracked(agentsById)[id];
  if (!a?.blank || shown.includes(id)) return;
  removeAgent(id);
  void apiAt(id)?.discard(id).catch(() => {});
}

/** What is typed and not sent, by chat: it outlives leaving the chat, and a change of the Mac an
 * agent is reached through. The Inbox has one, with whom it is for (inboxTarget, inboxDraftTo). */
const INBOX = "inbox";
export const drafts = signal<Record<string, string>>({});
export const draftKey = (id: string) => (isGeneral(id) ? INBOX : agentKey(id));
/** (Under the bare id: typed before the Mac said which machine that is.) */
export const draftOf = (id: string) => drafts()[draftKey(id)] ?? drafts()[id] ?? "";
/** Through which Mac each was typed: a machine's own key says none. */
const draftMac: Record<string, string> = {};
export function setDraft(id: string, text: string) {
  const key = untracked(() => draftKey(id));
  draftMac[key] = macOf(id);
  drafts.update(({ [key]: _, [id]: __, ...rest }) => (text ? { ...rest, [key]: text } : rest));
}
/** The Inbox's field: `general`, whom it writes to now when it isn't a reply. */
export function setInboxDraft(general: string, text: string) {
  batch(() => {
    drafts.update(({ [INBOX]: _, ...rest }) => (text ? { ...rest, [INBOX]: text } : rest));
    if (!text) inboxDraftTo.set(null);
    else if (!untracked(inboxTarget) && !untracked(inboxDraftTo)) inboxDraftTo.set({ id: general, title: untracked(() => shepherdOf(general)) });
  });
}
/** The same question, whatever ticks in it: a spinner at a line's start, and times (as the core compares). */
const stillText = (q: string) => q.replace(/^[^\p{L}\p{N}$]+/gmu, "").replace(/\b\d+(\.\d+)?\s?(ms|s|m|h)\b( \d+(\.\d+)?\s?(ms|s|m|h)\b)*/g, "#");
export const sameQuestion = (a: string, b: string) => stillText(a) === stillText(b);
/** An answer being typed on an agent's card, for that question only: it outlives leaving the chat, and goes
 * once it is given or the agent asks something else. `open`: its field shows. */
export type Answer = { question: string; row: string; text: string; open: boolean };
const answers = signal<Record<string, Answer>>({});
export const answerOf = (id: string, question: string) => {
  const x = answers()[id];
  return x && sameQuestion(x.question, question) ? x : undefined;
};
export const setAnswer = (id: string, x: Answer | undefined) => answers.update(({ [id]: _, ...rest }) => (x ? { ...rest, [id]: x } : rest));
function settleAnswer(a: Agent) {
  const x = untracked(answers)[a.id];
  // (A card gone for a moment, while the screen is drawn again, isn't an answer.)
  if (x && (a.prompt ? !sameQuestion(a.prompt.question, x.question) : a.state !== "blocked")) setAnswer(a.id, undefined);
}

/** Messages that didn't go, with whom each was for: sent again only there. */
/** `unsure`: on its way when the app was closed. Its chat may show that it arrived: not offered before that came. */
export type Unsent = { key: number; inbox: boolean; id: string; to: string; text: string; decision?: string; unsure?: boolean };
export const unsent = signal<Unsent[]>([]);
let unsentKeys = 0;
export const keepUnsent = (u: Omit<Unsent, "key">) => unsent.update((l) => [...l, { ...u, key: ++unsentKeys }]);
export const dropUnsent = (key: number) => unsent.update((l) => l.filter((u) => u.key !== key));
const mayHaveCome = (u: Unsent, id: string) => !!u.unsure && !chats()[u.id] && (u.inbox || !chats()[id]) && ["online", "connecting"].includes(statusOf(u.id).state);
export const unsentIn = (id: string) => unsent().filter((u) => (isGeneral(id) ? u.inbox : !u.inbox && agentKey(u.id) === agentKey(id)) && !mayHaveCome(u, id));

/** True once a page came. */
export async function loadEarlier(id: string): Promise<boolean> {
  const m = untracked(() => macAt(id));
  if (!m || !(untracked(chatMore)[id] > 0)) return false;
  const before = untracked(chats)[id]?.[0]?.id;
  const r = await m.api.pageChat(id, before).catch(() => null);
  if (!r || !current(m)) return false;
  batch(() => {
    chats.update((c) => {
      const held = c[id] ?? [];
      const have = new Set(held.map((it) => it.id));
      return { ...c, [id]: [...feedless(r.items).filter((it) => !have.has(it.id)), ...held] };
    });
    chatMore.update((m) => ({ ...m, [id]: r.more }));
  });
  return true;
}

function onItems(d: { id: string; items: ChatItem[] }) {
  if (!untracked(chats)[d.id]) return;
  let arrived = 0;
  const waits = () => untracked(sending)[d.id]?.length ?? 0;
  batch(() => {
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
    const before = waits();
    forgetArrived(d.id);
    // (A row that says it in other words than were sent.)
    const left = arrived - (before - waits());
    if (left > 0 && waits()) sending.update((m) => ({ ...m, [d.id]: m[d.id].slice(left) }));
  });
}

function onReset(d: { id: string; items: ChatItem[]; more?: number }) {
  if (!untracked(chats)[d.id]) return;
  batch(() => {
    chats.update((c) => ({ ...c, [d.id]: feedless(d.items ?? []) }));
    chatMore.update((m) => ({ ...m, [d.id]: d.more ?? 0 }));
    forgetArrived(d.id);
  });
}

/** Messages shown at once, until the transcript's own row comes. */
export const sending = signal<Record<string, { key: number; text: string; mid: string }[]>>({});
let sendKeys = 0;
const dropSending = (id: string, mid: string) => untracked(sending)[id]?.some((x) => x.mid === mid) && sending.update((m) => ({ ...m, [id]: m[id].filter((x) => x.mid !== mid) }));

/** Messages on their way into the Mac's queue, shown queued at once. `mac`: the Mac's own key, once it said;
 * `had`: what was queued before it. */
type Queueing = { key: string; text: string; mid: string; had: string[]; mac?: string };
const queueing = signal<Record<string, Queueing[]>>({});
/** The Mac's queued rows that took the place of one shown here, under that one's key: the same row goes on. */
const queuedAs = signal<Record<string, string>>({});
const dropQueueing = (id: string, is: (q: Queueing) => boolean) => untracked(queueing)[id]?.some(is) && queueing.update((m) => ({ ...m, [id]: m[id].filter((q) => !is(q)) }));
/** An agent's queued messages, and after them those on their way there (with no `at`: nothing can be done
 * with one yet). `key` stays when the Mac's row comes. */
export const queuedRows = (id: string): { key: string; text: string; at?: { key: string; text: string } }[] => [
  ...(agentOf(id)?.queued ?? []).map((q) => ({ key: queuedAs()[q.key] ?? q.key, text: q.text, at: q })),
  ...(queueing()[id] ?? []).map((q) => ({ key: q.key, text: q.text })),
];
/** The Mac's own rows for them have come. */
function settleQueued(a: Agent) {
  for (const q of a.queued ?? []) {
    if (untracked(queuedAs)[q.key]) continue;
    const x = untracked(queueing)[a.id]?.find((p) => (p.mac ? p.mac === q.key : !p.had.includes(q.key) && words(p.text) === words(q.text)));
    if (!x) continue;
    queuedAs.update((m) => ({ ...m, [q.key]: x.key }));
    dropQueueing(a.id, (p) => p === x);
  }
}

/** Messages that failed with no answer. The same words sent again soon keep their id, so they
 * aren't sent twice (the link gave out after they got there), whichever Mac they go through: the
 * agent's own machine knows the id. `field`: the words are back in their chat's field. */
type Attempt = { id: string; text: string; mid: string; ms: number; sentMs: number; after?: string; field?: { text: string; inbox: boolean; decision?: string }; arrived?: boolean };
let lost: Attempt[] = [];
/** Messages on their way, or taken by the Mac, whose row hasn't come. A row is one message's: these
 * claim theirs first, so the same words sent twice don't both count as arrived. */
let awaited: Attempt[] = [];
/** The rows claimed, by agent and row. */
const claimed = new Set<string>();
const sameAgent = (a: string, b: string) => a === b || untracked(() => agentKey(a) === agentKey(b));
/** The whole of it: two replies to one bubble start with the same quote. */
const words = (t: string) => t.replace(/\s+/g, " ").trim();
/** Its row is in the chat, and no other message's: claimed. */
const claims = (id: string, l: Attempt): boolean => {
  const agent = untracked(() => agentKey(id));
  const items = untracked(chats)[id] ?? [];
  const at = l.after ? items.findIndex((it) => it.id === l.after) + 1 : 0;
  // Its place isn't held: the latest rows, by when they were written (clocks a minute apart).
  const since = at > 0 ? items.slice(at) : items.slice(-12).filter((it) => !(Date.parse(it.ts ?? "") < l.sentMs - 60_000));
  const said = words(l.text);
  const row = since.find((it) => it.kind === "user" && !isBoardItem(it) && !claimed.has(`${agent} ${it.id}`) && words(it.text) === said);
  if (row) claimed.add(`${agent} ${row.id}`);
  return !!row;
};
/** Its row is in the chat: it got there. It isn't offered again, and the same words are a new message. */
function forgetArrived(id: string) {
  for (const l of awaited.filter((x) => sameAgent(x.id, id) && claims(id, x))) {
    l.arrived = true;
    awaited = awaited.filter((x) => x !== l);
    dropSending(l.id, l.mid);
    // (Its turn came before its queued row did.)
    dropQueueing(id, (q) => q.mid === l.mid);
  }
  for (const l of lost.filter((x) => sameAgent(x.id, id) && claims(id, x))) gotThere(id, l);
}
/** A message taken for lost is with its agent after all. */
function gotThere(id: string, l: Attempt) {
  lost = lost.filter((x) => x !== l);
  // (Of two alike one came, and which isn't known: the other goes as a new message.)
  for (const x of lost) if (sameAgent(x.id, id) && words(x.text) === words(l.text)) x.mid = newMid();
  keepSoon();
  batch(() => {
    const row = l.field ? undefined : untracked(unsent).find((u) => sameAgent(u.id, id) && u.text.trim() === l.text);
    if (row) dropUnsent(row.key);
    // It answered a decision after all.
    const decision = l.field?.decision ?? row?.decision;
    if (decision) markDecision(decision, true);
    if (!l.field) return;
    if (!l.field.inbox) return void (untracked(() => draftOf(id)) === l.field.text && setDraft(id, ""));
    if (untracked(drafts)[INBOX] !== l.field.text || (untracked(inboxTarget) ?? untracked(inboxDraftTo))?.id !== l.id) return;
    inboxTarget.set(null);
    setInboxDraft(id, "");
  });
}
/** ... for it waits in the Mac's queue. */
function settleLost(a: Agent) {
  for (const q of a.queued ?? []) {
    if (untracked(queuedAs)[q.key]) continue;
    const l = lost.find((x) => sameAgent(x.id, a.id) && words(x.text) === words(q.text) && !(q.ms < x.sentMs - 60_000));
    if (!l) continue;
    queuedAs.update((m) => ({ ...m, [q.key]: q.key }));
    gotThere(a.id, l);
  }
}
/** The words went back into the field of the chat they were for. */
export function backInField(id: string, text: string, field: NonNullable<Attempt["field"]>) {
  const l = lost.findLast((x) => x.id === id && x.text === text.trim());
  if (l) l.field = field;
  keepSoon();
}
const newMid = () => Array.from({ length: 16 }, () => Math.floor(Math.random() * 16).toString(16)).join("");

// ---- what isn't sent outlives the app: iOS ends it in the background when it likes --------------
/** A message between its Send and the Mac's answer, with what its row would say were it not to go. */
type Flight = Pick<Attempt, "id" | "text" | "mid" | "sentMs" | "after"> & Omit<Unsent, "key" | "id" | "text" | "unsure">;
let flying: Flight[] = [];
type Kept = { v: 1; drafts: { key: string; text: string; mac: string }[]; reply?: InboxTarget; draftTo?: { id: string; title: string }; unsent: Omit<Unsent, "key">[]; lost: Attempt[]; flying: Flight[] };
const KEPT = "unsent";
/** What was kept is read: from then on it is written over. */
let keeps = false;
let keepTimer: ReturnType<typeof setTimeout> | undefined;
let lastKept = "";
function keepSoon() {
  if (keeps) keepTimer ??= setTimeout(keepNow, 400);
}
function keepNow() {
  clearTimeout(keepTimer);
  keepTimer = undefined;
  if (!keeps) return;
  const [d, rows] = [untracked(drafts), untracked(unsent)];
  const [reply, draftTo] = [untracked(inboxTarget) ?? undefined, untracked(inboxDraftTo) ?? undefined];
  const k: Kept = {
    v: 1,
    drafts: Object.entries(d).map(([key, text]) => ({ key, text, mac: key === INBOX ? macOf((reply ?? draftTo)?.id ?? "") : (draftMac[key] ?? macOf(key)) })),
    ...(d[INBOX] ? { reply, draftTo } : {}),
    unsent: rows.map(({ key: _, ...u }) => u),
    // (Those that can still be sent again: the others' ids are of no use.)
    lost: lost.filter((l) => l.field || Date.now() - l.ms < 5 * 60_000 || rows.some((u) => u.id === l.id && u.text.trim() === l.text)),
    flying,
  };
  const now = k.drafts.length || k.unsent.length || k.lost.length || k.flying.length ? JSON.stringify(k) : "";
  if (now === lastKept) return;
  lastKept = now;
  void (now ? Storage.setItem(KEPT, now) : Storage.removeItem(KEPT)).catch(() => {});
}
/** At the start, for the Macs still paired. */
async function restoreUnsent(paired: string[]) {
  if (keeps) return;
  const raw = await Storage.getItem(KEPT).catch(() => null);
  keeps = true;
  lastKept = raw ?? "";
  keepSoon();
  try {
    const k = JSON.parse(raw ?? "null") as Kept | null;
    if (k?.v !== 1) return;
    const ours = (x: { id: string }) => paired.includes(macOf(x.id));
    batch(() => {
      for (const d of k.drafts) {
        if (!paired.includes(d.mac)) continue;
        draftMac[d.key] = d.mac;
        drafts.update((m) => ({ ...m, [d.key]: d.text }));
        if (d.key !== INBOX) continue;
        // (The main chat was called Inbox until 0.18.143.)
        inboxTarget.set(k.reply ? { ...k.reply, title: k.reply.title === "Inbox" ? "Shepherd" : k.reply.title } : null);
        inboxDraftTo.set(k.draftTo ?? null);
      }
      for (const u of k.unsent.filter(ours)) keepUnsent(u);
      // On its way as the app was closed: whether it got there is its chat's to say.
      for (const { inbox, to, decision, ...l } of k.flying.filter(ours)) {
        keepUnsent({ inbox, to, decision, id: l.id, text: l.text, unsure: true });
        lost.push({ ...l, ms: l.sentMs });
      }
      lost.push(...k.lost.filter(ours));
    });
    // (A chat that doesn't come says nothing.)
    if (untracked(unsent).some((u) => u.unsure)) setTimeout(() => unsent.update((l) => l.map(({ unsure: _, ...u }) => u)), 10_000);
  } catch {
    // Not what this version writes: it starts with nothing.
  }
}

/** Send, or queue while it works (the Mac sends it when the turn ends). Undefined: it went, or its
 * row says it got there; else why not. `again`: a kept message sent again, under its own id. The rest is for
 * its row, should it not go. */
export async function sendMessage(id: string, text: string, o: { again?: boolean; inbox?: boolean; to?: string; decision?: string } = {}): Promise<string | undefined> {
  const t = text.trim();
  const api = apiAt(id);
  if (!t) return undefined;
  if (!api) return "Its Mac is no longer paired.";
  written.add(id);
  // Writing to an agent takes it back from Shepherd.
  takeBack(id, true);
  // (Not a command or a shell line: no row says it got there, and a second one is meant.)
  const rowless = /^[/!]/.test(t);
  const held = lost.find((l) => sameAgent(l.id, id) && l.text === t && (o.again || (!rowless && Date.now() - l.ms < 5 * 60_000)));
  lost = lost.filter((l) => l !== held);
  const mid = held?.mid ?? newMid();
  const sentMs = held?.sentMs ?? Date.now();
  const after = held ? held.after : untracked(chats)[id]?.at(-1)?.id;
  const l: Attempt = { id, text: t, mid, ms: Date.now(), sentMs, after };
  if (!rowless) awaited = [...awaited.slice(-49), l];
  const flight: Flight = { id, text: t, mid, sentMs, after, inbox: !!o.inbox, to: o.to ?? untracked(agentsById)[id]?.title ?? "", decision: o.decision };
  flying = [...flying, flight];
  keepNow();
  const landed = () => {
    flying = flying.filter((x) => x !== flight);
    keepSoon();
  };
  const failed = (e: unknown) => {
    const why = untracked(() => errorText(e, id));
    // Forgotten meanwhile: the words meant for that Mac go with it.
    if (!untracked(() => isPaired(id))) return why;
    if (rowless) {
      if (o.again) lost = [...lost, l];
      return why;
    }
    forgetArrived(id);
    // The same words sent again meanwhile, with no row yet: the one that came was theirs.
    const same = (x: Attempt) => sameAgent(x.id, id) && words(x.text) === words(t);
    const twin = l.arrived ? awaited.find(same) : undefined;
    if (l.arrived && !twin) {
      // Another alike failed first, and is still offered: which of the two came isn't known.
      const other = lost.find(same);
      if (other) other.mid = newMid();
      return undefined;
    }
    awaited = awaited.filter((x) => x !== l && x !== twin);
    if (twin) {
      twin.arrived = true;
      // Which of the two came isn't known: under an id the Mac may have, this would be taken for sent
      // and never go. Rather twice than not at all.
      l.mid = newMid();
    }
    l.arrived = undefined;
    l.ms = Date.now();
    lost = [...lost, l];
    return why;
  };
  const a = untracked(agentsById)[id];
  // (Antigravity's waiting plan, put aside or not: a message is the reply to it, and its queue waits for that.)
  const planWaits = a?.provider === "agy" && (a.state === "blocked" || a.state === "done") && /^Approve plan\b/i.test(a.statusMsg ?? "");
  if (a && !planWaits && (a.state === "working" || a.state === "starting" || untracked(() => queuedRows(id)).length > 0)) {
    const key = `here ${++sendKeys}`;
    const shown = (q: Queueing) => q.key === key;
    queueing.update((m) => ({ ...m, [id]: [...(m[id] ?? []), { key, text: t, mid, had: (a.queued ?? []).map((q) => q.key) }] }));
    try {
      const r = await api.queue(id, t, mid).finally(landed);
      batch(() => {
        if (r?.key) queueing.update((m) => ({ ...m, [id]: (m[id] ?? []).map((q) => (shown(q) ? { ...q, mac: r.key } : q)) }));
        const now = untracked(agentsById)[id];
        if (now) settleQueued(now);
      });
      // (Sent on before its row was heard of.)
      setTimeout(() => dropQueueing(id, shown), 15_000);
      return undefined;
    } catch (e) {
      // Its row came, only the answer didn't.
      if (untracked(() => queuedRows(id)).some((q) => q.key === key && q.at)) return undefined;
      const why = failed(e);
      dropQueueing(id, shown);
      return why;
    }
  }
  const key = ++sendKeys;
  sending.update((m) => ({ ...m, [id]: [...(m[id] ?? []), { key, text: t, mid }] }));
  // Shown until the transcript's own row comes (onItems), or at most 15 s; at once if it failed.
  const drop = () => sending.update((m) => ({ ...m, [id]: (m[id] ?? []).filter((x) => x.key !== key) }));
  try {
    await api.send(id, t, mid).finally(landed);
    setTimeout(drop, 15_000);
    return undefined;
  } catch (e) {
    drop();
    return failed(e);
  }
}

/** Stop and Resume, from the press until the agent shows it. Pressed again meanwhile they do nothing: a
 * second Ctrl+C quits Codex. */
type Act = { act: "stop" | "resume"; turn: number };
const acts = signal<Record<string, Act>>({});
const endAct = (id: string, x: Act) => untracked(acts)[id] === x && acts.update(({ [id]: _, ...rest }) => rest);
export const stopping = (id: string) => acts()[id]?.act === "stop";
export const resuming = (id: string) => acts()[id]?.act === "resume";
/** How long a press holds when nothing comes of it: then it can be pressed again. */
const ACT_MS = { stop: 5000, resume: 30_000 };
async function acting(act: Act["act"], id: string, go: () => Promise<unknown>) {
  if (untracked(acts)[id]?.act === act) return;
  const x: Act = { act, turn: untracked(agentsById)[id]?.turn ?? 0 };
  acts.update((m) => ({ ...m, [id]: x }));
  setTimeout(() => endAct(id, x), ACT_MS[act]);
  if ((await go()) === undefined) endAct(id, x);
}
function settleAct(a: Agent) {
  const x = untracked(acts)[a.id];
  if (x && (x.act === "resume" ? a.state !== "ended" : (a.state !== "working" && a.state !== "starting") || a.turn !== x.turn)) endAct(a.id, x);
}
/** Stops its turn. */
export const interrupt = (id: string) => acting("stop", id, () => run("Couldn't stop", id, async (api) => (await api.interrupt(id)) ?? null));
/** `card`: the one it answers, so that the Mac refuses when it was answered elsewhere or another is up. */
export const pressKeys = (id: string, keys: string[], option?: string, text?: string, card?: { id?: string; question: string }) => run("Couldn't answer", id, (api) => api.pressKeys(id, keys, option, text, card?.question, card?.id));
export const stopAgent = (id: string) => run("Couldn't stop", id, (api) => api.stop(id));
export const resumeAgent = (id: string) => acting("resume", id, () => run("Couldn't resume", id, async (api) => (await api.resume(id)) ?? null));
/** Once this chat is no longer the open one (its page may still be sliding away). */
export function whenClosed(id: string, then: () => void) {
  let left = 40;
  const t = setInterval(() => {
    if (untracked(openChatId) === id && --left > 0) return;
    clearInterval(t);
    then();
  }, 50);
}
export const markUnread = (id: string) => run("Couldn't mark as unread", id, (api) => api.unread(id));
/** Those a row stands for: the Inbox's, every Mac's General thread. */
const unreadBehind = (id: string) => (isGeneral(id) ? generals().map((t) => t.id) : [id]).filter((x) => agentOf(x)?.unread);
export const hasUnread = (id: string) => unreadBehind(id).length > 0;
export function markRead(id: string) {
  for (const x of untracked(() => unreadBehind(id))) {
    patch(x, { unread: false });
    void run("Couldn't mark as read", x, async (api) => (await api.seen(x)) ?? null).then((r) => r === undefined && patch(x, { unread: true }));
  }
}

function patch(id: string, p: Partial<Agent>) {
  agentsById.update((m) => (m[id] ? { ...m, [id]: { ...m[id], ...p } } : m));
}
export async function renameAgent(id: string, title: string) {
  const before = untracked(agentsById)[id]?.title;
  if (title.trim()) patch(id, { title: title.trim() });
  const r = await run("Couldn't rename", id, (api) => api.rename(id, title));
  if (r === undefined && before !== undefined) patch(id, { title: before });
}
export async function pinAgent(id: string, pinned: boolean) {
  patch(id, { pinned: pinned || undefined });
  const r = await run(pinned ? "Couldn't pin" : "Couldn't unpin", id, (api) => api.pin(id, pinned));
  if (r === undefined) patch(id, { pinned: !pinned || undefined });
}

/** The agent, or why it didn't start (for the sheet to say: a toast is under it). */
export async function createAgent(p: CreateParams): Promise<Agent | string> {
  const api = apiAt(p.machine);
  if (!api) return "Its Mac is no longer paired.";
  try {
    const a = await once(`agent ${JSON.stringify(p)}`, (mid) => api.create(p, mid));
    if (apiAt(a.id)) agentsById.update((m) => ({ ...m, [a.id]: a }));
    return a;
  } catch (e) {
    return untracked(() => errorText(e, p.machine));
  }
}
/** The one thing being made, and the id it is asked for with: the same press again, after no answer came, is
 * the same one, and the Mac makes no second. */
let making: { what: string; mid: string } | undefined;
async function once<T>(what: string, go: (mid: string) => Promise<T>): Promise<T> {
  if (making?.what !== what) making = { what, mid: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}` };
  const mine = making;
  const r = await go(mine.mid);
  if (making === mine) making = undefined;
  return r;
}
/** Told of each message taken back before it went. */
export const onTakenBack = new Set<(id: string, text: string) => void>();
/** A queued message back into the field, over nothing that is typed there. */
export async function editQueued(id: string, q: { key: string; text: string }) {
  if (untracked(() => draftOf(id)).trim()) return toast("Send or clear your message first.");
  if ((await change("Couldn't take the message back", id, (api) => api.unqueue(id, q.key))) === undefined) return;
  onTakenBack.forEach((f) => f(id, q.text));
  if (!untracked(() => draftOf(id)).trim()) setDraft(id, q.text);
}
export const sendQueuedNow = (id: string, q: { key: string }) => change("Couldn't send it now", id, (api) => api.sendQueued(id, q.key));

// ---- what runs an agent: its model, mode and effort, changed from its message box ---------------
/** A pick just made: shown at once over what the Mac says, until the Mac says the same or it doesn't come. */
type Picks = Partial<Pick<Agent, "modelChoice" | "modeLabel" | "effort" | "plan">>;
const picks = signal<Record<string, Picks>>({});
const PICK_MS = 8000;
const pickTimers = new Map<string, ReturnType<typeof setTimeout>>();
function setPick<K extends keyof Picks>(id: string, k: K, v: Picks[K] | undefined) {
  const key = `${id} ${k}`;
  clearTimeout(pickTimers.get(key));
  pickTimers.delete(key);
  picks.update((m) => {
    const { [k]: _, ...rest } = m[id] ?? {};
    const next = v === undefined ? rest : { ...rest, [k]: v };
    const { [id]: __, ...others } = m;
    return Object.keys(next).length ? { ...others, [id]: next } : others;
  });
}
/** The Mac has it: its own word follows in a moment, and stands from then on. */
function landPick(id: string, k: keyof Picks) {
  const key = `${id} ${k}`;
  clearTimeout(pickTimers.get(key));
  pickTimers.set(key, setTimeout(() => setPick(id, k, undefined), PICK_MS));
}
/** An agent as its controls show it. */
export const asPicked = (a: Agent): Agent => (picks()[a.id] ? { ...a, ...picks()[a.id] } : a);
/** What changes once the turn under way ends, in words. */
export const afterTurn = signal<Record<string, string>>({});
/** Which turn that is. */
const turnOf = new Map<string, number>();
const setAfter = (id: string, text: string | undefined) => {
  turnOf.set(id, untracked(agentsById)[id]?.turn ?? 0);
  afterTurn.update(({ [id]: _, ...rest }) => (text ? { ...rest, [id]: text } : rest));
};
/** (Another turn by now: that one ended while nobody listened.) */
function turnOver(a: Agent) {
  if (!untracked(afterTurn)[a.id]) return;
  if ((a.state !== "working" && a.state !== "starting" && a.state !== "blocked") || a.turn !== turnOf.get(a.id)) setAfter(a.id, undefined);
}
/** Undefined once it is said that it failed. */
async function change<T>(what: string, id: string, fn: (api: MacApi) => Promise<T>): Promise<T | null | undefined> {
  const api = apiAt(id);
  if (!api) return void toast(`${what}: its Mac is no longer paired.`, "error");
  try {
    return (await fn(api)) ?? null;
  } catch (e) {
    const old = (e as { kind?: string })?.kind === "phone_refused";
    toast(old ? `${what}: update Shepherd on ${untracked(() => macNameOf(id))} first.` : `${what}: ${untracked(() => errorText(e, id))}`, "error");
    return undefined;
  }
}
/** The model, by the CLI's own /model. Codex and Pi don't take it during a turn: it waits in the queue. */
export async function pickModel(a: Agent, model: string, label: string) {
  const going = a.state === "working" || a.state === "starting" || a.state === "blocked";
  const text = `/model ${model}`;
  if (going) {
    const now = a.provider === "claude" || (a.provider === "agy" && a.state === "working");
    if ((await change("Couldn't change the model", a.id, (api) => (now ? api.send(a.id, text) : api.queue(a.id, text)))) !== undefined) setAfter(a.id, `Switches to ${label} after this turn`);
    return;
  }
  setPick(a.id, "modelChoice", { id: model, label });
  if ((await change("Couldn't change the model", a.id, (api) => api.send(a.id, text))) === undefined) setPick(a.id, "modelChoice", undefined);
  else landPick(a.id, "modelChoice");
}
export async function pickMode(id: string, mode: string) {
  setPick(id, "modeLabel", mode);
  const r = await change("Couldn't change the mode", id, (api) => api.setMode(id, mode));
  if (r === undefined || r?.queued || r?.confirming || (r?.mode && r.mode !== mode)) setPick(id, "modeLabel", undefined);
  else landPick(id, "modeLabel");
  if (r?.queued) setAfter(id, `Switches to ${mode} after this turn`);
  else if (r?.mode && r.mode !== mode && !r.confirming) toast(`It is in ${r.mode}`);
}
export async function pickEffort(id: string, effort: string, label: string) {
  setPick(id, "effort", effort);
  const r = await change("Couldn't change the thinking level", id, (api) => api.setEffort(id, effort));
  if (r === undefined || r?.queued) setPick(id, "effort", undefined);
  else landPick(id, "effort");
  if (r?.queued) setAfter(id, `Switches to ${label} after this turn`);
}
export async function pickPlan(id: string, on: boolean) {
  setPick(id, "plan", on);
  if ((await change("Couldn't change Plan mode", id, (api) => api.setPlan(id, on))) === undefined) setPick(id, "plan", undefined);
  else landPick(id, "plan");
}

export async function createThread(title: string, m: Mac): Promise<Agent | undefined> {
  const a = await run("Couldn't make the thread", appId(m.key, ""), (api) => once(`thread ${m.key} ${title}`, (mid) => api.createThread(title, mid)));
  if (a && current(m)) {
    agentsById.update((x) => ({ ...x, [a.id]: a }));
    refreshThreadsSoon(m);
  }
  return a;
}
/** The Macs that can make a thread now. */
export const onlineMacs = () => macs().filter(online);

const listsCache = signal<Record<string, ProviderLists>>({});
export const providerLists = (machine: string) => listsCache()[machine];
/** The machines whose lists were asked for: read again on each connection. */
const wantedLists = new Set<string>();
export async function loadProviders(machine: string) {
  wantedLists.add(machine);
  const m = untracked(() => macAt(machine));
  if (!m) return;
  await fetched(m, `lists ${machine}`, async () => {
    const r = await m.api.providers(machine);
    // (What is known stays in the place of one that didn't come.)
    const came = Object.keys(r).length;
    if (came) listsCache.update((x) => ({ ...x, [machine]: { ...(x[machine] ?? { models: {}, modes: {}, efforts: {} }), ...r } }));
    if (came < 3) throw new Error("Some of its lists didn't come.");
  });
}
/** Null: it couldn't say. */
export const projectsOn = (machine: string) => apiAt(machine)?.projects(machine).catch(() => null) ?? Promise.resolve(null);
