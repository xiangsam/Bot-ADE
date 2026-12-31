// Usage (⌘U): the tokens each open agent's session has used, read from its transcript, as T3's
// usage view shows them. Cost only where the CLI records it (Pi); ADE keeps no price list.
import { keymap, Scroll, signal, Text, View } from "nsh";
import { WHEEL_LINE } from "../ui/motion";
import { Dialog } from "nsh/base";
import { windowState } from "nsh/desktop";
import type { Agent } from "../lib/core";
import { tokens } from "../lib/format";
import { agents, select } from "../store";
import { Button } from "../ui/Button";
import { ProviderGlyph } from "../ui/Icon";
import { dialogSurface } from "../ui/glass";
import { modelLabel } from "../ui/Meter";

const open = signal(false);
export const isUsageOpen = () => open();
export const openUsage = () => open.set(true);
/** The menu item and its key (the menu accelerator is the only binding). */
export const toggleUsage = () => open.set(!open());

export interface UsageRow {
  agent: Agent;
  input: number;
  cached: number;
  output: number;
  total: number;
  cost?: number;
}

/** The agents that used tokens, most first, and their sum. */
export function usageSummary(list: readonly Agent[]): { rows: UsageRow[]; input: number; cached: number; output: number; total: number; cost?: number } {
  const rows: UsageRow[] = [];
  for (const a of list) {
    const u = a.usage;
    if (!u || a.provider === "shell") continue;
    const input = u.input ?? 0;
    const cached = u.cached ?? 0;
    const output = u.output ?? 0;
    const total = input + cached + output;
    if (total > 0) rows.push({ agent: a, input, cached, output, total, cost: u.cost });
  }
  rows.sort((a, b) => b.total - a.total);
  const sum = (k: "input" | "cached" | "output" | "total") => rows.reduce((n, r) => n + r[k], 0);
  const costs = rows.filter((r) => r.cost !== undefined);
  return { rows, input: sum("input"), cached: sum("cached"), output: sum("output"), total: sum("total"), cost: costs.length ? costs.reduce((n, r) => n + r.cost!, 0) : undefined };
}

/** "$0.42", or "<$0.01". */
export const dollars = (n: number) => (n < 0.01 ? "<$0.01" : `$${n.toFixed(2)}`);

/** A total as a figure over its label, as Get Info sets them: type, not a tile. */
function Stat(props: { label: string; value: string }) {
  return (
    <View class="gap-0.5 py-1" accessible accessibilityLabel={`${props.label}: ${props.value}`}>
      <Text class="text-[17px] font-medium leading-[22px] text-foreground" style={{ fontVariant: ["tabular-nums"] }}>
        {props.value}
      </Text>
      <Text class="text-[12px] text-muted-foreground">{props.label}</Text>
    </View>
  );
}

export function UsageSheet() {
  const sum = () => usageSummary(agents().filter((a) => a.role !== "bot" || !!a.usage));
  return (
    <Dialog
      open={open()}
      onOpenChange={(e) => open.set(e.open)}
      closeOnEscape
      accessibilityLabel="Usage"
      animation="fade"
      backdropClass="bg-transparent"
      style={{ maxHeight: Math.max(320, (windowState()?.contentBounds.size.height ?? 820) - 32) }}
      class={`mx-auto mt-[10%] w-[560px] max-w-full gap-3 overflow-hidden p-4 ${dialogSurface()}`}
    >
      <View class="gap-0.5">
        <Text role="header" class="text-[15px] font-semibold text-foreground">
          Usage
        </Text>
        <Text class="text-[12px] text-muted-foreground">Tokens each open agent's session has used, from its transcript.</Text>
      </View>
      <View class="flex-row gap-6">
        <Stat label="Input" value={tokens(sum().input)} />
        <Stat label="Cached" value={tokens(sum().cached)} />
        <Stat label="Output" value={tokens(sum().output)} />
        <If when={sum().cost !== undefined}>
          <Stat label="Cost" value={dollars(sum().cost!)} />
        </If>
      </View>
      <If
        when={sum().rows.length > 0}
        else={<Text class="px-1 py-6 text-center text-[13px] text-muted-foreground">No agent has used tokens yet.</Text>}
      >
        <View class="flex-row items-center gap-3 px-2 pt-1">
          <Text class="flex-1 text-[11px] font-medium text-faint">Agent</Text>
          <Text class="w-[56px] text-right text-[11px] font-medium text-faint">Input</Text>
          <Text class="w-[56px] text-right text-[11px] font-medium text-faint">Cached</Text>
          <Text class="w-[56px] text-right text-[11px] font-medium text-faint">Output</Text>
          <If when={sum().cost !== undefined}>
            <Text class="w-[56px] text-right text-[11px] font-medium text-faint">Cost</Text>
          </If>
        </View>
        <Scroll wheelLineHeight={WHEEL_LINE} class="min-h-0 max-h-[300px] shrink" contentClass="gap-[1px]" role="list" accessibilityLabel="Usage by agent">
          <Each of={sum().rows} key={(r) => r.agent.id}>
            {(r) => (
              <View
                role="button"
                focusable
                onPress={() => {
                  open.set(false);
                  select(r().agent.id);
                }}
                accessibilityLabel={`${r().agent.title}: ${tokens(r().input)} input, ${tokens(r().cached)} cached, ${tokens(r().output)} output${r().cost !== undefined ? `, ${dollars(r().cost!)}` : ""}`}
                class="min-h-[40px] flex-row items-center gap-3 rounded-[6px] px-2 py-1 hover:bg-hover active:bg-pressed focus-visible:outline-2 focus-visible:outline-ring"
              >
                <ProviderGlyph provider={r().agent.provider} size={13} active />
                <View class="min-w-0 flex-1">
                  <Text class="text-[13px] text-foreground" style={{ numberOfLines: 1 }}>
                    {r().agent.title}
                  </Text>
                  <Text class="text-[11px] text-muted-foreground" style={{ numberOfLines: 1 }}>
                    {[r().agent.worktree?.repoName ?? r().agent.project, modelLabel(r().agent.usage?.model)].filter(Boolean).join(" · ")}
                  </Text>
                </View>
                <Text class="w-[56px] text-right text-[12px] text-foreground" style={{ fontVariant: ["tabular-nums"] }}>
                  {tokens(r().input)}
                </Text>
                <Text class="w-[56px] text-right text-[12px] text-muted-foreground" style={{ fontVariant: ["tabular-nums"] }}>
                  {tokens(r().cached)}
                </Text>
                <Text class="w-[56px] text-right text-[12px] text-foreground" style={{ fontVariant: ["tabular-nums"] }}>
                  {tokens(r().output)}
                </Text>
                <If when={sum().cost !== undefined}>
                  <Text class="w-[56px] text-right text-[12px] text-muted-foreground" style={{ fontVariant: ["tabular-nums"] }}>
                    {r().cost !== undefined ? dollars(r().cost!) : "—"}
                  </Text>
                </If>
              </View>
            )}
          </Each>
        </Scroll>
      </If>
      <View class="-mx-4 h-px bg-line" />
      <View class="flex-row items-center gap-2">
        <Text class="flex-1 text-[11px] leading-[15px] text-faint">Main conversations only: sub-agents and archived agents aren't counted. Cost shows where the CLI records it.</Text>
        <Button label="Done" variant="prominent" onPress={() => open.set(false)} />
      </View>
    </Dialog>
  );
}
