// The wheel for a program that asked for the mouse (Claude Code's fullscreen TUI, `"tui":
// "fullscreen"`, scrolls its own transcript in the alternate screen, where a terminal has no
// scrollback). NSH's Terminal doesn't report the mouse, so the pane follows the modes the program
// turns on in its output and sends each wheel notch as the program asked: SGR (`?1006`) or the
// old X10 bytes.

/** Mouse modes a program turned on, followed through its output. */
export class MouseModes {
  /** Any of ?1000 (press), ?1002 (drag), ?1003 (any motion): wheel reports are wanted. */
  private tracking = new Set<number>();
  sgr = false;
  /** The end of the last chunk, in case a sequence was cut in two. */
  private tail = "";

  get on(): boolean {
    return this.tracking.size > 0;
  }

  /** Read a chunk of the program's output. */
  feed(data: string) {
    const text = this.tail + data;
    for (const m of text.matchAll(/\x1b\[\?([\d;]+)([hl])/g)) {
      const set = m[2] === "h";
      for (const n of m[1]!.split(";").map(Number)) {
        if (n === 1000 || n === 1002 || n === 1003) set ? this.tracking.add(n) : this.tracking.delete(n);
        else if (n === 1006) this.sgr = set;
      }
    }
    // A reset (ESC c) turns them all off.
    if (/\x1bc/.test(text)) this.reset();
    const cut = text.lastIndexOf("\x1b");
    this.tail = cut >= 0 && text.length - cut < 16 ? text.slice(cut) : "";
  }

  reset() {
    this.tracking.clear();
    this.sgr = false;
    this.tail = "";
  }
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
    // A change of direction starts over.
    if (this.carry && Math.sign(this.carry) !== Math.sign(dy)) this.carry = 0;
    this.carry += dy;
    const n = Math.trunc(this.carry / POINTS_PER_NOTCH);
    this.carry -= n * POINTS_PER_NOTCH;
    return Math.max(-MAX_NOTCHES, Math.min(MAX_NOTCHES, n));
  }
}

/** The bytes of `notches` wheel notches at cell (col, row), 1-based, as the program asked. */
export function wheelBytes(notches: number, col: number, row: number, sgr: boolean): string {
  if (!notches) return "";
  const button = notches < 0 ? 64 : 65;
  const c = Math.max(1, Math.round(col));
  const r = Math.max(1, Math.round(row));
  // X10 can't say a cell past 223.
  const one = sgr ? `\x1b[<${button};${c};${r}M` : `\x1b[M${String.fromCharCode(32 + button, 32 + Math.min(c, 223), 32 + Math.min(r, 223))}`;
  return one.repeat(Math.abs(notches));
}
