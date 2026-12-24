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
  /** The middle of each gap between columns, the first and last beside them all. */
  gutters: number[];
  rows: Row[];
  places: Map<string, Place>;
  areaPlaces: Map<string, Place>;
}
type Ties = Pick<ArchBlock, "id" | "area" | "links" | "uses">;

export const TILE_H = 44;
const GAP = 8;
/** Between columns, of one area or two: lines pass here side by side. */
const COL = 26;
const TILE_MIN = 130;
const TILE_MAX = 210;
const EDGE = 26;
const PAD = 5;
const FOOT = 18;
export const HEAD = 30;
const ROW_GAP = 44;
/** How far from the middle of a gap each of the two lines of a chosen block runs: clear of the other,
 * and of the edge of a band beside it (COL / 2 - PAD from the middle). */
const LANE = 4;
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

/** Whether a name needs a second line in a tile this wide (12 pt, as near as can be told). */
const long = (name: string, tile: number) => [...name].reduce((n, c) => n + (c.charCodeAt(0) > 0x2e80 ? 12 : 6.2), 0) > tile - 22;

/** Every tile stands on one grid, whatever its area: the gaps between columns run straight down the
 * whole drawing, so a line passes rows without turning. An area takes as many columns as it needs. */
export function layOut(plan: ArchPlan, blocks: Pick<ArchBlock, "id" | "area" | "name">[], width: number): ArchLayout {
  const of = (a: string) => blocks.filter((b) => b.area === a);
  const count = (a: string) => Math.max(1, of(a).length);
  const out: ArchLayout = { height: 0, areas: new Map(), tiles: new Map(), open: new Set(), gutters: [], rows: [], places: new Map(), areaPlaces: new Map() };
  const sum = (c: number[]) => c.reduce((s, x) => s + x, 0);
  const room = Math.max(TILE_MIN, width - 2 * EDGE);
  const fit = Math.max(1, Math.floor((room + COL) / (TILE_MIN + COL)));
  // Each row's areas and their columns: as few lines as fit; too many areas for the width are two rows.
  const rows: { areas: string[]; cols: number[] }[] = [];
  const split = (row: string[]): void => {
    const n = row.map(count);
    let deep = 1;
    const cols = () => n.map((x) => Math.ceil(x / deep));
    while (deep < Math.max(...n) && sum(cols()) > fit) deep++;
    if (row.length > 1 && sum(cols()) > fit) {
      const half = Math.ceil(row.length / 2);
      return split(row.slice(0, half)), split(row.slice(half));
    }
    rows.push({ areas: row, cols: cols() });
  };
  plan.rows.forEach((r) => r?.length && split(r));
  const N = Math.max(1, ...rows.map((r) => sum(r.cols)));
  const tile = Math.max(60, Math.min(TILE_MAX, Math.floor((room + COL) / N) - COL));
  const step = tile + COL;
  const left = Math.max(EDGE, Math.floor((width - N * step + COL) / 2));
  out.gutters = Array.from({ length: N + 1 }, (_, k) => left + k * step - COL / 2);
  let y = EDGE;
  rows.forEach(({ areas, cols }, at) => {
    // A row is a band as wide as the others: the columns to spare go to the areas with the most blocks each.
    const span = [...cols];
    for (let k = sum(span); k < N; k++) {
      const each = areas.map((a, i) => count(a) / span[i]!);
      span[each.indexOf(Math.max(...each))]!++;
    }
    const lines = Math.max(...areas.map((a, i) => Math.ceil(count(a) / span[i]!)));
    const tall = blocks.some((b) => areas.includes(b.area) && long(b.name, tile)) ? TILE_H + 15 : TILE_H;
    const h = HEAD + lines * (tall + GAP) - GAP + FOOT;
    let col = 0;
    const inside = new Set<number>(), shut = new Set<number>();
    areas.forEach((a, i) => {
      const n = span[i]!, x = left + col * step;
      // (Evenly: 4 and 4, not 5 and 3.)
      const c = Math.max(1, Math.ceil(count(a) / Math.ceil(count(a) / n)));
      const box = { x: x - PAD, y, w: n * step - COL + 2 * PAD, h };
      const title = box.x + titleWidth(a);
      const mine = of(a);
      out.areas.set(a, box);
      out.areaPlaces.set(a, { box, row: at, area: a, first: true, last: true, left: out.gutters[col]!, right: out.gutters[col + n]!, title: 0 });
      if (mine.length <= c) out.open.add(a);
      mine.forEach((b, k) => {
        const on = k % c, line = Math.floor(k / c);
        const t = { x: x + on * step, y: y + HEAD + line * (tall + GAP), w: tile, h: tall };
        out.tiles.set(b.id, t);
        out.places.set(b.id, { box: t, row: at, area: a, first: line === 0, last: k + c >= mine.length, left: out.gutters[col + on]!, right: out.gutters[col + on + 1]!, title });
      });
      for (let k = 1; k < n; k++) {
        inside.add(col + k);
        if (out.gutters[col + k]! <= title + LANE + 2) shut.add(col + k);
      }
      col += n;
    });
    out.rows.push({ top: y, foot: y + h, ways: out.gutters.filter((_, k) => !shut.has(k)), around: out.gutters.filter((_, k) => !inside.has(k)) });
    y += h + ROW_GAP;
  });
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
    const ys = spaces.map((r) => (own ? a.box.y + a.box.h + 10 : lay.rows[r]!.foot + (r === lay.rows.length - 1 ? 9 : ROW_GAP / 2)));
    // What each run along a space or down a gap overlaps with is settled once all are known.
    spaces.forEach((r, k) => Math.abs(xs[k]! - xs[k + 1]!) > 0.5 && runs.push({ id: own ? `own ${a.area}` : `row ${r}`, a: Math.min(xs[k]!, xs[k + 1]!), b: Math.max(xs[k]!, xs[k + 1]!), group: w.group, set: (n) => (ys[k]! += own ? Math.max(-2, Math.min(3, n)) * 2.5 : n * 5) }));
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
    return { wire: w, points: straight(pts) };
  });
}

