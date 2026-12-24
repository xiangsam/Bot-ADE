// Where the parts of an architecture map are drawn. Areas stand in rows, those that use others above
// what they use, so arrows run down; the blocks of an area keep the map's order. Pure: no signals.
import type { ArchBlock } from "./arch";

export interface Box { x: number; y: number; w: number; h: number }
export interface AreaTie { from: string; to: string; both: boolean; n: number; /** Told by the map alone: no import shows it. */ told: boolean }
export interface ArchPlan { rows: string[][]; ties: AreaTie[] }
/** One row of areas. `ways`: where a line can pass down through it, between tiles; `around`: between
 * areas or beside them all. */
interface Row { top: number; foot: number; ways: number[]; around: number[] }
/** Where a tile or an area stands: its row, whether nothing of its area is above or below it in its
 * column, the gaps beside it, and where its area's title ends (no line runs through words). */
interface Place { box: Box; row: number; area: string; first: boolean; last: boolean; left: number; right: number; title: number }
export interface ArchLayout {
  height: number;
  areas: Map<string, Box>;
  tiles: Map<string, Box>;
  /** The areas of one line of blocks, with room under them for arrows between their own. */
  open: Set<string>;
  rows: Row[];
  places: Map<string, Place>;
  areaPlaces: Map<string, Place>;
}
type Ties = Pick<ArchBlock, "id" | "area" | "links" | "uses">;

export const TILE_H = 44;
const GAP = 8;
/** Between columns: a line and its head pass here. */
const COL = 16;
const TILE_MIN = 130;
const TILE_MAX = 190;
const EDGE = 24;
const PAD = 14;
const FOOT = 18;
export const HEAD = 30;
const BETWEEN = 20;
const ROW_GAP = 44;
/** A title's width, as near as can be told without measuring it. */
export const titleWidth = (name: string) => 12 + [...name].reduce((n, c) => n + (c.charCodeAt(0) > 0x2e80 ? 11.5 : 6.6), 0) + 6;

/** How many ties each area has to each other one. */
function counts(areas: string[], blocks: Ties[]) {
  const of = new Map(blocks.map((b) => [b.id, b.area]));
  const n = new Map<string, number>();
  for (const b of blocks)
    for (const t of [...b.links, ...b.uses]) {
      const to = of.get(t.id);
      if (to && to !== b.area) n.set(`${b.area}\0${to}`, (n.get(`${b.area}\0${to}`) ?? 0) + 1);
    }
  return (a: string, b: string) => n.get(`${a}\0${b}`) ?? 0;
}

/** Which area stands in which row, and the arrows between areas. An arrow that a way through others
 * says already is left out: the ties themselves show on their blocks. */
export function planAreas(areas: string[], blocks: Ties[]): ArchPlan {
  const w = counts(areas, blocks);
  const seen = counts(areas, blocks.map((b) => ({ ...b, uses: [] })));
  const told = (a: string, b: string) => !seen(a, b) && !seen(b, a);
  // The order with the fewest ties running up, starting from the map's own.
  let order = [...areas];
  const up = (o: string[]) => o.reduce((s, b, j) => s + o.slice(0, j).reduce((t, a) => t + w(b, a), 0), 0);
  let best = up(order);
  for (let better = best > 0; better; ) {
    better = false;
    for (let i = 0; i < order.length; i++)
      for (let j = 0; j < order.length; j++) {
        if (i === j) continue;
        const o = [...order];
        o.splice(j, 0, ...o.splice(i, 1));
        const c = up(o);
        if (c < best) (order = o), (best = c), (better = true);
      }
  }
  const row = new Map(order.map((a) => [a, 0]));
  order.forEach((a, i) => {
    for (const b of order.slice(i + 1)) if (w(a, b)) row.set(b, Math.max(row.get(b)!, row.get(a)! + 1));
  });
  // What has no ties at all goes last, not among those everything starts from.
  const last = Math.max(0, ...row.values());
  for (const a of areas) if (areas.length > 1 && !areas.some((b) => w(a, b) || w(b, a))) row.set(a, last);
  const rows: string[][] = [];
  for (const a of areas) (rows[row.get(a)!] ??= []).push(a);
  // Beside each other as what they are tied to above: fewer arrows cross.
  const at = new Map<string, number>();
  const put = (r: string[]) => r.forEach((a, i) => at.set(a, (i + 0.5) / r.length));
  put(rows[0] ?? []);
  for (const r of rows.slice(1)) {
    const mid = new Map(
      r.map((a, i) => {
        const above = [...at.keys()].filter((b) => w(b, a));
        const n = above.reduce((s, b) => s + w(b, a), 0);
        return [a, n ? above.reduce((s, b) => s + at.get(b)! * w(b, a), 0) / n : (i + 0.5) / r.length];
      }),
    );
    r.sort((a, b) => mid.get(a)! - mid.get(b)!);
    put(r);
  }
  const reach = (from: string, to: string, seen = new Set<string>()): boolean =>
    order.some((m) => order.indexOf(m) > order.indexOf(from) && order.indexOf(m) <= order.indexOf(to) && w(from, m) > 0 && !seen.has(m) && (m === to || (seen.add(m), reach(m, to, seen))));
  const ties: AreaTie[] = [];
  order.forEach((a, i) => {
    for (const b of order.slice(i + 1)) {
      const down = w(a, b), back = w(b, a);
      const round = order.some((m) => m !== a && m !== b && order.indexOf(m) > i && order.indexOf(m) < order.indexOf(b) && w(a, m) > 0 && reach(m, b));
      if (down && !round) ties.push({ from: a, to: b, both: back > 0, n: down + back, told: told(a, b) });
      else if (back) ties.push({ from: b, to: a, both: false, n: back, told: !seen(b, a) });
    }
  });
  return { rows, ties };
}

