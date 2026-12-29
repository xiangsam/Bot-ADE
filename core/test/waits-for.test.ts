// What an agent waits for once its turn is over (AgentView.waitsFor), for every provider, and what ends the
// wait when a command's end was never recorded.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = mkdtempSync(join(process.env.ADE_TEST_TMP ?? tmpdir(), "ade-waits-"));
process.env.ADE_HOME = home;
after(() => rmSync(home, { recursive: true, force: true }));
process.on("exit", () => rmSync(home, { recursive: true, force: true }));
const { AgentManager, Session, standsFor } = await import("../src/agents.ts");
const { ClaudeProjector } = await import("../src/claude.ts");
const { elapsedMs, parsePs, processes, under } = await import("../src/running.ts");

const MIN = 60_000;
const ago = (min: number) => new Date(Date.now() - min * MIN).toISOString();

function rig(provider: string, status = "done") {
  const mgr: any = new AgentManager();
  mgr.connected = true;
  mgr.state.save = () => {};
  const s: any = new Session("w", provider as any, { id: "w", address: "t1", cwd: "/tmp/p", state: "live", turn: 1, labels: {}, created_ms: Date.now() - 600 * MIN, status: { state: status } } as any);
  if (provider === "claude") s.projector = new ClaudeProjector();
  // Codex reports no status: its transcript says that its turn is over.
  if (provider === "codex") s.projector = { turnState: "done", full: new Map() };
  mgr.sessions.set("w", s);
  s.upsert({ id: "u", kind: "user", text: "go" });
  const row = (id: string, x: object) => {
    s.upsert({ id, kind: "tool", name: "Bash", title: "Run it", status: "running", ts: ago(25), ...x });
    if (provider === "claude") s.projector.background.add(id);
  };
  const shell = (detail: string, min = 25, x: object = {}) => row("sh", { bg: "shell", title: "Run it", detail, ts: ago(min), ...x });
  const waits = () => mgr.view(s).waitsFor;
  /** hc's answers, and the processes `ps` shows (pid 100 is the CLI's). */
  const look = async (procs: { pid: number; ppid: number; min: number }[] | null, terminals: Record<string, any> = {}) => {
    mgr.hc = { call: async (_m: string, p: any) => (p.terminal === "t1" ? { pid: 100, state: "live" } : (terminals[p.terminal] ?? Promise.reject(Object.assign(new Error("gone"), { kind: "not_found" })))) };
    mgr.runningProcesses = async () => procs?.map((p) => ({ pid: p.pid, ppid: p.ppid, startMs: Date.now() - p.min * MIN })) ?? null;
    mgr.behindLookMs = 0;
    await mgr.lookBehind(Date.now());
  };
  return { mgr, s, row, shell, waits, look };
}

for (const provider of ["claude", "codex", "pi", "agy"])
  test(`${provider}: a shell that runs on past ten minutes, then a sub-agent`, () => {
    const r = rig(provider);
    assert.equal(r.waits(), undefined);
    r.shell("npm run bench");
    const w = r.waits();
    assert.deepEqual([w.kind, w.title, w.n], ["shell", "Run it", 1]);
    assert.ok(Math.abs(w.sinceMs - (Date.now() - 25 * MIN)) < 5000);
    // Shepherd's own news isn't held back that long.
    assert.equal(r.mgr.waitsOnHelpers(r.s), false);
    r.row("a1", { name: "Agent", title: "Agent · Read the diff", ts: ago(3) });
    r.row("a2", { name: "Agent", title: "Agent · Run the tests", ts: ago(2) });
    assert.deepEqual([r.waits().kind, r.waits().title, r.waits().n], ["agent", "Read the diff", 2]);
    // At work, or asking, it isn't waiting.
    r.s.prompt = { question: "Run?", options: [] };
    assert.equal(r.waits(), undefined);
  });

test("a server isn't waited for; nor is what ended, or what an earlier CLI left", () => {
  for (const c of ["npm run dev", "python3 -m http.server 8000", "tail -f app.log"]) {
    const r = rig("claude");
    r.shell(c);
    assert.equal(r.waits(), undefined, c);
  }
  const r = rig("codex");
  r.shell("npm run bench", 25, { status: "done" });
  assert.equal(r.waits(), undefined);
  r.shell("npm run bench", 700);
  assert.equal(r.waits(), undefined, "from before this CLI started");
  r.shell("npm run bench");
  assert.ok(r.waits());
  r.s.term.state = "finished";
  assert.equal(r.waits(), undefined, "the CLI ended");
});

