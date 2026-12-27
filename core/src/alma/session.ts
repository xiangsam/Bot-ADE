// One phone's encrypted channel, carrying what the app takes for ordinary HTTP requests and
// WebSockets to its computer. Whatever answers them is a Backend (api.ts).
import { Responder, type Inner } from "./e2e.ts";

/** `phone`: the connection it came over; a phone that dials again is another. */
export interface Req { method: string; path: string; headers: Record<string, string>; body: Buffer; phone?: string }
export interface Res { status: number; headers?: Record<string, string>; body?: Buffer | string }
/** A WebSocket the phone opened: `send` and `close` are ours to call. */
export interface Sock { send(text: string): void; close(code?: number, reason?: string): void }
/** What a route makes of a socket: told what the phone says, and when it goes. */
export interface SockEnd { message?(text: string): void; closed(): void }
export interface Backend {
  http(r: Req): Promise<Res>;
  /** null: no such socket. */
  socket(path: string, s: Sock): SockEnd | null;
  /** That connection is over. */
  gone?(phone: string): void;
}

/** An answer's body goes in pieces, so a long one doesn't hold up everything after it. */
const CHUNK = 256 * 1024;
const MAX_CALLS = 64;
const MAX_SOCKETS = 64;
let phones = 0;

export class PhoneSession {
  #ch: Responder;
  #api: Backend;
  #socks = new Map<string, SockEnd>();
  #calls = new Set<string>();
  #ended = false;
  readonly #id = `p${++phones}`;
  #log: (s: string) => void;

  constructor(o: { code: string; api: Backend; send: (data: string | Buffer) => void; close: () => void; log: (s: string) => void; onReady?: () => void }) {
    this.#api = o.api;
    this.#log = o.log;
    this.#ch = new Responder({
      code: o.code,
      send: o.send,
      onReady: o.onReady,
      onFrame: (f) => this.#frame(f),
      onFail: (why) => {
        this.#log(`alma phone: ${why}`);
        this.end();
        o.close();
      },
    });
  }

  get ready(): boolean {
    return this.#ch.ready;
  }

  message(data: string | Buffer): void {
    if (!this.#ended) this.#ch.message(data);
  }

  /** The phone (or what carries it) is gone. */
  end(): void {
    if (this.#ended) return;
    this.#ended = true;
    this.#calls.clear();
    for (const s of [...this.#socks.values()]) s.closed();
    this.#socks.clear();
    this.#api.gone?.(this.#id);
  }

  #frame(f: Inner): void {
    const id = typeof f?.id === "string" ? f.id : "";
    if (!id) return;
    switch (f.t) {
      case "hreq":
        void this.#request(id, f);
        return;
      case "hcancel":
        this.#calls.delete(id);
        return;
      case "wopen":
        return this.#open(id, String(f.path ?? ""));
      case "wmsg": {
        const text = typeof f.s === "string" ? f.s : typeof f.b === "string" ? Buffer.from(f.b, "base64url").toString("utf8") : null;
        if (text !== null) this.#socks.get(id)?.message?.(text);
        return;
      }
      case "wclose": {
        const s = this.#socks.get(id);
        this.#socks.delete(id);
        s?.closed();
      }
    }
  }

  async #request(id: string, f: Inner): Promise<void> {
    if (this.#calls.size >= MAX_CALLS) return this.#ch.send({ t: "herr", id, message: "Too many requests at once" });
    this.#calls.add(id);
    let r: Res;
    try {
      const headers: Record<string, string> = {};
      for (const [k, v] of Object.entries(f.headers ?? {})) headers[k.toLowerCase()] = String(v);
      r = await this.#api.http({ method: String(f.method ?? "GET").toUpperCase(), path: String(f.path ?? "/"), phone: this.#id, headers, body: Buffer.from(typeof f.b === "string" ? f.b : "", "base64url") });
    } catch (e: any) {
      this.#log(`alma ${f.method} ${String(f.path).split("?")[0]}: ${e?.message ?? e}`);
      r = { status: 500, headers: { "content-type": "application/json" }, body: JSON.stringify({ error: { code: e?.kind ?? "error", message: String(e?.message ?? e) } }) };
    }
    if (this.#ended || !this.#calls.has(id)) return;
    const body = typeof r.body === "string" ? Buffer.from(r.body) : (r.body ?? Buffer.alloc(0));
    this.#ch.send({ t: "hres", id, status: r.status, headers: { ...r.headers, "content-length": String(body.length) } });
    for (let at = 0; at < body.length; at += CHUNK) {
      if (this.#ended || !this.#calls.has(id)) return;
      this.#ch.send({ t: "hchunk", id, b: body.subarray(at, at + CHUNK).toString("base64url") });
      if (at + CHUNK < body.length) await new Promise((r) => setImmediate(r));
    }
    this.#calls.delete(id);
    this.#ch.send({ t: "hend", id });
  }

  #open(id: string, path: string): void {
    if (this.#socks.has(id) || this.#socks.size >= MAX_SOCKETS) return this.#ch.send({ t: "werr", id, message: "Can't open another socket" });
    // What a route says as it opens waits until the phone knows it is open.
    let held: string[] | null = [];
    let gone = false;
    const sock: Sock = {
      send: (s) => {
        if (gone || this.#ended) return;
        if (held) held.push(s);
        else this.#ch.send({ t: "wmsg", id, s });
      },
      close: (code = 1000, reason = "") => {
        if (gone || this.#ended) return;
        gone = true;
        const e = this.#socks.get(id);
        this.#socks.delete(id);
        this.#ch.send({ t: "wclose", id, code, reason });
        e?.closed();
      },
    };
    const end = this.#api.socket(path, sock);
    if (!end) return this.#ch.send({ t: "werr", id, message: "No such socket" });
    this.#socks.set(id, { message: (t) => end.message?.(t), closed: () => ((gone = true), end.closed()) });
    this.#ch.send({ t: "wopened", id });
    const first = held;
    held = null;
    for (const s of first) sock.send(s);
  }
}
