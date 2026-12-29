// The phone's few controls, in the Mac app's tokens (theme.json): a page header, buttons, pills,
// a grouped list section and a row. Touch targets are at least 44 pt, as iOS asks.
import { Text, View } from "nsh";
import type { JSX } from "nsh";
import { Icon, type IconName } from "./Icon";
import { tapChoice } from "../platform/haptics";
import { pressClass } from "./motion";
import { tint, type ColorRole } from "./theme";

/** The top of a page, under the status bar: back, a title (and a line under it), actions. No line
 * ends it: what scrolls beneath fades out (ui/Fade.tsx). */
export function Header(props: { title: string; subtitle?: JSX.Element; onBack?: () => void; backLabel?: string; left?: JSX.Element; right?: JSX.Element }) {
  return (
    <View class="bg-background pt-[env(safe-area-inset-top)]">
      <View class="min-h-[52px] flex-row items-center gap-1 px-2">
        {props.left}
        <If when={props.onBack}>
          <IconButton icon="chevron-left" label={props.backLabel ?? "Back"} onPress={() => props.onBack?.()} />
        </If>
        <View class={`min-w-0 flex-1 ${props.onBack || props.left ? "" : "pl-3"}`}>
          <Text role="header" class="text-[17px] font-semibold text-foreground" style={{ numberOfLines: 1 }}>
            {props.title}
          </Text>
          {props.subtitle}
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
  const text = () => (kind() === "primary" ? "text-primary-foreground" : kind() === "destructive" ? "text-destructive-text" : "text-primary-text");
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
    props.selected ? "text-primary-foreground" : props.tone === "warning" ? "text-warning-text" : props.tone === "danger" ? "text-destructive-text" : props.tone === "info" ? "text-primary-text" : "text-muted-foreground";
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

const rowClass = "min-h-[50px] flex-row items-center gap-3 px-4 py-2";

/** A line that opens a page of its own; `value` is how it stands now. */
export function NavRow(props: { label: string; value?: string; dot?: ColorRole; onPress: () => void; last?: boolean }) {
  return (
    <View role="button" accessibilityLabel={[props.label, props.value].filter(Boolean).join(", ")} onPress={props.onPress} class={`${rowClass} active:bg-pressed ${props.last ? "" : "border-b border-line"}`}>
      <If when={props.dot}>
        <View class="h-[8px] w-[8px] rounded-full" style={{ backgroundColor: tint(props.dot!) }} />
      </If>
      <Text class="min-w-0 flex-1 text-[16px] text-foreground" style={{ numberOfLines: 1 }}>{props.label}</Text>
      <If when={props.value}>
        <Text class="text-[16px] text-muted-foreground">{props.value}</Text>
      </If>
      <Icon name="chevron-right" size={15} tint={tint("faint")} />
    </View>
  );
}

/** A line with a switch: the whole line turns it. Its label has to be enough; `note` only for what would surprise. */
export function SwitchRow(props: { label: string; note?: string; on: boolean; onChange: (on: boolean) => void; last?: boolean }) {
  const flip = () => {
    tapChoice();
    props.onChange(!props.on);
  };
  return (
    <View role="switch" accessibilityLabel={props.label} accessibilityState={{ checked: props.on }} onPress={flip} class={`${rowClass} active:bg-pressed ${props.last === false ? "border-b border-line" : ""}`}>
      <View class="min-w-0 flex-1">
        <Text class="text-[16px] text-foreground">{props.label}</Text>
        <If when={props.note}>
          <Text class="text-[13px] leading-[18px] text-muted-foreground">{props.note}</Text>
        </If>
      </View>
      <View class={`h-[31px] w-[51px] justify-center rounded-full p-[2px] transition-colors duration-[180ms] ${props.on ? "bg-primary" : "bg-selection"}`} style={{ pointerEvents: "none" }}>
        <View class={`h-[27px] w-[27px] rounded-full bg-white shadow-sm transition-transform duration-[180ms] motion-reduce:transition-none ${props.on ? "translate-x-[20px]" : ""}`} />
      </View>
    </View>
  );
}

/** The last line of a Section: something it does. */
export function ActionRow(props: { label: string; destructive?: boolean; onPress: () => void }) {
  return (
    <View role="button" accessibilityLabel={props.label} onPress={props.onPress} class="min-h-[44px] justify-center px-4 py-2.5 active:bg-pressed">
      <Text class={`text-[16px] ${props.destructive ? "text-destructive-text" : "text-primary-text"}`}>{props.label}</Text>
    </View>
  );
}

/** "sha256:9c1e…" as groups of four, easier to compare with the Mac's by eye. */
export const groupFingerprint = (fp: string) => {
  const hex = fp.replace(/^sha256:/, "");
  return (hex.match(/.{1,4}/g) ?? []).join(" ");
};
