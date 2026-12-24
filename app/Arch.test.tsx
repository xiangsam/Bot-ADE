import { expect, open, test, type App } from "nsh/test";
import { layOut, planAreas, route, titleWidth, type ArchLayout, type Box, type Point } from "./src/lib/archlayout";
import { SHEPHERD } from "./test/shepherd-map";

const OPTS = { platform: "macos", width: 1280, height: 780 } as const;
const read = (app: App, k: string) => JSON.parse(app.texts().find((t) => t.startsWith(`${k}: `))!.slice(k.length + 2));
const pick = async (app: App, title: string) => {
  await app.waitUntil(() => app.texts().includes(title));
  await app.press(`text:${title} >> nth=0`);
};
const show = async (app: App, title: string) => {
  await pick(app, title);
  await app.press("label:/^Architecture of/");
};

test("the page belongs to the workspace: from its row, over the chat, and back; no button on the agent", async () => {
  const app = await open("test/ArchHarness.tsx", OPTS);
  await pick(app, "Fix the login form");
  expect(app.shows("label:Show Architecture")).toBe(false);
  await app.press("label:/^Architecture of/");
  await app.waitFor("text:Storefront");
  expect(read(app, "page")).toBe("/home/ade/app");
  expect(app.shows("label:/^Message/")).toBe(false);
  // Another workspace chosen: its map, read on its machine.
  await app.press("label:/^Workspace app on buildbox/");
  await app.waitFor("text:No architecture of app yet");
  expect(read(app, "page")).toMatch(/^buildbox:/);
  // The agent whose chat lies under it, pressed again: the chat.
  await app.press("label:All workspaces");
  await pick(app, "Fix the login form");
  await app.waitUntil(() => read(app, "page") === null);
  await app.waitFor("label:/^Message/");
});

test("the diagram: what changed is marked; a block chosen shows its ties and starts a change with whom you pick", async () => {
  const app = await open("test/ArchHarness.tsx", OPTS);
  await show(app, "Fix the login form");
  await app.waitFor("text:3 of 11 blocks · +96 −24");
  expect(app.shows("label:Payments, 12 lines added, 3 removed, to fix in the map")).toBe(true);
  expect(app.shows("label:Returns, New")).toBe(true);
  await app.press("label:Cart, 84 lines added, 21 removed");
  await app.waitFor("text:What is being bought, until it is paid for.");
  // Checkout and Goods it uses; Payments uses it, as their code says.
  expect(app.shows("label:Goods, used by Cart")).toBe(true);
  expect(app.shows("label:Payments, 12 lines added, 3 removed, to fix in the map, uses Cart")).toBe(true);
  expect(app.shows("label:Goods. src/cart/lines.ts")).toBe(true);
  expect(app.shows("label:Payments. src/payments/refund.ts")).toBe(true);
  expect(app.shows("label:src/cart/undo.ts, 24 lines added, 0 removed")).toBe(true);
  // An agent that is here: into its message field, to finish.
  await app.press("label:Change…");
  await app.chooseMenuItem("Fix the login form");
  await app.waitUntil(() => read(app, "page") === null);
  expect(read(app, "draft")).toBe("Change Cart (src/cart/**): ");
  expect(read(app, "sends")).toEqual([]);
  // A new one: the start screen, for this folder.
  await app.press("label:/^Architecture of/");
  await app.press("label:Change…");
  await app.chooseMenuItem("New Agent");
  await app.waitUntil(() => read(app, "empty") === "Change Cart (src/cart/**): ");
  expect(read(app, "creates")).toEqual([]);
});

