// The one-time move of Shepherd's notes (src/notes.ts): when it is asked for, what is kept, and what
// happens when something was lost.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = process.env.ADE_TEST_TMP || tmpdir();
mkdirSync(root, { recursive: true });
const home = mkdtempSync(join(root, "ade-notes-"));
const bot = join(home, "bot");
process.env.ADE_HOME = home;
process.env.ADE_BOT_DIR = bot;
const made: any[] = [];
after(() => {
  for (const m of made) for (const s of m.sessions.values()) s.tail?.stop();
  rmSync(home, { recursive: true, force: true });
});
const { hasNotes, moveProblem, readNotes, oldNotesDir, NOTES_LAYOUT, MOVE_QUIET_MS, MOVE_RETRY_MS } = await import("../src/notes.ts");
const { prepareBotFolder } = await import("../src/bot.ts");

const OLD_P = "# Projects\n\n## In flight\n- `web`: checkout page, worker 1a2b3c4d on ade/checkout\n\n## Done\n- `app`: login fix merged 2026-12-10; the user chose SameSite=Lax\n";
const OLD_M = "# Memory\n\n## User\n- Writes Chinese.\n\n## Projects\n- `app` (/w/app): always branch from dev.\n";
const NEW_P = "# Projects\n\n## web\nCheckout page comes next.\n\n## app\n/w/app. Login fix merged 2026-12-10; the user chose SameSite=Lax.\n";
const NEW_M = "# Memory\n\n## User\n- Writes Chinese.\n";
const write = (p: string, m: string) => (writeFileSync(join(bot, "PROJECTS.md"), p), writeFileSync(join(bot, "MEMORY.md"), m));

async function world() {
  const { AgentManager } = await import("../src/agents.ts");
  const mgr: any = new AgentManager();
  made.push(mgr);
  mgr.state.state = { ...mgr.state.state, notes: undefined, projects: [{ path: "/w/app", name: "app" }, { path: "/w/web", name: "web" }, { path: "/w/other", name: "other" }], dream: { enabled: false } };
  const typed: string[] = [];
  let n = 0;
  mgr.hc = {
    async call(m: string, p: any) {
      if (m === "terminal.run") return { address: `t${++n}`, state: "live", labels: p.labels, cwd: p.cwd, created_ms: Date.now() - 60_000, status: { state: "idle" } };
      if (m === "terminal.send") return typed.push(p.text), { started: true };
      return {};
    },
  };
  mgr.connected = true;
  const general = await mgr.ensureBot();
  mgr.guideWritten = true;
  // Its guide is older than it: it started with the one of today.
  utimesSync(join(bot, "CLAUDE.md"), new Date(Date.now() - 3_600_000), new Date(Date.now() - 3_600_000));
  const s = mgr.sessions.get(general.id);
  return { mgr, typed, s };
}
const turnOver = (s: any) => (s.term.turn = (s.term.turn ?? 0) + 1);

test("only notes someone wrote are moved", () => {
  prepareBotFolder();
  assert.equal(hasNotes(readNotes(bot)), false, "the files as ADE makes them");
  assert.equal(hasNotes({ "PROJECTS.md": OLD_P, "MEMORY.md": "" }), true);
  assert.equal(hasNotes({ "PROJECTS.md": "", "MEMORY.md": "" }), false);
  assert.equal(hasNotes({ "PROJECTS.md": "# Projects\n\nNothing in flight yet.\n", "MEMORY.md": "# Memory\n\nWhat every thread should know about the user and their work.\n" }), false, "as an older ADE made them");
});

test("the check: a project gone, most of it gone, an emptied file, the old headings", () => {
  const before = { "PROJECTS.md": OLD_P, "MEMORY.md": OLD_M };
  const ok = { "PROJECTS.md": NEW_P, "MEMORY.md": NEW_M };
  assert.equal(moveProblem(before, ok, ["app", "web", "other"]), undefined, "one never named isn't missed");
  assert.match(moveProblem(before, { ...ok, "PROJECTS.md": NEW_P.replaceAll("web", "the site") }, ["app", "web"])!, /^web was gone/);
  assert.match(moveProblem(before, { "PROJECTS.md": "# Projects\n## web app", "MEMORY.md": "x" }, [])!, /most of the notes/);
  assert.match(moveProblem(before, { ...ok, "MEMORY.md": "" }, [])!, /emptied/);
  assert.match(moveProblem(before, before, [])!, /sorted by status/);
  // The app's own name isn't the folder's; a name inside another isn't it either.
  const ade = { "PROJECTS.md": "", "MEMORY.md": "Talks to the ADE bot in ~/.ade/bot. my-app on ade/login" };
  assert.equal(moveProblem(ade, { "PROJECTS.md": "", "MEMORY.md": "Talks to Shepherd in Chinese." }, ["ade", "app"]), undefined);
});

test("asked once Shepherd and the user rest; done when what comes back holds everything", async () => {
  prepareBotFolder();
  write(OLD_P, OLD_M);
  const { mgr, typed, s } = await world();
  const now = Date.now();
  mgr.lastUserActivity = now - 10_000;
  await mgr.tickNotes(now);
  assert.equal(typed.length, 0, "the user just wrote");
  mgr.guideWritten = false;
  await mgr.tickNotes(now + MOVE_QUIET_MS);
  assert.equal(typed.length, 0, "its guide isn't written yet");
  mgr.guideWritten = true;
  await mgr.tickNotes(now + MOVE_QUIET_MS);
  assert.match(typed.at(-1)!, /^\[ADE\] Your notes move to a new layout/);
  assert.equal(readFileSync(join(oldNotesDir(bot), "PROJECTS.md"), "utf8"), OLD_P);
  await assert.rejects(mgr.runDream(now + MOVE_QUIET_MS), /dreaming already/);
  await mgr.tickNotes(now + MOVE_QUIET_MS + 1);
  assert.ok(mgr.state.state.notes.pending, "still at it");
  write(NEW_P, NEW_M);
  turnOver(s);
  await mgr.tickNotes(now + MOVE_QUIET_MS + 60_000);
  assert.deepEqual(mgr.state.state.notes, { layout: NOTES_LAYOUT });
  await mgr.tickNotes(now + 9 * MOVE_RETRY_MS);
  assert.equal(typed.length, 1, "once");
  assert.equal(readFileSync(join(bot, "PROJECTS.md"), "utf8"), NEW_P);
  rmSync(join(bot, ".dreams"), { recursive: true });
});

