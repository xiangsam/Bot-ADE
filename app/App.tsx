// ADE: one window, a sidebar inbox of agents and the selected agent's chat or terminal.
import { glass, glassOffered, setGlass } from "./src/ui/glass";
import { cleanup, computed, createAnimatedValue, effect, mount, setColorScheme, signal, untracked, View } from "nsh";
import { dur, reduced } from "./src/ui/motion";
import { Application, currentWindow, Menu, Window } from "nsh/desktop";
import { startAttention } from "./src/features/attention";
import { agentMenu } from "./src/features/actions";
import { AgentView } from "./src/features/AgentView";
import { ArchPage } from "./src/features/Arch";
import { ArchiveDialog } from "./src/features/Archive";
import { isShortcutsOpen, setShortcutsOpen, ShortcutsDialog } from "./src/features/Shortcuts";
import { lastProvider, NewWorkspaceDialog, newScratch, startHere } from "./src/features/NewMenu";
import { ResumeSessionDialog } from "./src/features/ResumeSession";
import { recordingKey, shortcutOf } from "./src/lib/commands";
import { SettingsView } from "./src/features/Settings";
import { CommandPalette, EmptyState, Toasts } from "./src/features/Shell";
import { InstallSheet } from "./src/features/Welcome";
import { DreamSheet, RoutineSheet } from "./src/features/BotHub";
import { toggleUsage, UsageSheet } from "./src/features/Usage";
import { FileSheet } from "./src/features/Files";
import { isInboxAgent } from "./src/features/Inbox";
import { BrowserLayer } from "./src/features/Browser";
import { deactivateSidebar, Sidebar } from "./src/features/Sidebar";
import {
  interrupt,
  isNewWorkspaceOpen,
  isResumeOpen,
  isPaletteOpen,
  isSidebarShown,
  isChangesShown,
  toggleChanges,
  isBrowserShown,
  isWorkShown,
  setWorkShown,
  toggleBrowser,
  archShown,
  archTarget,
  toggleArch,
  findStep,
  logsPath,
  openFind,
  revealInFinder,
  canVisit, visit, selectAdjacent,
  selected,
  selectedAgentId,
  setSidebarWidth,
  SIDEBAR_DEFAULT,
  SIDEBAR_MAX,
  SIDEBAR_MIN,
  sidebarWidth,
  setNewWorkspaceOpen,
  startNewSwarm,
  setCmdDown,
  sidebarOrder,
  selectNumber,
  setArchiveOpen,
  setPaletteOpen,
  setViewMode,
  startStore,
  toggleSidebar,
  viewModeOf,
  closeSettings,
  openSettings,
  settings,
  settingsWindow, undoArchive, undoArchiveInField, chatOf, gitStateOf, pullRequestOf, worktreeList, agentOffline } from "./src/store";

startStore();

