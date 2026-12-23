// Two long chats on the fake core (test/fake-core.ts), with the sidebar to switch between them:
// where each was read to is kept when the other is opened. "Fix the login form" comes as from a
// far machine: a few rows at first, its whole window seconds later. No core runs.
import { mount, View } from "nsh";
import { Window } from "nsh/desktop";
import { core, type ChatItem } from "../src/lib/core";
import { emit, installFakeCore, state } from "./fake-core";

installFakeCore();
const long = (p: string): ChatItem[] =>
  Array.from({ length: 80 }, (_, i) =>
    i % 4 === 0 ? { id: `${p}u${i}`, kind: "user", text: `Question ${i}` } : { id: `${p}a${i}`, kind: "assistant", text: `Answer ${i}\n\n${"Some words here. ".repeat(20 + (i % 7) * 15)}` },
  );
const fake = core.call;
core.call = (async (m: string, p: any = {}) => {
  if (m === "chat.open" && p.id === "a1") {
    const all = long("a1");
    setTimeout(() => emit("chat.reset", { id: "a1", items: all.slice(-60), more: 20 }), 1800);
    setTimeout(() => emit("chat.reset", { id: "a1", items: all, more: 0 }), 3200);
    return { items: all.slice(-6), more: 74, agent: state.agents.find((a) => a.id === p.id) };
  }
  if (m === "chat.open" && p.id === "buildbox:b1") return { items: long(p.id), more: 0, agent: state.agents.find((a) => a.id === p.id) };
  return fake(m, p);
}) as typeof core.call;

Promise.all([import("../src/store"), import("../src/features/Sidebar"), import("../src/features/AgentView")]).then(([store, { Sidebar }, { AgentView }]) => {
  store.startStore();
  mount(() => (
    <Window id="main" defaultSize={{ width: 1100, height: 760 }}>
      <View class="flex-1 flex-row">
        <View class="w-[260px]">
          <Sidebar />
        </View>
        <View class="flex-1">{store.selectedAgentId() ? <AgentView id={store.selectedAgentId()!} /> : null}</View>
      </View>
    </Window>
  ));
});
