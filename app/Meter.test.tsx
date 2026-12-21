import { expect, open, test } from "nsh/test";
import { limitLabel, usageRows } from "./src/ui/Meter";
import { windowReset } from "./src/lib/limits";
import { wakeText } from "./src/lib/snooze";

test("the meter's rows: what was sent and got back, the last reply's cache, cost and tool calls when known", () => {
  expect(usageRows({ context: 192_000, window: 400_000, input: 1_100_000, cached: 700_000, output: 8_500, lastCache: 0.48, cost: 5.82, tools: 30 })).toEqual([
    { label: "Tokens", value: "1.8M ↑ · 8.5k ↓" },
    { label: "Cache (last reply)", value: "48%" },
    { label: "Cost", value: "$5.82" },
    { label: "Tool calls", value: "30" },
  ]);
  expect(usageRows({ context: 10 })).toEqual([]);
});

test("Codex's plan limits: each window's share used and when it resets; a passed or unknown reset says nothing", () => {
  const now = new Date(2026, 11, 21, 12, 0).getTime();
  const at = new Date(2026, 11, 21, 15, 10).getTime();
  expect(usageRows({ context: 10, limits: [{ usedPercent: 42.4, windowMinutes: 300, resetsAt: at }, { usedPercent: 7.5, windowMinutes: 10_080 }, { usedPercent: 90, windowMinutes: 60, resetsAt: now - 1 }] }, now)).toEqual([
    { label: "5-hour limit", value: `42% · resets ${wakeText(at, now)}` },
    { label: "Weekly limit", value: "8%" },
    { label: "1-hour limit", value: "90%" },
  ]);
  expect([limitLabel(undefined), limitLabel(1_440), limitLabel(2_880), limitLabel(45)]).toEqual(["Usage limit", "Daily limit", "2-day limit", "45-minute limit"]);
  // The limit that ran out resets when its window does; none used up: the fullest's.
  expect(windowReset([{ usedPercent: 100, resetsAt: 5 }, { usedPercent: 60, resetsAt: 9 }])).toBe(5);
  expect(windowReset([{ usedPercent: 30, resetsAt: 5 }, { usedPercent: 60, resetsAt: 9 }])).toBe(9);
  expect(windowReset([{ usedPercent: 30 }])).toBe(null);
  expect(windowReset(undefined)).toBe(null);
});

test("resting on the meter opens the card with the window and the numbers", async () => {
  const app = await open("test/MeterCardHarness.tsx", { platform: "macos", width: 520, height: 340 });
  expect(app.texts()).toContain("48%");
  await app.hover("text:48%");
  await app.waitFor("text:48% used");
  expect(app.texts()).toContain("192k / 400k tokens");
  expect(app.texts()).toContain("1.8M ↑ · 8.5k ↓");
  expect(app.texts()).toContain("$5.82");
  // Codex's plan limits, under the numbers.
  expect(app.texts()).toContain("5-hour limit");
  expect(app.texts()).toContain("42%");
  expect(app.texts()).toContain("Weekly limit");
  expect(app.texts().some((t) => /^12% · resets /.test(t))).toBe(true);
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
