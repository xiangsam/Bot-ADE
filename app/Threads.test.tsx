// Shepherd's threads on the fake core (test/fake-core.ts): the list beside its chat, switching,
// New Thread, archiving from a thread's menu, the sidebar's one Shepherd row, and the Inbox feed
// left out of the user's bubble.
import { expect, open, test, type App } from "nsh/test";

const OPTS = { platform: "macos", width: 1100, height: 760 } as const;
const callList = (app: App) => (app.texts().find((t) => t.startsWith("calls: ")) ?? "").split(" ").slice(1);

async function threads(app: App) {
  await app.waitFor("text:Port the parser");
  await app.press("Play threads");
  // At this width the pane starts folded beside the messages: unfold it.
  await app.waitFor("label:Show Threads");
  await app.press("label:Show Threads");
  await app.waitFor("label:Shepherd's threads");
  await app.waitFor("text:Shipping it from #app.");
}

test("the thread list: the Inbox first, then the latest active, each with its cue", async () => {
  const app = await open("test/RemoteAgentHarness.tsx", OPTS);
  await threads(app);
  expect(app.shows("label:Inbox, Inbox, Idle")).toBe(true);
  expect(app.shows("label:app, Project thread, Working")).toBe(true);
  expect(app.shows("label:Release notes, Thread, New reply")).toBe(true);
  // In the column (the sidebar's workspace chips name "app" too).
  const texts = app.texts().slice(app.texts().indexOf("Threads"));
  expect(texts.indexOf("Inbox")).toBeLessThan(texts.indexOf("app"));
  expect(texts.indexOf("app")).toBeLessThan(texts.indexOf("Release notes"));
  // Not over Today or Routines.
  await app.press("Today");
  expect(app.shows("label:Shepherd's threads")).toBe(false);
  await app.press("Chat");
  await app.waitFor("label:Shepherd's threads");
});

test("the Inbox's feed of the other threads is left out of the user's bubble", async () => {
  const app = await open("test/RemoteAgentHarness.tsx", OPTS);
  await threads(app);
  await app.waitFor("text:Ship the app fix");
  expect(app.texts().some((t) => t.includes("shepherd-feed") || t.includes("Context only"))).toBe(false);
  const { stripFeed } = await import("./src/lib/format");
  expect(stripFeed("<shepherd-feed>\n1. #app: x\n</shepherd-feed>\n\nGo")).toBe("Go");
  expect(stripFeed("Go <b>on</b>")).toBe("Go <b>on</b>");
});

test("choosing a thread shows its chat; the sidebar keeps one Shepherd row, which opens the last thread", async () => {
  const app = await open("test/RemoteAgentHarness.tsx", OPTS);
  await threads(app);
  await app.press("label:app, Project thread, Working");
  await app.waitFor("text:The login fix is merged in app.");
  expect(app.shows("text:Shipping it from #app.")).toBe(false);
  expect(callList(app)).toContain("chat.open");
  // The header says whose thread it is.
  expect(app.texts()).toContain("Shepherd");
  // Away and back through the sidebar: one row for Shepherd, opening #app again.
  await app.press("Play select login");
  await app.waitUntil(() => !app.shows("label:Shepherd's threads"));
  const rows = app.texts().filter((t) => t === "Shepherd");
  expect(rows.length).toBe(1);
  await app.press("text:Shepherd >> nth=0");
  await app.waitFor("text:The login fix is merged in app.");
});

test("a thread needing you shows on the sidebar's Shepherd row and in the list", async () => {
  const app = await open("test/RemoteAgentHarness.tsx", OPTS);
  await threads(app);
  await app.press("Play thread blocked");
  await app.waitFor("label:app, Project thread, Needs you");
  // The row opens the Inbox, yet says a thread needs you.
  await app.waitUntil(() => app.shows("label:/^Shepherd, .*Needs you$/"));
});

test("New Thread lists the workspaces and a topic thread; a topic asks for a name and opens the new thread", async () => {
  const app = await open("test/RemoteAgentHarness.tsx", OPTS);
  await threads(app);
  app.onDialog((d) => (d.title === "New Topic Thread" ? "Create" : null));
  await app.press("label:New Thread");
  // app's thread is there already (✓); the same repo on buildbox is the same thread.
  expect(app.menu()!.map((e) => [e.label, !!e.checked])).toEqual([["app", true], ["Topic Thread…", false]]);
  await app.chooseMenuItem("Topic Thread…");
  await app.waitUntil(() => app.dialogs().some((d) => d.title === "New Topic Thread"));
  await app.waitFor("label:New Thread, Thread, Idle");
  expect(callList(app)).toContain("threads.create");
  // It is the one shown.
  await app.waitFor("text:This thread keeps to its topic. Shepherd's other threads go on as they were.");
  await app.press("Play open app thread");
  await app.waitFor("text:The login fix is merged in app.");
  expect(app.texts().filter((t) => t === "app").length).toBeGreaterThan(0);
});

