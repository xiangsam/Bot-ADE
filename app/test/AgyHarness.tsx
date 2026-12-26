// An Antigravity agent on the fake core (test/fake-core.ts): its chat, its footer's menus, and what
// each pick asked the core. No CLI runs.
import { mount, Text, View } from "nsh";
import { Button as BaseButton } from "nsh/base";
import { Window } from "nsh/desktop";
import { calls, installFakeCore, play, state } from "./fake-core";

installFakeCore();

const Control = (props: { label: string; run: () => void }) => (
  <BaseButton onPress={props.run} accessibilityLabel={props.label} class="h-[2px] w-[2px]">
    <Text class="text-[1px] opacity-0">{props.label}</Text>
  </BaseButton>
);
const said = (items: any[]) => items.map((i) => (i.type === "separator" ? "—" : `${i.checked ? "✓" : ""}${i.label}${i.disabled ? " (off)" : ""}`)).join(" | ");

Promise.all([import("../src/store"), import("../src/features/Sidebar"), import("../src/features/AgentView"), import("../src/features/Composer"), import("../src/features/Shell")]).then(([store, { Sidebar }, { AgentView }, C, { EmptyState }]) => {
  store.startStore();
  setTimeout(() => (play.agy(), setTimeout(() => store.select("g1"), 50)), 100);
  const a = () => store.agentById("g1");
  const pick = (menu: (a: any) => any[], label: string) => menu(a()).find((i) => i.label === label)?.onSelect?.();
  const set = (patch: any) => play.patch("g1", patch);
  // Every name the footer's model had, in order.
  const names: string[] = [];
  const named = (n: string) => (n && n !== names.at(-1) && names.push(n), names.join(" > "));
  mount(() => (
    <Window id="main" defaultSize={{ width: 1280, height: 820 }}>
      <View class="flex-1">
        <View class="h-[2px] flex-row overflow-hidden">
          <Text class="text-[1px] opacity-0">{`calls: ${JSON.stringify(calls().filter((c) => /^agents\.(send|queue|keys|setMode|setEffort|goal|rewind)$/.test(c.m)).map((c) => [c.m, c.p.option ?? c.p.text ?? c.p.mode ?? c.p.effort ?? c.p.item]))}`}</Text>
          <Text class="text-[1px] opacity-0">{`mode: ${a() ? said(C.modeMenu(a()!)) : ""}`}</Text>
          <Text class="text-[1px] opacity-0">{`effort: ${a() ? said(C.effortMenu(a()!)) : ""}`}</Text>
          <Text class="text-[1px] opacity-0">{`model: ${a() ? said(C.modelMenu(a()!)) : ""}`}</Text>
          <Control label="Pick Plan" run={() => pick(C.modeMenu, "Plan")} />
          <Control label="Pick High" run={() => pick(C.effortMenu, "High")} />
          <Control label="Pick Extra High" run={() => pick(C.effortMenu, "Extra High")} />
          <Control label="Lacks Pi" run={() => store.setInstalledClis(["claude", "codex", "pi", "agy"].map((id) => ({ id, ...(id === "pi" ? {} : { path: `/bin/${id}` }) })) as any)} />
          <Control label="Lacks Claude" run={() => store.setInstalledClis(["claude", "codex", "pi", "agy"].map((id) => ({ id, ...(id === "claude" ? {} : { path: `/bin/${id}` }) })) as any)} />
          <Control label="Pick Neon" run={() => pick(C.modelMenu, "Gemini Neon")} />
          <Control label="Set working" run={() => set({ state: "working" })} />
          <Control label="Set always proceed" run={() => set({ modeLabel: "Always proceed" })} />
          <Control label="Set orchestrator" run={() => set({ modelChoice: { id: "gemini-pro-orchestrator", label: "Orchestrator (Carbon)" }, effort: undefined })} />
          <Control label="Plan waits" run={() => play.agyPlan()} />
          <Control label="Pick Neon, Carbon" run={() => (pick(C.modelMenu, "Gemini Neon"), setTimeout(() => pick(C.modelMenu, "Gemini Carbon"), 60))} />
          <Control label="Sends fail" run={() => (state.fail["agents.send"] = "timeout")} />
          <Control label="Toggle sidebar" run={() => store.toggleSidebar()} />
          <Control label="Widen sidebar" run={() => store.setSidebarWidth(store.sidebarWidth() + 80)} />
          <Control label="Open files" run={() => store.toggleFiles()} />
          <Control label="Send reply" run={() => void store.sendMessage("g1", "Skip step 2")} />
          <Control label="Set snoozed" run={() => set({ state: "ended", asleep: true })} />
          <Text class="text-[1px] opacity-0">{`named: ${named(a() ? C.modelText(a()!) : "")}`}</Text>
          <Text class="text-[1px] opacity-0">{`sidebar: ${store.isSidebarShown()}`}</Text>
          <Text class="text-[1px] opacity-0">{`draft: ${JSON.stringify(store.draftOf("g1"))}`}</Text>
          <Control label="Show new agent" run={() => store.select(null)} />
          <Control label="Open changes" run={() => store.toggleChanges()} />
        </View>
        <View class="flex-1 flex-row">
          <Sidebar />
          <View class="flex-1 bg-background">{store.selectedAgentId() ? <AgentView id={store.selectedAgentId()!} /> : <EmptyState />}</View>
        </View>
      </View>
    </Window>
  ));
});
