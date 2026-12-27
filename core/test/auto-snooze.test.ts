// Auto-snooze: an agent left idle long enough has its CLI stopped (a green leaf in the sidebar),
// and the next message resumes it, then gives it the message once the CLI is ready.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.ADE_HOME = mkdtempSync(join(process.env.ADE_TEST_TMP ?? tmpdir(), "ade-auto-snooze-"));
const { AgentManager, Session, SNOOZE_IDLE_DEFAULT } = await import("../src/agents.ts");

const HOUR = 3_600_000;
const now = Date.now();

/** A manager with a fake herdr-core, and agents idle for five hours unless told otherwise. */
function rig() {
  const mgr: any = new AgentManager();
  const calls: [string, any][] = [];
  let n = 0;
  mgr.hc = {
    async call(m: string, p: any) {
      calls.push([m, p]);
      if (m === "terminal.kill") {
        const s = [...mgr.sessions.values()].find((x: any) => x.term.address === p.terminal);
        if (s) s.term = { ...s.term, state: "exited", exit_code: 143 };
      }
      if (m === "terminal.run") return { id: `r${++n}`, address: `r${n}`, state: "live", labels: p.labels, cwd: p.cwd };
      return {};
    },
  };
  mgr.connected = true;
  mgr.canResume = () => true;
  mgr.startTail = () => {};
  const add = (id: string, o: { provider?: string; idleMs?: number; state?: string; labels?: Record<string, string>; sid?: string | null; live?: boolean } = {}) => {
    const at = now - (o.idleMs ?? 5 * HOUR);
    const labels = { "ade-session": o.sid === null ? "" : (o.sid ?? `sid-${id}`), ...(o.labels ?? {}) };
    const s: any = new Session(id, (o.provider ?? "claude") as any, { id, address: `t-${id}`, cwd: "/tmp/p", state: o.live === false ? "exited" : "live", labels, created_ms: at, status_ms: at, status: { state: o.state ?? "idle" } } as any);
    mgr.sessions.set(id, s);
    return s;
  };
  const killed = () => calls.filter(([m]) => m === "terminal.kill").map(([, p]) => p.terminal);
  return { mgr, calls, add, killed };
}

test("an agent idle past the limit is snoozed: its CLI stopped, marked asleep, and its view says so", async () => {
  const r = rig();
  r.add("a");
  r.add("done", { state: "done" });
  assert.equal(r.mgr.snoozeIdleMinutes(), SNOOZE_IDLE_DEFAULT);
  assert.deepEqual(await r.mgr.tickSnooze(now), ["a", "done"]);
  assert.deepEqual(r.killed(), ["t-a", "t-done"]);
  assert.deepEqual(r.mgr.state.state.asleep, ["a", "done"]);
  const v = r.mgr.view(r.mgr.sessions.get("a"));
  assert.equal(v.state, "ended");
  assert.equal(v.asleep, true);
  // Already asleep: not killed again.
  assert.deepEqual(await r.mgr.tickSnooze(now), []);
});

test("auto-snooze skips each agent that isn't resting out of sight with nothing waiting", async () => {
  const r = rig();
  r.add("working", { state: "working" });
  r.add("blocked", { state: "blocked" }).prompt = { question: "Allow?", options: [] };
  r.add("queued");
  r.mgr.state.state.queue = { queued: [{ key: "k", text: "next", images: [], ms: now }] };
  r.add("continue");
  r.mgr.state.state.resumeAt = { continue: { at: now + HOUR, text: "continue" } };
  r.add("open");
  r.mgr.openChats.set("open", 1);
  r.add("attached");
  r.mgr.streams.set("st1", { stream: "st1", agentId: "attached", channel: 1, decoder: new TextDecoder() });
  r.add("bot", { labels: { "ade-role": "bot" } });
  r.add("shell", { provider: "shell" });
  r.add("recent", { idleMs: HOUR });
  r.add("fresh", { sid: null });
  r.add("ended", { live: false });
  r.add("waiting").pendingPrompt = "first message";
  // A background shell (or sub-agent) still running would end with the CLI.
  r.add("background").upsert({ id: "sh", kind: "tool", name: "Bash", title: "Run the dev server", status: "running", bg: "shell" });
  assert.deepEqual(await r.mgr.tickSnooze(now), []);
  assert.deepEqual(r.killed(), []);
  // A session the CLI has no transcript for can't be resumed with its chat: kept running.
  r.add("gone");
  r.mgr.canResume = (_p: string, _c: string, sid: string) => sid !== "sid-gone";
  assert.deepEqual(await r.mgr.tickSnooze(now), []);
});

