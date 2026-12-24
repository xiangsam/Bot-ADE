// One agent: a toolbar in the title bar, then chat or terminal over the same live CLI.
import { Clipboard, computed, createMotion, effect, signal, Text, untracked, View } from "nsh";
import { keyLabel } from "../lib/commands";
import { Menu } from "nsh/desktop";
import { shortPath } from "../lib/format";
import type { Agent } from "../lib/core";
import { modelLabel } from "../ui/Meter";
import { steady, threadKind, agentById, agents, attachPaths, isRemote, machineName, agentOffline, machineBySlug, offlineText, openWebUrl, toast, botTab, interrupt, setBotTab, type BotTab, refreshScripts, runScript, scriptsOf, stopScriptRun, type ProjectScript, isChangesShown, isFilesShown, toggleFiles, isSwarmShown, toggleSwarm, isBrowserShown, toggleBrowser, isArchShown, toggleArch, isScrolled, isSidebarShown, refreshGit, select, setViewMode, toggleChanges, toggleSidebar, viewModeOf, worktreeById, rerunSetup, gitStateOf } from "../store";
import { PrPill } from "./Git";
import { IconButton } from "../ui/Button";
import { Icon, moodOf, ShepherdAvatar } from "../ui/Icon";
import { Spinner } from "../ui/Status";
import { tint } from "../ui/theme";
import { ChangesPanel } from "./Changes";
import { FilesPanel } from "./Files";
import { BrowserPanel } from "./Browser";
import { ArchPanel } from "./Arch";
import { openPage } from "../lib/web";
import { SubagentSheet } from "./Subagent";
import { worktreeSummary } from "./Sidebar";
import { dur, reduced, settle } from "../ui/motion";
import { Presence } from "../ui/Presence";
import { ChatView, COLUMN } from "./ChatView";
import { InboxView, isInboxAgent } from "./Inbox";
import { Composer, EndedBar, PromptCard } from "./Composer";
import { agentMenu, worktreeMenu } from "./actions";
import { TerminalPane } from "./TerminalPane";
import { Segmented } from "../ui/Segmented";
import { BotDocsView, RoutinesView, TodayView } from "./BotHub";
import { TasksButton } from "./Tasks";
import { ThreadPane } from "./Threads";
import { Toasts } from "./Shell";
import { tip } from "../ui/Tip";
import { swarmOf } from "../lib/swarms";
import { SwarmPanel, SwarmStrip } from "./Swarm";

/** A project with an agent that can write its map (not a shell, the bot, a script or a scratch chat). */
const hasArch = (a: Agent | undefined) => !!a?.cwd && !a.role && !a.scratch && a.provider !== "shell";

/** A remote agent's machine out of reach, in a word or two for the header. */
function machineCue(a: Agent | undefined): { text: string; stuck: boolean } | null {
  if (!a || !agentOffline(a)) return null;
  const state = machineBySlug(a.machine)?.state;
  if (state === "revoked") return { text: "Access revoked", stuck: true };
  if (state === "incompatible") return { text: "Needs an update", stuck: true };
  return { text: state === "connecting" ? "Reconnecting…" : "Offline", stuck: false };
}

/** The header, as quiet as Alma's: a breadcrumb (project / title ⌄), the branch, and a few line
 * icons at the right. The title is a pull-down with the agent's actions. */
