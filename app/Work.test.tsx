// Shepherd's page on the fake core (test/fake-core.ts, `play.work`): whose worker is whose, what
// each needs, and what can be done from the pane beside the chat.
import { expect, open, test, type App } from "nsh/test";
import type { Agent, Worktree } from "./src/lib/core";
import { groupWork, projectOf, workGroup, workLine } from "./src/lib/work";

const OPTS = { platform: "macos", width: 1280, height: 820 } as const;
const sent = (app: App): [string, any][] => JSON.parse(app.texts().find((t) => t.startsWith("sent: "))!.slice(6));
const page = async (o: object = {}) => {
  const app = await open("test/WorkHarness.tsx", { ...OPTS, ...o });
  await app.waitFor("label:/^app, Project thread/");
  return app;
};
const a = (x: Partial<Agent>) => ({ id: "a", state: "done", cwd: "/w/My App", activityMs: 1, ...x }) as Agent;
const tree = (st: object) => ({ status: { exists: true, dirty: 0, ahead: 0, merged: false, ...st } }) as Worktree;

test("a worker's group is what the user does next about it", () => {
  expect(workGroup(a({ state: "blocked" }))).toBe("needs");
  expect(workGroup(a({ state: "error" }))).toBe("needs");
  expect(workGroup(a({ state: "working" }), tree({ ahead: 2 }))).toBe("working");
  expect(workGroup(a({ waiting: true }))).toBe("working");
  // Not finished: never up for review, whatever its worktree holds.
  const shell = { kind: "shell" as const, title: "npm run bench", n: 1 };
  for (const x of [{ waiting: true }, { waitsFor: shell }, { waitsFor: { ...shell, kind: "agent" as const, n: 3 } }, { resumeAtMs: 5 }, { state: "error" as const, resumeAtMs: 5 }]) expect(workGroup(a(x), tree({ ahead: 2, dirty: 1 }))).toBe("working");
  expect(workLine(a({ waitsFor: shell }), tree({ ahead: 2 })).text).toBe("Waiting on a shell · npm run bench");
  expect(workLine(a({ waitsFor: { ...shell, kind: "agent", n: 3 } })).text).toBe("Waiting on 3 sub-agents");
  expect(workGroup(a({ resumeAtMs: 5 }))).toBe("working");
  expect(workGroup(a({}), tree({ ahead: 2 }))).toBe("ready");
  expect(workGroup(a({}), tree({ dirty: 1 }))).toBe("ready");
  expect(workGroup(a({}), tree({ ahead: 2, merged: true }))).toBe("idle");
  expect(workGroup(a({}), tree({ exists: false, ahead: 2 }))).toBe("idle");
  expect(workGroup(a({}))).toBe("idle");
  const pr = { number: 7, url: "", title: "", state: "OPEN", draft: false } as any;
  expect(workGroup(a({}), tree({}), pr)).toBe("ready");
  expect(workGroup(a({}), tree({ ahead: 1 }), { ...pr, state: "MERGED" })).toBe("idle");
  expect(workLine(a({}), tree({}), { ...pr, checks: "fail" })).toEqual({ text: "#7 · Checks failing", tone: "bad" });
  expect(workLine(a({}), tree({ ahead: 1, dirty: 2 })).text).toBe("1 commit · 2 files not committed");
  expect(workLine(a({ lastText: "\n**Done.** See `x`" })).text).toBe("Done. See x");
});

test("the project of a worker is its repo's; a scratch folder's is none", () => {
  expect(projectOf(a({}))).toBe("my-app");
  expect(projectOf(a({ cwd: "/x/wt-1", worktree: { repo: "/w/app" } as any }))).toBe("app");
  expect(projectOf(a({ cwd: "/home/.ade/scratch/2026-12-24-trip-1a2b", scratch: true }))).toBe("");
  const l = groupWork([a({ id: "1", activityMs: 1 }), a({ id: "2", activityMs: 9 })], () => ({}));
  expect(l.idle.map((x) => x.id)).toEqual(["2", "1"]);
});

test("the main chat's pane: its own work, what needs the user anywhere, and how the projects go", async () => {
  const app = await page();
  await app.waitFor("label:#web, Asks you to decide. Open");
  // Work with no project is the main chat's own.
  await app.waitFor("label:/^Compare rail passes, Read the fare tables/");
  expect(app.shows("label:/^Draft the landlord letter, Drafted/")).toBe(true);
  // A project's question can be answered here, named by its project; the rest of its work is its thread's.
  expect(app.shows("label:/^Move sessions to SameSite, app · Run this command/")).toBe(true);
  expect(app.shows("label:/^Port the parser to TypeScript/")).toBe(false);
  await app.waitFor("label:#app, 1 to review · 1 working. Open");
  await app.press("label:#app, 1 to review · 1 working. Open");
  await app.waitFor("text:The login fix is merged in app.");
  await app.waitFor("label:/^Fix login on Safari, #12 · Checks passing/");
  await app.waitFor("label:/^Fix typos in the docs, Merged/");
  expect(app.shows("label:/^Compare rail passes/")).toBe(false);
});

