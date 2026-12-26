// The phone's few controls, in the Mac app's tokens (theme.json): a page header, buttons, pills,
// a grouped list section and a row. Touch targets are at least 44 pt, as iOS asks.
import { Text, View } from "nsh";
import type { JSX } from "nsh";
import { Icon, type IconName } from "./Icon";
import { wide } from "./layout";
import { pressClass } from "./motion";
import { tint, type ColorRole } from "./theme";

/** The top of a page, under the status bar: back, a title (and a line under it), actions. On a wide
 * window no line under it: the one beside the list is enough. */
export function Header(props: { title: string; subtitle?: string; onBack?: () => void; backLabel?: string; right?: JSX.Element; large?: boolean }) {
  return (
    <View class={`pt-[env(safe-area-inset-top)] bg-background ${wide() ? "" : "border-b border-line"}`}>
      <View class="min-h-[48px] flex-row items-center gap-1 px-2">
        <If when={props.onBack}>
          <IconButton icon="chevron-left" label={props.backLabel ?? "Back"} onPress={() => props.onBack?.()} />
        </If>
        <View class={`min-w-0 flex-1 ${props.onBack ? "" : "pl-2"}`}>
          <Text role="header" class={`${props.large ? "text-[28px] font-bold" : "text-[17px] font-semibold"} text-foreground`} style={{ numberOfLines: 1 }}>
            {props.title}
          </Text>
          <If when={props.subtitle}>
            <Text class="text-[12px] text-muted-foreground" style={{ numberOfLines: 1 }}>
              {props.subtitle}
            </Text>
          </If>
        </View>
        {props.right}
      </View>
    </View>
  );
}

export function IconButton(props: { icon: IconName; label: string; onPress: () => void; tone?: ColorRole; disabled?: boolean }) {
  return (
    <View
      role="button"
      accessibilityLabel={props.label}
      accessibilityState={{ disabled: !!props.disabled }}
      onPress={() => !props.disabled && props.onPress()}
      class={`h-[44px] w-[44px] items-center justify-center rounded-full active:bg-pressed ${props.disabled ? "opacity-40" : ""}`}
    >
      <Icon name={props.icon} size={22} tint={tint(props.tone ?? "primary")} />
    </View>
  );
}

export function Button(props: { label: string; onPress: () => void; kind?: "primary" | "secondary" | "destructive" | "plain"; disabled?: boolean; busy?: boolean; icon?: IconName }) {
  const kind = () => props.kind ?? "primary";
  const box = () =>
    kind() === "primary" ? "bg-primary" : kind() === "destructive" ? "bg-danger-tint" : kind() === "secondary" ? "bg-secondary" : "";
  const text = () => (kind() === "primary" ? "text-primary-foreground" : kind() === "destructive" ? "text-destructive" : "text-primary");
  const off = () => !!props.disabled || !!props.busy;
  return (
    <View
      role="button"
      accessibilityLabel={props.label}
      accessibilityState={{ disabled: off(), busy: !!props.busy }}
      onPress={() => !off() && props.onPress()}
      class={`min-h-[50px] flex-row items-center justify-center gap-2 rounded-[14px] px-5 ${box()} ${pressClass} ${off() ? "opacity-50" : ""}`}
    >
      <If when={props.icon}>
        <Icon name={props.icon!} size={18} tint={tint(kind() === "primary" ? "primary-foreground" : kind() === "destructive" ? "destructive" : "primary")} />
      </If>
      <Text class={`text-[17px] font-semibold ${text()}`}>{props.busy ? `${props.label}…` : props.label}</Text>
    </View>
  );
}

/** A small capsule: a chip in the composer, a state, a tag. */
export function Pill(props: { text: string; tone?: "plain" | "info" | "warning" | "success" | "danger"; selected?: boolean; onPress?: () => void; label?: string }) {
  const bg = () =>
    props.selected
      ? "bg-primary"
      : props.tone === "info"
        ? "bg-info-tint"
        : props.tone === "warning"
          ? "bg-warning-tint"
          : props.tone === "success"
            ? "bg-success-tint"
            : props.tone === "danger"
              ? "bg-danger-tint"
              : props.onPress
                ? "bg-selection"
                : "bg-secondary";
  const fg = () =>
    props.selected ? "text-primary-foreground" : props.tone === "warning" ? "text-warning-text" : props.tone === "danger" ? "text-destructive" : props.tone === "info" ? "text-primary" : "text-muted-foreground";
  return (
    <View
      role={props.onPress ? "button" : undefined}
      accessibilityLabel={props.label ?? props.text}
      accessibilityState={props.onPress ? { selected: !!props.selected } : undefined}
      onPress={props.onPress}
      class={`${props.onPress ? "min-h-[34px] px-3.5" : "h-[22px] px-2.5"} flex-row items-center justify-center rounded-full ${bg()}`}
    >
      <Text class={`${props.onPress ? "text-[14px]" : "text-[12px]"} font-medium ${fg()}`} style={{ numberOfLines: 1 }}>
        {props.text}
      </Text>
    </View>
  );
}

/** An inset grouped section, as iOS Settings lays them out. */
export function Section(props: { title?: string; footer?: string; children: JSX.Element; label?: string; /** The title is a name: kept as it is written. */ named?: boolean }) {
  return (
    <View class="gap-1.5 px-4">
      <If when={props.title}>
        <Text role="header" class={`px-3 pt-4 font-medium ${props.named ? "text-[15px] text-foreground" : "text-[13px] uppercase text-muted-foreground"}`}>
          {props.title}
        </Text>
      </If>
      <View accessibilityLabel={props.label} class="overflow-hidden rounded-[12px] bg-card border border-line">
        {props.children}
      </View>
      <If when={props.footer}>
        <Text class="px-3 text-[13px] leading-[18px] text-muted-foreground">{props.footer}</Text>
      </If>
    </View>
  );
}

/** One line of a Section: a label and its value. */
export function InfoRow(props: { label: string; value: string; mono?: boolean; last?: boolean; note?: string }) {
  return (
    <View class={`min-h-[44px] justify-center gap-0.5 px-4 py-2.5 ${props.last ? "" : "border-b border-line"}`}>
      <Text class="text-[13px] text-muted-foreground">{props.label}</Text>
      <Text class={`${props.mono ? "font-mono text-[13px]" : "text-[16px]"} text-foreground`}>
        {props.value}
      </Text>
      <If when={props.note}>
        <Text class="text-[13px] leading-[18px] text-muted-foreground">{props.note}</Text>
      </If>
    </View>
  );
}

/** The last line of a Section: something it does. */
export function ActionRow(props: { label: string; destructive?: boolean; onPress: () => void }) {
  return (
    <View role="button" accessibilityLabel={props.label} onPress={props.onPress} class="min-h-[44px] justify-center px-4 py-2.5 active:bg-pressed">
      <Text class={`text-[16px] ${props.destructive ? "text-destructive" : "text-primary"}`}>{props.label}</Text>
    </View>
  );
}

/** "sha256:9c1e…" as groups of four, easier to compare with the Mac's by eye. */
export const groupFingerprint = (fp: string) => {
  const hex = fp.replace(/^sha256:/, "");
  return (hex.match(/.{1,4}/g) ?? []).join(" ");
};
