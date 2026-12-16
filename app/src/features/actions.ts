// Agent actions shared by the sidebar's context menu, the toolbar's ⋯ menu,
// the command palette and the application menu.
import { AlertDialog } from "nsh/base";
import type { Agent } from "../lib/core";
import { archiveAgent, installedApps, openIn, renameAgent, resumeAgent, revealInFinder, stopAgent } from "../store";

export async function rename(id: string, current: string) {
  const r = await AlertDialog.show({
    title: "Rename session",
    input: { defaultValue: current, placeholder: "Session name", selectTextOnFocus: true },
    actions: [
      { id: "cancel", label: "Cancel", role: "cancel" },
      { id: "rename", label: "Rename" },
    ],
  });
  if (r.action === "rename" && typeof r.value === "string") renameAgent(id, r.value);
}

export async function confirmArchive(id: string, title: string, live: boolean) {
  const r = await AlertDialog.show({
    title: `Archive “${title}”?`,
    description: live ? "The CLI is still running. Archiving stops it; you can resume the conversation later from the archive." : "You can resume the conversation later from the archive.",
    actions: [
      { id: "cancel", label: "Cancel", role: "cancel" },
      { id: "archive", label: "Archive", role: "destructive" },
    ],
  });
  if (r.action === "archive") archiveAgent(id);
}

/** "Open In" for a folder: the installed editors, then the terminals. The first editor gets
 * ⇧⌘O in the application menu. */
export function openInMenu(path: string | undefined, withShortcut = false) {
  const { editors, terminals } = installedApps();
  const item = (app: string, i: number) => ({
    label: app,
    shortcut: withShortcut && i === 0 ? "mod+shift+o" : undefined,
    disabled: !path,
    onSelect: () => path && openIn(path, app),
  });
  return {
    label: "Open In",
    disabled: !path || editors.length + terminals.length === 0,
    submenu: [
      ...editors.map(item),
      editors.length && terminals.length ? { type: "separator" as const } : null,
      ...terminals.map((t) => item(t, 1)),
    ],
  };
}

/** The actions on one agent, shared by the row's context menu and the toolbar's ⋯ menu. */
export function agentMenu(a: Agent) {
  const live = a.state !== "ended";
  return [
    { label: "Rename…", onSelect: () => rename(a.id, a.title) },
    { label: "Reveal in Finder", onSelect: () => revealInFinder(a.cwd) },
    openInMenu(a.cwd),
    { type: "separator" as const },
    live ? { label: `Stop ${a.providerLabel}`, onSelect: () => stopAgent(a.id) } : { label: "Resume", onSelect: () => resumeAgent(a.id) },
    { type: "separator" as const },
    { label: "Archive…", destructive: true, onSelect: () => confirmArchive(a.id, a.title, live) },
  ];
}
