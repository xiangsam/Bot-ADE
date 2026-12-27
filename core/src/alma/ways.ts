// The two ways Alma's phone app reaches this Mac. Both carry the same encrypted channel
// (session.ts), and nothing outside it is ever answered:
//   Relay   this Mac dials Shepherd's relay (relay/src/alma.ts) or a self-hosted alma-relay
//           (github.com/yetone/alma-relay, protocol 1), which joins each phone to it.
//   Direct  this Mac listens itself, for a phone on the same network (or VPN): no relay at all.
import { createHash, createHmac } from "node:crypto";
import { createServer, type Server } from "node:http";
import { WebSocket, WebSocketServer } from "ws";
import { routingToken } from "./e2e.ts";
import { PhoneSession, type Backend } from "./session.ts";

export type WayState = "connecting" | "online" | "error";
export interface WayOptions {
  code: string;
  api: Backend;
  log: (s: string) => void;
  onState: (s: WayState, error?: string) => void;
  /** Phones connected now. */
  onPhones: (n: number) => void;
}
const TUNNEL = "/__alma_e2e__";
/** An 8 MiB piece of an upload, twice base64, with room to spare. */
const MAX_FRAME = 40 << 20;
/** A phone that hasn't proved it knows the code by then is let go. */
const HANDSHAKE_MS = 15_000;

class Phones {
  readonly all = new Map<string, PhoneSession>();
  #o: WayOptions;
  constructor(o: WayOptions) {
    this.#o = o;
  }
  add(id: string, send: (d: string | Buffer) => void, close: () => void): PhoneSession {
    const s = new PhoneSession({ code: this.#o.code, api: this.#o.api, log: this.#o.log, send, close: () => (this.drop(id), close()), onReady: () => (clearTimeout(slow), this.#count()) });
    const slow = setTimeout(() => {
      if (s.ready || this.all.get(id) !== s) return;
      this.drop(id);
      close();
    }, HANDSHAKE_MS);
    slow.unref?.();
    this.all.set(id, s);
    return s;
  }
  drop(id: string): void {
    const s = this.all.get(id);
    if (!s) return;
    this.all.delete(id);
    s.end();
    this.#count();
  }
  clear(): void {
    for (const id of [...this.all.keys()]) this.drop(id);
  }
  #count(): void {
    this.#o.onPhones([...this.all.values()].filter((s) => s.ready).length);
  }
}

export interface Way { stop(): void }

/** `url` with `path` after whatever path it has already (a relay behind a proxy's /alma-relay). */
export function under(url: string, path: string): URL {
  const u = new URL(url);
  u.pathname = u.pathname.replace(/\/+$/, "") + path;
  u.search = "";
  u.hash = "";
  return u;
}

/** `ownKey`: the key is the token of a relay of Shepherd's, and is only ever proved, never sent. */
export type RelayOptions = WayOptions & { url: string; key?: string; ownKey?: boolean; retryMs?: number; pingMs?: number; takenMs?: number };

/** For Shepherd's relay (relay/src/alma.ts, almaProof): this Mac has the operator token, for this pairing, now. */
export function relayProof(token: string, th: string, ms = Date.now()): string {
  const key = createHash("sha256").update(token, "utf8").digest();
  return `${ms}.${createHmac("sha256", key).update(`ade-alma/1\n${th}\n${ms}`).digest("base64url")}`;
}

/** Pings a socket may leave unanswered. One that brings bytes, or takes what was waiting to go, is alive: a pong
 * waits behind them. (What the system took of a ping of ours says nothing.) */
const MISSED = 3;
function keepAlive(ws: WebSocket, ms: number): NodeJS.Timeout {
  let missed = 0;
  let [read, out, waited] = [0, 0, false];
  ws.on("pong", () => (missed = 0));
  ws.on("message", () => (missed = 0));
  const t = setInterval(() => {
    const s = (ws as unknown as { _socket?: { bytesRead: number; bytesWritten: number; writableLength: number } })._socket;
    if (s) {
      const sent = s.bytesWritten - s.writableLength;
      if (s.bytesRead > read || (waited && sent > out)) missed = 0;
      [read, out, waited] = [s.bytesRead, sent, s.writableLength > 0];
    }
    if (missed++ >= MISSED) return ws.terminate();
    ws.ping();
  }, ms);
  t.unref?.();
  return t;
}
/** Another copy with this code took the place: tried again now and then, in case it has gone. */
const TAKEN_MS = 60_000;

export class RelayWay implements Way {
  #o: RelayOptions;
  #ws: WebSocket | null = null;
  #phones: Phones;
  #retry?: NodeJS.Timeout;
  #ping?: NodeJS.Timeout;
  #fails = 0;
  #stopped = false;