test("whose changes are marked is chosen; what can't be read is said, and nothing is marked in its name", async () => {
  const app = await open("test/ArchHarness.tsx", OPTS);
  await show(app, "Fix the login form");
  await app.waitFor("text:3 of 11 blocks · +96 −24");
  await app.press("Play broken");
  await app.press("label:/^Marked: Uncommitted changes/");
  await app.chooseMenuItem("Fix the login form");
  await app.waitFor("text:/^Couldn't read the changes: git is busy/");
  expect(app.shows("label:/^Cart, 84/")).toBe(false);
  expect(app.shows("label:Cart")).toBe(true);
  await app.press("Play mended");
  await app.press("label:Try Again");
  await app.waitFor("text:3 of 11 blocks · +96 −24");
  expect(app.shows("label:/^Marked: Last turn of Fix the login form/")).toBe(true);
});

test("from under a reply: the block on its workspace's map, that agent's turn marked", async () => {
  const app = await open("test/ArchHarness.tsx", OPTS);
  await pick(app, "Fix the login form");
  await app.press("Play reply");
  await app.waitFor("text:What is being bought, until it is paid for.");
  expect(app.shows("label:/^Marked: Last turn of Fix the login form/")).toBe(true);
});

test("no map: a press starts it with whom you pick, once, and the diagram shows when it is written", async () => {
  const app = await open("test/ArchHarness.tsx", OPTS);
  await show(app, "Port the parser");
  await app.waitFor("text:No architecture of app yet");
  // A document of its own elsewhere stays, unless converting it is what's pressed.
  await app.press("label:Play foreign");
  await app.waitFor("label:Convert That File…");
  expect(app.shows("label:Create Architecture…")).toBe(true);
  expect(app.texts().some((t) => /docs.ARCHITECTURE.md is there already and stays as it is/.test(t))).toBe(true);
  // One in the map's own place can only be converted.
  await app.press("label:Play foreign root");
  await app.waitFor("text:ARCHITECTURE.md isn't a map yet");
  expect(app.shows("label:Create Architecture…")).toBe(false);
  await app.press("label:Convert to a Map…");
  await app.chooseMenuItem("Port the parser");
  await app.waitUntil(() => read(app, "sends").length === 1);
  expect(read(app, "sends")[0]).toEqual(["buildbox:b1", "[convert] the architecture map"]);
  await app.waitFor("text:The map of app is being written…");
  await app.waitFor("label:Open Chat");
  await app.press("Play written");
  await app.waitFor("text:None of 11 blocks");
});

test("Update Map by a new agent: started in that folder, the page stays", async () => {
  const app = await open("test/ArchHarness.tsx", OPTS);
  await show(app, "Fix the login form");
  await app.waitFor("text:2 things to fix in the map");
  await app.press("label:Update Map…");
  await app.chooseMenuItem("New Agent");
  await app.waitUntil(() => read(app, "creates").length === 1);
  expect(read(app, "creates")[0]).toEqual(["/home/ade/app", "", "[update] the architecture map"]);
  await app.waitFor("text:Claude Code is at it");
  expect(read(app, "page")).toBe("/home/ade/app");
});

test("the layout: who uses stands above who is used, nothing overlaps, at any width", () => {
  const areas = SHEPHERD.areas.map((a) => a.name);
  const plan = planAreas(areas, SHEPHERD.blocks as any);
  const row = (a: string) => plan.rows.findIndex((r) => r.includes(a));
  expect(plan.rows.flat().sort()).toEqual([...areas].sort());
  expect(row("Mac app screens")).toBeLessThan(row("Mac app foundations"));
  expect(row("Core entry points")).toBeLessThan(row("Agents"));
  expect(row("Agents")).toBeLessThan(row("CLI adapters"));
  // 108 ties, told by a few arrows.
  expect(plan.ties.length).toBeLessThan(13);
  for (const width of [280, 480, 700, 980, 1600]) {
    const { tiles, areas: at, height } = layOut(plan, SHEPHERD.blocks, width);
    expect(tiles.size).toBe(SHEPHERD.blocks.length);
    const all = [...tiles.values()];
    for (const [i, a] of all.entries()) {
      expect(a.x >= 0 && a.x + a.w <= width && a.y + a.h <= height).toBe(true);
      for (const b of all.slice(i + 1)) expect(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y).toBe(true);
    }
    expect(at.size).toBe(areas.length);
  }
  // A circle of areas, one on its own, none at all: each is drawn once.
  const b = (id: string, area: string, ...to: string[]) => ({ id, area, links: to.map((x) => ({ id: x, file: "f" })), uses: [] });
  const round = planAreas(["A", "B", "C", "D"], [b("a", "A", "b"), b("b", "B", "c"), b("c", "C", "a"), b("d", "D")]);
  expect(round.rows.flat().sort()).toEqual(["A", "B", "C", "D"]);
  expect(round.rows.at(-1)).toContain("D");
  expect(round.ties.length).toBe(3);
  expect(planAreas([], []).rows).toEqual([]);
});

