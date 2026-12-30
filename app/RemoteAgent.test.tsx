import { expect, open, test, type App } from "nsh/test";
import { choose, offers } from "./test/choose";

const OPTS = { platform: "macos", width: 1100, height: 760 } as const;
const callList = (app: App) => (app.texts().find((t) => t.startsWith("calls: ")) ?? "").split(" ").slice(1);
const lastCreate = (app: App) => JSON.parse((app.texts().find((t) => t.startsWith("create: ")) ?? "create: null").slice(8));
const opened = async (app: App, title: string) => {
  await app.waitUntil(() => app.texts().includes(title));
  // The sidebar's row (the header names it too).
  await app.press(`text:${title} >> nth=0`);
};

test("the sidebar is one list for every machine: a remote row names its machine; a machine that is fine has no header", async () => {
  const app = await open("test/RemoteAgentHarness.tsx", OPTS);
  await app.waitFor("text:Port the parser");
  expect(app.shows("label:Machine Studio, This Mac")).toBe(false);
  expect(app.shows("label:Machine buildbox, Online")).toBe(false);
  expect(app.shows("label:/^Port the parser, on buildbox, /")).toBe(true);
  // Under its title, the project and, elsewhere than here, the machine.
  const texts = app.texts();
  expect(texts[texts.indexOf("Port the parser") + 1]).toBe("app · buildbox");
  expect(texts[texts.indexOf("Fix the login form") + 1]).toBe("app");
  // The same folder on two machines is two projects, each under its machine.
  await app.press("label:Agents in All Projects. Change");
  await app.waitFor("text:This Mac");
  const list = app.texts();
  const at = list.indexOf("This Mac");
  expect([list[at + 1], list.slice(at).includes("buildbox")]).toEqual(["app", true]);
});

test("an offline machine's agents are dimmed, say since when, and can't be sent to", async () => {
  const app = await open("test/RemoteAgentHarness.tsx", OPTS);
  await app.waitFor("text:Port the parser");
  await app.press("Play offline");
  await app.waitFor("label:Port the parser, on buildbox, buildbox offline since 14:02, Claude Code · app, Idle");
  // A line over the list says where the machine stands.
  // Short beside the name; since when in its label and tooltip.
  expect(app.texts()).toContain("Offline");
  const { listTime } = await import("./src/lib/format");
  expect(app.shows(`label:Machine buildbox, Offline · last seen ${listTime(new Date().setHours(14, 2, 0, 0))}`)).toBe(true);
  expect(app.viewStyle("text:Port the parser >> nth=0")!.effectiveOpacity).toBe(0.5);
  // This Mac's agent isn't dimmed.
  expect(app.viewStyle("text:Fix the login form >> nth=0")!.effectiveOpacity).toBe(1);
  await opened(app, "Port the parser");
  expect(app.enabled("label:Send: machine offline")).toBe(false);
  await app.press("Play online");
  expect(app.shows("label:Send: machine offline")).toBe(false);
});

test("Open In (Finder first) and the attach picker are hidden for a remote agent, and shown for a local one", async () => {
  const app = await open("test/RemoteAgentHarness.tsx", OPTS);
  await opened(app, "Port the parser");
  expect(app.shows("label:Attach Files")).toBe(false);
  await app.rightClick("text:Port the parser >> nth=0");
  const remote = app.menu()!.map((e) => e.label);
  // The agent's menu is short: a message's actions are on the message.
  expect(remote).toEqual([
    "Rename…",
    "Pin",
    "Hand Over to Shepherd",
    "Mark as Unread",
    "Stop Claude Code",
    "Archive",
  ]);
  expect(remote.some((l) => l.startsWith("Open In"))).toBe(false);
  await app.closeMenu();
  await opened(app, "Fix the login form");
  expect(app.shows("label:Attach Files")).toBe(true);
  await app.rightClick("text:Fix the login form >> nth=0");
  const local = app.menu()!.map((e) => e.label);
  expect(local.find((l) => l.startsWith("Open In"))).toBe("Open In > Finder");
  await app.closeMenu();
});

test("Copy Conversation for a remote agent uses chat.markdown and the clipboard, not the core's pbcopy", async () => {
  const app = await open("test/RemoteAgentHarness.tsx", OPTS);
  await opened(app, "Port the parser");
  // Under the latest reply: More ▸ Copy Conversation as Markdown.
  await app.press("label:More");
  await choose(app, "Copy Conversation as Markdown");
  await app.waitUntil(() => app.clipboard() === "## You\n\nHere is the trace");
  expect(callList(app)).toContain("chat.markdown");
  expect(callList(app)).not.toContain("chat.copy");
});

test("New Workspace on buildbox: its projects, a path checked there, and a browser of its folders", async () => {
  const app = await open("test/RemoteAgentHarness.tsx", OPTS);
  await app.waitFor("text:Port the parser");
  await app.press("Play new workspace");
  await app.press("label:Machine: Studio. Change");
  offers(app, "Studio", "buildbox");
  await choose(app, "buildbox");
  await app.waitFor("text:Folder on buildbox");
  // The machine's projects and recent folders, the first one chosen.
  await app.waitFor("label:Use tools on buildbox");
  expect(app.value("label:Folder on buildbox")).toBe("/home/ade/app");
  // A path that isn't a folder there says so.
  await app.clear("label:Folder on buildbox");
  await app.type("label:Folder on buildbox", "~/nope");
  await app.waitFor("text:No folder ~/nope on buildbox.");
  // Browse… lists the machine's folders; in, up, then Use.
  await app.press("Browse…");
  await app.waitFor("label:Open folder notes");
  expect(app.shows("label:Open folder app")).toBe(true);
  await app.press("label:Open folder app");
  await app.waitFor("label:Open folder src");
  await app.press("label:Enclosing folder");
  await app.waitFor("label:Open folder notes");
  await app.press("label:Open folder notes");
  await app.waitFor("text:No folders in here.");
  await app.press("Use This Folder");
  expect(app.value("label:Folder on buildbox")).toBe("/home/ade/notes");
  await app.waitUntil(() => !app.texts().some((t) => t.startsWith("No folder")));
  for (const m of ["fs.listDirs", "fs.isDir", "projects.list", "projects.recent"]) expect(callList(app)).toContain(m);
  // Its start screen opens there once the folder is checked (typing pauses): nothing runs before the first message.
  await app.waitUntil(() => app.enabled("Continue"));
  await app.press("Continue");
  await app.waitFor("label:/^Project \\/home\\/ade\\/notes on buildbox\\. Change$/");
  expect(callList(app)).not.toContain("agents.create");
  await app.type("label:First message for Claude Code", "Sort them");
  await app.press("label:Start Claude Code");
  await app.waitUntil(() => lastCreate(app) !== null);
  expect(lastCreate(app)).toMatchObject({ machine: "buildbox", cwd: "/home/ade/notes", provider: "claude" });
});

