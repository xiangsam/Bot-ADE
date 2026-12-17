// A CLI's "usage limit reached" message, and when the limit resets, so ADE can offer to continue
// then. The wordings, as the CLIs print them:
//   Claude Code: "5-hour limit reached ∙ resets 3pm", "You've hit your limit · resets 7pm (Europe/London)",
//                "Weekly limit reached ∙ resets Mon 9am", and the older "Claude AI usage limit reached|1754420400".
//   Codex:       "You've hit your usage limit. … try again at 3:45 PM." or "… try again in 2 hours 13 minutes."
// A time names the Mac's own clock; a time zone in parentheses is read as a hint and ignored.

const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];

/** The next moment, after `now`, at `h:m` (on `weekday`, when given). */
function nextAt(now: Date, h: number, m: number, weekday?: number): number {
  const d = new Date(now);
  d.setHours(h, m, 0, 0);
  if (weekday !== undefined) {
    let add = (weekday - d.getDay() + 7) % 7;
    if (add === 0 && d.getTime() <= now.getTime()) add = 7;
    d.setDate(d.getDate() + add);
  } else if (d.getTime() <= now.getTime()) d.setDate(d.getDate() + 1);
  return d.getTime();
}

/** "3pm", "3:30 pm", "15:00", "Mon 9am" → its next moment; null when it isn't a time. */
function parseClock(s: string, now: Date): number | null {
  const m = /^(?:(sun|mon|tue|wed|thu|fri|sat)[a-z]*,?\s+)?(\d{1,2})(?::(\d{2}))?\s*([ap]\.?m\.?)?$/i.exec(s.trim());
  if (!m) return null;
  let h = Number(m[2]);
  const min = Number(m[3] ?? 0);
  const ap = m[4]?.toLowerCase()[0];
  if (min > 59 || (ap ? h < 1 || h > 12 : h > 23) || (!ap && m[3] === undefined)) return null;
  if (ap === "p" && h < 12) h += 12;
  if (ap === "a" && h === 12) h = 0;
  return nextAt(now, h, min, m[1] ? DAYS.indexOf(m[1].slice(0, 3).toLowerCase()) : undefined);
}

/** When the limit a message reports resets (ms), or null when it reports none. */
export function limitReset(text: string, now = new Date()): number | null {
  // Only the CLI's own notice: a reply that talks about some limit resetting is not one.
  if (!/limit reached|hit your (usage )?limit/i.test(text)) return null;
  const epoch = /usage limit reached\|(\d{10})/i.exec(text);
  if (epoch) return Number(epoch[1]) * 1000;
  const resets = /limit\b[^\n]*?\bresets?\s+(?:at\s+)?([A-Za-z]{3,9},?\s+)?(\d{1,2}(?::\d{2})?\s*(?:[ap]\.?m\.?)?)/i.exec(text);
  if (resets) return parseClock(`${resets[1] ?? ""}${resets[2]}`, now);
  const at = /try again at\s+(\d{1,2}(?::\d{2})?\s*(?:[ap]\.?m\.?)?)/i.exec(text);
  if (at) return parseClock(at[1], now);
  const inn = /try again in\s+((?:\d+\s*(?:days?|hours?|hrs?|minutes?|mins?)[,\s]*(?:and\s+)?)+)/i.exec(text);
  if (inn) {
    let ms = 0;
    for (const p of inn[1].matchAll(/(\d+)\s*(day|hour|hr|min)/gi)) ms += Number(p[1]) * { day: 86_400_000, hour: 3_600_000, hr: 3_600_000, min: 60_000 }[p[2].toLowerCase() as "day"];
    return ms ? now.getTime() + ms : null;
  }
  return null;
}
