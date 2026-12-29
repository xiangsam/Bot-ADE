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

interface PhoneToken {
  token: string;
  env: PushEnv;
  /** Told when work finishes too (else only what needs the user, errors and reminders). */
  done: boolean;
  /** Its lock screen shows the flock now. */
  card: boolean;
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
  timing?: { graceMs?: number; atMacMs?: number; cardMs?: number; overMs?: number };
  apns?: (cert: PushCert) => Pick<Apns, "send" | "close">;
}

const HOUR = 3_600_000;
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
  #cardSent = new Map<string, { at: number[]; amber: boolean; live: boolean; clocks: string[]; asks: string[] }>();
  /** Who each phone was told needs the user, by the name it was told: taken back once that is over. */
  #told = new Map<string, Map<string, string>>();
  #overTimer?: NodeJS.Timeout;
  #stopped = false;

  constructor(o: PushHostOptions) {
    this.#o = o;
    this.#phones = { ...readJson<Record<string, PhoneToken>>(join(o.dir, "push.json"), {}) };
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
    this.#phones[device] = { token, env: p?.sandbox ? "sandbox" : "production", done: p?.done !== false, card: !!p?.card };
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
    this.#told.delete(device);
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
      this.#agents.set(a.id, a);
      const was = this.#marks.get(a.id);
      const mark = markOf(a);
      if (mark === "busy" && was !== "busy") this.#busy.set(a.id, a.workingSinceMs ?? now);
      // (Routines: their words are read a moment after the turn ends, and say then whether it is news.)
      const note = noteFor(a, was, this.#busy.get(a.id), { managed: this.#isManaged, machine: (x) => (x.machine && x.machine !== "local" ? this.#o.machineName(x.machine) : ""), now });
      if (a.hush && mark === "done") continue;
      this.#marks.set(a.id, mark);
      if (note) this.#plan(note);
    }
    this.#overSoon();
    this.#cardSoon();
  }
  removed(id: string): void {
    this.#agents.delete(id);
    this.#marks.delete(id);
    this.#busy.delete(id);
    clearTimeout(this.#due.get(id));
    this.#due.delete(id);
    this.#overSoon();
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

  async #tell(n: Note): Promise<void> {
    const whole = this.card();
    // (The number on the icon: who needs the user, as the app's home page counts, and nothing else.)
    const badge = whole.needs;
    for (const [id, p] of this.#to()) {
      // (One without the card up has no use for its names.)
      const card: Card = p.card ? whole : { at: whole.at, needs: whole.needs, working: whole.working, rows: [] };
      if (this.#o.inFront(id) || (n.kind === "done" && !p.done)) continue;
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
        const told = this.#told.get(id) ?? this.#told.set(id, new Map()).get(id)!;
        if (n.kind === "needs" || n.kind === "error") told.set(n.agent, n.who ?? n.title);
        else told.delete(n.agent);
      }
    }
  }

  // ---- what was told, once it is over: answered on the Mac or on another phone ------------------

  #asks = (id: string) => /^(?:needs:|error$)/.test(this.#marks.get(id) ?? "");
  #isOver = (device: string) => [...(this.#told.get(device)?.keys() ?? []), ...(this.#cardSent.get(device)?.asks ?? [])].some((a) => !this.#asks(a));
  /** A moment later: one that asks on at once is no news of an end. */
  #overSoon(): void {
    if (this.#overTimer || !this.#to().some(([id]) => this.#isOver(id))) return;
    this.#overTimer = setTimeout(() => {
      this.#overTimer = undefined;
      void this.#over().catch(this.#threw);
    }, this.#o.timing?.overMs ?? 2500);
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
      if (this.#o.inFront(id) || !this.#isOver(id)) continue;
      const card: Card = p.card ? whole : { at: whole.at, needs: whole.needs, working: whole.working, rows: [] };
      let sent = false;
      for (const [agent, who] of [...(this.#told.get(id) ?? [])]) {
        if (this.#asks(agent)) continue;
        this.#told.get(id)?.delete(agent);
        const aps = { alert: { title: who, body: "No longer needs you." }, "interruption-level": "passive", badge, "content-available": 1 };
        if (await this.#send(id, p, { aps, shepherd: { v: 1, mac: this.#o.mac(), agent, kind: "over", close: this.#collapse(agent), card } }, agent)) sent = true;
      }
      if (sent) this.#noteCard(id, card);
      else if (p.card && this.#cardSent.get(id)?.asks.some((a) => !this.#asks(a)) && this.#used(id) < CARDS_AN_HOUR) await this.#correct(id, p, whole);
    }
  }
  /** The app is in front there: it has taken its notifications away. */
  seen(device: string): void {
    this.#told.delete(device);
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
    this.#cardSent.set(device, { at, amber: c.needs > 0, live: c.needs + c.working > 0, clocks: c.rows.flatMap((r) => (r.since ? [r.agent] : [])), asks: c.rows.flatMap((r) => (r.ask ? [r.agent] : [])) });
  }
  /** The app has gone from the front there: its card is as things stand now. */
  left(device: string): void {
    if (this.#phones[device]?.card) this.#noteCard(device, this.card());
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
    for (const t of this.#due.values()) clearTimeout(t);
    this.#due.clear();
    this.#apns?.close();
  }
}
