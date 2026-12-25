// What scrolls under a header fades out over its last points instead of ending at a line: the page
// then has no horizontal rule to cross the sidebar's edge. Put it just before the scroll area.
import { View } from "nsh";

/** `low`: over rows that begin right under the header, which a taller one would wash out. */
export const TopFade = (props: { low?: boolean }) => (
  <View class="z-10 h-0" style={{ pointerEvents: "none" }}>
    <View class={`absolute left-0 right-0 top-0 ${props.low ? "h-[6px]" : "h-[16px]"} bg-linear-to-b from-background to-background/0`} style={{ pointerEvents: "none" }} />
  </View>
);
