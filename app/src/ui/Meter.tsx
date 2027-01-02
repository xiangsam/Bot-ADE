// How full the model's context is, and the model's name as people say it.
import { Text, View } from "nsh";
import { HoverCard } from "nsh/base";
import type { Usage } from "../lib/core";
import { menuMaterial, menuSurface } from "./glass";
import { tokens, usageText } from "../lib/format";
import { wakeText } from "../lib/when";

/** How full the model's context is: a slim gauge and the share when the window is known
 * (the CLI reports it), the token count otherwise. The tooltip has the numbers and Pi's cost. */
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

const pct = (x: number) => `${Math.round(x * 100)}%`;
const money = (c: number) => `$${c < 0.01 ? c.toFixed(4) : c.toFixed(2)}`;

/** A usage window by its length: "5-hour limit", "Weekly limit". */
export function limitLabel(minutes: number | undefined): string {
  if (!minutes || minutes <= 0) return "Usage limit";
  if (minutes === 10_080) return "Weekly limit";
  if (minutes === 1_440) return "Daily limit";
  if (minutes % 1_440 === 0) return `${minutes / 1_440}-day limit`;
  if (minutes % 60 === 0) return `${minutes / 60}-hour limit`;
  return `${minutes}-minute limit`;
}

/** The meter's rows past the context: what the session sent and got back, the latest reply's cache
 * hits, its cost and its tool calls, then the plan's limits (Codex, Antigravity) ("42% · resets 3:10 PM"). Each row
 * only when the transcript gives it. */
export function usageRows(u: Usage, now = Date.now()): { label: string; value: string }[] {
  const rows: { label: string; value: string }[] = [];
  // Compacted before it is full: the model's whole window, beside the share up to that point.
  if (u.compactAt && u.window) rows.push({ label: "Model window", value: `${tokens(u.window)} tokens` });
  if (u.input != null || u.output != null) rows.push({ label: "Tokens", value: `${tokens((u.input ?? 0) + (u.cached ?? 0))} ↑ · ${tokens(u.output ?? 0)} ↓` });
  if (u.lastCache != null) rows.push({ label: "Cache (last reply)", value: pct(u.lastCache) });
  if (u.cost) rows.push({ label: "Cost", value: money(u.cost) });
  if (u.tools) rows.push({ label: "Tool calls", value: String(u.tools) });
  for (const l of u.limits ?? []) {
    const used = `${Math.round(Math.min(100, Math.max(0, l.usedPercent)))}%`;
    rows.push({ label: limitLabel(l.windowMinutes), value: l.resetsAt && l.resetsAt > now ? `${used} · resets ${wakeText(l.resetsAt, now)}` : used });
  }
  return rows;
}

/** How full the model's context is: a slim gauge and the share when the window is known, the token
 * count otherwise. Resting the pointer on it opens a card with the session's numbers. */
/** `brief`: its number alone, where the row has no room for the bar. */
export function ContextMeter(props: { usage: Usage; brief?: boolean }) {
  // Full is where the conversation gets compacted (Claude Code's autoCompactWindow), else the window.
  const limit = () => props.usage.compactAt ?? props.usage.window;
  const share = () => (limit() ? Math.min(1, props.usage.context / limit()!) : undefined);
  const fill = () => ((share() ?? 0) >= 0.9 ? "bg-destructive" : (share() ?? 0) >= 0.75 ? "bg-warning" : "bg-muted-foreground");
  const a11y = () => [usageText(props.usage), ...usageRows(props.usage).map((r) => `${r.label}: ${r.value}`)].join(". ");
  return (
    <HoverCard
      placement="top"
      align="end"
      offset={8}
      openDelay={250}
      popupClass={`w-[264px] ${menuSurface()}`}
      popupMacos={menuMaterial()}
      popupStartingClass="opacity-0 translate-y-1"
      popupEndingClass="opacity-0"
      trigger={
        <View class="flex-row items-center gap-1.5 rounded-[6px] px-1 py-1 hover:bg-hover" accessible accessibilityLabel={a11y()}>
          <If when={share() !== undefined && !props.brief}>
            <View class="h-[5px] w-[26px] overflow-hidden rounded-full bg-foreground/12">
              <View class={`h-full rounded-full ${fill()}`} style={{ width: Math.max(2, Math.round(26 * share()!)) }} />
            </View>
          </If>
          <Text class={`text-[11px] ${props.brief && (share() ?? 0) >= 0.9 ? "text-destructive" : "text-muted-foreground"}`} style={{ fontVariant: ["tabular-nums"] }}>
            {share() !== undefined ? pct(share()!) : tokens(props.usage.context)}
          </Text>
        </View>
      }
    >
      <View class="gap-3 px-3.5 py-3">
        <View class="gap-0.5">
          <Text class="text-[12px] text-muted-foreground">{props.usage.compactAt ? "Context before it compacts" : "Context window"}</Text>
          <Text class="text-[15px] font-semibold text-foreground" style={{ fontVariant: ["tabular-nums"] }}>
            {share() !== undefined ? `${pct(share()!)} used` : `${tokens(props.usage.context)} tokens`}
          </Text>
          <Text class="text-[12px] text-muted-foreground" style={{ fontVariant: ["tabular-nums"] }}>
            {limit()
              ? `${tokens(props.usage.context)} / ${tokens(limit()!)} tokens${props.usage.windowAssumed ? " (window assumed)" : ""}`
              : "Window size not reported"}
          </Text>
        </View>
        <If when={usageRows(props.usage).length > 0}>
          <View class="gap-1.5 border-t border-border pt-2.5">
            <Each of={usageRows(props.usage)} key={(r) => r.label}>
              {(r) => (
                <View class="flex-row items-center justify-between gap-3">
                  <Text class="text-[12px] text-muted-foreground">{r().label}</Text>
                  <Text class="text-[12px] text-foreground" style={{ fontVariant: ["tabular-nums"] }}>{r().value}</Text>
                </View>
              )}
            </Each>
          </View>
        </If>
      </View>
    </HoverCard>
  );
}
