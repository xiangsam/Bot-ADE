// Every list a control opens (a chevron, a ⋯): the composer's, Settings', a page's header. A drawn
// menu, not the system's plain list, which is for right-clicks and the menu bar. Each choice can say what it does under its name, sections have titles, and a note at
// the end explains the setting. The items are given as the system menus take them (separators,
// checked, disabled, submenu), so the same lists serve both.
import { windowState } from "nsh/desktop";
import { cleanup, computed, effect, keymap, Scroll, signal, Text, untracked, View, type JSX } from "nsh";
import { WHEEL_LINE } from "./motion";
import { Input, Menu, MenuItem, MenuSeparator, Submenu } from "nsh/base";
import type { ProviderId } from "../lib/core";
import { Icon, ProviderGlyph, type IconName } from "./Icon";
import { tint } from "./theme";
import { IconButton } from "./Button";
import { tip } from "./Tip";
import { tr } from "../lib/i18n";

export interface PickItem {
  /** What it is, when another may have the same label: a list that changes while open keeps them apart. */
  id?: string;
  label?: string;
  type?: "separator";
  /** A line under the label: what choosing it does. */
  detail?: string;
  icon?: IconName;
  glyph?: ProviderId;
  checked?: boolean;
  /** An amber dot before the check: something in it needs the user. */
  dot?: boolean;
  disabled?: boolean;
  /** Red, as a menu's Remove… is: last, after a separator. */
  destructive?: boolean;
  onSelect?: () => void;
  /** One of several that can be on at once: choosing it leaves the list open. */
  stay?: boolean;
  /** An action on the list itself (Other…, Refresh Model List): under it, past the scroll, whatever is typed. */
  always?: boolean;
  /** On a group's title: typing doesn't find the group by it ("On this Mac" is every project). */
  unsearched?: boolean;
  submenu?: readonly (PickItem | null | undefined | false)[];
  /** Ignored here (the system menus' own). */
  shortcut?: string;
  symbol?: string;
}

type Row = { kind: "item"; item: PickItem } | { kind: "title"; text: string } | { kind: "note"; text: string } | { kind: "sep" };

/** The list as rows: a label-only line (disabled, nothing to choose) heads its group when items
 * follow it, and is a note under them otherwise. */
export function pickRows(items: readonly (PickItem | null | undefined | false)[]): Row[] {
  const list = items.filter(Boolean) as PickItem[];
  const rows: Row[] = [];
  list.forEach((it, i) => {
    if (it.type === "separator") {
      if (rows.length && rows[rows.length - 1].kind !== "sep") rows.push({ kind: "sep" });
      return;
    }
    const inert = it.disabled && !it.onSelect && it.checked === undefined && !it.submenu;
    if (inert) {
      const next = list[i + 1];
      const heads = !!next && next.type !== "separator";
      rows.push(heads ? { kind: "title", text: it.label ?? "" } : { kind: "note", text: it.label ?? "" });
    } else rows.push({ kind: "item", item: it });
  });
  while (rows.length && rows[rows.length - 1].kind === "sep") rows.pop();
  return rows;
}

const inert = (it: PickItem) => !!it.disabled && !it.onSelect && it.checked === undefined && !it.submenu;
const choices = (items: readonly (PickItem | null | undefined | false)[]) => (items.filter(Boolean) as PickItem[]).filter((it) => it.type !== "separator" && !inert(it));

/** The items whose label, or the line under it, has `query`, or whose group's title starts a word with it ("codex", any case), each group's title kept
 * above its matches; notes and empty groups go. */
