// The bot across machines, through the ade socket's path (hub.request(…, "cli")): the overview
// fans out, dispatch goes to a machine without a mode or a caller, prefixes resolve, what the bot
// may never do is refused before any routing, and a remote worker's turn ending wakes the bot.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { testRoot } from "./tmp.ts";

const scratch = mkdtempSync(join(testRoot(), "bot-"));
process.env.ADE_HOME = join(scratch, "ade");
process.env.ADE_BOT_DIR = join(scratch, "bot");
after(() => rmSync(scratch, { recursive: true, force: true }));
// The managers' state is flushed late, after `after`: remove what that writes, too.
process.on("exit", () => rmSync(scratch, { recursive: true, force: true }));

const { AgentManager } = await import("../../src/agents.ts");
const { readJson } = await import("../../src/remote/store.ts");
const { FakeMachine, makeHub, record, state, tick, until } = await import("./hubkit.ts");

const worker = (o: any = {}) => ({ id: "1a2b3c4d-9999", title: "Fix tests", terminal: "t3", provider: "claude", providerLabel: "Claude Code", state: "working", turn: 1, cwd: "/home/ade/app", project: "app", lastText: "All green.", ...o });

function setup() {
  // An earlier test's settings, saved a moment after it on a slow machine, aren't this one's.
  rmSync(process.env.ADE_HOME!, { recursive: true, force: true });
  const mgr = new AgentManager();
  const notes: [string, string][] = [];
  // The bot (its General thread, the only one) is live and listening; its messages are recorded
  // instead of typed.
  const bot = { id: "bot-1", term: { state: "live" } };
  Object.assign(mgr as any, {
    bot: () => bot,
    threadRefs: () => [{ id: bot.id, kind: "general", listening: true, s: bot }],
    viewState: () => "idle",
    send: async (id: string, text: string) => {
      notes.push([id, text]);
    },
  });
  const box = new FakeMachine({
    "agents.list": () => [worker()],
    "bot.overview": () => [{ id: "1a2b3c4d-9999", title: "Fix tests", state: "working" }],
    "cli.dispatch": (p: any) => ({ id: "5e6f7a8b-0000", title: p.task, folder: p.repo }),
    "cli.message": () => ({ sent: true }),
    "agents.inspect": (p: any) => ({ id: p.id, title: "Fix tests" }),
  });
  const k = makeHub({
    recs: [record("buildbox", { name: "Build Box" })],
    machines: { buildbox: box },
    mgr,
    local: {
      "agents.list": () => [],
      "bot.overview": () => [{ id: "local-1", title: "here" }],
      "cli.message": () => ({ sent: "local" }),
      "cli.archive": (p: any) => {
        throw Object.assign(new Error(`No agent ${p.id}.`), { kind: "not_found" });
      },
    },
  });
  return { mgr, notes, box, k };
}

test("dispatch to a machine carries the model and effort the user chose for that machine", async () => {
  const { mgr, box, k } = setup();
  try {
    (mgr as any).state.state.prefs = { workerProfiles: [{ id: "standard", provider: "codex", model: "gpt-5.5", effort: "high", machines: { buildbox: { model: "gpt-5.4", effort: "medium" } } }] };
    await until(() => state(k, "buildbox") === "online");
    await k.hub.request("cli.dispatch", { machine: "buildbox", repo: "~/app", task: "fix it" }, "cli");
    // The daemon drops any effort (the bot's); the user's goes as profileEffort.
    assert.deepEqual(box.last("cli.dispatch"), { repo: "~/app", task: "fix it", provider: "codex", model: "gpt-5.4", profileEffort: "medium" });
  } finally {
    await k.done();
  }
});

test("a dispatch to a machine takes the project's instructions along, in the task", async () => {
  const { mgr, box, k } = setup();
  try {
    (mgr as any).state.state.projectRules = { app: { text: "Branch from dev." } };
    await until(() => state(k, "buildbox") === "online");
    await k.hub.request("cli.dispatch", { machine: "buildbox", repo: "~/app", task: "fix it" }, "cli");
    assert.match(box.last("cli.dispatch").task, /^fix it\n\n<project-instructions project="app">[\s\S]*Branch from dev\./);
    assert.equal((mgr as any).state.state.remoteWorkers["buildbox:5e6f7a8b-0000"].task, "fix it");
  } finally {
    await k.done();
  }
});