test("the limit is the user's: shorter, longer, or off", async () => {
  const r = rig();
  r.add("a", { idleMs: 2 * HOUR });
  r.mgr.state.state.prefs.snoozeIdleMinutes = 0;
  assert.equal(r.mgr.snoozeIdleMinutes(), 0);
  assert.deepEqual(await r.mgr.tickSnooze(now), [], "off");
  r.mgr.state.state.prefs.snoozeIdleMinutes = 24 * 60;
  assert.deepEqual(await r.mgr.tickSnooze(now), [], "a day");
  r.mgr.state.state.prefs.snoozeIdleMinutes = 60;
  assert.deepEqual(await r.mgr.tickSnooze(now), ["a"], "an hour");
});

test("Shepherd's worker rests after ten minutes once the bot heard its result; not before, nor the user's own", async () => {
  const r = rig();
  const MIN = 60_000;
  const w = (id: string, idle: number) => r.add(id, { state: "done", idleMs: idle * MIN, labels: { "ade-dispatcher": "bot1" } });
  w("heard", 11);
  w("unheard", 11);
  w("soon", 5);
  w("taken", 11);
  r.add("mine", { state: "done", idleMs: 11 * MIN });
  r.add("handed", { state: "done", idleMs: 11 * MIN });
  r.mgr.state.state.managed = { handed: { since: now } };
  r.mgr.state.state.released = ["taken"];
  const heard = { state: "done", turn: 0 };
  r.mgr.state.state.botSeen = { heard, soon: heard, taken: heard, mine: heard, handed: heard, unheard: { state: "working", turn: 0 } };
  assert.deepEqual(await r.mgr.tickSnooze(now), ["heard", "handed"]);
  // Auto-snooze off: off for Shepherd's too.
  const off = rig();
  off.add("heard", { state: "done", idleMs: 11 * MIN, labels: { "ade-dispatcher": "bot1" } });
  off.mgr.state.state.botSeen = { heard };
  off.mgr.state.state.prefs.snoozeIdleMinutes = 0;
  assert.deepEqual(await off.mgr.tickSnooze(now), []);
});

test("on another machine, the Mac's agents.rest lets a worker rest after ten minutes, for that turn only", async () => {
  const r = rig();
  const MIN = 60_000;
  const a = r.add("w", { state: "done", idleMs: 11 * MIN });
  a.term.turn = 2;
  r.add("other", { state: "done", idleMs: 11 * MIN });
  assert.deepEqual(await r.mgr.tickSnooze(now), [], "not told");
  r.mgr.markRested("w", 2);
  r.mgr.markRested("other", 1);
  r.mgr.sessions.get("other").term.turn = 2; // a newer turn than the one heard
  assert.deepEqual(await r.mgr.tickSnooze(now), ["w"]);
  assert.throws(() => r.mgr.markRested("gone", 1));
});

