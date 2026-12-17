// Agent actions shared by the sidebar's context menu, the toolbar's ⋯ menu,
// the command palette and the application menu.
import { choiceText, snoozeChoices } from "../lib/snooze";
import { Clipboard } from "nsh";
import { AlertDialog } from "nsh/base";
import type { Agent, ChatItem, Worktree } from "../lib/core";
import { core } from "../lib/core";
import { shortcutOf } from "../lib/commands";
import {
  setViewMode,
  agents,
  archiveAgent,
  chatOf,
  wholeChat,
  interrupt,
  forkAgent,
  rewindTo,
  goToItem,
  installedApps,
  markSeen,
  markUnread,
  pinAgent,
  mergeWorktree,
  openIn,
  refreshWorktrees,
  removeWorktree,
  renameAgent,
  resumeAgent,
  revealInFinder,
  showChanges,
  stopAgent,
  toast,
  worktreeById,
  worktreeList, isSnoozed, snoozeAgent, promoteScratch } from "../store";
import { openNewAgentIn } from "./NewAgent";
import { gitStep } from "./Git";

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

/** What removing a worktree would lose, and what it keeps, in words. */
function atStake(w: Worktree): { lost: string[]; kept: string[] } {
  const st = w.status;
  const lost: string[] = [];
  const kept: string[] = [];
  if (!st?.exists) return { lost, kept };
  if (st.dirty) lost.push(`${st.dirty} uncommitted file${st.dirty === 1 ? "" : "s"}`);
  const commits = `${st.ahead} commit${st.ahead === 1 ? "" : "s"}`;
  if (st.ahead && st.detached) lost.push(`${commits} on no branch`);
  else if (st.ahead && !st.merged) kept.push(`its ${commits} stay on ${w.branch}`);
  return { lost, kept };
}

/** "It has 2 uncommitted files and 3 commits on no branch, which are deleted with it." */
function stakeText(w: Worktree): string {
  const { lost, kept } = atStake(w);
  return [
    lost.length ? `${lost.join(" and ")} will be deleted with it.` : "",
    kept.length ? `${kept[0][0].toUpperCase()}${kept[0].slice(1)}.` : "",
  ]
    .filter(Boolean)
    .join(" ");
}

/** Remove, forcing only past the uncommitted changes the user was shown: anything newer makes the
 * core refuse, and the user is told. */
const removeShown = (w: Worktree) => removeWorktree(w.id, !!w.status?.dirty || !!w.status?.detached);

/** The agents working in a worktree (not its setup or server terminals). */
const workersIn = (id: string) => agents().filter((a) => a.worktree?.id === id && !a.role);

export async function confirmRemoveWorktree(id: string) {
  await refreshWorktrees();
  const w = worktreeById(id);
  if (!w) return;
  const n = agents().filter((a) => a.worktree?.id === id).length;
  const r = await AlertDialog.show({
    title: `Remove the worktree “${w.branch}”?`,
    description: [
      `Its folder is deleted.`,
      stakeText(w) || (w.newBranch ? "Its branch goes too once it is merged." : "Its branch stays."),
      n ? `Its ${n === 1 ? "agent is" : `${n} agents and terminals are`} archived.` : "",
    ]
      .filter(Boolean)
      .join(" "),
    actions: [
      { id: "cancel", label: "Cancel", role: "cancel" },
      { id: "remove", label: "Remove Worktree", role: "destructive" },
    ],
  });
  // The user saw what is at stake: uncommitted changes go with it.
  if (r.action === "remove") await removeShown(w);
}

export async function confirmMerge(id: string) {
  const w = worktreeById(id);
  if (!w?.baseBranch) return;
  const r = await AlertDialog.show({
    title: `Merge “${w.branch}” into ${w.baseBranch}?`,
    description: `Merges its ${w.status?.ahead ?? 0} commit${w.status?.ahead === 1 ? "" : "s"} in ${w.repoName}'s own checkout, which must have ${w.baseBranch} checked out. A merge that conflicts is taken back.`,
    actions: [
      { id: "cancel", label: "Cancel", role: "cancel" },
      { id: "merge", label: "Merge" },
    ],
  });
  if (r.action === "merge") await mergeWorktree(id);
}

