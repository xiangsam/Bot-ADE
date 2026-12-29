// The few taps the phone gives back, by what happened, never by which screen: a choice made, something
// sent or answered, something asked, and something refused. Nothing else taps (ios/DESIGN.md).
import { Haptics } from "nsh/mobile";

/** A choice moved: a segment, a switch, an option ticked. */
export const tapChoice = () => void Haptics.selection();
/** It is on its way to the agent: a message, an answer. */
export const tapSent = () => void Haptics.impact("light");
/** The open chat asks something. */
export const tapAsked = () => void Haptics.notification("warning");
/** It didn't go. */
export const tapRefused = () => void Haptics.notification("error");
