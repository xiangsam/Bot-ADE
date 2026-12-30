// The tunnel between the hub and a daemon, inside the E2EE channel: the core's own envelopes
//   request {id,m,p}   reply {id,r} | {id,e:{message,kind}}   event {ev,d}   notify {m,p}
// with a sender that never lets terminal output hold up a reply (FINAL §5).
//   p0: replies, requests, notifies, pings. Always first, never waits.
//   p1: events other than terminal ones. Waits while the socket holds hardHighWater.
//       A request or reply over BULK_MIN characters joins p1 too (in order with the events, so an
//       event never overtakes the reply it follows), when the peer has said it takes pieces: it
//       goes as pieces of PIECE characters, taking turns with terminal output. The peer
//       acknowledges each piece; the window of unacknowledged pieces grows while acknowledgements
//       come back as fast as the quickest did and shrinks once they come back QUEUE_MS later
//       (pieces queuing somewhere on the way), so the link stays busy without a backlog that a
//       keystroke's echo would wait behind. A peer that never said it takes pieces (an older
//       one, a phone) gets the message whole in p0, as before.
//   p2: term.* per stream, round-robin. Waits while the socket holds softHighWater, or while
//       flowWindow bytes of it are unacknowledged end to end: the hub sends `tunnel.ack` with the
//       term.* characters it has received, so a slow link backs up into the stream queues here
//       (where round-robin and the reset work) instead of into relay and kernel buffers that a
//       reply or a keystroke echo would wait behind. A stream being typed in (prioritize) goes
//       first, and may use a little more than the window.
// hc is never held for a slow viewer: a stream's queue is bounded, and on overflow its queued
// output is dropped for a term.reset and a snapshot of the screen.
import { CORE_VERSION } from "../version.ts";
import { ChannelError, type FrameChannel } from "./channel.ts";

export type Priority = 0 | 1 | 2;
export interface TunnelOptions {
  role: "hub" | "daemon";
  pingMs?: number; // 15000 (hub sends)
  deadMs?: number; // 45000
  streamQueueBytes?: number; // 1 MiB
  softHighWater?: number; // 4 MiB: p2 waits
  hardHighWater?: number; // 8 MiB: p1 waits
  eventQueueLimit?: number; // 16 MiB of p1, else close 1013
  flowWindow?: number; // 512 Ki characters of term.* unacknowledged by the hub
  bulkWindow?: number; // 512 Ki characters of pieces unacknowledged at first (then it adapts)
  now?: () => number;
}

export class RemoteError extends Error {
  kind: string;
  constructor(kind: string, message?: string) {
    super(message ?? kind);
    this.name = "RemoteError";
    this.kind = kind;
  }
}

export const PROTO = 1, MIN_PROTO = 1;

export interface HelloReply {
  proto: number;
  minProto: number;
  core: string;
  os: string;
  arch: string;
  host: string;
  home: string;
  hc?: string;
  hcConnected: boolean;
  /** Why its herdr-core isn't used: missing, or older than its core needs (said as the app shows it). */
  hcProblem?: string;
  caps: { reveal: boolean; openIn: boolean; pickers: boolean; clipboard: boolean };
  /** It runs swarms; false: it could, but not now (its log says why). A core before v0.18.110 doesn't say, and can't. */
  swarms?: boolean;
  /** Its loopback ports can be reached (net.*): the browser pane shows its pages. */
  web?: boolean;
  /** Projects' leaders run there (leaders.ts). */
  leaders?: boolean;
  /** `swarm.start` takes the models its workers may run on. */
  swarmModels?: boolean;
  /** The most workers a swarm has there now; `tunnel.upkeep` sets it. */
  swarmLimit?: number;
  device: string;
  relayToken?: string;
  /** A Mac, not `ade-core serve`; `peer`: it is there for other Macs (without it, it is a phone's host). */
  kind?: "mac";
  peer?: true;
}

