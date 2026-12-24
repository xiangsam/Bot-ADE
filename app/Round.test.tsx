// What a reply and a worker show of their work: the current step, the files a reply edited, a quote
// that leads back to its message, step times in an opened group, the worker's model, and the answer
// a decision recommends offered in the field.
import { expect, open, test, type App } from "nsh/test";
import { recommendedAnswer } from "./src/lib/decisions";
import { fileEdits, folderIn } from "./src/lib/edits";
import { quotedIn } from "./src/lib/quotes";

const OPTS = { platform: "macos", width: 1180, height: 860 } as const;
async function round(app: App) {
  await app.waitFor("text:Port the parser");
  await app.press("Play round");
  await app.waitFor("text:Noted, number 11.");
}

test("a reply's files: each once with its counts; a Codex patch by file; failed edits left out", () => {
  const t = (o: object): any => ({ id: "t", kind: "tool", name: "Edit", title: "", status: "done", ...o });
  const files = fileEdits([
    t({ detail: "/r/a.ts", diff: "@@\n-x\n+y\n+z" }),
    t({ detail: "/r/a.ts", diff: "@@\n+w" }),
    t({ detail: "/r/b.ts", diff: "+q", status: "error" }),
    t({ name: "apply_patch", title: "Edit c.ts, d.ts", detail: "*** Begin Patch\n…", diff: "@@ src/c.ts\n@@ class Foo\n-1\n+2\n@@ Add src/d.ts\n+n\n@@ 40 more lines" }),
  ]);
  expect(files.map((f) => [f.path, f.added, f.removed, !!f.cut])).toEqual([["/r/a.ts", 3, 1, false], ["src/c.ts", 1, 1, false], ["src/d.ts", 1, 0, true]]);
  expect(files[1]!.diff).toBe("@@ class Foo\n-1\n+2");
  expect([folderIn("/r/a.ts", "/r"), folderIn("/r/s/a.ts", "/r"), folderIn("/x/a.ts", "/r")]).toEqual(["", "s", "/x"]);
});

test("a reply's files: named two ways once; a patch cut short names the rest; repeated lines aren't counted", () => {
  const t = (o: object): any => ({ id: "t", kind: "tool", name: "Edit", title: "", status: "done", ...o });
  const files = fileEdits([
    t({ detail: "src/a.ts", diff: "-one\n-two\n-three\n+one\n+2\n+three" }),
    t({ detail: "/r/src/a.ts", diff: "+x" }),
    t({ name: "apply_patch", title: "Edit b.ts, c.ts", detail: "", diff: "@@ b.ts\n+1\n@@ 90 more lines" }),
    // Another file of that name isn't it.
    t({ detail: "a.ts", diff: "+x" }),
  ], "/r");
  expect(files.map((f) => [f.path, f.added, f.removed, !!f.cut])).toEqual([["/r/src/a.ts", 2, 1, false], ["/r/b.ts", 1, 0, true], ["c.ts", 0, 0, true], ["/r/a.ts", 1, 0, false]]);
});

test("the answer offered is the one the message recommends, and only one", () => {
  expect(recommendedAnswer("Needs your call:\n- **Option A** (recommended): merge.\n- **Option B**: wait.")).toBe("Option A");
  expect(recommendedAnswer("需要你拍板。方案 A：今天合并。方案 B：等修复，我推荐方案 B。")).toBe("方案 B");
  expect(recommendedAnswer("Option A: ship today. Option B: wait.")).toBe(undefined);
  expect(recommendedAnswer("Option A: ship. Not recommended. Option B: wait.")).toBe(undefined);
  expect(recommendedAnswer("I recommend Option A over Option B.")).toBe(undefined);
  for (const t of ["Option A: ship. I wouldn't recommend Option B.", "方案 A：发布。方案 B：等。不太推荐方案 A。", "方案 A：发布。方案 B：等。我不会推荐方案 A。", "Option A: x. Option B: y. Never recommend Option A.", "方案 A：建议先备份数据再删除\n方案 B：不删", "Option A / Option B?\nLeast recommended: Option B.", "Option A / Option B?\nI'd avoid Option B although the docs recommend it."]) expect(recommendedAnswer(t)).toBe(undefined);
  expect(recommendedAnswer("Done. I recommend a nap.")).toBe(undefined);
});

test("a quote finds the nearest earlier message that says it", () => {
  const items = [{ id: "1", kind: "assistant", text: "The **fix** is in." }, { id: "2", kind: "assistant", text: "The fix is in." }, { id: "3", kind: "user", text: "> The fix is in.\n\nok" }];
  expect(quotedIn(items, "The fix is in.", 2)).toBe("2");
  expect(quotedIn(items, "The fix…", 1)).toBe("1");
  expect(quotedIn(items, "Nothing", 2)).toBe(undefined);
});

for (const colorScheme of ["light", "dark"] as const)
  test(`the main chat: current steps, the worker's model, the offered answer, a quote's way back (${colorScheme})`, async () => {
    const app = await open("test/RemoteAgentHarness.tsx", { ...OPTS, colorScheme });
    await round(app);
    // #app's own step is its thread's, not this conversation's.
    expect(app.texts()).not.toContain("#app · Read the parser's tests");
    await app.press("label:In reply to: A worker has the login form; it works in ade/login.");
    await app.waitFor("text:Fix login · Run the login tests");
    expect(app.texts()).toContain("Opus 5.6 · High");
    // The recommended answer: Tab puts it in the field, and nothing is sent.
    await app.type("Message", "x");
    await app.keyboard.press("backspace");
    await app.waitUntil(() => app.texts().includes("draft bot: "));
    await app.keyboard.press("tab");
    await app.waitUntil(() => app.texts().includes("draft bot: Option A"));
    expect(app.texts()).toContain("sends: []");
  });

for (const colorScheme of ["light", "dark"] as const)
  test(`a reply's files and its steps' times (${colorScheme})`, async () => {
    const app = await open("test/RemoteAgentHarness.tsx", { ...OPTS, colorScheme });
    await round(app);
    await app.press("Play select login");
    await app.waitFor("text:Edited 2 files");
    expect(app.texts()).not.toContain("1m 14s");
    await app.press("label:Edited 2 files, 3 lines added, 1 removed");
    expect(app.texts()).toContain("src/lib/auth");
    await app.press("label:login.tsx, 2 lines added, 1 removed");
    await app.press("label:Ran 1 command, edited 2 files, read 1 file · 1m 24s");
    expect(app.texts()).toContain("1m 14s");
  });
