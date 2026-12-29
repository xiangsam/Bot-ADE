// Light, dark, or as the system has it (the default): this device's own choice, kept on it.
import { setColorScheme, signal, Storage } from "nsh";

export type Appearance = "system" | "light" | "dark";
const KEY = "appearance";
const chosen = signal<Appearance>("system");
export const appearance = () => chosen();
export function setAppearance(a: Appearance) {
  chosen.set(a);
  setColorScheme(a);
  void Storage.setItem(KEY, a).catch(() => {});
}
/** Before the first page shows. */
export async function restoreAppearance() {
  const a = await Storage.getItem(KEY).catch(() => null);
  if (a !== "light" && a !== "dark") return;
  chosen.set(a);
  setColorScheme(a);
}
