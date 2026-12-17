// How full the model's context is, and the model's name as people say it.
import { Text, View } from "nsh";
import { tokens, usageText } from "../lib/format";

/** How full the model's context is: a slim gauge and the share when the window is known
 * (Codex reports it), the token count otherwise. The tooltip has the numbers and Pi's cost. */
/** Claude Code's model aliases read as names ("Haiku"); other model ids stay as typed. */
/** A model as people say it: "opus" → "Opus", "claude-opus-5-5" → "Opus 5.5",
 * "claude-sonnet-4-5-20250929" → "Sonnet 4.5"; "anthropic/x" keeps only "x"; others as they are. */
export const modelLabel = (m: string | undefined) => {
  if (!m) return m;
  const id = m.includes("/") ? m.split("/").pop()! : m;
  const short = /^(opus|sonnet|haiku)(\[1m\])?$/.exec(id);
  if (short) return id[0].toUpperCase() + id.slice(1);
  const full = /^claude-(opus|sonnet|haiku)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?(\[1m\])?$/.exec(id);
  if (full) return `${full[1][0].toUpperCase()}${full[1].slice(1)} ${full[2]}${full[3] ? `.${full[3]}` : ""}${full[4] ?? ""}`;
  return id;
};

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
        {share() !== undefined ? `${Math.round(share()! * 100)}%` : tokens(props.usage.context)}
      </Text>
    </View>
  );
}

