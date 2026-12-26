// A side pane's left edge, the same on each of them: a hairline from top to bottom. Dragged, it sets the pane's width, kept across launches;
// a double click puts it back. The chat beside it keeps CHAT_MIN however far it is dragged.
import { cleanup, createAnimatedValue, View } from "nsh";
import { windowState } from "nsh/desktop";
import { CHAT_MIN, isSidebarShown, PANE_DEFAULT, PANE_MIN, paneWidth, setPaneWidth, sidebarWidth, WORK_CHAT_MIN, type SidePane } from "../store";

/** The pane's width as shown: what was set, less what the window can't spare beside the chat. */
export function shownPaneWidth(pane: SidePane): number {
  const win = windowState()?.contentBounds.size.width ?? 1280;
  const room = win - (isSidebarShown() ? sidebarWidth() : 0) - (pane === "work" ? WORK_CHAT_MIN : CHAT_MIN);
  return Math.max(PANE_MIN, Math.min(paneWidth(pane), room));
}

export function PaneResizer(props: { pane: SidePane; label: string }) {
  const drag = createAnimatedValue(0);
  let start = 0;
  let timer: ReturnType<typeof setInterval> | undefined;
  let active = false;
  // Leftward widens the pane: its edge is on its left.
  const follow = async () => {
    const v = await drag.getValue();
    if (active) setPaneWidth(props.pane, start - v);
  };
  cleanup(() => {
    active = false;
    clearInterval(timer);
  });
  return (
    <View
      class="group absolute bottom-0 top-0 z-20 w-[6px]"
      style={{ left: -3, cursor: "col-resize" }}
      pan={{ x: drag }}
      accessible
      role="adjustable"
      accessibilityLabel={props.label}
      accessibilityValue={{ now: shownPaneWidth(props.pane), min: PANE_MIN }}
      accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
      onAccessibilityAction={(e) => setPaneWidth(props.pane, shownPaneWidth(props.pane) + (e.actionName === "increment" ? 40 : -40), true)}
      onPressDown={(e) => e.clickCount === 2 && setPaneWidth(props.pane, PANE_DEFAULT[props.pane], true)}
      onPanStart={() => {
        // From the width as shown, so a pane the window had narrowed doesn't jump.
        start = shownPaneWidth(props.pane);
        active = true;
        clearInterval(timer);
        timer = setInterval(follow, 16);
      }}
      onPanEnd={async () => {
        clearInterval(timer);
        await follow();
        active = false;
        // (As it is shown: dragged past its limit, it would grow with the window later.)
        setPaneWidth(props.pane, shownPaneWidth(props.pane), true);
        // A drag adds to the value it finds: leave it at 0 for the next one.
        drag.set(0);
      }}
    >
      {/* The hairline between the chat and the pane. It fades in under the toolbar, as what scrolls beneath a
          header does (ui/TopFade.tsx), and lies over that fade; under the pointer, and while dragged, it thickens. */}
      <View class="absolute left-[3px] top-0 h-[20px] w-px bg-linear-to-b from-border/0 to-border" style={{ pointerEvents: "none" }} />
      <View class="absolute bottom-0 left-[3px] top-[20px] w-px bg-border" style={{ pointerEvents: "none" }} />
      <View class="absolute bottom-0 left-[3px] top-[20px] w-[2px] rounded-t-full bg-faint/40 opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-active:opacity-100" style={{ pointerEvents: "none" }} />
    </View>
  );
}