test("a message to a snoozed agent resumes its CLI, then goes once the CLI is ready", async () => {
  const r = rig();
  const s = r.add("a");
  await r.mgr.tickSnooze(now);
  const flushed: string[] = [];
  r.mgr.flushPending = async (x: any) => void flushed.push(x.pendingPrompt);
  const res = await r.mgr.send("a", "hello again", ["/tmp/p/shot.png"]);
  assert.deepEqual(res, { started: true, woke: true });
  const run = r.calls.find(([m]) => m === "terminal.run")![1];
  assert.ok(run.argv.includes("sid-a"), `resumed its session: ${run.argv.join(" ")}`);
  assert.equal(s.term.state, "live");
  // Not typed yet: waits for the CLI, as a new agent's first message does.
  assert.ok(!r.calls.some(([m]) => m === "terminal.send"));
  assert.equal(s.pendingPrompt, "hello again\n/tmp/p/shot.png");
  assert.equal(r.mgr.state.state.asleep, undefined, "awake");
  assert.equal(r.mgr.view(s).asleep, undefined);
  assert.equal(r.mgr.view(s).firstWaiting, true);
  // A second message while it wakes waits in the queue behind the first.
  assert.deepEqual(await r.mgr.send("a", "and this"), { started: false, queued: true });
  assert.equal(r.mgr.state.state.queue.a[0].text, "and this");
  // Its first idle sends it.
  r.mgr.onEvent({ method: "event", params: { type: "status", terminal: s.term.address, data: { status: { state: "idle" } } } });
  assert.deepEqual(flushed, ["hello again\n/tmp/p/shot.png"]);
});

test("Codex keeps a waking message's images as pastes", async () => {
  const r = rig();
  const s = r.add("c", { provider: "codex" });
  await r.mgr.tickSnooze(now);
  await r.mgr.send("c", "look", ["/tmp/p/a.png"]);
  assert.deepEqual(s.pendingImages, { text: "look", images: ["/tmp/p/a.png"] });
});

test("an agent the user stopped isn't asleep, but a message still resumes it; a shell's doesn't", async () => {
  const r = rig();
  const s = r.add("a");
  await r.mgr.tickSnooze(now);
  await r.mgr.resume("a");
  await r.mgr.stop("a");
  assert.equal(r.mgr.view(s).asleep, undefined);
  r.mgr.flushPending = async () => {};
  assert.deepEqual(await r.mgr.send("a", "back to it"), { started: true, woke: true });
  const sh = r.add("sh", { provider: "shell", live: false });
  await assert.rejects(r.mgr.send("sh", "ls"), /ended/);
  assert.equal(sh.term.state, "exited");
});

test("a message to a stopped agent with nothing to resume says so, as before", async () => {
  const r = rig();
  r.add("a", { live: false });
  r.mgr.canResume = () => false;
  await assert.rejects(r.mgr.send("a", "hi"), /Resume it first/);
});

test("archiving drops the asleep mark", async () => {
  const r = rig();
  r.add("a");
  await r.mgr.tickSnooze(now);
  r.mgr.closeSubagents = () => {};
  await r.mgr.archive("a");
  assert.equal(r.mgr.state.state.asleep, undefined);
});

test("a continue that comes due for a snoozed agent wakes it with the message", async () => {
  const r = rig();
  const s = r.add("a");
  await r.mgr.tickSnooze(now);
  r.mgr.state.state.resumeAt = { a: { at: now - 1000, text: "continue" } };
  await r.mgr.tickResumes(now);
  assert.equal(s.term.state, "live");
  assert.equal(s.pendingPrompt, "continue");
  assert.equal(r.mgr.state.state.resumeAt, undefined);
});

test("a woken agent's background shells end with its CLI again", async () => {
  const r = rig();
  const s = r.add("a");
  await r.mgr.tickSnooze(now);
  s.shellsSettled = true;
  await r.mgr.resume("a");
  assert.equal(s.shellsSettled, false);
});

test("the first message is typed before one sent while it still goes in", async () => {
  const r = rig();
  const s = r.add("a");
  const typed: string[] = [];
  const call = r.mgr.hc.call;
  r.mgr.hc.call = async (m: string, p: any) => {
    if (m === "terminal.send") {
      if (p.text === "first") await new Promise((ok) => setTimeout(ok, 100));
      typed.push(p.text);
      return { started: true };
    }
    return call(m, p);
  };
  s.pendingPrompt = "first";
  const flushing = r.mgr.flushPending(s);
  await r.mgr.send("a", "second");
  await flushing;
  assert.deepEqual(typed.filter((t) => t === "first" || t === "second"), ["first", "second"]);
});

