// A sub-agent's own chat, in a sheet at the right of the window: the same rows as the agent's chat,
// read-only (its parent talks to it, not the user), with breadcrumbs back from nested sub-agents.
import { computed, List, Text, View } from "nsh";
import { Button as BaseButton, Dialog } from "nsh/base";
import { windowState } from "nsh/desktop";
import type { AgentTask, ChatItem, SubHeader } from "../lib/core";
import { agentById, chatOf, closeSubSheet, earlierCount, loadEarlierSub, subSheetBack, subSheetState, type SubSheetEntry } from "../store";
import { Button, IconButton } from "../ui/Button";
import { Icon } from "../ui/Icon";
import { Spinner } from "../ui/Status";
import { tint } from "../ui/theme";
import { modelLabel } from "../ui/Meter";
import { COLUMN, Row, shortDuration, tokenCount } from "./ChatView";

/** How the sub-agent is doing: its row in the chat it was opened from says so live; else the
 * agent's own list of what it runs (its row paged out of the chat); a nested one in neither keeps
 * what the core said when it opened. */
export function subStatus(entry: SubSheetEntry, from: readonly ChatItem[], tasks: readonly AgentTask[] = []): SubHeader["status"] {
  const id = entry.ref.replace(/^claude:/, "");
  for (const it of from) {
    if (it.kind !== "tool") continue;
    if (it.sub?.ref === entry.ref) return it.status === "running" ? "running" : it.status === "done" ? "done" : "stopped";
    const a = it.workflow?.agents.find((x) => x.id === id);
    if (a) return a.state === "running" ? "running" : a.state === "done" ? "done" : "stopped";
  }
  const t = tasks.find((x) => x.sub === entry.ref);
  if (t) return t.status === "running" ? "running" : t.status === "done" ? "done" : "stopped";
  return entry.sub.status;
}

const STATUS = { running: "Running", done: "Done", stopped: "Stopped" } as const;

/** "general-purpose · Opus · Done · 1.2k tokens · 4s": what kind it is and how it went. */
export function subLine(sub: SubHeader, status: SubHeader["status"]): string {
  const kind = sub.type === "workflow-subagent" ? [sub.name, sub.phase].filter(Boolean).join(" · ") : [sub.type, sub.name].filter(Boolean).join(" · ");
  return [kind, sub.model ? modelLabel(sub.model) : "", status ? STATUS[status] : "", sub.tokens ? tokenCount(sub.tokens) : "", sub.durationMs ? shortDuration(sub.durationMs) : ""].filter(Boolean).join(" · ");
}

/** The way back from a nested sub-agent: each one below it, then this one. */
function Crumbs() {
  return (
    <If when={(subSheetState()?.stack ?? []).length > 1}>
      <View class="mb-1 flex-row flex-wrap items-center gap-1" accessibilityLabel="Sub-agents">
        <Each of={(subSheetState()?.stack ?? []).slice(0, -1)} key={(e) => e.key}>
          {(crumb, at) => (
            <View class="flex-row items-center gap-1">
              <BaseButton
                onPress={() => subSheetBack(at())}
                accessibilityLabel={`Back to ${crumb().title}`}
                class="rounded-[5px] px-1 hover:bg-hover active:bg-pressed focus-visible:outline-2 focus-visible:outline-ring"
              >
                <Text class="text-[12px] text-muted-foreground" style={{ numberOfLines: 1 }}>
                  {crumb().title}
                </Text>
              </BaseButton>
              <Icon name="chevron-right" size={9} tint={tint("faint")} />
            </View>
          )}
        </Each>
        <Text class="text-[12px] text-foreground" style={{ numberOfLines: 1 }}>
          {subSheetState()?.stack.at(-1)?.title ?? ""}
        </Text>
      </View>
    </If>
  );
}

