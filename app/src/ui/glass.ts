// The Liquid Glass style (Settings ▸ Appearance ▸ Style), in light and in dark: what floats is Apple's glass,
// what is read stays on solid ground. Every surface that differs asks here; `false` leaves the standard look
// as it was. The system draws the glass, so Reduce Transparency and Increase Contrast are its own business.
//
// One layer: nothing glass stands in something glass. What is chosen or pressed inside is a wash
// (`selection`, `hover`), never a second pane.
import { platform, setTheme, signal, untracked, type Theme, type ViewStyle } from "nsh";
import base from "../../theme.json";

/** Liquid Glass came with macOS 26: before it, the style isn't offered. */
export const glassOffered = () => platform.os === "macos" && parseInt(platform.version, 10) >= 26;

const on = signal(false);
export const glass = () => on();

/** The same roles with clearer washes: an opaque fill would be drawn over the glass and hide it. */
const theme = (): Theme => {
  const { theme, light, dark } = base.cssVars;
  return {
    cssVars: {
      theme,
      light: { ...light, sidebar: "rgba(252,252,254,0.6)", "sidebar-border": "rgba(255,255,255,0.6)", "popover-glass": "rgba(255,255,255,0.78)" },
      dark: { ...dark, sidebar: "rgba(30,30,33,0.42)", "sidebar-border": "rgba(255,255,255,0.12)", "popover-glass": "rgba(34,34,37,0.5)" },
    },
  };
};

export function setGlass(to: boolean) {
  if (to === untracked(on)) return;
  on.set(to);
  setTheme(to ? theme() : null);
}

/** The toolbar's height: in glass the chat runs on under it. */
export const BAR = 52;

// ---- Surfaces: a class for each kind of thing that floats ----------------------------------------------

/** A menu, a card on hover. */
export const menuSurface = () => (glass() ? "rounded-[14px] glass backdrop-blur-xl bg-popover-glass shadow-lg" : "rounded-[12px] border border-border bg-popover-glass shadow-xl");
/** Its material in the standard look; in glass none, as it would take the glass's place. */
export const menuMaterial = () => (glass() ? undefined : ({ backdrop: { material: "popover", blending: "behindWindow" } } as const));
export const overMaterial = (material: "popover" | "hudWindow" = "popover") => (glass() ? undefined : ({ backdrop: { material, blending: "withinWindow" } } as const));
/** A dialog's panel: denser than a menu, as text behind it mustn't be read through it. */
export const dialogSurface = () => (glass() ? "rounded-[22px] glass backdrop-blur-xl bg-popover/80 shadow-2xl" : "rounded-[14px] border border-border bg-popover shadow-2xl");
/** The message box, over the end of the chat. */
export const fieldSurface = () => (glass() ? "rounded-[20px] glass backdrop-blur-xl bg-card/45 shadow-md" : "rounded-[12px] border border-input bg-card");
/** Buttons that belong together, over what scrolls. */
export const barSurface = () => (glass() ? "h-[34px] gap-[2px] rounded-full px-[3px] glass backdrop-blur-xl" : "gap-1");
/** One round button by itself: it gives under the pointer. */
export const discStyle = (): ViewStyle => (glass() ? { glassEffect: "regular interactive", backdropFilter: "blur(20px)" } : {});
