import { expect, open, test } from "nsh/test";

test("find in chat: every occurrence in messages (as shown), once per tool row", async () => {
  const { findMatches } = await import("./src/features/ChatView");
  const items = [
    { id: "1", kind: "user", text: "Fix the `parser` and the Parser docs" },
    { id: "2", kind: "assistant", text: "Looking at **parser**.ts" },
    { id: "3", kind: "tool", name: "Bash", title: "npm test", status: "error", result: "parser: 2 failing, parser again" },
    { id: "4", kind: "thinking", text: "parser thoughts are not searched" },
  ] as const;
  expect(findMatches(items as any, "PARSER")).toEqual([
    { index: 0, start: 8, end: 14 },
    { index: 0, start: 23, end: 29 },
    { index: 1, start: 11, end: 17 },
    { index: 2 },
  ]);
  expect(findMatches(items as any, "npm")).toEqual([{ index: 2 }]);
  expect(findMatches(items as any, "  ")).toEqual([]);
});

test("a sent message with no place in the window matches only a row that came after it", async () => {
  const { matchSends } = await import("./src/store");
  const ms = Date.parse("2026-01-01T12:00:00Z");
  const pending = [{ key: "k", text: "continue", images: 0, paths: [], ms }];
  const old = { id: "u1", kind: "user", text: "continue", ts: "2026-01-01T11:00:00Z" };
  // An earlier "continue" is not this one: still on its way.
  expect(matchSends(pending, [old] as any).done.size).toBe(0);
  // Its own row, a moment later (or one with no time).
  expect([...matchSends(pending, [old, { id: "u2", kind: "user", text: "continue", ts: "2026-01-01T12:00:01Z" }] as any).rows]).toEqual(["u2"]);
  expect([...matchSends(pending, [old, { id: "u3", kind: "user", text: "continue" }] as any).rows]).toEqual(["u3"]);
});

test("a message that wasn't sent isn't taken for another one that arrived", async () => {
  const { matchSends, rowKey } = await import("./src/store");
  const p = (key: string, text: string, o: object = {}) => ({ key, text, images: 0, paths: [], after: "a0", ms: 0, ...o });
  const row = (id: string, text: string, o: object = {}) => ({ id, kind: "user", text, ...o });
  const at = (pending: object[], ...rows: object[]) => [...matchSends(pending as any, [{ id: "a0", kind: "assistant", text: "Hi" }, ...rows] as any).done];
  const quote = `> ${"The cache is tuned and holds twice as much. ".repeat(3)}\n\n`;
  for (const [lost, sent] of [["Yes", "Yesterday's log too"], ["Run the tests", "Something else"], [`${quote}Option A`, `${quote}Option B`]])
    expect(at([p("lost", lost, { failed: "Couldn't send it." }), p("sent", sent)], row("u1", sent))).toEqual(["sent"]);
  // Nor when the place it was sent from is no longer in the window.
  expect(at([p("lost", "Yes", { after: "gone", failed: "Couldn't send it." })], row("u1", "Yesterday's log too"))).toEqual([]);
  // The same words twice, one row: the one on its way has it.
  expect(at([p("lost", "Go on", { failed: "Couldn't send it." }), p("sent", "Go on")], row("u1", "Go on"))).toEqual(["sent"]);
  // It got there after all: its own words, spaced as the CLI likes.
  expect(at([p("lost", "Go  on\nthen", { failed: "Couldn't send it." })], row("u1", "Go on then"))).toEqual(["lost"]);
  // With files, only their paths may follow the words; files alone aren't any later row with a picture.
  const file = { failed: "Couldn't send it.", images: 1, paths: ["/tmp/x/a.png"] };
  expect(at([p("lost", "Yes", file)], row("u1", "Yesterday's log too", { images: 1 }), row("u2", "Yes and more", { images: 1 }))).toEqual([]);
  expect(at([p("lost", "Yes", file)], row("u1", "Yes /tmp/x/a.png"))).toEqual(["lost"]);
  expect(at([p("lost", "", file)], row("u1", "What is this?", { images: 1 }))).toEqual([]);
  expect(at([p("lost", "", file)], row("u1", "", { images: 1 }))).toEqual(["lost"]);
  // A row another message had stays its, once that one is off the list.
  const said = [{ id: "a0", kind: "assistant", text: "Hi" }, row("u1", "Go on")] as any;
  expect(matchSends([p("lost", "Go on", { failed: "Couldn't send it." })] as any, said, new Set([rowKey(said[1])])).done.size).toBe(0);
  // Another conversation's row under the same id (Antigravity after /clear) is a new one.
  const first = row("a0", "Go on", { ts: "2026-01-01T12:00:00Z" }), next = row("a0", "Go on", { ts: "2026-01-01T12:05:00Z" });
  expect(matchSends([p("sent", "Go on", { after: "" })] as any, [next] as any, new Set([rowKey(first as any)])).done.size).toBe(1);
  // A file that is no picture, by its path.
  expect(at([p("lost", "", { failed: "x", images: 1, paths: ["/tmp/x/a.pdf"] })], row("u1", "/tmp/x/a.pdf"))).toEqual(["lost"]);
  // One on its way that its CLI wrote another way still takes the first row that is no other's.
  expect(at([p("one", "[Image #1] look"), p("two", "Then this")], row("u1", "look"), row("u2", "Then this")).sort()).toEqual(["one", "two"]);
});

test("a sub-agent's status: its row, else the agent's own list of what it runs, else what it opened with", async () => {
  const { subStatus } = await import("./src/features/Subagent");
  const entry = { key: "c1/sub/claude:a1", ref: "claude:a1", title: "Review", sub: { status: "running" } } as any;
  // Its row paged out of the chat: the agent's tasks say it finished.
  expect(subStatus(entry, [], [{ id: "t", kind: "agent", title: "Review", status: "done", sub: "claude:a1" }])).toBe("done");
  expect(subStatus(entry, [], [{ id: "t", kind: "agent", title: "Review", status: "error", sub: "claude:a1" }])).toBe("stopped");
  expect(subStatus(entry, [])).toBe("running");
  // Its row in view says so first.
  expect(subStatus(entry, [{ id: "r", kind: "tool", name: "Agent", title: "Review", status: "error", sub: { ref: "claude:a1" } }] as any, [])).toBe("stopped");
});

test("slash suggestions: prefix matches first, then substrings; none once an argument starts", async () => {
  const { matchSlash } = await import("./src/features/Composer");
  const cmds = ["compact", "clear", "config", "context", "copy", "add-dir", "skill:compact-notes"].map((name) => ({ name, description: "", kind: "builtin" as const }));
  const names = (d: string) => matchSlash(d, cmds).map((c) => c.name);
  expect(names("/co")).toEqual(["compact", "config", "context", "copy", "skill:compact-notes"]);
  expect(names("/")).toEqual(["compact", "clear", "config", "context", "copy", "add-dir"]);
  expect(names("/compact")).toEqual(["compact", "skill:compact-notes"]);
  expect(names("/clear")).toEqual([]);
  expect(names("/compact now")).toEqual([]);
  expect(names("hello /co")).toEqual([]);
  expect(names("/usr/local")).toEqual([]);
});

test("shows the empty state before any agent is selected", async () => {
  const app = await open("./test/AppHarness.tsx");
  expect(app.texts()).toContain("What should we work on?");
  // The harness chip is its glyph alone; the line under the title names it.
  expect(app.texts()).toContain("Claude Code runs as the real CLI, as a chat or in its terminal.");
});

test("the empty window's composer asks for a folder when there is none yet, and keeps what was typed", async () => {
  const app = await open("./test/AppHarness.tsx", { width: 1100, height: 760 });
  const field = "label:First message for Claude Code";
  await app.type(field, "fix the login");
  await app.keyboard.press("mod+enter");
  // No core here, so the folder picker returns nothing: no agent, and the text stays.
  expect(app.value(field)).toBe("fix the login");
  expect(app.texts()).toContain("Choose a project");
  expect(app.texts()).not.toContain("New Agent");
});

test("the empty window's composer takes pasted files and a long paste as attachments", async () => {
  const app = await open("./test/AppHarness.tsx", { width: 1100, height: 760 });
  const field = "label:First message for Claude Code";
  await app.paste(field, { uris: ["file:///tmp/ade-shots/two%20words.png"] });
  expect(app.texts()).toContain("two words.png");
  expect(app.value(field)).toBe("");
  // A second one, with no name: both are numbered, and the first alone again isn't.
  await app.paste(field, { uris: ["file:///tmp/ade-shots/image.png"] });
  expect(app.texts()).toContain("Image 1 · two words.png");
  await app.press("Remove Image 2");
  await app.press("Remove two words.png");
  expect(app.texts()).not.toContain("two words.png");
  await app.paste(field, { text: "line\n".repeat(7000) });
  expect(app.value(field)).toBe("");
  expect(app.texts()).toContain("Attached the paste as a text file");
  await app.press("Paste as Text");
  expect(app.value(field)).toBe("line\n".repeat(7000));
});

test("prompt option labels split backtick-quoted code into spans", async () => {
  const { codeSpans } = await import("./src/features/Composer");
  expect(codeSpans("start with `mkdir -p x` (p)")).toEqual([
    { text: "start with ", code: false },
    { text: "mkdir -p x", code: true },
    { text: " (p)", code: false },
  ]);
  expect(codeSpans("an unpaired ` stays plain")).toEqual([{ text: "an unpaired ` stays plain", code: false }]);
});

test("a long command's caption survives agent updates and hides once scrolled to the end", async () => {
  const app = await open("./test/PromptCardHarness.tsx", { platform: "macos", width: 900, height: 700 } as any);
  const caption = () => app.texts().some((t) => /^16 lines · scroll to see all$/.test(t));
  expect(caption()).toBe(true);
  await app.press("resend");
  expect(caption()).toBe(true);
  await app.scroll("id:prompt-command-0", 2000);
  expect(caption()).toBe(false);
  await app.press("resend");
  expect(caption()).toBe(false);
});