/** The actions on a worktree: the sidebar's branch row and the toolbar's branch menu. */
export function worktreeMenu(w: Worktree) {
  const first = workersIn(w.id)[0] ?? agents().find((a) => a.worktree?.id === w.id);
  const canMerge = !!w.baseBranch && !!w.status?.ahead && !w.status.merged && !w.status.dirty;
  return [
    { label: "Show Changes", disabled: !first, onSelect: () => first && showChanges(first.id, "branch") },
    { label: "New Agent in This Worktree…", onSelect: () => openNewAgentIn(w.path) },
    { type: "separator" as const },
    {
      label: w.baseBranch ? `Merge into ${w.baseBranch}…` : "Merge…",
      disabled: !canMerge,
      onSelect: () => confirmMerge(w.id),
    },
    { label: "Copy Branch Name", onSelect: () => Clipboard.writeText(w.branch).then(() => toast(`Copied ${w.branch}`), () => {}) },
    { label: "Reveal in Finder", onSelect: () => revealInFinder(w.path) },
    openInMenu(w.path),
    { type: "separator" as const },
    { label: "Remove Worktree…", destructive: true, onSelect: () => confirmRemoveWorktree(w.id) },
  ];
}

/** Settings ▸ Clean Up Now: both cleanup rules once, after showing what they would remove. */
export async function cleanUpNow(days: number) {
  type Gone = { id: string; branch: string; reason: string; days?: number };
  const rules = { merged: true, unusedDays: days };
  let list: Gone[];
  try {
    list = await core.call<Gone[]>("worktrees.cleanup", { rules, dryRun: true });
  } catch (e) {
    return toast(String((e as Error).message), "error");
  }
  if (!list.length) return toast(`Nothing to clean up: no worktree is merged and idle, or unused for ${days} days.`);
  const why = (g: Gone) => (g.reason === "merged" ? "pull request merged" : `unused for ${g.days} days`);
  const r = await AlertDialog.show({
    title: list.length === 1 ? `Remove “${list[0].branch}”?` : `Remove ${list.length} worktrees?`,
    description: `${list.map((g) => `${g.branch}: ${why(g)}`).join("\n")}\n\nTheir agents are archived; each is checked again just before it goes.`,
    actions: [
      { id: "cancel", label: "Cancel", role: "cancel" },
      { id: "remove", label: list.length === 1 ? "Remove Worktree" : `Remove ${list.length} Worktrees`, role: "destructive" },
    ],
  });
  if (r.action !== "remove") return;
  try {
    const done = await core.call<Gone[]>("worktrees.cleanup", { rules });
    if (!done.length) toast("Nothing was removed: they changed since.");
    refreshWorktrees();
  } catch (e) {
    toast(String((e as Error).message), "error");
  }
}

/** The last agent in a worktree: archiving it asks what becomes of the worktree. */
const lastInTree = (a: Agent | undefined) =>
  a?.worktree && !a.role && workersIn(a.worktree.id).length === 1 ? worktreeList().find((w) => w.id === a.worktree!.id) : undefined;

/** Whether archiving asks first: mid-turn, a shell or bot whose process would stop, or the last agent
 * in a worktree. A resting agent goes at once: ⌘Z (or the toast's Undo) brings it back. */
export function archiveAsks(a: Agent): boolean {
  const busy = a.state === "working" || a.state === "starting" || a.state === "blocked";
  const process = a.state !== "ended" && (a.provider === "shell" || !!a.role);
  return busy || process || !!lastInTree(a);
}

