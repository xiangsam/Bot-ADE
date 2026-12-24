// Shepherd's threads: project keys, where a worker's news goes, the Inbox's feed of the other
// threads, the `ade thread` commands, and threads made, listed and archived by a manager over a
// fake herdr-core.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = process.env.ADE_TEST_TMP || tmpdir();
mkdirSync(root, { recursive: true });
const home = mkdtempSync(join(root, "ade-threads-"));
process.env.ADE_HOME = home;
process.env.ADE_BOT_DIR = join(home, "bot");
/** Managers made here: their transcript tails stop at the end, so the file's process can end. */
const made: any[] = [];
after(() => {
  for (const m of made) for (const s of m.sessions.values()) s.tail?.stop();
  rmSync(home, { recursive: true, force: true });
});

const { projectKey, routeThread, matchThread, inboxFeed, stripInboxFeed, threadPrompt, instructions, FEED_START, FEED_END } = await import("../src/bot.ts");
const { toRequest } = await import("../src/cli.ts");
const { launchArgs } = await import("../src/providers.ts");

test("project keys: the folder's name, lowercase; generic names and ids stay in the Inbox", () => {
  assert.equal(projectKey("/home/ade/hot_graphv3"), "hot_graphv3");
  assert.equal(projectKey("/home/ade/My App/"), "my-app");
  assert.equal(projectKey("#Anime Director"), "anime-director");
  assert.equal(projectKey("C:\\work\\Parser.js"), "parser.js");
  assert.equal(projectKey("/home/ade/项目"), "项目");
  for (const generic of ["", "  ", "general", "Inbox", "/tmp", "/home", "/home/ade/workspace", "Workspaces", "/home/ade/.ade/bot", "...", null, undefined])
    assert.equal(projectKey(generic as any), null, String(generic));
  for (const opaque of ["prj_abc123def", "0fe8e488-1234-4abc-9def-0123456789ab", "deadbeefcafe12"]) assert.equal(projectKey(opaque), null, opaque);
  // A short hex word is still a name.
  assert.equal(projectKey("cafe"), "cafe");
});

test("routing: the project's thread, else the one that dispatched it, else General; a listening one first", () => {
  const threads = [
    { id: "g", kind: "general" as const, listening: true },
    { id: "p", kind: "project" as const, project: "app", listening: true },
    { id: "c", kind: "custom" as const, listening: true },
  ];
  assert.equal(routeThread({ dispatcher: "c", project: "app" }, threads), "p");
  assert.equal(routeThread({ dispatcher: "c", project: "other" }, threads), "c");
  assert.equal(routeThread({ dispatcher: "gone", project: "other" }, threads), "g");
  assert.equal(routeThread({}, threads), "g");
  // The project's thread isn't running: the dispatcher hears it now.
  assert.equal(routeThread({ dispatcher: "c", project: "app" }, threads.map((t) => (t.id === "p" ? { ...t, listening: false } : t))), "c");
  // Nobody listening: the first in line waits for it.
  assert.equal(routeThread({ dispatcher: "c", project: "app" }, threads.map((t) => ({ ...t, listening: false }))), "p");
  assert.equal(routeThread({ dispatcher: "x" }, []), undefined);
});

test("a thread by name: id, inbox, project key, title, part of a title", () => {
  const threads = [
    { id: "0fe8e488-aaaa", kind: "general" as const, title: "Shepherd" },
    { id: "1a2b3c4d-bbbb", kind: "project" as const, project: "app", title: "app" },
    { id: "9z9z9z9z-cccc", kind: "custom" as const, title: "Release notes" },
  ];
  assert.equal(matchThread("inbox", threads)?.id, "0fe8e488-aaaa");
  assert.equal(matchThread("General", threads)?.id, "0fe8e488-aaaa");
  assert.equal(matchThread("#app", threads)?.id, "1a2b3c4d-bbbb");
  assert.equal(matchThread("/home/ade/app", threads)?.id, "1a2b3c4d-bbbb");
  assert.equal(matchThread("release notes", threads)?.id, "9z9z9z9z-cccc");
  assert.equal(matchThread("release", threads)?.id, "9z9z9z9z-cccc");
  assert.equal(matchThread("9z9z9z9z", threads)?.id, "9z9z9z9z-cccc");
  assert.equal(matchThread("nothing", threads), undefined);
  assert.equal(matchThread("", threads), undefined);
});