test("a worker there carries who started it and its project; a core too old for work with no project says so", async () => {
  const { mgr, box, k } = setup();
  try {
    (mgr as any).agentOfTerminal = (x: string) => (x === "t9" ? "topic-1" : undefined);
    (mgr as any).ensureProjectThread = async () => {};
    await until(() => state(k, "buildbox") === "online");
    await k.hub.request("cli.dispatch", { machine: "buildbox", scratch: true, task: "compare fares", caller: "t9" }, "cli");
    assert.deepEqual(box.last("cli.dispatch"), { scratch: true, task: "compare fares", provider: "claude" });
    const there = [worker({ id: "5e6f7a8b-0000" }), worker()];
    box.methods["agents.list"] = () => there;
    let list: any[] = [];
    for (let i = 0; i < 100 && !list.some((a) => a.id === "buildbox:5e6f7a8b-0000"); i++) {
      list = (await k.hub.request("agents.list", {}, "app")) as any[];
      await tick(10);
    }
    assert.equal(list.find((a) => a.id === "buildbox:5e6f7a8b-0000").by, "topic-1");
    assert.equal("by" in list.find((a) => a.id === "buildbox:1a2b3c4d-9999"), false, "one the user started there");
    await k.hub.request("cli.dispatch", { machine: "buildbox", repo: "~/app/", task: "fix it", caller: "t9" }, "cli");
    list = (await k.hub.request("agents.list", {}, "app")) as any[];
    assert.equal(list.find((a) => a.id === "buildbox:5e6f7a8b-0000").workProject, "app");
    box.methods["cli.dispatch"] = () => {
      throw Object.assign(new Error("A folder on this machine must be an absolute path or start with ~/."), { kind: "forbidden" });
    };
    await assert.rejects(k.hub.request("cli.dispatch", { machine: "buildbox", scratch: true, task: "x" }, "cli"), /ADE on Build Box is too old for work with no project/);
  } finally {
    await k.done();
  }
});

test("overview fans out; dispatch goes to the machine with only what the bot may say, and is remembered", async () => {
  const { box, k } = setup();
  try {
    await until(() => state(k, "buildbox") === "online");
    const ov: any = await k.hub.request("bot.overview", {}, "cli");
    assert.deepEqual(ov.map((x: any) => [x.id, x.machine]), [["local-1", undefined], ["buildbox:1a2b3c4d-9999", "buildbox"]]);
    const r: any = await k.hub.request("cli.dispatch", { machine: "buildbox", repo: "~/app", task: "fix it", provider: "codex", mode: "bypass", effort: "high", fast: true, caller: "t5", worktree: true }, "cli");
    assert.equal(r.id, "buildbox:5e6f7a8b-0000");
    assert.deepEqual(box.last("cli.dispatch"), { repo: "~/app", task: "fix it", worktree: true, provider: "codex" });
    // Whose each is: not the one the user started there; the bot's own until the user takes it over.
    assert.deepEqual(ov.map((x: any) => x.yours), [undefined, false]);
    const recs = readJson<any[]>(join(k.home, "remote", "machines.json"), []);
    assert.deepEqual(recs[0].botWorkers, ["buildbox:5e6f7a8b-0000"]);
    box.calls = [];
    await assert.rejects(k.hub.request("cli.dispatch", { machine: "buildbox", repo: "~/app", task: "x", provider: "shell" }, "cli"), /not “shell”/);
    await assert.rejects(k.hub.request("cli.dispatch", { machine: "buildbox", repo: "~/app", task: "!rm -rf ~", provider: "claude" }, "cli"), (e: any) => e.kind === "refused");
    assert.deepEqual(box.names(), []);
  } finally {
    await k.done();
  }
});

