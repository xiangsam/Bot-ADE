// Notifications for the paired phones: the certificate the user gave, each phone's push token, and when a
// piece of news goes out. The Mac waits a moment before it tells: what is answered or read meanwhile (on
// the Mac, or in the phone's open app) isn't told at all.
//
// Kept in $ADE_HOME/remote/host beside the phones (0600): push.pem (the certificate and its key) and
// push.json (the phones' tokens). Neither ever goes to the app, a phone or the log.
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { readJson, writeJson0600 } from "../store.ts";
import { Apns, openCertFile, readCert, type PushAnswer, type PushCert, type PushEnv } from "./apns.ts";
import { cardOf, markOf, noteFor, stillNews, type Card, type Mark, type NewsAgent, type Note } from "./news.ts";

/** `mark`: what it asked (or that it finished): the same again after a start of the core isn't news. */
interface Told { who: string; done?: true; mark?: string }

interface PhoneToken {
  token: string;
  env: PushEnv;
  /** Told when work finishes too (else only what needs the user, errors and reminders). */
  done: boolean;
  /** Its lock screen shows the flock now. */
  card: boolean;
  /** What it was told, by agent: taken back once that is over, also by a core that has started since. `done`:
   * that it finished, over once that is seen. */
  told?: Record<string, Told>;
  /** Who needed the user when it last heard, by a push or from its open app: what its icon and its lock screen
   * go by; and what each asked (its mark). */
  asks?: Record<string, string>;
}

/** What Settings ▸ Phone shows of it. */
export interface PushSettings { on: boolean; app?: string; expiresMs?: number; phones: number; error?: string }

export interface PushHostOptions {
  dir: string;
  /** This Mac, as the phone knows it: which of its Macs a push is from. */
  mac: () => string;
  machineName: (slug: string | undefined) => string;
  /** The app of this phone is in front, connected: it hears the news itself. */
  inFront: (device: string) => boolean;
  /** Paired still. */
  paired: (device: string) => boolean;
  write: (path: string, text: string) => void;
  changed: () => void;
  log: (s: string) => void;
  now: () => number;
  /** How long the Mac's keyboard and mouse have rested (ms). */
  idleMs?: () => Promise<number>;
  timing?: { graceMs?: number; atMacMs?: number; cardMs?: number; overMs?: number; settleMs?: number; lostMs?: number; retryMs?: number };
  apns?: (cert: PushCert) => Pick<Apns, "send" | "close">;
}

const HOUR = 3_600_000;
const ASKS = /^(?:needs:|error$)/;
/** A core that has just started, or a machine that is back, lists an agent before it has read its screen and
 * transcript: at rest, though it asks. This long its word isn't taken for an end. */
const SETTLE_MS = 60_000;
/** A phone whose connection went is given this long to be back before it is told what it missed. */
const LOST_MS = 10_000;
/** Silent pushes for the lock screen alone: Apple lets through two or three an hour. */
const CARDS_AN_HOUR = 3;
const TOKEN_RE = /^[0-9a-f]{64,200}$/;

/** macOS says it for every input device together. */
export const macIdleMs = (): Promise<number> =>
  process.platform !== "darwin"
    ? Promise.resolve(Infinity)
    : new Promise((ok) => execFile("/usr/sbin/ioreg", ["-n", "IOHIDSystem", "-d", "4", "-r", "-k", "HIDIdleTime"], { timeout: 3000 }, (e, out) => {
        const ns = /"HIDIdleTime" = (\d+)/.exec(String(out ?? ""))?.[1];
        ok(e || !ns ? Infinity : Number(ns) / 1e6);
      }));

