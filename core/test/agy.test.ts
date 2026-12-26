import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const home = realpathSync(mkdtempSync(join(tmpdir(), "ade-agy-")));
process.env.HOME = home;
process.env.ADE_HOME = join(home, "ade");
after(() => rmSync(home, { recursive: true, force: true }));
const agy = await import("../src/agy.ts");
const { AgentManager, Session, L, questionKey } = await import("../src/agents.ts");
const { agyEfforts, agyModels, setKnownModels, unheld } = await import("../src/models.ts");
const { launchArgs, activityOnScreen, sessionHookFile } = await import("../src/providers.ts");
const { parsePrompt } = await import("../src/prompt.ts");
const { listSessions, findSession } = await import("../src/sessions.ts");
const { SubChat, parseSubRef } = await import("../src/subchat.ts");
const { createWorktree } = await import("../src/worktrees.ts");

const fixture = (n: string) => readFileSync(new URL(`./fixtures/agy-${n}.jsonl`, import.meta.url), "utf8").split("\n").filter(Boolean);
/** The chat as an app holds it: rows by id, in order, removed ones gone. */
function chat(lines: string[], p = new agy.AgyProjector()) {
  const items = new Map<string, any>();
  for (const l of lines) {
    const u = p.push(l);
    for (const id of u.removes ?? []) items.delete(id);
    for (const it of u.upserts) items.set(it.id, it);
  }
  return { p, items, rows: [...items.values()] };
}
const brief = (rows: any[]) => rows.map((r) => (r.kind === "tool" ? `${r.status} ${r.title}` : `${r.kind}: ${r.text}`));
const step = (step_index: number, type: string, o: object = {}) =>
  JSON.stringify({ step_index, type, source: type === "USER_INPUT" ? "USER_EXPLICIT" : type.startsWith("SYSTEM") ? "SYSTEM" : "MODEL", status: "DONE", created_at: new Date(Date.UTC(2026, 11, 26) + step_index * 1000).toISOString(), ...o });
const user = (i: number, text: string) => step(i, "USER_INPUT", { content: `<USER_REQUEST>\n${text}\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\nThe current local time is: x.\n</ADDITIONAL_METADATA>` });
const says = (i: number, content: string, o: object = {}) => step(i, "PLANNER_RESPONSE", { content, model: "gemini-4-carbon-low", input_tokens: 10, cache_read_tokens: 90, output_tokens: 5, ...o });

test("a transcript: the user's words alone, tools by name with their results, a question's answer", () => {
  const { p, rows } = chat(fixture("question").slice(0, 6));
  assert.deepEqual(brief(rows), [
    "user: Run the shell command 'touch /tmp/ade-hook/agy/p1/made.txt && sleep 6' and then use the ask_question tool to ask me whether I prefer red or blue.",
    "done Create made.txt and sleep",
    "done Asked: Do you prefer red or blue?",
    "assistant: Done! Created [made.txt](file:///tmp/ade-hook/agy/p1/made.txt) and noted your preference for **Blue**.",
  ]);
  assert.equal(rows[1].detail, "touch /tmp/ade-hook/agy/p1/made.txt && sleep 6");
  assert.equal(rows[1].ms, 6000);
  assert.equal(rows[2].result, "A1: Blue");
  assert.equal(p.usage!.model, "gemini-4-carbon");
  assert.equal(p.usage!.context, 2124 + 14048 + 34);
  assert.equal(p.turnState, "done");
});

test("edits show as diffs, a background command runs until agy says it ended, and going back drops what came after", () => {
  const lines = fixture("edits");
  const mid = chat(lines.slice(0, 10)).rows;
  const bg = mid.find((r) => r.detail === "sleep 25; echo late");
  assert.deepEqual([bg.status, bg.bg], ["running", "shell"]);
  assert.equal(mid.find((r) => r.title === "Write new.txt").diff, "+alpha\n+beta\n+");
  assert.match(mid.find((r) => r.title === "Edit list.txt").diff, /-two\n\+TWO/);
  const { rows, items, p } = chat(lines);
  const ended = rows.find((r) => r.detail === "sleep 25; echo late");
  assert.deepEqual([ended.status, ended.result.trim()], ["done", "late"]);
  // The message at step 12 was taken back and another sent in its place: a row of its own.
  assert.deepEqual(rows.filter((r) => r.kind === "user").map((r) => r.text).slice(1), ["Reply with just: third"]);
  assert.equal(rows.at(-1).text, "third");
  assert.equal(new Set(items.keys()).size, rows.length);
  // Read again from the start: the same ids.
  assert.deepEqual([...chat(lines).items.keys()], [...items.keys()]);
  assert.equal(p.usage!.context, 2047 + 14873 + 2);
});

test("a sub-agent: its row runs until it reports, and its own chat opens on its prompt", () => {
  const lines = fixture("subagent");
  const running = chat(lines.slice(0, 4)).rows[1];
  assert.deepEqual([running.status, running.title, running.sub.ref], ["running", "Agent · Command Runner", "agy:79cf0af7-a0ea-4edc-867b-e4eda204a2b1"]);
  const done = chat(lines).rows[1];
  assert.equal(done.status, "done");
  assert.match(done.result, /exited with code 0/);
  assert.deepEqual(parseSubRef(done.sub.ref), { provider: "agy", id: "79cf0af7-a0ea-4edc-867b-e4eda204a2b1" });
  const path = join(home, "child.jsonl");
  writeFileSync(path, fixture("subagent-child").join("\n") + "\n");
  const sub = new SubChat("k", { provider: "agy", path, header: { ref: done.sub.ref, title: "x" } });
  sub.start();
  sub.close();
  const items = sub.list() as any[];
  assert.equal(items[0].kind, "user");
  assert.equal(items[0].from, undefined);
  assert.match(items[0].text, /^Run the shell command/);
  assert.deepEqual(brief(items).slice(1), ["done Run sleep and echo command", "done Message to a sub-agent", "assistant: Done."]);
});

