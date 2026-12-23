// Client for herdr-core (`hc`) over `hc connect` (stdin/stdout), framed mode.
//
// Frame: [channel u32 LE][kind u8][len u32 LE][payload]. Channel 0 carries
// JSON-RPC both ways; other channels are attach / event streams.
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { EventEmitter } from "node:events";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

/** How long, and how much, frames for a channel not yet registered are held. */
const EARLY_HOLD_MS = 10_000;
const EARLY_HOLD_BYTES = 8 << 20;

export const Kind = {
  DATA: 0,
  CREDIT: 1,
  CLOSE: 2,
  RESIZE: 3,
  FOCUS: 4,
  FACTS: 5,
  AUTOMATIC_INPUT: 6,
  SIZE_CONTROL: 7,
} as const;

export interface HcStatus {
  app?: string;
  state: string;
  kind?: string | null;
  msg?: string;
  title?: string;
  progress?: number | null;
}

export interface HcTerminal {
  address: string;
  name?: string | null;
  argv?: string[];
  cwd: string;
  state: "live" | "finished" | string;
  status?: HcStatus | null;
  status_ms?: number | null;
  turn?: number;
  title?: string;
  labels?: Record<string, string>;
  created_ms?: number;
  finished_ms?: number | null;
  exit_code?: number | null;
  reason?: string | null;
  cols?: number;
  rows?: number;
  agent?: string;
}

export interface HcEvent {
  seq: number;
  type: string;
  terminal: string;
  data: any;
}

/** The longest an hc call waits for its answer (terminal.run starts a process; the rest are quick). */
const HC_TIMEOUT_MS = 30_000;

export class HcError extends Error {
  kind?: string;
  hint?: string;
  constructor(message: string, kind?: string, hint?: string) {
    super(message);
    this.kind = kind;
    this.hint = hint;
  }
}

/** The herdr-core Shepherd needs: `terminal.run` with a size and automatic input (0.1.18), a draft
 * holding messages (0.1.20), terminals that don't take the environment of what started the core
 * (0.1.23). An older one is refused with HC_TOO_OLD; a newer one is used. */
export const HC_MIN = "0.1.23";
/** The one Shepherd installs, on a Mac (hc.install) and on Linux (install-linux.sh): tested here. */
export const HC_PIN = "0.1.23";

/** "0.1.23" (or "hc 0.1.23") as numbers; undefined for anything else. */
export function hcVersionParts(v: string | undefined): number[] | undefined {
  const m = /(\d+)\.(\d+)\.(\d+)/.exec(String(v ?? ""));
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : undefined;
}
/** Whether `v` is older than `min` (an unreadable version counts as older). */
export function hcOlder(v: string | undefined, min = HC_MIN): boolean {
  const a = hcVersionParts(v);
  const b = hcVersionParts(min)!;
  if (!a) return true;
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i]! < b[i]!;
  return false;
}
/** What the app offers for a herdr-core that is missing or too old: install or update it. */
export const HC_MISSING = "hc_missing";
export const HC_TOO_OLD = "hc_too_old";

export function resolveHcBinary(): string {
  const candidates = [
    process.env.ADE_HC,
    join(homedir(), ".local", "bin", "hc"),
    // herdr-core's installer names it so, with `hc` beside it only when no other hc exists.
    join(homedir(), ".local", "bin", "herdr-core"),
    "/opt/homebrew/bin/hc",
    "/usr/local/bin/hc",
  ].filter(Boolean) as string[];
  for (const c of candidates) if (existsSync(c)) return c;
  return "hc";
}

export function encodeFrame(channel: number, kind: number, payload: Uint8Array = new Uint8Array()): Buffer {
  const head = Buffer.alloc(9);
  head.writeUInt32LE(channel, 0);
  head.writeUInt8(kind, 4);
  head.writeUInt32LE(payload.length, 5);
  return Buffer.concat([head, Buffer.from(payload)]);
}

/** Incremental frame decoder. */
export class FrameDecoder {
  private buf: Buffer = Buffer.alloc(0);
  push(chunk: Buffer): Array<{ channel: number; kind: number; payload: Buffer }> {
    this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : chunk;
    const out: Array<{ channel: number; kind: number; payload: Buffer }> = [];
    while (this.buf.length >= 9) {
      const len = this.buf.readUInt32LE(5);
      if (this.buf.length < 9 + len) break;
      out.push({
        channel: this.buf.readUInt32LE(0),
        kind: this.buf.readUInt8(4),
        payload: this.buf.subarray(9, 9 + len),
      });
      this.buf = this.buf.subarray(9 + len);
    }
    return out;
  }
}