test("a thread's menu archives it (not the Inbox's); the Inbox shows if it was open", async () => {
  const app = await open("test/RemoteAgentHarness.tsx", OPTS);
  await threads(app);
  await app.press("label:Release notes, Thread, New reply");
  await app.waitFor("text:Drafted the release notes.");
  await app.rightClick("label:/^Release notes, Thread/");
  expect(app.menu()!.map((e) => e.label)).toEqual(["Rename…", "Archive Thread"]);
  await app.chooseMenuItem("Archive Thread");
  await app.waitUntil(() => !app.shows("label:/^Release notes, Thread/"));
  expect(callList(app)).toContain("threads.archive");
  await app.waitFor("text:Shipping it from #app.");
  // The Inbox has no menu: it can't be archived.
  await app.rightClick("label:Inbox, Inbox, Idle");
  expect(app.menu()).toBe(null);
  // Nor from the sidebar's Shepherd row, which opens the Inbox.
  await app.rightClick("label:/^Shepherd, /");
  expect((app.menu() ?? []).map((e) => e.label)).toContain("Rename…");
  expect((app.menu() ?? []).map((e) => e.label)).not.toContain("Archive");
  expect((app.menu() ?? []).map((e) => e.label)).not.toContain("Archive…");
});

test("archiving a thread from the sidebar's Shepherd row archives it as a thread: the Inbox shows", async () => {
  const app = await open("test/RemoteAgentHarness.tsx", OPTS);
  await threads(app);
  await app.press("label:Release notes, Thread, New reply");
  await app.waitFor("text:Drafted the release notes.");
  app.onDialog((d) => (d.title?.startsWith("Archive") ? "Archive" : null));
  await app.rightClick("label:/^Shepherd, /");
  await app.chooseMenuItem("Archive…");
  await app.waitUntil(() => callList(app).includes("threads.archive"));
  expect(callList(app)).not.toContain("agents.archive");
  // Still in Shepherd, on the Inbox, not on the next agent down the sidebar.
  await app.waitFor("text:Shipping it from #app.");
});

test("folded, the pane's cue says what another thread wants: amber when one needs you", async () => {
  const app = await open("test/RemoteAgentHarness.tsx", OPTS);
  await app.waitFor("text:Port the parser");
  await app.press("Play threads");
  await app.waitFor("label:Show Threads");
  await app.waitFor("label:A thread has a new reply");
  await app.press("Play thread blocked");
  await app.waitFor("label:A thread needs you");
});

test("the pane sits at the top right: folded where the messages need the room, open where it fits", async () => {
  const narrow = await open("test/RemoteAgentHarness.tsx", OPTS);
  await narrow.waitFor("text:Port the parser");
  await narrow.press("Play threads");
  await narrow.waitFor("label:Show Threads");
  expect(narrow.shows("label:Shepherd's threads")).toBe(false);
  // Folded, it names the thread in view, and has a cue when another one has news.
  expect(narrow.texts()).toContain("Inbox");
  await narrow.press("label:Show Threads");
  await narrow.waitFor("label:Shepherd's threads");
  await narrow.press("label:Fold Threads");
  await narrow.waitUntil(() => !narrow.shows("label:Shepherd's threads"));

  const wide = await open("test/RemoteAgentHarness.tsx", { ...OPTS, width: 1600 });
  await wide.waitFor("text:Port the parser");
  await wide.press("Play threads");
  await wide.waitFor("label:Shepherd's threads");
  expect(wide.shows("label:Fold Threads")).toBe(true);
});

test("in the Inbox, # lists the other threads; the one picked gets the message, as typed; not in another thread", async () => {
  const app = await open("test/RemoteAgentHarness.tsx", OPTS);
  await threads(app);
  await app.type("Message", "#rel");
  await app.waitFor("label:Send to Release notes");
  expect(app.shows("label:Send to Inbox")).toBe(false);
  await app.keyboard.press("tab");
  await app.waitFor("label:/^(Replying|Sends) to Release notes/");
  await app.type("Message", "Add the login fix");
  await app.keyboard.press("enter");
  await app.waitUntil(() => app.texts().some((t) => t.startsWith("sends: ") && t.includes("Add the login fix")));
  const sends = JSON.parse(app.texts().find((t) => t.startsWith("sends: "))!.slice(7));
  expect(sends.at(-1)[1]).toBe("Add the login fix");
  expect(sends.at(-1)[0]).not.toBe("bot");
  // It shows in the Inbox, under the thread's name.
  await app.waitFor("label:/^You to Release notes: Add the login fix/");
  expect(app.shows("label:/^Sends to /")).toBe(false);
  // Another thread's composer: "#" is just text.
  await app.press("label:/^Release notes, Thread/");
  await app.waitFor("text:Drafted the release notes.");
  await app.type("Message", "#app");
  await new Promise((r) => setTimeout(r, 200));
  expect(app.shows("label:Send to app")).toBe(false);
});