test("compaction, goals and what a stopped turn leaves", () => {
  const { rows, p } = chat(fixture("background"));
  assert.deepEqual(rows.slice(-2).map((r) => [r.kind, r.text]), [["command", "/compact"], ["system", "Conversation compacted"]]);
  assert.equal(p.usage!.context, 0);
  const g = new agy.AgyProjector();
  const lines = fixture("fork");
  chat(lines.slice(0, 5), g);
  assert.deepEqual(g.goal, { text: "make a file goal.txt containing ok", status: "active" });
  const out = chat(lines.slice(5, 8), g);
  assert.equal(g.goal!.status, "achieved");
  assert.ok(!JSON.stringify(out.rows).includes("GOAL_"), "its marker isn't shown");
  // Given up when told to.
  g.push(user(30, "/goal write a book"));
  g.push(says(31, "Stopped.\n\n<!-- GOAL_CANCELLED -->"));
  assert.equal(g.goal, undefined);
  // Esc: nothing is written of the call.
  const q = chat([user(0, "go"), says(1, "", { tool_calls: [{ name: "run_command", args: { CommandLine: "sleep 99" } }] })]);
  assert.equal(q.p.unanswered, true);
  assert.deepEqual(q.p.endTurn().map((r: any) => [r.status, r.result]), [["error", "Interrupted"]]);
  assert.equal(q.p.unanswered, false);
});

test("results go to the calls they answer; refusals, failures and plans read as what they are", () => {
  const call = (name: string, args: object) => ({ name, args });
  const at = "Created At: 2026-12-26T02:00:00+09:00\nCompleted At: 2026-12-26T02:00:02+09:00\n";
  const { rows } = chat([
    step(0, "USER_INPUT", { content: "<USER_REQUEST>\n/plan tidy up\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\n/plan is a [Slash Command]:\n</ADDITIONAL_METADATA>" }),
    says(1, "", { tool_calls: [call("read_file", { Path: "/a/one.ts" }), call("run_command", { CommandLine: "false" }), call("run_command", { CommandLine: "rm x" })] }),
    step(3, "GENERIC", { exit_code: 1, content: `${at}Command exited with code 1.\n\nNo output from the command.` }),
    step(2, "GENERIC", { content: `${at}1: one` }),
    step(4, "GENERIC", { status: "ERROR", error: "permission check failed: user denied permission to run command:\nrm x\nDo not attempt to circumvent this denial", content: at }),
    says(5, "", { tool_calls: [call("write_file", { Path: "/b/implementation_plan.md", Content: "1. Do it", ArtifactMetadata: { RequestFeedback: true } })] }),
    step(6, "GENERIC", { content: `${at}Created file.` }),
  ]);
  assert.equal(rows[0].text, "tidy up", "agy's own /plan isn't the user's words");
  assert.deepEqual(rows.slice(1).map((r) => [r.title, r.status, r.result]), [
    ["Read one.ts", "done", "1: one"],
    ["false", "error", "Exited with code 1"],
    ["rm x", "error", "You declined it"],
    ["Proposed a plan", "done", "Created file."],
  ]);
  assert.equal(rows[4].detail, "1. Do it");
  assert.equal(rows[4].name, "ExitPlanMode");
});

const place = (id: string, lines: string[]) => {
  const p = agy.agyTranscriptPath(id)!;
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, lines.join("\n") + "\n");
  return p;
};

test("a fork's chat begins with its source's, up to the fork", () => {
  place("src", [user(0, "first"), says(1, "one"), user(2, "after the fork"), says(3, "two")]);
  const fork = [JSON.stringify({ ...JSON.parse(user(2, "forked")), created_at: new Date(Date.UTC(2026, 11, 26) + 1500).toISOString() }), says(3, "yes")];
  const with_ = (id: string, forks: Record<string, string>) => brief(chat([...agy.agyForkPrefix(fork[0]!, id, forks), ...fork]).rows);
  assert.deepEqual(with_("f", { f: "src" }), ["user: first", "assistant: one", "user: forked", "assistant: yes"]);
  // Its source went back and on since: only what it was then is the fork's.
  const then = statSync(agy.agyTranscriptPath("src")).size;
  appendFileSync(agy.agyTranscriptPath("src"), `${user(0, "said since")}\n${says(1, "since")}\n`);
  assert.deepEqual(with_("f", { f: `src#${then}` }), ["user: first", "assistant: one", "user: forked", "assistant: yes"]);
  assert.deepEqual(with_("f", {}), ["user: forked", "assistant: yes"]);
  assert.deepEqual(agy.agyForkPrefix(user(0, "a new one"), "f", { f: "src" }), [], "one that starts at the beginning has none (/clear)");
});

