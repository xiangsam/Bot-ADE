// Sub-agent rows and the sheet their Open buttons bring up, with the core's answers made here:
// a sub-agent's chat with a nested one, a workflow's agent not written yet, and one that fails.
import { mount, signal, Text, View } from "nsh";
import { Window } from "nsh/desktop";
import { ToolRow } from "../src/features/ChatView";
import { SubagentSheet } from "../src/features/Subagent";
import { core } from "../src/lib/core";
import { agentById, select, setAgentFixture } from "../src/store";
import type { ChatItem, SubHeader } from "../src/lib/core";

type Tool = Extract<ChatItem, { kind: "tool" }>;
const long = Array.from({ length: 300 }, (_, i) => `line ${i + 1} of the parser`).join("\n");

const chatsByRef: Record<string, { title: string; sub: SubHeader; items: ChatItem[]; more?: number }> = {
  "claude:aaa111": {
    title: "Review the parser",
    sub: { ref: "claude:aaa111", title: "Review the parser", type: "general-purpose", model: "model-a", depth: 1, status: "running", description: "Review the parser" },
    more: 12,
    items: [
      { id: "s0", kind: "user", text: "Look at the parser and report what breaks." },
      { id: "tu1", kind: "tool", name: "Read", title: "Read parse.ts", detail: "/tmp/x/parse.ts", status: "done", result: long.slice(0, 3999) + "…", resultChars: long.length },
      { id: "tu2", kind: "tool", name: "Agent", title: "Agent · Check the tests", detail: "Run the tests", status: "done", result: "Tests pass", sub: { ref: "claude:ccc333", type: "Explore", status: "done" } },
      { id: "s7", kind: "user", text: "Also check the lexer", from: "parent" },
      { id: "s11", kind: "assistant", text: "The parser is fine; the lexer drops a trailing newline." },
    ],
  },
  "claude:ccc333": {
    title: "Check the tests",
    sub: { ref: "claude:ccc333", title: "Check the tests", type: "Explore", model: "model-a", depth: 2, status: "done", tokens: 12_400, durationMs: 45_000 },
    items: [
      { id: "n0", kind: "user", text: "Run the tests" },
      { id: "n1", kind: "tool", name: "Bash", title: "npm test", detail: "npm test", status: "done", result: "42 passing" },
      { id: "n2", kind: "assistant", text: "Tests pass." },
    ],
  },
  "claude:eee555": { title: "research:parser", sub: { ref: "claude:eee555", title: "research:parser", type: "workflow-subagent", name: "review-changes", phase: "Research", status: "running", missing: true }, items: [] },
};

const calls = signal<string[]>([]);
(core as any).call = async (m: string, p: Record<string, any>) => {
  calls.update((c) => [...c, `${m} ${p.ref ?? p.key ?? p.item ?? ""}`]);
  if (m === "chat.subagent") {
    const c = chatsByRef[p.ref];
    if (!c) throw new Error("That isn't a sub-agent this app can open.");
    return { key: `${p.id}/sub/${p.ref}`, items: c.items, more: c.more ?? 0, title: c.title, sub: c.sub };
  }
  if (m === "chat.open") return { items: [], more: 0, agent: agentById(p.id) };
  if (m === "chat.subagent.page") return { items: [{ id: "e1", kind: "user", text: "An earlier message" }], more: 0 };
  if (m === "chat.output") return { text: long, kept: true };
  if (m === "files.list") return [];
  return {};
};

const agentRow: Tool = { id: "ag", kind: "tool", name: "Agent", title: "Agent · Review the parser", detail: "Look at the parser", status: "running", progress: { tools: 3, last: "Read parse.ts" }, sub: { ref: "claude:aaa111", type: "general-purpose" } };
const workflowRow: Tool = {
  id: "wf", kind: "tool", name: "Workflow", title: "review-changes", status: "running",
  workflow: { name: "review-changes", status: "running", phases: [{ title: "Research" }], agents: [{ id: "eee555", label: "research:parser", phase: "Research", state: "running", tools: 0 }] },
};
const broken: Tool = { id: "bad", kind: "tool", name: "Agent", title: "Agent · Gone", status: "done", sub: { ref: "claude:zzz999" } };

// A sheet opens only over the agent it belongs to, so that agent is the selected one, as in the app.
setAgentFixture({ id: "p1", provider: "claude", providerLabel: "Claude Code", state: "working", title: "Parser", activityMs: 1, project: "p", cwd: "/tmp" } as any);
select("p1");

mount(() => (
  <Window id="main" defaultSize={{ width: 1100, height: 760 }}>
    <View class="flex-1 bg-background py-4">
      <ToolRow agent="p1" item={() => agentRow} />
      <ToolRow agent="p1" item={() => workflowRow} />
      <ToolRow agent="p1" item={() => broken} />
      <ToolRow agent="p1" item={() => ({ id: "t1", kind: "tool", name: "Bash", title: "npm test", status: "done", result: "ok" })} />
      <Text class="absolute bottom-1 left-2 text-[9px] text-faint">{`closed: ${calls().filter((c) => c.startsWith("chat.subagent.close")).length}`}</Text>
      <SubagentSheet />
    </View>
  </Window>
));

