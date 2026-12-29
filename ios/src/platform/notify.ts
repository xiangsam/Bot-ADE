// Notifications and the lock screen's card on this device. The Mac sends the notifications through Apple
// (docs/phone.md in the repository's docs); here the app asks for them, hands the Mac its token, opens what a
// press names, and keeps the card: from its own data while it is in front, from what a push carries when
// iOS wakes it.
import { LiveFlock } from "flock";
import { effect, lifecycle, Notifications, signal, Storage, untracked } from "nsh";
import { Push } from "nsh-extra";
import { mergeCards, readCard, type MacCard } from "../lib/flock.ts";

/** A Mac as this needs it. */
export interface NotifyMac {
  key: string;
  /** How its pushes name it: the end of its fingerprint. */
  tag: string;
  online: () => boolean;
  register: (p: { token: string; app: string; sandbox: boolean; done: boolean; card: boolean }) => Promise<{ on: boolean; reason?: string }>;
  unregister: () => Promise<unknown>;
  front: (on: boolean) => Promise<unknown>;
  cardUp: (on: boolean) => Promise<unknown>;
}
export interface NotifyApp {
  macs: () => NotifyMac[];
  /** How each connected Mac's flock stands now, by its key. */
  cards: () => Record<string, MacCard>;
  /** This app's id for a Mac's own agent. */
  agentId: (mac: string, own: string) => string;
  open: (agent: string) => void;
}

export type Wants = { on: boolean; done: boolean; card: boolean };
const KEY = "notify";
const CARDS = "flock";
const wantsSig = signal<Wants>({ on: false, done: true, card: true });
export const wants = () => wantsSig();
/** "ask": not asked yet; "denied": only iOS's settings change it; "none": this build or device has none. */
export const allowed = signal<"ask" | "granted" | "denied" | "none">("none");
/** Whether the device has the lock screen's card: "off" is iOS's own switch. */
export const cardSupport = signal<"none" | "off" | "on">("none");
/** By Mac: why it can't send them, in the Mac's word; "" when it can. */
export const refusals = signal<Record<string, string>>({});

let app: NotifyApp | undefined;
let loaded = false;
let token = "";
/** The user swiped it away, or it ended: not put up again until the flock has rested once. */
let dismissed = false;
let wasUp = false;
/** When the card was put up (ms, kept). iOS takes one down after eight hours: no wish of the user's. */
let since = 0;
const CARD_MAX = 8 * 3_600_000 - 5 * 60_000;
const CARD_RENEW = 4 * 3_600_000;
const setSince = (ms: number) => {
  since = ms;
  void Storage.setItem("flockSince", String(ms)).catch(() => {});
};
let held: Record<string, MacCard> = {};

const save = () => void Storage.setItem(KEY, JSON.stringify(untracked(wantsSig))).catch(() => {});
const keep = () => void Storage.setItem(CARDS, JSON.stringify(held)).catch(() => {});

/** Tells every connected Mac this phone's token and wishes. Turned off needs no token: a Mac that was
 * away then hears it when it is back, though iOS gives this start of the app none. */
export async function tellMacs() {
  // (Not before what the user chose is read: unread is not Off.)
  if (!app || !loaded) return;
  const w = untracked(wantsSig);
  if (w.on && !token) return;
  for (const m of untracked(app.macs)) {
    if (!untracked(m.online)) continue;
    const r = w.on ? await m.register({ token, app: LiveFlock.appId(), sandbox: LiveFlock.sandbox(), done: w.done, card: w.card && LiveFlock.showing() }).catch(() => undefined) : await m.unregister().then(() => undefined, () => undefined);
    refusals.update((x) => ({ ...x, [m.key]: !w.on ? "" : !r ? "unknown" : r.on ? "" : (r.reason ?? "off") }));
  }
  // (Whether its pushes come decides what the card may say.)
  untracked(showCard);
}

/** On, from the switch in Settings or the first question: iOS asks the user once. */
export async function turnOn(): Promise<boolean> {
  const p = await Notifications.requestPermission().catch(() => "unavailable" as const);
  allowed.set(p === "granted" ? "granted" : p === "denied" ? "denied" : p === "default" ? "ask" : "none");
  if (p !== "granted") return false;
  wantsSig.update((w) => ({ ...w, on: true }));
  save();
  // (Offline it stays pending: the token comes as an event.)
  void Push.register().catch(() => {});
  void tellMacs();
  return true;
}
/** The one choice in Settings: none, only what waits for the user (and reminders, which they asked for), or
 * also what is finished. */