/** Whether the two ends speak a common version; throws RemoteError("incompatible") when not. */
export function checkHello(r: HelloReply, name = "the machine"): HelloReply {
  if (!r || typeof r.proto !== "number" || typeof r.minProto !== "number") throw new RemoteError("incompatible", `${name} didn't say which version it speaks.`);
  if (r.minProto > PROTO) throw new RemoteError("incompatible", `Update Shepherd on this Mac: ${name} needs a newer one.`);
  // It needs at least this Mac's core (its own version is the old one).
  if (r.proto < MIN_PROTO) throw new RemoteError("incompatible", `Update Shepherd on ${name} (needs core ≥ ${CORE_VERSION}, as on this Mac).`);
  return r;
}

/** Terminal output is cut into events of at most this many characters. */
const TERM_CHUNK = 64 * 1024;
/** How often a blocked sender looks at the socket again. */
const POLL_MS = 10;
/** Terminal output is batched this long, under load: output after a quiet spell goes at once. */
const BATCH_MS = 16;
/** The receiver acknowledges term.* every this many characters. */
const ACK_EVERY = 64 * 1024;
/** What a prioritized stream may send beyond the window. */
const HOT_RESERVE = 64 * 1024;
/** A stream stays prioritized this long after its last input. */
const HOT_MS = 1_000;
/** A stream's resets are at least this far apart, doubling while it keeps overflowing, up to the max. */
const RESET_MIN_MS = 1_000;
const RESET_MAX_MS = 4_000;
/** A request or reply longer than this goes as pieces (to a peer that takes them). */
export const BULK_MIN = 64 * 1024;
/** The characters in one piece. */
const PIECE = 64 * 1024;
/** The window of pieces stays within these. */
const BULK_MIN_WINDOW = 128 * 1024;
const BULK_MAX_WINDOW = 4 << 20;
/** Acknowledgements this much slower than the quickest mean pieces are queuing: the window shrinks. */
const QUEUE_MS = 40;
/** A piece frame: one of these, then the piece's characters. JSON always starts with "{". */
const PIECE_MORE = "\u0001";
const PIECE_LAST = "\u0002";
/** A message put together from pieces may be no longer than a frame may be. */
const MAX_JOINED = 8 << 20;

type StreamEntry = { ev: "term.data"; data: string } | { ev: string; d: unknown };
interface StreamQueue { entries: StreamEntry[]; bytes: number; overflowed: boolean }

const TERM_EVENTS = new Set(["term.data", "term.reset", "term.closed"]);
const utf8Bytes = (s: string) => Buffer.byteLength(s, "utf8");

export class Tunnel {
  #ch: FrameChannel;
  #o: Required<Omit<TunnelOptions, "now">> & { now: () => number };
  #p0: string[] = [];
  #p1: { text: string; bytes: number; bulk?: boolean; off?: number }[] = [];
  #p1Bytes = 0;
  #streams = new Map<string, StreamQueue>();
  #rr: string[] = []; // streams with something queued, in turn order
  #flushTimer: NodeJS.Timeout | null = null;
  #flushSoon = false;
  #nextId = 1;
  #pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void; timer?: NodeJS.Timeout }>();
  #requestFns: ((m: string, p: any) => Promise<unknown>)[] = [];
  #notifyFns: ((m: string, p: any) => void)[] = [];
  #eventFns: ((ev: string, d: any) => void)[] = [];
  #overflowFns: ((stream: string) => void)[] = [];
  #closeFns: ((code: number, reason: string) => void)[] = [];
  #ended: { code: number; reason: string } | null = null;
  #lastRx: number;
  #ticker: NodeJS.Timeout;
  #pinger: NodeJS.Timeout | null = null;
  #rtt: number | undefined;
  #lastStreamSend = -Infinity;
  #hot = new Map<string, number>(); // stream → prioritized until
  #resets = new Map<string, { at: number; gap: number; timer: NodeJS.Timeout | null }>();
  // Flow window: term.* characters sent and acknowledged (sender), received and acknowledged (receiver).
  #announced = false;
  #windowed = false; // the peer acknowledges: an old one that doesn't is never held up
  #txTerm = 0;
  #txAcked = 0;
  #rxTerm = 0;
  #rxAcked = 0;
  // Pieces: whether this end said it takes them and the peer did; characters sent and
  // acknowledged, received; the message being put together.
  #saidSplit = false;
  #peerSplits = false;
  #txBulk = 0;
  #txBulkAcked = 0;
  #rxBulk = 0;
  #joining: string[] = [];
  #joined = 0;
  #bulkWindow: number;
  #sentPieces: { end: number; at: number; full: boolean }[] = []; // unacknowledged: where each ends, when it went
  #minRtt = Infinity;
  #shrunkAt = -Infinity;
  #turn = false; // bulk and terminal output take turns

