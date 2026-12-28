import { expect, open, test, type App } from "nsh/test";
import { choose, offers } from "./test/choose";
import { layOut, planAreas, route, star, titleWidth, type ArchLayout, type Box, type Point } from "./src/lib/archlayout";
import { LIBRARY } from "./test/library-map";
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
  // The sidebar's filter is the sidebar's: the page stays on its project.
  await app.press("label:Agents in All Projects. Change");
  await choose(app, "app", 1);
  await app.waitFor("label:Agents in app · buildbox. Change");
  await app.wait(100);
  expect(read(app, "page")).toBe("/home/ade/app");
  // The agent whose chat lies under it, pressed again: the chat.
  await app.press("label:Agents in app · buildbox. Change");
  await choose(app, "All Projects");
  await pick(app, "Fix the login form");
  await app.waitUntil(() => read(app, "page") === null);
  await app.waitFor("label:/^Message/");
});

test("the page has its own project switcher, and opens on the one last looked at", async () => {
  const app = await open("test/ArchHarness.tsx", OPTS);
  await pick(app, "Fix the login form");
  await app.press("label:/^Architecture of/");
  await app.waitFor("text:Storefront");
  // One with no agent, from the page itself; the sidebar still shows all.
  await app.press("label:Project: app. Switch");
  await choose(app, "blog");
  await app.waitFor("text:No architecture of blog yet");
  expect(read(app, "page")).toBe("/home/ade/blog");
  expect(read(app, "prefs")).toEqual({ archProject: "/home/ade/blog" });
  // Back to a chat of another project, and to the page: still blog's.
  await pick(app, "Fix the login form");
  await app.waitUntil(() => read(app, "page") === null);
  await app.press("label:Architecture of blog");
  await app.waitFor("text:No architecture of blog yet");
  await app.press("label:Project: blog. Switch");
  await choose(app, "app", 0);
  await app.waitFor("text:Storefront");
});

test("the icon beside a chosen project opens that project's map, whichever was looked at last", async () => {
  const app = await open("test/ArchHarness.tsx", OPTS);
  await pick(app, "Fix the login form");
  // Another one is the last looked at.
  await app.press("label:/^Architecture of/");
  await app.press("label:Project: app. Switch");
  await choose(app, "blog");
  await app.waitUntil(() => read(app, "page") === "/home/ade/blog");
  await app.press("label:Agents in All Projects. Change");
  await choose(app, "app", 0);
  // Its own, also while the other's is open.
  await app.press("label:Architecture of app");
  await app.waitUntil(() => read(app, "page") === "/home/ade/app");
  await app.press("label:Agents in app. Change");
  await choose(app, "app", 1);
  await app.waitFor("label:Architecture of app · buildbox");
});

test("the open list of projects keeps its order while one starts to need the user; opened again, that one is first", async () => {
  const app = await open("test/ArchHarness.tsx", OPTS);
  await pick(app, "Fix the login form");
  const order = () => app.texts().filter((t) => t === "This Mac" || t === "buildbox");
  await app.press("label:Play remote asks soon");
  await app.press("label:Agents in All Projects. Change");
  await app.waitFor("text:This Mac");
  expect(order()).toEqual(["This Mac", "buildbox"]);
  await app.waitFor("text:Needs You");
  expect(order()).toEqual(["This Mac", "buildbox"]);
  await app.keyboard.press("Escape");
  await app.waitFor("text:This Mac", { state: "gone" });
  await app.press("label:Agents in All Projects. Change");
  await app.waitFor("text:This Mac");
  expect(order()).toEqual(["buildbox", "This Mac"]);
});

test("two projects of one name are told apart wherever one is named, and found by their folder", async () => {
  const app = await open("test/ArchHarness.tsx", OPTS);
  await pick(app, "Fix the login form");
  await app.press("label:Play twin");
  // So in the sidebar: under its agents' titles, and in the list of projects (the other has no agents).
  await app.waitFor("text:ade/app");
  await app.press("label:Agents in All Projects. Change");
  offers(app, "ade/app");
  await app.keyboard.press("Escape");
  await app.press("label:/^Architecture of ade.app/");
  await app.press("label:Project: ade/app. Switch");
  offers(app, "ade/app", "client/app", "blog");
  await choose(app, "client/app");
  await app.waitFor("label:Project: client/app. Switch");
  await app.waitFor("label:Architecture of client/app");
});

