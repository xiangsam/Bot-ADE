// The day's rows: a routine whose "nothing to report" comes after a word or two on the way gives back what it
// had said earlier that day.
import { test } from "node:test";
import assert from "node:assert/strict";
import { noteRoutine, type Days, type Seen } from "../src/today.ts";

const at = new Date(2026, 11, 28, 9).getTime();
const row = (n: number, text: string, quiet = false) => ({ id: "bot", at: at + n * 60_000, title: "Shepherd", routine: "Builds", text, work: true, ...(quiet ? { quiet: true } : {}) });
function world() {
  const days: Days = { rows: [], seen: {} };
  let seen: Seen | undefined;
  /** `more`: the same turn, having said more. */
  const say = (n: number, text: string, quiet = false, more = false) => {
    const r = row(n, text, quiet);
    seen = { at: r.at, text, ...noteRoutine(days, r, more ? seen : undefined) };
    return days.rows.map((x) => [x.quiet ? "quiet" : x.text, x.turns]);
  };
  return { days, say };
}

test("a late \"nothing to report\" keeps the routine's earlier news", () => {
  const { say } = world();
  assert.deepEqual(say(0, "The build failed."), [["The build failed.", 1]]);
  assert.deepEqual(say(60, "Checking the build."), [["Checking the build.", 2]]);
  assert.deepEqual(say(61, "", true, true), [["The build failed.", 1], ["quiet", 1]]);
  // The next quiet one is counted with it; its words on the way go too.
  say(120, "Checking the build.");
  assert.deepEqual(say(121, "", true, true).sort(), [["The build failed.", 1], ["quiet", 2]]);
});

test("alone that day, the words on the way leave nothing; more of the same news is one turn", () => {
  const { say } = world();
  say(0, "Looking.");
  assert.deepEqual(say(1, "", true, true), [["quiet", 1]]);
  assert.deepEqual(say(2, "It failed after all.", false, true), [["It failed after all.", 1]]);
  assert.deepEqual(say(3, "It failed: tests.", false, true), [["It failed: tests.", 1]]);
  say(60, "Fixed.");
  assert.deepEqual(say(61, "Fixed, and green.", false, true), [["Fixed, and green.", 2]]);
});
