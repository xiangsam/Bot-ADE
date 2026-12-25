// Questions between Shepherd's threads: typed into the other one, its one reply taken back.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = mkdtempSync(join(tmpdir(), "ade-asks-"));
process.env.ADE_HOME = home;
process.env.ADE_BOT_DIR = join(home, "bot");
const made: any[] = [];
after(() => {
  for (const m of made) for (const s of m.sessions.values()) s.tail?.stop();
  rmSync(home, { recursive: true, force: true });
});
const { replyTo, questionNote } = await import("../src/asks.ts");
const { wakeNote, isDecisionRequest } = await import("../src/bot.ts");
const { toRequest } = await import("../src/cli.ts");

const Q = questionNote("1a2b3c4d", "#web (5e6f7a8b)", "Which login?");
let n = 0;
const user = (text: string) => ({ id: `u${++n}`, kind: "user" as const, text });
const said = (text: string) => ({ id: `a${++n}`, kind: "assistant" as const, text });
const step = (detail: string, result = "") => ({ id: `t${++n}`, kind: "tool" as const, title: "Bash", detail, result });
const news = (id: string, event: any = "finished") => user(wakeNote({ event, id, title: "Look at login", where: "app", reply: "It uses OAuth.", question: "Run ls?" }));
const DECIDE = "**Two ways**\n\n**Needs your call: which one?**\n- **Option A** (recommended): keep it — nothing changes\n- **Option B**: drop it — less code";
const look = (items: any[], resting = true, given: string[] = []) => replyTo("1a2b3c4d", items, resting, isDecisionRequest, given) as any;

test("the answer is the last reply of the question's own turn, once that is over", () => {
  assert.equal(look([user("hi"), said("hello")]).state, "missing");
  const t = [user("hi"), said("hello"), user(Q), said("Let me look."), step("ade overview"), said("OAuth.")];
  assert.equal(look(t, false).state, "waiting");
  assert.equal(look(t).text, "OAuth.");
  // What the user writes there next is another matter.
  assert.equal(look([...t, user("Thanks"), said("Sure.")], false).text, "OAuth.");
  assert.equal(look([user(Q)]).state, "silent");
  // Another message came before it had begun: what that got is no answer.
  assert.equal(look([user(Q), user("What is our churn?"), said("4 %.")]).state, "skipped");
  assert.equal(look([user(Q), user("What is our churn?"), said("4 %."), user(Q), said("OAuth.")]).text, "OAuth.");
});

test("what it says on the way is no answer: a message in the middle, a stop", () => {
  const begun = [user(Q), said("Let me look."), step("grep login")];
  const other = wakeNote({ event: "finished", id: "99999999-1", title: "Other", where: "app", reply: "x" });
  assert.equal(look([...begun, user(other)], false).state, "waiting");
  assert.equal(look([...begun, user(other), said("OAuth.")]).text, "OAuth.");
  // The user's own: what comes may be for them, so it is asked again.
  assert.equal(look([...begun, user("And our churn?")], false).state, "waiting");
  assert.deepEqual([look([...begun, user("And our churn?"), said("4 %.")]).state, look([...begun, user("And our churn?"), said("4 %.")]).said.text], ["skipped", "4 %."]);
  const stop = { id: "s1", kind: "system" as const, text: "Interrupted" };
  assert.equal(look([user(Q), said("Let me look."), stop]).state, "stopped");
  assert.equal(look([...begun, stop, user("Do the footer"), said("Done.")]).state, "stopped");
  // Over with a step: what it had said is kept.
  assert.deepEqual([look(begun).state, look(begun).said.text], ["silent", "Let me look."]);
});

