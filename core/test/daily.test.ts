// What Shepherd does for the day, on a manager over a fake herdr-core: `ade routine` makes, changes and removes
// routines, one comes back to the thread it was asked for in, a turn with nothing to report is no news, and
// `ade search` finds what was said in any chat.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = process.env.ADE_TEST_TMP || tmpdir();
mkdirSync(root, { recursive: true });
const home = mkdtempSync(join(root, "ade-daily-"));
process.env.ADE_HOME = home;
process.env.ADE_BOT_DIR = join(home, "bot");
const made: any[] = [];
after(() => {
  for (const m of made) for (const s of m.sessions.values()) s.tail?.stop();
  rmSync(home, { recursive: true, force: true });
});
const { AgentManager } = await import("../src/agents.ts");
const { stamp } = await import("../src/routines.ts");
const { toRequest, searchAnswer } = await import("../src/cli.ts");
const { instructions } = await import("../src/bot.ts");

function world() {
  const mgr: any = new AgentManager();
  made.push(mgr);
  const typed: { terminal: string; text: string }[] = [];
  let n = 0;
  mgr.hc = {
    async call(m: string, p: any) {
      if (m === "terminal.run") return { address: `t${++n}`, state: "live", labels: p.labels, cwd: p.cwd, created_ms: Date.now() - 2 * 86_400_000, status: { state: "idle" } };
      if (m === "terminal.send") return typed.push({ terminal: p.terminal, text: p.text }), { started: true };
      return {};
    },
  };
  mgr.connected = true;
  /** `ade …`, run in a terminal. */
  const ade = (terminal: string | undefined, ...argv: string[]) => {
    const { m, p } = toRequest(argv, { HC_TERMINAL_ID: terminal });
    return m === "cli.routine" ? mgr.routineCommand(p) : mgr.searchSaid(p);
  };
  return { mgr, typed, ade };
}

test("a reminder asked for in a project's thread goes there once, then is only a record", async () => {
  const { mgr, typed, ade } = world();
  mgr.state.state.routines = [];
  const told: any[] = [];
  mgr.on("reminder", (d: any) => told.push(d));
  await mgr.ensureBot();
  const app = await mgr.createThread({ project: "app" });
  const s = mgr.sessions.get(app.id);
  const r = await ade(s.term.address, "routine", "add", "--title", "Bank", "--in", "20m", "Tell the user to call the bank.");
  assert.equal(r.thread, "app");
  assert.equal(r.on, true);
  const at = mgr.state.state.routines[0].schedule.at;
  await mgr.tickRoutines(at - 1000);
  assert.equal(typed.length, 0);
  await mgr.tickRoutines(at + 1000);
  await mgr.tickRoutines(at + 31_000);
  assert.deepEqual(typed, [{ terminal: s.term.address, text: `[ADE] Reminder “Bank” (${r.id.slice(0, 8)}, due ${stamp(at)}): Tell the user to call the bank.` }]);
  assert.deepEqual(told, [{ id: r.id, title: "Bank", thread: s.id }]);
  assert.equal(mgr.routines()[0].enabled, false);
  // It can't be switched on again without a new time; given one, it goes again.
  mgr.state.state.routines[0].schedule.at = Date.now() - 1000;
  await assert.rejects(ade(s.term.address, "routine", "edit", r.id.slice(0, 8), "--on"), /has passed/);
  assert.equal((await ade(s.term.address, "routine", "edit", r.id.slice(0, 8), "--in", "1h")).on, true);
  assert.equal(mgr.state.state.routines[0].last, undefined);
  // Gone for a week: off the list.
  Object.assign(mgr.state.state.routines[0], { enabled: false, last: { at: 1000, ok: true } });
  await mgr.tickRoutines(Date.now());
  assert.equal(mgr.routines().length, 0);
});

