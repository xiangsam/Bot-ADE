// Links in replies open files, the Inbox pages back, and Settings doesn't cost what was typed.
import { expect, open, test, type App } from "nsh/test";

const OPTS = { platform: "macos", width: 1100, height: 760 } as const;
const line = (app: App, k: string) => app.texts().find((t) => t.startsWith(`${k}: `)) ?? "";

test("a link a reply wrote to a file opens it, one just made too; a missing one says so", async () => {
  const app = await open("test/LinksHarness.tsx", OPTS);
  await app.waitFor("Do login");
  await app.press("Do login");
  await app.waitFor("text:NEWFILE");
  await app.press("text:NEWFILE");
  await app.waitUntil(() => line(app, "sheet") === "sheet: a1 src/new.ts 1");
  await app.keyboard.press("escape");
  await app.waitUntil(() => line(app, "sheet").startsWith("sheet: none"));
  await app.press("text:GONEFILE");
  await app.waitFor("text:There is no file src/gone.ts.");
  await app.keyboard.press("escape");
  await app.waitUntil(() => line(app, "sheet").startsWith("sheet: none"));
  // Outside the project, and one git ignores: the account's permissions decide, not Shepherd.
  await app.press("text:OUTSIDE");
  await app.waitUntil(() => line(app, "sheet") === "sheet: a1 /Users/me/notes/plan.md 3");
  await app.keyboard.press("escape");
  await app.waitUntil(() => line(app, "sheet").startsWith("sheet: none"));
  await app.press("text:~/other/log.txt");
  await app.waitUntil(() => line(app, "sheet").startsWith("sheet: a1 ~/other/log.txt"));
});

test("Shepherd's Inbox: its worker's file opens; the messages before the ones held page in", async () => {
  const app = await open("test/LinksHarness.tsx", OPTS);
  await app.waitFor("Do bot");
  await app.press("Do bot");
  await app.waitFor("text:Old reply 29");
  await app.waitFor("text:WORKERFILE");
  await app.press("text:WORKERFILE");
  await app.waitUntil(() => line(app, "sheet").startsWith("sheet: a1 src/new.ts"));
});

test("the start screen's message is kept over Settings; New Agent comes out from behind it", async () => {
  const app = await open("test/LinksHarness.tsx", OPTS);
  await app.waitFor("Do settings");
  const field = "First message for Claude Code";
  await app.type(field, "Fix the parser");
  await app.press("Do settings");
  await app.waitUntil(() => line(app, "settings") === "settings: true");
  await app.press("Do new agent");
  await app.waitUntil(() => line(app, "settings") === "settings: false");
  expect(app.value(field)).toBe("Fix the parser");
});

test("an answer being typed stays when the same card is sent again", async () => {
  const app = await open("./test/PromptCardHarness.tsx", { platform: "macos", width: 900, height: 700 } as any);
  await app.press("label:Typed-answer card");
  await app.press("label:Type something else");
  await app.type("label:Your answer (Type something else)", "Green 2");
  await app.press("label:Typed-answer card");
  expect(app.value("Your answer (Type something else)")).toBe("Green 2");
});

test("a link to a picture or a PDF shows it; an address in code opens beside the chat; thinking is formatted", async () => {
  const app = await open("test/LinksHarness.tsx", OPTS);
  await app.waitFor("Do login");
  await app.press("Do login");
  await app.waitFor("text:PLOT");
  await app.press("text:PLOT");
  await app.waitFor("label:plot.png");
  await app.keyboard.press("escape");
  await app.waitUntil(() => line(app, "sheet").startsWith("sheet: none"));
  await app.press("text:PAPER");
  await app.waitFor("label:paper.pdf");
  await app.keyboard.press("escape");
  await app.waitUntil(() => line(app, "sheet").startsWith("sheet: none"));
  await app.press("label:Thinking");
  await app.waitFor("text:/Planning the fix/");
  expect(app.texts().some((t) => t.includes("**"))).toBe(false);
  await app.press("text:/localhost/");
  await app.waitFor("label:Browser width");
});

test("a link's right click: Open and Copy Link or Path; the text's own menu elsewhere", async () => {
  const app = await open("test/LinksHarness.tsx", OPTS);
  await app.waitFor("Do login");
  await app.press("Do login");
  await app.waitFor("text:OUTSIDE");
  await app.rightClick("text:OUTSIDE >> nth=1");
  expect(app.menu()!.map((e) => e.label)).toEqual(["Open", "Copy Link or Path"]);
  await app.chooseMenuItem("Copy Link or Path");
  await app.waitUntil(() => app.clipboard() === "/Users/me/notes/plan.md");
  // With ⌘ (which a test's press can't hold), a file opens in the editor.
  await app.press("Do command press");
  await app.waitUntil(() => line(app, "editor") === "editor: a1 src/new.ts 4");
  expect(line(app, "sheet").trim()).toBe("sheet: none");
  const { copiedOf } = await import("./src/features/links");
  expect(copiedOf("ade-file:src%2Fa.ts#L4")).toBe("src/a.ts");
  expect(copiedOf("/Users/me/notes/plan.md:3")).toBe("/Users/me/notes/plan.md");
  expect(copiedOf("https://a.b/c.md")).toBe("https://a.b/c.md");
});

test("a file at a line: code with that line in view; Escape closes it from inside the text", async () => {
  const app = await open("test/LinksHarness.tsx", OPTS);
  await app.waitFor("Do login");
  await app.press("Do login");
  await app.waitFor("text:NEWFILE");
  await app.press("text:NEWFILE");
  await app.waitFor("label:File text");
  expect(app.value("File text")).toContain("// text of src/new.ts");
  await app.press("text:/text of src/");
  await app.keyboard.press("escape");
  await app.waitUntil(() => line(app, "sheet").startsWith("sheet: none"));
});