export class PushHost {
  #o: PushHostOptions;
  #cert: PushCert | null = null;
  #apns: Pick<Apns, "send" | "close"> | null = null;
  #error: string | undefined;
  #phones: Record<string, PhoneToken>;
  #agents = new Map<string, NewsAgent>();
  #marks = new Map<string, Mark>();
  #busy = new Map<string, number>();
  #due = new Map<string, NodeJS.Timeout>();
  #managed = { ids: new Set<string>(), released: new Set<string>() };
  #cardTimer?: NodeJS.Timeout;
  #cardWaited = false;
  #cardSent = new Map<string, { at: number[]; amber: boolean; live: boolean; clocks: string[] }>();
  /** Agents that went while this core ran: whatever was told of them is over. */
  #gone = new Set<string>();
  /** News kept from a phone whose app was in front: told after all if its connection was lost instead of left. */
  #missed = new Map<string, Map<string, Note>>();
  #overTimer?: NodeJS.Timeout;
  #overAt = 0;
  #overing = false;
  /** Phones one of these didn't get to: how often in a row, and when it is tried again. */
  #overWaits = new Map<string, { fails: number; until: number }>();
  /** Agents a phone was told of whose state isn't known for sure yet; the timer runs once they are listed. */
  #unsettled = new Map<string, NodeJS.Timeout | undefined>();
  #lost = new Map<string, NodeJS.Timeout>();
  #stopped = false;

