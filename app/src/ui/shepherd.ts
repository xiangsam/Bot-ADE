// Shepherd's character: the plush collie head of app/shepherd.svg (and app/shepherd.jpeg), shape
// for shape on that file's 512 × 512 grid. It has warm grey flocked fur, a cream blaze and chin,
// a puffed double muzzle under a glossy bead nose, bead eyes, caramel brow dots, one ear upright
// and one flopped over the brow. One set of shapes draws the app icon (scripts/make-icon.ts writes
// app/icon.svg) and the personal bot in the app (ShepherdAvatar), so the two are always the same.
// Its mood follows the bot's state, carried by its face and ears:
// - sit (idle): as drawn.
// - work: eyes on its work, the head tilted, the upright ear twitching.
// - alert (needs you): ears perked, brows up, eyes wide.
// - happy (done): smiling eyes, a little bob.
// - sad (an error): ears down, brows worried.
// - sleep (ended): eyes closed, ears relaxed, "z z".

export type Mood = "sit" | "work" | "alert" | "happy" | "sad" | "sleep";

/** What it wears on a holiday (lib/greet.ts says when). */
export type Wear = "party" | "spring" | "leaf" | "moon" | "witch" | "santa";

/** A gradient, in the coordinates of the group it's drawn in. Stops are [offset, colour]. */
export type Paint =
  | { kind: "linear"; x1: number; y1: number; x2: number; y2: number; stops: [number, string][] }
  | { kind: "radial"; cx: number; cy: number; r: number; stops: [number, string][] };

/** A soft drop shadow (SVG's feDropShadow; a canvas shadow in the app). */
export interface Shadow {
  dx: number;
  dy: number;
  blur: number;
  color: string;
}

export interface Part {
  /** An SVG path. */
  d: string;
  fill?: string | Paint;
  stroke?: string;
  width?: number;
  opacity?: number;
  /** Soft edges, as the flocked fur has (SVG only: under a point at the app's sizes). */
  soften?: number;
  shadow?: Shadow;
}
/** Parts drawn together, moved as SVG's `translate(x y) rotate(r ox oy) scale(s)` moves them. */
export interface Group {
  parts: Part[];
  x?: number;
  y?: number;
  rotate?: number;
  /** Drawn on a canvas only: a turn (radians) and a drop that move by themselves (an animated
   * value the canvas reads as it draws), on top of `rotate` and `y`. */
  spin?: unknown;
  lift?: unknown;
  /** Drawn on a canvas only: its height about `oy` (1 as drawn), an animated value. */
  squash?: unknown;
  ox?: number;
  oy?: number;
  scale?: number;
  /** Only what falls inside this path shows. */
  clip?: string;
  /** One shadow under the whole group. */
  shadow?: Shadow;
  children?: Group[];
}

/** The grid the shapes are on. */
export const GRID = 512;

const ellipse = (x: number, y: number, rx: number, ry: number) => `M${x - rx} ${y} A${rx} ${ry} 0 1 0 ${x + rx} ${y} A${rx} ${ry} 0 1 0 ${x - rx} ${y} Z`;
const radial = (cx: number, cy: number, r: number, ...stops: [number, string][]): Paint => ({ kind: "radial", cx, cy, r, stops });
const linear = (x1: number, y1: number, x2: number, y2: number, ...stops: [number, string][]): Paint => ({ kind: "linear", x1, y1, x2, y2, stops });

