// The phone's half of the E2EE channel: the Noise XK initiator, as core/src/remote/channel.ts's
// `initiate` (the Mac's hub uses the same one to reach a Linux daemon). Binary WS messages:
//   0x01 msg1 (phone → Mac)  0x02 msg2 (Mac → phone)  0x03 msg3 (phone → Mac)
//   0x10 protected records, both ways (records.ts)
// No NSH or Node imports: the socket comes in as a WireSocket.
import { fromUtf8, utf8 } from "./bytes.ts";
import { CipherState, Handshake, NoiseProtocolError, type Keypair } from "./noise/handshake.ts";
import { encodeFrame, FrameDecoder, KIND_JSON, MAX_FRAME_BYTES } from "./records.ts";

export const PROLOGUE_PREFIX = "ade-relay-e2ee/1\x00";
export const CLOSE = { WAKE: 4000, UNAUTHORIZED: 4003, PROTOCOL: 4004, INCOMPATIBLE: 4008, REVOKED: 4009 } as const;
export const HANDSHAKE_TIMEOUT_MS = 10_000;

const MSG1 = 0x01;
const MSG2 = 0x02;
const MSG3 = 0x03;
const EMPTY = new Uint8Array(0);

export const prologue = (route: string) => utf8(PROLOGUE_PREFIX + route);

/** What the channel needs from a socket. The phone adapts NSH's WebSocket (platform/socket.ts),
 * the interop test node's `ws`. */
export interface WireSocket {
  send(data: Uint8Array): void;
  close(code?: number, reason?: string): void;
  readonly bufferedAmount: number;
  onMessage(fn: (data: Uint8Array, binary: boolean) => void): void;
  onClose(fn: (code: number, reason: string) => void): void;
}

/** One JSON message per frame, in order. */
export interface FrameChannel {
  sendFrame(text: string): void;
  onFrame(fn: (text: string) => void): void;
  onClose(fn: (code: number, reason: string) => void): void;
  close(code?: number, reason?: string): void;
  readonly bufferedAmount: number;
}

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

class SecureChannel implements FrameChannel {
  private readonly sock: WireSocket;
  private readonly tx: CipherState;
  private readonly decoder: FrameDecoder;
  private frameFns: ((text: string) => void)[] = [];
  private closeFns: ((code: number, reason: string) => void)[] = [];
  private held: string[] | null = [];
  private ended: { code: number; reason: string } | null = null;

  constructor(sock: WireSocket, tx: CipherState, rx: CipherState) {
    this.sock = sock;
    this.tx = tx;
    this.decoder = new FrameDecoder(rx);
  }

  get bufferedAmount(): number {
    return this.sock.bufferedAmount;
  }

  message(data: Uint8Array, binary: boolean): void {
    if (this.ended) return;
    const texts: string[] = [];
    try {
      if (!binary) throw new NoiseProtocolError("text message");
      for (const f of this.decoder.push(data)) texts.push(fromUtf8(f.data));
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
    if (text.length > MAX_FRAME_BYTES) throw new ChannelError("too_large", "frame over 8 MiB");
    const bytes = utf8(text);
    if (bytes.byteLength > MAX_FRAME_BYTES) throw new ChannelError("too_large", "frame over 8 MiB");
    let msgs: Uint8Array[];
    try {
      msgs = encodeFrame(this.tx, KIND_JSON, bytes);
    } catch {
      this.close(CLOSE.PROTOCOL, "protocol");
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

const typed = (type: number, body: Uint8Array) => {
  const out = new Uint8Array(1 + body.byteLength);
  out[0] = type;
  out.set(body, 1);
  return out;
};

function closedError(code: number, reason: string): ChannelError {
  if (code === CLOSE.UNAUTHORIZED) return new ChannelError("unauthorized", reason || "unauthorized", code);
  if (code === CLOSE.PROTOCOL && reason === "timeout") return new ChannelError("timeout", "handshake timed out", code);
  if (code === CLOSE.PROTOCOL) return new ChannelError("protocol", reason || "protocol", code);
  return new ChannelError("closed", `closed during handshake: ${code} ${reason}`.trim(), code);
}

/** msg1 → msg2 (checks the pinned Mac key) → msg3. Resolves once msg3 is sent; acceptance shows
 * as the first frame back (tunnel.hello's reply) or a 4003 close. */
export function initiate(sock: WireSocket, o: { route: string; local: Keypair; remoteStatic: Uint8Array; auth: ClientAuth; timeoutMs?: number }): Promise<FrameChannel> {
  return new Promise((resolve, reject) => {
    let onMsg: (d: Uint8Array, b: boolean) => void = () => {};
    let onEnd: (c: number, r: string) => void = () => {};
    sock.onMessage((d, b) => onMsg(d, b));
    sock.onClose((c, r) => onEnd(c, r));
    let done = false;
    const fail = (err: ChannelError, close?: [number, string]) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      onMsg = () => {};
      onEnd = () => {};
      if (close) sock.close(close[0], close[1]);
      reject(err);
    };
    const timer = setTimeout(() => fail(new ChannelError("timeout", "handshake timed out", CLOSE.PROTOCOL), [CLOSE.PROTOCOL, "timeout"]), o.timeoutMs ?? HANDSHAKE_TIMEOUT_MS);
    let hs: Handshake;
    let msg3: Uint8Array;
    try {
      const auth: ClientAuth = { v: 1 };
      if (o.auth.pair !== undefined) auth.pair = o.auth.pair;
      if (o.auth.name !== undefined) auth.name = o.auth.name;
      msg3 = utf8(JSON.stringify(auth));
      hs = new Handshake("XK", true, { prologue: prologue(o.route), s: o.local, rs: o.remoteStatic });
    } catch (e) {
      clearTimeout(timer);
      reject(new ChannelError("protocol", (e as Error).message));
      return;
    }
    onEnd = (code, reason) => fail(closedError(code, reason));
    onMsg = (data, binary) => {
      if (done) return;
      let tx: CipherState, rx: CipherState;
      try {
        if (!binary || data[0] !== MSG2) throw new NoiseProtocolError("expected msg2");
        let hello: any;
        try {
          hello = JSON.parse(fromUtf8(hs.readMessage(data.subarray(1))));
        } catch (e) {
          if (e instanceof NoiseProtocolError) throw e;
          hello = undefined;
        }
        if (!hello || hello.v !== 1) throw new NoiseProtocolError("bad msg2 payload");
        sock.send(typed(MSG3, hs.writeMessage(msg3)));
        [tx, rx] = hs.split();
      } catch (e) {
        fail(new ChannelError("protocol", (e as Error).message, CLOSE.PROTOCOL), [CLOSE.PROTOCOL, "protocol"]);
        return;
      }
      const ch = new SecureChannel(sock, tx, rx);
      done = true;
      clearTimeout(timer);
      onMsg = (d, b) => ch.message(d, b);
      onEnd = (c, r) => ch.socketClosed(c, r);
      resolve(ch);
    };
    sock.send(typed(MSG1, hs.writeMessage(EMPTY)));
  });
}
