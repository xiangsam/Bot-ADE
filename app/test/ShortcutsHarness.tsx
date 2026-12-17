// Settings ▸ Shortcuts alone (no core): recording a key, conflicts, defaults.
import { mount, View } from "nsh";
import { Window } from "nsh/desktop";
import { ShortcutsPane } from "../src/features/Settings";
import { setKey } from "../src/lib/commands";

// A clash to begin with: New agent on the palette's ⌘K.
setKey("newAgent", "mod+k");

mount(() => (
  <Window id="main" defaultSize={{ width: 640, height: 900 }}>
    <View class="flex-1 gap-4 p-4">
      <ShortcutsPane />
    </View>
  </Window>
));
