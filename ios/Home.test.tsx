// Home on the fake Mac (test/fake-mac.ts): Shepherd's threads first, then the agents by machine
// with their cues, no terminals; the connection state, offline and back (foreground, Try Again).
import { expect, open, test, type App } from "nsh/test";

const readout = (app: App, name: string) => (app.texts().find((t) => t.startsWith(`${name}: `)) ?? "").slice(name.length + 2);

test("threads, then agents grouped by machine with their state cues", async () => {
  const app = await open("test/PairedHarness.tsx");
  await app.waitFor("text:Connected to Studio");
  await app.waitFor("label:Shepherd's threads");
  expect(app.shows("label:Inbox, Inbox, Idle")).toBe(true);
  expect(app.shows("label:app, Project thread, Working")).toBe(true);
  expect(app.shows("label:Release notes, Thread, New reply")).toBe(true);
  const t = app.texts();
  expect(t.indexOf("Inbox")).toBeLessThan(t.indexOf("Release notes"));
  // The Mac first, then buildbox; needing you before the rest.
  expect(app.shows("label:Agents on Studio")).toBe(true);
  expect(app.shows("label:Agents on buildbox")).toBe(true);
  expect(t.indexOf("Studio")).toBeLessThan(t.indexOf("buildbox"));
  expect(t.indexOf("Deploy the site")).toBeLessThan(t.indexOf("Fix the login form"));
  expect(app.shows("label:Deploy the site, Needs you")).toBe(true);
  expect(app.shows("label:Port the parser, Working")).toBe(true);
  expect(app.texts()).not.toContain("Remote shell");
  for (const m of ["agents.list", "machines.list", "threads.list"]) expect(readout(app, "calls").split(" ")).toContain(m);
});

test("offline: the banner says so with Try Again, Send is off; back online on return to the foreground", async () => {
  const app = await open("test/PairedHarness.tsx");
  await app.waitFor("text:Connected to Studio");
  await app.press("Play offline");
  await app.waitFor("text:Try Again");
  expect(app.texts().some((t) => t.startsWith("Offline"))).toBe(true);
  expect(app.shows("text:/^Couldn't reach the relay. Retrying in/")).toBe(true);
  expect(app.enabled("label:New Agent")).toBe(false);
  // Into a chat while offline: it says so, and the composer can't send.
  await app.press("label:Fix the login form, Idle");
  await app.waitFor("label:Offline");
  expect(app.enabled("label:Send")).toBe(false);
  await app.press("label:Home");
  // The app went to the background and came back: it dials at once.
  await app.setLifecycle("background");
  await app.setLifecycle("active");
  await app.waitFor("text:Connected to Studio");
  await app.press("Play offline");
  await app.waitFor("text:Try Again");
  await app.press("Try Again");
  await app.waitFor("text:Connected to Studio");
});

test("a coordinator whose swarm asks something needs you: the question in the list and over the field", async () => {
  const app = await open("test/PairedHarness.tsx");
  await app.waitFor("label:Port the docs, Needs you");
  expect(app.texts()).toContain("parser: Keep the old anchors?");
  await app.press("label:Port the docs, Needs you");
  await app.waitFor("label:The swarm asks: parser: Keep the old anchors?");
});
