// Home on the fake Mac (test/fake-mac.ts): Shepherd's threads on one side, the user's agents with their
// cues on the other, no terminals; the connection state, offline and back (foreground, Try Again).
import { expect, open, test, type App } from "nsh/test";

const readout = (app: App, name: string) => (app.texts().find((t) => t.startsWith(`${name}: `)) ?? "").slice(name.length + 2);

const t0 = (app: App) => app.texts().join("\n");

test("Shepherd's side has its threads; the Agents side the user's agents by what they need, no terminals", async () => {
  const app = await open("test/PairedHarness.tsx");
  await app.waitFor("label:Connected to Studio");
  await app.waitFor("label:Shepherd's threads");
  expect(app.shows("label:Shepherd, Main chat, Idle")).toBe(true);
  expect(app.shows("label:app, Project thread, Working")).toBe(true);
  expect(app.shows("label:Release notes, Thread, New reply")).toBe(true);
  // The flock in a line: who needs the user, who works.
  expect(t0(app)).toContain("2 need you · ");
  // The user's own aren't among them.
  expect(app.shows("label:Fix the login form, Idle")).toBe(false);
  await app.press("label:/^Agents(, needs you)?$/");
  const t = app.texts();
  for (const [x, y] of [["Needs You", "Deploy the site"], ["Deploy the site", "Working"], ["Working", "Port the parser"], ["Port the parser", "Fix the login form"]]) expect(t.indexOf(x)).toBeLessThan(t.indexOf(y));
  expect(app.shows("label:Deploy the site, Needs you")).toBe(true);
  expect(app.shows("label:Port the parser, Working")).toBe(true);
  expect(t).not.toContain("Remote shell");
  for (const m of ["agents.list", "machines.list", "threads.list"]) expect(readout(app, "calls").split(" ")).toContain(m);
});

test("offline: the banner says so with Try Again, Send is off; back online on return to the foreground", async () => {
  const app = await open("test/PairedHarness.tsx");
  await app.waitFor("label:Connected to Studio");
  await app.press("Play offline");
  await app.waitFor("text:Try Again");
  expect(app.shows("text:Studio is offline")).toBe(true);
  expect(app.shows("text:Couldn't reach the relay.")).toBe(true);
  // Nothing says it as if it were live: no counts, no dots on the sides.
  expect(app.texts().some((t) => t.startsWith("Offline since"))).toBe(true);
  expect(t0(app)).not.toContain("need you");
  expect(app.shows("label:Agents, needs you")).toBe(false);
  await app.press("label:/^Agents(, needs you)?$/");
  expect(app.enabled("label:New Agent")).toBe(false);
  // Into a chat while offline: it says so, and the composer can't send.
  await app.press("label:Fix the login form, Idle");
  await app.waitFor("label:Offline");
  expect(app.enabled("label:Send")).toBe(false);
  await app.press("label:Home");
  // The app went to the background and came back: it dials at once.
  await app.setLifecycle("background");
  await app.setLifecycle("active");
  await app.waitFor("label:Connected to Studio");
  await app.press("Play offline");
  await app.waitFor("text:Try Again");
  // It says at once that it dials, and still does while it takes its time.
  await app.press("Play slow dialing");
  await app.press("Try Again");
  expect(app.shows("text:Connecting to Studio…")).toBe(true);
  expect(app.shows("text:Try Again")).toBe(false);
  await app.wait(800);
  expect(app.shows("text:Connecting to Studio…")).toBe(true);
  await app.waitFor("label:Connected to Studio");
});

test("gone for a moment, a Mac changes nothing on the page", async () => {
  const app = await open("test/PairedHarness.tsx");
  await app.waitFor("label:Connected to Studio");
  // (A press waits for what moves: on a holiday, for all that falls past the page, and the moment would be over.)
  await app.wait(5000);
  await app.press("Play offline");
  await app.wait(600);
  expect(app.shows("text:Studio is offline")).toBe(false);
  expect(t0(app)).toContain("2 need you · ");
  await app.press("Play online");
  await app.wait(2500);
  expect(app.shows("text:Studio is offline")).toBe(false);
  await app.waitFor("label:Connected to Studio");
});

test("a coordinator whose swarm asks something needs you: the question in the list and over the field", async () => {
  const app = await open("test/PairedHarness.tsx");
  await app.press("label:/^Agents(, needs you)?$/");
  await app.waitFor("label:Port the docs, Needs you");
  expect(app.texts()).toContain("parser: Keep the old anchors?");
  await app.press("label:Port the docs, Needs you");
  await app.waitFor("label:The swarm asks: parser: Keep the old anchors?");
});
