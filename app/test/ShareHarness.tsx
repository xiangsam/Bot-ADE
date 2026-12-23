// One chat shared with a phone, a send that fails, files for another machine's first message, its
// CLI sessions, and texts kept per agent, on the fake core (test/fake-core.ts).
import { mount, signal, Text, View } from "nsh";
import { Button as BaseButton } from "nsh/base";
import { Window } from "nsh/desktop";
import { core } from "../src/lib/core";
import { calls, emit, installFakeCore, state } from "./fake-core";

installFakeCore();
let tries = 0;
let failQueue = true;
let holding = false;
let letGo = () => {};
// What the core was asked, drawn as it comes.
const asked = signal<any[]>([]);
const seen = { push: (p: any) => asked.update((l) => [...l, p]) };
const fake = core.call;
core.call = (async (m: string, p: any = {}) => {
  // Three rows, the 11th to the 13th of the chat.
  if (m === "chat.open" && p.id === "a1")
    return { items: [10, 11, 12].map((n) => ({ id: `r${n}`, kind: "assistant", text: `Row ${n}` })), more: 10, agent: state.agents.find((a) => a.id === "a1") };
  // The first try's answer is lost on the way.
  if (m === "agents.send") {
    seen.push(p);
    if (!tries++) throw Object.assign(new Error("Studio didn't answer in time."), { kind: "timeout" });
    return { started: true, already: true };
  }
  if (m === "files.stageChunk") {
    seen.push(p);
    if (holding) await new Promise<void>((r) => (letGo = r));
    return p.final ? { path: `/home/ade/.ade/files/new/${p.name}` } : { ok: true };
  }
  // A question answered twice with the same word: the first answer is lost, though it got there.
  if (m === "agents.queue") {
    seen.push(p);
    if (failQueue) throw Object.assign(new Error("Studio didn't answer in time."), { kind: "timeout" });
    return { key: `q${p.mid}` };
  }
  if (m === "sessions.list") return [{ provider: "claude", sessionId: p.machine ? "there-1" : "here-1", cwd: "/home/ade/app", title: p.machine ? "Port on buildbox" : "Fix on Studio", mtimeMs: Date.now() - 3_600_000, messages: 4 }];
  if (m === "sessions.import") {
    seen.push(p);
    return state.agents.find((a) => a.id === "a1");
  }
  return fake(m, p);
}) as typeof core.call;

const Control = (props: { label: string; run: () => void }) => (
  <BaseButton onPress={props.run} accessibilityLabel={props.label} class="h-[14px] px-1">
    <Text class="text-[9px] text-faint">{props.label}</Text>
  </BaseButton>
);
const rows = (d: { id: string; text: string; at: number }[]) =>
  emit("chat.items", { id: "a1", items: d.map((x) => ({ id: x.id, kind: "assistant", text: x.text })), at: d.map((x) => x.at) });

Promise.all([import("../src/store"), import("../src/features/AgentView"), import("../src/features/Shell"), import("../src/features/Archive"), import("../src/features/Git")]).then(([store, { AgentView }, { EmptyState }, { ArchiveDialog }, { CommitSheet, PrSheet }]) => {
  // (The test host lets a page read no files.)
  store.disk.read = async () => new Uint8Array([1, 2, 3]);
  store.startStore();
  // Which agent's commit or pull request sheet is up ("commit a1").
  const sheet = signal("");
  const of = () => store.agentById(sheet().split(" ")[1] ?? "a1") ?? state.agents[0];
  mount(() => (
    <Window id="main" defaultSize={{ width: 1100, height: 760 }}>
      <View class="flex-1">
        <View class="flex-row flex-wrap">
          <Text class="text-[1px] opacity-0">{`rows: ${store.chatOf("a1").map((it) => it.id).join(" ")}`}</Text>
          <Text class="text-[1px] opacity-0">{`other: ${store.chatOf("buildbox:b1").length}`}</Text>
          <Text class="text-[1px] opacity-0">{`mids: ${JSON.stringify(asked().filter((p) => p.mid).map((p) => p.mid))}`}</Text>
          <Text class="text-[1px] opacity-0">{`staged: ${JSON.stringify(asked().filter((p) => p.upload).map((p) => [p.machine, p.name]))}`}</Text>
          <Text class="text-[1px] opacity-0">{`imported: ${JSON.stringify(asked().filter((p) => p.sessionId))}`}</Text>
          <Text class="text-[1px] opacity-0">{`create: ${JSON.stringify(calls().filter((c) => c.m === "agents.create").pop()?.p ?? null)}`}</Text>
          <Text class="text-[1px] opacity-0">{`toasts: ${store.toastList().map((t) => t.title).join(" | ")}`}</Text>
          <Control label="Do login" run={() => store.select("a1")} />
          <Text class="text-[1px] opacity-0">{`creates: ${calls().filter((c) => c.m === "agents.create").length}`}</Text>
          <Text class="text-[1px] opacity-0">{`selected: ${store.selectedAgentId() ?? ""}`}</Text>
          <Control label="Do hold uploads" run={() => (holding = true)} />
          <Control label="Do let go" run={() => letGo()} />
          <Control label="Do work" run={() => emit("agents", { agents: (state.agents = state.agents.map((a) => (a.id === "a1" ? { ...a, state: "working" as const } : a))), full: true })} />
          <Control label="Do continue" run={() => void store.sendMessage("a1", "continue")} />
          <Control label="Do queue works" run={() => (failQueue = false)} />
          <Control label="Do continue row" run={() => emit("chat.items", { id: "a1", items: [{ id: "u13", kind: "user", text: "continue" }], at: [13] })} />
          <Control label="Do paged elsewhere" run={() => rows([{ id: "r3", text: "Row 3, edited", at: 3 }, { id: "r11", text: "Row 11, edited", at: 11 }, { id: "r13", text: "Row 13", at: 13 }])} />
          <Control label="Do phone only" run={() => emit("chat.items", { id: "buildbox:b1", items: [{ id: "z", kind: "assistant", text: "For the phone" }], at: [7] })} />
          <Control label="Do attach" run={() => store.attachPaths(store.NEW_DRAFT, ["file:///Users/sam/theme.json"])} />
          <Control label="Do start there" run={() => store.startNewAgent({ path: "/home/ade/app", machine: "buildbox" })} />
          <Control label="Do sessions" run={() => store.setArchiveOpen(true, "cli")} />
          {["commit a1", "commit buildbox:b1", "pr a1", "pr buildbox:b1"].map((x) => <Control label={`Do ${x}`} run={() => sheet.set(x)} />)}
        </View>
        <View class="flex-1">{store.selectedAgentId() ? <AgentView id={store.selectedAgentId()!} /> : <EmptyState />}</View>
        <ArchiveDialog />
        <CommitSheet open={sheet().startsWith("commit")} onClose={() => sheet.set("")} agent={of()} canPush={false} />
        <PrSheet open={sheet().startsWith("pr")} onClose={() => sheet.set("")} agent={of()} />
      </View>
    </Window>
  ));
});
