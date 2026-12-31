// The way back to the end of a chat once it is scrolled up: the Mac's round button over the message box,
// with a green dot when something came in meanwhile. Gone at the end itself.
import { computed, effect, signal, untracked, View, type ListRef, type ScrollEvent } from "nsh";
import { Icon } from "./Icon";
import { pressClass } from "./motion";
import { Dot } from "./parts";
import { tint } from "./theme";

export function createLatest() {
  let list: ListRef | undefined;
  const away = signal(false);
  const missed = signal(false);
  /** The rows in view, by their keys; undefined until the list has said. */
  const sight = signal<ReadonlySet<string> | undefined>(undefined);
  let soon: ReturnType<typeof setTimeout> | undefined;
  /** The reader has moved it, or sent it somewhere: nothing else does from then on (place.ts). */
  let moved = false;
  const self = {
    list: () => list,
    moved: () => moved,
    onMoved: () => void (moved = true),
    /** Called as it scrolls (place.ts). */
    onRest: undefined as (() => void) | undefined,
    sight,
    /** (A little later, so nothing comes and goes while it scrolls.) */
    onSight(keys: string[]) {
      clearTimeout(soon);
      soon = setTimeout(() => {
        const was = untracked(sight);
        if (!was || was.size !== keys.length || keys.some((k) => !was.has(k))) sight.set(new Set(keys));
      }, 150);
    },
    /** To a row further up. */
    to(index: number) {
      moved = true;
      setTimeout(() => list?.scrollToIndex({ index, animated: false, viewPosition: 0.12 }), 50);
    },
    ref: (r: ListRef | null | undefined) => (list = r ?? undefined),
    onScroll(e: ScrollEvent) {
      const up = e.contentSize.height - (e.offset.y + e.size.height) > 120;
      if (up !== untracked(away)) away.set(up);
      if (!up) missed.set(false);
      self.onRest?.();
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
      moved = true;
      missed.set(false);
      list?.scrollToEnd({ animated: true });
    },
    /** The user's own message was put at the end: there, once it is laid out. */
    sent() {
      if (untracked(away)) setTimeout(() => self.go(), 60);
    },
  };
  return self;
}

/** Goes just after the list. */
export function Latest(props: { of: ReturnType<typeof createLatest> }) {
  return (
    <If when={props.of.away()}>
      <View class="z-10 h-0" style={{ pointerEvents: "box-none" }}>
        <View role="button" accessibilityLabel={`Latest Messages${props.of.missed() ? ", new" : ""}`} onPress={() => props.of.go()} class={`absolute bottom-[10px] h-[44px] w-[44px] items-center justify-center self-center rounded-full border border-border bg-card shadow-md ${pressClass}`} style={{ left: "50%", marginLeft: -22 }}>
          <Icon name="arrow-down" size={22} tint={tint("foreground")} />
          <If when={props.of.missed()}>
            <View class="absolute right-[2px] top-[2px]"><Dot tone="on" /></View>
          </If>
        </View>
      </View>
    </If>
  );
}
