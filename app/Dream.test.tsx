// Shepherd's nightly dream on the fake core (test/fake-core.ts): the built-in row above the
// routines (its switch, its time, Dream Now), the dream's message shown as a quiet note rather
// than the user's bubble, and last night's line in Today.
import { expect, open, test, type App } from "nsh/test";

const OPTS = { platform: "macos", width: 1100, height: 760 } as const;
const callList = (app: App) => (app.texts().find((t) => t.startsWith("calls: ")) ?? "").split(" ").slice(1);

async function dreamt(app: App) {
  await app.waitFor("text:Port the parser");
  await app.press("Play dream");
  await app.waitFor("text:Two pull requests wait for review.");
}

test("in the main chat, a dream is one quiet line: no message, no steps, no reply", async () => {
  const app = await open("test/RemoteAgentHarness.tsx", OPTS);
  await dreamt(app);
  await app.waitFor("text:/^Dreamt · folded the login fix into one line/");
  // Not as the user's words.
  expect(app.shows("text:Nightly dream")).toBe(false);
  expect(app.texts().some((t) => t.includes("shepherd-dream"))).toBe(false);
  // Nor as a reply: not its other words, its own "Dreamt:", or a bubble tagged as the dream's.
  expect(app.texts().some((t) => /Rewrote MEMORY|Dreamt:/.test(t) || t === "Dream")).toBe(false);
  const { isDreamItem } = await import("./src/lib/format");
  expect(isDreamItem({ kind: "user", text: '<shepherd-dream date="2026-12-18">\nx\n</shepherd-dream>\n\nGo' })).toBe(true);
  expect(isDreamItem({ kind: "user", text: "Nightly dream", dream: "2026-12-18" })).toBe(true);
  expect(isDreamItem({ kind: "user", text: "Tell me about <shepherd-dream>" })).toBe(false);
  expect(isDreamItem({ kind: "assistant", text: "<shepherd-dream>" })).toBe(false);
});

test("a dream's turn folds into its message; what is not the dream's stays", async () => {
  const { foldDreams, dreamtOf } = await import("./src/lib/dreams");
  const say = (id: string, kind: string, text: string, more = {}) => ({ id, kind, text, ...more });
  const dream = say("d", "user", '<shepherd-dream date="2026-12-29">\nx\n</shepherd-dream>\n\nTidy');
  const chat = [say("u", "user", "Hi"), say("a", "assistant", "Hello."), dream, say("t", "tool", ""), say("r", "assistant", "Done.\n\nDreamt: 更新 `PROJECTS.md`\nDreamt: more"), say("u2", "user", "Morning"), say("a2", "assistant", "Good morning.")];
  const over = foldDreams(chat, false);
  expect(over.map((x) => x.id)).toEqual(["u", "a", "d", "u2", "a2"]);
  expect(dreamtOf(over[2])).toEqual({ line: "更新 PROJECTS.md", live: false });
  // The same row while it says the same; the same array without a dream.
  expect(foldDreams(chat, false)[2] === over[2]).toBe(true);
  const plain = chat.slice(0, 2);
  expect(foldDreams(plain, true) === plain).toBe(true);
  // Under way: live, with nothing said yet.
  expect(dreamtOf(foldDreams(chat.slice(0, 4), true)[2])).toEqual({ line: "", live: true });
  // Over with its line: a command, or a turn that begins without a message, is not the dream's.
  expect(foldDreams([dream, say("r", "assistant", "Dreamt: x"), say("w", "assistant", "The build passed.")], true).map((x) => x.id)).toEqual(["d", "w"]);
  expect(foldDreams([dream, say("t", "tool", ""), say("c", "command", "/review"), say("w", "assistant", "Two gaps.")], true).map((x) => x.id)).toEqual(["d", "c", "w"]);
  // Its line said, one more edit, and said again: all the dream's, by its marks.
  const m = { dream: "2026-12-29" };
  expect(foldDreams([dream, say("r", "assistant", "Dreamt: x", m), say("t", "tool", "", m), say("r2", "assistant", "Dreamt: x and y", m)], true).map((x) => [x.id, dreamtOf(x)])).toEqual([["d", { line: "x and y", live: false }]]);
  // Stopped before its line: over, not "Dreaming…" again with the user's next message.
  expect(dreamtOf(foldDreams([dream, say("i", "system", "Interrupted", { tone: "warn" })], true)[0])).toEqual({ line: "", live: false });
  // The CLI's own failure stays; and a page that begins in the middle of one shows no stray reply.
  expect(foldDreams([dream, say("e", "system", "API error", { tone: "error" })], false).map((x) => x.id)).toEqual(["d", "e"]);
  expect(foldDreams([say("r", "assistant", "Dreamt: x", { dream: "2026-12-29" }), say("u2", "user", "Morning")], false).map((x) => x.id)).toEqual(["u2"]);
});

