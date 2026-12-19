// Settings' grouped inset forms, as System Settings draws them: a pane's title with its main action,
// then groups of rows on a card, hairlines between. A row's detail line is live data (a path, a
// version, a status), never an explanation: what prevents a mistake goes in its `help` tooltip.
import { Text, View, type JSX } from "nsh";
import { Icon } from "./Icon";
import { tint } from "./theme";
import { tip } from "./Tip";

/** The pane's title, with its main action ("Add Machine…") at the trailing edge. It drags the window. */
export function PaneHeader(props: { title: string; children?: JSX.Element }) {
  return (
    <View class="h-[28px] flex-row items-center gap-3 px-1" desktop={{ windowDrag: true }}>
      <Text role="header" class="min-w-0 flex-1 text-[15px] font-semibold text-foreground" style={{ numberOfLines: 1 }}>
        {props.title}
      </Text>
      {props.children}
    </View>
  );
}

/** A small info mark whose tooltip (and VoiceOver label) is the one sentence worth keeping. */
export function Help(props: { text: string }) {
  return (
    <View accessible role="image" accessibilityLabel={props.text} tooltip={tip(props.text)} class="h-[14px] w-[14px] items-center justify-center">
      <Icon name="info" size={13} tint={tint("faint")} />
    </View>
  );
}

/** A grouped inset form: an optional title (with a glyph, a help mark and quiet trailing text), then
 * rows on a card. */
export function Group(props: { title?: string; icon?: JSX.Element; trailing?: string; help?: string; a11y?: string; children: JSX.Element }) {
  return (
    <View class="gap-1.5" accessibilityLabel={props.a11y}>
      <If when={props.title}>
        <View class="h-[18px] flex-row items-center gap-1.5 px-1">
          <If when={props.icon}>{props.icon}</If>
          <Text class="min-w-0 shrink text-[12px] font-semibold text-muted-foreground" style={{ numberOfLines: 1 }}>
            {props.title}
          </Text>
          <If when={props.help}>
            <Help text={props.help!} />
          </If>
          <View class="flex-1" />
          <If when={props.trailing}>
            <Text class="text-[11px] text-faint" style={{ numberOfLines: 1 }}>
              {props.trailing}
            </Text>
          </If>
        </View>
      </If>
      <View class="overflow-hidden rounded-[10px] border border-line bg-card">{props.children}</View>
    </View>
  );
}

/** One row: the label (and its live detail) on the left, its control on the right. */
export function Row(props: {
  label: string;
  /** Live data under the label: one line, or several. */
  detail?: string | string[];
  /** A status dot before the first detail line (a `bg-` class). */
  dot?: string;
  warn?: string;
  /** The sentence that prevents a mistake, as a tooltip on an info mark beside the label. */
  help?: string;
  /** Under the label, in place of a detail: a small inline action. */
  accessory?: JSX.Element;
  last?: boolean;
  disabled?: boolean;
  children?: JSX.Element;
}) {
  const lines = () => (props.detail === undefined ? [] : (Array.isArray(props.detail) ? props.detail : [props.detail]).filter(Boolean));
  return (
    <View class={`min-h-[40px] flex-row items-center gap-3 px-3.5 py-[7px] ${props.last ? "" : "border-b border-line"}`}>
      {/* A disabled row greys as a whole, as macOS settings do. */}
      <View class={`min-w-0 flex-1 gap-0.5 ${props.disabled ? "opacity-50" : ""}`}>
        <View class="flex-row items-center gap-1.5">
          <Text class="min-w-0 shrink text-[13px] text-foreground" style={{ numberOfLines: 1 }}>
            {props.label}
          </Text>
          <If when={props.help}>
            <Help text={props.help!} />
          </If>
        </View>
        <Each of={lines()} key="index">
          {(line, i) => (
            <View class="flex-row items-center gap-1.5">
              <If when={props.dot && i() === 0}>
                <View class={`h-[6px] w-[6px] rounded-full ${props.dot}`} />
              </If>
              <Text class="min-w-0 shrink text-[11px] text-muted-foreground" style={{ numberOfLines: 2 }}>
                {line()}
              </Text>
            </View>
          )}
        </Each>
        <If when={props.warn}>
          <Text class="text-[11px] leading-[15px] text-destructive" style={{ numberOfLines: 3 }}>
            {props.warn}
          </Text>
        </If>
        <If when={props.accessory}>{props.accessory}</If>
      </View>
      {props.children}
    </View>
  );
}

/** A value at a row's trailing edge, quiet and selectable as data ("sha256:9c1e5a7b"). */
export function Value(props: { text: string; mono?: boolean }) {
  return (
    <Text class={`shrink text-[12px] text-muted-foreground ${props.mono ? "font-mono" : ""}`} style={{ numberOfLines: 1 }}>
      {props.text}
    </Text>
  );
}

/** A row that shows or hides the rows after it ("Details"), collapsed by default. */
export function DisclosureRow(props: { label: string; a11y?: string; open: boolean; onToggle: () => void; last?: boolean }) {
  return (
    <View
      role="button"
      focusable
      accessibilityLabel={props.a11y ?? props.label}
      accessibilityState={{ expanded: props.open }}
      onPress={props.onToggle}
      class={`min-h-[34px] flex-row items-center gap-1.5 px-3.5 hover:bg-hover active:bg-pressed focus-visible:outline-2 focus-visible:outline-ring ${props.last ? "" : "border-b border-line"}`}
    >
      <Text class="flex-1 text-[13px] text-muted-foreground">{props.label}</Text>
      <Icon name={props.open ? "chevron-down" : "chevron-right"} size={9} tint={tint("faint")} />
    </View>
  );
}

/** A group's one quiet line when it has nothing to list ("No paired phones"). */
export function EmptyRow(props: { text: string }) {
  return (
    <View class="min-h-[40px] flex-row items-center px-3.5">
      <Text class="text-[13px] text-faint">{props.text}</Text>
    </View>
  );
}
