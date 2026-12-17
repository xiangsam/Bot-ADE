// Workflow cards, running and ended, for tests and screenshots (no core: Show All is answered here).
import { mount, signal, View } from "nsh";
import { Button as BaseButton } from "nsh/base";
import { Window } from "nsh/desktop";
import { ToolRow } from "../src/features/ChatView";
import { core } from "../src/lib/core";
import type { ChatItem, WorkflowRun } from "../src/lib/core";

const phases = [
  { title: "Review", detail: "functional, design, UX, performance" },
  { title: "Verify", detail: "one verifier per reviewer" },
  { title: "Report" },
];
const running = signal<WorkflowRun>({
  name: "review-changes", summary: "Four reviewers, each followed by a verifier", runId: "wf_0000-aaa", status: "running", phases,
  agents: [
    { id: "a1", label: "review:functional", phase: "Review", state: "done", tools: 12 },
    { id: "a2", label: "review:design", phase: "Review", state: "running", tools: 3, last: "Read ChatView.tsx" },
    { id: "a3", label: "verify:functional", phase: "Verify", state: "running", tools: 1, last: "Search “TODO”" },
  ],
});
const long = Array.from({ length: 400 }, (_, i) => `finding ${i + 1}: all clear`).join("\n");
const finished: WorkflowRun = {
  name: "review-changes", summary: "Four reviewers, each followed by a verifier", runId: "wf_0000-bbb", status: "completed", final: true,
  phases: phases.slice(0, 2), durationMs: 499_101, tokens: 467_785, toolCalls: 131,
  agents: [
    { id: "b1", label: "review:functional", phase: "Review", state: "done", tools: 22, durationMs: 264_376 },
    { id: "b2", label: "review:ux", phase: "Review", state: "done", tools: 9, durationMs: 98_000 },
    { id: "b3", label: "verify:functional", phase: "Verify", state: "done", tools: 14, durationMs: 120_500 },
  ],
};
const stopped: WorkflowRun = {
  name: "migrate-tests", runId: "wf_0000-ccc", status: "stopped", phases: [{ title: "Port" }],
  agents: [
    { id: "c1", label: "port:core", phase: "Port", state: "done", tools: 4 },
    { id: "c2", label: "port:app", phase: "Port", state: "error" },
  ],
};

const row = (id: string, wf: () => WorkflowRun, status: "running" | "done" | "error", result?: string, resultChars?: number) => () =>
  ({ id, kind: "tool", name: "Workflow", title: wf().name, detail: wf().summary, status, result, resultChars, workflow: wf() }) as Extract<ChatItem, { kind: "tool" }>;

(core as any).call = async (m: string, p: Record<string, any>) => (m === "chat.output" && p.item === "w2" ? { text: long, kept: true } : {});

// The running run moves on: its design reviewer ends and the report phase starts.
const advance = () =>
  running.update((w) => ({
    ...w,
    agents: [
      ...w.agents.map((a) => (a.id === "a2" ? { ...a, state: "done" as const, last: undefined, tools: 5 } : a)),
      { id: "a4", label: "report", phase: "Report", state: "running" as const, tools: 0 },
    ],
  }));

mount(() => (
  <Window id="main" defaultSize={{ width: 760, height: 900 }}>
    <View class="flex-1 bg-background py-4">
      <ToolRow agent="none" item={row("w1", running, "running")} />
      <ToolRow agent="none" item={row("w2", () => finished, "done", long.slice(0, 3999) + "…", long.length)} />
      <ToolRow agent="none" item={row("w3", () => stopped, "error", "The CLI ended before its workflow finished")} />
      <ToolRow agent="none" item={() => ({ id: "t1", kind: "tool", name: "Bash", title: "npm test", detail: "npm test", status: "done", result: "ok" })} />
      <View class="mt-4 flex-row gap-2 px-7">
        <BaseButton onPress={advance} accessibilityLabel="Advance">
          <View class="h-3 w-3" />
        </BaseButton>
      </View>
    </View>
  </Window>
));
