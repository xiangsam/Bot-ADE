// Buttons in the macOS idiom: bordered, prominent (accent), plain and icon-only.
import { Text, View, type JSX } from "nsh";
import { Button as BaseButton, Tooltip } from "nsh/base";
import { Icon, type IconName } from "./Icon";
import { iconPressClass, pressClass } from "./motion";
import { glass } from "./glass";
import { tint } from "./theme";
import { tip } from "./Tip";

export type ButtonVariant = "prominent" | "bordered" | "plain" | "destructive";
export type ButtonSize = "small" | "regular" | "large";

const box: Record<ButtonSize, string> = {
  small: "h-[24px] px-2.5 gap-1 rounded-[6px]",
  regular: "h-[26px] px-3 gap-1.5 rounded-[6px]",
  large: "h-[32px] px-4 gap-2 rounded-[8px]",
};

const surface: Record<ButtonVariant, string> = {
  prominent: "bg-primary hover:opacity-95 active:opacity-90",
  bordered: "bg-card border border-border hover:bg-hover active:bg-pressed",
  plain: "bg-transparent hover:bg-hover active:bg-pressed",
  destructive: "bg-card border border-border hover:bg-danger-tint active:bg-danger-tint",
};

const ink: Record<ButtonVariant, string> = {
  prominent: "text-primary-foreground",
  bordered: "text-foreground",
  plain: "text-foreground",
  destructive: "text-destructive",
};

const textSize: Record<ButtonSize, string> = { small: "text-[12px]", regular: "text-[13px]", large: "text-[14px]" };

export function Button(props: {
  label: string;
  onPress: () => void;
  variant?: ButtonVariant;
  size?: ButtonSize;
  icon?: IconName;
  disabled?: boolean;
  accessibilityLabel?: string;
  /** Says why, when it is disabled. */
  tooltip?: string;
  class?: string;
}) {
  const variant = () => props.variant ?? "bordered";
  const size = () => props.size ?? "regular";
  const iconTint = () =>
    variant() === "prominent" ? tint("primary-foreground") : variant() === "destructive" ? tint("destructive") : tint("foreground");
  return (
    <BaseButton
      onPress={props.onPress}
      disabled={props.disabled}
      tooltip={tip(props.tooltip)}
      accessibilityLabel={props.accessibilityLabel ?? props.label}
      class={`flex-row items-center justify-center ${box[size()]} ${glass() ? "rounded-full" : ""} ${surface[variant()]} ${pressClass} focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-40 ${props.class ?? ""}`}
    >
      <If when={props.icon}>{(name) => <Icon name={name()} size={size() === "small" ? 13 : 15} tint={iconTint()} weight={1.8} />}</If>
      <Text class={`${textSize[size()]} font-medium ${ink[variant()]}`} style={{ numberOfLines: 1 }}>
        {props.label}
      </Text>
    </BaseButton>
  );
}

/** A button's look on something else that is pressed: what opens a list (PickDown's trigger). */
export function ButtonFace(props: { label: string; variant?: ButtonVariant; size?: ButtonSize; tooltip?: string }) {
  const variant = () => props.variant ?? "bordered";
  const size = () => props.size ?? "regular";
  return (
    <View
      focusable
      role="button"
      accessibilityLabel={props.label}
      tooltip={tip(props.tooltip)}
      class={`flex-row items-center justify-center ${box[size()]} ${glass() ? "rounded-full" : ""} ${surface[variant()]} ${pressClass} focus-visible:outline-2 focus-visible:outline-ring`}
    >
      <Text class={`${textSize[size()]} font-medium ${ink[variant()]}`} style={{ numberOfLines: 1 }}>
        {props.label}
      </Text>
    </View>
  );
}

/** An icon-only button with its name for screen readers and an optional tooltip. */
export function IconButton(props: {
  icon: IconName;
  label: string;
  onPress: (e?: any) => void;
  size?: "small" | "regular" | "large";
  /** A 6 pt dot at the top-right corner: green, something it controls is running; "muted", there
   * is something to look at (a worktree's uncommitted files); "warning", something needs the user. */
  dot?: boolean | "muted" | "warning";
  /** What VoiceOver says, when more than the tooltip's label. */
  a11y?: string;
  tone?: "default" | "muted" | "accent" | "danger";
  selected?: boolean;
  disabled?: boolean;
  /** The shortcut shown in the tooltip, in macOS notation (⌘N). */
  shortcut?: string;
  class?: string;
}) {
  const dim = () => (props.size === "small" ? 24 : props.size === "large" ? 32 : 28);
  const glyph = () => (props.size === "small" ? 14 : props.size === "large" ? 18 : 16);
  const color = () =>
    props.tone === "accent"
      ? tint("primary")
      : props.tone === "danger"
        ? tint("destructive")
        : props.tone === "muted"
          ? tint("muted-foreground")
          : tint("foreground");
  return (
    <BaseButton
      onPress={props.onPress}
      disabled={props.disabled}
      accessibilityLabel={props.a11y ?? props.label}
      selected={props.selected}
      tooltip={
        <Tooltip placement="bottom" class="rounded-[6px] border border-border bg-popover px-2 py-[3px] shadow-md">
          <Text class="text-[11px] text-foreground">{props.shortcut ? `${props.label}  ${props.shortcut}` : props.label}</Text>
        </Tooltip>
      }
      class={`items-center justify-center ${glass() ? "rounded-full" : "rounded-[6px]"} hover:bg-hover active:bg-pressed ${props.selected ? "bg-selection" : ""} ${iconPressClass} focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-35 ${props.class ?? ""}`}
      style={{ width: dim(), height: dim() }}
    >
      <Icon name={props.icon} size={glyph()} tint={color()} weight={1.7} />
      <If when={props.dot}>
        <View class={`absolute right-[2px] top-[2px] h-[7.5px] w-[7.5px] rounded-full border-[1.5px] border-background ${props.dot === "muted" ? "bg-muted-foreground" : props.dot === "warning" ? "bg-warning" : "bg-success"}`} />
      </If>
    </BaseButton>
  );
}

/** A keyboard shortcut chip: ⌘N. */
export function Kbd(props: { children: string }) {
  return (
    <View class="h-[18px] min-w-[18px] items-center justify-center rounded-[5px] border border-border bg-well px-1">
      <Text class="text-[11px] font-medium text-muted-foreground">{props.children}</Text>
    </View>
  );
}

export function Row(props: { children?: JSX.Element; class?: string }) {
  return <View class={`flex-row items-center ${props.class ?? ""}`}>{props.children}</View>;
}