test("the Inbox is every thread's results as bubbles; Reply answers in the bubble's thread, quoting it", async () => {
  const app = await open("test/RemoteAgentHarness.tsx", OPTS);
  await threads(app);
  // Another thread's reply, under its name, in the Inbox's own timeline.
  await app.waitFor("text:Drafted the release notes.");
  expect(app.shows("label:Open Release notes")).toBe(true);
  await app.press("label:Reply in Release notes");
  await app.waitFor("label:/^(Replying|Sends) to Release notes/");
  // Cancelled, then again.
  await app.press("label:Cancel Reply");
  expect(app.shows("label:/^(Replying|Sends) to Release notes/")).toBe(false);
  await app.press("label:Reply in Release notes");
  await app.waitFor("label:/^(Replying|Sends) to Release notes/");
  await app.type("Message", "Ship it");
  await app.keyboard.press("enter");
  await app.waitUntil(() => app.texts().some((t) => t.startsWith("sends: ") && t.includes("Ship it")));
  const sends = JSON.parse(app.texts().find((t) => t.startsWith("sends: "))!.slice(7));
  expect(sends.at(-1)[1]).toBe("> Drafted the release notes.\n\nShip it");
  expect(sends.at(-1)[0]).not.toBe("bot");
  // Shown as the user's bubble with what it answers.
  await app.waitFor("label:In reply to: Drafted the release notes.");
});

test("the Inbox marks a reply asking the user to decide until it is read; another thread's queue shows under the timeline", async () => {
  const app = await open("test/RemoteAgentHarness.tsx", OPTS);
  await threads(app);
  await app.press("Play decision");
  await app.waitFor("text:/Option A: ship the notes today/");
  await app.waitFor("label:Needs your call. Mark as Read");
  // Marked by hand, and back.
  await app.press("label:Needs your call. Mark as Read");
  await app.waitFor("label:Read. Mark as Needing Your Call");
  expect(callList(app)).toContain("inbox.markDecision");
  await app.press("label:Read. Mark as Needing Your Call");
  await app.waitFor("label:Needs your call. Mark as Read");
  // Answered by replying to it: read.
  await app.press("label:Reply in Release notes >> nth=1");
  await app.type("Message", "A");
  await app.keyboard.press("enter");
  await app.waitFor("label:Read. Mark as Needing Your Call");
  // The worker #app's reply names: a chip in its text, and a line under it; both open it.
  await app.waitFor("label:Worker Fix login. Open");
  await app.waitFor("label:Worker Fix login, Done. Open");
  // #app's queued message, with its actions.
  await app.waitFor("label:Queued for #app: And the logs");
  await app.press("label:Remove");
  await app.waitUntil(() => callList(app).includes("agents.unqueue"));
});

test("a queued reply taken back to edit: its quote in the reply bar, only the user's words in the field", async () => {
  const app = await open("test/RemoteAgentHarness.tsx", OPTS);
  await threads(app);
  await app.press("Play decision");
  await app.waitFor("label:Queued for #app: And the logs");
  await app.press("label:Open #app >> nth=0");
  await app.waitFor("label:Queued: And the logs");
  await app.press("label:Edit >> nth=0");
  await app.waitFor("label:Replying to #app: The login fix is merged in app.");
  expect(app.value("Message")).toBe("And the logs");
});

test("a reply that fails while another is begun waits in its own thread, not in the new one's words", async () => {
  const app = await open("test/RemoteAgentHarness.tsx", OPTS);
  await threads(app);
  await app.press("label:Reply in Release notes");
  await app.type("Message", "[lost] Ship it");
  await app.keyboard.press("enter");
  await app.press("label:Reply in #app");
  await app.type("Message", "Thanks");
  await app.waitUntil(() => app.texts().some((t) => t.includes("wasn't sent")));
  expect(app.value("Message")).toBe("Thanks");
  expect(app.shows("label:/^Replying to #app/")).toBe(true);
  await app.press("label:Open Release notes >> nth=0");
  await app.waitFor("label:Replying to Release notes: Drafted the release notes.");
  expect(app.value("Message")).toBe("[lost] Ship it");
});

test("going back to a reply that was only a picture: its quote in the reply bar, nothing in the field", async () => {
  const app = await open("test/RemoteAgentHarness.tsx", OPTS);
  await threads(app);
  await app.press("label:Release notes, Thread, New reply");
  await app.waitFor("text:Drafted the release notes.");
  await app.press("Play went back");
  await app.waitFor("label:Replying to Release notes: Drafted the release notes.");
  expect(app.value("Message")).toBe("");
});