test("a launch: one settings layer, the user's own status line kept, the modes and efforts agy takes", () => {
  const bare: any = agy.agySettings("/s/a.json", {});
  assert.equal(bare.statusLine.stack_with_default, true);
  assert.match(bare.statusLine.command, /ade-agy-status\.sh' '\/s\/a\.json'$/);
  const own: any = agy.agySettings("/s/a.json", { statusLine: { type: "command", command: "~/my line.sh 'x'", padding: 1 } });
  assert.match(own.statusLine.command, /'~\/my line\.sh '\\''x'\\'''$/);
  assert.deepEqual([own.statusLine.stack_with_default, own.statusLine.padding], [false, 1]);
  assert.equal((agy.agySettings("/s/a.json", { statusLine: { command: "x", enabled: false } }) as any).statusLine.stack_with_default, true);
  const argv = ["agy", "--settings", '{"a":1}', ...launchArgs("agy", { model: "gemini-4-carbon", mode: "default", effort: "high" })];
  assert.deepEqual(agy.mergeAgySettings(argv, { trustedWorkspaces: ["/w"] }), ["agy", "--settings", '{"a":1,"agentMode":"","trustedWorkspaces":["/w"]}', "--model", "gemini-4-carbon", "--effort", "high"]);
  assert.deepEqual(launchArgs("agy", { mode: "plan" }), ["--mode", "plan"]);
});

test("the status script keeps the state for this user only, without the account's email, and runs the user's line", () => {
  const script = new URL("../ext/ade-agy-status.sh", import.meta.url).pathname;
  const file = join(home, "s dir", "a.json");
  const run = (input: string, ...more: string[]) => execFileSync(script, [file, ...more], { input, encoding: "utf8" });
  assert.equal(run('{"conversation_id":"c1","email":"some\\"one@example.com","cwd":"/w"}'), "");
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), { conversation_id: "c1", email: "", cwd: "/w" });
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.equal(run('{"cwd":"/w", "email" : "a@example.com"}', "tr -d '{}' | cut -d, -f1"), '"cwd":"/w"\n');
  assert.equal(JSON.parse(readFileSync(file, "utf8")).email, "");
});

test("the status line's state: model and effort apart, the mode, the window and the model's own limits", () => {
  const s = agy.agyStatus({
    conversation_id: "c", conversation_title: "Fix it", model: { id: "gemini-4-carbon-low", display_name: "Gemini Carbon (Low)", effort: "low" }, cycle_mode: "plan",
    context_window: { context_window_size: 1048576 },
    quota: { "gemini-5h": { remaining_fraction: 0.75, reset_time: "2026-12-26T00:00:00Z" }, "3p-5h": { remaining_fraction: 0.1 } },
  });
  assert.deepEqual(s, { id: "c", title: "Fix it", model: "gemini-4-carbon", modelLabel: "Gemini Carbon", effort: "low", mode: "plan", window: 1048576, limits: [{ usedPercent: 25, windowMinutes: 300, resetsAt: Date.UTC(2026, 11, 26) }] });
  assert.equal(agy.agyStatus({ conversation_id: "", model: null }).mode, "default");
  assert.equal(agy.agyStatus({ conversation_id: "" }).id, undefined);
  assert.equal(agy.agyStatus({ model: { id: "claude-opus-5-5-high" }, quota: { "3p-5h": { remaining_fraction: 0.1 } } }).limits![0]!.usedPercent, 90);
});

const TABLE = "Fetching available models...\ngemini-4-carbon-low\tGemini Carbon (Low)\ngemini-4-carbon-high\tGemini Carbon (High)\ngemini-4-carbon-medium\tGemini Carbon (Medium)\nclaude-opus-5-5-high\tClaude Opus 5.5 (High)\ngemini-pro-orchestrator\tGemini Pro Orchestrator\n";
test("agy's models: each once, with its efforts in order and the user's default", () => {
  const l = agyModels(TABLE, { model: "Gemini Carbon (High)" });
  assert.deepEqual(l.models, [
    { id: "gemini-4-carbon", label: "Gemini Carbon", group: "Google", efforts: ["low", "medium", "high"], defaultEffort: "high" },
    { id: "claude-opus-5-5", label: "Claude Opus 5.5", group: "Anthropic", efforts: ["high"] },
    { id: "gemini-pro-orchestrator", label: "Gemini Pro Orchestrator", group: "Google" },
  ]);
  assert.equal(l.default, "gemini-4-carbon");
  assert.deepEqual(agyEfforts(l), ["low", "medium", "high"]);
  assert.deepEqual(agyEfforts(l, "gemini-pro-orchestrator"), []);
  assert.equal(agyModels("", {}).models.length, 0);
});

