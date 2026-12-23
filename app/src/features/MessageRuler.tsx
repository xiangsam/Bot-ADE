import { cleanup, computed, effect, Scroll, signal, Text, View, type MouseEvent, type ScrollRef } from "nsh";
import { WHEEL_LINE } from "../ui/motion";
import type { UserMark } from "../store";
import { Presence } from "../ui/Presence";

/** At most this many ticks: a long conversation shows the ones around the message in view. */
const TICKS = 21;
const ROW = 28;
const ROWS = 11;
/** Each tick's row, and the space above the first. */
const SLOT = 10;
const PAD = 8;
/** How many ticks either side the pointer's swell reaches. */
const REACH = 3;

/** A tick for each of the user's messages down the chat's left edge, the one in view drawn
 * longest. Over it the ticks swell where the pointer is, smoothly as it moves (as a dock
 * magnifies), and the list of them by number beside it follows. A press goes to that message
 * (paged in as needed). */
export function MessageRuler(props: { marks: readonly UserMark[]; current: number; onGo: (m: UserMark) => void }) {
  const open = signal(false);
  /** The message the pointer is on (null: the one in view), and where it is among the ticks
   * shown, in ticks (fractional: between two). */
  const focus = signal<number | null>(null);
  const pointer = signal<number | null>(null);
  /** Where the ticks start while the pointer is over them: they stay put under it. */
  const pinned = signal<number | null>(null);
  let closing: ReturnType<typeof setTimeout> | undefined;
  cleanup(() => clearTimeout(closing));
  /** The pointer is on the list's rows: the row it is on is in view already, and scrolling to it
   * would move another row under the pointer. */
  let onList = false;
  const n = () => props.marks.length;
  const inView = () => (props.current >= 0 ? props.current : n() - 1);
  const at = () => focus() ?? inView();
  const fromFor = (i: number) => Math.max(0, Math.min(n() - TICKS, i - Math.floor(TICKS / 2)));
  const from = () => pinned() ?? fromFor(inView());
  const window = computed(() => props.marks.slice(from(), from() + TICKS).map((m, k) => ({ m, i: from() + k })));
  const enter = () => {
    onList = false;
    clearTimeout(closing);
    if (pinned() === null) pinned.set(from());
    open.set(true);
  };
  const reset = () => {
    onList = false;
    open.set(false);
    focus.set(null);
    pointer.set(null);
    pinned.set(null);
  };
  const leave = () => {
    clearTimeout(closing);
    closing = setTimeout(reset, 180);
  };
  const onMove = (e: MouseEvent) => {
    const shown = window().length;
    if (!shown) return;
    // In quarter ticks: each tick's scale eases over 150 ms anyway, so finer steps would only
    // restart its transitions on every pixel the pointer moves.
    const p = Math.round(Math.max(0, Math.min(shown - 1, (e.position.y - PAD - SLOT / 2) / SLOT)) * 4) / 4;
    if (p === pointer()) return;
    onList = false;
    pointer.set(p);
    const f = from() + Math.round(p);
    if (f !== focus()) focus.set(f);
  };
  /** A row of the list under the pointer: the ticks swell there (moved along to show it). */
  const pick = (i: number) => {
    onList = true;
    focus.set(i);
    pointer.set(null);
    const f = from();
    if (i < f || i >= f + TICKS) pinned.set(fromFor(i));
  };
  const go = (m: UserMark) => {
    reset();
    props.onGo(m);
  };
  // The list keeps the message pointed at in view (opened at the one in view).
  let scroll: ScrollRef | undefined;
  let top = 0;
  effect(() => {
    if (!open()) return;
    const i = at();
    if (onList) return;
    if (i * ROW < top || (i + 1) * ROW > top + ROWS * ROW) top = Math.max(0, (i - Math.floor(ROWS / 2)) * ROW);
    const y = top;
    queueMicrotask(() => scroll?.scrollTo({ y, animated: false }));
  });
  const label = (m: UserMark) => m.text || (m.images ? `${m.images} image${m.images === 1 ? "" : "s"}` : "(empty)");
  // How much a tick swells, 0 to 1, by its distance from the pointer (or the message in view).
  const swell = (k: number) => {
    const d = Math.abs(k - (pointer() ?? at() - from()));
    return d >= REACH ? 0 : (Math.cos((Math.PI * d) / REACH) + 1) / 2;
  };
  return (
    <View class="absolute bottom-0 left-0 top-0 flex-row items-center" style={{ pointerEvents: "box-none" }}>
      <View class="flex-row items-center" onMouseEnter={enter} onMouseLeave={leave}>
        <View role="group" accessibilityLabel={`Your messages: ${n()}`} class="w-[48px] items-start py-2 pl-3" onMouseMove={onMove}>
          <Each of={window()} key={(t) => t.m.id}>
            {(t) => {
              const k = () => t().i - from();
              // A computed: ticks out of the swell's reach stay at 0 and aren't restyled as it moves.
              const s = computed(() => swell(k()));
              // Drawn at full size (26 by 3) and scaled down: the scale eases as it changes.
              const w = () => 10 + 16 * s();
              const fade = () => Math.max(s(), t().i === n() - 1 ? 0.45 : 0);
              return (
                <View role="button" accessibilityLabel={`Message ${t().m.n}: ${label(t().m)}`} onPress={() => go(t().m)} class="h-[10px] w-full justify-center">
                  <View
                    class="h-[3px] w-[26px] rounded-full bg-foreground transition-all duration-150 ease-out motion-reduce:transition-none"
                    style={{ transform: `scale(${w() / 26}, ${(2 + s()) / 3})`, transformOrigin: "left center", opacity: 0.22 + 0.78 * fade() }}
                  />
                </View>
              );
            }}
          </Each>
        </View>
        <Presence when={open()} rise={0}>
          <View class="w-[300px] rounded-[12px] border border-border bg-popover-glass p-1 shadow-xl" macos={{ backdrop: { material: "popover", blending: "withinWindow" } }}>
            <Scroll wheelLineHeight={WHEEL_LINE} ref={(r: ScrollRef) => void (scroll = r)} style={{ maxHeight: ROW * ROWS }} onScroll={(e) => void (top = e.offset.y)}>
              <Each of={props.marks} key={(m) => m.id}>
                {(m, i) => {
                  // Only the rows that become or stop being the pointed-at one are restyled.
                  const on = computed(() => i() === at());
                  return (
                  <View
                    role="button"
                    focusable
                    accessibilityLabel={`Go to message ${m().n}: ${label(m())}`}
                    accessibilityState={{ selected: on() }}
                    onMouseEnter={() => pick(i())}
                    onPress={() => go(m())}
                    class={`h-[28px] flex-row items-center gap-3 rounded-[7px] px-2.5 active:bg-pressed ${on() ? "bg-hover" : ""}`}
                  >
                    <Text class={`min-w-0 flex-1 text-[13px] ${on() ? "font-medium text-foreground" : "text-muted-foreground"}`} style={{ numberOfLines: 1 }}>
                      {label(m())}
                    </Text>
                    <Text class="text-[12px] tabular-nums text-faint">{String(m().n)}</Text>
                  </View>
                  );
                }}
              </Each>
            </Scroll>
          </View>
        </Presence>
      </View>
    </View>
  );
}
