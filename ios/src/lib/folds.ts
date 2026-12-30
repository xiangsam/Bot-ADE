// Steps folded into a line, by the Mac app's rule (foldsOf in its ChatView.tsx): once a stretch of two
// or more tool and thinking rows is over (text, a message or the turn's end came after it), it is one
// line, "Ran 4 commands, edited 2 files · 1m 12s". The stretch the agent is in now is the same line
// over its last steps.
import { looksOf } from "./looks.ts";
import { passedBy } from "./passed.ts";
import type { ChatItem } from "./types.ts";

export type Fold = { /** Its first step's id: what the line opens and closes by. */ id: string; summary: string; /** The first two parts of it, for a narrow row. */ short: string; /** "1m 12s", when the steps are dated. */ span: string; failed: number; live: boolean };
/** How many steps show under the line while the agent is still at them: fewer than the Mac's four. */
export const LIVE_ROWS = 2;

// (A workflow stays in sight, as on the Mac.)
const isStep = (it: ChatItem) => (it.kind === "tool" && !it.workflow && !passedBy(it).length && !looksOf(it).length) || it.kind === "thinking";

/** What a stretch did, in a few words. */
export function foldSummary(steps: readonly ChatItem[]): string {
  let commands = 0, edits = 0, reads = 0, searches = 0, thoughts = 0, other = 0;
  const files = new Set<string>();
  for (const it of steps) {
    if (it.kind === "thinking") thoughts++;
    else if (it.kind !== "tool") other++;
    else if (it.diff || (!it.todos && !/todo/i.test(it.name) && /edit|write|patch|notebook/i.test(it.name))) {
      edits++;
      files.add(it.detail || it.title);
    } else if (/bash|shell|exec|command/i.test(it.name)) commands++;
    else if (/^read|view/i.test(it.name)) reads++;
    else if (/grep|glob|search|find/i.test(it.name)) searches++;
    else other++;
  }
  const n = (k: number, one: string) => `${k} ${k === 1 ? one : `${one}s`}`;
  const parts: string[] = [];
  const say = (first: string, next = first.charAt(0).toLowerCase() + first.slice(1)) => parts.push(parts.length ? next : first);
  if (commands) say(`Ran ${n(commands, "command")}`);
  if (edits) say(`Edited ${n(files.size || edits, "file")}`);
  if (reads) say(`Read ${n(reads, "file")}`);
  if (searches) say(`Searched ${searches === 1 ? "once" : `${searches} times`}`);
  if (other) say(n(other, "step"), n(other, "other step"));
  if (thoughts) say(thoughts === 1 ? "Thought" : `Thought ${thoughts} times`);
  return parts.join(", ");
}

/** "2m 14s" from the first step to the end of the last, when the transcript dates them. */
function spanText(steps: readonly ChatItem[]): string {
  const at = steps.map((s) => (s.ts ? Date.parse(s.ts) : NaN)).filter((x) => !Number.isNaN(x));
  if (at.length < 2) return "";
  const ends = steps.map((s) => (s.ts && s.kind === "tool" && s.ms ? Date.parse(s.ts) + s.ms : NaN)).filter((x) => !Number.isNaN(x));
  const sec = Math.round((Math.max(...at, ...ends) - Math.min(...at)) / 1000);
  return sec < 1 ? "" : sec < 60 ? `${sec}s` : `${Math.floor(sec / 60)}m ${sec % 60}s`;
}

/** The rows a chat shows, and for each row of a folded stretch the line it belongs to. The first
 * step's row carries the line: `bare` when the step itself isn't under it. */
export type Folded = { rows: ChatItem[]; of: Map<string, { fold: Fold; head: boolean; bare: boolean }> };

/** `live`: the agent is in a turn. `opened`: the lines pressed open, by their id. */
export function foldChat(items: readonly ChatItem[], live: boolean, opened: (id: string) => boolean): Folded {
  const rows: ChatItem[] = [];
  const of: Folded["of"] = new Map();
  for (let i = 0; i < items.length; ) {
    let j = i;
    while (j < items.length && isStep(items[j])) j++;
    const steps = items.slice(i, j);
    if (steps.length < 2) {
      // Text, a message, or a step by itself.
      rows.push(items[i]);
      i++;
      continue;
    }
    // Still growing, or a step of it still runs (one left in the background, say).
    const going = live && (j === items.length || steps.some((s) => s.kind === "tool" && s.status === "running"));
    const summary = foldSummary(steps);
    const fold: Fold = { id: steps[0].id, summary, short: summary.split(", ").slice(0, 2).join(", "), span: spanText(steps), failed: steps.filter((s) => s.kind === "tool" && s.status === "error").length, live: going };
    const open = opened(fold.id);
    steps.forEach((s, k) => {
      const shown = open || (going && k >= steps.length - LIVE_ROWS);
      if (!shown && k) return;
      rows.push(s);
      of.set(s.id, { fold, head: k === 0, bare: !shown });
    });
    i = j;
  }
  return { rows, of };
}
