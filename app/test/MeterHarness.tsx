// The context meter at the levels that change its look, for screenshots (no core needed).
import { mount, Text, View } from "nsh";
import { Window } from "nsh/desktop";
import { ContextMeter } from "../src/features/AgentView";

const WINDOW = 258_400;
const LEVELS = [
  { name: "2%", usage: { context: 5_200, window: WINDOW } },
  { name: "40%", usage: { context: 103_000, window: WINDOW } },
  { name: "80%", usage: { context: 206_700, window: WINDOW } },
  { name: "95%", usage: { context: 245_500, window: WINDOW } },
  { name: "no window", usage: { context: 8_796, cost: 0.0012 } },
];

mount(() => (
  <Window id="main" defaultSize={{ width: 420, height: 260 }}>
    <View class="flex-1 gap-2 bg-background p-6">
      <Each of={LEVELS} key="index">
        {(l) => (
          <View class="h-[36px] flex-row items-center gap-4 border-b border-line">
            <Text class="w-[90px] text-[12px] text-muted-foreground">{l().name}</Text>
            <ContextMeter usage={l().usage} />
          </View>
        )}
      </Each>
    </View>
  </Window>
));
