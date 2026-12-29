// The phone's standing connection to its paired Mac: dials, says where it stands, and dials again
// with backoff after a drop. The app kicks it when it comes back to the foreground or the network
// changes, so a phone that slept reconnects at once instead of waiting out its backoff.
// A refusal by the Mac itself (it revoked this phone) or a changed Mac key stops the dialing.
import type { HelloReply, Tunnel } from "./tunnel.ts";
import { connectMac, type ConnectOptions, type MacRecord } from "./link.ts";

export type LinkState = "connecting" | "online" | "offline" | "revoked" | "identity_changed" | "incompatible";

export interface LinkStatus {
  state: LinkState;
  /** Why it isn't online, in words for the user. */
  error?: string;
  /** When it entered this state (ms). */
  since: number;
  /** When it will dial again, while offline. */
  retryAt?: number;
  rttMs?: number;
}

/** What the phone API runs on: the real session, or a test's fake Mac. */
export interface MacLink {
  status(): LinkStatus;
  call<T = any>(m: string, p?: Record<string, unknown>, o?: { timeoutMs?: number }): Promise<T>;
  /** The Mac's events; "link.open" (no data) after each (re)connect, when everything should be fetched again. */
  on(ev: string, fn: (d: any) => void): () => void;
  onStatus(fn: (s: LinkStatus) => void): () => void;
  /** Dial now (foreground, another network, pull to refresh) unless stopped; one that looks online is asked
   * whether it still is, as a phone that slept or changed networks may hold a dead one. */
  kick(): void;
  close(): void;
}

export interface SessionTiming {
  baseBackoffMs: number;
  maxBackoffMs: number;
  callMs: number;
  /** How long a link that looks alive has to answer, when it is asked. */
  checkMs: number;
  random: () => number;
}
const DEFAULT_TIMING: SessionTiming = { baseBackoffMs: 1_000, maxBackoffMs: 30_000, callMs: 20_000, checkMs: 8_000, random: Math.random };

const REFUSED_MS = 120_000;

const STOP: Partial<Record<string, LinkState>> = { unauthorized: "revoked", identity_changed: "identity_changed", incompatible: "incompatible" };

export class MacSession implements MacLink {
  #rec: MacRecord;
  #o: ConnectOptions;
  #t: SessionTiming;
  #now: () => number;
  #tunnel: Tunnel | null = null;
  #status: LinkStatus;
  #attempt = 0;
  #retry: ReturnType<typeof setTimeout> | null = null;
  #dialing = false;
  #closed = false;
  #gen = 0;
  /** Since when the relay has refused this device, without a break. */
  #refusedMs = 0;
  #events = new Map<string, Set<(d: any) => void>>();
  #statusFns = new Set<(s: LinkStatus) => void>();
  hello: HelloReply | null = null;