test("the Inbox feed: the 4 latest threads of the last 6 hours, short, between markers, and stripped again", () => {
  const now = Date.parse("2026-12-18T12:00:00Z");
  const item = (title: string, minAgo: number, reply: string) => ({ title, key: title, activityMs: now - minAgo * 60_000, reply });
  const feed = inboxFeed(
    [
      item("app", 5, "Merged the login fix.\n\nAll tests pass."),
      item("parser", 30, "x".repeat(2000)),
      item("docs", 90, "Wrote the changelog."),
      item("api", 120, "Deployed."),
      item("old", 7 * 60, "Too old to show."),
      item("quiet", 1, "   "),
      item("five", 200, "Fifth, past the four."),
    ],
    now,
  )!;
  assert.ok(feed.startsWith(FEED_START) && feed.endsWith(FEED_END));
  assert.ok(feed.length <= 1100, `${feed.length} chars`);
  const lines = feed.split("\n");
  assert.equal(lines[2], "1. #app (5m ago · thread=app): Merged the login fix. All tests pass.");
  assert.match(lines[3], /^2\. #parser \(30m ago · thread=parser\): x+…$/);
  assert.ok(feed.includes("#docs (2h ago"));
  assert.ok(!feed.includes("Too old") && !feed.includes("Fifth") && !feed.includes("#quiet"));
  assert.equal(inboxFeed([item("old", 7 * 60, "x")], now), null);
  assert.equal(inboxFeed([], now), null);
  // The user's own words come back as they typed them.
  assert.equal(stripInboxFeed(`${feed}\n\nShip it`), "Ship it");
  assert.equal(stripInboxFeed("No feed here"), "No feed here");
  // A reply that quoted a feed doesn't put one inside the next.
  assert.ok(!inboxFeed([item("app", 1, `${feed}\n\nDone.`)], now)!.slice(FEED_START.length).includes(FEED_START));
});

test("each thread is told which one it is, on Claude Code's command line; the instructions explain threads", () => {
  assert.match(threadPrompt("general"), /General thread \(the Inbox\)/);
  assert.match(threadPrompt("project", "app"), /project thread #app/);
  assert.match(threadPrompt("custom", undefined, "Release notes"), /topic thread “Release notes”/);
  for (const k of ["general", "project", "custom"] as const) assert.match(threadPrompt(k, "app", "t"), /never say you can't see them/);
  assert.deepEqual(launchArgs("claude", { systemPrompt: "You are X." }), ["--append-system-prompt", "You are X."]);
  assert.deepEqual(launchArgs("codex", { systemPrompt: "You are X." }), []);
  const md = instructions("/home/ade/.ade/bin/ade");
  for (const s of ["ade threads", "ade thread read", "ade thread send", "ade thread route --project", "never tell the user", "MEMORY.md", "<shepherd-feed>"]) assert.ok(md.includes(s), s);
});

test("ade threads, thread read and thread route become core requests", () => {
  assert.deepEqual(toRequest(["threads"]), { m: "cli.threads", p: {} });
  assert.deepEqual(toRequest(["thread", "read", "app", "--items", "5"]), { m: "cli.threadRead", p: { thread: "app", items: 5 } });
  assert.deepEqual(toRequest(["thread", "read", "app", "--full"]), { m: "cli.threadRead", p: { thread: "app", items: 10, full: true } });
  assert.deepEqual(toRequest(["thread", "read", "release", "notes"]), { m: "cli.threadRead", p: { thread: "release notes", items: 10 } });
  assert.deepEqual(toRequest(["thread", "route", "--project", "app", "Look", "at", "CI"], { HC_TERMINAL_ID: "t9" }), {
    m: "cli.threadRoute",
    p: { project: "app", note: "Look at CI", caller: "t9" },
  });
  assert.deepEqual(toRequest(["thread", "send", "Release notes", "Add", "the", "fix"], { HC_TERMINAL_ID: "t9" }), {
    m: "cli.threadSend",
    p: { thread: "Release notes", note: "Add the fix", caller: "t9" },
  });
  assert.throws(() => toRequest(["thread", "send", "app"]), /the note is missing/);
  assert.throws(() => toRequest(["thread", "route", "note"]), /--project is missing/);
  assert.throws(() => toRequest(["thread", "read"]), /the thread is missing/);
  assert.throws(() => toRequest(["thread", "nope"]), /usage/);
});

// ---- a manager over a fake herdr-core ---------------------------------------------------------

async function world() {
  const { AgentManager } = await import("../src/agents.ts");
  const mgr: any = new AgentManager();
  made.push(mgr);
  const typed: { terminal: string; text: string }[] = [];
  const runs: any[] = [];
  let n = 0;
  mgr.hc = {
    async call(m: string, p: any) {
      if (m === "terminal.run") {
        runs.push(p);
        // An old start time: not "starting", so a thread listens at once.
        return { address: `t${++n}`, state: "live", labels: p.labels, cwd: p.cwd, created_ms: Date.now() - 60_000, status: { state: "idle" } };
      }
      if (m === "terminal.send") {
        typed.push({ terminal: p.terminal, text: p.text });
        return { started: true };
      }
      return {};
    },
  };
  mgr.connected = true;
  return { mgr, typed, runs };
}

test("threads: one General, project threads made once, custom ones; listed General first; the Inbox can't be archived", async () => {
  const { mgr, runs } = await world();
  const general = await mgr.ensureBot();
  assert.equal(general.thread.kind, "general");
  assert.equal((await mgr.ensureBot()).id, general.id);
  // Two at once make one project thread.
  const [a, b] = await Promise.all([mgr.createThread({ project: "/home/ade/app" }), mgr.createThread({ project: "app" })]);
  assert.equal(a.id, b.id);
  assert.deepEqual(a.thread, { kind: "project", project: "app" });
  assert.equal(a.title, "app");
  const custom = await mgr.createThread({ title: "Release notes" });
  assert.deepEqual(custom.thread, { kind: "custom" });
  const fresh = await mgr.createThread({});
  assert.equal(fresh.title, "New Thread");
  await assert.rejects(mgr.createThread({ project: "/tmp" }), /stays in the Inbox/);
  // A name that is a project ADE knows makes that project's thread.
  mgr.state.state.projects = [{ path: "/home/ade/parser", lastUsedMs: Date.now() }];
  const parser = await mgr.createThread({ title: "Parser" });
  assert.deepEqual(parser.thread, { kind: "project", project: "parser" });
  // Every thread is Claude Code in the bot's folder, told which thread it is.
  assert.ok(runs.every((r) => r.cwd === process.env.ADE_BOT_DIR && r.labels["ade-role"] === "bot"));
  const projectRun = runs.find((r) => r.labels["ade-project"] === "app");
  assert.ok(projectRun.argv.includes("--append-system-prompt"));
  assert.match(projectRun.argv[projectRun.argv.indexOf("--append-system-prompt") + 1], /#app/);
  const list = mgr.threads();
  assert.equal(list[0].id, general.id);
  assert.equal(list[0].title, "Inbox");
  assert.deepEqual(new Set(list.map((t: any) => t.id)), new Set([general.id, a.id, custom.id, fresh.id, parser.id]));
  await assert.rejects(mgr.archiveThread(general.id), /can't be archived/);
  await mgr.archiveThread(custom.id);
  assert.ok(!mgr.threads().some((t: any) => t.id === custom.id));
  // Archived, it keeps its kind, and comes back as that thread.
  assert.equal(mgr.state.state.archived[0].thread, "custom");
  // ensureBot still means the General thread.
  assert.equal(mgr.bot().id, general.id);
});

test("a bot from before threads (no kind) is the General thread", async () => {
  const { mgr } = await world();
  const v = await mgr.create({ provider: "claude", cwd: (await import("../src/bot.ts")).prepareBotFolder(), title: "Shepherd", role: "bot" });
  mgr.sessions.get(v.id).term.labels["ade-thread"] = undefined;
  delete mgr.sessions.get(v.id).term.labels["ade-thread"];
  assert.equal(mgr.bot().id, v.id);
  assert.equal(mgr.view(mgr.sessions.get(v.id)).thread.kind, "general");
  assert.equal((await mgr.ensureBot()).id, v.id);
});

test("a worker's news goes to its project's thread, else the thread that dispatched it", async () => {
  const { mgr, typed } = await world();
  const general = await mgr.ensureBot();
  const custom = await mgr.createThread({ title: "Ops" });
  const key = await mgr.dispatchThread("/home/ade/app");
  assert.equal(key, "app");
  const appThread = mgr.threads().find((t: any) => t.project === "app");
  assert.ok(appThread, "the dispatch made the project's thread");
  assert.equal(await mgr.dispatchThread("/tmp"), undefined);
  const worker = await mgr.create({ provider: "claude", cwd: home, title: "Fix login", dispatcher: custom.id, threadProject: key });
  const other = await mgr.create({ provider: "claude", cwd: home, title: "Tidy", dispatcher: custom.id });
  const old = await mgr.create({ provider: "claude", cwd: home, title: "Old", dispatcher: "gone-bot" });
  const refs = mgr.threadRefs();
  const to = (id: string) => {
    const s = mgr.sessions.get(id);
    return mgr.noteTarget({ dispatcher: s.term.labels["ade-dispatcher"], project: s.term.labels["ade-project"] }, refs)?.s.id;
  };
  assert.equal(to(worker.id), appThread.id);
  assert.equal(to(other.id), custom.id);
  assert.equal(to(old.id), general.id);
  // End to end: the first look records, a finished turn sends the note to the project's thread.
  const w = mgr.sessions.get(worker.id);
  w.term.status = { state: "working" };
  mgr.followWorkers();
  w.term.status = { state: "idle" };
  w.term.turn = 1;
  mgr.followWorkers();
  await new Promise((r) => setTimeout(r, 600));
  const note = typed.find((t) => t.text.startsWith("[ADE] Worker “Fix login”"));
  assert.ok(note, JSON.stringify(typed));
  assert.equal(note!.terminal, mgr.sessions.get(appThread.id).term.address);
  // Snoozed (its idle CLI stopped): not news for the bot.
  const before = typed.length;
  mgr.state.state.asleep = [worker.id];
  w.term = { ...w.term, state: "exited", exit_code: 143 };
  assert.equal(mgr.viewState(w), "ended");
  mgr.followWorkers();
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(typed.length, before, JSON.stringify(typed.slice(before)));
  // A remote worker is routed the same way, by what the hub recorded.
  mgr.recordRemoteWorker("buildbox:abc", mgr.sessions.get(custom.id).term.address, "~/parser");
  assert.deepEqual(mgr.state.state.remoteWorkers["buildbox:abc"], { by: custom.id, project: "parser" });
});

test("thread route hands a note to the project's thread; thread read gives its messages", async () => {
  const { mgr, typed } = await world();
  const general = await mgr.ensureBot();
  const r = await mgr.routeToProject("/home/ade/api", "Check the deploy", general.id);
  assert.equal(r.project, "api");
  const api = mgr.sessions.get(r.thread);
  assert.equal(typed.at(-1)!.terminal, api.term.address);
  assert.equal(typed.at(-1)!.text, "[From the Inbox] Check the deploy");
  await assert.rejects(mgr.routeToProject("api", "!rm -rf /", general.id), /“!”/);
  await assert.rejects(mgr.routeToProject("api", "x", r.thread), /already/);
  // Busy: it waits in the queue.
  api.term.status = { state: "working" };
  const q = await mgr.routeToProject("api", "And the logs", general.id);
  assert.equal(q.queued, true);
  assert.equal(mgr.state.state.queue[api.id].at(-1).text, "[From the Inbox] And the logs");
  const read = mgr.readThread("api");
  assert.equal(read.id, api.id);
  assert.equal(read.kind, "project");
  assert.throws(() => mgr.readThread("nothing"), /No thread/);
});

test("thread send hands a note to any thread: a topic one, a project's, the Inbox", async () => {
  const { mgr, typed } = await world();
  const general = await mgr.ensureBot();
  const topic = await mgr.createThread({ title: "Release notes" });
  const r = await mgr.routeToThread("release notes", "Add the login fix", general.id);
  assert.deepEqual([r.thread, r.kind, r.queued], [topic.id, "custom", false]);
  assert.equal(typed.at(-1)!.terminal, mgr.sessions.get(topic.id).term.address);
  assert.equal(typed.at(-1)!.text, "[From the Inbox] Add the login fix");
  // Back to the Inbox, from the topic thread.
  const back = await mgr.routeToThread("inbox", "Done", topic.id);
  assert.equal(back.thread, general.id);
  assert.equal(typed.at(-1)!.text, "[From “Release notes”] Done");
  // A project ADE knows, with no thread yet: made.
  mgr.state.state.projects = [{ path: "/home/ade/web", name: "web" }];
  const web = await mgr.routeToThread("#web", "Check CI", general.id);
  assert.deepEqual([web.kind, web.project], ["project", "web"]);
  await assert.rejects(mgr.routeToThread("nowhere", "x", general.id), /No thread/);
  await assert.rejects(mgr.routeToThread("inbox", "x", general.id), /this thread/);
});

test("the user's message to the General thread carries the feed; other threads' and slash commands don't", async () => {
  const { mgr } = await world();
  const general = await mgr.ensureBot();
  const app = await mgr.createThread({ project: "app" });
  assert.equal(mgr.withInboxFeed(general.id, "Hi"), "Hi");
  const s = mgr.sessions.get(app.id);
  s.lastText = "Merged the fix.";
  const out = mgr.withInboxFeed(general.id, "Ship it");
  assert.ok(out.startsWith(FEED_START), out);
  assert.match(out, /#app \(\d+m ago · thread=app\): Merged the fix\./);
  assert.ok(out.endsWith("\n\nShip it"));
  assert.equal(stripInboxFeed(out), "Ship it");
  assert.equal(mgr.withInboxFeed(general.id, "/compact"), "/compact");
  assert.equal(mgr.withInboxFeed(app.id, "Ship it"), "Ship it");
  // Queued by the user: the feed goes on when it is sent, not into the queue.
  const { key } = mgr.queueMessage(general.id, "Later", [], { feed: true });
  assert.equal(mgr.state.state.queue[general.id].find((m: any) => m.key === key).text, "Later");
});

test("the Inbox's decisions: marked read or unread again, kept for the app and the phones", async () => {
  const { mgr } = await world();
  const seen: any[] = [];
  mgr.on("inbox.decisions", (d: any) => seen.push(d));
  const m = mgr.markDecision("t1:a1", true);
  assert.ok(m["t1:a1"] > 0);
  assert.ok(mgr.markDecision("t1:a1", false)["t1:a1"] < 0);
  assert.equal(seen.length, 2);
  assert.deepEqual(Object.keys(mgr.decisions()), ["t1:a1"]);
  assert.throws(() => mgr.markDecision("", true), /No such decision/);
});

test("decisions: replies asking the user to choose are open until the bot or the user marks them read", async () => {
  const { isDecisionRequest } = await import("../src/bot.ts");
  assert.equal(isDecisionRequest("Option A: ship now. Option B: wait for review."), true);
  assert.equal(isDecisionRequest("这一版需要你拍板：要不要合入？"), true);
  assert.equal(isDecisionRequest("Needs your call: 无需回复，我会继续跑。"), false);
  assert.equal(isDecisionRequest("Merged and pushed."), false);
  assert.deepEqual(toRequest(["decisions"]), { m: "cli.decisions", p: {} });
  assert.deepEqual(toRequest(["decisions", "read", "app"]), { m: "cli.decisionsRead", p: { which: "app" } });
  const { mgr } = await world();
  const general = await mgr.ensureBot();
  const s = mgr.sessions.get(general.id);
  s.list = () => [
    { id: "a1", kind: "assistant", text: "Option A: ship now. Option B: wait." },
    { id: "a2", kind: "assistant", text: "Done, merged." },
  ];
  assert.deepEqual(mgr.openDecisions().map((d: any) => [d.key, d.thread]), [[`${general.id}:a1`, "inbox"]]);
  assert.deepEqual(mgr.markDecisionsRead("inbox").read, [`${general.id}:a1`]);
  assert.deepEqual(mgr.openDecisions(), []);
  assert.throws(() => mgr.markDecisionsRead("nowhere"), /No decision or thread/);
});

test("handing an agent over: its project's thread is made and told, follows it, until released", async () => {
  const { mgr, typed } = await world();
  const { Session, L } = await import("../src/agents.ts");
  await mgr.ensureBot();
  const w = new Session("w1", "claude", { address: "t-w1", cwd: "/home/ade/shop", state: "live", labels: { [L.kind]: "agent", [L.id]: "w1", [L.provider]: "claude" } } as any);
  mgr.sessions.set("w1", w);
  const r = await mgr.handOver("w1");
  assert.equal(r.project, "shop");
  const thread = mgr.sessions.get(r.thread);
  assert.equal(thread.term.labels[L.project], "shop");
  await new Promise((res) => setTimeout(res, 50));
  assert.ok(typed.some((t: any) => t.terminal === thread.term.address && t.text.includes("handed") && t.text.includes("over to you")), JSON.stringify(typed));
  assert.deepEqual(mgr.managedIds(), ["w1"]);
  assert.equal(mgr.isManaged("w1"), true);
  assert.equal(mgr.view(w).managed, true);
  mgr.release("w1");
  assert.deepEqual(mgr.managedIds(), []);
  assert.equal(mgr.view(w).managed, undefined);
  const shell = new Session("s1", "shell", { address: "t-s1", cwd: "/w", state: "live", labels: { [L.kind]: "agent", [L.id]: "s1", [L.provider]: "shell" } } as any);
  mgr.sessions.set("s1", shell);
  await assert.rejects(mgr.handOver("s1"), /coding agent/);
});

test("Shepherd's workers aren't unread for the user: one it dispatched or was handed", async () => {
  const { mgr } = await world();
  const { Session, L } = await import("../src/agents.ts");
  const mk = (id: string, labels: Record<string, string> = {}) => {
    const s = new Session(id, "claude", { address: `t-${id}`, cwd: "/w", state: "live", status: { state: "idle" }, labels: { [L.kind]: "agent", [L.id]: id, [L.provider]: "claude", ...labels } } as any);
    s.term.turn = 2;
    mgr.sessions.set(id, s);
    return s;
  };
  assert.equal(mgr.view(mk("u1")).unread, true);
  const d = mk("d1", { [L.dispatcher]: "bot" });
  assert.deepEqual([mgr.view(d).unread, mgr.view(d).managed], [false, true]);
  // Taken over: the user's again, its turns unread; handed over again: Shepherd's.
  mgr.release("d1");
  assert.deepEqual([mgr.view(d).unread, mgr.view(d).managed, mgr.managedState().released], [true, undefined, ["d1"]]);
  await mgr.handOver("d1").catch(() => {});
  assert.equal(mgr.isReleased("d1"), false);
  const h = mk("h1");
  mgr.state.state.managed = { h1: { since: 1 } };
  assert.equal(mgr.view(h).unread, false);
  mgr.state.state.markedUnread = ["h1"];
  assert.equal(mgr.view(h).unread, true);
});

test("after an update each resting bot thread is resumed with the new instructions; busy ones later; unread stays; a message waits", async () => {
  const { utimesSync, readFileSync, writeFileSync } = await import("node:fs");
  const { mgr, typed, runs } = await world();
  // (Another test's snoozed worker may still be in the file's shared state.)
  mgr.state.state.asleep = undefined;
  const call = mgr.hc.call;
  const killed: string[] = [];
  mgr.hc.call = async (m: string, p: any) => {
    if (m !== "terminal.kill") return call(m, p);
    killed.push(p.terminal);
    const s = [...mgr.sessions.values()].find((x: any) => x.term.address === p.terminal);
    setTimeout(() => (s.term = { ...s.term, state: "exited", exit_code: 143 }), 60);
    return {};
  };
  mgr.canResume = () => true;
  mgr.beginTurn = async () => {};
  const general = await mgr.ensureBot();
  const app = await mgr.createThread({ project: "app" });
  const busy = await mgr.createThread({ title: "Ops" });
  const S = (id: string) => mgr.sessions.get(id);
  const hour = 3_600_000;
  const guide = join(process.env.ADE_BOT_DIR!, "CLAUDE.md");
  for (const s of mgr.sessions.values()) {
    s.createdMs = Date.now() - 2 * hour;
    s.term.status_ms = s.createdMs;
    s.lastTranscriptMs = s.lastSendMs = 0;
  }
  // The guide they started with: nothing to do.
  utimesSync(guide, new Date(Date.now() - 3 * hour), new Date(Date.now() - 3 * hour));
  assert.deepEqual(await mgr.tickGuides(), []);
  // The app was updated: another core, whose instructions differ.
  writeFileSync(guide, "old rules");
  mgr.guideWritten = false;
  S(busy.id).term.status = { state: "working" };
  S(app.id).term.turn = 3;
  mgr.openChats.set(general.id, 1);
  const sids = [general, app].map((v) => S(v.id).sessionId);
  const was = [general, app].map((v) => S(v.id).term.address);
  assert.equal(mgr.view(S(app.id)).unread, true);
  const before = runs.length;
  const tick = mgr.tickGuides();
  await new Promise((r) => setTimeout(r, 20));
  // Sent while the Inbox restarts: it goes to the new CLI, not the one that ends.
  const sent = mgr.send(general.id, "hello");
  assert.deepEqual(await tick, [general.id, app.id]);
  await sent;
  assert.notEqual(readFileSync(guide, "utf8"), "old rules");
  assert.deepEqual(killed, was);
  assert.equal(typed.at(-1)!.text.endsWith("hello"), true);
  assert.equal(typed.at(-1)!.terminal, S(general.id).term.address);
  assert.ok(!was.includes(typed.at(-1)!.terminal));
  // The same conversations, resumed.
  assert.deepEqual(runs.slice(before).map((r) => r.argv[r.argv.indexOf("--resume") + 1]), sids);
  assert.equal(mgr.view(S(app.id)).unread, true);
  assert.equal(mgr.state.state.asleep, undefined);
  // The busy one once it rests; none of them twice.
  assert.deepEqual(await mgr.tickGuides(), []);
  S(busy.id).term.status = { state: "idle" };
  assert.deepEqual(await mgr.tickGuides(), [busy.id]);
  assert.deepEqual(await mgr.tickGuides(), []);
});

test("a core with no bot writes no bot folder at its start", async () => {
  const { mgr, runs } = await world();
  assert.deepEqual(await mgr.tickGuides(), []);
  assert.equal(mgr.guideWritten, false);
  assert.equal(runs.length, 0);
});

test("a message to a CLI that is slow to start waits until it says it is ready", async () => {
  const { mgr, typed } = await world();
  mgr.beginTurn = async () => {};
  const v = await mgr.createThread({ project: "slow" });
  const s = mgr.sessions.get(v.id);
  // Five seconds in, and not a word from it yet.
  s.createdMs = Date.now() - 5_000;
  s.term.status = undefined;
  const before = typed.length;
  await mgr.send(v.id, "are you there");
  await mgr.maybeFlush(s);
  assert.equal(typed.length, before);
  s.term.status = { state: "idle" };
  await mgr.maybeFlush(s);
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(typed.slice(before).map((t) => t.text), ["are you there"]);
  assert.equal(s.pendingPrompt, undefined);
  // One that never reports is typed into after half a minute.
  s.createdMs = Date.now() - 40_000;
  s.term.status = undefined;
  await mgr.send(v.id, "again");
  assert.equal(typed.at(-1)!.text, "again");
});
