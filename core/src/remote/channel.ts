// Ported from Paseo packages/relay/src/encrypted-channel.ts@19a228f (Apache-2.0, (c) Mohamed Boudra). Modified for Shepherd: legacy box, tweetnacl, JSON hello and msg1 retransmit removed; binary handshake frames; XK.
/**
 * The E2EE channel between the hub (Noise initiator) and a daemon (responder),
 * carried over one relay data socket. Binary WS messages, by first byte:
 *   0x01 msg1 (hub → daemon)  0x02 msg2 (daemon → hub)  0x03 msg3 (hub → daemon)
 *   0x10 protected records, both ways (records.ts)
 * One suite and one pattern; the version lives in the prologue, which also binds
 * the route id. Anything unexpected closes with 4004 "protocol".
 */
import { createHash } from "node:crypto";
import type { WebSocket } from "ws";
import { CipherState, Handshake, NoiseProtocolError, generateKeypair, type Keypair } from "./noise/handshake.ts";
import { encodeFrame, FrameDecoder, KIND_JSON, MAX_FRAME_BYTES, MAX_WS_MESSAGE_BYTES } from "./records.ts";

export { generateKeypair, type Keypair } from "./noise/handshake.ts";
export { MAX_FRAME_BYTES, MAX_WS_MESSAGE_BYTES } from "./records.ts";

export const PROLOGUE_PREFIX = "ade-relay-e2ee/1\x00";
export const CLOSE = { WAKE: 4000, UNAUTHORIZED: 4003, PROTOCOL: 4004, INCOMPATIBLE: 4008, REVOKED: 4009 } as const;
export const HANDSHAKE_TIMEOUT_MS = 10_000;

const MSG1 = 0x01;
const MSG2 = 0x02;
const MSG3 = 0x03;
const EMPTY = new Uint8Array(0);
const enc = new TextEncoder();
const dec = new TextDecoder("utf-8", { fatal: true });

export function b64url(b: Uint8Array): string {
  return Buffer.from(b.buffer, b.byteOffset, b.byteLength).toString("base64url");
}

/** Strict: only the unpadded url alphabet, and only the one canonical spelling of the bytes. */
export function fromB64url(s: string): Uint8Array {
  if (typeof s !== "string" || !/^[A-Za-z0-9_-]*$/.test(s) || s.length % 4 === 1) throw new Error("invalid base64url");
  const b = Buffer.from(s, "base64url");
  if (b.toString("base64url") !== s) throw new Error("invalid base64url");
  return new Uint8Array(b);
}

const sha256 = (...parts: Uint8Array[]) => {
  const h = createHash("sha256");
  for (const p of parts) h.update(p);
  return new Uint8Array(h.digest());
};

/** "sha256:" + hex SHA-256 of the standard base64 of the key, as Paseo prints it. */
export function fingerprint(pub: Uint8Array): string {
  const b64 = Buffer.from(pub.buffer, pub.byteOffset, pub.byteLength).toString("base64");
  return "sha256:" + createHash("sha256").update(b64).digest("hex");
}

/** The relay route id S: b64url(SHA-256("ade-route/1" ‖ secret)), 43 characters. */
export function routeId(routeSecret: Uint8Array): string {
  return b64url(sha256(enc.encode("ade-route/1"), routeSecret));
}

/** The hash the relay admits a client by: b64url(SHA-256(utf8(token))). */
export function tokenHash(token: string): string {
  return b64url(sha256(enc.encode(token)));
}

export const prologue = (route: string) => enc.encode(PROLOGUE_PREFIX + route);

/** What the channel needs from a socket; `wsSocket` adapts a `ws` WebSocket, `memorySockets` pairs two in memory. */
export interface WireSocket {
  send(data: Uint8Array): void;
  close(code?: number, reason?: string): void;
  readonly bufferedAmount: number;
  onMessage(fn: (data: Uint8Array, binary: boolean) => void): void;
  onClose(fn: (code: number, reason: string) => void): void;
}

export function wsSocket(ws: WebSocket): WireSocket {
  return {
    send(data) {
      // After close `ws` hands the error to the callback instead of throwing; the close event follows.
      ws.send(data, { binary: true }, () => {});
    },
    close(code, reason) {
      if (ws.readyState === ws.CLOSING || ws.readyState === ws.CLOSED) return;
      try {
        ws.close(code, reason);
      } catch {
        ws.terminate(); // an invalid code or an over-long reason must still end the socket
      }
    },
    get bufferedAmount() {
      return ws.bufferedAmount;
    },
    onMessage(fn) {
      ws.on("message", (data, binary) => {
        const b = Array.isArray(data) ? Buffer.concat(data) : Buffer.isBuffer(data) ? data : Buffer.from(data);
        fn(new Uint8Array(b.buffer, b.byteOffset, b.byteLength), binary);
      });
    },
    onClose(fn) {
      ws.on("close", (code, reason) => fn(code, reason.toString()));
    },
  };
}