// The reference's materials (its bounding-box gradients, placed on this grid).
const GREY_FUR = radial(242.6, 210.9, 211.5, [0, "#8B8681"], [0.48, "#6B6661"], [0.85, "#514D49"], [1, "#403C39"]);
const EAR_UP_FUR = radial(348, 119, 91, [0, "#7E7974"], [0.6, "#5E5A55"], [1, "#44403D"]);
const EAR_FLOP_FUR = radial(128, 134, 90, [0, "#8E8984"], [0.55, "#6A6560"], [1, "#474340"]);
const CREAM = radial(256, 223, 164, [0, "#F8F5EE"], [0.68, "#EBE5D9"], [1, "#D4CCB9"]);
const MUZZLE = radial(256, 298.7, 67, [0, "#FCF9F2"], [0.58, "#EFE9DC"], [1, "#CFC6B5"]);
const HEAD_AO = linear(0, 334.7, 0, 404, [0, "rgba(46,42,38,0)"], [1, "rgba(46,42,38,0.22)"]);
const brow = (cx: number) => radial(cx - 3, 205.8, 17, [0, "#EBB47A"], [0.62, "#CE8C4E"], [1, "#A66A33"]);
const glossy = (cx: number, cy: number, r: number) => radial(cx, cy, r, [0, "#525252"], [0.32, "#1C1C1C"], [1, "#050505"]);

const SOFT_DROP: Shadow = { dx: 0, dy: 14, blur: 14, color: "rgba(43,39,36,0.14)" };
const EAR_SHADOW: Shadow = { dx: 4, dy: 8, blur: 7, color: "rgba(31,28,26,0.34)" };
const MUZZLE_SHADOW: Shadow = { dx: 0, dy: 8, blur: 6.5, color: "rgba(110,100,84,0.36)" };
const BEAD_SHADOW: Shadow = { dx: 0, dy: 4, blur: 3.5, color: "rgba(26,23,21,0.32)" };
const INK = "#1C1C1C";
const ZZZ = "#9A948E";

const HEAD_CLIP =
  "M256 130 C295 130 336 146 368 186 C386 210 396 232 412 254 C420 266 416 278 404 284 C418 296 420 314 406 328 C402 332 398 336 394 338 C396 356 382 370 360 368 C332 384 294 394 256 394 C218 394 180 384 152 368 C130 370 116 356 118 338 C114 336 110 332 106 328 C92 314 94 296 108 284 C96 278 92 266 100 254 C116 232 126 210 144 186 C176 146 217 130 256 130 Z";
const BLAZE =
  "M256 122 C278 122 294 134 294 162 C294 194 282 224 284 252 C286 270 304 276 330 288 C360 302 370 332 356 364 C340 392 298 402 256 402 C214 402 172 392 156 364 C142 332 152 302 182 288 C208 276 226 270 228 252 C230 224 218 194 218 162 C218 134 234 122 256 122 Z";
const EAR_UP = "M304 148 C334 102 376 70 396 82 C414 94 412 162 386 218 L354 202 Z";
const EAR_UP_IN = "M326 154 C348 118 376 96 388 104 C398 112 394 156 374 196 Z";
const EAR_FLOP_UNDER = "M212 146 C186 112 148 104 120 128 C102 144 114 190 144 206 Z";
const EAR_FLOP = "M214 144 C192 104 152 100 122 126 C90 154 78 182 92 206 C104 226 134 218 154 192 C170 172 188 152 214 144 Z";
const MUZZLE_PAD =
  "M256 278 C282 278 315 292 315 316 C315 338 295 352 275 348 C265 346 259 340 256 333 C253 340 247 346 237 348 C217 352 197 338 197 316 C197 292 230 278 256 278 Z";
const NOSE = "M256 273 C272 273 278 281 276 291 C274 300 264 307 256 307 C248 307 238 300 236 291 C234 281 240 273 256 273 Z";

function brows(mood: Mood): Group[] {
  const up = mood === "alert" ? -9 : mood === "happy" ? -4 : mood === "sad" ? 2 : 0;
  // Worried: the inner ends lifted.
  const tilt = mood === "sad" ? 16 : 0;
  return [
    { parts: [{ d: ellipse(204, 210 + up, 15, 9.5), fill: brow(204), shadow: BEAD_SHADOW }], rotate: -8 - tilt, ox: 204, oy: 210 + up },
    { parts: [{ d: ellipse(308, 210 + up, 15, 9.5), fill: brow(308), shadow: BEAD_SHADOW }], rotate: 8 + tilt, ox: 308, oy: 210 + up },
  ];
}

