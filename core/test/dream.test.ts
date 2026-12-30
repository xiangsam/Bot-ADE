// Shepherd's nightly dream: when it is due, waiting for the user to be away (and giving up after
// three hours), skipping a quiet night, the digest and its bound, the message left out of the
// chat, the copies of the memory (pruned, and put back when a dream cut a file), and dream.run on
// a manager over a fake herdr-core.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = process.env.ADE_TEST_TMP || tmpdir();
mkdirSync(root, { recursive: true });
const home = mkdtempSync(join(root, "ade-dream-"));
process.env.ADE_HOME = home;
process.env.ADE_BOT_DIR = join(home, "bot");
const made: any[] = [];
after(() => {
  for (const m of made) for (const s of m.sessions.values()) s.tail?.stop();
  rmSync(home, { recursive: true, force: true });
});

const D = await import("../src/dream.ts");
const { instructions } = await import("../src/bot.ts");
const { stripFeed } = await import("../src/agents.ts");

const at = (s: string) => new Date(s).getTime();
const on = { enabled: true, time: "03:00" };

test("the setting: on at 03:00 by default, a bad time falls back", () => {
  assert.deepEqual(D.dreamSetting(undefined), { enabled: true, time: "03:00" });
  assert.deepEqual(D.dreamSetting({ enabled: false, time: "4:30" }), { enabled: false, time: "04:30" });
  assert.equal(D.dreamSetting({ time: "25:00" }).time, "03:00");
});

test("due as a daily routine: once a night, a missed one the same day only, not while one is under way", () => {
  assert.equal(D.dreamDue(on, at("2026-12-18T02:59:00")), false);
  assert.equal(D.dreamDue(on, at("2026-12-18T03:00:30")), true);
  // Opened at 10:00 after missing it: the same day still.
  assert.equal(D.dreamDue(on, at("2026-12-18T10:00:00")), true);
  // Done (or skipped) tonight: not again.
  assert.equal(D.dreamDue({ ...on, last: { at: at("2026-12-18T03:01:00"), ok: true } }, at("2026-12-18T09:00:00")), false);
  assert.equal(D.dreamDue({ ...on, last: { at: at("2026-12-18T03:01:00"), ok: true, skipped: "quiet" } }, at("2026-12-18T09:00:00")), false);
  // Last night's, the next night: due again.
  assert.equal(D.dreamDue({ ...on, last: { at: at("2026-12-17T03:01:00"), ok: true } }, at("2026-12-18T03:00:10")), true);
  assert.equal(D.dreamDue({ ...on, enabled: false }, at("2026-12-18T03:00:30")), false);
  assert.equal(D.dreamDue({ ...on, pending: { id: "b", date: "2026-12-18", at: 0, turn: 0 } }, at("2026-12-18T03:00:30")), false);
});

test("away: 30 min without the user; else retry every 15 min, give up at 3 h", () => {
  const t = at("2026-12-18T03:00:30");
  assert.deepEqual(D.dreamStep(on, t, { lastUserActivity: 0 }), { do: "run" });
  assert.deepEqual(D.dreamStep(on, t, { lastUserActivity: t - 31 * 60_000 }), { do: "run" });
  // The user wrote 10 min ago: look again in 15.
  assert.deepEqual(D.dreamStep(on, t, { lastUserActivity: t - 10 * 60_000 }), { do: "wait", retryAt: t + D.RETRY_MS });
  // Shepherd is at work: the same.
  // Before the retry time: nothing.
  assert.deepEqual(D.dreamStep(on, t + 60_000, { lastUserActivity: 0, retryAt: t + D.RETRY_MS }), { do: "none" });
  assert.deepEqual(D.dreamStep(on, t + D.RETRY_MS, { lastUserActivity: 0, retryAt: t + D.RETRY_MS }), { do: "run" });
  // 06:00 and the user is still busy: no dream tonight.
  const late = at("2026-12-18T06:00:00");
  assert.deepEqual(D.dreamStep(on, late, { lastUserActivity: late - 60_000 }), { do: "skip", skipped: "busy" });
  // Not due: nothing to do.
  assert.deepEqual(D.dreamStep(on, at("2026-12-18T02:00:00"), { lastUserActivity: 0 }), { do: "none" });
});