test("a folder reached through a link is one project: one tag, one entry, its agents together, a filter kept from before", async () => {
  const app = await open("test/ArchHarness.tsx", OPTS);
  await pick(app, "Fix the login form");
  await app.press("label:Play linked");
  await pick(app, "By the link");
  await app.press("label:/^Architecture of app$/");
  await app.waitFor("text:Storefront");
  expect(read(app, "page")).toBe("/home/ade/app");
  await app.press("label:Project: app. Switch");
  offers(app, "app", "blog");
  expect(app.shows("role:menuitemradio[ade/app]") || app.shows("role:menuitemradio[link/app]")).toBe(false);
  await app.keyboard.press("Escape");
  // Both are asked about the map: they are in its folder.
  await app.press("label:Update Map…");
  offers(app, "By the link", "Fix the login form");
  await app.keyboard.press("Escape");
  // Kept by its link before: still this project.
  await app.press("label:Close Architecture");
  await app.press("label:Play kept by link");
  await app.waitFor("label:Architecture of app");
  await app.press("label:Agents in All Projects. Change");
  offers(app, "app");
});

test("the project kept isn't lost for one opened in its place while its machine is away", async () => {
  const app = await open("test/ArchHarness.tsx", OPTS);
  await pick(app, "Fix the login form");
  await app.press("label:Play kept elsewhere");
  await app.press("label:/^Architecture of/");
  await app.waitUntil(() => read(app, "page") === "/home/ade/app");
  expect(read(app, "prefs")).toEqual({ archProject: "away:/srv/shop" });
  // Chosen by name, it is the one kept.
  await app.press("label:Project: app. Switch");
  await choose(app, "blog");
  await app.waitUntil(() => read(app, "prefs").archProject === "/home/ade/blog");
});

test("the open chat archived under the page: the page stays, its project still in its list, and the next chat is there after", async () => {
  const app = await open("test/ArchHarness.tsx", OPTS);
  await show(app, "Fix the login form");
  await app.waitFor("text:Storefront");
  await app.press("label:Play archive");
  await app.waitUntil(() => !app.texts().includes("Fix the login form"));
  expect(read(app, "page")).toBe("/home/ade/app");
  await app.press("label:Project: app. Switch");
  offers(app, "app", "blog");
  await app.keyboard.press("Escape");
  await app.press("label:Close Architecture");
  await app.waitUntil(() => read(app, "page") === null);
  await app.waitFor("label:Remote shell. Agent actions");
});

test("the next chat, taken up under the page, is loaded when the page closes", async () => {
  const app = await open("test/ArchHarness.tsx", OPTS);
  await show(app, "Port the parser");
  await app.waitUntil(() => !!read(app, "page"));
  await app.press("label:Play archive");
  await app.waitUntil(() => !app.texts().includes("Port the parser"));
  expect(read(app, "page")).toMatch(/^buildbox:/);
  await app.press("label:Close Architecture");
  await app.waitFor("label:Fix the login form. Agent actions");
  await app.waitFor("label:/^Message/");
  // Its own words, twice in the sidebar and header, and once in the chat.
  await app.waitUntil(() => app.texts().filter((t) => t === "Fix the login form").length === 3);
});

test("a list open keeps its order while the agents work", async () => {
  const app = await open("test/ArchHarness.tsx", OPTS);
  await show(app, "Fix the login form");
  await app.press("label:Play second");
  await app.press("label:Play busy soon");
  await app.press("label:/^Marked: Uncommitted changes/");
  offers(app, "Newer one", "Fix the login form");
  const order = () => { const t = app.texts(), at = t.indexOf("An agent's last turn"); return t.slice(at + 1, at + 3); };
  expect(order()).toEqual(["Newer one", "Fix the login form"]);
  await app.waitUntil(() => app.texts().includes("working: true"));
  expect(order()).toEqual(["Newer one", "Fix the login form"]);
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
  await choose(app, "Fix the login form");
  await app.waitUntil(() => read(app, "page") === null);
  expect(read(app, "draft")).toBe("Change Cart (src/cart/**): ");
  expect(read(app, "sends")).toEqual([]);
  // A new one: the start screen, for this folder.
  await app.press("label:/^Architecture of/");
  await app.press("label:Change…");
  await choose(app, "New Agent");
  await app.waitUntil(() => read(app, "empty") === "Change Cart (src/cart/**): ");
  expect(read(app, "creates")).toEqual([]);
});

