// The composer alone, with a chat of three sent prompts (no core): ↑ recall and long pastes.
import { mount } from "nsh";
import { Window } from "nsh/desktop";
import { Composer } from "../src/features/Composer";
import { Toasts } from "../src/features/Shell";
import { setChatFixture } from "../src/store";

const agent = { id: "a1", provider: "claude", providerLabel: "Claude Code", state: "idle", title: "Fixture" } as any;
setChatFixture("a1", [
  { id: "1", kind: "user", text: "first prompt" },
  { id: "2", kind: "assistant", text: "ok" },
  { id: "3", kind: "user", text: "second\nhas two lines" },
  { id: "4", kind: "user", text: "third prompt" },
] as any);

mount(() => (
  <Window id="main" defaultSize={{ width: 640, height: 360 }}>
    <Composer agent={agent} />
    <Toasts />
  </Window>
));