export interface Branch { from: string; to: string; points: Point[] }

/** The ties of one block, however many: one line out of it that branches to all it uses, and one into
 * it that gathers all that use it. Each goes along the gaps between rows and down one gap between
 * columns, so every branch lies on its trunk until it turns off; the two keep to lanes of their own. */
export function star(id: string, uses: string[], users: string[], lay: ArchLayout): Branch[] {
  const me = lay.places.get(id);
  if (!me) return [];
  const mid = (p: Place) => p.box.x + p.box.w / 2;
  /** The gap a line meets this block through: over its row or under it. */
  type Meet = { x: number; channel: number; tail: Point[] };
  const meet = (p: Place, above: boolean, lane: number, toward: number): Meet => {
    const { box } = p, channel = above ? p.row - 1 : p.row;
    if (above ? p.first : p.last) {
      const x = above ? Math.max(mid(p) + lane, p.title + 8) : mid(p) + lane;
      if (x <= box.x + box.w - 10) return { x, channel, tail: [[x, above ? box.y : box.y + box.h]] };
    }
    // Through the gap beside it: not one its area's title runs into, on the way down.
    const open = [p.left, p.right].filter((g) => !above || !inside(p, g) || g > p.title + LANE + 2);
    const side = (open.length ? open : [p.right]).reduce((m, g) => (Math.abs(g - toward) < Math.abs(m - toward) ? g : m));
    const y = box.y + box.h / 2 + lane;
    return { x: side + lane, channel, tail: [[side + lane, y], [side < box.x ? box.x : box.x + box.w, y]] };
  };
  const inside = (p: Place, x: number) => {
    const a = lay.areas.get(p.area)!;
    return x > a.x && x < a.x + a.w;
  };
  const along = (c: number, lane: number) => (c < 0 ? lay.rows[0]!.top - EDGE / 2 : lay.rows[c]!.foot + (c === lay.rows.length - 1 ? EDGE / 2 : ROW_GAP / 2)) + lane;
  let taken = -1;
  const tree = (ids: string[], out: boolean): Branch[] => {
    const ends = ids.flatMap((x) => (x !== id && lay.places.has(x) ? [{ id: x, p: lay.places.get(x)! }] : []));
    if (!ends.length) return [];
    const lane = out ? LANE : -LANE;
    // Out at the foot and in at the top, as arrows run down; the other way when all of them are there.
    const above = out ? ends.every((e) => e.p.row < me.row) : !ends.every((e) => e.p.row > me.row);
    const root = meet(me, above, lane, ends.reduce((s, e) => s + mid(e.p), 0) / ends.length);
    const leaves = ends.map((e) => ({ id: e.id, m: meet(e.p, out ? e.p.row > me.row : e.p.row >= me.row, lane, mid(me)) }));
    const all = [root, ...leaves.map((l) => l.m)];
    const channels = [...new Set(all.map((m) => m.channel))].sort((a, b) => a - b);
    let trunk = 0;
    if (channels.length > 1) {
      const passed = lay.rows.slice(channels[0]! + 1, channels.at(-1)! + 1);
      const cost = (g: number) =>
        channels.reduce((s, c) => {
          const xs = [g + lane, ...all.filter((m) => m.channel === c).map((m) => m.x)];
          return s + Math.max(...xs) - Math.min(...xs);
        }, g === taken ? 40 : 0);
      trunk = lay.gutters.filter((g) => passed.every((r) => r.ways.includes(g))).reduce((m, g) => (cost(g) < cost(m) ? g : m));
      taken = trunk;
    }
    return leaves.map(({ id: other, m }) => {
      const pts: Point[] = [...[...root.tail].reverse(), [root.x, along(root.channel, lane)]];
      if (m.channel !== root.channel) pts.push([trunk + lane, along(root.channel, lane)], [trunk + lane, along(m.channel, lane)]);
      pts.push([m.x, along(m.channel, lane)], ...m.tail);
      const points = straight(pts);
      return out ? { from: id, to: other, points } : { from: other, to: id, points: points.reverse() };
    });
  };
  return [...tree(uses, true), ...tree(users, false)];
}

/** Without points that turn nothing. */
function straight(pts: Point[]): Point[] {
  const kept: Point[] = [];
  for (const p of pts) {
    const [q, o] = [kept.at(-1), kept.at(-2)];
    if (q && Math.abs(q[0] - p[0]) < 0.5 && Math.abs(q[1] - p[1]) < 0.5) continue;
    if (q && o && ((Math.abs(o[0] - q[0]) < 0.5 && Math.abs(q[0] - p[0]) < 0.5) || (Math.abs(o[1] - q[1]) < 0.5 && Math.abs(q[1] - p[1]) < 0.5))) kept.pop();
    kept.push(p);
  }
  return kept;
}