test("a worker whose shell runs on past ten minutes is at work, not up for review, whatever its worktree holds", async () => {
  const app = await page();
  await app.press("label:#app, 1 to review · 1 working. Open");
  await app.waitFor("text:The login fix is merged in app.");
  await app.press("Play waits");
  await app.waitFor("text:Benchmark the parser");
  const group = () => {
    const l = app.texts();
    const at = l.lastIndexOf("Benchmark the parser");
    return l.slice(0, at).findLast((t) => ["Needs you", "Ready for review", "Working", "Idle"].includes(t));
  };
  expect(group()).toBe("Working");
  await app.waitFor("label:Benchmark the parser, Waiting on a shell · Run the whole benchmark");
  // It ends: now there is something to review.
  await app.press("Play waited");
  // (What its worktree holds, or by then its pull request.)
  await app.waitFor("label:/^Benchmark the parser, (2 commits · 1 file not committed|#12 · )/");
  expect(group()).toBe("Ready for review");
});

test("a question is answered in the pane by a press only: a number typed at Shepherd never answers it", async () => {
  const app = await page();
  await app.waitFor("text:Yes");
  await app.keyboard.press("1");
  await new Promise((r) => setTimeout(r, 200));
  expect(sent(app).filter(([m]) => m === "agents.keys")).toEqual([]);
  await app.press("label:Yes");
  await app.waitUntil(() => sent(app).some(([m, p]) => m === "agents.keys" && p.id === "w-ask" && p.keys === "1"));
});

test("a worker opened in the pane: its whole reply, and a message that leaves it Shepherd's", async () => {
  const app = await page();
  await app.press("label:/^app, Project thread/");
  await app.press("label:/^Fix login on Safari/");
  await app.waitFor("label:Back to Work");
  await app.waitFor("text:The pull request is open.");
  expect(app.shows("label:Open Pull Request")).toBe(true);
  await app.type("Message this worker", "Add a changelog line");
  await app.press("label:Send");
  await app.waitUntil(() => sent(app).some(([m, p]) => m === "agents.send" && p.id === "w-review" && p.text === "Add a changelog line"));
  expect(sent(app).some(([m]) => m === "agents.release")).toBe(false);
  await app.press("label:Back to Work");
  await app.waitFor("label:/^Port the parser to TypeScript/");
  // Its full chat: under its thread in the sidebar.
  await app.press("label:/^Port the parser to TypeScript/");
  await app.press("label:Open Full Chat");
  await app.waitUntil(() => !app.shows("label:Back to Work"));
  const texts = app.texts();
  expect(texts.indexOf("Port the parser to TypeScript")).toBeLessThan(texts.indexOf("web"));
});

test("a project's instructions: saved as typed, and a suggestion added after them or dismissed", async () => {
  const app = await page();
  await app.press("label:/^app, Project thread/");
  await app.press("label:Play suggest rule");
  await app.press("Instructions · 1");
  await app.waitUntil(() => app.value("Instructions") === "Branch from dev.");
  await app.type("Instructions", " Not main.");
  // Added at once: what was typed is saved first.
  await app.press("label:Add to Instructions");
  await app.waitUntil(() => app.value("Instructions") === "Branch from dev. Not main.\nRun the Safari tests before you finish.");
  const rules = sent(app).filter(([m]) => m.startsWith("projects."));
  expect(rules.map(([m]) => m)).toEqual(["projects.setRules", "projects.answerRule"]);
  expect(rules[0][1]).toEqual({ project: "app", text: "Branch from dev. Not main." });
  expect(app.shows("text:Shepherd suggests")).toBe(false);
  // Another project's field is its own.
  await app.press("label:/^web, Project thread/");
  await app.waitUntil(() => app.value("Instructions") === "");
});

test("the pane hides and shows, kept; narrow, it starts hidden, with a dot while something needs the user", async () => {
  const app = await page();
  await app.press("label:Hide Work");
  await app.waitFor("label:Show Work, 2 need you");
  expect(sent(app)).toContainEqual(["prefs.set", { workPane: false }]);
  const narrow = await page({ width: 900 });
  await narrow.waitFor("label:Show Work, 2 need you");
  await narrow.press("label:Show Work, 2 need you");
  await narrow.waitFor("label:Hide Work");
});

