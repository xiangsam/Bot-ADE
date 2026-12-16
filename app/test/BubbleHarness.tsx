// The user's bubbles with images, sent and queued, for screenshots (no core needed).
import { mount, View } from "nsh";
import { Window } from "nsh/desktop";
import { QueuedRow, UserRow } from "../src/features/ChatView";

const user = (id: string, text: string, images?: number) => () => ({ id, kind: "user" as const, text, images, ts: new Date().toISOString() });

mount(() => (
  <Window id="main" defaultSize={{ width: 640, height: 420 }}>
    <View class="flex-1 bg-background py-4">
      <UserRow item={user("a", "What does this screen show?", 1)} />
      <UserRow item={user("b", "", 1)} />
      <UserRow item={user("c", "", 3)} />
      <QueuedRow text="" images={1} to="Codex" />
      <QueuedRow text="Compare these two" images={2} to="Codex" />
    </View>
  </Window>
));