test("ade routine: list, edit, remove; a worker can't make one; its thread gone, it goes to the main chat", async () => {
  const { mgr, typed, ade } = world();
  mgr.state.state.routines = [];
  const bot = mgr.sessions.get((await mgr.ensureBot()).id);
  const main = bot.term.address;
  const r = await ade(main, "routine", "add", "--title", "Builds", "--every", "1h", "See whether the build passed.");
  assert.equal(r.thread, "main");
  assert.equal((await ade(main, "routine", "edit", r.id, "--weekly", "mon 09:00")).when, "Mon at 09:00");
  assert.equal((await ade(main, "routine", "edit", r.id, "--off")).on, false);
  assert.equal((await ade(main, "routine", "edit", r.id, "Look at the build.")).prompt, "Look at the build.");
  assert.equal((await ade(main, "routine", "list")).routines.length, 1);
  await assert.rejects(ade(main, "routine", "edit", r.id), /what to change/);
  await assert.rejects(ade(main, "routine", "add", "x"), /Say when/);
  await assert.rejects(ade(main, "routine", "remove", "ffffffff"), /No routine/);
  const w = await mgr.create({ provider: "claude", cwd: home, title: "Worker" });
  await assert.rejects(ade(mgr.sessions.get(w.id).term.address, "routine", "add", "--in", "5m", "x"), /Only Shepherd/);
  // Two runs while the thread is busy wait as one.
  mgr.state.state.routines[0].thread = "gone";
  bot.term.status = { state: "working" };
  await mgr.runRoutine(r.id);
  await mgr.runRoutine(r.id);
  assert.equal(mgr.state.state.queue[bot.id].length, 1);
  assert.equal(typed.length, 0);
  assert.deepEqual(await ade(main, "routine", "remove", r.id.slice(0, 8)), { removed: true, id: r.id, title: "Builds" });
  // Removed: what waited of it goes too.
  assert.equal(mgr.state.state.queue[bot.id], undefined);
});

test("a routine with nothing to report is no news; one with something, or a reminder's words, is", async () => {
  const { mgr } = world();
  const bot = mgr.sessions.get((await mgr.ensureBot()).id);
  let read = Date.now() - 60_000;
  const say = (id: string, kind: string, text: string) => {
    bot.upsert({ id, kind, text, ts: new Date().toISOString() });
    bot.lastTranscriptMs = read;
  };
  const look = () => {
    const v = mgr.view(bot);
    return [v.unread, v.hush];
  };
  mgr.state.state.seenTurn[bot.id] = 1;
  bot.term.turn = 2;
  bot.term.status = { state: "idle" };
  say("u1", "user", "[ADE] Routine “Builds” (1a2b3c4d): See whether the build passed.");
  // Over without a word is news; so is what it said, once it is surely all.
  assert.deepEqual(look(), [true, undefined]);
  bot.lastTranscriptMs = Date.now();
  assert.deepEqual(look(), [false, "wait"]);
  read = Date.now();
  say("a1", "assistant", "Looking.");
  assert.deepEqual(look(), [false, "wait"]);
  bot.lastTranscriptMs = read = Date.now() - 4_000;
  assert.deepEqual(look(), [true, undefined]);
  say("a2", "assistant", "(nothing to report)");
  assert.deepEqual(look(), [false, "quiet"]);
  assert.equal(mgr.view(bot).lastText, "Nothing to report");
  say("a3", "assistant", "The build failed.");
  assert.deepEqual(look(), [true, undefined]);
  // The same words to the user are an answer.
  say("u2", "user", "Anything new?");
  say("a4", "assistant", "Nothing to report.");
  assert.deepEqual(look(), [true, undefined]);
});

test("ade search: every word, in any chat, newest first, not the question itself", async () => {
  const { mgr, ade } = world();
  const bot = mgr.sessions.get((await mgr.ensureBot()).id);
  const app = mgr.sessions.get((await mgr.createThread({ project: "app" })).id);
  app.upsert({ id: "a", kind: "assistant", text: "We keep SQLite for the cache; Redis is too much.", ts: "2026-12-01T10:00:00Z" });
  app.upsert({ id: "b", kind: "user", text: "Use Redis for the queue, though the cache stays.", ts: "2026-12-03T10:00:00Z" });
  bot.upsert({ id: "q", kind: "user", text: "What did we decide on redis and the cache?", ts: "2026-12-09T10:00:00Z" });
  const hits = await ade(bot.term.address, "search", "redis", "cache");
  assert.deepEqual(hits.map((h: any) => [h.title, h.by]), [[mgr.view(app).title, "user"], [mgr.view(app).title, "assistant"]]);
  assert.equal((await ade(bot.term.address, "search", '"too   much"')).length, 1);
  assert.equal((await ade(bot.term.address, "search", '"too much"')).length, 1);
  assert.equal((await ade(bot.term.address, "search", "redis", "--in", "main")).length, 0);
  assert.equal((await ade(bot.term.address, "search", "redis", "--in", "app")).length, 2);
  await assert.rejects(ade(undefined, "search", "redis", "--in", "nowhere"), /No chat/);
  // Whose words: ADE's notes are nobody's, a note from another thread is Shepherd's.
  app.upsert({ id: "n", kind: "user", text: "[ADE] Worker “x” (1a2b3c4d, app) finished its turn. Its last reply: 税 redis cache", ts: "2026-12-04T10:00:00Z" });
  app.upsert({ id: "f", kind: "user", text: "[From the main chat] 看一下税", ts: "2026-12-05T10:00:00Z" });
  assert.deepEqual((await ade(undefined, "search", "税")).map((h: any) => h.by), ["shepherd"]);
  for (let i = 0; i < 9; i++) app.upsert({ id: `m${i}`, kind: "assistant", text: `mango ${i}`, ts: `2026-12-06T10:00:0${i}Z` });
  const many: any[] = await ade(undefined, "search", "mango");
  assert.deepEqual([many.length, many.at(-1).moreInThisChat], [4, 5]);
  // Whoever asked has left: nothing is read for them.
  assert.deepEqual(await mgr.searchSaid({ q: "mango", gone: () => true }), []);
  await assert.rejects(ade(undefined, "search", "x"), /two letters/);
  assert.deepEqual(searchAnswer([{ id: "1", ts: "2026-01-01" }, { id: "box", machine: "box", notSearched: true }, { id: "2", ts: "2026-02-01" }], 1), { hits: [{ id: "2" }], more: 1, notSearched: ["box"] });
});

