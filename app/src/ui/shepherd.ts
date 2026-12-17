// Shepherd's character: a tricolour border collie as a refined vinyl toy, on a 100 × 100 grid.
// Soft volumes lit from the upper left, with gentle shading at the edges, glossy eyes and nose,
// no outlines; calm proportions and a composed, clever look. The reference for the breed's marks
// is app/shepherd.jpeg: one ear folded at its tip, a white blaze and muzzle, tan brows and
// cheeks. One set of shapes draws the app icon (scripts/make-icon.ts writes app/icon.svg) and the
// personal bot in the app (ShepherdAvatar; below 40 points only its head). Its mood follows the
// bot's state: sitting (idle), working (head tilted, eyes on its work, tail wagging), alert (a
// paw up: it needs you), happy (done), sad (an error: ears and tail down) and asleep (ended).

export type Mood = "sit" | "work" | "alert" | "happy" | "sad" | "sleep";

/** A gradient, in the coordinates of the group it's drawn in. Stops are [offset, colour]. */
export type Paint =
  | { kind: "linear"; x1: number; y1: number; x2: number; y2: number; stops: [number, string][] }
  | { kind: "radial"; cx: number; cy: number; r: number; stops: [number, string][] };

export interface Part {
  /** An SVG path. */
  d: string;
  fill?: string | Paint;
  stroke?: string;
  width?: number;
}
/** Parts drawn together, moved as SVG's `translate(x y) rotate(r ox oy) scale(s)` moves them. */
export interface Group {
  parts: Part[];
  x?: number;
  y?: number;
  rotate?: number;
  ox?: number;
  oy?: number;
  scale?: number;
  children?: Group[];
}

const ellipse = (x: number, y: number, rx: number, ry: number) => `M${x - rx} ${y} A${rx} ${ry} 0 1 0 ${x + rx} ${y} A${rx} ${ry} 0 1 0 ${x - rx} ${y} Z`;
const circle = (x: number, y: number, r: number) => ellipse(x, y, r, r);
const radial = (cx: number, cy: number, r: number, ...stops: [number, string][]): Paint => ({ kind: "radial", cx, cy, r, stops });
const linear = (x1: number, y1: number, x2: number, y2: number, ...stops: [number, string][]): Paint => ({ kind: "linear", x1, y1, x2, y2, stops });
const line = (d: string, width = 1.6, stroke = "#24242B"): Part => ({ d, stroke, width });

// Materials, each lit from the upper left. A shape passes where its light falls.
const fur = (cx: number, cy: number, r: number) => radial(cx, cy, r, [0, "#555B70"], [0.5, "#2B2E39"], [1, "#17181E"]);
const coat = (cx: number, cy: number, r: number) => radial(cx, cy, r, [0, "#FFFFFF"], [0.6, "#F2EFE9"], [1, "#D6D0C5"]);
const tan = (x1: number, y1: number, x2: number, y2: number) => linear(x1, y1, x2, y2, [0, "#DDA571"], [1, "#A5683A"]);
const sheen = (cx: number, cy: number, r: number, a = 0.24) => radial(cx, cy, r, [0, `rgba(255,255,255,${a})`], [1, "rgba(255,255,255,0)"]);
const ZZZ = "#7D8597";
export const BANDANA = "#D9604A";

// ---- the head, on its own 100-point grid -------------------------------------------------------
// Sculpted, not a ball: a domed crown, full cheeks, the chin tapering under the muzzle.
const HEAD = "M50 19.5 C70 19.5 84 30 86.5 47 C88.5 61 85 73.5 75 81.5 C67.5 87.5 58.5 90 50 90 C41.5 90 32.5 87.5 25 81.5 C15 73.5 11.5 61 13.5 47 C16 30 30 19.5 50 19.5 Z";
const RIM = "M79 34 C86 43 89 56 86.5 67 C84.5 75 80 80.5 75 83.5 C80 75 83 66 83.2 56 C83.4 48 81.8 40.5 79 34 Z";
const EAR_L = "M29 33 C21 24 17 12 18.5 1.5 C28 2.5 39 10.5 45 23 Z";
const EAR_L_TIP = "M18.5 1.5 C23.5 1.2 29.5 3.6 33.5 7.6 C29 10.6 24 12.2 19.8 12.6 C18.8 9 18.4 5.2 18.5 1.5 Z";
const EAR_L_IN = "M28.5 28 C24.8 21.5 22.6 15.5 22.8 12 C29 13.6 35 18.4 39.4 24.5 Z";
const EAR_R = "M71 33 C79 24 83 12 81.5 1.5 C72 2.5 61 10.5 55 23 Z";
const EAR_R_IN = "M71.5 28 C75.2 21.5 77.4 14.5 77.2 9.5 C71 11.6 65 17.4 60.6 24.5 Z";
const BLAZE =
  "M46.5 20 C48.5 19.3 51.5 19.3 53.5 20 C54.5 30 55.5 38 58 45 C66 49 72 57 72 66 C72 78 62 86 50 86 C38 86 28 78 28 66 C28 57 34 49 42 45 C44.5 38 45.5 30 46.5 20 Z";
