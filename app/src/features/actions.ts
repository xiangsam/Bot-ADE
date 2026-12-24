// Agent actions shared by the sidebar's context menu, the toolbar's ⋯ menu,
// the command palette and the application menu.
import { Clipboard } from "nsh";
import { AlertDialog } from "nsh/base";
import type { Agent, ChatItem, Worktree } from "../lib/core";
import { core } from "../lib/core";
import { shortcutOf } from "../lib/commands";
import { splitQuote } from "../lib/quotes";
import {
  setViewMode,
  agents,
  archiveAgent,
  archiveThread,
  chatOf,
  interrupt,
  forkAgent,
  rewindTo,
  rewindingTo,
  goToItem,
  installedApps,
  markSeen,
  markUnread,
  pinAgent,
  mergeWorktree,
  openIn,
  openWorktreeIn,
  revealWorktree,
  capsOf,
  copyConversation,
  isRemote,
  refreshWorktrees,
  remoteMachines,
  removeWorktree,
  renameAgent,
  resumeAgent,
  revealInFinder,
  showChanges,
  stopAgent,
  toast,
  worktreeById,
  worktreeList, promoteScratch, cycleMode, cyclesMode, threadKind, agentOffline, offlineText, handOver, isManaged, takeBack, swarmWorkers } from "../store";
import { isBoardItem, leadsSwarm, swarmOf } from "../lib/swarms";
import { swarmMenu } from "./Swarm";
import { startInWorktreeItems } from "./NewMenu";
import { gitStep } from "./Git";
import { tr } from "../lib/i18n";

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

/** The worktrees read again before a dialog says what is at stake, but the dialog waits for that
 * at most a moment: the list held is seldom stale, and the core refuses to remove anything changed
 * since the dialog showed it. */
const freshEnough = () => Promise.race([refreshWorktrees(), new Promise((r) => setTimeout(r, 300))]);

/** The agents working in a worktree (not its setup or server terminals). */
const workersIn = (id: string) => agents().filter((a) => a.worktree?.id === id && !a.role);

export async function confirmRemoveWorktree(id: string) {
  await freshEnough();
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
    { label: "New Agent in This Worktree", submenu: startInWorktreeItems(w) },
    { type: "separator" as const },
    {
      label: w.baseBranch ? `Merge into ${w.baseBranch}…` : "Merge…",
      disabled: !canMerge,
      onSelect: () => confirmMerge(w.id),
    },
    { label: "Copy Branch Name", onSelect: () => Clipboard.writeText(w.branch).then(() => toast(`Copied ${w.branch}`), () => {}) },
    // On another machine its folder isn't here: nothing to show in Finder or open.
    ...(isRemote(w)
      ? []
      : [{ label: "Reveal in Finder", onSelect: () => revealWorktree(w.id) }, openInMenu(w.path, false, (app) => openWorktreeIn(w.id, app))]),
    { type: "separator" as const },
    { label: "Remove Worktree…", destructive: true, onSelect: () => confirmRemoveWorktree(w.id) },
  ];
}

/** Settings ▸ Clean Up Now: both cleanup rules once, on this Mac and every machine online, after
 * showing what they would remove. */
