// The swarm in the app: the sidebar's rows, the strip, the pane, and starting one.
import { expect, open, test, type App } from "nsh/test";
import { boardRows, clipPost, linkMentions } from "./src/features/Swarm";
import { curve, edgesNow, edgesOf, freshness, LEAD, nameSpots, replayStep, ringNodes } from "./src/lib/swarmgraph";
import { swarmTask } from "./src/lib/swarms";

const OPTS = { platform: "macos", width: 1280, height: 800 } as const;
const start = async () => {
  const app = await open("test/SwarmHarness.tsx", OPTS);
  await app.waitFor("label:/^Swarm Speed up the test suite/");
  return app;
};
const readout = (app: App, name: string) => (app.texts().find((t) => t.startsWith(`${name}: `)) ?? "").slice(name.length + 2);
const swarmCalls = (app: App): [string, any][] => JSON.parse(readout(app, "calls"));
const show = async (app: App) => {
  await app.press("label:Show Swarm >> nth=0");
  await app.waitFor("label:Message the swarm");
};

test("/swarm is read as a command with its task", () => {
  expect(swarmTask("/swarm fix it\nall")).toBe("fix it\nall");
  expect(swarmTask("/swarm")).toBe("");
  expect(swarmTask("/swarming")).toBe(undefined);
  expect(swarmTask("say /swarm x")).toBe(undefined);
});

test("names are links outside code, and only members' names", () => {
  expect(linkMentions("@fixer do `@fixer` a@fixer.com @who @you", ["fixer"])).toBe("[@fixer](swarm:fixer) do `@fixer` a@fixer.com @who **@you**");
  expect(linkMentions("```\n@fixer\n```\n@fixer", ["fixer"])).toBe("```\n@fixer\n```\n[@fixer](swarm:fixer)");
});