function Toolbar(props: { id: string }) {
  const a = () => agentById(props.id);
  const chat = () => viewModeOf(props.id) === "chat";
  // Only what these follow: the agent's other updates (many a second while it works) ask nothing.
  const turn = computed(() => a()?.turn);
  const exists = computed(() => !!a());
  const role = computed(() => a()?.role);
  const provider = computed(() => a()?.provider);
  // The branch's state and pull request: on opening, and again as each turn ends.
  effect(() => {
    turn();
    if (role() !== "bot" && provider() !== "shell") void refreshGit(props.id);
  });
  // The project's scripts: on opening and as each turn ends (a turn may add one).
  effect(() => {
    turn();
    if (exists() && !role()) void refreshScripts(props.id);
  });
  const scripts = () => scriptsOf(props.id);
  const anyRunning = () => scripts().some((x) => x.run?.state === "running");
  const dirty = () => gitStateOf(props.id)?.dirty ?? 0;
  const project = () => a()?.worktree?.repoName ?? a()?.project ?? "";
  const tree = () => worktreeById(a()?.worktree?.id);
  return (
    <View
      desktop={{ windowDrag: true }}
      class={`h-[52px] flex-row items-center gap-1 border-b bg-background pr-3 transition-colors duration-150 ${!isSidebarShown() ? "pl-[84px]" : "pl-4"} ${chat() && !isScrolled(props.id) ? "border-transparent" : "border-line"}`}
    >
      <If when={!isSidebarShown()}>
        <IconButton icon="sidebar" label="Show Sidebar" shortcut={keyLabel("sidebar")} tone="muted" onPress={toggleSidebar} />
      </If>
      <View class="min-w-0 shrink flex-row items-center gap-1.5">
        {/* The bot's folder is its own business: its header is its face and "Shepherd ⌄". */}
        <If when={a()?.role === "bot"}>
          <ShepherdAvatar size={22} mood={moodOf(steady(a()))} />
          {/* A thread other than the Inbox: whose it is, then its own title. */}
          <If when={threadKind(a()) !== "general"}>
            <Text class="shrink-0 pl-1 text-[13px] text-muted-foreground">Shepherd</Text>
            <Text class="text-[13px] text-faint">/</Text>
          </If>
        </If>
        <If when={a()?.role !== "bot"}>
          {/* Where it runs, always said for another machine's agent. */}
          {/* A long machine name gives way first, then the title. */}
          <If when={isRemote(a())}>
            <Text class="min-w-[32px] max-w-[160px] shrink text-[13px] text-muted-foreground" style={{ numberOfLines: 1 }} tooltip={tip(machineName(a()!.machine))}>
              {machineName(a()!.machine)}
            </Text>
            {/* Out of reach: how, beside the name (red when it won't come back by itself). */}
            <If when={machineCue(a())}>
              <Text
                class={`shrink-0 text-[12px] ${machineCue(a())!.stuck ? "text-destructive" : "text-faint"}`}
                tooltip={tip(offlineText(a()!))}
                accessibilityLabel={offlineText(a()!)}
              >
                {machineCue(a())!.text}
              </Text>
            </If>
            <Text class="text-[13px] text-faint">·</Text>
          </If>
          <Text class="shrink-0 text-[13px] text-muted-foreground" style={{ numberOfLines: 1 }}>
            {project()}
          </Text>
          <Text class="text-[13px] text-faint">/</Text>
        </If>
        <View
          role="button"
          focusable
          accessibilityLabel={`${a()?.title ?? ""}. Agent actions`}
          tooltip={tip([a()?.providerLabel, modelLabel(a()?.model), a()?.modeLabel, shortPath(a()?.cwd ?? "")].filter(Boolean).join(" · "))}
          onPress={() => {
            const agent = a();
            if (agent) Menu.popup(agentMenu(agent));
          }}
          class="min-w-0 shrink flex-row items-center gap-1 rounded-[6px] px-1.5 py-1 hover:bg-hover active:bg-pressed focus-visible:outline-2 focus-visible:outline-ring"
        >
          <Text class="shrink text-[13px] font-medium text-foreground" style={{ numberOfLines: 1 }}>
            {a()?.title ?? ""}
          </Text>
          <Icon name="chevron-down" size={10} tint={tint("faint")} />
        </View>
        <If when={a()?.worktree}>
          <View
            role="button"
            focusable
            accessibilityLabel={`Branch ${a()?.worktree?.branch}. Worktree actions`}
            tooltip={tip((tree() && worktreeSummary(tree()!)) || "Worktree actions")}
            onPress={() => tree() && Menu.popup(worktreeMenu(tree()!))}
            class="min-w-0 shrink flex-row items-center gap-1 rounded-[6px] px-1.5 py-1 hover:bg-hover active:bg-pressed focus-visible:outline-2 focus-visible:outline-ring"
          >
            <Icon name="branch" size={11} tint={tint("faint")} />
            <Text class="shrink text-[12px] text-muted-foreground" style={{ numberOfLines: 1 }}>
              {a()?.worktree?.branch ?? ""}
            </Text>
          </View>
        </If>
        <PrPill id={props.id} />
        <If when={a()?.state === "blocked" || a()?.state === "error"}>
          <Text class={`text-[12px] ${a()?.state === "error" ? "text-destructive" : "text-warning-text"}`}>{a()?.state === "error" ? "Failed" : "Needs you"}</Text>
        </If>
      </View>
      <View class="flex-1" />
      {/* No Interrupt here: in the chat the running strip's Stop does it, and in the terminal the
          CLI's own Esc or Ctrl+C (and Agent ▸ Interrupt). */}
      {/* The bot's view is a hub: its chat, today's agents, its routines (⌘2 still shows its terminal). */}
      <If when={a()?.role === "bot"}>
        <Segmented<BotTab>
          label="Shepherd"
          // Its terminal (⌘2) is none of these: Chat then brings the chat back.
          value={botTab() === "chat" && !chat() ? undefined : botTab()}
          onChange={(v) => {
            setBotTab(v);
            if (v === "chat") setViewMode(props.id, "chat");
          }}
          options={[
            { value: "chat", label: "Chat" },
            { value: "today", label: "Today" },
            { value: "routines", label: "Routines" },
            { value: "memory", label: "Memory" },
          ]}
        />
      </If>
      <If when={a()?.provider !== "shell" && a()?.role !== "bot"}>
        <IconButton icon="chat" label="Chat" shortcut={keyLabel("chat")} tone="muted" selected={chat()} onPress={() => setViewMode(props.id, "chat")} />
        <IconButton icon="terminal" label="Terminal" shortcut={keyLabel("terminal")} tone="muted" selected={!chat()} onPress={() => setViewMode(props.id, "terminal")} />
      </If>
      <If when={!a()?.role && scripts().length > 0}>
        <IconButton
          icon="play"
          label="Run Script"
          a11y={anyRunning() ? `Run Script, ${scripts().filter((x) => x.run?.state === "running").length} running` : "Run Script"}
          tone="muted"
          dot={anyRunning()}
          onPress={async (e?: { pagePosition?: { x: number; y: number }; position?: { x: number; y: number } }) => {
            // Down from the button, as Xcode's scheme menu drops from its own.
            const at = e?.pagePosition && e.position ? { x: e.pagePosition.x - e.position.x, y: e.pagePosition.y - e.position.y + 30 } : e?.pagePosition;
            Menu.popup(scriptsMenu(props.id, await refreshScripts(props.id)), at);
          }}
        />
      </If>
      <If when={a()?.tasks?.length}>
        <TasksButton agent={a()!} />
      </If>
      <If when={swarmOf(a())}>
        <IconButton icon="swarm" label={isSwarmShown() ? "Hide Swarm" : "Show Swarm"} tone="muted" selected={isSwarmShown()} onPress={() => toggleSwarm()} />
      </If>
      <If when={a()?.role !== "bot" && a()?.cwd}>
        <IconButton
          icon="folder"
          label={isFilesShown() ? "Hide Files" : "Show Files"}
          tone="muted"
          selected={isFilesShown()}
          onPress={() => toggleFiles()}
        />
      </If>
      <If when={a()?.role !== "bot" && a()?.cwd}>
        <IconButton icon="browser" label={isBrowserShown() ? "Hide Browser" : "Show Browser"} shortcut={keyLabel("browser")} tone="muted" selected={isBrowserShown()} onPress={() => toggleBrowser()} />
      </If>
      <If when={hasArch(a())}>
        <IconButton icon="blocks" label={isArchShown() ? "Hide Architecture" : "Show Architecture"} shortcut={keyLabel("arch")} tone="muted" selected={isArchShown()} onPress={() => toggleArch()} />
      </If>
      <If when={a()?.role !== "bot"}>
        <IconButton
          icon="diff"
          // Uncommitted files: a grey dot on the button, and the count in its name.
          label={`${isChangesShown() ? "Hide Changes" : "Show Changes"}${dirty() ? ` · ${dirty()} uncommitted file${dirty() === 1 ? "" : "s"}` : ""}`}
          shortcut={keyLabel("changes")}
          tone="muted"
          dot={!isChangesShown() && dirty() > 0 ? "muted" : false}
          selected={isChangesShown()}
          onPress={() => toggleChanges()}
        />
      </If>
    </View>
  );
}

