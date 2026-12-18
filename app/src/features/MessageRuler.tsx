import { cleanup, computed, effect, Scroll, signal, Text, View, type ScrollRef } from "nsh";
import type { UserMark } from "../store";
import { Presence } from "../ui/Presence";

/** At most this many ticks: a long conversation shows the ones around the message in view. */
const TICKS = 21;
const ROW = 28;
const ROWS = 11;

/** A tick for each of the user's messages down the chat's left edge, the one in view drawn
 * longest; over it, the list of them by number. A press goes to that message (paged in as
 * needed). Hidden when the chat is too narrow to have room beside its column. */
export function MessageRuler(props: { marks: readonly UserMark[]; current: number; onGo: (m: UserMark) => void }) {
  const open = signal(false);
  let closing: ReturnType<typeof setTimeout> | undefined;
  cleanup(() => clearTimeout(closing));
  const enter = () => {
    clearTimeout(closing);
    open.set(true);
  };
  const leave = () => {
    clearTimeout(closing);
    closing = setTimeout(() => open.set(false), 180);
  };
  // The message in view (the latest when none is, as at the end of the chat).
  const at = () => (props.current >= 0 ? props.current : props.marks.length - 1);
  const window = computed(() => {
    const n = props.marks.length;
    const from = Math.max(0, Math.min(n - TICKS, at() - Math.floor(TICKS / 2)));
    return props.marks.slice(from, from + TICKS).map((m, i) => ({ m, i: from + i }));
  });
  const go = (m: UserMark) => {
    open.set(false);
    props.onGo(m);
  };
  // The list opens scrolled to the message in view.
  let scroll: ScrollRef | undefined;
  effect(() => {
    if (!open()) return;
    const y = Math.max(0, (at() - Math.floor(ROWS / 2)) * ROW);
    queueMicrotask(() => scroll?.scrollTo({ y, animated: false }));
  });
  const label = (m: UserMark) => m.text || (m.images ? `${m.images} image${m.images === 1 ? "" : "s"}` : "(empty)");
  return (
    <View class="absolute bottom-0 left-0 top-0 flex-row items-center" style={{ pointerEvents: "box-none" }}>
      <View class="flex-row items-center" onMouseEnter={enter} onMouseLeave={leave}>
        <View role="group" accessibilityLabel={`Your messages: ${props.marks.length}`} class="w-[40px] items-start gap-[5px] py-2 pl-3">
          <Each of={window()} key={(t) => t.m.id}>
            {(t) => {
              const d = () => Math.abs(t().i - at());
              return (
                <View role="button" accessibilityLabel={`Message ${t().m.n}: ${label(t().m)}`} onPress={() => go(t().m)} class="h-[5px] w-full justify-center">
                  <View
                    class={`h-[2px] rounded-full ${d() === 0 ? "bg-foreground" : d() === 1 ? "bg-muted-foreground" : "bg-faint"}`}
                    style={{ width: d() === 0 ? 22 : d() === 1 ? 16 : 10 }}
                  />
                </View>
              );
            }}
          </Each>
        </View>
        <Presence when={open()} rise={0}>
          <View
            class="w-[300px] rounded-[12px] border border-border bg-popover-glass p-1 shadow-xl"
            macos={{ backdrop: { material: "popover", blending: "withinWindow" } }}
          >
            <Scroll ref={(r: ScrollRef) => void (scroll = r)} style={{ maxHeight: ROW * ROWS }}>
              <Each of={props.marks} key={(m) => m.id}>
                {(m, i) => (
                  <View
                    role="button"
                    focusable
                    accessibilityLabel={`Go to message ${m().n}: ${label(m())}`}
                    onPress={() => go(m())}
                    class="h-[28px] flex-row items-center gap-3 rounded-[7px] px-2.5 hover:bg-hover active:bg-pressed"
                  >
                    <Text class={`min-w-0 flex-1 text-[13px] ${i() === at() ? "font-medium text-foreground" : "text-muted-foreground"}`} style={{ numberOfLines: 1 }}>
                      {label(m())}
                    </Text>
                    <Text class="text-[12px] tabular-nums text-faint">{String(m().n)}</Text>
                  </View>
                )}
              </Each>
            </Scroll>
          </View>
        </Presence>
      </View>
    </View>
  );
}
