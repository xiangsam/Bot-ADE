// The context meter alone: Codex's numbers (a known window) and Claude Code's (none).
import { mount, View } from "nsh";
import { Window } from "nsh/desktop";
import { ContextMeter } from "../src/ui/Meter";

mount(() => (
  <Window id="main" defaultSize={{ width: 520, height: 340 }}>
    <View class="flex-1 justify-end bg-background p-4">
      <View class="items-end gap-2">
        <View testID="claude">
          <ContextMeter usage={{ context: 61_200, input: 9_400, cached: 412_000, output: 8_500, lastCache: 0.93, tools: 12 }} />
        </View>
        <View testID="compacts">
          <ContextMeter usage={{ context: 156_000, window: 524_288, compactAt: 400_000, tools: 34 }} />
        </View>
        <View testID="codex">
          <ContextMeter usage={{ context: 192_000, window: 400_000, input: 1_100_000, cached: 700_000, output: 8_500, lastCache: 0.48, cost: 5.82, tools: 30, limits: [{ usedPercent: 42, windowMinutes: 300 }, { usedPercent: 12, windowMinutes: 10_080, resetsAt: Date.now() + 3 * 86_400_000 }] }} />
        </View>
      </View>
    </View>
  </Window>
));