/** The menu bar: every command with its shortcut, so they are discoverable. */
function applicationMenu() {
  // The selected agent's own messages, as Go to Message lists them: the menu bar is rebuilt when
  // one is sent, not on each streamed reply.
  const sentKey = computed(() => {
    const a = selected();
    return a ? chatOf(a.id).filter((it) => it.kind === "user").map((it) => it.id).join(" ") : "";
  });
  // The sidebar's first nine, as the menu names them (titles only: not every agent update).
  const numbered = computed(() => sidebarOrder().slice(0, 9).map((a) => a.title), { equals: (x, y) => x.join("\n") === y.join("\n") });
  // What the menus show of the agent: not its activity time, which moves with each streamed line.
  // Its machine going away, a question open and a snooze running out change them too.
  const shownKey = computed(() => {
    const a = selected();
    return a ? JSON.stringify([a.id, a.title, a.state, a.pinned, a.unread, a.sessionId, a.provider, a.role, a.scratch, a.cwd, a.worktree?.id, agentOffline(a), !!a.prompt]) : "";
  });
  // The agent's repo state and pull request by content: refreshGit writes the whole record for
  // every agent, and the menu bar is rebuilt only when the selected one's changes.
  const gitKey = computed(() => {
    const a = selected();
    return a ? JSON.stringify([gitStateOf(a.id) ?? null, pullRequestOf(a.id) ?? null]) : "";
  });
  // Undo Archive or plain Undo: not each keystroke in the draft.
  const undoKey = computed(() => undoArchiveInField());
  const modeKey = computed(() => (selected() ? viewModeOf(selected()!.id) : "chat"));
  // (Whether there is a project to map: not each update of its agents.)
  const canMap = computed(() => !!archTarget());
  effect(() => {
    shownKey();
    const a = untracked(selected);
    sentKey();
    gitKey();
    if (a?.worktree) worktreeList();
    const mode = modeKey();
    const noChat = !a || a.provider === "shell";
    // (The Inbox has no find bar.)
    const noFind = noChat || isInboxAgent(a);
    Menu.setApplicationMenu([
      // The first menu is macOS's app menu, titled with the app's name.
      {
        label: "Shepherd",
        submenu: [
          { role: "about" },
          { type: "separator" },
          { label: "Settings…", shortcut: shortcutOf("settings"), onSelect: () => openSettings() },
          { type: "separator" },
          { role: "hide" },
          { role: "hideOthers" },
          { role: "showAll" },
          { type: "separator" },
          { role: "quit" },
        ],
      },
      {
        label: "File",
        submenu: [
          { label: "New Agent", shortcut: shortcutOf("newAgent"), onSelect: startHere },
          { label: "New Scratch Agent", shortcut: shortcutOf("newScratch"), onSelect: newScratch },
          { label: "New Swarm…", onSelect: () => startNewSwarm() },
          { label: "New Workspace…", onSelect: () => setNewWorkspaceOpen(true) },
          { label: "Command Palette…", shortcut: shortcutOf("palette"), onSelect: () => setPaletteOpen(!isPaletteOpen()) },
          { type: "separator" },
          { label: "Open Session from a CLI…", onSelect: () => setArchiveOpen(true, "cli") },
          { label: "Archived Sessions…", shortcut: shortcutOf("archived"), onSelect: () => setArchiveOpen(true, "archived") },
          { label: "Usage", shortcut: shortcutOf("usage"), onSelect: toggleUsage },
        ],
      },
      {
        label: "Edit",
        submenu: [
          // Right after an archive, from an empty message field: ⌘Z brings the agent back, and says so.
          undoKey() ? { label: "Undo Archive", shortcut: "mod+z", onSelect: () => void undoArchive() } : { role: "undo" },
          { role: "redo" },
          { type: "separator" },
          { role: "cut" },
          { role: "copy" },
          { role: "paste" },
          { role: "selectAll" },
          { type: "separator" },
          { label: "Find…", shortcut: shortcutOf("find"), disabled: noFind || mode !== "chat", onSelect: openFind },
          { label: "Find Next", shortcut: shortcutOf("findNext"), disabled: noFind || mode !== "chat", onSelect: () => findStep(1) },
          { label: "Find Previous", shortcut: shortcutOf("findPrev"), disabled: noFind || mode !== "chat", onSelect: () => findStep(-1) },
        ],
      },
      {
        label: "View",
        submenu: [
          { label: "Chat", shortcut: shortcutOf("chat"), checked: !!a && mode === "chat", disabled: noChat, onSelect: () => a && setViewMode(a.id, "chat") },
          { label: "Terminal", shortcut: shortcutOf("terminal"), checked: !!a && mode === "terminal", disabled: !a, onSelect: () => a && setViewMode(a.id, "terminal") },
          {
            label: mode === "chat" ? "Switch to Terminal" : "Switch to Chat",
            shortcut: shortcutOf("switchView"),
            disabled: noChat,
            onSelect: () => a && setViewMode(a.id, mode === "chat" ? "terminal" : "chat"),
          },
          { type: "separator" },
          { label: isSidebarShown() ? "Hide Sidebar" : "Show Sidebar", shortcut: shortcutOf("sidebar"), onSelect: toggleSidebar },
          { label: isChangesShown() ? "Hide Changes" : "Show Changes", shortcut: shortcutOf("changes"), disabled: !a || a.role === "bot" || !!a.scratch, onSelect: () => toggleChanges() },
          { label: isBrowserShown() ? "Hide Browser" : "Show Browser", shortcut: shortcutOf("browser"), disabled: !a || a.role === "bot", onSelect: () => toggleBrowser() },
          { label: isWorkShown() ? "Hide Work" : "Show Work", shortcut: shortcutOf("work"), disabled: a?.role !== "bot", onSelect: () => setWorkShown(!isWorkShown()) },
          { label: archShown() ? "Hide Architecture" : "Show Architecture", shortcut: shortcutOf("arch"), disabled: !canMap(), onSelect: () => toggleArch() },
          { type: "separator" },
          { role: "toggleFullScreen" },
        ],
      },
      {
        label: "Agent",
        submenu: [
          // The same actions as the agent's own menus, grouped the same way, with Interrupt by Stop.
          // (None while a map lies over the chat: what they act on isn't in view.)
          ...(a && !archShown()
            ? untracked(() => agentMenu(a, true))
            : [
                { label: "Rename…", disabled: true },
                { label: "Pin", shortcut: shortcutOf("pin"), disabled: true },
                { type: "separator" as const },
                { label: "Reveal in Finder", shortcut: shortcutOf("reveal"), disabled: true },
                { type: "separator" as const },
                { label: "Interrupt", shortcut: shortcutOf("interrupt"), disabled: true },
                { label: "Next Mode", shortcut: shortcutOf("cycleMode"), disabled: true },
                { type: "separator" as const },
                { label: "Archive…", shortcut: shortcutOf("archive"), when: "notEditing" as const, disabled: true },
              ]),
          { type: "separator" },
          { label: "Back", shortcut: shortcutOf("back"), disabled: !canVisit(-1), onSelect: () => visit(-1) },
          { label: "Forward", shortcut: shortcutOf("forward"), disabled: !canVisit(1), onSelect: () => visit(1) },
          { label: "Previous Agent", shortcut: shortcutOf("prevAgent"), onSelect: () => selectAdjacent(-1) },
          { label: "Next Agent", shortcut: shortcutOf("nextAgent"), onSelect: () => selectAdjacent(1) },
          // ⌘1–⌘9: the sidebar's first nine, by name (in the menu bar, so they work from the terminal too).
          ...(numbered().length ? [{ type: "separator" as const }] : []),
          ...numbered().map((title, i) => ({ label: title, shortcut: recordingKey() ? undefined : `mod+${i + 1}`, checked: untracked(selectedAgentId) === untracked(sidebarOrder)[i]?.id, onSelect: () => selectNumber(i + 1) })),
        ],
      },
      { label: "Window", submenu: [{ role: "minimize" }, { role: "zoom" }] },
      {
        label: "Help",
        submenu: [
          { label: "Keyboard Shortcuts", shortcut: shortcutOf("shortcuts"), onSelect: () => setShortcutsOpen(!isShortcutsOpen()) },
          { type: "separator" },
          { label: "Show Logs in Finder", disabled: !logsPath(), onSelect: () => revealInFinder(logsPath()!) },
        ],
      },
    ]);
  });
}

