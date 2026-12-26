// The empty agent page's hero: the chosen harness as a large, fine line mark that draws itself in.
// It speaks the icon family's language (ProviderGlyph's marks, round caps, no tile) on a finer
// 40 × 40 grid, and lives through motion:
// - entrance: each stroke draws itself in, staggered (a pen, not a fade); Claude's rays grow
//   out of the centre with a small twist;
// - idle: Claude's rays breathe in counter-phase and the burst turns very slowly; Codex's and
//   the shell's cursor blinks; Pi's π floats, and Antigravity's arch floats higher;
// - a new harness: the old mark undraws, the new one draws in, on a small scale dip;
// - the first character typed: a small nod.
// Every moving number is a native animated value the canvas reads while it draws (no JS per
// frame); `draw` runs again only when the harness or the appearance changes. The loops ask for
// 30 fps at most, only the loops the shown mark uses run, and all stop on unmount. With Reduce
// Motion it is the finished mark, still, and turning it on while the page is open stops the motion.
import {
  Animated,
  AnimatedValue,
  Canvas,
  cleanup,
  colorScheme,
  createMotion,
  effect,
  signal,
  untracked,
  View,
  type CanvasRenderingContext2D,
  type CompositeAnimation,
} from "nsh";
import { dur, reduced, settle, spring } from "./motion";
import { tint } from "./theme";

type Pt = [number, number];

/** The grid the marks are drawn on, and its centre. */
const G = 40;
const C = 20;
const IDLE_FPS = 30;

// ---- Geometry: every stroke is flattened to a polyline, so its length (for the pen) is exact.

const quad = (a: Pt, k: Pt, b: Pt, n = 14): Pt[] => {
  const out: Pt[] = [];
  for (let i = 1; i <= n; i++) {
    const t = i / n;
    const u = 1 - t;
    out.push([u * u * a[0] + 2 * u * t * k[0] + t * t * b[0], u * u * a[1] + 2 * u * t * k[1] + t * t * b[1]]);
  }
  return out;
};

const cubic = (a: Pt, k: Pt, l: Pt, b: Pt, n = 26): Pt[] => {
  const out: Pt[] = [];
  for (let i = 1; i <= n; i++) {
    const t = i / n;
    const u = 1 - t;
    const at = (j: 0 | 1) => u * u * u * a[j] + 3 * u * u * t * k[j] + 3 * u * t * t * l[j] + t * t * t * b[j];
    out.push([at(0), at(1)]);
  }
  return out;
};

const lengthOf = (pts: Pt[]) => {
  let l = 0;
  for (let i = 1; i < pts.length; i++) l += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  return l;
};

/** A hexagon, pointy at the top, with rounded corners: one closed polyline starting mid-edge. */
const hexagon = (r: number, round: number): Pt[] => {
  const v: Pt[] = [];
  for (let i = 0; i < 6; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 3;
    v.push([C + Math.cos(a) * r, C + Math.sin(a) * r]);
  }
  const toward = (from: Pt, to: Pt, d: number): Pt => {
    const l = Math.hypot(to[0] - from[0], to[1] - from[1]);
    return [from[0] + ((to[0] - from[0]) / l) * d, from[1] + ((to[1] - from[1]) / l) * d];
  };
  // Start halfway along the top-left edge, so the pen never starts on a corner.
  const start: Pt = [(v[5][0] + v[0][0]) / 2, (v[5][1] + v[0][1]) / 2];
  const pts: Pt[] = [start];
  for (let k = 0; k < 6; k++) {
    const i = k % 6;
    const prev = v[(i + 5) % 6];
    const next = v[(i + 1) % 6];
    const a = toward(v[i], prev, round);
    pts.push(a, ...quad(a, v[i], toward(v[i], next, round), 6));
  }
  pts.push(start);
  return pts;
};

interface Stroke {
  pts: Pt[];
  /** When in the draw (0..1) this stroke's pen starts and lifts. */
  span: [number, number];
  /** The text cursor: it blinks once drawn. */
  cursor?: boolean;
}

interface Mark {
  strokes: Stroke[];
  width: number;
  /** The colour, read in the appearance shown. */
  color: () => string;
  /** The idle loops it uses. */
  loops: ("breath" | "spin" | "blink")[];
}

const CHEVRON = (x: number, y: number, h: number): Pt[] => [
  [x, y - h],
  [x + h * 0.92, y],
  [x, y + h],
];