const CHEEK_L = "M16 62 C18 70 23 77 30 81 C27.5 73.5 27.5 66 29.5 60 C24.5 58 19.5 58.6 16 62 Z";
const CHEEK_R = "M84 62 C82 70 77 77 70 81 C72.5 73.5 72.5 66 70.5 60 C75.5 58 80.5 58.6 84 62 Z";
const NOSE = "M44.5 62.5 C44.5 59.8 55.5 59.8 55.5 62.5 C55.5 65.6 52 67.8 50 67.8 C48 67.8 44.5 65.6 44.5 62.5 Z";

function eyes(mood: Mood): Part[] {
  if (mood === "happy") return [line("M30.5 54 Q36 48.5 41.5 54", 2.4), line("M58.5 54 Q64 48.5 69.5 54", 2.4)];
  if (mood === "sleep") return [line("M30.5 52.5 Q36 56.5 41.5 52.5", 2.2), line("M58.5 52.5 Q64 56.5 69.5 52.5", 2.2)];
  const dx = mood === "work" ? 1.3 : 0;
  const dy = mood === "work" ? 0.9 : 0;
  const k = mood === "alert" ? 1.12 : 1;
  const eye = (x: number): Part[] => [
    { d: ellipse(x, 53, 6 * k, 6.8 * k), fill: radial(x - 1 + dx, 51 + dy, 8 * k, [0, "#5C3B26"], [0.55, "#2A1B12"], [1, "#120C09"]) },
    { d: ellipse(x + 2.2 + dx, 50.4 + dy, 2.1 * k, 1.7 * k), fill: "rgba(255,255,255,0.95)" },
    { d: circle(x - 2 + dx, 56 + dy, 0.9 * k), fill: "rgba(255,255,255,0.55)" },
  ];
  // Lids, inside the eye only: calm and attentive at rest, lower at work, sloped when sad.
  const lid = (x: number, inner: 1 | -1): Part => {
    const rx = 6 * k + 0.3;
    const ry = 6.8 * k + 0.3;
    const at = (y: number) => rx * Math.sqrt(Math.max(0, 1 - ((y - 53) / ry) ** 2));
    if (mood === "sad") {
      // Lower at the outer corner: a worried look.
      const yo = 51.2;
      const yi = 48;
      const xo = x - inner * at(yo);
      const xi = x + inner * at(yi);
      return { d: `M${xo} ${yo} A${rx} ${ry} 0 0 ${inner === 1 ? 1 : 0} ${xi} ${yi} Q${x} ${(yo + yi) / 2 + 0.6} ${xo} ${yo} Z`, fill: "#1C1D24" };
    }
    const y = mood === "work" ? 50.6 : 48.9;
    const w = at(y);
    return { d: `M${x - w} ${y} A${rx} ${ry} 0 0 1 ${x + w} ${y} Q${x} ${y + 1.4} ${x - w} ${y} Z`, fill: "#1C1D24" };
  };
  return [...eye(36), ...eye(64), ...(mood === "alert" ? [] : [lid(36, 1), lid(64, -1)])];
}

function brows(mood: Mood): Part[] {
  const up = mood === "alert" ? -2.2 : mood === "sad" ? 0.6 : 0;
  const tilt = mood === "sad" ? 2.2 : 0;
  const brow = (x: number, s: 1 | -1) => ({
    d: `M${x - 4.4} ${42.6 + up + tilt * s} C${x - 4.4} ${39.4 + up} ${x + 4.4} ${39.4 + up} ${x + 4.4} ${42.6 + up - tilt * s} C${x + 4.4} ${44.2 + up} ${x - 4.4} ${44.2 + up} ${x - 4.4} ${42.6 + up + tilt * s} Z`,
    fill: tan(x, 39, x, 45),
  });
  return [brow(35, -1), brow(65, 1)];
}