  constructor(ch: FrameChannel, o: TunnelOptions) {
    this.#ch = ch;
    this.#o = {
      role: o.role,
      pingMs: o.pingMs ?? 15_000,
      deadMs: o.deadMs ?? 45_000,
      streamQueueBytes: o.streamQueueBytes ?? 1 << 20,
      softHighWater: o.softHighWater ?? 4 << 20,
      hardHighWater: o.hardHighWater ?? 8 << 20,
      eventQueueLimit: o.eventQueueLimit ?? 16 << 20,
      flowWindow: o.flowWindow ?? 512 << 10,
      bulkWindow: o.bulkWindow ?? 512 << 10,
      now: o.now ?? Date.now,
    };
    this.#bulkWindow = this.#o.bulkWindow;
    this.#lastRx = this.#o.now();
    // After the caller has registered its handlers: the channel holds frames until then (the
    // hub's tunnel.hello may already be waiting).
    queueMicrotask(() => ch.onFrame((t) => this.#receive(t)));
    ch.onClose((code, reason) => this.#finish(code, reason));
    // Any frame is liveness; the hub's pings make sure there is one every pingMs.
    this.#ticker = setInterval(() => {
      if (this.#o.now() - this.#lastRx > this.#o.deadMs) this.close(1001, "timeout");
    }, Math.max(5, Math.min(5_000, Math.floor(this.#o.deadMs / 3))));
    this.#ticker.unref?.();
    if (o.role === "hub") {
      this.#pinger = setInterval(() => this.#ping(), this.#o.pingMs);
      this.#pinger.unref?.();
    }
  }

  get rttMs(): number | undefined {
    return this.#rtt;
  }

  get closed(): boolean {
    return this.#ended !== null;
  }

  call<T = unknown>(m: string, p?: unknown, o: { timeoutMs?: number } = {}): Promise<T> {
    if (this.#ended) return Promise.reject(new RemoteError("machine_offline", "The machine is offline."));
    const id = this.#nextId++;
    return new Promise<T>((resolve, reject) => {
      const entry: { resolve: (v: any) => void; reject: (e: Error) => void; timer?: NodeJS.Timeout } = { resolve, reject };
      if (o.timeoutMs) {
        entry.timer = setTimeout(() => {
          this.#pending.delete(id);
          reject(new RemoteError("timeout", `${m} took too long`));
        }, o.timeoutMs);
      }
      this.#pending.set(id, entry);
      this.#queueBig(JSON.stringify({ id, m, p: p ?? {} }));
    });
  }

  notify(m: string, p?: unknown): void {
    if (!this.#ended) this.#queue0({ m, p: p ?? {} });
  }

  /** term.* go to their stream's queue (p2); everything else to p1. */
  emit(ev: string, d: unknown): void {
    if (this.#ended) return;
    const stream = (d as { stream?: unknown })?.stream;
    if (TERM_EVENTS.has(ev) && typeof stream === "string") return this.#queueStream(stream, ev, d);
    const text = JSON.stringify({ ev, d });
    const bytes = utf8Bytes(text);
    this.#p1.push({ text, bytes });
    this.#p1Bytes += bytes;
    // A hub that reads nothing for this long is rebuilt from scratch on its next connect.
    if (this.#p1Bytes > this.#o.eventQueueLimit) return this.close(1013, "backlog");
    this.#schedule(false);
  }

  /** The stream is being typed in: its output goes ahead of other streams' for a moment. */
  prioritize(stream: string): void {
    this.#hot.set(stream, this.#o.now() + HOT_MS);
    if (this.#rr.includes(stream)) this.#schedule(true);
  }

  /** Drops the stream's queued output, then term.reset and the snapshot, in that order. */
  resetStream(stream: string, snapshot: string): void {
    if (this.#ended) return;
    const q = this.#stream(stream);
    q.entries = [{ ev: "term.reset", d: { stream } }];
    q.bytes = 0;
    q.overflowed = false;
    if (snapshot) {
      q.entries.push({ ev: "term.data", data: snapshot });
      q.bytes = utf8Bytes(snapshot);
    }
    this.#schedule(false);
  }

  onRequest(fn: (m: string, p: any) => Promise<unknown>): void {
    this.#requestFns.push(fn);
  }
  onNotify(fn: (m: string, p: any) => void): void {
    this.#notifyFns.push(fn);
  }
  onEvent(fn: (ev: string, d: any) => void): void {
    this.#eventFns.push(fn);
  }
  onStreamOverflow(fn: (stream: string) => void): void {
    this.#overflowFns.push(fn);
  }
  onClose(fn: (code: number, reason: string) => void): void {
    const ended = this.#ended;
    if (ended) queueMicrotask(() => fn(ended.code, ended.reason));
    else this.#closeFns.push(fn);
  }

  /** Sends what p0 holds (a last reply), then closes. */
  close(code = 1000, reason = ""): void {
    if (this.#ended) return;
    this.#drain0();
    this.#ch.close(code, reason);
    this.#finish(code, reason);
  }

  // ---- receiving ----------------------------------------------------------

  #receive(text: string): void {
    if (this.#ended) return;
    this.#lastRx = this.#o.now();
    const c = text.charAt(0);
    if (c === PIECE_MORE || c === PIECE_LAST) {
      const piece = text.slice(1);
      this.#joined += piece.length;
      if (this.#joined > MAX_JOINED) return this.close(4004, "protocol");
      this.#joining.push(piece);
      this.#rxBulk += piece.length;
      this.#queue0({ m: "tunnel.ack", p: { n: this.#rxAcked, b: this.#rxBulk } });
      if (c === PIECE_MORE) return;
      const whole = this.#joining.join("");
      this.#joining = [];
      this.#joined = 0;
      return this.#message(whole);
    }
    this.#message(text);
  }

  #message(text: string): void {
    let msg: any;
    try {
      msg = JSON.parse(text);
    } catch {
      return this.close(4004, "protocol");
    }
    if (!msg || typeof msg !== "object") return this.close(4004, "protocol");
    if (this.#o.role === "hub" && !this.#announced) {
      // Says this end acknowledges terminal output: the daemon keeps to the window from now on.
      // On the first frame (the hello's reply), not before: the channel is known to be open.
      // And that it takes pieces: a daemon that does too says so in its answer.
      this.#announced = true;
      this.#saidSplit = true;
      this.#queue0({ m: "tunnel.ack", p: { n: this.#rxAcked, split: 1 } });
    }
    if (typeof msg.ev === "string") {
      if (TERM_EVENTS.has(msg.ev)) this.#received(text.length);
      for (const f of this.#eventFns) f(msg.ev, msg.d);
    } else if (msg.m === "tunnel.ack" && msg.id === undefined) {
      const n = Number(msg.p?.n);
      this.#windowed = true;
      if (Number.isFinite(n) && n > this.#txAcked) this.#txAcked = Math.min(n, this.#txTerm);
      const b = Number(msg.p?.b);
      if (Number.isFinite(b) && b > this.#txBulkAcked) this.#bulkAcked(Math.min(b, this.#txBulk));
      if (msg.p?.split === 1) {
        this.#peerSplits = true;
        if (!this.#saidSplit) {
          this.#saidSplit = true;
          this.#queue0({ m: "tunnel.ack", p: { n: this.#rxAcked, split: 1 } });
        }
      }
      if (this.#rr.length || this.#p1.length) this.#schedule(true);
    } else if (typeof msg.m === "string" && msg.id !== undefined) {
      this.#request(msg.id, msg.m, msg.p ?? {});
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

  async #request(id: unknown, m: string, p: unknown): Promise<void> {
    // The ping is the tunnel's own: answered at once, whatever else is queued.
    if (m === "tunnel.ping") return this.#queue0({ id, r: { t: (p as { t?: unknown })?.t ?? null } });
    const fn = this.#requestFns[0];
    try {
      if (!fn) throw new RemoteError("unknown_method", `unknown method ${m}`);
      const r = await fn(m, p);
      this.#reply(id, { id, r: r ?? null });
    } catch (e: any) {
      this.#reply(id, { id, e: { message: String(e?.message ?? e), kind: String(e?.kind ?? "error") } });
    }
  }

  /** Receiver: acknowledges term.* every ACK_EVERY characters (cumulative, so none is lost). */
  #received(n: number): void {
    this.#rxTerm += n;
    if (this.#rxTerm - this.#rxAcked >= ACK_EVERY) {
      this.#rxAcked = this.#rxTerm;
      this.#queue0({ m: "tunnel.ack", p: { n: this.#rxTerm } });
    }
  }

  #reply(id: unknown, msg: unknown): void {
    if (this.#ended) return;
    const text = JSON.stringify(msg);
    // A reply too big for one frame becomes an error the caller can act on (they page).
    if (text.length > 8 << 20 || utf8Bytes(text) > 8 << 20) {
      this.#queue0({ id, e: { message: "That reply is over 8 MiB.", kind: "too_large" } });
    } else this.#queueBig(text);
  }

  /** A request or reply: a big one as pieces behind small frames, to a peer that takes them. */
  #queueBig(text: string): void {
    if (text.length <= BULK_MIN || !this.#peerSplits || utf8Bytes(text) > 8 << 20) {
      this.#p0.push(text);
      return this.#schedule(true);
    }
    this.#p1.push({ text, bytes: 0, bulk: true, off: 0 });
    this.#schedule(true);
  }

  /** Characters of pieces the peer may yet be sent. */
  #bulkRoom(): number {
    return this.#bulkWindow - (this.#txBulk - this.#txBulkAcked);
  }

  /** Pieces acknowledged up to `b`: how long the last of them took says whether they queue. */
  #bulkAcked(b: number): void {
    this.#txBulkAcked = b;
    let last: { end: number; at: number; full: boolean } | undefined;
    while (this.#sentPieces.length && this.#sentPieces[0].end <= b) last = this.#sentPieces.shift();
    // A short piece (a message's last) crosses quicker: its time is no measure.
    if (!last?.full) return;
    const now = this.#o.now();
    const rtt = now - last.at;
    this.#minRtt = Math.min(this.#minRtt, rtt);
    if (rtt - this.#minRtt > QUEUE_MS) {
      // At most once a round trip: the acknowledgements still on their way say the same.
      if (now - this.#shrunkAt > this.#minRtt) {
        this.#shrunkAt = now;
        this.#bulkWindow = Math.max(BULK_MIN_WINDOW, Math.floor(this.#bulkWindow * 0.85));
      }
    } else if (rtt - this.#minRtt < QUEUE_MS / 2) this.#bulkWindow = Math.min(BULK_MAX_WINDOW, this.#bulkWindow + PIECE);
  }

  /** The next piece of the bulk message at the head of p1. */
  #sendPiece(): void {
    // Nothing on its way: what was learned under load no longer holds; start again from the first window.
    if (!this.#sentPieces.length && this.#txBulk === this.#txBulkAcked) this.#bulkWindow = Math.max(this.#bulkWindow, this.#o.bulkWindow);
    const e = this.#p1[0];
    const off = e.off ?? 0;
    let cut = Math.min(e.text.length, off + PIECE);
    // Never between the halves of a surrogate pair.
    if (cut < e.text.length) {
      const c = e.text.charCodeAt(cut - 1);
      if (c >= 0xd800 && c <= 0xdbff) cut--;
    }
    const last = cut >= e.text.length;
    const piece = e.text.slice(off, cut);
    e.off = cut;
    if (last) this.#p1.shift();
    this.#txBulk += piece.length;
    this.#sentPieces.push({ end: this.#txBulk, at: this.#o.now(), full: piece.length >= PIECE - 1 });
    this.#send((last ? PIECE_LAST : PIECE_MORE) + piece);
  }

  // ---- sending ------------------------------------------------------------

  #queue0(msg: unknown): void {
    this.#p0.push(JSON.stringify(msg));
    this.#schedule(true);
  }

  #stream(stream: string): StreamQueue {
    let q = this.#streams.get(stream);
    if (!q) {
      q = { entries: [], bytes: 0, overflowed: false };
      this.#streams.set(stream, q);
    }
    if (!this.#rr.includes(stream)) this.#rr.push(stream);
    return q;
  }

  #queueStream(stream: string, ev: string, d: unknown): void {
    const q = this.#stream(stream);
    if (ev !== "term.data") {
      q.entries.push({ ev, d });
      return this.#schedule(false);
    }
    const data = String((d as { data?: unknown }).data ?? "");
    if (!data) return;
    // Covered by the snapshot that follows the reset.
    if (q.overflowed) return;
    const n = utf8Bytes(data);
    if (q.bytes + n > this.#o.streamQueueBytes) {
      q.entries = q.entries.filter((e) => e.ev !== "term.data");
      q.bytes = 0;
      if (this.#overflowFns.length) {
        q.overflowed = true;
        this.#askReset(stream);
        return;
      }
    }
    q.entries.push({ ev: "term.data", data });
    q.bytes += n;
    this.#schedule(false);
  }

  /** Overflow: a reset at once, or, while the stream keeps overflowing, one when its gap is up
   * (output stays dropped meanwhile; the snapshot covers it). */
  #askReset(stream: string): void {
    let r = this.#resets.get(stream);
    if (!r) this.#resets.set(stream, (r = { at: -Infinity, gap: RESET_MIN_MS, timer: null }));
    if (r.timer) return;
    const rr = r;
    const fire = () => {
      rr.timer = null;
      if (this.#ended || !this.#streams.get(stream)?.overflowed) return;
      const n = this.#o.now();
      // Sustained overload backs off; a stream that settled starts again at the minimum.
      rr.gap = n - rr.at < rr.gap * 2 ? Math.min(rr.gap * 2, RESET_MAX_MS) : RESET_MIN_MS;
      rr.at = n;
      for (const f of this.#overflowFns) f(stream);
    };
    const wait = r.at + r.gap - this.#o.now();
    if (wait <= 0) return fire();
    r.timer = setTimeout(fire, wait);
    r.timer.unref?.();
  }

  #schedule(now: boolean): void {
    if (this.#ended) return;
    if (this.#flushSoon) return;
    // Output after a quiet spell (an echo) goes at once; output close behind other output waits
    // out the rest of the batch.
    const wait = now || this.#p1.length ? 0 : this.#lastStreamSend + BATCH_MS - this.#o.now();
    if (wait <= 0) {
      this.#flushSoon = true;
      if (this.#flushTimer) {
        clearTimeout(this.#flushTimer);
        this.#flushTimer = null;
      }
      setImmediate(() => {
        this.#flushSoon = false;
        this.#flush();
      });
    } else if (!this.#flushTimer) {
      this.#flushTimer = setTimeout(() => {
        this.#flushTimer = null;
        this.#flush();
      }, Math.min(wait, BATCH_MS));
    }
  }

  #send(text: string): boolean {
    try {
      this.#ch.sendFrame(text);
      return true;
    } catch (e) {
      if (e instanceof ChannelError && e.kind === "too_large") return true; // dropped; the frame was never valid
      this.#finish(1006, "send failed");
      return false;
    }
  }

  #drain0(): void {
    while (this.#p0.length && !this.#ended) this.#send(this.#p0.shift()!);
  }

  #flush(): void {
    if (this.#ended) return;
    for (;;) {
      if (this.#ended) return;
      if (this.#p0.length) {
        this.#send(this.#p0.shift()!);
        continue;
      }
      const buffered = this.#ch.bufferedAmount;
      const head = this.#p1[0];
      if (head && !head.bulk) {
        if (buffered >= this.#o.hardHighWater) break; // events wait; so does output behind them
        this.#p1.shift();
        this.#p1Bytes -= head.bytes;
        this.#send(head.text);
        continue;
      }
      // A bulk message (or nothing) heads p1: its pieces and terminal output take turns.
      const piece = head !== undefined && buffered < this.#o.softHighWater && this.#bulkRoom() > 0;
      let stream = false;
      if (this.#rr.length) {
        const unacked = this.#windowed ? this.#txTerm - this.#txAcked : 0;
        const hot = this.#hotStream();
        if (hot !== undefined && buffered < this.#o.hardHighWater && unacked < this.#o.flowWindow + HOT_RESERVE) {
          this.#sendStream(hot);
          continue;
        }
        stream = buffered < this.#o.softHighWater && unacked < this.#o.flowWindow;
      }
      if (piece && (!stream || this.#turn)) {
        this.#turn = false;
        this.#sendPiece();
        continue;
      }
      if (stream) {
        this.#turn = true;
        this.#sendStream();
        continue;
      }
      break;
    }
    // Blocked on the socket or a window: look again shortly.
    if (this.#p1.length || this.#rr.length) {
      if (!this.#flushTimer && !this.#flushSoon) {
        this.#flushTimer = setTimeout(() => {
          this.#flushTimer = null;
          this.#flush();
        }, POLL_MS);
      }
    }
  }

  /** A prioritized stream with something queued. */
  #hotStream(): string | undefined {
    if (!this.#hot.size) return undefined;
    const n = this.#o.now();
    for (const [stream, until] of this.#hot) {
      if (until <= n) this.#hot.delete(stream);
      else if (this.#rr.includes(stream)) return stream;
    }
    return undefined;
  }

  #sendTerm(text: string): void {
    this.#txTerm += text.length;
    this.#lastStreamSend = this.#o.now();
    this.#send(text);
  }

  /** One event from the next stream in turn (or `pick`): a marker, or up to TERM_CHUNK characters of output. */
  #sendStream(pick?: string): void {
    const stream = pick ?? this.#rr[0];
    this.#rr.splice(this.#rr.indexOf(stream), 1);
    const q = this.#streams.get(stream);
    if (!q || !q.entries.length) {
      if (q && !q.overflowed) this.#streams.delete(stream);
      return;
    }
    const head = q.entries[0];
    if (head.ev !== "term.data") {
      q.entries.shift();
      this.#sendTerm(JSON.stringify({ ev: head.ev, d: (head as { d: unknown }).d }));
      if (head.ev === "term.closed") {
        this.#streams.delete(stream);
        this.#hot.delete(stream);
        const r = this.#resets.get(stream);
        if (r?.timer) clearTimeout(r.timer);
        this.#resets.delete(stream);
        return;
      }
    } else {
      let out = "";
      while (q.entries.length && q.entries[0].ev === "term.data" && out.length < TERM_CHUNK) {
        const e = q.entries[0] as { ev: "term.data"; data: string };
        const room = TERM_CHUNK - out.length;
        if (e.data.length <= room) {
          out += e.data;
          q.entries.shift();
        } else {
          // Never between the halves of a surrogate pair.
          let cut = room;
          const c = e.data.charCodeAt(cut - 1);
          if (c >= 0xd800 && c <= 0xdbff) cut--;
          if (cut <= 0) break;
          out += e.data.slice(0, cut);
          e.data = e.data.slice(cut);
        }
      }
      q.bytes = Math.max(0, q.bytes - utf8Bytes(out));
      this.#sendTerm(JSON.stringify({ ev: "term.data", d: { stream, data: out } }));
    }
    if (q.entries.length) this.#rr.push(stream);
    else if (!q.overflowed) this.#streams.delete(stream);
  }

  #ping(): void {
    if (this.#ended) return;
    const t = this.#o.now();
    this.call<{ t: number }>("tunnel.ping", { t }).then(
      (r) => {
        if (r && r.t === t) this.#rtt = Math.max(0, this.#o.now() - t);
      },
      () => {},
    );
  }

  #finish(code: number, reason: string): void {
    if (this.#ended) return;
    this.#ended = { code, reason };
    clearInterval(this.#ticker);
    if (this.#pinger) clearInterval(this.#pinger);
    if (this.#flushTimer) clearTimeout(this.#flushTimer);
    for (const r of this.#resets.values()) if (r.timer) clearTimeout(r.timer);
    this.#resets.clear();
    this.#hot.clear();
    this.#p0 = [];
    this.#p1 = [];
    this.#joining = [];
    this.#streams.clear();
    this.#rr = [];
    const pending = [...this.#pending.values()];
    this.#pending.clear();
    for (const w of pending) {
      if (w.timer) clearTimeout(w.timer);
      // (Cut off midway: it may have got there.)
      w.reject(Object.assign(new RemoteError("machine_offline", "The machine is offline."), { cut: true }));
    }
    const fns = this.#closeFns;
    this.#closeFns = [];
    for (const f of fns) f(code, reason);
  }
}

/** Two FrameChannels joined in memory, for tests: ordered, asynchronous, and `bufferedAmount`
 * is what is in flight plus whatever `extra` says (to stand in for a slow reader). */
export function memoryFrames(o: { extra?: [() => number, () => number] } = {}): [FrameChannel, FrameChannel] {
  type End = FrameChannel & { frames: ((t: string) => void)[]; closes: ((c: number, r: string) => void)[]; held: string[]; peer?: End; inflight: number; closer: boolean };
  let ended: { code: number; reason: string } | null = null;
  let gone = false; // the close has reached both ends: later deliveries are dropped
  const make = (extra?: () => number): End => {
    const end: End = {
      frames: [],
      closes: [],
      held: [],
      inflight: 0,
      closer: false,
      sendFrame(text) {
        // The end that closed knows at once; the other, as with a WebSocket, only when the close
        // reaches it: until then what it sends goes nowhere.
        if (ended && (end.closer || gone)) throw new ChannelError("closed", "channel closed", ended.code);
        if (ended) return;
        if (Buffer.byteLength(text) > 8 << 20) throw new ChannelError("too_large", "frame over 8 MiB");
        const n = text.length;
        end.inflight += n;
        setImmediate(() => {
          end.inflight -= n;
          // Sent before the close, delivered before it, as a WebSocket does.
          if (gone) return;
          const p = end.peer!;
          if (p.frames.length) for (const f of p.frames) f(text);
          else p.held.push(text);
        });
      },
      onFrame(fn) {
        end.frames.push(fn);
        const held = end.held;
        end.held = [];
        for (const t of held) fn(t);
      },
      onClose(fn) {
        if (ended) {
          const e = ended;
          queueMicrotask(() => fn(e.code, e.reason));
        } else end.closes.push(fn);
      },
      close(code = 1000, reason = "") {
        if (ended) return;
        ended = { code, reason };
        end.closer = true;
        setImmediate(() => {
          gone = true;
          for (const f of [...end.closes, ...end.peer!.closes]) f(code, reason);
        });
      },
      get bufferedAmount() {
        return end.inflight + (extra?.() ?? 0);
      },
    };
    return end;
  };
  const a = make(o.extra?.[0]);
  const b = make(o.extra?.[1]);
  a.peer = b;
  b.peer = a;
  return [a, b];
}