test("Codex's \"Implement this plan?\" menu is a Plan card that shows the plan it proposed", async () => {
  const app = await open("./test/PromptCardHarness.tsx", { platform: "macos", width: 900, height: 700 } as any);
  expect(app.texts()).not.toContain("Fix the parser");
  await app.press("label:Codex plan card");
  expect(app.texts()).toContain("Plan");
  expect(app.texts()).toContain("Implement this plan?");
  expect(app.texts()).toContain("Fix the parser");
  expect(app.texts()).toContain("Yes, clear context and implement");
  const { promptKind, proposedPlan } = await import("./src/lib/promptkind");
  expect(promptKind("Implement this plan?")).toBe("plan");
  const items = [{ id: "u", kind: "user", text: "go" }, { id: "p", kind: "tool", name: "proposed_plan", title: "Proposed a plan", detail: "# P", status: "done" }, { id: "a", kind: "assistant", text: "ok" }] as any;
  expect(proposedPlan(items)).toBe("# P");
  expect(proposedPlan([...items, { id: "u2", kind: "user", text: "no" }])).toBe(undefined);
});

test("a multi-select question ticks options and offers its submit row", async () => {
  const app = await open("./test/PromptCardHarness.tsx", { platform: "macos", width: 900, height: 700 } as any);
  await app.press("multi");
  expect(app.texts()).toContain("Press 1–3 to tick, then Submit");
  expect(app.texts()).toContain("Submit");
  expect(app.texts()).toContain("Cherry");
});

test("a card's numbers answer it from an empty, focused message field instead of typing there", async () => {
  const app = await open("./test/PromptCardHarness.tsx", { platform: "macos", width: 900, height: 700 } as any);
  expect(app.texts()).toContain("Press 1–2 to choose");
  await app.keyboard.press("2");
  expect(app.value("Message field")).toBe("");
  // Any other field keeps its digits: a PR number in New Agent mustn't answer "Yes, proceed".
  await app.type("Other field", "fix-");
  await app.keyboard.press("2");
  expect(app.value("Other field")).toBe("fix-2");
});

test("a question's \"Type something else\" row opens a field for the answer; Escape goes back to the options", async () => {
  const app = await open("./test/PromptCardHarness.tsx", { platform: "macos", width: 900, height: 700 } as any);
  await app.press("label:Typed-answer card");
  await app.press("label:Type something else");
  // Its field, focused: digits are text there, not choices.
  await app.type("label:Your answer (Type something else)", "Green 2");
  expect(app.value("Your answer (Type something else)")).toBe("Green 2");
  expect(app.texts()).not.toContain("Answer sent. Waiting for Codex…");
  await app.keyboard.press("escape");
  expect(app.texts()).toContain("Type something else");
  expect(app.texts()).not.toContain("Answer sent. Waiting for Codex…");
  // Open again, what was typed is kept, and Return sends it.
  await app.press("label:Type something else");
  expect(app.value("Your answer (Type something else)")).toBe("Green 2");
  // Return answers (here with no core the send fails at once and the card is answerable again).
  await app.keyboard.press("enter");
  expect(app.texts()).toContain("Type something else");
});

test("attention: notes on a change of state only, never while the user looks at that agent", async () => {
  const { attentionNotes } = await import("./src/features/attention");
  const base = { terminal: "t", provider: "codex", providerLabel: "Codex", cwd: "/w", project: "w", turn: 1, unread: false, createdMs: 0, activityMs: 0, items: 0 } as const;
  const a = (id: string, state: string, extra: object = {}) => ({ ...base, id, title: `Agent ${id}`, state, ...extra }) as any;
  const prev = new Map<string, any>([["1", "working"], ["2", "working"], ["3", "idle"], ["4", "working"]]);
  const notes = attentionNotes(
    prev,
    [
      a("1", "blocked", { prompt: { question: "Would you like to run the following command?\n\n$ ls", options: [] } }),
      a("2", "done", { lastText: "All   tests\npass." }),
      a("3", "done"), // idle → done is not a finished turn
      a("4", "error"),
      a("5", "blocked"), // first sight: no replay
    ],
    (id) => id === "4", // looking at 4
  );
  expect(notes.map((n) => [n.id, n.title, n.body, n.urgent])).toEqual([
    ["agent:1", "Agent 1 needs you", "Would you like to run the following command?", true],
    ["agent:2", "Agent 2 is done", "All tests pass.", false],
  ]);
});

test("message times read like Messages: today, yesterday, then the date", async () => {
  const { messageTime } = await import("./src/lib/format");
  const now = new Date(2026, 11, 17, 15, 0);
  expect(messageTime(new Date(2026, 11, 17, 9, 5).toISOString(), now)).toBe("Today at 9:05");
  expect(messageTime(new Date(2026, 11, 16, 23, 40).getTime(), now)).toBe("Yesterday at 23:40");
  expect(messageTime(new Date(2026, 11, 3, 14, 5).toISOString(), now)).toBe("Dec 3 at 14:05");
  expect(messageTime(new Date(2025, 0, 9, 8, 0).toISOString(), now)).toBe("Jan 9, 2025 at 8:00");
  expect(messageTime("not a date", now)).toBe(undefined);
  expect(messageTime(undefined, now)).toBe(undefined);
});

test("the sidebar resizes by dragging its edge, within 220–360 pt", async () => {
  const app = await open("./test/AppHarness.tsx", { width: 1100, height: 760 });
  // The handle sits 3 pt inside the sidebar's edge.
  const width = () => app.layout("label:Sidebar width")!.x + 3;
  expect(width()).toBe(260);
  await app.drag("label:Sidebar width", { x: 70, y: 0 });
  expect(width()).toBe(330);
  await app.drag("label:Sidebar width", { x: 400, y: 0 });
  expect(width()).toBe(360);
  await app.drag("label:Sidebar width", { x: -100, y: 0 });
  expect(width()).toBe(260);
  await app.drag("label:Sidebar width", { x: -200, y: 0 });
  expect(width()).toBe(220);
});

test("a working agent's updates don't make its terminal again (no flicker)", async () => {
  const app = await open("./test/FlickerHarness.tsx", { width: 900, height: 600 });
  for (let k = 0; k < 40 && !app.texts().some((t) => t.startsWith("made ")); k++) await new Promise((r) => setTimeout(r, 25));
  expect(app.texts()).toContain("made 1; same true");
});

test("terminal: faint text is dimmed toward the ground; inverse cells (a CLI's cursor) stay bright", async () => {
  const { faintFilter } = await import("./src/lib/termfaint");
  const f = faintFilter("#ffffff", "#000000");
  // Faint default text: half way to the ground; off again, the default back.
  expect(f("\x1b[2mtip\x1b[22m typed")).toBe("\x1b[38;2;128;128;128mtip\x1b[22;39m typed");
  // A colour under faint is mixed too (xterm 196 is #ff0000).
  expect(f("\x1b[38;5;196;2mx\x1b[0m")).toBe("\x1b[38;5;196;38;2;128;0;0mx\x1b[0m");
  // Inverse under faint: drawn full strength.
  expect(f("\x1b[2;7mT\x1b[27mry")).toBe("\x1b[7mT\x1b[27;38;2;128;128;128mry");
  // A sequence cut between chunks waits for its end.
  const g = faintFilter("#ffffff", "#000000");
  expect(g("a\x1b[")).toBe("a");
  expect(g("2mb")).toBe("\x1b[38;2;128;128;128mb");
  // Everything else passes as sent.
  expect(g("\x1b[?25l\x1b[H\x1b]0;title\x07")).toBe("\x1b[?25l\x1b[H\x1b]0;title\x07");
  // REP (CSI n b), which the Terminal ignores, spelled out: a rule drawn as one "─" and a REP.
  const r = faintFilter("#ffffff", "#000000");
  expect(r("─\x1b[4b|")).toBe("─────|");
  // The last character printed, past escapes and OSC text, across chunks; wide ones whole.
  expect(r("测\x1b]8;;https://x\x07")).toBe("测\x1b]8;;https://x\x07");
  expect(r("\x1b[1m\x1b[2b")).toBe("\x1b[1m测测");
  expect(r("😀\x1b[b")).toBe("😀😀");
});

test("a question's card changes in place when the CLI goes on to its next one (no blink)", async () => {
  const app = await open("./test/CardHoldHarness.tsx", { width: 900, height: 600 });
  for (let k = 0; k < 80 && !app.texts().some((t) => t.startsWith("exits ")); k++) await new Promise((r) => setTimeout(r, 25));
  expect(app.texts()).toContain("exits 0");
  expect(app.texts()).toContain("Second question?");
});

test("⌘1–⌘9 go to the sidebar's agents", async () => {
  const app = await open("./test/NumbersHarness.tsx", { width: 1100, height: 760, platform: "macos" } as any);
  const count = (t: string) => app.texts().filter((x) => x === t).length;
  expect(count("Second agent")).toBe(1);
  expect(app.texts()).not.toContain("⌘2");
  // ⌘2: the second agent opens (its name now in the header too).
  await app.keyboard.press("mod+2");
  expect(count("Second agent")).toBe(2);
  await app.keyboard.press("mod+3");
  expect(count("Third agent")).toBe(2);
  expect(count("Second agent")).toBe(1);
  // (Holding ⌘ to show the numbers needs a real ⌘ key event, which tests can't send.)
});

test("closing the window keeps the app; a Dock click opens it again", async () => {
  const app = await open("./test/AppHarness.tsx", { width: 1100, height: 760, platform: "macos" } as any);
  await app.window("main").pressClose();
  expect(app.quit()).toBe(false);
  expect(app.windowIds()).not.toContain("main");
  await app.reopen();
  expect(app.windowIds()).toContain("main");
  expect(app.texts()).toContain("What should we work on?");
});