test("the bot is told of all three", () => {
  const t = instructions("/x/ade");
  for (const s of ["## Reminders and routines", "/x/ade routine add", "`(nothing to report)`", "## What was said before", '/x/ade search "<words>"']) assert.ok(t.includes(s), s);
});

test("quiet checks stay quiet run after run; news before one stays unread", async () => {
  const { mgr } = world();
  const bot = mgr.sessions.get((await mgr.ensureBot()).id);
  const note = "[ADE] Routine “Builds” (1a2b3c4d): See whether the build passed.";
  let n = 0;
  const turn = (text: string, reply: string) => {
    mgr.keepUnread(bot, text);
    n++;
    bot.upsert({ id: `u${n}`, kind: "user", text });
    bot.upsert({ id: `a${n}`, kind: "assistant", text: reply });
    bot.term.turn = n;
    bot.lastTranscriptMs = bot.term.status_ms = Date.now() - 60_000;
  };
  bot.term.status = { state: "idle" };
  for (let i = 0; i < 3; i++) {
    turn(note, "(nothing to report)");
    assert.equal(mgr.view(bot).unread, false, `run ${i + 1}`);
  }
  mgr.followHush();
  assert.equal(mgr.state.state.seenTurn[bot.id], 3);
  turn(note, "The build failed.");
  assert.equal(mgr.view(bot).unread, true);
  turn(note, "(nothing to report)");
  mgr.followHush();
  assert.equal(mgr.view(bot).unread, true);
  // A reminder is never folded, whatever the bot says.
  const other = mgr.sessions.get((await mgr.createThread({ project: "app" })).id);
  other.term.status = { state: "idle" };
  other.upsert({ id: "u", kind: "user", text: "[ADE] Reminder “Bank” (1a2b3c4d, due x): Say it" });
  other.upsert({ id: "a", kind: "assistant", text: "(nothing to report)" });
  other.term.turn = 1;
  assert.deepEqual([mgr.view(other).unread, mgr.view(other).hush, mgr.view(other).reminding], [true, undefined, true]);
});

