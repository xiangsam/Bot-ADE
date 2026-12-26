// A window wide enough for the list beside the open page: an iPad's, not in a narrow split.
import { horizontalSizeClass, windowSize } from "nsh";

export const LIST_WIDTH = 340;
export const wide = () => horizontalSizeClass() === "regular" && windowSize().width >= 700;