export type Level = "off" | "needs" | "all";
export const level = (): Level => (!wantsSig().on ? "off" : wantsSig().done ? "all" : "needs");
/** False when iOS doesn't allow them. */
export async function setLevel(l: Level): Promise<boolean> {
  if (l === "off") return setWants({ on: false }), true;
  wantsSig.update((w) => ({ ...w, done: l === "all" }));
  if (untracked(allowed) === "granted") {
    void Push.register().catch(() => {});
    return setWants({ on: true }), true;
  }
  return turnOn();
}
export function setWants(p: Partial<Wants>) {
  wantsSig.update((w) => ({ ...w, ...p }));
  save();
  if (p.card === false) endCard();
  if (p.on === false) {
    badge.set(0);
    void Notifications.setBadge(0).catch(() => {});
  } else if (p.on && app) {
    badge.set(undefined);
    setBadge(Object.values(untracked(app.cards)));
  }
  void tellMacs();
  untracked(showCard);
}

// ---- the number on the icon --------------------------------------------------------------------

/** What it was set to here; undefined once a push may have set another. */
export const badge = signal<number | undefined>(undefined);
/** Who needs the user, as Home counts them, and nothing else: never a reply that is only unread. In front
 * by what the connected Macs say; behind, by what each last said. */
function setBadge(cards: readonly MacCard[]) {
  if (!untracked(wantsSig).on) return;
  const n = mergeCards(cards, Date.now())?.needs ?? 0;
  if (untracked(badge) === n) return;
  badge.set(n);
  void Notifications.setBadge(n).catch(() => {});
}

// ---- the card ---------------------------------------------------------------------------------

function endCard() {
  if (LiveFlock.showing()) LiveFlock.end();
  wasUp = false;
}
/** Up to date with `held`; put up only from the front, when something works or waits. */
function showCard() {
  const w = untracked(wantsSig);
  if (!app || !w.card || untracked(cardSupport) !== "on") return;
  // A Mac whose pushes can't reach this device can't say either that something has ended: no clock runs for
  // it, and the card is believed for a shorter while.
  const told = (k: string) => w.on && !!token && untracked(refusals)[k] === "";
  const all = Object.entries(held).map(([k, c]) => (told(k) ? c : { ...c, rows: c.rows.map(({ since: _, ...r }) => r) }));
  const merged = mergeCards(all, Date.now());
  const s = merged && { ...merged, fresh: Object.keys(held).every(told) ? 30 : 10 };
  let up = LiveFlock.showing();
  if (wasUp && !up) dismissed = Date.now() - since < CARD_MAX;
  wasUp = up;
  if (!s) return;
  if (!s.needs && !s.working) {
    dismissed = false;
    if (up) LiveFlock.end(JSON.stringify(s));
    wasUp = false;
    return;
  }
  const front = untracked(lifecycle) === "active";
  if (!up && (dismissed || !front)) return;
  // (Half its time gone, and the app in front, where a new one may start: another eight hours.)
  if (up && front && since && Date.now() - since > CARD_RENEW) {
    LiveFlock.end();
    up = false;
  }
  if (!up) setSince(Date.now());
  const now = LiveFlock.show(JSON.stringify(s), front);
  if (now !== up && app) for (const m of untracked(app.macs)) if (untracked(m.online)) void m.cardUp(now).catch(() => {});
  wasUp = now;
}

/** What a push carried: its Mac's card, unless a newer one is held. */
function fromPush(payload: unknown): string | undefined {
  const p = (payload as { shepherd?: Record<string, unknown> } | null)?.shepherd;
  if (!p || p.v !== 1 || !app) return undefined;
  const mac = untracked(app.macs).find((m) => m.tag === p.mac);
  if (!mac) return undefined;
  const agent = typeof p.agent === "string" && p.agent ? app.agentId(mac.key, p.agent.slice(0, 200)) : undefined;
  // Its rows name the Mac's own agents; an older Mac's one row is who the push is about, if anyone asks.
  const x = p.card as { rows?: unknown } | null;
  const c = readCard(Array.isArray(x?.rows) ? x : { ...x, agent: p.agent });
  if (c && c.at >= (held[mac.key]?.at ?? 0)) {
    held = { ...held, [mac.key]: { ...c, rows: c.rows.map((r) => ({ ...r, agent: r.agent && (r.ask || Array.isArray(x?.rows)) ? app!.agentId(mac.key, r.agent) : undefined })) } };
    keep();
    showCard();
  }
  return agent;
}

