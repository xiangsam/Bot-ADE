import { expect, open, test, type App } from "nsh/test";

const OPTS = { platform: "macos", width: 1100, height: 760 } as const;
const read = (app: App, name: string) => (app.texts().find((t) => t.startsWith(`${name}: `)) ?? "").slice(name.length + 2);

test("a row a phone paged back to isn't put at the end of the chat here; held and new ones come", async () => {
  const app = await open("test/ShareHarness.tsx", OPTS);
  await app.press("Do login");
  await app.waitUntil(() => read(app, "rows") === "r10 r11 r12");
  await app.press("Do paged elsewhere");
  await app.waitUntil(() => read(app, "rows").includes("r13"));
  expect(read(app, "rows")).toBe("r10 r11 r12 r13");
  expect(app.texts()).toContain("Row 11, edited");
  // A chat only the phone has open isn't started here from its middle.
  await app.press("Do phone only");
  await new Promise((r) => setTimeout(r, 50));
  expect(read(app, "other")).toBe("0");
});

test("Retry after a send whose answer was lost sends the same message, not another", async () => {
  const app = await open("test/ShareHarness.tsx", OPTS);
  await app.press("Do login");
  await app.waitUntil(() => read(app, "rows") !== "");
  await app.type("Message", "Run the tests");
  await app.press("label:Send");
  await app.waitFor("text:Not sent");
  await app.press("label:Retry");
  await app.waitUntil(() => !app.shows("text:Not sent"));
  await app.waitUntil(() => JSON.parse(read(app, "mids") || "[]").length === 2);
  const [a, b] = JSON.parse(read(app, "mids"));
  expect(a).toBe(b);
  expect(/^[0-9a-f]{16}$/.test(a)).toBe(true);
});

test("files on the start page go to the other machine first, then with the first message", async () => {
  const app = await open("test/ShareHarness.tsx", OPTS);
  await app.press("Do start there");
  await app.press("Do attach");
  await app.waitFor("text:theme.json");
  await app.type("First message for Claude Code", "What is this?");
  await app.submit("First message for Claude Code");
  await app.waitUntil(() => read(app, "create") !== "null");
  const p = JSON.parse(read(app, "create"));
  expect(p.machine).toBe("buildbox");
  // (Not an image: its path there is in the message, as a file attached to an agent is.)
  expect(p.prompt).toBe("What is this?\n/home/ade/.ade/files/new/theme.json");
  expect(p.files).toEqual(["/home/ade/.ade/files/new/theme.json"]);
  expect(JSON.parse(read(app, "staged"))).toEqual([["buildbox", "theme.json"]]);
});

test("the CLIs' sessions of every machine are listed, and open where they are", async () => {
  const app = await open("test/ShareHarness.tsx", OPTS);
  await app.press("Do sessions");
  await app.waitFor("text:Port on buildbox");
  expect(app.texts()).toContain("Fix on Studio");
  await app.press("text:Port on buildbox");
  await app.press("label:Open");
  await app.waitUntil(() => read(app, "imported").includes("there-1"));
  expect(JSON.parse(read(app, "imported"))[0].machine).toBe("buildbox");
});

test("a review note waits for its agent, until it is added", async () => {
  const app = await open("test/ReviewHarness.tsx", { platform: "macos", width: 380, height: 560 });
  await app.press("label:Comment on line 9 >> nth=0");
  await app.type("Note on removed line 9", "Use a stream");
  await app.press("Play other agent");
  await app.waitUntil(() => !app.shows("label:Note on removed line 9"));
  await app.press("Play other agent");
  await app.waitFor("label:Note on removed line 9");
  await app.press("label:Add to Message");
  expect(app.texts().some((t) => t.includes("Use a stream"))).toBe(true);
  await app.press("Play other agent");
  await app.press("Play other agent");
  expect(app.shows("label:Note on removed line 9")).toBe(false);
});

