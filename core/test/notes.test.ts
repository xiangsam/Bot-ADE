// The one-time move of Shepherd's notes (src/notes.ts): when it is asked for, what is kept, and what
// happens when something was lost.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { lstatSync, statSync, symlinkSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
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

test("a project's notes: its own section, whatever its heading adds, and never another project's", async () => {
  const { projectNotes, withProjectNote } = await import("../src/notes.ts");
  const text = "# Projects\n\n## web app\nnot it\n\n## `App` (Mac)\n\n- Purpose: x\n```sh\n## app\n# not a heading\n```\n\n### Next\n- ship\n\n## app-ios\nnor this\n";
  assert.equal(projectNotes(text, "app"), "- Purpose: x\n```sh\n## app\n# not a heading\n```\n\n### Next\n- ship");
  assert.equal(projectNotes(text, "ios"), "");
  assert.equal(projectNotes("", "app"), "");
  // Added before the section's subheadings; everything else stays as it was.
  const more = withProjectNote(text, "app", "Films: the original first.");
  assert.equal(more, text.replace("```\n\n### Next", "```\n- Films: the original first.\n\n### Next"));
  assert.equal(withProjectNote("# Projects\n\n## a\n\n- x\n\n## b\n\n- y\n", "a", "z"), "# Projects\n\n## a\n\n- x\n- z\n\n## b\n\n- y\n");
  assert.equal(withProjectNote("# Projects\n\n## a\n", "a", "one\ntwo"), "# Projects\n\n## a\n\n- one\n  two\n");
  assert.equal(withProjectNote("# Projects\n\n## a\n\n- x\n", "b", "z"), "# Projects\n\n## a\n\n- x\n\n## b\n\n- z\n");
  assert.equal(withProjectNote("", "b", "z"), "# Projects\n\n## b\n\n- z\n");
});

test("a suggested rule kept as a note goes to the project's section, not to every task", async () => {
  const { mgr } = await world();
  write("# Projects\n\n## app\n\n- Purpose: x\n", "# Memory\n");
  mgr.setProjectRules("app", "Branch from dev.");
  mgr.suggestRule("app", "Films: the original first.");
  mgr.answerRule("app", mgr.projectRules().app.suggested[0].id, false, true);
  assert.deepEqual(mgr.projectRules(), { app: { text: "Branch from dev." } });
  assert.deepEqual(mgr.projectNotes("app"), { project: "app", text: "- Purpose: x\n- Films: the original first." });
});

test("a project's section by the name of its folder; code blocks, links and permissions stay as they are", async () => {
  const { projectNotes, withProjectNote, addProjectNote, readProjectNotes } = await import("../src/notes.ts");
  for (const [h, key] of [["My App", "my-app"], ["app - the web app", "app"], ["app – x", "app"], ["[app](https://x.y/z)", "app"], ["app/", "app"], ["#app", "app"], ["~/work/app", "app"], ["app: web", "app"]]) assert.equal(projectNotes(`## ${h}\nyes\n`, key), "yes", h);
  for (const h of ["app web", "web/app", "app-ios", "app.js"]) assert.equal(projectNotes(`## ${h}\nyes\n`, "app"), "", h);
  // A block that never ends hides nothing; "```js" ends no block.
  assert.equal(projectNotes("## web\n```\nx\n\n## app\nyes\n", "app"), "yes");
  assert.equal(projectNotes("## web\n```\n```js\n## app\nno\n```\n", "app"), "");
  assert.equal(withProjectNote("## app\n\n```\n### x\n```\n", "app", "z"), "## app\n\n```\n### x\n```\n- z\n");
  const open = withProjectNote("## app\n\n- x\n\n## web\n\n```\ny\n```\n", "app", "Run:\n```sh\nmake");
  assert.equal(projectNotes(open, "app"), "- x\n- Run:\n  ```sh\n  make\n  ```");
  assert.equal(projectNotes(open, "web"), "```\ny\n```");
  // A heading inside a kept note starts no section.
  const inner = withProjectNote("## app\n\n- x\n", "app", "a\n## web\nb");
  assert.equal(projectNotes(inner, "web"), "");
  assert.equal(projectNotes(inner, "app"), "- x\n- a\n  \\## web\n  b");
  // Part of a longer note isn't the note; the same one is kept once.
  const long = "## app\n\n- Run the tests on Linux only before a release.\n- Run the tests\n  on Linux\n";
  const one = withProjectNote(long, "app", "Run the tests");
  assert.equal(one, `${long}- Run the tests\n`);
  assert.equal(withProjectNote(one, "app", "Run the tests"), one);
  assert.equal(withProjectNote("## app\r\n\r\n- x\r\n", "app", "z"), "## app\r\n\r\n- x\r\n- z\r\n");
  const real = join(bot, "real.md");
  rmSync(join(bot, "PROJECTS.md"), { force: true });
  writeFileSync(real, "## app\n", { mode: 0o600 });
  symlinkSync(real, join(bot, "PROJECTS.md"));
  addProjectNote(bot, "app", "z");
  assert.ok(lstatSync(join(bot, "PROJECTS.md")).isSymbolicLink());
  assert.match(readFileSync(real, "utf8"), /- z/);
  assert.equal(statSync(real).mode & 0o777, 0o600);
  assert.equal(readProjectNotes(bot, "app"), "- z");
  rmSync(join(bot, "PROJECTS.md"));
});

test("a note kept while the dream runs is in the copy it may put back; no suggestion pushes out another", async () => {
  const { restoreShrunk, backupMemory } = await import("../src/dream.ts");
  const { mgr } = await world();
  write(`# Projects\n\n## app\n\n${"- a decision\n".repeat(30)}`, "# Memory\n");
  backupMemory(bot, "2026-12-25");
  mgr.dreamState().pending = { id: "x", at: Date.now(), turn: 0, date: "2026-12-25" };
  mgr.suggestRule("app", "Films: the original first.");
  mgr.answerRule("app", mgr.projectRules().app.suggested[0].id, false, true);
  writeFileSync(join(bot, "PROJECTS.md"), "# Projects\n");
  assert.deepEqual(restoreShrunk(bot, "2026-12-25"), ["PROJECTS.md"]);
  assert.match(mgr.projectNotes("app").text, /Films: the original first\./);
  mgr.dreamState().pending = undefined;
  for (let i = 0; i < 10; i++) mgr.suggestRule("web", `Rule ${i}.`);
  assert.throws(() => mgr.suggestRule("web", "Rule 10."), /keep this one in the project's notes/);
  assert.equal(mgr.projectRules().web.suggested.length, 10);
});

test("a folder named as another with more after it keeps its own notes", async () => {
  const { projectNotes, withProjectNote } = await import("../src/notes.ts");
  const text = "## app (copy)\n\n- c\n\n## app\n\n- a\n";
  const known = ["app", "app-copy"];
  assert.equal(projectNotes(text, "app", known), "- a");
  assert.equal(projectNotes(text, "app-copy", known), "- c");
  assert.equal(withProjectNote(text, "app", "z"), "## app (copy)\n\n- c\n\n## app\n\n- a\n- z\n", "the section with just its name, known or not");
  assert.equal(projectNotes("## app (web) ##\nyes\n", "app", known), "yes");
  // A long odd file is read at once.
  const at = Date.now();
  projectNotes("```x\n".repeat(10_000) + `## a${" ".repeat(50_000)}b\n`, "app", known);
  assert.ok(Date.now() - at < 1000);
});
