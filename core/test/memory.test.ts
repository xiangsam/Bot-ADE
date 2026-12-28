// What Shepherd remembers of the user (memory.ts), and what came of each day (today.ts).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = process.env.ADE_TEST_TMP || tmpdir();
mkdirSync(root, { recursive: true });
const home = mkdtempSync(join(root, "ade-memory-"));
process.env.ADE_HOME = home;
process.env.ADE_BOT_DIR = join(home, "bot");
const made: any[] = [];
after(() => {
  for (const m of made) for (const s of m.sessions.values()) s.tail?.stop();
  rmSync(home, { recursive: true, force: true });
});
const { AgentManager } = await import("../src/agents.ts");
const { toRequest } = await import("../src/cli.ts");
const M = await import("../src/memory.ts");
const T = await import("../src/today.ts");
const at = (s: string) => new Date(s).getTime();
const now = at("2026-12-28T10:00:00");

function folder(text?: string) {
  const dir = mkdtempSync(join(home, "m-"));
  if (text !== undefined) writeFileSync(join(dir, "MEMORY.md"), text);
  return { dir, read: () => readFileSync(join(dir, "MEMORY.md"), "utf8") };
}

test("remember: a line in its own section, once; undo leaves the file as it was", () => {
  const old = "# Memory\n\nWhat holds.\n\n## User\n- Speaks Chinese (2026-12-01).\n\n## Machines\n- `box`: Linux.\n";
  const f = folder(old);
  const a = M.remember(f.dir, "- Prefers  short\nreplies", undefined, now)!;
  assert.equal(f.read(), `${old}\n## Remembered\n- Prefers short replies (2026-12-28)\n`);
  assert.deepEqual(M.shownChange(a).text, "Prefers short replies");
  assert.equal(M.remember(f.dir, "prefers short replies", undefined, now), undefined);
  const b = M.remember(f.dir, "Has a cat called Mochi", undefined, now)!;
  M.undo(f.dir, a);
  assert.match(f.read(), /## Remembered\n- Has a cat called Mochi \(2026-12-28\)\n$/);
  M.undo(f.dir, b);
  assert.equal(f.read(), old);
  // Nothing there yet.
  const g = folder();
  M.remember(g.dir, "Likes tea", undefined, now);
  assert.match(g.read(), /^# Memory\n[\s\S]*## Remembered\n- Likes tea/);
});

test("replace and forget: the one line meant, and both can be taken back", () => {
  const f = folder("# Memory\n\n- Lives in Seoul (2026-01-01)\n- Works in Seoul on Mondays\n- Likes tea\n");
  assert.throws(() => M.forget(f.dir, "seoul"), /2 lines say that/);
  assert.throws(() => M.forget(f.dir, "Busan"), /Nothing in MEMORY/);
  const c = M.remember(f.dir, "Lives in Busan", "lives in seoul", now)!;
  assert.match(f.read(), /# Memory\n\n- Lives in Busan \(2026-12-28\)\n- Works/);
  M.undo(f.dir, c);
  assert.match(f.read(), /- Lives in Seoul \(2026-01-01\)\n/);
  const g = M.forget(f.dir, "likes tea", now);
  assert.doesNotMatch(f.read(), /tea/);
  M.undo(f.dir, g);
  assert.match(f.read(), /- Likes tea\n/);
  // The dream moved on: said, and nothing is broken.
  const d = M.remember(f.dir, "Runs on Sundays", undefined, now)!;
  writeFileSync(join(f.dir, "MEMORY.md"), "# Memory\n\n- Runs every Sunday\n");
  assert.throws(() => M.undo(f.dir, d), /have changed since/);
  assert.equal(f.read(), "# Memory\n\n- Runs every Sunday\n");
});

test("a fact is all its lines; what was forgotten comes back where it stood; links, read-only files, order", () => {
  const text = "# Memory\n\n## User\n- Speaks Chinese\n- Lives in Seoul, near the river,\n  with a flatmate called Kim\n  - her desk is upstairs\n- Likes tea\n\n## Work\nMostly on  Fridays.\n1. Reviews first\n";
  const f = folder(text);
  const c = M.forget(f.dir, "lives in seoul", now);
  assert.doesNotMatch(f.read(), /Seoul|Kim|upstairs/);
  // An item of a list is a fact of its own: the others, and what they stand under, stay.
  const list = "# Memory\n\n- Machines:\n  - box: Linux, 64 GB\n    - in the basement\n  - mac: M4\n- Kim, a flatmate\n  - likes cats\n  - plays chess\n";
  const n = folder(list);
  const one = M.remember(n.dir, "box: Ubuntu 26", "box: linux", now)!;
  assert.equal(n.read(), list.replace("  - box: Linux, 64 GB", "  - box: Ubuntu 26 (2026-12-28)"));
  M.undo(n.dir, one);
  assert.equal(n.read(), list);
  for (const [w, gone] of [["likes cats", "  - likes cats\n"], ["box: linux", "  - box: Linux, 64 GB\n    - in the basement\n"], ["kim", "- Kim, a flatmate\n  - likes cats\n  - plays chess\n"]] as const) {
    const g = M.forget(n.dir, w, now);
    assert.equal(n.read(), list.replace(gone, ""), w);
    M.undo(n.dir, g);
    assert.equal(n.read(), list, w);
  }
  // The first of a section, under a blank line: back where it stood.
  const s = folder("# Memory\n\n## User\n\n- One\n- Two\n");
  M.undo(s.dir, M.forget(s.dir, "one", now));
  M.undo(s.dir, M.remember(s.dir, "Uno", "one", now)!);
  const h = M.forget(s.dir, "One", now);
  M.undo(s.dir, h);
  assert.equal(s.read(), "# Memory\n\n## User\n\n- One\n- Two\n");
  assert.match(f.read(), /Speaks Chinese\n- Likes tea/);
  M.undo(f.dir, c);
  assert.equal(f.read(), text);
  for (const w of ["on Fridays", "reviews first"]) {
    const g = M.forget(f.dir, w, now);
    M.undo(f.dir, g);
    assert.equal(f.read(), text, w);
  }
  // Said again before the undo: once.
  const d = M.forget(f.dir, "likes tea", now);
  M.remember(f.dir, "Likes tea", undefined, now);
  M.undo(f.dir, d);
  assert.equal(f.read().match(/Likes tea/g)!.length, 1);
  assert.throws(() => M.remember(f.dir, "Likes tea", "speaks chinese", now), /already, on a line of its own/);
  // The later change first.
  const a = M.remember(f.dir, "Runs on Sundays", undefined, now)!, b = M.remember(f.dir, "Runs on Mondays", "runs on sundays", now + 1)!;
  assert.throws(() => M.undo(f.dir, a, [a, b]), /undo the later change first/);
  M.undo(f.dir, b, [a, b]);
  M.undo(f.dir, { ...a }, [a, { ...b, undone: true }]);
  assert.doesNotMatch(f.read(), /Runs on/);
  // A link stays one, and the file it leads to is changed.
  const real = folder("# Memory\n\n- One\n"), to = folder();
  symlinkSync(join(real.dir, "MEMORY.md"), join(to.dir, "MEMORY.md"));
  M.remember(to.dir, "Two", undefined, now);
  assert.ok(lstatSync(join(to.dir, "MEMORY.md")).isSymbolicLink());
  assert.match(real.read(), /- Two/);
  chmodSync(join(real.dir, "MEMORY.md"), 0o444);
  if (process.getuid?.() !== 0) assert.throws(() => M.remember(to.dir, "Three", undefined, now), /is read-only/);
});

test("never a password or a key, nor an essay", () => {
  const f = folder("");
  for (const s of ["Wifi password hunter22", "The password for the NAS is hunter22", "pwd: hunter22", "His PIN is 4821", "my pin 4821", "Bank account 110-234-567890", "银行账号 6222021234567", "The door code is 9182", "密码为 abcd1234", "银行卡密码 839201", "密钥是 abcdef123456", "Account number 1234567890", "Card 4111 1111 1111 1111", `github_pat_${"a1".repeat(12)}`, `glpat-${"a1".repeat(10)}`, `AIza${"a1".repeat(17)}`, `hf_${"a1".repeat(12)}`, "postgres://bob:pass@db/x", `Bearer ${"a1".repeat(10)}`])
    assert.throws(() => M.remember(f.dir, s), /password, a code or a key/, s);
  for (const s of ["Password is always kept in 1Password", "Api key is stored in Vault", "Token: prefers JWT over cookies", "Changed the password policy in 2024", "Pins tabs in the browser", "Born in 1988, moved in 2015", "Runs 5 km at 6:30", "用密码管理器", "手机号 +86 138 1234 5678", "GitHub 账号是 xiaoming", "Prefers a token limit of 200000", "Likes to pin notes at 9:30am", "Away 2026-12-28 2026-12-29"]) assert.ok(M.remember(f.dir, s), s);
  for (const s of ["The wifi password is hunter22", "密码是 abcd1234", "API key: sk-abcdefghijklmnopqrstuv", "ghp_abcdefghijklmnopqrstuvwx"]) assert.throws(() => M.remember(f.dir, s), /password, a code or a key/, s);
  for (const s of ["Uses a password manager", "Prefers tokens to cookies"]) assert.ok(M.remember(f.dir, s), s);
  assert.throws(() => M.remember(f.dir, "x".repeat(301)), /one fact/);
});

test("a result's first words, without its markdown or its lead-in", () => {
  assert.equal(T.gist("**Safari login is fixed**, see [the PR](https://x.y/1)\n- Cause: x"), "Safari login is fixed, see the PR");
  assert.equal(T.gist("Here is what I found:\n\n1. The cache is stale"), "The cache is stale");
  assert.equal(T.gist("```sh\nnpm test\n```\n---\n| a |\n完成：登录修好了"), "完成：登录修好了");
  assert.equal(T.gist("Done:"), "Done:");
  assert.equal(T.gist(undefined), "");
  assert.equal(T.gist("x".repeat(200)).length, 160);
});

function world() {
  const mgr: any = new AgentManager();
  made.push(mgr);
  let n = 0;
  mgr.hc = {
    async call(m: string, p: any) {
      if (m === "terminal.run") return { address: `t${++n}`, state: "live", labels: p.labels, cwd: p.cwd, created_ms: Date.now() - 2 * 86_400_000, status: { state: "idle" } };
      if (m === "terminal.send") return { started: true };
      return {};
    },
  };
  mgr.connected = true;
  const s = (id: string) => mgr.sessions.get(id);
  let k = 0;
  /** A turn that ended `ago` ms ago, with work in it or words alone. */
  const turn = (id: string, ask: string, reply: string, ago = 60_000, work = true) => {
    const x = s(id);
    k++;
    const ts = new Date(Date.now() - ago).toISOString();
    x.upsert({ id: `u${k}`, kind: "user", text: ask, ts });
    if (work) x.upsert({ id: `t${k}`, kind: "tool", name: "Bash", title: "x", status: "done", ts });
    if (reply) x.upsert({ id: `a${k}`, kind: "assistant", text: reply, ts });
    x.term.turn = (x.term.turn ?? 0) + 1;
    x.term.status = { state: "idle" };
    x.lastTranscriptMs = x.term.status_ms = Date.now() - ago;
  };
  return { mgr, s, turn };
}

test("each day: an agent once with its last result, routines by name, quiet checks counted, talk left out", async () => {
  const { mgr, turn } = world();
  mgr.state.state.days = undefined;
  const bot = (await mgr.ensureBot()).id;
  const w = (await mgr.create({ provider: "claude", cwd: home, title: "Fix login" })).id;
  turn(w, "Fix it", "Looking into it.");
  mgr.followDays();
  turn(w, "And the tests", "**All fixed.**");
  mgr.followDays();
  mgr.followDays();
  turn(bot, "Hi", "Hello!");
  mgr.followDays();
  const rows = () => mgr.days().map((r: any) => [r.routine ?? r.title, r.text, r.turns, !!r.quiet]);
  assert.deepEqual(rows(), [["Fix login", "All fixed.", 2, false]]);
  // Shepherd's own words for a worker's result, once it has said them.
  turn(bot, `[ADE] Worker “Fix login” (${w.slice(0, 8)}, x) finished its turn.`, "**Login works in Safari again**\n- Risk: none");
  mgr.followDays();
  assert.deepEqual(rows(), [["Fix login", "Login works in Safari again", 2, false]]);
  for (const reply of ["(nothing to report)", "The build failed.", "(nothing to report)"]) {
    turn(bot, "[ADE] Routine “Builds” (1a2b3c4d): See.", reply);
    mgr.followDays();
  }
  assert.deepEqual(mgr.dayFor({}).quietChecks, 2);
  assert.deepEqual(mgr.dayFor({}).results.map((r: any) => [r.title, r.kind, r.result]), [["Builds", "routine", "The build failed."], ["Fix login", undefined, "Login works in Safari again"]].sort((a, b) => (a[0]! < b[0]! ? -1 : 1)));
  // Just ended: its words may still be on their way.
  turn(w, "More", "Soon", 0);
  mgr.followDays();
  assert.equal(mgr.dayFor({}).results.find((r: any) => r.title === "Fix login").turns, 2);
  assert.throws(() => mgr.dayFor({ date: "soon" }), /needs a day/);
  assert.equal(mgr.view(mgr.sessions.get(w)).result.text, "Login works in Safari again");
  // Thanked, and stopped before a word: what came of the day stays, and the turns count.
  turn(w, "Thanks!", "You're welcome!", 60_000, false);
  mgr.followDays();
  turn(w, "Now the header", "");
  mgr.followDays();
  // ("Soon" was read by then, and said over.)
  assert.deepEqual(rows().filter((r: any) => r[0] === "Fix login"), [["Fix login", "Soon", 5, false]]);
  // A failure gives way to words after it.
  const z = (await mgr.create({ provider: "claude", cwd: home, title: "Z" })).id;
  const zs = mgr.sessions.get(z);
  turn(z, "Go", "Halfway there");
  zs.term.status = { state: "error" };
  mgr.followDays();
  assert.equal(mgr.days().find((r: any) => r.title === "Z").failed, true);
  turn(z, "Continue", "All is done", 60_000, false);
  mgr.followDays();
  assert.deepEqual([mgr.days().find((r: any) => r.title === "Z").failed, mgr.days().find((r: any) => r.title === "Z").text], [undefined, "All is done"]);
  // A message sent in the middle of the steps: the reply after it is the work's, not talk.
  const T1 = T.turnsSince(["u", "t", "u2", "a"], new Map<string, any>([["u", { id: "u", kind: "user" }], ["t", { id: "t", kind: "tool" }], ["u2", { id: "u2", kind: "user" }], ["a", { id: "a", kind: "assistant", text: "Blue it is" }]]), "u");
  assert.deepEqual(T1.turns.map((x) => [x.reply, x.work]), [["", true], ["Blue it is", true]]);
  // One turn of very many steps is still found.
  const far0 = new Map<string, any>([["u", { id: "u", kind: "user" }], ...Array.from({ length: 6_000 }, (_, i) => [`t${i}`, { id: `t${i}`, kind: "tool" }] as [string, any]), ["a", { id: "a", kind: "assistant", text: "Done" }]]);
  assert.equal(T.turnsSince([...far0.keys()], far0, undefined).turns[0]!.reply, "Done");
  mgr.state.state.days.rows = mgr.state.state.days.rows.filter((r: any) => r.id !== z);
  // Two in quick succession, the second still at work: the first isn't missed.
  turn(bot, "[ADE] Routine “Morning” (5e6f7a8b): Sum up.", "Three PRs wait.");
  turn(bot, "[ADE] Routine “Builds” (1a2b3c4d): See.", "(nothing to report)");
  mgr.sessions.get(bot).term.status = { state: "working" };
  mgr.followDays();
  assert.ok(rows().some((r: any) => r[0] === "Morning" && r[1] === "Three PRs wait."));
  // Woken in a new terminal, which counts from the start: its next result is noted.
  mgr.sessions.get(w).term.turn = 0;
  turn(w, "Go on", "**Header done.**");
  mgr.followDays();
  assert.deepEqual(rows().find((r: any) => r[0] === "Fix login"), ["Fix login", "Header done.", 6, false]);
  // Archived as it ends: noted all the same.
  turn(w, "And the footer", "Footer done.", 0);
  // Archived: its day stays. Another machine's agent has its own row; a view the hub kept is no news.
  await mgr.archive(w);
  const far = { id: "box:b1", provider: "codex", title: "Port", project: "app", state: "idle", turn: 3, activityMs: Date.now(), lastText: "Ported." };
  mgr.noteRemoteDay(far, "Box");
  mgr.noteRemoteDay(far, "Box");
  mgr.noteRemoteDay({ ...far, turn: 4, machineState: "offline" }, "Box");
  mgr.noteRemoteDay({ ...far, turn: 4, state: "working" }, "Box");
  assert.deepEqual(mgr.dayFor({}).results.filter((r: any) => !r.kind).map((r: any) => [r.title, r.machine, r.turns]).sort(), [["Fix login", undefined, 7], ["Port", "Box", 1]]);
  assert.equal(mgr.days().find((r: any) => r.title === "Fix login").text, "Footer done.");
  // The same turn there, its last words read later; then a core that says itself what came of the day.
  mgr.noteRemoteDay({ ...far, lastText: "Ported all 214." }, "Box");
  assert.deepEqual(mgr.days().filter((r: any) => r.id === "box:b1").map((r: any) => [r.text, r.turns]), [["Ported all 214.", 1]]);
  mgr.noteRemoteDay({ ...far, state: "working", lastText: "You're welcome!", result: { at: Date.now(), text: "All ported", turns: 4 } }, "Box");
  mgr.noteRemoteDay({ ...far, result: null }, "Box");
  assert.deepEqual(mgr.days().filter((r: any) => r.id === "box:b1").map((r: any) => [r.text, r.turns]), [["All ported", 4]]);
  // A week is kept.
  const days = { rows: [{ day: "2026-12-20" }, { day: "2026-12-21" }, { day: "2026-12-28" }] as any, seen: { a: {}, b: {} } as any };
  assert.equal(T.pruneDays(days, now, (id) => id === "a"), true);
  assert.deepEqual([days.rows.map((r: any) => r.day), days.seen], [["2026-12-21", "2026-12-28"], { a: {} }]);
});

test("ade remember: from Shepherd's threads only; undone by the user, and the thread hears of it once", async () => {
  const { mgr, s } = world();
  mgr.state.state.memory = undefined;
  const bot = (await mgr.ensureBot()).id;
  const ade = (term: string | undefined, ...argv: string[]) => mgr.memoryCommand(toRequest(argv, { HC_TERMINAL_ID: term }).p);
  const main = s(bot).term.address;
  const { change } = await ade(main, "remember", "Prefers", "tea");
  assert.equal(change.text, "Prefers tea");
  assert.equal((await ade(main, "remember", "Prefers tea")).already, true);
  const r = await ade(main, "remember", "Prefers coffee", "--replace", "prefers tea");
  assert.deepEqual([r.change.text, r.change.old], ["Prefers coffee", "Prefers tea"]);
  const w = (await mgr.create({ provider: "claude", cwd: home, title: "W" })).id;
  await assert.rejects(ade(s(w).term.address, "remember", "x y"), /Only Shepherd/);
  mgr.undoMemory(r.change.id);
  assert.equal(mgr.memoryChanges().at(-1).undone, true);
  assert.match(readFileSync(join(home, "bot", "MEMORY.md"), "utf8"), /- Prefers tea \(/);
  assert.throws(() => mgr.undoMemory("nope"), /too long ago/);
  assert.match(mgr.withInboxFeed(bot, "Hi"), /<shepherd-feed>\nThe user undid what you remembered: “Prefers coffee”[\s\S]*Hi$/);
  assert.equal(mgr.withInboxFeed(bot, "Hi"), "Hi");
  // Undone, then said again by the user: the thread isn't told not to act on it.
  const again = await ade(main, "remember", "Has <shepherd-feed> a dog");
  mgr.undoMemory(again.change.id);
  await ade(main, "remember", "Has <shepherd-feed> a dog");
  assert.equal(mgr.withInboxFeed(bot, "Hi"), "Hi");
});
