// How full the model's context is, and the model's name as people say it.
import { Text, View } from "nsh";
import { tokens, usageText } from "../lib/format";

/** How full the model's context is: a slim gauge and the share when the window is known
 * (Codex reports it), the token count otherwise. The tooltip has the numbers and Pi's cost. */
/** Claude Code's model aliases read as names ("Haiku"); other model ids stay as typed. */
export const modelLabel = (m: string | undefined) => (m && /^(opus|sonnet|haiku)(\[1m\])?$/.test(m) ? m[0].toUpperCase() + m.slice(1) : m);

export function ContextMeter(props: { usage: { context: number; window?: number; cost?: number } }) {
  const share = () => (props.usage.window ? Math.min(1, props.usage.context / props.usage.window) : undefined);
  const fill = () => ((share() ?? 0) >= 0.9 ? "bg-destructive" : (share() ?? 0) >= 0.75 ? "bg-warning" : "bg-muted-foreground");
  return (
    <View class="flex-row items-center gap-1.5 px-1 py-1" accessible accessibilityLabel={usageText(props.usage)} tooltip={usageText(props.usage)}>
      <If when={share() !== undefined}>
        <View class="h-[5px] w-[26px] overflow-hidden rounded-full bg-foreground/12">
          <View class={`h-full rounded-full ${fill()}`} style={{ width: Math.max(2, Math.round(26 * share()!)) }} />
        </View>
      </If>
      <Text class="text-[11px] text-muted-foreground" style={{ fontVariant: ["tabular-nums"] }}>
        {share() !== undefined ? `${Math.round(share()! * 100)}%` : `${tokens(props.usage.context)} tokens`}
      </Text>
    </View>
  );
}

