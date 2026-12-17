// Shepherd's character: a tricolour border collie sitting, on a 100 × 100 grid. One set of shapes
// draws the app icon (scripts/make-icon.ts writes app/icon.svg from it) and the personal bot in
// the app (ShepherdAvatar), so the two are always the same dog. Its mood follows the bot's state:
// sitting (idle), working (head tilted to its work, tail wagging), alert (a paw up: it needs you),
// happy (done, tongue out), sad (an error: ears and tail down) and asleep (ended).

export type Mood = "sit" | "work" | "alert" | "happy" | "sad" | "sleep";

export interface Part {
  /** An SVG path. */
  d: string;
  fill?: string;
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

const FUR = "#2E3038";
const INNER = "#565B68";
const WHITE = "#FBFAF6";
const SHADE = "#DCD8CD";
const TAN = "#D8925A";
const INK = "#15161A";
const PINK = "#EE7C85";
const ZZZ = "#8E8E93";
export const BANDANA = "#2F7CF6";

const circle = (x: number, y: number, r: number) => `M${x - r} ${y} A${r} ${r} 0 1 0 ${x + r} ${y} A${r} ${r} 0 1 0 ${x - r} ${y} Z`;
const ellipse = (x: number, y: number, rx: number, ry: number) => `M${x - rx} ${y} A${rx} ${ry} 0 1 0 ${x + rx} ${y} A${rx} ${ry} 0 1 0 ${x - rx} ${y} Z`;
/** A path of plain "x y" points (no arcs), mirrored left to right. */
const mirror = (d: string) => d.replace(/(-?\d+(?:\.\d+)?) (-?\d+(?:\.\d+)?)/g, (_, x, y) => `${+(100 - +x).toFixed(2)} ${y}`);
const ink = (d: string, width = 2.2): Part => ({ d, stroke: INK, width });

// ---- the head, on its own 100-point grid (placed small on the body below) --------------------
const EAR = "M21 44 C16 30 18 15 27 7 C35 12 41 23 43 33 Z";
const INNER_EAR = "M26 36 C24 27 25 19 29 14 C33 19 36 25 37.5 31 Z";
const HEAD = "M50 25 C70 25 82 39 82 56 C82 74 68 87 50 87 C32 87 18 74 18 56 C18 39 30 25 50 25 Z";
const BLAZE =
  "M47.4 26 C49 25.4 51 25.4 52.6 26 L55 43 C56 50 62 54 69 59 C76 64 78 73 72.5 80 C66.5 86.5 58 88.5 50 88.5 C42 88.5 33.5 86.5 27.5 80 C22 73 24 64 31 59 C38 54 44 50 45 43 Z";
const NOSE = "M43.5 61.5 C43.5 58.6 56.5 58.6 56.5 61.5 C56.5 64.8 52.4 67.4 50 67.4 C47.6 67.4 43.5 64.8 43.5 61.5 Z";

function ears(mood: Mood): Group[] {
  // Down and out when it's sad or asleep; up otherwise.
  const droop = mood === "sad" ? 38 : mood === "sleep" ? 24 : 0;
  return [
    { parts: [{ d: EAR, fill: FUR }, { d: INNER_EAR, fill: INNER }], rotate: -droop, ox: 36, oy: 38 },
    { parts: [{ d: mirror(EAR), fill: FUR }, { d: mirror(INNER_EAR), fill: INNER }], rotate: droop, ox: 64, oy: 38 },
  ];
}

function eyes(mood: Mood): Part[] {
  if (mood === "happy")
    return [ink("M32.4 51.5 Q37 45.5 41.6 51.5", 2.6), ink("M58.4 51.5 Q63 45.5 67.6 51.5", 2.6)];
  if (mood === "sleep") return [ink("M32.4 50 Q37 54 41.6 50", 2.4), ink("M58.4 50 Q63 54 67.6 50", 2.4)];
  // Working, it looks down at its work; alert, its eyes are wide.
  const dx = mood === "work" ? 1.6 : 0;
  const dy = mood === "work" ? 1.4 : 0;
  const r = mood === "alert" ? 4.9 : mood === "sad" ? 4 : 4.4;
  return [
    { d: circle(37 + dx, 50 + dy, r), fill: INK },
    { d: circle(63 + dx, 50 + dy, r), fill: INK },
    { d: circle(38.6 + dx, 48.4 + dy, 1.5), fill: WHITE },
    { d: circle(64.6 + dx, 48.4 + dy, 1.5), fill: WHITE },
  ];
}

function brows(mood: Mood): Part[] {
  if (mood === "sad")
    return [
      { d: "M32.5 43.5 L40.5 40", stroke: TAN, width: 3.4 },
      { d: "M67.5 43.5 L59.5 40", stroke: TAN, width: 3.4 },
    ];
  const up = mood === "alert" ? -2.6 : 0;
  return [
    { d: ellipse(37, 41.5 + up, 3.4, 2.1), fill: TAN },
    { d: ellipse(63, 41.5 + up, 3.4, 2.1), fill: TAN },
  ];
}

function mouth(mood: Mood): Part[] {
  const smile = ink("M50 67 L50 71 M50 71 C47.5 74 43.5 73.6 42 71 M50 71 C52.5 74 56.5 73.6 58 71", 1.9);
  if (mood === "sad") return [ink("M50 67 L50 70.5 M44 74.5 Q50 69.5 56 74.5", 1.9)];
  if (mood === "alert") return [ink("M50 67 L50 70", 1.9), { d: ellipse(50, 73.2, 2.6, 2.4), fill: INK }];
  if (mood === "sleep" || mood === "work") return [smile];
  return [{ d: "M46.6 72 C46.6 78.5 53.4 78.5 53.4 72 Z", fill: PINK }, smile];
}

function head(mood: Mood): Group {
  return {
    parts: [],
    children: [
      ...ears(mood),
      {
        parts: [
          { d: HEAD, fill: FUR },
          { d: BLAZE, fill: WHITE },
          ...brows(mood),
          ...eyes(mood),
          ...mouth(mood),
          { d: NOSE, fill: INK },
          { d: ellipse(47.8, 60.6, 1.9, 1.05), fill: "#4A4D57" },
        ],
      },
    ],
  };
}

// ---- the body, sitting, facing you -------------------------------------------------------------
const TAIL = "M62 88 C73 88 81 82 84 72 C85.5 67.5 90 68.5 89.4 72.6 C87.4 85 77 93.5 63 93.5 Z";
const BODY = "M50 44 C65 44 73 62 73 79 C73 92 65 97 50 97 C35 97 27 92 27 79 C27 62 35 44 50 44 Z";
const CHEST = "M50 48 C58.5 48 63 59 63 71 C63 83 57 91 50 91 C43 91 37 83 37 71 C37 59 41.5 48 50 48 Z";
const LEG = "M39.6 70 C39.6 67.4 47 67.4 47 70 L47 93.5 L39.6 93.5 Z";
const PAW = ellipse(43.3, 94, 5.2, 2.8);
const PAW_R = ellipse(56.7, 94, 5.2, 2.8);

/** The dog in a mood. `phase` (radians, advancing over time) wags its tail and bobs a raised paw. */
export function shepherd(mood: Mood, phase = 0): Group[] {
  const wag = mood === "work" || mood === "happy" ? Math.sin(phase) * 14 : 0;
  const tailDown = mood === "sad" ? 26 : mood === "sleep" ? 8 : 0;
  // Alert: its left front paw (on your left) up, bobbing a little.
  const pawUp = mood === "alert";
  const bob = pawUp ? Math.sin(phase) * 6 : 0;
  const headTilt = mood === "work" ? 7 : mood === "alert" ? -5 : 0;
  const headDrop = mood === "sleep" ? 4 : mood === "sad" ? 2 : 0;
  const groups: Group[] = [
    { parts: [{ d: TAIL, fill: FUR }, { d: circle(87.6, 71, 2.7), fill: WHITE }], rotate: wag + tailDown, ox: 64, oy: 91 },
    {
      parts: [
        { d: BODY, fill: FUR },
        { d: CHEST, fill: WHITE },
        { d: mirror(LEG), fill: WHITE },
        { d: mirror(LEG), stroke: SHADE, width: 0.9 },
        { d: PAW_R, fill: WHITE },
        { d: PAW_R, stroke: SHADE, width: 0.9 },
        ...(pawUp
          ? []
          : [
              { d: LEG, fill: WHITE },
              { d: LEG, stroke: SHADE, width: 0.9 },
              { d: PAW, fill: WHITE },
              { d: PAW, stroke: SHADE, width: 0.9 },
            ]),
      ],
    },
    ...(pawUp
      ? [{ parts: [{ d: LEG, fill: WHITE }, { d: LEG, stroke: SHADE, width: 0.9 }, { d: PAW, fill: WHITE }, { d: PAW, stroke: SHADE, width: 0.9 }], rotate: 138 + bob, ox: 43.3, oy: 70 }]
      : []),
    { parts: [{ d: "M33 44.5 C42 50.5 58 50.5 67 44.5 L50 61 Z", fill: BANDANA }] },
    { ...head(mood), x: 19, y: -3 + headDrop, scale: 0.62, rotate: headTilt, ox: 50, oy: 85 },
  ];
  if (mood === "sleep")
    groups.push({ parts: [{ d: "M74 15 L81 15 L74 22 L81 22", stroke: ZZZ, width: 1.8 }, { d: "M84 6 L88.5 6 L84 10.5 L88.5 10.5", stroke: ZZZ, width: 1.5 }] });
  return groups;
}

/** The dog as SVG elements, for a 100 × 100 viewBox. */
export function shepherdSvg(mood: Mood = "sit", phase = 0): string {
  const part = (p: Part) =>
    p.stroke
      ? `<path d="${p.d}" fill="none" stroke="${p.stroke}" stroke-width="${p.width ?? 1.5}" stroke-linecap="round" stroke-linejoin="round"/>`
      : `<path d="${p.d}" fill="${p.fill}"/>`;
  const group = (g: Group): string => {
    const t = [
      g.x || g.y ? `translate(${g.x ?? 0} ${g.y ?? 0})` : "",
      g.rotate ? `rotate(${g.rotate} ${g.ox ?? 0} ${g.oy ?? 0})` : "",
      g.scale && g.scale !== 1 ? `scale(${g.scale})` : "",
    ].filter(Boolean).join(" ");
    const body = g.parts.map(part).join("") + (g.children ?? []).map(group).join("");
    return t ? `<g transform="${t}">${body}</g>` : body;
  };
  return shepherd(mood, phase).map(group).join("\n");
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
  fillStyle: any;
  strokeStyle: any;
  lineWidth: number;
  lineCap: any;
  lineJoin: any;
}

/** Draws the dog on a 100 × 100 grid; `makePath` turns an SVG path into the canvas's Path2D. */
export function drawShepherd(c: Ctx, makePath: (d: string) => any, mood: Mood = "sit", phase = 0) {
  c.lineCap = "round";
  c.lineJoin = "round";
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
        c.fillStyle = p.fill!;
        c.fill(path);
      }
    }
    for (const ch of g.children ?? []) group(ch);
    c.restore();
  };
  for (const g of shepherd(mood, phase)) group(g);
}