export async function confirmArchive(id: string, title: string, live: boolean) {
  const a = agents().find((x) => x.id === id);
  if (a && !archiveAsks(a)) return void archiveAgent(id);
  // The last agent in a worktree: say what the worktree holds, and offer to remove it too.
  const tree = lastInTree(a);
  if (tree) {
    await refreshWorktrees();
    const w = worktreeById(tree.id) ?? tree;
    const r = await AlertDialog.show({
      title: `Archive “${title}”?`,
      description: `${live ? "The CLI is still running; archiving stops it. " : ""}It works in the worktree “${w.branch}”. Keep it to come back to it: it stays under Worktrees in the sidebar, and restoring this agent from Archived Sessions reopens it there. Or remove it. ${stakeText(w)}`.trim(),
      actions: [
        { id: "cancel", label: "Cancel", role: "cancel" },
        { id: "remove", label: "Remove Worktree", role: "destructive" },
        { id: "keep", label: "Keep Worktree" },
      ],
    });
    if (r.action === "keep") archiveAgent(id);
    else if (r.action === "remove") removeShown(w);
    return;
  }
  const r = await AlertDialog.show({
    title: `Archive “${title}”?`,
    description: a?.provider === "shell" && live
      ? "The shell is still running. Archiving stops it and whatever it runs."
      : a && (a.state === "working" || a.state === "starting")
        ? `${a.providerLabel} is in the middle of a turn. Archiving stops it; you can resume the conversation later from the archive.`
        : live ? "The CLI is still running. Archiving stops it; you can resume the conversation later from the archive." : "You can resume the conversation later from the archive.",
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
    shortcut: withShortcut && i === 0 ? shortcutOf("openEditor") : undefined,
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

/** A conversation as Markdown: each message under who said it; the steps between replies as a
 * short list of what was done. */
export function conversationMarkdown(title: string, who: string, items: ChatItem[]): string {
  const out: string[] = [`# ${title}`];
  let steps: string[] = [];
  const flush = () => {
    if (steps.length) out.push(steps.map((s) => `- ${s}`).join("\n"));
    steps = [];
  };
  for (const it of items) {
    if (it.kind === "user") {
      flush();
      out.push(`## You\n\n${it.text.trim()}`);
    } else if (it.kind === "assistant") {
      flush();
      out.push(`## ${who}\n\n${it.text.trim()}`);
    } else if (it.kind === "tool") steps.push(`${it.title}${it.detail ? ` \`${it.detail.replace(/`/g, "'").slice(0, 120)}\`` : ""}`);
    else if (it.kind === "command") steps.push(`\`${it.text}\``);
  }
  flush();
  return out.join("\n\n") + "\n";
}

async function copyConversation(a: Agent) {
  try {
    await Clipboard.writeText(conversationMarkdown(a.title, a.providerLabel, await wholeChat(a.id)));
    toast("Conversation copied as Markdown");
  } catch {
    toast("Couldn't copy the conversation", "error");
  }
}

/** "Go to Message": your messages' first lines, newest last (at most 25, the latest). */
/** A message as a menu item: its first line, with "…" only when that line is cut. */
function firstLineLabel(text: string) {
  const line = text.split("\n")[0] || "(attachment)";
  return line.length > 60 ? `${line.slice(0, 60)}…` : line;
}

function goToMenu(a: Agent) {
  const users = chatOf(a.id).filter((it): it is Extract<ChatItem, { kind: "user" }> => it.kind === "user").slice(-25);
  return {
    label: "Go to Message",
    disabled: users.length === 0,
    submenu: users.map((u) => ({
      label: firstLineLabel(u.text),
      onSelect: () => goToItem(a.id, u.id),
    })),
  };
}

/** Claude Code: go back to before one of your messages (newest first, as its own /rewind lists them). */
function goBackMenu(a: Agent) {
  const users = chatOf(a.id).filter((it): it is Extract<ChatItem, { kind: "user" }> => it.kind === "user").slice(-25).reverse();
  return {
    label: "Go Back to",
    disabled: users.length === 0 || (a.state !== "idle" && a.state !== "done"),
    submenu: users.map((u) => ({
      label: firstLineLabel(u.text),
      onSelect: () => void rewindTo(a.id, u.id),
    })),
  };
}