export async function cleanUpNow(days: number) {
  type Gone = { id: string; branch: string; reason: string; days?: number };
  const rules = { merged: true, unusedDays: days };
  const remote = remoteMachines().filter((m) => m.state === "online");
  const on = (slug: string) => (slug === "local" ? {} : { machine: slug });
  const nameOf = (slug: string) => remote.find((m) => m.slug === slug)?.name ?? slug;
  // This Mac's answer decides an error; a machine that can't answer is said, and left out.
  const ask = (slug: string, dryRun: boolean) => core.call<Gone[]>("worktrees.cleanup", { rules, ...on(slug), ...(dryRun ? { dryRun } : {}) });
  let found: { slug: string; list: Gone[] }[];
  try {
    const skip = (name: string) => (e: Error): Gone[] => {
      toast(tr("%{name}: %{error}", { name, error: e.message }), "error");
      return [];
    };
    const [mine, ...theirs] = await Promise.all([ask("local", true), ...remote.map((m) => ask(m.slug, true).catch(skip(m.name)))]);
    found = [{ slug: "local", list: mine }, ...remote.map((m, i) => ({ slug: m.slug, list: theirs[i] }))].filter((f) => f.list.length);
  } catch (e) {
    return toast(String((e as Error).message), "error");
  }
  const list = found.flatMap((f) => f.list.map((g) => ({ ...g, label: f.slug === "local" ? g.branch : tr("%{branch} on %{machine}", { branch: g.branch, machine: nameOf(f.slug) }) })));
  if (!list.length) return toast(tr("Nothing to clean up: no worktree is merged and idle, or unused for %{days} days.", { days }));
  const why = (g: Gone) => (g.reason === "merged" ? tr("pull request merged") : tr("unused for %{days} days", { days: g.days ?? 0 }));
  const r = await AlertDialog.show({
    title: list.length === 1 ? tr("Remove “%{name}”?", { name: list[0].label }) : tr("Remove %{n} worktrees?", { n: list.length }),
    description: `${list.map((g) => tr("%{name}: %{error}", { name: g.label, error: why(g) })).join("\n")}\n\n${tr("Their agents are archived; each is checked again just before it goes.")}`,
    actions: [
      { id: "cancel", label: tr("Cancel"), role: "cancel" },
      { id: "remove", label: list.length === 1 ? tr("Remove Worktree") : tr("Remove %{n} Worktrees", { n: list.length }), role: "destructive" },
    ],
  });
  if (r.action !== "remove") return;
  const runs = await Promise.allSettled(found.map((f) => ask(f.slug, false)));
  let removed = 0;
  runs.forEach((x, i) => {
    if (x.status === "fulfilled") removed += x.value.length;
    else toast(found[i].slug === "local" ? String((x.reason as Error).message) : tr("%{name}: %{error}", { name: nameOf(found[i].slug), error: (x.reason as Error).message }), "error");
  });
  if (!removed && runs.every((x) => x.status === "fulfilled")) toast(tr("Nothing was removed: they changed since."));
  refreshWorktrees();
}

/** The last agent in a worktree: archiving it asks what becomes of the worktree. */
const lastInTree = (a: Agent | undefined) =>
  a?.worktree && !a.role && workersIn(a.worktree.id).length === 1 ? worktreeList().find((w) => w.id === a.worktree!.id) : undefined;

/** What goes with a coordinator whose swarm is still on: its workers. */
function teamText(a: Agent | undefined): string {
  const n = a && swarmOf(a)?.status !== "done" ? swarmWorkers(a).length : 0;
  return n ? `Its swarm stops, and ${n === 1 ? "its worker is" : `its ${n} workers are`} archived with it. ` : "";
}

/** Whether archiving asks first: mid-turn, a shell or bot whose process would stop, or the last agent
 * in a worktree. A resting agent goes at once: ⌘Z (or the toast's Undo) brings it back. */
export function archiveAsks(a: Agent): boolean {
  const busy = a.state === "working" || a.state === "starting" || a.state === "blocked";
  const process = a.state !== "ended" && (a.provider === "shell" || !!a.role);
  return busy || process || !!lastInTree(a) || !!teamText(a);
}

/** Shepherd's General thread, which is never archived. */
export const isInbox = (a: Agent) => a.role === "bot" && threadKind(a) === "general";

