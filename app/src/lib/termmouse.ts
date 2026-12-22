// The mouse for a program that asked for it, as a terminal gives it: NSH's Terminal reports no
// mouse, so the pane follows the modes the program turns on in its output (Claude Code's
// fullscreen TUI, `"tui": "fullscreen"`: ?1003 and SGR ?1006) and sends presses, releases, drags,
// moves and the wheel in the encoding it asked for. And OSC 52, the program asking the terminal to
// copy (Claude Code's copy on select): NSH's Terminal doesn't do that either.

export type MouseLevel = 0 | 1000 | 1002 | 1003;

/** Mouse modes a program turned on, followed through its output. */
export class MouseModes {
  /** ?1000 press and release, ?1002 also drags, ?1003 also any motion; 0: none. */
  private on_ = new Set<number>();
  sgr = false;
  private tail = "";

  get level(): MouseLevel {
    return this.on_.has(1003) ? 1003 : this.on_.has(1002) ? 1002 : this.on_.has(1000) ? 1000 : 0;
  }
  get on(): boolean {
    return this.level !== 0;
  }

  /** Read a chunk of the program's output. */
  feed(data: string) {
    const text = this.tail + data;
    for (const m of text.matchAll(/\x1b\[\?([\d;]+)([hl])|\x1bc/g)) {
      if (m[0] === "\x1bc") {
        this.on_.clear();
        this.sgr = false;
        continue;
      }
      const set = m[2] === "h";
      for (const n of m[1]!.split(";").map(Number)) {
        if (n === 1000 || n === 1002 || n === 1003) set ? this.on_.add(n) : this.on_.delete(n);
        else if (n === 1006) this.sgr = set;
      }
    }
    // A sequence cut in two at the chunk's end.
    const cut = text.lastIndexOf("\x1b");
    this.tail = cut >= 0 && text.length - cut < 16 ? text.slice(cut) : "";
  }

  reset() {
    this.on_.clear();
    this.sgr = false;
    this.tail = "";
  }
}

export type Button = "left" | "middle" | "right";
export interface Mods {
  shift?: boolean;
  alt?: boolean;
  control?: boolean;
}

const BUTTON: Record<Button, number> = { left: 0, middle: 1, right: 2 };

function code(base: number, m: Mods): number {
  return base + (m.shift ? 4 : 0) + (m.alt ? 8 : 0) + (m.control ? 16 : 0);
}

function encode(cb: number, col: number, row: number, sgr: boolean, release: boolean): string {
  const c = Math.max(1, Math.round(col));
  const r = Math.max(1, Math.round(row));
  if (sgr) return `\x1b[<${cb};${c};${r}${release ? "m" : "M"}`;
  // X10 says a release as button 3 and can't say a cell past 223.
  const b = release ? 3 + (cb & ~3 & ~64) : cb;
  return `\x1b[M${String.fromCharCode(32 + b, 32 + Math.min(c, 223), 32 + Math.min(r, 223))}`;
}

/** A button pressed or released at cell (col, row), 1-based. */
export function buttonBytes(button: Button, release: boolean, col: number, row: number, m: Mods, sgr: boolean): string {
  return encode(code(BUTTON[button], m), col, row, sgr, release);
}

/** The pointer moved to a cell: with `button` held (a drag, ?1002 and up) or none (?1003 only). */
export function motionBytes(button: Button | null, col: number, row: number, m: Mods, sgr: boolean): string {
  return encode(code(32 + (button ? BUTTON[button] : 3), m), col, row, sgr, false);
}

/** `notches` wheel notches (negative: up) at a cell. */
export function wheelBytes(notches: number, col: number, row: number, sgr: boolean, m: Mods = {}): string {
  if (!notches) return "";
  return encode(code(notches < 0 ? 64 : 65, m), col, row, sgr, false).repeat(Math.abs(notches));
}

/** Points of a touchpad's scroll that make one wheel notch. */
const POINTS_PER_NOTCH = 24;
/** At most this many notches from one event, so a fling doesn't flood the program. */
const MAX_NOTCHES = 8;

/** Turns wheel events into notches, keeping a touchpad's leftover points for the next one. */
export class WheelNotches {
  private carry = 0;
  /** Signed notches for this event (positive: down, toward the end). */
  take(dy: number, mode: "points" | "lines"): number {
    if (mode === "lines") {
      this.carry = 0;
      const n = Math.round(dy) || Math.sign(dy);
      return Math.max(-MAX_NOTCHES, Math.min(MAX_NOTCHES, n));
    }
    if (this.carry && Math.sign(this.carry) !== Math.sign(dy)) this.carry = 0;
    this.carry += dy;
    const n = Math.trunc(this.carry / POINTS_PER_NOTCH);
    this.carry -= n * POINTS_PER_NOTCH;
    return Math.max(-MAX_NOTCHES, Math.min(MAX_NOTCHES, n));
  }
}

/** OSC 52 copies in a program's output (`ESC ] 52 ; c ; <base64> BEL|ST`), sequences cut across
 * chunks included. A query (`?`) or a clear asks nothing of the clipboard here. */
export class Osc52 {
  private tail = "";
  /** The texts this chunk asked to copy. */
  feed(data: string): string[] {
    const text = this.tail + data;
    const out: string[] = [];
    let end = 0;
    for (const m of text.matchAll(/\x1b\]52;[a-z]*;([A-Za-z0-9+/=]*)(?:\x07|\x1b\\)/g)) {
      end = m.index! + m[0].length;
      if (m[1]) {
        const s = decodeBase64Utf8(m[1]);
        if (s !== undefined) out.push(s);
      }
    }
    // An unfinished one waits for the next chunk (bounded: a copy is at most a few MB).
    const open = text.lastIndexOf("\x1b]52;");
    this.tail = open >= end && text.length - open < 8 << 20 ? text.slice(open) : "";
    return out;
  }
  reset() {
    this.tail = "";
  }
}

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/** Base64 to text, as UTF-8; undefined when it isn't. */
export function decodeBase64Utf8(b64: string): string | undefined {
  const clean = b64.replace(/=+$/, "");
  const bytes: number[] = [];
  let acc = 0;
  let bits = 0;
  for (const ch of clean) {
    const v = B64.indexOf(ch);
    if (v < 0) return undefined;
    acc = (acc << 6) | v;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((acc >> bits) & 0xff);
    }
  }
  let s = "";
  for (let i = 0; i < bytes.length; ) {
    const b = bytes[i]!;
    const n = b < 0x80 ? 0 : b >> 5 === 6 ? 1 : b >> 4 === 14 ? 2 : b >> 3 === 30 ? 3 : -1;
    if (n < 0 || i + n >= bytes.length + (n ? 0 : 1)) return undefined;
    let cp = n === 0 ? b : b & (0x3f >> n);
    for (let k = 1; k <= n; k++) {
      const c = bytes[i + k];
      if (c === undefined || c >> 6 !== 2) return undefined;
      cp = (cp << 6) | (c & 0x3f);
    }
    s += String.fromCodePoint(cp);
    i += n + 1;
  }
  return s;
}