test("New Agent opens the start screen, not the New Agent sheet", async () => {
  const app = await open("./test/AppHarness.tsx", { width: 1100, height: 760 });
  await app.press("label:New Agent");
  expect(app.texts()).toContain("What should we work on?");
  expect(app.texts()).not.toContain("Harness");
});

test("context meter text: short token counts, share of the window, cost", async () => {
  const { tokens, usageText } = await import("./src/lib/format");
  expect([tokens(950), tokens(19655), tokens(258400), tokens(1_200_000)]).toEqual(["950", "19.7k", "258k", "1.2M"]);
  expect(usageText({ context: 19655, window: 258400 })).toBe("Context: 19.7k of 258k tokens (8%)");
  expect(usageText({ context: 8796, cost: 0.0012 })).toBe("Context: 8.8k tokens · $0.0012 so far");
});

test("attachments: files follow the text as paths, images go apart for the CLI to attach", async () => {
  const { withAttachments } = await import("./src/store");
  const list = [
    { key: 1, name: "a b.pdf", path: "/f/a b.pdf", image: false },
    { key: 2, name: "shot.png", path: "/f/shot.png", image: true },
    { key: 3, name: "up.png", image: true },
  ];
  expect(withAttachments("Look", list)).toEqual({ text: 'Look\n"/f/a b.pdf"', images: ["/f/shot.png"] });
  expect(withAttachments("", [list[1]])).toEqual({ text: "", images: ["/f/shot.png"] });
});

test("pictures on a message are numbered as the agent gets them; one with a name of its own keeps it", async () => {
  const { attachmentNames, withAttachments } = await import("./src/store");
  const pic = (key: number, name = "image.png", more = {}) => ({ key, name, path: `/f/${key}-${name}`, image: true, ...more });
  const doc = { key: 9, name: "notes.txt", path: "/f/notes.txt", image: false };
  const names = (l: any[]) => [...attachmentNames(l).values()];
  expect(names([pic(1), doc, pic(2), pic(3, "login.png")])).toEqual(["Image 1", "notes.txt", "Image 2", "Image 3 · login.png"]);
  // One taken off: the others count anew, as they are sent.
  const left = [pic(2), pic(3, "login.png")];
  expect(names(left)).toEqual(["Image 1", "Image 2 · login.png"]);
  expect(withAttachments("", left).images).toEqual(["/f/2-image.png", "/f/3-login.png"]);
  expect(names([pic(1)])).toEqual(["Image 1"]);
  expect(names([pic(3, "login.png")])).toEqual(["login.png"]);
  expect(names([{ ...doc, label: "Pasted text · 412 lines" }])).toEqual(["Pasted text · 412 lines"]);
});

test("changes: git diff output becomes files with status, counts and hunks", async () => {
  const { parseDiff } = await import("./src/features/Changes");
  const diff = [
    "diff --git a/src/a.ts b/src/a.ts",
    "index 1..2 100644",
    "--- a/src/a.ts",
    "+++ b/src/a.ts",
    "@@ -1,2 +1,2 @@",
    " keep",
    "-old",
    "+new",
    "\\ No newline at end of file",
    "diff --git a/new.txt b/new.txt",
    "new file mode 100644",
    "--- /dev/null",
    "+++ b/new.txt",
    "@@ -0,0 +1 @@",
    "+fresh",
    "diff --git a/gone.md b/gone.md",
    "deleted file mode 100644",
    "--- a/gone.md",
    "+++ /dev/null",
    "@@ -1 +0,0 @@",
    "-bye",
    "diff --git a/x.png b/y.png",
    "similarity index 100%",
    "rename from x.png",
    "rename to y.png",
    "diff --git a/logo.png b/logo.png",
    "Binary files a/logo.png and b/logo.png differ",
  ].join("\n");
  const files = parseDiff(diff);
  expect(files.map((f) => [f.path, f.status, f.added, f.removed, f.binary])).toEqual([
    ["src/a.ts", "modified", 1, 1, false],
    ["new.txt", "added", 1, 0, false],
    ["gone.md", "deleted", 0, 1, false],
    ["y.png", "renamed", 0, 0, false],
    ["logo.png", "modified", 0, 0, true],
  ]);
  expect(files[0].hunks).toBe("@@ -1,2 +1,2 @@\n keep\n-old\n+new");
  expect(files[3].from).toBe("x.png");
  expect(parseDiff("")).toEqual([]);
});

test("changes: git's quoted and tab-ended names become the real paths", async () => {
  const { parseDiff, gitPath } = await import("./src/features/Changes");
  expect(gitPath('"\\346\\227\\245 \\"q\\".txt"')).toBe('日 "q".txt');
  expect(gitPath("b/with space.txt\t")).toBe("b/with space.txt");
  const files = parseDiff(['diff --git "a/\\346\\227\\245.txt" "b/\\346\\227\\245.txt"', "new file mode 100644", "--- /dev/null", '+++ "b/\\346\\227\\245.txt"', "@@ -0,0 +1 @@", "+x", "diff --git a/with space.txt b/with space.txt", "--- a/with space.txt\t", "+++ b/with space.txt\t", "@@ -1 +1 @@", "-a", "+b"].join("\n"));
  expect(files.map((f) => f.path)).toEqual(["日.txt", "with space.txt"]);
});

test("folded steps: a finished stretch of two or more becomes one summary line", async () => {
  const { foldsOf, foldSummary } = await import("./src/features/ChatView");
  const t = (id: string, name: string, extra: any = {}) => ({ id, kind: "tool", name, title: id, status: "done", ...extra });
  const items: any[] = [
    { id: "u", kind: "user", text: "go" },
    { id: "th", kind: "thinking", text: "hmm", ts: "2026-01-01T00:00:00Z" },
    t("b1", "Bash"),
    t("b2", "Bash", { status: "error" }),
    t("e1", "Edit", { diff: "@@\n+x", detail: "a.ts" }),
    t("e2", "Edit", { diff: "@@\n+y", detail: "a.ts", ts: "2026-01-01T00:01:12Z" }),
    { id: "a", kind: "assistant", text: "done" },
    t("solo", "Bash"),
    t("live1", "Read"),
  ];
  expect(foldSummary(items.slice(1, 6))).toBe("Ran 2 commands, edited 1 file, thought");
  const f = foldsOf(items, true, {});
  expect(f.get(1)).toEqual({ head: true, headId: "th", open: false, summary: "Ran 2 commands, edited 1 file, thought · 1m 12s", failed: 1 });
  expect(f.get(5)?.head).toBe(false);
  expect(f.has(0) || f.has(6)).toBe(false);
  // The last stretch is still growing while the agent works: a queue, its rows in sight; once it rests, it folds too.
  expect([f.get(7)?.live, f.get(7)?.tail, f.get(8)?.tail]).toEqual([true, true, true]);
  expect(foldsOf(items, false, {}).get(7)?.summary).toBe("Ran 1 command, read 1 file");
  // Opened by the user, or by a find match inside it.
  expect(foldsOf(items, true, { "fold:th": true }).get(3)?.open).toBe(true);
  expect(foldsOf(items, true, {}, new Set([4])).get(1)?.open).toBe(true);
  expect(foldSummary([{ id: "x", kind: "thinking", text: "" }, { id: "y", kind: "thinking", text: "" }] as any)).toBe("Thought 2 times");
});

test("the stretch at work is a queue: its summary, then its last rows; pressed, all of it; done, one line", async () => {
  const { foldsOf, LIVE_ROWS } = await import("./src/features/ChatView");
  const t = (id: string, status = "done") => ({ id, kind: "tool", name: "Bash", title: id, status });
  const steps = (n: number) => Array.from({ length: n }, (_, k) => t(`s${k}`, k === n - 1 ? "running" : "done"));
  // A single step: no queue yet.
  expect(foldsOf([{ id: "u", kind: "user", text: "go" }, ...steps(1)] as any, true, {}).size).toBe(0);
  const many: any[] = [{ id: "u", kind: "user", text: "go" }, ...steps(LIVE_ROWS + 4)];
  const f = foldsOf(many, true, {});
  const head = f.get(1)!;
  expect([head.head, head.live, head.open]).toEqual([true, true, false]);
  const tails = [...f.entries()].filter(([, x]) => x.tail).map(([i]) => i);
  expect(tails).toEqual(Array.from({ length: LIVE_ROWS }, (_, k) => many.length - LIVE_ROWS + k));
  expect(f.get(2)!.tail).toBeUndefined();
  expect(foldsOf(many, true, { "fold:s0": true }).get(2)!.open).toBe(true);
  // The turn over: one line, closed, no tail.
  const over = many.map((x) => ({ ...x, status: x.kind === "tool" ? "done" : undefined }));
  const g = foldsOf(over, false, {});
  expect([g.get(1)!.live, [...g.values()].some((x) => x.tail)]).toEqual([undefined, false]);
});

test("a worker note in a thread is one line; its place and last reply are the detail", async () => {
  const { noteParts } = await import("./src/features/ChatView");
  expect(noteParts("[ADE] Worker “Fix login” (0fe8e488, app · ade/login) finished its turn. Its last reply: Merged it. (ade inspect 0fe8e488)")).toEqual({
    head: "Worker “Fix login” finished its turn.",
    rest: "0fe8e488, app · ade/login\nMerged it.",
  });
  expect(noteParts("[ADE] Worker “Fix login” (0fe8e488, app) finished its turn. Its last reply (shortened here; inspect gives all of it): Merged… (ade inspect 0fe8e488)").rest).toBe("0fe8e488, app\nMerged…");
  expect(noteParts("[ADE] Worker “Deploy” (1a2b3c4d, site) is waiting for an answer: Run this?. (ade inspect 1a2b3c4d)").head).toBe("Worker “Deploy” is waiting for an answer.");
  expect(noteParts("[ADE] Worker “Y” (buildbox:1a2b3c4d, p) finished its turn. Its last reply: Done. (ade inspect buildbox:1a2b3c4d; more on this work: ade message buildbox:1a2b3c4d)").rest).toBe("buildbox:1a2b3c4d, p\nDone.");
  expect(noteParts("[ADE] Worker “X” (1a2b3c4d, p) ended. (ade inspect 1a2b3c4d)")).toEqual({ head: "Worker “X” ended.", rest: "1a2b3c4d, p" });
});

