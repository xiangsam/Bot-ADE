// The way back to the end of a chat once it is scrolled up: the Mac's round button over the message box,
// with a blue dot when something came in meanwhile. Gone at the end itself.
import { computed, effect, signal, untracked, View, type ListRef, type ScrollEvent } from "nsh";
import { Icon } from "./Icon";
import { pressClass } from "./motion";
import { tint } from "./theme";

export function createLatest() {
  let list: ListRef | undefined;
  const away = signal(false);
  const missed = signal(false);
  return {
    ref: (r: ListRef | null | undefined) => (list = r ?? undefined),
    onScroll(e: ScrollEvent) {
      const up = e.contentSize.height - (e.offset.y + e.size.height) > 120;
      if (up !== untracked(away)) away.set(up);
      if (!up) missed.set(false);
    },
    /** `last`: what is at the end now. Another there while it is scrolled up is news. */
    follow(last: () => string | undefined) {
      const now = computed(last);
      let was: string | undefined;
      effect(() => {
        const x = now();
        if (was && x !== was && untracked(away)) missed.set(true);
        was = x;
      });
    },
    away,
    missed,
    go() {
      missed.set(false);
      list?.scrollToEnd({ animated: true });
    },
  };
}

/** Goes just after the list. */
export function Latest(props: { of: ReturnType<typeof createLatest> }) {
  return (
    <If when={props.of.away()}>
      <View class="z-10 h-0" style={{ pointerEvents: "box-none" }}>
        <View role="button" accessibilityLabel={`Latest Messages${props.of.missed() ? ", new" : ""}`} onPress={() => props.of.go()} class={`absolute bottom-[10px] h-[44px] w-[44px] items-center justify-center self-center rounded-full border border-border bg-card shadow-md ${pressClass}`} style={{ left: "50%", marginLeft: -22 }}>
          <Icon name="arrow-down" size={18} tint={tint("foreground")} />
          <If when={props.of.missed()}>
            <View class="absolute right-[1px] top-[1px] h-[10px] w-[10px] rounded-full bg-info" />
          </If>
        </View>
      </View>
    </If>
  );
}
