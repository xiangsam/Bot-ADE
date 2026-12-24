// A machine's loopback ports, reached from this Mac through the tunnel, for the browser pane.
// The hub listens on 127.0.0.1 here; what a connection says goes as numbered `net.*` requests:
//   net.open {conn, port}          the machine connects to its own loopback, and nowhere else
//   net.write {conn, n, data|end}  answered once the server has taken it
//   net.read {conn}                answered with the next piece {n, data|end}, or {} after a while
// Pulled, never pushed: a busy page asks for the next piece only when it has taken the last ones,
// so it can't fill the tunnel, and the tunnel's own turns keep a keystroke's echo ahead of it.
// (Both ways numbered: the tunnel sends a big message behind a small one that came later.)
import { connect, createServer, type AddressInfo, type Server, type Socket } from "node:net";
import { answers, isService } from "../ports.ts";
import { RemoteError, type Tunnel } from "./tunnel.ts";

/** The most bytes of one message. */
const PIECE = 96 * 1024;
/** Taken from a socket and not yet across: past it the socket waits. */
const HIGH = 1 << 20;
const MAX_CONNS = 256;
/** A read with nothing to say is answered after this long, and asked again. */
const POLL_MS = 25_000;
const CALL_MS = 120_000;
const MAX_READS = 4;

const bad = (message: string, kind = "bad_request") => new RemoteError(kind, message);