test("a message's attached files: the last line of paths, as chips; anything else stays text", async () => {
  const { splitAttached, fileName } = await import("./src/lib/attached");
  expect(splitAttached("Set this up\n/Users/me/Downloads/handoff.md")).toEqual({ text: "Set this up", files: ["/Users/me/Downloads/handoff.md"] });
  expect(splitAttached('Look\n/tmp/a/b.png "/tmp/my dir/c d.txt"')).toEqual({ text: "Look", files: ["/tmp/a/b.png", "/tmp/my dir/c d.txt"] });
  expect(splitAttached("/home/ade/.ade/files/x/report.pdf")).toEqual({ text: "", files: ["/home/ade/.ade/files/x/report.pdf"] });
  // A command, a path inside a sentence, a line with words: text.
  expect(splitAttached("/compact").files).toEqual([]);
  expect(splitAttached("Read /tmp/a/b.md please").files).toEqual([]);
  expect(splitAttached("one\nsee /tmp/a/b.md").files).toEqual([]);
  expect(fileName("/tmp/a/b.md")).toBe("b.md");
});

test("a Shepherd reply's worker ids become chips; code and links stay", async () => {
  const { linkWorkers, workerOfLink } = await import("./src/lib/workerlinks");
  const w = [{ id: "0fe8e488-1111-2222-3333-444455556666", title: "Fix login" }, { id: "buildbox:9abc1234-0000", title: "Port [lexer]" }];
  expect(linkWorkers("Dispatched `0fe8e488` and 9abc1234.", w)).toBe("Dispatched ⟦w:0fe8e488-1111-2222-3333-444455556666⟧ and ⟦w:buildbox%3A9abc1234-0000⟧.");
  const { workerOfNode } = await import("./src/lib/workerlinks");
  expect(workerOfNode({ name: "worker", attributes: { "1": "buildbox%3A9abc1234-0000" } })).toBe("buildbox:9abc1234-0000");
  expect(linkWorkers("```\n0fe8e488\n```", w)).toBe("```\n0fe8e488\n```");
  expect(linkWorkers("[x](https://e.com/0fe8e488) deadbeef", w)).toBe("[x](https://e.com/0fe8e488) deadbeef");
  // With its machine, in code or not: the whole of it is the chip; other code stays whole.
  expect(linkWorkers("Worker `buildbox:9abc1234-0000` ended; buildbox:9abc1234 too.", w)).toBe("Worker ⟦w:buildbox%3A9abc1234-0000⟧ ended; ⟦w:buildbox%3A9abc1234-0000⟧ too.");
  expect(linkWorkers("Run `git log 0fe8e488` and `other:9abc1234`.", w)).toBe("Run `git log 0fe8e488` and `other:9abc1234`.");
  expect(linkWorkers("Note:0fe8e488", w)).toBe("Note:⟦w:0fe8e488-1111-2222-3333-444455556666⟧");
  expect(workerOfLink("ade-agent:buildbox%3A9abc1234-0000")).toBe("buildbox:9abc1234-0000");
  expect(workerOfLink("https://e.com")).toBe(undefined);
});

test("the Inbox merges the threads' bubbles by time: no steps, workers in their reply, notes as tags", async () => {
  const { inboxBubbles } = await import("./src/features/Inbox");
  const at = (m: number) => `2026-12-22T10:${String(m).padStart(2, "0")}:00Z`;
  const general: any[] = [
    { id: "u1", kind: "user", text: "<shepherd-feed>x</shepherd-feed>\nHow is app?", ts: at(1) },
    { id: "th", kind: "thinking", text: "hmm", ts: at(2) },
    { id: "d", kind: "tool", name: "Bash", title: "dispatch", detail: "ade dispatch ~/app 'fix'", result: '{"id": "0fe8e488-aaaa"}', status: "done", ts: at(2) },
    { id: "a1", kind: "assistant", text: "Sent a worker.", ts: at(3) },
  ];
  const app: any[] = [
    { id: "n", kind: "user", text: "[ADE] Worker “fix” finished (0fe8e488).", ts: at(4) },
    { id: "a2", kind: "assistant", text: "The fix is in.", ts: at(5) },
    { id: "u2", kind: "user", text: "[From the Inbox] > The fix is in.\n\nShip it", ts: at(6) },
  ];
  const b = inboxBubbles([
    { id: "g", title: "Inbox", general: true, items: general },
    { id: "p", title: "#app", general: false, items: app },
  ]);
  expect(b.map((x) => [x.kind, x.thread, x.text])).toEqual([
    ["user", "g", "How is app?"],
    ["reply", "g", "Sent a worker."],
    ["reply", "p", "The fix is in."],
    ["user", "p", "Ship it"],
  ]);
  expect((b[1] as any).workers).toEqual(["0fe8e488-aaaa"]);
  expect((b[2] as any).tag).toBe("Worker update");
  expect((b[3] as any).quote).toBe("The fix is in.");
  // A reply with only a picture the CLI names no file for: its quote, and that a picture came.
  const pic = inboxBubbles([{ id: "p", title: "#app", general: false, items: [{ id: "u3", kind: "user", text: "> The fix is in.", images: 1 }] }]);
  expect(pic.map((x: any) => [x.text, x.quote, x.attached])).toEqual([["", "The fix is in.", 1]]);
});

test("the bot's chat: ADE notes, dispatched workers, and steps that stay in sight", async () => {
  const { dispatchOf, isAdeNote, foldsOf } = await import("./src/features/ChatView");
  expect(isAdeNote("[ADE] Worker “x” finished its turn.")).toBe(true);
  expect(isAdeNote("please [ADE] this")).toBe(false);
  const d = {
    id: "d",
    kind: "tool",
    name: "Bash",
    title: "Start a worker",
    status: "done",
    detail: '/Users/me/.ade/bin/ade dispatch --repo ~/app --worktree "Fix login"',
    result: '{\n  "id": "0fe8e488-fb61-4e8f-a17c-44498e3cdc1e",\n  "title": "Fix login"\n}',
  };
  expect(dispatchOf(d as any)).toBe("0fe8e488-fb61-4e8f-a17c-44498e3cdc1e");
  expect(dispatchOf({ ...d, detail: "echo ade dispatcher" } as any)).toBe(undefined);
  expect(dispatchOf({ ...d, result: "ADE isn't running" } as any)).toBe(undefined);
  // A dispatch between steps splits them: its card is never folded away.
  const t = (id: string) => ({ id, kind: "tool", name: "Bash", title: id, status: "done" });
  const items: any[] = [t("a"), t("b"), d, t("c"), { id: "z", kind: "assistant", text: "ok" }];
  const f = foldsOf(items, false, {});
  expect(f.has(2)).toBe(false);
  expect(f.get(0)?.summary).toBe("Ran 2 commands");
  expect(f.has(3)).toBe(false);
});

test("Alma's labels: thought time, start-over dividers, running time", async () => {
  const { thoughtLabel, commandDivider, quietCommand } = await import("./src/features/ChatView");
  const { elapsed } = await import("./src/features/Composer");
  expect(thoughtLabel("2026-01-01T00:00:00Z", "2026-01-01T00:00:11Z")).toBe("Thought for 11s");
  expect(thoughtLabel("2026-01-01T00:00:00Z", "2026-01-01T00:02:05Z")).toBe("Thought for 2m 5s");
  expect(thoughtLabel("2026-01-01T00:00:00Z", undefined)).toBe("Thought");
  expect(commandDivider("/clear")).toBe("New");
  expect(commandDivider(" /compact keep the plan")).toBe("Context compacted");
  expect(commandDivider("/model opus")).toBe(undefined);
  expect(commandDivider("/goal tests pass")).toBe("Goal: tests pass");
  expect(commandDivider("/goal clear")).toBe("Goal cleared");
  // Settings the composer shows aren't conversation: the chat leaves them out.
  for (const c of ["/model opus", "/effort high", "/fast", "/permissions", "/rewind"]) expect(quietCommand(c)).toBe(true);
  for (const c of ["/cost", "/compact", "/review", "/goal x"]) expect(quietCommand(c)).toBe(false);
  expect(elapsed(12_400)).toBe("12s");
  expect(elapsed(317_000)).toBe("5:17");
});

test("ADE notes read as text, and point at their worker", async () => {
  const { noteBody, noteWorker } = await import("./src/features/ChatView");
  const n = "[ADE] Worker “Haiku” (adf9ce3b, repo · ade/haiku) finished its turn. Its last reply: Added `# Worktrees`. (ade inspect adf9ce3b)";
  expect(noteBody(n)).toBe("Worker “Haiku” (adf9ce3b, repo · ade/haiku) finished its turn. Its last reply: Added `# Worktrees`.");
  expect(noteWorker(n, ["0fe8e488-x", "adf9ce3b-7a51"])).toBe("adf9ce3b-7a51");
  expect(noteWorker("[ADE] nothing", ["adf9ce3b-7a51"])).toBe(undefined);
});