test("a pasted image for a remote agent is uploaded with agents.putChunk, never agents.put", async () => {
  const app = await open("test/RemoteAgentHarness.tsx", OPTS);
  await opened(app, "Port the parser");
  await app.paste("Message", { files: ["shepherd.jpeg"] });
  await app.waitUntil(() => callList(app).includes("agents.putChunk"));
  expect(callList(app)).not.toContain("agents.put");
  // Once the machine has it, the chip is ready to send.
  await app.waitFor("text:shepherd.jpeg");
  await app.type("Message", "and this");
  expect(app.enabled("label:Send")).toBe(true);
});

test("term.reset clears a remote terminal; it waits under Reconnecting… while the machine is away", async () => {
  const app = await open("test/RemoteAgentHarness.tsx", OPTS);
  await opened(app, "Remote shell");
  await app.waitUntil(() => callList(app).includes("term.attach"));
  await app.press("Play term data");
  await app.press("Play term reset");
  await app.press("Play count resets");
  expect(app.texts()).toContain("resets: 1");
  await app.press("Play offline");
  await app.waitFor("label:Reconnecting to buildbox");
  // The stream is kept for the hub to reattach: no detach was sent.
  expect(callList(app)).not.toContain("term.detach");
  await app.press("Play online");
  await app.waitFor("label:Reconnecting to buildbox", { state: "gone" });
});

test("an agent on a revoked or out-of-date machine says so, without a spinner or Reconnecting…", async () => {
  const app = await open("test/RemoteAgentHarness.tsx", OPTS);
  await opened(app, "Remote shell");
  await app.press("Play revoked");
  await app.waitFor("label:buildbox revoked this Mac");
  expect(app.shows("label:Reconnecting to buildbox")).toBe(false);
  expect(app.shows("label:Remote shell, on buildbox, buildbox revoked this Mac, Terminal · app, Idle")).toBe(true);
  await app.press("Play outdated");
  await app.waitFor("label:buildbox needs an update");
  expect(app.shows("label:Reconnecting to buildbox")).toBe(false);
});

test("the sidebar: a machine with nothing listed has no header; one project chosen lists only its agents, and says how they stand", async () => {
  const app = await open("test/RemoteAgentHarness.tsx", OPTS);
  await app.waitFor("text:Port the parser");
  await app.press("Play pair lab");
  await app.waitFor("text:Port the parser");
  // lab has no agents: no header under All.
  expect(app.texts()).not.toContain("lab");
  // One line between Shepherd and the agents: the project, and the map of the one in view.
  const t = app.texts();
  expect(t[t.indexOf("Today") - 1]).toBe("All Projects");
  expect(app.shows("label:Architecture of app · buildbox")).toBe(true);
  // In buildbox's project, only its agents.
  await app.press("label:Agents in All Projects. Change");
  await choose(app, "app", 1);
  await app.waitFor("text:Fix the login form", { state: "gone" });
  expect(app.shows("text:Port the parser")).toBe(true);
  // Its project is said above, so the row doesn't.
  expect(app.texts()[app.texts().indexOf("Port the parser") + 1]).not.toBe("app · buildbox");
  await app.press("label:Agents in app · buildbox. Change");
  await choose(app, "All Projects");
  await app.waitFor("text:Fix the login form");
});

test("a long machine name gives way in the header before the agent's title", async () => {
  const app = await open("test/RemoteAgentHarness.tsx", OPTS);
  await opened(app, "Port the parser");
  await app.press("Play long name");
  // The header's copy of the name is held to a short width (the sidebar's is on the row's second line).
  await app.waitFor("text:gpu-workstation-in-the-basement-rack-02");
  expect(app.layout("text:gpu-workstation-in-the-basement-rack-02")!.width).toBeLessThanOrEqual(160);
  expect(app.layout("label:Port the parser. Agent actions")!.width).toBeGreaterThan(100);
});

test("a bad folder on buildbox: the picker says so, and nothing starts", async () => {
  const app = await open("test/RemoteAgentHarness.tsx", OPTS);
  await app.waitFor("text:Port the parser");
  await app.press("Play new workspace");
  await app.press("label:Machine: Studio. Change");
  await choose(app, "buildbox");
  await app.waitFor("label:Use tools on buildbox");
  await app.clear("label:Folder on buildbox");
  await app.type("label:Folder on buildbox", "~/nope");
  await app.waitFor("text:No folder ~/nope on buildbox.");
  expect(app.accessibility("Continue")?.disabled).toBe(true);
  expect(callList(app)).not.toContain("agents.create");
});

test("New Agent is a short menu: the workspace in view, then each CLI; nothing runs until the first message", async () => {
  const app = await open("test/RemoteAgentHarness.tsx", OPTS);
  await app.waitFor("text:Port the parser");
  await app.press("text:Fix the login form");
  await app.press("label:New Agent");
  await app.waitFor("text:New Workspace…");
  await app.press("text:Claude Code");
  // The start screen, in that workspace, Claude Code's mark (no harness to choose).
  await app.waitFor("label:Harness Claude Code");
  await app.waitFor("label:/^Project \\/home\\/ade\\/app\\. Change$/");
  expect(callList(app)).not.toContain("agents.create");
  // Another workspace, on buildbox.
  await app.press("label:/^Project /");
  // The pull-down lists the workspaces.
  await app.waitFor("text:No Project");
  await choose(app, "app · buildbox");
  await app.waitFor("label:/on buildbox\\. Change$/");
  await app.type("label:First message for Claude Code", "Port the lexer");
  await app.press("label:Start Claude Code");
  await app.waitUntil(() => lastCreate(app) !== null);
  expect(lastCreate(app)).toMatchObject({ provider: "claude", machine: "buildbox", prompt: "Port the lexer" });
});

test("a file a reply names opens in Shepherd's viewer, read from the agent's machine", async () => {
  const app = await open("test/RemoteAgentHarness.tsx", OPTS);
  await opened(app, "Port the parser");
  await app.waitUntil(() => callList(app).includes("files.list"));
  await app.press("Play show file");
  await app.waitFor("label:File src/parse.ts");
  await app.waitFor("text:/export function parse/");
  expect(app.shows("text:src · buildbox")).toBe(true);
  expect(callList(app)).toContain("files.read");
  // No editor of this Mac's for a file on buildbox: only Copy Path.
  await app.press("label:File Actions");
  offers(app, "Copy Path");
  expect(app.shows("role:menuitem[Open in Editor]")).toBe(false);
  // Esc closes the list, then the file.
  await app.keyboard.press("Escape");
  expect(app.shows("label:File src/parse.ts")).toBe(true);
  await app.keyboard.press("Escape");
  await app.waitUntil(() => !app.shows("label:File src/parse.ts"));
});

test("an image not fetched yet is a placeholder tile, then the image", async () => {
  const app = await open("test/RemoteAgentHarness.tsx", OPTS);
  await opened(app, "Port the parser");
  await app.waitFor("label:Image from another machine, loading");
  await app.press("Play fill image");
  await app.waitFor("label:3f9a.png");
  expect(app.shows("label:Image from another machine, loading")).toBe(false);
});