test("whose changes are marked is chosen; what can't be read is said, and nothing is marked in its name", async () => {
  const app = await open("test/ArchHarness.tsx", OPTS);
  await show(app, "Fix the login form");
  await app.waitFor("text:3 of 11 blocks · +96 −24");
  await app.press("Play broken");
  await app.press("label:/^Marked: Uncommitted changes/");
  await choose(app, "Fix the login form");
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
  await choose(app, "Port the parser");
  await app.waitUntil(() => read(app, "sends").length === 1);
  expect(read(app, "sends")[0]).toEqual(["buildbox:b1", "[convert] the architecture map"]);
  await app.waitFor("text:The map of app is being written…");
  await app.waitFor("label:Open Chat");
  await app.press("Play written");
  await app.waitFor("text:None of 11 blocks");
});

test("Update Map by a new agent: its start screen, the request written, in that folder; the page knows who is at it", async () => {
  const app = await open("test/ArchHarness.tsx", OPTS);
  await show(app, "Fix the login form");
  await app.waitFor("text:2 things to fix in the map");
  await app.press("label:Update Map…");
  await choose(app, "New Agent");
  await app.waitUntil(() => read(app, "empty") === "[update] the architecture map");
  expect(read(app, "page")).toBe(null);
  expect(read(app, "creates")).toEqual([]);
  // In the folder itself: no choice of a new worktree.
  expect(app.shows("label:/^Starts in /")).toBe(false);
  expect(app.shows("text:Look over the request, then send it. Nothing runs until you do.")).toBe(true);
  await app.type("label:First message for Claude Code", " Keep it short.");
  await app.press("label:Start Claude Code");
  await app.waitUntil(() => read(app, "creates").length === 1);
  expect(read(app, "creates")[0]).toEqual(["/home/ade/app", "", "[update] the architecture map Keep it short."]);
});

test("a request left on the start screen goes with its place; Back returns, and a draft from before is back", async () => {
  const app = await open("test/ArchHarness.tsx", OPTS);
  await show(app, "Fix the login form");
  const ask = async () => {
    await app.press("label:Update Map…");
    await choose(app, "New Agent");
    await app.waitUntil(() => read(app, "empty") === "[update] the architecture map");
  };
  await app.waitFor("text:2 things to fix in the map");
  await ask();
  await app.press("label:Back");
  await app.waitUntil(() => read(app, "page") === "/home/ade/app");
  expect(read(app, "empty")).toBe("");
  // Changed by the user: theirs, kept.
  await ask();
  await app.type("label:First message for Claude Code", " Mine.");
  await app.press("label:Back");
  await app.waitUntil(() => read(app, "page") === "/home/ade/app");
  expect(read(app, "empty")).toBe("[update] the architecture map Mine.");
  // Set aside while another request is there, back once that one is dropped.
  await ask();
  await app.press("label:Back");
  await app.waitUntil(() => read(app, "empty") === "[update] the architecture map Mine.");
  expect(read(app, "creates")).toEqual([]);
});