test("a project's notes: tidied every night by its own thread, and a switch for it", async () => {
  const { lastNight } = await import("./src/features/BotHub");
  const now = Date.now();
  const last = { at: now - 3_600_000, ok: true, summary: "folded the exports" };
  const d = { enabled: true, time: "03:00", last: { at: now, ok: true, skipped: "quiet" as const }, projects: [{ project: "app", on: true, last }, { project: "web", on: false }] };
  expect(lastNight(d, now, "app")).toBe("folded the exports");
  expect(lastNight(d, now, "web")).toBe(undefined);
  // The main chat had nothing of its own to tidy.
  expect(lastNight(d, now)).toBe("tidied the notes of #app");
});

test("Routines: the Dream row above the routines; its switch, time and Dream Now call the core", async () => {
  const app = await open("test/RemoteAgentHarness.tsx", OPTS);
  await dreamt(app);
  await app.press("Routines");
  await app.waitFor("label:Built in");
  expect(app.shows("text:Dream")).toBe(true);
  expect(app.texts().some((t) => /^Nightly at .+ while you're away$/.test(t))).toBe(true);
  // The last result: last night's summary.
  expect(app.texts().some((t) => t.startsWith("Folded the login fix into one line"))).toBe(true);
  expect(callList(app)).toContain("dream.get");
  // Off.
  await app.press("label:Dream on");
  await app.waitUntil(() => callList(app).includes("dream.set"));
  await app.waitUntil(() => app.texts().some((t) => t.endsWith("while you're away · Off")));
  // A new time, typed as the Mac shows it.
  await app.rightClick("label:/^Dream\\. /");
  expect(app.menu()!.map((e) => e.label)).toEqual(["Change Time…", "Dream Now"]);
  await app.chooseMenuItem("Change Time…");
  await app.waitFor("label:Dream Time");
  await app.clear("label:Time");
  await app.type("label:Time", "4:30 am");
  expect(app.value("label:Time")).toBe("4:30 am");
  await app.press("text:Save");
  await app.waitUntil(() => !app.shows("label:Dream Time"));
  await app.waitUntil(() => app.texts().some((t) => /^Nightly at 0?4:30/.test(t)));
  // Dream Now.
  await app.rightClick("label:/^Dream\\. /");
  await app.chooseMenuItem("Dream Now");
  await app.waitUntil(() => callList(app).includes("dream.run"));
  await app.waitFor("text:Dreaming…");
});

test("Work, beside the main chat: last night's summary as one quiet line", async () => {
  const app = await open("test/RemoteAgentHarness.tsx", OPTS);
  await dreamt(app);
  await app.waitFor("label:/^Last night: folded the login fix into one line/");
  const { lastNight } = await import("./src/features/BotHub");
  const now = Date.now();
  expect(lastNight({ enabled: true, time: "03:00", last: { at: now - 3_600_000, ok: true, summary: "a\nb" } }, now)).toBe("a b");
  expect(lastNight({ enabled: true, time: "03:00", last: { at: now - 19 * 3_600_000, ok: true, summary: "old" } }, now)).toBe(undefined);
  expect(lastNight({ enabled: true, time: "03:00", last: { at: now, ok: true, skipped: "quiet" } }, now)).toBe(undefined);
  expect(lastNight(null, now)).toBe(undefined);
});
