// Settings' grouped inset forms, as System Settings draws them: rows on a card, hairlines between.
import { Text, View, type JSX } from "nsh";

/** A grouped inset form: rows on a card, hairlines between them, an optional footnote below. */
export function Group(props: { title?: string; footnote?: string; children: JSX.Element }) {
  return (
    <View class="gap-1.5">
      <If when={props.title}>
        <Text class="px-1 text-[12px] font-semibold text-muted-foreground">{props.title}</Text>
      </If>
      <View class="overflow-hidden rounded-[10px] border border-line bg-card">{props.children}</View>
      <If when={props.footnote}>
        <Text class="px-1 text-[11px] leading-[15px] text-muted-foreground">{props.footnote}</Text>
      </If>
    </View>
  );
}

/** One row: the label on the left, its control on the right. */
export function Row(props: { label: string; detail?: string; warn?: string; last?: boolean; disabled?: boolean; children: JSX.Element }) {
  return (
    <View class={`min-h-[40px] flex-row items-center gap-3 px-3.5 py-1.5 ${props.last ? "" : "border-b border-line"}`}>
      {/* A disabled row greys as a whole, as macOS settings do. */}
      <View class={`flex-1 gap-0.5 ${props.disabled ? "opacity-50" : ""}`}>
        <Text class="text-[13px] text-foreground">{props.label}</Text>
        <If when={props.detail}>
          <Text class="text-[11px] text-muted-foreground" style={{ numberOfLines: 2 }}>
            {props.detail}
          </Text>
        </If>
        <If when={props.warn}>
          <Text class="text-[11px] text-destructive" style={{ numberOfLines: 2 }}>
            {props.warn}
          </Text>
        </If>
      </View>
      {props.children}
    </View>
  );
}
