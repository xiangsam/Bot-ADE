// Shepherd's threads: the main chat is its row in the sidebar; under it, one thread per project (#)
// and any on a topic (see Sidebar.tsx). Here: New Thread's menu and a thread's own.
import { AlertDialog } from "nsh/base";
import { Menu } from "nsh/desktop";
import type { Agent } from "../lib/core";
import { tr } from "../lib/i18n";
import { keyOf } from "../lib/work";
import { archiveThread, botThreads, createThread, isLocalSlug, machineName, select, setWorkShown, setWorkTab, threadKind, workspaces } from "../store";
import { rename } from "./actions";

/** New Thread: one per workspace in the sidebar (✓ where it has one: choosing it opens it), or a
 * thread on a topic. */
export function newThreadMenu(e?: any) {
  // One row per thread key: a repo of the same name on two machines has one thread.
  const seen = new Set<string>();
  const ws = workspaces()
    .filter((w) => !w.key.startsWith("scratch:") && !w.key.endsWith(":scratch:") && keyOf(w.name) && !seen.has(keyOf(w.name)) && !!seen.add(keyOf(w.name)))
    .slice(0, 12);
  const threadOf = (name: string) => botThreads().find((t) => threadKind(t) === "project" && t.thread?.project === keyOf(name));
  Menu.popup(
    [
      ...ws.map((w) => {
        const t = threadOf(w.name);
        const path = isLocalSlug(w.machine) ? w.key : w.key.slice(w.machine!.length + 1);
        return {
          // The machine named only when the repo is on that one alone.
          label: isLocalSlug(w.machine) || workspaces().some((x) => isLocalSlug(x.machine) && keyOf(x.name) === keyOf(w.name)) ? w.name : `${w.name} · ${machineName(w.machine!)}`,
          symbol: "number",
          checked: !!t,
          onSelect: () => (t ? select(t.id) : void createThread(w.name, path)),
        };
      }),
      ...(ws.length ? [{ type: "separator" as const }] : []),
      { label: "Topic Thread…", symbol: "bubble.left", onSelect: () => void askNewThread() },
    ],
    e?.pagePosition,
  );
}

/** Asks for a topic's name: a project's makes (or opens) that project's thread, anything else a
 * thread on that topic. */
export async function askNewThread() {
  const r = await AlertDialog.show({
    title: "New Topic Thread",
    description: "A project's name makes that project's thread.",
    input: { defaultValue: "", placeholder: "Thread name", selectTextOnFocus: true },
    actions: [
      { id: "cancel", label: "Cancel", role: "cancel" },
      { id: "create", label: "Create" },
    ],
  });
  if (r.action === "create") await createThread(typeof r.value === "string" ? r.value : "");
}

/** A thread's own menu: Rename and Archive (never the main chat's, which stays). */
export function threadMenu(a: Agent, at?: { x: number; y: number }) {
  if (threadKind(a) === "general") return;
  Menu.popup(
    [
      { label: tr("Rename…"), symbol: "pencil", onSelect: () => void rename(a.id, a.title) },
      ...(threadKind(a) === "project" ? [{ label: tr("Project Instructions…"), symbol: "doc.text", onSelect: () => (select(a.id), setWorkTab("rules"), setWorkShown(true)) }] : []),
      { type: "separator" as const },
      { label: tr("Archive Thread"), symbol: "archivebox", destructive: true, onSelect: () => void archiveThread(a.id) },
    ],
    at,
  );
}
