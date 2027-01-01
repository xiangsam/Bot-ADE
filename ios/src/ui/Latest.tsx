// The way back to the end of a chat once it is scrolled up: the Mac's round button over the message box,
// with a green dot when something came in meanwhile. Gone at the end itself.
import { cleanup, computed, effect, signal, untracked, View, type ListRef, type ScrollEvent, type ViewRef } from "nsh";
import { Icon } from "./Icon";
import { pressClass } from "./motion";
import { Dot } from "./parts";
import { tint } from "./theme";
import { discStyle, glass } from "./glass";

/** What floats over the ends of a list that runs on under it (glass): how much of each it covers. */
export type Room = { top: number; bottom: number };
/** The least of a row that shows for it to be in sight, where something floats over the rest. */
const SHOWS = 24;

/** Of the rows' places, those not hidden by what floats over the list's ends. */
export const between = (rows: readonly { key: string; y: number; height: number }[], list: { y: number; height: number }, room: Room) => {
  const [top, bottom] = [list.y + room.top, list.y + list.height - room.bottom];
  return rows.filter((r) => r.height > 0 && Math.min(r.y + r.height, bottom) - Math.max(r.y, top) >= Math.min(SHOWS, r.height)).map((r) => r.key);
};

export function createLatest(room: () => Room = () => ({ top: 0, bottom: 0 })) {
  let list: ListRef | undefined;
  const away = signal(false);
  const missed = signal(false);
  /** The rows in view, by their keys; undefined until the list has said. */
  const sight = signal<ReadonlySet<string> | undefined>(undefined);
  let soon: ReturnType<typeof setTimeout> | undefined;
  /** The reader has moved it, or sent it somewhere: nothing else does from then on (place.ts). */
  let moved = false;
  /** The rows drawn, and whose each is now (the list gives one to another message as it scrolls). */
  const drawn = new Map<ViewRef, () => string>();
  /** What the list says is in its view. */
  let listed: string[] | undefined;
  const say = (keys: readonly string[]) => {
    const was = untracked(sight);
    if (!was || was.size !== keys.length || keys.some((k) => !was.has(k))) sight.set(new Set(keys));
  };
  const look = async () => {
    const now = listed;
    const over = untracked(room);
    if (!now || !list) return;
    if (!over.top && !over.bottom) return say(now);
    // (The list counts what is hidden behind a header or the field as in its view.)
    const rows = [...drawn].map(([v, key]) => ({ v, key: untracked(key) })).filter((r) => now.includes(r.key));
    const [whole, ...at] = await Promise.all([list.measure(), ...rows.map((r) => r.v.measure())]).catch(() => []);
    if (!whole || now !== listed) return;
    say(between(rows.flatMap((r, i) => (at[i] ? [{ key: r.key, y: at[i]!.pagePosition.y, height: at[i]!.bounds.size.height }] : [])), { y: whole.pagePosition.y, height: whole.bounds.size.height }, over));
  };
  /** (A little later, so nothing comes and goes while it scrolls.) */
  const lookSoon = () => {
    clearTimeout(soon);
    soon = setTimeout(() => {
      soon = undefined;
      void look();
    }, 150);
  };
  effect(() => {
    room();
    lookSoon();
  });
  cleanup(() => clearTimeout(soon));
  const self = {
    list: () => list,
    room,
    /** A row's outer view. */
    row(v: ViewRef, key: () => string) {
      drawn.set(v, key);
      cleanup(() => drawn.delete(v));
    },
    moved: () => moved,
    onMoved: () => void (moved = true),
    /** Called as it scrolls (place.ts). */
    onRest: undefined as (() => void) | undefined,
    sight,
    onSight(keys: string[]) {
      listed = keys;
      lookSoon();
    },
    /** To a row further up. */
    to(index: number) {
      moved = true;
      setTimeout(() => {
        const { top } = untracked(room);
        list?.scrollToIndex({ index, animated: false, ...(top ? { viewOffset: top + 24 } : { viewPosition: 0.12 }) });
      }, 50);
    },
    ref: (r: ListRef | null | undefined) => (list = r ?? undefined),
    onScroll(e: ScrollEvent) {
      const up = e.contentSize.height - (e.offset.y + e.size.height) > 120;
      if (up !== untracked(away)) away.set(up);
      if (!up) missed.set(false);
      // (What floats hides and shows rows that stay in the list's own view. Not put off by each move: a long
      // scroll or a reply that grows would hold it back to its end.)
      if (soon === undefined && (untracked(room).top || untracked(room).bottom)) lookSoon();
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
        <View role="button" accessibilityLabel={`Latest Messages${props.of.missed() ? ", new" : ""}`} onPress={() => props.of.go()} class={`absolute bottom-[10px] h-[44px] w-[44px] items-center justify-center self-center rounded-full ${glass() ? "" : `border border-border bg-card shadow-md ${pressClass}`}`} style={{ left: "50%", marginLeft: -22, ...discStyle() }}>
          <Icon name="arrow-down" size={22} tint={tint("foreground")} />
          <If when={props.of.missed()}>
            <View class="absolute right-[2px] top-[2px]"><Dot tone="on" /></View>
          </If>
        </View>
      </View>
    </If>
  );
}