test("a task row upserted unchanged is no change; running tasks show past the latest twelve", async () => {
  const r = rig();
  const s = r.add("a");
  const row = (i: number, status: string) => ({ id: `t${i}`, kind: "tool", name: "Agent", title: `Agent · job ${i}`, status, sub: {} });
  assert.equal(s.upsert(row(0, "running")), true);
  assert.equal(s.upsert(row(0, "running")), false);
  for (let i = 1; i <= 13; i++) s.upsert(row(i, "done"));
  const tasks = r.mgr.view(s).tasks;
  assert.equal(tasks.length, 12);
  assert.equal(tasks[0].id, "t0");
  assert.equal(tasks.at(-1).id, "t13");
});

test("a terminal on a machine added to herdr-core (machine/t7) isn't this machine's agent", async () => {
  const { onOtherMachine } = await import("../src/agents.ts");
  assert.equal(onOtherMachine("t7"), false);
  assert.equal(onOtherMachine("vm-8/t7"), true);
  const r = rig();
  const labels = { "ade-kind": "agent", "ade-id": "mirror", "ade-provider": "claude", "ade-session": "s" };
  assert.equal(r.mgr.adopt({ address: "vm-8/t7", cwd: "/root/app", state: "live", labels }), undefined);
  assert.equal(r.mgr.sessions.has("mirror"), false);
  assert.ok(r.mgr.adopt({ address: "t7", cwd: "/w/app", state: "live", labels }));
  // One kept from before is dropped, not brought back.
  r.mgr.sessions.clear();
  r.mgr.state.state.kept = { old: { address: "vm-8/t9", cwd: "/root/app", labels: { ...labels, "ade-id": "old" }, created_ms: 1 } };
  r.mgr.restoreKept();
  assert.equal(r.mgr.sessions.has("old"), false);
  assert.equal(r.mgr.state.state.kept.old, undefined);
});

test("resumeSession: a session id alone finds its CLI and folder, and starts a new agent that resumes it", async () => {
  const { mkdirSync, writeFileSync, rmSync } = await import("node:fs");
  const root = mkdtempSync(join(process.env.ADE_TEST_TMP ?? tmpdir(), "ade-resume-"));
  const was = process.env.CODEX_HOME;
  process.env.CODEX_HOME = join(root, "codex");
  try {
    const work = join(root, "work");
    mkdirSync(work, { recursive: true });
    const xid = "01a2807a-adb3-7661-9c7f-e424dcd1d20a";
    const day = join(root, "codex", "sessions", "2025", "01", "02");
    mkdirSync(day, { recursive: true });
    writeFileSync(join(day, `rollout-2025-01-02T05-10-53-${xid}.jsonl`), [
      { type: "session_meta", payload: { id: xid, cwd: work, thread_source: "user" } },
      { type: "event_msg", payload: { type: "item_completed", item: { type: "UserMessage", id: "u1", content: [{ type: "text", text: "add tests" }] } } },
    ].map((o) => JSON.stringify(o)).join("\n") + "\n");
    const r = rig();
    const v = await r.mgr.resumeSession({ sessionId: "01a2807a" });
    const run = r.calls.find(([m]) => m === "terminal.run")![1];
    assert.equal(run.cwd, work);
    assert.equal(run.labels["ade-provider"], "codex");
    assert.equal(run.labels["ade-session"], xid);
    assert.ok(run.argv.includes(xid), JSON.stringify(run.argv));
    assert.ok(v.id);
    // Once ADE has it, the same id opens that agent instead of a second one.
    assert.equal((await r.mgr.resumeSession({ sessionId: xid })).id, v.id);
    await assert.rejects(r.mgr.resumeSession({ sessionId: "deadbeef-0000" }), (e: any) => e.kind === "not_found");
    await assert.rejects(r.mgr.resumeSession({ sessionId: "x" }), /first 8 characters/);
  } finally {
    was === undefined ? delete process.env.CODEX_HOME : (process.env.CODEX_HOME = was);
    rmSync(root, { recursive: true, force: true });
  }
});

