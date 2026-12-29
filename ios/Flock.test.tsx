// The lock screen's card and the links that open the app from it (src/lib/flock.ts). The card itself and the
// pushes are iOS's: they are checked in the simulator or on a device.
import { expect, open, test } from "nsh/test";
import { mergeCards, openLink, readCard, readOpenLink } from "./src/lib/flock";

const NOW = 1_800_000_000_000;

test("several Macs make one card: the counts together, who asks first, else the longest at work", () => {
  const a = { at: NOW - 5000, needs: 0, working: 2, rows: [{ title: "Port the parser", since: NOW - 900_000, agent: "A/1" }, { title: "Docs", since: NOW - 60_000, agent: "A/3" }] };
  const b = { at: NOW - 1000, needs: 1, working: 1, rows: [{ title: "Rebuild the archive", place: "app", ask: "Wants to run a command", agent: "B/2" }, { title: "Tests", since: NOW - 300_000, agent: "B/4" }] };
  const both = mergeCards([a, b], NOW)!;
  expect([both.needs, both.working, both.at]).toEqual([1, 3, NOW - 1000]);
  // Three at most, each with its own link.
  expect(both.rows.map((r) => [r.title, r.ask, readOpenLink(r.link!)])).toEqual([["Rebuild the archive", "Wants to run a command", "B/2"], ["Port the parser", undefined, "A/1"], ["Tests", undefined, "B/4"]]);
  // The same agent on a machine both reach: once.
  const x = { ...b, rows: [{ title: "Deploy", ask: "Wants to run a command", agent: "B/box:77" }], working: 0 };
  const y = { ...b, rows: [{ title: "Deploy", ask: "Wants to run a command", agent: "A/buildbox:77" }], working: 0 };
  expect([mergeCards([x, y], NOW)!.needs, mergeCards([x, y], NOW)!.rows.length]).toEqual([1, 1]);
  // A closed laptop's work leaves the card while another Mac's news is fresh; what it asked stays.
  const shut = { at: NOW - 40 * 60_000, needs: 1, working: 2, rows: [{ title: "Old question", ask: "Has a question for you", agent: "C/1" }, { title: "Old work", since: NOW - 9e6, agent: "C/2" }] };
  expect([mergeCards([a, shut], NOW)!.working, mergeCards([a, shut], NOW)!.rows.map((r) => r.title)]).toEqual([2, ["Old question", "Port the parser", "Docs"]]);
  // Alone it stays as it was: iOS says how old it is.
  expect(mergeCards([shut], NOW)!.working).toBe(2);
  // One that waits: a press goes to it. Several at work: home.
  expect(readOpenLink(both.link!)).toBe("B/2");
  expect(readOpenLink(mergeCards([a], NOW)!.link!)).toBe("");
  expect(mergeCards([a], NOW)!.rows[0].title).toBe("Port the parser");
  // A Mac that has said nothing for half a day doesn't count; with none, there is no card.
  expect(mergeCards([{ ...a, at: NOW - 13 * 3_600_000 }, b], NOW)!.working).toBe(1);
  expect(mergeCards([], NOW)).toBe(undefined);
});

test("what a push carries is taken only in its own form", () => {
  expect(readCard({ at: 1, needs: 2.7, working: -3, front: { title: "x".repeat(200), ask: 5 }, more: 1 })).toEqual({ at: 1, needs: 2, working: 0, rows: [{ title: "x".repeat(80) }] });
  expect(readCard({ at: 1, needs: 1, working: 0, rows: [{ title: "a", ask: "b", agent: "1" }, null, { ask: "no title" }, { title: "cut" }] })!.rows).toEqual([{ title: "a", ask: "b", agent: "1" }]);
  for (const bad of [null, "x", {}, { at: "1", needs: 1, working: 1 }, { at: NaN, needs: 1, working: 1 }]) expect(readCard(bad)).toBe(undefined);
  expect(readOpenLink("ade://pair#abc")).toBe(undefined);
  expect(readOpenLink(openLink("mac/buildbox:1a"))).toBe("mac/buildbox:1a");
});

test("such a link opens that chat, over whatever shows; one without an agent goes home", async () => {
  const app = await open("test/CrewHarness.tsx");
  await app.waitFor("label:Connected to Studio");
  await app.press("label:Settings");
  await app.openWithUrl(openLink(`${"A".repeat(43)}/a1`));
  await app.waitFor("label:The agent asks");
  await app.press("label:Home");
  await app.waitFor("label:Shepherd's threads");
  await app.press("label:Settings");
  await app.openWithUrl(openLink());
  await app.waitFor("label:Shepherd's threads");
});

test("Answer on the lock screen waits for that agent's own Mac, not the first to connect", async () => {
  const app = await open("test/TwoMacsHarness.tsx");
  await app.waitFor("label:Connected to Studio and Laptop");
  await app.openWithUrl(openLink(`${"A".repeat(43)}/nobody`));
  // One no Mac has: said, not a page that does nothing.
  await app.waitFor("text:That agent is gone.");
});