  constructor(o: RelayOptions) {
    this.#o = o;
    this.#phones = new Phones(o);
    this.#dial();
  }

  stop(): void {
    this.#stopped = true;
    clearTimeout(this.#retry);
    this.#lost();
    this.#ws?.close(1000);
    this.#ws = null;
  }

  #lost(): void {
    clearInterval(this.#ping);
    this.#phones.clear();
  }

  #dial(): void {
    if (this.#stopped) return;
    this.#o.onState("connecting");
    const th = createHash("sha256").update(routingToken(this.#o.code)).digest("hex");
    const at = under(this.#o.url, "/agent");
    at.protocol = at.protocol === "http:" ? "ws:" : "wss:";
    at.searchParams.set("th", th);
    const ws = new WebSocket(at, {
      maxPayload: MAX_FRAME,
      handshakeTimeout: 10_000,
      // Shepherd's relay is shown that this Mac has the key, before there is a socket; an alma-relay is
      // sent the key itself, in "register".
      ...(this.#o.key ? { headers: { "X-Ade-Relay-Proof": relayProof(this.#o.key, th) } } : {}),
    });
    this.#ws = ws;
    let why = "";
    let refused = 0;
    const put = (m: unknown) => ws.readyState === WebSocket.OPEN && ws.send(JSON.stringify(m));
    let ours = false;
    ws.on("upgrade", (res) => (ours = res.headers["x-ade-relay"] === "1"));
    ws.on("open", () => {
      put({ t: "register", tokenHash: th, name: "Shepherd", ...(this.#o.key && !ours && !this.#o.ownKey ? { key: this.#o.key } : {}) });
      // A link that went quiet with its socket open: start again.
      this.#ping = keepAlive(ws, this.#o.pingMs ?? 20_000);
    });
    ws.on("message", (data) => {
      let m: any;
      try {
        m = JSON.parse(String(data));
      } catch {
        return;
      }
      const id = String(m?.id ?? "");
      switch (m?.t) {
        case "registered":
          this.#fails = 0;
          this.#o.onState("online");
          return;
        case "error":
          why = String(m.message ?? "refused").slice(0, 200);
          return;
        // Anything that isn't the encrypted channel is turned away: the relay could have written it.
        case "hreq":
          put({ t: "hres", id, status: 403, headers: {} });
          put({ t: "hend", id });
          return;
        case "wopen": {
          if (String(m.path ?? "").split("?")[0] !== TUNNEL) return void put({ t: "werr", id, message: "Encrypted connections only" });
          this.#phones.drop(id);
          this.#phones.add(id, (d) => put(typeof d === "string" ? { t: "wmsg", id, s: d } : { t: "wmsg", id, b: d.toString("base64") }), () => put({ t: "wclose", id, code: 1000 }));
          put({ t: "wopened", id });
          return;
        }
        case "wmsg":
          this.#phones.all.get(id)?.message(typeof m.s === "string" ? m.s : Buffer.from(String(m.b ?? ""), "base64"));
          return;
        case "wclose":
          this.#phones.drop(id);
      }
    });
    ws.on("unexpected-response", (_req, res) => {
      refused = res.statusCode ?? 0;
      const off = Math.abs(Date.now() - Date.parse(res.headers.date ?? "")) > 9 * 60_000;
      why =
        refused === 401 && this.#o.key && off ? "This Mac's clock and the relay's are more than 10 minutes apart. Set the wrong one right, then try again." :
        refused === 401 ? (this.#o.key ? "The relay refused the key. For Shepherd's relay, it is the operator token." : "The relay asks for a key. For Shepherd's relay, it is the operator token.")
        : refused === 404 ? "No relay for Alma's app at this address. If it is Shepherd's relay, update it."
        : refused === 429 ? "The relay is refusing this network for a while, after too many tries."
        : `The relay answered ${refused}.`;
      res.resume();
      ws.terminate();
    });
    ws.on("error", (e) => {
      if (why) return;
      this.#o.log(`alma relay: ${e.message}`);
      why = `Can't reach the relay at ${new URL(this.#o.url).host}.`;
    });
    ws.on("close", (code, reason) => {
      if (this.#ws !== ws) return;
      this.#lost();
      if (this.#stopped) return;
      why ||= String(reason) || "The relay closed the connection.";
      this.#o.log(`alma relay: ${code} ${why}`);
      // Another computer took this code, or the relay refuses it: dialing at once would only fight over it.
      if (code === 4000) {
        this.#o.onState("error", "Another copy of Shepherd uses this pairing code.");
        this.#retry = setTimeout(() => this.#dial(), this.#o.takenMs ?? TAKEN_MS);
        this.#retry.unref?.();
        return;
      }
      if (refused === 401 || code === 4002 || code === 4003 || code === 4401) return this.#o.onState("error", why);
      this.#o.onState("connecting", why);
      const wait = Math.min(30_000, (this.#o.retryMs ?? 1_000) * 2 ** Math.min(this.#fails++, 5));
      this.#retry = setTimeout(() => this.#dial(), wait);
      this.#retry.unref?.();
    });
  }
}

export class DirectWay implements Way {
  #server: Server;
  #wss = new WebSocketServer({ noServer: true, maxPayload: MAX_FRAME });
  #phones: Phones;
  #n = 0;
  #retry?: NodeJS.Timeout;

  constructor(o: WayOptions & { retryMs?: number; port: number; host?: string; onListen?: (port: number) => void }) {
    this.#phones = new Phones(o);
    const token = routingToken(o.code);
    const mine = (url: string | undefined, end: string) => (url ?? "").split("?")[0] === `/c/${token}${end}`;
    o.onState("connecting");
    this.#server = createServer((req, res) => {
      // The app's "is that computer there?", as a relay answers it. Nothing else is said in the clear.
      res.writeHead(mine(req.url, "/__alma_presence__") ? 204 : 404).end();
    });
    this.#server.on("upgrade", (req, socket, head) => {
      if (!mine(req.url, TUNNEL)) return socket.destroy();
      this.#wss.handleUpgrade(req, socket, head, (ws) => {
        const id = `d${++this.#n}`;
        const s = this.#phones.add(id, (d) => ws.readyState === WebSocket.OPEN && ws.send(d), () => ws.close(1000));
        const ping = keepAlive(ws, 30_000);
        ws.on("message", (d, binary) => s.message(binary ? (d as Buffer) : String(d)));
        ws.on("error", () => {});
        ws.on("close", () => (clearInterval(ping), this.#phones.drop(id)));
      });
    });
    const listen = () => this.#server.listen(o.port, o.host);
    this.#server.on("error", (e: any) => {
      o.onState("error", e?.code === "EADDRINUSE" ? `Port ${o.port} is in use.` : e?.message);
      // Often a Shepherd that is still closing.
      clearTimeout(this.#retry);
      this.#retry = setTimeout(listen, o.retryMs ?? 5_000);
      this.#retry.unref?.();
    });
    this.#server.on("listening", () => {
      o.onListen?.((this.#server.address() as { port: number }).port);
      o.onState("online");
    });
    listen();
  }

  stop(): void {
    clearTimeout(this.#retry);
    this.#phones.clear();
    for (const ws of this.#wss.clients) ws.terminate();
    this.#server.close();
  }
}