test("two messages to a snoozed agent: one CLI, both kept, in order", async () => {
  const r = rig();
  const s = r.add("a", { live: false });
  r.mgr.state.state.asleep = ["a"];
  await Promise.all([r.mgr.send("a", "first"), r.mgr.send("a", "second")]);
  assert.equal(r.calls.filter(([m]) => m === "terminal.run").length, 1);
  assert.equal(s.pendingPrompt, "first");
  assert.deepEqual(r.mgr.state.state.queue.a.map((m: any) => m.text), ["second"]);
});

test("Restore pressed twice starts one CLI; one that fails keeps the archive's record", async () => {
  const r = rig();
  const rec = { id: "z", provider: "claude", cwd: tmpdir(), sessionId: "sid-z", archivedMs: now };
  r.mgr.state.state.archived = [rec];
  await Promise.all([r.mgr.restoreArchived("z"), r.mgr.restoreArchived("z")]);
  assert.equal(r.calls.filter(([m]) => m === "terminal.run").length, 1);
  r.mgr.state.state.archived = [{ ...rec, id: "y" }];
  r.mgr.canResume = () => false;
  r.mgr.hc = { call: async () => Promise.reject(new Error("no")) };
  await assert.rejects(r.mgr.restoreArchived("y"));
  assert.equal(r.mgr.state.state.archived[0].sessionId, "sid-z");
});

test("Continue at waits for herdr-core; an ended agent's queue outlives a list that didn't come", async () => {
  const r = rig();
  r.add("a");
  r.mgr.state.state.resumeAt = { a: { at: now - 1000, text: "continue" } };
  r.mgr.connected = false;
  await r.mgr.tickResumes(now);
  assert.ok(r.mgr.state.state.resumeAt.a);
  r.mgr.state.state.queue = { kept: [{ key: "k", text: "x", images: [], ms: now }], gone: [{ key: "k", text: "x", images: [], ms: now }] };
  r.mgr.state.state.kept = { kept: { address: "t", cwd: "/w", labels: {} } };
  r.mgr.followQueues();
  assert.deepEqual(Object.keys(r.mgr.state.state.queue), ["kept"]);
});

test("an answer pressed twice goes in once, and never into the question that came next", async () => {
  const r = rig();
  const s = r.add("a", { state: "blocked" });
  const screen = (q: string) => `${q}\n\n❯ 1. Yes\n  2. No\n\nEsc to cancel`;
  const { parsePrompt } = await import("../src/prompt.ts");
  let text = screen("Run ls?");
  const pressed: string[][] = [];
  r.mgr.hc = {
    async call(m: string, p: any) {
      if (m === "terminal.read") return { text };
      if (m === "terminal.keys") {
        pressed.push(p.keys);
        text = screen("Run rm -rf build?");
      }
      return {};
    },
  };
  s.prompt = parsePrompt(text);
  const both = await Promise.allSettled([r.mgr.keys("a", ["1"], "Yes"), r.mgr.keys("a", ["1"], "Yes")]);
  assert.deepEqual(both.map((x) => x.status), ["fulfilled", "rejected"]);
  assert.deepEqual(pressed, [["1"]]);
  // The card held is of a question that is gone.
  s.prompt = parsePrompt(screen("Run ls?"));
  await assert.rejects(r.mgr.keys("a", ["1"], "Yes"), /no longer on screen/);
  assert.equal(pressed.length, 1);
  // A timer above the question that ticked meanwhile: still the same question.
  const { sameQuestion } = await import("../src/agents.ts");
  assert.ok(sameQuestion("✻ Working (12s)\n\nRun ls?", "✽ Working (14s)\n\nRun ls?"));
  assert.ok(!sameQuestion("$ rm 1\n\nProceed?", "$ rm 2\n\nProceed?"));
});