test("Claude Code's workflow is waited for; a call left running in the foreground isn't", () => {
  const r = rig("claude");
  r.s.upsert({ id: "f", kind: "tool", name: "Agent", title: "Agent · Cut off", status: "running", ts: ago(5) });
  assert.equal(r.waits(), undefined);
  r.row("wf", { name: "Workflow", title: "Review changes", ts: ago(5) });
  assert.deepEqual([r.waits().kind, r.waits().title], ["agent", "Review changes"]);
});

test("a shell whose end was never recorded: no process of it left, no wait", async () => {
  const r = rig("codex");
  r.shell("npm run bench");
  // Its own process, and an MCP server as old as the CLI.
  await r.look([{ pid: 100, ppid: 1, min: 600 }, { pid: 101, ppid: 100, min: 599 }, { pid: 102, ppid: 100, min: 25 }, { pid: 103, ppid: 102, min: 25 }]);
  assert.ok(r.waits());
  await r.look([{ pid: 100, ppid: 1, min: 600 }, { pid: 101, ppid: 100, min: 599 }]);
  r.s.waited = undefined;
  assert.equal(r.waits(), undefined);
  assert.equal(r.s.items.get("sh").status, "running", "its row isn't made to say that it stopped");
  // Just begun: taken at its word.
  const y = rig("codex");
  y.shell("npm run bench", 0.2);
  await y.look([{ pid: 100, ppid: 1, min: 600 }]);
  assert.ok(y.waits());
  // The processes can't be read: six hours at most.
  const b = rig("codex");
  b.shell("npm run bench", 5 * 60);
  await b.look(null);
  assert.ok(b.waits());
  b.shell("npm run bench", 7 * 60);
  assert.equal(b.waits(), undefined);
});

test("Pi's run in terminals of their own: one that is gone is waited for no more", async () => {
  const r = rig("pi");
  r.shell("npm run bench", 25, { term: "t7" });
  await r.look(null, { t7: { state: "live" } });
  assert.ok(r.waits());
  await r.look(null, { t7: { state: "finished" } });
  r.s.waited = undefined;
  assert.equal(r.waits(), undefined);
});

test("between the end of what it waited for and its next turn it still isn't finished", () => {
  const r = rig("claude");
  r.shell("npm run bench");
  r.mgr.followBackgroundWaits();
  r.shell("npm run bench", 25, { status: "done" });
  assert.ok(r.waits(), "it goes on in a moment");
  r.s.waited.at -= 7000;
  assert.equal(r.waits(), undefined);
  // A turn since then: what came before it says nothing any more.
  r.shell("npm run bench");
  r.mgr.followBackgroundWaits();
  r.shell("npm run bench", 25, { status: "done" });
  r.s.term.status = { state: "working" };
  r.mgr.followBackgroundWaits();
  r.s.term.status = { state: "done" };
  assert.equal(r.waits(), undefined);
});

test("the bot reads it as waiting, and on what; whether the CLI goes on by itself is said", () => {
  const w = { kind: "shell" as const, title: "npm run bench", n: 1 };
  const claude = standsFor({ state: "done", provider: "claude", waitsFor: w } as any);
  assert.deepEqual([claude.state, claude.waitsOn], ["waiting", "a shell: npm run bench"]);
  assert.match(claude.note!, /goes on by itself/);
  assert.match(standsFor({ state: "idle", provider: "codex", waitsFor: { ...w, kind: "agent", n: 2 } } as any).note!, /doesn't go on by itself/);
  assert.deepEqual(standsFor({ state: "done", provider: "codex" } as any), { state: "done" });
});

test("ps, as both systems print it, and the real one", async () => {
  assert.deepEqual(["00:05", "02:03", "01:00:00", "2-03:00:01"].map(elapsedMs), [5000, 123_000, 3_600_000, 183_601_000]);
  assert.deepEqual(parsePs("  100     1 01:00\n 7 100 00:10\nx y z\n", 100_000), [{ pid: 100, ppid: 1, startMs: 40_000 }, { pid: 7, ppid: 100, startMs: 90_000 }]);
  const p = (pid: number, ppid: number) => ({ pid, ppid, startMs: 0 });
  assert.deepEqual(under([p(1, 0), p(2, 1), p(3, 2), p(4, 1), p(9, 8)], 2)!.map((x) => x.pid), [3]);
  assert.equal(under([p(1, 0)], 5), undefined);
  const kid = spawn("sleep", ["20"]);
  try {
    const mine = under((await processes())!, process.pid)!;
    assert.ok(mine.some((x) => x.pid === kid.pid && Math.abs(x.startMs - Date.now()) < 5000));
  } finally {
    kid.kill();
  }
});
