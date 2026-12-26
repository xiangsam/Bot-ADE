// Links in replies, a long Inbox and Settings over the start screen, on the fake core
// (test/fake-core.ts). "src/new.ts" is on a1's file list only from its second listing on, as a file
// the agent has just made; Shepherd's Inbox opens on tool rows only, its messages in the pages before.
import { mount, Text, View } from "nsh";
import { Button as BaseButton } from "nsh/base";
import { Window } from "nsh/desktop";
import { core, type ChatItem } from "../src/lib/core";
import { emit, installFakeCore, play, state } from "./fake-core";

installFakeCore();
let listed = 0;
const page: ChatItem[] = Array.from({ length: 30 }, (_, i) => (i % 2 ? { id: `old-r${i}`, kind: "assistant", text: `Old reply ${i}` } : { id: `old-u${i}`, kind: "user", text: `Old question ${i}` }));
const steps: ChatItem[] = Array.from({ length: 20 }, (_, i) => ({ id: `s${i}`, kind: "tool", name: "Bash", title: `step ${i}`, status: "done" }));
const fake = core.call;
core.call = (async (m: string, p: any = {}) => {
  if (m === "files.list" && p.id === "a1") return listed++ ? ["src/old.ts", "src/new.ts"] : ["src/old.ts"];
  if (m === "files.read" && p.path === "src/gone.ts") throw Object.assign(new Error("There is no file src/gone.ts."), { kind: "not_found" });
  if (m === "files.read" && p.id === "a1") return { path: p.path, size: 9, text: `// text of ${p.path}\n` };
  if (m === "chat.open" && p.id === "a1")
    return { items: [{ id: "u", kind: "user", text: "go" }, { id: "r", kind: "assistant", text: "[NEWFILE](src/new.ts:1)\n\n[GONEFILE](src/gone.ts)\n\n[OUTSIDE](/Users/me/notes/plan.md:3)\n\n~/other/log.txt" }], more: 0, agent: state.agents.find((a) => a.id === "a1") };
  if (m === "chat.open" && p.id === "bot") return { items: [...steps, { id: "last", kind: "assistant", text: "[WORKERFILE](/home/ade/app/src/new.ts)" }], more: 30, agent: state.agents.find((a) => a.id === "bot") };
  if (m === "chat.page" && p.id === "bot") return { items: page, more: 0 };
  return fake(m, p);
}) as typeof core.call;

const Control = (props: { label: string; run: () => void }) => (
  <BaseButton onPress={props.run} accessibilityLabel={props.label} class="h-[14px] px-1">
    <Text class="text-[9px] text-faint">{props.label}</Text>
  </BaseButton>
);

Promise.all([import("../src/store"), import("../src/features/AgentView"), import("../src/features/Shell"), import("../src/features/Files"), import("../src/features/Settings")]).then(
  ([store, { AgentView }, { EmptyState }, { FileSheet }, { SettingsView }]) => {
    store.startStore();
    mount(() => (
      <Window id="main" defaultSize={{ width: 1100, height: 760 }}>
        <View class="flex-1">
          <View class="flex-row">
            <Text class="text-[1px] opacity-0">{`sheet: ${store.fileSheet()?.id ?? "none"} ${store.fileSheet()?.path ?? ""} ${store.fileSheet()?.line ?? ""}`}</Text>
            <Text class="text-[1px] opacity-0">{`toasts: ${store.toastList().map((t) => t.title).join(" | ")}`}</Text>
            <Text class="text-[1px] opacity-0">{`settings: ${store.settingsWindow().open}`}</Text>
            <Control label="Do login" run={() => store.select("a1")} />
            <Control label="Do bot" run={() => (play.bot(), emit("agents", { agents: (state.agents = state.agents.map((a) => (a.id === "bot" ? { ...a, thread: { kind: "general" } } : a))), full: true }), setTimeout(() => store.select("bot"), 50))} />
            <Control label="Do settings" run={() => store.openSettings()} />
            <Control label="Do new agent" run={() => store.startNewAgent()} />
          </View>
          <View class="flex-1">
            {store.settingsWindow().open ? <SettingsView /> : store.selectedAgentId() ? <AgentView id={store.selectedAgentId()!} /> : <EmptyState />}
          </View>
          <FileSheet />
        </View>
      </Window>
    ));
  },
);
