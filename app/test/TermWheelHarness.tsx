// An agent's terminal on the fake core: the wheel goes to the program as mouse reports only once
// it turned the mouse on (Claude Code's fullscreen TUI), in its encoding.
import { mount, Text, View } from "nsh";
import { Window } from "nsh/desktop";
import { calls, emit, installFakeCore } from "./fake-core";

installFakeCore();
Promise.all([import("../src/store"), import("../src/features/TerminalPane")]).then(([store, { TerminalPane }]) => {
  store.setAgentFixture({ id: "c1", provider: "claude", providerLabel: "Claude Code", state: "working", title: "Chat", activityMs: 1, project: "p", cwd: "/tmp", terminal: "t1" } as any);
  store.startStore();
  const stream = () => calls().filter((c) => c.m === "term.attach").length ? "1" : "";
  const input = () => JSON.stringify(calls().filter((c) => c.m === "term.input").map((c) => c.p.data));
  mount(() => (
    <Window id="main" defaultSize={{ width: 700, height: 420 }}>
      <View class="flex-1">
        <Text>{`input: ${input()}`}</Text>
        <Text>{`attached: ${stream()}`}</Text>
        <View role="button" onPress={() => emit("term.data", { stream: "1", data: "\x1b[?1049h\x1b[?1000h\x1b[?1006h" })} accessibilityLabel="Mouse on" class="h-[16px]" />
        <View role="button" onPress={() => emit("term.data", { stream: "1", data: "\x1b[?1000l\x1b[?1049l" })} accessibilityLabel="Mouse off" class="h-[16px]" />
        <TerminalPane agentId="c1" />
      </View>
    </Window>
  ));
});
