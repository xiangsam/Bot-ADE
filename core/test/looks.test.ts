// What a project's thread has looked into by workers, the survey that begins it, and what was agreed (looks.ts).
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

const home = mkdtempSync(join(tmpdir(), "ade-looks-"));
process.env.ADE_HOME = join(home, "ade");
process.env.ADE_BOT_DIR = join(home, "ade", "bot");
process.env.CLAUDE_CONFIG_DIR = join(home, "claude");
const made: any[] = [];
after(() => {
  for (const m of made) for (const s of m.sessions.values()) s.tail?.stop();
  rmSync(home, { recursive: true, force: true });
});
const K = await import("../src/looks.ts");
const { launchArgs } = await import("../src/providers.ts");
const { instructions, stripRules, withRules } = await import("../src/bot.ts");

const far: { items: { kind: string; text?: string }[]; projects: { path: string }[] } = { items: [], projects: [] };
let tasks: string[] = [];
async function world() {
  const { AgentManager } = await import("../src/agents.ts");
  const mgr: any = new AgentManager();
  made.push(mgr);
  tasks = [];
  far.projects = [];
  mgr.state.state.looks = mgr.state.state.surveys = mgr.state.state.places = mgr.state.state.remoteWorkers = undefined;
  mgr.on("log", (l: string) => process.env.LOOKS_LOG && console.log(l));
  mgr.state.state.projects = [];
  const typed: { to: string; text: string }[] = [];
  let n = 0;
  mgr.hc = {
    async call(m: string, p: any) {
      if (m === "terminal.run") return { address: `t${++n}`, state: "live", labels: p.labels, cwd: p.cwd, created_ms: Date.now() - 86_400_000, status: { state: "idle" } };
      if (m === "terminal.send") return typed.push({ to: p.terminal, text: p.text }), { started: true };
      return {};
    },
  };
  mgr.connected = true;
  // The hub, as far as looks need it: dispatches go through the project's rules and start a worker here.
  const calls: { m: string; p: any }[] = [];
  mgr.hubCall = async (m: string, p: any) => {
    calls.push({ m, p });
    if (m === "cli.dispatch") {
      const q = mgr.withProjectRules(p);
      if (p.machine) return mgr.recordRemoteWorker(`${p.machine}:9a2b3c4d`, p.caller, p.repo, q.task, p.read ? p.project : undefined), { id: `${p.machine}:9a2b3c4d`, ...(p.machine === "old" ? {} : { read: true }) };
      if (p.read === "survey") q.task = await mgr.withSaid(q.task, p.repo);
      tasks.push(q.task);
      const a = await mgr.create({ provider: "claude", cwd: p.repo, prompt: q.task, title: p.title, dispatcher: mgr.agentOfTerminal(p.caller), threadProject: "app", read: p.read });
      return { id: a.id, title: a.title };
    }
    if (m === "cli.message") return p.id.includes(":") ? { sent: true } : mgr.send(p.id, p.text);
    if (m === "machines.list") return [{ slug: "local", state: "local" }, { slug: "buildbox", state: "online" }, { slug: "off", state: "offline" }];
    if (m === "projects.list") return p.machine === "buildbox" ? far.projects : [];
    if (m === "cli.archive") return mgr.archive(p.id);
    if (m === "agents.inspect") return { items: far.items };
  };
  const dir = join(home, `w${Math.random().toString(36).slice(2)}`, "app");
  mkdirSync(join(dir, ".git"), { recursive: true });
  mgr.state.state.projects = [{ path: dir, lastUsedMs: 1 }];
  const id = (await mgr.createThread({ project: "app" })).id;
  const s = mgr.sessions.get(id);
  // (The survey, out of the way unless it is what is tested.)
  mgr.state.state.surveys = { app: { at: 1, tries: 1, done: 2 } };
  return { mgr, typed, calls, s, dir };
}
let rows = 0;
const put = (s: any, kind: string, text: string, at = Date.now(), more = {}) => s.upsert({ id: `r${++rows}`, kind, text, ts: new Date(at).toISOString(), ...more });
const LATER = 5_000;
/** The ticks until a look is told. */
async function settle(mgr: any, id: string, after = LATER) {
  for (let i = 0; i < 6 && !mgr.state.state.looks[id]?.done; i++) {
    await mgr.followLooks(Date.now() + after);
    // (Told once it is typed, which may take a moment.)
    for (let k = 0; k < 300 && mgr.telling.size; k++) await new Promise((r) => setTimeout(r, 10));
  }
}
/** A worker answers: it has its message, and its turn is over. */
async function answers(mgr: any, id: string, text: string | undefined) {
  const w = mgr.sessions.get(id);
  const look = mgr.state.state.looks[id];
  w.pendingPrompt = undefined;
  put(w, "user", look.survey ? K.surveyTask(look.project) : look.answer ? K.lookMore(look.question) : K.lookTask(look.question));
  if (text) put(w, "assistant", text);
  w.term.turn = (w.term.turn ?? 0) + 1;
  w.term.status = { state: "idle" };
  await settle(mgr, id);
}