test("a question's card stays on its worker while another asks; the next one's comes a moment after the answer", async () => {
  const app = await page();
  await app.waitFor("text:Yes");
  await app.press("label:Play second ask");
  await app.waitFor("label:/^Compare rail passes, Run this command/");
  await app.press("label:Yes");
  await app.waitUntil(() => sent(app).some(([m]) => m === "agents.keys"));
  expect(sent(app).filter(([m]) => m === "agents.keys").map(([, p]) => p.id)).toEqual(["w-ask"]);
  await app.press("label:Play answered");
  await app.waitUntil(() => !app.shows("label:Yes"));
  await app.waitFor("label:Yes");
  await app.press("label:Yes");
  await app.waitUntil(() => sent(app).filter(([m]) => m === "agents.keys").length === 2);
  expect(sent(app).filter(([m]) => m === "agents.keys")[1][1].id).toBe("w-trip");
});

test("a worker's next question takes no answer for a moment, also when it is drawn again meanwhile", async () => {
  const app = await page();
  const answers = () => sent(app).filter(([m]) => m === "agents.keys").length;
  await app.waitFor("text:Yes");
  await app.press("label:Yes");
  await app.waitUntil(() => answers() === 1);
  await app.press("label:Play ask next");
  await app.waitFor("text:/rm -rf build/");
  await new Promise((r) => setTimeout(r, 200));
  await app.press("label:Yes").catch(() => {});
  expect(answers()).toBe(1);
  await new Promise((r) => setTimeout(r, 900));
  await app.press("label:Yes");
  await app.waitUntil(() => answers() === 2);
});

test("what is typed isn't lost by looking away: to a worker, and in a project's instructions", async () => {
  const app = await page();
  await app.press("label:/^app, Project thread/");
  await app.press("label:/^Fix login on Safari/");
  await app.type("Message this worker", "Half a thou");
  await app.press("label:Back to Work");
  await app.press("label:/^web, Project thread/");
  await app.press("label:/^app, Project thread/");
  await app.press("label:/^Fix login on Safari/");
  await app.waitUntil(() => app.value("Message this worker") === "Half a thou");
  // Escape goes back, from its field too.
  await app.type("Message this worker", "ght");
  await app.keyboard.press("Escape");
  await app.waitUntil(() => !app.shows("label:Back to Work"));
  await app.press("label:Instructions");
  await app.press("label:Play failing rules");
  await app.type("Instructions", "\nRun ");
  await app.waitFor("text:Not saved");
  await app.press("label:/^web, Project thread/");
  await app.press("label:/^app, Project thread/");
  await app.waitUntil(() => app.value("Instructions") === "Branch from dev.\nRun ");
  // The pause saved it as typed; the next word goes after the space.
  await app.press("label:Play failing rules");
  await app.type("Instructions", "tests");
  await app.waitFor("text:Saved");
  expect(app.shows("text:Not saved")).toBe(false);
  expect(app.value("Instructions")).toBe("Branch from dev.\nRun tests");
});

test("Add waits for a save on its way, and answers once", async () => {
  const app = await page();
  await app.press("label:/^app, Project thread/");
  await app.press("label:Play suggest rule");
  await app.press("Instructions · 1");
  await app.press("label:Play slow rules");
  await app.type("Instructions", " Not main.");
  await new Promise((r) => setTimeout(r, 1200));
  await app.press("label:Add to Instructions");
  await app.waitUntil(() => !app.shows("text:Shepherd suggests"));
  await app.waitUntil(() => app.value("Instructions") === "Branch from dev. Not main.\nRun the Safari tests before you finish.");
  expect(sent(app).filter(([m]) => m === "projects.answerRule").length).toBe(1);
});

test("a project's notes are its own, beside its thread; a suggested rule can be kept as one", async () => {
  const app = await page();
  await app.press("label:/^app, Project thread/");
  await app.press("label:Notes");
  await app.waitFor("text:/the original first, then Mandarin/");
  await app.press("label:/^web, Project thread/");
  await app.waitFor("text:/^Nothing yet/");
  expect(app.shows("text:/then Mandarin/")).toBe(false);
  await app.press("label:/^app, Project thread/");
  await app.press("label:Play suggest rule");
  await app.press("Instructions · 1");
  await app.press("label:Keep as Note");
  await app.waitUntil(() => !app.shows("text:Shepherd suggests"));
  expect(sent(app).filter(([m]) => m === "projects.answerRule")).toEqual([["projects.answerRule", { project: "app", id: "s1", add: false, note: true }]]);
  expect(app.value("Instructions")).toBe("Branch from dev.");
  await app.press("label:Notes");
  await app.waitFor("text:/Run the Safari tests/");
});