test("a remote agent's image opens large here, never in another app (the core refuses its cache)", async () => {
  const app = await open("test/RemoteAgentHarness.tsx", OPTS);
  await opened(app, "Port the parser");
  await app.press("Play fill image");
  await app.waitFor("label:3f9a.png");
  await app.press("label:3f9a.png");
  await app.waitFor("label:/^File .*3f9a\\.png$/");
  await app.press("label:File Actions");
  offers(app, "Copy Path on This Mac");
  expect(app.shows("role:menuitem[Open in Default App]")).toBe(false);
  await app.keyboard.press("Escape");
  await app.keyboard.press("Escape");
  await app.waitUntil(() => !app.shows("label:/^File .*3f9a/"));
  expect(callList(app)).not.toContain("fs.openIn");
  await app.rightClick("label:3f9a.png");
  const menu = app.menu()!.map((e) => e.label);
  expect(menu).not.toContain("Open in Preview");
  expect(menu).not.toContain("Show in Finder");
  // The hub's copy on this Mac: the machine's own path never comes here.
  expect(menu).toContain("Copy Path on This Mac");
  await app.closeMenu();
});

test("a localhost link in a remote agent's reply is copied, not opened on this Mac; other links open", async () => {
  const app = await open("test/RemoteAgentHarness.tsx", OPTS);
  await opened(app, "Port the parser");
  await app.waitFor("text:http://localhost:5173");
  await app.press("text:http://localhost:5173");
  await app.waitFor("label:Browser width");
  expect(callList(app)).toContain("web.open");
  expect(app.openedUrls()).not.toContain("http://localhost:5173");
  await app.press("text:example.com");
  expect(app.openedUrls()).toContain("https://example.com/docs");
});

test("the pull request button opens the link through openUrl, never fs.openIn", async () => {
  const app = await open("test/RemoteAgentHarness.tsx", OPTS);
  await opened(app, "Port the parser");
  await app.waitFor("text:#12");
  await app.press("text:#12");
  expect(app.openedUrls()).toContain("https://github.com/example/app/pull/12");
  expect(callList(app)).not.toContain("fs.openIn");
});

test("store: ⌘1–9 follow the machines' order, keys tell machines apart, errors name the machine", async () => {
  const s = await import("./src/store");
  const caps = { reveal: false, openIn: false, pickers: false, clipboard: false };
  s.setMachinesFixture([
    { slug: "local", name: "Studio", state: "local", caps: { reveal: true, openIn: true, pickers: true, clipboard: true } },
    { slug: "buildbox", name: "buildbox", state: "offline", caps },
  ]);
  const base = { terminal: "t", provider: "claude", providerLabel: "Claude Code", cwd: "/work/app", project: "app", state: "idle", turn: 1, unread: false, createdMs: 0, items: 0 } as const;
  const now = Date.now();
  // One list, by when each moved, whatever machine it is on.
  s.setAgentFixture({ ...base, id: "a1", title: "Local", activityMs: now - 5000, machine: "local" });
  s.setAgentFixture({ ...base, id: "buildbox:b1", title: "Remote", activityMs: now, machine: "buildbox" });
  expect(s.sidebarOrder().map((a) => a.id)).toEqual(["buildbox:b1", "a1"]);
  // buildbox is offline with an agent listed: a note over the list.
  expect(s.machineNotes().map((g) => [g.slug, g.state])).toEqual([["buildbox", "offline"]]);
  expect(s.repoKey(s.agentById("a1")!)).toBe("/work/app");
  expect(s.repoKey(s.agentById("buildbox:b1")!)).toBe("buildbox:/work/app");
  expect(s.capsOf("a1").reveal).toBe(true);
  expect(s.capsOf("buildbox:b1")).toEqual(caps);
  expect(s.agentOffline(s.agentById("buildbox:b1"))).toBe(true);
  expect(s.agentOffline(s.agentById("a1"))).toBe(false);
  expect(s.errorText(Object.assign(new Error("x"), { kind: "machine_offline" }), "buildbox:b1")).toBe("buildbox is offline");
});

test("store: a machine gets a note when offline with agents, revoked or out of date; a stuck machine's words", async () => {
  const s = await import("./src/store");
  const caps = { reveal: false, openIn: false, pickers: false, clipboard: false };
  const base = { terminal: "t", provider: "claude", providerLabel: "Claude Code", cwd: "/work/app", project: "app", state: "idle", turn: 1, unread: false, createdMs: 0, items: 0 } as const;
  s.setMachinesFixture([
    { slug: "local", name: "Studio", state: "local", caps: { reveal: true, openIn: true, pickers: true, clipboard: true } },
    { slug: "buildbox", name: "buildbox", state: "online", caps },
    { slug: "lab", name: "lab", state: "offline", caps },
    { slug: "old", name: "old", state: "revoked", caps },
  ]);
  s.setAgentFixture({ ...base, id: "buildbox:b1", title: "Remote", activityMs: Date.now(), machine: "buildbox" });
  const slugs = s.machineNotes().map((g) => g.slug);
  expect(slugs).toEqual(["old"]);
  expect(s.machineStuckText("old")).toBe("old revoked this Mac");
  expect(s.machineStuckText("lab")).toBe(undefined);
  s.setMachinesFixture([{ slug: "local", name: "Studio", state: "local", caps }, { slug: "buildbox", name: "buildbox", state: "incompatible", caps }]);
  expect(s.offlineText(s.agentById("buildbox:b1")!)).toBe("buildbox needs an update");
});

test("a remote agent's Files pane shows that machine's files; its Changes pane, that machine's diff", async () => {
  const app = await open("test/RemoteAgentHarness.tsx", OPTS);
  await opened(app, "Port the parser");
  await app.press("Show Files");
  await app.waitFor("label:src, folder");
  // Folders first, closed; files under the root after them.
  expect(app.shows("label:README.md")).toBe(true);
  expect(app.shows("label:parse.ts")).toBe(false);
  await app.press("label:src, folder");
  await app.press("label:parse.ts");
  await app.waitUntil(() => app.texts().some((t) => t.includes("return lex(src);")));
  expect(callList(app)).toContain("files.read");
  // A Markdown file reads rendered; Source shows its text; a link to a project file opens it.
  await app.press("Close File");
  await app.press("label:README.md");
  await app.waitUntil(() => app.texts().some((t) => t.includes("Runs on buildbox only.")));
  expect(app.texts().some((t) => t.startsWith("# Parser"))).toBe(false);
  await app.press("Source");
  await app.waitUntil(() => app.texts().some((t) => t.includes("# Parser")));
  await app.press("Preview");
  await app.press("text:the lexer");
  await app.waitUntil(() => app.texts().some((t) => t.includes("return lex(src);")));
  // A binary file says so instead of showing bytes.
  await app.type("Filter files", "logo");
  await app.press("label:assets/logo.png");
  await app.waitFor("label:logo.png");
  expect(callList(app)).toContain("files.show");
  // An SVG is a picture with a source.
  await app.clear("Filter files");
  await app.type("Filter files", "mark");
  await app.press("label:assets/mark.svg");
  await app.waitFor("label:mark.svg");
  await app.press("Source");
  await app.waitUntil(() => app.texts().some((t) => t.includes("<title>mark</title>")));
  await app.clear("Filter files");
  await app.type("Filter files", "data");
  await app.press("label:assets/data.bin");
  await app.waitFor("text:A binary file: nothing to show as text.");
  // Changes takes the same place: one inspector at a time.
  await app.press("Show Changes");
  await app.waitUntil(() => app.texts().some((t) => t.includes("1 file · +1 −1")));
  expect(app.shows("label:Files")).toBe(false);
});