/** Two connected sockets for tests: ordered, asynchronous delivery, a close reaches both ends. */
export function memorySockets(): [WireSocket, WireSocket] {
  type End = WireSocket & { msg: ((d: Uint8Array, b: boolean) => void)[]; cls: ((c: number, r: string) => void)[]; peer?: End; inflight: number };
  let closed = false;
  const make = (): End => {
    const end: End = {
      msg: [],
      cls: [],
      inflight: 0,
      send(data) {
        if (closed) return;
        const copy = data.slice();
        end.inflight += copy.byteLength;
        setImmediate(() => {
          end.inflight -= copy.byteLength;
          if (!closed) for (const f of end.peer!.msg) f(copy, true);
        });
      },
      close(code = 1005, reason = "") {
        if (closed) return;
        closed = true;
        setImmediate(() => {
          for (const f of [...end.cls, ...end.peer!.cls]) f(code, reason);
        });
      },
      get bufferedAmount() {
        return end.inflight;
      },
      onMessage(fn) {
        end.msg.push(fn);
      },
      onClose(fn) {
        end.cls.push(fn);
      },
    };
    return end;
  };
  const a = make();
  const b = make();
  a.peer = b;
  b.peer = a;
  return [a, b];
}

/** One JSON message per frame, in order; what the tunnel runs on. */
export interface FrameChannel {
  sendFrame(text: string): void; // throws ChannelError("too_large") over MAX_FRAME_BYTES
  onFrame(fn: (text: string) => void): void;
  onClose(fn: (code: number, reason: string) => void): void;
  close(code?: number, reason?: string): void;
  readonly bufferedAmount: number;
}
export interface Channel extends FrameChannel { readonly remoteStatic: Uint8Array }

export interface ClientAuth { v: 1; pair?: string; name?: string }

export type ChannelErrorKind = "unauthorized" | "protocol" | "too_large" | "timeout" | "closed";
export class ChannelError extends Error {
  kind: ChannelErrorKind;
  code?: number;
  constructor(kind: ChannelErrorKind, message?: string, code?: number) {
    super(message ?? kind);
    this.name = "ChannelError";
    this.kind = kind;
    if (code !== undefined) this.code = code;
  }
}

/** The transport half: owns the socket once the handshake has split its keys. */
class SecureChannel implements Channel {
  readonly remoteStatic: Uint8Array;
  private readonly sock: WireSocket;
  private readonly tx: CipherState;
  private readonly decoder: FrameDecoder;
  private frameFns: ((text: string) => void)[] = [];
  private closeFns: ((code: number, reason: string) => void)[] = [];
  // Frames that land before anyone listens (the hub's first frame races the daemon's authorize).
  private held: string[] | null = [];
  private ended: { code: number; reason: string } | null = null;

  constructor(sock: WireSocket, tx: CipherState, rx: CipherState, remoteStatic: Uint8Array) {
    this.sock = sock;
    this.tx = tx;
    this.decoder = new FrameDecoder(rx);
    this.remoteStatic = remoteStatic;
  }

  get bufferedAmount(): number {
    return this.sock.bufferedAmount;
  }

  /** The handshake hands over every later socket event. */
  message(data: Uint8Array, binary: boolean): void {
    if (this.ended) return;
    let frames: { data: Uint8Array }[];
    const texts: string[] = [];
    try {
      if (!binary) throw new NoiseProtocolError("text message");
      frames = this.decoder.push(data);
      for (const f of frames) texts.push(dec.decode(f.data));
    } catch {
      this.close(CLOSE.PROTOCOL, "protocol");
      return;
    }
    for (const t of texts) {
      if (this.ended) return;
      if (this.held) this.held.push(t);
      else for (const f of this.frameFns) f(t);
    }
  }

  socketClosed(code: number, reason: string): void {
    this.end(code, reason);
  }

  sendFrame(text: string): void {
    if (this.ended) throw new ChannelError("closed", "channel closed", this.ended.code);
    // UTF-8 never takes fewer bytes than UTF-16 code units, so a long string fails before encoding.
    if (text.length > MAX_FRAME_BYTES) throw new ChannelError("too_large", "frame over 8 MiB");
    const bytes = enc.encode(text);
    if (bytes.byteLength > MAX_FRAME_BYTES) throw new ChannelError("too_large", "frame over 8 MiB");
    let msgs: Uint8Array[];
    try {
      msgs = encodeFrame(this.tx, KIND_JSON, bytes);
    } catch {
      this.close(CLOSE.PROTOCOL, "protocol"); // the record limit: v1 has no Rekey
      throw new ChannelError("closed", "record limit", CLOSE.PROTOCOL);
    }
    for (const m of msgs) this.sock.send(m);
  }

