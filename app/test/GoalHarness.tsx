// The composer's goal strip and effort menus (no core): the core's calls are recorded, not sent.
import { mount, signal, Text, View } from "nsh";
import { Button as BaseButton } from "nsh/base";
import { Window } from "nsh/desktop";
import { Composer, effortMenu, modeMenu } from "../src/features/Composer";
import { agentById, providerModes, setAgentFixture } from "../src/store";
import { core } from "../src/lib/core";
import type { Agent } from "../src/lib/core";

const base: Agent = {
  id: "c1", terminal: "t0", provider: "claude", providerLabel: "Claude Code", cwd: "/tmp/x", project: "x",
  title: "Fixture", state: "idle", turn: 1, unread: false, createdMs: 0, activityMs: 0, items: 0,
};
setAgentFixture({ ...base, effort: "high" });
setAgentFixture({ ...base, id: "x1", provider: "codex", providerLabel: "Codex", effort: "persistent", fast: true, plan: true, goal: { text: "All tests pass", status: "paused" } });
setAgentFixture({ ...base, id: "c2", goal: { text: "The build is green", status: "achieved" } });
// Snoozed (its CLI stopped), and one just switched to Opus by /model (no reply from it yet).
setAgentFixture({ ...base, id: "s1", state: "ended", asleep: true, effort: "high" });
setAgentFixture({ ...base, id: "c3", model: "sonnet", effort: "high", modelChoice: { id: "opus", label: "Opus" } });
providerModes.set({ codex: { label: "Access", options: [{ id: "read-only", label: "Read Only" }] } });

// What the composer asked the core, as text the test reads.
const calls = signal<string[]>([]);
(core as any).call = async (m: string, p: Record<string, any>) => {
  calls.set([...calls(), `${m} ${JSON.stringify(p)}`]);
  if (m === "agents.goal") return { goal: p.action === "clear" ? null : { text: p.text ?? agentById(p.id)?.goal?.text ?? "", status: p.action === "pause" ? "paused" : "active" } };
  return {};
};

const shown = signal("c1");
const labels = (items: any[]) =>
  items.map((i) => (i.type === "separator" ? "—" : `${i.checked ? "✓" : ""}${i.label}${i.disabled ? " (off)" : ""}`)).join(" | ");

mount(() => (
  <Window id="main" defaultSize={{ width: 720, height: 420 }}>
    <View class="flex-1 justify-end gap-2 bg-background p-4">
      <View class="flex-row gap-2">
        {["c1", "x1", "c2"].map((id) => (
          <BaseButton onPress={() => shown.set(id)} accessibilityLabel={`Show ${id}`}>
            <View class="h-4 w-4" />
          </BaseButton>
        ))}
      </View>
      <Text>{`claude effort: ${labels(effortMenu(agentById("c1")!))}`}</Text>
      <Text>{`codex effort: ${labels(effortMenu(agentById("x1")!))}`}</Text>
      <Text>{`codex mode: ${labels(modeMenu(agentById("x1")!))}`}</Text>
      <Text>{`snoozed effort: ${labels(effortMenu(agentById("s1")!))}`}</Text>
      <Text>{`opus pick effort: ${labels(effortMenu(agentById("c3")!))}`}</Text>
      <Text>{`calls: ${calls().join(" ; ")}`}</Text>
      <Composer agent={agentById(shown())!} />
    </View>
  </Window>
));
