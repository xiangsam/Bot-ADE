// No line ends a header or a field: what scrolls under them fades out over its last points, as on the
// Mac (app/src/ui/TopFade.tsx), and nothing crosses the line beside the list.
// TopFade goes just before the scroll area, BottomFade just after it.
import { View } from "nsh";
import { glass } from "./glass";

/** Behind a header or a field that floats (glass), `height` tall: what runs on under it is blurred and paler toward
 * the edge, as under the system's own bars, so the words over it stay readable. (Nearly all of its
 * height: words that show through the glass run into those on it.) */
export const Under = (props: { height: number; at: "top" | "bottom" }) => (
  <If when={glass()}>
    <View class={`absolute left-0 right-0 ${props.at === "top" ? "top-0" : "bottom-0"} bg-background/75`} style={{ pointerEvents: "none", height: props.height, backdropFilter: "blur(10px)", maskImage: `linear-gradient(to ${props.at === "top" ? "bottom" : "top"}, black 86%, transparent)` }} />
  </If>
);
export const TopFade = () => (
  <View class="z-10 h-0" style={{ pointerEvents: "none" }}>
    <View class="absolute left-0 right-0 top-0 h-[16px] bg-linear-to-b from-background to-background/0" style={{ pointerEvents: "none" }} />
  </View>
);
export const BottomFade = () => (
  <View class="z-10 h-0" style={{ pointerEvents: "none" }}>
    <View class="absolute bottom-0 left-0 right-0 h-[16px] bg-linear-to-t from-background to-background/0" style={{ pointerEvents: "none" }} />
  </View>
);