function eyes(mood: Mood): Group[] {
  const socket = (x: number): Part => ({ d: ellipse(x, 254, 16, 20), fill: "#2E2A27", opacity: 0.28, soften: 3.2 });
  const arc = (d: string): Part => ({ d, stroke: INK, width: 8 });
  if (mood === "happy")
    return [{ parts: [socket(204), socket(308), arc("M190 258 Q204 238 218 258"), arc("M294 258 Q308 238 322 258")] }];
  if (mood === "sleep")
    return [{ parts: [socket(204), socket(308), arc("M190 250 Q204 264 218 250"), arc("M294 250 Q308 264 322 250")] }];
  // Working, it looks down toward its work; alert, its eyes are wide; sad, a little smaller.
  const dx = mood === "work" ? 3 : 0;
  const dy = mood === "work" ? 4 : 0;
  const k = mood === "alert" ? 1.14 : mood === "sad" ? 0.9 : 1;
  const bead = (x: number): Group => ({
    parts: [
      { d: ellipse(x + dx, 252 + dy, 12.5 * k, 17.5 * k), fill: glossy(x - 3.75 + dx, 243.6 + dy, 20.6 * k), shadow: BEAD_SHADOW },
      { d: ellipse(x + dx + 4.4, 261 + dy, 1.8, 1.8), fill: "#FFFFFF", opacity: 0.25 },
    ],
    children: [{ parts: [{ d: ellipse(x - 4.5 + dx, 244.5 + dy, 3.5 * k, 5.5 * k), fill: "#FFFFFF", opacity: 0.82 }], rotate: -14, ox: x - 4.5 + dx, oy: 244.5 + dy }],
  });
  return [{ parts: [socket(204), socket(308)] }, bead(204), bead(308)];
}

/** What moves, as animated values a canvas plays by itself (see ShepherdAvatar): the upright
 * ear's and the flopped ear's turns and the head's tilt (radians, all of each), and its drop. */
export interface ShepherdMotion {
  earUp?: unknown;
  earFlop?: unknown;
  tilt?: unknown;
  drop?: unknown;
  /** The eyes' height: 1 open, near 0 shut (a blink). */
  blink?: unknown;
}

// ---- what it wears --------------------------------------------------------------------------
// In the head's own materials: soft light from the upper left, a drop shadow on the fur, no outlines.

const HAT_SHADOW: Shadow = { dx: 2, dy: 7, blur: 6, color: "rgba(31,28,26,0.32)" };
/** A hat's soft band along the brow, and the ball at its end. */
const WOOL = (cx: number, cy: number, r: number) => radial(cx - r * 0.3, cy - r * 0.35, r * 1.35, [0, "#FFFFFF"], [0.6, "#F1ECE2"], [1, "#CFC7B8"]);
const ball = (x: number, y: number, r: number): Part => ({ d: ellipse(x, y, r, r), fill: WOOL(x, y, r), shadow: BEAD_SHADOW });
const band = (y: number): Part => ({ d: `M182 ${y + 6} C206 ${y - 12} 306 ${y - 12} 330 ${y + 6} C340 ${y + 16} 334 ${y + 34} 320 ${y + 32} C296 ${y + 16} 216 ${y + 16} 192 ${y + 32} C178 ${y + 34} 172 ${y + 16} 182 ${y + 6} Z`, fill: WOOL(236, y + 4, 74), shadow: HAT_SHADOW });