test("Show on the toast goes back to the project whose note it is, from anywhere", async () => {
  const app = await page();
  await app.press("label:/^app, Project thread/");
  await app.press("label:Play suggest rule");
  await app.press("Instructions · 1");
  await app.press("label:Keep as Note");
  await app.waitFor("text:Kept in the notes of #app");
  await app.press("label:/^web, Project thread/");
  await app.press("label:Hide Work");
  await app.press("Show");
  await app.waitFor("text:/Run the Safari tests/");
  expect(app.shows("label:Project notes")).toBe(true);
});

test("a second press never answers the next suggestion; in a small window a kept note is shown at once", async () => {
  const app = await page();
  await app.press("label:/^app, Project thread/");
  await app.press("label:Play suggest two");
  await app.press("Instructions · 2");
  await app.press("label:Dismiss >> nth=0");
  await app.press("label:Dismiss").catch(() => {});
  await new Promise((r) => setTimeout(r, 800));
  expect(sent(app).filter(([m]) => m === "projects.answerRule").map(([, p]) => p.id)).toEqual(["s1"]);
  await app.press("label:Dismiss");
  await app.waitUntil(() => sent(app).filter(([m]) => m === "projects.answerRule").length === 2);
  const small = await page({ width: 800 });
  await small.press("label:/^app, Project thread/");
  await small.press("label:Play suggest rule");
  await small.press("label:/^Show Work/");
  await small.press("Instructions · 1");
  await small.press("label:Keep as Note");
  await small.waitFor("text:/Run the Safari tests/");
  await small.waitFor("label:Project notes");
});

test("notes that can't be read again stay, with a line that says so", async () => {
  const app = await page();
  await app.press("label:/^app, Project thread/");
  await app.press("label:Notes");
  await app.waitFor("text:/then Mandarin/");
  await app.press("label:Play failing notes");
  await app.press("label:Reload");
  await app.waitFor("text:/Couldn't read the notes again/");
  expect(app.shows("text:/then Mandarin/")).toBe(true);
  await app.press("label:/^web, Project thread/");
  await app.waitFor("text:/Try Reload/");
  await app.press("label:Play failing notes");
  await app.press("label:Reload");
  await app.waitFor("text:/^Nothing yet/");
});

test("a suggested rule shows where the user looks, also for a project with no thread", async () => {
  const app = await page();
  await app.press("label:Play suggest rule");
  await app.press("label:Play suggest elsewhere");
  await app.waitFor("label:#app, 1 suggested rule. Open");
  await app.waitFor("label:#site, 1 suggested rule. Open");
  await app.waitFor("label:/^app, Project thread, 2 need you/");
  await app.press("label:#app, 1 suggested rule. Open");
  await app.waitFor("text:Run the Safari tests before you finish.");
  await app.press("label:/^Shepherd, /");
  await app.press("Work");
  await app.press("label:#site, 1 suggested rule. Open");
  await app.waitUntil(() => sent(app).some(([m, p]) => m === "threads.create" && p.project === "site"));
  await app.waitFor("text:Never push to main.");
  await app.press("label:Add to Instructions");
  await app.waitUntil(() => app.value("Instructions") === "Never push to main.");
});

test("a worker's own menu is on its row; the move of the notes says what it is", async () => {
  const app = await page();
  await app.rightClick("label:/^Draft the landlord letter/");
  expect(app.menu()!.map((e) => e.label)).toContain("Archive");
  await app.press("label:Play notes move");
  await app.waitFor("text:Shepherd · Moving its notes to the new layout, once");
});

test("in a small window the pane takes the chat's place, and only until it is closed", async () => {
  const app = await page({ width: 820 });
  expect(app.shows("label:Back to Work")).toBe(false);
  await app.press("label:Show Work, 2 need you");
  await app.waitFor("text:Needs you");
  await app.waitUntil(() => !app.shows("label:Message"));
  await app.press("label:/^app, Project thread/");
  await app.waitFor("label:Message");
  // Back on the first thread: its chat, not the pane again.
  await app.press("label:/^Shepherd, /");
  await app.waitFor("label:Show Work, 2 need you");
  expect(app.shows("label:Message")).toBe(true);
  // (Its own choice isn't kept; Shepherd's hello may be, on a slow machine.)
  expect(sent(app).some(([m, p]) => m === "prefs.set" && "workPane" in (p as object))).toBe(false);
});

test("in Chinese", async () => {
  const app = await page();
  await app.press("label:Play Chinese");
  await app.waitFor("text:需要你处理");
  expect(app.texts()).toContain("项目中");
  expect(app.shows("label:显示工作面板")).toBe(false);
  expect(app.shows("label:隐藏工作面板")).toBe(true);
  expect(app.texts()).toContain("运行命令");
  await app.press("例行任务");
  await app.waitFor("text:还没有例行任务");
  await app.press("笔记");
  await app.waitFor("text:项目");
});