test("models as people say them, and what the footer shows", async () => {
  const { modelLabel } = await import("./src/ui/Meter");
  const { modelText } = await import("./src/features/Composer");
  expect(modelLabel("opus")).toBe("Opus");
  expect(modelLabel("claude-opus-5-5")).toBe("Opus 5.5");
  expect(modelLabel("claude-sonnet-4-5-20250929")).toBe("Sonnet 4.5");
  expect(modelLabel("anthropic/claude-haiku-5-5")).toBe("Haiku 5.5");
  expect(modelLabel("gpt-5.5-codex")).toBe("gpt-5.5-codex");
  expect(modelText({ model: "sonnet", usage: { context: 1, model: "claude-opus-5-5" } })).toBe("Opus 5.5");
  expect(modelText({ model: "sonnet" })).toBe("Sonnet");
  expect(modelText({})).toBe("Default model");
  // Chosen with /model since the last reply: that, before the reply's or the launch's.
  expect(modelText({ model: "sonnet", usage: { context: 1, model: "claude-opus-5-5" }, modelChoice: { label: "Gemini 4 Hydrogen @ 300k" } })).toBe("Gemini 4 Hydrogen @ 300k");
});

test("the model menu checks what the pill shows: a model picked in Claude Code's own menu, by name", async () => {
  const { modelMenu } = await import("./src/features/Composer");
  const { providerModels } = await import("./src/store");
  providerModels.set({
    claude: {
      models: [
        { id: "gemini-neon", label: "Gemini 4 Neon · Antigravity", group: "Yours" },
        { id: "deepseek-flash", label: "DeepSeek V4.1 Flash · routing group", group: "Yours" },
      ],
    } as any,
  });
  const checked = (a: object) => modelMenu({ id: "c1", provider: "claude", state: "idle", ...a } as any).find((i: any) => i.checked)?.label;
  // Started on Gemini 4 Neon; /model's menu then set DeepSeek V4.1 Flash (no id in its reply).
  expect(checked({ model: "gemini-neon", usage: { context: 1, model: "gemini-neon" }, modelChoice: { label: "DeepSeek V4.1 Flash" } })).toBe("DeepSeek V4.1 Flash · routing group");
  // "/model deepseek-flash": by its id.
  expect(checked({ model: "gemini-neon", modelChoice: { id: "deepseek-flash", label: "DeepSeek V4.1 Flash" } })).toBe("DeepSeek V4.1 Flash · routing group");
  // No choice since the last reply: the model the reply named.
  expect(checked({ model: "deepseek-flash", usage: { context: 1, model: "gemini-neon" } })).toBe("Gemini 4 Neon · Antigravity");
  providerModels.set({});
});

test("Codex's and Pi's model menus list their models, check the one running, and switch by /model", async () => {
  const { modelMenu, modelText } = await import("./src/features/Composer");
  const { providerModels } = await import("./src/store");
  const { core } = await import("./src/lib/core");
  const sent: string[] = [];
  const was = (core as any).call;
  (core as any).call = async (m: string, p: any) => (sent.push(`${m} ${p?.text ?? ""}`.trim()), m === "agents.queue" ? { key: "k" } : {});
  providerModels.set({
    codex: { models: [{ id: "gpt-a", label: "GPT A" }, { id: "gpt-b", label: "GPT B" }] } as any,
    pi: { models: [{ id: "magpie/auto/flash", label: "auto/flash", group: "magpie" }, { id: "magpie/auto/pro", label: "auto/pro", group: "magpie" }] } as any,
  });
  const cx = { id: "x1", provider: "codex", providerLabel: "Codex", state: "idle", model: "gpt-a", usage: { context: 1, model: "gpt-a" } } as any;
  const items = modelMenu(cx);
  expect(items.find((i: any) => i.checked)?.label).toBe("GPT A");
  expect(items.some((i: any) => i.label === "Choose in Terminal…" || i.label === "Other…")).toBe(true);
  expect(modelText(cx)).toBe("GPT A");
  items.find((i: any) => i.label === "GPT B")!.onSelect();
  // Pi's reply names its model without the provider: the listed one it is.
  const pi = { id: "p1", provider: "pi", providerLabel: "Pi", state: "working", usage: { context: 1, model: "auto/flash" } } as any;
  const pitems = modelMenu(pi);
  expect(pitems.find((i: any) => i.checked)?.label).toBe("auto/flash");
  // Mid-turn: queued for the turn's end, not typed into a CLI that refuses it.
  pitems.find((i: any) => i.label === "auto/pro")!.onSelect();
  await new Promise((r) => setTimeout(r, 20));
  expect(sent).toContain("agents.send /model gpt-b");
  expect(sent).toContain("agents.queue /model magpie/auto/pro");
  // Nothing listed (the CLI isn't installed, or didn't answer): only the terminal's menu.
  providerModels.set({});
  expect(modelMenu(cx).map((i: any) => i.label)).toContain("Choose in Terminal…");
  (core as any).call = was;
});

test("Codex's menus: its four access levels (and Plan Mode, with an icon), and the model's efforts", async () => {
  const { modeMenu, effortMenu } = await import("./src/features/Composer");
  const { providerModels } = await import("./src/store");
  providerModels.set({ codex: { models: [{ id: "gpt-a", label: "GPT A", efforts: ["low", "medium", "high"] }] } as any });
  const cx = { id: "x1", provider: "codex", providerLabel: "Codex", state: "idle", model: "gpt-a", effort: "medium", modeLabel: "Default access" } as any;
  const modes = modeMenu(cx).map((i: any) => i.label);
  for (const m of ["Default access", "Read Only", "Ask for approval", "Approve for me", "Full Access", "Plan Mode"]) expect(modes).toContain(m);
  expect(modeMenu(cx).find((i: any) => i.label === "Plan Mode")?.icon).toBe("pause");
  expect(modeMenu(cx).find((i: any) => i.label === "Full Access")?.disabled).toBe(false);
  const eff = effortMenu(cx);
  expect(eff.filter((i: any) => ["Low", "Medium", "High"].includes(i.label)).length).toBe(3);
  expect(eff.find((i: any) => i.checked)?.label).toBe("Medium");
  providerModels.set({});
});

test("the git action follows the branch: commit, push, pull request, or why not", async () => {
  const { nextAction, prText } = await import("./src/features/Git");
  const st = (o: object) => ({ branch: "ade/x", detached: false, ahead: 0, behind: 0, dirty: 0, hasCommits: true, gh: true, remote: "origin", upstream: "origin/ade/x", ...o }) as any;
  const pr = { number: 12, url: "u", title: "t", state: "OPEN", draft: false, checks: "pass" } as any;
  expect(nextAction(null, null).kind).toBe("none");
  expect(nextAction(st({ dirty: 2 }), null).kind).toBe("commit");
  expect(nextAction(st({ ahead: 1 }), null).kind).toBe("push");
  expect(nextAction(st({ upstream: undefined, ahead: 3 }), null).kind).toBe("push");
  expect(nextAction(st({}), null).kind).toBe("pr");
  expect(nextAction(st({}), pr).kind).toBe("open-pr");
  expect(nextAction(st({ ahead: 1 }), pr).kind).toBe("push");
  expect(nextAction(st({ detached: true, branch: null }), null).reason).toMatch(/Detached/);
  expect(nextAction(st({ remote: undefined, upstream: undefined, ahead: 1 }), null).reason).toBe("No remote to push to.");
  expect(nextAction(st({ behind: 2 }), null).reason).toMatch(/pull first/);
  // Diverged: a plain push would be refused.
  expect(nextAction(st({ ahead: 1, behind: 2 }), null)).toEqual({ kind: "none", reason: "2 behind origin/ade/x: pull first." });
  expect(nextAction(st({ ahead: 1, behind: 2 }), pr).kind).toBe("none");
  expect(nextAction(st({ gh: false }), null).kind).toBe("none");
  expect(nextAction(st({ branch: "main", upstream: "origin/main", defaultBranch: "main" }), null).kind).toBe("none");
  expect(prText(pr)).toBe("#12 Open · Checks passing");
  expect(prText({ ...pr, state: "MERGED", checks: "none" })).toBe("#12 Merged");
});

test("review diff: another file in the same panel draws its lines and headers anew", async () => {
  const app = await open("test/ReviewHarness.tsx", { platform: "macos", width: 380, height: 560 });
  await app.waitFor("label:Comment on line 42");
  await app.press("Play other file");
  // Row 7 was the first file's second header: now it is line 7, with its +.
  await app.waitFor("label:Comment on line 7");
  expect(app.shows("label:Comment on line 10")).toBe(true);
  await app.press("Play other file");
  await app.waitFor("label:Comment on line 42");
  expect(app.texts()).toContain("function parse(line: string) {");
});

test("durations read as clocks", async () => {
  const { elapsed } = await import("./src/lib/format");
  expect(elapsed(12_000)).toBe("12s");
  expect(elapsed(187_000)).toBe("3:07");
  expect(elapsed(3_725_000)).toBe("1:02:05");
});

test("@-mentions: the query being typed, files ranked for it, and the text it becomes", async () => {
  const { mentionAt, matchFiles, mentionText, mentionSpans } = await import("./src/lib/mentions");
  expect(mentionAt("look at @src/ap")).toEqual({ start: 8, query: "src/ap" });
  expect(mentionAt("mail me@x.com")).toBe(null);
  expect(mentionAt("@")).toEqual({ start: 0, query: "" });
  const files = ["src/app.ts", "src/lib/apple.ts", "docs/app-notes.md", "test/xapp.ts", "README.md"];
  expect(matchFiles("app", files)).toEqual(["src/app.ts", "src/lib/apple.ts", "docs/app-notes.md", "test/xapp.ts"]);
  expect(matchFiles("sla", files)).toEqual(["src/lib/apple.ts"]);
  expect(mentionText("claude", "src/a b.ts")).toBe('@"src/a b.ts"');
  expect(mentionText("pi", "src/a.ts")).toBe("src/a.ts");
  expect(mentionSpans("fix @src/a.ts now")).toEqual([
    { text: "fix ", mention: false },
    { text: "@src/a.ts", mention: true },
    { text: " now", mention: false },
  ]);
  expect(mentionSpans("mail me@x.com").every((s) => !s.mention)).toBe(true);
  expect(mentionSpans('see @"docs/my file.md" ok')[1]).toEqual({ text: '@"docs/my file.md"', mention: true });
  const { matchParts } = await import("./src/lib/mentions");
  expect(matchParts("app.ts", "src/AP")).toEqual([{ text: "ap", hit: true }, { text: "p.ts", hit: false }]);
  expect(matchParts("app.ts", "zz")).toEqual([{ text: "app.ts", hit: false }]);
});

