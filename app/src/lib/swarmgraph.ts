// The swarm's graph worked out: where its members stand, the lines between them, where each name goes, and
// what a replay of the board has drawn so far. The shape is Alma's (MIT, github.com/yetone/alma): the coordinator in
// the middle, its workers on a ring, the user on top. No drawing here (features/SwarmGraph.tsx).
import type { SwarmPost } from "./core";

export const LEAD = "coordinator";
export const YOU = "you";

export interface GraphNode { name: string; x: number; y: number; r: number }
/** What went from one member to another: how often, and the last post of it (unknown while the board isn't here). */
export interface GraphEdge { from: string; to: string; n: number; last?: number }

const LABEL_H = 16;
const LABEL_MAX = 112;
/** From so many workers on, they stand on two rings. */
const TWO_RINGS = 17;
const INNER = 0.58;

/** Points spread evenly along an oval's edge from its top on, `shift` of a step further round. (By angle they would crowd
 * where a tall oval is narrow, which is where their names lie side by side.) */
function around(cx: number, cy: number, rx: number, ry: number, n: number, shift: number): [number, number][] {
  const STEPS = 360;
  const at = (i: number): [number, number] => {
    const t = -Math.PI / 2 + (2 * Math.PI * i) / STEPS;
    return [cx + rx * Math.cos(t), cy + ry * Math.sin(t)];
  };
  const run = [0];
  for (let i = 1, was = at(0); i <= STEPS; i++) {
    const p = at(i);
    run.push(run[i - 1]! + Math.hypot(p[0] - was[0], p[1] - was[1]));
    was = p;
  }
  const out: [number, number][] = [];
  for (let k = 0, i = 0; k < n; k++) {
    const want = (run[STEPS]! * (k + shift)) / n;
    while (run[i + 1]! < want) i++;
    out.push(at(i + (want - run[i]!) / (run[i + 1]! - run[i]! || 1)));
  }
  return out;
}
/** An oval's edge (Ramanujan). */
const rim = (a: number, b: number) => Math.PI * (3 * (a + b) - Math.sqrt((3 * a + b) * (a + 3 * b)));

/** The coordinator, the user when they are in it, and the workers in their order, clockwise from the top. In a room of `w`
 * by `h`; a big team's graph is taller than that (`tall`), and scrolls: nobody stands on anybody. */
export function ringNodes(workers: readonly string[], you: boolean, w: number, h: number): { nodes: GraphNode[]; tall: number } {
  const n = workers.length;
  const r = n > 24 ? 13 : 17;
  const top = (you ? 58 : 8) + LABEL_H + r;
  const foot = LABEL_H + r + 10;
  const room = Math.max(60, (h - top - foot) / 2);
  const rx = Math.max(56, Math.min(w / 2 - 46, room * 1.55));
  // Its own shape: it doesn't reach for the ends of a long narrow pane…
  let ry = Math.min(room, rx * (n < 7 ? 1.1 : 1.5));
  // … unless its members need the way round.
  const outer = n >= TWO_RINGS ? Math.ceil((n * 2) / 3) : n;
  const each = 2 * r + LABEL_H + 6;
  while (rim(rx, ry) < outer * each) ry += 8;
  const tall = Math.max(h, Math.ceil(top + 2 * ry + foot));
  const cx = w / 2;
  const cy = top + ry + (tall - top - foot - 2 * ry) / 2;
  // (Half a step on: the top is the user's.)
  const spots = [...around(cx, cy, rx, ry, outer, 0.5), ...around(cx, cy, rx * INNER, ry * INNER, n - outer, 0.25)];
  return {
    nodes: [
      { name: LEAD, x: cx, y: cy, r: 22 },
      ...(you ? [{ name: YOU, x: cx, y: Math.max(20, cy - ry - r - LABEL_H - 34), r: 16 }] : []),
      ...workers.map((name, i) => ({ name, x: spots[i]![0], y: spots[i]![1], r })),
    ],
    tall,
  };
}

export interface Curve { x0: number; y0: number; qx: number; qy: number; x1: number; y1: number }
/** The way a post takes: bent to its left, so the two directions between a pair run apart. */
export function curve(a: GraphNode, b: GraphNode): Curve {
  const dx = b.x - a.x, dy = b.y - a.y;
  const l = Math.hypot(dx, dy) || 1;
  const ux = dx / l, uy = dy / l;
  const x0 = a.x + ux * (a.r + 3), y0 = a.y + uy * (a.r + 3);
  const x1 = b.x - ux * (b.r + 4), y1 = b.y - uy * (b.r + 4);
  const bend = l * 0.14;
  return { x0, y0, qx: (x0 + x1) / 2 + uy * bend, qy: (y0 + y1) / 2 - ux * bend, x1, y1 };
}
/** A point of it, 0 to 1. */
export function along(c: Curve, t: number): [number, number] {
  const u = 1 - t;
  return [u * u * c.x0 + 2 * u * t * c.qx + t * t * c.x1, u * u * c.y0 + 2 * u * t * c.qy + t * t * c.y1];
}

