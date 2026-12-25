// Questions between Shepherd's threads, on the fake core (`play.asks`).
import { expect, open, test } from "nsh/test";

const page = async (o: object = {}) => {
  const app = await open("test/WorkHarness.tsx", { platform: "macos", width: 1280, height: 820, ...o });
  await app.waitFor("label:/^app, Project thread/");
  await app.press("label:Play asks");
  await app.waitFor("text:I asked #app.");
  return app;
};

test("the main chat says whom it asked, how that went, and whose answer a reply came from", async () => {
  const app = await page();
  await app.waitFor("label:Asked #app: How long does a sign-in last, and why?, Answered. Open the thread");
  expect(app.shows("label:Asked #app: Who set up the mail server?, Waiting for its answer. Open the thread")).toBe(true);
  expect(app.shows("label:Asked #web: Who set up the mail server?, No answer. Open the thread")).toBe(true);
  // The choice its answer brought is put here, as buttons, under where it came from.
  expect(app.shows("label:From #app")).toBe(true);
  expect(app.shows("text:Do the same on web?")).toBe(true);
  expect(app.shows("label:/^No answer from #web/")).toBe(true);
  expect(app.texts().some((t) => t.includes("[ADE]") && !t.startsWith("sent: "))).toBe(false);
  // A choice in a turn that also asked keeps its buttons, with the question under it.
  expect(app.shows("text:Wait for app's date?")).toBe(true);
  expect(app.shows("label:Asked #app: When was app begun?, Needs you. Open the worker")).toBe(true);
  // The user needn't wait: the core is told, and the line says it.
  await app.press("label:Stop Waiting >> nth=0");
  await app.waitFor("label:Asked #app: Who set up the mail server?, Stopped waiting. Open the thread");
  await app.press("label:Asked #app: How long does a sign-in last, and why?, Answered. Open the thread");
  await app.waitFor("text:It is the yearly plan, says the main chat.");
});

test("a thread's chat shows the question put to it, and its own with the answer", async () => {
  const app = await page();
  await app.press("label:/^app, Project thread/");
  await app.waitFor("text:Question from the main chat: How long does a sign-in last, and why?");
  expect(app.shows("label:Asked the main chat: Which plan did the user pick?, Answered. Open the thread")).toBe(true);
  await app.waitFor("text:From the main chat");
  await app.press("label:Show the details >> nth=1");
  await app.waitFor("text:The yearly one.");
  await app.press("label:From the main chat. Open the thread");
  await app.waitFor("text:I asked #app.");
});

test("what isn't loaded isn't guessed; one said nothing about keeps its question apart from the next reply", async () => {
  const { askStates } = await import("./src/lib/asks");
  const { inboxBubbles } = await import("./src/features/Inbox");
  const { attentionNotes } = await import("./src/features/attention");
  expect([askStates([], undefined, false)("a").state, askStates([], undefined, true)("a").state, askStates([], { unasked: ["a"] }, false)("a").state]).toEqual(["", "none", "stopped"]);
  const step = { id: "t", kind: "tool", name: "Bash", title: "", detail: "ade thread ask app x", result: '{"asked":"aaaa1111","question":"x","thread":"p","title":"#app"}', status: "done" } as any;
  const b = inboxBubbles([{ id: "g", title: "Shepherd", general: true, items: [{ id: "u", kind: "user", text: "Ask app" }, step, { id: "u2", kind: "user", text: "Never mind" }, { id: "r", kind: "assistant", text: "Fine." }] }]);
  expect(b.map((x: any) => [x.kind, x.text, x.asks?.length ?? 0])).toEqual([["user", "Ask app", 0], ["reply", "", 1], ["user", "Never mind", 0], ["reply", "Fine.", 0]]);
  // A thread that only answered another is no news.
  const a = { id: "p", title: "app", state: "done", role: "bot", project: "bot", cwd: "/", activityMs: 1 } as any;
  const note = (x: object) => attentionNotes(new Map([["p", "working"]]) as any, [{ ...a, ...x }], () => false).length;
  expect([note({}), note({ answering: true })]).toEqual([1, 0]);
});