/** The actions on one agent, shared by the row's context menu, the toolbar's ⋯ menu and the menu
 * bar's Agent menu (`bar`: with their shortcuts, and without Show Changes, which View has). */
export function agentMenu(a: Agent, bar = false) {
  const live = a.state !== "ended";
  const w = worktreeById(a.worktree?.id);
  const sep = { type: "separator" as const };
  const busy = a.state === "working" || a.state === "starting";
  // Grouped as Mail's Message menu is: about it, its branch, its conversation, its folder, the
  // CLI itself, then Archive on its own.
  const groups: any[][] = [
    [
      { label: "Rename…", onSelect: () => rename(a.id, a.title) },
      ...(a.role === "bot"
        ? [{ label: "Show Terminal", shortcut: shortcutOf("terminal"), onSelect: () => setViewMode(a.id, "terminal") }]
        : [
            { label: a.pinned ? "Unpin" : "Pin", onSelect: () => pinAgent(a.id, !a.pinned) },
            isSnoozed(a)
              ? { label: "Unsnooze", onSelect: () => snoozeAgent(a.id, null) }
              : busy || a.state === "blocked" || a.state === "error"
                ? // Its turn ending would wake it at once: snooze what rests, and say why not.
                  { label: busy ? "Can't Snooze While Working" : a.state === "blocked" ? "Can't Snooze While Waiting for You" : "Can't Snooze After an Error", disabled: true }
                : { label: "Snooze", submenu: snoozeChoices().map((c) => ({ label: choiceText(c), onSelect: () => snoozeAgent(a.id, c.until) })) },
          ]),
      a.unread ? { label: "Mark as Read", onSelect: () => markSeen(a.id) } : { label: "Mark as Unread", onSelect: () => markUnread(a.id) },
    ],
    [
      // A scratch folder has no repository: nothing to show until it is a project.
      ...(a.scratch || bar ? [] : [{ label: "Show Changes", shortcut: shortcutOf("changes"), onSelect: () => showChanges(a.id) }]),
      ...(gitStep(a) ? [gitStep(a)!] : []),
      ...(w ? [{ label: `Worktree “${w.branch}”`, submenu: worktreeMenu(w) }] : []),
    ],
    [
      ...(a.provider === "shell" ? [] : [goToMenu(a)]),
      ...(a.provider === "claude" && live ? [goBackMenu(a)] : []),
      ...(a.provider !== "shell" && !a.role ? [{ label: "Fork Conversation", disabled: !a.sessionId, onSelect: () => forkAgent(a.id) }] : []),
      ...(a.provider === "shell" ? [] : [{ label: "Copy Conversation as Markdown", onSelect: () => copyConversation(a) }]),
    ],
    [
      { label: "Reveal in Finder", shortcut: bar ? shortcutOf("reveal") : undefined, onSelect: () => revealInFinder(a.cwd) },
      openInMenu(a.cwd, bar),
      ...(a.scratch ? [{ label: "Turn Into Project", onSelect: () => void promoteScratch(a) }] : []),
    ],
    [
      ...(bar ? [{ label: "Interrupt", shortcut: shortcutOf("interrupt"), disabled: a.state !== "working", onSelect: () => interrupt(a.id) }] : []),
      live ? { label: `Stop ${a.providerLabel}`, onSelect: () => stopAgent(a.id) } : { label: "Resume", onSelect: () => resumeAgent(a.id) },
    ],
    [
      {
        label: archiveAsks(a) ? "Archive…" : "Archive",
        destructive: true,
        ...(bar ? { shortcut: shortcutOf("archive"), when: "notEditing" as const } : {}),
        onSelect: () => confirmArchive(a.id, a.title, live),
      },
    ],
  ];
  return groups.filter((g) => g.length).flatMap((g, k) => (k ? [sep, ...g] : g));
}