/** About how wide a name is at 12 pt. */
export function nameWidth(name: string): number {
  let w = 0;
  for (const ch of name) w += ch.codePointAt(0)! > 0x2e80 ? 12 : /[iljtfr.\-1 ]/.test(ch) ? 4.6 : /[mwMW]/.test(ch) ? 10 : 7;
  return Math.min(LABEL_MAX, Math.ceil(w) + 2);
}
export interface Spot { x: number; y: number; w: number; /** A line runs through it all the same. */ crossed: boolean; /** There is no room for it: it shows when its member is pointed at. */ hidden: boolean }
/** Where each name goes: under, beside or over its disc, on the side away from the middle, where the fewest lines run. */
export function nameSpots(nodes: readonly GraphNode[], edges: readonly { from: string; to: string }[], w: number, tall: number): Map<string, Spot> {
  const by = new Map(nodes.map((n) => [n.name, n]));
  const steps = nodes.length > 20 ? 10 : 18;
  const dots: number[] = [];
  for (const e of edges) {
    const a = by.get(e.from), b = by.get(e.to);
    if (!a || !b || a === b) continue;
    const c = curve(a, b);
    for (let i = 0; i <= steps; i++) dots.push(...along(c, i / steps));
  }
  const mid = by.get(LEAD) ?? { x: w / 2, y: tall / 2 };
  const out = new Map<string, Spot>();
  for (const n of nodes) {
    // (The user's disc says it.)
    if (n.name === YOU) continue;
    const lw = nameWidth(n.name);
    const l = Math.hypot(n.x - mid.x, n.y - mid.y);
    const ax = l > 1 ? (n.x - mid.x) / l : 0, ay = l > 1 ? (n.y - mid.y) / l : 0;
    let best = Infinity;
    for (const [ux, uy, x, y] of [
      [0, 1, n.x - lw / 2, n.y + n.r + 4],
      [1, 0, n.x + n.r + 6, n.y - LABEL_H / 2],
      [-1, 0, n.x - n.r - 6 - lw, n.y - LABEL_H / 2],
      [0, -1, n.x - lw / 2, n.y - n.r - 4 - LABEL_H],
    ] as const) {
      let cost = 3 * (1 - (ax * ux + ay * uy));
      let crossed = false, hidden = false;
      if (x < 3 || y < 2 || x + lw > w - 3 || y + LABEL_H > tall - 2) (cost += 1000), (hidden = true);
      for (const m of nodes) {
        if (m === n) continue;
        const ex = Math.max(x - m.x, 0, m.x - x - lw), ey = Math.max(y - m.y, 0, m.y - y - LABEL_H);
        if (ex * ex + ey * ey < (m.r + 2) * (m.r + 2)) (cost += 200), (hidden = true);
      }
      for (const o of out.values()) if (!o.hidden && x < o.x + o.w + 3 && o.x < x + lw + 3 && y < o.y + LABEL_H && o.y < y + LABEL_H) (cost += 200), (hidden = true);
      if (cost >= best) continue;
      for (let i = 0; i < dots.length; i += 2) if (dots[i]! > x - 3 && dots[i]! < x + lw + 3 && dots[i + 1]! > y - 1 && dots[i + 1]! < y + LABEL_H + 1) (cost += 4), (crossed = true);
      if (cost < best) (best = cost), out.set(n.name, { x, y, w: lw, crossed, hidden });
    }
  }
  return out;
}

/** The swarm's links, with when each was last used, as far as the board tells. */
export function edgesNow(links: readonly { from: string; to: string; n: number }[], posts: readonly SwarmPost[]): GraphEdge[] {
  const last = new Map<string, number>();
  for (const p of posts) for (const t of p.to) last.set(`${p.from} ${t}`, p.seq);
  return links.map((l) => ({ ...l, last: last.get(`${l.from} ${l.to}`) }));
}
/** What the first `n` posts of the board drew. */
export function edgesOf(posts: readonly SwarmPost[], n: number): GraphEdge[] {
  const by = new Map<string, GraphEdge>();
  for (const p of posts.slice(0, n)) {
    for (const to of p.to) {
      const k = `${p.from} ${to}`;
      const e = by.get(k);
      if (e) e.n++, (e.last = p.seq);
      else by.set(k, { from: p.from, to, n: 1, last: p.seq });
    }
  }
  return [...by.values()];
}
/** How much of a line shows, by how long ago it was used: 1 for the board's last post (`top`), down to 0, 24 posts back. */
export const freshness = (e: GraphEdge, top: number) => (e.last === undefined ? 0.4 : Math.max(0, Math.min(1, 1 - (top - e.last) / 24)));
/** 1 to 3 pt: how many posts went that way. */
export const weight = (n: number) => 1 + Math.min(2, Math.log2(Math.max(1, n)) * 0.6);

/** A replay's step in ms: four posts a second, and a long board in about a minute. */
export const replayStep = (posts: number) => Math.max(120, Math.min(260, 60_000 / Math.max(1, posts)));
/** How long a post is on its way. */
export const FLIGHT_MS = 900;
