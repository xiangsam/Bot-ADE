// Agent rows with sub-agent progress, and a tool row whose output is longer than the chat
// carries, for screenshots (no core needed).
import { mount, View } from "nsh";
import { Window } from "nsh/desktop";
import { ToolRow } from "../src/features/ChatView";

const out = Array.from({ length: 3000 }, (_, i) => String(i + 1)).join("\n");
const item = () => ({ id: "t", kind: "tool" as const, name: "bash", title: "seq 1 3000", detail: "seq 1 3000", status: "done" as const, result: out.slice(0, 3999) + "…", resultChars: out.length });

mount(() => (
  <Window id="main" defaultSize={{ width: 760, height: 820 }}>
    <View class="flex-1 bg-background py-4">
      <ToolRow agent="none" item={() => ({ id: "a1", kind: "tool", name: "Agent", title: "Agent · Review the diff", detail: "Review it", status: "running", progress: { tools: 7, last: "Read ChatView.tsx" } })} />
      <ToolRow agent="none" item={() => ({ id: "a2", kind: "tool", name: "Agent", title: "Agent · Find the flaky test", detail: "Find it", status: "done", result: "It's the drag test.", progress: { tools: 23 } })} />
      <ToolRow agent="none" item={item} />
    </View>
  </Window>
));
