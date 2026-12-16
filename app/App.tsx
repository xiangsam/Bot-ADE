// ADE: one window, a sidebar inbox of agents and the selected agent's chat or terminal.
import { keymap, mount, View } from "nsh";
import { Window } from "nsh/desktop";
import { AgentView } from "./src/features/AgentView";
import { NewAgentDialog } from "./src/features/NewAgent";
import { CommandPalette, EmptyState, Toasts } from "./src/features/Shell";
import { Sidebar } from "./src/features/Sidebar";
import {
  interrupt,
  isNewAgentOpen,
  isPaletteOpen,
  selectAdjacent,
  selectedAgentId,
  setNewAgentOpen,
  setPaletteOpen,
  startStore,
  toggleViewMode,
} from "./src/store";

startStore();

function App() {
  keymap.bind({
    "mod+n": () => setNewAgentOpen(true),
    "mod+k": () => setPaletteOpen(!isPaletteOpen()),
    "mod+j": () => toggleViewMode(),
    "mod+.": () => {
      const id = selectedAgentId();
      if (id) interrupt(id);
    },
    "mod+alt+down": () => selectAdjacent(1),
    "mod+alt+up": () => selectAdjacent(-1),
  });
  return (
    <View class="flex-1 flex-row bg-background">
      <Sidebar />
      <View class="flex-1">
        {selectedAgentId() ? <AgentView id={selectedAgentId()!} /> : <EmptyState />}
      </View>
      <Toasts />
      <If when={isNewAgentOpen()}>
        <NewAgentDialog />
      </If>
      <CommandPalette />
    </View>
  );
}

mount(() => (
  <Window id="main" defaultSize={{ width: 1280, height: 820 }}>
    {App}
  </Window>
));
