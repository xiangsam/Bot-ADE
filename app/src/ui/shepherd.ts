// Shepherd's character: a round little border collie, on a 100 × 100 grid. It's kept simple on
// purpose (an egg of a body, a white front, floppy ears, big eyes, a blue scarf) so it reads
// at sidebar size and as an icon. One set of shapes draws the app icon (scripts/make-icon.ts
// writes app/icon.svg from it) and the personal bot in the app (ShepherdAvatar). Its mood follows
// the bot's state: sitting (idle), working (head tilted, tail wagging), alert (a paw up: it needs
// you), happy (done), sad (an error: ears and tail down) and asleep (ended).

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

const FUR = "#3D4256";
const EARS = "#22242E";
const WHITE = "#FFFFFF";
const TAN = "#E9A15F";
const INK = "#1A1B22";
const BLUSH = "rgba(255,128,140,0.45)";
const PINK = "#FF7F8C";
const ZZZ = "#8E8E93";
export const BANDANA = "#3B82F6";

const ellipse = (x: number, y: number, rx: number, ry: number) => `M${x - rx} ${y} A${rx} ${ry} 0 1 0 ${x + rx} ${y} A${rx} ${ry} 0 1 0 ${x - rx} ${y} Z`;
const circle = (x: number, y: number, r: number) => ellipse(x, y, r, r);
const ink = (d: string, width = 2.4): Part => ({ d, stroke: INK, width });

// Floppy ears hanging at its sides: a puppy at any size.
const EAR_L = "M30 17 C19 13 7 20 5 33 C3.5 44 8 51 13.5 50 C19 49 21 40 25 32 C27 28 29.5 24 33 21 Z";
const EAR_R = "M70 17 C81 13 93 20 95 33 C96.5 44 92 51 86.5 50 C81 49 79 40 75 32 C73 28 70.5 24 67 21 Z";
const BODY = "M50 11 C75 11 90 31 90 57 C90 82 73 95 50 95 C27 95 10 82 10 57 C10 31 25 11 50 11 Z";
const FRONT = "M50 31 C68 31 80 43 80 59 C80 78 67 92 50 92 C33 92 20 78 20 59 C20 43 32 31 50 31 Z";
const TAIL = "M80 80 C90 77 96 67 93 60 C91 55 86 58 85 64 C84 70 80 73 76 74 Z";

function eyes(mood: Mood): Part[] {
  if (mood === "happy") return [ink("M33 51 Q38 44.5 43 51", 2.8), ink("M57 51 Q62 44.5 67 51", 2.8)];
  if (mood === "sleep") return [ink("M33 49 Q38 54 43 49", 2.6), ink("M57 49 Q62 54 67 49", 2.6)];
  const dx = mood === "work" ? 1.4 : 0;
  const dy = mood === "work" ? 1.2 : 0;
  const k = mood === "alert" ? 1.12 : mood === "sad" ? 0.88 : 1;
  return [
    { d: ellipse(38 + dx, 49 + dy, 4.8 * k, 5.8 * k), fill: INK },
    { d: ellipse(62 + dx, 49 + dy, 4.8 * k, 5.8 * k), fill: INK },
    { d: circle(39.8 + dx, 46.6 + dy, 1.9), fill: WHITE },
    { d: circle(63.8 + dx, 46.6 + dy, 1.9), fill: WHITE },
  ];
}

function brows(mood: Mood): Part[] {
  if (mood === "sad") return [{ d: "M33.5 40.5 L41 37.5", stroke: TAN, width: 3.2 }, { d: "M66.5 40.5 L59 37.5", stroke: TAN, width: 3.2 }];
  const up = mood === "alert" ? -2.4 : 0;
  return [{ d: ellipse(38, 39.5 + up, 3, 1.9), fill: TAN }, { d: ellipse(62, 39.5 + up, 3, 1.9), fill: TAN }];
}

function mouth(mood: Mood): Part[] {
  const w = ink("M50 60.5 C50 63.6 46.4 64.6 44.8 62.4 M50 60.5 C50 63.6 53.6 64.6 55.2 62.4", 2);
  if (mood === "sad") return [ink("M45 65.5 Q50 61.5 55 65.5", 2)];
  if (mood === "alert") return [{ d: ellipse(50, 64, 2.6, 2.4), fill: INK }];
  if (mood === "sleep" || mood === "work") return [w];
  return [{ d: "M47.6 63.2 C47.6 68 52.4 68 52.4 63.2 Z", fill: PINK }, w];
}

/** The dog in a mood. `phase` (radians, advancing over time) wags its tail and bobs a raised paw. */
export function shepherd(mood: Mood, phase = 0): Group[] {
  const wag = mood === "work" || mood === "happy" ? Math.sin(phase) * 16 : 0;
  const tailDown = mood === "sad" ? 30 : mood === "sleep" ? 14 : 0;
  // Ears: lower when sad or asleep, lifted when it needs you or is pleased.
  const droop = mood === "sad" ? 16 : mood === "sleep" ? 8 : 0;
  const lift = mood === "alert" ? 14 : mood === "happy" ? 6 : 0;
  const tilt = mood === "work" ? 6 : mood === "alert" ? -4 : 0;
  const pawUp = mood === "alert";
  const bob = pawUp ? Math.sin(phase) * 2.5 : 0;
  const groups: Group[] = [
    { parts: [{ d: TAIL, fill: FUR }], rotate: wag + tailDown, ox: 78, oy: 80 },
    {
      parts: [],
      rotate: tilt,
      ox: 50,
      oy: 92,
      children: [
        {
          parts: [
            { d: BODY, fill: FUR },
            { d: FRONT, fill: WHITE },
            ...brows(mood),
            ...eyes(mood),
            { d: ellipse(30, 59, 5, 3), fill: BLUSH },
            { d: ellipse(70, 59, 5, 3), fill: BLUSH },
            ...mouth(mood),
            { d: ellipse(50, 57.6, 3.6, 2.6), fill: INK },
            // The scarf, and its knot's end.
            { d: "M21 71 C36 77.5 64 77.5 79 71 L80.5 77.5 C64 84 36 84 19.5 77.5 Z", fill: BANDANA },
            { d: "M64 79 L73 90 L63.5 88 Z", fill: BANDANA },
          ],
        },
        { parts: [{ d: EAR_L, fill: EARS }], rotate: droop - lift, ox: 28, oy: 22 },
        { parts: [{ d: EAR_R, fill: EARS }], rotate: lift - droop, ox: 72, oy: 22 },
      ],
    },
    { parts: [{ d: ellipse(62, 94, 8, 4.6), fill: WHITE }, { d: ellipse(62, 94, 8, 4.6), stroke: "#E2E2E8", width: 1 }] },
    pawUp
      ? { parts: [{ d: ellipse(17, 58, 6, 7.5), fill: WHITE }, { d: ellipse(17, 58, 6, 7.5), stroke: "#E2E2E8", width: 1 }], y: bob }
      : { parts: [{ d: ellipse(38, 94, 8, 4.6), fill: WHITE }, { d: ellipse(38, 94, 8, 4.6), stroke: "#E2E2E8", width: 1 }] },
  ];
  if (mood === "sleep")
    groups.push({ parts: [{ d: "M76 14 L83 14 L76 21 L83 21", stroke: ZZZ, width: 2 }, { d: "M85.5 6 L90 6 L85.5 10.5 L90 10.5", stroke: ZZZ, width: 1.6 }] });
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