/** A config's script shows what it runs (a cloned repo's "test" could be anything); package.json's
 * are `npm run name`, which says nothing more. */
const withCommand = (x: ProjectScript) =>
  x.source === "package.json" ? x.name : `${x.name} — ${x.command.length > 44 ? `${x.command.slice(0, 43)}…` : x.command}`;

/** Run Script ▸ each of the project's scripts: a press runs it; a running one (or one that ran)
 * has its own menu (open its address, show its output, stop it, run it again). */
function scriptsMenu(id: string, list: ProjectScript[]) {
  const status = (x: ProjectScript) => {
    const r = x.run;
    if (!r) return "";
    if (r.state === "running") return r.url ? ` — Running · ${r.url.replace(/^https?:\/\//, "").replace(/\/$/, "")}` : " — Running";
    if (r.exitCode) return ` — Failed (exit ${r.exitCode})`;
    return x.service ? " — Stopped" : " — Done";
  };
  return [
    ...list.map((x) =>
      x.run
        ? {
            label: `${x.name}${status(x)}`,
            symbol: x.service ? "server.rack" : "play",
            submenu: [
              // Beside the chat, wherever the server runs.
              x.run.state === "running" && x.run.url ? { label: "Open Page", onSelect: () => void openPage(id, { url: x.run!.url! }) } : null,
              { label: "Show Output", onSelect: () => select(x.run!.id) },
              x.run.state === "running"
                ? { label: "Stop", onSelect: () => void stopScriptRun(id, x.run!.id) }
                : { label: "Run Again", onSelect: () => void runScript(id, x.name) },
            ],
          }
        : { label: withCommand(x), symbol: x.service ? "server.rack" : "play", onSelect: () => void runScript(id, x.name) },
    ),
    { type: "separator" as const },
    { label: `From ${list[0]?.source ?? "the project"}`, disabled: true },
  ];
}