test("⌘K opens on the agents seen last, not the open one: Return goes back", async () => {
  const app = await open("test/LinksHarness.tsx", OPTS);
  await app.waitFor("Do login");
  await app.press("Do login");
  await app.press("Do second");
  await app.press("Do palette");
  await app.waitFor("text:Recent");
  const t = app.texts();
  expect(t[t.indexOf("Recent") + 1]).toBe("Fix the login form");
  await app.keyboard.press("Enter");
  await app.waitUntil(() => line(app, "open") === "open: a1");
});

test("Back and Forward go along the agents opened", async () => {
  const app = await open("test/LinksHarness.tsx", OPTS);
  await app.waitFor("Do login");
  await app.press("Do login");
  await app.press("Do second");
  await app.press("Do back");
  expect(line(app, "open")).toBe("open: a1");
  await app.press("Do back");
  expect(line(app, "open")).toBe("open: a1");
  await app.press("Do forward");
  expect(line(app, "open")).toBe("open: buildbox:b1");
  // From the start screen, to the one left for it.
  await app.press("Do new agent");
  await app.press("Do back");
  expect(line(app, "open")).toBe("open: buildbox:b1");
});

test("the open agent's row stays in Working when its turn ends, until another opens or it needs you", async () => {
  const app = await open("test/LinksHarness.tsx", OPTS);
  await app.waitFor("Do login");
  await app.press("Do login");
  await app.press("Do both work");
  const rows = () => line(app, "rows").slice(6);
  await app.waitUntil(() => rows().startsWith(" | a1,buildbox:b1 | "));
  await app.press("Do login ends");
  await app.press("Do parser rests");
  // The one not open moves at once; the open one keeps its place.
  await app.waitUntil(() => rows().startsWith(" | a1 | buildbox:b1"));
  await app.press("Do login asks");
  await app.waitUntil(() => rows().startsWith("a1 |  | "));
  await app.press("Do both work");
  await app.press("Do login ends");
  await app.waitUntil(() => rows().startsWith(" | a1,buildbox:b1 | "));
  // Left: it holds still for the second press of a double-click, then moves.
  await app.press("Do second");
  expect(rows().startsWith(" | a1,buildbox:b1 | ")).toBe(true);
  await app.waitUntil(() => rows().startsWith(" | buildbox:b1 | a1"));
});

test("a project chosen: the chat goes to the agent there that needs you, else the one last open there, else stays", async () => {
  const app = await open("test/LinksHarness.tsx", OPTS);
  await app.waitFor("Do login");
  await app.press("Do login");
  await app.press("Do parser project");
  expect(line(app, "open")).toBe("open: a1");
  await app.press("Do login asks");
  await app.press("Do second");
  await app.press("Do login project");
  expect(line(app, "open")).toBe("open: a1");
  await app.press("Do parser project");
  expect(line(app, "open")).toBe("open: buildbox:b1");
});

test("an unsent message in a new session is kept: a project chosen stays there; left, the session is listed", async () => {
  const app = await open("test/LinksHarness.tsx", OPTS);
  await app.waitFor("Do login");
  await app.press("Do login");
  await app.press("Do new session");
  await app.waitUntil(() => line(app, "open") === "open: n1");
  await app.press("Do login project");
  expect(line(app, "open")).toBe("open: n1");
  await app.press("Do type");
  await app.press("Do login");
  await app.press("Do second");
  expect(line(app, "calls")).toBe("calls: ");
  expect(line(app, "rows")).toContain("n1");
});

test("a new session left without a word still goes", async () => {
  const app = await open("test/LinksHarness.tsx", OPTS);
  await app.waitFor("Do login");
  await app.press("Do new session");
  await app.waitUntil(() => line(app, "open") === "open: n1");
  await app.press("Do login");
  await app.waitUntil(() => line(app, "calls") === "calls: agents.discard:n1");
});

test("Back from a map goes to the chat under it first", async () => {
  const app = await open("test/LinksHarness.tsx", OPTS);
  await app.waitFor("Do login");
  await app.press("Do login");
  await app.press("Do second");
  await app.press("Do map");
  await app.waitUntil(() => !/^map: (null|undefined|false)?$/.test(line(app, "map").trim()));
  await app.press("Do back");
  expect(line(app, "open")).toBe("open: buildbox:b1");
  expect(line(app, "map").trim()).toMatch(/^map: (null|undefined|false)?$/);
  await app.press("Do back");
  expect(line(app, "open")).toBe("open: a1");
});

test("a worker's localhost link beside Shepherd's chat goes to the worker, with the page beside it", async () => {
  const app = await open("test/LinksHarness.tsx", OPTS);
  await app.waitFor("Do bot");
  await app.press("Do bot");
  await app.waitUntil(() => line(app, "open") === "open: bot");
  await app.press("Do worker page");
  await app.waitUntil(() => line(app, "open") === "open: a1");
  await app.waitFor("label:Browser width");
});

test("a new session the core clears away hands its unsent words to New Agent", async () => {
  const app = await open("test/LinksHarness.tsx", OPTS);
  await app.waitFor("Do login");
  await app.press("Do new session");
  await app.waitUntil(() => line(app, "open") === "open: n1");
  await app.press("Do type");
  await app.press("Do login");
  await app.press("Do clear away");
  await app.press("Do new agent");
  await app.waitFor("First message for Claude Code");
  expect(app.value("First message for Claude Code")).toBe("Half a long prompt");
});
