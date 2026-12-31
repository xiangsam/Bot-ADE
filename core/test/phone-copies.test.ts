// Files the phone keeps as the Mac app has them: a rule changed in one is changed in both.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

for (const [what, file] of [
  ["how an agent stands", "lib/status.ts"],
  ["a dream as one line", "lib/dreams.ts"],
  ["Shepherd's drawing", "ui/shepherd.ts"],
  ["what Shepherd says and wears", "lib/greet.ts"],
  ["what threads hand each other", "lib/passed.ts"],
  ["what a thread had looked into", "lib/looks.ts"],
  ["a question and its options", "lib/choice.ts"],
  ["what was answered", "lib/answers.ts"],
  ["a worker's news", "lib/news.ts"],
  ["what asks the user to decide", "lib/decisions.ts"],
  ["a reply's quote", "lib/quotes.ts"],
] as const)
  test(`${what} is one rule, on the Mac and on the phone`, () => {
    const read = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
    assert.equal(read(`ios/src/${file}`), read(`app/src/${file}`), `copy app/src/${file} to ios/src/${file}`);
  });

test("a question and its options are read alike by the core", () => {
  const read = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
  assert.equal(read("core/src/choice.ts"), read("app/src/lib/choice.ts"), "copy app/src/lib/choice.ts to core/src/choice.ts");
});
