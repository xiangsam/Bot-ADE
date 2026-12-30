// What Shepherd says and wears by the date (app/src/lib/greet.ts, the phone's copy too).
import assert from "node:assert/strict";
import { test } from "node:test";
import { greetingAt, LUNAR, occasionOn, partOf, standingWords, wearOn } from "../../app/src/lib/greet.ts";
import { bitsOf, shepherd, shepherdSvg } from "../../app/src/ui/shepherd.ts";

const at = (s: string) => new Date(s);

test("holidays: fixed ones, and the lunar ones from the table", () => {
  const days = { "2026-12-24": "christmasEve", "2026-12-25": "christmas", "2026-12-26": undefined, "2026-12-31": "newYearEve", "2027-01-01": "newYear", "2027-01-02": undefined, "2027-02-05": "springEve", "2027-02-06": "spring", "2027-02-08": "spring", "2027-02-09": undefined, "2027-02-20": "lantern", "2027-06-09": "dragonBoat", "2027-09-15": "midAutumn", "2027-10-31": "halloween", "2027-03-14": undefined };
  for (const [d, o] of Object.entries(days)) for (const h of ["00:10", "12:00", "23:50"]) assert.equal(occasionOn(at(`${d}T${h}:00`)), o, `${d} ${h}`);
  // Past the table: the lunar ones are left out, the others stay.
  assert.equal(occasionOn(at("2040-02-12T12:00:00")), undefined);
  assert.equal(wearOn(at("2040-12-25T12:00:00")), "santa");
});

test("the lunar table is the Chinese calendar's, but for the two years the system's has wrong", () => {
  const f = new Intl.DateTimeFormat("en-u-ca-chinese", { month: "numeric", day: "numeric", timeZone: "Asia/Shanghai" });
  const off: string[] = [];
  for (const [y, days] of Object.entries(LUNAR)) ["1/1", "5/5", "8/15"].forEach((want, i) => f.format(new Date(`${y}-${days[i]}T04:00:00Z`)) === want || off.push(`${y} ${want}`));
  // New moons at 23:56 on 6 Feb 2027 and 00:07 on 3 Feb 2030 in Beijing: a rough calendar is a day off. (A
  // better one here some day agrees with the table.)
  for (const x of off) assert.ok(["2027 1/1", "2030 1/1"].includes(x), x);
});

test("hello: once in each part of the day; a holiday's once on its day, first", () => {
  const say = (s: string, last?: string) => greetingAt(at(s), last);
  assert.deepEqual(["04:59", "05:00", "11:59", "12:00", "17:59", "18:00", "22:59", "23:00"].map((t) => partOf(at(`2026-11-10T${t}:00`))), ["night", "morning", "morning", "afternoon", "afternoon", "evening", "evening", "night"]);
  const a = say("2026-11-10T09:00:00")!;
  assert.equal(a.words, "Good morning");
  assert.equal(say("2026-11-10T11:00:00", a.mark), undefined);
  const b = say("2026-11-10T14:00:00", a.mark)!;
  assert.equal(b.words, "Good afternoon");
  // The small hours are still that night.
  const n = say("2026-11-10T23:30:00", b.mark)!;
  assert.equal(n.words, "Up late?");
  assert.equal(say("2026-11-11T01:00:00", n.mark), undefined);
  // The next morning is another.
  assert.equal(say("2026-11-11T09:00:00", a.mark)!.words, "Good morning");
  const c = say("2027-01-01T09:00:00", n.mark)!;
  assert.deepEqual([c.words, c.falls], ["Happy New Year", "confetti"]);
  const d = say("2027-01-01T14:00:00", c.mark)!;
  assert.deepEqual([d.words, d.falls], ["Good afternoon", undefined]);
  assert.equal(say("2027-01-01T19:00:00", d.mark)!.words, "Good evening");
  assert.equal(standingWords(at("2027-01-01T23:30:00")), "Happy New Year");
  assert.equal(standingWords(at("2026-11-10T23:30:00")), undefined);
});

test("outfits are more shapes on the same head; without one it is drawn as ever", () => {
  const plain = shepherdSvg("sit");
  assert.equal(shepherdSvg("sit", 0, "s", undefined), plain);
  for (const w of ["party", "spring", "leaf", "moon", "witch", "santa"] as const) assert.ok(shepherdSvg("sit", 0, "s", w).length > plain.length, w);
  assert.equal(shepherd("sleep", 0, undefined, "santa").length, 2);
  for (const k of ["confetti", "gold", "snow", "hearts"] as const) {
    const bits = bitsOf(k);
    assert.deepEqual(bits, bitsOf(k));
    assert.ok(bits.every((b) => b.until <= 1.0001 && b.until - b.from > 0.2 && b.d && b.color), k);
  }
});