test("with workers started for it, the answer is what it says once the last has reported", () => {
  const W = ["0fe8e488-1111", "1fe8e488-1111"];
  const start = [user(Q), step("$A dispatch …"), said("Looking in the code.")];
  assert.deepEqual(look(start, true, W).workers, W);
  assert.equal(look([...start, news("99999999-1"), said("Something else finished.")], true, W).state, "waiting");
  const one = [...start, news(W[0]!), said("OAuth. The second value isn't in yet.")];
  assert.deepEqual(look(one, true, W).workers, [W[1]]);
  assert.equal(look(one, true, W).soFar.text, "OAuth. The second value isn't in yet.");
  assert.equal(look([...one, news(W[1]!), said("OAuth, for 30 days.")], true, W).text, "OAuth, for 30 days.");
  // Both at once, and one of them with work of the user's in between.
  assert.equal(look([...start, news(W[0]!), news(W[1]!), said("OAuth, for 30 days.")], true, W).text, "OAuth, for 30 days.");
  assert.equal(look([...start, user("Fix the footer"), said("On it."), news(W[0]!), said("OAuth.")], true, [W[0]!]).text, "OAuth.");
  // A follow-up to the same worker goes on; its question counts only when it ends up with the user.
  const w = [W[0]!];
  const more = [...start, news(W[0]!), step('ade message 0fe8e488 "Which file?"'), said("Asked it.")];
  assert.equal(look(more, true, w).state, "waiting");
  assert.equal(look([...more, news(W[0]!), said("In login.ts.")], true, w).text, "In login.ts.");
  const blocked = [...start, news(W[0]!, "blocked"), step("ade answer 0fe8e488 1 --question ab"), said("Approved.")];
  assert.equal(look(blocked, true, w).state, "waiting");
  assert.equal(look([...start, news(W[0]!, "blocked"), said(DECIDE)], true, w).text, DECIDE);
  assert.equal(look([...blocked, news(W[0]!, "failed"), said("It failed.")], true, w).text, "It failed.");
  // Only a command's own words name a worker: a list of agents doesn't.
  assert.equal(look([user(Q), step("ade overview", '[{"id":"99999999-1111"}]'), said("OAuth.")]).text, "OAuth.");
});

async function world() {
  const { AgentManager } = await import("../src/agents.ts");
  const mgr: any = new AgentManager();
  made.push(mgr);
  const typed: { to: string; text: string }[] = [];
  const w = { fail: false };
  let t = 0;
  mgr.hc = {
    async call(m: string, p: any) {
      if (m === "terminal.run") return { address: `t${++t}`, state: "live", labels: p.labels, cwd: p.cwd, created_ms: Date.now() - 60_000, status: { state: "idle" } };
      if (m === "terminal.send") {
        if (w.fail) throw new Error("away");
        const s = [...mgr.sessions.values()].find((x: any) => x.term.address === p.terminal) as any;
        typed.push({ to: s.id, text: p.text });
        s.upsert({ id: `m${++n}`, kind: "user", text: p.text, ts: new Date().toISOString() });
        return { started: true };
      }
      return {};
    },
  };
  mgr.connected = true;
  mgr.state.state.asks = undefined;
  mgr.state.state.projects = [{ path: "/home/ade/app", lastUsedMs: 1 }];
  const general = await mgr.ensureBot();
  const app = await mgr.createThread({ project: "app" });
  const s = (id: string) => mgr.sessions.get(id);
  const says = (id: string, text: string) => s(id).upsert({ id: `r${++n}`, kind: "assistant", text, ts: new Date().toISOString() });
  /** Looks twice, `ms` apart, and lets a send go through. */
  const sent = async () => {
    for (let i = 0; i < 200 && mgr.returning.size; i++) await new Promise((r) => setTimeout(r, 25));
  };
  const follow = async (ms = 4_000) => {
    const now = Date.now();
    mgr.followAsks(now);
    mgr.followAsks(now + ms);
    await sent();
    // Seen in the asker's chat: over.
    mgr.followAsks(now + ms);
  };
  /** Archived. */
  const gone = (id: string) => (s(id).tail?.stop(), mgr.sessions.delete(id));
  return { mgr, typed, w, general, app, s, says, follow, gone, sent };
}