test("something lost: the old notes come back, once more an hour later, then they stay", async () => {
  write(OLD_P, OLD_M);
  const { mgr, typed, s } = await world();
  const asked = () => typed.filter((t) => t.startsWith("[ADE] Your notes move")).length;
  let now = Date.now() + MOVE_QUIET_MS;
  let before = OLD_P;
  for (const round of [1, 2]) {
    await mgr.tickNotes(now);
    assert.equal(asked(), round);
    write("# Projects\n\n## app\nLogin fix merged 2026-12-10; the user chose SameSite=Lax, and branches come from dev.\n", NEW_M);
    turnOver(s);
    await mgr.tickNotes(now + 60_000);
    for (let i = 0; i < 300 && !typed.at(-1)!.startsWith("[ADE] Your notes are back"); i++) await new Promise((r) => setTimeout(r, 10));
    assert.equal(readFileSync(join(bot, "PROJECTS.md"), "utf8"), before);
    assert.match(mgr.state.state.notes.error, /web was gone/);
    // Shepherd hears it (it may have said it was done), and where the files it wrote are.
    assert.match(typed.at(-1)!, /^\[ADE\] Your notes are back as they were before the move: something was lost \(web was gone\)/);
    const kept = typed.at(-1)!.match(/\.dreams\/(move-failed-\d+)/)![1];
    assert.match(readFileSync(join(bot, ".dreams", kept, "PROJECTS.md"), "utf8"), /branches come from dev/);
    await mgr.tickNotes(now + 120_000);
    assert.equal(asked(), round, "not at once");
    // Written between the two tries: the second one's restore keeps it.
    if (round === 1) write((before = `${OLD_P}- \`web\`: the user decided on Postgres\n`), OLD_M);
    now += MOVE_RETRY_MS + 120_000;
  }
  await mgr.tickNotes(now + MOVE_RETRY_MS);
  assert.equal(asked(), 2);
  assert.match(readFileSync(join(bot, "PROJECTS.md"), "utf8"), /decided on Postgres/);
  assert.equal(readFileSync(join(oldNotesDir(bot), "PROJECTS.md"), "utf8"), OLD_P, "the first copy stays");
  assert.equal(readdirSync(join(bot, ".dreams")).filter((n) => n.startsWith("move-failed-")).length, 2);
  assert.equal(mgr.state.state.notes.layout, NOTES_LAYOUT);
});

test("an undone move is told once Shepherd runs again, and no dream begins on top of it", async () => {
  write(OLD_P, OLD_M);
  const { mgr, typed, s } = await world();
  const now = Date.now() + MOVE_QUIET_MS;
  await mgr.tickNotes(now);
  write("# Projects\n", "# Memory\n");
  turnOver(s);
  s.term.state = "ended";
  await mgr.tickNotes(now + 60_000);
  assert.ok(mgr.state.state.notes.tell);
  assert.equal(readFileSync(join(bot, "PROJECTS.md"), "utf8"), OLD_P);
  mgr.state.state.dream = { enabled: true, time: "00:00" };
  mgr.lastUserActivity = 0;
  await mgr.tickDream(now + 60_000);
  assert.equal(mgr.state.state.dream.pending, undefined);
  s.term.state = "live";
  await mgr.tickNotes(now + 90_000);
  for (let i = 0; i < 300 && !typed.at(-1)!.startsWith("[ADE] Your notes are back"); i++) await new Promise((r) => setTimeout(r, 10));
  assert.match(typed.at(-1)!, /^\[ADE\] Your notes are back/);
  assert.equal(mgr.state.state.notes.tell, undefined);
});

test("not judged before Shepherd has read what it was asked", async () => {
  write(OLD_P, OLD_M);
  const { mgr, s } = await world();
  s.term.turn = 5;
  const now = Date.now() + MOVE_QUIET_MS;
  await mgr.tickNotes(now);
  // Woken for it: its CLI counts from 0 and the message still waits to be typed.
  s.term.turn = 0;
  s.pendingPrompt = "[ADE] Your notes move";
  await mgr.tickNotes(now + 5_000);
  s.pendingPrompt = undefined;
  await mgr.tickNotes(now + 10_000);
  assert.ok(mgr.state.state.notes.pending);
  write(NEW_P, NEW_M);
  turnOver(s);
  await mgr.tickNotes(now + 60_000);
  assert.deepEqual(mgr.state.state.notes, { layout: NOTES_LAYOUT });
});

test("a new Shepherd has nothing to move", async () => {
  rmSync(bot, { recursive: true });
  const { mgr, typed } = await world();
  await mgr.tickNotes(Date.now() + MOVE_QUIET_MS);
  assert.deepEqual(mgr.state.state.notes, { layout: NOTES_LAYOUT });
  assert.equal(typed.length, 0);
  assert.equal(existsSync(oldNotesDir(bot)), false);
});
