import { expect, open, test } from "nsh/test";

test("shows the empty state before any agent is selected", async () => {
  const app = await open("./App.tsx");
  expect(app.texts()).toContain("Your agents, one window");
  expect(app.texts()).toContain("New Agent");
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
