// What a project's thread had looked into: the line while a worker looks, and its answer (lib/looks.ts), on the
// fake core.
import { expect, open, test } from "nsh/test";
import { inboxBubbles } from "./src/features/Inbox";
import { foldFound, foundIn, looksOf } from "./src/lib/looks";
import { newsRows } from "./src/lib/report";

const OPTS = { platform: "macos", width: 1180, height: 820 } as const;
const note = (answer: string) => `[ADE] Worker “Where?” (buildbox:1a2b3c4d, buildbox · app) finished its turn. It looked into “Where?” and the user has its answer:\n\n${answer}\n\n(The user reads this answer as it is. So don't)`;

test("read from the note: whose, what was asked and the whole answer; a survey or a plain worker's news isn't one", () => {
  const it = { kind: "user", text: note("In `a.ts`.\n\n(Or so I think.)") };
  expect(foundIn(it)).toEqual({ id: "buildbox:1a2b3c4d", question: "Where?", answer: "In `a.ts`.\n\n(Or so I think.)" });
  expect(foundIn({ kind: "user", text: it.text.replace("buildbox · app)", "My Mac (2) · app (copy))") })?.answer).toBe("In `a.ts`.\n\n(Or so I think.)");
  expect(foundIn({ kind: "assistant", text: it.text })).toBe(undefined);
  expect(foundIn({ kind: "user", text: "[ADE] Worker “x” (1a2b3c4d, app) finished its turn. It got to know the project for you, who lead it:\n\nx" })).toBe(undefined);
  expect(foundIn({ kind: "user", text: "It looked into “x”" })).toBe(undefined);
});

test("nothing to add is left out after an answer, and only there", () => {
  const u = { id: "u", kind: "user", text: note("There.") };
  const quiet = { id: "q", kind: "assistant", text: "(nothing to report)" };
  const more = { id: "m", kind: "assistant", text: "You decided otherwise in November." };
  expect(foldFound([u, quiet]).map((x) => x.id)).toEqual(["u"]);
  expect(foldFound([u, more]).map((x) => x.id)).toEqual(["u", "m"]);
  // The step it answers goes with it; one still out, asked of the same worker after that, stays.
  const step = (id: string) => ({ id, kind: "tool", name: "Bash", detail: 'ade look "Where?"', result: '{"look": "buildbox:1a2b3c4d-9", "question": "Where?"}' });
  expect(foldFound([step("s1"), u, quiet, step("s2")]).map((x) => x.id)).toEqual(["u", "s2"]);
  const plain = [{ id: "v", kind: "user", text: "Check" }, quiet];
  expect(foldFound(plain) === plain).toBe(true);
});

test("a sentence or a headline after an answer never puts the answer away as a worker's routine news", () => {
  for (const text of ["You decided otherwise in November.", "**It goes against what was agreed**\n- Agreed: only at release\n\nShall I have it changed?"]) {
    const items = [{ id: "u", kind: "user", text: note("There.") }, { id: "t", kind: "thinking", text: "Hm" }, { id: "m", kind: "assistant", text }] as any[];
    expect(newsRows(items, false, () => false).size).toBe(0);
    const b = inboxBubbles([{ id: "g", title: "Shepherd", general: true, items }]);
    expect(b.map((x: any) => [x.kind, x.text, x.news])).toEqual([["found", "There.", undefined], ["reply", text, undefined]]);
  }
  // After an answer with nothing to add, the next worker's news is a line of its own.
  const next = [{ id: "u", kind: "user", text: note("There.") }, { id: "n", kind: "user", text: "[ADE] Worker “Fix” (1a2b3c4d, app) finished its turn. Its last reply: Done." }, { id: "r", kind: "assistant", text: "Fixed." }] as any[];
  expect([...newsRows(next, false, () => false)].map(([i, r]) => [i, r.at])).toEqual([[1, "note"], [2, "reply"]]);
});

test("the step: a look, a survey, and one that was refused", () => {
  const run = (result: string) => ({ id: "t", kind: "tool", name: "Bash", detail: '/x/ade look "Where?"', result });
  expect(looksOf(run('{\n  "look": "a1",\n  "question": "Where \\"it\\" is?",\n  "note": "x"\n}'))).toEqual([{ worker: "a1", question: 'Where "it" is?' }]);
  expect(looksOf(run('{"survey": "a2", "note": "x"}'))).toEqual([{ worker: "a2", question: "", survey: true }]);
  expect(looksOf(run('{"error": "Which project?"}')).length).toBe(0);
  expect(looksOf({ ...run('{"look": "a1", "question": "x"}'), detail: "ade overview" }).length).toBe(0);
});

test("a line while it looks, then the worker's own answer whole; the worker leaves the list, and both lead to it", async () => {
  const app = await open("test/RemoteAgentHarness.tsx", OPTS);
  await app.waitFor("text:Port the parser");
  await app.press("Play look");
  await app.waitFor("text:Looking into it");
  await app.waitFor("text:/^Read sync\\.ts · 1[4-9]s$/");
  expect(app.shows("label:Working")).toBe(true);
  await app.press("Play look done");
  await app.waitFor("text:/^From the code · /");
  expect(app.texts().some((t) => t.includes("I couldn't find what happens when the clock"))).toBe(true);
  // The answer is in the line's place.
  expect(app.texts().some((t) => /^Look(ing|ed) into it$/.test(t))).toBe(false);
  // Not ADE's note, nor the thread's "nothing to report".
  expect(app.texts().some((t) => /\\[ADE\\]|finished its turn|othing to report/.test(t))).toBe(false);
  await app.waitUntil(() => !app.shows("label:Working"));
  await app.press("label:/^From the code: How does syncing work/");
  await app.waitUntil(() => app.shows("label:/^How does syncing work\\?\\. Agent actions/"));
});

test("the thread adds a sentence to the answer: both show", async () => {
  const app = await open("test/RemoteAgentHarness.tsx", OPTS);
  await app.waitFor("text:Port the parser");
  await app.press("Play look");
  await app.waitFor("text:Looking into it");
  await app.press("Play look done, with a word more");
  await app.waitFor("text:/^One more thing: the interval/");
  expect(app.shows("text:/^From the code · /")).toBe(true);
  expect(app.texts().some((t) => t.includes("I couldn't find what happens when the clock"))).toBe(true);
});

test("a project being explored shows in its thread, though no step of the thread's began it", async () => {
  const app = await open("test/RemoteAgentHarness.tsx", OPTS);
  await app.waitFor("text:Port the parser");
  await app.press("Play explore");
  await app.waitFor("text:Getting to know the project");
  await app.waitFor("text:/^Read sync\\.ts · 1[4-9]s$/");
  await app.press("label:/^Getting to know the project/");
  await app.waitUntil(() => app.shows("label:/^Getting to know app\\. Agent actions/"));
});