test("the digest: threads newest first with their latest lines, then the workers; at most 3,000 characters", () => {
  const now = at("2026-12-18T03:00:00");
  const digest = D.dreamDigest(
    [
      { title: "Inbox", key: "inbox", activityMs: now - 5 * 3_600_000, messages: [{ role: "user", text: "<shepherd-feed>\nx\n</shepherd-feed>\n\nWhat's left on app?" }, { role: "assistant", text: "Two PRs." }] },
      { title: "app", key: "app", activityMs: now - 3_600_000, messages: [{ role: "user", text: "Merge it" }, { role: "assistant", text: "Merged\n\nthe login fix." }] },
    ],
    [{ title: "Fix login", project: "app", state: "idle", started: true, reply: "Done: tests pass." }],
  )!;
  const lines = digest.split("\n");
  assert.equal(lines[0], "Threads:");
  assert.match(lines[1], /^- #app \(thread=app, last 2026-12-18 02:00\)$/);
  assert.equal(lines[2], "  user: Merge it");
  assert.equal(lines[3], "  you: Merged the login fix.");
  assert.ok(digest.includes("  user: What's left on app?"), "the feed is left out");
  assert.ok(!digest.includes("shepherd-feed"));
  assert.ok(digest.includes("Workers:\n- “Fix login” (app): started, idle. Last: Done: tests pass."));
  assert.equal(D.dreamDigest([], []), null);
  // Many long threads: bounded, whole lines.
  const many = Array.from({ length: 60 }, (_, i) => ({ title: `t${i}`, key: `t${i}`, activityMs: now - i * 60_000, messages: [{ role: "user" as const, text: "u".repeat(900) }, { role: "assistant" as const, text: "a".repeat(900) }] }));
  const big = D.dreamDigest(many, [{ title: "w", state: "error", started: false }])!;
  assert.ok(big.length <= D.DIGEST_MAX, `${big.length}`);
  assert.ok(big.split("\n").every((l) => l.length <= 240));
});

test("the message: the digest between markers, then the rules; its row is a quiet note, not the user's words", () => {
  const msg = D.dreamMessage("2026-12-18", "Threads:\n- #app");
  assert.ok(msg.startsWith('<shepherd-dream date="2026-12-18">\nThreads:'));
  for (const s of ["MEMORY.md", "Leave PROJECTS.md alone", "Don't dispatch", "one line only", "Dreamt:"]) assert.ok(msg.includes(s), s);
  // A project's: its own section, and nothing else.
  const own = D.dreamMessage("2026-12-18", null, "app");
  for (const s of ["project “app”", "(## app)", "aren't yours", "Dreamt:"]) assert.ok(own.includes(s), s);
  assert.equal(D.isDreamText(msg), true);
  assert.equal(D.dreamDate(msg), "2026-12-18");
  assert.equal(D.isDreamText("Dream about <shepherd-dream>"), false);
  assert.match(D.dreamMessage("2026-12-18", null), /Nothing new since the last dream/);
  const row = stripFeed({ id: "u", kind: "user", text: msg, ts: "2026-12-18T03:00:00Z" });
  assert.deepEqual(row, { id: "u", kind: "user", text: "Nightly dream", dream: "2026-12-18", ts: "2026-12-18T03:00:00Z" });
  // The instructions say the same, for a dream the user asks for.
  const md = instructions("/home/ade/.ade/bin/ade");
  for (const s of ["## Dreaming", "<shepherd-dream>", "Dreamt:", "absolute dates", "Never edit CLAUDE.md", "secrets"]) assert.ok(md.includes(s), s);
});

test("the summary: one line, the first Dreamt:", () => {
  assert.equal(D.dreamSummary("Tidied.\n\nDreamt: merged 3 duplicate facts.\nDropped the old parser plan."), "merged 3 duplicate facts.");
  assert.equal(D.dreamSummary("Dreamt: 更新 PROJECTS.md\nDreamt: 补充 hot_graphv3"), "更新 PROJECTS.md");
  assert.equal(D.dreamSummary(`Dreamt: ${"x".repeat(400)}`)!.length, 160);
  assert.equal(D.dreamSummary("**Dreamt:** folded app's login work into one line."), "folded app's login work into one line.");
  assert.equal(D.dreamSummary("No summary here."), undefined);
  assert.equal(D.dreamSummary(undefined), undefined);
});

test("the safety net: copies kept 14 nights; a file emptied or cut by more than 80% is put back", () => {
  const dir = join(home, "net");
  mkdirSync(dir, { recursive: true });
  for (let i = 1; i <= 16; i++) mkdirSync(join(dir, ".dreams", `2026-11-${String(i).padStart(2, "0")}`), { recursive: true });
  writeFileSync(join(dir, "MEMORY.md"), `# Memory\n\n${"- a fact\n".repeat(50)}`);
  writeFileSync(join(dir, "PROJECTS.md"), "# Projects\n\n- app: login fix in flight\n");
  D.backupMemory(dir, "2026-12-18");
  const nights = readdirSync(join(dir, ".dreams")).sort();
  assert.equal(nights.length, 14);
  assert.equal(nights.at(-1), "2026-12-18");
  assert.equal(nights[0], "2026-11-04");
  assert.equal(readFileSync(join(dir, ".dreams", "2026-12-18", "MEMORY.md"), "utf8").length, readFileSync(join(dir, "MEMORY.md"), "utf8").length);
  // A fair rewrite stays.
  writeFileSync(join(dir, "PROJECTS.md"), "# Projects\n\n- app: done\n");
  writeFileSync(join(dir, "MEMORY.md"), `# Memory\n\n${"- a fact\n".repeat(20)}`);
  const copy = join(dir, ".dreams", "2026-12-18");
  assert.deepEqual(D.restoreShrunk(dir, copy), []);
  // Cut to almost nothing, or emptied: put back.
  writeFileSync(join(dir, "MEMORY.md"), "# Memory\n");
  writeFileSync(join(dir, "PROJECTS.md"), "  \n");
  assert.deepEqual(D.restoreShrunk(dir, copy), ["MEMORY.md", "PROJECTS.md"]);
  assert.match(readFileSync(join(dir, "PROJECTS.md"), "utf8"), /login fix in flight/);
  assert.equal(readFileSync(join(dir, "MEMORY.md"), "utf8").split("- a fact").length - 1, 50);
});

// ---- a manager over a fake herdr-core ---------------------------------------------------------

async function world() {
  const { AgentManager } = await import("../src/agents.ts");
  const mgr: any = new AgentManager();
  made.push(mgr);
  const typed: { terminal: string; text: string }[] = [];
  let n = 0;
  mgr.hc = {
    async call(m: string, p: any) {
      if (m === "terminal.run") return { address: `t${++n}`, state: "live", labels: p.labels, cwd: p.cwd, created_ms: Date.now() - 2 * 86_400_000, status: { state: "idle" } };
      if (m === "terminal.send") {
        typed.push({ terminal: p.terminal, text: p.text });
        return { started: true };
      }
      return {};
    },
  };
  mgr.connected = true;
  return { mgr, typed };
}

test("dream.run: a quiet night skips; with news, the memory is copied, the message goes, and the turn's end is checked", async () => {
  const { mgr, typed } = await world();
  const general = await mgr.ensureBot();
  const bot = process.env.ADE_BOT_DIR!;
  const now = Date.now();
  mgr.state.state.dream = { enabled: true, time: "03:00", since: now - 60_000 };
  // Nothing since the last dream: no turn, skipped quiet (the nightly pass, not Dream Now).
  const quiet = await mgr.runDream(now);
  assert.deepEqual(quiet, { at: now, ok: true, skipped: "quiet" });
  assert.equal(typed.length, 0);
  // The main chat talked: the night has news.
  const s = mgr.sessions.get(general.id);
  s.term.status_ms = now;
  s.upsert({ id: "u1", kind: "user", text: "Keep replies short", ts: new Date(now - 1000).toISOString() });
  s.upsert({ id: "r1", kind: "assistant", text: "Will do.", ts: new Date(now - 500).toISOString() });
  writeFileSync(join(bot, "MEMORY.md"), `# Memory\n\n${"- The user likes short replies.\n".repeat(20)}`);
  mgr.state.state.dream.last = undefined;
  const last = await mgr.runDream(now + 1000);
  assert.equal(last.ok, true);
  const sent = typed.find((t) => t.text.startsWith("<shepherd-dream"));
  assert.ok(sent, JSON.stringify(typed));
  assert.equal(sent!.terminal, mgr.sessions.get(general.id).term.address);
  assert.match(sent!.text, /user: Keep replies short/);
  assert.match(sent!.text, /you: Will do\./);
  const date = D.localDate(now + 1000);
  assert.ok(existsSync(join(bot, ".dreams", date, "MEMORY.md")));
  assert.equal(mgr.dream().running, true);
  await assert.rejects(mgr.runDream(now + 2000), /dreaming already/);
  // The turn: at work, then done, with the memory cut to nothing. The tick ends it and puts it back.
  const g = mgr.sessions.get(general.id);
  g.term.status = { state: "working" };
  await mgr.tickDream(now + 30_000);
  assert.equal(mgr.dream().running, true);
  g.term.status = { state: "idle" };
  g.term.turn = (g.term.turn ?? 0) + 1;
  const says = (id: string, text: string, at: number) => g.upsert({ id, kind: "assistant", text, ts: new Date(at).toISOString() });
  says("n1", "Rewrote the memory.\n\nDreamt: folded the login fix into one line.", now + 40_000);
  writeFileSync(join(bot, "MEMORY.md"), "");
  await mgr.tickDream(now + 60_000);
  const after = mgr.dream();
  assert.equal(after.running, false);
  assert.equal(after.last.ok, false);
  assert.match(after.last.error, /MEMORY\.md shrank too much; restored/);
  assert.equal(after.last.summary, "folded the login fix into one line.");
  assert.match(readFileSync(join(bot, "MEMORY.md"), "utf8"), /likes short replies/);
  // Put back: what it learned is lost, so the next one goes through this day again.
  assert.equal(mgr.state.state.dream.since, now - 60_000);
  // One that ends without its "Dreamt:" line did nothing either (another night's doesn't count); one that
  // has it moves on, also when a worker's note was answered after it.
  for (const [k, said, since] of [[1, "API error", now - 60_000], [2, "Dreamt: noted the fix.", now + 260_000]] as const) {
    await mgr.runDream(now + k * 100_000);
    g.term.status = { state: "working" };
    await mgr.tickDream(now + k * 100_000 + 30_000);
    g.term.status = { state: "idle" };
    says(`k${k}`, said, now + k * 100_000 + 40_000);
    says(`w${k}`, "Merged.", now + k * 100_000 + 50_000);
    await mgr.tickDream(now + k * 100_000 + 60_000);
    assert.equal(mgr.dream().last.ok, k === 2);
    assert.equal(mgr.state.state.dream.since, since);
  }
  // The thread read and search leave the dream's digest out.
  g.upsert({ id: "d1", kind: "user", text: sent!.text, ts: new Date(now + 1000).toISOString() });
  const read = mgr.readThread("inbox");
  assert.ok(read.messages.every((m: any) => !m.text.includes("shepherd-dream")));
  assert.ok((await mgr.search("This is your nightly dream")).every((h: any) => h.id !== general.id));
});

test("dream.set and dream.get; the tick waits for the user to be away", async () => {
  const { mgr, typed } = await world();
  mgr.state.state.dream = undefined;
  await mgr.ensureBot();
  assert.deepEqual(mgr.setDream({ time: "4:15" }).time, "04:15");
  assert.throws(() => mgr.setDream({ time: "noon" }), /like 03:00/);
  assert.equal(mgr.setDream({ enabled: false }).enabled, false);
  assert.equal(mgr.dream().next, undefined);
  mgr.setDream({ enabled: true, time: "03:00" });
  assert.ok(mgr.dream().next > Date.now());
  // Due today (as of 03:00), the user typed a minute ago: it waits, and gives up after 3 h.
  const t = new Date();
  t.setHours(3, 5, 0, 0);
  mgr.noteUserActivity(t.getTime() - 60_000);
  await mgr.tickDream(t.getTime());
  assert.equal(mgr.dream().last, undefined);
  const late = t.getTime() + 3 * 3_600_000;
  mgr.noteUserActivity(late - 60_000);
  await mgr.tickDream(late);
  assert.equal(mgr.dream().last.skipped, "busy");
  assert.equal(typed.length, 0);
});

test("a night: the main chat, then each project's thread with news tidies its own section; none of it is news", async () => {
  const { mgr, typed } = await world();
  const bot = process.env.ADE_BOT_DIR!;
  const general = await mgr.ensureBot();
  const now = Date.now();
  const iso = (ms: number) => new Date(ms).toISOString();
  mgr.state.state.dream = { enabled: true, time: "03:00", since: now - 60_000 };
  const thread = async (project: string, news: boolean) => {
    const id = (await mgr.createThread({ project })).id;
    const s = mgr.sessions.get(id);
    s.term.status_ms = now;
    if (news) {
      s.upsert({ id: `${project}-u`, kind: "user", text: "Which export?", ts: iso(now - 1000) });
      s.upsert({ id: `${project}-r`, kind: "assistant", text: "Option A: CSV\nOption B: JSON\n\nWhich one do you want?", ts: iso(now - 500) });
    }
    return s;
  };
  const app = await thread("app", true);
  const web = await thread("web", true);
  await thread("quiet", false);
  await thread("off", true);
  mgr.setDream({ project: "off", enabled: false });
  assert.deepEqual(mgr.dream().projects.map((p: any) => [p.project, p.on]).sort(), [["app", true], ["off", false], ["quiet", true], ["web", true]]);
  const line = "- a decision that stays\n";
  const notes = `# Projects\n\n## app\n\n${line.repeat(60)}\n## web\n\n${line.repeat(60)}`;
  writeFileSync(join(bot, "PROJECTS.md"), notes);
  writeFileSync(join(bot, "MEMORY.md"), "# Memory\n");
  const asks = mgr.view(app).asks;
  assert.ok(asks, "the question before the dream is open");

  await mgr.startNight(now);
  // The main chat had nothing new: straight on to the projects, one at a time.
  assert.equal(mgr.dream().last.skipped, "quiet");
  const dreams = () => typed.filter((t) => t.text.startsWith("<shepherd-dream"));
  assert.equal(dreams().length, 1);
  assert.equal(dreams()[0]!.terminal, app.term.address);
  assert.match(dreams()[0]!.text, /project “app”[\s\S]*this project's section only/);
  await mgr.tickDream(now + 1000);
  assert.equal(dreams().length, 1, "web waits: they share the file");
  // Its turn: what it does and says is the dream's.
  const turn = (s: any, k: string, said: string, at: number) => {
    s.term.status = { state: "working" };
    s.upsert({ id: `${k}-d`, kind: "user", text: dreams().at(-1)!.text, ts: iso(at) });
    s.upsert({ id: `${k}-t`, kind: "tool", name: "Edit", title: "Edit PROJECTS.md", status: "done", ts: iso(at + 1000) });
    s.upsert({ id: `${k}-s`, kind: "assistant", text: said, ts: iso(at + 2000) });
  };
  turn(app, "app", "Dreamt: folded the exports.", now + 2000);
  await mgr.tickDream(now + 5000);
  app.term.status = { state: "done" };
  app.term.turn = (app.term.turn ?? 0) + 1;
  await mgr.tickDream(now + 6000);
  const own = () => Object.fromEntries(mgr.dream().projects.map((p: any) => [p.project, p.last]));
  assert.deepEqual([own().app.ok, own().app.summary], [true, "folded the exports."]);
  // No news: not unread, the last reply is still the one to the user, and its question still waits.
  const v = mgr.view(app);
  assert.deepEqual([v.hush, v.asks], ["quiet", asks]);
  assert.match(v.lastText, /Option A/);
  assert.deepEqual(app.list().slice(-2).map((x: any) => !!x.dream), [true, true]);
  assert.ok(mgr.readThread("app").messages.every((m: any) => !/Dreamt|shepherd-dream/.test(m.text)));
  assert.ok((await mgr.search("folded the exports")).length === 0);

  // web next; busy when its time comes: looked at again, and it loses its section: put back.
  web.term.status = { state: "working" };
  await mgr.tickDream(now + 7000);
  assert.equal(dreams().length, 1);
  web.term.status = { state: "idle" };
  await mgr.tickDream(now + 8000);
  assert.equal(dreams().at(-1)!.terminal, web.term.address);
  turn(web, "web", "Dreamt: tidied.", now + 9000);
  await mgr.tickDream(now + 12_000);
  writeFileSync(join(bot, "PROJECTS.md"), notes.slice(0, notes.indexOf("## web")));
  web.term.status = { state: "idle" };
  web.term.turn = (web.term.turn ?? 0) + 1;
  await mgr.tickDream(now + 13_000);
  assert.equal(own().web.ok, false);
  assert.match(own().web.error, /PROJECTS\.md shrank too much; restored/);
  assert.equal(readFileSync(join(bot, "PROJECTS.md"), "utf8"), notes);
  // The night is over: neither the quiet project nor the one turned off was asked.
  await mgr.tickDream(now + 14_000);
  assert.equal(dreams().length, 2);
  assert.equal(mgr.state.state.dream.night, undefined);
  assert.equal(general.id, mgr.bot().id);
  // One alone, asked for by the user, also with nothing new.
  await mgr.dreamNow("quiet");
  assert.match(dreams().at(-1)!.text, /project “quiet”/);
  await assert.rejects(mgr.dreamNow("nowhere"), /dreaming already|no thread/);
});

test("a reply not read yet stays marked when a dream comes after it", async () => {
  const { mgr } = await world();
  mgr.state.state.dream = undefined;
  const s = mgr.sessions.get((await mgr.createThread({ project: "keep" })).id);
  s.upsert({ id: "u", kind: "user", text: "Ship it", ts: new Date().toISOString() });
  s.upsert({ id: "r", kind: "assistant", text: "Shipped.", ts: new Date().toISOString() });
  s.term.turn = 3;
  s.term.status = { state: "done" };
  assert.equal(mgr.view(s).unread, true);
  await mgr.dreamNow("keep");
  s.term.turn = 4;
  s.upsert({ id: "d", kind: "user", text: D.dreamMessage("2026-12-18", null, "keep"), ts: new Date().toISOString() });
  s.upsert({ id: "x", kind: "assistant", text: "Dreamt: nothing.", ts: new Date().toISOString() });
  assert.equal(mgr.view(s).unread, true);
  // Read, then another dream: nothing new.
  mgr.markSeen(s.id);
  assert.equal(mgr.view(s).unread, false);
  s.term.turn = 5;
  s.upsert({ id: "d2", kind: "user", text: D.dreamMessage("2026-12-19", null, "keep"), ts: new Date().toISOString() });
  assert.equal(mgr.view(s).unread, false);
});

test("a dream ends with its line: a command or a background task's turn after it is a reply like any other", async () => {
  const { mgr } = await world();
  mgr.state.state.dream = undefined;
  const s = mgr.sessions.get((await mgr.createThread({ project: "later" })).id);
  const ts = (n: number) => new Date(Date.now() + n * 1000).toISOString();
  const dream = (id: string, n: number) => {
    s.upsert({ id, kind: "user", text: D.dreamMessage("2026-12-18", null, "later"), ts: ts(n) });
    s.upsert({ id: `${id}t`, kind: "thinking", text: "Hm", ts: ts(n + 1) });
    s.upsert({ id: `${id}r`, kind: "assistant", text: "Dreamt: tidied.", ts: ts(n + 2) });
  };
  s.term.status = { state: "done" };
  dream("a", 0); // (its line at 2 s)
  s.term.turn = 1;
  assert.deepEqual([mgr.view(s).hush, mgr.view(s).dreams, mgr.view(s).unread], ["quiet", true, false]);
  // Woken by a task of its own: no message comes before its words.
  s.upsert({ id: "woke", kind: "assistant", text: "The build passed.", ts: ts(45) });
  s.term.turn = 2;
  assert.deepEqual([mgr.view(s).hush, mgr.view(s).dreams, mgr.view(s).unread, mgr.view(s).lastText], [undefined, undefined, true, "The build passed."]);
  assert.ok(mgr.readThread("later").messages.some((m: any) => m.text === "The build passed."));
  // A dream without its line, then a command.
  mgr.markSeen(s.id);
  s.upsert({ id: "b", kind: "user", text: D.dreamMessage("2026-12-19", null, "later"), ts: ts(60) });
  s.upsert({ id: "cmd", kind: "command", text: "/review the plan", ts: ts(70) });
  s.upsert({ id: "cr", kind: "assistant", text: "Two gaps.", ts: ts(80) });
  s.term.turn = 3;
  assert.deepEqual([s.items.get("cmd").dream, s.items.get("cr").dream, mgr.view(s).unread], [undefined, undefined, true]);
});

test("the phone hears nothing of a dream: not its question again, nor its failure", async () => {
  const { markOf, noteFor } = await import("../src/remote/push/news.ts");
  const ctx = { managed: () => false, machine: () => "", now: Date.now() };
  const t = { id: "t", title: "app", provider: "claude", role: "bot", thread: { kind: "project" } };
  const open = markOf({ ...t, state: "done", asks: "t:1" });
  for (const state of ["working", "done", "error", "idle"]) {
    const a = { ...t, state, asks: "t:1", hush: "quiet", dreams: true };
    assert.equal(markOf(a), open, state);
    assert.equal(noteFor(a, open, undefined, ctx), undefined);
    const quiet = { ...a, asks: undefined };
    assert.equal(noteFor(quiet, "done", undefined, ctx), undefined);
  }
  // It asks for something itself: that is for the user.
  assert.equal(noteFor({ ...t, state: "blocked", dreams: true, prompt: { question: "Run this command?" } }, "done", undefined, ctx)?.kind, "needs");
});

test("the night: turned off it ends; one at work past its time isn't overtaken; a copy from the version before still counts", async () => {
  const { mgr, typed } = await world();
  const bot = process.env.ADE_BOT_DIR!;
  const now = Date.now();
  mgr.state.state.dream = undefined;
  const ids: Record<string, any> = {};
  for (const project of ["da", "db"]) {
    const s = (ids[project] = mgr.sessions.get((await mgr.createThread({ project })).id));
    s.term.status_ms = now;
    s.upsert({ id: `${project}u`, kind: "user", text: "Go", ts: new Date(now - 1000).toISOString() });
  }
  const dreams = () => typed.filter((t) => t.text.startsWith("<shepherd-dream"));
  await mgr.startNight(now);
  while (mgr.dream().running && !dreams().some((t) => t.terminal === ids.da.term.address)) {
    const s = mgr.sessions.get(mgr.state.state.dream.pending.id);
    s.term.turn = (s.term.turn ?? 0) + 1;
    await mgr.tickDream(now + 1000);
    await mgr.tickDream(now + 1000);
  }
  const sent = dreams().length;
  ids.da.term.status = { state: "working" };
  await mgr.tickDream(now + 40 * 60_000);
  await mgr.tickDream(now + 41 * 60_000);
  assert.equal(dreams().length, sent, "db waits while da still writes");
  ids.da.term.status = { state: "idle" };
  mgr.setDream({ enabled: false });
  await mgr.tickDream(now + 42 * 60_000);
  await mgr.tickDream(now + 43 * 60_000);
  assert.equal(dreams().length, sent, "turned off: db isn't asked");
  assert.equal(mgr.state.state.dream.night, undefined);
  // Pending from before the update: its copy is the night's.
  mgr.setDream({ enabled: true });
  const { rmSync } = await import("node:fs");
  rmSync(join(bot, ".dreams", "before"), { recursive: true, force: true });
  mkdirSync(join(bot, ".dreams", "2026-12-18"), { recursive: true });
  writeFileSync(join(bot, ".dreams", "2026-12-18", "MEMORY.md"), "# Memory\n\n- likes tea\n");
  writeFileSync(join(bot, "MEMORY.md"), "");
  mgr.state.state.dream.pending = { id: ids.da.id, date: "2026-12-18", at: now, turn: -1 };
  await mgr.tickDream(now + 60_000);
  assert.match(readFileSync(join(bot, "MEMORY.md"), "utf8"), /likes tea/);
});

test("only a lost section comes back: what others wrote meanwhile stays, and a short one may be folded", async () => {
  const { restoreSections } = await import("../src/notes.ts");
  const dir = join(home, "sections");
  const from = join(dir, "from");
  mkdirSync(from, { recursive: true });
  const long = "- a long decision\n".repeat(80);
  writeFileSync(join(from, "PROJECTS.md"), `# Projects\n\n## fa\n\n${"- finished work, told at length. ".repeat(12)}\n\n## fb\n\n- b\n\n## fc\n\n${long}`);
  // fa folded its short section, fb was written to, fc is whole: nothing comes back.
  const tidy = `# Projects\n\n## fa\n\n- Login fix shipped\n\n## fb\n\n- b\n- Postgres\n\n## fc\n\n${long}`;
  writeFileSync(join(dir, "PROJECTS.md"), tidy);
  assert.deepEqual(restoreSections(dir, from, ["fa", "fb", "fc"], "fa"), []);
  assert.equal(readFileSync(join(dir, "PROJECTS.md"), "utf8"), tidy);
  // fc lost nearly all, fa is gone: those two alone.
  writeFileSync(join(dir, "PROJECTS.md"), "# Projects\n\n## fb\n\n- b\n- Postgres\n\n## fc\n\n- x\n");
  assert.deepEqual(restoreSections(dir, from, ["fa", "fb", "fc"], "fc"), ["fa", "fc"]);
  const text = readFileSync(join(dir, "PROJECTS.md"), "utf8");
  assert.match(text, /- Postgres/);
  assert.match(text, /## fa\n\n- finished work/);
  assert.ok(text.includes(long.trim()));
  // Another's shortened section is that thread's own doing.
  writeFileSync(join(dir, "PROJECTS.md"), text.replace(long.trim(), "- x"));
  assert.deepEqual(restoreSections(dir, from, ["fa", "fb", "fc"], "fb"), []);
});

test("a turn's clock goes on after a permission prompt, and never starts from an older turn's message", async () => {
  const { mgr } = await world();
  const s = mgr.sessions.get((await mgr.createThread({ project: "clock" })).id);
  const min = 60_000;
  const now = Date.now();
  s.upsert({ id: "u", kind: "user", text: "Go", ts: new Date(now - 10 * min).toISOString() });
  s.restedAt = now - 11 * min;
  const since = (state: string) => ((s.term.status = { state }), mgr.view(s).workingSinceMs);
  assert.equal(since("working"), now - 10 * min);
  assert.equal(since("blocked"), undefined);
  assert.equal(since("working"), now - 10 * min);
  // At rest, then at work before the new message is read: from now, not from ten minutes ago.
  since("done");
  assert.ok(since("working")! >= now);
});

test("dreaming from the moment it is sent: nothing told twice while its message isn't read yet", async () => {
  const { markOf } = await import("../src/remote/push/news.ts");
  const { mgr } = await world();
  mgr.state.state.dream = undefined;
  const s = mgr.sessions.get((await mgr.createThread({ project: "gap" })).id);
  const ts = (ms: number) => new Date(Date.now() + ms).toISOString();
  s.upsert({ id: "u", kind: "user", text: "Which export?", ts: ts(-60_000) });
  s.upsert({ id: "r", kind: "assistant", text: "Option A: CSV\nOption B: JSON\n\nWhich one do you want?", ts: ts(-50_000) });
  s.term.turn = 1;
  s.term.status = { state: "done" };
  const open = markOf(mgr.view(s));
  assert.match(open, /^needs:/);
  await mgr.dreamNow("gap");
  s.term.status = { state: "working" };
  assert.equal(mgr.view(s).dreams, true);
  assert.equal(markOf(mgr.view(s)), open);
  // The user writes meanwhile: that turn is theirs.
  s.upsert({ id: "u2", kind: "user", text: "CSV", ts: ts(5_000) });
  assert.equal(mgr.view(s).dreams, undefined);
  assert.equal(markOf(mgr.view(s)), "busy");
});

test("a dream's rows: its line said twice around an edit; a failure or a stop ends it too", async () => {
  const { mgr } = await world();
  mgr.state.state.dream = undefined;
  const s = mgr.sessions.get((await mgr.createThread({ project: "tail" })).id);
  const t0 = Date.now();
  let n = 0;
  const put = (kind: string, text: string, sec: number, more = {}) => {
    const id = `x${++n}`;
    s.upsert({ id, kind, text, ts: new Date(t0 + sec * 1000).toISOString(), ...more });
    return () => !!s.items.get(id).dream;
  };
  const dream = (sec: number) => put("user", D.dreamMessage("2026-12-18", null, "tail"), sec);
  dream(0);
  const rows = [put("assistant", "Dreamt: tidied.", 5), put("tool", "", 12, { name: "Edit", title: "Edit", status: "done" }), put("assistant", "Dreamt: tidied again.", 20)];
  const later = put("assistant", "The build passed.", 90);
  assert.deepEqual([...rows.map((f) => f()), later()], [true, true, true, false]);
  for (const [k, tone] of ["error", "warn"].entries()) {
    dream(1000 * (k + 1));
    put("system", tone === "warn" ? "Interrupted" : "API error", 1000 * (k + 1) + 5, { tone });
    assert.equal(put("assistant", "The build passed.", 1000 * (k + 1) + 65)(), false, tone);
  }
});

test("a section written back: one of it, in the file's own line endings", async () => {
  const { withSection, projectNotes } = await import("../src/notes.ts");
  const two = "# Projects\n\n## app\n\n- a\n\n## web\n\n- w\n\n## app\n\n- b\n";
  const next = withSection(two, "app", projectNotes(two, "app"));
  assert.equal(next, "# Projects\n\n## app\n\n- a\n\n- b\n\n## web\n\n- w\n");
  const crlf = withSection("# Projects\r\n\r\n## app\r\n\r\n- a\r\n\r\n## web\r\n\r\n- w\r\n", "app", "- x\n- y");
  assert.equal(crlf, "# Projects\r\n\r\n## app\r\n\r\n- x\r\n- y\r\n\r\n## web\r\n\r\n- w\r\n");
  assert.equal(withSection("# Projects\r\n", "app", "- x\n- y"), "# Projects\r\n\r\n## app\r\n\r\n- x\r\n- y\r\n".replace("# Projects\r\n", "# Projects\n").replace(/\r?\n/g, "\r\n"));
});

test("a dream that starts an ended Shepherd: the reply not read stays unread, its old question isn't told again", async () => {
  const { markOf, noteFor } = await import("../src/remote/push/news.ts");
  const { mgr } = await world();
  mgr.state.state.dream = undefined;
  const id = (await mgr.ensureBot()).id;
  const s = mgr.sessions.get(id);
  const ts = (ms: number) => new Date(Date.now() + ms).toISOString();
  s.sessionId = "sess-ended";
  s.upsert({ id: "eu", kind: "user", text: "Which one?", ts: ts(-60_000) });
  s.upsert({ id: "er", kind: "assistant", text: "Option A: CSV\nOption B: JSON\n\nWhich one do you want?", ts: ts(-50_000) });
  s.term.turn = 3;
  s.term.state = "exited";
  const ended = mgr.view(s);
  assert.deepEqual([ended.state, ended.unread], ["ended", true]);
  // (As a resume leaves it: a new CLI, its turns from 0, all seen.)
  mgr.resume = async () => {
    s.term.state = "live";
    s.term.status = { state: "idle" };
    s.term.turn = 0;
    mgr.state.state.seenTurn[id] = 0;
    return mgr.view(s);
  };
  await mgr.dreamNow();
  const v = mgr.view(s);
  assert.deepEqual([v.unread, v.dreams], [true, true]);
  const ctx = { managed: () => false, machine: () => "", now: Date.now() };
  assert.match(markOf(v), /^needs:/);
  assert.equal(noteFor(v, markOf(ended), undefined, ctx), undefined);
  assert.equal(noteFor({ ...v, dreams: undefined, state: "idle" }, "", undefined, ctx), undefined);
  // A question it asks now is told: it was at work before.
  assert.equal(noteFor({ ...v, dreams: undefined, state: "done", asks: "new" }, "busy", undefined, ctx)?.kind, "needs");
});