test("agy's menus as cards", () => {
  const rule = "─".repeat(80);
  const cmd = parsePrompt(`● Ran (curl -s x)\n\nCommand\n${rule}\n\nRequesting permission for:\n   curl -s x \\\n     -o page.html\n\nRun this command?\n> 1. Yes, run command\n  2. Yes, and always allow in this conversation\n  3. No, cancel\n\n  ↑/↓ Navigate · tab Amend · ctrl+g edit/expand command\nesc to cancel          auto · Gemini Carbon · low\n`)!;
  assert.equal(cmd.question, "Run this command?\n\n$ curl -s x \\\n  -o page.html");
  assert.deepEqual(cmd.options.map((o) => [o.label, o.detail, o.keys, !!o.selected]), [["Yes, run command", undefined, ["1"], true], ["Yes, and always allow in this conversation", undefined, ["2"], false], ["No, cancel", undefined, ["3"], false]]);
  const many = (at: number) => parsePrompt(`Question\n${rule}\n\nQuestion 1/2: Which fruits?\n\n${["[x] Apple", "[ ] Pear", "Write-in..."].map((o, i) => `${i === at ? ">" : " "} ${i + 1}. ${o}`).join("\n")}\n\n  ↑/↓ Navigate · → Next · space Toggle · enter Submit · esc Skip\nesc to cancel      auto · Gemini Carbon · low\n`)!;
  assert.equal(many(0).question, "Which fruits?");
  assert.deepEqual(many(0).options.map((o) => [o.label, o.checked, !!o.input]), [["Apple", true, false], ["Pear", false, false], ["Write-in...", undefined, true]]);
  assert.deepEqual(many(0).submit, { label: "Next", keys: ["enter"] });
  assert.deepEqual(many(2).submit!.keys, ["up", "enter"]);
  const trust = parsePrompt(`/w\n\nDo you trust the contents of this project?\n\nAntigravity CLI requires permission to read, edit, and execute files here.\n\n> Yes, I trust this folder\n  No, exit\n\n  ↑/↓ Navigate · enter Confirm\n                     Gemini Carbon · medium\n`)!;
  assert.deepEqual(trust.options.map((o) => o.label), ["Yes, I trust this folder", "No, exit"]);
  const opened = parsePrompt(`Accessing workspace:\n\n/w\n\nDo you trust the contents of this project?\n\nAntigravity CLI requires permission to read, edit, and execute files here.\n\n> Yes, I trust this folder\n  No, exit\n\n  ↑/↓ Navigate · enter Confirm\n`)!;
  assert.equal(opened.question, "Do you trust the contents of this project?\n\n/w\n\nAntigravity CLI requires permission to read, edit, and execute files here.");
  const file = parsePrompt(`Create file\n${rule}\n/w/zz.txt  +2\n  1  +  alpha\n  2  +  beta\nReason: outside workspace\n\nAllow creation of this file?\n> 1. Yes, allow creation\n  2. Yes, and always allow non-workspace access\n  3. No, deny creation\n\n  ↑/↓ Navigate · f full diff\nesc to cancel                    Gemini Carbon · low · 1 needs you\n`)!;
  assert.equal(file.question, "Allow creation of this file?\n\n/w/zz.txt\n\nReason: outside workspace");
  assert.equal(file.hint, "esc to cancel");
  const edit = parsePrompt(`Edit file\n${rule}\n/w/zz.txt  +1 -1\n  1  -  hi\n  1  +  hello\n\nshift+tab to auto-approve file edits\nAccept this file edit?\n> 1. Yes, accept this change\n  2. No, reject this change\n\n  ↑/↓ Navigate · f full diff\nesc to cancel       Gemini Carbon · low\n`)!;
  assert.equal(edit.question, "Accept this file edit?\n\n/w/zz.txt");
  // Its input box alone is no menu, nor is a sent message above it.
  assert.equal(parsePrompt(`> hello there\n\n  Red\n\n${rule}\n>\n${rule}\n? for shortcuts      auto · Gemini Carbon · low\n`), null);
  assert.equal(activityOnScreen("agy", `⣯ Editing files...\n└ Tip: x\n${rule}\n>\n${rule}\n`), "Editing files…");
});

test("agy's long commands, rows and paths, which wrap to the very left or are cut", () => {
  const rule = "─".repeat(120);
  const foot = "\n\n  ↑/↓ Navigate · tab Amend · ctrl+g edit/expand command · ctrl+r Review\nesc to cancel          Gemini Neon · low\n";
  const c = parsePrompt(`● Ran (x)\n\nCommand\n${rule}\n\nRequesting permission for:\n   tmpdir=$(mktemp -d) && (cd "$tmpdir" && python3 /tmp/w/todo.py list && python3\n/tmp/w/todo.py add "First task" && cat todo.json) && rm -rf "$tmpdir"\n   echo done\n\nRun this command?\n> 1. Yes, run command\n  2. Yes, and always allow in this conversation for commands that start with 'tmpdir=$(mktemp -d) && (cd "$tmpdir" &&\npython3 /tmp/w/todo.py list ...'\n  3. Yes, and always allow for commands that start with 'python3 /tmp/ade-\nhook/w/todo.py list ...' (Persist to settings.json)\n  4. No, cancel${foot}`)!;
  assert.equal(c.question, 'Run this command?\n\n$ tmpdir=$(mktemp -d) && (cd "$tmpdir" && python3 /tmp/w/todo.py list && python3 /tmp/w/todo.py add "First task" && cat todo.json) && rm -rf "$tmpdir"\necho done');
  assert.deepEqual(c.options.map((o) => [o.keys[0], !!o.selected, !!o.detail]), [["1", true, false], ["2", false, false], ["3", false, false], ["4", false, false]]);
  assert.match(c.options[1]!.label, /"\$tmpdir" && python3 /);
  assert.match(c.options[2]!.label, /\/tmp\/ade-hook\/w/);
  const file = (path: string, lines = 1) => parsePrompt(`Create file\n${rule}\n\n${path}\n${Array.from({ length: lines }, (_, i) => `  ${i + 1}  +  hi`).join("\n")}\nReason: outside workspace\n\nAllow creation of this file?\n> 1. Yes, allow creation\n  2. No, deny creation${foot}`)!.question;
  assert.equal(file("/tmp/w/a.txt"), "Allow creation of this file?\n\n/tmp/w/a.txt\n\nReason: outside workspace");
  assert.equal(file("/tmp/w/a.txt  +40 -0", 40), "Allow creation of this file?\n\n/tmp/w/a.txt\n\nReason: outside workspace");
  assert.match(file("/" + "x".repeat(119)), /\n\n\/x+…\n\n/);
});

