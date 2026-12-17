// The composer after Claude Code reported a usage limit (no core): the strip offering to continue.
import { mount, View } from "nsh";
import { Window } from "nsh/desktop";
import { Composer } from "../src/features/Composer";
import { setChatFixture } from "../src/store";

const agent = { id: "a1", provider: "claude", providerLabel: "Claude Code", state: "done", title: "Fixture" } as any;
const later = new Date(Date.now() + 2 * 3_600_000);
const h = later.getHours() % 12 || 12;
setChatFixture("a1", [
  { id: "1", kind: "user", text: "Refactor the parser" },
  { id: "2", kind: "assistant", text: `5-hour limit reached ∙ resets ${h}${later.getHours() < 12 ? "am" : "pm"}`, ts: new Date().toISOString() },
] as any);

mount(() => (
  <Window id="main" defaultSize={{ width: 720, height: 300 }}>
    <View class="flex-1 justify-end bg-background p-4">
      <Composer agent={agent} />
    </View>
  </Window>
));