test("a question goes to a worker that only looks; its answer reaches the thread whole, and is the news", async () => {
  const { mgr, typed, s, dir } = await world();
  put(s, "user", "How does syncing work?");
  s.term.turn = 1;
  s.term.status = { state: "idle" };
  const r = await mgr.look({ question: "How does syncing work?", caller: s.id });
  const w = mgr.sessions.get(r.look);
  assert.equal(w.term.cwd, dir);
  assert.equal(w.term.labels["ade-look"], "look");
  assert.match(w.pendingPrompt ?? typed.at(-1)!.text, /^How does syncing work\?\n\nFind this out in this project[\s\S]*You only look\./);
  // "I'll have it looked into" is no news.
  put(s, "assistant", "Looking into it.");
  assert.deepEqual([mgr.view(s).hush, mgr.view(s).unread], ["wait", false]);
  assert.deepEqual(mgr.view(w).look, { question: "How does syncing work?" });
  const long = `It polls.\n\n${"- a line with a place [a.ts:1](/x/a.ts:1)\n".repeat(80)}The end.`;
  await answers(mgr, r.look, long);
  const note = typed.at(-1)!;
  assert.equal(note.to, s.term.address);
  assert.deepEqual(K.lookIn(note.text), { question: "How does syncing work?", answer: long });
  assert.match(note.text, /^\[ADE\] Worker “How does syncing work\?” \([0-9a-f]{8}, app\) finished its turn\./);
  // The thread has nothing to add: what was found is its last word, and unread.
  put(s, "user", note.text);
  put(s, "assistant", "(nothing to report)");
  s.term.turn = 2;
  const v = mgr.view(s);
  assert.deepEqual([v.hush, v.unread], [undefined, true]);
  assert.match(v.lastText, /^It polls\./);
  assert.deepEqual(mgr.view(w).look, { question: "How does syncing work?", done: true });
});