/** The sidebar slides in and out like a Mac source list (toggleSidebar animates the layout): the
 * slot's width goes between 0 and 260 pt over a clipped sidebar, mounted until it has slid away. */
function SidebarSlot() {
  const mounted = signal(isSidebarShown());
  let timer: ReturnType<typeof setTimeout> | undefined;
  effect(() => {
    const shown = isSidebarShown();
    if (timer) clearTimeout(timer);
    if (shown) mounted.set(true);
    else timer = setTimeout(() => mounted.set(false), reduced() ? 0 : dur.base + 40);
  });
  return (
    <View class="h-full flex-row">
      <View class="h-full overflow-hidden" style={{ width: isSidebarShown() ? sidebarWidth() : 0 }} accessibilityElementsHidden={!isSidebarShown()}>
        <If when={mounted()}>
          <Sidebar />
        </If>
      </View>
      <If when={isSidebarShown()}>
        <SidebarResizer />
      </If>
    </View>
  );
}

/** The sidebar's edge: drag to resize it (220–360 pt), double-click for the default width;
 * VoiceOver adjusts it by 20 pt. A 6 pt band over the border. The drag drives an animated
 * value; the width follows it each frame and is saved when the drag ends. */
function SidebarResizer() {
  const drag = createAnimatedValue(0);
  let start = 0;
  let timer: ReturnType<typeof setInterval> | undefined;
  let active = false;
  const follow = async () => {
    const v = await drag.getValue();
    if (active) setSidebarWidth(start + v);
  };
  // Hidden mid-drag (by key or menu): stop following.
  cleanup(() => {
    active = false;
    clearInterval(timer);
  });
  return (
    <View
      class="absolute bottom-0 top-0 z-10 w-[6px]"
      style={{ left: sidebarWidth() - 3, cursor: "col-resize" }}
      pan={{ x: drag }}
      accessible
      role="adjustable"
      accessibilityLabel="Sidebar width"
      accessibilityValue={{ now: sidebarWidth(), min: SIDEBAR_MIN, max: SIDEBAR_MAX }}
      accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
      onAccessibilityAction={(e) => setSidebarWidth(sidebarWidth() + (e.actionName === "increment" ? 20 : -20), true)}
      onPressDown={(e) => e.clickCount === 2 && setSidebarWidth(SIDEBAR_DEFAULT, true)}
      onPanStart={() => {
        start = sidebarWidth();
        active = true;
        clearInterval(timer);
        timer = setInterval(follow, 16);
      }}
      onPanEnd={async () => {
        clearInterval(timer);
        await follow();
        active = false;
        setSidebarWidth(sidebarWidth(), true);
        // A drag adds to the value it finds: leave it at 0 for the next one.
        drag.set(0);
      }}
    />
  );
}

