// Shepherd's threads on the fake core (test/fake-core.ts): the rows under its own in the sidebar,
// switching, folding, New Thread, archiving, the main chat's own conversation, and the feed left out
// of the user's bubble.
import { expect, open, test, type App } from "nsh/test";

const OPTS = { platform: "macos", width: 1100, height: 760 } as const;
const callList = (app: App) => (app.texts().find((t) => t.startsWith("calls: ")) ?? "").split(" ").slice(1);

async function threads(app: App) {
  await app.waitFor("text:Port the parser");
  await app.press("Play threads");
  await app.waitFor("label:app, Project thread, Working");
  await app.waitFor("text:Shipping it from #app.");
}

test("the threads are rows under Shepherd's own: projects, then topics, by name, each with its cue", async () => {
  const app = await open("test/RemoteAgentHarness.tsx", OPTS);
  await threads(app);
  expect(app.shows("label:Release notes, Thread, New reply")).toBe(true);
  const at = (t: string) => app.texts().indexOf(t);
  expect(at("Shepherd")).toBeLessThan(at("app"));
  expect(at("app")).toBeLessThan(at("Release notes"));
  // Folded: only a cue for what that hides; the one open stays.
  await app.press("label:Hide threads");
  await app.waitFor("label:Show threads, one has a new reply");
  expect(app.shows("label:/Project thread/")).toBe(false);
  await app.press("Play thread blocked");
  await app.waitFor("label:Show threads, 1 needs you");
  await app.press("label:Show threads, 1 needs you");
  await app.waitFor("label:app, Project thread, 1 needs you");
});

test("choosing a thread shows its chat; Shepherd's own row is always the main chat", async () => {
  const app = await open("test/RemoteAgentHarness.tsx", OPTS);
  await threads(app);
  // Its own conversation: no other thread's replies in it.
  expect(app.shows("text:Drafted the release notes.")).toBe(false);
  await app.press("label:app, Project thread, Working");
  await app.waitFor("text:The login fix is merged in app.");
  expect(app.shows("text:Shipping it from #app.")).toBe(false);
  await app.press("Play select login");
  await app.waitUntil(() => !app.shows("text:The login fix is merged in app."));
  await app.press("label:/^Shepherd, /");
  await app.waitFor("text:Shipping it from #app.");
});

test("a thread's menu renames, opens a project's instructions and archives it; the main chat stays", async () => {
  const app = await open("test/RemoteAgentHarness.tsx", OPTS);
  await threads(app);
  await app.rightClick("label:/^app, Project thread/");
  expect(app.menu()!.map((e) => e.label).filter(Boolean)).toEqual(["Rename…", "Project Instructions…", "Archive Thread"]);
  await app.chooseMenuItem("Project Instructions…");
  await app.waitFor("label:Instructions");
  await app.waitUntil(() => app.value("Instructions") === "Branch from dev.");
  await app.press("label:Release notes, Thread, New reply");
  await app.waitFor("text:Drafted the release notes.");
  await app.rightClick("label:/^Release notes, Thread/");
  expect(app.menu()!.map((e) => e.label).filter(Boolean)).toEqual(["Rename…", "Archive Thread"]);
  await app.chooseMenuItem("Archive Thread");
  await app.waitUntil(() => !app.shows("label:/^Release notes, Thread/"));
  expect(callList(app)).toContain("threads.archive");
  // The main chat shows, not the next agent down the sidebar, and can't be archived.
  await app.waitFor("text:Shipping it from #app.");
  await app.rightClick("label:/^Shepherd, /");
  expect((app.menu() ?? []).map((e) => e.label)).not.toContain("Archive…");
});

test("the main chat marks its reply asking the user to decide until it is read", async () => {
  const app = await open("test/RemoteAgentHarness.tsx", OPTS);
  await app.waitFor("text:Port the parser");
  await app.press("Play round");
  await app.waitFor("label:/^Option A, Recommended: merge today/");
  await app.press("label:Mark as Answered");
  await app.waitFor("text:Answered");
  expect(app.shows("label:/^Option A/")).toBe(false);
  expect(callList(app)).toContain("inbox.markDecision");
  await app.press("label:Choose Again");
  await app.waitFor("label:/^Option A, Recommended: merge today/");
});