test("sessions: the folder comes from agy's own history, sub-agents aren't listed", () => {
  const id = "11111111-2222-4333-8444-555555555555";
  place(id, [user(0, "fix the page"), says(1, "ok")]);
  place("99999999-2222-4333-8444-555555555555", fixture("subagent-child"));
  writeFileSync(join(agy.agyDir(), "history.jsonl"), `${JSON.stringify({ display: "x", workspace: "/w/app", conversationId: id })}\n{"display":"/quit","workspace":"/w"}\n`);
  const found = listSessions().filter((s) => s.provider === "agy");
  assert.deepEqual(found.map((s) => [s.sessionId, s.cwd, s.title, s.messages]), [[id, "/w/app", "fix the page", 1]]);
  assert.equal(findSession("11111111")?.cwd, "/w/app");
  assert.equal(findSession("99999999", "agy"), null);
});

const within = (p: string, d: string) => p.startsWith(`${d}/`);

/** A manager with one live agy agent; `screens` answers each read, `sent` keeps what was typed. */
function harness(labels: Record<string, string> = {}, sid: string | null = "S1") {
  const calls: [string, any][] = [];
  const fills: any[] = [];
  let screen = () => "";
  let onKeys = (_: string[]) => {};
  const hc = {
    registerStream() {},
    sendData: (_c: any, d: string) => void calls.push(["data", d]),
    async call(m: string, p: any) {
      if (m === "terminal.read") return { text: screen() };
      if (m === "terminal.get") return { cols: 80, rows: 24, status: s.term.status };
      if (m === "terminal.attach") return { channel: 1 };
      if (m === "terminal.keys") onKeys(p.keys);
      calls.push([m, p]);
      return {};
    },
  };
  const s: any = new Session("a", "agy", { address: "t1", state: "live", status: { state: "idle" }, labels: { [L.id]: "a", [L.provider]: "agy", ...labels } } as any);
  s.sessionId = sid ?? undefined;
  s.projector = new agy.AgyProjector();
  const mgr: any = Object.create(AgentManager.prototype);
  Object.assign(mgr, {
    hc, state: { state: { archived: [], seenTurn: {} }, save() {} }, sessions: new Map([["a", s]]), openChats: new Set(["a"]), startedMs: Date.now(), needHc: () => hc, need: () => s,
    markDirty() {}, nameBranch() {}, emitItems() {}, resetChat() {}, startTail() {}, beginTurn: async () => {}, rememberCommand() {}, emit: (e: string, d: any) => void (e === "composer.fill" && fills.push(d)),
  });
  return { mgr, s, calls, fills, set: (f: () => string, k = onKeys) => ((screen = f), (onKeys = k)), sent: () => calls.filter(([m]) => m === "terminal.send").map(([, p]) => p) };
}
const hook = (o: object) => {
  mkdirSync(dirname(sessionHookFile("a")), { recursive: true });
  writeFileSync(sessionHookFile("a"), JSON.stringify(o));
};

test("the status line tells the session, model, effort, mode and name; a change shows and is resumed with", () => {
  const { mgr, s } = harness({}, null);
  hook({ conversation_id: "", model: { id: "gemini-4-carbon-low", effort: "low" }, cycle_mode: "auto" });
  mgr.readSessionHook(s);
  assert.equal(s.sessionId, undefined);
  assert.deepEqual([s.modeNow, s.effortNow, s.term.labels[L.model]], ["Auto", "low", "gemini-4-carbon"]);
  s.hookMtime = 0;
  hook({ session_id: "C1", conversation_id: "C1", conversation_title: "Fix it", model: { id: "gemini-helium-high", effort: "high" } });
  mgr.readSessionHook(s);
  assert.deepEqual([s.sessionId, s.title, s.modeNow, s.effortNow], ["C1", "Fix it", "Request review", "high"]);
  assert.deepEqual([s.term.labels[L.model], s.term.labels[L.effort], s.term.labels[L.mode]], ["gemini-helium", "high", "default"]);
});