test("an agent with a wakeup or a cron job coming isn't snoozed; one whose job is over, or whose wakeup died with its CLI, is", async () => {
  const { ClaudeProjector } = await import("../src/claude.ts");
  const T = Date.now();
  const iso = (ago: number) => new Date(T - ago).toISOString();
  const use = (id: string, name: string, input: object, ago: number) => ({ type: "assistant", uuid: `a${id}`, timestamp: iso(ago), message: { id: `m${id}`, content: [{ type: "tool_use", id, name, input }] } });
  const res = (id: string, content: string, ago: number, is_error = false) => ({ type: "user", uuid: `r${id}`, timestamp: iso(ago), message: { content: [{ type: "tool_result", tool_use_id: id, content, is_error }] } });
  const carry = (a: object, ago: number) => ({ type: "attachment", uuid: "c", timestamp: iso(ago), attachment: { type: "session_cron_carry", ...a } });
  const MIN = 60_000;
  const ONCE = "Scheduled one-shot task 3f8702e1 (0 9 28 12 *). Next run: Dec 28 9:00am. Session-only (not written to disk, dies when Claude exits). It will fire once then auto-delete.";
  const cronAt = (t: number) => ((d) => `${d.getMinutes()} ${d.getHours()} ${d.getDate()} ${d.getMonth() + 1} *`)(new Date(t));
  const JOB = "Scheduled recurring job ab12cd (Every day at 9am). Session-only.";
  for (const [name, stays, ...lines] of [
    ["wakeup", true, use("1", "ScheduleWakeup", { delaySeconds: 1200 }, 11 * MIN), res("1", "ok", 11 * MIN)],
    ["late", false, use("1", "ScheduleWakeup", { delaySeconds: 60 }, 30 * MIN), res("1", "ok", 30 * MIN)],
    ["stopped", false, use("1", "ScheduleWakeup", { delaySeconds: 3600 }, 20 * MIN), use("2", "ScheduleWakeup", { stop: true }, 19 * MIN)],
    ["refused", false, use("1", "ScheduleWakeup", { delaySeconds: 3600 }, 20 * MIN), res("1", "no", 20 * MIN, true)],
    ["cron", true, use("1", "CronCreate", { cron: "0 9 * * *" }, 5 * HOUR), res("1", JOB, 5 * HOUR)],
    ["deleted", false, use("1", "CronCreate", {}, 5 * HOUR), res("1", JOB, 5 * HOUR), use("2", "CronDelete", { id: "ab12cd" }, 4 * HOUR), res("2", "ok", 4 * HOUR)],
    ["resumed", true, use("1", "CronCreate", {}, 30 * HOUR), res("1", JOB, 30 * HOUR)],
    ["a week, unsaid", false, use("1", "CronCreate", {}, 200 * HOUR), res("1", JOB, 200 * HOUR)],
    ["30 days", true, use("1", "CronCreate", {}, 200 * HOUR), res("1", `${JOB} Auto-expires after 30 days.`, 200 * HOUR)],
    ["30 days, carried", true, carry({ tasks: [{ id: "ab12cd", recurring: true, createdAt: T - 200 * HOUR, maxAgeMs: 2_592_000_000 }] }, 190 * HOUR)],
    ["30 days, over", false, carry({ tasks: [{ id: "ab12cd", recurring: true, createdAt: T - 730 * HOUR, maxAgeMs: 2_592_000_000 }] }, 20 * HOUR)],
    ["a wakeup of the CLI before", false, use("1", "ScheduleWakeup", { delaySeconds: 3600 }, 20 * MIN), res("1", "ok", 20 * MIN), { created: T - 10 * MIN }],
    ["once, days ahead", true, use("1", "CronCreate", { cron: cronAt(T + 48 * HOUR), recurring: false }, 30 * HOUR), res("1", ONCE, 30 * HOUR), carry({ tasks: [{ id: "3f8702e1", cron: cronAt(T + 48 * HOUR) }] }, 23 * HOUR)],
    ["once, over", false, use("1", "CronCreate", { cron: cronAt(T - 2 * HOUR), recurring: false }, 5 * HOUR), res("1", ONCE, 5 * HOUR)],
    ["carried", true, use("1", "CronCreate", {}, 30 * HOUR), res("1", JOB, 30 * HOUR), carry({ tasks: [{ id: "ab12cd", recurring: true, createdAt: T - 30 * HOUR }] }, 5 * HOUR)],
    ["emptied", false, use("1", "ScheduleWakeup", { delaySeconds: 3600 }, 20 * MIN), carry({ tasks: [] }, 10 * MIN)],
  ] as [string, boolean, ...object[]][]) {
    const r = rig();
    const s = r.add("a");
    const at = lines.findIndex((l) => "created" in l);
    s.term.created_ms = at < 0 ? T - 24 * HOUR : (lines.splice(at, 1)[0] as any).created;
    s.projector = new ClaudeProjector();
    for (const l of lines) s.projector.push(JSON.stringify({ isSidechain: false, ...l }));
    assert.deepEqual(await r.mgr.tickSnooze(now), stays ? [] : ["a"], name);
  }
});