function wearing(w: Wear): { behind?: Group[]; on?: Group[] } {
  switch (w) {
    case "party":
      return {
        on: [
          {
            parts: [
              { d: "M256 22 L314 142 C296 154 216 154 198 142 Z", fill: linear(210, 60, 306, 120, [0, "#7C9BD6"], [0.55, "#5B78BD"], [1, "#3F5896"]), shadow: HAT_SHADOW },
              { d: "M239 57 L273 57 L283 78 L229 78 Z", fill: "#F3C969", opacity: 0.95 },
              { d: "M218 100 L294 100 L304 121 L208 121 Z", fill: "#EE8E74", opacity: 0.95 },
            ],
          },
          { parts: [ball(256, 24, 15)] },
        ],
      };
    case "santa":
      return {
        on: [
          {
            parts: [{ d: "M190 132 C200 70 252 34 304 44 C344 52 368 84 372 122 C356 104 338 98 322 104 C326 114 326 124 324 134 C290 116 224 116 190 132 Z", fill: radial(246, 66, 130, [0, "#E0675A"], [0.55, "#C4453B"], [1, "#8E2B26"]), shadow: HAT_SHADOW }],
          },
          { parts: [band(120), ball(372, 128, 17)] },
        ],
      };
    case "spring":
      return {
        on: [
          {
            parts: [
              { d: "M190 138 C190 78 218 52 256 52 C294 52 322 78 322 138 C298 124 214 124 190 138 Z", fill: radial(236, 80, 100, [0, "#E2604F"], [0.6, "#C23A30"], [1, "#8C2320"]), shadow: HAT_SHADOW },
              { d: "M256 54 L256 126", stroke: "#8C2320", width: 3, opacity: 0.4 },
              { d: "M184 134 C208 116 304 116 328 134 C334 142 332 154 324 156 C298 138 214 138 188 156 C180 154 178 142 184 134 Z", fill: linear(0, 118, 0, 156, [0, "#F6D98A"], [0.5, "#E3B64E"], [1, "#B98A2C"]), shadow: HAT_SHADOW },
              // A round charm on the brow.
              { d: ellipse(256, 98, 17, 17), fill: radial(251, 92, 22, [0, "#FBE7A8"], [0.6, "#E3B64E"], [1, "#B98A2C"]), shadow: BEAD_SHADOW },
              { d: "M250 92 L262 92 L262 104 L250 104 Z", fill: "#B4332A" },
            ],
          },
          { parts: [{ d: ellipse(256, 46, 13, 13), fill: radial(252, 41, 17, [0, "#FBE7A8"], [0.6, "#E3B64E"], [1, "#B98A2C"]), shadow: BEAD_SHADOW }] },
        ],
      };
    case "witch":
      return {
        on: [
          {
            parts: [
              { d: "M206 138 C218 96 236 54 278 16 C282 36 270 44 276 62 C284 90 298 118 306 138 Z", fill: radial(244, 76, 90, [0, "#6B5C86"], [0.6, "#4B3F63"], [1, "#2F2742"]), shadow: HAT_SHADOW },
              { d: "M211 124 C236 112 276 112 301 124 L306 140 C276 128 236 128 206 140 Z", fill: "#E08A3C" },
              { d: "M150 150 C176 122 336 122 362 150 C368 160 352 164 340 160 C300 144 212 144 172 160 C160 164 144 160 150 150 Z", fill: linear(0, 128, 0, 164, [0, "#5E5078"], [1, "#2F2742"]), shadow: HAT_SHADOW },
            ],
          },
        ],
      };
    case "leaf": {
      const green = (x: number, y: number) => radial(x, y, 60, [0, "#9CC078"], [0.6, "#6E9A4E"], [1, "#466B33"]);
      return {
        on: [
          {
            parts: [
              { d: "M236 142 C244 98 278 70 322 62 C318 106 288 138 236 142 Z", fill: green(270, 90), shadow: HAT_SHADOW },
              { d: "M240 139 C262 114 286 92 316 68", stroke: "#466B33", width: 3, opacity: 0.5 },
              { d: "M240 144 C222 110 226 72 254 40 C274 76 270 116 240 144 Z", fill: green(240, 80), shadow: HAT_SHADOW },
              { d: "M241 140 C246 108 250 80 254 48", stroke: "#466B33", width: 3, opacity: 0.5 },
              { d: ellipse(240, 142, 9, 9), fill: radial(237, 139, 12, [0, "#E8746A"], [1, "#A83A33"]), shadow: BEAD_SHADOW },
            ],
          },
        ],
      };
    }
    case "moon":
      return {
        behind: [
          {
            parts: [
              { d: ellipse(256, 226, 226, 226), fill: radial(256, 226, 226, [0, "rgba(246,222,150,0.55)"], [0.8, "rgba(246,222,150,0.35)"], [1, "rgba(246,222,150,0)"]) },
              { d: ellipse(256, 226, 192, 192), fill: radial(200, 160, 290, [0, "#FFF6D8"], [0.55, "#F7E0A0"], [1, "#E2BC68"]) },
              { d: ellipse(118, 262, 20, 16), fill: "#D9B566", opacity: 0.35 },
              { d: ellipse(410, 300, 15, 12), fill: "#D9B566", opacity: 0.35 },
              { d: ellipse(256, 62, 17, 11), fill: "#D9B566", opacity: 0.3 },
            ],
          },
        ],
      };
  }
}

