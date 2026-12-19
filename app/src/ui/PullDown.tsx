// A quiet pop-up button for a composer footer: "Claude Code ⌄", "Opus 5.5 ⌄", "my-app ⌄".
// In a crowded row it gives up width (its label truncates) rather than pushing the row's end out.
import { Text } from "nsh";
import { Button as BaseButton } from "nsh/base";
import type { ProviderId } from "../lib/core";
import { Icon, ProviderGlyph, type IconName } from "./Icon";
import { tint } from "./theme";
import { tip } from "./Tip";

export function PullDown(props: { label: string; a11y: string; glyph?: ProviderId; icon?: IconName; tooltip?: string; onPress: (e?: any) => void; /** At a row's trailing edge: the chevron lines up with the fields above and below. */ flush?: boolean; /** Keeps its width in a crowded row (a short, always-needed label). */ keep?: boolean }) {
  return (
    <BaseButton
      onPress={props.onPress}
      accessibilityLabel={props.a11y}
      tooltip={tip(props.tooltip)}
      class={`${props.flush ? "-mr-2 " : ""}h-[26px] ${props.keep || !props.label ? "shrink-0" : "min-w-[56px] shrink"} max-w-[200px] flex-row items-center gap-1.5 rounded-[7px] px-2 hover:bg-hover active:bg-pressed focus-visible:outline-2 focus-visible:outline-ring`}
    >
      <If when={props.glyph}>
        <ProviderGlyph provider={props.glyph!} size={12} active />
      </If>
      <If when={props.icon}>
        <Icon name={props.icon!} size={13} tint={tint("muted-foreground")} />
      </If>
      {/* An icon alone (no label) when the row has no room for one. */}
      <If when={props.label}>
        <Text class="shrink text-[12px] text-muted-foreground" style={{ numberOfLines: 1 }}>
          {props.label}
        </Text>
      </If>
      <Icon name="chevron-down" size={9} tint={tint("faint")} />
    </BaseButton>
  );
}