  onFrame(fn: (text: string) => void): void {
    this.frameFns.push(fn);
    const held = this.held;
    if (!held) return;
    this.held = null;
    for (const t of held) fn(t);
  }

  onClose(fn: (code: number, reason: string) => void): void {
    const ended = this.ended;
    if (ended) queueMicrotask(() => fn(ended.code, ended.reason));
    else this.closeFns.push(fn);
  }

  close(code = 1000, reason = ""): void {
    if (this.ended) return;
    this.sock.close(code, reason);
    this.end(code, reason);
  }

  private end(code: number, reason: string): void {
    if (this.ended) return;
    this.ended = { code, reason };
    this.held = null;
    const fns = this.closeFns;
    this.closeFns = [];
    for (const f of fns) f(code, reason);
  }
}

/** Runs the handshake's socket events through one queue until the channel takes over. */
function wire(sock: WireSocket) {
  let onMsg: (data: Uint8Array, binary: boolean) => void = () => {};
  let onEnd: (code: number, reason: string) => void = () => {};
  sock.onMessage((d, b) => onMsg(d, b));
  sock.onClose((c, r) => onEnd(c, r));
  return {
    set(m: typeof onMsg, e: typeof onEnd) {
      onMsg = m;
      onEnd = e;
    },
  };
}

const typed = (type: number, body: Uint8Array) => {
  const out = new Uint8Array(1 + body.byteLength);
  out[0] = type;
  out.set(body, 1);
  return out;
};

function closedError(code: number, reason: string): ChannelError {
  if (code === CLOSE.UNAUTHORIZED) return new ChannelError("unauthorized", reason || "unauthorized", code);
  // The other side's own handshake timer, not a key it couldn't read.
  if (code === CLOSE.PROTOCOL && reason === "timeout") return new ChannelError("timeout", "handshake timed out", code);
  if (code === CLOSE.PROTOCOL) return new ChannelError("protocol", reason || "protocol", code);
  return new ChannelError("closed", `closed during handshake: ${code} ${reason}`.trim(), code);
}

/** Hub side: msg1 → msg2 (checks the pinned daemon key) → msg3. Resolves once msg3 is sent;
 * acceptance shows as the first frame back (tunnel.hello's reply) or a 4003 close. */
export function initiate(sock: WireSocket, o: { route: string; local: Keypair; remoteStatic: Uint8Array; auth: ClientAuth; timeoutMs?: number }): Promise<Channel> {
  return new Promise((resolve, reject) => {
    const io = wire(sock);
    let done = false;
    const fail = (err: ChannelError, close?: [number, string]) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      io.set(() => {}, () => {});
      if (close) sock.close(close[0], close[1]);
      reject(err);
    };
    const timer = setTimeout(() => fail(new ChannelError("timeout", "handshake timed out", CLOSE.PROTOCOL), [CLOSE.PROTOCOL, "timeout"]), o.timeoutMs ?? HANDSHAKE_TIMEOUT_MS);
    const protocol = (why: string) => fail(new ChannelError("protocol", why, CLOSE.PROTOCOL), [CLOSE.PROTOCOL, "protocol"]);
    let hs: Handshake;
    let msg3: Uint8Array;
    try {
      msg3 = enc.encode(JSON.stringify(cleanAuth(o.auth)));
      hs = new Handshake("XK", true, { prologue: prologue(o.route), s: o.local, rs: o.remoteStatic });
    } catch (e) {
      clearTimeout(timer);
      reject(new ChannelError("protocol", (e as Error).message));
      return;
    }
    io.set(
      (data, binary) => {
        if (done) return;
        let tx: CipherState, rx: CipherState;
        try {
          if (!binary || data[0] !== MSG2) throw new NoiseProtocolError("expected msg2");
          const hello = parseJson(hs.readMessage(data.subarray(1)));
          if (!hello || hello.v !== 1) throw new NoiseProtocolError("bad msg2 payload");
          sock.send(typed(MSG3, hs.writeMessage(msg3)));
          [tx, rx] = hs.split();
        } catch (e) {
          protocol((e as Error).message);
          return;
        }
        const ch = new SecureChannel(sock, tx, rx, o.remoteStatic.slice());
        done = true;
        clearTimeout(timer);
        io.set((d, b) => ch.message(d, b), (c, r) => ch.socketClosed(c, r));
        resolve(ch);
      },
      (code, reason) => fail(closedError(code, reason)),
    );
    sock.send(typed(MSG1, hs.writeMessage(EMPTY)));
  });
}