  constructor(rec: MacRecord, o: ConnectOptions & { timing?: Partial<SessionTiming>; now?: () => number; tunnel?: Tunnel; hello?: HelloReply }) {
    this.#rec = rec;
    this.#o = o;
    this.#t = { ...DEFAULT_TIMING, ...o.timing };
    this.#now = o.now ?? Date.now;
    this.#status = { state: "connecting", since: this.#now() };
    // Pairing hands over the tunnel it already opened.
    if (o.tunnel) {
      queueMicrotask(() => this.#adopt(o.tunnel!, o.hello ?? null));
    } else queueMicrotask(() => this.#dial());
  }

  status(): LinkStatus {
    return this.#tunnel ? { ...this.#status, rttMs: this.#tunnel.rttMs } : this.#status;
  }

  call<T = any>(m: string, p: Record<string, unknown> = {}, o: { timeoutMs?: number } = {}): Promise<T> {
    const t = this.#tunnel;
    if (!t || t.closed) return Promise.reject(Object.assign(new Error(this.#status.error ?? "Your Mac is offline."), { kind: "machine_offline" }));
    return t.call<T>(m, p, { timeoutMs: o.timeoutMs ?? this.#t.callMs });
  }

  on(ev: string, fn: (d: any) => void): () => void {
    let s = this.#events.get(ev);
    if (!s) this.#events.set(ev, (s = new Set()));
    s.add(fn);
    return () => s!.delete(fn);
  }

  onStatus(fn: (s: LinkStatus) => void): () => void {
    this.#statusFns.add(fn);
    return () => this.#statusFns.delete(fn);
  }

  kick(): void {
    if (this.#closed || this.#dialing) return;
    if (this.#tunnel && !this.#tunnel.closed) return this.#check(this.#tunnel);
    // (Another version may be there by now; removed or changed it stays, until paired again.)
    if (!["offline", "connecting", "incompatible"].includes(this.#status.state)) return;
    if (this.#retry) clearTimeout(this.#retry);
    this.#retry = null;
    this.#attempt = 0;
    void this.#dial();
  }

  #checking: Tunnel | null = null;
  #check(t: Tunnel, again = false): void {
    if (this.#checking === t) return;
    this.#checking = t;
    const heard = t.lastRxMs;
    t.call("tunnel.ping", { t: this.#now() }, { timeoutMs: this.#t.checkMs }).then(
      () => (this.#checking = null),
      () => {
        this.#checking = null;
        // (A slow one whose answer is behind other rows is alive all the same: asked once more, as those rows
        // may have lain here since before the phone slept.)
        if (t.lastRxMs > heard && !again && !t.closed && this.#tunnel === t) return this.#check(t, true);
        // (As when a newer session takes its place: dialed again at once.)
        if (this.#tunnel === t && !t.closed) t.close(4000, "no answer");
      },
    );
  }

  close(): void {
    this.#closed = true;
    this.#gen++;
    if (this.#retry) clearTimeout(this.#retry);
    this.#retry = null;
    this.#tunnel?.close(1000, "");
    this.#tunnel = null;
  }

  #emit(ev: string, d: any): void {
    for (const f of this.#events.get(ev) ?? []) {
      try {
        f(d);
      } catch {}
    }
  }

  #set(s: Omit<LinkStatus, "since">): void {
    this.#status = { ...s, since: s.state === this.#status.state ? this.#status.since : this.#now() };
    for (const f of this.#statusFns) {
      try {
        f(this.status());
      } catch {}
    }
  }

  async #dial(): Promise<void> {
    if (this.#closed || this.#dialing) return;
    this.#dialing = true;
    const gen = ++this.#gen;
    if (this.#status.state !== "offline") this.#set({ state: "connecting" });
    try {
      const { tunnel, hello } = await connectMac(this.#rec, this.#o);
      if (gen !== this.#gen || this.#closed) {
        tunnel.close(1000, "");
        return;
      }
      this.#adopt(tunnel, hello);
    } catch (e: any) {
      if (gen !== this.#gen || this.#closed) return;
      const stop = STOP[String(e?.kind)];
      // The relay's own 401 is not the Mac's word (it answers 401 while a route starts).
      if (stop && !(e?.kind === "unauthorized" && e?.status === 401)) {
        this.#set({ state: stop, error: String(e?.message ?? e) });
        return;
      }
      // Its 401 for minutes is another matter: the Mac took this device off while it was away.
      if (e?.kind === "unauthorized") this.#refusedMs ||= this.#now();
      else this.#refusedMs = 0;
      const refused = this.#refusedMs && this.#now() - this.#refusedMs > REFUSED_MS;
      this.#offline(refused ? "The relay refuses this device: it may have been removed on your Mac. If this stays, forget the Mac here and pair again." : String(e?.message ?? "Couldn't reach your Mac."));
    } finally {
      this.#dialing = false;
    }
  }

  #adopt(t: Tunnel, hello: HelloReply | null): void {
    if (this.#closed) {
      t.close(1000, "");
      return;
    }
    this.#tunnel = t;
    this.hello = hello;
    this.#attempt = 0;
    this.#refusedMs = 0;
    t.onEvent((ev, d) => this.#emit(ev, d));
    t.onClose((code, reason) => {
      if (this.#tunnel !== t) return;
      this.#tunnel = null;
      if (this.#closed) return;
      if (code === 4003 || code === 4009 || (code === 1008 && /Revoked/.test(reason))) {
        this.#set({ state: "revoked", error: "Your Mac removed this device. Forget it here, then pair again." });
        return;
      }
      if (code === 4008) {
        this.#set({ state: "incompatible", error: "Your Mac and this device have different versions. Update the older one." });
        return;
      }
      // Replaced by this phone's own newer session (4000 "replaced"): dial again at once.
      this.#offline("The connection dropped.", code === 4000 ? 0 : undefined);
    });
    this.#set({ state: "online" });
    this.#emit("link.open", null);
  }

  #offline(error: string, waitMs?: number): void {
    const n = this.#attempt++;
    const base = Math.min(this.#t.maxBackoffMs, this.#t.baseBackoffMs * 2 ** n);
    const wait = waitMs ?? Math.round(base / 2 + this.#t.random() * (base / 2));
    this.#set({ state: "offline", error, retryAt: this.#now() + wait });
    if (this.#retry) clearTimeout(this.#retry);
    this.#retry = setTimeout(() => {
      this.#retry = null;
      void this.#dial();
    }, wait);
    (this.#retry as { unref?: () => void }).unref?.();
  }
}