test("when a cron expression comes next", async () => {
  const { nextRun } = await import("../src/scheduled.ts");
  const from = new Date(2026, 11, 25, 17, 30).getTime();
  const at = (...a: [number, number, number, number, number]) => new Date(...a).getTime();
  assert.equal(nextRun("0 9 28 12 *", from), at(2026, 11, 28, 9, 0));
  assert.equal(nextRun("*/20 * * * *", from), at(2026, 11, 25, 17, 40));
  assert.equal(nextRun("30 17 * * *", from), at(2026, 11, 26, 17, 30));
  assert.equal(nextRun("0 9 * * 1-5", from), at(2026, 11, 28, 9, 0));
  assert.equal(nextRun("0 9 * * 7", from), at(2026, 11, 27, 9, 0));
  assert.equal(nextRun("0 9 1 * 6", from), at(2026, 11, 26, 9, 0));
  assert.equal(nextRun("0 9 1 1 *", from), at(2027, 0, 1, 9, 0));
  for (const bad of [undefined, "", "@daily", "x 9 * * *", "*/0 * * * *", "0 9 31 2 *"]) assert.equal(nextRun(bad, from), undefined, String(bad));
});

test("woken, Claude Code is in the mode it was left in; full access only as the user chose it", async () => {
  const rule = "─".repeat(40);
  const box = (reply: string, foot: string) => `⏺ ${reply}\n${rule}\n❯ \n${rule}\n  ${foot}`;
  const woken = async (labels: Record<string, string>, steps: (r: any, s: any) => unknown) => {
    const r = rig();
    const s = r.add("a", { labels: { "ade-provider": "claude", ...labels } });
    await steps(r, s);
    s.term = { ...s.term, state: "exited" };
    await r.mgr.resume("a");
    const argv: string[] = r.calls.findLast(([m]: any) => m === "terminal.run")![1].argv;
    const at = argv.indexOf("--permission-mode");
    return [at < 0 ? null : argv[at + 1], argv.includes("--allow-dangerously-skip-permissions")];
  };
  const see = (text: string) => (r: any, s: any) => r.mgr.noteScreen(s, text);
  const said = "Next, turn bypass permissions on.";
  assert.deepEqual(await woken({}, see(box(said, "⏸ manual mode on"))), ["default", false]);
  assert.deepEqual(await woken({}, see(box(said, "⏵⏵ auto mode on (shift+tab to cycle)"))), ["auto", false]);
  assert.deepEqual(await woken({ "ade-mode": "manual" }, see(box(said, "? for shortcuts"))), ["default", false]);
  // Turned on in the terminal: not kept, it wakes as it was started.
  assert.deepEqual(await woken({ "ade-mode": "manual" }, see(box("x", "⏵⏵ bypass permissions on"))), ["default", false]);
  // Picked out of full access in Shepherd: asks when woken, and may go back.
  const picked = (to: string, from: string, now: string) => async (r: any) => {
    const call = r.mgr.hc.call;
    let on = from;
    r.mgr.hc.call = async (m: string, p: any) => {
      if (m === "terminal.keys") on = now;
      if (m === "terminal.read") return { text: box(said, on) };
      return call(m, p);
    };
    await r.mgr.setMode("a", to);
  };
  assert.deepEqual(await woken({}, picked("Manual", "⏵⏵ bypass permissions on", "⏸ manual mode on")), ["default", true]);
  assert.deepEqual(await woken({ "ade-mode": "manual", "ade-may-bypass": "1" }, picked("Bypass permissions", "⏸ manual mode on", "⏵⏵ bypass permissions on")), ["bypassPermissions", false]);
});