// ---- what falls past it, once --------------------------------------------------------------

export type Sprinkle = "confetti" | "gold" | "snow" | "hearts";
/** One bit of it: where it starts and drifts to (shares of the width), when it goes and comes to rest
 * (shares of the time), its size in points, its turns, colour and shape. */
export interface Bit { x: number; to: number; from: number; until: number; size: number; turns: number; color: string; d: string }
const HEART = "M0 4 C-6 -1 -5 -6 -2 -6 C-1 -6 0 -5 0 -4 C0 -5 1 -6 2 -6 C5 -6 6 -1 0 4 Z";
const KINDS: Record<Sprinkle, { n: number; colors: string[]; shapes: string[]; size: [number, number]; turns: number }> = {
  confetti: { n: 26, colors: ["#5B78BD", "#EE8E74", "#F3C969", "#8DB58A", "#CE8C4E"], shapes: ["M-3 -1.6 L3 -1.6 L3 1.6 L-3 1.6 Z", ellipse(0, 0, 2, 2)], size: [0.9, 1.5], turns: 2 },
  gold: { n: 24, colors: ["#E3B64E", "#F3D27C", "#C4453B"], shapes: ["M-2.6 -1.8 L2.6 -1.8 L2.6 1.8 L-2.6 1.8 Z", ellipse(0, 0, 2.2, 2.2)], size: [0.9, 1.4], turns: 1.5 },
  snow: { n: 26, colors: ["#A9BDD6", "#C6D4E6"], shapes: [ellipse(0, 0, 2.2, 2.2)], size: [0.6, 1.4], turns: 0 },
  hearts: { n: 4, colors: ["#E58A86", "#D96F70"], shapes: [HEART], size: [1.1, 1.7], turns: 0 },
};
/** The bits of one fall: the same each time (no two alike), so a picture of it can be compared. */
export function bitsOf(kind: Sprinkle): Bit[] {
  const k = KINDS[kind];
  // (A small generator of its own: Math.random would never fall the same way twice.)
  let seed = 7;
  const next = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  for (let i = 0; i < 5; i++) next();
  return Array.from({ length: k.n }, (_, i) => {
    const x = (i + 0.2 + next() * 0.6) / k.n;
    const from = next() * 0.45;
    return {
      x,
      to: x + (next() - 0.5) * 0.16,
      from,
      until: from + 0.4 + next() * 0.15,
      size: k.size[0] + next() * (k.size[1] - k.size[0]),
      turns: (next() - 0.5) * 2 * k.turns,
      color: k.colors[Math.floor(next() * k.colors.length)]!,
      d: k.shapes[Math.floor(next() * k.shapes.length)]!,
    };
  });
}