export function SubagentSheet() {
  const state = () => subSheetState();
  const stack = () => state()?.stack ?? [];
  const top = computed(() => stack().at(-1));
  const key = computed(() => top()?.key ?? "");
  // The chat it was opened from: the agent's, or the sub-agent below it.
  const from = () => (stack().length > 1 ? stack()[stack().length - 2].key : state()?.agent ?? "");
  const tasks = computed(() => agentById(state()?.agent ?? "")?.tasks);
  const status = computed(() => (top() ? subStatus(top()!, chatOf(from()), tasks()) : undefined));
  const items = () => chatOf(key());
  const provider = () => (top()?.ref.startsWith("codex:") ? "codex" : "claude");
  return (
    <Dialog
      open={!!top()}
      onOpenChange={(e) => !e.open && closeSubSheet()}
      accessibilityLabel={`Sub-agent ${top()?.title ?? ""}`}
      animation="fade"
      backdropClass="bg-transparent"
      class="ml-auto w-[600px] max-w-full border-l border-border bg-background shadow-2xl"
      style={{ height: windowState()?.contentBounds.size.height ?? 820 }}
    >
      <View class="gap-1 border-b border-line px-5 pb-3 pt-3.5">
        <Crumbs />
        <View class="flex-row items-center gap-2">
          <View class="w-[14px] items-center">
            <If when={status() === "running"} else={<Icon name={status() === "stopped" ? "close" : "bolt"} size={13} weight={status() === "stopped" ? 2 : undefined} tint={tint(status() === "stopped" ? "destructive" : "faint")} />}>
              <Spinner size={12} />
            </If>
          </View>
          <Text role="header" class="min-w-0 flex-1 text-[15px] font-semibold text-foreground" style={{ numberOfLines: 1 }}>
            {top()?.title ?? ""}
          </Text>
          <IconButton icon="close" label="Close" shortcut="Esc" size="small" tone="muted" onPress={closeSubSheet} />
        </View>
        <Text class="pl-[22px] text-[12px] text-muted-foreground" style={{ numberOfLines: 1 }}>
          {top() ? subLine(top()!.sub, status()) : ""}
        </Text>
        <If when={top()?.sub.description && top()!.sub.description !== top()!.title}>
          <Text class="pl-[22px] text-[12px] text-faint" style={{ numberOfLines: 2 }}>
            {top()!.sub.description}
          </Text>
        </If>
      </View>
      <If
        when={items().length}
        else={
          <View class="flex-1 items-center justify-center gap-1.5 px-8">
            <Text class="text-[13px] font-medium text-muted-foreground">{top()?.sub.missing ? (status() === "running" ? "Not written yet" : "No transcript") : "Nothing yet"}</Text>
            <Text class="text-center text-[12px] text-faint">
              {top()?.sub.missing
                ? status() === "running"
                  ? "Its chat shows here as soon as the sub-agent starts writing."
                  : "This sub-agent's transcript isn't on this computer."
                : "Its chat shows here as it works."}
            </Text>
          </View>
        }
      >
        {/* Made again for each sub-agent: each opens at its own end, not where the last was scrolled. */}
        <Each of={[key()]} key={(k) => k}>
        {() => (
        <List
          each={items()}
          keyExtractor={(it) => it.id}
          estimatedItemSize={56}
          initialScrollAtEnd
          maintainVisibleContentPosition={{ autoscrollToBottomThreshold: 120 }}
          class="min-h-0 flex-1"
          contentClass="py-3"
          header={
            <View>
              <If when={earlierCount(key()) > 0}>
                <View class={`${COLUMN} items-center pb-2`}>
                  <Button label={`Show Earlier (${earlierCount(key()).toLocaleString()} more)`} size="small" onPress={() => void loadEarlierSub(key())} />
                </View>
              </If>
            </View>
          }
        >
          {(it, i) => <Row agent={key()} item={it} provider={provider()} endTs={items()[i() + 1]?.ts} first={i() === 0} />}
        </List>
        )}
        </Each>
      </If>
    </Dialog>
  );
}
