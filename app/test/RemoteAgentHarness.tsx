// The sidebar, an agent's view and New Agent on the fake core (test/fake-core.ts): this Mac and
// buildbox, the same folder on both. The strip at the top ("Play …") plays what the hub would send: buildbox
// dropping off and coming back, a terminal reset, an image fetched late. No core runs.
import { mount, signal, Text, View } from "nsh";
import { Button as BaseButton } from "nsh/base";
import { Window } from "nsh/desktop";
import { callNames, calls, emit, installFakeCore, play, state } from "./fake-core";

installFakeCore();

const Control = (props: { label: string; run: () => void }) => (
  <BaseButton onPress={props.run} accessibilityLabel={props.label} class="h-[14px] px-1">
    <Text class="text-[9px] text-faint">{props.label}</Text>
  </BaseButton>
);

Promise.all([
  import("../src/store"),
  import("../src/features/Sidebar"),
  import("../src/features/AgentView"), import("../src/features/Browser"),
  import("../src/features/NewMenu"),
  import("../src/features/TerminalPane"),
  import("../src/features/Composer"),
  import("../src/ui/Presence"),
  import("../src/features/BotHub"),
  import("../src/features/ChatView"),
  import("../src/features/Shell"),
  import("../src/features/Files"),
  import("../src/features/ResumeSession"),
]).then(([store, { Sidebar }, { AgentView }, { BrowserLayer }, { NewWorkspaceDialog, startHere }, pane, composer, presence, { DreamSheet, RoutineSheet }, chatView, { EmptyState }, { FileSheet }, { ResumeSessionDialog }]) => {
  store.startStore();
  // TerminalPane counts its resets in a plain variable: shown here on demand.
  const resets = signal(0);
  const strips = signal(0);
  const enters = signal(0);
  mount(() => (
    <Window id="main" defaultSize={{ width: 1100, height: 760 }}>
      <View class="flex-1">
        <View class="min-h-[16px] flex-row flex-wrap items-center gap-1">
          {/* The readouts first: the controls after them may run past the window's edge. */}
          <Text class="text-[1px] opacity-0">{`calls: ${callNames().join(" ")}`}</Text>
          <Text class="text-[1px] opacity-0">{`create: ${JSON.stringify(calls().filter((c) => c.m === "agents.create").pop()?.p ?? null)}`}</Text>
          <Text class="text-[1px] opacity-0">{`chats: ${JSON.stringify(calls().filter((c) => c.m === "chat.open" || c.m === "chat.close").map((c) => `${c.m === "chat.open" ? "open" : "close"} ${c.p.id}`))}`}</Text>
          <Text class="text-[1px] opacity-0">{`trees: ${JSON.stringify(calls().filter((c) => c.m === "worktrees.list").map((c) => c.p?.machine ?? "all"))}`}</Text>
          <Text class="text-[1px] opacity-0">{`sends: ${JSON.stringify(calls().filter((c) => c.m === "agents.send").map((c) => [c.p.id, c.p.text]))}`}</Text>
          <Text class="text-[1px] opacity-0">{`toasts: ${store.toastList().map((t) => t.title).join(" | ")}`}</Text>
          <Text class="text-[1px] opacity-0">{`draft a1: ${store.draftOf("a1")}`}</Text>
          <Text class="text-[1px] opacity-0">{`draft bot: ${store.draftOf("bot")}`}</Text>
          <Text class="text-[9px] text-faint">{`resets: ${resets()}`}</Text>
          <Text class="text-[9px] text-faint">{`strips: ${strips()}`}</Text>
          <Text class="text-[9px] text-faint">{`enters: ${enters()}`}</Text>
          <Control label="Play first sent" run={play.firstSent} />
          <Control label="Play working" run={play.working} />
          <Control label="Play thinking" run={play.thinking} />
          <Control label="Play pin" run={() => void store.pinAgent("a1", true)} />
          <Control label="Play archive" run={() => void store.archiveAgent("a1")} />
          <Control label="Play plan mode" run={() => void store.setMode("a1", "Plan mode")} />
          <Control label="Play offline" run={play.offline} />
          <Control label="Play online" run={play.online} />
          <Control label="Play fill image" run={play.fillImage} />
          <Control label="Play term data" run={() => play.termData("old line\r\n")} />
          <Control label="Play term reset" run={play.resetTerminal} />
          <Control label="Play count resets" run={() => resets.set(pane.terminalResets)} />
          <Control label="Play new workspace" run={() => store.setNewWorkspaceOpen(true)} />
          {/* As the empty window's composer starts one: with a first message. */}
          <Control label="Play start dark mode" run={() => void store.createAgent({ provider: "claude", cwd: "/home/ade/app", prompt: "Add a dark mode toggle" })} />
          <Control label="Play start think" run={() => void store.createAgent({ provider: "claude", cwd: "/home/ade/app", prompt: "Think it through" })} />
          <Control label="Play revoked" run={play.revoked} />
          <Control label="Play outdated" run={play.outdated} />
          <Control label="Play long name" run={play.longName} />
          <Control label="Play pair lab" run={play.pairLab} />
          <Control label="Play bot turns" run={play.botTurns} />
          <Control label="Play bot step" run={play.botStep} />
          <Control label="Play count enters" run={() => enters.set(presence.presenceEnters)} />
          <Control label="Play count strips" run={() => strips.set(composer.runningStripsMade)} />
          <Control label="Play bot" run={() => (play.bot(), setTimeout(() => store.select("bot"), 50))} />
          <Control label="Play threads" run={() => (play.threads(), setTimeout(() => store.select("bot"), 50))} />
          <Control label="Play thread blocked" run={play.threadBlocked} />
          <Control label="Play open app thread" run={() => void store.createThread("app")} />
          <Control label="Play select login" run={() => store.select("a1")} />
          <Control label="Play hc down" run={play.hcDown} />
          <Control label="Play hc old" run={play.hcOld} />
          <Control label="Play hc old there" run={play.hcOldThere} />
          <Control label="Play offline after check" run={() => (state.offlineAfterCheck = true)} />
          <Control label="Play one row id" run={() => void (state.rowId = "a0")} />
          <Control label="Play clear" run={() => (emit("chat.reset", { id: "a1", items: [] }), play.patch("a1", { state: "idle" }))} />
          <Control label="Play turns" run={() => emit("turns", { id: "buildbox:b1" })} />
          <Control label="Play remote working" run={play.remoteWorking} />
          <Control label="Play write held" run={play.writeHeld} />
          <Control label="Play look" run={() => (play.look(), setTimeout(() => store.select("bot-app"), 50))} />
          <Control label="Play explore" run={() => (play.explore(), setTimeout(() => store.select("bot-app"), 50))} />
          <Control label="Play leader" run={() => (play.leader(), setTimeout(() => store.select("buildbox:lead-app"), 50))} />
          <Control label="Play look done" run={() => play.look(true)} />
          <Control label="Play look done, with a word more" run={() => play.look(true, "One more thing: the interval is agreed to become ten seconds.")} />
          <Control label="Play passed" run={() => (play.passed(), setTimeout(() => store.select("bot"), 50))} />
          <Control label="Play all rest" run={play.allRest} />
          <Control label="Play git timeout" run={() => (state.fail["git.state"] = "timeout")} />
          <Control label="Play files timeout" run={() => (state.fail["files.read"] = "timeout")} />
          <Control label="Play old daemon" run={() => (state.fail["clis.installed"] = "unknown_method")} />
          <Control label="Play short image wait" run={() => (chatView.pendingImage.waitMs = 300)} />
          <Control label="Play select parser" run={() => store.select("buildbox:b1")} />
          <Control label="Play hand over parser" run={() => void store.handOver("buildbox:b1")} />
          <Control label="Play parser beside" run={() => store.showWorker("bot", "buildbox:b1")} />
          <Control label="Play none beside" run={() => store.showWorker("bot", null)} />
          <Control label="Play take back parser" run={() => store.takeBack("buildbox:b1", true)} />
          <Control label="Play start here" run={startHere} />
          <Control label="Play decision" run={play.decision} />
          <Control label="Play round" run={() => (play.round(), setTimeout(() => store.select("bot"), 50))} />
          <Control label="Play went back" run={play.wentBack} />
          <Control label="Play show file" run={() => store.showProjectFile("buildbox:b1", "src/parse.ts", 2)} />
          <Control label="Play bare buildbox" run={() => (state.bareBuildbox = true)} />
          <Control label="Play parser row" run={() => emit("chat.items", { id: "buildbox:b1", items: [{ id: "r2", kind: "assistant", text: "Found the bug in the lexer." }] })} />
          <Control label="Play buildbox worktrees" run={() => emit("worktrees", { machine: "buildbox" })} />
          <Control label="Play local worktrees" run={() => emit("worktrees", {})} />
          <Control label="Play snoozed" run={play.snoozed} />
          <Control label="Play pi" run={play.pi} />
          <Control label="Play routines" run={() => (play.routines(), setTimeout(() => store.select("bot"), 50))} />
          <Control label="Play today" run={() => (play.today(), setTimeout(() => store.select("bot"), 50))} />
          <Control label="Play dream" run={() => (play.dream(), setTimeout(() => store.select("bot"), 50))} />
        </View>
        <View class="flex-1 flex-row">
          <Sidebar />
          <View class="flex-1 bg-background">{store.selectedAgentId() ? <AgentView id={store.selectedAgentId()!} /> : <EmptyState />}<BrowserLayer /></View>
          <If when={store.isNewWorkspaceOpen()}>
            <NewWorkspaceDialog />
          </If>
          <If when={store.isResumeOpen()}>
            <ResumeSessionDialog />
          </If>
          <DreamSheet />
        <RoutineSheet />
          <FileSheet />
        </View>
      </View>
    </Window>
  ));
});