/** The content cross-fades when the view switches between chat and terminal. */
function Body(props: { id: string }) {
  const m = createMotion();
  const isBot = computed(() => agentById(props.id)?.role === "bot");
  const view = computed(() => (isBot() && botTab() !== "chat" ? botTab() : viewModeOf(props.id)));
  const chatMade = signal(false);
  effect(() => {
    if (view() === "chat") chatMade.set(true);
  });
  let last: string | undefined;
  effect(() => {
    const mode = viewModeOf(props.id);
    if (last !== undefined && last !== mode && !reduced()) m.play({ keyframes: { opacity: [0.2, 1], scale: [0.995, 1] }, duration: dur.fast, easing: settle });
    last = mode;
  });
  return (
    <View class="flex-1" style={m.style}>
      {/* The chat stays made once shown, hidden while another view shows: back from the terminal
          it is where it was (its scroll, a prompt card's state). */}
      <View class={`flex-1 ${view() === "chat" ? "" : "hidden"}`} accessibilityElementsHidden={view() !== "chat"}>
        <If when={chatMade()}>
          <ChatBody id={props.id} shown={view() === "chat"} />
        </If>
      </View>
      {/* Only a change of what shows makes it again: an agent's update must not (it remade the
          terminal, which reattached and repainted, as often as the agent changed). */}
      <If when={view() === "terminal"}>
        <TerminalPane agentId={props.id} />
        <Toasts strip />
      </If>
      <If when={view() === "today"}>
        <TodayView />
      </If>
      <If when={view() === "routines"}>
        <RoutinesView />
      </If>
      <If when={view() === "memory"}>
        <BotDocsView />
      </If>
    </View>
  );
}

