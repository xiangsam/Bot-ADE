// What an agent runs besides its own turn: its sub-agents (Claude Code's Agent calls, Codex's
// spawn_agent) and its background shells: a button in the agent's toolbar opens a menu of them.
import { View } from "nsh";
import type { Agent, AgentTask } from "../lib/core";
import { goToItem, openSubagent, stopShells } from "../store";
import { Icon } from "../ui/Icon";
import { PickDown, type PickItem } from "../ui/PickMenu";
import { tint } from "../ui/theme";
import { tip } from "../ui/Tip";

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
 * the sheet; a shell shows its row in the chat, where its output is. Codex, with shells running,
 * can stop them all (its /stop). */
export function taskItems(agent: string, tasks: readonly AgentTask[], provider?: string): PickItem[] {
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
  const stop: PickItem[] =
    (provider === "codex" || provider === "pi") && tasks.some((t) => t.kind === "shell" && t.status === "running")
      ? [{ type: "separator" as const }, { label: "Stop Background Terminals", icon: "stop" as const, onSelect: () => void stopShells(agent) }]
      : [];
  return [...agents, ...(agents.length && shells.length ? [{ type: "separator" as const }] : []), ...shells, ...stop];
}

/** In the agent's toolbar, beside Files and Changes: a button with a green dot while any runs;
 * it drops the menu down. Shown while the agent has any. */
export function TasksButton(props: { agent: Agent }) {
  const tasks = () => props.agent.tasks ?? [];
  const running = () => tasks().filter((t) => t.status === "running").length;
  const line = () => tasksLine(tasks());
  return (
    <PickDown
      label=""
      a11y={`Background, ${line()}`}
      width={260}
      placement="bottom"
      align="end"
      items={() => taskItems(props.agent.id, tasks(), props.agent.provider)}
      trigger={
        <View
          focusable
          role="button"
          accessibilityLabel={`Background, ${line()}`}
          tooltip={tip(`Sub-agents and background shells · ${line()}`)}
          class="h-[28px] w-[28px] items-center justify-center rounded-[6px] hover:bg-hover active:bg-pressed aria-expanded:bg-selection focus-visible:outline-2 focus-visible:outline-ring"
        >
          <Icon name="flow" size={16} weight={1.7} tint={tint("muted-foreground")} />
          <If when={running()}>
            <View class="absolute right-[2px] top-[2px] h-[7.5px] w-[7.5px] rounded-full border-[1.5px] border-background bg-success" />
          </If>
        </View>
      }
    />
  );
}