test("the main chat's feed of the other threads is left out of the user's bubble", async () => {
  const app = await open("test/RemoteAgentHarness.tsx", OPTS);
  await threads(app);
  await app.waitFor("text:Ship the app fix");
  expect(app.texts().some((t) => t.includes("shepherd-feed") || t.includes("Context only"))).toBe(false);
  const { stripFeed } = await import("./src/lib/format");
  expect(stripFeed("<shepherd-feed>\n1. #app: x\n</shepherd-feed>\n\nGo")).toBe("Go");
  expect(stripFeed("Go <b>on</b>")).toBe("Go <b>on</b>");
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

test("in the main chat, # lists the other threads; the one picked gets the message, as typed", async () => {
  const app = await open("test/RemoteAgentHarness.tsx", OPTS);
  await threads(app);
  await app.type("Message", "#rel");
  await app.waitFor("label:Send to Release notes");
  expect(app.shows("label:Send to Shepherd")).toBe(false);
  await app.keyboard.press("tab");
  await app.waitFor("label:/^(Replying|Sends) to Release notes/");
  await app.type("Message", "Add the login fix");
  await app.keyboard.press("enter");
  await app.waitUntil(() => app.texts().some((t) => t.startsWith("sends: ") && t.includes("Add the login fix")));
  const sends = JSON.parse(app.texts().find((t) => t.startsWith("sends: "))!.slice(7));
  expect(sends.at(-1)[1]).toBe("Add the login fix");
  expect(sends.at(-1)[0]).not.toBe("bot");
  // It isn't part of this conversation: a toast says where it went.
  await app.waitUntil(() => app.texts().some((t) => t.startsWith("toasts: ") && t.includes("Sent to Release notes")));
  expect(app.shows("label:/^Sends to /")).toBe(false);
  // Further on in a message, the one picked is named in it.
  await app.clear("Message");
  await app.type("Message", "Compare with #rel");
  await app.waitFor("label:Mention Release notes");
  await app.keyboard.press("tab");
  expect(app.value("Message")).toBe('Compare with #"Release notes" ');
  await app.clear("Message");
});

test("in a project's thread, # and @ list the other threads anywhere in a message, and name the one picked", async () => {
  const app = await open("test/RemoteAgentHarness.tsx", OPTS);
  await threads(app);
  await app.press("label:/^Release notes, Thread/");
  await app.waitFor("text:Drafted the release notes.");
  await app.type("Message", "Ask #");
  await app.waitFor("label:Mention app");
  // Not itself; the main chat too.
  expect(app.shows("label:Mention Release notes")).toBe(false);
  expect(app.shows("label:/^Send to/")).toBe(false);
  await app.type("Message", "ap");
  await app.keyboard.press("tab");
  expect(app.value("Message")).toBe("Ask #app ");
  await app.type("Message", "how sign-in works, then @");
  await app.waitFor("label:Mention app");
  // By mouse too, though the press takes the focus from the field, and the pointer hasn't moved.
  await app.press("label:Mention app");
  expect(app.value("Message")).toBe("Ask #app how sign-in works, then #app ");
  await app.keyboard.press("enter");
  await app.waitUntil(() => app.texts().some((t) => t.startsWith("sends: ") && t.includes("Ask #app how sign-in works")));
  const sends = JSON.parse(app.texts().find((t) => t.startsWith("sends: "))!.slice(7));
  expect(sends.at(-1)[0]).not.toBe("bot");
});

test("the # list says whether it sends or names; the main chat is found as main; written in full, Return sends", async () => {
  const app = await open("test/RemoteAgentHarness.tsx", OPTS);
  await threads(app);
  await app.type("Message", "#");
  await app.waitFor("text:Send to");
  await app.clear("Message");
  await app.type("Message", "Compare with #");
  await app.waitFor("text:Mention");
  await app.clear("Message");
  await app.press("label:/^Release notes, Thread/");
  await app.waitFor("text:Drafted the release notes.");
  await app.type("Message", "Ask #mai");
  await app.waitFor("label:Mention Shepherd");
  await app.keyboard.press("tab");
  expect(app.value("Message")).toBe("Ask #main ");
  await app.clear("Message");
  await app.type("Message", "Ask #app");
  await app.keyboard.press("enter");
  await app.waitUntil(() => app.texts().some((t) => t.startsWith("sends: ") && t.includes('"Ask #app"')));
});

test("a file picked by mouse from @ goes into the message", async () => {
  const app = await open("test/RemoteAgentHarness.tsx", OPTS);
  await app.waitFor("text:Port the parser");
  await app.press("text:Fix the login form");
  await app.waitFor("label:Message");
  await app.type("Message", "see @pars");
  await app.waitFor("label:src/parse.ts");
  await app.hover("label:src/parse.ts");
  await app.press("label:src/parse.ts");
  await app.waitUntil(() => app.value("Message") === "see @src/parse.ts ");
});

test("a queued reply taken back to edit: its quote in the reply bar, only the user's words in the field", async () => {
  const app = await open("test/RemoteAgentHarness.tsx", OPTS);
  await threads(app);
  await app.press("Play decision");
  await app.press("label:/^app, Project thread/");
  await app.waitFor("label:Queued: And the logs");
  await app.press("label:Edit >> nth=0");
  await app.waitFor("label:Replying to #app: The login fix is merged in app.");
  expect(app.value("Message")).toBe("And the logs");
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