/** A new worktree's setup, while it runs and when it failed: the agent's first message waits for it. */
function SetupNote(props: { id: string }) {
  const a = () => agentById(props.id);
  const setup = () => (a()?.worktree && !a()?.role ? agents().find((x) => x.role === "setup" && x.worktree?.id === a()!.worktree!.id) : undefined);
  const running = () => setup() && setup()!.state !== "ended";
  return (
    <If when={setup() && (running() || setup()!.exitCode !== 0)}>
      <View role="status" accessibilityLiveRegion="polite" class="flex-row items-center gap-2 rounded-[10px] border border-line bg-card px-3 py-2">
        <If when={running()} else={<Icon name="warning" size={14} tint={tint("warning")} />}>
          <Spinner size={12} />
        </If>
        <Text class="flex-1 text-[12px] text-foreground" style={{ numberOfLines: 2 }}>
          {running()
            ? a()?.firstWaiting
              ? "Setting up the worktree… Your first message is sent when it ends."
              : "Setting up the worktree…"
            : `${setup()?.exitCode == null ? "Setup was stopped." : `Setup failed (exit ${setup()?.exitCode}).`} ${a()?.sentAny ? "Your first message was sent anyway, so the agent may be missing dependencies." : "The agent may be missing dependencies."}`}
        </Text>
        <View
          role="button"
          focusable
          accessibilityLabel="Show the setup's log"
          onPress={() => setup() && select(setup()!.id)}
          class="rounded-[5px] px-1.5 py-0.5 hover:bg-hover focus-visible:outline-2 focus-visible:outline-ring"
        >
          <Text class="text-[12px] text-primary">Show Log</Text>
        </View>
        <If when={!running()}>
          <View
            role="button"
            focusable
            accessibilityLabel="Run the worktree's setup again"
            onPress={() => a()?.worktree && void rerunSetup(a()!.worktree!.id)}
            class="rounded-[5px] px-1.5 py-0.5 hover:bg-hover focus-visible:outline-2 focus-visible:outline-ring"
          >
            <Text class="text-[12px] text-primary">Run Setup Again</Text>
          </View>
        </If>
      </View>
    </If>
  );
}

/** How long a prompt card stays after its agent stops waiting, for the CLI's next prompt. */
const CARD_HOLD_MS = 600;