  constructor(o: PushHostOptions) {
    this.#o = o;
    this.#phones = { ...readJson<Record<string, PhoneToken>>(join(o.dir, "push.json"), {}) };
    for (const p of Object.values(this.#phones)) for (const id of [...Object.keys(p.told ?? {}), ...Object.keys(p.asks ?? {})]) this.#unsettled.set(id, undefined);
    try {
      this.#use(readCert(readFileSync(join(o.dir, "push.pem"), "utf8"), o.now()));
    } catch (e: any) {
      if (e?.code !== "ENOENT") this.#error = e.message;
    }
  }

  #use(cert: PushCert | null): void {
    this.#apns?.close();
    this.#cert = cert;
    this.#apns = cert ? (this.#o.apns?.(cert) ?? new Apns(cert)) : null;
    this.#error = undefined;
  }

  // ---- the Mac app's side ----------------------------------------------------------------

  settings(): PushSettings {
    return { on: !!this.#cert, ...(this.#cert ? { app: this.#cert.topic, expiresMs: this.#cert.expiresMs } : {}), phones: Object.keys(this.#phones).filter(this.#o.paired).length, ...(this.#error ? { error: this.#error } : {}) };
  }
  async setCert(file: string, password: string): Promise<void> {
    const c = readCert(await openCertFile(file, password), this.#o.now());
    this.#o.write(join(this.#o.dir, "push.pem"), `${c.cert}\n${c.key}\n`);
    this.#use(c);
    this.#o.changed();
  }
  removeCert(): void {
    rmSync(join(this.#o.dir, "push.pem"), { force: true });
    this.#use(null);
    this.#o.changed();
  }
  /** One to every phone, now: whether Apple takes it. */
  async test(): Promise<{ sent: number }> {
    if (!this.#cert) throw Object.assign(new Error("Choose the push certificate first."), { kind: "push_off" });
    const to = this.#to();
    if (!to.length) throw Object.assign(new Error("No phone has asked for notifications yet. Open Shepherd on it and turn them on in its Settings."), { kind: "push_off" });
    let sent = 0;
    for (const [id, p] of to) if (await this.#send(id, p, { aps: { alert: { title: "Shepherd", body: "Notifications work." }, sound: "default" }, shepherd: { v: 1, mac: this.#o.mac(), card: this.card() } }, "test")) sent++;
    if (!sent) throw Object.assign(new Error(this.#error ?? "Apple didn't take it."), { kind: "push_refused" });
    return { sent };
  }

  // ---- a phone's side --------------------------------------------------------------------

  /** `app`: the phone's own bundle id, which has to be the certificate's. */
  register(device: string, p: any): { on: boolean; reason?: string } {
    const token = String(p?.token ?? "").toLowerCase();
    if (!TOKEN_RE.test(token)) throw Object.assign(new Error("That isn't a push token."), { kind: "bad_request" });
    // (Paired again it has another id here, and the same token: told once, by its latest wishes.)
    for (const [id, x] of Object.entries(this.#phones)) if (id !== device && x.token === token) this.unregister(id);
    const { told, asks } = this.#phones[device] ?? {};
    this.#phones[device] = { token, env: p?.sandbox ? "sandbox" : "production", done: p?.done !== false, card: !!p?.card, ...(told ? { told } : {}), ...(asks ? { asks } : {}) };
    this.#save();
    this.#o.changed();
    if (!this.#cert) return { on: false, reason: "no_certificate" };
    if (typeof p?.app === "string" && p.app && p.app !== this.#cert.topic) return { on: false, reason: "other_app" };
    return { on: true };
  }
  /** The lock screen's card came or went. */
  card(device?: string, on?: boolean): Card {
    if (device && this.#phones[device] && on !== undefined && this.#phones[device].card !== on) {
      this.#phones[device].card = on;
      this.#cardSent.delete(device);
      this.#save();
    }
    return cardOf(this.#agents.values(), this.#o.now());
  }
  unregister(device: string): void {
    if (!this.#phones[device]) return;
    delete this.#phones[device];
    this.#cardSent.delete(device);
    clearTimeout(this.#lost.get(device));
    this.#lost.delete(device);
    this.#missed.delete(device);
    this.#save();
    this.#o.changed();
  }

  // ---- the news --------------------------------------------------------------------------

  setManaged(d: any): void {
    if (Array.isArray(d?.ids)) this.#managed.ids = new Set(d.ids);
    if (Array.isArray(d?.released)) this.#managed.released = new Set(d.released);
  }
  #isManaged = (a: NewsAgent) => this.#managed.ids.has(a.id) || (!this.#managed.released.has(a.id) && !!(a.managed || a.dispatched));

  agents(list: NewsAgent[], full: boolean): void {
    if (full) {
      const ids = new Set(list.map((a) => a.id));
      for (const id of [...this.#agents.keys()]) if (!ids.has(id)) this.removed(id);
    }
    const now = this.#o.now();
    for (const a of list) {
      // (Its machine is back: that core may have started anew.)
      if (this.#agents.get(a.id)?.machineState === "offline" && a.machineState !== "offline" && !this.#unsettled.has(a.id) && this.#known(a.id)) this.#unsettled.set(a.id, undefined);
      this.#agents.set(a.id, a);
      this.#gone.delete(a.id);
      const was = this.#marks.get(a.id);
      const mark = markOf(a);
      if (mark === "busy" && was !== "busy") this.#busy.set(a.id, a.workingSinceMs ?? now);
      // (Routines: their words are read a moment after the turn ends, and say then whether it is news.)
      const note = noteFor(a, was, this.#busy.get(a.id), { managed: this.#isManaged, machine: (x) => (x.machine && x.machine !== "local" ? this.#o.machineName(x.machine) : ""), now });
      const early = this.#unsettled.has(a.id);
      if (early && a.machineState !== "offline") this.#settle(a.id, mark);
      else if (early) {
        // (Gone again before it was read: from the start once it is back.)
        clearTimeout(this.#unsettled.get(a.id));
        this.#unsettled.set(a.id, undefined);
      }
      if (a.hush && mark === "done") continue;
      this.#marks.set(a.id, mark);
      if (note) this.#plan(early ? { ...note, early } : note);
    }
    this.#overSoon();
    this.#cardSoon();
  }
  /** Whether any phone was told of it, or saw it ask. */
  #known = (id: string) => Object.values(this.#phones).some((p) => p.told?.[id] || p.asks?.[id] !== undefined);
  /** It is as it was when a phone was told: known for sure. Else after a while, whatever it is by then. */
  #settle(id: string, mark: Mark): void {
    if (Object.values(this.#phones).some((p) => (p.told?.[id]?.mark ?? p.asks?.[id]) === mark)) return this.#settled(id);
    if (this.#unsettled.get(id)) return;
    const t = setTimeout(() => {
      this.#settled(id);
      if (this.#stopped) return;
      this.#overSoon();
      this.#cardSoon();
    }, this.#o.timing?.settleMs ?? SETTLE_MS);
    t.unref?.();
    this.#unsettled.set(id, t);
  }
  #settled(id: string): void {
    clearTimeout(this.#unsettled.get(id));
    this.#unsettled.delete(id);
  }
  removed(id: string): void {
    this.#settled(id);
    if (this.#agents.delete(id)) this.#gone.add(id);
    this.#marks.delete(id);
    this.#busy.delete(id);
    clearTimeout(this.#due.get(id));
    this.#due.delete(id);
    this.#overSoon();
    this.#cardSoon();
  }
  reminder(d: any): void {
    const thread = typeof d?.thread === "string" ? d.thread : "";
    void this.#tell({ agent: thread, kind: "reminder", title: "Reminder", body: "Something you asked to be reminded of is due.", mark: `reminder:${d?.id}` }).catch(this.#threw);
  }

  /** A moment's grace; longer while the user is at the Mac, where they see it anyway. */
  #plan(n: Note): void {
    clearTimeout(this.#due.get(n.agent));
    const go = async (waited: number) => {
      if (this.#stopped) return;
      // (Let go of, or the lock screen's card would wait for it for ever.)
      if (!this.#to().length || !stillNews(n, this.#agents.get(n.agent))) return void this.#due.delete(n.agent);
      const atMac = this.#o.timing?.atMacMs ?? 60_000;
      if (waited < atMac && (await (this.#o.idleMs ?? macIdleMs)()) < 120_000) return wait(atMac - waited, atMac);
      this.#due.delete(n.agent);
      if (stillNews(n, this.#agents.get(n.agent))) await this.#tell(n);
    };
    const wait = (ms: number, waited: number) => {
      const t = setTimeout(() => void go(waited).catch(this.#threw), ms);
      t.unref?.();
      this.#due.set(n.agent, t);
    };
    const grace = this.#o.timing?.graceMs ?? 4000;
    wait(grace, grace);
  }

  /** `only`: this phone alone. */
  async #tell(n: Note, only?: string): Promise<void> {
    const whole = this.card();
    // (The number on the icon: who needs the user, as the app's home page counts, and nothing else.)
    const badge = whole.needs;
    for (const [id, p] of this.#to()) {
      // (One without the card up has no use for its names.)
      const card: Card = p.card ? whole : { at: whole.at, needs: whole.needs, working: whole.working, rows: [] };
      if ((only && id !== only) || (n.kind === "done" && !p.done)) continue;
      // (Read again by a core that has just started: it was told of this very one, or its user saw it.)
      if (n.early && (p.told?.[n.agent]?.mark ?? p.asks?.[n.agent]) === n.mark) continue;
      if (this.#o.inFront(id)) {
        (this.#missed.get(id) ?? this.#missed.set(id, new Map()).get(id)!).set(n.kind === "reminder" ? n.mark : n.agent, n);
        continue;
      }
      const aps = {
        alert: { title: n.title, ...(n.subtitle ? { subtitle: n.subtitle } : {}), body: n.body },
        sound: "default",
        badge,
        "thread-id": this.#agents.get(n.agent)?.by ?? (n.agent || "shepherd"),
        // Wakes the app too, for the lock screen's card.
        "content-available": 1,
      };
      if (await this.#send(id, p, { aps, shepherd: { v: 1, mac: this.#o.mac(), agent: n.agent, kind: n.kind, card } }, `${n.kind === "reminder" ? n.mark : n.agent}`)) {
        this.#noteCard(id, card);
        if (n.kind !== "reminder") this.#tellOf(id, n.agent, { who: n.who ?? n.title, mark: n.mark, ...(n.kind === "done" ? { done: true as const } : {}) });
      }
    }
  }

  // ---- what was told, once it is over: answered on the Mac or on another phone ------------------

  #tellOf(device: string, agent: string, what: Told | undefined): void {
    const p = this.#phones[device];
    if (!p || (!what && !p.told?.[agent])) return;
    const { [agent]: _, ...rest } = p.told ?? {};
    p.told = what ? { ...rest, [agent]: what } : rest;
    this.#save();
  }
  /** Who needs the user now, as the icon's number counts them. */
  #heard(device: string): void {
    const p = this.#phones[device];
    const was = p?.asks ?? {};
    const asks = Object.fromEntries([...Object.entries(was).filter(([id]) => this.#unsettled.has(id)), ...[...this.#marks].filter(([id, m]) => ASKS.test(m) && !(this.#unsettled.has(id) && id in was))]);
    if (!p || JSON.stringify(was) === JSON.stringify(asks)) return;
    p.asks = asks;
    this.#save();
  }
  /** Known to be over: one this core hasn't heard of yet (it just started, or a machine is away) may still ask. */
  #ended = (id: string) => !this.#unsettled.has(id) && (this.#marks.has(id) ? !ASKS.test(this.#marks.get(id)!) : this.#gone.has(id));
  /** The same of one told as finished: looked at since, or at work again. */
  #looked = (id: string) => !this.#unsettled.has(id) && (this.#marks.has(id) ? !this.#agents.get(id)?.unread || !["done", "waits"].includes(this.#marks.get(id)!) : this.#gone.has(id));
  #isOver = (device: string) => {
    const p = this.#phones[device];
    return Object.entries(p?.told ?? {}).some(([a, t]) => (t.done ? this.#looked(a) : this.#ended(a))) || Object.keys(p?.asks ?? {}).some(this.#ended);
  };
  /** A moment later: one that asks on at once is no news of an end. */
  #overSoon(): void {
    if (this.#overing) return;
    const waits = this.#to().filter(([id]) => this.#isOver(id)).map(([id]) => this.#overWaits.get(id)?.until ?? 0);
    if (!waits.length) return;
    // (Sooner than was planned: a phone that can be reached, or can again.)
    const at = Date.now() + Math.max(this.#o.timing?.overMs ?? 2500, Math.min(...waits) - Date.now());
    if (this.#overTimer && this.#overAt <= at) return;
    clearTimeout(this.#overTimer);
    this.#overAt = at;
    this.#overTimer = setTimeout(() => {
      this.#overTimer = undefined;
      this.#overing = true;
      void this.#over().catch(this.#threw).finally(() => {
        this.#overing = false;
        this.#overSoon();
      });
    }, at - Date.now());
    this.#overTimer.unref?.();
  }
  /** Its notification is replaced by one that makes no sound and lights nothing, and wakes the app: that one
   * brings the lock screen up to date and takes the notification away. Unlike a silent push it comes at once,
   * however many there were. A card that is amber with no notification sent gets a silent one. */
  async #over(): Promise<void> {
    const whole = this.card();
    // (The number on the icon: who needs the user, as the app's home page counts, and nothing else.)
    const badge = whole.needs;
    for (const [id, p] of this.#to()) {
      // (In front it sees for itself; what it was told is forgotten when it says so: seen.)
      if (this.#o.inFront(id) || !this.#isOver(id) || (this.#overWaits.get(id)?.until ?? 0) > Date.now()) continue;
      const card: Card = p.card ? whole : { at: whole.at, needs: whole.needs, working: whole.working, rows: [] };
      let sent = false;
      let failed = false;
      for (const [agent, t] of Object.entries(p.told ?? {})) {
        const { who, done } = t;
        if (!(done ? this.#looked(agent) : this.#ended(agent))) continue;
        const aps = { alert: { title: who, body: done ? "Seen." : "No longer needs you." }, "interruption-level": "passive", badge, "content-available": 1 };
        if (await this.#send(id, p, { aps, shepherd: { v: 1, mac: this.#o.mac(), agent, kind: "over", close: this.#collapse(agent), card } }, agent)) {
          sent = true;
          // (Unless it was told of something new meanwhile.)
          if (this.#phones[id]?.told?.[agent] === t) this.#tellOf(id, agent, undefined);
        } else {
          failed = true;
          break;
        }
      }
      if (sent) this.#noteCard(id, card);
      // (Never told by a notification: the number alone changes, which shows nothing and wakes the app too.)
      else if (!failed && Object.keys(p.asks ?? {}).some(this.#ended)) {
        if (await this.#send(id, p, { aps: { badge, "content-available": 1 }, shepherd: { v: 1, mac: this.#o.mac(), card } }, "card")) this.#noteCard(id, card);
        else failed = true;
      }
      // (What wasn't sent is kept, and tried again: in a minute, then less and less often.)
      if (!failed) continue;
      const fails = (this.#overWaits.get(id)?.fails ?? 0) + 1;
      this.#overWaits.set(id, { fails, until: Date.now() + Math.min(HOUR, (this.#o.timing?.retryMs ?? 60_000) * 2 ** (fails - 1)) });
    }
  }
  /** The app is in front there: it has taken its notifications away. */
  seen(device: string): void {
    clearTimeout(this.#lost.get(device));
    this.#lost.delete(device);
    this.#missed.delete(device);
    const p = this.#phones[device];
    if (!p?.told || !Object.keys(p.told).length) return;
    p.told = {};
    this.#heard(device);
    this.#save();
  }

  // ---- the lock screen's card, when no alert is on its way to correct it ---------------------

  #cardSoon(): void {
    this.#cardTimer ??= Object.assign(setTimeout(() => {
      this.#cardTimer = undefined;
      void this.#cards().catch(this.#threw);
    }, this.#o.timing?.cardMs ?? 30_000));
    this.#cardTimer.unref?.();
  }
  #noteCard(device: string, c: Card, silent = false): void {
    const at = (this.#cardSent.get(device)?.at ?? []).filter((t) => this.#o.now() - t < HOUR);
    if (silent) at.push(this.#o.now());
    this.#cardSent.set(device, { at, amber: c.needs > 0, live: c.needs + c.working > 0, clocks: c.rows.flatMap((r) => (r.since ? [r.agent] : [])) });
    this.#heard(device);
  }
  /** The app has gone from the front there: its card is as things stand now. `lost`: nobody said so, the
   * connection went. What came meanwhile was seen by no one, and is told if it still holds and the app isn't
   * back in a moment. */
  left(device: string, lost = false): void {
    clearTimeout(this.#lost.get(device));
    this.#lost.delete(device);
    if (this.#stopped) return;
    if (!lost) this.#missed.delete(device);
    else if (this.#missed.get(device)?.size) {
      const t = setTimeout(() => {
        this.#lost.delete(device);
        const missed = [...(this.#missed.get(device)?.values() ?? [])];
        this.#missed.delete(device);
        if (this.#stopped) return;
        for (const n of missed) if (stillNews(n, this.#agents.get(n.agent)) || n.kind === "reminder") void this.#tell(n, device).catch(this.#threw);
      }, this.#o.timing?.lostMs ?? LOST_MS);
      t.unref?.();
      this.#lost.set(device, t);
    }
    if (this.#phones[device]?.card) this.#noteCard(device, this.card());
    else this.#heard(device);
    this.#overSoon();
  }
  #used = (device: string) => (this.#cardSent.get(device)?.at ?? []).filter((t) => this.#o.now() - t < HOUR).length;
  async #correct(id: string, p: PhoneToken, c: Card): Promise<void> {
    if (await this.#send(id, p, { aps: { "content-available": 1, badge: c.needs }, shepherd: { v: 1, mac: this.#o.mac(), card: c } }, "card", true)) this.#noteCard(id, c, true);
  }
  /** Only what would be wrong on it: amber with nothing asked, a clock of one no longer at work (once an hour:
   * the others matter more), or a card with nothing to show, which the last of the hour is kept for. */
  async #cards(): Promise<void> {
    // (An alert on its way may say it all: waited for once. With many at work there is always one.)
    if (this.#due.size && !this.#cardWaited) return (this.#cardWaited = true), this.#cardSoon();
    this.#cardWaited = false;
    // (Nor while it isn't known yet whether those that asked still do.)
    if ([...this.#unsettled.values()].some(Boolean)) return this.#cardSoon();
    const c = this.card();
    for (const [id, p] of this.#to()) {
      if (!p.card || this.#o.inFront(id)) continue;
      const last = this.#cardSent.get(id);
      const over = !c.needs && !c.working && last?.live !== false;
      const calm = !c.needs && !!last?.amber;
      const wrong = !!last?.clocks.some((a) => !["working", "starting"].includes(this.#agents.get(a)?.state ?? ""));
      if (this.#used(id) < (over ? CARDS_AN_HOUR : calm ? CARDS_AN_HOUR - 1 : wrong ? 1 : 0)) await this.#correct(id, p, c);
    }
  }

  // ---- sending ---------------------------------------------------------------------------

  #to = (): [string, PhoneToken][] => (this.#apns ? Object.entries(this.#phones).filter(([id]) => this.#o.paired(id)) : []);
  /** One of the same kind about the same agent takes the last one's place; the phone knows it by this. */
  #collapse = (about: string) => createHash("sha256").update(`${this.#o.mac()}\n${about}`).digest("base64url").slice(0, 32);
  async #send(device: string, p: PhoneToken, payload: unknown, about: string, silent = false): Promise<boolean> {
    const collapseId = this.#collapse(about);
    let r: PushAnswer;
    try {
      r = await this.#apns!.send(p.env, { token: p.token, payload, type: silent ? "background" : "alert", collapseId, expires: Math.floor(this.#o.now() / 1000) + (silent ? 600 : 6 * 3600) });
    } catch (e: any) {
      this.#fail(e.message);
      return false;
    }
    if (r.status === 200) {
      if (this.#error) this.#fail(undefined);
      // (It gets there again: what waits for it goes now.)
      if (this.#overWaits.delete(device)) this.#overSoon();
      return true;
    }
    this.#o.log(`push to ${device}: ${r.status} ${r.reason ?? ""}`);
    // The app was deleted there, or has another token by now.
    if (r.status === 410 || r.reason === "BadDeviceToken" || r.reason === "Unregistered") {
      if (this.#phones[device]?.token === p.token) this.unregister(device);
      return false;
    }
    this.#fail(r.reason === "DeviceTokenNotForTopic" ? "This certificate is for another app than the one on the phone." : r.status === 403 ? "Apple refused the certificate. Make a new one and choose it here." : `Apple didn't take the notification (${r.reason ?? r.status}).`);
    return false;
  }
  /** Its own failure (a full disk) is never the core's. */
  #threw = (e: any) => this.#o.log(`push: ${e?.message ?? e}`);
  #fail(text: string | undefined): void {
    if (this.#error === text) return;
    this.#error = text;
    this.#o.changed();
  }
  #save(): void {
    writeJson0600(join(this.#o.dir, "push.json"), this.#phones);
  }
  stop(): void {
    this.#stopped = true;
    clearTimeout(this.#cardTimer);
    clearTimeout(this.#overTimer);
    for (const t of [...this.#unsettled.values(), ...this.#lost.values()]) clearTimeout(t);
    for (const t of this.#due.values()) clearTimeout(t);
    this.#due.clear();
    this.#apns?.close();
  }
}
