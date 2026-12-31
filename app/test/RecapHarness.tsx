// What Claude Code kept as a summary, and its recap card between a reply and the next prompt (no core needed).
import { mount, Scroll } from "nsh";
import { Window } from "nsh/desktop";
import { Row } from "../src/features/ChatView";

const items = [
  { id: "s", kind: "assistant" as const, summary: true as const, text: "The form checks too late; I'm moving that to blur." },
  { id: "a", kind: "assistant" as const, text: "The login form now validates on blur." },
  { id: "r", kind: "system" as const, tone: "recap" as const, text: "You're fixing the login flow: validation is done and the tests pass. Next, review the error copy and send the change for review." },
  { id: "u", kind: "user" as const, text: "ok, review the error copy" },
];

mount(() => (
  <Window id="main" defaultSize={{ width: 720, height: 420 }}>
    <Scroll class="flex-1 bg-background" contentClass="px-6 py-4">
      {items.map((it) => (
        <Row agent="x" item={() => it as any} provider="claude" />
      ))}
    </Scroll>
  </Window>
));
