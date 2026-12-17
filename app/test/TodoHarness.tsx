// To-do rows in the chat and the composer's pinned to-do strip (no core: calls are answered here).
import { mount, Text, View } from "nsh";
import { Button as BaseButton } from "nsh/base";
import { Window } from "nsh/desktop";
import { ToolRow } from "../src/features/ChatView";
import { Composer } from "../src/features/Composer";
import { agentById, setAgentFixture } from "../src/store";
import { core } from "../src/lib/core";
import type { Agent, ChatItem, TodoItem } from "../src/lib/core";

(core as any).call = async () => ({});

const items: TodoItem[] = [
  { text: "read notes", status: "completed" },
  { text: "write summary", active: "Writing the summary", status: "in_progress" },
  { text: "check spelling", status: "pending" },
  { text: "add the changelog entry", status: "pending" },
  { text: "run the unit tests", status: "pending" },
  { text: "update the screenshots", status: "pending" },
  { text: "tag the release", status: "pending" },
  { text: "tell the team", status: "pending" },
];
const list = (its: TodoItem[], current: boolean) => ({ items: its, toolId: "tw1", done: its.filter((t) => t.status === "completed").length, total: its.length, current });

const base: Agent = {
  id: "c1", terminal: "t0", provider: "claude", providerLabel: "Claude Code", cwd: "/tmp/x", project: "x",
  title: "Fixture", state: "working", turn: 1, unread: false, createdMs: 0, activityMs: 0, items: 0, todos: list(items, true),
};
setAgentFixture(base);

// The steps a session goes through, as the core would report them.
const step = (name: string) => {
  const a = agentById("c1")!;
  if (name === "finish") setAgentFixture({ ...a, state: "done", todos: list(items.map((t) => ({ ...t, status: "completed" as const })), true) });
  // The next message: the core drops a finished list.
  if (name === "next") setAgentFixture({ ...a, state: "working", todos: undefined });
  // An older list with work left: shown only while a turn runs.
  if (name === "old") setAgentFixture({ ...a, state: "idle", todos: list(items.slice(0, 3), false) });
  if (name === "work") setAgentFixture({ ...a, state: "working" });
};

const row = (it: Partial<Extract<ChatItem, { kind: "tool" }>>) => () => ({ kind: "tool", status: "done", ...it }) as Extract<ChatItem, { kind: "tool" }>;

mount(() => (
  <Window id="main" defaultSize={{ width: 720, height: 760 }}>
    <View class="flex-1 justify-end gap-2 bg-background py-4">
      <ToolRow agent="c1" item={row({ id: "tw1", name: "TodoWrite", title: "To-dos · 1/3", todos: items.slice(0, 3) })} />
      <ToolRow agent="c1" item={row({ id: "pl1", name: "update_plan", title: "Updated plan · 0/2", detail: "Notes first, then the summary", todos: [{ text: "read the notes", status: "in_progress" }, { text: "write it up", status: "pending" }] })} />
      <ToolRow agent="c1" item={row({ id: "tu1", name: "TaskUpdate", title: "Completed “read notes” · 1/3", result: "Updated task #1 status", todos: items.slice(0, 3) })} />
      <View class="flex-row gap-2 px-7">
        {["finish", "next", "old", "work"].map((n) => (
          <BaseButton onPress={() => step(n)} accessibilityLabel={`Step ${n}`}>
            <View class="h-3 w-3" />
          </BaseButton>
        ))}
      </View>
      <Text class="px-7 text-[11px] text-faint">{`state: ${agentById("c1")!.state}`}</Text>
      <View class="px-7">
        <Composer agent={agentById("c1")!} />
      </View>
    </View>
  </Window>
));