/** Daemon side: `authorize` returns the device id, or null to close with 4003. */
export function respond(sock: WireSocket, o: { route: string; local: Keypair; timeoutMs?: number; authorize(remoteStatic: Uint8Array, auth: ClientAuth): Promise<string | null> }): Promise<{ channel: Channel; device: string }> {
  return new Promise((resolve, reject) => {
    const io = wire(sock);
    let done = false;
    const fail = (err: ChannelError, close?: [number, string]) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      io.set(() => {}, () => {});
      if (close) sock.close(close[0], close[1]);
      reject(err);
    };
    const timer = setTimeout(() => fail(new ChannelError("timeout", "handshake timed out", CLOSE.PROTOCOL), [CLOSE.PROTOCOL, "timeout"]), o.timeoutMs ?? HANDSHAKE_TIMEOUT_MS);
    const protocol = (why: string) => fail(new ChannelError("protocol", why, CLOSE.PROTOCOL), [CLOSE.PROTOCOL, "protocol"]);
    const onClose = (code: number, reason: string) => fail(closedError(code, reason));
    let hs: Handshake;
    try {
      hs = new Handshake("XK", false, { prologue: prologue(o.route), s: o.local });
    } catch (e) {
      clearTimeout(timer);
      reject(new ChannelError("protocol", (e as Error).message));
      return;
    }
    const third = (data: Uint8Array, binary: boolean) => {
      if (done) return;
      let tx: CipherState, rx: CipherState, auth: ClientAuth, rs: Uint8Array;
      try {
        if (!binary || data[0] !== MSG3) throw new NoiseProtocolError("expected msg3");
        auth = readAuth(hs.readMessage(data.subarray(1)));
        rs = hs.rs!.slice();
        [tx, rx] = hs.split();
      } catch (e) {
        protocol((e as Error).message);
        return;
      }
      // The hub's first frame may arrive while authorize runs: the channel holds it.
      const ch = new SecureChannel(sock, tx, rx, rs);
      io.set((d, b) => ch.message(d, b), (c, r) => {
        ch.socketClosed(c, r);
        onClose(c, r);
      });
      o.authorize(rs, auth).then(
        (device) => {
          if (done) return;
          if (!device) {
            ch.close(CLOSE.UNAUTHORIZED, "unauthorized");
            fail(new ChannelError("unauthorized", "unauthorized", CLOSE.UNAUTHORIZED));
            return;
          }
          done = true;
          clearTimeout(timer);
          io.set((d, b) => ch.message(d, b), (c, r) => ch.socketClosed(c, r));
          resolve({ channel: ch, device });
        },
        (e) => {
          if (done) return;
          ch.close(1011, "internal error");
          fail(new ChannelError("closed", `authorize failed: ${(e as Error)?.message ?? e}`, 1011));
        },
      );
    };
    io.set((data, binary) => {
      if (done) return;
      try {
        if (!binary || data[0] !== MSG1) throw new NoiseProtocolError("expected msg1");
        if (hs.readMessage(data.subarray(1)).byteLength !== 0) throw new NoiseProtocolError("msg1 payload must be empty");
        io.set(third, onClose);
        sock.send(typed(MSG2, hs.writeMessage(enc.encode('{"v":1}'))));
      } catch (e) {
        protocol((e as Error).message);
      }
    }, onClose);
  });
}

function parseJson(b: Uint8Array): any {
  try {
    return JSON.parse(dec.decode(b));
  } catch {
    return undefined;
  }
}

// Bounds on what msg3 may claim; the daemon cleans the name further before it stores it.
const MAX_PAIR_CHARS = 128;
const MAX_NAME_CHARS = 256;

function cleanAuth(a: ClientAuth): ClientAuth {
  const out: ClientAuth = { v: 1 };
  if (a.pair !== undefined) out.pair = a.pair;
  if (a.name !== undefined) out.name = a.name;
  return out;
}

function readAuth(b: Uint8Array): ClientAuth {
  const a = parseJson(b);
  if (!a || typeof a !== "object" || Array.isArray(a) || a.v !== 1) throw new NoiseProtocolError("bad msg3 payload");
  const out: ClientAuth = { v: 1 };
  if (a.pair !== undefined) {
    if (typeof a.pair !== "string" || a.pair.length > MAX_PAIR_CHARS) throw new NoiseProtocolError("bad pairing token");
    out.pair = a.pair;
  }
  if (a.name !== undefined) {
    if (typeof a.name !== "string" || a.name.length > MAX_NAME_CHARS) throw new NoiseProtocolError("bad name");
    out.name = a.name;
  }
  return out;
}