export function layOut(plan: ArchPlan, blocks: Pick<ArchBlock, "id" | "area">[], width: number): ArchLayout {
  const of = (a: string) => blocks.filter((b) => b.area === a);
  const out: ArchLayout = { height: 0, areas: new Map(), tiles: new Map(), open: new Set(), rows: [], places: new Map(), areaPlaces: new Map() };
  let y = EDGE - 6;
  const draw = (row: string[]): void => {
    const n = row.map((a) => Math.max(1, of(a).length));
    const room = width - 2 * EDGE - BETWEEN * (row.length - 1) - row.length * (2 * PAD - COL);
    const cols = (deep: number) => n.map((x) => Math.ceil(x / deep));
    const sum = (c: number[]) => c.reduce((s, x) => s + x, 0);
    const most = Math.max(...n);
    let deep = 1;
    while (deep < most && sum(cols(deep)) * (TILE_MIN + COL) > room) deep++;
    // Too many to stand side by side in this width: two rows of them.
    if (row.length > 1 && sum(cols(deep)) * (TILE_MIN + COL) > room) {
      const half = Math.ceil(row.length / 2);
      return draw(row.slice(0, half)), draw(row.slice(half));
    }
    const c = cols(deep);
    const tile = Math.max(60, Math.min(TILE_MAX, Math.floor(room / sum(c)) - COL));
    const wide = c.map((x) => x * (tile + COL) - COL + 2 * PAD);
    const lines = Math.max(...n.map((x, i) => Math.ceil(x / c[i]!)));
    const h = HEAD + lines * (TILE_H + GAP) - GAP + FOOT;
    let x = Math.max(EDGE, Math.floor((width - wide.reduce((s, v) => s + v, 0) - BETWEEN * (row.length - 1)) / 2));
    const at = out.rows.length;
    const ways: number[] = [];
    const around = [x - EDGE / 2];
    row.forEach((a, i) => {
      const box = { x, y, w: wide[i]!, h };
      const title = x + titleWidth(a);
      out.areas.set(a, box);
      out.areaPlaces.set(a, { box, row: at, area: a, first: true, last: true, left: x, right: x + box.w, title: 0 });
      if (n[i]! <= c[i]!) out.open.add(a);
      const mine = of(a);
      mine.forEach((b, k) => {
        const col = k % c[i]!, line = Math.floor(k / c[i]!);
        const t = { x: x + PAD + col * (tile + COL), y: y + HEAD + line * (TILE_H + GAP), w: tile, h: TILE_H };
        out.tiles.set(b.id, t);
        out.places.set(b.id, { box: t, row: at, area: a, first: line === 0, last: k + c[i]! >= mine.length, left: col ? t.x - COL / 2 : x + 6, right: col < c[i]! - 1 ? t.x + tile + COL / 2 : x + box.w - 6, title });
      });
      for (let k = 1; k < c[i]!; k++) {
        const w = x + PAD + k * (tile + COL) - COL / 2;
        if (w > title + 4) ways.push(w);
      }
      x += box.w;
      around.push(i < row.length - 1 ? x + BETWEEN / 2 : x + EDGE / 2);
      x += BETWEEN;
    });
    out.rows.push({ top: y, foot: y + h, ways: [...ways, ...around], around });
    y += h + ROW_GAP;
  };
  plan.rows.forEach((r) => r?.length && draw(r));
  out.height = y - ROW_GAP + EDGE;
  return out;
}