test("a machine without git: the Changes pane says git is missing there, not that there's no repository", async () => {
  const app = await open("test/RemoteAgentHarness.tsx", OPTS);
  await opened(app, "Remote shell");
  await app.press("Show Changes");
  await app.waitFor("text:Git isn't installed on buildbox.");
});

test("a long model list: one list under a filter field, your models first, no submenus", async () => {
  const app = await open("test/RemoteAgentHarness.tsx", OPTS);
  await opened(app, "Fix the login form");
  await app.press("label:Model: Default model. Change");
  await app.waitFor("label:Filter models");
  const texts = app.texts();
  expect(texts.indexOf("Your models")).toBeLessThan(texts.indexOf("deepseek-flash"));
  expect(texts.indexOf("grok-5")).toBeLessThan(texts.indexOf("Opus"));
  await app.type("label:Filter models", "qwen");
  await app.waitUntil(() => !app.texts().includes("deepseek-flash"));
  expect(app.texts()).toContain("qwen-4-coder");
  expect(app.texts()).not.toContain("Opus");
});

test("filtering the model list moves a group's title up where a model was, and the menu keeps working", async () => {
  const app = await open("test/RemoteAgentHarness.tsx", OPTS);
  await opened(app, "Fix the login form");
  await app.press("label:Model: Default model. Change");
  await app.waitFor("label:Filter models");
  // "o": a few of your models, then the Claude group's title where a model of yours was.
  await app.type("label:Filter models", "o");
  await app.waitUntil(() => !app.texts().includes("deepseek-flash"));
  expect(app.texts()).toContain("Claude");
  expect(app.texts()).toContain("Opus");
  expect(app.texts()).toContain("grok-5");
  await app.type("label:Filter models", "p");
  await app.waitUntil(() => !app.texts().includes("grok-5"));
  expect(app.texts()).toContain("Opus");
});

test("the message ruler: a tick for each of your messages, the list of them by number over it", async () => {
  const app = await open("test/RemoteAgentHarness.tsx", OPTS);
  await opened(app, "Fix the login form");
  // At the end of the chat: the latest is the one drawn longest (21 ticks of 40 shown).
  await app.waitFor("label:Your messages: 40");
  expect(app.shows("label:Message 40: Fix the login form")).toBe(true);
  expect(app.shows("label:Message 19: Earlier message 19")).toBe(false);
  await app.hover("label:Your messages: 40");
  await app.waitFor("label:Go to message 1: Earlier message 1");
  expect(app.texts()).toContain("40");
  expect(app.texts()).toContain("Earlier message 39");
  // Over a tick: that message is the one the list marks (and the ticks swell there).
  await app.hover("label:Message 25: Earlier message 25");
  await app.waitUntil(() => app.accessibility("label:Go to message 25: Earlier message 25")?.selected === true);
  expect(app.accessibility("label:Go to message 40: Fix the login form")?.selected).toBe(false);
});

test("the message ruler stays out of a narrow chat", async () => {
  const app = await open("test/RemoteAgentHarness.tsx", { ...OPTS, width: 900 });
  await opened(app, "Fix the login form");
  await app.waitUntil(() => callList(app).includes("chat.users"));
  expect(app.shows("label:Your messages: 40")).toBe(false);
});

test("Shepherd's Inbox opens on its face, over the timeline of bubbles", async () => {
  const app = await open("test/RemoteAgentHarness.tsx", OPTS);
  await app.waitFor("text:Port the parser");
  await app.press("Play bot");
  await app.waitFor("text:Your personal bot, on Claude Code");
  await app.waitFor("text:Question 22");
  const t = app.texts();
  expect(t.indexOf("Your personal bot, on Claude Code")).toBeLessThan(t.indexOf("Question 22"));
});

test("Shepherd's turns one after another keep the composer's strip: it doesn't go and come back", async () => {
  const app = await open("test/RemoteAgentHarness.tsx", OPTS);
  await app.waitFor("text:Port the parser");
  await app.press("Play bot");
  await app.waitFor("text:Your personal bot, on Claude Code");
  await app.press("Play bot turns");
  await app.waitFor("text:Working…");
  // Three turns 300 ms apart; after the last, held 1.5 s, the strip goes. It was made once.
  await app.waitUntil(() => !app.shows("text:Working…"), { timeout: 6000 });
  await app.press("Play count strips");
  await app.waitFor("text:strips: 1");
});

test("a new agent's first message shows at once, and the transcript's own row takes its place", async () => {
  const app = await open("test/RemoteAgentHarness.tsx", OPTS);
  await app.waitFor("text:Port the parser");
  await app.press("Play start dark mode");
  // The sidebar row and the header name it; the bubble is the third, before the CLI has it.
  await app.waitUntil(() => app.texts().filter((t) => t === "Add a dark mode toggle").length === 3);
  await app.waitFor("text:Starting Claude Code…");
  await app.press("Play first sent");
  await app.waitFor("text:Working…");
  expect(app.texts().filter((t) => t === "Add a dark mode toggle").length).toBe(3);
});

test("while the agent thinks, one line at the chat's end says what its status line says, as it changes", async () => {
  const app = await open("test/RemoteAgentHarness.tsx", OPTS);
  await app.waitFor("text:Port the parser");
  await app.press("Play start think");
  await app.press("Play first sent");
  await app.press("Play thinking");
  await app.waitFor("text:Unraveling…");
  await app.press("Play thinking");
  await app.waitFor("text:Pondering…");
  expect(app.shows("text:Unraveling…")).toBe(false);
});

test("an effort picked in the composer shows at once and stays while Claude Code takes it", async () => {
  const app = await open("test/RemoteAgentHarness.tsx", OPTS);
  await opened(app, "Fix the login form");
  await app.waitFor("label:Reasoning effort: Max. Change");
  await app.press("label:Reasoning effort: Max. Change");
  await app.press("text:High");
  // At once, and not back to Max when the core's next update (still Max) comes.
  await new Promise((r) => setTimeout(r, 150));
  expect(app.shows("label:Reasoning effort: High. Change")).toBe(true);
  expect(app.shows("label:Reasoning effort: Max. Change")).toBe(false);
  await new Promise((r) => setTimeout(r, 500));
  expect(app.shows("label:Reasoning effort: High. Change")).toBe(true);
});

