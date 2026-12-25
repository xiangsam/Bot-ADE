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

test("away: 30 min without the user and the General thread resting; else retry every 15 min, give up at 3 h", () => {
  const t = at("2026-12-18T03:00:30");
  assert.deepEqual(D.dreamStep(on, t, { lastUserActivity: 0, botIdle: true }), { do: "run" });
  assert.deepEqual(D.dreamStep(on, t, { lastUserActivity: t - 31 * 60_000, botIdle: true }), { do: "run" });
  // The user wrote 10 min ago: look again in 15.
  assert.deepEqual(D.dreamStep(on, t, { lastUserActivity: t - 10 * 60_000, botIdle: true }), { do: "wait", retryAt: t + D.RETRY_MS });
  // Shepherd is at work: the same.
  assert.deepEqual(D.dreamStep(on, t, { lastUserActivity: 0, botIdle: false }), { do: "wait", retryAt: t + D.RETRY_MS });
  // Before the retry time: nothing.
  assert.deepEqual(D.dreamStep(on, t + 60_000, { lastUserActivity: 0, botIdle: true, retryAt: t + D.RETRY_MS }), { do: "none" });
  assert.deepEqual(D.dreamStep(on, t + D.RETRY_MS, { lastUserActivity: 0, botIdle: true, retryAt: t + D.RETRY_MS }), { do: "run" });
  // 06:00 and the user is still busy: no dream tonight.
  const late = at("2026-12-18T06:00:00");
  assert.deepEqual(D.dreamStep(on, late, { lastUserActivity: late - 60_000, botIdle: true }), { do: "skip", skipped: "busy" });
  // Not due: nothing to do.
  assert.deepEqual(D.dreamStep(on, at("2026-12-18T02:00:00"), { lastUserActivity: 0, botIdle: true }), { do: "none" });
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
  for (const s of ["MEMORY.md", "PROJECTS.md", "ade thread read", "Don't dispatch", "Dreamt:"]) assert.ok(msg.includes(s), s);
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

test("the summary: Shepherd's Dreamt: lines", () => {
  assert.equal(D.dreamSummary("Tidied.\n\nDreamt: merged 3 duplicate facts.\nDropped the old parser plan."), "merged 3 duplicate facts.\nDropped the old parser plan.");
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
  assert.deepEqual(D.restoreShrunk(dir, "2026-12-18"), []);
  // Cut to almost nothing, or emptied: put back.
  writeFileSync(join(dir, "MEMORY.md"), "# Memory\n");
  writeFileSync(join(dir, "PROJECTS.md"), "  \n");
  assert.deepEqual(D.restoreShrunk(dir, "2026-12-18"), ["MEMORY.md", "PROJECTS.md"]);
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
  // A project thread talked: the night has news.
  const app = await mgr.createThread({ project: "app" });
  const s = mgr.sessions.get(app.id);
  s.term.status_ms = now;
  s.upsert({ id: "u1", kind: "user", text: "Merge the login fix", ts: new Date(now - 1000).toISOString() });
  s.upsert({ id: "r1", kind: "assistant", text: "Merged it.", ts: new Date(now - 500).toISOString() });
  writeFileSync(join(bot, "MEMORY.md"), `# Memory\n\n${"- The user likes short replies.\n".repeat(20)}`);
  mgr.state.state.dream.last = undefined;
  const last = await mgr.runDream(now + 1000);
  assert.equal(last.ok, true);
  const sent = typed.find((t) => t.text.startsWith("<shepherd-dream"));
  assert.ok(sent, JSON.stringify(typed));
  assert.equal(sent!.terminal, mgr.sessions.get(general.id).term.address);
  assert.match(sent!.text, /#app \(thread=app/);
  assert.match(sent!.text, /user: Merge the login fix/);
  assert.match(sent!.text, /you: Merged it\./);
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
  assert.ok((await mgr.search("Merge the login")).every((h: any) => h.id !== general.id));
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
