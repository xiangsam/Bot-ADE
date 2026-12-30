// What Shepherd says when you come to it, and what it wears on a holiday. Worked out here from the date
// alone: no model is asked and nothing is sent. Nothing is imported but types, so the phone app keeps the
// same file (core/test/phone-copies.test.ts).
import type { Sprinkle, Wear } from "../ui/shepherd";

export type Occasion = "newYearEve" | "newYear" | "springEve" | "spring" | "lantern" | "dragonBoat" | "midAutumn" | "halloween" | "christmasEve" | "christmas";

/** Spring Festival, Dragon Boat and Mid-Autumn, month-day in China. A table, not the system's Chinese
 * calendar: that one is a day off in 2027 and 2030, whose new moons are minutes from midnight in Beijing.
 * Past its last year these three are simply not greeted. */
export const LUNAR: Record<number, readonly [spring: string, dragonBoat: string, midAutumn: string]> = {
  2026: ["02-17", "06-19", "09-25"],
  2027: ["02-06", "06-09", "09-15"],
  2028: ["01-26", "05-28", "10-03"],
  2029: ["02-13", "06-16", "09-22"],
  2030: ["02-03", "06-05", "09-12"],
  2031: ["01-23", "06-24", "10-01"],
  2032: ["02-11", "06-12", "09-19"],
  2033: ["01-31", "06-01", "09-08"],
  2034: ["02-19", "06-20", "09-27"],
  2035: ["02-08", "06-10", "09-16"],
  2036: ["01-28", "05-30", "10-04"],
};

/** Days from a month-day of `d`'s year to `d`, both as the user's calendar has them. */
const daysSince = (d: Date, md: string) => {
  const [m, day] = md.split("-").map(Number);
  return Math.round((Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) - Date.UTC(d.getFullYear(), m! - 1, day!)) / 86_400_000);
};

/** The holiday today is, if any. */
export function occasionOn(d: Date): Occasion | undefined {
  const lunar = LUNAR[d.getFullYear()];
  if (lunar) {
    const n = daysSince(d, lunar[0]);
    if (n === -1) return "springEve";
    if (n >= 0 && n <= 2) return "spring";
    if (n === 14) return "lantern";
    if (daysSince(d, lunar[1]) === 0) return "dragonBoat";
    if (daysSince(d, lunar[2]) === 0) return "midAutumn";
  }
  const fixed: Record<string, Occasion> = { "1-1": "newYear", "10-31": "halloween", "12-24": "christmasEve", "12-25": "christmas", "12-31": "newYearEve" };
  return fixed[`${d.getMonth() + 1}-${d.getDate()}`];
}

const FOR: Record<Occasion, { words: string; wear: Wear; falls?: Sprinkle }> = {
  newYearEve: { words: "Happy New Year's Eve", wear: "party" },
  newYear: { words: "Happy New Year", wear: "party", falls: "confetti" },
  springEve: { words: "Happy Lunar New Year's Eve", wear: "spring" },
  spring: { words: "Happy Lunar New Year", wear: "spring", falls: "gold" },
  lantern: { words: "Happy Lantern Festival", wear: "spring" },
  dragonBoat: { words: "Happy Dragon Boat Festival", wear: "leaf" },
  midAutumn: { words: "Happy Mid-Autumn Festival", wear: "moon" },
  halloween: { words: "Happy Halloween", wear: "witch" },
  christmasEve: { words: "Merry Christmas Eve", wear: "santa", falls: "snow" },
  christmas: { words: "Merry Christmas", wear: "santa", falls: "snow" },
};
export const wearOn = (d: Date): Wear | undefined => {
  const o = occasionOn(d);
  return o && FOR[o].wear;
};

/** The part of the day: a greeting is said once in each. */
export type DayPart = "morning" | "afternoon" | "evening" | "night";
export function partOf(d: Date): DayPart {
  const h = d.getHours();
  return h < 5 || h >= 23 ? "night" : h < 12 ? "morning" : h < 18 ? "afternoon" : "evening";
}
const HELLO: Record<DayPart, string> = { morning: "Good morning", afternoon: "Good afternoon", evening: "Good evening", night: "Up late?" };

/** The day a greeting counts for: the small hours are still the night before. */
const dayOf = (d: Date) => {
  const x = partOf(d) === "night" && d.getHours() < 5 ? new Date(d.getFullYear(), d.getMonth(), d.getDate() - 1) : d;
  return `${x.getFullYear()}-${x.getMonth() + 1}-${x.getDate()}`;
};

export interface Greeting { words: string; falls?: Sprinkle; /** Kept once said: `last` of the next look. */ mark: string }
/** What to say now (`words` is a key for the translation), or nothing when it was said in this part of the
 * day. The holiday is said first on its day, and once. `last`: the mark kept of the one before. */
export function greetingAt(d: Date, last?: string): Greeting | undefined {
  const o = occasionOn(d);
  const holiday = o ? ` ${o}` : "";
  const mark = `${dayOf(d)} ${partOf(d)}${holiday}`;
  if (last === mark) return undefined;
  const said = !!last && !!o && last.endsWith(holiday);
  if (o && !said) return { words: FOR[o].words, falls: FOR[o].falls, mark };
  return { words: HELLO[partOf(d)], mark };
}
/** The words for a line that is always there: none late at night, when it only says how things are. */
export const standingWords = (d: Date): string | undefined => {
  const o = occasionOn(d);
  return o ? FOR[o].words : partOf(d) === "night" ? undefined : HELLO[partOf(d)];
};
