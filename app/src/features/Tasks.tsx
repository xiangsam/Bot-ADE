// What an agent runs besides its own turn: its sub-agents (Claude Code's Agent calls, Codex's
// spawn_agent) and its background shells. A small mark in the composer's footer says how many
// run; it opens a menu of them.
import { Text, View } from "nsh";
import type { Agent, AgentTask } from "../lib/core";
import { goToItem, openSubagent } from "../store";
import { Icon } from "../ui/Icon";
import { PickDown, type PickItem } from "../ui/PickMenu";
import { Spinner } from "../ui/Status";
import { tint } from "../ui/theme";

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** "2 sub-agents · 1 shell running", "All done", or "Finished, some stopped". */
export function tasksLine(tasks: readonly AgentTask[]): string {
  const run = tasks.filter((t) => t.status === "running");
  if (!run.length) return tasks.some((t) => t.status === "error") ? "Finished, some stopped" : "All done";
  const agents = run.filter((t) => t.kind === "agent").length;
  const shells = run.length - agents;
  return [agents && plural(agents, "sub-agent", "sub-agents"), shells && plural(shells, "shell", "shells")].filter(Boolean).join(" · ") + " running";
}

const STATE_WORD = { running: "Running", done: "Done", error: "Stopped" } as const;

/** The menu: sub-agents, then shells, each group under its title. A sub-agent opens its chat in
 * the sheet; a shell shows its row in the chat, where its output is. */
export function taskItems(agent: string, tasks: readonly AgentTask[]): PickItem[] {
  const group = (kind: AgentTask["kind"], title: string): PickItem[] => {
    const of = tasks.filter((t) => t.kind === kind);
    if (!of.length) return [];
    return [
      { label: title, disabled: true },
      ...of.map((t) => ({
        label: t.title,
        detail: STATE_WORD[t.status],
        icon: t.status === "running" ? (kind === "shell" ? ("terminal" as const) : ("sparkle" as const)) : t.status === "error" ? ("close" as const) : ("check" as const),
        onSelect: () => (t.sub ? void openSubagent(agent, t.sub) : void goToItem(agent, t.id)),
      })),
    ];
  };
  const agents = group("agent", "Sub-agents");
  const shells = group("shell", "Background shells");
  return [...agents, ...(agents.length && shells.length ? [{ type: "separator" as const }] : []), ...shells];
}

/** In the composer's footer: a spinner and "2 running" (a check and "Done" once all ended); opens the menu. */
export function TasksMenu(props: { agent: Agent }) {
  const tasks = () => props.agent.tasks ?? [];
  const running = () => tasks().filter((t) => t.status === "running").length;
  const line = () => tasksLine(tasks());
  return (
    <PickDown
      label=""
      a11y={`Background, ${line()}`}
      width={260}
      placement="top"
      align="end"
      items={() => taskItems(props.agent.id, tasks())}
      trigger={
        <View
          focusable
          role="button"
          accessibilityLabel={`Background, ${line()}`}
          tooltip={line()}
          class="h-[26px] shrink-0 flex-row items-center gap-1.5 rounded-[7px] px-2 hover:bg-hover active:bg-pressed aria-expanded:bg-selection focus-visible:outline-2 focus-visible:outline-ring"
        >
          <If when={running()} else={<Icon name="check" size={11} weight={2} tint={tint("success")} />}>
            <Spinner size={10} />
          </If>
          <Text class="text-[12px] text-muted-foreground" style={{ fontVariant: ["tabular-nums"] }}>
            {running() ? `${running()} running` : "Done"}
          </Text>
        </View>
      }
    />
  );
}
