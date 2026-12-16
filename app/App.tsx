// ADE: one window, a sidebar inbox of agents and the selected agent's chat or terminal.
import { effect, mount, signal, View } from "nsh";
import { dur, reduced } from "./src/ui/motion";
import { currentWindow, Menu, Window } from "nsh/desktop";
import { startAttention } from "./src/features/attention";
import { confirmArchive, openInMenu, rename } from "./src/features/actions";
import { AgentView } from "./src/features/AgentView";
import { ArchiveDialog } from "./src/features/Archive";
import { isShortcutsOpen, setShortcutsOpen, ShortcutsDialog } from "./src/features/Shortcuts";
import { NewAgentDialog } from "./src/features/NewAgent";
import { CommandPalette, EmptyState, Toasts } from "./src/features/Shell";
import { deactivateSidebar, Sidebar } from "./src/features/Sidebar";
import {
  interrupt,
  isNewAgentOpen,
  isPaletteOpen,
  isSidebarShown,
  logsPath,
  revealInFinder,
  resumeAgent,
  selectAdjacent,
  selected,
  selectedAgentId,
  setNewAgentOpen,
  setArchiveOpen,
  setPaletteOpen,
  setViewMode,
  startStore,
  stopAgent,
  toggleSidebar,
  viewModeOf,
} from "./src/store";

startStore();

/** The menu bar: every command with its shortcut, so they are discoverable. */
function applicationMenu() {
  effect(() => {
    const a = selected();
    const mode = a ? viewModeOf(a.id) : "chat";
    const noChat = !a || a.provider === "shell";
    Menu.setApplicationMenu([
      {
        label: "File",
        submenu: [
          { label: "New Agent…", shortcut: "mod+n", onSelect: () => setNewAgentOpen(true) },
          { label: "Command Palette…", shortcut: "mod+k", onSelect: () => setPaletteOpen(!isPaletteOpen()) },
          { type: "separator" },
          { label: "Archived Sessions…", shortcut: "mod+shift+a", onSelect: () => setArchiveOpen(true) },
        ],
      },
      {
        label: "View",
        submenu: [
          { label: "Chat", shortcut: "mod+1", checked: !!a && mode === "chat", disabled: noChat, onSelect: () => a && setViewMode(a.id, "chat") },
          { label: "Terminal", shortcut: "mod+2", checked: !!a && mode === "terminal", disabled: !a, onSelect: () => a && setViewMode(a.id, "terminal") },
          {
            label: mode === "chat" ? "Switch to Terminal" : "Switch to Chat",
            shortcut: "mod+j",
            disabled: noChat,
            onSelect: () => a && setViewMode(a.id, mode === "chat" ? "terminal" : "chat"),
          },
          { type: "separator" },
          { label: isSidebarShown() ? "Hide Sidebar" : "Show Sidebar", shortcut: "ctrl+mod+s", onSelect: toggleSidebar },
          { type: "separator" },
          { role: "toggleFullScreen" },
        ],
      },
      {
        label: "Agent",
        submenu: [
          { label: "Interrupt", shortcut: "mod+.", disabled: a?.state !== "working", onSelect: () => a && interrupt(a.id) },
          a?.state === "ended"
            ? { label: "Resume", onSelect: () => resumeAgent(a.id) }
            : { label: a ? `Stop ${a.providerLabel}` : "Stop", disabled: !a, onSelect: () => a && stopAgent(a.id) },
          { type: "separator" },
          { label: "Rename…", disabled: !a, onSelect: () => a && rename(a.id, a.title) },
          { label: "Reveal in Finder", shortcut: "mod+shift+r", disabled: !a, onSelect: () => a && revealInFinder(a.cwd) },
          openInMenu(a?.cwd, true),
          { label: "Archive…", shortcut: "mod+backspace", when: "notEditing", disabled: !a, onSelect: () => a && confirmArchive(a.id, a.title, a.state !== "ended") },
          { type: "separator" },
          { label: "Previous Agent", shortcut: "alt+mod+up", onSelect: () => selectAdjacent(-1) },
          { label: "Next Agent", shortcut: "alt+mod+down", onSelect: () => selectAdjacent(1) },
        ],
      },
      { label: "Window", submenu: [{ role: "minimize" }, { role: "zoom" }] },
      {
        label: "Help",
        submenu: [
          { label: "Keyboard Shortcuts", shortcut: "mod+/", onSelect: () => setShortcutsOpen(!isShortcutsOpen()) },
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
    <View
      class={`h-full overflow-hidden ${isSidebarShown() ? "w-[260px]" : "w-0"}`}
      accessibilityElementsHidden={!isSidebarShown()}
    >
      <If when={mounted()}>
        <Sidebar />
      </If>
    </View>
  );
}

function App() {
  applicationMenu();
  const win = currentWindow();
  startAttention(win);
  // The window's title names the selected agent (the Window menu, Mission Control, VoiceOver).
  effect(() => {
    const a = selected();
    win.set({ title: a ? `${a.title} — ${a.providerLabel}` : "ADE" });
  });
  return (
    <View class="flex-1 flex-row">
      <SidebarSlot />
      <View class="flex-1 bg-background" onFocusIn={deactivateSidebar}>
        {selectedAgentId() ? <AgentView id={selectedAgentId()!} /> : <EmptyState />}
      </View>
      <Toasts />
      <If when={isNewAgentOpen()}>
        <NewAgentDialog />
      </If>
      <CommandPalette />
      <ArchiveDialog />
      <ShortcutsDialog />
    </View>
  );
}

mount(() => (
  <Window id="main" defaultSize={{ width: 1280, height: 820 }} minSize={{ width: 820, height: 520 }}>
    {App}
  </Window>
));
