// On a wide window no line ends a header or a field: what scrolls under them fades out over its last
// points, as on the Mac (app/src/ui/TopFade.tsx), and nothing crosses the line beside the list.
// TopFade goes just before the scroll area, BottomFade just after it.
import { View } from "nsh";
import { wide } from "./layout";

export const TopFade = () => (
  <If when={wide()}>
    <View class="z-10 h-0" style={{ pointerEvents: "none" }}>
      <View class="absolute left-0 right-0 top-0 h-[16px] bg-linear-to-b from-background to-background/0" style={{ pointerEvents: "none" }} />
    </View>
  </If>
);
export const BottomFade = () => (
  <If when={wide()}>
    <View class="z-10 h-0" style={{ pointerEvents: "none" }}>
      <View class="absolute bottom-0 left-0 right-0 h-[16px] bg-linear-to-t from-background to-background/0" style={{ pointerEvents: "none" }} />
    </View>
  </If>
);