/** What a line runs over that it shouldn't: a tile that isn't its end, an area's title. */
const over = (points: Point[], ends: string[], lay: ArchLayout, boxes: Map<string, Box>, titles: boolean) => {
  const hit = (b: Box) => points.slice(1).some((p, i) => {
    const q = points[i]!;
    return Math.max(p[0], q[0]) > b.x + 0.5 && Math.min(p[0], q[0]) < b.x + b.w - 0.5 && Math.max(p[1], q[1]) > b.y + 0.5 && Math.min(p[1], q[1]) < b.y + b.h - 0.5;
  });
  return [...[...boxes].filter(([id, b]) => !ends.includes(id) && hit(b)).map(([id]) => id), ...(titles ? [...lay.areas].filter(([a, b]) => hit({ x: b.x + 12, y: b.y + 8, w: titleWidth(a) - 18, h: 14 })).map(([a]) => `title ${a}`) : [])];
};
test("no arrow runs behind a block that isn't its end, or through a title, at any width", () => {
  const blocks = SHEPHERD.blocks as any[];
  const plan = planAreas(SHEPHERD.areas.map((a) => a.name), blocks);
  const area = new Map(blocks.map((b) => [b.id, b.area]));
  for (const width of [560, 700, 860, 980, 1200, 1500]) {
    const lay = layOut(plan, blocks, width);
    const bad: string[] = [];
    for (const { wire, points } of route(plan.ties.map((t) => ({ ...t, group: t.from })), lay, "areas")) bad.push(...over(points, [wire.from, wire.to], lay, lay.areas, false).map((x) => `${width}: ${wire.from} > ${wire.to} over ${x}`));
    const all = blocks.flatMap((b) => [...b.links, ...b.uses].map((l: any) => ({ from: b.id, to: l.id, group: b.id }))).filter((t) => area.get(t.from) !== area.get(t.to) || lay.open.has(area.get(t.from)!));
    const drawn = route(all, lay, "tiles");
    expect(drawn.length).toBe(all.length);
    for (const { wire, points } of drawn) {
      bad.push(...over(points, [wire.from, wire.to], lay, lay.tiles, true).map((x) => `${width}: ${wire.from} > ${wire.to} over ${x}`));
      // Straight runs only, inside the drawing, from the one to the other.
      for (const [i, p] of points.slice(1).entries()) expect(Math.abs(p[0] - points[i]![0]) < 0.6 || Math.abs(p[1] - points[i]![1]) < 0.6).toBe(true);
      expect(points.every(([x, y]) => x >= 0 && x <= width && y >= 0 && y <= lay.height)).toBe(true);
    }
    expect(bad).toEqual([]);
  }
});