test("a message that never reaches the CLI stays, marked Not sent, and Edit puts it back in the message field", async () => {
  const app = await open("test/RemoteAgentHarness.tsx", OPTS);
  await opened(app, "Fix the login form");
  await app.type("Message", "Is it max now? [lost]");
  await app.press("label:Send");
  await app.waitFor("text:Not sent");
  expect(app.texts()).toContain("Is it max now? [lost]");
  expect(app.shows("text:Working…")).toBe(false);
  await app.press("label:Edit");
  await app.waitUntil(() => !app.shows("text:Not sent"));
  expect(app.texts().filter((t) => t === "Is it max now? [lost]").length).toBe(0);
});

test("a message its CLI holds until a long step ends is never called Not sent; one gone when the turn is over is", async () => {
  for (const arrives of [true, false]) {
    const app = await open("test/RemoteAgentHarness.tsx", { ...OPTS, clock: {} });
    await opened(app, "Fix the login form");
    await app.type("Message", "Look at this too [held]");
    await app.press("label:Send");
    // Four minutes of one step: it shows as on its way all along (it said Not sent after one, and a Retry sent it twice).
    await app.clock!.runFor(4 * 60_000);
    expect(app.texts().filter((t) => t === "Look at this too [held]").length).toBe(1);
    expect(app.shows("text:Not sent")).toBe(false);
    if (arrives) await app.press("Play write held");
    await app.press("Play all rest");
    await app.clock!.runFor(20_000);
    expect(app.shows("text:Not sent")).toBe(!arrives);
    expect(app.texts().filter((t) => t === "Look at this too [held]").length).toBe(1);
  }
});

test("the running line counts from the start of the turn, as the terminal does, not from when the chat was opened", async () => {
  const app = await open("test/RemoteAgentHarness.tsx", OPTS);
  await app.waitFor("text:Port the parser");
  await app.press("Play remote working");
  await opened(app, "Port the parser");
  await app.waitFor("text:Unraveling…");
  await app.waitFor("text:/^1:(1[4-9]|2\\d)$/");
  expect(app.texts().some((t) => /^\\d+s$/.test(t))).toBe(false);
});

test("a message that wasn't sent stays when a later one arrives", async () => {
  const app = await open("test/RemoteAgentHarness.tsx", OPTS);
  await opened(app, "Fix the login form");
  await app.type("Message", "Is it max now? [lost]");
  await app.press("label:Send");
  await app.waitFor("text:Not sent");
  await app.clear("Message");
  await app.type("Message", "Check the tests");
  await app.press("label:Send");
  await app.waitUntil(() => callList(app).filter((c) => c === "agents.send").length === 2);
  await new Promise((r) => setTimeout(r, 900));
  expect(app.shows("text:Not sent")).toBe(true);
  expect(app.texts()).toContain("Is it max now? [lost]");
  expect(app.texts().filter((t) => t === "Check the tests").length).toBe(1);
});

test("after /clear, a message whose row has an id used before is still seen to arrive", async () => {
  const app = await open("test/RemoteAgentHarness.tsx", OPTS);
  await opened(app, "Fix the login form");
  await app.press("Play one row id");
  for (const text of ["Check the tests", "And the lint"]) {
    await app.press("Play clear");
    await app.type("Message", text);
    await app.press("label:Send");
    await new Promise((r) => setTimeout(r, 1200));
    // The row alone, not the bubble on its way beside it.
    expect(app.texts().filter((t) => t === text).length).toBe(1);
  }
  expect(callList(app).filter((c) => c === "agents.send").length).toBe(2);
});

test("a message shows in the chat at once, the agent works at once, and one sent right after waits its turn", async () => {
  const app = await open("test/RemoteAgentHarness.tsx", OPTS);
  await opened(app, "Fix the login form");
  await app.type("Message", "Check the tests");
  await app.press("label:Send");
  await new Promise((r) => setTimeout(r, 150));
  // Before the core has answered (it takes 500 ms): the bubble, and the working strip.
  expect(app.texts()).toContain("Check the tests");
  expect(app.texts()).toContain("Working…");
  await app.type("Message", "And the lint");
  await app.submit("Message");
  await app.waitUntil(() => callList(app).includes("agents.queue"));
  expect(callList(app).filter((c) => c === "agents.send").length).toBe(1);
  // The transcript's row takes the bubble's place: one copy.
  await new Promise((r) => setTimeout(r, 700));
  expect(app.texts().filter((t) => t === "Check the tests").length).toBe(1);
});

test("Archive takes the agent off the list at once; a mode picked shows at once and holds", async () => {
  const app = await open("test/RemoteAgentHarness.tsx", OPTS);
  await opened(app, "Fix the login form");
  await app.press("Play plan mode");
  await new Promise((r) => setTimeout(r, 150));
  expect(app.texts()).toContain("Plan mode");
  await new Promise((r) => setTimeout(r, 700));
  expect(app.texts()).toContain("Plan mode");
  await app.press("Play archive");
  await new Promise((r) => setTimeout(r, 150));
  // Before the core has archived it (400 ms), and not back with the update meanwhile.
  expect(app.shows("text:Fix the login form")).toBe(false);
  await app.waitFor("text:Archived “Fix the login form” · ⌘Z to undo");
  await new Promise((r) => setTimeout(r, 500));
  expect(app.shows("text:Fix the login form")).toBe(false);
});

test("Pin moves the agent under Pinned at once, before the core has answered", async () => {
  const app = await open("test/RemoteAgentHarness.tsx", OPTS);
  await app.waitFor("text:Fix the login form");
  expect(app.shows("text:Pinned")).toBe(false);
  await app.press("Play pin");
  await new Promise((r) => setTimeout(r, 150));
  expect(app.shows("text:Pinned")).toBe(true);
  await new Promise((r) => setTimeout(r, 500));
  expect(app.shows("text:Pinned")).toBe(true);
});

test("a row shows Archive and Stop on hover, and no Stop once its CLI has ended", async () => {
  const app = await open("test/RemoteAgentHarness.tsx", { platform: "macos", width: 1100, height: 760 });
  await app.waitFor("text:Port the parser");
  // Hovered: Archive and Stop take the time's place.
  await app.hover("label:/^Fix the login form, /");
  await app.waitFor("label:Archive");
  expect(app.shows("label:Stop Claude Code")).toBe(true);
  await app.press("label:Stop Claude Code");
  expect(callList(app)).toContain("agents.stop");
  // Stopped: no Stop to offer.
  await app.hover("text:Port the parser");
  await app.waitFor("label:/^Fix the login form, .*(Ended|ended)/");
  await app.hover("label:/^Fix the login form, /");
  await app.waitFor("label:Archive");
  expect(app.shows("label:Stop Claude Code")).toBe(false);
});