test("asked, answered once, and taken back to the thread that asked", async () => {
  const { mgr, typed, general, app, s, says, follow } = await world();
  const r = await mgr.askThread("#app", "Which login does it use?", general.id);
  assert.deepEqual([r.thread, r.title, r.queued], [app.id, "#app", false]);
  assert.deepEqual(mgr.view(s(general.id)).asking, [{ id: r.asked }]);
  assert.equal(typed.at(-1)!.to, app.id);
  assert.match(typed.at(-1)!.text, /^\[ADE\] Question [0-9a-f]{8} from the main chat: Which login does it use\?/);
  // Neither passed on, nor asked twice.
  await assert.rejects(mgr.askThread("main", "What for?", app.id), /isn't passed on/);
  await assert.rejects(mgr.askThread("app", "And?", general.id), /still has a question/);
  const before = typed.length;
  await follow(10_000);
  assert.equal(typed.length, before);
  says(app.id, "OAuth.");
  mgr.followAsks(Date.now());
  assert.equal(typed.length, before);
  await follow();
  assert.equal(typed.length, before + 1);
  assert.equal(typed.at(-1)!.to, general.id);
  assert.match(typed.at(-1)!.text, new RegExp(`^\\[ADE\\] Answer ${r.asked} from #app \\(${app.id.slice(0, 8)}\\): OAuth\\.\\n\\n\\(You asked: “Which login`));
  assert.equal(mgr.state.state.asks, undefined);
  await follow();
  assert.equal(typed.length, before + 1);
  // No new question over an answer; one the user writes for is fine.
  await assert.rejects(mgr.askThread("app", "More?", general.id), /answer you asked for/);
  s(general.id).upsert({ id: `u${++n}`, kind: "user", text: "Ask it more", ts: new Date().toISOString() });
  await mgr.askThread("app", "More?", general.id);
  await assert.rejects(mgr.askThread("app", "x", undefined), /Only one of Shepherd's threads/);
  await assert.rejects(mgr.askThread("nowhere", "x", general.id), /No thread/);
  assert.equal((toRequest(["thread", "ask", "app", "Which", "login?"]) as any).p.question, "Which login?");
});

test("a busy thread answers later; a failed return is tried again; a decision waits only where it was asked", async () => {
  const { mgr, typed, w, general, app, s, says, follow, sent } = await world();
  s(app.id).term.status = { state: "working" };
  const r = await mgr.askThread("app", "Which one?", general.id);
  assert.equal(r.queued, true);
  await follow(10 * 60_000);
  assert.equal(mgr.state.state.asks.length, 1);
  const q = mgr.state.state.queue[app.id].pop().text;
  delete mgr.state.state.queue[app.id];
  s(app.id).upsert({ id: `m${++n}`, kind: "user", text: q, ts: new Date().toISOString() });
  s(app.id).term.status = { state: "idle" };
  says(app.id, DECIDE);
  const item = s(app.id).list().at(-1).id;
  w.fail = true;
  await follow();
  // Kept with its text, as a restarted core finds it.
  assert.match(mgr.state.state.asks[0].note, /^\[ADE\] Answer /);
  assert.equal(mgr.view(s(app.id)).asks, undefined);
  w.fail = false;
  // Typed, but the core ended before it noted that: not typed again.
  mgr.followAsks(Date.now() + 20_000);
  await sent();
  mgr.state.state.asks[0].sent = undefined;
  const n1 = typed.length;
  mgr.followAsks(Date.now() + 40_000);
  assert.equal(typed.length, n1);
  assert.equal(mgr.state.state.asks, undefined);
  assert.equal(typed.at(-1)!.to, general.id);
  assert.match(typed.at(-1)!.text, /Needs your call/);
  assert.ok(mgr.decisions()[`${app.id}:${item}`] > 0);
});

test("no answer says why: archived, taken off the queue, or silent; an asker that is gone is told nothing", async () => {
  for (const [why, act] of [
    [/archived before/, (x: any) => x.gone(x.app.id)],
    [/didn't reach it/, (x: any) => x.s(x.app.id).items.clear()],
    [/it said nothing/, () => {}],
    [/was cleared/, (x: any) => (x.mgr.followAsks(Date.now()), x.s(x.app.id).items.clear())],
    [/was stopped before/, (x: any) => x.s(x.app.id).upsert({ id: "i1", kind: "system", text: "Interrupted" })],
  ] as const) {
    const x = await world();
    await x.mgr.askThread("app", "Which one?", x.general.id);
    act(x);
    await x.follow(3 * 60_000);
    assert.equal(x.typed.at(-1)!.to, x.general.id, String(why));
    assert.match(x.typed.at(-1)!.text, /^\[ADE\] No answer [0-9a-f]{8} from #app \([0-9a-f]{8}\): /);
    assert.match(x.typed.at(-1)!.text, why);
  }
  const x = await world();
  await x.mgr.askThread("main", "What did we decide?", x.app.id);
  const before = x.typed.length;
  x.gone(x.app.id);
  await x.follow();
  assert.equal(x.mgr.state.state.asks, undefined);
  assert.equal(x.typed.length, before);
});

test("the app reads the notes and the step as the core writes them", async () => {
  const { askNote, asksOf, askStates } = await import("../../app/src/lib/asks.ts");
  const { answerNote, noAnswerNote } = await import("../src/asks.ts");
  const q = "Which “login”?\nAnd why (roughly)?";
  assert.deepEqual(askNote(questionNote("1a2b3c4d", "“Notes (old)” (5e6f7a8b)", q)), { kind: "question", id: "1a2b3c4d", name: "“Notes (old)”", thread: "5e6f7a8b", text: q });
  assert.deepEqual(askNote(answerNote("1a2b3c4d", "#app (5e6f7a8b)", q, "OAuth:\n\n- one (2 days)")), { kind: "answer", id: "1a2b3c4d", name: "#app", thread: "5e6f7a8b", text: "OAuth:\n\n- one (2 days)", question: "Which “login”? And why (roughly)?" });
  const none = noAnswerNote("1a2b3c4d", "the main chat", q, "it ended.");
  assert.deepEqual([askNote(none)!.kind, askNote(none)!.name, askNote(none)!.text], ["none", "the main chat", "it ended."]);
  assert.equal(askNote("[ADE] Worker “x” (1a2b3c4d, app) ended."), undefined);
  assert.equal(askNote(answerNote("1a2b3c4d", "#app (5e6f7a8b)", q, "It said:\n\n(You asked: “x”)\n\nand more"))!.text, "It said:\n\n(You asked: “x”)\n\nand more");
  assert.equal(askStates([user(none) as any], { asking: [{ id: "1a2b3c4d" }] }, true)("1a2b3c4d").state, "none");
  assert.deepEqual([{ asking: [{ id: "1a2b3c4d" }] }, undefined].flatMap((o) => [true, false].map((w) => askStates([], o, w)("1a2b3c4d").state)), ["waiting", "waiting", "none", ""]);
  const { mgr, general, app } = await world();
  const out = JSON.stringify(await mgr.askThread("app", q, general.id), null, 2);
  const it = (detail: string, result: string) => ({ id: "t", kind: "tool", name: "Bash", title: "", detail, result, status: "done" }) as any;
  const a = asksOf(it(`/x/bin/ade thread ask app "${q}"`, out))[0]!;
  assert.equal(asksOf(it("ade thread ask app x; ade thread ask web y", `${out}\n${out}`)).length, 2);
  assert.deepEqual([a.thread, a.title, a.question], [app.id, "#app", "Which “login”? And why (roughly)?"]);
  assert.deepEqual(asksOf(it("ade thread ask app x", "That is this thread.")), []);
  assert.deepEqual(asksOf(it("ade thread send app x", out)), []);
});

test("the asked thread's turn is no news for the user; its worker's news comes to it; one that can't report is said", async () => {
  const { mgr, typed, general, app, s, says, follow } = await world();
  mgr.state.state.projects = [{ path: "/home/ade/app", lastUsedMs: 1 }, { path: "/home/ade/web", lastUsedMs: 1 }];
  const web = await mgr.createThread({ project: "web" });
  const ask = await mgr.askThread("app", "Which header?", web.id);
  s(app.id).upsert({ id: "d1", kind: "tool", name: "Bash", title: "Bash", detail: "ade dispatch --repo /home/ade/web x", result: '{"id":"0fe8e488-1111"}', status: "done" });
  says(app.id, "Looking.");
  s(app.id).term.turn = 5;
  assert.equal(mgr.view(s(app.id)).unread, false);
  assert.equal(mgr.view(s(app.id)).answering, true);
  mgr.sessions.set("0fe8e488-1111", { ...s(app.id), id: "0fe8e488-1111", term: { ...s(app.id).term, labels: {} }, tail: undefined });
  mgr.noteAskWorker(app.id, "0fe8e488-1111");
  assert.deepEqual(mgr.view(s(web.id)).asking, [{ id: ask.asked, workers: ["0fe8e488-1111"] }]);
  // One the user has it start meanwhile isn't the question's.
  const mine = user("Fix the footer");
  s(app.id).upsert(mine);
  mgr.noteAskWorker(app.id, "88888888-1");
  assert.equal(mgr.state.state.asks[0].workers.length, 1);
  mgr.followAsks(Date.now());
  // Its news waits for the end of the turn under way.
  s(app.id).term.status = { state: "working" };
  assert.equal(mgr.noteTarget({ worker: "0fe8e488-1111", dispatcher: app.id }, mgr.threadRefs()).listening, false);
  s(app.id).term.status = { state: "idle" };
  assert.equal(mgr.noteTarget({ worker: "0fe8e488-1111", dispatcher: app.id }, mgr.threadRefs()).listening, true);
  // By its project it would be #web's.
  const refs = mgr.threadRefs();
  assert.equal(mgr.noteTarget({ worker: "0fe8e488-1111", dispatcher: app.id, project: "web" }, refs).s.id, app.id);
  assert.equal(mgr.noteTarget({ worker: "77777777-1", dispatcher: app.id, project: "web" }, refs).s.id, web.id);
  // Neither passed on over that worker's news.
  s(app.id).upsert(news("99999999-1"));
  await assert.rejects(mgr.askThread("main", "Which header?", app.id), /isn't passed on/);
  const before = typed.length;
  await follow(60_000);
  assert.equal(typed.length, before);
  mgr.sessions.delete("0fe8e488-1111");
  await follow(60_000);
  assert.equal(typed.at(-1)!.to, web.id);
  assert.match(typed.at(-1)!.text, new RegExp(`^\\[ADE\\] No answer ${ask.asked} from #app .*archived or taken over`));
  // Nor is a new question put over "No answer".
  await assert.rejects(mgr.askThread("app", "Again?", web.id), /answer you asked for/);
});

test("a question another message took the turn of is put again; the user can stop waiting", async () => {
  const { mgr, typed, general, app, s, says, follow } = await world();
  const r = await mgr.askThread("app", "Which login?", general.id);
  s(app.id).upsert(user("What is our churn?"));
  says(app.id, "4 %.");
  await follow();
  assert.match(typed.at(-1)!.text, /^\[ADE\] Question /);
  assert.equal(typed.filter((x) => x.to === app.id).length, 2);
  says(app.id, "OAuth.");
  await follow();
  assert.match(typed.at(-1)!.text, new RegExp(`^\\[ADE\\] Answer ${r.asked} from #app .*: OAuth`));
  s(general.id).upsert(user("And?"));
  const again = await mgr.askThread("app", "And?", general.id);
  assert.deepEqual(mgr.stopAsk(again.asked), { stopped: true });
  assert.equal(mgr.view(s(general.id)).asking, undefined);
  const n0 = typed.length;
  says(app.id, "Late.");
  await follow();
  assert.equal(typed.length, n0);
});

test("an answer the user takes off the queue leaves its choice open where it was made", async () => {
  const { mgr, general, app, s, says, follow } = await world();
  await mgr.askThread("app", "Which one?", general.id);
  says(app.id, DECIDE);
  const item = s(app.id).list().at(-1).id;
  s(general.id).term.status = { state: "working" };
  await follow();
  assert.equal(mgr.state.state.queue[general.id].length, 1);
  delete mgr.state.state.queue[general.id];
  s(general.id).term.status = { state: "idle" };
  mgr.followAsks(Date.now() + 10 * 60_000);
  assert.equal(mgr.state.state.asks, undefined);
  assert.ok(!(mgr.decisions()[`${app.id}:${item}`] > 0));
});

test("stopping the wait stops an answer already queued, says so to the thread that asked, once", async () => {
  const { mgr, typed, general, app, s, says, follow } = await world();
  const r = await mgr.askThread("app", "Which one?", general.id);
  says(app.id, DECIDE);
  const item = s(app.id).list().at(-1).id;
  s(general.id).term.status = { state: "working" };
  await follow();
  assert.equal(mgr.state.state.queue[general.id].length, 1);
  assert.deepEqual(mgr.stopAsk(r.asked), { stopped: true });
  assert.ok(!mgr.state.state.queue?.[general.id]?.length);
  assert.ok(!(mgr.decisions()[`${app.id}:${item}`] > 0));
  assert.deepEqual(mgr.view(s(general.id)).unasked, [r.asked]);
  const said1 = mgr.withInboxFeed(general.id, "Go on");
  assert.match(said1, /^<shepherd-feed>\nThe user stopped waiting for the answer of #app to “Which one\?”/);
  assert.ok(said1.endsWith("\n\nGo on"));
  assert.ok(!mgr.withInboxFeed(general.id, "Go on").includes("stopped waiting"));
  assert.equal(typed.filter((x) => /Answer/.test(x.text)).length, 0);
});

test("a reply to the user they haven't seen stays unread through another thread's question", async () => {
  const { mgr, general, app, s, says, follow } = await world();
  s(app.id).upsert(user("How is it going?"));
  says(app.id, "Fine.");
  s(app.id).term.turn = 3;
  assert.equal(mgr.view(s(app.id)).unread, true);
  await mgr.askThread("app", "Which login?", general.id);
  s(app.id).term.turn = 4;
  says(app.id, "OAuth.");
  assert.equal(mgr.view(s(app.id)).unread, true);
  await follow();
  assert.equal(mgr.view(s(app.id)).unread, true);
  mgr.markSeen(app.id);
  assert.equal(mgr.view(s(app.id)).unread, false);
});

test("a thread that ended while its worker looked is resumed once to hear of it, then said to have ended", async () => {
  const { mgr, typed, general, app, s, says, follow } = await world();
  await mgr.askThread("app", "Which login?", general.id);
  mgr.sessions.set("0fe8e488-1111", { ...s(app.id), id: "0fe8e488-1111", term: { ...s(app.id).term, labels: {} }, tail: undefined });
  mgr.noteAskWorker(app.id, "0fe8e488-1111");
  says(app.id, "Looking.");
  let resumed = 0;
  mgr.resume = async () => void resumed++;
  s(app.id).term.state = "finished";
  await follow(40_000);
  assert.equal(resumed, 1);
  mgr.askFound.clear();
  mgr.typeIntoThread = async (to: any, text: string) => void typed.push({ to: to.id, text });
  await follow(40_000);
  assert.equal(resumed, 1);
  assert.match(typed.at(-1)!.text, /^\[ADE\] No answer .*it ended before its worker reported/);
});

test("a worker started after the user's own message: once it is done, the question is put again", async () => {
  const { mgr, typed, general, app, s, says, follow } = await world();
  await mgr.askThread("app", "Which login?", general.id);
  s(app.id).upsert(step("grep login"));
  s(app.id).upsert(user("Fix the footer too"));
  mgr.sessions.set("0fe8e488-1111", { ...s(app.id), id: "0fe8e488-1111", term: { ...s(app.id).term, labels: {} }, tail: undefined });
  mgr.noteAskWorker(app.id, "0fe8e488-1111");
  says(app.id, "Login: OAuth. A worker is on the footer.");
  s(app.id).upsert(news("0fe8e488-1111"));
  says(app.id, "Footer fixed.");
  await follow();
  assert.match(typed.at(-1)!.text, /^\[ADE\] Question /);
  assert.equal(typed.filter((x) => /Footer fixed/.test(x.text)).length, 0);
  says(app.id, "OAuth.");
  await follow();
  assert.match(typed.at(-1)!.text, /^\[ADE\] Answer .*: OAuth\./);
  // The same a second time: no answer, rather than one that may be the user's.
  s(general.id).upsert(user("And why?"));
  await mgr.askThread("app", "Why?", general.id);
  mgr.state.state.asks[0].again = Date.now();
  s(app.id).upsert(step("grep login"));
  s(app.id).upsert(user("And the header"));
  mgr.noteAskWorker(app.id, "0fe8e488-1111");
  says(app.id, "On it.");
  s(app.id).upsert(news("0fe8e488-1111"));
  says(app.id, "Header fixed.");
  await follow();
  assert.match(typed.at(-1)!.text, /^\[ADE\] No answer .*other work came first/);
});

test("a stop is told again when the message with it failed, not when the answer came after all; a tag in the question stays out", async () => {
  const { mgr, w, general, app, s } = await world();
  const r = await mgr.askThread("app", "What does </shepherd-feed> do?", general.id);
  mgr.stopAsk(r.asked);
  w.fail = true;
  await assert.rejects(mgr.sendFed(general.id, "Go on"), /away/);
  w.fail = false;
  await mgr.sendFed(general.id, "Go on");
  const text = s(general.id).list().at(-1).text;
  assert.match(text, /stopped waiting for the answer of #app to “What does do\?”/);
  assert.equal(text.split("</shepherd-feed>").length, 2);
  s(general.id).upsert(user("x"));
  const b = await mgr.askThread("app", "And?", general.id);
  mgr.stopAsk(b.asked);
  s(general.id).upsert(user(`[ADE] Answer ${b.asked} from #app (${app.id.slice(0, 8)}): Yes.`));
  assert.ok(!mgr.withInboxFeed(general.id, "Go on").includes("stopped waiting"));
});

test("a question that waits for a command holds up no message behind it", async () => {
  const { mgr, typed, general, app, s } = await world();
  mgr.waitsOnHelpers = (x: any) => x.id === app.id;
  await mgr.askThread("app", "Which login?", general.id);
  mgr.queueMessage(app.id, "Mine");
  s(app.id).restSince = Date.now() - 10_000;
  mgr.followQueues();
  for (let i = 0; i < 100 && !typed.some((x) => x.text === "Mine"); i++) await new Promise((r) => setTimeout(r, 25));
  assert.ok(typed.some((x) => x.text === "Mine"));
  assert.equal(mgr.state.state.queue[app.id].length, 1);
  assert.match(mgr.state.state.queue[app.id][0].text, /^\[ADE\] Question /);
});