/** Puts numbered pieces back in order. */
class Order<T> {
  #next = 0;
  #held = new Map<number, T>();
  add(n: number, x: T): T[] {
    if (!Number.isInteger(n) || n < this.#next || n > this.#next + 1024) return [];
    this.#held.set(n, x);
    const out: T[] = [];
    while (this.#held.has(this.#next)) {
      out.push(this.#held.get(this.#next)!);
      this.#held.delete(this.#next++);
    }
    return out;
  }
}

type Piece = { n?: number; data?: string; end?: boolean; error?: string };

// ---- the machine's half -----------------------------------------------------------

class Conn {
  sock: Socket | null = null;
  ready: Promise<void>;
  #queue: Buffer[] = [];
  #size = 0;
  #n = 0;
  #ended = false;
  #error?: string;
  #said = false;
  #waiting: { done: (p: Piece) => void; timer: NodeJS.Timeout }[] = [];
  #writes = new Order<{ data?: Buffer; end?: boolean; done: () => void; fail: (e: Error) => void }>();
  #gone: () => void;

  constructor(port: number, gone: () => void) {
    this.#gone = gone;
    this.ready = this.#connect(port, "127.0.0.1").catch(() => this.#connect(port, "::1"));
    this.ready.catch(() => this.#finish("refused"));
  }

  #connect(port: number, host: string): Promise<void> {
    return new Promise((done, fail) => {
      const s = connect({ host, port, allowHalfOpen: true, noDelay: true });
      s.once("error", fail);
      s.once("connect", () => {
        s.off("error", fail);
        this.sock = s;
        s.on("data", (b: Buffer) => {
          this.#queue.push(b);
          this.#size += b.length;
          if (this.#size > HIGH) s.pause();
          this.#serve();
        });
        s.on("end", () => this.#finish());
        s.on("error", (e) => this.#finish(e.message));
        s.on("close", () => this.#finish());
        done();
      });
    });
  }

  #finish(error?: string): void {
    if (this.#ended) return;
    this.#ended = true;
    this.#error = error;
    this.#serve();
  }

  #take(): Piece | null {
    if (this.#size) {
      const all = this.#queue.length === 1 ? this.#queue[0] : Buffer.concat(this.#queue);
      const out = all.subarray(0, PIECE);
      const rest = all.subarray(PIECE);
      this.#queue = rest.length ? [rest] : [];
      this.#size = rest.length;
      if (this.#size <= HIGH / 2) this.sock?.resume();
      return { n: this.#n++, data: out.toString("base64") };
    }
    if (!this.#ended) return null;
    // (Said once with its number; a read past the end is told so too.)
    const p: Piece = this.#said ? {} : { n: this.#n++ };
    this.#said = true;
    return { ...p, end: true, ...(this.#error ? { error: this.#error } : {}) };
  }

  #serve(): void {
    while (this.#waiting.length) {
      const p = this.#take();
      if (!p) return;
      const w = this.#waiting.shift()!;
      clearTimeout(w.timer);
      w.done(p);
    }
  }

  read(): Promise<Piece> | Piece {
    const p = this.#waiting.length ? null : this.#take();
    if (p) return p;
    if (this.#waiting.length >= MAX_READS * 2) throw bad("Too many reads.");
    return new Promise((done) => {
      const w = { done, timer: setTimeout(() => (this.#waiting.splice(this.#waiting.indexOf(w), 1), done({})), POLL_MS) };
      this.#waiting.push(w);
    });
  }

  async write(p: any): Promise<null> {
    await new Promise<void>((done, fail) => {
      const item = { data: typeof p.data === "string" ? Buffer.from(p.data, "base64") : undefined, end: p.end === true, done, fail };
      const next = this.#writes.add(p.n, item);
      this.ready.then(() => {
        for (const w of next) {
          if (!this.sock || this.sock.destroyed || !this.sock.writable) w.fail(bad("The connection has closed.", "not_found"));
          else if (w.end) this.sock.end(w.done);
          else this.sock.write(w.data ?? "", (e) => (e ? w.fail(e) : w.done()));
        }
      }, fail);
    });
    return null;
  }

  close(): void {
    this.sock?.destroy();
    this.ready.then(() => this.sock?.destroy(), () => {});
    this.#finish();
    for (const w of this.#waiting.splice(0)) clearTimeout(w.timer), w.done({ end: true });
    this.#gone();
  }
}

/** One hub's connections to this machine's own servers; ended with its session. */
export class NetConns {
  #conns = new Map<number, Conn>();

  async call(m: string, p: any): Promise<unknown> {
    const id = p.conn;
    if (!Number.isInteger(id)) throw bad("No connection.");
    if (m === "net.open") {
      if (!Number.isInteger(p.port) || p.port < 1 || p.port > 65535) throw bad("Not a port.");
      if (this.#conns.has(id)) throw bad("That connection is open.");
      if (this.#conns.size >= MAX_CONNS) throw bad("Too many connections.", "refused");
      const c = new Conn(p.port, () => this.#conns.delete(id));
      this.#conns.set(id, c);
      try {
        await c.ready;
      } catch {
        throw bad(`Nothing answers at port ${p.port}.`, "refused");
      }
      return null;
    }
    const c = this.#conns.get(id);
    if (m === "net.close") return c?.close(), null;
    if (!c) throw bad("The connection has closed.", "not_found");
    if (m === "net.read") return c.read();
    if (m === "net.write") return c.write(p);
    throw bad(`unknown method ${m}`, "unknown_method");
  }

  get size(): number {
    return this.#conns.size;
  }

  end(): void {
    for (const c of [...this.#conns.values()]) c.close();
  }
}

// ---- this Mac's half ----------------------------------------------------------------

interface Listener { remote: number; local: number; server: Server; conns: Set<Socket>; used: number }

/** Connection numbers, never used twice while this core runs. */
let conns = 0;

/** One machine's ports, listening here. */
export class Forwards {
  #tunnel: () => Tunnel | null;
  #now: () => number;
  #open = new Map<number, Promise<Listener>>();
  #sweep: NodeJS.Timeout | null = null;
  #idleMs: number;

  constructor(tunnel: () => Tunnel | null, o: { now?: () => number; idleMs?: number } = {}) {
    this.#tunnel = tunnel;
    this.#now = o.now ?? Date.now;
    this.#idleMs = o.idleMs ?? 10 * 60_000;
  }

  /** The port here that reaches `remote` there: the same number when it's free here, else any
   * (with `exact`: null then). A port that something here already answers at is never taken, nor one
   * programs know a service by (see `isService`). */
  async open(remote: number, exact = false): Promise<number | null> {
    const had = this.#open.get(remote);
    if (had) {
      const l = await had;
      l.used = this.#now();
      return exact && l.local !== remote ? null : l.local;
    }
    const p = this.#listen(remote, exact);
    this.#open.set(remote, p as Promise<Listener>);
    try {
      return (await p)!.local;
    } catch (e: any) {
      this.#open.delete(remote);
      if (exact) return null;
      throw e;
    }
  }

  async #listen(remote: number, exact: boolean): Promise<Listener> {
    const l: Listener = { remote, local: 0, server: null as any, conns: new Set(), used: this.#now() };
    const at = (port: number) =>
      new Promise<Server>((done, fail) => {
        const s = createServer({ allowHalfOpen: true, noDelay: true }, (c) => this.#accept(l, c));
        s.once("error", fail);
        s.listen(port, "127.0.0.1", () => {
          s.unref();
          done(s);
        });
      });
    if (!isService(remote) && !(await answers(remote, 300))) l.server = await at(remote).catch(() => null as any);
    if (!l.server) {
      if (exact) throw bad("taken", "refused");
      l.server = await at(0);
    }
    l.local = (l.server.address() as AddressInfo).port;
    this.#sweep ??= setInterval(() => void this.#tidy(), 60_000).unref();
    return l;
  }

  /** This Mac's port `local` is wanted for this Mac again: let go when nothing is on it now. True
   * when it stays the machine's (its page is open). */
  async holds(local: number): Promise<boolean> {
    for (const [port, p] of this.#open) {
      const l = await p.catch(() => null);
      if (l?.local !== local) continue;
      if (l.conns.size) return true;
      this.#open.delete(port);
      await new Promise((done) => l.server.close(done));
    }
    return false;
  }

  /** Whether something answers at that port of the machine. */
  async probe(port: number): Promise<boolean> {
    const t = this.#tunnel();
    if (!t) return false;
    const conn = ++conns;
    try {
      await t.call("net.open", { conn, port }, { timeoutMs: 10_000 });
      return true;
    } catch (e: any) {
      if (e?.kind !== "refused") throw e;
      return false;
    } finally {
      if (!t.closed) t.notify("net.close", { conn });
    }
  }

  /** This Mac's port → the machine's, for every one open. */
  async map(): Promise<Record<string, number>> {
    const all = await Promise.allSettled(this.#open.values());
    return Object.fromEntries(all.flatMap((r) => (r.status === "fulfilled" ? [[String(r.value.local), r.value.remote]] : [])));
  }

  async #tidy(): Promise<void> {
    for (const [port, p] of this.#open) {
      const l = await p.catch(() => null);
      if (!l || l.conns.size || this.#now() - l.used < this.#idleMs) continue;
      this.#open.delete(port);
      l.server.close();
    }
    if (!this.#open.size && this.#sweep) {
      clearInterval(this.#sweep);
      this.#sweep = null;
    }
  }

  stop(): void {
    if (this.#sweep) clearInterval(this.#sweep);
    this.#sweep = null;
    for (const p of this.#open.values())
      p.then((l) => {
        l.server.close();
        for (const c of l.conns) c.destroy();
      }, () => {});
    this.#open.clear();
  }

  #accept(l: Listener, sock: Socket): void {
    const t = this.#tunnel();
    sock.on("error", () => {});
    if (!t || t.closed) return void sock.destroy();
    l.conns.add(sock);
    l.used = this.#now();
    const conn = ++conns;
    const call = (m: string, p: object = {}) => t.call(m, { conn, ...p }, { timeoutMs: CALL_MS });
    const drop = () => sock.destroy();
    sock.on("close", () => {
      l.conns.delete(sock);
      l.used = this.#now();
      if (!t.closed) t.notify("net.close", { conn });
    });
    // All at once: what the page asks is there with the connection, one trip instead of two.
    call("net.open", { port: l.remote }).catch(drop);
    let wn = 0;
    let unsent = 0;
    const write = (p: object, size = 0) => {
      unsent += size;
      if (unsent > HIGH) sock.pause();
      call("net.write", { n: wn++, ...p }).then(() => {
        unsent -= size;
        if (unsent <= HIGH / 2 && !sock.destroyed) sock.resume();
      }, drop);
    };
    sock.on("data", (b: Buffer) => {
      for (let i = 0; i < b.length; i += PIECE) write({ data: b.subarray(i, i + PIECE).toString("base64") }, Math.min(PIECE, b.length - i));
    });
    sock.on("end", () => write({ end: true }));
    // One read waits while the page is quiet; more are on their way while it's busy.
    const order = new Order<Piece>();
    let reads = 0;
    let want = 1;
    let over = false;
    const more = () => {
      while (!over && !sock.destroyed && !sock.writableNeedDrain && reads < want) {
        reads++;
        (call("net.read") as Promise<Piece>).then((r) => {
          reads--;
          if (typeof r?.n === "number") {
            want = (r.data?.length ?? 0) >= PIECE ? Math.min(MAX_READS, want + 1) : Math.max(1, want - 1);
            for (const p of order.add(r.n, r)) {
              if (p.end) {
                over = true;
                if (p.error) sock.destroy();
                else sock.end();
              } else if (!sock.destroyed) sock.write(Buffer.from(String(p.data ?? ""), "base64"));
            }
          } else if (r?.end) over = true;
          more();
        }, drop);
      }
    };
    sock.on("drain", more);
    more();
  }
}