test("file paths in replies become links; code blocks and links stay", async () => {
  const { linkFiles, parseFileLink } = await import("./src/lib/filelinks");
  const files = new Set(["src/app.ts", "README.md"]);
  const md = "Changed `src/app.ts:42` and /w/README.md, not src/other.ts.\n```\nsrc/app.ts\n```\n[x](https://a.b)";
  const out = linkFiles(md, "/w", files);
  expect(out).toBe("Changed [`src/app.ts:42`](ade-file:src%2Fapp.ts#L42) and [/w/README.md](ade-file:README.md), not src/other.ts.\n```\nsrc/app.ts\n```\n[x](https://a.b)");
  expect(parseFileLink("ade-file:src%2Fapp.ts#L42")).toEqual({ path: "src/app.ts", line: 42 });
  expect(parseFileLink("https://a.b")).toBe(null);
  // Indented code stays as it is; in a list it is prose. Bold paths and /private aliases link.
  expect(linkFiles("Run:\n\n    cat src/app.ts", "/w", files)).toBe("Run:\n\n    cat src/app.ts");
  expect(linkFiles("- one\n\n    see src/app.ts", "/w", files)).toBe("- one\n\n    see [src/app.ts](ade-file:src%2Fapp.ts)");
  expect(linkFiles("**src/app.ts**", "/w", files)).toBe("**[src/app.ts](ade-file:src%2Fapp.ts)**");
  expect(linkFiles("/private/tmp/w/README.md", "/tmp/w", files)).toBe("[/private/tmp/w/README.md](ade-file:README.md)");
});

test("replies: a file named by its end alone, or from the top of its repository; addresses in code", async () => {
  const { linkFiles, linkFolderFiles, codeAddress, markCut } = await import("./src/lib/filelinks");
  const files = new Set(["src/features/Files.tsx", "src/a/index.ts", "src/b/index.ts", "bin/build", "Makefile"]);
  const link = (s: string) => linkFiles(s, "/w/packages/app", files);
  expect(link("See Files.tsx and `features/Files.tsx:12`")).toBe("See [Files.tsx](ade-file:src%2Ffeatures%2FFiles.tsx) and [`features/Files.tsx:12`](ade-file:src%2Ffeatures%2FFiles.tsx#L12)");
  expect(link("packages/app/src/a/index.ts")).toBe("[packages/app/src/a/index.ts](ade-file:src%2Fa%2Findex.ts)");
  // Two end so; a command; one above the folder; another project's.
  for (const s of ["index.ts", "`build`", "../Files.tsx", "/other/Files.tsx", "`eatures/Files.tsx`"]) expect(link(s)).toBe(s);
  expect(link("Open `localhost:5173`, `http://10.0.0.2:8788/a?b=1` or `my.local:80/x`")).toBe("Open [`localhost:5173`](http://localhost:5173), [`http://10.0.0.2:8788/a?b=1`](http://10.0.0.2:8788/a?b=1) or [`my.local:80/x`](http://my.local:80/x)");
  expect(linkFolderFiles("`localhost:3000`", [])).toBe("[`localhost:3000`](http://localhost:3000)");
  for (const s of ["app.py:3", "0.0.0.0:8788", "http://0.0.0.0:80", "curl http://x", "http://localhost:<port>", "http://", "https://a.b/...", "localhost", "12:30", "http://${HOST}/", "127.0.0.1:5432", "10.0.0.5:22", "10.0.0.0:8080/16", "localhost:99999", "https://api.x.com/:id"]) expect(codeAddress(s)).toBe(null);
  expect(link("``localhost:5173``")).toBe("``localhost:5173``");
  // A project's own names, others' code, and a list that left files out.
  const more = new Set(["docs/README.md", "vendor/lib/zip.ts", "src/one.ts"]);
  expect(linkFiles("README.md zip.ts one.ts", "/w", more)).toBe("README.md zip.ts [one.ts](ade-file:src%2Fone.ts)");
  const some = new Set(more);
  markCut(some);
  expect(linkFiles("one.ts src/one.ts", "/w", some)).toBe("one.ts [src/one.ts](ade-file:src%2Fone.ts)");
});

test("file paths in replies: Chinese text and quotes around them, line ranges, #L, parentheses", async () => {
  const { linkFiles, linkedFile, linkFolderFiles } = await import("./src/lib/filelinks");
  const files = new Set(["src/app.ts", "src/a(b.ts"]);
  const link = (s: string) => linkFiles(s, "/w", files);
  expect(link("修改了src/app.ts，见（src/app.ts:3）。")).toBe("修改了[src/app.ts](ade-file:src%2Fapp.ts)，见（[src/app.ts:3](ade-file:src%2Fapp.ts#L3)）。");
  expect(link('see "src/app.ts"')).toBe('see "[src/app.ts](ade-file:src%2Fapp.ts)"');
  expect(link("`src/app.ts:42-50` src/app.ts#L7-L9")).toBe("[`src/app.ts:42-50`](ade-file:src%2Fapp.ts#L42) [src/app.ts#L7-L9](ade-file:src%2Fapp.ts#L7)");
  expect(link("`src/a(b.ts`")).toBe("[`src/a(b.ts`](ade-file:src%2Fa%28b.ts)");
  // A link the reply wrote itself.
  expect(linkedFile("src/app.ts:42")).toEqual({ path: "src/app.ts", line: 42 });
  expect(linkedFile("app.ts:42:7")).toEqual({ path: "app.ts", line: 42 });
  expect(linkedFile("file:///w/a%20b.ts#L3")).toEqual({ path: "/w/a b.ts", line: 3 });
  expect(linkedFile("100%-done.md")).toEqual({ path: "100%-done.md" });
  for (const u of ["https://a.b", "mailto:a@b.c", "javascript:x", "#top", ""]) expect(linkedFile(u)).toBe(null);
  // Shepherd's replies: full paths in its agents' folders and elsewhere on the disk, not folders.
  expect(linkFolderFiles("Wrote /w/src/new.ts:4, not /w/src or /api/users.json", ["/w"])).toBe("Wrote [/w/src/new.ts:4](file:///w/src/new.ts#L4), not /w/src or /api/users.json");
  expect(linkFolderFiles("See ~/a.md and /tmp/b.log:2", [])).toBe("See [~/a.md](~/a.md) and [/tmp/b.log:2](file:///tmp/b.log#L2)");
  // A dotfile, a folder with a space; in the project though not on its list: from its folder.
  expect(link("~/.zshrc and `~/Library/Application Support/a/b.json`")).toBe("[~/.zshrc](ade-file:~%2F.zshrc) and [`~/Library/Application Support/a/b.json`](ade-file:~%2FLibrary%2FApplication%20Support%2Fa%2Fb.json)");
  expect(linkFiles("/tmp/w/dist/r.html", "/tmp/w", files)).toBe("[/tmp/w/dist/r.html](ade-file:dist%2Fr.html)");
  const { linkedPath } = await import("./src/features/Files");
  for (const [from, to, at] of [["~/notes.md", "../shared/x.md", ""], ["../w/a.md", "../../b.md", ""], ["/a.md", "../b.md", ""], ["/tmp/d/a.md", "../b.md", "/tmp/b.md"], ["docs/a.md", "../b.md", "b.md"]] as const) expect(linkedPath(from, to)).toBe(at);
  // Outside the project: in full or from "~"; not a web address's path, nor a command.
  expect(link("`/tmp/out (1).log` `~/n/plan.md:3` /etc/hosts.conf")).toBe("[`/tmp/out (1).log`](ade-file:%2Ftmp%2Fout%20%281%29.log) [`~/n/plan.md:3`](ade-file:~%2Fn%2Fplan.md#L3) [/etc/hosts.conf](ade-file:%2Fetc%2Fhosts.conf)");
  for (const s of ["GET /api/users.json", "https://a.b/tmp/x.log", "`/usr/bin/x.sh --y z.txt`", "/src/none.ts", "~/notes", "~/.config", "`/tmp/*.log`", "`/Users/<you>/a.txt`", "`/usr/bin/python3 a/b.py`", "`~/x.sh a/b.txt`", "/usr/lib/python3.11", "/Applications/Safari.app"]) expect(link(s)).toBe(s);
});

test("a prompt says what it asks about", async () => {
  const { promptKind, waitingTool } = await import("./src/lib/promptkind");
  expect(promptKind("Do you want to proceed?", { name: "Bash" })).toBe("command");
  expect(promptKind("Trust project folder?\n/w/app")).toBe("trust");
  expect(promptKind("Trust this repository?")).toBe("trust");
  expect(promptKind("Run echo trust this repository?", { name: "Bash" })).toBe("command");
  expect(promptKind("Do you want to make this edit to a.ts?", { name: "Edit" })).toBe("edit");
  expect(promptKind("Would you like to proceed?", { name: "ExitPlanMode" })).toBe("plan");
  expect(promptKind("Allow this?\n\n$ rm -rf build")).toBe("command");
  expect(promptKind("Trust this folder?")).toBe("trust");
  expect(promptKind("Allow this tool to continue?")).toBe("permission");
  expect(promptKind("Restore to the point before you sent this message:\n\nfix it", { name: "Bash" })).toBe("question");
  const items = [
    { id: "u", kind: "user", text: "go" },
    { id: "t1", kind: "tool", name: "Read", title: "Read", status: "done" },
    { id: "t2", kind: "tool", name: "Bash", title: "ls", status: "running" },
  ] as any;
  expect(waitingTool(items)?.id).toBe("t2");
  expect(waitingTool([...items, { id: "u2", kind: "user", text: "x" }])).toBe(undefined);
});

