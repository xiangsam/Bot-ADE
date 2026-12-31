// The phone's few controls, in the Mac app's tokens (theme.json): a page header, buttons, pills,
// a grouped list section and a row. Touch targets are at least 44 pt, as iOS asks.
import { Text, View } from "nsh";
import type { JSX } from "nsh";
import { Icon, type IconName } from "./Icon";
import { tapChoice } from "../platform/haptics";
import { pressClass } from "./motion";
import { tint, type ColorRole } from "./theme";
import { type } from "./type";
import { discStyle, glass } from "./glass";

/** The top of a page, under the status bar: back, a title (and a line under it), actions. No line
 * ends it: what scrolls beneath fades out (ui/Fade.tsx). */
export function Header(props: { title: string; subtitle?: JSX.Element; onBack?: () => void; backLabel?: string; left?: JSX.Element; right?: JSX.Element; over?: boolean }) {
  return (
    <View class={`${props.over && glass() ? "" : "bg-background"} pt-[env(safe-area-inset-top)]`}>
      <View class={`min-h-[52px] flex-row items-center ${glass() ? "gap-3 px-4" : "gap-1 px-2"}`}>
        {props.left}
        <If when={props.onBack}>
          <IconButton glass icon="chevron-left" label={props.backLabel ?? "Back"} onPress={() => props.onBack?.()} />
        </If>
        <View class={`min-w-0 flex-1 ${props.onBack || props.left || glass() ? "" : "pl-3"}`}>
          <Text role="header" class={`${type.headline} text-foreground`} style={{ numberOfLines: 1 }}>
            {props.title}
          </Text>
          {props.subtitle}
        </View>
        {props.right}
      </View>
    </View>
  );
}

/** `glass`: it floats over a page, by itself; in the glass style it is then a disc of it. */
export function IconButton(props: { icon: IconName; label: string; onPress: () => void; tone?: ColorRole; disabled?: boolean; glass?: boolean }) {
  const disc = () => !!props.glass && glass();
  return (
    <View
      role="button"
      accessibilityLabel={props.label}
      accessibilityState={{ disabled: !!props.disabled }}
      onPress={() => !props.disabled && props.onPress()}
      class={`h-[44px] w-[44px] items-center justify-center rounded-full ${props.disabled ? "opacity-40" : disc() ? "" : "hover:bg-hover active:bg-pressed"}`}
      style={disc() ? discStyle() : undefined}
    >
      <Icon name={props.icon} size={22} tint={tint(props.tone ?? (glass() ? "foreground" : "primary"))} />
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
        <Icon name={props.icon!} size={16} tint={tint(kind() === "primary" ? "primary-foreground" : kind() === "destructive" ? "destructive" : "primary")} />
      </If>
      <Text class={`${type.headline} text-center ${text()}`}>{props.busy ? `${props.label}…` : props.label}</Text>
    </View>
  );
}

/** A capsule one chooses by pressing: which of several gets the words. */
export function Pill(props: { text: string; label?: string; selected?: boolean; onPress: () => void }) {
  return (
    <View role="button" accessibilityLabel={props.label ?? props.text} accessibilityState={{ selected: !!props.selected }} onPress={props.onPress} hitSlop={{ top: 4, bottom: 4 }} class={`min-h-[36px] flex-row items-center justify-center rounded-full px-4 ${pressClass} ${props.selected ? "bg-primary" : "bg-selection"}`}>
      <Text class={`${type.second} ${props.selected ? "text-primary-foreground" : "text-foreground"}`} style={{ numberOfLines: 1 }}>{props.text}</Text>
    </View>
  );
}

/** An inset grouped section, as iOS Settings lays them out. */
export function Section(props: { title?: string; footer?: string; children: JSX.Element; label?: string}) {
  return (
    <View class="gap-2 px-4">
      <If when={props.title}>
        <Text role="header" class={`${type.note} px-4 pt-4 uppercase text-muted-foreground`}>
          {props.title}
        </Text>
      </If>
      <View accessibilityLabel={props.label} class="overflow-hidden rounded-[14px] bg-card border border-line">
        {props.children}
      </View>
      <If when={props.footer}>
        <Text class={`${type.note} px-4 text-muted-foreground`}>{props.footer}</Text>
      </If>
    </View>
  );
}

/** One line of a Section: a label and its value. */
export function InfoRow(props: { label: string; value: string; mono?: boolean; last?: boolean }) {
  return (
    <View class={`min-h-[50px] justify-center px-4 py-2 ${props.last ? "" : "border-b border-line"}`}>
      <Text class={`${type.note} text-muted-foreground`}>{props.label}</Text>
      <Text class={`${props.mono ? type.mono : type.body} text-foreground`}>{props.value}</Text>
    </View>
  );
}

const rowClass = "min-h-[50px] flex-row items-center gap-3 px-4 py-2";

/** A line that opens a page of its own; `value` is how it stands now. */
export function NavRow(props: { label: string; value?: string; dot?: ColorRole; onPress: () => void; last?: boolean }) {
  return (
    <View role="button" accessibilityLabel={[props.label, props.value].filter(Boolean).join(", ")} onPress={props.onPress} class={`${rowClass} hover:bg-hover active:bg-pressed ${props.last ? "" : "border-b border-line"}`}>
      <If when={props.dot}>
        <View class="h-[8px] w-[8px] rounded-full" style={{ backgroundColor: tint(props.dot!) }} />
      </If>
      <Text class={`${type.body} min-w-0 flex-1 text-foreground`} style={{ numberOfLines: 1 }}>{props.label}</Text>
      <If when={props.value}>
        <Text class={`${type.body} text-muted-foreground`}>{props.value}</Text>
      </If>
      <Icon name="chevron-right" size={16} tint={tint("faint")} />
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
    <View role="switch" accessibilityLabel={props.label} accessibilityState={{ checked: props.on }} onPress={flip} class={`${rowClass} hover:bg-hover active:bg-pressed ${props.last === false ? "border-b border-line" : ""}`}>
      <View class="min-w-0 flex-1">
        <Text class={`${type.body} text-foreground`}>{props.label}</Text>
        <If when={props.note}>
          <Text class={`${type.note} text-muted-foreground`}>{props.note}</Text>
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
    <View role="button" accessibilityLabel={props.label} onPress={props.onPress} class="min-h-[50px] justify-center px-4 py-2 hover:bg-hover active:bg-pressed">
      <Text class={`${type.body} ${props.destructive ? "text-destructive-text" : "text-primary-text"}`}>{props.label}</Text>
    </View>
  );
}

/** "sha256:9c1e…" as groups of four, easier to compare with the Mac's by eye. */
export const groupFingerprint = (fp: string) => {
  const hex = fp.replace(/^sha256:/, "");
  return (hex.match(/.{1,4}/g) ?? []).join(" ");
};
