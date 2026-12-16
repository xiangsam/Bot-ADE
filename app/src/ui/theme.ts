// Theme access for code that needs a color value (canvas drawing, tints).
import { token } from "nsh";

export type ColorRole =
  | "foreground"
  | "background"
  | "primary"
  | "primary-foreground"
  | "muted-foreground"
  | "faint"
  | "destructive"
  | "success"
  | "warning"
  | "info"
  | "violet"
  | "border"
  | "terminal"
  | "terminal-foreground"
  | "bubble-foreground"
  | "warning-text"
  | "line";

/** A theme color as a string, re-read in bindings when the appearance changes. */
export function tint(role: ColorRole): string {
  return String((token as unknown as (n: string) => unknown)(role));
}
