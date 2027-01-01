// Where the reader was in each chat. Opened again, a chat is where it was left; when more was said since, it
// opens where that begins, under "New" (or at its end, if all of it fits there). Kept on this device as the ids of
// a message and a row, never words.
import { cleanup, computed, effect, lifecycle, signal, Storage, untracked } from "nsh";
import type { createLatest } from "./Latest";

/** `last`: the furthest message seen; `also`: in a page of several chats, the last seen of each other one (that one's Mac
 * may be out of reach the next time). `at`: the row at the top, and how far into it the part in sight began, when it wasn't left at its end. `more`: something had
 * come below that they hadn't seen. */
type Place = { last: string; also?: string[]; at?: { row: string; offset: number }; more?: true };
const KEY = "places";
const MAX = 100;
/** How many earlier pages are fetched for a place that isn't among the rows loaded. */
const PAGES = 8;
/** The list says what is in sight a moment after it moved; it may not at all, when it moved nowhere. */
const LAND_MS = 1200;
let places: Record<string, Place> = {};
void Storage.getItem(KEY)
  .then((raw) => raw && (places = { ...JSON.parse(raw), ...places }))
  .catch(() => {});
function keep(key: string, p: Place) {
  if (JSON.stringify(places[key]) === JSON.stringify(p)) return;
  const { [key]: _, ...rest } = places;
  places = Object.fromEntries([...Object.entries(rest).slice(1 - MAX), [key, p]]);
  void Storage.setItem(KEY, JSON.stringify(places)).catch(() => {});
}

/** Where a chat opens. `ids`: all its messages and steps, in order; `rows`: those that show, some of them folded into
 * a line or away. `fresh`: the row "New" stands over; `go`: the row at the top. `lost`: what it was left at isn't
 * among those loaded: earlier ones may have it. */
export function placeIn(o: { saved: Place; unread: boolean; ids: readonly string[]; rows: readonly string[]; says: (id: string) => boolean }): { fresh?: string; go?: { row: string; offset: number }; lost: boolean } {
  const { saved, ids, rows } = o;
  const last = ids.indexOf(saved.last);
  const seen = last < 0 ? Math.max(-1, ...(saved.also ?? []).map((id) => ids.indexOf(id))) : last;
  // (Steps alone are no news: whoever reads further up stays there.)
  const news = (o.unread || saved.more) && ids.slice(seen + 1).some(o.says);
  const at = new Map(ids.map((id, i) => [id, i]));
  if (news) {
    // Older than all that is loaded: every row is new.
    const fresh = rows.find((r) => (at.get(r) ?? -1) > seen);
    if (fresh) return { fresh, go: { row: fresh, offset: 0 }, lost: seen < 0 };
  }
  if (!saved.at) return { lost: false };
  if (rows.includes(saved.at.row)) return { go: saved.at, lost: false };
  const i = at.get(saved.at.row);
  if (i === undefined) return { lost: true };
  // Folded since: the line it went into, over it.
  const row = rows.findLast((r) => (at.get(r) ?? Infinity) < i) ?? rows[0];
  return { ...(row ? { go: { row, offset: 0 } } : {}), lost: false };
}

/** The furthest message seen, with these rows in sight. `end`: the list is at its end. */
export function seenIn(o: { was?: string; ids: readonly string[]; rows: readonly string[]; sight: ReadonlySet<string> | undefined; end: boolean }): string | undefined {
  const { ids, rows } = o;
  if (o.end) return ids.at(-1) ?? o.was;
  const shown = rows.flatMap((r, i) => (o.sight?.has(r) ? [i] : []));
  if (!shown.length) return o.was;
  // (Of the lowest one there may be no more than its edge.)
  const low = shown.length > 1 ? shown.at(-2)! : shown[0]!;
  // What a row has folded into it is seen with it.
  const next = rows[low + 1];
  const last = next === undefined ? ids.length - 1 : ids.indexOf(next) - 1;
  return last > (o.was ? ids.indexOf(o.was) : -1) ? ids[last] : o.was;
}

