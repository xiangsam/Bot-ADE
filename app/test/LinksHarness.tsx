// Links in replies, a long Inbox and Settings over the start screen, on the fake core
// (test/fake-core.ts). "src/new.ts" is on a1's file list only from its second listing on, as a file
// the agent has just made; Shepherd's Inbox opens on tool rows only, its messages in the pages before.
import { mount, signal, Text, View } from "nsh";
import { Button as BaseButton } from "nsh/base";
import { Window } from "nsh/desktop";
import { core, type ChatItem } from "../src/lib/core";
import { emit, installFakeCore, play, state } from "./fake-core";

installFakeCore();
const opened = signal("");
const called = signal<string[]>([]);
let listed = 0;
const page: ChatItem[] = Array.from({ length: 30 }, (_, i) => (i % 2 ? { id: `old-r${i}`, kind: "assistant", text: `Old reply ${i}` } : { id: `old-u${i}`, kind: "user", text: `Old question ${i}` }));
const steps: ChatItem[] = Array.from({ length: 20 }, (_, i) => ({ id: `s${i}`, kind: "tool", name: "Bash", title: `step ${i}`, status: "done" }));
const fake = core.call;
core.call = (async (m: string, p: any = {}) => {
  if (m === "agents.discard") called.set([...called(), `${m}:${p.id}`]);
  if (m === "files.read" && p.path === "src/min.js") return { path: p.path, size: 60_000, text: "x=1;".repeat(15_000) };
  if (m === "fs.openAt") return void opened.set(`${p.id} ${p.path} ${p.line}`);
  if (m === "files.list" && p.id === "a1") return listed++ ? ["src/old.ts", "src/new.ts"] : ["src/old.ts"];
  if (m === "files.read" && p.path === "src/gone.ts") throw Object.assign(new Error("There is no file src/gone.ts."), { kind: "not_found" });
  if (m === "files.read" && p.id === "a1") return { path: p.path, size: 9, text: `// text of ${p.path}\n` };
  if (m === "chat.open" && p.id === "a1")
    return { items: [{ id: "u", kind: "user", text: "go" }, { id: "r", kind: "assistant", text: "[NEWFILE](src/new.ts:1)\n\n[GONEFILE](src/gone.ts)\n\n[OUTSIDE](/Users/me/notes/plan.md:3)\n\n~/other/log.txt\n\n[PLOT](out/plot.png)\n\n[PAPER](docs/paper.pdf)\n\nServer: `localhost:5173`" }, { id: "th", kind: "thinking", text: "**Planning the fix**\nThen the rest" }], more: 0, agent: state.agents.find((a) => a.id === "a1") };
  if (m === "chat.open" && p.id === "bot") return { items: [...steps, { id: "last", kind: "assistant", text: "[WORKERFILE](/home/ade/app/src/new.ts)" }], more: 30, agent: state.agents.find((a) => a.id === "bot") };
  if (m === "chat.page" && p.id === "bot") return { items: page, more: 0 };
  return fake(m, p);
}) as typeof core.call;

const become = (id: string, x: object) => {
  state.agents = state.agents.map((a) => (a.id === id ? { ...a, ...x } : a));
  emit("agents", { agents: state.agents.filter((a) => a.id === id) });
};

const Control = (props: { label: string; run: () => void }) => (
  <BaseButton onPress={props.run} accessibilityLabel={props.label} class="h-[14px] px-1">
    <Text class="text-[9px] text-faint">{props.label}</Text>
  </BaseButton>
);

