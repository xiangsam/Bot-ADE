// An agent's terminal on the fake core: the wheel goes to the program as mouse reports only once
// it turned the mouse on (Claude Code's fullscreen TUI), in its encoding.
import { mount, Text, View } from "nsh";
import { Window } from "nsh/desktop";
import { calls, emit, installFakeCore } from "./fake-core";

installFakeCore();
Promise.all([import("../src/store"), import("../src/features/TerminalPane")]).then(([store, { TerminalPane }]) => {
  store.startStore();
  // The fake core numbers streams 1, 2, …: the pane's is the latest (it attaches again when the
  // agent list names another terminal).
  const stream = () => String(calls().filter((c) => c.m === "term.attach").length || "");
  const input = () => JSON.stringify(calls().filter((c) => c.m === "term.input").map((c) => c.p.data));
  mount(() => (
    <Window id="main" defaultSize={{ width: 700, height: 420 }}>
      <View class="flex-1">
        <Text>{`input: ${input()}`}</Text>
        <Text>{`attached: ${stream()}`}</Text>
        <Text>{`seq: ${calls().filter((c) => c.m.startsWith("term.") && c.m !== "term.input").map((c) => c.m).join(",")}`}</Text>
        <View role="button" onPress={() => emit("term.data", { stream: stream(), data: "\x1b[?1049h\x1b[?1002h\x1b[?1006h" })} accessibilityLabel="Mouse on" class="h-[16px]" />
        <View role="button" onPress={() => emit("term.data", { stream: stream(), data: "\x1b[?1002l\x1b[?1049l" })} accessibilityLabel="Mouse off" class="h-[16px]" />
        <View role="button" onPress={() => emit("term.data", { stream: stream(), data: "\x1b]52;c;5aSN5Yi2IGNvcHk=\x07" })} accessibilityLabel="Copy" class="h-[16px]" />
        <TerminalPane agentId="a1" />
      </View>
    </Window>
  ));
});
