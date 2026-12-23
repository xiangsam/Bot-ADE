// Replies with a quote in a thread's chat: one sent before quotes were made plain, a short one, one
// with a find in its quote and text, a queued one (no core needed).
import { mount, Scroll } from "nsh";
import { Window } from "nsh/desktop";
import { QueuedRow, UserRow } from "../src/features/ChatView";

const user = (id: string, text: string) => () => ({ id, kind: "user" as const, text, ts: new Date().toISOString() });
const OLD = "在直接放开跑前，`vm-8-247-tencentos:856f7505` 的只读预检抓出了 **3 个必须先修的前置阻断**（否则不会省钱、会卡死在跑本地综艺，补".padEnd(80, "跑").slice(0, 80);

mount(() => (
  <Window id="main" defaultSize={{ width: 760, height: 560 }}>
    <Scroll class="flex-1 bg-background" contentClass="py-4">
      <UserRow item={user("a", `> ${OLD}\n\n没问题，补齐一并清理hold`)} />
      <UserRow item={user("b", "> Drafted the release notes.\n\nShip it")} />
      <UserRow item={user("c", "> The fix is in.\n\nMerge the fix")} find={{ ranges: [{ start: 4, end: 7 }, { start: 25, end: 28 }], current: 1, row: true, rowCurrent: true }} />
      <UserRow item={() => ({ id: "d", kind: "user" as const, text: "> See the screen.", images: 1, ts: new Date().toISOString() })} />
      <QueuedRow agentId="x" item={{ key: "q2", text: "> Only a picture.\n\n", images: ["/tmp/none.png"], ms: 0 }} to="Claude Code" />
      <QueuedRow agentId="x" item={{ key: "q", text: "> The login fix is merged in app.\n\nAnd the logs", images: [], ms: 0 }} to="Claude Code" />
    </Scroll>
  </Window>
));