type Pending = { resolve: (v: any) => void; reject: (e: Error) => void; method: string };

export interface StreamHandler {
  onData(bytes: Buffer): void;
  onClose?(reason: any): void;
  onResize?(cols: number, rows: number): void;
  onSizeControl?(cols: number, rows: number, leads: boolean): void;
}

/**
 * One connection to the local core. Emits "exit" when the connection ends.
 */
export class HcClient extends EventEmitter {
  private proc!: ChildProcessWithoutNullStreams;
  private nextId = 1;
  private pending = new Map<number, Pending>();
  private streams = new Map<number, StreamHandler>();
  // Frames for a channel nobody has registered yet. herdr-core opens a stream (an attach's history
  // and screen) right after its reply, often in the same read: they come before the caller, which
  // registers once the reply's promise resolves, can. Held here for a moment, they are handed over
  // when it registers; before this they were dropped, and an attached terminal had no history.
  private early = new Map<number, { at: number; bytes: number; frames: [number, Buffer][] }>();
  private decoder = new FrameDecoder();
  private framed = false;
  private plainBuf = "";
  features: string[] = [];
  version = "";
  closed = false;

  private bin: string;
  constructor(bin = resolveHcBinary()) {
    super();
    this.bin = bin;
  }

  async connect(): Promise<void> {
    this.proc = spawn(this.bin, ["connect"], { stdio: ["pipe", "pipe", "pipe"] });
    this.proc.on("exit", (code) => this.shutdown(new HcError(`hc connect exited (${code})`, "disconnected")));
    this.proc.on("error", (e) => this.shutdown(e));
    // A write to an hc that just went away: its exit says so.
    this.proc.stdin.on("error", () => {});
    this.proc.stderr.on("data", (d) => this.emit("log", String(d)));
    this.proc.stdout.on("data", (chunk: Buffer) => this.onBytes(chunk));
    let hello: any;
    try {
      hello = await this.call("hello", {
        framed: true,
        generation: 1,
        features: ["size_control", "automatic_input"],
      });
    } catch (e: any) {
      if (e?.code === "ENOENT") throw new HcError("herdr-core isn't installed.", HC_MISSING, "Install herdr-core to run agents.");
      // One that never said hello isn't left running.
      this.close();
      throw e;
    }
    this.features = hello.features ?? [];
    this.version = hello.version;
    if (hcOlder(this.version)) {
      this.close();
      throw new HcError(`herdr-core ${hcVersionParts(this.version)?.join(".") ?? this.version ?? "?"} is too old: Shepherd needs ${HC_MIN} or newer.`, HC_TOO_OLD, `Update herdr-core to ${HC_MIN}.`);
    }
  }

  private onBytes(chunk: Buffer) {
    if (!this.framed) {
      // Plain mode until the hello reply: one JSON line.
      this.plainBuf += chunk.toString("utf8");
      const nl = this.plainBuf.indexOf("\n");
      if (nl < 0) return;
      const line = this.plainBuf.slice(0, nl);
      const rest = Buffer.from(this.plainBuf.slice(nl + 1), "utf8");
      this.plainBuf = "";
      this.framed = true;
      this.onRpc(JSON.parse(line));
      if (rest.length) this.onBytes(rest);
      return;
    }
    for (const f of this.decoder.push(chunk)) this.onFrame(f.channel, f.kind, f.payload);
  }

  private onFrame(channel: number, kind: number, payload: Buffer) {
    if (channel === 0) {
      if (kind === Kind.DATA) this.onRpc(JSON.parse(payload.toString("utf8")));
      return;
    }
    const s = this.streams.get(channel);
    if (!s) return this.holdEarly(channel, kind, payload);
    switch (kind) {
      case Kind.DATA:
        s.onData(payload);
        // Credit what we consumed so the core keeps streaming.
        this.write(encodeFrame(channel, Kind.CREDIT, u32(payload.length)));
        break;
      case Kind.CLOSE: {
        this.streams.delete(channel);
        let reason: any = null;
        try {
          reason = payload.length ? JSON.parse(payload.toString("utf8")) : null;
        } catch {}
        s.onClose?.(reason);
        break;
      }
      case Kind.RESIZE:
        s.onResize?.(payload.readUInt16LE(0), payload.readUInt16LE(2));
        break;
      case Kind.SIZE_CONTROL:
        s.onSizeControl?.(payload.readUInt16LE(0), payload.readUInt16LE(2), (payload.readUInt8(4) & 1) === 1);
        break;
    }
  }