export function filterPicks(items: readonly (PickItem | null | undefined | false)[], query: string): PickItem[] {
  const q = query.trim().toLowerCase();
  const list = items.filter(Boolean) as PickItem[];
  if (!q) return list;
  const out: PickItem[] = [];
  let title: PickItem | null = null;
  let group = "";
  for (const it of list) {
    if (it.type === "separator") {
      title = null;
      group = "";
      continue;
    }
    if (inert(it)) {
      title = it;
      group = it.unsearched ? "" : (it.label ?? "").toLowerCase();
      continue;
    }
    if (!`${it.label ?? ""}\n${it.detail ?? ""}`.toLowerCase().includes(q) && !(q.length > 2 && group.split(/[\s·/]+/).some((w) => w.startsWith(q)))) continue;
    if (title) {
      if (out.length) out.push({ type: "separator" });
      out.push(title);
      title = null;
    }
    out.push(it);
  }
  return out;
}

const POPUP = "rounded-[12px] border border-border bg-popover-glass p-1 shadow-xl";
const ITEM =
  "group min-h-[30px] flex-row items-center gap-2.5 rounded-[7px] px-2 py-1 hover:bg-hover focus:bg-hover active:bg-pressed disabled:opacity-45 outline-none";

/** Each row keyed by what it is, not where: a list rebuilt while open (an update, a search) can
 * put a title where a choice was, and a row kept by place would still read it as a choice. */
function keyed(items: readonly (PickItem | null | undefined | false)[]) {
  const seen = new Map<string, number>();
  return pickRows(items).map((r) => {
    const what = r.kind === "item" ? `item:${r.item.id ?? r.item.label ?? ""}` : r.kind === "sep" ? "sep" : `${r.kind}:${r.text}`;
    const n = seen.get(what) ?? 0;
    seen.set(what, n + 1);
    return { ...r, key: `${what}#${n}` };
  });
}

/** `at`: the key of the row the field's Return would take. */
function Rows(props: { items: readonly (PickItem | null | undefined | false)[]; width: number; at?: string }) {
  const rows = computed(() => keyed(props.items));
  // (Both kept: every row reads them, and a long list would be made again for each of its rows.)
  // A column for the leading marks only when some row has one: plain lists stay flush.
  const lead = computed(() => rows().some((r) => r.kind === "item" && !!(r.item.icon || r.item.glyph)));
  return (
    <Each of={rows()} key={(r) => r.key}>
      {(r) =>
        r().kind === "sep" ? (
          <MenuSeparator class="mx-2 my-1 h-px bg-line" />
        ) : r().kind === "title" ? (
          <Text class="px-2 pb-0.5 pt-1.5 text-[11px] font-medium text-muted-foreground">{(r() as { text: string }).text}</Text>
        ) : r().kind === "note" ? (
          <Text class="px-2 pb-1 pt-1 text-[11px] leading-[15px] text-muted-foreground" style={{ maxWidth: props.width - 8 }}>
            {(r() as { text: string }).text}
          </Text>
        ) : (
          <Choice item={(r() as { item: PickItem }).item} lead={lead()} width={props.width} at={!!props.at && r().key === props.at} />
        )
      }
    </Each>
  );
}

function Face(props: { item: PickItem; lead: boolean; more?: boolean }) {
  return (
    <>
      <If when={props.lead}>
        <View class="w-[16px] items-center">
          <If when={props.item.glyph}>
            <ProviderGlyph provider={props.item.glyph!} size={13} active />
          </If>
          <If when={props.item.icon && !props.item.glyph}>
            <Icon name={props.item.icon!} size={14} tint={tint(props.item.destructive ? "destructive" : "muted-foreground")} />
          </If>
        </View>
      </If>
      <View class="min-w-0 flex-1 gap-[1px]">
        <Text class={`text-[13px] ${props.item.destructive ? "text-destructive" : "text-foreground"}`} style={{ numberOfLines: 1 }}>
          {props.item.label ?? ""}
        </Text>
        <If when={props.item.detail}>
          <Text class="text-[11px] leading-[14px] text-muted-foreground">{props.item.detail}</Text>
        </If>
      </View>
      <If when={props.item.dot}>
        <View class="h-[6px] w-[6px] rounded-full bg-warning" />
      </If>
      <View class="w-[14px] items-center">
        <If when={props.more} else={<If when={props.item.checked}><Icon name="check" size={12} weight={2.2} tint={tint("primary")} /></If>}>
          <Icon name="chevron-right" size={9} tint={tint("faint")} />
        </If>
      </View>
    </>
  );
}

