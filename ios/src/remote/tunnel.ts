// The phone's tunnel inside the E2EE channel: the core's own envelopes, as core/src/remote/tunnel.ts
//   request {id,m,p}   reply {id,r} | {id,e:{message,kind}}   event {ev,d}   notify {m,p}
// The phone never attaches a terminal, so this keeps only the hub's side of it: calls, events, and
// a ping every pingMs that also proves the link is alive (nothing heard for deadMs closes it).
import { ChannelError, type FrameChannel } from "./channel.ts";

export class RemoteError extends Error {
  kind: string;
  status?: number;
  constructor(kind: string, message?: string) {
    super(message ?? kind);
    this.name = "RemoteError";
    this.kind = kind;
  }
}

export const PROTO = 1, MIN_PROTO = 1;
/** Sent in tunnel.hello so the Mac can tell this client apart in its logs. */
export const CLIENT_VERSION = "phone-0.1.0";

export interface HelloReply {
  proto: number;
  minProto: number;
  core: string;
  os: string;
  arch: string;
  host: string;
  home: string;
  device: string;
  relayToken?: string;
}

export function checkHello(r: HelloReply, name = "the Mac"): HelloReply {
  if (!r || typeof r.proto !== "number" || typeof r.minProto !== "number") throw new RemoteError("incompatible", `${name} didn't say which version it speaks.`);
  if (r.minProto > PROTO) throw new RemoteError("incompatible", `Update Shepherd on this device: ${name} needs a newer one.`);
  if (r.proto < MIN_PROTO) throw new RemoteError("incompatible", `Update Shepherd on ${name}.`);
  return r;
}

export interface TunnelOptions {
  pingMs?: number;
  deadMs?: number;
  now?: () => number;
}

type Pending = { resolve: (v: any) => void; reject: (e: Error) => void; timer?: ReturnType<typeof setTimeout> };

export class Tunnel {
  #ch: FrameChannel;
  #nextId = 1;
  #pending = new Map<number, Pending>();
  #eventFns: ((ev: string, d: any) => void)[] = [];
  #notifyFns: ((m: string, p: any) => void)[] = [];
  #closeFns: ((code: number, reason: string) => void)[] = [];
  #ended: { code: number; reason: string } | null = null;
  #lastRx: number;
  #now: () => number;
  #ticker: ReturnType<typeof setInterval>;
  #pinger: ReturnType<typeof setInterval>;
  #rtt: number | undefined;

  constructor(ch: FrameChannel, o: TunnelOptions = {}) {
    this.#ch = ch;
    this.#now = o.now ?? Date.now;
    const pingMs = o.pingMs ?? 15_000;
    const deadMs = o.deadMs ?? 45_000;
    this.#lastRx = this.#now();
    queueMicrotask(() => ch.onFrame((t) => this.#receive(t)));
    ch.onClose((code, reason) => this.#finish(code, reason));
    this.#ticker = setInterval(() => {
      if (this.#now() - this.#lastRx > deadMs) this.close(4000, "timeout");
    }, Math.max(5, Math.min(5_000, Math.floor(deadMs / 3))));
    this.#pinger = setInterval(() => this.#ping(), pingMs);
    (this.#ticker as { unref?: () => void }).unref?.();
    (this.#pinger as { unref?: () => void }).unref?.();
  }

  get rttMs(): number | undefined {
    return this.#rtt;
  }

  /** When anything last came from the Mac. */
  get lastRxMs(): number {
    return this.#lastRx;
  }

  get closed(): boolean {
    return this.#ended !== null;
  }

  call<T = unknown>(m: string, p?: unknown, o: { timeoutMs?: number } = {}): Promise<T> {
    if (this.#ended) return Promise.reject(new RemoteError("machine_offline", "The Mac is offline."));
    const id = this.#nextId++;
    return new Promise<T>((resolve, reject) => {
      const entry: Pending = { resolve, reject };
      if (o.timeoutMs) {
        entry.timer = setTimeout(() => {
          this.#pending.delete(id);
          reject(new RemoteError("timeout", `${m} took too long`));
        }, o.timeoutMs);
      }
      this.#pending.set(id, entry);
      this.#send(JSON.stringify({ id, m, p: p ?? {} }));
    });
  }

  notify(m: string, p?: unknown): void {
    if (!this.#ended) this.#send(JSON.stringify({ m, p: p ?? {} }));
  }

  onEvent(fn: (ev: string, d: any) => void): void {
    this.#eventFns.push(fn);
  }
  onNotify(fn: (m: string, p: any) => void): void {
    this.#notifyFns.push(fn);
  }
  onClose(fn: (code: number, reason: string) => void): void {
    const ended = this.#ended;
    if (ended) queueMicrotask(() => fn(ended.code, ended.reason));
    else this.#closeFns.push(fn);
  }

  close(code = 1000, reason = ""): void {
    if (this.#ended) return;
    this.#ch.close(code, reason);
    this.#finish(code, reason);
  }

  #send(text: string): void {
    try {
      this.#ch.sendFrame(text);
    } catch (e) {
      if (e instanceof ChannelError && e.kind === "too_large") return;
      this.#finish(1006, "send failed");
    }
  }

  #receive(text: string): void {
    if (this.#ended) return;
    this.#lastRx = this.#now();
    let msg: any;
    try {
      msg = JSON.parse(text);
    } catch {
      return this.close(4004, "protocol");
    }
    if (!msg || typeof msg !== "object") return this.close(4004, "protocol");
    if (typeof msg.ev === "string") {
      for (const f of this.#eventFns) {
        try {
          f(msg.ev, msg.d);
        } catch {}
      }
    } else if (typeof msg.m === "string" && msg.id !== undefined) {
      // The Mac asks nothing of a phone but its pings.
      if (msg.m === "tunnel.ping") this.#send(JSON.stringify({ id: msg.id, r: { t: msg.p?.t ?? null } }));
      else this.#send(JSON.stringify({ id: msg.id, e: { message: `unknown method ${msg.m}`, kind: "unknown_method" } }));
    } else if (typeof msg.m === "string") {
      for (const f of this.#notifyFns) {
        try {
          f(msg.m, msg.p ?? {});
        } catch {}
      }
    } else if (typeof msg.id === "number") {
      const w = this.#pending.get(msg.id);
      if (!w) return;
      this.#pending.delete(msg.id);
      if (w.timer) clearTimeout(w.timer);
      if (msg.e) w.reject(new RemoteError(String(msg.e.kind ?? "error"), String(msg.e.message ?? "error")));
      else w.resolve(msg.r);
    }
  }

  #ping(): void {
    if (this.#ended) return;
    const t = this.#now();
    this.call<{ t: number }>("tunnel.ping", { t }).then(
      (r) => {
        if (r && r.t === t) this.#rtt = Math.max(0, this.#now() - t);
      },
      () => {},
    );
  }

  #finish(code: number, reason: string): void {
    if (this.#ended) return;
    this.#ended = { code, reason };
    clearInterval(this.#ticker);
    clearInterval(this.#pinger);
    const pending = [...this.#pending.values()];
    this.#pending.clear();
    for (const w of pending) {
      if (w.timer) clearTimeout(w.timer);
      w.reject(new RemoteError("machine_offline", "The Mac is offline."));
    }
    const fns = this.#closeFns;
    this.#closeFns = [];
    for (const f of fns) f(code, reason);
  }
}