function ChatBody(props: { id: string; shown: boolean }) {
  const a = () => agentById(props.id);
  // A snoozed agent keeps its composer: a message wakes it.
  const ended = computed(() => a()?.state === "ended" && !a()?.asleep);
  const blocked = computed(() => a()?.state === "blocked");
  // The card stays a moment after the agent stops waiting. An answer often takes the CLI straight
  // to its next prompt (the next of several questions) with a read of the screen between, where
  // it isn't waiting: the card then changes in place instead of fading out and in again (a blink,
  // and the chat above jumping).
  const held = signal(blocked());
  effect(() => {
    if (blocked()) return held.set(true);
    const t = setTimeout(() => held.set(false), CARD_HOLD_MS);
    return () => clearTimeout(t);
  });
  const dragging = signal(false);
  // The composer floats over the chat's end, as Alma's: the chat scrolls on under it (seen past its
  // rounded corners), and keeps this much room at its end so its last line clears it.
  const dock = signal(0);
  return (
    <View
      class="flex-1"
      onFileDragEnter={() => dragging.set(true)}
      onFileDragLeave={() => dragging.set(false)}
      onFileDrop={(e) => {
        dragging.set(false);
        attachPaths(props.id, e.uris);
      }}
    >
      <If when={dragging()}>
        <View class="absolute inset-3 z-10 items-center justify-center rounded-[14px] border-2 border-dashed border-primary bg-info-tint" style={{ pointerEvents: "none" }}>
          <Text class="text-[13px] font-medium text-primary">Drop to attach</Text>
        </View>
      </If>
      {/* Shepherd's Inbox: every thread's results as bubbles, not one chat's steps. */}
      <If when={isInboxAgent(a())} else={<ChatView agentId={props.id} inset={dock()} />}>
        <InboxView agentId={props.id} inset={dock()} />
      </If>
      <View class="absolute bottom-0 left-0 right-0" style={{ pointerEvents: "box-none" }} onLayout={(e) => dock.set(Math.round(e.bounds.size.height))}>
      {/* Under the composer the chat doesn't show: the window's ground from its lower half (its bottom
          corners too) to the edge; only past its top does the chat run on. */}
      <View class="absolute bottom-0 left-0 right-0 h-[40px] bg-background" style={{ pointerEvents: "none" }} />
      <View class={`${COLUMN()} relative gap-2.5 pb-4 pt-1`} style={{ pointerEvents: "box-none" }}>
        {/* Toasts over the composer, centred on it, while this chat shows. */}
        <If when={props.shown}>
          <Toasts docked />
        </If>
        <SetupNote id={props.id} />
        <If when={a()?.swarm}>
          <SwarmStrip agent={a()!} />
        </If>
        <Presence when={held()}>
          <PromptCard agent={a()!} card={a()?.prompt} leaving={!blocked()} />
        </Presence>
        {/* As in Body: the composer stays the same one while the agent changes (its field, focus and draft). */}
        <If when={!ended()} else={<EndedBar agent={a()!} />}>
          <Composer agent={a()!} dimmed={held()} />
        </If>
      </View>
      </View>
    </View>
  );
}

export function AgentView(props: { id: string }) {
  // The width of the chat's area: Shepherd's thread pane opens unfolded when it fits beside the messages.
  const room = signal(0);
  return (
    <View class="flex-1 bg-background">
      <Toolbar id={props.id} />
      <View class="min-h-0 flex-1 flex-row" onLayout={(e) => room.set(e.bounds.size.width)}>
        <Body id={props.id} />
        {/* Shepherd's threads, a pane at the top right of its chat: not over its terminal, Today or Routines. */}
        <If when={agentById(props.id)?.role === "bot" && botTab() === "chat" && viewModeOf(props.id) === "chat"}>
          <ThreadPane room={room} />
        </If>
        <If when={isSwarmShown() && swarmOf(agentById(props.id))}>
          <SwarmPanel swarm={swarmOf(agentById(props.id))!} />
        </If>
        <If when={isChangesShown() && agentById(props.id)?.role !== "bot"}>
          <ChangesPanel id={props.id} />
        </If>
        <If when={isFilesShown() && agentById(props.id)?.role !== "bot"}>
          <FilesPanel id={props.id} />
        </If>
        <If when={isBrowserShown() && agentById(props.id)?.role !== "bot" && agentById(props.id)?.cwd}>
          {/* (One per agent: a web view kept for the next one would show it this one's page.) */}
          <Each of={[props.id]} key={(x) => x}>{(x) => <BrowserPanel id={untracked(x)} />}</Each>
        </If>
        <If when={isArchShown() && hasArch(agentById(props.id))}>
          <Each of={[props.id]} key={(x) => x}>{(x) => <ArchPanel id={untracked(x)} />}</Each>
        </If>
      </View>
      <SubagentSheet />
    </View>
  );
}
