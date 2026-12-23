// The composer's pull-downs (harness, project, model, effort, mode): a drawn menu, not the system's
// plain list. Each choice can say what it does under its name, sections have titles, and a note at
// the end explains the setting. The items are given as the system menus take them (separators,
// checked, disabled, submenu), so the same lists serve both.
import { Scroll, signal, Text, View, type JSX } from "nsh";
import { WHEEL_LINE } from "./motion";
import { Input, Menu, MenuItem, MenuSeparator, Submenu } from "nsh/base";
import type { ProviderId } from "../lib/core";
import { Icon, ProviderGlyph, type IconName } from "./Icon";
import { tint } from "./theme";
import { tip } from "./Tip";

export interface PickItem {
  label?: string;
  type?: "separator";
  /** A line under the label: what choosing it does. */
  detail?: string;
  icon?: IconName;
  glyph?: ProviderId;
  checked?: boolean;
  disabled?: boolean;
  /** Red, as a menu's Remove… is: last, after a separator. */
  destructive?: boolean;
  onSelect?: () => void;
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

/** The items whose label has `query` (any case), each group's title kept above its matches; notes
 * and empty groups go. */
export function filterPicks(items: readonly (PickItem | null | undefined | false)[], query: string): PickItem[] {
  const q = query.trim().toLowerCase();
  const list = items.filter(Boolean) as PickItem[];
  if (!q) return list;
  const out: PickItem[] = [];
  let title: PickItem | null = null;
  for (const it of list) {
    if (it.type === "separator") {
      title = null;
      continue;
    }
    if (inert(it)) {
      title = it;
      continue;
    }
    if (!(it.label ?? "").toLowerCase().includes(q)) continue;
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

function Rows(props: { items: readonly (PickItem | null | undefined | false)[]; width: number }) {
  // Each row keyed by what it is, not where: a list rebuilt while open (an update, a search) can
  // put a title where a choice was, and a row kept by place would still read it as a choice.
  const rows = () => {
    const seen = new Map<string, number>();
    return pickRows(props.items).map((r) => {
      const what = r.kind === "item" ? `item:${r.item.label ?? ""}` : r.kind === "sep" ? "sep" : `${r.kind}:${r.text}`;
      const n = seen.get(what) ?? 0;
      seen.set(what, n + 1);
      return { ...r, key: `${what}#${n}` };
    });
  };
  // A column for the leading marks only when some row has one: plain lists stay flush.
  const lead = () => rows().some((r) => r.kind === "item" && (r.item.icon || r.item.glyph));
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
          <Choice item={(r() as { item: PickItem }).item} lead={lead()} width={props.width} />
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
      <View class="w-[14px] items-center">
        <If when={props.more} else={<If when={props.item.checked}><Icon name="check" size={12} weight={2.2} tint={tint("primary")} /></If>}>
          <Icon name="chevron-right" size={9} tint={tint("faint")} />
        </If>
      </View>
    </>
  );
}

function Choice(props: { item: PickItem; lead: boolean; width: number }) {
  return (
    <If
      when={props.item?.submenu}
      else={
        <MenuItem
          class={ITEM}
          disabled={props.item.disabled}
          checked={props.item.checked === undefined ? undefined : props.item.checked}
          role={props.item.checked === undefined ? undefined : "menuitemradio"}
          accessibilityLabel={props.item.label}
          accessibilityDescription={props.item.detail}
          onSelect={props.item.onSelect}
        >
          <Face item={props.item} lead={props.lead} />
        </MenuItem>
      }
    >
      <Submenu
        disabled={props.item.disabled}
        trigger={
          <View class={ITEM} accessibilityLabel={props.item.label}>
            <Face item={props.item} lead={props.lead} more />
          </View>
        }
      >
        <View class={POPUP} style={{ width: props.width }}>
          <Rows items={props.item.submenu!} width={props.width} />
        </View>
      </Submenu>
    </If>
  );
}

/** A pull-down of the composer's footer that opens a drawn menu of `items` (made on each opening). */
/** Rows drawn at once: a list of hundreds is typed into, not scrolled. */
const MOST = 100;
export function PickDown(props: {
  label: string;
  a11y: string;
  items: () => readonly (PickItem | null | undefined | false)[];
  glyph?: ProviderId;
  icon?: IconName;
  tooltip?: string;
  keep?: boolean;
  /** The popup's width; long names wrap their detail line. */
  width?: number;
  placement?: "top" | "bottom";
  /** Which edge of the trigger the popup lines up with: "end" near a row's trailing edge. */
  align?: "start" | "end";
  /** A filter field over the list: by default when it has more than ten choices. */
  search?: boolean;
  /** The filter field's placeholder. */
  searchLabel?: string;
  /** What opens it, in place of the pill (a toolbar's icon button). */
  trigger?: JSX.Element;
}): JSX.Element {
  const width = () => props.width ?? 240;
  const query = signal("");
  const searching = () => props.search ?? choices(props.items()).length > 10;
  const shown = () => filterPicks(props.items(), query());
  return (
    <Menu
      placement={props.placement ?? "top"}
      align={props.align ?? "start"}
      offset={6}
      popupClass={POPUP}
      popupStyle={{ width: width() }}
      popupMacos={{ backdrop: { material: "popover", blending: "behindWindow" } }}
      popupStartingClass="opacity-0 translate-y-1"
      popupEndingClass="opacity-0"
      onOpenChange={(e) => e.open && query.set("")}
      trigger={
        props.trigger ?? (
        <View
          focusable
          role="button"
          accessibilityLabel={props.a11y}
          tooltip={tip(props.tooltip)}
          class={`h-[26px] ${props.keep || !props.label ? "shrink-0" : "min-w-[56px] shrink"} max-w-[200px] flex-row items-center gap-1.5 rounded-[7px] px-2 hover:bg-hover active:bg-pressed aria-expanded:bg-selection focus-visible:outline-2 focus-visible:outline-ring`}
        >
          <If when={props.glyph}>
            <ProviderGlyph provider={props.glyph!} size={12} active />
          </If>
          <If when={props.icon}>
            <Icon name={props.icon!} size={13} tint={tint("muted-foreground")} />
          </If>
          <If when={props.label}>
            <Text class="shrink text-[12px] text-muted-foreground" style={{ numberOfLines: 1 }}>
              {props.label}
            </Text>
          </If>
          <Icon name="chevron-down" size={9} tint={tint("faint")} />
        </View>
        )
      }
    >
      <If when={searching()} else={<Rows items={props.items()} width={width()} />}>
        <View class="mx-1 mb-1 mt-0.5 h-[28px] flex-row items-center gap-1.5 rounded-[7px] bg-field px-2">
          <Icon name="search" size={12} tint={tint("muted-foreground")} />
          <Input
            value={query()}
            onChange={({ value }) => query.set(value)}
            autoFocus
            placeholder={props.searchLabel ?? "Filter"}
            accessibilityLabel={props.searchLabel ?? "Filter"}
            class="min-w-0 flex-1 text-[12px] text-foreground"
          />
        </View>
        {/* A long list scrolls under the field, which stays put. */}
        <Scroll wheelLineHeight={WHEEL_LINE} class="max-h-[340px]">
          <If when={choices(shown()).length > 0} else={<Text class="px-2 py-2 text-[12px] text-muted-foreground">No matches</Text>}>
            <Rows items={shown().length > MOST ? shown().slice(0, MOST) : shown()} width={width()} />
          </If>
          <If when={shown().length > MOST}>
            <Text class="px-2 py-1.5 text-[11px] text-faint">{`${choices(shown()).length - choices(shown().slice(0, MOST)).length} more: type to find one`}</Text>
          </If>
        </Scroll>
      </If>
    </Menu>
  );
}