test("review comments: diff lines numbered from their hunks, and the text a comment adds", async () => {
  const { numberDiff, commentRange, commentText } = await import("./src/lib/diff");
  const rows = numberDiff("@@ -10,3 +10,4 @@ fn\n ctx\n-old\n+new1\n+new2\n ctx2\n");
  expect(rows.map((r) => [r.kind, r.oldNo ?? null, r.newNo ?? null])).toEqual([
    ["head", null, null],
    ["ctx", 10, 10],
    ["del", 11, null],
    ["add", null, 11],
    ["add", null, 12],
    ["ctx", 12, 13],
  ]);
  expect(commentText("src/a.ts", commentRange(rows.slice(2, 5))!, "  use a map\n here ")).toBe("src/a.ts:11-12 — use a map here");
  expect(commentText("src/a.ts", commentRange([rows[2]])!, "why?")).toBe("src/a.ts (removed line 11) — why?");
  expect(commentText("src/a.ts", commentRange([rows[1]])!, "")).toBe("src/a.ts:10");
  expect(commentRange([rows[0]])).toBe(null);
});

test("Markdown links: paths from the file's folder; a literal % stays as written", async () => {
  const { linkedPath } = await import("./src/features/Files");
  expect(linkedPath("docs/a.md", "b%20c.md#top")).toBe("docs/b c.md");
  expect(linkedPath("docs/a.md", "../notes/100%-done.md")).toBe("notes/100%-done.md");
  expect(linkedPath("docs/a.md", "../../x.md")).toBe("");
  expect(linkedPath("docs/a.md", "https://example.com")).toBe("");
});

test("routines: typed times become HH:MM; the line reads one time style", async () => {
  const { parseTime, routineLine, timeText } = await import("./src/features/BotHub");
  expect(parseTime("9:00 AM")).toBe("09:00");
  expect(parseTime("9am")).toBe("09:00");
  expect(parseTime("9.15 pm")).toBe("21:15");
  expect(parseTime("12 am")).toBe("00:00");
  expect(parseTime("21:30")).toBe("21:30");
  expect(parseTime("9")).toBe(null);
  expect(parseTime("25:00")).toBe(null);
  expect(parseTime("13 pm")).toBe(null);
  // A 12-hour Mac in Chinese, Japanese or Korean fills the field in this way.
  expect(parseTime("上午9:00")).toBe("09:00");
  expect(parseTime("下午9:30")).toBe("21:30");
  expect(parseTime("午後12:00")).toBe("12:00");
  expect(parseTime("오전 12:15")).toBe("00:15");
  expect(parseTime("下午13:00")).toBe(null);
  const now = new Date(2026, 11, 17, 10, 0).getTime();
  const r = { id: "r", title: "t", prompt: "p", enabled: true, createdAt: now, schedule: { kind: "weekdays", time: "09:00" }, next: new Date(2026, 11, 18, 9, 0).getTime() } as any;
  expect(routineLine(r, now)).toBe(`Weekdays at ${timeText("09:00")} · Next: Tomorrow ${timeText("09:00")}`);
  expect(routineLine({ ...r, enabled: false, next: undefined }, now)).toBe(`Weekdays at ${timeText("09:00")} · Off`);
});

test("↑ recall: history oldest first, repeats once; steps stop at the ends; several lines only from the edges", async () => {
  const { promptHistory, recallStep, recallKeyApplies } = await import("./src/lib/history");
  expect(promptHistory(["a", " ", "b", "b ", "a"])).toEqual(["a", "b", "a"]);
  expect(recallStep(3, null, "up")).toBe(0);
  expect(recallStep(3, 1, "up")).toBe(2);
  expect(recallStep(3, 2, "up")).toBe(undefined);
  expect(recallStep(0, null, "up")).toBe(undefined);
  expect(recallStep(3, 2, "down")).toBe(1);
  expect(recallStep(3, 0, "down")).toBe(null);
  expect(recallStep(3, null, "down")).toBe(undefined);
  expect(recallKeyApplies("one line", { start: 3, end: 3 }, "up")).toBe(true);
  expect(recallKeyApplies("a\nb", { start: 3, end: 3 }, "up")).toBe(false);
  expect(recallKeyApplies("a\nb", { start: 0, end: 0 }, "up")).toBe(true);
  expect(recallKeyApplies("a\nb", { start: 3, end: 3 }, "down")).toBe(true);
  expect(recallKeyApplies("a\nb", { start: 0, end: 3 }, "down")).toBe(false);
});

test("a paste of 32 KiB or 200 lines goes as a text file, named without spaces", async () => {
  const { isLargePaste, pasteFileName, pasteLabel, LARGE_PASTE } = await import("./src/lib/paste");
  expect(isLargePaste("x".repeat(LARGE_PASTE - 1))).toBe(false);
  expect(isLargePaste("x".repeat(LARGE_PASTE))).toBe(true);
  // 3 bytes each in UTF-8: 11,000 of them is over 32 KiB though the string is shorter.
  expect(isLargePaste("中".repeat(11000))).toBe(true);
  expect(isLargePaste("中".repeat(10000))).toBe(false);
  expect(isLargePaste("a\n".repeat(200))).toBe(true);
  expect(isLargePaste("a\n".repeat(199))).toBe(false);
  expect(pasteFileName("a\nb\nc")).toBe("pasted-text-3-lines.txt");
  expect(pasteFileName("a")).toBe("pasted-text-1-line.txt");
  expect(pasteFileName("a\nb\n")).toBe("pasted-text-2-lines.txt");
  expect(pasteLabel("a\n".repeat(1412))).toBe(`Pasted text · ${(1412).toLocaleString()} lines`);
});

test("a trust prompt is Trust Folder", async () => {
  const { promptKind } = await import("./src/lib/promptkind");
  expect(promptKind("Accessing workspace: /tmp/x Quick safety check: Is this a project you created or one you trust? Claude Code'll be able to read, edit, and execute files here.")).toBe("trust");
  expect(promptKind("Do you trust the files in this folder?")).toBe("trust");
  expect(promptKind("Allow this command?\n$ rm -rf build")).toBe("command");
});

test("usage: agents that used tokens, most first, with their sum; cost only where some agent has it", async () => {
  const { usageSummary, dollars } = await import("./src/features/Usage");
  const a = (id: string, provider: string, usage?: any) => ({ id, provider, title: id, usage }) as any;
  const s = usageSummary([
    a("small", "claude", { context: 1, input: 100, cached: 0, output: 50 }),
    a("big", "codex", { context: 1, input: 3000, cached: 6000, output: 400 }),
    a("none", "claude"),
    a("zero", "claude", { context: 0 }),
    a("sh", "shell", { context: 1, input: 9 }),
  ]);
  expect(s.rows.map((r) => r.agent.id)).toEqual(["big", "small"]);
  expect([s.input, s.cached, s.output, s.total]).toEqual([3100, 6000, 450, 9550]);
  expect(s.cost).toBe(undefined);
  expect(usageSummary([a("pi", "pi", { context: 1, input: 10, output: 1, cost: 0.004 }), a("pi2", "pi", { context: 1, input: 10, cost: 0.5 })]).cost).toBe(0.504);
  expect(dollars(0.004)).toBe("<$0.01");
  expect(dollars(1.5)).toBe("$1.50");
});

test("usage limits: when each CLI's wording says the limit resets", async () => {
  const { limitReset } = await import("./src/lib/limits");
  const now = new Date(2026, 11, 17, 14, 10); // Thursday 2:10 PM
  const at = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m).getTime();
  expect(limitReset("5-hour limit reached ∙ resets 3pm", now)).toBe(at(17, 15));
  expect(limitReset("You've hit your limit · resets 7:30pm (Europe/London)", now)).toBe(at(17, 19, 30));
  expect(limitReset("5-hour limit reached ∙ resets 1am", now)).toBe(at(18, 1));
  expect(limitReset("Weekly limit reached ∙ resets Mon 9am", now)).toBe(at(21, 9));
  expect(limitReset("Claude AI usage limit reached|1797500000", now)).toBe(1797500000 * 1000);
  expect(limitReset("You've hit your usage limit. Upgrade to Pro or try again at 3:45 PM.", now)).toBe(at(17, 15, 45));
  expect(limitReset("You've hit your usage limit. Try again in 2 hours 13 minutes.", now)).toBe(now.getTime() + (2 * 60 + 13) * 60_000);
  expect(limitReset("I'll add a rate limit to the API that resets every hour.", now)).toBe(null);
  expect(limitReset("You've hit your weekly limit · resets Dec 24 at 2pm", new Date(2026, 11, 17, 12))).toBe(new Date(2026, 11, 24, 14).getTime());
  expect(limitReset("You've hit your session limit · resets 3pm", now)).toBe(at(17, 15));
  expect(limitReset("You've hit your Opus limit · resets 3pm", now)).toBe(at(17, 15));
  expect(limitReset("You've hit your stride, and the limit resets at 3pm.", now)).toBe(null);
  expect(limitReset("The test passed.", now)).toBe(null);
  expect(limitReset("Our API's rate limit resets at 5pm each day.", now)).toBe(null);
  expect(limitReset("The rate limit reached its cap; it resets 3pm, so I'll wait.", now)).toBe(null);
  expect(limitReset("Context limit reached · /compact or /clear to continue", now)).toBe(null);
  expect(limitReset("Session limit reached ∙ resets 3pm", now)).toBe(at(17, 15));
  expect(limitReset("■ You've hit your usage limit. Try again at 3:45 PM.", now)).toBe(at(17, 15, 45));
  expect(limitReset("Error: You've hit your usage limit. Try again at 3:45 PM.", now)).toBe(at(17, 15, 45));
  expect(limitReset("You’ve hit your limit · resets 7pm", now)).toBe(at(17, 19));
  // Dates, for the longer waits.
  expect(limitReset("Opus weekly limit reached ∙ resets Dec 21, 6am", now)).toBe(at(21, 6));
  expect(limitReset("Weekly limit reached ∙ resets Dec 21 at 9am", now)).toBe(at(21, 9));
  expect(limitReset("You've hit your usage limit. Try again at Dec 19th, 2026 3:45 PM.", now)).toBe(at(19, 15, 45));
  expect(limitReset("Weekly limit reached ∙ resets Jan 2, 9am", now)).toBe(new Date(2027, 0, 2, 9, 0).getTime());
});

