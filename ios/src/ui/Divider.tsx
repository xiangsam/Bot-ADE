// The edge between a side pane and the page beside it, as wide as a finger: dragged, it sets the pane's width;
// far enough, it puts the pane away. A double tap puts the width back. Drawn over both, on the pane's hairline.
import { cleanup, createAnimatedValue, signal, View } from "nsh";
import { tapChoice } from "../platform/haptics";
import { hidePane, PANE, paneWidth, setPaneWidth, type Side } from "./layout";

const GRAB = 24;

/** Goes last in the row that holds the pane, at its edge: `side` "list" is at the left, "crew" at the right. */
export function Divider(props: { side: Side; label: string }) {
  const drag = createAnimatedValue(0);
  const dragging = signal(false);
  let start = 0;
  let timer: ReturnType<typeof setInterval> | undefined;
  const to = (moved: number) => start + (props.side === "list" ? moved : -moved);
  const follow = async () => {
    const v = await drag.getValue();
    if (dragging()) setPaneWidth(props.side, to(v));
  };
  cleanup(() => clearInterval(timer));
  let tapped = 0;
  const tap = () => {
    const now = Date.now();
    if (now - tapped < 350) setPaneWidth(props.side, PANE[props.side].normal, true);
    tapped = now;
  };
  const edge = () => paneWidth(props.side) - GRAB / 2;
  return (
    <View
      class="group absolute bottom-0 top-0 z-20 items-center justify-center"
      style={{ width: GRAB, ...(props.side === "list" ? { left: edge() } : { right: edge() }), cursor: "col-resize" }}
      pan={{ x: drag }}
      onPress={tap}
      accessible
      role="adjustable"
      accessibilityLabel={props.label}
      accessibilityValue={{ now: paneWidth(props.side), min: PANE[props.side].min, max: PANE[props.side].max }}
      accessibilityActions={[{ name: "increment" }, { name: "decrement" }, { name: "hide", label: "Hide" }]}
      onAccessibilityAction={(e) => (e.actionName === "hide" ? hidePane(props.side, true) : setPaneWidth(props.side, paneWidth(props.side) + (e.actionName === "increment" ? 40 : -40), true))}
      onPanStart={() => {
        start = paneWidth(props.side);
        dragging.set(true);
        clearInterval(timer);
        timer = setInterval(() => void follow(), 16);
      }}
      onPanEnd={(e) => {
        clearInterval(timer);
        dragging.set(false);
        const width = to(e.translation.x);
        const before = paneWidth(props.side);
        setPaneWidth(props.side, width, true, start);
        if (width < PANE[props.side].min && before === PANE[props.side].min) tapChoice();
        drag.set(0);
      }}
    >
      {/* The grip: quiet, and there under a pointer or a finger. */}
      <View class={`h-[36px] w-[5px] rounded-full transition-colors duration-[180ms] ${dragging() ? "bg-primary" : "bg-border group-hover:bg-faint"}`} style={{ pointerEvents: "none" }} />
    </View>
  );
}
