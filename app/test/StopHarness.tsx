// Stop and a question's card over a core whose answers the test gives, one call at a time (no core runs).
import { mount, signal, Text, View } from "nsh";
import { Button as BaseButton } from "nsh/base";
import { Window } from "nsh/desktop";
import { PromptCard } from "../src/features/Composer";
import { Toasts } from "../src/features/Shell";
import { core } from "../src/lib/core";
import type { Agent, PromptCard as Card } from "../src/lib/core";
import { interrupt, isStopping, sendMessage, startStore } from "../src/store";

const calls = signal<string[]>([]);
const open: Record<string, { ok: (v: unknown) => void; fail: (e: Error) => void }[]> = {};
(core as any).call = (m: string, p: any) => {
  if (!/^agents\.(send|interrupt|keys)$/.test(m)) return Promise.resolve({});
  calls.update((l) => [...l, m === "agents.keys" ? `keys:${p.keys}:${(p.question ?? "").replaceAll(" ", "_")}` : m.slice(7)]);
  if (m === "agents.keys") return p.question === card()?.question ? Promise.resolve({}) : Promise.reject(new Error("That question is no longer on screen."));
  return new Promise((ok, fail) => (open[m] ??= []).push({ ok, fail }));
};
const agent = { id: "a1", terminal: "t0", provider: "claude", providerLabel: "Claude Code", cwd: "/tmp", project: "tmp", title: "Fixture", state: "idle", turn: 1, unread: false, createdMs: 0, activityMs: 0, items: 0 } as Agent;
(core as any).start = () => {};
startStore();
const update = (x: Partial<Agent>) => (core as any).emit("agents", { agents: [{ ...agent, ...x }], full: true });
update({});
const ask = (question: string, hint = "esc to cancel"): Card => ({
  question,
  options: [
    { label: "Yes", keys: ["1"], selected: true },
    { label: "Type something else", keys: ["2"], selected: false, input: true },
  ],
  hint,
});
const card = signal<Card | null>(ask("Run ls?"));

const Control = (props: { label: string; run: () => void }) => (
  <BaseButton onPress={props.run} accessibilityLabel={props.label}>
    <View class="h-4 w-4" />
  </BaseButton>
);
mount(() => (
  <Window id="main" defaultSize={{ width: 800, height: 600 }}>
    <View class="flex-1 gap-2 bg-background p-4">
      <Text>{`stopping: ${isStopping("a1")}`}</Text>
      <Text>{`calls: ${calls().join(" ")}`}</Text>
      <View class="flex-row gap-2">
        <Control label="Send" run={() => void sendMessage("a1", "hello")} />
        <Control label="Send command" run={() => void sendMessage("a1", "/usage")} />
        <Control label="Stop" run={() => void interrupt("a1")} />
        <Control label="Send arrives" run={() => open["agents.send"]!.shift()!.ok({})} />
        <Control label="Send fails" run={() => open["agents.send"]!.shift()!.fail(new Error("no"))} />
        <Control label="Stopped" run={() => open["agents.interrupt"]!.shift()!.ok({ outcome: "stopped" })} />
        <Control label="Still working" run={() => open["agents.interrupt"]!.shift()!.ok({ outcome: "still_working" })} />
        <Control label="Goes idle" run={() => update({ state: "idle", turn: 2 })} />
        <Control label="Works" run={() => update({ state: "working", turn: 3 })} />
        <Control label="Next question" run={() => (card.set(null), setTimeout(() => card.set(ask("Run rm?")), 50))} />
        <Control label="Redrawn, then next" run={() => (card.set(ask("Run ls?", "enter to select")), setTimeout(() => card.set(ask("Run rm?")), 250))} />
        <Control label="New hint" run={() => card.set(ask("Run ls?", "enter to select"))} />
      </View>
      <PromptCard agent={agent} card={card()} />
      <Toasts />
    </View>
  </Window>
));