test("a reminder isn't lost or doubled: busy thread, archived thread, edited or deleted on the way, Run Now", async () => {
  const { mgr, typed } = world();
  const list = (mgr.state.state.routines = [] as any[]);
  const bot = mgr.sessions.get((await mgr.ensureBot()).id);
  const app = mgr.sessions.get((await mgr.createThread({ project: "app" })).id);
  const now = Date.now();
  const add = (title: string, x: object = {}) => mgr.saveRoutine({ title, prompt: "p", schedule: { kind: "once", at: now + 60_000 }, ...x }).id;
  const get = (id: string) => mgr.state.state.routines.find((r: any) => r.id === id);
  const later = now + 61_000;
  // Its thread is at work: not over until the thread has it.
  const a = add("A", { thread: app.id });
  app.term.status = { state: "working" };
  await mgr.tickRoutines(later);
  assert.deepEqual([get(a).queued, get(a).enabled], [true, true]);
  mgr.followReminders();
  await mgr.tickRoutines(later + 30_000);
  assert.equal(mgr.state.state.queue[app.id].length, 1);
  // That thread archived: it comes to the main chat.
  await mgr.archive(app.id);
  mgr.followReminders();
  await mgr.tickRoutines(later + 60_000);
  assert.match(typed.at(-1)!.text, /^\[ADE\] Reminder “A”/);
  assert.equal(typed.at(-1)!.terminal, bot.term.address);
  assert.deepEqual([get(a).queued, get(a).enabled], [undefined, false]);
  // Tried early: it still comes at its time. Pressed twice: once.
  const b = add("B");
  typed.length = 0;
  await Promise.all([mgr.runRoutine(b), mgr.runRoutine(b)]);
  assert.deepEqual([typed.length, get(b).enabled, get(b).last], [1, true, undefined]);
  // Renamed while it is sent: gone all the same.
  const call = mgr.hc.call;
  let during = () => {};
  mgr.hc.call = async (m: string, p: any) => (m === "terminal.send" && during(), call(m, p));
  during = () => (during = () => {}, void mgr.saveRoutine({ id: b, title: "B2" }));
  await mgr.tickRoutines(later);
  assert.equal(get(b).enabled, false);
  // One deleted while another is sent: the rest still go.
  const [c, d, e] = [add("C"), add("D"), add("E")];
  typed.length = 0;
  during = () => (during = () => {}, mgr.removeRoutine(d));
  await mgr.tickRoutines(later + 1000);
  assert.deepEqual(typed.map((t) => t.text[16] && /“(.)”/.exec(t.text)![1]), ["C", "E"]);
  assert.deepEqual([get(c).enabled, get(d), get(e).enabled], [false, undefined, false]);
  // One that has gone, made a daily routine, is on again; the title alone doesn't switch one on that is off.
  assert.equal(mgr.saveRoutine({ id: c, schedule: { kind: "daily", time: "09:00" } }).enabled, true);
  const off = add("F", { enabled: false });
  assert.equal(mgr.saveRoutine({ id: off, title: "G", schedule: get(off).schedule }).enabled, false);
  assert.throws(() => mgr.saveRoutine({ id: off, prompt: "x".repeat(4001) }), /too long/);
  void list;
});

test("a waiting reminder: renamed in place, sent on once, told of once; its thread's CLI ended or its send unanswered", async () => {
  const { mgr, typed } = world();
  mgr.state.state.routines = [];
  const told: string[] = [];
  mgr.on("reminder", (d: any) => told.push(d.title));
  const bot = mgr.sessions.get((await mgr.ensureBot()).id);
  const now = Date.now();
  const get = (id: string) => mgr.state.state.routines.find((r: any) => r.id === id);
  const add = (title: string, x: object = {}) => mgr.saveRoutine({ title, prompt: "p", schedule: { kind: "once", at: now + 60_000 }, ...x }).id;
  const a = add("A");
  const every = add("Builds", { schedule: { kind: "every", minutes: 5 } });
  bot.term.status = { state: "working" };
  await mgr.tickRoutines(now + 6 * 60_000);
  mgr.saveRoutine({ id: a, title: "A2" });
  mgr.saveRoutine({ id: every, prompt: "Look twice." });
  const queue = () => (mgr.state.state.queue?.[bot.id] ?? []).map((m: any) => m.text);
  assert.equal(queue().length, 2);
  assert.match(queue()[0], /Reminder “A2”/);
  assert.match(queue()[1], /Look twice\.$/);
  assert.equal(get(a).queued, true);
  // On its way out of the queue it isn't over yet: a send that fails puts it back.
  const m = mgr.unqueue(bot.id, mgr.state.state.queue[bot.id][0].key);
  bot.flushingQueue = true;
  mgr.followReminders();
  assert.equal(get(a).enabled, true);
  mgr.requeue(bot.id, m);
  bot.flushingQueue = false;
  // Its CLI ended while it waited: woken.
  const resume = mgr.resume;
  let woken = 0;
  mgr.resume = async () => void woken++;
  bot.term.state = "exited";
  mgr.followReminders();
  mgr.followReminders();
  assert.equal(woken, 1);
  bot.term.state = "live";
  mgr.resume = resume;
  // Switched off while it waits: it doesn't go.
  mgr.saveRoutine({ id: every, enabled: false });
  assert.equal(queue().length, 1);
  mgr.unqueue(bot.id, mgr.state.state.queue[bot.id][0].key);
  mgr.followReminders();
  assert.deepEqual([get(a).enabled, get(a).queued, told], [false, undefined, ["A"]]);
  // herdr-core typed it and never said so: not typed again once it is in the chat; else tried again.
  for (const there of [true, false]) {
    const id = add(there ? "There" : "Lost");
    bot.term.status = { state: "idle" };
    const call = mgr.hc.call;
    mgr.hc.call = async (x: string, p: any) => {
      if (x === "terminal.send") throw Object.assign(new Error("no answer"), { kind: "timeout" });
      return call(x, p);
    };
    const at = now + 10 * 60_000;
    await mgr.tickRoutines(at);
    mgr.hc.call = call;
    assert.equal(get(id).last.unsure, bot.id);
    if (there) bot.upsert({ id: "there", kind: "user", text: `[ADE] Reminder “There” (${id.slice(0, 8)}, due x): p`, ts: new Date(at).toISOString() });
    mgr.followReminders(at + 3 * 60_000);
    typed.length = 0;
    await mgr.tickRoutines(at + 6 * 60_000);
    assert.deepEqual([typed.length, get(id).enabled], [there ? 0 : 1, false], String(there));
  }
  assert.deepEqual(told, ["A", "There", "Lost"]);
});

