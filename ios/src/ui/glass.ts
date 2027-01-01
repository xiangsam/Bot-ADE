// The Liquid Glass style (Settings ▸ Appearance ▸ Style), in light and in dark, the Mac's (app/src/ui/glass.ts) at
// a finger's size: what floats is Apple's glass, what is read stays on solid ground. Every surface that differs
// asks here; `false` leaves the standard look as it was. The system draws the glass, so Reduce Transparency and
// Increase Contrast are its own business.
//
// One layer: nothing glass stands in something glass. iOS draws a fill over its glass, so these have none.
import { platform, safeArea, setTheme, signal, Storage, untracked, type Theme, type ViewStyle } from "nsh";
import base from "../../theme.json";
import { wide } from "./layout";

const KEY = "style";
export type Look = "standard" | "glass";

/** Liquid Glass came with iOS 26: before it, the style isn't offered. */
export const glassOffered = () => ["ios", "macos"].includes(platform.os) && parseInt(platform.version, 10) >= 26;

const on = signal(false);
export const glass = () => on();
export const look = (): Look => (on() ? "glass" : "standard");

/** The same roles, but for what is laid over a chat that runs on beneath: a tint that lets words through can't be read. */
const theme = (): Theme => {
  const { theme, light, dark } = base.cssVars;
  return { cssVars: { theme, light: { ...light, sidebar: "rgba(240,240,245,0.6)", "popover-glass": "rgba(255,255,255,0.4)", "warning-tint": "#fff0db", "danger-tint": "#ffebea", "info-tint": "#e5f1ff" }, dark: { ...dark, sidebar: "rgba(40,40,44,0.3)", "popover-glass": "rgba(30,30,32,0.4)", "warning-tint": "#47351a", "danger-tint": "#422422", "info-tint": "#1a3047" } } };
};
function show(to: boolean) {
  if (to === untracked(on)) return;
  on.set(to);
  setTheme(to ? theme() : null);
}
export function setLook(to: Look) {
  show(to === "glass");
  void Storage.setItem(KEY, to).catch(() => {});
}
/** Before the first page shows. */
export async function restoreLook() {
  if (glassOffered() && (await Storage.getItem(KEY).catch(() => null)) === "glass") show(true);
}

const GLASS = "glass backdrop-blur-xl";
/** A round button, or a few in one capsule: it gives under a finger. */
export const discStyle = (): ViewStyle => (glass() ? { glassEffect: "regular interactive", backdropFilter: "blur(20px)" } : {});
/** The message box. */
export const fieldSurface = () => (glass() ? `rounded-[26px] ${GLASS}` : "rounded-[20px] border border-input bg-field");
/** A list of choices: a sheet clear of the screen's edges on a phone, a popover on an iPad. */
export const sheetSurface = () => (glass() ? `mx-[8px] mb-[8px] rounded-[34px] bg-popover-glass pb-[12px] ${GLASS}` : "rounded-t-[20px] bg-popover pb-[env(safe-area-inset-bottom)]");
/** (Over the page itself, with nothing dimmed between: denser, or its words are read through it.) */
export const popoverSurface = () => (glass() ? `rounded-[26px] bg-popover/75 ${GLASS}` : "rounded-[14px] border border-border bg-popover shadow-xl");
export const toastSurface = () => (glass() ? `rounded-[22px] ${GLASS}` : "rounded-[14px] border border-border bg-card shadow-md");
/** The iPad's list floats on the page, this far from the window's edges. */
export const PANE_GAP = 10;
export const pane = () => glass() && wide();
/** The least a floating header takes, until it is measured. */
export const headerLeast = () => (glass() ? safeArea().top + 52 : 0);