test("ids: slug:prefix forwards the prefix; a bare prefix finds a unique remote agent; local wins", async () => {
  const { mgr, box, k } = setup();
  try {
    await until(() => state(k, "buildbox") === "online");
    await tick(10);
    await k.hub.request("cli.message", { id: "buildbox:1a2b", text: "hi" }, "cli");
    assert.deepEqual(box.last("cli.message"), { id: "1a2b", text: "hi" });
    const r: any = await k.hub.request("agents.inspect", { id: "1a2b3c", items: 5, full: true }, "cli");
    assert.equal(box.last("agents.inspect").id, "1a2b3c4d-9999");
    assert.equal(box.last("agents.inspect").full, true);
    // An older core there cuts without saying so: the bot hears it.
    assert.match(r.shortened, /older Shepherd core/);
    box.methods["agents.inspect"] = (p: any) => ({ id: p.id, title: "Fix tests", shortened: false });
    assert.equal(((await k.hub.request("agents.inspect", { id: "1a2b3c" }, "cli")) as any).shortened, false);
    assert.equal(r.id, "buildbox:1a2b3c4d-9999");
    await assert.rejects(k.hub.request("cli.message", { id: "1a2b", text: "!ls" }, "cli"), (e: any) => e.kind === "refused");
    // Nothing anywhere: this Mac's own answer.
    await assert.rejects(k.hub.request("cli.archive", { id: "zzzz" }, "cli"), (e: any) => e.kind === "not_found" && e.message === "No agent zzzz.");
    assert.equal(box.last("cli.archive"), undefined);
    // A local agent with that prefix: this Mac's.
    (mgr as any).list = () => [{ id: "1a2b0000-local" }];
    assert.deepEqual(await k.hub.request("cli.message", { id: "1a2b", text: "hi" }, "cli"), { sent: "local" });
  } finally {
    await k.done();
  }
});

test("what the bot may never do is refused before routing, remote ids or not", async () => {
  const { box, k } = setup();
  try {
    await until(() => state(k, "buildbox") === "online");
    box.calls = [];
    for (const [m, p] of [
      ["agents.create", { machine: "buildbox", provider: "shell", cwd: "~" }],
      ["term.input", { stream: "buildbox:1", data: "rm -rf ~\r" }],
      ["agents.setMode", { id: "buildbox:1a2b3c4d-9999", mode: "bypass" }],
      ["agents.send", { id: "buildbox:1a2b3c4d-9999", text: "x" }],
      ["agents.keys", { id: "buildbox:1a2b3c4d-9999", keys: ["enter"] }],
      ["machines.pair", { link: "ade://pair#x" }],
    ] as const) {
      await assert.rejects(k.hub.request(m, p, "cli"), (e: any) => e.kind === "unknown_method", m);
    }
    assert.deepEqual(box.names(), []);
    assert.equal(((await k.hub.request("machines.list", {}, "cli")) as any[]).length, 2);
  } finally {
    await k.done();
  }
});

