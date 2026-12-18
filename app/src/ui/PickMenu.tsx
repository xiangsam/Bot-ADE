// The composer's pull-downs (harness, project, model, effort, mode): a drawn menu, not the system's
// plain list. Each choice can say what it does under its name, sections have titles, and a note at
// the end explains the setting. The items are given as the system menus take them (separators,
// checked, disabled, submenu), so the same lists serve both.
import { Text, View, type JSX } from "nsh";
import { Menu, MenuItem, MenuSeparator, Submenu } from "nsh/base";
import type { ProviderId } from "../lib/core";
import { Icon, ProviderGlyph, type IconName } from "./Icon";
import { tint } from "./theme";

export interface PickItem {
  label?: string;
  type?: "separator";
  /** A line under the label: what choosing it does. */
  detail?: string;
  icon?: IconName;
  glyph?: ProviderId;
  checked?: boolean;
  disabled?: boolean;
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

const POPUP = "rounded-[12px] border border-border bg-popover-glass p-1 shadow-xl";
const ITEM =
  "group min-h-[30px] flex-row items-center gap-2.5 rounded-[7px] px-2 py-1 hover:bg-hover focus:bg-hover active:bg-pressed disabled:opacity-45 outline-none";

function Rows(props: { items: readonly (PickItem | null | undefined | false)[]; width: number }) {
  const rows = () => pickRows(props.items);
  // A column for the leading marks only when some row has one: plain lists stay flush.
  const lead = () => rows().some((r) => r.kind === "item" && (r.item.icon || r.item.glyph));
  return (
    <Each of={rows()} key="index">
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
            <Icon name={props.item.icon!} size={14} tint={tint("muted-foreground")} />
          </If>
        </View>
      </If>
      <View class="min-w-0 flex-1 gap-[1px]">
        <Text class="text-[13px] text-foreground" style={{ numberOfLines: 1 }}>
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
      when={props.item.submenu}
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
}): JSX.Element {
  const width = () => props.width ?? 300;
  return (
    <Menu
      placement={props.placement ?? "top"}
      align="start"
      offset={6}
      popupClass={POPUP}
      popupStyle={{ width: width() }}
      popupMacos={{ backdrop: { material: "popover", blending: "behindWindow" } }}
      popupStartingClass="opacity-0 translate-y-1"
      popupEndingClass="opacity-0"
      trigger={
        <View
          focusable
          role="button"
          accessibilityLabel={props.a11y}
          tooltip={props.tooltip}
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
      }
    >
      <Rows items={props.items()} width={width()} />
    </Menu>
  );
}
