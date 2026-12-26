// What to call this device in the app's words, and to the Mac that lists it.
import { platform } from "nsh";

export const DEVICE = platform.idiom === "pad" ? "iPad" : "iPhone";
