// New Agent alone (no core), open: choosing several harnesses.
import { mount } from "nsh";
import { Window } from "nsh/desktop";
import { NewAgentDialog } from "../src/features/NewAgent";
import { setNewAgentOpen } from "../src/store";

setNewAgentOpen(true);
mount(() => (
  <Window id="main" defaultSize={{ width: 720, height: 760 }}>
    <NewAgentDialog />
  </Window>
));
