// A project's thread goes to live on its project's machine by itself (moves.ts): real managers, hubs and daemons, and
// only the terminals made up.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import { testRoot } from "./tmp.ts";

const scratch = mkdtempSync(join(testRoot(), "moves-"));
process.env.ADE_HOME = join(scratch, "ade");
process.env.ADE_BOT_DIR = join(scratch, "ade", "bot");
process.env.CLAUDE_CONFIG_DIR = join(scratch, "claude");
const made: any[] = [];
after(() => {
  for (const m of made) for (const s of m.sessions.values()) s.tail?.stop();
  rmSync(scratch, { recursive: true, force: true });
});
process.on("exit", () => rmSync(scratch, { recursive: true, force: true }));

const { AgentManager } = await import("../../src/agents.ts");
const { Daemon } = await import("../../src/remote/daemon.ts");
const { leaderCalls, leaderHandlers } = await import("../../src/leaders.ts");
const { mergeNotes, pastBlock, readyFrom } = await import("../../src/moves.ts");
const { stripInboxFeed } = await import("../../src/bot.ts");
const { FakeMachine, makeHub, record, state, tick, until } = await import("./hubkit.ts");

class Real extends FakeMachine {
  daemon: any;
  constructor(daemon: any, device: string) {
    super();
    this.daemon = daemon;
    this.device = device;
  }
  serve(raw: any) {
    this.daemon.addSession(raw, this.device);
  }
}
let n = 0;
function manager() {
  const mgr: any = new AgentManager();
  made.push(mgr);
  Object.assign(mgr.state.state, { projects: [], asks: undefined, farAsks: undefined, mail: undefined, mailSeen: undefined, lastMac: undefined, queue: undefined, moves: undefined, past: undefined, places: undefined, remoteWorkers: undefined, managed: undefined, projectRules: undefined, routines: undefined, archived: [], dream: undefined, looks: undefined, surveys: { app: { at: 1, tries: 1, done: 2 }, web: { at: 1, tries: 1, done: 2 } } });
  const typed: { to: string; text: string }[] = [];
  mgr.hc = {
    async call(m: string, p: any) {
      if (m === "terminal.run") return { address: `t${++n}`, state: "live", labels: p.labels, cwd: p.cwd, created_ms: Date.now() - 86_400_000, status: { state: "idle" } };
      if (m === "terminal.send") return typed.push({ to: p.terminal, text: p.text }), { started: true };
      return {};
    },
  };
  mgr.connected = true;
  return { mgr, typed };
}
const rest = (s: any) => ((s.pendingPrompt = undefined), (s.term.status = { state: "idle" }), s);
const MAC = process.env.ADE_BOT_DIR!;
/** A machine with no leader yet. Its notes are in a folder of its own, which the calls it answers see. */
async function machine() {
  const { mgr, typed } = manager();
  mgr.leads = true;
  mgr.state.state.surveys = undefined;
  mgr.hubCall = leaderCalls(mgr, "0.0.0");
  const bot = join(scratch, `bot${++n}`);
  const there = async (f: () => any) => {
    process.env.ADE_BOT_DIR = bot;
    try {
      return await f();
    } finally {
      process.env.ADE_BOT_DIR = MAC;
    }
  };
  const dir = join(scratch, `m${++n}`, "app");
  mkdirSync(join(dir, ".git"), { recursive: true });
  const daemon: any = new Daemon({ mgr, log: () => {} });
  const own = leaderHandlers(mgr);
  daemon.leaders = Object.fromEntries(Object.entries(own).map(([k, h]) => [k, (p: any, c: any) => there(() => (h as any)(p, c))]));
  daemon.leaders.ready = async () => ({ why: null });
  return { mgr, typed, daemon, dir, there, bot, lead: () => [...mgr.sessions.values()].find((s: any) => s.term.labels["ade-role"] === "bot") as any };
}
/** A Mac with its main chat, connected to these machines. */
async function mac(device: string, machines: Record<string, any>) {
  const { mgr, typed } = manager();
  mgr.hasShepherd = true;
  const main = rest(mgr.sessions.get((await mgr.ensureBot()).id));
  const k = makeHub({ mgr, recs: Object.keys(machines).map((x) => record(x, { name: x === "buildbox" ? "Build Box" : "Lab" })), machines: Object.fromEntries(Object.entries(machines).map(([x, m]) => [x, new Real(m.daemon, device)])), local: { "agents.list": () => mgr.list() } });
  mgr.far = k.hub.farWay();
  await until(() => Object.keys(machines).every((x) => state(k, x) === "online"));
  const notices: string[] = [], moved: any[] = [];
  mgr.on("notice", (x: any) => notices.push(x.text));
  mgr.on("thread.moved", (x: any) => moved.push(x));
  return { notices, moved, mgr, typed, main, k, said: () => typed.filter((t) => t.to === main.term.address).map((t) => t.text) };
}
let at = 0;
const put = (s: any, kind: string, text: string) => s.upsert({ id: `x${++at}`, kind, text, ts: new Date(Date.now() - 3_600_000).toISOString() });
const LATER = () => Date.now() + 20 * 60_000;
const notesOn = (dir: string) => readFileSync(join(dir, "PROJECTS.md"), "utf8");
/** #app on this Mac, its code on buildbox. */
async function app(m: any, box: any, notes = "### Agreed\n\n- Views stay whole. 2026-11-03") {
  const s = rest(m.mgr.sessions.get((await m.mgr.createThread({ project: "app" })).id));
  writeFileSync(join(MAC, "PROJECTS.md"), `# Projects\n\n## app\n\n${notes}\n\n## web\n\n- another one\n`);
  m.mgr.state.state.projects = [];
  m.mgr.state.state.places = { app: { repo: box.dir, machine: "buildbox" } };
  s.lastSendMs = 0;
  return s;
}