export type Point = [number, number];
export interface Wire { from: string; to: string; /** Lines of one group may share a way: they have an end in common. */ group: string; /** Joins no other at its end. */ alone?: boolean }

/** The way of each arrow, in straight runs: out of its block, along the space between rows, down
 * through gaps, never behind a tile that isn't its end or through a title. Lines that start at the
 * same block share a trunk; others run beside each other. */
export function route<T extends Wire>(wires: T[], lay: ArchLayout, kind: "tiles" | "areas"): { wire: T; points: Point[] }[] {
  const places = kind === "tiles" ? lay.places : lay.areaPlaces;
  const list = wires.filter((w) => w.from !== w.to && places.has(w.from) && places.has(w.to));
  type End = { at: Place; edge: "top" | "foot" | "side"; x: number; way?: number };
  type Run = { id: string; a: number; b: number; group: string; set: (shift: number) => void };
  const runs: Run[] = [];
  /** Where on its top or foot each group meets a block: shared out, in the order of where it goes. */
  const meets = new Map<string, Map<string, { sum: number; n: number }>>();
  const mid = (p: Place) => p.box.x + p.box.w / 2;
  const range = (p: Place, edge: "top" | "foot"): [number, number] => {
    const from = p.box.x + 10, to = p.box.x + p.box.w - 10;
    return edge === "top" && p.title ? [Math.max(from, p.title + 6), to] : [from, to];
  };
  const edgeOf = (p: Place, down: boolean, toward: number): { edge: "top" | "foot" | "side"; way?: number } => {
    if (down ? p.last : p.first && range(p, "top")[1] - range(p, "top")[0] > 24) return { edge: down ? "foot" : "top" };
    const sides = [p.left, p.right].filter((x) => down || !p.title || x < p.box.x || x > p.title + 4);
    const free = sides.filter((x) => down || x > p.title + 4 || x < p.box.x - PAD / 2 + 1);
    const ok = free.length ? free : sides.length ? sides : [p.right];
    return { edge: "side", way: ok.reduce((m, x) => (Math.abs(x - toward) < Math.abs(m - toward) ? x : m)) };
  };
  const into = (w: T) => (w.alone ? `<${w.group}` : `<${w.to}`);
  const drafts = list.map((w) => {
    const a = places.get(w.from)!, b = places.get(w.to)!;
    const own = kind === "tiles" && a.area === b.area && lay.open.has(a.area);
    const down = a.row <= b.row;
    const s = edgeOf(a, down, mid(b)), t = edgeOf(b, a.row >= b.row, mid(a));
    const meet = (id: string, e: { edge: string }, g: string, x: number) => {
      if (e.edge === "side") return;
      const k = `${id}\0${e.edge}`;
      const m = meets.get(k) ?? meets.set(k, new Map()).get(k)!;
      const v = m.get(g) ?? m.set(g, { sum: 0, n: 0 }).get(g)!;
      v.sum += x;
      v.n++;
    };
    meet(w.from, s, `>${w.group}`, mid(b));
    meet(w.to, t, into(w), mid(a));
    return { w, a, b, own, s, t };
  });
  const meetAt = (id: string, p: Place, e: { edge: "top" | "foot" | "side"; way?: number }, g: string): number => {
    if (e.edge === "side") return e.way!;
    const groups = [...meets.get(`${id}\0${e.edge}`)!].sort((x, y) => x[1].sum / x[1].n - y[1].sum / y[1].n);
    const [from, to] = range(p, e.edge);
    return from + ((to - from) * (groups.findIndex(([k]) => k === g) + 1)) / (groups.length + 1);
  };
  const made = drafts.map(({ w, a, b, own, s, t }) => {
    const start: End = { at: a, ...s, x: meetAt(w.from, a, s, `>${w.group}`) };
    const end: End = { at: b, ...t, x: meetAt(w.to, b, t, into(w)) };
    // The spaces between rows it runs along, and where it goes down (or up) between them.
    const xs = [start.x];
    const spaces: number[] = [];
    if (a.row === b.row) spaces.push(a.row);
    else {
      const step = b.row > a.row ? 1 : -1;
      for (let r = a.row; r !== b.row; r += step) {
        spaces.push(step > 0 ? r : r - 1);
        const next = r + step;
        if (next !== b.row) {
          const from = xs.at(-1)!;
          const ways = kind === "tiles" ? lay.rows[next]!.ways : lay.rows[next]!.around;
          xs.push(ways.reduce((m, x) => (Math.abs(x - from) + Math.abs(x - end.x) < Math.abs(m - from) + Math.abs(m - end.x) ? x : m)));
        }
      }
    }
    xs.push(end.x);
    const ys = spaces.map((r) => (own ? a.box.y + a.box.h + 11 : lay.rows[r]!.foot + (r === lay.rows.length - 1 ? 9 : ROW_GAP / 2)));
    // What each run along a space or down a gap overlaps with is settled once all are known.
    spaces.forEach((r, k) => Math.abs(xs[k]! - xs[k + 1]!) > 0.5 && runs.push({ id: own ? `own ${a.area}` : `row ${r}`, a: Math.min(xs[k]!, xs[k + 1]!), b: Math.max(xs[k]!, xs[k + 1]!), group: w.group, set: (n) => (ys[k]! += own ? Math.min(3, n) * 1.5 : n * 5) }));
    xs.forEach((x, k) => {
      const first = k === 0, last = k === xs.length - 1;
      if ((first && start.edge !== "side") || (last && end.edge !== "side")) return;
      const y1 = first ? a.box.y : last ? b.box.y : lay.rows[a.row + (b.row > a.row ? k : -k)]!.top;
      const y2 = first ? lay.rows[a.row]!.foot : last ? lay.rows[b.row]!.foot : lay.rows[a.row + (b.row > a.row ? k : -k)]!.foot;
      runs.push({ id: `way ${Math.round(x)}`, a: y1, b: y2, group: w.group, set: (n) => (xs[k]! += Math.max(-2, Math.min(2, n)) * 3) });
    });
    return { w, start, end, xs, ys };
  });
  // Side by side where they would lie on each other: 0, 1, −1, 2, … from the middle.
  const lanes = new Map<string, { a: number; b: number; group: string }[][]>();
  for (const r of runs.sort((p, q) => p.a - q.a || q.b - p.b)) {
    const l = lanes.get(r.id) ?? lanes.set(r.id, []).get(r.id)!;
    let k = l.findIndex((x) => x.some((o) => o.group === r.group) && x.every((o) => o.group === r.group || o.b + 4 < r.a || r.b + 4 < o.a));
    if (k < 0) k = l.findIndex((x) => x.every((o) => o.group === r.group || o.b + 4 < r.a || r.b + 4 < o.a));
    if (k < 0) k = l.push([]) - 1;
    l[k]!.push(r);
    const n = Math.min(k, 6);
    r.set(n % 2 ? (n + 1) / 2 : -n / 2);
  }
  return made.map(({ w, start, end, xs, ys }) => {
    const pts: Point[] = [];
    const tip = (e: End, x: number): Point[] => {
      const { box } = e.at;
      if (e.edge === "foot") return [[x, box.y + box.h]];
      if (e.edge === "top") return [[x, box.y]];
      const y = box.y + box.h / 2;
      return [[x < box.x ? box.x : box.x + box.w, y], [x, y]];
    };
    pts.push(...tip(start, xs[0]!));
    ys.forEach((y, k) => pts.push([xs[k]!, y], [xs[k + 1]!, y]));
    pts.push(...tip(end, xs.at(-1)!).reverse());
    // Without points that turn nothing.
    const kept: Point[] = [];
    for (const p of pts) {
      const [q, o] = [kept.at(-1), kept.at(-2)];
      if (q && Math.abs(q[0] - p[0]) < 0.5 && Math.abs(q[1] - p[1]) < 0.5) continue;
      if (q && o && ((Math.abs(o[0] - q[0]) < 0.5 && Math.abs(q[0] - p[0]) < 0.5) || (Math.abs(o[1] - q[1]) < 0.5 && Math.abs(q[1] - p[1]) < 0.5))) kept.pop();
      kept.push(p);
    }
    return { wire: w, points: kept };
  });
}