test("a fork: /fork goes in before anything else, a message waits for it, and its source is kept", () => {
  const { mgr, s, sent } = harness({ [L.forkOf]: "SRC" }, null);
  assert.equal(mgr.notReady(s), true, "a message now would go to the source");
  mgr.agyTick(s, false);
  mgr.agyTick(s, false);
  return new Promise<void>((r) => setTimeout(r, 600)).then(() => {
    assert.deepEqual(sent().map((p) => p.text), ["/fork"]);
    hook({ session_id: "SRC", conversation_id: "SRC" });
    mgr.readSessionHook(s);
    assert.equal(s.sessionId, undefined, "the source's id isn't the fork's");
    s.hookMtime = 0;
    hook({ session_id: "NEW", conversation_id: "NEW" });
    mgr.readSessionHook(s);
    assert.equal(s.sessionId, "NEW");
    assert.equal(mgr.agyForking(s), false);
    assert.match(agy.agyForks().NEW, /^SRC#\d+$/);
  });
});

const planWaits = { state: "blocked", kind: "permission", msg: "Approve plan" };
const settle = () => new Promise((r) => setTimeout(r, 20));

test("a finished plan asks, though agy draws no menu: approved, changed, replied to or put aside", async () => {
  const { mgr, s, sent, calls, set } = harness();
  // (Its own request, on two lines above, reads like a menu.)
  set(() => `${"─".repeat(60)}\n> /plan Write a plan for greet.sh. One step.\n  Do not run anything yet.\n\n  The plan is ready.\n`);
  const ask = async () => {
    s.planAside = undefined;
    s.term.status = planWaits;
    await mgr.refreshPrompt(s);
    assert.equal(mgr.viewState(s), "blocked");
    assert.deepEqual(s.prompt.options.map((o: any) => [o.label, !!o.input]), [["Approve and start", false], ["Ask for changes", true]]);
    sent().length = calls.length = 0;
  };
  const q = "Approve this plan?";
  await ask();
  await mgr.keys("a", s.prompt?.options[0].keys ?? ["plan:approve:old"], "Approve and start", undefined, q);
  assert.deepEqual(sent().map((p) => [p.text, p.force]), [[agy.AGY_PLAN_APPROVED, true]]);
  assert.equal(mgr.viewState(s), "done");
  await mgr.refreshPrompt(s);
  assert.equal(s.prompt, null, "until its status moves on");
  await assert.rejects(mgr.keys("a", s.prompt?.options[0].keys ?? ["plan:approve:old"], "Approve and start", undefined, q), /no longer/, "a second press");
  await ask();
  await mgr.keys("a", s.prompt.options[1].keys, "Ask for changes", " Use tabs ", q);
  assert.deepEqual(sent().map((p) => p.text), ["Use tabs"]);
  await ask();
  await assert.rejects(mgr.keys("a", s.prompt.options[1].keys, "Ask for changes", undefined, q), /what to change/);
  assert.ok(agy.isAgyPlan(s.prompt));
  // Cancel: nothing is typed or pressed, and its input is open.
  await mgr.keys("a", ["esc"], undefined, undefined, q);
  assert.equal(calls.length, 0);
  assert.equal(mgr.viewState(s), "done");
  // A message is the reply; /model leaves the plan waiting.
  Object.assign(mgr, { keepUnread() {}, notReady: () => false });
  await ask();
  await mgr.send("a", "/model gemini-pro-orchestrator");
  assert.ok(agy.isAgyPlan(s.prompt));
  await mgr.send("a", "Skip step 2");
  assert.deepEqual(sent().map((p) => [p.text, p.force]), [["/model gemini-pro-orchestrator", true], ["Skip step 2", true]]);
  assert.equal(s.prompt, null);
  // Not sent: it asks again.
  await ask();
  mgr.sendNow = async () => { throw new Error("gone"); };
  await assert.rejects(mgr.keys("a", s.prompt?.options[0].keys ?? ["plan:approve:old"], "Approve and start", undefined, q), /gone/);
  await settle();
  assert.ok(agy.isAgyPlan(s.prompt));
  set(() => "");
  s.prompt = null;
  s.term.status = { state: "blocked", kind: "permission", msg: "Approve Bash: x" };
  await mgr.refreshPrompt(s);
  assert.equal(s.prompt, null, "only for a plan");
});

test("an answer is to the plan it was read for; queued messages wait for the reply", async () => {
  const { mgr, s, sent } = harness();
  const next = async (status: object) => { s.term.status = status; if (!agy.agyAwaitsPlan(s.term.status)) s.planAside = s.planId = undefined; await mgr.refreshPrompt(s); };
  await next(planWaits);
  const one = s.prompt;
  const key = questionKey(one);
  await mgr.refreshPrompt(s);
  assert.deepEqual(s.prompt, one, "the same plan, read again");
  await next({ state: "working" });
  s.prompt = null;
  await next(planWaits);
  assert.notEqual(questionKey(s.prompt), key);
  await assert.rejects(mgr.keys("a", one.options[0].keys, "Approve and start", undefined, one.question), /no longer/);
  mgr.resolve = (x: string) => x;
  await assert.rejects(mgr.answer("a", 1, key), /something else now/);
  assert.equal(sent().length, 0);
  assert.ok(agy.isAgyPlan(s.prompt), "it still asks");
  // Put aside: what was queued before the plan came isn't its reply.
  await mgr.keys("a", ["esc"], undefined, undefined, one.question);
  assert.equal(mgr.swarmLook("a").resting, false, "nor is it resting: a swarm's posts wait too");
  mgr.state.state.queue = { a: [{ key: "q", text: "queued", ms: 0 }] };
  s.restSince = 1;
  mgr.followQueues();
  await settle();
  assert.equal(sent().length, 0);
});

test("an approved plan leaves Plan mode first", async () => {
  const { mgr, s, calls, set } = harness();
  let mode = "plan";
  const say = () => hook({ session_id: "S1", conversation_id: "S1", cycle_mode: mode });
  say();
  set(() => "", (k) => { if (k[0] === "shift+tab") mode = { plan: "auto", auto: "default" }[mode] ?? "plan"; say(); });
  s.term.status = planWaits;
  await mgr.refreshPrompt(s);
  await mgr.keys("a", s.prompt?.options[0].keys ?? ["plan:approve:old"], "Approve and start", undefined, "Approve this plan?");
  assert.deepEqual(calls.map(([m, p]) => p.keys?.[0] ?? p.text), ["shift+tab", "shift+tab", agy.AGY_PLAN_APPROVED]);
  assert.equal(s.modeNow, "Request review");
});

test("right after Approve: a mode picked and a message sent wait for all of it", async () => {
  const { mgr, s, calls, set } = harness();
  Object.assign(mgr, { keepUnread() {}, notReady: () => false });
  let mode = "plan";
  const say = () => hook({ session_id: "S1", conversation_id: "S1", cycle_mode: mode });
  say();
  set(() => "", (k) => { if (k[0] === "shift+tab") mode = ({ plan: "auto", auto: "accept-edits", "accept-edits": "default", default: "plan" } as any)[mode]; say(); });
  s.term.status = planWaits;
  await mgr.refreshPrompt(s);
  const all = [mgr.keys("a", s.prompt?.options[0].keys ?? ["plan:approve:old"], "Approve and start", undefined, "Approve this plan?")];
  await settle();
  all.push(mgr.setMode("a", "Auto"), mgr.send("a", "Also update the docs"));
  await Promise.all(all);
  const tab = "shift+tab";
  assert.deepEqual(calls.map(([, p]) => p.keys?.[0] ?? p.text), [tab, tab, tab, agy.AGY_PLAN_APPROVED, tab, tab, "Also update the docs"]);
  assert.equal(s.modeNow, "Auto");
});

test("a second plan asks, though the turn between them was missed", async () => {
  const { mgr, s } = harness();
  s.term.status = planWaits;
  s.term.status_ms = 1;
  await mgr.refreshPrompt(s);
  await mgr.keys("a", ["esc"], undefined, undefined, "Approve this plan?");
  mgr.adopt({ ...s.term });
  assert.equal(mgr.viewState(s), "done");
  mgr.adopt({ ...s.term, status_ms: 2 });
  assert.equal(mgr.viewState(s), "blocked");
  // Nor is the first one's card there to answer until the second is read.
  await mgr.refreshPrompt(s);
  const one = s.prompt.options[0].keys;
  mgr.adopt({ ...s.term, status_ms: 3 });
  await assert.rejects(mgr.keys("a", one, "Approve and start", undefined, "Approve this plan?"), /no longer/);
});

test("a goal cleared while a turn runs is gone at once, and the same one can be set again", async () => {
  const { mgr, s } = harness();
  Object.assign(mgr, { keepUnread() {}, notReady: () => false });
  s.projector.push(user(0, "/goal write a book"));
  assert.equal(mgr.goalOf(s).text, "write a book");
  await mgr.goal("a", "clear");
  assert.equal(mgr.goalOf(s), undefined);
  await mgr.goal("a", "set", "write a book");
  assert.equal(mgr.goalOf(s).text, "write a book");
  await mgr.goal("a", "clear");
  await mgr.send("a", "/goal write a book");
  assert.equal(mgr.goalOf(s).text, "write a book", "typed as a message too");
});

test("clearing a goal shows at once, whatever the model answers", () => {
  const { rows, p } = chat([user(0, "/goal write a book"), says(1, "On it."), user(2, agy.AGY_GOAL_STOP), says(3, "Stopped.")]);
  assert.equal(p.goal, undefined);
  assert.deepEqual(rows.map((r) => [r.kind, r.text]).at(-2), ["command", "/goal clear"]);
  assert.equal(chat([user(0, agy.AGY_GOAL_STOP)]).rows[0].kind, "user", "words like any other without a goal");
});

test("an effort picked right after a model is checked against that model", async () => {
  setKnownModels({ agy: agyModels(TABLE, {}) });
  const { mgr, s, sent } = harness();
  Object.assign(mgr, { keepUnread() {}, notReady: () => false });
  s.agy = { model: "gemini-pro-orchestrator" };
  const both = [mgr.send("a", "/model gemini-4-carbon"), mgr.setEffort("a", "high")];
  await Promise.all(both);
  assert.match(sent().map((p) => p.text).join(" "), /^\/model gemini-4-carbon-\w+ \/effort high$/);
  // And back before it was typed: that model hasn't got it.
  const burst = [mgr.setEffort("a", "low"), mgr.send("a", "/model gemini-pro-orchestrator"), mgr.setEffort("a", "high")];
  assert.deepEqual((await Promise.allSettled(burst)).map((r) => r.status), ["fulfilled", "fulfilled", "rejected"]);
  setKnownModels(undefined);
});

test("a model is asked for with the effort it runs at, where it has that one", async () => {
  setKnownModels({ agy: agyModels(TABLE, {}) });
  const { mgr, s, sent } = harness();
  s.effortNow = "low";
  for (const t of ["/model gemini-4-carbon", "/model claude-opus-5-5", "/model gemini-pro-orchestrator", "/model gemini-4-carbon-high"]) await mgr.sendNow(s, t);
  assert.deepEqual(sent().map((p) => p.text), ["/model gemini-4-carbon-low", "/model claude-opus-5-5-high", "/model gemini-pro-orchestrator", "/model gemini-4-carbon-high"]);
  setKnownModels(undefined);
});

test("Go back: finds the message in agy's list, empties its input and cuts the chat, also when read again", async () => {
  const { mgr, s, set, fills } = harness();
  const lines = [user(0, "same words"), says(1, "one"), user(2, "same words"), says(3, "two"), user(4, "a much longer message that agy has to cut short in its list"), says(5, "three")];
  mgr.onLines(s, lines);
  const entries = ["same words", "same words", "a much longer message that agy has...", "(current)"];
  let at = 3;
  let open = true;
  let box = "same words";
  const rule = "─".repeat(60);
  set(
    () => (open ? `Rewind Conversation\n\n${entries.map((e, i) => `${i === at ? ">" : " "} ${e}\n    (just now)`).join("\n")}\nKeyboard: ↑/↓ Navigate  enter Select  esc Cancel\n` : `${rule}\n> ${box}\n${rule}\n? for shortcuts\n`),
    (k) => {
      for (const x of k) {
        if (x === "up") at = Math.max(0, at - 1);
        if (x === "enter") open = false;
        if (x === "ctrl+u") box = "";
      }
    },
  );
  const first = s.list().find((x: any) => x.kind === "user").id;
  await mgr.rewindAgy(s, first);
  assert.equal(at, 0, "the first of two alike");
  assert.equal(box, "");
  assert.equal(s.list().length, 0);
  assert.equal(fills[0].text, "same words");
  mgr.onLines(s, [user(0, "new words")]);
  assert.deepEqual(brief(s.list()), ["user: new words"]);
  s.clearChat();
  s.projector = new agy.AgyProjector();
  mgr.onLines(s, [...lines, user(0, "new words")]);
  assert.deepEqual(brief(s.list()), ["user: new words"]);
});

test("a message that was only a picture is its path in agy's list, not a command", () => {
  assert.equal(agy.agyShows("/model gemini-4-carbon", "", true), false);
  assert.equal(agy.agyShows("three", "", true), false);
  assert.equal(agy.agyShows("/Users/me/shots/a b.png", "", true), true);
  assert.equal(agy.agyShows("'/tmp/x/a.png...", "", true), true);
});

test("Go back among messages that look alike in agy's cut list, and a long one out of its input", async () => {
  const start = "please look at the parser and then";
  const rule = "─".repeat(60);
  for (const [pick, ends] of [[0, true], [1, true], [2, true], [0, false]] as const) {
    const { mgr, s, set, calls, fills } = harness();
    const notices: any[] = [];
    const emit = mgr.emit;
    mgr.emit = (e: string, d: any) => (e === "notice" ? void notices.push(d) : emit(e, d));
    mgr.onLines(s, [user(0, `${start} one`), says(1, "a"), user(2, `${start} two`), says(3, "b"), user(4, start), says(5, "c")]);
    const entries = [`${start}...`, `${start}...`, start, "/usage", "(current)"];
    let at = 4;
    let open = true;
    let box = Array.from({ length: 60 }, (_, i) => `line ${i}`);
    set(
      () => (open ? `Rewind Conversation\n\n${entries.map((e, i) => `${i === at ? ">" : " "} ${e}\n    (just now)`).join("\n")}\nKeyboard: ↑/↓ Navigate  enter Select  esc Cancel\n` : `${rule}\n> ${box.slice(-8).join("\n  ")}\n${rule}\n? for shortcuts\n`),
      (k) => {
        for (const x of k) {
          if (x === "up") at = Math.max(0, at - 1);
          if (x === "enter") open = false;
          if (x === "ctrl+u" && ends) box[box.length - 1] = "";
          if (x === "backspace" && box.at(-1) === "") box.length > 1 ? box.pop() : (box = [""]);
        }
      },
    );
    calls.length = 0;
    await mgr.rewindAgy(s, s.list().filter((x: any) => x.kind === "user")[pick].id);
    assert.equal(at, pick);
    assert.equal(fills.length, 1);
    if (ends) assert.deepEqual([box, notices], [[""], []]);
    else assert.match(notices[0].text, /still in Antigravity's own input/);
  }
});

test("a model without efforts: the last one's isn't resumed with", () => {
  setKnownModels({ agy: agyModels(TABLE, {}) });
  const { mgr, s } = harness({ [L.effort]: "high" });
  hook({ session_id: "S1", conversation_id: "S1", model: { id: "gemini-pro-orchestrator" } });
  mgr.readSessionHook(s);
  assert.ok(!s.term.labels[L.effort]);
  setKnownModels(undefined);
});

test("a slow agy list holds the others a moment only", async () => {
  const never = new Promise<string>(() => {});
  assert.equal(await unheld(Promise.resolve(), never, 10, () => "last"), "last");
  assert.equal(await unheld(new Promise((r) => setTimeout(r, 30)), Promise.resolve("now"), 0, () => "last"), "now");
});

test("as the real CLI runs: a cancelled call isn't done, a plan's first message has no /plan, signing in for a moment isn't a question", () => {
  const call = says(1, "", { tool_calls: [{ name: "run_command", args: { CommandLine: "sleep 45", toolSummary: "Sleep" } }] });
  const { rows } = chat([user(0, "/plan Add a page"), call, step(2, "GENERIC", { status: "CANCELED", content: "Created At: 2026-12-26T02:47:15+09:00\nCompleted At: 2026-12-26T02:47:21+09:00\nStep was canceled" })]);
  assert.deepEqual(brief(rows), ["user: Add a page", "error Sleep"]);
  assert.equal(rows[1].result, "Stopped");
  const { mgr, s } = harness();
  const view = (o: object, ago: number) => ((s.term.status = o), (s.term.status_ms = Date.now() - ago), mgr.viewState(s));
  assert.equal(view({ state: "blocked", msg: "Sign in required" }, 200), "starting");
  assert.equal(view({ state: "blocked", msg: "Sign in required" }, 9000), "blocked", "it stays: the user has to");
  assert.equal(view({ state: "blocked", msg: "Approve Bash: ls" }, 200), "blocked");
});
