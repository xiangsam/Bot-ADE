// Reminders and routines in the main chat, on the fake core: the cards of those Shepherd made, checks with
// nothing to report as one line, a reminder's reply under its name; then the list and the editor.
import { expect, open, test, type App } from "nsh/test";

const OPTS = { platform: "macos", width: 1100, height: 760 } as const;
async function chat(app: App) {
  await app.waitFor("text:Port the parser");
  await app.press("Play routines");
  await app.waitFor("text:Time to send the invoice, as you asked.");
}

test("main chat: cards for what was made, one line for the quiet checks, the reminder by name", async () => {
  const app = await open("test/RemoteAgentHarness.tsx", OPTS);
  await chat(app);
  await app.waitFor("text:Call the bank");
  await app.waitFor("text:/^Once · Tomorrow/");
  await app.waitFor("text:/^Mon, Thu at /");
  await app.waitFor("text:/^× 3 · Nothing to report/");
  await app.waitFor("text:Reminder · Send the invoice");
  // Neither ADE's words nor what was said on the way.
  expect(app.texts().some((t) => t.includes("[ADE]") || t.includes("(nothing") || t === "Checking the build.")).toBe(false);
  // What was said on the way is a press away.
  await app.press("label:/^Build check × 3/");
  await app.waitFor("text:/Checking the build\\.$/");
  await app.press("label:/^Call the bank\\. Once/");
  await app.waitFor("text:Edit Reminder");
  await app.press("text:Cancel");
});

test("Routines: what is to come first; a reminder edited to a weekly routine; the past refused", async () => {
  const app = await open("test/RemoteAgentHarness.tsx", OPTS);
  await chat(app);
  await app.press("Routines");
  await app.waitFor("label:Built in");
  await app.press("label:/^Open pull requests\\. .*Next/ >> nth=1");
  await app.waitFor("text:Edit Routine");
  await app.press("label:Wed");
  await app.press("label:Mon");
  await app.press("label:Wed");
  await app.press("label:Thu");
  await app.waitFor("text:Choose a day");
  await app.press("label:Wed");
  await app.press("label:Thu");
  await app.press("text:Save");
  await app.waitUntil(() => app.texts().some((t) => t.startsWith("Wed, Thu at ")));
  await app.press("text:New Routine");
  await app.type("label:Title", "Tea");
  await app.type("label:Prompt", "Tell me the tea is ready.");
  await app.press("label:Schedule: Daily at");
  await app.press("text:Once…");
  await app.waitFor("label:Day: Tomorrow");
  await app.clear("label:Time");
  await app.type("label:Time", "7:15 am");
  await app.press("text:Add Reminder");
  await app.waitUntil(() => app.texts().some((t) => /^Once · Tomorrow 0?7:15/.test(t)));
});

test("a routine's turn is told of once it says something, never when it had nothing", async () => {
  const { attentionNotes, remember } = await import("./src/features/attention");
  const { quietRows, routinesMade } = await import("./src/lib/routines");
  const { dispatchOf } = await import("./src/features/ChatView");
  const a = { id: "p", title: "Shepherd", role: "bot", project: "bot", cwd: "/", activityMs: 1 } as any;
  const prev = new Map([["p", "working"]]) as any;
  const step = (x: object) => {
    const list = [{ ...a, state: "done", ...x }] as any;
    const n = attentionNotes(prev, list, () => false).length;
    remember(prev, list);
    return n;
  };
  expect([step({ hush: "wait" }), step({ hush: "quiet" }), step({ hush: "quiet" })]).toEqual([0, 0, 0]);
  expect([step({ state: "working" }), step({ hush: "wait" }), step({}), step({})]).toEqual([0, 0, 1, 0]);
  const it = { id: "t", kind: "tool", name: "Bash", title: "", detail: 'ade routine add --in 5m "ade dispatch later"', result: '{"now": "x", "id": "7d6f0a11-0000-4000-8000-000000000001", "title": "a \\"b\\"", "when": "Once, x"}\n{"now": "x", "id": "7d6f0a11-0000-4000-8000-000000000002", "title": "c", "when": "Daily"}\n{"now": "x", "routines": [{"id": "7d6f0a11-0000-4000-8000-000000000003"}]}', status: "done" } as any;
  expect(dispatchOf(it)).toBe(undefined);
  expect(routinesMade(it).map((r) => [r.id.slice(-1), r.title, r.once])).toEqual([["1", 'a "b"', true], ["2", "c", false]]);
  // A thread's quiet checks: one line on the last row; one that said something between them parts them.
  const due = (n: number, reply: string) => [{ id: `n${n}`, kind: "user", text: "[ADE] Routine “B” (7d6f0a11): x" }, { id: `s${n}`, kind: "assistant", text: "Checking." }, { id: `r${n}`, kind: "assistant", text: reply }];
  const quiet = "(nothing to report)";
  const items = [...due(1, quiet), ...due(2, quiet), ...due(3, "It failed."), ...due(4, quiet)] as any;
  const rows = quietRows(items, false, () => false);
  expect([...rows].filter(([, r]) => r.at === "last").map(([i, r]) => [i, r.line!.times])).toEqual([[5, 2], [11, 1]]);
  expect(rows.size).toBe(9);
  expect(quietRows(items, true, () => false).size).toBe(6);
  expect(step({ state: "working" }) + step({ reminding: true })).toBe(0);
});