test("a commit message and a pull request's text wait for their agent", async () => {
  const app = await open("test/ShareHarness.tsx", OPTS);
  for (const [kind, field, text] of [["commit", "Commit message", "Half a thought"], ["pr", "Pull request description", "Why it changed"]]) {
    await app.press(`Do ${kind} a1`);
    await app.waitFor(`label:${field}`);
    await app.type(field, text);
    await app.press("label:Cancel");
    await app.press(`Do ${kind} buildbox:b1`);
    await app.waitFor(`label:${field}`);
    expect(app.texts().concat(String(app.value?.(`label:${field}`) ?? "")).some((t) => t.includes(text))).toBe(false);
    await app.press("label:Cancel");
    await app.press(`Do ${kind} a1`);
    await app.waitFor(`label:${field}`);
    expect(String(app.value(`label:${field}`))).toContain(text);
    await app.press("label:Cancel");
  }
});

test("a queued message whose answer was lost keeps its id until its row shows; the same words after that are new", async () => {
  const app = await open("test/ShareHarness.tsx", OPTS);
  await app.press("Do login");
  await app.waitUntil(() => read(app, "rows") !== "");
  await app.press("Do work");
  const mids = async (n: number) => {
      await app.waitUntil(() => JSON.parse(read(app, "mids") || "[]").length === n);
    return JSON.parse(read(app, "mids")) as string[];
  };
  await app.press("Do continue");
  await app.press("Do continue");
  const [a, b] = await mids(2);
  expect(b).toBe(a);
  await app.press("Do continue row");
  await app.waitUntil(() => read(app, "rows").includes("u13"));
  await app.press("Do queue works");
  await app.press("Do continue");
  expect((await mids(3))[2] === a).toBe(false);
});

test("Retry that can't even queue keeps the message on screen", async () => {
  const app = await open("test/ShareHarness.tsx", OPTS);
  await app.press("Do login");
  await app.waitUntil(() => read(app, "rows") !== "");
  await app.type("Message", "Run the tests");
  await app.press("label:Send");
  await app.waitFor("text:Not sent");
  await app.press("Do work");
  await app.press("label:Retry");
  await app.waitUntil(() => JSON.parse(read(app, "mids") || "[]").length === 2 && app.shows("text:Not sent"));
  expect(app.texts()).toContain("Run the tests");
});

test("leaving the start page while its files go: one agent starts, and the user stays where they went", async () => {
  const app = await open("test/ShareHarness.tsx", OPTS);
  await app.press("Do hold uploads");
  await app.press("Do start there");
  await app.press("Do attach");
  await app.waitFor("text:theme.json");
  await app.type("First message for Claude Code", "What is this?");
  await app.submit("First message for Claude Code");
  await app.waitFor("text:0%");
  await app.press("Do login");
  await app.press("Do start there");
  await app.submit("First message for Claude Code");
  await app.press("Do login");
  await app.press("Do let go");
  await app.waitUntil(() => read(app, "creates") === "1");
  await new Promise((r) => setTimeout(r, 200));
  expect(read(app, "creates")).toBe("1");
  expect(read(app, "selected")).toBe("a1");
  expect(read(app, "toasts")).toContain("Started");
});

test("Escape elsewhere leaves a note brought back; Escape in it lets it go", async () => {
  const app = await open("test/ReviewHarness.tsx", { platform: "macos", width: 380, height: 560 });
  await app.press("label:Comment on line 9 >> nth=0");
  await app.type("Note on removed line 9", "Use a stream");
  await app.press("Play other agent");
  await app.press("Play other agent");
  await app.waitFor("label:Note on removed line 9");
  await app.keyboard.press("escape");
  expect(app.shows("label:Note on removed line 9")).toBe(true);
  await app.type("Note on removed line 9", "Use a stream, please");
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("label:Note on removed line 9"));
});

test("a note ended with Return doesn't leave Escape set on the one kept for another file", async () => {
  const app = await open("test/ReviewHarness.tsx", { platform: "macos", width: 380, height: 560 });
  await app.press("label:Comment on line 9 >> nth=0");
  await app.type("Note on removed line 9", "Use a stream");
  await app.press("Play other file");
  await app.press("label:Comment on line 7");
  await app.type("Note on line 7", "Why?");
  await app.submit("Note on line 7");
  await app.press("Play other file");
  await app.waitFor("label:Note on removed line 9");
  await app.keyboard.press("escape");
  expect(app.shows("label:Note on removed line 9")).toBe(true);
});