test("an agent at work when its machine drops stops turning: a static Was working, no clock or thinking line", async () => {
  const app = await open("test/RemoteAgentHarness.tsx", OPTS);
  await app.waitFor("text:Port the parser");
  await app.press("Play remote working");
  await opened(app, "Port the parser");
  await app.waitFor("label:Unraveling…");
  // The row's clock counts while it works.
  const clockShown = () => app.texts().some((t) => /^1:\d\d$/.test(t));
  expect(clockShown()).toBe(true);
  await app.press("Play offline");
  await app.waitFor("label:Port the parser, on buildbox, buildbox offline since 14:02, Claude Code · app, Was working");
  // The composer's strip and the row: one static line each, nothing that counts or breathes.
  await app.waitFor("text:Was working · buildbox offline since 14:02");
  expect(clockShown()).toBe(false);
  expect(app.shows("label:Unraveling…")).toBe(false);
  expect(app.shows("label:Was working · buildbox offline since 14:02 >> nth=1")).toBe(true);
  // The header says it beside the machine's name (the sidebar's machine header is the other); the
  // composer names the machine and since when.
  expect(app.texts().filter((t) => t === "Offline").length).toBe(2);
  expect(app.shows("text:buildbox offline since 14:02")).toBe(true);
  await app.press("Play revoked");
  await app.waitFor("text:Access revoked >> nth=0");
});

test("an offline agent's menu says why and offers nothing that needs the machine; its row has no Archive or Stop", async () => {
  const app = await open("test/RemoteAgentHarness.tsx", OPTS);
  await app.waitFor("text:Port the parser");
  await app.press("Play offline");
  await app.waitFor("label:/^Port the parser, on buildbox, buildbox offline/");
  await app.rightClick("text:Port the parser >> nth=0");
  const menu = app.menu()!;
  expect(menu[0]).toMatchObject({ label: "buildbox offline since 14:02", disabled: true });
  for (const l of ["Rename…", "Pin", "Mark as Unread", "Stop Claude Code", "Archive"]) expect([l, menu.find((e) => e.label === l)?.disabled]).toEqual([l, true]);
  await app.closeMenu();
  await app.hover("text:Port the parser >> nth=0");
  await new Promise((r) => setTimeout(r, 200));
  expect(app.shows("label:Archive")).toBe(false);
  // This Mac's agent still has them.
  await app.hover("label:/^Fix the login form, /");
  await app.waitFor("label:Archive");
});

test("⌘N in an offline machine's workspace says the machine is away and starts nothing", async () => {
  const app = await open("test/RemoteAgentHarness.tsx", OPTS);
  await app.waitFor("text:Port the parser");
  await app.press("Play offline");
  await app.press("Play select parser");
  await app.waitFor("label:/^Port the parser, on buildbox, buildbox offline/");
  await app.press("Play start here");
  await app.waitUntil(() => app.texts().some((t) => t.startsWith("toasts: ") && t.includes("buildbox: Offline")));
  expect(callList(app)).not.toContain("agents.create");
  // Back online, the start screen opens there.
  await app.press("Play online");
  await app.press("Play start here");
  await app.waitFor("label:/on buildbox\\. Change$/");
  expect(callList(app)).not.toContain("agents.create");
});

test("clicking an offline agent shows the chat's place, no toast; back online, its chat, branch and files read again", async () => {
  const app = await open("test/RemoteAgentHarness.tsx", OPTS);
  await app.waitFor("text:Port the parser");
  await app.press("Play offline");
  await opened(app, "Port the parser");
  await app.waitFor("text:buildbox is offline. The chat loads when it's back.");
  // Clicked again: still no toast (the store's was "buildbox is offline").
  await app.press("label:Port the parser, on buildbox, buildbox offline since 14:02, Claude Code · app, Idle");
  await new Promise((r) => setTimeout(r, 200));
  expect(app.texts()).not.toContain("buildbox is offline");
  const before = callList(app).filter((m) => m === "git.state").length;
  await app.press("Show Files");
  await app.press("Play online");
  await app.waitFor("text:Here is the trace");
  await app.waitUntil(() => callList(app).filter((m) => m === "git.state").length > before);
  expect(callList(app).lastIndexOf("files.list")).toBeGreaterThan(callList(app).lastIndexOf("chat.open") - 5);
});

test("the branch and its pull request stay while the machine is offline or slow; the git bar names the machine", async () => {
  const app = await open("test/RemoteAgentHarness.tsx", OPTS);
  await opened(app, "Port the parser");
  await app.waitFor("text:#12");
  await app.press("Play git timeout");
  await app.press("Play turns");
  await new Promise((r) => setTimeout(r, 200));
  expect(app.shows("text:#12")).toBe(true);
  await app.press("Play offline");
  await app.press("Play turns");
  await app.press("Show Changes");
  await app.waitFor("text:buildbox is offline");
  expect(app.shows("text:Not in a git repository.")).toBe(false);
  expect(app.shows("text:#12")).toBe(true);
});

test("a remote terminal: herdr-core down says so; offline says since when, with Reconnect Now", async () => {
  const app = await open("test/RemoteAgentHarness.tsx", OPTS);
  await opened(app, "Remote shell");
  await app.press("Play hc down");
  await app.waitFor("label:herdr-core isn't running on buildbox");
  await app.press("Play offline");
  await app.waitFor("label:Reconnecting to buildbox");
  expect(app.shows("text:Offline since 14:02")).toBe(true);
  await app.press("Reconnect Now");
  await app.waitUntil(() => callList(app).includes("machines.reconnect"));
});

test("this Mac's herdr-core too old: the footer says so and updates it; another machine's says why", async () => {
  const app = await open("test/RemoteAgentHarness.tsx", OPTS);
  await app.waitUntil(() => app.texts().includes("Port the parser"));
  await app.press("Play hc old");
  await app.waitFor("text:herdr-core is too old");
  await app.press("label:Update herdr-core");
  await app.waitUntil(() => callList(app).includes("hc.install"));
  await app.waitUntil(() => !app.shows("text:herdr-core is too old"));
  expect(app.shows("label:Update herdr-core")).toBe(false);
  await app.press("Play hc old there");
  await app.waitFor("text:herdr-core 0.1.20 is too old: Shepherd needs 0.1.23 or newer.");
});