test("lines with no end in common never lie on each other, at any width", () => {
  // The harness's shop.
  const uses: Record<string, [string, string]> = {
    Catalogue: ["Storefront", "Search Goods"], Cart: ["Storefront", "Goods Checkout"], Account: ["Storefront", "Sign-in"],
    Checkout: ["Orders", "Payments Book"], Payments: ["Orders", "Cart Database"], Book: ["Orders", "Database"], Returns: ["Orders", "Book"],
    Goods: ["Foundation", "Database"], Search: ["Foundation", "Goods"], "Sign-in": ["Foundation", "Database"], Database: ["Foundation", ""],
  };
  const blocks = Object.entries(uses).map(([id, [area, to]]) => ({ id, area, links: to.split(" ").filter(Boolean).map((x) => ({ id: x, file: "f" })), uses: [] }));
  const plan = planAreas(["Storefront", "Orders", "Foundation"], blocks);
  const bad: string[] = [];
  for (let width = 460; width <= 1500; width += 20) {
    const lay = layOut(plan, blocks, width);
    const area = new Map(blocks.map((b) => [b.id, b.area]));
    const all = blocks.flatMap((b) => b.links.map((l) => ({ from: b.id, to: l.id, group: b.id }))).filter((t) => area.get(t.from) !== area.get(t.to) || lay.open.has(area.get(t.from)!));
    const runs = route(all, lay, "tiles").flatMap(({ wire, points }) => points.slice(1).map((p, i) => ({ wire, p, q: points[i]! })));
    runs.forEach((r, i) => {
      for (const s of runs.slice(i + 1)) {
        if (r.wire.from === s.wire.from || r.wire.to === s.wire.to) continue;
        for (const k of [0, 1] as const) {
          const o = (1 - k) as 0 | 1;
          if (Math.abs(r.p[k] - r.q[k]) > 0.6 || Math.abs(s.p[k] - s.q[k]) > 0.6 || Math.abs(r.p[k] - s.p[k]) > 1) continue;
          const along = Math.min(Math.max(r.p[o], r.q[o]), Math.max(s.p[o], s.q[o])) - Math.max(Math.min(r.p[o], r.q[o]), Math.min(s.p[o], s.q[o]));
          if (along > 6) bad.push(`${width}: ${r.wire.from} > ${r.wire.to} on ${s.wire.from} > ${s.wire.to} for ${Math.round(along)}`);
        }
      }
    });
  }
  expect(bad).toEqual([]);
  // An area arrow is told when no import shows it.
  const t = planAreas(["A", "B"], [{ id: "a", area: "A", links: [], uses: [{ id: "b", name: "b" }] }, { id: "b", area: "B", links: [], uses: [] }]);
  expect(t.ties[0]!.told).toBe(true);
});

test("slow and failing: a map arrives while agents work, a failed ask is taken back, Esc goes back from anywhere", async () => {
  const app = await open("test/ArchHarness.tsx", OPTS);
  await pick(app, "Fix the login form");
  await app.press("label:Play slow");
  await app.press("label:Play busy");
  await app.press("label:/^Architecture of/");
  await app.waitFor("text:3 of 11 blocks · +96 −24");
  expect(read(app, "folders")).toBeLessThan(4);
  // The wrong is said on the block that has it.
  await app.press("label:/^Payments, /");
  await app.waitFor("text:Payments has no files any more.");
  await app.press("label:Close Block");
  await app.waitUntil(() => !read(app, "working"));
  await app.press("label:Play send fails");
  await app.press("label:Update Map…");
  await app.chooseMenuItem("Fix the login form");
  await app.waitUntil(() => app.shows("label:Update Map…") && read(app, "sends").length === 1);
  await app.keyboard.press("Escape");
  await app.waitUntil(() => read(app, "page") === null);
});

test("a block an agent has just added, from its reply: chosen, though the map held is the older one; Esc closes what lies over the page first", async () => {
  const app = await open("test/ArchHarness.tsx", OPTS);
  await pick(app, "Fix the login form");
  await app.press("label:/^Architecture of/");
  await app.waitFor("text:3 of 11 blocks · +96 −24");
  await app.keyboard.press("Escape");
  await app.waitUntil(() => read(app, "page") === null);
  await app.press("label:Play slow");
  await app.press("label:Play new reply");
  await app.waitFor("text:Takes a little off.");
  await app.press("label:Play usage");
  await app.waitFor("text:Usage");
  await app.keyboard.press("Escape");
  await app.waitUntil(() => !app.shows("text:Usage"));
  expect(read(app, "page")).toBe("/home/ade/app");
  expect(app.shows("text:Takes a little off.")).toBe(true);
});
