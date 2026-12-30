// A project's leader on the machine its project is on (leaders.ts).
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

const home = mkdtempSync(join(tmpdir(), "ade-leaders-"));
process.env.ADE_HOME = join(home, "ade");
process.env.ADE_BOT_DIR = join(home, "ade", "bot");
process.env.CLAUDE_CONFIG_DIR = join(home, "claude");
const made: any[] = [];
after(() => {
  for (const m of made) for (const s of m.sessions.values()) s.tail?.stop();
  rmSync(home, { recursive: true, force: true });
});
const { AgentManager } = await import("../src/agents.ts");
const { leaderAnswer, leaderCalls } = await import("../src/leaders.ts");
const { toRequest } = await import("../src/cli.ts");
const { swarmLine } = await import("../src/remote/daemon.ts");
const { instructions, machineInstructions } = await import("../src/bot.ts");
const K = await import("../src/looks.ts");

/** A machine's core with the leader of `app`, and `ade` as typed in a terminal there. */
async function machine() {
  const mgr: any = new AgentManager();
  made.push(mgr);
  mgr.leads = true;
  const call = leaderCalls(mgr, "0.0.0");
  mgr.hubCall = call;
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
  const dir = join(home, `m${Math.random().toString(36).slice(2)}`, "app");
  mkdirSync(join(dir, ".git"), { recursive: true });
  mgr.state.state.projects = [{ path: dir, lastUsedMs: 1 }];
  mgr.state.state.surveys = { app: { at: 1, tries: 1, done: 2 } };
  const s = mgr.sessions.get((await mgr.createThread({ project: "app" })).id);
  const ade = async (from: string, ...argv: string[]) => {
    let out: any;
    const { m, p } = toRequest(argv, { HC_TERMINAL_ID: from });
    await swarmLine(mgr, JSON.stringify({ id: 1, m, p, from }), (x) => (out = x), (m, p) => leaderAnswer(mgr, call, m, p));
    if (out.e) throw Object.assign(new Error(out.e.message), out.e);
    return out.r;
  };
  return { mgr, typed, dir, s, ade };
}

test("a leader on its project's machine starts a worker there, with what was agreed, and hears of it", async () => {
  const { mgr, typed, dir, s, ade } = await machine();
  writeFileSync(join(process.env.ADE_BOT_DIR!, "PROJECTS.md"), "# Projects\n\n## app\n\n### Agreed\n\n- Views stay whole. 2026-11-03\n");
  const r = await ade(s.term.address, "dispatch", "--repo", dir, "--title", "Fix it", "Fix the login");
  const w = mgr.sessions.get(r.id);
  assert.deepEqual([w.term.cwd, w.term.labels["ade-dispatcher"], w.term.labels["ade-project"]], [dir, s.id, "app"]);
  assert.match(w.pendingPrompt ?? typed.at(-1)!.text, /^Fix the login[\s\S]*Views stay whole/);
  w.pendingPrompt = undefined;
  s.pendingPrompt = undefined;
  s.term.status = { state: "idle" };
  w.term.status = { state: "working" };
  mgr.followWorkers();
  w.upsert({ id: "u", kind: "user", text: "Fix the login" });
  w.upsert({ id: "a", kind: "assistant", text: "Fixed." });
  w.lastText = "Fixed.";
  w.term.turn = 1;
  w.term.status = { state: "done" };
  for (let i = 0; i < 200 && !typed.some((t) => t.to === s.term.address && /finished its turn/.test(t.text)); i++) {
    mgr.followWorkers();
    await new Promise((f) => setTimeout(f, 20));
  }
  const notes = typed.filter((t) => t.to === s.term.address && t.text.startsWith("[ADE] Worker"));
  assert.equal(notes.length, 1);
  assert.match(notes[0]!.text, /Fix it[\s\S]*finished its turn/);
});

test("a worker a paired Mac's Shepherd started is that Mac's: the leader here isn't told", async () => {
  const { mgr, typed, dir, s } = await machine();
  s.pendingPrompt = undefined;
  s.term.status = { state: "idle" };
  const w = mgr.sessions.get((await mgr.create({ provider: "claude", cwd: dir, prompt: "x", title: "The Mac's", dispatcher: "hub:d_1" })).id);
  w.pendingPrompt = undefined;
  w.term.status = { state: "working" };
  mgr.followWorkers();
  w.term.turn = 1;
  w.term.status = { state: "done" };
  for (let i = 0; i < 20; i++) {
    mgr.followWorkers();
    await new Promise((f) => setTimeout(f, 10));
  }
  assert.deepEqual(typed.filter((t) => t.to === s.term.address), []);
});

test("only a leader's own terminal, only this machine, and nothing that is the Mac's", async () => {
  const { mgr, dir, s, ade } = await machine();
  const w = mgr.sessions.get((await ade(s.term.address, "dispatch", "--repo", dir, "Look")).id);
  await assert.rejects(ade(w.term.address, "dispatch", "--repo", dir, "More"), /is for a project's leader/);
  await assert.rejects(ade("nowhere", "overview"), /is for a project's leader/);
  await assert.rejects(ade(s.term.address, "dispatch", "--machine", "other", "--repo", dir, "x"), /this machine only/);
  await assert.rejects(ade(s.term.address, "remember", "The user likes tea"), /unknown method/);
  await assert.rejects(mgr.createThread({ title: "Talk" }), /Only a project's leader/);
  assert.deepEqual((await ade(s.term.address, "threads")).map((t: any) => [t.kind, t.project]), [["project", "app"]]);
});

test("it has its project looked into there, and explored", async () => {
  const { mgr, typed, dir, s, ade } = await machine();
  s.pendingPrompt = undefined;
  s.term.status = { state: "idle" };
  const r = await ade(s.term.address, "look", "Where is the port?");
  const w = mgr.sessions.get(r.look);
  assert.deepEqual([w.term.cwd, w.term.labels["ade-look"]], [dir, "look"]);
  w.pendingPrompt = undefined;
  w.upsert({ id: "u", kind: "user", text: K.lookTask("Where is the port?"), ts: new Date().toISOString() });
  w.upsert({ id: "a", kind: "assistant", text: "In config.ts.", ts: new Date().toISOString() });
  w.term.turn = 1;
  w.term.status = { state: "idle" };
  for (let i = 0; i < 20 && !mgr.state.state.looks[r.look].done; i++) {
    await mgr.followLooks(Date.now() + 5_000);
    await new Promise((f) => setTimeout(f, 20));
  }
  assert.equal(K.lookIn(typed.at(-1)!.text)?.answer, "In config.ts.");
  const x = await mgr.send(s.id, "/explore");
  assert.equal(mgr.sessions.get(x.explores).term.labels["ade-look"], "survey");
});

test("its instructions name nothing that is only on the Mac, and what the user told Shepherd stays there", async () => {
  await machine();
  const text = machineInstructions("ade");
  assert.doesNotMatch(text, /ade (?:routine|remember|forget|today|machines|thread route)|--no-project|--machine|MEMORY\.md|shepherd-feed/);
  assert.match(text, /## Where you are[\s\S]*## Leading a project[\s\S]*## Telling the user/);
  assert.match(instructions("ade"), /MEMORY\.md/);
  assert.equal(readFileSync(join(process.env.ADE_BOT_DIR!, "CLAUDE.md"), "utf8").includes("## Where you are"), true);
  assert.equal(existsSync(join(process.env.ADE_BOT_DIR!, "MEMORY.md")), false);
});