test("errors name the machine: a slow file read, a call an older machine doesn't know", async () => {
  const s = await import("./src/store");
  const caps = { reveal: false, openIn: false, pickers: false, clipboard: false };
  s.setMachinesFixture([{ slug: "local", name: "Studio", state: "local", caps }, { slug: "buildbox", name: "buildbox", state: "online", caps }]);
  const base = { terminal: "t", provider: "claude", providerLabel: "Claude Code", cwd: "/work/app", project: "app", state: "idle", turn: 1, unread: false, createdMs: 0, items: 0, activityMs: 0 } as const;
  s.setAgentFixture({ ...base, id: "buildbox:b1", title: "Remote", machine: "buildbox" });
  const err = (kind: string) => Object.assign(new Error("x"), { kind });
  expect(s.errorText(err("timeout"), "buildbox:b1")).toBe("buildbox didn't answer in time");
  expect(s.errorText(err("unknown_method"), "buildbox:b1/sub/x")).toBe("Update Shepherd on buildbox");
  expect(s.errorText(err("machine_offline"), undefined, "buildbox")).toBe("buildbox is offline");
  const app = await open("test/RemoteAgentHarness.tsx", OPTS);
  await opened(app, "Port the parser");
  await app.press("Play files timeout");
  await app.press("Show Files");
  await app.waitFor("label:README.md");
  await app.press("label:README.md");
  await app.waitFor("text:buildbox didn't answer in time");
});

test("New Agent on buildbox lists only what is installed there, and says when the machine is offline", async () => {
  const app = await open("test/RemoteAgentHarness.tsx", OPTS);
  await opened(app, "Port the parser");
  await app.press("label:New Agent");
  await app.waitFor("text:New Workspace…");
  await app.waitUntil(() => callList(app).includes("clis.installed"));
  await app.waitUntil(() => app.shows("text:Pi") && !app.shows("text:Codex"));
  await app.keyboard.press("escape");
  await app.waitFor("text:New Workspace…", { state: "gone" });
  await app.press("Play offline");
  await app.press("label:New Agent");
  await app.waitFor("text:app · buildbox · Offline");
  await app.keyboard.press("escape");
});

test("a machine that can't say what it has installed offers every CLI", async () => {
  const app = await open("test/RemoteAgentHarness.tsx", OPTS);
  await app.press("Play old daemon");
  await opened(app, "Port the parser");
  await app.press("label:New Agent");
  await app.waitFor("text:New Workspace…");
  await app.waitUntil(() => callList(app).includes("clis.installed"));
  await new Promise((r) => setTimeout(r, 200));
  expect(app.shows("text:Codex")).toBe(true);
  await app.keyboard.press("escape");
});

test("an image the hub never fetches gives up after a while, naming the machine", async () => {
  const app = await open("test/RemoteAgentHarness.tsx", OPTS);
  await app.press("Play short image wait");
  await opened(app, "Port the parser");
  await app.waitFor("label:Couldn't load from buildbox");
  expect(app.shows("label:Image from another machine, loading")).toBe(false);
});

test("Escape over the start screen: New Workspace closes first, then it goes back", async () => {
  const app = await open("test/RemoteAgentHarness.tsx", OPTS);
  await app.waitFor("text:Port the parser");
  await app.press("text:Fix the login form");
  await app.press("label:New Agent");
  await app.waitFor("text:New Workspace…");
  await app.press("text:Claude Code");
  await app.waitFor("text:What should we work on?");
  await app.press("Play new workspace");
  await app.waitFor("text:Cancel");
  await app.keyboard.press("Escape");
  await app.waitUntil(() => !app.shows("text:Cancel"));
  expect(app.shows("text:What should we work on?")).toBe(true);
  await app.keyboard.press("Escape");
  await app.waitUntil(() => !app.shows("text:What should we work on?"));
});

test("New Workspace starts on the machine in view; Cancel works while starting; a machine going offline is said", async () => {
  const app = await open("test/RemoteAgentHarness.tsx", OPTS);
  await opened(app, "Port the parser");
  await app.press("Play offline after check");
  await app.press("Play new workspace");
  await app.waitFor("label:Machine: buildbox. Change");
  await app.waitUntil(() => app.value("label:Folder on buildbox") === "/home/ade/app");
  await app.waitUntil(() => app.accessibility("Continue")?.disabled === false);
  expect(app.enabled("Cancel")).toBe(true);
  // The machine drops once its folder was checked (not on a timer: a slow runner's sheet took longer).
  await app.waitFor("text:buildbox is offline.");
  expect(app.accessibility("Continue")?.disabled).toBe(true);
  await app.press("Cancel");
  await app.waitFor("label:New workspace", { state: "gone" });
});

const chatCalls = (app: App): string[] => JSON.parse((app.texts().find((t) => t.startsWith("chats: ")) ?? "chats: []").slice(7));
const treeCalls = (app: App): string[] => JSON.parse((app.texts().find((t) => t.startsWith("trees: ")) ?? "trees: []").slice(7));

test("going back to a remote chat still held shows it at once: no chat.open again, kept current by its events", async () => {
  const app = await open("test/RemoteAgentHarness.tsx", OPTS);
  await app.waitFor("text:Port the parser");
  await app.press("Play select parser");
  await app.waitUntil(() => chatCalls(app).includes("open buildbox:b1") && app.texts().includes("Here is the trace"));
  await app.press("Play select login");
  await app.waitUntil(() => chatCalls(app).includes("open a1"));
  // Left, but held: the remote chat isn't closed, and its new rows still come.
  expect(chatCalls(app)).not.toContain("close buildbox:b1");
  await app.press("Play parser row");
  await app.press("Play select parser");
  await app.waitUntil(() => app.texts().includes("Found the bug in the lexer."));
  expect(chatCalls(app).filter((c) => c === "open buildbox:b1").length).toBe(1);
  // This Mac's chat is let go when left, and opened again when come back to.
  await app.press("Play select login");
  await app.waitUntil(() => chatCalls(app).filter((c) => c === "open a1").length === 2);
  expect(chatCalls(app)).toContain("close a1");
});

test("a remote chat handed over, read beside Shepherd's, and taken back is still followed", async () => {
  const app = await open("test/RemoteAgentHarness.tsx", { ...OPTS, width: 1280 });
  await app.waitFor("text:Port the parser");
  await app.press("Play select parser");
  await app.waitUntil(() => chatCalls(app).includes("open buildbox:b1") && app.texts().includes("Here is the trace"));
  await app.press("Play hand over parser");
  await app.press("Play threads");
  await app.waitUntil(() => chatCalls(app).includes("open bot"));
  // The pane beside Shepherd's chat reads it, then lets go of it.
  await app.press("Play parser beside");
  await app.waitUntil(() => chatCalls(app).filter((c) => c === "open buildbox:b1").length === 2);
  await app.press("Play none beside");
  await new Promise((r) => setTimeout(r, 200));
  await app.press("Play select parser");
  await app.press("Play take back parser");
  await new Promise((r) => setTimeout(r, 200));
  // Open as far as its machine knows: closed and not opened again, nothing new would come.
  expect(chatCalls(app).filter((c) => c.endsWith(" buildbox:b1")).at(-1)).toBe("open buildbox:b1");
  await app.press("Play parser row");
  await app.waitFor("text:Found the bug in the lexer.");
});

