// Shepherd's greetings and holiday outfits on this device: whether they are wanted, and the last holiday whose
// paper or snow fell (once a day).
import { lifecycle, signal, Storage } from "nsh";
import { greetingAt, standingWords, wearOn } from "../lib/greet";
import type { Sprinkle } from "../ui/shepherd";

const OFF = "greetingsOff";
const SAID = "greeted";
const on = signal(true);
/** Read from the device: until then nothing is said to be new. */
const read = signal(false);
let last: string | undefined;

export const greets = () => on();
export function setGreets(v: boolean) {
  on.set(v);
  void (v ? Storage.removeItem(OFF) : Storage.setItem(OFF, "1")).catch(() => {});
}
export async function restoreGreetings() {
  const [off, said] = await Promise.all([Storage.getItem(OFF), Storage.getItem(SAID)]).catch(() => [null, null] as const);
  if (off) on.set(false);
  last = said ?? undefined;
  read.set(true);
}

/** Today, as of when the app last came to the front. */
const today = () => (lifecycle(), new Date());
export const wearNow = () => (on() ? wearOn(today()) : undefined);
export const wordsNow = () => (on() ? standingWords(today()) : undefined);
/** A hello that is due now, taken: what falls with it, if anything. */
export function takeHello(): { falls?: Sprinkle } | undefined {
  if (!read() || !on() || lifecycle() !== "active") return undefined;
  const g = greetingAt(new Date(), last);
  if (!g) return undefined;
  last = g.mark;
  void Storage.setItem(SAID, g.mark).catch(() => {});
  return { falls: g.falls };
}