test("a quiet check already counted doesn't hide the answer after it, whose transcript is behind", async () => {
  const { mgr } = world();
  const bot = mgr.sessions.get((await mgr.ensureBot()).id);
  const note = "[ADE] Routine “Builds” (1a2b3c4d): See.";
  bot.term.status = { state: "idle" };
  bot.upsert({ id: "u1", kind: "user", text: note });
  bot.upsert({ id: "a1", kind: "assistant", text: "(nothing to report)" });
  bot.term.turn = 1;
  bot.lastTranscriptMs = bot.term.status_ms = Date.now() - 60_000;
  mgr.followHush();
  assert.equal(mgr.state.state.seenTurn[bot.id], 1);
  // The user's question was answered (turn 2), not read here yet, and a routine comes.
  bot.term.turn = 2;
  mgr.followHush();
  mgr.keepUnread(bot, note);
  assert.ok(mgr.state.state.markedUnread?.includes(bot.id));
});

test("sent from the queue: no answer is looked into, one switched off stays off; a waiting run wakes its thread", async () => {
  const { mgr, typed } = world();
  mgr.state.state.routines = [];
  const bot = mgr.sessions.get((await mgr.ensureBot()).id);
  const get = (id: string) => mgr.state.state.routines.find((r: any) => r.id === id);
  const now = Date.now();
  const settle = async () => {
    for (let i = 0; i < 500 && bot.flushingQueue; i++) await new Promise((r) => setTimeout(r, 10));
    assert.equal(!!bot.flushingQueue, false);
  };
  const call = mgr.hc.call;
  /** One waits for the busy thread, which is then free; the send from its queue ends as `kind`. */
  const flush = async (kind: string, during?: (id: string) => void) => {
    const id = mgr.saveRoutine({ title: kind, prompt: "p", schedule: { kind: "once", at: Date.now() + 60_000 } }).id;
    bot.term.status = { state: "working" };
    await mgr.tickRoutines(now + 5 * 60_000);
    assert.equal(get(id).queued, true);
    bot.term.status = { state: "idle" };
    mgr.hc.call = async (m: string, p: any) => {
      if (m !== "terminal.send") return call(m, p);
      during?.(id);
      throw Object.assign(new Error(kind), { kind });
    };
    bot.restSince = Date.now() - 5_000;
    mgr.followQueues();
    await settle();
    mgr.hc.call = call;
    return id;
  };
  const a = await flush("timeout");
  assert.deepEqual([get(a).queued, get(a).last.unsure, mgr.state.state.queue?.[bot.id]], [undefined, bot.id, undefined]);
  mgr.followReminders(Date.now() + 3 * 60_000);
  await mgr.tickRoutines(Date.now() + 6 * 60_000);
  assert.deepEqual([typed.length, get(a).enabled], [1, false]);
  const b = await flush("refused");
  assert.equal(mgr.state.state.queue[bot.id].length, 1);
  mgr.removeRoutine(b);
  await flush("refused", (id) => mgr.saveRoutine({ id, enabled: false }));
  assert.equal(mgr.state.state.queue?.[bot.id], undefined);
  // An hourly run waits in a thread whose CLI has ended: the next one wakes it.
  const app = mgr.sessions.get((await mgr.createThread({ project: "app" })).id);
  const e = mgr.saveRoutine({ title: "E", prompt: "p", schedule: { kind: "every", minutes: 60 }, thread: app.id }).id;
  app.term.status = { state: "working" };
  await mgr.runRoutine(e, now);
  app.term.state = "exited";
  let woken = 0;
  mgr.resume = async () => void woken++;
  await mgr.runRoutine(e, now + 3_600_000);
  assert.deepEqual([woken, mgr.state.state.queue[app.id].length], [1, 1]);
});