/** What was chosen, and the last cards. False when the device can't read it yet (just started, still locked). */
async function readKept(): Promise<boolean> {
  if (loaded) return true;
  let w: string | null, c: string | null, up: string | null;
  try {
    [w, c, up] = await Promise.all([Storage.getItem(KEY), Storage.getItem(CARDS), Storage.getItem("flockSince")]);
  } catch {
    return false;
  }
  loaded = true;
  since = Number(up) || 0;
  try {
    if (w) wantsSig.set({ on: false, done: true, card: true, ...JSON.parse(w) });
    for (const [k, v] of Object.entries(c ? JSON.parse(c) : {})) {
      const card = readCard(v);
      if (card) held[k] ??= card;
    }
  } catch {
    // Not in a form this version knows: as on the first start.
  }
  return true;
}

/** Once, when the app starts. */
export async function startNotify(a: NotifyApp) {
  app = a;
  cardSupport.set(LiveFlock.available() as "none" | "off" | "on");
  await readKept();
  const push = await Push.available().catch(() => false);
  if (push) {
    const p = await Notifications.permission().catch(() => "unavailable" as const);
    allowed.set(p === "granted" ? "granted" : p === "denied" ? "denied" : p === "default" ? "ask" : "none");
    Push.on("token", (t) => {
      token = t.token;
      void tellMacs();
    });
    Push.on("press", ({ payload }) => {
      const agent = fromPush(payload);
      if (agent) a.open(agent);
    });
    // (In front: the page says it already.)
    Push.setForegroundPresentation({ banner: false, sound: false });
    Push.on("background", async ({ payload }) => {
      fromPush(payload);
      // (The push set its own Mac's number: with several Macs it is all of theirs.)
      badge.set(undefined);
      setBadge(Object.values(held));
      // Answered elsewhere: the notification that says so has done its work, and goes. (It may be put on the
      // list only a moment after this.)
      const id = (payload as { shepherd?: { close?: unknown } } | null)?.shepherd?.close;
      if (typeof id === "string" && id)
        for (const ms of [0, 800, 1500]) {
          await new Promise((r) => setTimeout(r, ms));
          await Notifications.close(id).catch(() => {});
        }
      return "newData" as const;
    });
    if (untracked(wantsSig).on && p === "granted") void Push.register().catch(() => {});
  }
  // Its own data while it is connected: newer than any push.
  effect(() => {
    const now = a.cards();
    const known = new Set(a.macs().map((m) => m.key));
    untracked(() => {
      const gone = Object.keys(held).filter((k) => !known.has(k));
      if (!Object.keys(now).length && !gone.length) return;
      held = Object.fromEntries([...Object.entries(held), ...Object.entries(now)].filter(([k]) => known.has(k)));
      keep();
      // (Going behind, the Macs' connections close one by one: the number stays all of theirs.)
      setBadge(Object.values(untracked(lifecycle) === "active" ? now : held));
      // (The last Mac forgotten: nothing is known of anyone.)
      if (!Object.keys(held).length) return endCard();
      showCard();
    });
  });
  // Each Mac as it connects; and whether the app is in front, since then the Mac needn't push.
  let was = new Set<string>();
  effect(() => {
    const on = a.macs().filter((m) => m.online());
    const fresh = on.filter((m) => !was.has(m.key));
    was = new Set(on.map((m) => m.key));
    if (!fresh.length) return;
    untracked(() => {
      // A Mac takes a new connection for an app in front: one iOS woke in the background says it isn't.
      const active = lifecycle() === "active";
      for (const m of fresh) void m.front(active).catch(() => {});
      // (What a Mac sent while the connection was down is on the page now.)
      if (active) void Notifications.closeAll().catch(() => {});
      void tellMacs();
    });
  });
  let front: boolean | undefined;
  effect(() => {
    const active = lifecycle() === "active";
    if (active === front) return;
    const first = front === undefined;
    front = active;
    untracked(() => {
      if (!first || !active) for (const m of a.macs()) if (untracked(m.online)) void m.front(active).catch(() => {});
      if (!active) return;
      if (!loaded)
        void readKept().then((ok) => {
          if (!ok) return;
          if (untracked(wantsSig).on) void Push.register().catch(() => {});
          void tellMacs();
        });
      cardSupport.set(LiveFlock.available() as "none" | "off" | "on");
      // Whatever a push left on the icon, it says what Home says.
      const now = a.cards();
      badge.set(undefined);
      if (Object.keys(now).length) setBadge(Object.values(now));
      // Seen now: nothing left to tell.
      void Notifications.closeAll().catch(() => {});
      void Notifications.permission().then((p) => untracked(allowed) !== "none" && allowed.set(p === "granted" ? "granted" : p === "denied" ? "denied" : "ask"), () => {});
      showCard();
    });
  });
}