function Choice(props: { item: PickItem; lead: boolean; width: number; at?: boolean }) {
  let me: any;
  effect(() => void (props.at && me?.reveal?.({ vertical: "nearest", animated: false })));
  return (
    <If
      when={props.item?.submenu}
      else={
        <MenuItem
          ref={(r: any) => (me = r)}
          class={`${ITEM} ${props.at ? "bg-hover" : ""}`}
          disabled={props.item.disabled}
          checked={props.item.checked === undefined ? undefined : props.item.checked}
          closeOnSelect={!props.item.stay}
          role={props.item.checked === undefined ? undefined : props.item.stay ? "menuitemcheckbox" : "menuitemradio"}
          accessibilityLabel={props.item.label}
          accessibilityDescription={props.item.dot ? tr("Needs you") : props.item.detail}
          onSelect={props.item.onSelect}
        >
          <Face item={props.item} lead={props.lead} />
        </MenuItem>
      }
    >
      <Submenu
        disabled={props.item.disabled}
        trigger={
          <View class={`${ITEM} ${props.at ? "bg-hover" : ""}`} accessibilityLabel={props.item.label}>
            <Face item={props.item} lead={props.lead} more />
          </View>
        }
      >
        {/* (The popup's own look comes from the menu it is in: only a width here.) */}
        <View style={{ width: Math.min(props.width, 240) - 10 }}>
          <Rows items={props.item.submenu!} width={Math.min(props.width, 240) - 10} />
        </View>
      </Submenu>
    </If>
  );
}

/** Rows drawn at once: a list of hundreds is typed into, not scrolled. */
const MOST = 100;
const isAlways = (it: PickItem | null | undefined | false) => !!it && !!it.always;
/** What a PickDown's popup holds, made on each opening. Its lists are kept here, not in PickDown: a
 * closed one then makes nothing while agents work. */
