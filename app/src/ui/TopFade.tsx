// What scrolls under a header fades out over its last points instead of ending at a line: the page
// then has no horizontal rule to cross the sidebar's edge. Put it just before the scroll area.
import { View } from "nsh";

/** `low`: over rows that begin right under the header, which a taller one would wash out.
 * `under`: how much of the scroll area lies under a floating toolbar (glass): it fades out behind that. */
export const TopFade = (props: { low?: boolean; under?: number }) => (
  <View class="z-10 h-0" style={{ pointerEvents: "none" }}>
    <If when={props.under} else={<View class={`absolute left-0 right-0 top-0 ${props.low ? "h-[6px]" : "h-[16px]"} bg-linear-to-b from-background to-background/0`} style={{ pointerEvents: "none" }} />}>
      {/* Gone behind the title, so it stays readable; it fades in below it. (No blur: AppKit doesn't draw a masked one, and one
          that isn't ends at a line.) */}
      <View class="absolute left-0 right-0 top-0 bg-linear-to-b from-background from-70% to-background/0" style={{ pointerEvents: "none", height: props.under! + 20 }} />
    </If>
  </View>
);
