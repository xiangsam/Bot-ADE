// Faint text (SGR 2) for nsh's Terminal, which draws it at full strength. CLIs draw their hints,
// placeholders and tips faint ("Try \"fix lint errors\""): drawn bright, they read as typed input.
// This filter follows the stream's colour state and, while faint is on, sets the foreground to the
// colour mixed halfway to the background, as terminals draw faint; everything else passes as sent.

/** The 16 ANSI colours the terminal is given (its `palette.ansi`), so faint ones can be mixed. */
export const ANSI = [
  "#3a3a3c", "#ff6b62", "#5fd07a", "#f0c454", "#5aa0ff", "#d68cf0", "#5ccfe6", "#d8d8dc",
  "#8e8e93", "#ff8a80", "#7ee39a", "#ffd76e", "#82b8ff", "#e4a8f7", "#84e0f0", "#ffffff",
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

  /** The chunk with faint text dimmed; what a cut sequence holds back comes with the next. */
  return (chunk: string): string => {
    let s = carry + chunk;
    carry = "";
    // A cut CSI (or a lone ESC) at the end.
    const cut = s.match(/\x1b(\[[0-9;:?<=>]*)?$/);
    if (cut) {
      carry = cut[0];
      s = s.slice(0, cut.index);
    }
    return s.replace(/\x1b\[([0-9;:]*)m/g, (_, params: string) => `\x1b[${sgr(params)}m`);
  };
}
