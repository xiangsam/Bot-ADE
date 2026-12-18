// Faint text (SGR 2) for nsh's Terminal, which draws it at full strength. CLIs draw their hints,
// placeholders and tips faint ("Try \"fix lint errors\""): drawn bright, they read as typed input.
// This filter follows the stream's colour state and, while faint is on, sets the foreground to the
// colour mixed halfway to the background, as terminals draw faint. It also spells out REP (CSI n b),
// which the Terminal ignores; everything else passes as sent.

/** The 16 ANSI colours the terminal is given (its `palette.ansi`), so faint ones can be mixed.
 * Ghostty's defaults (muted, as a CLI's reds and greens read beside the app's own), with black and
 * bright black lifted to show on the darker `terminal` ground. */
export const ANSI = [
  "#45454a", "#cc6666", "#b5bd68", "#f0c674", "#81a2be", "#b294bb", "#8abeb7", "#c5c8c6",
  "#7c7c82", "#d54e53", "#b9ca4a", "#e7c547", "#7aa6da", "#c397d8", "#70c0b1", "#eaeaea",
];

type Rgb = [number, number, number];
const hex = (h: string): Rgb => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];

/** xterm's 256 colours: the 16, a 6×6×6 cube, then 24 greys. */
function xterm(n: number): Rgb {
  if (n < 16) return hex(ANSI[n]!);
  if (n < 232) {
    const c = n - 16;
    const v = (k: number) => (k ? 55 + k * 40 : 0);
    return [v(Math.floor(c / 36)), v(Math.floor(c / 6) % 6), v(c % 6)];
  }
  const g = 8 + (n - 232) * 10;
  return [g, g, g];
}

/** The SGR parameters that set a foreground, as one string ("31", "38;5;244", "38;2;1;2;3"), or
 * "39" for the default. */
type Fg = string;

export function faintFilter(foreground: string, background: string) {
  const fgDefault = hex(foreground);
  const bg = hex(background);
  let fg: Fg = "39";
  let faint = false;
  // Inverse cells stay full strength: a CLI's own cursor is one (on a faint placeholder too), and
  // dimmed it is lost.
  let inverse = false;
  // An escape sequence cut off at the end of a chunk waits for the rest.
  let carry = "";

  const rgbOf = (f: Fg): Rgb => {
    const p = f.split(";").map(Number);
    if (p[0] === 38 && p[1] === 5) return xterm(p[2] ?? 7);
    if (p[0] === 38 && p[1] === 2) return [p[2] ?? 0, p[3] ?? 0, p[4] ?? 0];
    if (p[0]! >= 30 && p[0]! <= 37) return hex(ANSI[p[0]! - 30]!);
    if (p[0]! >= 90 && p[0]! <= 97) return hex(ANSI[p[0]! - 90 + 8]!);
    return fgDefault;
  };
  const dimmed = () => {
    const c = rgbOf(fg);
    return `38;2;${c.map((v, i) => Math.round((v + bg[i]!) / 2)).join(";")}`;
  };

  /** One SGR sequence's parameters, rewritten. */
  const sgr = (params: string): string => {
    // Colon forms (38:2::r:g:b, 4:3) are left as sent; the colour they set is not followed.
    if (params.includes(":")) return params;
    const p = params === "" ? ["0"] : params.split(";");
    const out: string[] = [];
    const wasDim = faint && !inverse;
    let fgSet = false;
    for (let i = 0; i < p.length; i++) {
      const n = Number(p[i] || "0");
      if (n === 0) {
        faint = false;
        inverse = false;
        fg = "39";
        fgSet = true;
        out.push("0");
      } else if (n === 2) {
        faint = true;
      } else if (n === 7 || n === 27) {
        inverse = n === 7;
        out.push(String(n));
      } else if (n === 22) {
        faint = false;
        out.push("22");
      } else if ((n >= 30 && n <= 37) || (n >= 90 && n <= 97) || n === 39) {
        fg = String(n);
        fgSet = true;
        out.push(String(n));
      } else if (n === 38 || n === 48 || n === 58) {
        const len = p[i + 1] === "5" ? 3 : p[i + 1] === "2" ? 5 : 1;
        const part = p.slice(i, i + len).join(";");
        if (n === 38) {
          fg = part;
          fgSet = true;
        }
        out.push(part);
        i += len - 1;
      } else out.push(String(n));
    }
    const dim = faint && !inverse;
    if (dim) out.push(dimmed());
    // Dimming ended: its own colour back, unless this sequence set one.
    else if (wasDim && !fgSet) out.push(fg);
    return out.join(";");
  };

  // The last character printed, for REP.
  let last = "";
  const note = (text: string) => {
    for (let i = text.length - 1; i >= 0; i--) {
      const c = text.charCodeAt(i);
      if (c < 0x20 || c === 0x7f) continue;
      // A low surrogate: the character is the pair.
      last = c >= 0xdc00 && c <= 0xdfff && i > 0 ? text.slice(i - 1, i + 1) : text[i]!;
      return;
    }
  };

  /** The chunk with faint text dimmed and REP spelled out; what a cut sequence holds back comes
   * with the next. */
  return (chunk: string): string => {
    let s = carry + chunk;
    carry = "";
    // A cut CSI (or a lone ESC) at the end.
    const cut = s.match(/\x1b(\[[0-9;:?<=>]*[ -/]*)?$/);
    if (cut) {
      carry = cut[0];
      s = s.slice(0, cut.index);
    }
    let out = "";
    let at = 0;
    // CSI sequences, OSC strings (passed whole, so their text isn't taken for printed text), and
    // other escapes.
    const seq = /\x1b\[([0-9;:?<=>]*)([ -/]*)([@-~])|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[ -/]*[0-~]/g;
    for (let m = seq.exec(s); m; m = seq.exec(s)) {
      const text = s.slice(at, m.index);
      note(text);
      out += text;
      at = m.index + m[0].length;
      const [whole, params, mid, final] = m;
      if (final === "m" && !mid && /^[0-9;:]*$/.test(params!)) out += `\x1b[${sgr(params!)}m`;
      // REP (CSI n b): the last character again n times. nsh's Terminal ignores it, so a line
      // drawn as "─" and a REP showed one dash where the CLI meant a rule across the screen.
      else if (final === "b" && !mid && /^[0-9]*$/.test(params!)) {
        if (last) out += last.repeat(Math.min(Math.max(Number(params) || 1, 1), 4096));
      } else out += whole;
    }
    const rest = s.slice(at);
    note(rest);
    return out + rest;
  };
}
