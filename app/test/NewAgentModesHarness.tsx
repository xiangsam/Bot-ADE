// New Agent alone (no core), with the start modes and efforts the core would list.
import { mount } from "nsh";
import { Window } from "nsh/desktop";
import { NewAgentDialog } from "../src/features/NewAgent";
import { providerEfforts, providerModels, providerModes, setNewAgentOpen } from "../src/store";

const opts = (ids: string[]) => ids.map((id) => ({ id, label: id === "off" ? "Thinking off" : id.charAt(0).toUpperCase() + id.slice(1) }));
providerModes.set({
  claude: { label: "Permissions", options: opts(["plan", "auto", "acceptEdits", "bypassPermissions"]) },
  pi: { label: "Thinking", options: opts(["off", "minimal", "low", "medium", "high", "xhigh", "max"]) },
});
providerEfforts.set({ claude: opts(["low", "medium", "high", "xhigh", "max"]), codex: opts(["minimal", "low", "medium", "high", "xhigh"]) });
// A Codex model that offers the fast tier and its own levels.
providerModels.set({ codex: { default: "model-a", models: [{ id: "model-a", label: "Model A", efforts: ["none", "low", "high"], defaultEffort: "low", fast: true }] } });
setNewAgentOpen(true);
mount(() => (
  <Window id="main" defaultSize={{ width: 720, height: 760 }}>
    <NewAgentDialog />
  </Window>
));
