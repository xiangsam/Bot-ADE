// Motion tokens: the only durations and curves the app uses.
import { reduceMotion, type Easing } from "nsh";

export const dur = {
  instant: 120,
  fast: 180,
  base: 240,
  slow: 340,
  slower: 480,
} as const;

/** Apple's soft settle for presses and entrances. */
export const settle: Easing = [0.22, 1, 0.36, 1];
export const easeOut: Easing = "easeOut";
export const easeInOut: Easing = "easeInOut";

/** A gentle spring, critically damped (structural motion). */
export const spring = { stiffness: 260, damping: 30, mass: 1 };

export const reduced = () => reduceMotion();

/** Classes for the layered press feedback on any pressable view. */
export const pressClass = "transition-transform duration-[120ms] ease-out active:scale-[0.97] motion-reduce:active:scale-100";
export const iconPressClass = "transition-transform duration-[120ms] ease-out active:scale-[0.94] motion-reduce:active:scale-100";

/** How far a mouse wheel's line scrolls, in points, in every list and scroll view: macOS's own is
 * 10, so a notch barely moved a chat; 40 is what browsers and Chromium apps scroll on a Mac.
 * (A touchpad scrolls by its own distances.) */
export const WHEEL_LINE = 40;

/** Whether a list glides to row `to` from the first in view: only over a few rows. A long glide leaves
 * words of the rows it passed painted over those it lands on (nsh 0.10), so a far row is there at once. */
export const glides = (from: number, to: number) => !reduced() && from >= 0 && Math.abs(to - from) <= 6;