function Opened(props: { items: () => readonly (PickItem | null | undefined | false)[]; width: number; search?: boolean; searchLabel?: string; foot?: string; tall?: boolean; close: () => void }) {
  const query = signal("");
  const items = computed(() => props.items());
  // Once there, the field stays until the list closes: a choice that goes away mustn't take what is typed.
  let long = false;
  const searching = computed(() => props.search ?? (long ||= choices(items()).length > 10));
  const shown = computed(() => filterPicks(items().filter((it) => !isAlways(it)), query()));
  const drawn = computed(() => (shown().length > MOST ? shown().slice(0, MOST) : shown()));
  const tail = computed(() => items().filter(isAlways));
  // The field has the keys, so ↑ and ↓ are bound here: they move a mark, by the row's key (a list
  // that changes meanwhile never puts another under it). Typed and not moved, it is on the first match.
  const typing = signal(false);
  // In a window with much to draw, the menu takes the keys after the field asked for them: it asks again
  // until it has them (or the user went to a row themselves).
  let field: any;
  const asks = [30, 120, 300, 600].map((ms) => setTimeout(() => !untracked(typing) && untracked(moved) === null && field?.focus?.(), ms));
  cleanup(() => asks.forEach(clearTimeout));
  const moved = signal<string | null>(null);
  const stops = computed(() => {
    const of = (list: readonly (PickItem | null | undefined | false)[], pre: string) => keyed(list).flatMap((r) => (r.kind === "item" ? [{ key: `${pre}${r.key}`, item: r.item }] : []));
    return [...of(drawn(), ""), ...of(tail(), "tail/")];
  });
  const at = computed(() => {
    const m = moved();
    if (m !== null) return stops().find((s) => s.key === m);
    const first = stops()[0];
    return query().trim() && first && !first.key.startsWith("tail/") ? first : undefined;
  });
  const move = (d: 1 | -1) => {
    const list = stops().filter((s) => !s.item.disabled || s.key === at()?.key);
    const i = list.findIndex((s) => s.key === at()?.key);
    const to = i < 0 ? (d > 0 ? 0 : list.length - 1) : Math.max(0, Math.min(list.length - 1, i + d));
    if (list[to]) moved.set(list[to].key);
  };
  effect(() => {
    if (!searching() || !typing()) return;
    return keymap.bind({ down: () => move(1), up: () => move(-1) }, { when: "always" });
  });
  /** Return in the field: the row marked, and nothing when it can't be chosen (never the next in its place). */
  const take = () => {
    const it = at()?.item;
    if (!it?.onSelect || it.disabled) return;
    if (!it.stay) props.close();
    it.onSelect();
  };
  const Foot = () => (
    <If when={props.foot}>
      <MenuSeparator class="mx-2 my-1 h-px bg-line" />
      <Text class="px-2 pb-1 pt-0.5 text-[11px] leading-[15px] text-muted-foreground" style={{ maxWidth: props.width - 8 }}>{props.foot!}</Text>
    </If>
  );
  return (
    <If when={searching()} else={<><Rows items={items()} width={props.width} /><Foot /></>}>
      <View class="mx-1 mb-1 mt-0.5 h-[28px] flex-row items-center gap-1.5 rounded-[7px] bg-field px-2">
        <Icon name="search" size={12} tint={tint("muted-foreground")} />
        <Input
          ref={(r: any) => (field = r)}
          value={query()}
          onChange={({ value }) => (query.set(value), moved.set(null))}
          onFocus={() => typing.set(true)}
          onBlur={() => typing.set(false)}
          onSubmit={take}
          submitBehavior="submit"
          autoFocus
          placeholder={props.searchLabel ?? tr("Filter")}
          accessibilityLabel={props.searchLabel ?? tr("Filter")}
          class="min-w-0 flex-1 text-[12px] text-foreground"
        />
      </View>
      {/* A long list scrolls under the field, which stays put. */}
      <Scroll wheelLineHeight={WHEEL_LINE} style={{ maxHeight: props.tall ? Math.max(260, Math.min(620, (windowState()?.contentBounds.size.height ?? 820) - 420)) : 340 }}>
        <If when={choices(shown()).length > 0} else={<Text class="px-2 py-2 text-[12px] text-muted-foreground">{tr("No matches")}</Text>}>
          <Rows items={drawn()} width={props.width} at={typing() ? at()?.key : undefined} />
        </If>
        <If when={shown().length > MOST}>
          <Text class="px-2 py-1.5 text-[11px] text-faint">{tr("%{n} more: type to find one", { n: choices(shown()).length - choices(drawn()).length })}</Text>
        </If>
      </Scroll>
      <Foot />
      <If when={tail().length}>
        <MenuSeparator class="mx-2 my-1 h-px bg-line" />
        <Rows items={tail()} width={props.width} at={typing() && at()?.key.startsWith("tail/") ? at()!.key.slice(5) : undefined} />
      </If>
    </If>
  );
}

