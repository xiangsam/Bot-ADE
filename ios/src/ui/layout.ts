// A window wide enough for the list beside the open page: an iPad's, not in a narrow split. A wider
// one has room for a thread's workers beside its chat too.
import { horizontalSizeClass, signal, windowSize } from "nsh";

export const LIST_WIDTH = 340;
export const CREW_WIDTH = 300;
export const wide = () => horizontalSizeClass() === "regular" && windowSize().width >= 700;
/** On a wide window the list can be put away, for the chat alone. */
export const listHidden = signal(false);
export const listBeside = () => wide() && !listHidden();
export const crewBeside = () => wide() && windowSize().width - (listHidden() ? 0 : LIST_WIDTH) >= 780;