Promise.all([import("../src/store"), import("../src/features/AgentView"), import("../src/features/Browser"), import("../src/features/Shell"), import("../src/features/Files"), import("../src/features/Settings"), import("../src/features/Shell"), import("../src/features/links")]).then(
  ([store, { AgentView }, { BrowserLayer }, { EmptyState }, { FileSheet }, { SettingsView }, { CommandPalette }, { followLink }]) => {
    store.startStore();
    mount(() => (
      <Window id="main" defaultSize={{ width: 1100, height: 760 }}>
        <View class="flex-1">
          <View class="flex-row flex-wrap">
            <Text class="text-[1px] opacity-0">{`sheet: ${store.fileSheet()?.id ?? "none"} ${store.fileSheet()?.path ?? ""} ${store.fileSheet()?.line ?? ""}`}</Text>
            <Text class="text-[1px] opacity-0">{`toasts: ${store.toastList().map((t) => t.title).join(" | ")}`}</Text>
            <Text class="text-[1px] opacity-0">{`settings: ${store.settingsWindow().open}`}</Text>
            <Control label="Do login" run={() => store.select("a1")} />
            <Text class="text-[1px] opacity-0">{`open: ${store.selectedAgentId()}`}</Text>
            <Text class="text-[1px] opacity-0">{`rows: ${store.timeSections().needs.map((a) => a.id).join()} | ${store.timeSections().working.map((a) => a.id).join()} | ${store.timeSections().today.map((a) => a.id).join()}`}</Text>
            <Text class="text-[1px] opacity-0">{`editor: ${opened()}`}</Text>
            <Control label="Do command press" run={() => followLink("a1", { url: "ade-file:src%2Fnew.ts#L4", modifiers: { platform: true } })} />
            <Text class="text-[1px] opacity-0">{`map: ${store.archShown()}`}</Text>
            <Text class="text-[1px] opacity-0">{`calls: ${called().join(" ")}`}</Text>
            <Control label="Do new session" run={() => {
              state.agents = [...state.agents, { ...state.agents.find((a) => a.id === "a1")!, id: "n1", title: "New session", blank: true, state: "idle", cwd: "/w/other", project: "other" } as any];
              emit("agents", { agents: state.agents, full: true });
              setTimeout(() => store.select("n1"), 20);
            }} />
            <Control label="Do type" run={() => store.setDraft("n1", "Half a long prompt")} />
            <Control label="Do clear away" run={() => {
              state.agents = state.agents.filter((a) => a.id !== "n1");
              emit("agent.removed", { id: "n1" });
            }} />
            <Control label="Do map" run={() => store.showArch(store.repoKey(store.agentById("a1")!))} />
            <Control label="Do worker page" run={() => followLink("a1", { url: "http://localhost:5173" })} />
            <Control label="Do both work" run={() => state.agents.filter((a) => a.id !== "buildbox:s1").forEach((a, i) => become(a.id, { state: "working", workingSinceMs: 1000 - i, activityMs: Date.now() }))} />
            <Control label="Do login ends" run={() => become("a1", { state: "idle", workingSinceMs: undefined, activityMs: Date.now() })} />
            <Control label="Do login asks" run={() => become("a1", { state: "blocked" })} />
            <Control label="Do parser rests" run={() => become("buildbox:b1", { state: "idle", workingSinceMs: undefined })} />
            <Control label="Do login project" run={() => store.chooseWorkspace(store.repoKey(store.agentById("a1")!))} />
            <Control label="Do parser project" run={() => store.chooseWorkspace(store.repoKey(store.agentById("buildbox:b1")!))} />
            <Control label="Do back" run={() => store.visit(-1)} />
            <Control label="Do forward" run={() => store.visit(1)} />
            <Control label="Do second" run={() => store.select("buildbox:b1")} />
            <Control label="Do palette" run={() => store.setPaletteOpen(true)} />
            <Control label="Do bot" run={() => (play.bot(), emit("agents", { agents: (state.agents = state.agents.map((a) => (a.id === "bot" ? { ...a, thread: { kind: "general" } } : a))), full: true }), setTimeout(() => store.select("bot"), 50))} />
            <Control label="Do settings" run={() => store.openSettings()} />
            <Control label="Do new agent" run={() => store.startNewAgent()} />
          </View>
          <View class="flex-1">
            {store.settingsWindow().open ? <SettingsView /> : store.selectedAgentId() ? <AgentView id={store.selectedAgentId()!} /> : <EmptyState />}<BrowserLayer />
          </View>
          <FileSheet />
          <CommandPalette />
        </View>
      </Window>
    ));
  },
);
