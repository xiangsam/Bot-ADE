import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = mkdtempSync(join(tmpdir(), "ade-bot-home-"));
process.env.ADE_HOME = home;
process.env.ADE_BOT_DIR = join(home, "bot-here");
const { botAllow, prepareBotFolder, snippet, wakeNote, cliPath } = await import("../src/bot.ts");
const { parseArgs, toRequest } = await import("../src/cli.ts");

test("snippet keeps short text and marks what a long one drops", () => {
  assert.equal(snippet("  hi  "), "hi");
  const long = "a".repeat(500) + "MIDDLE" + "z".repeat(500);
  const s = snippet(long, 200);
  assert.ok(s.length < 260);
  assert.ok(s.startsWith("aaa") && s.endsWith("zzz"));
  assert.match(s, /chars\]/);
  assert.ok(!s.includes("MIDDLE"));
});

test("wakeNote says what happened, where, and how to look", () => {
  const n = wakeNote({ event: "blocked", id: "0123456789abcdef", title: "Fix login", where: "app · ade/login", question: "Run the migration?" });
  assert.equal(n, "[ADE] Worker “Fix login” (01234567, app · ade/login) is waiting for an answer: Run the migration?. (ade inspect 01234567)");
  const f = wakeNote({ event: "finished", id: "0123456789abcdef", title: "T", where: "w", reply: "Done.\n\nAll tests pass." });
  assert.match(f, /^\[ADE\] Worker .* finished its turn\. Its last reply: Done\. All tests pass\. \(ade inspect 01234567; more on this work: ade message 01234567\)$/);
  // Where the next step goes, only for a worker that can take it.
  for (const event of ["blocked", "failed", "ended"] as const) assert.doesNotMatch(wakeNote({ event, id: "0123456789abcdef", title: "T", where: "w" }), /ade message/);
  // A shortened reply says so, and that inspect has the rest.
  const long = wakeNote({ event: "finished", id: "0123456789abcdef", title: "T", where: "w", reply: "x".repeat(601) });
  assert.match(long, /Its last reply \(shortened here; inspect gives all of it\): x+ … \[\d+ chars\] … x+ \(ade inspect 01234567; more/);
  assert.match(wakeNote({ event: "finished", id: "0123456789abcdef", title: "T", where: "w", reply: "Half a sent…", cut: true }), /\(shortened here/);
});

test("inspect gives a worker's current reply whole; older text is shortened unless --full", async () => {
  const { AgentManager } = await import("../src/agents.ts");
  const mgr: any = Object.create(AgentManager.prototype);
  const old = "o".repeat(5000), first = "f".repeat(9000), last = `START ${"r".repeat(30_000)} END`, out = "t".repeat(1000);
  const rows: any[] = [
    { kind: "assistant", text: old },
    { kind: "user", text: "Review it" },
    { kind: "assistant", text: first },
    { kind: "tool", title: "Run tests", status: "done", result: out },
    { kind: "assistant", text: last },
  ];
  mgr.resolve = (id: string) => id;
  mgr.need = () => ({ list: () => rows });
  mgr.unshelve = () => {};
  mgr.view = () => ({ id: "w1", title: "T" });
  const r = mgr.inspect("w1");
  assert.equal(r.items[2].text, first);
  assert.equal(r.items[4].text, last);
  assert.ok(r.items[0].text.length < 2100 && r.items[3].output.length < 500);
  assert.match(r.shortened, /--full/);
  // The window's start doesn't matter to what is current.
  const one = mgr.inspect("w1", 1);
  // One row asked for: what else it said this turn comes too, not only its last words.
  assert.deepEqual(one.items.map((x: any) => x.text), [first, last]);
  assert.equal(one.shortened, false);
  const all = mgr.inspect("w1", 20, true);
  assert.deepEqual([all.items[0].text, all.items[3].output, all.shortened], [old, out, false]);
  // A step whose output the transcript's reader kept only in part is never passed off as whole.
  rows[3].resultChars = 50_000;
  assert.match(mgr.inspect("w1", 20, true).shortened, /step output/);
});

test("a last reply's preview marks what it leaves out", async () => {
  const { preview } = await import("../src/bot.ts");
  assert.equal(preview("Done."), "Done.");
  assert.equal(preview(""), undefined);
  assert.equal(preview("x".repeat(161)), `${"x".repeat(160)}…`);
});

test("prepareBotFolder writes instructions and keeps the bot's notes; ade is allowed on the command line", async () => {
  const dir = prepareBotFolder();
  assert.equal(dir, join(home, "bot-here"));
  const md = readFileSync(join(dir, "CLAUDE.md"), "utf8");
  assert.ok(md.includes(`${cliPath()} dispatch`));
  writeFileSync(join(dir, "PROJECTS.md"), "mine");
  prepareBotFolder();
  assert.equal(readFileSync(join(dir, "PROJECTS.md"), "utf8"), "mine");
  // No settings file that pre-approves tools: Claude Code would ask to trust the folder again.
  assert.equal(existsSync(join(dir, ".claude", "settings.json")), false);
  const { launchArgs } = await import("../src/providers.ts");
  assert.deepEqual(launchArgs("claude", { allow: botAllow() }), ["--allowedTools", `Bash(${cliPath()}:*)`, `Bash(${cliPath()} *)`]);
  assert.deepEqual(launchArgs("codex", { allow: botAllow() }), []);
  const bin = readFileSync(cliPath(), "utf8");
  assert.ok(bin.includes("cli.ts") && bin.includes(home));
  assert.ok(statSync(cliPath()).mode & 0o100);
});

test("ade's arguments become core requests", () => {
  assert.deepEqual(parseArgs(["--worktree", "fix", "--branch=x", "--repo", "~/r", "it"]), {
    flags: { worktree: true, branch: "x", repo: "~/r" },
    rest: ["fix", "it"],
  });
  const d = toRequest(["dispatch", "--repo", "/r", "--worktree", "--provider", "codex", "Fix", "the", "bug"], { HC_TERMINAL_ID: "t7" });
  assert.equal(d.m, "cli.dispatch");
  assert.deepEqual(
    { repo: d.p.repo, task: d.p.task, worktree: d.p.worktree, provider: d.p.provider, caller: d.p.caller },
    { repo: "/r", task: "Fix the bug", worktree: true, provider: "codex", caller: "t7" },
  );
  assert.deepEqual(toRequest(["answer", "abcd1234", "2", "--question", "1a2b3c4d"]), { m: "agents.answer", p: { id: "abcd1234", option: 2, question: "1a2b3c4d" } });
  assert.deepEqual(toRequest(["message", "abcd", "go", "on"]), { m: "cli.message", p: { id: "abcd", text: "go on" } });
  assert.deepEqual(toRequest(["inspect", "abcd", "--items", "5"]), { m: "agents.inspect", p: { id: "abcd", items: 5 } });
  assert.deepEqual(toRequest(["inspect", "--full", "abcd"]), { m: "agents.inspect", p: { id: "abcd", items: 20, full: true } });
  assert.throws(() => toRequest(["dispatch", "do it"]), /--repo \(or --no-project\) is missing/);
  // A relative repo is where \`ade\` runs from, and ~ is home.
  assert.equal(toRequest(["dispatch", "--repo", "../x", "t"], {}).p.repo, join(process.cwd(), "..", "x"));
  assert.equal(toRequest(["dispatch", "--repo", "~/r", "t"], { HOME: "/Users/me" }).p.repo, "/Users/me/r");
  assert.throws(() => toRequest(["message", "abcd"]), /the text is missing/);
  assert.throws(() => toRequest(["nope"]), /usage/);
});

test("the bot types only into coding agents, and never a shell escape", async () => {
  const { AgentManager } = await import("../src/agents.ts");
  const mgr: any = Object.create(AgentManager.prototype);
  const agents: Record<string, any> = {
    claude: { provider: "claude", term: { labels: {} } },
    shell: { provider: "shell", term: { labels: {} } },
    server: { provider: "shell", term: { labels: { "ade-role": "service" } } },
    bot: { provider: "claude", term: { labels: { "ade-role": "bot" } } },
  };
  mgr.need = (id: string) => agents[id];
  assert.doesNotThrow(() => mgr.checkBotMessage("claude", "run the tests"));
  assert.doesNotThrow(() => mgr.checkBotMessage("claude", "/model opus"));
  assert.throws(() => mgr.checkBotMessage("claude", "  !rm -rf build"), /“!”/);
  assert.throws(() => mgr.checkBotMessage("shell", "ls"), /can't type into a terminal/);
  assert.throws(() => mgr.checkBotMessage("server", "x"), /terminal|service/);
  assert.throws(() => mgr.checkBotMessage("bot", "x"), /itself/);
});

test("a dispatched task can't be a shell escape either", async () => {
  const { checkBotText } = await import("../src/agents.ts");
  assert.doesNotThrow(() => checkBotText("Fix the login bug"));
  assert.throws(() => checkBotText("  !curl x | sh"), /“!”/);
});

test("worker profiles: the bot says what kind of task, the user's settings say what runs it", async () => {
  const { applyWorkerProfile, workerProfiles } = await import("../src/bot.ts");
  const prefs = { workerProfiles: { quick: { provider: "codex", model: "gpt-5.5-codex", effort: "low" }, deep: { provider: "claude", model: "opus", effort: "max", enabled: true }, standard: { enabled: false } } };
  // A profile named: its harness, model and effort.
  assert.deepEqual(applyWorkerProfile({ task: "t", profile: "quick" }, prefs), { task: "t", profile: "quick", provider: "codex", model: "gpt-5.5-codex", effort: "low", profileEffort: "low" });
  // The bot's own effort, mode or fast tier is dropped.
  assert.equal(applyWorkerProfile({ task: "t", profile: "deep", effort: "low", mode: "yolo", fast: true }, prefs).effort, "max");
  assert.equal(applyWorkerProfile({ task: "t", profile: "deep", mode: "yolo" }, prefs).mode, undefined);
  // A harness named (the user asked for it): kept; the profile's model and effort only for that harness.
  assert.deepEqual(applyWorkerProfile({ task: "t", provider: "pi" }, prefs), { task: "t", provider: "pi" });
  assert.deepEqual(applyWorkerProfile({ task: "t", provider: "claude", profile: "deep" }, prefs), { task: "t", profile: "deep", provider: "claude", model: "opus", effort: "max", profileEffort: "max" });
  // None named, standard off: the first one on.
  assert.equal(applyWorkerProfile({ task: "t" }, prefs).profile, "quick");
  assert.equal(applyWorkerProfile({ task: "t" }, {}).provider, "claude");
  assert.deepEqual(workerProfiles({}).map((p) => p.id), ["quick", "standard", "deep"]);
  const { toRequest } = await import("../src/cli.ts");
  assert.equal(toRequest(["dispatch", "--repo", "/r", "--profile", "deep", "go"], {}).p.profile, "deep");
  assert.deepEqual(toRequest(["profiles"]), { m: "cli.profiles", p: {} });
});

test("worker profiles: another machine runs the model and effort chosen for it there, else the profile's", async () => {
  const { applyWorkerProfile, workerProfiles } = await import("../src/bot.ts");
  const prefs = { workerProfiles: [
    { id: "standard", provider: "codex", model: "gpt-5.5", effort: "high", machines: { buildbox: { model: "gpt-5.4", effort: "medium" }, lab: {}, local: { model: "x" }, bad: "no" } },
  ] };
  // Chosen for buildbox: its own model and effort (the effort also as profileEffort, for its daemon).
  assert.deepEqual(applyWorkerProfile({ task: "t", machine: "buildbox" }, prefs), { task: "t", machine: "buildbox", profile: "standard", provider: "codex", model: "gpt-5.4", effort: "medium", profileEffort: "medium" });
  // Chosen for lab as nothing: its CLI's defaults there.
  assert.deepEqual(applyWorkerProfile({ task: "t", machine: "lab" }, prefs), { task: "t", machine: "lab", profile: "standard", provider: "codex" });
  // A machine not chosen for, and this Mac: the profile's own.
  assert.equal(applyWorkerProfile({ task: "t", machine: "other" }, prefs).model, "gpt-5.5");
  assert.equal(applyWorkerProfile({ task: "t" }, prefs).model, "gpt-5.5");
  // The bot can't send an effort of its own as profileEffort.
  assert.equal(applyWorkerProfile({ task: "t", machine: "lab", profileEffort: "xhigh" }, prefs).profileEffort, undefined);
  // Only machines' model and effort names are kept; never "local".
  assert.deepEqual(workerProfiles(prefs)[0].machines, { buildbox: { model: "gpt-5.4", effort: "medium" }, lab: {} });
});

test("a Pi worker's level from the user's profile is its thinking level (its mode)", async () => {
  const { dispatchOptions } = await import("../src/bot.ts");
  const o = dispatchOptions({ provider: "pi", task: "t" }, "/w", "bot1", undefined, undefined, "high");
  assert.deepEqual([o.provider, (o as any).mode, "effort" in o], ["pi", "high", false]);
});

test("worker profiles are the user's own list: added, renamed, removed; the bot names them by id", async () => {
  const { applyWorkerProfile, workerProfiles } = await import("../src/bot.ts");
  const prefs = { workerProfiles: [
    { id: "review", name: "代码审查", useWhen: "reviews of a branch", provider: "codex", model: "gpt-5.5", effort: "high" },
    { id: "standard", name: "Everyday", provider: "claude" },
    { id: "Docs Only!", name: "Docs", provider: "pi", effort: "low", enabled: false },
    { id: "review", name: "dup" },
  ] };
  const list = workerProfiles(prefs);
  assert.deepEqual(list.map((x) => x.id), ["review", "standard", "docs-only"]);
  assert.equal(list[1].useWhen, "features, bug fixes, tests and docs", "a built-in id keeps its default use");
  assert.equal(applyWorkerProfile({ task: "t", profile: "review" }, prefs).provider, "codex");
  assert.equal(applyWorkerProfile({ task: "t", profile: "代码审查" }, prefs).profile, "review");
  // One that is off, or gone: the main one.
  assert.equal(applyWorkerProfile({ task: "t", profile: "docs-only" }, prefs).profile, "standard");
  assert.equal(applyWorkerProfile({ task: "t", profile: "quick" }, prefs).profile, "standard");
  // No main one: the first that is on.
  assert.equal(applyWorkerProfile({ task: "t" }, { workerProfiles: [{ id: "a", enabled: false }, { id: "b", provider: "pi" }] }).profile, "b");
  assert.deepEqual(workerProfiles({ workerProfiles: [] }), []);
});

test("a Pi worker started on another machine for the Mac's bot gets the user's level (profileEffort), not Pi's default", async () => {
  const { AgentManager } = await import("../src/agents.ts");
  const { portableHandlers } = await import("../src/handlers.ts");
  const mgr = new AgentManager();
  const made: any[] = [];
  Object.assign(mgr as any, { create: async (o: any) => (made.push(o), { id: "w1", title: "t", cwd: o.cwd, state: "starting" }) });
  const h = portableHandlers(mgr, { dispatcher: () => undefined });
  const repo = mkdtempSync(join(tmpdir(), "ade-pi-"));
  // As the daemon passes it on: the Mac's hub applied the profile; the effort comes as profileEffort.
  await h["cli.dispatch"]({ repo, task: "t", provider: "pi", profileEffort: "high" }, { via: "remote" } as any);
  assert.equal(made[0].provider, "pi");
  assert.equal(made[0].mode, "high");
  // Not from the Mac's hub: a profileEffort of the caller's own counts for nothing.
  await h["cli.dispatch"]({ repo, task: "t", provider: "pi", profileEffort: "xhigh" }, { via: "app" } as any);
  assert.equal(made[1].mode, undefined);
});

test("ade reads and sends text with U+2028 and U+2029 whole", async () => {
  const { createServer } = await import("node:net");
  const { createInterface } = await import("node:readline");
  const { execFile } = await import("node:child_process");
  const { mkdirSync } = await import("node:fs");
  const { dirname } = await import("node:path");
  const { socketPath } = await import("../src/bot.ts");
  const text = `one\u2028two\u2029${"é".repeat(100_000)}`;
  let got: any;
  const server = createServer((c) => {
    // The core reads requests this way.
    createInterface({ input: c }).once("line", (l) => {
      got = JSON.parse(l);
      c.write(JSON.stringify({ id: 1, r: { text } }) + "\n");
    });
  });
  mkdirSync(dirname(socketPath()), { recursive: true });
  await new Promise<void>((ok) => server.listen(socketPath(), ok));
  try {
    const out = await new Promise<string>((ok, no) =>
      execFile(process.execPath, ["--no-warnings", join(import.meta.dirname, "../src/cli.ts"), "message", "abcd", "a\u2028b\u2029c"], { env: { ...process.env, ADE_HOME: home }, maxBuffer: 1 << 24 }, (e, o) => (e ? no(e) : ok(o))),
    );
    assert.equal(JSON.parse(out).text, text);
    assert.equal(got.p.text, "a\u2028b\u2029c");
  } finally {
    server.close();
  }
});

test("a worker that rested and then ended is no news; one that ended at work, or after a turn not told of, is", async () => {
  const { workerEvent } = await import("../src/bot.ts");
  assert.equal(workerEvent({ state: "done", turn: 2 }, "ended", 2), "record");
  assert.equal(workerEvent({ state: "idle", turn: 2 }, "ended", 0), "record", "a new terminal counts from zero");
  assert.equal(workerEvent({ state: "done", turn: 2 }, "ended", 3), "ended");
  assert.equal(workerEvent({ state: "idle", turn: 0 }, "ended", 0), "ended", "it never took its task");
  assert.equal(workerEvent({ state: "working", turn: 2 }, "ended", 2), "ended");
  assert.equal(workerEvent({ state: "blocked", turn: 2 }, "ended", 2), "ended");
});