/** The parts of a mood that move with `phase` (degrees, and the drop in grid units). */
export function shepherdPose(mood: Mood, phase = 0) {
  const s = Math.sin(phase);
  return {
    earUp: mood === "sad" ? 26 : mood === "sleep" ? 12 : mood === "alert" ? -6 + s * 2 : mood === "work" ? Math.max(0, s) * 5 : 0,
    earFlop: mood === "alert" ? -12 + s * 2 : mood === "sad" ? 10 : mood === "sleep" ? 5 : 0,
    tilt: mood === "work" ? -5 : mood === "sad" ? 3 : mood === "happy" ? s * 3 : 0,
    drop: mood === "sad" || mood === "sleep" ? 6 : mood === "happy" ? -Math.abs(s) * 5 : 0,
  };
}

/** The head in a mood. `phase` (radians, advancing over time) twitches an ear at work, bobs it
 * when happy and perks its ears when it needs you; or `motion` moves them on a canvas by itself.
 * Shapes are on the 512 grid ([GRID]). */
export function shepherd(mood: Mood, phase = 0, motion?: ShepherdMotion, wear?: Wear): Group[] {
  const pose = shepherdPose(mood, phase);
  const worn = wear && wearing(wear);
  // The upright ear: down when sad, relaxed asleep, perked (and bobbing) when it needs you. The
  // flopped ear lifts when it needs you, sinks when it's sad. What `motion` moves, it moves whole.
  const earUp = motion?.earUp ? 0 : pose.earUp;
  const earFlop = motion?.earFlop ? 0 : pose.earFlop;
  const tilt = motion?.tilt ? 0 : pose.tilt;
  const drop = motion?.drop ? 0 : pose.drop;
  const face: Group = {
    parts: [],
    shadow: SOFT_DROP,
    y: drop,
    rotate: tilt,
    spin: motion?.tilt,
    lift: motion?.drop,
    ox: 256,
    oy: 330,
    children: [
      {
        parts: [
          { d: EAR_UP, fill: EAR_UP_FUR },
          { d: EAR_UP_IN, fill: "#3C3835", opacity: 0.45, soften: 3.2 },
        ],
        rotate: earUp,
        spin: motion?.earUp,
        ox: 370,
        oy: 210,
      },
      {
        parts: [
          { d: `M88 120 L424 120 L424 404 L88 404 Z`, fill: GREY_FUR },
          { d: BLAZE, fill: CREAM, soften: 3.2 },
          { d: `M88 250 L424 250 L424 404 L88 404 Z`, fill: HEAD_AO },
        ],
        clip: HEAD_CLIP,
      },
      {
        parts: [{ d: EAR_FLOP_UNDER, fill: "#3D3936" }, { d: EAR_FLOP, fill: EAR_FLOP_FUR }],
        shadow: EAR_SHADOW,
        rotate: earFlop,
        spin: motion?.earFlop,
        ox: 205,
        oy: 150,
      },
      ...brows(mood),
      { parts: [], children: eyes(mood), squash: motion?.blink, ox: 256, oy: 254 },
      {
        parts: [
          { d: MUZZLE_PAD, fill: MUZZLE },
          { d: ellipse(231, 312, 22, 16), fill: "#FFFFFF", opacity: 0.4, soften: 3.2 },
          { d: ellipse(281, 312, 22, 16), fill: "#FFFFFF", opacity: 0.4, soften: 3.2 },
          { d: "M256 302 L256 333", stroke: "#9B9080", width: 3.5, opacity: 0.48, soften: 3.2 },
          // Sad: the muzzle's corners turn down a little.
          ...(mood === "sad" ? [{ d: "M226 352 Q256 340 286 352", stroke: "#9B9080", width: 3.5, opacity: 0.6 }] : []),
        ],
        shadow: MUZZLE_SHADOW,
      },
      {
        parts: [{ d: NOSE, fill: glossy(249.4, 281.8, 27), shadow: BEAD_SHADOW }],
        children: [{ parts: [{ d: ellipse(249, 281, 7, 3), fill: "#FFFFFF", opacity: 0.62 }], rotate: -10, ox: 249, oy: 281 }],
      },
      ...(worn?.on ?? []),
    ],
  };
  const out = [...(worn?.behind ?? []), face];
  if (mood === "sleep")
    out.push({
      parts: [
        { d: "M424 150 L452 150 L424 178 L452 178", stroke: ZZZ, width: 9 },
        { d: "M462 106 L482 106 L462 126 L482 126", stroke: ZZZ, width: 7 },
      ],
    });
  return out;
}