function mouth(mood: Mood): Part[] {
  const smile = line("M50 67.8 L50 70.2 M50 70.2 C49 72.6 45.6 73.2 44 71.6 M50 70.2 C51 72.6 54.4 73.2 56 71.6", 1.5);
  if (mood === "sad") return [line("M50 67.8 L50 70 M45.5 73.6 Q50 69.8 54.5 73.6", 1.5)];
  if (mood === "alert") return [line("M50 67.8 L50 70", 1.5), { d: ellipse(50, 72.4, 2.1, 1.9), fill: "#3A2326" }];
  if (mood === "happy")
    return [
      { d: "M43.5 70.6 C45.5 77.2 54.5 77.2 56.5 70.6 C53.5 72 46.5 72 43.5 70.6 Z", fill: "#3A2326" },
      { d: "M46.6 72.6 C47 76.4 53 76.4 53.4 72.6 C51.4 73.3 48.6 73.3 46.6 72.6 Z", fill: "#E7808A" },
      line("M50 67.8 L50 70.6", 1.5),
    ];
  return [smile];
}

/** The head: its ears lifting or drooping with the mood. */
function head(mood: Mood): Group[] {
  const droop = mood === "sad" ? 22 : mood === "sleep" ? 10 : 0;
  const lift = mood === "alert" ? 8 : 0;
  return [
    {
      parts: [
        { d: EAR_L, fill: linear(22, 4, 40, 30, [0, "#454A5C"], [1, "#1A1B21"]) },
        { d: EAR_L_IN, fill: linear(25, 12, 37, 26, [0, "#C99393"], [1, "#7E5458"]) },
        { d: EAR_L_TIP, fill: linear(21, 4, 32, 12, [0, "#5A6074"], [1, "#2A2C37"]) },
      ],
      rotate: droop - lift,
      ox: 34,
      oy: 30,
    },
    {
      parts: [
        { d: EAR_R, fill: linear(78, 4, 60, 30, [0, "#3A3E4E"], [1, "#16171C"]) },
        { d: EAR_R_IN, fill: linear(75, 12, 63, 26, [0, "#B98585"], [1, "#6E494D"]) },
      ],
      rotate: lift - droop,
      ox: 66,
      oy: 30,
    },
    {
      parts: [
        { d: HEAD, fill: fur(38, 34, 64) },
        { d: BLAZE, fill: coat(45, 46, 46) },
        { d: CHEEK_L, fill: tan(18, 60, 30, 80) },
        { d: CHEEK_R, fill: tan(82, 60, 70, 80) },
        { d: ellipse(50, 70, 15.5, 11.5), fill: coat(46.5, 64.5, 18) },
        ...brows(mood),
        ...eyes(mood),
        ...mouth(mood),
        { d: NOSE, fill: radial(48, 61, 8.5, [0, "#62646E"], [0.5, "#2A2A30"], [1, "#111114"]) },
        { d: ellipse(47.8, 61.5, 2, 0.95), fill: "rgba(255,255,255,0.7)" },
        // The light on its crown.
        { d: ellipse(38, 31, 12, 6), fill: sheen(38, 31, 12, 0.13) },
        // A cool rim light along its right edge.
        { d: RIM, fill: linear(80, 40, 88, 60, [0, "rgba(170,195,235,0)"], [1, "rgba(170,195,235,0.38)"]) },
      ],
    },
  ];
}

// ---- the body, sitting ---------------------------------------------------------------------------
const TAIL = "M31 90 C20 91 12 86 11 78 C10.5 72 15 69 19 72 C18 78 22 84 31.5 85 Z";
const TAIL_TIP = "M11 78 C10.5 72 15 69 19 72 C18 74.5 18 76.5 18.6 78.6 C16 79.6 13.2 79.4 11 78 Z";
const BODY = "M50 49 C65 49 73.5 62 73.5 78 C73.5 90 64.5 95 50 95 C35.5 95 26.5 90 26.5 78 C26.5 62 35 49 50 49 Z";
const BIB = "M50 53 C59 53 63.5 63 63 74 C62.5 84 57 90 50 90 C43 90 37.5 84 37 74 C36.5 63 41 53 50 53 Z";
const LEG_L = "M39.6 73 C39.6 70.4 46.6 70.4 46.6 73 L46.6 90.5 L39.6 90.5 Z";
const LEG_R = "M53.4 73 C53.4 70.4 60.4 70.4 60.4 73 L60.4 90.5 L53.4 90.5 Z";

/** The dog in a mood. `phase` (radians, advancing over time) wags its tail and bobs a raised
 * paw. `full`: the whole dog sitting; "bust", head and shoulders; false, only its head. */