export async function confirmArchive(id: string, title: string, live: boolean) {
  const a = agents().find((x) => x.id === id);
  // Shepherd's Inbox stays: the other threads and routines report to it.
  if (a && isInbox(a)) return;
  // A Shepherd thread goes as the Threads pane archives it: the Inbox shows, not the next agent.
  const archive = () => (a?.role === "bot" ? archiveThread(id) : archiveAgent(id));
  if (a && !archiveAsks(a)) return void archive();
  // The last agent in a worktree: say what the worktree holds, and offer to remove it too.
  const tree = lastInTree(a);
  if (tree) {
    await freshEnough();
    const w = worktreeById(tree.id) ?? tree;
    const r = await AlertDialog.show({
      title: `Archive “${title}”?`,
      description: `${teamText(a)}${live ? "The CLI is still running; archiving stops it. " : ""}It works in the worktree “${w.branch}”. Keep it to come back to it: it stays under Worktrees in the sidebar, and restoring this agent from Archived Sessions reopens it there. Or remove it. ${stakeText(w)}`.trim(),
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
    description: teamText(a) ? `${teamText(a)}Restoring it from the archive brings them back.` : a?.provider === "shell" && live
      ? "The shell is still running. Archiving stops it and whatever it runs."
      : a && (a.state === "working" || a.state === "starting")
        ? `${a.providerLabel} is in the middle of a turn. Archiving stops it; you can resume the conversation later from the archive.`
        : live ? "The CLI is still running. Archiving stops it; you can resume the conversation later from the archive." : "You can resume the conversation later from the archive.",
    actions: [
      { id: "cancel", label: "Cancel", role: "cancel" },
      { id: "archive", label: "Archive", role: "destructive" },
    ],
  });
  if (r.action === "archive") archive();
}

/** "Open In" for a folder: the installed editors, then the terminals. The first editor gets
 * ⇧⌘O in the application menu. */
export function openInMenu(path: string | undefined, withShortcut = false, open: (app: string) => void = (app) => path && openIn(path, app)) {
  const { editors, terminals } = installedApps();
  const item = (app: string, i: number) => ({
    label: app,
    shortcut: withShortcut && i === 0 ? shortcutOf("openEditor") : undefined,
    disabled: !path,
    onSelect: () => path && open(app),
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

/** "Go to Message": your messages' first lines, newest last (at most 25, the latest). */
/** A message as a menu item: its first line, with "…" only when that line is cut. */
function firstLineLabel({ text, images, imagePaths }: Extract<ChatItem, { kind: "user" }>) {
  // A reply's own words, not the message it quotes.
  const said = splitQuote(text, !!images || !!imagePaths?.length);
  const line = said.text.split("\n")[0] || said.quote || "(attachment)";
  return line.length > 60 ? `${line.slice(0, 60)}…` : line;
}

function goToMenu(a: Agent) {
  const users = chatOf(a.id).filter((it): it is Extract<ChatItem, { kind: "user" }> => it.kind === "user" && !isBoardItem(it)).slice(-25);
  return {
    label: "Go to Message",
    disabled: users.length === 0,
    submenu: users.map((u) => ({
      label: firstLineLabel(u),
      onSelect: () => goToItem(a.id, u.id),
    })),
  };
}

/** Claude Code: go back to before one of your messages (newest first, as its own /rewind lists them). */
function goBackMenu(a: Agent) {
  const users = chatOf(a.id).filter((it): it is Extract<ChatItem, { kind: "user" }> => it.kind === "user" && !isBoardItem(it)).slice(-25).reverse();
  return {
    label: "Go Back to",
    disabled: users.length === 0 || (a.state !== "idle" && a.state !== "done") || !!rewindingTo(a.id),
    submenu: users.map((u) => ({
      label: firstLineLabel(u),
      onSelect: () => void rewindTo(a.id, u.id),
    })),
  };
}

/** The SF Symbol for the git step a menu offers (Commit…, Push, Create Pull Request…). */
const gitSymbol = (label: string) => (/^Commit/.test(label) ? "checkmark.circle" : /^Push|^Publish/.test(label) ? "arrow.up.circle" : "arrow.triangle.pull");

/** The actions on one agent: the row's context menu and the toolbar's ⋯ menu, short and with an
 * icon each; the menu bar's Agent menu (`bar`) also has the conversation's actions and the
 * shortcuts. What is about one message (copy it, go back to it, edit it, fork from the reply) is
 * on the message itself, as Alma has it; Show Changes and Files are toolbar buttons. */
export function agentMenu(a: Agent, bar = false) {
  const live = a.state !== "ended";
  const w = worktreeById(a.worktree?.id);
  const sep = { type: "separator" as const };
  const busy = a.state === "working" || a.state === "starting";
  const step = gitStep(a);
  // Finder first, then the editors and terminals: one submenu for "where to look at its folder".
  const openInItems = () => {
    const apps = capsOf(a.id).openIn ? openInMenu(a.cwd, bar, (app) => openIn(a.cwd, app, a.id)) : null;
    const finder = capsOf(a.id).reveal ? { label: "Finder", shortcut: bar ? shortcutOf("reveal") : undefined, onSelect: () => revealInFinder(a.cwd, a.id) } : null;
    if (!apps && !finder) return [];
    const items = [finder, ...(apps?.submenu ?? [])].filter(Boolean) as any[];
    const sub = finder && apps?.submenu.length ? [items[0], sep, ...items.slice(1)] : items;
    return [{ label: "Open In", symbol: "folder", submenu: sub }];
  };
  const groups: any[][] = [
    [
      { label: "Rename…", symbol: "pencil", onSelect: () => rename(a.id, a.title) },
      ...(a.role === "bot"
        ? [{ label: "Show Terminal", symbol: "terminal", shortcut: shortcutOf("terminal"), onSelect: () => setViewMode(a.id, "terminal") }]
        : [
            { label: a.pinned ? "Unpin" : "Pin", symbol: a.pinned ? "pin.slash" : "pin", shortcut: bar ? shortcutOf("pin") : undefined, onSelect: () => pinAgent(a.id, !a.pinned) },
          ]),
      ...(!a.role && a.provider !== "shell"
        ? [isManaged(a.id)
            ? { label: "Take Over from Shepherd", symbol: "hand.raised", onSelect: () => takeBack(a.id, true) }
            : { label: "Hand Over to Shepherd", symbol: "person.crop.circle.badge.checkmark", onSelect: () => void handOver(a.id) }]
        : []),
      a.unread
        ? { label: "Mark as Read", symbol: "envelope.open", onSelect: () => markSeen(a.id) }
        : { label: "Mark as Unread", symbol: "envelope.badge", onSelect: () => markUnread(a.id) },
    ],
    [
      ...(step ? [{ ...step, symbol: gitSymbol(step.label) }] : []),
      ...(w ? [{ label: `Worktree “${w.branch}”`, symbol: "arrow.triangle.branch", submenu: worktreeMenu(w) }] : []),
    ],
    leadsSwarm(a) && swarmOf(a) ? swarmMenu(swarmOf(a)!) : [],
    // The menu bar keeps the conversation's actions, for the keyboard and for finding them.
    bar
      ? [
          ...(a.provider === "shell" ? [] : [goToMenu(a)]),
          ...(a.provider === "claude" && live ? [goBackMenu(a)] : []),
          ...(a.provider !== "shell" && !a.role ? [{ label: "Fork Conversation", disabled: !a.sessionId, onSelect: () => forkAgent(a.id) }] : []),
          ...(a.provider === "shell" ? [] : [{ label: "Copy Conversation as Markdown", onSelect: () => void copyConversation(a.id) }]),
        ]
      : [],
    [...openInItems(), ...(a.scratch ? [{ label: "Turn Into Project", symbol: "folder.badge.plus", onSelect: () => void promoteScratch(a) }] : [])],
    [
      ...(bar ? [{ label: "Interrupt", shortcut: shortcutOf("interrupt"), disabled: a.state !== "working", onSelect: () => interrupt(a.id) }] : []),
      ...(bar
        ? [{ label: a.provider === "pi" ? "Next Thinking Level" : "Next Mode", shortcut: shortcutOf("cycleMode"), disabled: !cyclesMode(a) || !!a.prompt, onSelect: () => void cycleMode(a.id) }]
        : []),
      live
        ? { label: `Stop ${a.providerLabel}`, symbol: "stop.circle", onSelect: () => stopAgent(a.id) }
        : { label: "Resume", symbol: "play.circle", onSelect: () => resumeAgent(a.id) },
    ],
    isInbox(a) ? [] : [
      {
        label: archiveAsks(a) ? "Archive…" : "Archive",
        symbol: "archivebox",
        destructive: true,
        ...(bar ? { shortcut: shortcutOf("archive"), when: "notEditing" as const } : {}),
        onSelect: () => confirmArchive(a.id, a.title, live),
      },
    ],
  ];
  const items = groups.filter((g) => g.length).flatMap((g, k) => (k ? [sep, ...g] : g));
  // Its machine away: each of these is asked of that machine (agents.*, git.*, chat.markdown), so
  // none can work. Said once at the top; only going to a message, which is this Mac's, stays.
  if (!agentOffline(a)) return items;
  return [
    { label: offlineText(a), symbol: "wifi.slash", disabled: true },
    sep,
    ...items.map((it) => (it.type === "separator" || it.label === "Go to Message" ? it : { ...it, disabled: true })),
  ];
}