// Claude's burst: twelve rays from one centre, long and short by turns and a little uneven, as a
// hand-cut starburst is (an even ring of short rays reads as a spinner).
const RAYS = [16, 11.8, 14.6, 12.6, 15.4, 11.2, 14.9, 12.2, 15.8, 11.6, 14.2, 12.9];
const TILT = [0, 0.05, -0.03, 0.04, -0.05, 0.02, 0.04, -0.04, 0.01, 0.05, -0.02, -0.05];
const RAY_IN = 1;

const MARKS: Record<string, Mark> = {
  // Rays only (drawn apart from strokes, below).
  claude: {
    strokes: [],
    width: 2.25,
    color: () => (colorScheme() === "dark" ? "#e3896a" : "#d97757"),
    loops: ["breath", "spin"],
  },
  codex: {
    strokes: [
      { pts: hexagon(15.4, 2.6), span: [0, 0.62] },
      { pts: CHEVRON(14.2, 20, 4.4), span: [0.34, 0.74] },
      { pts: [[20.6, 24.6], [26.2, 24.6]], span: [0.6, 0.9], cursor: true },
    ],
    width: 1.8,
    color: () => tint("foreground"),
    loops: ["blink"],
  },
  pi: {
    strokes: [
      // The bar, with the small upturned hook of a typeset π at its left.
      { pts: [[8.4, 16.2], ...quad([8.4, 16.2], [9.4, 12.9], [13, 12.9]), [31.6, 12.9]], span: [0, 0.55] },
      // The left leg leans out to a soft foot.
      { pts: [[16, 12.9], ...quad([16, 12.9], [16, 23.4], [12.6, 29.6], 16)], span: [0.28, 0.8] },
      // The right leg, straight, curling into its tail.
      { pts: [[25, 12.9], [25, 25.2], ...quad([25, 25.2], [25, 29.4], [29.6, 28.6], 12)], span: [0.42, 1] },
    ],
    width: 1.85,
    color: () => (colorScheme() === "dark" ? "#8f8ff2" : "#5b5bd6"),
    loops: ["breath"],
  },
  // An arch, drawn from both feet up to where they meet.
  agy: {
    strokes: [
      { pts: [[7.4, 32], ...cubic([7.4, 32], [13.6, 26.4], [13.4, 8.2], [20, 8.2])], span: [0, 0.9] },
      { pts: [[32.6, 32], ...cubic([32.6, 32], [26.4, 26.4], [26.6, 8.2], [20, 8.2])], span: [0.1, 1] },
    ],
    width: 2,
    color: () => (colorScheme() === "dark" ? "#78a7ff" : "#3b78e7"),
    loops: ["breath"],
  },
  shell: {
    strokes: [
      { pts: CHEVRON(10.4, 19, 7), span: [0, 0.6] },
      { pts: [[20.4, 27], [30, 27]], span: [0.45, 0.9], cursor: true },
    ],
    width: 1.8,
    color: () => tint("foreground"),
    loops: ["blink"],
  },
};

const markOf = (p: string) => MARKS[p] ?? MARKS.shell;