test("Back while the request's agent starts: what was sent doesn't come back, the page stays, the draft does", async () => {
  const app = await open("test/ArchHarness.tsx", OPTS);
  await show(app, "Fix the login form");
  await app.waitFor("text:2 things to fix in the map");
  const ask = async () => {
    await app.press("label:Update Map…");
    await choose(app, "New Agent");
    await app.waitUntil(() => read(app, "empty") === "[update] the architecture map");
  };
  // A draft of the user's, set aside.
  await ask();
  await app.type("label:First message for Claude Code", " Mine.");
  await app.press("label:Back");
  await app.waitUntil(() => read(app, "empty") === "[update] the architecture map Mine.");
  await ask();
  await app.type("label:First message for Claude Code", " Short.");
  await app.press("label:Play slow start");
  await app.press("label:Start Claude Code");
  await app.press("label:Back");
  await app.waitUntil(() => read(app, "creates").length === 1);
  await new Promise((r) => setTimeout(r, 1800));
  expect(read(app, "creates")[0][2]).toBe("[update] the architecture map Short.");
  expect(read(app, "page")).toBe("/home/ade/app");
  expect(read(app, "empty")).toBe("[update] the architecture map Mine.");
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

test("a block chosen keeps its drawing while the pointer passes over others", async () => {
  const app = await open("test/ArchHarness.tsx", OPTS);
  await show(app, "Fix the login form");
  await app.press("label:Play library");
  await app.waitFor("text:热门书目快照");
  const count = () => app.texts().filter((t) => /^Use(s|d by) it/.test(t)).length;
  await app.hover("label:/^借阅时间线/");
  await app.waitUntil(() => count() === 2);
  await app.press("label:/^馆藏变更与版本读取/");
  await app.waitUntil(() => count() > 10);
  const had = count();
  await app.hover("label:/^馆员工作台界面/");
  expect(count()).toBe(had);
});

test("a chosen block's ties are two lines that branch, never a bundle, at any width", () => {
  for (const map of [SHEPHERD, LIBRARY] as any[]) {
    const plan = planAreas(map.areas.map((a: any) => a.name), map.blocks);
    const bad: string[] = [];
    for (let width = 280; width <= 1700; width += 71) {
      const lay = layOut(plan, map.blocks, width);
      // The gaps between columns are the same in every row.
      expect([...lay.tiles.values()].every((t) => lay.gutters.some((g) => Math.abs(g - (t.x - 13)) < 0.6))).toBe(true);
      for (const b of map.blocks) {
        const uses = [...b.links, ...b.uses].map((l: any) => l.id);
        const users = map.blocks.filter((x: any) => [...x.links, ...x.uses].some((l: any) => l.id === b.id)).map((x: any) => x.id);
        const drawn = star(b.id, uses, users, lay);
        expect(drawn.length).toBe(new Set(uses).size + users.length);
        const runs = drawn.flatMap((d) => d.points.slice(1).map((p, i) => ({ out: d.from === b.id, p, q: d.points[i]! })));
        for (const d of drawn) {
          bad.push(...over(d.points, [d.from, d.to], lay, lay.tiles, true).map((x) => `${width}: ${d.from} > ${d.to} over ${x}`));
          // Nor along the edge of an area, where it would read as its border.
          for (const [i, p] of d.points.slice(1).entries())
            for (const a of lay.areas.values())
              if (Math.abs(p[0] - d.points[i]![0]) < 0.6 && [a.x, a.x + a.w].some((x) => Math.abs(x - p[0]) < 2.5) && Math.min(Math.max(p[1], d.points[i]![1]), a.y + a.h) - Math.max(Math.min(p[1], d.points[i]![1]), a.y) > 6) bad.push(`${width}: ${d.from} > ${d.to} on an edge`);
          if (!d.points.every(([x, y]) => x >= 0 && x <= width && y >= 0 && y <= lay.height)) bad.push(`${width}: ${d.from} > ${d.to} outside`);
        }
        // Side by side they are well apart, or, of one line, the same trunk.
        runs.forEach((r, i) => {
          for (const s of runs.slice(i + 1))
            for (const k of [0, 1] as const) {
              const o = (1 - k) as 0 | 1;
              if (Math.abs(r.p[k] - r.q[k]) > 0.6 || Math.abs(s.p[k] - s.q[k]) > 0.6) continue;
              const apart = Math.abs(r.p[k] - s.p[k]);
              if (apart > 7 || (apart < 0.6 && r.out === s.out)) continue;
              const along = Math.min(Math.max(r.p[o], r.q[o]), Math.max(s.p[o], s.q[o])) - Math.max(Math.min(r.p[o], r.q[o]), Math.min(s.p[o], s.q[o]));
              if (along > 6) bad.push(`${width}: ${b.id} ${Math.round(apart)} apart for ${Math.round(along)}`);
            }
        });
      }
    }
    expect([...new Set(bad)].slice(0, 12)).toEqual([]);
  }
});

test("lines with no end in common never lie on each other, at any width", () => {
  // The harness's shop.
  const uses: Record<string, [string, string]> = {
    Catalogue: ["Storefront", "Search Goods"], Cart: ["Storefront", "Goods Checkout"], Account: ["Storefront", "Sign-in"],
    Checkout: ["Orders", "Payments Book"], Payments: ["Orders", "Cart Database"], Book: ["Orders", "Database"], Returns: ["Orders", "Book"],
    Goods: ["Foundation", "Database"], Search: ["Foundation", "Goods"], "Sign-in": ["Foundation", "Database"], Database: ["Foundation", ""],
  };
  const blocks = Object.entries(uses).map(([id, [area, to]]) => ({ id, name: id, area, links: to.split(" ").filter(Boolean).map((x) => ({ id: x, file: "f" })), uses: [] }));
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
  await choose(app, "Fix the login form");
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

test("in Chinese: the page, its lists and what is wrong in the map; names from the map stay as written", async () => {
  const app = await open("test/ArchHarness.tsx", OPTS);
  await pick(app, "Fix the login form");
  await app.press("label:/^Architecture of/");
  await app.waitFor("text:Storefront");
  await app.press("label:Play Chinese");
  await app.waitFor("text:11 个模块中的 3 个 · +96 −24");
  for (const t of ["架构", "Payments 已经没有文件了。", "src/gifts/ 中有 2 个文件不属于任何模块：card.ts, wrap.ts。", "架构图有 2 处需要修正", "不属于任何模块的改动", "14 个文件", "新增"]) expect(app.texts()).toContain(t);
  await app.press("label:标记：未提交的改动。更改");
  offers(app, "未提交的改动", "Fix the login form");
  await app.keyboard.press("Escape");
  await app.press("label:架构图操作");
  offers(app, "打开 ARCHITECTURE.md", "提醒智能体更新架构图");
  await app.keyboard.press("Escape");
  await app.press("label:/^Payments, /");
  await app.waitFor("text:被依赖");
  expect(app.shows("label:修改…")).toBe(true);
  await app.press("label:更新架构图…");
  await choose(app, "Fix the login form");
  await app.waitUntil(() => read(app, "sends").length === 1);
});

test("a filtered list by keyboard: arrows move the mark, Return asks the one marked, though others come meanwhile", async () => {
  const app = await open("test/ArchHarness.tsx", OPTS);
  await show(app, "Fix the login form");
  await app.waitFor("text:Storefront");
  await app.press("label:Play many");
  await app.press("label:Play second soon");
  await app.press("label:Update Map…");
  await app.type("label:Filter", "Task 1");
  // Task 19, 18, 17, 16; and one back.
  for (const k of ["ArrowDown", "ArrowDown", "ArrowDown", "ArrowUp"]) await app.keyboard.press(k);
  await app.waitUntil(() => app.texts().includes("Task 1 again"));
  await app.keyboard.press("Enter");
  await app.waitUntil(() => read(app, "sends").length === 1);
  expect(read(app, "sends")[0][0]).toBe("m17");
});

test("the page as last shown is there at once, unmarked, while the project is read; and what is read is kept", async () => {
  const app = await open("test/ArchHarness.tsx", OPTS);
  await pick(app, "Fix the login form");
  await app.press("label:Play kept");
  await app.press("label:/^Architecture of/");
  // Before the slow answer: the drawing, with nothing said of changes yet.
  await app.waitFor("text:Storefront");
  await app.waitFor("text:Order book");
  await app.waitFor("text:Reading…");
  await app.waitFor("text:/^The diagram is as last read: Yesterday/");
  expect(app.shows("text:Reading the project…")).toBe(false);
  expect(app.shows("text:/things? to fix in the map/")).toBe(false);
  await app.waitFor("text:/things? to fix in the map/");
  expect(app.shows("text:Reading…")).toBe(false);
  expect(app.shows("text:/as last read/")).toBe(false);
  expect(app.texts().some((t) => t.includes("fix in the map"))).toBe(true);
});

test("an old diagram says so when the project can't be read; an agent's own map isn't kept as the project's", async () => {
  const app = await open("test/ArchHarness.tsx", OPTS);
  await pick(app, "Fix the login form");
  await app.press("label:Play kept");
  await app.press("label:Play broken");
  await app.press("label:/^Architecture of/");
  await app.waitFor("text:/^Couldn't read the project: /");
  await app.waitFor("text:/^The diagram is as last read: Yesterday/");
  expect(app.shows("text:Order book")).toBe(true);
  await app.press("label:Play mended");
  await app.press("text:Try Again");
  await app.waitUntil(() => !app.shows("text:/as last read/"));
  await app.waitUntil(() => read(app, "keeps") === 1);
  await app.press("label:/^Marked: /");
  await choose(app, "Fix the login form");
  await app.wait(1800);
  expect(read(app, "keeps")).toBe(1);
});