test("a remote worker's turn ending wakes the bot once, naming the machine", async () => {
  const { box, k, notes } = setup();
  try {
    await until(() => state(k, "buildbox") === "online");
    await k.hub.request("cli.dispatch", { machine: "buildbox", repo: "~/app", task: "fix it" }, "cli");
    box.emit("agents", { agents: [worker({ id: "5e6f7a8b-0000", state: "working", turn: 1 })] });
    await tick(20);
    assert.deepEqual(notes, [], "the first look only records");
    box.emit("agents", { agents: [worker({ id: "5e6f7a8b-0000", state: "idle", turn: 1 })] });
    await until(() => notes.length === 1);
    box.emit("agents", { agents: [worker({ id: "5e6f7a8b-0000", state: "idle", turn: 1 })] });
    // Not a worker of the bot's: never a note.
    box.emit("agents", { agents: [worker({ state: "idle", turn: 2 })] });
    await tick(30);
    assert.equal(notes.length, 1);
    const [to, text] = notes[0];
    assert.equal(to, "bot-1");
    assert.match(text, /^\[ADE\] Worker “Fix tests” \(buildbox:5e6f7a8b, Build Box · app\) finished its turn\. Its last reply: All green\. \(ade inspect buildbox:5e6f7a8b; more on this work: ade message buildbox:5e6f7a8b\)$/);
    // Its view carries only a preview of a long reply: the note says there is more.
    box.emit("agents", { agents: [worker({ id: "5e6f7a8b-0000", state: "idle", turn: 2, lastText: "g".repeat(160) })] });
    await until(() => notes.length === 2);
    assert.match(notes[1][1], /Its last reply \(shortened here; inspect gives all of it\): g+ \(ade inspect/);
  } finally {
    await k.done();
  }
});

test("a remote worker whose result the bot has is told to rest; snoozed there, it is not news", async () => {
  const { box, k, notes } = setup();
  box.methods["agents.rest"] = () => ({ rested: true });
  try {
    await until(() => state(k, "buildbox") === "online");
    await k.hub.request("cli.dispatch", { machine: "buildbox", repo: "~/app", task: "fix it" }, "cli");
    box.emit("agents", { agents: [worker({ id: "5e6f7a8b-0000", state: "working", turn: 1 })] });
    await tick(20);
    assert.equal(box.last("agents.rest"), undefined, "working: not yet");
    box.emit("agents", { agents: [worker({ id: "5e6f7a8b-0000", state: "idle", turn: 1 })] });
    await until(() => notes.length === 1);
    // Once the note went through, the machine hears it may rest (its own id, the turn), once.
    await until(() => !!box.last("agents.rest"));
    assert.deepEqual(box.last("agents.rest"), { id: "5e6f7a8b-0000", turn: 1 });
    box.emit("agents", { agents: [worker({ id: "5e6f7a8b-0000", state: "idle", turn: 1 })] });
    await tick(30);
    assert.equal(box.calls.filter((c) => c.m === "agents.rest").length, 1);
    // Snoozed there: no "ended" note.
    box.emit("agents", { agents: [worker({ id: "5e6f7a8b-0000", state: "ended", asleep: true, turn: 1 })] });
    await tick(50);
    assert.equal(notes.length, 1, JSON.stringify(notes));
  } finally {
    await k.done();
  }
});

test("ade: --machine dispatches there with the path as that machine's; machines and projects --machine", async () => {
  const { toRequest } = await import("../../src/cli.ts");
  const d = toRequest(["dispatch", "--machine", "buildbox", "--repo", "~/app", "fix", "it"], { HOME: "/Users/me", HC_TERMINAL_ID: "t7" });
  assert.deepEqual([d.p.machine, d.p.repo, d.p.task], ["buildbox", "~/app", "fix it"]);
  assert.equal(toRequest(["dispatch", "--machine", "buildbox", "--repo", "/srv/app", "x"], {}).p.repo, "/srv/app");
  assert.throws(() => toRequest(["dispatch", "--machine", "buildbox", "--repo", "app", "x"], {}), /absolute or start with ~\//);
  // Without it (or with "local"), as before: relative to where `ade` runs.
  assert.equal(toRequest(["dispatch", "--repo", "~/r", "t"], { HOME: "/Users/me" }).p.machine, undefined);
  assert.equal(toRequest(["dispatch", "--machine", "local", "--repo", "~/r", "t"], { HOME: "/Users/me" }).p.repo, "/Users/me/r");
  assert.deepEqual(toRequest(["machines"]), { m: "machines.list", p: {} });
  assert.deepEqual(toRequest(["projects", "--machine", "buildbox"]), { m: "projects.list", p: { machine: "buildbox" } });
  assert.deepEqual(toRequest(["inspect", "buildbox:1a2b3c4d"]), { m: "agents.inspect", p: { id: "buildbox:1a2b3c4d", items: 20 } });
});

test("workerEvent: the rules both the local and the remote path follow; remote ids shorten after the machine", async () => {
  const { shortId, workerEvent } = await import("../../src/bot.ts");
  assert.equal(workerEvent(undefined, "working", 1), "record");
  assert.equal(workerEvent({ state: "working", turn: 1 }, "working", 1), undefined);
  assert.equal(workerEvent({ state: "working", turn: 1 }, "idle", 1), "finished");
  assert.equal(workerEvent({ state: "idle", turn: 1 }, "idle", 2), "finished");
  assert.equal(workerEvent({ state: "idle", turn: 1 }, "blocked", 1), "blocked");
  assert.equal(workerEvent({ state: "idle", turn: 1 }, "error", 1), "failed");
  assert.equal(workerEvent({ state: "idle", turn: 1 }, "ended", 1), "record", "told of already: its CLI stopping is no news");
  assert.equal(workerEvent({ state: "working", turn: 1 }, "ended", 1), "ended");
  assert.equal(workerEvent({ state: "idle", turn: 1 }, "working", 2), "record");
  assert.equal(shortId("0123456789abcdef"), "01234567");
  assert.equal(shortId("buildbox:0123456789abcdef"), "buildbox:01234567");
});

test("overview says which remote agents are Shepherd's: dispatched by it until taken over, or handed over", async () => {
  const { mgr, k } = setup();
  try {
    await until(() => state(k, "buildbox") === "online");
    const id = "buildbox:1a2b3c4d-9999";
    const yours = async () => ((await k.hub.request("bot.overview", {}, "cli")) as any[]).find((x) => x.id === id).yours;
    const st = (mgr as any).state.state;
    st.managed = { [id]: { since: 1 } };
    assert.equal(await yours(), true);
    st.managed = {};
    assert.equal(await yours(), false);
  } finally {
    await k.done();
  }
});
