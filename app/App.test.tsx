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
