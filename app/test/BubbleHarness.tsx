// The user's bubbles with images, sent and queued, for screenshots (no core needed).
import { mount, Scroll } from "nsh";
import { Window } from "nsh/desktop";
import { QueuedRow, UserRow } from "../src/features/ChatView";

// Any six PNGs with these names; a missing one shows as the placeholder a lost image gets.
const SHOTS = "/tmp/ade-shots";
const pics = ["v1011-find-reply-light.png", "v1013-image-bubbles-dark.png", "v105-output-light.png", "v101-slash-dark.png", "v1011-find-user-dark.png", "v106-output-dark.png"].map((f) => `${SHOTS}/${f}`);
const user = (id: string, text: string, images?: number, imagePaths?: string[]) => () => ({ id, kind: "user" as const, text, images, imagePaths, ts: new Date().toISOString() });

mount(() => (
  <Window id="main" defaultSize={{ width: 720, height: 980 }}>
    <Scroll class="flex-1 bg-background" contentClass="py-4">
            <UserRow item={user("b", "", 2, pics.slice(1, 3))} />
      <UserRow item={user("c", "Compare all of these", 6, pics)} />
      <UserRow item={user("t", "These three", 3, pics.slice(0, 3))} />
      <UserRow item={user("d", "", 1)} />
      <QueuedRow agentId="x" item={{ key: "q", text: "And this one?", images: pics.slice(3, 4), ms: 0 }} to="Codex" />
    </Scroll>
  </Window>
));