/** `#rrggbb` (or a theme colour) at `a` opacity, for the halo's gradient. */
const withAlpha = (color: string, a: number) => {
  const hex = color.match(/^#([0-9a-f]{6})/i)?.[1];
  if (hex) {
    const n = parseInt(hex, 16);
    return `rgba(${n >> 16}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
  }
  const rgb = color.match(/rgba?\(([^)]+)\)/)?.[1]?.split(",").map((s) => s.trim());
  return rgb ? `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${a})` : color;
};

/** For the preview harness only (test/HeroHarness.tsx): hold every hero's pen at this point of its draw (0..1); `null` lets it move. */
export const heroPen = signal<number | null>(null);

export function HarnessHero(props: {
  provider: string;
  /** Points (64). */
  size?: number;
  /** Something is typed: the mark nods once as the first character arrives. */
  engaged?: boolean;
}) {
  const size = () => props.size ?? 64;
  // Read once for the entrance; the effects below read it live.
  const still = untracked(reduced);
  /** The harness drawn: it follows `provider` once the old mark has undrawn. */
  const shown = signal(untracked(() => props.provider));

  // The pen (0: nothing drawn, 1: the whole mark), and the idle clocks.
  const pen = new AnimatedValue(still ? 1 : 0);
  const breath = new AnimatedValue(0.5);
  const spin = new AnimatedValue(0);
  const blink = new AnimatedValue(1);
  /** Something is typed: the halo warms a little. */
  const energy = new AnimatedValue(0);
  const m = createMotion(still ? undefined : { initial: { opacity: 0, scale: 0.9 } });

  let penRun: CompositeAnimation | undefined;
  const penTo = (to: number, duration: number, easing: "easeIn" | typeof settle) => {
    penRun?.stop();
    const held = heroPen();
    if (held !== null) {
      pen.set(held);
      return Promise.resolve({ finished: true });
    }
    penRun = Animated.timing(pen, { toValue: to, duration, easing });
    return penRun.start();
  };

  if (!still) {
    m.play({ keyframes: { opacity: [0, 1], scale: [0.9, 1] }, duration: dur.slower, easing: settle });
    void penTo(1, 1100, settle);
  }

  // Only the loops the shown mark uses run, at 30 fps at most; none with Reduce Motion.
  effect(() => {
    if (reduced()) {
      // Turned on mid-motion: the finished mark, at rest.
      penRun?.stop();
      pen.set(1);
      return;
    }
    const loops = markOf(shown()).loops;
    const run: CompositeAnimation[] = [];
    if (loops.includes("breath"))
      run.push(Animated.keyframes(breath, { keyframes: [0.5, 1, 0, 0.5], duration: 5200, easing: "easeInOut", iterations: "infinite", frameRate: IDLE_FPS }));
    if (loops.includes("spin"))
      run.push(Animated.keyframes(spin, { keyframes: [0, 1], duration: 150_000, easing: "linear", iterations: "infinite", frameRate: IDLE_FPS }));
    if (loops.includes("blink"))
      run.push(
        Animated.keyframes(blink, {
          keyframes: [
            { offset: 0, value: 1 },
            { offset: 0.5, value: 1, easing: "easeInOut" },
            { offset: 0.6, value: 0.18 },
            { offset: 0.9, value: 0.18, easing: "easeInOut" },
            { offset: 1, value: 1 },
          ],
          duration: 1200,
          iterations: "infinite",
          frameRate: IDLE_FPS,
        }),
      );
    for (const r of run) void r.start();
    return () => {
      for (const r of run) r.stop();
      breath.set(0.5);
      spin.set(0);
      blink.set(1);
    };
  });

  effect(() => {
    const held = heroPen();
    if (held === null) return;
    penRun?.stop();
    pen.set(held);
  });

  // A new harness: undraw on a small dip, then draw the new one in as the scale settles back.
  // Every change bumps `turn`, so only the latest pick lands, however fast the picks come.
  let turn = 0;
  let switching = false;
  const drawIn = () => {
    switching = false;
    // (Opaque too: a switch as the page opens takes over from the entrance, which was still fading in.)
    void m.play({ keyframes: { opacity: [1, 1], scale: [0.88, 1] }, spring: { stiffness: 220, damping: 18, mass: 1 } });
    void penTo(1, 820, settle);
  };
  effect(() => {
    const next = props.provider;
    const mine = ++turn;
    if (next === untracked(shown)) {
      // Back to the shown mark before it finished undrawing: draw it in again.
      if (switching) drawIn();
      return;
    }
    if (untracked(reduced)) return shown.set(next);
    switching = true;
    void m.play({ keyframes: { scale: [1, 0.88] }, spring });
    void penTo(0, dur.fast, "easeIn").then(() => {
      if (mine !== turn) return;
      shown.set(untracked(() => props.provider));
      drawIn();
    });
  });

  // The first character typed: a small nod.
  let wasEngaged = untracked(() => !!props.engaged);
  effect(() => {
    const now = !!props.engaged;
    const calm = untracked(reduced);
    // A switch owns the scale: a nod then would stop its spring short of 1.
    if (now && !wasEngaged && !calm && !switching)
      void m.play({ keyframes: { scale: [1, 1.07, 1], translateY: [0, -2, 0] }, duration: dur.slow, easing: settle });
    if (calm) energy.set(now ? 1 : 0);
    else void Animated.timing(energy, { toValue: now ? 1 : 0, duration: dur.slower, easing: settle }).start();
    wasEngaged = now;
  });

  cleanup(() => {
    penRun?.stop();
    m.stop();
  });

  // The animated numbers each mark reads, made once per harness (the canvas keeps reading them).
  const nodes = new Map<string, ReturnType<typeof build>>();
  const build = (p: string) => {
    const mark = markOf(p);
    const strokes = mark.strokes.map((s) => {
      const len = lengthOf(s.pts);
      const t = pen.interpolate({ inputRange: [s.span[0], s.span[1]], outputRange: [0, 1], easing: settle });
      const fade = t.interpolate({ inputRange: [0, 0.1], outputRange: [0, 1] });
      return { s, len, offset: t.interpolate({ inputRange: [0, 1], outputRange: [len, 0] }), alpha: s.cursor ? fade.mul(blink) : fade };
    });
    // Claude's rays: each grows from the centre, staggered round the burst; neighbours breathe in counter-phase.
    const swell = breath.interpolate({ inputRange: [0, 1], outputRange: [0.93, 1.05] });
    const ebb = breath.interpolate({ inputRange: [0, 1], outputRange: [1.05, 0.93] });
    const rays = RAYS.map((r, i) => {
      const a = -Math.PI / 2 + (i * Math.PI * 2) / RAYS.length + TILT[i];
      const grow = pen.interpolate({ inputRange: [i * 0.035, i * 0.035 + 0.55], outputRange: [0, 1], easing: settle });
      const reach = grow.mul(i % 2 ? ebb : swell).mul(r - RAY_IN);
      return {
        x0: C + Math.cos(a) * RAY_IN,
        y0: C + Math.sin(a) * RAY_IN,
        x1: reach.mul(Math.cos(a)).add(C + Math.cos(a) * RAY_IN),
        y1: reach.mul(Math.sin(a)).add(C + Math.sin(a) * RAY_IN),
        alpha: grow.interpolate({ inputRange: [0, 0.08], outputRange: [0, 1] }),
      };
    });
    const turnNode = spin.mul(Math.PI * 2).add(pen.interpolate({ inputRange: [0, 1], outputRange: [-0.6, 0] }));
    const float = breath.interpolate({ inputRange: [0, 1], outputRange: [0.7, -0.7] }).add(pen.interpolate({ inputRange: [0, 1], outputRange: [2.4, 0] }));
    const lift = breath.interpolate({ inputRange: [0, 1], outputRange: [1.2, -1.2] }).add(pen.interpolate({ inputRange: [0, 1], outputRange: [3, 0] }));
    const glow = pen
      .mul(breath.interpolate({ inputRange: [0, 1], outputRange: [0.66, 0.86] }))
      .mul(energy.interpolate({ inputRange: [0, 1], outputRange: [1, 1.16] }));
    return { mark, strokes, rays, turnNode, float, lift, glow };
  };
  const nodesOf = (p: string) => nodes.get(p) ?? (nodes.set(p, build(p)), nodes.get(p)!);

  const polyline = (c: CanvasRenderingContext2D, pts: Pt[]) => {
    c.beginPath();
    c.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) c.lineTo(pts[i][0], pts[i][1]);
    c.stroke();
  };

  const paint = (c: CanvasRenderingContext2D, width: number) => {
    const p = shown();
    const n = nodesOf(p);
    const color = n.mark.color();
    const dark = colorScheme() === "dark";
    c.scale(width / G, width / G);
    c.lineCap = "round";
    c.lineJoin = "round";
    c.strokeStyle = color;

    // A soft halo of the mark's colour behind the coloured marks, breathing with them (faint: no
    // tile). The monochrome marks have none: grey haze reads as dirt.
    if (p === "claude" || p === "pi" || p === "agy") {
      const halo = c.createRadialGradient(C, C, 0, C, C, 19.5);
      halo.addColorStop(0, withAlpha(color, p === "claude" ? 0.18 : dark ? 0.14 : 0.12));
      halo.addColorStop(1, withAlpha(color, 0));
      c.save();
      c.globalAlpha = n.glow;
      c.fillStyle = halo;
      c.beginPath();
      c.arc(C, C, 19.5, 0, Math.PI * 2);
      c.fill();
      c.restore();
    }

    if (p === "claude") {
      c.save();
      c.translate(C, C);
      c.rotate(n.turnNode);
      c.translate(-C, -C);
      c.lineWidth = n.mark.width;
      for (const r of n.rays) {
        c.globalAlpha = r.alpha;
        c.beginPath();
        c.moveTo(r.x0, r.y0);
        c.lineTo(r.x1, r.y1);
        c.stroke();
      }
      c.restore();
      return;
    }

    c.save();
    if (p === "pi" || p === "agy") c.translate(0, p === "agy" ? n.lift : n.float);
    c.lineWidth = n.mark.width;
    for (const st of n.strokes) {
      c.save();
      c.globalAlpha = st.alpha;
      c.setLineDash([st.len, st.len + 2]);
      c.lineDashOffset = st.offset;
      polyline(c, st.s.pts);
      c.restore();
    }
    c.restore();
  };

  return (
    <View style={{ pointerEvents: "none", width: size(), height: size(), ...m.style }} accessibilityElementsHidden>
      <Canvas style={{ pointerEvents: "none", width: size(), height: size() }} accessibilityElementsHidden draw={(c, { width }) => paint(c, width)} />
    </View>
  );
}