export function followPlace(o: {
  key: string;
  latest: ReturnType<typeof createLatest>;
  /** It had something new as it was opened. */
  unread: () => boolean;
  /** The chat has come as it is now. (Before that, what is held of it shows.) */
  ready: () => boolean;
  ids: () => readonly string[];
  rows: () => readonly string[];
  /** Words, not a step. */
  says: (id: string) => boolean;
  /** Which chat a message is of, on a page of several. */
  chatOf?: (id: string) => string;
  /** Fetches what came before, in the chat `id` is of; false when there is no more. */
  earlier: (id: string) => Promise<boolean>;
}) {
  /** The row "New" stands over. */
  const fresh = signal<string | undefined>(undefined);
  const saved = places[o.key];
  const { latest } = o;
  let left = false;
  /** It has its place: from now on what is in sight is read. */
  const settled = signal(!saved);
  /** The row it was sent to, until it is in sight. */
  const landing = signal<string | undefined>(undefined);
  let landed: ReturnType<typeof setTimeout> | undefined;
  let went: string | undefined;
  /** What was read of the part held here, before its Mac answers, counts; but "New" stays where it was put. */
  let seen: string | undefined = saved?.last;
  const find = () => untracked(() => placeIn({ saved: { ...saved!, last: fresh() ? saved!.last : seen! }, unread: o.unread(), ids: o.ids(), rows: o.rows(), says: o.says }));
  /** Where it was sent. */
  let aim: { row: string; offset: number } | undefined;
  /** (Below what floats over the list's top.) */
  const land = () => {
    if (!aim || left || latest.moved()) return;
    const index = untracked(o.rows).indexOf(aim.row);
    if (index >= 0) latest.list()?.scrollToIndex({ index, animated: false, viewOffset: untracked(latest.room).top - aim.offset });
  };
  // A header that floats is measured only once it is drawn, and may have grown a line since: to the same place, below it.
  const head = computed(() => latest.room().top);
  effect(() => {
    head();
    if (untracked(landing)) untracked(land);
  });
  /** (Never once the reader has moved it: they are where they want to be.) */
  const goTo = (p: ReturnType<typeof placeIn>) => {
    if (p.fresh) fresh.set(p.fresh);
    const to = p.go;
    if (!to || latest.moved() || went === `${to.row} ${to.offset}`) return;
    went = `${to.row} ${to.offset}`;
    landing.set(to.row);
    clearTimeout(landed);
    landed = setTimeout(() => landing.set(undefined), LAND_MS);
    aim = to;
    setTimeout(land, 0);
  };
  const settle = async () => {
    let p = find();
    for (let n = 0; p.lost && n < PAGES && !left && !latest.moved(); n++) {
      if (!(await o.earlier(p.fresh ? seen! : saved!.at!.row))) break;
      p = find();
    }
    if (left) return;
    // (Nowhere to be found, it was taken back on the Mac: the end, rather than all of the chat as new.)
    if (!p.lost) goTo(p);
    settled.set(true);
  };
  let settling = false;
  effect(() => {
    if (settling || !saved || !o.rows().length) return;
    if (o.ready()) {
      settling = true;
      untracked(() => void settle());
      return;
    }
    // From what is held, at once. (With news on its way it stays at the end, where that will begin.)
    const p = find();
    if (p.fresh ? !p.lost : !untracked(o.unread)) untracked(() => goTo(p));
  });
  effect(() => {
    const to = landing();
    if (to && latest.sight()?.has(to)) landing.set(undefined);
  });
  let at: Place["at"];
  let timer: ReturnType<typeof setTimeout> | undefined;
  effect(() => {
    const now = { ids: o.ids(), rows: o.rows(), sight: latest.sight(), end: !latest.away() };
    // (What the answer brings is read only once the chat has its place; before it, only on from what is known as read:
    // another Mac's part may have that.)
    if ((settled() || (!o.ready() && now.ids.includes(seen!))) && (!landing() || latest.moved()) && now.ids.length) seen = seenIn({ was: seen, ...now });
  });
  // (Measured as it rests: once the page goes there is no time to ask.)
  latest.onRest = () => {
    clearTimeout(timer);
    timer = setTimeout(() => void latest.list()?.measureScrollPosition().then((p) => {
      const row = p && untracked(o.rows)[p.index];
      at = row ? { row, offset: Math.round(p!.offset + untracked(latest.room).top) } : undefined;
    }).catch(() => {}), 150);
  };
  /** The last one seen of each other chat. */
  const others = () => {
    const { chatOf } = o;
    if (!chatOf) return [];
    const ids = untracked(o.ids);
    const last = new Map(ids.slice(0, ids.indexOf(seen!) + 1).map((id) => [chatOf(id), id]));
    last.delete(chatOf(seen!));
    return [...last.values()];
  };
  const save = () => {
    if (!seen) return;
    // Left before its Mac answered: as it was, unless the reader went somewhere in what is held.
    const waits = !untracked(settled);
    if (waits && !latest.moved()) return;
    const up = untracked(latest.away);
    const also = others();
    keep(o.key, { last: seen, ...(also.length ? { also } : {}), ...(up && at ? { at } : {}), ...((up && untracked(o.ids).at(-1) !== seen) || (waits && saved!.more && seen === saved!.last) ? { more: true as const } : {}) });
  };
  effect(() => {
    if (lifecycle() !== "active") untracked(save);
  });
  cleanup(() => {
    left = true;
    clearTimeout(timer);
    clearTimeout(landed);
    save();
  });
  return fresh;
}