test("more on it goes back to that worker while it is warm; later, or gone, a new one gets what was found", async () => {
  const { mgr, typed, calls, s } = await world();
  const one = await mgr.look({ question: "Where is the port set?", caller: s.id });
  await answers(mgr, one.look, "In config.ts.");
  const w = mgr.sessions.get(one.look);
  w.pendingPrompt = undefined;
  const two = await mgr.look({ question: "And who reads it?", after: one.look.slice(0, 8), caller: s.id });
  assert.equal(two.look, one.look);
  assert.match(typed.at(-1)!.text, /^And who reads it\?\n\n\(As before: only look/);
  assert.equal(mgr.state.state.looks[one.look].done, undefined);
  // It is at work: another question on it goes to a new one.
  const three = await mgr.look({ question: "Since when?", after: one.look, caller: s.id });
  assert.notEqual(three.look, one.look);
  await answers(mgr, three.look, "Since May.");
  mgr.state.state.looks[three.look].done = Date.now() - K.WARM_MS - 1;
  await mgr.look({ question: "Why?", after: three.look, caller: s.id });
  const sent = calls.findLast((c) => c.m === "cli.dispatch")!.p.task;
  assert.match(sent, /Answered earlier, on \d{4}-\d\d-\d\d, to “Since when\?” \(the code may have moved since[\s\S]*Since May\./);
  await assert.rejects(mgr.look({ question: "x", after: "nobody", caller: s.id }), /No worker “nobody”/);
  await assert.rejects(mgr.look({ question: " ", caller: s.id }), /Say what to find out/);
  await assert.rejects(mgr.look({ question: "x" }), /Only Shepherd's threads/);
});

test("no question is left hanging: a worker without a word, archived, or taken over by the user", async () => {
  const { mgr, typed, s } = await world();
  const a = await mgr.look({ question: "One?", caller: s.id });
  const w = mgr.sessions.get(a.look);
  w.pendingPrompt = undefined;
  w.term.state = "exited";
  await settle(mgr, a.look);
  assert.equal(mgr.state.state.looks[a.look].done, undefined, "a moment for its last words");
  await settle(mgr, a.look, 20_000);
  assert.match(typed.at(-1)!.text, /ended\. It looked into “One\?” and there is no answer: its CLI ended\./);
  const b = await mgr.look({ question: "Two?", caller: s.id });
  await mgr.archive(b.look);
  await settle(mgr, b.look, 60_000);
  assert.match(typed.at(-1)!.text, /“Two\?” and there is no answer: it was archived\./);
  const c = await mgr.look({ question: "Three?", caller: s.id });
  mgr.state.state.released = [c.look];
  await settle(mgr, c.look);
  assert.match(typed.at(-1)!.text, /“Three\?” and there is no answer: you went on with it yourself/);
  const n = typed.length;
  await mgr.followLooks(Date.now() + LATER);
  assert.equal(typed.length, n);
  // One that is done is put away a day later; one the user took over, or pinned, isn't.
  const d = await mgr.look({ question: "Four?", caller: s.id });
  await answers(mgr, d.look, "Yes.");
  mgr.state.state.pinned = [d.look];
  await mgr.followLooks(Date.now() + K.LOOK_KEPT_MS + 60_000);
  assert.deepEqual([a, c, d].map((x) => mgr.sessions.has(x.look)), [false, true, true]);
  assert.deepEqual(Object.keys(mgr.state.state.looks), []);
});

test("whatever was missed of it, its answer still comes: a busy thread, a restart, a worker asleep or ended since", async () => {
  const { mgr, typed, s } = await world();
  const r = await mgr.look({ question: "Late?", caller: s.id });
  const w = mgr.sessions.get(r.look);
  w.pendingPrompt = undefined;
  // The thread waits on the user all the while: nothing is typed over its question.
  s.term.status = { state: "blocked" };
  s.prompt = { question: "Run this?", options: [] };
  put(w, "user", K.lookTask("Late?"));
  put(w, "assistant", "Let me check.");
  put(w, "tool", "", Date.now(), { name: "Read", title: "Read a.ts", status: "done" });
  w.term.status = { state: "idle" };
  await settle(mgr, r.look);
  assert.equal(typed.some((t) => t.text.includes("Late?") && t.to === s.term.address), false);
  s.prompt = undefined;
  s.term.status = { state: "idle" };
  // "Let me check." before a step is no answer.
  await settle(mgr, r.look);
  assert.equal(mgr.state.state.looks[r.look].done, undefined);
  put(w, "assistant", "Yes, late.");
  w.term.state = "exited";
  mgr.state.state.asleep = [r.look];
  // Before the agents are known again, nothing is given up.
  const all = mgr.sessions;
  mgr.sessions = new Map();
  await mgr.followLooks(Date.now() + LATER);
  mgr.sessions = all;
  assert.equal(mgr.state.state.looks[r.look].done, undefined);
  await settle(mgr, r.look);
  assert.equal(K.lookIn(typed.at(-1)!.text)?.answer, "Yes, late.");
  assert.equal(typed.filter((t) => K.lookIn(t.text)).length, 1);
});

test("on another machine: the whole answer to this question, never the one before; an older Shepherd there is refused", async () => {
  const { mgr, typed, calls, s } = await world();
  const r = await mgr.look({ question: "Far?", repo: "/srv/app", machine: "buildbox", caller: s.id });
  assert.equal(r.look, "buildbox:9a2b3c4d");
  const see = (state: string, turn: number) => mgr.followRemote({ id: r.look, title: "Far?", project: "app (copy)", state, turn, activityMs: 1, lastText: "Fou…", machine: "buildbox" }, "Build (2)");
  see("working", 0);
  far.items = [{ kind: "user", text: K.lookTask("Far?") }];
  await settle(mgr, r.look);
  assert.equal(mgr.state.state.looks[r.look].done, undefined);
  see("idle", 1);
  far.items.push({ kind: "assistant", text: "Found there." });
  mgr.askedFar.clear();
  await settle(mgr, r.look);
  assert.equal(K.lookIn(typed.at(-1)!.text)?.answer, "Found there.");
  // More on it: its new message isn't there yet, so what is there is the old answer.
  await mgr.look({ question: "And then?", after: r.look, caller: s.id });
  mgr.askedFar.clear();
  await settle(mgr, r.look);
  assert.equal(mgr.state.state.looks[r.look].done, undefined);
  far.items.push({ kind: "user", text: K.lookMore("And then?") }, { kind: "assistant", text: "Then this." });
  mgr.askedFar.clear();
  await settle(mgr, r.look);
  assert.equal(K.lookIn(typed.at(-1)!.text)?.answer, "Then this.");
  // That is where the next one looks, when nothing is known here.
  mgr.state.state.projects = [];
  assert.deepEqual(mgr.placeOf("app"), { repo: "/srv/app", machine: "buildbox" });
  await assert.rejects(mgr.look({ question: "x", repo: "/srv/app", machine: "old", caller: s.id }), /too old to have a worker only look/);
  assert.equal(calls.at(-1)!.m, "cli.archive");
});

test("a project's thread gets to know it once: what the user told agents there, both records, then what was agreed goes with every task", async () => {
  const { mgr, typed, calls, s, dir } = await world();
  // An earlier chat of the user's in that folder, and one of Shepherd's own workers.
  const talk = join(process.env.CLAUDE_CONFIG_DIR!, "projects", dir.replace(/[^a-zA-Z0-9]/g, "-"));
  mkdirSync(talk, { recursive: true });
  const row = (text: string, at: string) => JSON.stringify({ type: "user", uuid: at, timestamp: at, cwd: dir, sessionId: "11111111-1111-4111-8111-111111111111", message: { role: "user", content: text } });
  writeFileSync(join(talk, "11111111-1111-4111-8111-111111111111.jsonl"), [row("Keep the complete view locally; compress paths only at release", new Date(Date.now() - 86_400_000).toISOString()), row("[ADE] a note", new Date().toISOString()), row("[From the main chat] Shepherd's words", new Date().toISOString())].join("\n") + "\n");
  mgr.state.state.surveys = undefined;
  s.term.status = { state: "idle" };
  await mgr.send(s.id, "[ADE] Worker “x” (1a2b3c4d, app) finished its turn.");
  assert.equal(calls.length, 0, "a worker's news doesn't begin it");
  await Promise.all([mgr.send(s.id, "Hello"), mgr.send(s.id, "There?")]);
  for (let i = 0; i < 80 && !mgr.state.state.surveys?.app?.worker; i++) await new Promise((r) => setTimeout(r, 25));
  const started = calls.filter((c) => c.m === "cli.dispatch");
  assert.equal(started.length, 1);
  assert.equal(started[0]!.p.read, "survey");
  assert.match(tasks[0]!, /Get to know the project “app”[\s\S]*What the user told earlier agents here: \//);
  const file = join(process.env.ADE_HOME!, "surveys", "app.md");
  assert.match(readFileSync(file, "utf8"), /Keep the complete view locally; compress paths only at release/);
  assert.doesNotMatch(readFileSync(file, "utf8"), /a note|Shepherd's words/);
  // The user's own turn beside it is news as ever.
  put(s, "user", "Hello");
  put(s, "assistant", "Hi.");
  s.term.turn = 1;
  assert.equal(mgr.view(s).hush, undefined);
  const w = mgr.state.state.surveys.app.worker;
  await answers(mgr, w, "**What it is**: x\n**Agreed**: complete view locally");
  assert.match(typed.at(-1)!.text, /It got to know the project for you, who lead it:[\s\S]*### Purpose, ### Agreed, ### Next/);
  assert.equal(K.lookIn(typed.at(-1)!.text), undefined, "no answer to show the user as it is");
  assert.ok(mgr.state.state.surveys.app.done);
  assert.equal(existsSync(file), false, "gathered for this alone");
  // A question to that worker is a question: its answer never rewrites the notes.
  const more = await mgr.look({ question: "Which port?", after: w, caller: s.id });
  assert.equal(more.look, w);
  await answers(mgr, w, "Port 80.");
  assert.deepEqual(K.lookIn(typed.at(-1)!.text), { question: "Which port?", answer: "Port 80." });
  await mgr.send(s.id, "Again");
  assert.equal(calls.filter((c) => c.m === "cli.dispatch").length, 1);
  // Asked for anew.
  await mgr.look({ survey: true, caller: s.id });
  assert.equal(calls.filter((c) => c.m === "cli.dispatch").length, 2);
  // What it wrote down goes with a task and a look, and the chats leave it out.
  writeFileSync(join(process.env.ADE_BOT_DIR!, "PROJECTS.md"), "# Projects\n\n## app\n\n### Purpose\n\nx\n\n### Agreed\n\n- The complete view stays in local runs; paths are compressed only at release. 2026-11-03\n\n### Next\n\n- y\n");
  const task = mgr.withProjectRules({ repo: dir, task: "Analyse the slow cases" }).task;
  assert.match(task, /^Analyse the slow cases\n\n<project-instructions[\s\S]*Agreed with the user before[\s\S]*only at release\. 2026-11-03[\s\S]*say so before you build on it/);
  assert.doesNotMatch(task, /### Next|- y/);
  assert.equal(stripRules(task), "Analyse the slow cases");
});

test("a survey that brought nothing is tried once more, not for ever; one without a place waits for one", async () => {
  const { mgr, calls, s } = await world();
  mgr.state.state.surveys = undefined;
  const at = mgr.state.state.projects;
  mgr.state.state.projects = [];
  await mgr.survey(s);
  assert.equal(mgr.state.state.surveys?.app, undefined);
  mgr.state.state.projects = at;
  for (const n of [1, 2, 2]) {
    if (mgr.state.state.surveys?.app) mgr.state.state.surveys.app.at = 0;
    await mgr.survey(s);
    assert.equal(calls.filter((c) => c.m === "cli.dispatch").length, n);
    const w = mgr.state.state.surveys.app.worker;
    if (w) mgr.lookDone(w, mgr.state.state.looks[w]);
  }
});

test("what was agreed, out of the notes: in either language, whole lines, and never the rest", () => {
  assert.equal(K.agreedIn("### Purpose\nx\n\n### 约定\n- 本地保留完整视图\n- 发布时才压缩\n\n### Next\n- z"), "- 本地保留完整视图\n- 发布时才压缩");
  assert.equal(K.agreedIn("- just notes"), "");
  const long = K.agreedIn(`### Agreed\n${"- a rule of some length here\n".repeat(400)}`);
  assert.ok(long.length < K.AGREED_MAX + 200 && long.endsWith("not named here.)"));
  assert.equal(K.rulesWith("Branch from dev", ""), "Branch from dev");
  assert.equal(K.rulesWith(undefined, ""), "");
  assert.match(K.rulesWith("Branch from dev", "- r"), /^Branch from dev\n\nAgreed with the user before/);
  assert.equal(stripRules(withRules("Do it", "app", K.rulesWith(undefined, "- r"))), "Do it");
});

test("a worker that only looks can't edit and asks nothing", () => {
  const claude = launchArgs("claude", { looks: true, dirs: ["/h/surveys"] });
  for (const t of ["Edit", "Write", "NotebookEdit", "Bash(gh pr view:*)", "--add-dir", "/h/surveys"]) assert.ok(claude.includes(t), t);
  assert.deepEqual(launchArgs("codex", { looks: true }), ["--sandbox", "read-only", "--ask-for-approval", "never"]);
  assert.deepEqual(launchArgs("pi", { looks: true }), []);
  // One mode, its own, whatever its label says.
  assert.equal(launchArgs("claude", { looks: true, mode: "acceptEdits" }).filter((x) => x === "--permission-mode").length <= 1, true);
  assert.ok(!launchArgs("claude", { looks: true, mode: "acceptEdits" }).includes("acceptEdits"));
  assert.equal(launchArgs("codex", { looks: true, mode: "full-access" }).filter((x) => x === "--sandbox").length, 1);
  assert.ok(!launchArgs("claude", {}).includes("--disallowedTools"));
  const guide = instructions("/x/ade");
  for (const s of ["## Leading a project", "look --survey", "### Agreed", "An assumption comes before a conclusion", "don't check it again"]) assert.ok(guide.includes(s), s);
});

test("a very long look keeps its answer, here and as another machine tells it; one that broke off has none", async () => {
  const { mgr, typed, s } = await world();
  const r = await mgr.look({ question: "Long?", caller: s.id });
  const w = mgr.sessions.get(r.look);
  w.pendingPrompt = undefined;
  put(w, "user", K.lookTask("Long?"));
  for (let i = 0; i < 900; i++) put(w, "tool", "", Date.now(), { name: "Read", title: `Read ${i}`, status: "done" });
  put(w, "assistant", "At last.");
  w.term.status = { state: "idle" };
  const rows = mgr.inspect(r.look, 60, true).items;
  assert.equal(K.answerIn(rows, K.lookOpens({ question: "Long?" } as any)), "At last.");
  await settle(mgr, r.look);
  assert.equal(K.lookIn(typed.at(-1)!.text)?.answer, "At last.");
  for (const state of ["error", "ended"]) {
    const x = await mgr.look({ question: `Broken ${state}?`, caller: s.id });
    const y = mgr.sessions.get(x.look);
    y.pendingPrompt = undefined;
    y.projector = { owesReply: true };
    put(y, "user", K.lookTask(`Broken ${state}?`));
    put(y, "assistant", "I'll start with the config.");
    if (state === "error") y.term.status = { state: "error" };
    else y.term.state = "exited";
    await settle(mgr, x.look);
    assert.equal(mgr.state.state.looks[x.look].done, undefined);
    await settle(mgr, x.look, 20_000);
    assert.match(typed.at(-1)!.text, /there is no answer: /);
    assert.doesNotMatch(typed.at(-1)!.text, /start with the config/);
  }
});

test("told once: the worker's own end is no second note, a send that fails waits before the next, and one that got there isn't repeated", async () => {
  const { mgr, typed, s } = await world();
  const r = await mgr.look({ question: "Once?", caller: s.id });
  mgr.state.state.botSeen = { [r.look]: { state: "working", turn: 0 } };
  await answers(mgr, r.look, "Yes.");
  const n = typed.length;
  mgr.followWorkers();
  await new Promise((x) => setTimeout(x, 50));
  assert.equal(typed.length, n);
  const q = await mgr.look({ question: "Twice?", caller: s.id });
  const w = mgr.sessions.get(q.look);
  w.pendingPrompt = undefined;
  put(w, "user", K.lookTask("Twice?"));
  put(w, "assistant", "No.");
  w.term.status = { state: "idle" };
  const send = mgr.send;
  let tries = 0;
  // It is typed, but the answer that it was gets lost.
  mgr.send = async (_: string, text: string) => (tries++, put(s, "user", text), Promise.reject(new Error("timeout")));
  await settle(mgr, q.look);
  assert.equal(tries, 1, "waits before it tries again");
  mgr.noteRetry.clear();
  await settle(mgr, q.look);
  assert.equal(tries, 1, "it is there already");
  assert.ok(mgr.state.state.looks[q.look].done);
  mgr.send = send;
});

test("the same question again isn't answered by its first answer; a machine that was away isn't given up at once", async () => {
  const { mgr, s } = await world();
  const r = await mgr.look({ question: "Same?", caller: s.id });
  await answers(mgr, r.look, "Before.");
  const w = mgr.sessions.get(r.look);
  for (const x of w.list()) w.upsert({ ...x, ts: new Date(Date.now() - 60_000).toISOString() });
  await mgr.look({ question: "Same?", after: r.look, caller: s.id });
  w.pendingPrompt = undefined;
  w.term.status = { state: "idle" };
  await settle(mgr, r.look);
  assert.equal(mgr.state.state.looks[r.look].done, undefined);
  const f = await mgr.look({ question: "Away?", repo: "/srv/app", machine: "buildbox", caller: s.id });
  const l = mgr.state.state.looks[f.look];
  l.at -= 10 * 3_600_000;
  await settle(mgr, f.look, 0);
  assert.equal(l.done, undefined);
  // The Mac asleep for hours is no wait; three hours of ticks are.
  await settle(mgr, f.look, 8 * 3_600_000);
  assert.equal(l.done, undefined);
  mgr.farGone.set(f.look, { ms: 3 * 3_600_000 + 1, at: Date.now() });
  await settle(mgr, f.look, 0);
  assert.ok(l.done);
});

test("the whole way, but for the terminal: the words a thread types, the real router and dispatch, the worker, and back", async () => {
  const { toRequest } = await import("../src/cli.ts");
  const { Hub } = await import("../src/remote/hub.ts");
  const { portableHandlers } = await import("../src/handlers.ts");
  const { macHandlers } = await import("../src/mac.ts");
  const { mgr, typed, s, dir } = await world();
  const local = { ...portableHandlers(mgr, { dispatcher: (p: any) => mgr.agentOfTerminal(p.caller) }), ...macHandlers(mgr, { version: "0.0.0", logDir: home }) };
  const hub = new Hub({ mgr, local, home: join(home, "ade"), emit: () => {}, log: () => {} });
  mgr.hubCall = (m: string, p: any) => hub.request(m, p, "cli");
  mgr.state.state.projectRules = { app: { text: "Branch from dev." } };
  writeFileSync(join(process.env.ADE_BOT_DIR!, "PROJECTS.md"), "# Projects\n\n## app\n\n### Agreed\n\n- The complete view stays in local runs. 2026-11-03\n");
  const ade = async (...argv: string[]) => {
    const { m, p } = toRequest(argv, { HC_TERMINAL_ID: s.term.address });
    return (await hub.request(m, p, "cli")) as any;
  };
  const r = await ade("look", "Where is the view cut down?");
  assert.equal(r.question, "Where is the view cut down?");
  const w = mgr.sessions.get(r.look);
  assert.deepEqual([w.term.cwd, w.term.labels["ade-look"], w.term.labels["ade-dispatcher"], w.term.labels["ade-project"]], [dir, "look", s.id, "app"]);
  assert.match(w.pendingPrompt, /^Where is the view cut down\?[\s\S]*You only look\.[\s\S]*<project-instructions project="app">[\s\S]*Branch from dev\.[\s\S]*The complete view stays in local runs\. 2026-11-03/);
  await answers(mgr, r.look, "Only in publish.py.");
  assert.equal(K.lookIn(typed.at(-1)!.text)?.answer, "Only in publish.py.");
  const more = await ade("look", "--after", r.look.slice(0, 8), "Since when?");
  assert.equal(more.look, r.look);
  const again = await ade("look", "--survey");
  assert.equal(mgr.sessions.get(again.survey).term.labels["ade-look"], "survey");
  // Not from a worker's terminal, nor the user's shell.
  const { m, p } = toRequest(["look", "x"], { HC_TERMINAL_ID: w.term.address });
  await assert.rejects(hub.request(m, p, "cli") as Promise<unknown>, /Only Shepherd's threads/);
  hub.stop?.();
});

test("its turn is over only once it had the question: resting at its prompt before that is nothing; asleep after it is", async () => {
  const { mgr, typed, s } = await world();
  const r = await mgr.look({ question: "Early?", caller: s.id });
  const w = mgr.sessions.get(r.look);
  // The thread waits on the user; the worker rests at its prompt, not asked yet.
  s.prompt = { question: "Run this?", options: [] };
  s.term.status = { state: "blocked" };
  w.term.status = { state: "idle" };
  await mgr.followLooks(Date.now() + LATER);
  assert.equal(mgr.state.state.looks[r.look].rested, undefined);
  w.pendingPrompt = undefined;
  put(w, "user", K.lookTask("Early?"));
  put(w, "assistant", "I'll start with the config.");
  w.term.status = { state: "error" };
  s.prompt = undefined;
  s.term.status = { state: "idle" };
  await settle(mgr, r.look, 20_000);
  assert.match(typed.at(-1)!.text, /there is no answer: it stopped with an error/);
  // On another machine: it ended its turn and went to sleep while this Mac was away.
  const f = await mgr.look({ question: "Slept?", repo: "/srv/app", machine: "buildbox", caller: s.id });
  far.items = [{ kind: "user", text: K.lookTask("Slept?") }, { kind: "assistant", text: "Well rested." }];
  mgr.askedFar.clear();
  mgr.followRemote({ id: f.look, title: "Slept?", project: "app", state: "ended", asleep: true, turn: 1, activityMs: 1 }, "Build");
  await settle(mgr, f.look);
  assert.equal(K.lookIn(typed.at(-1)!.text)?.answer, "Well rested.");
});

test("/explore, at any time: nothing is typed, the notes are kept as they were, and a project on another machine is found there", async () => {
  const { mgr, typed, calls, s } = await world();
  const notes = "# Projects\n\n## app\n\n- an old rule\n";
  writeFileSync(join(process.env.ADE_BOT_DIR!, "PROJECTS.md"), notes);
  const n = typed.length;
  const r = await mgr.send(s.id, "/explore");
  assert.ok(r.explores);
  assert.equal(typed.filter((t) => t.to === s.term.address).length, n);
  await assert.rejects(mgr.send(s.id, "/explore"), /getting to know it already/);
  await answers(mgr, r.explores, "**What it is**: x");
  const kept = /\(As they are now they are kept in (.+?\.md)\.\)/.exec(typed.at(-1)!.text)![1]!;
  assert.equal(readFileSync(kept, "utf8"), notes);
  // Nothing known here: the machines are asked; and a place can be said.
  mgr.state.state.projects = [];
  mgr.state.state.remoteWorkers = undefined;
  await assert.rejects(mgr.send(s.id, "/explore"), /Where is app's code\? Say it: \/explore <folder>/);
  far.projects = [{ path: "/cfs/me/other" }, { path: "/cfs/me/app" }];
  await mgr.send(s.id, "/explore");
  const sent = calls.findLast((c) => c.m === "cli.dispatch")!.p;
  assert.deepEqual([sent.machine, sent.repo, sent.read], ["buildbox", "/cfs/me/app", "survey"]);
  // (What was said there, that machine puts in.)
  assert.ok(sent.task.includes(K.SAID));
  await assert.rejects(mgr.send(s.id, "/explore app"), /whole path/);
  await assert.rejects(mgr.send(s.id, "/explore /not/there"), /no folder \/not\/there/);
  mgr.state.state.looks = {};
  await mgr.send(s.id, "/explore buildbox:/srv/app");
  assert.equal(calls.findLast((c) => c.m === "cli.dispatch")!.p.repo, "/srv/app");
  // Another thread's is its CLI's to refuse.
  const topic = (await mgr.createThread({ title: "Talk" })).id;
  await mgr.send(topic, "/explore");
  assert.equal(typed.at(-1)!.text, "/explore");
});

test("/explore that can't start: said once and not sent again from the queue, and what was known stays", async () => {
  const { mgr, calls, s } = await world();
  const was = { at: 1, tries: 1, done: 2 };
  // Queued behind a turn, then refused.
  mgr.state.state.projects = [];
  const notices: any[] = [];
  mgr.on("notice", (n: any) => notices.push(n));
  s.pendingPrompt = undefined;
  s.term.status = { state: "idle" };
  mgr.queueMessage(s.id, "/explore /not/there");
  for (let i = 0; i < 100 && !notices.length; i++) {
    if (s.restSince) s.restSince = 1;
    mgr.followQueues();
    await new Promise((r) => setTimeout(r, 10));
  }
  assert.match(notices[0]?.text ?? "", /no folder \/not\/there/);
  assert.equal(notices[0].agent, s.id);
  assert.deepEqual(mgr.state.state.queue?.[s.id] ?? [], []);
  // The machine doesn't answer: the place that was said, and the survey there was, are as before.
  const call = mgr.hubCall;
  mgr.hubCall = async (m: string, p: any) => {
    if (m === "cli.dispatch") throw new Error("Build is offline");
    return call(m, p);
  };
  await assert.rejects(mgr.send(s.id, "/explore buildbox:/srv/app"), /offline/);
  assert.deepEqual(mgr.state.state.surveys.app, was);
  assert.equal(mgr.state.state.places?.app, undefined);
  mgr.hubCall = undefined;
  await assert.rejects(mgr.send(s.id, "/explore buildbox:/srv/app"), /Try again in a moment/);
  assert.equal(mgr.state.state.places?.app, undefined);
  assert.equal(calls.filter((c) => c.m === "cli.dispatch").length, 0);
});

test("/explore where several folders have the name asks which; the one said is the project's from then on, whatever it is called", async () => {
  const { mgr, calls, s, dir } = await world();
  mgr.state.state.projects = [];
  far.projects = [{ path: "/cfs/me/app" }, { path: "/cfs/old/app" }];
  await assert.rejects(mgr.send(s.id, "/explore"), /several folders called app: buildbox:\/cfs\/me\/app, buildbox:\/cfs\/old\/app\. Say which/);
  await mgr.send(s.id, "/explore buildbox:/cfs/me/app-main");
  assert.deepEqual(mgr.state.state.places.app, { repo: "/cfs/me/app-main", machine: "buildbox" });
  mgr.state.state.looks = {};
  await mgr.look({ question: "Which port?", caller: s.id });
  const sent = calls.findLast((c) => c.m === "cli.dispatch")!.p;
  assert.deepEqual([sent.machine, sent.repo, sent.project], ["buildbox", "/cfs/me/app-main", "app"]);
  // What was agreed goes with it all the same, and the worker is this project's.
  writeFileSync(join(process.env.ADE_BOT_DIR!, "PROJECTS.md"), "# Projects\n\n## app\n\n### Agreed\n\n- Views stay whole. 2026-11-03\n");
  assert.match(mgr.withProjectRules(sent).task, /Views stay whole/);
  assert.equal(mgr.state.state.remoteWorkers["buildbox:9a2b3c4d"].project, "app");
  // So does a worker that changes things there, by hand of the thread; on another machine the same path is another project.
  assert.match(mgr.withProjectRules({ repo: "/cfs/me/app-main", machine: "buildbox", task: "Fix it" }).task, /Views stay whole/);
  assert.equal(mgr.withProjectRules({ repo: "/cfs/me/app-main", machine: "other", task: "Fix it" }).task, "Fix it");
  mgr.recordRemoteWorker("buildbox:77777777", s.term.address, "/cfs/me/app-main", "Fix it");
  assert.equal(mgr.state.state.remoteWorkers["buildbox:77777777"].project, "app");
  const here = join(home, `n${Math.random().toString(36).slice(2)}`, "app-main");
  mkdirSync(join(here, ".git"), { recursive: true });
  mgr.state.state.places.app = { repo: here };
  assert.equal(await mgr.dispatchThread(here), "app");
  // A folder here that is gone is looked for again.
  mgr.state.state.places.app = { repo: join(home, "gone") };
  mgr.state.state.projects = [{ path: dir, lastUsedMs: 1 }];
  mgr.state.state.looks = {};
  await mgr.look({ question: "And now?", caller: s.id });
  assert.equal(calls.findLast((c) => c.m === "cli.dispatch")!.p.repo, dir);
});

test("a thread that ended is woken by what was found; its notes are copied once, however often it is told", async () => {
  const { mgr, typed, s } = await world();
  writeFileSync(join(process.env.ADE_BOT_DIR!, "PROJECTS.md"), "# Projects\n\n## app\n\n- a\n");
  let copies = 0;
  const keep = mgr.keepNotes.bind(mgr);
  mgr.keepNotes = (key: string) => (copies++, keep(key));
  const r = await mgr.send(s.id, "/explore");
  s.sessionId = "22222222-2222-4222-8222-222222222222";
  s.term.state = "ended";
  mgr.canResume = () => true;
  const told: string[] = [];
  const send = mgr.send.bind(mgr);
  mgr.send = async (id: string, text: string, ...more: any[]) => {
    if (id !== s.id) return send(id, text, ...more);
    told.push(text);
    if (told.length === 1) throw new Error("its CLI didn't start");
    return { started: true };
  };
  await answers(mgr, r.explores, "**What it is**: x");
  for (let i = 0; i < 4 && told.length < 2; i++) await settle(mgr, r.explores, 10 * 60_000);
  assert.equal(told.length, 2);
  assert.match(told[1]!, /It got to know the project for you/);
  assert.equal(copies, 1);
  assert.equal(typed.filter((t) => t.to === s.term.address).length, 0);
});

test("a project reached through a link: what the user told agents at its real place is found; gathered files go after a day", async () => {
  const { mgr, dir } = await world();
  const { realpathSync } = await import("node:fs");
  const link = join(home, `link${Math.random().toString(36).slice(2)}`);
  symlinkSync(dir, link);
  const there = realpathSync(dir);
  const talk = join(process.env.CLAUDE_CONFIG_DIR!, "projects", there.replace(/[^a-zA-Z0-9]/g, "-"));
  mkdirSync(talk, { recursive: true });
  const at = new Date().toISOString();
  writeFileSync(join(talk, "33333333-3333-4333-8333-333333333333.jsonl"), JSON.stringify({ type: "user", uuid: "u", timestamp: at, cwd: there, sessionId: "33333333-3333-4333-8333-333333333333", message: { role: "user", content: "Paths stay whole here" } }) + "\n");
  const task = await mgr.withSaid(K.surveyTask("app"), link);
  const file = /What the user told earlier agents here: (\/\S+?\.md)/.exec(task)?.[1];
  assert.ok(file, task);
  assert.match(readFileSync(file, "utf8"), /Paths stay whole here/);
  const old = join(process.env.ADE_HOME!, "surveys", "old.md");
  writeFileSync(old, "x");
  utimesSync(old, 1, 1);
  mgr.startUpkeep({ resumes: false });
  for (const t of mgr.upkeepTimers) clearTimeout(t);
  assert.deepEqual([existsSync(old), existsSync(file)], [false, true]);
});

test("an /explore the user cancels leaves the project explored: the next message begins none", async () => {
  const { mgr, calls, s } = await world();
  const r = await mgr.send(s.id, "/explore");
  mgr.lookDone(r.explores, mgr.state.state.looks[r.explores]);
  assert.equal(mgr.state.state.surveys.app.done, 2);
  mgr.state.state.surveys.app.at = 0;
  await mgr.survey(s);
  assert.equal(calls.filter((c) => c.m === "cli.dispatch").length, 1);
});