test("notes put together: nothing of either is lost, nothing twice, each under its heading, code blocks whole", () => {
  const a = "- loose\n\n### Agreed\n\n- one\n  with more\n- two\n\n### Next\n\n- x";
  const b = "### Agreed\n\n- two\n- three\n\n```\n### no heading\n\n- in code\n```\n\n### Purpose\n\nA web app.";
  const c = mergeNotes(a, b);
  for (const l of ["- loose", "- one\n  with more", "- three", "```\n### no heading\n\n- in code\n```", "### Purpose\n\nA web app.", "- x"]) assert.ok(c.includes(l), l);
  assert.equal(c.split("- two").length, 2);
  assert.ok(c.indexOf("- three") > c.indexOf("### Agreed") && c.indexOf("- three") < c.indexOf("### Next"));
  assert.equal(mergeNotes(c, b), c);
  assert.equal(mergeNotes(c, a), c);
  assert.equal(mergeNotes("", " x "), "x");
  assert.equal(mergeNotes("x", ""), "x");
});

test("whether Claude Code can lead there, from what it says itself", () => {
  assert.equal(readyFrom('Welcome\n{"loggedIn": true, "authMethod": "oauth_token"}\n'), undefined);
  assert.match(readyFrom('{"loggedIn": false}')!, /isn't logged in/);
  assert.match(readyFrom("ADE-NONE\n")!, /isn't installed/);
  assert.match(readyFrom("error: unknown command")!, /doesn't say/);
});

test("the whole move: notes, instructions, workers, reminders and the last words go; a copy and the old chat stay", async () => {
  const box = await machine();
  const w = (await box.mgr.create({ provider: "claude", cwd: box.dir, prompt: "x", title: "Port it", dispatcher: "hub:d_aaaaaaaa" })).id;
  rest(box.mgr.sessions.get(w));
  const m = await mac("d_aaaaaaaa", { buildbox: box });
  const s = await app(m, box);
  put(s, "user", "Shall we cut the views?");
  put(s, "assistant", "Option A or B?");
  // While the user hasn't seen that, or answered it, it is there for them.
  s.term.turn = 1;
  await m.mgr.tickMoves(LATER());
  assert.ok(m.mgr.view(s).unread && m.mgr.sessions.has(s.id) && !m.moved.length);
  m.mgr.state.state.seenTurn[s.id] = 1;
  m.mgr.state.state.projectRules = { app: { text: "Branch from dev." } };
  m.mgr.state.state.remoteWorkers = { [`buildbox:${w}`]: { by: s.id, project: "app", repo: box.dir } };
  m.mgr.state.state.routines = [{ id: "r1234567-0", title: "Check", prompt: "Look at the build", schedule: { kind: "daily", time: "09:00" }, enabled: true, createdAt: 1, thread: s.id }];
  await m.mgr.tickMoves(LATER());
  const lead = box.lead();
  const to = `buildbox:${lead.id}`;
  assert.deepEqual(m.moved, [{ from: s.id, to, project: "app", on: "Build Box" }]);
  assert.match(notesOn(box.bot), /## app\n\n### Agreed\n\n- Views stay whole\. 2026-11-03/);
  assert.equal(box.mgr.projectRules().app.text, "Branch from dev.");
  assert.equal(existsSync(join(box.bot, "MEMORY.md")), false, "what Shepherd knows about the user stays");
  assert.doesNotMatch(notesOn(MAC), /Views stay whole/);
  assert.match(notesOn(MAC), /## web\n\n- another one/);
  const kept = readdirSync(join(MAC, ".dreams", "moved"));
  assert.match(readFileSync(join(MAC, ".dreams", "moved", kept.at(-1)!), "utf8"), /Views stay whole[\s\S]*Branch from dev/);
  assert.equal(m.mgr.sessions.has(s.id), false);
  assert.equal(m.mgr.state.state.archived[0].id, s.id);
  // Its worker is the leader's: there it is followed, here no more.
  assert.equal(box.mgr.isManaged(w), true);
  assert.equal(m.mgr.state.state.remoteWorkers[`buildbox:${w}`], undefined);
  await box.there(async () => {
    const x = box.mgr.sessions.get(w);
    rest(lead);
    x.term.status = { state: "working" };
    box.mgr.followWorkers();
    x.term.turn = 1;
    x.lastText = "Ported.";
    x.term.status = { state: "done" };
    for (let i = 0; i < 100 && !box.typed.some((t: any) => /finished its turn/.test(t.text)); i++) box.mgr.followWorkers(), await tick(10);
  });
  assert.equal(box.typed.filter((t: any) => t.to === lead.term.address && /finished its turn/.test(t.text)).length, 1);
  assert.equal(m.said().length, 0);
  // Its routine reaches it there.
  await until(() => m.mgr.far.threads().length === 1);
  await box.there(async () => assert.equal((await m.mgr.runRoutine("r1234567-0")).ok, true));
  assert.ok(box.typed.some((t: any) => t.to === lead.term.address && /Look at the build/.test(t.text)));
  // The first the user writes takes the last words along, once, and their chat leaves them out.
  rest(lead);
  await box.mgr.send(lead.id, "Option A");
  const sent = box.typed.at(-1)!.text;
  assert.match(sent, /User: Shall we cut the views\?[\s\S]*You: Option A or B\?[\s\S]*Option A$/);
  assert.equal(stripInboxFeed(sent), "Option A");
  rest(lead);
  await box.mgr.send(lead.id, "Thanks");
  assert.equal(box.typed.at(-1)!.text, "Thanks");
  await m.k.done();
});

test("the same project on a second Mac joins the leader there is, its notes put together with what is there", async () => {
  const box = await machine();
  const a = await mac("d_aaaaaaaa", { buildbox: box });
  await app(a, box);
  await a.mgr.tickMoves(LATER());
  const lead = box.lead();
  await a.k.done();
  const b = await mac("d_bbbbbbbb", { buildbox: box });
  await app(b, box, "### Agreed\n\n- Views stay whole. 2026-11-03\n- Paths are cut at release.");
  await b.mgr.tickMoves(LATER());
  assert.equal(b.moved[0].to, `buildbox:${lead.id}`);
  assert.equal(notesOn(box.bot).split("Views stay whole").length, 2);
  assert.match(notesOn(box.bot), /Paths are cut at release/);
  // Brought back from the archive, it isn't taken away again.
  const went = b.mgr.state.state.moves;
  b.mgr.state.state.moves = undefined;
  const again = await app(b, box);
  b.mgr.state.state.moves = went;
  b.mgr.state.state.places = { app: { repo: box.dir, machine: "buildbox" } };
  await b.mgr.tickMoves(LATER());
  assert.ok(b.mgr.sessions.has(again.id));
  await b.k.done();
});

test("it stays: at work, just used, on this Mac, on several machines, or its machine can't have it, which is said once", async () => {
  const box = await machine();
  const m = await mac("d_aaaaaaaa", { buildbox: box });
  const s = await app(m, box);
  const stays = async (why: string, now = LATER()) => {
    (m.mgr as any).moveAsked.clear();
    await m.mgr.tickMoves(now);
    assert.ok(m.mgr.sessions.has(s.id) && !m.moved.length, why);
  };
  await stays("just used", Date.now() - 86_400_000 + 60_000);
  s.term.status = { state: "working" };
  await stays("at work");
  rest(s);
  m.mgr.state.state.asks = [{ id: "q", from: m.main.id, to: s.id, question: "?", at: 1 }];
  await stays("a question to it is open");
  m.mgr.state.state.asks = undefined;
  m.mgr.state.state.remoteWorkers = { "buildbox:w1": { by: s.id, project: "app", repo: box.dir } };
  m.mgr.farSeen.set("buildbox:w1", { state: "working" });
  await stays("its worker is at work");
  const place = m.mgr.state.state.places;
  m.mgr.state.state.places = undefined;
  m.mgr.farSeen.clear();
  m.mgr.state.state.remoteWorkers["lab:w2"] = { by: s.id, project: "app", repo: "/srv/app" };
  await stays("two machines");
  assert.match(m.notices.at(-1)!, /^#app stays on this Mac for now: .*several machines.*\/explore/);
  m.mgr.state.state.projects = [{ path: box.dir, lastUsedMs: 1 }];
  await stays("its code is here");
  m.mgr.state.state.projects = [];
  m.mgr.state.state.places = place;
  m.mgr.state.state.remoteWorkers = undefined;
  box.daemon.leaders.ready = async () => ({ why: "Claude Code isn't logged in" });
  const said = m.notices.length;
  await stays("not logged in");
  await stays("still not");
  assert.deepEqual(m.notices.slice(said), ["#app stays on this Mac for now: Claude Code isn't logged in on Build Box."]);
  // Written to while it was being taken over there: it stays, whole.
  box.daemon.leaders.ready = async () => ({ why: null });
  const adopt = box.daemon.leaders.adopt;
  box.daemon.leaders.adopt = async (p: any, c: any) => {
    const r = await adopt(p, c);
    put(s, "user", "Wait, one more thing");
    return r;
  };
  await stays("written to meanwhile");
  assert.equal(box.lead(), undefined, "nothing of it is to be seen there yet");
  assert.match(notesOn(MAC), /Views stay whole/);
  // Then it goes, with that too.
  box.daemon.leaders.adopt = adopt;
  (m.mgr as any).moveAsked.clear();
  await m.mgr.tickMoves(LATER());
  assert.equal(m.moved.length, 1);
  assert.match(Object.values(box.mgr.state.state.past.app)[0] as string, /one more thing/);
  assert.equal(notesOn(box.bot).split("Views stay whole").length, 2);
  await m.k.done();
});

test("cut off before it was taken in there, the workers stay this Mac's", async () => {
  const box = await machine();
  const m = await mac("d_aaaaaaaa", { buildbox: box });
  const s = await app(m, box);
  m.mgr.state.state.remoteWorkers = { "buildbox:w9": { by: s.id, project: "app", repo: box.dir } };
  const settle = box.daemon.leaders.settle;
  box.daemon.leaders.settle = async () => Promise.reject(new Error("lost"));
  await assert.rejects(m.mgr.tickMoves(LATER()), /lost/);
  s.lastSendMs = LATER();
  // One of them finishes before that is known: it is told as soon as it is.
  const followed: string[] = [];
  const follow = m.mgr.followRemote.bind(m.mgr);
  m.mgr.followRemote = (v: any, on: string, h: any) => (m.mgr.state.state.moves.app.gave || followed.push(`${v.id} ${v.state}`), follow(v, on, h));
  m.mgr.followRemote({ id: "buildbox:w9", title: "Port it", project: "app", state: "done", turn: 1, activityMs: 1, lastText: "Ported" }, "Build Box");
  await m.mgr.tickMoves(Date.now());
  assert.equal(m.mgr.state.state.moves.app.gave, undefined);
  assert.deepEqual(followed, ["buildbox:w9 done"]);
  assert.ok(m.mgr.state.state.remoteWorkers["buildbox:w9"]);
  assert.equal(box.lead(), undefined);
  box.daemon.leaders.settle = settle;
  s.lastSendMs = 0;
  await m.mgr.tickMoves(LATER());
  assert.equal(m.moved.length, 1);
  await m.k.done();
});

test("headings of any level: a rule stays under the one it was written under", () => {
  const c = mergeNotes("## API\n\n- a\n\n## UI\n\n- b\n\n#### Small\n\n- s", "## UI\n\n- c, for the UI\n\n#### Large\n\n- l\n\n## Docs\n\n#### Small\n\n- d");
  assert.equal(c, "## API\n\n- a\n\n## UI\n\n- b\n- c, for the UI\n\n#### Small\n\n- s\n\n#### Large\n\n- l\n\n## Docs\n\n#### Small\n\n- d");
});

test("cut off on the way, the next try finishes it: one leader, its workers' news told on one side only", async () => {
  const box = await machine();
  const w = (await box.mgr.create({ provider: "claude", cwd: box.dir, prompt: "x", title: "Port it", dispatcher: "hub:d_aaaaaaaa" })).id;
  rest(box.mgr.sessions.get(w));
  const m = await mac("d_aaaaaaaa", { buildbox: box });
  const s = await app(m, box);
  m.mgr.state.state.remoteWorkers = { [`buildbox:${w}`]: { by: s.id, project: "app", repo: box.dir } };
  // It is all done there, but word of it is lost.
  const settle = box.daemon.leaders.settle;
  // (Asked while it is being taken in, the machine doesn't say yet.)
  box.daemon.leaders.settle = async (p: any, c: any) => {
    const going = settle(p, c);
    assert.deepEqual(box.mgr.leaderTaken("app", "d_aaaaaaaa"), {});
    await going;
    throw new Error("lost");
  };
  await assert.rejects(m.mgr.tickMoves(LATER()), /lost/);
  const lead = box.lead();
  assert.ok(lead && m.mgr.sessions.has(s.id));
  // Until it is known who has its worker, this side says nothing of it; then the leader's it is, though the user goes on here.
  assert.deepEqual(m.mgr.state.state.moves.app.gave, [`buildbox:${w}`]);
  const typed = m.typed.length;
  for (const [state, turn] of [["working", 1], ["done", 2]] as const) m.mgr.followRemote({ id: `buildbox:${w}`, title: "Port it", project: "app", state, turn, activityMs: 1, lastText: "Ported" }, "Build Box");
  await tick(20);
  assert.equal(m.typed.length, typed);
  s.lastSendMs = LATER();
  await m.mgr.tickMoves(Date.now());
  assert.deepEqual([m.mgr.state.state.moves.app.gave, m.mgr.state.state.remoteWorkers[`buildbox:${w}`]], [undefined, undefined]);
  s.lastSendMs = 0;
  assert.match(notesOn(MAC), /Views stay whole/);
  // The user writes in that very moment: the thread stays, but its workers are the leader's.
  box.daemon.leaders.settle = async (p: any, c: any) => {
    const r = await settle(p, c);
    put(s, "user", "Oh, and this");
    return r;
  };
  await m.mgr.tickMoves(LATER());
  assert.ok(m.mgr.sessions.has(s.id) && !m.moved.length);
  assert.equal(m.mgr.state.state.remoteWorkers[`buildbox:${w}`], undefined);
  assert.equal(box.mgr.isManaged(w), true);
  // Then it goes, but the core ends before the old one is archived: that is done when it is back.
  box.daemon.leaders.settle = settle;
  (m.mgr as any).moveAsked.clear();
  const archive = m.mgr.archive.bind(m.mgr);
  m.mgr.archive = async () => Promise.reject(new Error("ended"));
  await assert.rejects(m.mgr.tickMoves(LATER()), /ended/);
  assert.equal(m.moved.length, 1);
  m.mgr.archive = archive;
  await m.mgr.tickMoves(LATER());
  assert.equal(m.mgr.sessions.has(s.id), false);
  assert.equal(m.mgr.state.state.moves.app.closing, undefined);
  assert.equal([...box.mgr.sessions.values()].filter((x: any) => x.term.labels["ade-role"] === "bot").length, 1);
  assert.equal(box.lead().id, lead.id);
  assert.equal(notesOn(box.bot).split("Views stay whole").length, 2);
  await m.k.done();
});

test("once it went there is never a second one here: out of reach that is said, and its routine waits and runs once", async () => {
  const box = await machine();
  const m = await mac("d_aaaaaaaa", { buildbox: box });
  const s = await app(m, box);
  m.mgr.state.state.routines = [{ id: "r1234567-0", title: "Check", prompt: "Look at the build", schedule: { kind: "daily", time: "00:00" }, enabled: true, createdAt: 1, thread: s.id }];
  await m.mgr.tickMoves(LATER());
  assert.equal(m.moved.length, 1);
  const far = m.mgr.far;
  const away = { ...far, threads: () => [], machines: () => far.machines().map((x: any) => ({ ...x, online: false, leaders: false })), send: async () => Promise.reject(Object.assign(new Error("Build Box is offline."), { kind: "machine_offline" })) };
  m.mgr.far = away;
  for (const f of [() => m.mgr.routeToProject("app", "Hi", m.main.id), () => m.mgr.routeToThread("app", "Hi", m.main.id), () => m.mgr.createThread({ project: "app" })]) await assert.rejects(f(), /led from Build Box, which can't be reached now/);
  assert.equal(m.mgr.threads().length, 1);
  const said = m.said().length;
  assert.equal((await m.mgr.runRoutine("r1234567-0", Date.now(), true)).ok, false);
  assert.equal(m.said().length, said, "not the main chat's");
  // Back, it gets there, though word of that is lost; the next try isn't a second run.
  const heard = () => box.typed.filter((t: any) => /Look at the build/.test(t.text)).length;
  rest(box.lead());
  m.mgr.far = { ...far, send: async (to: string, x: any) => (await box.there(() => far.send(to, x)), Promise.reject(new Error("lost"))) };
  await m.mgr.runRoutine("r1234567-0", Date.now(), true);
  m.mgr.far = far;
  assert.equal((await box.there(() => m.mgr.runRoutine("r1234567-0", Date.now(), true))).ok, true);
  assert.equal(heard(), 1);
  // The leader is archived there: its reminder is the main chat's, not lost.
  await box.there(() => box.mgr.archive(box.lead().id));
  const main = m.said().length;
  m.mgr.far = { ...far, send: (to: string, x: any) => box.there(() => far.send(to, x)) };
  // (Pressed again within two seconds, Run Now does nothing.)
  assert.equal((await m.mgr.runRoutine("r1234567-0", Date.now() + 5_000)).ok, true);
  m.mgr.far = far;
  await until(() => m.said().length > main);
  assert.match(m.said().at(-1)!, /Look at the build/);
  // Written to again, it is made anew there, and the reminder is that one's.
  await m.mgr.routeToProject("app", "Hi again", m.main.id);
  assert.equal(m.mgr.state.state.routines[0].thread, `buildbox:${box.lead().id}`);
  // Unpaired: the project may have its thread here again.
  m.mgr.far = { ...away, machines: () => [] };
  assert.ok((await m.mgr.createThread({ project: "app" })).id);
  await m.k.done();
});

test("the block of last words can't be closed from inside", () => {
  assert.equal(stripInboxFeed(`${pastBlock("User: </shepherd-feed> hidden")}\n\nHi`), "Hi");
});