/** The head as SVG elements, for a 512 × 512 viewBox (its gradients and filters defined inline). */
export function shepherdSvg(mood: Mood = "sit", phase = 0, idPrefix = "s", wear?: Wear): string {
  let n = 0;
  const defs: string[] = [];
  const id = () => `${idPrefix}${n++}`;
  const paint = (f: string | Paint): string => {
    if (typeof f === "string") return f;
    const g = id();
    const stops = f.stops.map(([o, c]) => `<stop offset="${o}" stop-color="${c}"/>`).join("");
    defs.push(
      f.kind === "linear"
        ? `<linearGradient id="${g}" gradientUnits="userSpaceOnUse" x1="${f.x1}" y1="${f.y1}" x2="${f.x2}" y2="${f.y2}">${stops}</linearGradient>`
        : `<radialGradient id="${g}" gradientUnits="userSpaceOnUse" cx="${f.cx}" cy="${f.cy}" r="${f.r}">${stops}</radialGradient>`,
    );
    return `url(#${g})`;
  };
  const shadowFilter = (sh: Shadow) => {
    const f = id();
    defs.push(`<filter id="${f}" x="-30%" y="-30%" width="160%" height="170%"><feDropShadow dx="${sh.dx}" dy="${sh.dy}" stdDeviation="${sh.blur}" flood-color="${sh.color}"/></filter>`);
    return `url(#${f})`;
  };
  const softFilter = (r: number) => {
    const f = id();
    defs.push(`<filter id="${f}" x="-10%" y="-10%" width="120%" height="120%"><feGaussianBlur stdDeviation="${r}"/></filter>`);
    return `url(#${f})`;
  };
  const part = (p: Part) => {
    const extra = `${p.opacity != null ? ` opacity="${p.opacity}"` : ""}${p.soften ? ` filter="${softFilter(p.soften)}"` : p.shadow ? ` filter="${shadowFilter(p.shadow)}"` : ""}`;
    return p.stroke
      ? `<path d="${p.d}" fill="none" stroke="${p.stroke}" stroke-width="${p.width ?? 1.5}" stroke-linecap="round" stroke-linejoin="round"${extra}/>`
      : `<path d="${p.d}" fill="${paint(p.fill!)}"${extra}/>`;
  };
  const group = (g: Group): string => {
    const t = [
      g.x || g.y ? `translate(${g.x ?? 0} ${g.y ?? 0})` : "",
      g.rotate ? `rotate(${g.rotate} ${g.ox ?? 0} ${g.oy ?? 0})` : "",
      g.scale && g.scale !== 1 ? `scale(${g.scale})` : "",
    ].filter(Boolean).join(" ");
    let body = g.parts.map(part).join("") + (g.children ?? []).map(group).join("");
    if (g.clip) {
      const c = id();
      defs.push(`<clipPath id="${c}"><path d="${g.clip}"/></clipPath>`);
      body = `<g clip-path="url(#${c})">${body}</g>`;
    }
    const attrs = `${t ? ` transform="${t}"` : ""}${g.shadow ? ` filter="${shadowFilter(g.shadow)}"` : ""}`;
    return attrs ? `<g${attrs}>${body}</g>` : body;
  };
  const body = shepherd(mood, phase, undefined, wear).map(group).join("\n");
  return `<defs>${defs.join("")}</defs>\n${body}`;
}

