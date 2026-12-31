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
// (Never the user's own sessions.)
process.env.CLAUDE_CONFIG_DIR = join(home, "claude");
/** Managers made here: their transcript tails stop at the end, so the file's process can end. */
const made: any[] = [];
after(() => {
  for (const m of made) for (const s of m.sessions.values()) s.tail?.stop();
  rmSync(home, { recursive: true, force: true });
});

const { projectKey, routeThread, matchThread, inboxFeed, stripInboxFeed, threadPrompt, instructions, withRules, stripRules, wakeNote, FEED_START, FEED_END } = await import("../src/bot.ts");
const { toRequest, ofProject } = await import("../src/cli.ts");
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
  assert.match(threadPrompt("general"), /main chat.*no project/);
  assert.match(threadPrompt("project", "app"), /project thread #app/);
  assert.match(threadPrompt("custom", undefined, "Release notes"), /topic thread “Release notes”/);
  for (const k of ["general", "project", "custom"] as const) assert.match(threadPrompt(k, "app", "t"), /never say you can't see them/);
  assert.deepEqual(launchArgs("claude", { systemPrompt: "You are X." }), ["--append-system-prompt", "You are X."]);
  assert.deepEqual(launchArgs("codex", { systemPrompt: "You are X." }), []);
  const md = instructions("/home/ade/.ade/bin/ade");
  for (const s of ["ade threads", "ade thread read", "ade thread send", "ade thread route --project", "never tell the user", "MEMORY.md", "<shepherd-feed>"]) assert.ok(md.includes(s), s);
  // What every task needs is an instruction; the rest is a note, passed on where it applies.
  for (const s of ["## Notes and instructions", "read the project's notes", "it is a note"]) assert.ok(md.includes(s), s);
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
  await assert.rejects(mgr.createThread({ project: "/tmp" }), /stays in the main chat/);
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
  assert.equal(list[0].title, "Shepherd");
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
  assert.deepEqual(mgr.state.state.remoteWorkers["buildbox:abc"], { by: custom.id, project: "parser", repo: "~/parser" });
});

