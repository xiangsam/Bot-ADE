// One leader for each project on a machine, shared by every Mac that is connected to it: two hubs, one real daemon
// with a real manager behind it, and only the terminals made up.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import { testRoot } from "./tmp.ts";

const scratch = mkdtempSync(join(testRoot(), "leaders-"));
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
const { FakeMachine, makeHub, record, state, tick, until } = await import("./hubkit.ts");

/** The real daemon in a fake machine's place. */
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

async function setup() {
  const mgr: any = new AgentManager();
  made.push(mgr);
  mgr.leads = true;
  mgr.hubCall = leaderCalls(mgr, "0.0.0");
  let n = 0;
  const typed: { to: string; text: string }[] = [];
  mgr.hc = {
    async call(m: string, p: any) {
      if (m === "terminal.run") return { address: `t${++n}`, state: "live", labels: p.labels, cwd: p.cwd, created_ms: Date.now() - 86_400_000, status: { state: "idle" } };
      if (m === "terminal.send") return typed.push({ to: p.terminal, text: p.text }), { started: true };
      return {};
    },
  };
  mgr.connected = true;
  const dir = join(scratch, `m${Math.random().toString(36).slice(2)}`, "app");
  mkdirSync(join(dir, ".git"), { recursive: true });
  mgr.state.state.projects = [{ path: dir, lastUsedMs: 1 }];
  mgr.state.state.surveys = { app: { at: 1, tries: 1, done: 2 } };
  const daemon = new Daemon({ mgr, log: () => {} });
  daemon.leaders = leaderHandlers(mgr);
  const mac = (device: string, prefs: any = {}) =>
    makeHub({
      recs: [record("buildbox", { name: "Build Box" })],
      machines: { buildbox: new Real(daemon, device) },
      local: {
        "agents.list": () => [],
        "prefs.get": () => prefs,
        "dream.get": () => ({ enabled: true, next: new Date(2027, 0, 5, 3, 30).getTime() }),
        "projects.rules": () => ({ web: { text: "Here." } }),
        "projects.notes": () => ({ project: "web", text: "local notes" }),
        "inbox.decisions": () => ({ "t:1": 5 }),
        "threads.create": () => ({ id: "local-thread" }),
      },
    });
  const a = mac("d_aaaaaaaa", { workerProfiles: [{ id: "quick", name: "Quick", provider: "claude", model: "haiku", machines: { buildbox: { model: "sonnet" } } }] });
  const b = mac("d_bbbbbbbb", { workerProfiles: [{ id: "quick", name: "Quick", provider: "claude", model: "haiku", machines: { buildbox: { model: "sonnet" } } }] });
  await until(() => state(a, "buildbox") === "online" && state(b, "buildbox") === "online");
  return { mgr, typed, dir, a, b, daemon, done: async () => (await a.done(), await b.done(), daemon.stop?.()) };
}

test("a leader made from one Mac is the same one on the other, and asked for again it is still that one", async () => {
  const { mgr, dir, a, b, done } = await setup();
  const t: any = await a.hub.request("threads.create", { machine: "buildbox", project: "app" }, "app");
  assert.deepEqual([t.role, t.thread, t.machine], ["bot", { kind: "project", project: "app" }, "buildbox"]);
  await until(() => b.events.some((e: any) => e.ev === "agents" && e.d.agents.some((x: any) => x.id === t.id && x.role === "bot")));
  const again: any = await b.hub.request("threads.create", { machine: "buildbox", project: "app" }, "app");
  assert.equal(again.id, t.id);
  assert.equal(mgr.threads().length, 1);
  // Its worker names it, on both.
  const w = await mgr.hubCall("cli.dispatch", { repo: dir, task: "Fix it", caller: mgr.sessions.get(t.id.split(":")[1]).term.address });
  const seen = (k: any) => k.events.flatMap((e: any) => (e.ev === "agents" ? e.d.agents : [])).findLast((x: any) => x.id === `buildbox:${w.id}`);
  await until(() => !!seen(a) && !!seen(b));
  for (const k of [a, b]) assert.deepEqual([seen(k).by, seen(k).workProject, seen(k).managed], [t.id, "app", true]);
  // Taken over on one Mac, it is the user's on the other.
  await b.hub.request("agents.release", { id: `buildbox:${w.id}` }, "app");
  mgr.markDirty(w.id);
  await until(() => !seen(a).managed);
  assert.equal(seen(a).dispatched, undefined);
  assert.equal(mgr.isReleased(w.id), true);
  // No other kind of thread is made there.
  await assert.rejects(a.hub.request("threads.create", { machine: "buildbox", title: "Talk" }, "app") as Promise<unknown>, /Only a project's leader/);
  await done();
});

test("instructions, notes and decisions of a leader's project are its machine's, beside this Mac's own", async () => {
  const { mgr, a, b, done } = await setup();
  await a.hub.request("threads.create", { machine: "buildbox", project: "app" }, "app");
  const r: any = await a.hub.request("projects.setRules", { project: "buildbox:app", text: "Branch from dev." }, "app");
  assert.deepEqual(Object.keys(r).sort(), ["buildbox:app", "web"]);
  assert.equal(mgr.projectRules().app.text, "Branch from dev.");
  await until(() => b.of("projectRules").some((d: any) => d.rules["buildbox:app"]?.text === "Branch from dev." && d.rules.web));
  writeFileSync(join(process.env.ADE_BOT_DIR!, "PROJECTS.md"), "# Projects\n\n## app\n\n### Agreed\n\n- Views stay whole.\n");
  assert.match(((await b.hub.request("projects.notes", { project: "buildbox:app" }, "app")) as any).text, /Views stay whole/);
  assert.equal(((await b.hub.request("projects.notes", { project: "web" }, "app")) as any).text, "local notes");
  const id = mgr.threads()[0].id;
  const d: any = await a.hub.request("inbox.markDecision", { key: `buildbox:${id}:it1`, read: true }, "app");
  assert.ok(d[`buildbox:${id}:it1`] > 0 && d["t:1"] === 5);
  await until(() => b.of("inbox.decisions").some((x: any) => x.read[`buildbox:${id}:it1`] > 0 && x.read["t:1"] === 5));
  await done();
});

test("the user's worker profiles, as they are for that machine, and the moment of the nightly tidy go there", async () => {
  const { mgr, done } = await setup();
  await until(() => !!mgr.state.state.prefs.workerProfiles);
  assert.equal(mgr.workerProfiles().find((p: any) => p.id === "quick").model, "sonnet");
  assert.equal(mgr.dream().time, "03:30");
  await done();
});

test("a machine that isn't a leader's says so; nothing there can pass for the main chat", async () => {
  const old = new FakeMachine({ "agents.list": () => [{ id: "x1", title: "Shepherd", terminal: "t", provider: "claude", role: "bot", thread: { kind: "general" }, state: "idle" }] });
  const k = makeHub({ recs: [record("buildbox", { name: "Build Box" })], machines: { buildbox: old } });
  await until(() => state(k, "buildbox") === "online" && !!k.of("agents").length);
  await tick(20);
  const x = k.of("agents").at(-1).agents.find((y: any) => y.id === "buildbox:x1");
  assert.deepEqual([x.role, x.thread], [undefined, undefined]);
  await assert.rejects(k.hub.request("threads.create", { machine: "buildbox", project: "app" }, "app") as Promise<unknown>, /too old for a project's leader/);
  assert.equal(old.names().some((m) => m.startsWith("leader.")), false);
  await k.done();
});
