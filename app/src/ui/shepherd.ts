// Shepherd's character, after app/shepherd.jpeg: a chibi tricolour border collie sitting with its
// shepherd's crook, one ear up and one folded, big brown eyes, a red bandana and a brass whistle,
// in dark cartoon outlines, on a 100 × 100 grid. One set of shapes draws the app icon
// (scripts/make-icon.ts writes app/icon.svg from it) and the personal bot in the app
// (ShepherdAvatar; at small sizes only its head). Its mood follows the bot's state: sitting
// (idle), working (herding: the crook sways, the tail wags), alert (a paw up: it needs you), happy
// (done), sad (an error: ears and tail down) and asleep (ended).

export type Mood = "sit" | "work" | "alert" | "happy" | "sad" | "sleep";

export interface Part {
  /** An SVG path. */
  d: string;
  fill?: string;
  /** A filled shape with the dark cartoon outline around it. */
  line?: boolean;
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

const OUTLINE = "#2B211C";
const OUTLINE_W = 2.4;
const BLACK = "#2A2B33";
const WHITE = "#FFFDF7";
const TAN = "#C98A52";
const PINK_EAR = "#E9A0A0";
const EYE = "#6B3E22";
const MOUTH = "#7A2C2C";
const TONGUE = "#F27C8A";
const RED = "#E0574C";
const BRASS = "#E6B43C";
const WOOD = "#8A5A33";
const ZZZ = "#8E8E93";
export const BANDANA = RED;

const ellipse = (x: number, y: number, rx: number, ry: number) => `M${x - rx} ${y} A${rx} ${ry} 0 1 0 ${x + rx} ${y} A${rx} ${ry} 0 1 0 ${x - rx} ${y} Z`;
const circle = (x: number, y: number, r: number) => ellipse(x, y, r, r);
const ink = (d: string, width = 2.4, stroke = OUTLINE): Part => ({ d, stroke, width });
const fill = (d: string, color: string, line = false): Part => ({ d, fill: color, line });

// ---- the head, on its own 100-point grid -------------------------------------------------------
const EAR_UP = "M64 30 C68 17 77 6 86 3 C91 13 91 28 85 41 Z";
const EAR_UP_INNER = "M71 29 C74 20 79 13 83.5 10.5 C86 18 85.5 27 81.5 34 Z";
const EAR_FOLD = "M36 30 C28 18 15 13 6 21 C3 27 7 37 12 40 C16 34 23 32 30 37 Z";
const EAR_FOLD_INNER = "M12.5 38 C15 32 21 29 27 33 C21 33.5 17 36 15 40 Z";
const HEAD = "M50 18 C76 18 91 34 91 55 C91 76 73 90 50 90 C27 90 9 76 9 55 C9 34 24 18 50 18 Z";
const BLAZE =
  "M45 19.5 C48 18.6 52.5 18.6 55 19.5 C56 30 57 40 60.5 48 C70.5 52 78 62 76 74 C73 84.5 62 89 50 89 C38 89 27 84.5 24 74 C22 62 29.5 52 39.5 48 C43 40 44 30 45 19.5 Z";
const CHEEK_L = "M13 60 C16 71 23 79 32 83 C28 75 26.5 67 28.5 58.5 C22.5 56.5 17 56.5 13 60 Z";
const CHEEK_R = "M87 60 C84 71 77 79 68 83 C72 75 73.5 67 71.5 58.5 C77.5 56.5 83 56.5 87 60 Z";
const NOSE = "M44 65.5 C44 62.5 56 62.5 56 65.5 C56 69 52 71.2 50 71.2 C48 71.2 44 69 44 65.5 Z";

function eyes(mood: Mood): Part[] {
  if (mood === "happy") return [ink("M28.5 57 Q36 48 43.5 57", 3), ink("M56.5 57 Q64 48 71.5 57", 3)];
  if (mood === "sleep") return [ink("M28.5 55 Q36 61 43.5 55", 2.8), ink("M56.5 55 Q64 61 71.5 55", 2.8)];
  const dx = mood === "work" ? 1.6 : 0;
  const dy = mood === "work" ? 1 : 0;
  const k = mood === "alert" ? 1.1 : mood === "sad" ? 0.9 : 1;
  const eye = (x: number): Part[] => [
    fill(ellipse(x, 56, 8 * k, 9 * k), OUTLINE),
    fill(ellipse(x + dx, 57.2 + dy, 6.4 * k, 7.2 * k), EYE),
    fill(circle(x + dx, 58 + dy, 4.2 * k), "#1A110D"),
    fill(circle(x + dx + 2.8, 53.4 + dy, 2.8 * k), WHITE),
    fill(circle(x + dx - 2.6, 61.2 + dy, 1.2 * k), WHITE),
  ];
  return [...eye(36), ...eye(64)];
}

function brows(mood: Mood): Part[] {
  if (mood === "sad") return [ink("M29 44 L39 40", 3.6, TAN), ink("M71 44 L61 40", 3.6, TAN)];
  const up = mood === "alert" ? -2.5 : 0;
  return [fill(ellipse(35, 42.5 + up, 5, 3), TAN), fill(ellipse(65, 42.5 + up, 5, 3), TAN)];
}

function mouth(mood: Mood): Part[] {
  const from = ink("M50 71 L50 73.5", 2.2);
  if (mood === "sad") return [from, ink("M43 79.5 Q50 73.5 57 79.5", 2.4)];
  if (mood === "alert") return [from, fill(ellipse(50, 77.5, 3.4, 3.2), MOUTH, true)];
  if (mood === "sleep" || mood === "work") return [ink("M50 71 L50 73.5 M50 73.5 C50 77 45.5 78 43.5 75.5 M50 73.5 C50 77 54.5 78 56.5 75.5", 2.2)];
  return [
    from,
    fill("M39.5 73 C42.5 83 57.5 83 60.5 73 C56 75.2 44 75.2 39.5 73 Z", MOUTH, true),
    fill("M44.5 76.2 C45 83.4 55 83.4 55.5 76.2 C52 77.6 48 77.6 44.5 76.2 Z", TONGUE),
  ];
}

/** The head: its ears lifting or drooping with the mood. */
function head(mood: Mood): Group[] {
  const droop = mood === "sad" ? 26 : mood === "sleep" ? 12 : 0;
  const lift = mood === "alert" ? 10 : mood === "happy" ? 5 : 0;
  return [
    { parts: [fill(EAR_FOLD, BLACK, true), fill(EAR_FOLD_INNER, PINK_EAR)], rotate: droop - lift, ox: 32, oy: 32 },
    { parts: [fill(EAR_UP, BLACK, true), fill(EAR_UP_INNER, PINK_EAR)], rotate: droop * 1.4 - lift, ox: 72, oy: 36 },
    {
      parts: [
        fill(HEAD, BLACK, true),
        fill(BLAZE, WHITE),
        fill(CHEEK_L, TAN),
        fill(CHEEK_R, TAN),
        ...brows(mood),
        ...eyes(mood),
        ...mouth(mood),
        fill(NOSE, "#1E1714", true),
        fill(ellipse(47.6, 64.6, 2.2, 1.2), "#5A4A44"),
      ],
    },
  ];
}

// ---- the body, sitting, with its crook --------------------------------------------------------
const TAIL = "M31 86 C17 85 6 76 6 63 C6 56 10 52 15 54 C13 61 17 70 27 74 Z";
const TAIL_TIP = "M6 63 C6 56 10 52 15 54 C14 58 14.5 61.5 16 64.5 C12.5 65.5 9 65 6 63 Z";
const BODY = "M50 49 C66 49 75 63 75 80 C75 92 65 97 50 97 C35 97 25 92 25 80 C25 63 34 49 50 49 Z";
const CHEST = "M50 53 C60 53 64.5 64 63.5 76 C62.5 86 56.5 92 50 92 C43.5 92 37.5 86 36.5 76 C35.5 64 40 53 50 53 Z";
const HAUNCH_L = "M27 84 C27 76 31 71 36 72 C35 79 35 87 37 93 C31 93 27 90 27 84 Z";
const HAUNCH_R = "M73 84 C73 76 69 71 64 72 C65 79 65 87 63 93 C69 93 73 90 73 84 Z";
const PAW_L = ellipse(41, 94.5, 7, 4);
const PAW_R = ellipse(59, 94.5, 7, 4);

/** The dog in a mood. `phase` (radians, advancing over time) wags its tail, sways its crook and
 * bobs a raised paw. `full`: the whole dog sitting; else only its head, for small sizes. */
export function shepherd(mood: Mood, phase = 0, full = true): Group[] {
  if (!full) return [{ parts: [], children: head(mood), y: mood === "sleep" ? 3 : 1 }];
  const wag = mood === "work" || mood === "happy" ? Math.sin(phase) * 14 : 0;
  const tailDown = mood === "sad" ? -24 : mood === "sleep" ? -10 : 0;
  // The crook: swaying while it herds; leaning off when it's sad or asleep.
  const crook = mood === "work" ? Math.sin(phase * 0.8) * 7 : mood === "sad" ? 7 : mood === "sleep" ? 9 : 0;
  const pawUp = mood === "alert";
  const bob = pawUp ? Math.sin(phase) * 2.5 : 0;
  const tilt = mood === "work" ? -6 : mood === "alert" ? 5 : 0;
  const groups: Group[] = [
    { parts: [fill(TAIL, BLACK, true), fill(TAIL_TIP, WHITE)], rotate: wag + tailDown, ox: 30, oy: 84 },
    {
      parts: [
        fill(BODY, BLACK, true),
        fill(HAUNCH_L, TAN),
        fill(HAUNCH_R, TAN),
        fill(CHEST, WHITE),
        fill(PAW_L, WHITE, true),
        fill(PAW_R, WHITE, true),
        ink("M38 95.5 L38 93 M41 96 L41 93.2 M56 95.5 L56 93 M59 96 L59 93.2", 1.2),
      ],
    },
    // The crook in its paw (on your right), its sheep charm on the hook.
    {
      parts: [
        ink("M80 97 L81 38 C81 26 92 24 93 32 C93.5 36 90.5 38.5 88 36.5", 5.6),
        ink("M80 97 L81 38 C81 26 92 24 93 32 C93.5 36 90.5 38.5 88 36.5", 3.4, WOOD),
        ink("M81 46 L84.5 50", 1.2),
        fill(circle(86, 52, 3.2), WHITE, true),
      ],
      rotate: crook,
      ox: 80,
      oy: 97,
      children: [{ parts: [fill("M68 66 C70 60 74 57 79 57 C83 58 84 63 81 66 C77 68 73 69 70 70 Z", BLACK, true), fill(circle(80, 60, 5), WHITE, true)] }],
    },
    // The bandana, knotted at its side, and the whistle on its cord.
    {
      parts: [
        fill("M33 49.5 L27 46.5 L29.5 53.5 Z", RED, true),
        fill("M33 48 C42 53.5 58 53.5 67 48 L65 55.5 L50 68 L35 55.5 Z", RED, true),
        fill(circle(50, 58.5, 2.4), "#F6E3C8"),
        ink("M44 54 C46 62 48 66 50 70", 1),
        fill("M47.5 70 L52.5 70 L53.5 77 L46.5 77 Z", BRASS, true),
      ],
    },
    { parts: [], children: head(mood), x: 18, y: -6.5 + (mood === "sleep" ? 3 : mood === "sad" ? 1.5 : 0), scale: 0.64, rotate: tilt, ox: 50, oy: 88 },
  ];
  if (pawUp)
    groups.push({ parts: [fill("M28 66 C26 60 23 55 19 53 C15 52 13 56 15 59 C18 63 22 67 26 70 Z", BLACK, true), fill(circle(17.5, 54.5, 5), WHITE, true)], y: bob });
  if (mood === "sleep") groups.push({ parts: [ink("M70 10 L77 10 L70 17 L77 17", 2, ZZZ), ink("M80 3 L84.5 3 L80 7.5 L84.5 7.5", 1.6, ZZZ)] });
  return groups;
}

/** The dog as SVG elements, for a 100 × 100 viewBox. */
export function shepherdSvg(mood: Mood = "sit", phase = 0, full = true): string {
  const part = (p: Part) =>
    p.stroke
      ? `<path d="${p.d}" fill="none" stroke="${p.stroke}" stroke-width="${p.width ?? 1.5}" stroke-linecap="round" stroke-linejoin="round"/>`
      : p.line
        ? `<path d="${p.d}" fill="${p.fill}" stroke="${OUTLINE}" stroke-width="${OUTLINE_W}" stroke-linejoin="round"/>`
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
  return shepherd(mood, phase, full).map(group).join("\n");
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
export function drawShepherd(c: Ctx, makePath: (d: string) => any, mood: Mood = "sit", phase = 0, full = true) {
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
        if (p.line) {
          c.strokeStyle = OUTLINE;
          c.lineWidth = OUTLINE_W;
          c.stroke(path);
        }
      }
    }
    for (const ch of g.children ?? []) group(ch);
    c.restore();
  };
  for (const g of shepherd(mood, phase, full)) group(g);
}