export function shepherd(mood: Mood, phase = 0, full: boolean | "bust" = true): Group[] {
  if (!full) return [{ parts: [], children: head(mood), y: mood === "sleep" ? 3 : 1 }];
  if (full === "bust")
    // Head and shoulders, for the app icon: the head larger over its chest and neckerchief.
    return [
      {
        parts: [
          { d: "M50 52 C70 52 84 62 88 80 C89.5 87 90 94 90 100 L10 100 C10 94 10.5 87 12 80 C16 62 30 52 50 52 Z", fill: fur(40, 62, 56) },
          { d: "M84 66 C87.5 73 89.5 84 90 100 L87 100 C87 88 85.6 77 82 69 Z", fill: "rgba(170,195,235,0.28)" },
          { d: "M50 56 C63 56 70 70 70 86 L70 100 L30 100 L30 86 C30 70 37 56 50 56 Z", fill: coat(45, 66, 40) },
        ],
      },
      {
        parts: [
          { d: "M31 54 C41 60.5 59 60.5 69 54 L66.5 61.5 C61 67.5 55 72 50 75 C45 72 39 67.5 33.5 61.5 Z", fill: linear(50, 54, 50, 75, [0, "#EE8166"], [1, "#B9442F"]) },
          { d: "M31 54 C41 60.5 59 60.5 69 54 L68.2 56.6 C59 62 41 62 31.8 56.6 Z", fill: "rgba(255,255,255,0.18)" },
          { d: circle(50, 67.5, 3), fill: radial(49, 66.5, 3.8, [0, "#FFE7A8"], [0.6, "#D9A441"], [1, "#9C6E1E"]) },
        ],
      },
      { parts: [], children: head(mood), x: 12, y: -8, scale: 0.76 },
    ];
  const wag = mood === "work" || mood === "happy" ? Math.sin(phase) * 12 : 0;
  const tailDown = mood === "sad" ? -14 : mood === "sleep" ? -6 : 0;
  const pawUp = mood === "alert";
  const bob = pawUp ? Math.sin(phase) * 2 : 0;
  const tilt = mood === "work" ? -6 : mood === "alert" ? 4 : mood === "sad" ? 3 : 0;
  const leg = (d: string, x: number): Part => ({ d, fill: linear(x - 3.6, 0, x + 3.6, 0, [0, "#DCD6CC"], [0.45, "#FFFFFF"], [1, "#D2CBBF"]) });
  const paw = (x: number): Part => ({ d: ellipse(x, 91.4, 5.4, 3.2), fill: coat(x - 1.5, 89.6, 6.5) });
  const groups: Group[] = [
    { parts: [{ d: ellipse(51, 94.8, 31, 3.8), fill: radial(51, 94.8, 31, [0, "rgba(20,30,50,0.32)"], [1, "rgba(20,30,50,0)"]) }] },
    { parts: [{ d: TAIL, fill: fur(16, 74, 20) }, { d: TAIL_TIP, fill: coat(13, 73, 8) }], rotate: wag + tailDown, ox: 30, oy: 88 },
    {
      parts: [
        { d: BODY, fill: fur(42, 58, 48) },
        { d: BIB, fill: coat(46, 62, 34) },
        ...(pawUp ? [] : [leg(LEG_L, 43.1), paw(43.1)]),
        leg(LEG_R, 56.9),
        paw(56.9),
        // A soft shadow where the bib meets the legs.
        { d: ellipse(50, 72.5, 12, 2.4), fill: radial(50, 72.5, 12, [0, "rgba(80,70,60,0.16)"], [1, "rgba(80,70,60,0)"]) },
      ],
    },
    // The neckerchief and its brass tag.
    {
      parts: [
        { d: "M35 49.5 C42 54 58 54 65 49.5 L63.2 55 C59 59.6 54 63.4 50 66 C46 63.4 41 59.6 36.8 55 Z", fill: linear(50, 49, 50, 66, [0, "#EE8166"], [1, "#B9442F"]) },
        { d: "M35 49.5 C42 54 58 54 65 49.5 L64.4 51.6 C57.4 55.6 42.6 55.6 35.6 51.6 Z", fill: "rgba(255,255,255,0.18)" },
        { d: circle(50, 60, 2.3), fill: radial(49.2, 59.2, 3, [0, "#FFE7A8"], [0.6, "#D9A441"], [1, "#9C6E1E"]) },
      ],
    },
    { parts: [], children: head(mood), x: 17, y: -5 + (mood === "sleep" ? 2.5 : mood === "sad" ? 1.5 : 0), scale: 0.66, rotate: tilt, ox: 50, oy: 88 },
  ];
  if (pawUp)
    groups.push({
      parts: [
        { d: "M38 68 C33 64 29 60 27 56 C25.8 53 29 51 31 53.6 C33.4 57 36 60.5 40 63.5 Z", fill: fur(30, 56, 14) },
        { d: ellipse(28.2, 54.6, 4.4, 4), fill: coat(27, 53, 5.5) },
      ],
      y: bob,
    });
  if (mood === "sleep") groups.push({ parts: [line("M71 10 L77 10 L71 16 L77 16", 1.8, ZZZ), line("M80 3.5 L84 3.5 L80 7.5 L84 7.5", 1.4, ZZZ)] });
  return groups;
}