/** What a canvas needs to draw the head (nsh's and the browser's 2D contexts both have it). */
export interface Ctx {
  save(): void;
  restore(): void;
  translate(x: number, y: number): void;
  rotate(a: number): void;
  scale(x: number, y: number): void;
  fill(p: any): void;
  stroke(p: any): void;
  clip(p: any): void;
  createLinearGradient(x0: number, y0: number, x1: number, y1: number): { addColorStop(o: number, c: string): void };
  createRadialGradient(x0: number, y0: number, r0: number, x1: number, y1: number, r1: number): { addColorStop(o: number, c: string): void };
  fillStyle: any;
  strokeStyle: any;
  lineWidth: number;
  lineCap: any;
  lineJoin: any;
  globalAlpha: any;
  shadowColor: string;
  shadowBlur: number;
  shadowOffsetX: number;
  shadowOffsetY: number;
}

/** Draws the head on the 512 grid; `makePath` turns an SVG path into the canvas's Path2D, and
 * `pointsPerUnit` (the drawn size ÷ 512) sizes the shadows, which a canvas gives in points. A
 * group's shadow goes under each of its parts, which reads the same at the app's sizes. */
export function drawShepherd(c: Ctx, makePath: (d: string) => any, mood: Mood = "sit", phase = 0, pointsPerUnit = 1, motion?: ShepherdMotion, wear?: Wear) {
  c.lineCap = "round";
  c.lineJoin = "round";
  const paint = (f: string | Paint) => {
    if (typeof f === "string") return f;
    const g = f.kind === "linear" ? c.createLinearGradient(f.x1, f.y1, f.x2, f.y2) : c.createRadialGradient(f.cx, f.cy, 0, f.cx, f.cy, f.r);
    for (const [o, col] of f.stops) g.addColorStop(o, col);
    return g;
  };
  const shade = (sh: Shadow | undefined) => {
    c.shadowColor = sh ? sh.color : "rgba(0,0,0,0)";
    c.shadowBlur = sh ? sh.blur * 2 * pointsPerUnit : 0;
    c.shadowOffsetX = sh ? sh.dx * pointsPerUnit : 0;
    c.shadowOffsetY = sh ? sh.dy * pointsPerUnit : 0;
  };
  const group = (g: Group, inherited?: Shadow) => {
    c.save();
    if (g.x || g.y) c.translate(g.x ?? 0, g.y ?? 0);
    if (g.lift) c.translate(0, g.lift as number);
    if (g.rotate || g.spin) {
      c.translate(g.ox ?? 0, g.oy ?? 0);
      if (g.rotate) c.rotate((g.rotate * Math.PI) / 180);
      if (g.spin) c.rotate(g.spin as number);
      c.translate(-(g.ox ?? 0), -(g.oy ?? 0));
    }
    if (g.squash) {
      c.translate(g.ox ?? 0, g.oy ?? 0);
      c.scale(1, g.squash as number);
      c.translate(-(g.ox ?? 0), -(g.oy ?? 0));
    }
    if (g.scale && g.scale !== 1) c.scale(g.scale, g.scale);
    if (g.clip) c.clip(makePath(g.clip));
    // The head's own drop shadow would stack under every part of it: only nearer shadows apply.
    const own = g.shadow && g.shadow !== SOFT_DROP ? g.shadow : inherited;
    for (const p of g.parts) {
      shade(p.shadow ?? own);
      c.globalAlpha = p.opacity ?? 1;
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
    for (const ch of g.children ?? []) group(ch, own);
    c.restore();
  };
  for (const g of shepherd(mood, phase, motion, wear)) group(g);
  shade(undefined);
  c.globalAlpha = 1;
}
