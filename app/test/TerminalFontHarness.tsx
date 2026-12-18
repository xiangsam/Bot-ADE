// Settings ▸ Appearance's terminal font rows (no core: fs.fonts is answered here).
import { mount, Text, View } from "nsh";
import { Window } from "nsh/desktop";
import { TerminalFontRows } from "../src/features/TerminalFont";
import { core } from "../src/lib/core";
import { settings } from "../src/store";
import { Group } from "../src/ui/Form";

(core as any).call = async (method: string) => (method === "fs.fonts" ? ["Menlo", "JetBrains Mono"] : {});

mount(() => (
  <Window id="main" defaultSize={{ width: 640, height: 420 }}>
    <View class="flex-1 gap-3 bg-background p-6">
      <Group>
        <TerminalFontRows />
      </Group>
      <Text class="text-[11px] text-faint">{`font: ${settings().terminalFontFamily ?? "system"} · size: ${settings().terminalFont ?? 12}`}</Text>
    </View>
  </Window>
));
