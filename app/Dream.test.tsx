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

test("the dream's message is a small note, not a bubble; its reply shows as any other", async () => {
  const app = await open("test/RemoteAgentHarness.tsx", OPTS);
  await dreamt(app);
  await app.waitFor("label:/^Shepherd dreamt/");
  expect(app.texts().some((t) => t.startsWith("Shepherd dreamt · "))).toBe(true);
  // Not as the user's words.
  expect(app.shows("text:Nightly dream")).toBe(false);
  expect(app.texts().some((t) => t.includes("shepherd-dream"))).toBe(false);
  await app.waitFor("text:/Dreamt: folded the login fix/");
  const { isDreamItem } = await import("./src/lib/format");
  expect(isDreamItem({ kind: "user", text: '<shepherd-dream date="2026-12-18">\nx\n</shepherd-dream>\n\nGo' })).toBe(true);
  expect(isDreamItem({ kind: "user", text: "Nightly dream", dream: "2026-12-18" })).toBe(true);
  expect(isDreamItem({ kind: "user", text: "Tell me about <shepherd-dream>" })).toBe(false);
  expect(isDreamItem({ kind: "assistant", text: "<shepherd-dream>" })).toBe(false);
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

test("Today: last night's summary as one quiet line", async () => {
  const app = await open("test/RemoteAgentHarness.tsx", OPTS);
  await dreamt(app);
  await app.press("Today");
  await app.waitFor("label:/^Last night: folded the login fix into one line/");
  const { lastNight } = await import("./src/features/BotHub");
  const now = Date.now();
  expect(lastNight({ enabled: true, time: "03:00", last: { at: now - 3_600_000, ok: true, summary: "a\nb" } }, now)).toBe("a b");
  expect(lastNight({ enabled: true, time: "03:00", last: { at: now - 19 * 3_600_000, ok: true, summary: "old" } }, now)).toBe(undefined);
  expect(lastNight({ enabled: true, time: "03:00", last: { at: now, ok: true, skipped: "quiet" } }, now)).toBe(undefined);
  expect(lastNight(null, now)).toBe(undefined);
});