/** A control that opens a drawn list of `items` (made on each opening). */
export function PickDown(props: {
  label: string;
  a11y: string;
  items: () => readonly (PickItem | null | undefined | false)[];
  glyph?: ProviderId;
  icon?: IconName;
  tooltip?: string;
  keep?: boolean;
  /** Its words in the accent: it is set to something other than usual (a filter that is on). */
  on?: boolean;
  /** At a row's trailing edge: the chevron lines up with the rows above and below, and the list opens under it. */
  flush?: boolean;
  /** The popup's width; long names wrap their detail line. */
  width?: number;
  placement?: "top" | "bottom";
  /** Which edge of the trigger the popup lines up with: "end" near a row's trailing edge. */
  align?: "start" | "end";
  /** A filter field over the list: by default when it has more than ten choices. */
  search?: boolean;
  /** The filter field's placeholder. */
  searchLabel?: string;
  /** A line that stays under the list, typed in or not: why some can't be chosen. */
  foot?: string;
  /** As much of the list as the window has room for (under a trigger near its top), not a short one that scrolls. */
  tall?: boolean;
  /** As it opens: what it lists is asked for again. */
  onOpen?: () => void;
  /** What opens it, in place of the pill (a toolbar's icon button). */
  trigger?: JSX.Element;
}): JSX.Element {
  const width = () => props.width ?? 240;
  const open = signal(false);
  return (
    <Menu
      placement={props.placement ?? (props.flush ? "bottom" : "top")}
      align={props.align ?? (props.flush ? "end" : "start")}
      offset={6}
      popupClass={POPUP}
      popupStyle={{ width: width() }}
      popupMacos={{ backdrop: { material: "popover", blending: "behindWindow" } }}
      popupStartingClass="opacity-0 translate-y-1"
      popupEndingClass="opacity-0"
      open={open()}
      onOpenChange={(e) => {
        if (e.open) props.onOpen?.();
        open.set(e.open);
      }}
      trigger={
        props.trigger ?? (
        <View
          focusable
          role="button"
          accessibilityLabel={props.a11y}
          tooltip={tip(open() ? undefined : props.tooltip)}
          class={`${props.flush ? "-mr-2 " : ""}h-[26px] ${props.keep || !props.label ? "shrink-0" : "min-w-[56px] shrink"} max-w-[200px] flex-row items-center gap-1.5 rounded-[7px] px-2 hover:bg-hover active:bg-pressed aria-expanded:bg-selection focus-visible:outline-2 focus-visible:outline-ring`}
        >
          <If when={props.glyph}>
            <ProviderGlyph provider={props.glyph!} size={12} active />
          </If>
          <If when={props.icon}>
            <Icon name={props.icon!} size={13} tint={tint("muted-foreground")} />
          </If>
          <If when={props.label}>
            <Text class={`shrink text-[12px] ${props.on ? "font-medium text-primary" : "text-muted-foreground"}`} style={{ numberOfLines: 1 }}>
              {props.label}
            </Text>
          </If>
          <Icon name="chevron-down" size={9} tint={tint("faint")} />
        </View>
        )
      }
    >
      <Opened items={props.items} width={width()} search={props.search} searchLabel={props.searchLabel} foot={props.foot} tall={props.tall} close={() => open.set(false)} />
    </Menu>
  );
}

/** The same from an icon alone (a ⋯). */
export function PickIcon(props: {
  icon: IconName;
  label: string;
  items: () => readonly (PickItem | null | undefined | false)[];
  size?: "small";
  disabled?: boolean;
  width?: number;
  /** As IconButton's: what VoiceOver says, and the green dot (something it controls is running). */
  a11y?: string;
  dot?: boolean;
  /** "start" for one at the left of what it belongs to. */
  align?: "start" | "end";
  onOpen?: () => void;
}): JSX.Element {
  const small = () => props.size === "small";
  return (
    <If when={!props.disabled} else={<IconButton icon={props.icon} label={props.label} size={props.size} tone="muted" disabled onPress={() => {}} />}>
      <PickDown
        label=""
        a11y={props.a11y ?? props.label}
        placement="bottom"
        onOpen={props.onOpen}
        align={props.align ?? "end"}
        width={props.width}
        items={props.items}
        trigger={
          <View
            focusable
            role="button"
            accessibilityLabel={props.a11y ?? props.label}
            tooltip={tip(props.label)}
            class={`${small() ? "h-[24px] w-[24px]" : "h-[28px] w-[28px]"} items-center justify-center rounded-[6px] hover:bg-hover active:bg-pressed aria-expanded:bg-selection focus-visible:outline-2 focus-visible:outline-ring`}
          >
            <Icon name={props.icon} size={small() ? 14 : 16} tint={tint("muted-foreground")} weight={1.7} />
            <If when={props.dot}>
              <View class="absolute right-[2px] top-[2px] h-[7.5px] w-[7.5px] rounded-full border-[1.5px] border-background bg-success" />
            </If>
          </View>
        }
      />
    </If>
  );
}
