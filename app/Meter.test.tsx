import { expect, open, test } from "nsh/test";
import { usageRows } from "./src/ui/Meter";

test("the meter's rows: what was sent and got back, the last reply's cache, cost and tool calls when known", () => {
  expect(usageRows({ context: 192_000, window: 400_000, input: 1_100_000, cached: 700_000, output: 8_500, lastCache: 0.48, cost: 5.82, tools: 30 })).toEqual([
    { label: "Tokens", value: "1.8M ↑ · 8.5k ↓" },
    { label: "Cache (last reply)", value: "48%" },
    { label: "Cost", value: "$5.82" },
    { label: "Tool calls", value: "30" },
  ]);
  expect(usageRows({ context: 10 })).toEqual([]);
});

test("resting on the meter opens the card with the window and the numbers", async () => {
  const app = await open("test/MeterCardHarness.tsx", { platform: "macos", width: 520, height: 340 });
  expect(app.texts()).toContain("48%");
  await app.hover("text:48%");
  await app.waitFor("text:48% used");
  expect(app.texts()).toContain("192k / 400k tokens");
  expect(app.texts()).toContain("1.8M ↑ · 8.5k ↓");
  expect(app.texts()).toContain("$5.82");
  await app.hover("text:61.2k");
  await app.waitFor("text:61.2k tokens");
  expect(app.texts()).toContain("Window size not reported");
  // Claude Code compacts at 400k of its 512k: full is 400k, and the window shows beside it.
  await app.hover("text:39%");
  await app.waitFor("text:39% used");
  expect(app.texts()).toContain("Context before it compacts");
  expect(app.texts()).toContain("156k / 400k tokens");
  expect(app.texts()).toContain("Model window");
  expect(app.texts()).toContain("524k tokens");
});
