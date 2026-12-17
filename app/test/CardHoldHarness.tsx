// An agent waiting on a question that, once answered, goes on to its next question with a read of
// the screen between where it isn't waiting (as AskUserQuestion with several questions does).
import { mount, signal, Text } from "nsh";
import { Window } from "nsh/desktop";
import { AgentView } from "../src/features/AgentView";
import * as presence from "../src/ui/Presence";
import { agentById, setAgentFixture, select } from "../src/store";

const q = (question: string) => ({ question, options: [{ label: "Yes", keys: ["1"] }, { label: "No", keys: ["2"] }] });
setAgentFixture({ id: "c1", provider: "claude", providerLabel: "Claude Code", state: "blocked", prompt: q("First question?"), title: "Chat", activityMs: 1, project: "p", cwd: "/tmp" } as any);
select("c1");

const result = signal("");
setTimeout(() => {
  const exits = presence.presenceExits;
  setAgentFixture({ ...agentById("c1")!, state: "working", prompt: null } as any);
  setTimeout(() => {
    setAgentFixture({ ...agentById("c1")!, state: "blocked", prompt: q("Second question?") } as any);
    setTimeout(() => result.set(`exits ${presence.presenceExits - exits}`), 900);
  }, 100);
}, 400);

mount(() => (
  <Window id="main" defaultSize={{ width: 900, height: 600 }}>
    <Text>{result()}</Text>
    <AgentView id="c1" />
  </Window>
));