/** The dog as SVG elements, for a 100 × 100 viewBox (its gradients defined inline). */
export function shepherdSvg(mood: Mood = "sit", phase = 0, full: boolean | "bust" = true, idPrefix = "s"): string {
  let n = 0;
  const defs: string[] = [];
  const paint = (f: string | Paint): string => {
    if (typeof f === "string") return f;
    const id = `${idPrefix}${n++}`;
    const stops = f.stops.map(([o, c]) => `<stop offset="${o}" stop-color="${c}"/>`).join("");
    defs.push(
      f.kind === "linear"
        ? `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${f.x1}" y1="${f.y1}" x2="${f.x2}" y2="${f.y2}">${stops}</linearGradient>`
        : `<radialGradient id="${id}" gradientUnits="userSpaceOnUse" cx="${f.cx}" cy="${f.cy}" r="${f.r}">${stops}</radialGradient>`,
    );
    return `url(#${id})`;
  };
  const part = (p: Part) =>
    p.stroke
      ? `<path d="${p.d}" fill="none" stroke="${p.stroke}" stroke-width="${p.width ?? 1.5}" stroke-linecap="round" stroke-linejoin="round"/>`
      : `<path d="${p.d}" fill="${paint(p.fill!)}"/>`;
  const group = (g: Group): string => {
    const t = [
      g.x || g.y ? `translate(${g.x ?? 0} ${g.y ?? 0})` : "",
      g.rotate ? `rotate(${g.rotate} ${g.ox ?? 0} ${g.oy ?? 0})` : "",
      g.scale && g.scale !== 1 ? `scale(${g.scale})` : "",
    ].filter(Boolean).join(" ");
    const body = g.parts.map(part).join("") + (g.children ?? []).map(group).join("");
    return t ? `<g transform="${t}">${body}</g>` : body;
  };
  const body = shepherd(mood, phase, full).map(group).join("\n");
  return `<defs>${defs.join("")}</defs>\n${body}`;
}

/** What a canvas needs to draw the dog (nsh's and the browser's 2D contexts both have it). */
export interface Ctx {
  save(): void;
  restore(): void;
  translate(x: number, y: number): void;
  rotate(a: number): void;
  scale(x: number, y: number): void;
  fill(p: any): void;
  stroke(p: any): void;
  createLinearGradient(x0: number, y0: number, x1: number, y1: number): { addColorStop(o: number, c: string): void };
  createRadialGradient(x0: number, y0: number, r0: number, x1: number, y1: number, r1: number): { addColorStop(o: number, c: string): void };
  fillStyle: any;
  strokeStyle: any;
  lineWidth: number;
  lineCap: any;
  lineJoin: any;
}

/** Draws the dog on a 100 × 100 grid; `makePath` turns an SVG path into the canvas's Path2D. */
export function drawShepherd(c: Ctx, makePath: (d: string) => any, mood: Mood = "sit", phase = 0, full = true) {
  c.lineCap = "round";
  c.lineJoin = "round";
  const paint = (f: string | Paint) => {
    if (typeof f === "string") return f;
    const g = f.kind === "linear" ? c.createLinearGradient(f.x1, f.y1, f.x2, f.y2) : c.createRadialGradient(f.cx, f.cy, 0, f.cx, f.cy, f.r);
    for (const [o, col] of f.stops) g.addColorStop(o, col);
    return g;
  };
  const group = (g: Group) => {
    c.save();
    if (g.x || g.y) c.translate(g.x ?? 0, g.y ?? 0);
    if (g.rotate) {
      c.translate(g.ox ?? 0, g.oy ?? 0);
      c.rotate((g.rotate * Math.PI) / 180);
      c.translate(-(g.ox ?? 0), -(g.oy ?? 0));
    }
    if (g.scale && g.scale !== 1) c.scale(g.scale, g.scale);
    for (const p of g.parts) {
      const path = makePath(p.d);
      if (p.stroke) {
        c.strokeStyle = p.stroke;
        c.lineWidth = p.width ?? 1.5;
        c.stroke(path);
      } else {
        c.fillStyle = paint(p.fill!);
        c.fill(path);
      }
    }
    for (const ch of g.children ?? []) group(ch);
    c.restore();
  };
  for (const g of shepherd(mood, phase, full)) group(g);
}
