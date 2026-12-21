// The agent toolbar's Background menu: sub-agents and background shells (no core: calls are answered here).
import { mount, signal, Text, View } from "nsh";
import { Button as BaseButton } from "nsh/base";
import { Window } from "nsh/desktop";
import { TasksButton } from "../src/features/Tasks";
import { agentById, setAgentFixture, setViewMode, viewModeOf } from "../src/store";
import { core } from "../src/lib/core";
import type { Agent, AgentTask } from "../src/lib/core";

const calls = signal<string[]>([]);
(core as any).call = async (method: string, params: any) => {
  calls.set([...calls(), `${method} ${params?.ref ?? params?.item ?? (method === "agents.stopShells" ? params?.id : "")}`.trim()]);
  if (method === "chat.subagent") return { key: "k", items: [], more: 0, title: "Review the parser", sub: { ref: params.ref, title: "Review the parser" } };
  return {};
};

const tasks: AgentTask[] = [
  { id: "ag1", kind: "agent", title: "Review the parser", status: "running", sub: "claude:a1" },
  { id: "ag2", kind: "agent", title: "Explorer", status: "done", sub: "codex:th2" },
  { id: "sh1", kind: "shell", title: "Run the dev server", status: "running" },
];

setAgentFixture({
  id: "c1", terminal: "t0", provider: "claude", providerLabel: "Claude Code", cwd: "/tmp/x", project: "x",
  title: "Fixture", state: "working", turn: 1, unread: false, createdMs: 0, activityMs: 0, items: 0, tasks,
} as Agent);

const step = (name: string) => {
  const a = agentById("c1")!;
  if (name === "finish") setAgentFixture({ ...a, state: "done", tasks: tasks.map((t) => ({ ...t, status: t.kind === "shell" ? ("error" as const) : ("done" as const) })) });
  if (name === "next") setAgentFixture({ ...a, state: "working", tasks: undefined });
  if (name === "terminal") setViewMode("c1", "terminal");
  if (name === "codex") setAgentFixture({ ...a, provider: "codex", providerLabel: "Codex" });
};

mount(() => (
  <Window id="main" defaultSize={{ width: 720, height: 520 }}>
    <View class="flex-1 gap-2 bg-background py-4">
      <View class="flex-row justify-end px-7">
        <If when={agentById("c1")!.tasks?.length}>
          <TasksButton agent={agentById("c1")!} />
        </If>
      </View>
      <View class="flex-row gap-2 px-7">
        {["finish", "next", "terminal", "codex"].map((n) => (
          <BaseButton onPress={() => step(n)} accessibilityLabel={`Step ${n}`}>
            <View class="h-3 w-3" />
          </BaseButton>
        ))}
      </View>
      <Text class="px-7 text-[11px] text-faint">{`calls: ${calls().join(", ")}`}</Text>
      <Text class="px-7 text-[11px] text-faint">{`view: ${viewModeOf("c1")}`}</Text>
    </View>
  </Window>
));