test("a pull request checked out as pr/N says a push won't reach it", async () => {
  const { prBranchNote } = await import("./src/features/Git");
  expect(prBranchNote("pr/7")).toBe(" · pushing won't update #7");
  expect(prBranchNote("feature/login")).toBe("");
  expect(prBranchNote(null)).toBe("");
});

test("shortcuts: one spelling, what a key press records, conflicts and defaults", async () => {
  const { normalizeKey, keystrokeOf, keyOf, setKey, conflictsOf, resetKeys } = await import("./src/lib/commands");
  expect(normalizeKey("shift+mod+A")).toBe(normalizeKey("mod+shift+a"));
  expect(normalizeKey("cmd+alt+n")).toBe("alt+mod+n");
  const mods = (o: Partial<{ control: boolean; alt: boolean; shift: boolean; platform: boolean }>) => ({ control: false, alt: false, shift: false, platform: false, ...o });
  expect(keystrokeOf({ key: "k", code: "KeyK", modifiers: mods({ platform: true }) })).toBe("mod+k");
  // ⌥N types "˜": the physical key names it.
  expect(keystrokeOf({ key: "˜", code: "KeyN", modifiers: mods({ alt: true, platform: true }) })).toBe("alt+mod+n");
  expect(keystrokeOf({ key: "ArrowUp", code: "ArrowUp", modifiers: mods({ control: true }) })).toBe("ctrl+up");
  expect(keystrokeOf({ key: "F5", code: "F5", modifiers: mods({}) })).toBe("f5");
  expect(keystrokeOf({ key: "?", code: "Slash", modifiers: mods({ shift: true, platform: true }) })).toBe("shift+mod+/");
  const { takenBy } = await import("./src/lib/commands");
  expect(takenBy("mod+q")).toBe("Quit");
  expect(takenBy("cmd+c")).toBe("Copy");
  expect(takenBy("mod+enter")).toBe("Send or Save");
  expect(takenBy("mod+y")).toBe(null);
  expect(keystrokeOf({ key: "k", code: "KeyK", modifiers: mods({ shift: true }) })).toBe(null);
  expect(keystrokeOf({ key: "Shift", code: "ShiftLeft", modifiers: mods({ shift: true }) })).toBe(null);
  setKey("newAgent", "mod+k");
  expect(keyOf("newAgent")).toBe("mod+k");
  expect(conflictsOf("newAgent").map((c) => c.id)).toEqual(["palette"]);
  expect(conflictsOf("palette").map((c) => c.id)).toEqual(["newAgent"]);
  setKey("palette", "");
  expect(keyOf("palette")).toBe("");
  expect(conflictsOf("newAgent")).toEqual([]);
  // Set back to its default: nothing kept for it.
  setKey("newAgent", "mod+n");
  resetKeys();
  expect(keyOf("palette")).toBe("mod+k");
});

test("Settings ▸ Shortcuts: a clash is shown on both rows, Restore Defaults clears it; a press starts recording", async () => {
  const app = await open("test/ShortcutsHarness.tsx", { platform: "macos", width: 640, height: 900 });
  expect(app.texts()).toContain("Command palette uses it too: only one of them runs.");
  expect(app.texts()).toContain("New agent uses it too: only one of them runs.");
  await app.press("Restore Defaults");
  expect(app.texts()).not.toContain("Command palette uses it too: only one of them runs.");
  expect(app.texts()).toContain("⌘N");
  expect(app.texts()).not.toContain("Restore Defaults");
  // A press records; another gives up (the keys themselves reach it only from a real keyboard).
  await app.press("New agent: ⌘N");
  expect(app.texts()).toContain("Type shortcut…");
  await app.press("New agent: type the new shortcut");
  expect(app.texts()).not.toContain("Type shortcut…");
});

test("archiving asks only when something would be lost; Push names the default branch it sends", async () => {
  const { archiveAsks } = await import("./src/features/actions");
  const { pushLabel } = await import("./src/features/Git");
  const agent = (over: object) => ({ id: "x", title: "T", provider: "claude", providerLabel: "Claude Code", state: "idle", ...over }) as any;
  expect(archiveAsks(agent({}))).toBe(false);
  expect(archiveAsks(agent({ state: "ended" }))).toBe(false);
  expect(archiveAsks(agent({ state: "working" }))).toBe(true);
  expect(archiveAsks(agent({ state: "blocked" }))).toBe(true);
  expect(archiveAsks(agent({ provider: "shell" }))).toBe(true);
  expect(archiveAsks(agent({ provider: "shell", state: "ended" }))).toBe(false);
  expect(pushLabel({ branch: "main", defaultBranch: "main", upstream: "origin/main" } as any)).toBe("Push to origin/main");
  expect(pushLabel({ branch: "ade/fix", defaultBranch: "main", upstream: "origin/ade/fix" } as any)).toBe("Push");
  expect(pushLabel(null)).toBe("Push");
});

test("a CLI's model menu: its default, its models by group (one list, however long), and Other…", async () => {
  const { providerModels } = await import("./src/store");
  const { modelItems, modelPickLabel } = await import("./src/features/ModelPicker");
  providerModels.set({
    codex: { default: "a", models: [{ id: "a", label: "Model A", group: "Acme" }, { id: "b", label: "Model B", group: "Other Co" }] },
    pi: { models: Array.from({ length: 16 }, (_, i) => ({ id: `p${i % 2}/m${i}`, label: `m${i}`, group: `p${i % 2}` })) },
  });
  const picked: (string | undefined)[] = [];
  const codex = modelItems("codex", "b", (v) => picked.push(v), () => {});
  expect(codex.map((x: any) => x.label ?? "—")).toEqual(["Default (Model A)", "—", "Acme", "Model A", "—", "Other Co", "Model B", "—", "Other…", "—", "Refresh Model List"]);
  expect(codex.find((x: any) => x.label === "Model B").checked).toBe(true);
  codex.find((x: any) => x.label === "Model A").onSelect();
  codex[0].onSelect();
  expect(picked).toEqual(["a", undefined]);
  // A name the list doesn't have shows, checked, under Default.
  expect(modelItems("codex", "zz", () => {})[1]).toMatchObject({ label: "zz", checked: true });
  // Long and in several groups: still one list, each group under its title, no submenus.
  const pi = modelItems("pi", "p1/m3", () => {});
  expect(pi.some((x: any) => x.submenu)).toBe(false);
  expect(pi.filter((x: any) => x.disabled && !x.onSelect).map((x: any) => x.label)).toEqual(["p0", "p1"]);
  expect(pi.find((x: any) => x.label === "m3").checked).toBe(true);
  expect(modelPickLabel("codex", undefined)).toBe("Model A");
  expect(modelPickLabel("codex", "b")).toBe("Model B");
  providerModels.set({});
});

test("Shepherd acts out the bot's state", async () => {
  const { moodOf } = await import("./src/ui/Icon");
  const { shepherd, shepherdSvg } = await import("./src/ui/shepherd");
  expect(moodOf(undefined)).toBe("sleep");
  expect(moodOf({ state: "ended" })).toBe("sleep");
  expect(moodOf({ state: "error" })).toBe("sad");
  expect(moodOf({ state: "blocked" })).toBe("alert");
  expect(moodOf({ state: "working" })).toBe("work");
  expect(moodOf({ state: "done", unread: true })).toBe("happy");
  expect(moodOf({ state: "idle" })).toBe("sit");
  // Only its head; its upright ear perks when it needs you, droops when sad, twitches at work.
  expect(shepherd("sit")).toHaveLength(1);
  const ear = (m: any, p = 0) => shepherd(m, p)[0]!.children![0]!.rotate ?? 0;
  expect(ear("alert")).toBeLessThan(ear("sit"));
  expect(ear("sad")).toBeGreaterThan(ear("sit"));
  expect(ear("work", 0)).not.toBe(ear("work", 1));
  expect(ear("sit", 0)).toBe(ear("sit", 1));
  // Asleep, "z z".
  expect(shepherd("sleep")).toHaveLength(2);
  expect(shepherdSvg("sleep")).toContain("M424 150");
  expect(shepherdSvg("sit")).not.toContain("M424 150");
});

test("the sidebar's gear at its bottom left opens Settings", async () => {
  const app = await open("./test/AppHarness.tsx", { width: 1100, height: 760 });
  await app.waitFor("label:Settings");
  expect(app.shows("label:Archived Sessions")).toBe(true);
  await app.press("label:Settings");
  await app.waitFor("text:Appearance");
  expect(app.texts()).toContain("Notifications");
});

test("each CLI's trust question is a Trust Folder card", async () => {
  const { promptKind } = await import("./src/lib/promptkind");
  for (const q of ["Trust project folder?", "Trust this repository?", "Trust this folder?"]) expect(promptKind(q)).toBe("trust");
});
