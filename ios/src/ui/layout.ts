// A window wide enough for the list beside the open page: an iPad's, not in a narrow split. A wider one has
// room for a thread's workers beside its chat too. Both side panes can be made wider or narrower and put away
// (ui/Divider.tsx); what the user chose is kept, and shown as far as the window has room for it.
import { horizontalSizeClass, signal, Storage, windowSize } from "nsh";

export type Side = "list" | "crew";
export const PANE = {
  list: { min: 304, max: 480, normal: 340 },
  crew: { min: 240, max: 480, normal: 300 },
} as const;
/** The chat between them stays readable. */
export const CHAT_MIN = 440;
/** Dragged this much narrower than its least, a pane is put away. */
const AWAY = 70;

export const wide = () => horizontalSizeClass() === "regular" && windowSize().width >= 700;

const chosen = { list: signal<number>(PANE.list.normal), crew: signal<number>(PANE.crew.normal) };
export const listHidden = signal(false);
export const crewHidden = signal(false);
const hidden = { list: listHidden, crew: crewHidden };

const keep = (key: string, value: string) => void Storage.setItem(key, value).catch(() => {});
export function hidePane(side: Side, on: boolean) {
  hidden[side].set(on);
  keep(`${side}Hidden`, on ? "1" : "");
}
export const hideList = (on: boolean) => hidePane("list", on);
const clamp = (n: number, min: number, max: number) => Math.round(Math.min(Math.max(n, min), Math.max(min, max)));

/** The list's width as shown: what was set, less what the window can't spare. */
export const listWidth = () => {
  const room = windowSize().width - CHAT_MIN;
  // (Room for the other pane too, where the window has it: the list doesn't change from chat to chat.)
  const both = room - (crewHidden() ? 0 : PANE.crew.min);
  return clamp(chosen.list(), PANE.list.min, Math.min(PANE.list.max, both >= PANE.list.min ? both : room));
};
export const listBeside = () => wide() && !listHidden();
const crewRoom = () => windowSize().width - (listBeside() ? listWidth() : 0) - CHAT_MIN;
/** There is room for the workers beside a chat; put away or not. */
export const crewFits = () => wide() && crewRoom() >= PANE.crew.min;
export const crewBeside = () => crewFits() && !crewHidden();
export const crewWidth = () => clamp(chosen.crew(), PANE.crew.min, Math.min(PANE.crew.max, crewRoom()));
export const paneWidth = (side: Side) => (side === "list" ? listWidth() : crewWidth());

/** `done`: the drag is over. Far too narrow puts the pane away, with the width it had for when it is back. */
export function setPaneWidth(side: Side, width: number, done = false, was = PANE[side].normal as number) {
  if (done && width < PANE[side].min - AWAY) {
    chosen[side].set(was);
    keep(`${side}Width`, String(was));
    return hidePane(side, true);
  }
  chosen[side].set(clamp(width, PANE[side].min, PANE[side].max));
  if (!done) return;
  // (As it is shown: dragged past what fits, it would grow with the window later.)
  chosen[side].set(paneWidth(side));
  keep(`${side}Width`, String(chosen[side]()));
}

export async function restoreLayout() {
  const read = (key: string) => Storage.getItem(key).catch(() => null);
  for (const side of ["list", "crew"] as const) {
    const [w, h] = await Promise.all([read(`${side}Width`), read(`${side}Hidden`)]);
    const n = Number(w);
    if (w && Number.isFinite(n)) chosen[side].set(clamp(n, PANE[side].min, PANE[side].max));
    if (h) hidden[side].set(true);
  }
}
