// An agent's terminal view (no core) whose agent, and another, update as working agents' do every
// 60 ms. It then shows how many terminal panes were made: one, not one per update.
import { mount, signal, Text } from "nsh";
import { Window } from "nsh/desktop";
import { AgentView } from "../src/features/AgentView";
import * as pane from "../src/features/TerminalPane";
import { agentById, setAgentFixture, select } from "../src/store";

const base = { id: "t1", provider: "shell", providerLabel: "Terminal", state: "working", title: "Shell", activityMs: 1, project: "p", cwd: "/tmp" } as any;
setAgentFixture(base);
setAgentFixture({ ...base, id: "c1", provider: "claude", providerLabel: "Claude Code", title: "Chat" });
select("t1");

const result = signal("");
let i = 0;
const tick = () => {
  if (i === 8) {
    // The same agent sent again unchanged keeps its object.
    const before = agentById("c1");
    setAgentFixture({ ...before! });
    return result.set(`made ${pane.terminalPanesMade}; same ${agentById("c1") === before}`);
  }
  setAgentFixture({ ...agentById("t1")!, lastText: `line ${i}`, activityMs: 10 + i });
  setAgentFixture({ ...agentById("c1")!, lastText: `other ${i}`, activityMs: 20 + i });
  i++;
  setTimeout(tick, 20);
};
setTimeout(tick, 20);

mount(() => (
  <Window id="main" defaultSize={{ width: 900, height: 600 }}>
    <Text>{result()}</Text>
    <AgentView id="t1" />
  </Window>
));
