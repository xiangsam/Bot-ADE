// A reply to one of Shepherd's messages: how its quote is made, sent, read back and shown.
import { expect, open, test } from "nsh/test";
import { quoteOf, splitQuote, withQuote } from "./src/lib/quotes";
import { findMatches } from "./src/features/ChatView";

test("a quote is the message's text without Markdown, on one line, marked where it is cut", () => {
  expect(quoteOf("## Result\n\nThe **fix** is in `login.tsx`.\n\n- see [the PR](https://x.y/1)")).toBe("Result The fix is in login.tsx. see the PR");
  const long = quoteOf("word ".repeat(100));
  expect(long.length <= 161 && long.endsWith("word…")).toBe(true);
  expect(quoteOf("预检抓出了**三个阻断**。".repeat(30)).endsWith("…")).toBe(true);
  expect(quoteOf("😀".repeat(200))).toBe(`${"😀".repeat(160)}…`);
  expect(quoteOf("")).toBe("");
});

test("a sent reply splits into its quote and its text; quotes sent before are tidied", () => {
  expect(splitQuote(withQuote("The fix is in.", "Ship it\n\nnow"))).toEqual({ quote: "The fix is in.", text: "Ship it\n\nnow" });
  expect(splitQuote("no quote")).toEqual({ text: "no quote" });
  expect(splitQuote("> \n\nx")).toEqual({ text: "> \n\nx" });
  // 80 raw characters, cut inside bold.
  const raw = "Before the run, `box:856f7505` found **3 blockers** (otherwise **it would not save m".slice(0, 80);
  expect(splitQuote(`> ${raw}\n\nok`)).toEqual({ quote: `${raw.replace(/\*\*/g, "").trimEnd()}…`, text: "ok" });
  // The user's own long quoting, or a paste: as typed, and at once.
  const log = `> ${"x ".repeat(100_000)}`;
  const t0 = Date.now();
  expect(splitQuote(log)).toEqual({ text: log });
  expect(splitQuote(`${log}\n\nwhat is this`).quote).toBe(undefined);
  expect(Date.now() - t0 < 200).toBe(true);
  // With images only, the quote may be all there is.
  expect(splitQuote("> The fix is in.", true)).toEqual({ quote: "The fix is in.", text: "" });
  expect(splitQuote("> The fix is in.")).toEqual({ text: "> The fix is in." });
  // Whole and short: a path's ** stays.
  expect(splitQuote("> src/**/a/**/b\n\nok").quote).toBe("src/**/a/**/b");
  expect(splitQuote("> Matches src/**/*.ts\n\nok").quote).toBe("Matches src/**/*.ts");
});

test("find in a reply: its quote and its text, each where the bubble shows it", () => {
  const items: any[] = [{ id: "u", kind: "user", text: "> The fix is in.\n\nMerge the fix" }];
  expect(findMatches(items, "fix")).toEqual([
    { index: 0, start: 4, end: 7 },
    { index: 0, start: 25, end: 28 },
  ]);
});

for (const scheme of ["light", "dark"] as const)
  test(`the quote block: in a thread's chat, queued, and over the composer (${scheme})`, async () => {
    const app = await open("test/QuoteHarness.tsx", { platform: "macos", width: 760, height: 560, colorScheme: scheme });
    await app.waitFor("text:没问题，补齐一并清理hold");
    expect(app.texts().some((t) => t.startsWith("> ") || t.includes("**"))).toBe(false);
    expect(app.shows("label:In reply to: Drafted the release notes.")).toBe(true);
    expect(app.shows("label:Queued: And the logs")).toBe(true);
    // Sent or queued with an image and no words: still a quote block.
    expect(app.shows("label:In reply to: See the screen.")).toBe(true);
    expect(app.shows("label:In reply to: Only a picture.")).toBe(true);
  });