test("a long post is folded, a code block cut open is closed", () => {
  expect(clipPost("short").cut).toBe(false);
  const c = clipPost("```\n" + "x\n".repeat(40) + "```");
  expect(c.cut).toBe(true);
  expect((c.text.match(/```/g) ?? []).length).toBe(2);
});

test("posts run under one name, and the New line comes once", () => {
  const p = (seq: number, from: string, to: string[] = []) => ({ seq, from, to, text: "x", ms: seq * 1000 });
  const rows = boardRows([p(1, "a"), p(2, "a"), p(3, "b"), p(4, "b")], undefined, 3);
  expect(rows.map((r) => r.head)).toEqual([true, false, true, true]);
  expect(rows.map((r) => r.fresh)).toEqual([false, false, false, true]);
  expect(boardRows([p(1, "a"), p(2, "b", ["a"]), p(3, "c")], "a", undefined).length).toBe(2);
});

/** How near a name comes to a disc's middle. */
const gap = (s: { x: number; y: number; w: number }, n: { x: number; y: number }) => Math.hypot(Math.max(s.x - n.x, 0, n.x - s.x - s.w), Math.max(s.y - n.y, 0, n.y - s.y - 16));

test("the graph keeps every member inside and apart, and every name off the others", () => {
  const names = ["a-very-long-worker-name", ...Array.from({ length: 11 }, (_, i) => `worker-${i}`)];
  const links = names.flatMap((n, i) => [{ from: LEAD, to: n }, { from: n, to: LEAD }, { from: n, to: names[(i + 5) % names.length]! }]);
  for (const [w, h] of [[300, 420], [380, 600], [700, 900], [900, 500]] as const) {
    const { nodes, tall } = ringNodes(names, true, w, h);
    expect(nodes.length).toBe(14);
    for (const n of nodes) expect(n.x - n.r >= 0 && n.x + n.r <= w && n.y - n.r >= 0 && n.y + n.r <= tall).toBe(true);
    for (const a of nodes) for (const b of nodes) if (a !== b) expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(a.r + b.r + 6);
    const spots = nameSpots(nodes, links, w, tall);
    // (The user's is in its disc.)
    expect(spots.size).toBe(13);
    for (const [k, s] of spots) {
      // (In the narrowest pane one may have no room: it shows when its member is pointed at.)
      if (s.hidden) {
        expect(w).toBe(300);
        continue;
      }
      for (const n of nodes) if (n.name !== k) expect(gap(s, n)).toBeGreaterThan(n.r);
    }
  }
});

test("a big team's graph is taller than its pane, and nobody stands on anybody", () => {
  const { nodes, tall } = ringNodes(Array.from({ length: 48 }, (_, i) => `worker-${i}`), true, 380, 500);
  expect(tall).toBeGreaterThan(500);
  for (const a of nodes) for (const b of nodes) if (a !== b) expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(a.r + b.r);
  // A pair and one alone stand round the middle too.
  expect(ringNodes(["a"], false, 380, 600).nodes.length).toBe(2);
  expect(ringNodes([], false, 380, 600).nodes.length).toBe(1);
});

test("a line is as fresh as its last post, and a replay draws the board post by post", () => {
  const p = (seq: number, from: string, ...to: string[]) => ({ seq, from, to, text: "x", ms: seq });
  const posts = [p(1, LEAD, "a", "b"), p(2, "a", LEAD), p(30, "a", LEAD)];
  expect(edgesOf(posts, 1).map((e) => e.to)).toEqual(["a", "b"]);
  expect(edgesOf(posts, 3).find((e) => e.from === "a")).toEqual({ from: "a", to: LEAD, n: 2, last: 30 });
  const now = edgesNow([{ from: LEAD, to: "a", n: 1 }, { from: "a", to: LEAD, n: 2 }, { from: "b", to: "a", n: 1 }], posts);
  expect(now.map((e) => freshness(e, 30))).toEqual([0, 1, 0.4]);
  // The two ways between a pair run apart.
  const [x, y] = [{ name: "x", x: 0, y: 0, r: 10 }, { name: "y", x: 200, y: 0, r: 10 }];
  expect(curve(x, y).qy * curve(y, x).qy < 0).toBe(true);
  expect(replayStep(10)).toBe(260);
  expect(replayStep(400)).toBe(150);
});

test("workers sit under their coordinator, which stands where its swarm does", async () => {
  const app = await start();
  // The coordinator rests; a worker works: the swarm is in In progress, once.
  await app.waitUntil(() => readout(app, "needs").includes("working: a1 "));
  // Folded until opened: one row, however many it has.
  expect(readout(app, "needs")).toContain("order: a1,x1");
  await app.press("label:Show Speed up the test suite's workers");
  await app.waitUntil(() => readout(app, "needs").includes("order: a1,w1,w2,x1"));
  await app.press("label:Hide Speed up the test suite's workers");
  await app.waitUntil(() => readout(app, "needs").includes("order: a1,x1"));
  // A question of the swarm's: it needs you.
  await app.press("label:Play ask");
  await app.waitUntil(() => readout(app, "needs").startsWith("a1 "));
});

test("← folds a swarm and goes from a worker to its coordinator, → unfolds it", async () => {
  const app = await start();
  await app.press("label:Show Speed up the test suite's workers");
  await app.press("label:/^profiler, /");
  await app.waitUntil(() => readout(app, "selected") === "w1");
  await app.keyboard.press("ArrowLeft");
  await app.waitUntil(() => readout(app, "selected") === "a1");
  await app.keyboard.press("ArrowLeft");
  await app.waitUntil(() => readout(app, "needs").includes("order: a1,x1"));
  await app.keyboard.press("ArrowRight");
  await app.waitUntil(() => readout(app, "needs").includes("order: a1,w1,w2,x1"));
});

test("the strip says how the swarm stands and what it asks; Dismiss clears it", async () => {
  const app = await start();
  expect(app.texts()).toContain("1 working · 2 idle");
  expect(app.texts()).toContain("1/2");
  await app.press("label:Play ask");
  await app.waitFor("text:waiting for your reply");
  await app.press("label:Dismiss what the swarm asked");
  await app.waitFor("text:waiting for your reply", { state: "gone" });
  expect(swarmCalls(app).at(-1)).toEqual(["swarm.dismiss", { id: "sw0", ask: 7 }]);
  await app.press("label:Play stalled");
  await app.waitFor("text:waiting for your reply");
});

test("the board shows the posts, loads only what is new, and takes a message", async () => {
  const app = await start();
  await show(app);
  await app.waitUntil(() => readout(app, "boards") === "[0]");
  await app.press("label:Play post");
  await app.waitUntil(() => readout(app, "boards") === "[0,6]");
  await app.type("label:Message the swarm", "Keep Node 22");
  await app.keyboard.press("Enter");
  await app.waitUntil(() => swarmCalls(app).some(([m, p]) => m === "swarm.post" && p.text === "Keep Node 22"));
  await app.waitFor("text:Keep Node 22");
});

test("what came while the pane was closed is under a New line", async () => {
  const app = await start();
  await show(app);
  await app.waitUntil(() => readout(app, "boards") === "[0]");
  await app.press("label:Hide Swarm >> nth=0");
  await app.waitFor("label:Message the swarm", { state: "gone" });
  await app.press("label:Play post");
  await show(app);
  await app.waitFor("label:New posts");
  // Read now: closed and opened again, nothing is new.
  await app.press("label:Hide Swarm >> nth=0");
  await app.waitFor("label:Message the swarm", { state: "gone" });
  await show(app);
  await app.wait(200);
  expect(app.shows("label:New posts")).toBe(false);
});

test("members and graph list everyone; a member opens its chat", async () => {
  const app = await start();
  await show(app);
  await app.press("label:Members");
  await app.waitFor("label:/^verifier, Starts when needed/");
  await app.press("label:Graph");
  await app.waitFor("label:/^profiler: wrote 7/");
  await app.press("label:/^profiler: wrote 7/");
  await app.waitUntil(() => readout(app, "selected") === "w1");
  // The worker's own chat: its brief isn't a bubble of the user's, and the strip leads back.
  await app.waitFor("text:Brief from the coordinator");
  await app.press("label:Go to the coordinator's chat");
  await app.waitUntil(() => readout(app, "selected") === "a1");
});

test("a replay runs the board again, says each post, and ends by itself or by Stop", async () => {
  const app = await start();
  await show(app);
  await app.press("label:Graph");
  await app.waitFor("text:Wider for more posts, stronger for newer ones.");
  await app.press("label:Replay");
  // (Which one is up when the press has settled is a matter of the machine.)
  await app.waitFor("text:/^#[1-6]  (coordinator|profiler|fixtures|Shepherd): /");
  await app.press("label:Stop Replay");
  await app.waitFor("text:Wider for more posts, stronger for newer ones.");
  await app.press("label:Replay");
  await app.waitFor("text:/^#6  fixtures: One database/");
  await app.waitFor("text:Wider for more posts, stronger for newer ones.");
  expect(app.shows("label:Replay")).toBe(true);
});

test("pause, continue and a finished swarm", async () => {
  const app = await start();
  await show(app);
  await app.press("label:Pause Swarm");
  await app.waitFor("label:Continue the swarm");
  await app.press("label:Continue the swarm");
  await app.waitFor("label:Pause Swarm");
  await app.press("label:Play done");
  await app.waitFor("label:Close the finished swarm's strip");
  // Finished: its workers fold away.
  await app.waitUntil(() => readout(app, "needs").includes("order: a1,x1"));
  await app.press("label:Close the finished swarm's strip");
  await app.waitFor("label:Close the finished swarm's strip", { state: "gone" });
});

test("/swarm in a chat starts one; refused, the message comes back", async () => {
  const app = await start();
  await app.press("label:Play select other");
  await app.waitUntil(() => readout(app, "selected") === "x1");
  await app.type("label:Message", "/swarm [refused] x");
  await app.keyboard.press("Enter");
  await app.waitUntil(() => readout(app, "toasts").includes("It already coordinates a swarm."));
  await app.waitUntil(() => readout(app, "draft") === "/swarm [refused] x");
  for (let i = 0; i < 18; i++) await app.keyboard.press("Backspace");
  await app.type("label:Message", "/swarm list the changes");
  await app.keyboard.press("Enter");
  await app.waitUntil(() => swarmCalls(app).some(([m, p]) => m === "swarm.start" && p.agent === "x1" && p.task === "list the changes"));
  await app.waitFor("text:Started a swarm");
  // Never sent to the CLI as its own command.
  expect(readout(app, "sends")).toBe("[]");
});

test("New Swarm: the start screen starts one with what is typed", async () => {
  const app = await start();
  await app.press("label:Play new");
  await app.waitFor("label:Starts a Swarm");
  await app.type("label:/^First message/", "Port the parser");
  await app.keyboard.press("Enter");
  await app.waitUntil(() => swarmCalls(app).some(([m, p]) => m === "swarm.start" && p.task === "Port the parser" && p.create?.provider === "claude"));
  await app.waitUntil(() => readout(app, "selected").startsWith("n"));
});

test("a coordinator's archive takes its workers from the list", async () => {
  const app = await start();
  await app.press("label:Play archive lead");
  await app.waitUntil(() => readout(app, "needs").includes("order: x1"));
});

test("Reply opens the board with the cursor in its field, and the answer names the question", async () => {
  const app = await start();
  // One question after another: the name goes with its words.
  await app.press("label:Play ask");
  await app.waitFor("label:Reply to profiler");
  await app.press("label:Play two asks");
  await app.waitFor("text:1 of 2");
  await app.press("label:Reply to fixtures");
  await app.waitFor("label:Message the swarm");
  await app.wait(100);
  for (const k of "yes") await app.keyboard.press(k);
  await app.keyboard.press("Enter");
  await app.waitUntil(() => swarmCalls(app).some(([m, p]) => m === "swarm.post" && p.text === "yes" && p.ask === 6));
});

test("a worker stopped at a prompt: named on the strip, a press goes there, and folding keeps its row", async () => {
  const app = await start();
  await app.press("label:Play blocked");
  await app.waitFor("text:profiler needs you");
  await app.waitUntil(() => readout(app, "needs").includes("order: a1,w1,x1"));
  await app.press("label:profiler needs you. Open its chat");
  await app.waitUntil(() => readout(app, "selected") === "w1");
  await app.waitFor("text:profiler needs you", { state: "gone" });
});

test("leaving a folded swarm's worker, its row stays a moment: a double-click below it opens one agent", async () => {
  const app = await start();
  await app.press("label:Show Speed up the test suite's workers");
  await app.press("label:/^profiler, /");
  await app.press("label:Hide Speed up the test suite's workers");
  await app.waitUntil(() => readout(app, "needs").includes("order: a1,w1,x1"));
  await app.press("label:Play select other");
  expect(readout(app, "needs")).toContain("order: a1,w1,x1");
  await app.waitUntil(() => readout(app, "needs").includes("order: a1,x1"));
});

test("a worker whose command runs on in the background is counted as waiting, not as idle", async () => {
  const app = await start();
  await app.press("label:Play behind");
  await app.waitFor("text:/1 waiting/");
  await show(app);
  await app.press("text:Members");
  await app.waitFor("text:/^Waiting on a shell: npm run bench/");
});

test("a big swarm takes one row, two more at most when many need the user, and stays as it was opened", async () => {
  const app = await start();
  const rows = () => readout(app, "needs").split("order: ")[1].split(",").length;
  await app.press("label:Play many");
  await app.waitFor("text:10 workers · app");
  expect(rows()).toBe(2);
  await app.press("label:Play all blocked");
  await app.waitFor("text:/9\\/10 need you/");
  expect(rows()).toBe(4);
  await app.press("label:Show Speed up the test suite's workers");
  await app.waitUntil(() => rows() === 11);
  await app.press("label:Hide Speed up the test suite's workers");
  await app.waitUntil(() => rows() === 4);
  expect(JSON.parse(readout(app, "opened"))).toEqual([["sw0"], []]);
  // As read back when the app opens.
  await app.press("label:Play kept open");
  await app.waitUntil(() => rows() === 11);
});

test("a coordinator that stopped is the user's to look at", async () => {
  const app = await start();
  await app.press("label:Play stopped");
  await app.waitFor("text:/^The coordinator stopped/");
  await app.waitUntil(() => readout(app, "needs").startsWith("a1 "));
  expect(app.shows("label:Dismiss what the swarm asked")).toBe(false);
  // Its own chat has Resume, not a field to reply in; a worker's chat leads to the board.
  expect(app.shows("label:Reply to the coordinator")).toBe(false);
  await app.press("label:Show Speed up the test suite's workers");
  await app.press("label:/^profiler, /");
  await app.waitFor("label:Reply to the coordinator");
});

test("a board that can't be read says so, with Try Again", async () => {
  const app = await start();
  await app.press("label:Play lose boards");
  await show(app).catch(() => {});
  await app.waitFor("text:Couldn't load the board.", { timeout: 6000 });
  await app.press("label:Play find boards");
  await app.press("label:Try Again");
  await app.waitFor("text:Couldn't load the board.", { state: "gone" });
  await app.waitFor("text:/6 posts/");
});

test("New Swarm after a terminal starts with a coding agent", async () => {
  const app = await start();
  await app.press("label:Play terminal");
  await app.press("label:Play new");
  await app.waitFor("label:Starts a Swarm");
  await app.type("label:/^First message/", "Port it");
  await app.keyboard.press("Enter");
  await app.waitUntil(() => swarmCalls(app).some(([m, p]) => m === "swarm.start" && p.create?.provider === "claude"));
});

test("a question that comes while a message is typed isn't what it answers", async () => {
  const app = await start();
  await show(app);
  await app.type("label:Message the swarm", "go on");
  await app.press("label:Play ask");
  await app.waitFor("label:Reply to profiler");
  await app.press("label:Post");
  await app.waitUntil(() => swarmCalls(app).some(([m, p]) => m === "swarm.post" && p.text === "go on" && p.ask === 0));
});

test("an answer to a question that closed comes back, and Return alone never gives it to the next one", async () => {
  const app = await start();
  await show(app);
  await app.press("label:Play ask");
  await app.waitFor("label:Reply to profiler");
  await app.type("label:Message the swarm", "yes");
  await app.press("label:Play two asks");
  await app.waitFor("label:Reply to fixtures");
  const asked = () => swarmCalls(app).filter(([m]) => m === "swarm.post").map(([, p]) => p.ask);
  await app.press("label:Post");
  await app.waitUntil(() => asked().length === 1 && readout(app, "toasts").includes("closed"));
  await app.wait(100);
  await app.press("label:Post");
  await app.waitUntil(() => asked().length === 2);
  await app.wait(100);
  await app.press("label:Reply to fixtures");
  await app.press("label:Post");
  await app.waitUntil(() => asked().length === 3);
  expect(asked()).toEqual([7, 7, 6]);
});

const remote = async () => {
  const app = await start();
  await app.press("label:Play remote");
  await app.press("label:Play select remote");
  await app.waitFor("label:/^Swarm Remote suite/");
  return app;
};

test("a swarm on another machine: its board, a post, and its workers under its coordinator", async () => {
  const app = await remote();
  await show(app);
  await app.waitFor("text:/6 posts/");
  await app.waitFor("label:Reply to fixtures");
  await app.type("label:Message the swarm", "all yours");
  await app.press("label:Post");
  await app.waitUntil(() => swarmCalls(app).some(([m, p]) => m === "swarm.post" && p.id === "buildbox:sw0" && p.ask === 3 && p.text === "all yours"));
  // The one here is as it was.
  await app.press("label:Play select lead");
  await app.waitFor("label:/^Swarm Speed up the test suite/");
});

test("its machine away: the swarm stays as it was, offline, with nothing to press; back, its board is read again", async () => {
  const app = await remote();
  await show(app);
  await app.waitFor("text:/6 posts/");
  await app.press("label:Play away");
  await app.waitFor("label:/^Swarm Remote suite, Offline/");
  await app.waitFor("label:Reply to fixtures", { state: "gone" });
  expect(app.shows("text:waiting for your reply")).toBe(false);
  await app.waitFor("text:/6 posts/");
  const boards = () => JSON.parse(readout(app, "boards")).length;
  const read = boards();
  await app.type("label:Message the swarm", "hello");
  await app.keyboard.press("Enter");
  await app.wait(100);
  expect(swarmCalls(app).some(([m]) => m === "swarm.post")).toBe(false);
  await app.press("label:Play back");
  await app.waitUntil(() => boards() > read);
  expect(JSON.parse(readout(app, "boards")).at(-1)).toBe(0);
  await app.waitFor("label:Reply to fixtures");
});

test("/swarm in a remote agent's chat starts one there; on an older core it says what to do", async () => {
  const app = await start();
  await app.press("label:Play old remote");
  await app.press("label:Play select remote other");
  await app.waitUntil(() => readout(app, "selected") === "buildbox:x1");
  await app.type("label:Message", "/swarm go");
  await app.keyboard.press("Enter");
  await app.waitUntil(() => readout(app, "toasts").includes("Update Shepherd's core on buildbox"));
  expect(readout(app, "draft")).toBe("/swarm go");
  const other = await start();
  await other.press("label:Play remote");
  await other.press("label:Play select remote other");
  await other.waitUntil(() => readout(other, "selected") === "buildbox:x1");
  await other.type("label:Message", "/swarm go");
  await other.keyboard.press("Enter");
  await other.waitUntil(() => swarmCalls(other).some(([m, p]) => m === "swarm.start" && p.agent === "buildbox:x1" && p.task === "go"));
  await other.waitFor("text:Started a swarm");
});

test("New Swarm in a remote workspace starts it on that machine", async () => {
  const app = await start();
  await app.press("label:Play remote");
  await app.press("label:Play remote new");
  await app.waitFor("label:Starts a Swarm");
  await app.type("label:/^First message/", "Port the parser");
  await app.keyboard.press("Enter");
  await app.waitUntil(() => swarmCalls(app).some(([m, p]) => m === "swarm.start" && p.machine === "buildbox" && p.create.cwd === "/home/ade/app" && p.create.machine === undefined));
  await app.waitUntil(() => readout(app, "selected").startsWith("buildbox:n"));
});

test("a post whose answer was lost is posted again as the same one", async () => {
  const app = await remote();
  await show(app);
  await app.press("label:Play lose a post");
  await app.type("label:Message the swarm", "use Rust");
  await app.press("label:Post");
  const mids = () => swarmCalls(app).filter(([m]) => m === "swarm.post").map(([, p]) => p.mid);
  await app.waitUntil(() => mids().length === 1 && readout(app, "toasts").includes("Couldn't post"));
  await app.wait(100);
  await app.press("label:Post");
  await app.waitUntil(() => mids().length === 2);
  expect(mids()[0]).toBe(mids()[1]);
});

test("a slow machine: what was pressed is dimmed and said; back online, the board stays while it is read again", async () => {
  const app = await remote();
  await show(app);
  await app.waitFor("text:/6 posts/");
  await app.press("label:Play slow");
  await app.press("label:Pause Swarm");
  await app.waitFor("label:/^Swarm Remote suite, Pausing…/");
  await app.waitFor("label:Continue Swarm");
  expect(swarmCalls(app).filter(([m]) => m === "swarm.pause").length).toBe(1);
  expect(app.shows("text:Pausing…")).toBe(false);
  await app.press("label:Play away");
  await app.waitFor("label:/^Swarm Remote suite, Offline/");
  const boards = () => JSON.parse(readout(app, "boards"));
  const read = boards().length;
  await app.press("label:Play back");
  await app.wait(200);
  expect(app.shows("text:/6 posts/")).toBe(true);
  await app.waitUntil(() => boards().length > read);
  expect(boards().at(-1)).toBe(0);
  await app.wait(1200);
  expect(app.shows("text:/6 posts/")).toBe(true);
  expect(boards().length).toBe(read + 1);
});

test("New Swarm where the core is too old starts nothing and says why", async () => {
  const app = await start();
  await app.press("label:Play old remote");
  await app.press("label:Play remote new");
  await app.waitFor("label:/^Update Shepherd's core on buildbox/");
  await app.type("label:/^First message/", "Port it");
  await app.keyboard.press("Enter");
  await app.waitUntil(() => readout(app, "toasts").includes("Update Shepherd's core on buildbox"));
  expect(readout(app, "selected")).toBe("");
  expect(swarmCalls(app).length).toBe(0);
  // Turned off, it is a plain agent again.
  await app.press("label:/^Update Shepherd's core on buildbox/");
  await app.waitFor("label:/^Update Shepherd's core on buildbox/", { state: "gone" });
});

test("a start whose answer was lost is asked again as the same one", async () => {
  const app = await start();
  await app.press("label:Play remote");
  await app.press("label:Play remote new");
  await app.waitFor("label:Starts a Swarm");
  await app.press("label:Play lose a start");
  await app.type("label:/^First message/", "Port it");
  const mids = () => swarmCalls(app).filter(([m]) => m === "swarm.start").map(([, p]) => p.mid);
  await app.keyboard.press("Enter");
  await app.waitUntil(() => readout(app, "toasts").includes("Couldn't start the swarm"));
  await app.wait(100);
  await app.keyboard.press("Enter");
  await app.waitUntil(() => mids().length === 2);
  expect(mids()[0]).toBe(mids()[1]);
  expect(!!mids()[0]).toBe(true);
});

test("the models allowed on its machine go with a new swarm; its coordinator starts as New Agent does", async () => {
  const app = await start();
  await app.press("label:Play models");
  await app.press("label:Play new");
  await app.waitFor("label:Starts a Swarm");
  await app.waitFor("label:Harness Claude Code");
  await app.type("label:/^First message/", "Port it");
  await app.keyboard.press("Enter");
  await app.waitUntil(() => swarmCalls(app).some(([m]) => m === "swarm.start"));
  const [, p] = swarmCalls(app).find(([m]) => m === "swarm.start")!;
  expect(p.models).toEqual([{ provider: "codex", model: "gpt-5.5" }]);

  // On another machine: those allowed there. Its core is from before: said.
  const far = await start();
  await far.press("label:Play models");
  await far.press("label:Play remote");
  await far.press("label:Play select remote other");
  await far.waitUntil(() => readout(far, "selected") === "buildbox:x1");
  await far.type("label:Message", "/swarm go");
  await far.keyboard.press("Enter");
  await far.waitUntil(() => swarmCalls(far).some(([m, x]) => m === "swarm.start" && x.models[0].model === "opus"));
  await far.waitUntil(() => readout(far, "toasts").includes("Its workers run on the coordinator's model"));
});