  private onRpc(msg: any) {
    if (msg.id != null && this.pending.has(msg.id)) {
      const p = this.pending.get(msg.id)!;
      this.pending.delete(msg.id);
      if (msg.error) {
        p.reject(new HcError(`${p.method}: ${msg.error.message}`, msg.error.data?.kind, msg.error.data?.hint));
      } else p.resolve(msg.result);
      return;
    }
    if (msg.method) this.emit("notification", msg);
  }

  private write(buf: Buffer | string) {
    if (this.closed) return;
    this.proc.stdin.write(buf);
  }

  call<T = any>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    if (this.closed) return Promise.reject(new HcError("hc connection closed", "disconnected"));
    const id = this.nextId++;
    const msg = JSON.stringify({ jsonrpc: "2.0", id, method, params });
    return new Promise<T>((resolve, reject) => {
      // An hc that stops answering: the call fails rather than wait (and pile up) for ever.
      const timer = setTimeout(() => {
        if (!this.pending.delete(id)) return;
        reject(new HcError(`${method}: no answer from herdr-core in ${HC_TIMEOUT_MS / 1000} s`, "timeout"));
      }, HC_TIMEOUT_MS);
      timer.unref?.();
      const done = <A extends unknown[]>(f: (...a: A) => void) => (...a: A) => {
        clearTimeout(timer);
        f(...a);
      };
      this.pending.set(id, { resolve: done(resolve), reject: done(reject), method });
      if (this.framed) this.write(encodeFrame(0, Kind.DATA, Buffer.from(msg, "utf8")));
      else this.write(msg + "\n");
    });
  }

  registerStream(channel: number, handler: StreamHandler) {
    this.streams.set(channel, handler);
    const held = this.early.get(channel);
    this.early.delete(channel);
    for (const [kind, payload] of held?.frames ?? []) this.onFrame(channel, kind, payload);
  }

  private holdEarly(channel: number, kind: number, payload: Buffer) {
    const now = Date.now();
    // A channel never claimed (its caller failed or went away) is let go after a while.
    for (const [ch, h] of this.early) if (now - h.at > EARLY_HOLD_MS) this.early.delete(ch);
    const h = this.early.get(channel) ?? { at: now, bytes: 0, frames: [] };
    if (h.bytes + payload.length > EARLY_HOLD_BYTES) return;
    h.bytes += payload.length;
    h.frames.push([kind, Buffer.from(payload)]);
    this.early.set(channel, h);
  }

  sendData(channel: number, data: Buffer | string, kind: number = Kind.DATA) {
    this.write(encodeFrame(channel, kind, typeof data === "string" ? Buffer.from(data, "utf8") : data));
  }

  resize(channel: number, cols: number, rows: number) {
    const p = Buffer.alloc(4);
    p.writeUInt16LE(cols, 0);
    p.writeUInt16LE(rows, 2);
    this.write(encodeFrame(channel, Kind.RESIZE, p));
  }

  focus(channel: number, focused: boolean) {
    this.write(encodeFrame(channel, Kind.FOCUS, Buffer.from([focused ? 1 : 0])));
  }

  closeStream(channel: number) {
    if (!this.streams.has(channel)) return;
    this.streams.delete(channel);
    this.write(encodeFrame(channel, Kind.CLOSE));
  }

  /** Subscribe to terminal events; returns the snapshot. Events arrive via onEvent. */
  async subscribe(
    params: Record<string, unknown>,
    onEvent: (msg: any) => void,
  ): Promise<{ seq: number; terminals: HcTerminal[]; channel: number | null }> {
    const res = await this.call("events.subscribe", params);
    if (res.channel != null) {
      let buf = "";
      this.registerStream(res.channel, {
        onData: (bytes) => {
          buf += bytes.toString("utf8");
          let nl: number;
          while ((nl = buf.indexOf("\n")) >= 0) {
            const line = buf.slice(0, nl).trim();
            buf = buf.slice(nl + 1);
            if (line) {
              try {
                onEvent(JSON.parse(line));
              } catch {}
            }
          }
        },
        onClose: () => this.emit("subscription-closed"),
      });
    }
    return res;
  }

  private shutdown(err: Error) {
    if (this.closed) return;
    this.closed = true;
    for (const p of this.pending.values()) p.reject(err);
    this.pending.clear();
    for (const s of this.streams.values()) s.onClose?.({ reason: "disconnected" });
    this.streams.clear();
    this.emit("exit", err);
  }

  close() {
    try {
      this.proc.stdin.end();
      this.proc.kill();
    } catch {}
    this.shutdown(new HcError("closed", "disconnected"));
  }
}

function u32(n: number): Buffer {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(n, 0);
  return b;
}