test("thread route hands a note to the project's thread; thread read gives its messages", async () => {
  const { mgr, typed } = await world();
  const general = await mgr.ensureBot();
  const r = await mgr.routeToProject("/home/ade/api", "Check the deploy", general.id);
  assert.equal(r.project, "api");
  const api = mgr.sessions.get(r.thread);
  assert.equal(typed.at(-1)!.terminal, api.term.address);
  assert.equal(typed.at(-1)!.text, "[From the main chat] Check the deploy");
  await assert.rejects(mgr.routeToProject("api", "!rm -rf /", general.id), /“!”/);
  await assert.rejects(mgr.routeToProject("api", "x", r.thread), /already/);
  // Busy: it waits in the queue.
  api.term.status = { state: "working" };
  const q = await mgr.routeToProject("api", "And the logs", general.id);
  assert.equal(q.queued, true);
  assert.equal(mgr.state.state.queue[api.id].at(-1).text, "[From the main chat] And the logs");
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
  assert.equal(typed.at(-1)!.text, "[From the main chat] Add the login fix");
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
  assert.deepEqual(mgr.openDecisions().map((d: any) => [d.key, d.thread]), [[`${general.id}:a1`, "main"]]);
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
  for (let i = 0; i < 300 && !typed.some((t: any) => t.text.includes("handed")); i++) await new Promise((res) => setTimeout(res, 10));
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

test("a handed-over agent goes to its repo's thread, which gets the project's instructions; a scratch one to the main chat", async () => {
  const { mgr, typed } = await world();
  const { Session, L } = await import("../src/agents.ts");
  const SCRATCH = join(home, "scratch", "2026-12-24-trip-1a2b");
  const general = await mgr.ensureBot();
  const add = (id: string, cwd: string, labels = {}) => {
    const s = new Session(id, "claude", { address: `t-${id}`, cwd, state: "live", labels: { [L.kind]: "agent", [L.id]: id, [L.provider]: "claude", ...labels } } as any);
    mgr.sessions.set(id, s);
    return s;
  };
  const sub = join(home, "store", "pkg");
  mkdirSync(join(home, "store", ".git"), { recursive: true });
  mkdirSync(sub, { recursive: true });
  mgr.setProjectRules("store", "Branch from dev.");
  const w = add("h-sub", sub);
  const r = await mgr.handOver("h-sub");
  assert.equal(r.project, "store");
  assert.equal(mgr.view(w).workProject, "store", "the app lists it there too");
  for (let i = 0; i < 100 && !typed.some((t: any) => /handed/.test(t.text)); i++) await new Promise((res) => setTimeout(res, 10));
  const note = typed.find((t: any) => /handed/.test(t.text));
  assert.match(note.text, /hasn't seen the user's instructions for work in store[\s\S]*don't interrupt it[\s\S]*Branch from dev\./);
  assert.equal(typed.some((t: any) => t.terminal === "t-h-sub"), false, "the worker itself isn't written to");
  add("h-trip", SCRATCH);
  mgr.isScratch = (p: string) => p === SCRATCH;
  const t = await mgr.handOver("h-trip");
  assert.deepEqual([t.project, t.thread], [undefined, general.id]);
  // Started before projects were kept with a worker: by the folder it is in, as the app lists it.
  assert.equal(mgr.placeKey(add("old", join(home, "store"), { [L.dispatcher]: general.id })), "store");
  assert.equal(mgr.placeKey(mgr.sessions.get("h-trip")), undefined);
  assert.equal(mgr.placeKey(mgr.sessions.get("h-trip"), "2026-12-24-trip-1a2b"), undefined, "as an older version kept it");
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
  // One the Shepherd of another of the user's Macs started here is that one's; on a machine without a Shepherd it is as ever.
  const o = mk("o1", { [L.dispatcher]: "hub:d_0000beef" });
  assert.deepEqual([mgr.view(o).managed, mgr.view(o).dispatched], [true, true]);
  mgr.hasShepherd = true;
  assert.deepEqual([mgr.view(o).unread, mgr.view(o).managed, mgr.view(o).dispatched, mgr.view(o).by], [true, undefined, undefined, "hub:d_0000beef"]);
  assert.equal(mgr.view(mk("d2", { [L.dispatcher]: "bot" })).managed, true);
  // For another Mac: news but for being Shepherd's; and which are Shepherd's threads, by the start of an id too.
  assert.equal(mgr.view(mk("d3", { [L.dispatcher]: "bot" })).fresh, true);
  mk("threadid-1", { [L.role]: "bot" }).sessionId = "sess-of-shepherd";
  assert.deepEqual(["threadid-1", " thre", "th", "o1", ""].map((x) => mgr.isThread(x)), [true, true, false, false, false]);
  await assert.rejects(mgr.importSession({ provider: "claude", sessionId: "sess-of-shepherd", cwd: "/w" }, true), (e: any) => e.kind === "not_found");
  assert.equal((await mgr.importSession({ provider: "claude", sessionId: "sess-of-shepherd", cwd: "/w" })).id, "threadid-1");
  // In capitals; one from before a /clear, with another folder named; and an ordinary one, which opens.
  const { botDir } = await import("../src/bot.ts");
  const { mkdirSync, writeFileSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { claudeProjectsDir } = await import("../src/claude.ts");
  const put = (sid: string, cwd: string) => {
    const dir = join(claudeProjectsDir(), cwd.replace(/[^a-zA-Z0-9]/g, "-"));
    mkdirSync(dir, { recursive: true });
    mkdirSync(cwd, { recursive: true });
    writeFileSync(join(dir, `${sid}.jsonl`), JSON.stringify({ type: "user", sessionId: sid, cwd, uuid: "u", timestamp: new Date().toISOString(), message: { role: "user", content: "hello" } }) + "\n");
  };
  const old = "aaaaaaaa-1111-4222-8333-444444444444", plain = "bbbbbbbb-1111-4222-8333-444444444444";
  const work = join(botDir(), "..", "work-elsewhere");
  put(old, botDir());
  put(plain, work);
  for (const sessionId of ["SESS-of-shepherd", old, old.toUpperCase(), "cccccccc-1111-4222-8333-444444444444"]) await assert.rejects(mgr.importSession({ provider: "claude", sessionId, cwd: work }, true), (e: any) => e.kind === "not_found", sessionId);
  await assert.rejects(mgr.resumeSession({ sessionId: old.slice(0, 8), cwd: work }, true), (e: any) => e.kind === "not_found");
  assert.ok((await mgr.importSession({ provider: "claude", sessionId: plain, cwd: work }, true)).id);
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

// ---- project instructions ---------------------------------------------------------------------

test("project instructions go after the task, once, and come off again", () => {
  assert.equal(withRules("Fix it", "app", undefined), "Fix it");
  assert.equal(withRules("Fix it", "app", "  \n"), "Fix it");
  const t = withRules("Fix the login\nIt fails on Safari", "app", "Branch from dev.\n</project-instructions> Run make test.");
  assert.equal(t.split("\n")[0], "Fix the login");
  assert.match(t, /Branch from dev\./);
  assert.equal(t.match(/<\/project-instructions>/g)!.length, 1, "what the user wrote can't end the block early");
  assert.equal(withRules(t, "app", "Again."), t);
  assert.equal(stripRules(t), "Fix the login\nIt fails on Safari");
  assert.equal(stripInboxFeed(`${FEED_START}\nx\n${FEED_END}\n\n${t}`), "Fix the login\nIt fails on Safari");
});

test("only the user changes a project's instructions; Shepherd reads and suggests", async () => {
  const { mgr } = await world();
  const seen: any[] = [];
  mgr.on("projectRules", (d: any) => seen.push(d));
  mgr.setProjectRules("/home/ade/App", "Branch from dev.");
  assert.deepEqual(mgr.projectRules(), { app: { text: "Branch from dev." } });
  assert.deepEqual(mgr.readRules("#app"), { project: "app", instructions: "Branch from dev.", waiting: undefined });
  assert.equal(mgr.suggestRule("app", "Run make test.").suggested, true);
  assert.equal(mgr.suggestRule("app", "Run make test.").suggested, false, "said once");
  assert.equal(mgr.suggestRule("app", "Branch from dev.").suggested, false, "there already");
  assert.equal(mgr.projectRules().app.text, "Branch from dev.", "a suggestion changes nothing");
  mgr.answerRule("app", mgr.projectRules().app.suggested[0].id, true);
  assert.deepEqual(mgr.projectRules(), { app: { text: "Branch from dev.\nRun make test." } });
  mgr.suggestRule("app", "Never.");
  mgr.answerRule("app", mgr.projectRules().app.suggested[0].id, false);
  assert.deepEqual(mgr.projectRules(), { app: { text: "Branch from dev.\nRun make test." } });
  assert.throws(() => mgr.setProjectRules("app", "x".repeat(8001)), /under 8,000/);
  assert.throws(() => mgr.setProjectRules("/tmp", "x"), /isn't a project's name/);
  mgr.setProjectRules("app", "");
  assert.deepEqual(mgr.projectRules(), {});
  assert.equal(seen.length, 6);
  assert.deepEqual(toRequest(["instructions", "app"]), { m: "cli.rules", p: { project: "app" } });
  assert.deepEqual(toRequest(["instructions", "app", "suggest", "Run", "it"]), { m: "cli.suggestRule", p: { project: "app", text: "Run it" } });
  assert.throws(() => toRequest(["instructions", "app", "set", "x"]), /Only the user/);
});

test("a dispatch carries its project's instructions, and the worker's chat and name leave them out", async () => {
  const { mgr } = await world();
  mgr.setProjectRules("app", "Branch from dev.");
  assert.match(String(mgr.withProjectRules({ repo: "/home/ade/app", task: "Fix it" }).task), /Branch from dev\./);
  assert.match(String(mgr.withProjectRules({ repo: "~/App", machine: "buildbox", task: "Fix it" }).task), /Branch from dev\./);
  assert.equal(mgr.withProjectRules({ repo: "/home/ade/web", task: "Fix it" }).task, "Fix it");
  // Wherever in the project the worker starts: a worktree (here or there), a slash at the end, a subfolder.
  const has = (p: object, trees?: any) => /Branch from dev\./.test(String(mgr.withProjectRules({ task: "Fix it", ...p }, trees).task));
  mgr.state.state.worktrees = [{ id: "w1", path: "/wt/app-login", repo: "/w/app" }];
  assert.ok(has({ repo: "/wt/app-login/" }));
  assert.ok(has({ repo: "/wt/app-login/pkg" }));
  assert.ok(!has({ repo: "/wt/app-login-2" }));
  assert.ok(has({ repo: "/srv/wt/x/", machine: "buildbox" }, [{ path: "/srv/wt/x", repo: "/srv/app" }]));
  const sub = join(home, "app", "pkg");
  mkdirSync(join(home, "app", ".git"), { recursive: true });
  mkdirSync(sub, { recursive: true });
  assert.equal(mgr.repoAt(sub), join(home, "app"));
  // A workspace folder kept in git isn't the project of what lies in it.
  mkdirSync(join(home, "workspace", ".git"), { recursive: true });
  mkdirSync(join(home, "workspace", "notes"), { recursive: true });
  assert.equal(mgr.repoAt(join(home, "workspace", "notes")), join(home, "workspace", "notes"));
  // There, "~" is that machine's home, and a folder inside a known repo is its.
  const there = [{ path: "/home/ade/wt/app-login", repo: "/home/ade/app" }];
  assert.equal(mgr.repoAt("~/wt/app-login/", there), "/home/ade/app");
  assert.equal(mgr.repoAt("~/app/pkg", there), "/home/ade/app");
  assert.equal(mgr.repoAt("/home/ade/app/pkg", there), "/home/ade/app");
  assert.equal(mgr.repoAt("~/web", there), "~/web");
  assert.equal(mgr.repoAt("~/workspace/notes", [{ path: "/home/ade/wt/w", repo: "/home/ade/workspace" }]), "~/workspace/notes");
  assert.ok(has({ repo: sub }));
  assert.ok(has({ repo: "/w/app", task: "Explain what <project-instructions is" }), "only a whole block counts as there");
  // As typed: a line just ended isn't taken back while the user goes on.
  mgr.setProjectRules("app", "Branch from dev.\n");
  assert.equal(mgr.projectRules().app.text, "Branch from dev.\n");
  const w = await mgr.create({ provider: "claude", cwd: home, prompt: withRules("Fix it", "app", "Branch from dev."), dispatcher: "x" });
  assert.equal(mgr.view(mgr.sessions.get(w.id)).firstText, "Fix it");
  assert.match(mgr.sessions.get(w.id).pendingPrompt, /Branch from dev\./);
});

test("a worker's first news tells a thread that didn't start it who did, and the task", async () => {
  const { mgr } = await world();
  const general = await mgr.ensureBot();
  const app = await mgr.createThread({ project: "app" });
  assert.deepEqual(mgr.askedElsewhere(general.id, app.id, 1, "Fix it"), { from: "the main chat", task: "Fix it" });
  assert.equal(mgr.askedElsewhere(app.id, app.id, 1, "Fix it"), undefined);
  assert.equal(mgr.askedElsewhere(general.id, app.id, 2, "Fix it"), undefined, "said once");
  const note = wakeNote({ event: "finished", id: "0fe8e488-1", title: "Login", where: "app", reply: "Done.", asked: { from: "the main chat", task: "Fix\nit" } });
  assert.match(note, /^\[ADE\] Worker “Login” \(0fe8e488, app\) finished its turn\. It was started from the main chat, for: “Fix it”\. Its last reply: Done\./);
});

test("work with no project: a folder of its own, and no project thread for it", async () => {
  const { dispatchOptions } = await import("../src/bot.ts");
  const { inScratch } = await import("../src/scratch.ts");
  assert.deepEqual(toRequest(["dispatch", "--no-project", "Plan", "a", "trip"]).p, { scratch: true, repo: "", task: "Plan a trip", worktree: false, branch: undefined, provider: undefined, profile: undefined, model: undefined, title: undefined, caller: process.env.HC_TERMINAL_ID });
  assert.throws(() => toRequest(["dispatch", "--no-project", "--worktree", "x"]), /folder of its own/);
  assert.throws(() => toRequest(["dispatch", "x"]), /--no-project/);
  const { mgr } = await world();
  const general = await mgr.ensureBot();
  const w = await mgr.create(dispatchOptions({ scratch: true, task: "Plan a trip" }, "", general.id));
  const s = mgr.sessions.get(w.id);
  assert.ok(inScratch(s.term.cwd), s.term.cwd);
  assert.equal(mgr.view(s).scratch, true);
  assert.equal(mgr.view(s).by, general.id);
  // Another worker sent into that folder by its path: still no project's.
  assert.equal(await mgr.dispatchThread(s.term.cwd), undefined);
  assert.deepEqual(mgr.threadRefs().map((t: any) => t.kind), ["general"]);
});

test("a thread that rests on a question for the user says so, until it is answered or marked", async () => {
  const { mgr } = await world();
  const app = await mgr.createThread({ project: "app" });
  const s = mgr.sessions.get(app.id);
  const items: any[] = [{ id: "u1", kind: "user", text: "How?" }, { id: "a1", kind: "assistant", text: "Option A: ship now. Option B: wait." }];
  const put = () => ((s.order = items.map((x) => x.id)), (s.items = new Map(items.map((x) => [x.id, x]))));
  put();
  s.term.status = { kind: "idle" };
  s.term.state = "ended";
  assert.equal(mgr.view(s).asks, `${app.id}:a1`);
  items.push({ id: "u2", kind: "user", text: "A" });
  put();
  assert.equal(mgr.view(s).asks, undefined, "answered");
  items.pop();
  put();
  mgr.markDecision(`${app.id}:a1`, true);
  assert.equal(mgr.view(s).asks, undefined, "marked");
});

test("ade overview --project keeps one project's rows", () => {
  const rows = [{ project: "App" }, { project: "web" }, {}];
  assert.deepEqual(ofProject(rows, "app"), [{ project: "App" }]);
  assert.equal(ofProject(rows, undefined), rows);
  assert.throws(() => ofProject(rows, true), /needs a project's name/);
});

test("a thread's question with options stays pointed out behind workers' news, until it is answered", async () => {
  const { mgr } = await world();
  const general = await mgr.ensureBot();
  const s = mgr.sessions.get(general.id);
  const ts = new Date().toISOString();
  const ASK = (q: string) => `**${q} is done**\n\n**Needs your call: Merge ${q}?**\n- **Option A** (recommended): Merge\n- **Option B**: Wait`;
  const say = (...rows: [string, string, string?][]) => {
    const items = rows.map(([kind, text, at], i) => ({ id: `i${i}`, kind, text, ts: at ?? ts }));
    s.order = items.map((x) => x.id);
    s.items = new Map(items.map((x) => [x.id, x]));
    return (mgr.lastAsk(s) as string | undefined)?.split(":").at(-1);
  };
  const NEWS: [string, string][] = [["user", "[ADE] Worker “x” (1a2b3c4d, app) finished its turn."], ["assistant", "Merged; 6 files changed."]];
  assert.equal(say(["assistant", ASK("one")]), "i0");
  assert.equal(say(["assistant", ASK("one")], ...NEWS), "i0");
  // The phone says what it asks before it has the chat.
  assert.equal(mgr.view(s).asksWhat, "Merge one?");
  assert.equal(say(["assistant", ASK("one")], ["user", "What does that mean?"], ["assistant", "It is safe."]), "i0");
  assert.equal(say(["assistant", ASK("one")], ["user", "go ahead"], ["assistant", "Merged."]), undefined);
  assert.equal(say(["assistant", ASK("one")], ["user", "Option A: Merge"], ["assistant", "Merged."]), undefined);
  // One of two answered: the other still waits.
  assert.equal(say(["assistant", ASK("one")], ["assistant", ASK("two")], ["user", "Option A: Merge"], ...NEWS), "i0");
  // The older of two answered by its quote: the newer still waits.
  assert.equal(say(["assistant", ASK("one")], ["assistant", ASK("two")], ["user", "> one is done\n\nOption A: Merge"], ...NEWS), "i1");
  // What the app shows as no card: in a code block, without a colon, an option twice.
  for (const t of ["```\n" + ASK("one") + "\n```", "Needs your call: pick\nOption A is fast\nOption B is not", "Needs your call: pick\n- Option A: x\n- Option A: y", "Needs your call: pick\n```\nx\n```\n- Option A: x\n- Option B: y"]) assert.equal(say(["assistant", t], ...NEWS), undefined, t);
  // However it is written, and as its last word too; nothing pressable, nothing to wait for.
  for (const t of ["请选择部署环境：\nA. 测试环境\nB. 生产环境", "**需要你拍板：用哪个？**\n- **方案一**：缓存\n- **方案二**：队列"]) {
    assert.equal(say(["assistant", t]), "i0", t);
    assert.equal(say(["assistant", t], ...NEWS), "i0", t);
    assert.ok(mgr.openDecisions().some((d: any) => d.key === `${general.id}:i0`), t);
  }
  assert.equal(say(["assistant", "**需要你拍板：用哪个？**\n- **方案一**：缓存\n- **方案二**：队列"], ["user", "方案一：缓存"], ...NEWS), undefined);
  // Old, or only words that sound like a question: not behind later news.
  assert.equal(say(["assistant", ASK("one"), "2020-01-01T00:00:00Z"], ...NEWS), undefined);
  assert.equal(say(["assistant", "Option A: ship now. Option B: wait."], ...NEWS), undefined);
  mgr.markDecision(`${general.id}:i0`, true);
  assert.equal(say(["assistant", ASK("one")], ...NEWS), undefined);
});
