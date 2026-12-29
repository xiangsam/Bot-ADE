// Files the phone keeps as the Mac app has them: a rule changed in one is changed in both.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

test("how an agent stands is one rule, on the Mac and on the phone", () => {
  const read = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
  assert.equal(read("ios/src/lib/status.ts"), read("app/src/lib/status.ts"), "copy app/src/lib/status.ts to ios/src/lib/status.ts");
});