test("a machine's worktrees event asks that machine only; this Mac's asks this Mac", async () => {
  const app = await open("test/RemoteAgentHarness.tsx", OPTS);
  await app.waitFor("text:Port the parser");
  await app.waitUntil(() => treeCalls(app).length > 0);
  const before = treeCalls(app).length;
  await app.press("Play buildbox worktrees");
  await app.waitUntil(() => treeCalls(app).length === before + 1);
  expect(treeCalls(app).at(-1)).toBe("buildbox");
  await app.press("Play local worktrees");
  await app.waitUntil(() => treeCalls(app).length === before + 2);
  expect(treeCalls(app).at(-1)).toBe("local");
});

test("New Workspace offers only the CLIs the machine has; with none, a terminal and a line saying so", async () => {
  const app = await open("test/RemoteAgentHarness.tsx", OPTS);
  await opened(app, "Port the parser");
  await app.press("Play bare buildbox");
  await app.press("Play new workspace");
  await app.waitFor("label:Machine: buildbox. Change");
  await app.waitFor("label:Start Terminal. Change");
  await app.waitFor("text:No Claude Code, Codex, Pi or Antigravity on buildbox yet: install one there, for the account its daemon runs as. A terminal starts meanwhile.");
  // The folder's suggestions are labelled, and there is no empty line under the field.
  await app.waitFor("text:Recent");
  await app.press("Cancel");
});

test("a snoozed agent keeps its place, dimmed; its chat shows, its composer says a message wakes it, and one does", async () => {
  const app = await open("test/RemoteAgentHarness.tsx", OPTS);
  await app.waitFor("text:Fix the login form");
  await app.press("Play snoozed");
  await app.waitFor("label:/^Fix the login form, .*, Snoozed$/");
  // Opened: its chat, no Resume bar, and nothing resumed by looking.
  await opened(app, "Fix the login form");
  await app.waitFor("text:Snoozed · send a message to wake it");
  expect(app.shows("text:Session ended")).toBe(false);
  expect(app.shows("label:Resume")).toBe(false);
  expect(callList(app)).not.toContain("agents.resume");
  await app.type("Message", "Back to the form");
  expect(app.enabled("label:Send")).toBe(true);
  await app.press("label:Send");
  await app.waitUntil(() => callList(app).includes("agents.send"));
  expect(callList(app)).not.toContain("agents.resume");
  await app.waitUntil(() => !app.shows("text:Snoozed · send a message to wake it"));
  expect(app.texts()).toContain("Back to the form");
});

test("an agent handed over to Shepherd has no field, only Take Over; taking it over brings the field back", async () => {
  const app = await open("test/RemoteAgentHarness.tsx", OPTS);
  await app.waitFor("text:Port the parser");
  await app.press("text:Fix the login form");
  await app.waitFor("label:Hand Over to Shepherd");
  await app.press("label:Hand Over to Shepherd");
  await app.waitFor("label:Shepherd manages this agent");
  expect(callList(app)).toContain("agents.handOver");
  expect(app.shows("label:Message")).toBe(false);
  await app.press("label:Take Over");
  await app.waitFor("label:Message");
  expect(callList(app)).toContain("agents.release");
  expect(app.shows("label:Hand Over to Shepherd")).toBe(true);
});

test("Shepherd's workers finish quietly: no done notification for one dispatched or handed over", async () => {
  const { attentionNotes } = await import("./src/features/attention");
  const a = (x: any) => ({ id: "w", title: "W", provider: "claude", providerLabel: "Claude Code", project: "p", state: "done", ...x });
  const prev = new Map([["w", "working" as const]]);
  expect(attentionNotes(prev as any, [a({})] as any, () => false).map((n) => n.kind)).toEqual(["done"]);
  expect(attentionNotes(prev as any, [a({ dispatched: true })] as any, () => false)).toEqual([]);
  // Needing the user still says so.
  expect(attentionNotes(prev as any, [a({ dispatched: true, state: "blocked" })] as any, () => false).map((n) => n.kind)).toEqual(["needs"]);
});

test("Shepherd's workers fold together, and what last moved over a week ago folds as Earlier; the one selected still shows", async () => {
  const s = await import("./src/store");
  const caps = { reveal: true, openIn: true, pickers: true, clipboard: true };
  s.setMachinesFixture([{ slug: "local", name: "Studio", state: "local", caps }]);
  const base = { terminal: "t", provider: "claude", providerLabel: "Claude Code", cwd: "/work/app", project: "app", state: "idle", turn: 1, unread: false, createdMs: 0, items: 0, machine: "local" } as const;
  const now = Date.now();
  s.setAgentFixture({ ...base, id: "mine", title: "Mine", activityMs: now });
  s.setAgentFixture({ ...base, id: "w1", title: "Worker", activityMs: now, dispatched: true, state: "working" } as any);
  s.setAgentFixture({ ...base, id: "old1", title: "Old", activityMs: now - 30 * 86_400_000 });
  expect(s.timeSections().shepherd.map((a) => a.id)).toContain("w1");
  expect(s.timeSections().today.map((a) => a.id)).toContain("mine");
  expect(s.timeSections().today.map((a) => a.id)).not.toContain("w1");
  const ours = () => s.sidebarOrder().map((a) => a.id).filter((id) => ["mine", "w1", "old1"].includes(id));
  expect(ours()).toEqual(["mine"]);
  s.setFoldOpen("shepherd", true);
  s.setFoldOpen("earlier", true);
  expect(ours()).toEqual(["mine", "old1", "w1"]);
  s.setFoldOpen("shepherd", false);
  s.setFoldOpen("earlier", false);
});

test("Resume Session…: a session id becomes an agent, on this Mac or another machine; an unknown one says so", async () => {
  const app = await open("test/RemoteAgentHarness.tsx", OPTS);
  await app.waitFor("text:Port the parser");
  await app.press("label:New Agent");
  await app.press("text:Resume Session…");
  await app.waitFor("label:Session ID");
  expect(app.enabled("Resume")).toBe(false);
  await app.type("label:Session ID", "deadbeef-1");
  await app.press("Resume");
  await app.waitUntil(() => app.texts().some((t) => t.startsWith("toasts: ") && t.includes("No session deadbeef-1")));
  await app.clear("label:Session ID");
  await app.type("label:Session ID", "01a2807a");
  await app.press("label:/^Machine: .*Change$/");
  await choose(app, "buildbox");
  await app.press("Resume");
  await app.waitFor("label:Session ID", { state: "gone" });
  await app.waitFor("text:Resumed session");
  expect(callList(app)).toContain("sessions.resume");
});

test("Shepherd's Notes tab shows its PROJECTS.md and MEMORY.md, and says when one isn't written yet", async () => {
  const app = await open("test/RemoteAgentHarness.tsx", OPTS);
  await app.press("Play bot");
  await app.waitFor("text:Your personal bot, on Claude Code");
  await app.press("Notes");
  await app.waitFor("text:In flight");
  expect(callList(app)).toContain("files.read");
  await app.press("label:Shepherd's notes: Projects");
  await app.press("text:About you");
  await app.waitFor("text:Shepherd hasn't written MEMORY.md yet.");
  await app.press("Chat");
  await app.waitFor("text:Question 22");
});