function App() {
  applicationMenu();
  const win = currentWindow();
  startAttention(win);
  // The window's title names the selected agent (the Window menu, Mission Control, VoiceOver).
  const title = computed(() => {
    const a = selected();
    if (archShown()) return `${archTarget()?.name ?? ""} — Architecture`;
    return a ? `${a.title} — ${a.providerLabel}` : "Shepherd";
  });
  effect(() => win.set({ title: title() }));
  return (
    <View
      class="flex-1 flex-row"
      // ⌘ held alone: the sidebar shows each agent's number (⌘1–⌘9).
      onKeyDown={(e) => (e.key !== "Meta" ? setCmdDown(false) : !e.repeat && setCmdDown(true))}
      onKeyUp={() => setCmdDown(false)}
    >
      {/* Settings is a page of the window, over the sidebar and the agent; Back or Esc leaves it. */}
      <If
        when={settingsWindow().open}
        else={
          <>
            <SidebarSlot />
            <View class="flex-1 bg-background" onFocusIn={deactivateSidebar}>
              {archShown() ? <ArchPage ws={archShown()!} /> : selectedAgentId() ? <AgentView id={selectedAgentId()!} /> : <EmptyState />}
            </View>
          </>
        }
      >
        <SettingsView />
      </If>
      <BrowserLayer />
      <Toasts />
      <If when={isNewWorkspaceOpen()}>
        <NewWorkspaceDialog />
      </If>
      <If when={isResumeOpen()}>
        <ResumeSessionDialog />
      </If>
      <CommandPalette />
      <ArchiveDialog />
      <ShortcutsDialog />
      <InstallSheet />
      <RoutineSheet />
      <DreamSheet />
      <UsageSheet />
      <FileSheet />
    </View>
  );
}

// The default agent in Settings: New Agent starts with it (then remembers the last one used).
// Only when the default itself changes (or first loads): another setting changing, or prefs
// reloading after a core restart, leaves the harness the user last picked alone.
// Light or dark as Settings says, else the system's.
effect(() => setColorScheme(settings().theme ?? "system"));
effect(() => setGlass(settings().style === "glass" && glassOffered()));

let appliedDefault: string | undefined;
effect(() => {
  const d = settings().defaultProvider;
  if (!d || d === appliedDefault) return;
  appliedDefault = d;
  untracked(() => lastProvider.set(d));
});

// Closing the window leaves Shepherd in the Dock (the core and its agents keep running); a Dock
// click (or opening the app again from Finder) brings the window back, or forward if it's open.
const mainOpen = signal(true);
let mainRef: { show(): void; focus(): void } | undefined;
Application.on("reopen", () => {
  if (!mainOpen()) return mainOpen.set(true);
  mainRef?.show();
  mainRef?.focus();
});

mount(() => (
  <Window
    id="main"
    open={mainOpen()}
    onOpenChange={(e) => mainOpen.set(e.open)}
    // A window that loses the focus hears no key going up: ⌘ is let go then.
    onFocusChange={(e) => !e.focused && setCmdDown(false)}
    ref={(r: any) => (mainRef = r ?? undefined)}
    defaultSize={{ width: 1280, height: 820 }}
    minSize={{ width: 820, height: 520 }}
    // (In glass the sidebar floats: its buttons stand clear of the pane's rounded corner.)
    titleBar={{ style: "hidden", height: 52, ...(glass() ? { controlsOffset: { x: 20, y: 19 } } : {}) }}
  >
    {App}
  </Window>
));
