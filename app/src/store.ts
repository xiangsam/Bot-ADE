// The app's state. Signals stay private; screens read and change them through these functions.
import type { Kept } from "./lib/kept";
import { askNote } from "./lib/asks";
import { loadTranslate, originalOf, sendsTranslated, setSendsTranslated, type TranslateSettings } from "./translate";
import { batch, Clipboard, computed, effect, LayoutAnimation, openUrl, signal, untracked } from "nsh";
import { Application, windowState } from "nsh/desktop";
import { readFile } from "fs/promises";
import { dur, reduced } from "./ui/motion";
import { AlertDialog } from "nsh/base";
import { hasFeed, relativeTime, stripFeed } from "./lib/format";
import { splitQuote } from "./lib/quotes";
import { splitAttached } from "./lib/attached";
import { sentBody } from "./lib/sent";
import { tr } from "./lib/i18n";
import { asksUser, statusOf, standingOf } from "./lib/status";
import { folderOf, linkedFile, markCut } from "./lib/filelinks";
import { core, type Agent, type AlmaPairing, type AlmaSettings, type ChatItem, type HarnessId, type Machine, type MachineCaps, type MacPairing, type MacsSettings, type PairPreview, type PhonePairing, type PhoneSettings, type ProviderId, type QueuedMessage, type SubHeader, type Swarm, type Worktree } from "./lib/core";
import { keyOf, groupWork, projectOf, workGroup, workLine } from "./lib/work";
import { boardFocus, forgetBoards, isBoardItem, leadsSwarm, refreshSwarms, setOpenSwarms, setSwarms, setSwarmTab, swarmAsks, swarmById, swarmOf, swarms, swarmUnfolded, workerIn } from "./lib/swarms";

export type ViewMode = "chat" | "terminal";

const agentsMap = signal<Record<string, Agent>>({});
// One signal per agent a view reads (`agentById`), set when the map changes: a view of one agent
// runs again when that agent changes, not when any agent does. A working agent changes every
// 60 ms, and before this every view of every agent followed it: the chat and the terminal were
// made again (the terminal reattached and repainted) many times a second.
const agentSigs = new Map<string, ReturnType<typeof signal<Agent | undefined>>>();
const syncAgents = () => {
  const m = untracked(agentsMap);
  batch(() => {
    for (const [id, s] of agentSigs) s.set(m[id]);
  });
};
const agentsById = Object.assign(() => agentsMap(), {
  set(v: Record<string, Agent>) {
    agentsMap.set(v);
    syncAgents();
  },
  update(f: (m: Record<string, Agent>) => Record<string, Agent>) {
    agentsMap.update(f);
    syncAgents();
  },
});
/** The same agent object while nothing in it changed (the core sends every agent it touched). */
const sameAgent = (prev: Agent | undefined, next: Agent): Agent => (prev && JSON.stringify(prev) === JSON.stringify(next) ? prev : next);
const selectedId = signal<string | null>(null);
// One signal per chat a view reads (`chatOf`), as with agents: a chunk streamed into one chat wakes
// what reads that chat, not every chat's readers. `chats()` is the whole map, read without following.
let chatMap: Record<string, ChatItem[]> = {};
const chatSigs = new Map<string, ReturnType<typeof signal<ChatItem[] | undefined>>>();
const chats = Object.assign(() => chatMap, {
  update(f: (m: Record<string, ChatItem[]>) => Record<string, ChatItem[]>) {
    batch(() => {
      const was = chatMap;
      chatMap = f(was);
      if (chatMap !== was) for (const [id, s] of chatSigs) if (chatMap[id] !== was[id]) s.set(chatMap[id]);
    });
  },
});
const viewModes = signal<Record<string, ViewMode>>({});
/** This Mac's herdr-core is missing or older than the core needs: the footer offers to install it. */
export type HcProblem = { kind: "hc_missing" | "hc_too_old"; error: string };
const coreState = signal<{ running: boolean; connected: boolean; error?: string; hc?: string; logs?: string; version?: string; hcProblem?: HcProblem }>({ running: false, connected: false });
const newWorkspaceOpen = signal(false);
const paletteOpen = signal(false);
const archiveOpen = signal(false);
export interface ArchivedAgent {
  id: string;
  provider: ProviderId;
  cwd: string;
  title?: string;
  sessionId?: string;
  archivedMs: number;
  /** Archived on another machine (the core adds it to their entries). */
  machine?: string;
}
const archivedList = signal<ArchivedAgent[]>([]);
/** The worktrees ADE made, with their status (changes, commits, merged). */
const worktreesSig = signal<Worktree[]>([]);
export const worktreeList = () => worktreesSig();
const filter = signal("");
export interface ToastAction {
  label: string;
  run: () => void;
}
/** A toast's kind: done (a check), a hint of where to go on (no check: nothing is done yet), or an error. */
export type ToastTone = "info" | "hint" | "error";
const toasts = signal<Array<{ id: number; title: string; tone: ToastTone; leaving?: boolean; action?: ToastAction }>>([]);
const recentProjects = signal<Array<{ path: string; name: string; real?: string }>>([]);
const drafts = signal<Record<string, string>>({});
const sidebarShown = signal(true);
/** Shown by the user beside a side pane it had given way to: it stays until the panes are closed. */
const sidebarKept = signal(false);
export interface Attachment {
  key: number;
  name: string;
  path?: string;
  image: boolean;
  /** What the chip says, when not the file's name ("Pasted text · 412 lines"). */
  label?: string;
  /** How much of a large file has gone to a remote agent's machine (0–1), while it uploads. */
  progress?: number;
}
const attachments = signal<Record<string, Attachment[]>>({});
let attachKey = 1;
let toastId = 1;

// ---- reads ---------------------------------------------------------------

export const agents = computed(() => Object.values(agentsById()).sort((a, b) => b.activityMs - a.activityMs));
export const agentById = (id: string): Agent | undefined => {
  let s = agentSigs.get(id);
  if (!s) agentSigs.set(id, (s = signal<Agent | undefined>(untracked(() => agentsMap()[id]))));
  return s();
};
export const selected = () => (selectedId() ? agentById(selectedId()!) : undefined);
export const selectedAgentId = () => selectedId();
/** Each held list's row ids to their places, for the chunks streamed into it (chat.items). */
const chatIndexes = new WeakMap<ChatItem[], Map<string, number>>();
const NO_ITEMS: ChatItem[] = [];
export const chatOf = (id: string): ChatItem[] => {
  let s = chatSigs.get(id);
  if (!s) chatSigs.set(id, (s = signal<ChatItem[] | undefined>(chatMap[id])));
  return s() ?? NO_ITEMS;
};

// ---- a turn's end, held a moment in what shows ----------------------------------------------------
// Shepherd (and any agent handed one message after another) ends a turn and starts the next within
// a second. Shown as it comes, every sign of work (the composer's strip, the chat's live line, the
// reply's actions, spinners, the face's moves) goes and comes back at once: the window blinks.
// Views read `shownState`; what ADE does (send or queue, interrupt) keeps the core's state.
const BUSY_HOLD_MS = 1500;
const busyHeld = signal<Record<string, true>>({});
const busyTimers = new Map<string, ReturnType<typeof setTimeout>>();
const isBusy = (s: string | undefined) => s === "working" || s === "starting";
function dropBusyHold(id: string) {
  clearTimeout(busyTimers.get(id));
  busyTimers.delete(id);
  if (untracked(busyHeld)[id]) busyHeld.update(({ [id]: _, ...rest }) => rest);
}
function noteBusy(id: string, was: string | undefined, now: string) {
  if (isBusy(now) || !(now === "idle" || now === "done")) return dropBusyHold(id);
  // Stopped by the user: it shows stopped at once.
  if (!isBusy(was) || untracked(stoppingSig)[id]) return;
  busyHeld.update((m) => ({ ...m, [id]: true }));
  clearTimeout(busyTimers.get(id));
  busyTimers.set(id, setTimeout(() => dropBusyHold(id), BUSY_HOLD_MS));
}
/** An agent's state as the views show it: a turn that just ended still "working" for a moment. */
export function shownState(a: Agent | undefined): Agent["state"] | undefined {
  if (!a) return undefined;
  return busyHeld()[a.id] && (a.state === "idle" || a.state === "done") ? "working" : a.state;
}
const steadyCache = new WeakMap<Agent, Agent>();
/** The agent with its shown state (the same object while that is its own). */
export function steady(a: Agent | undefined): Agent | undefined {
  const st = shownState(a);
  if (!a || st === a.state) return a;
  let s = steadyCache.get(a);
  if (!s) steadyCache.set(a, (s = { ...a, state: st! }));
  return s;
}
/** How many items came before the ones held (a long chat opens on its latest). */
const chatMore = signal<Record<string, number>>({});
export const earlierCount = (id: string) => chatMore()[id] ?? 0;
/** How many items come after the ones held: a window opened around an old message (0: live). */
const chatLaterSig = signal<Record<string, number>>({});
export const laterCount = (id: string) => chatLaterSig()[id] ?? 0;
/** The chats held: the selected one and the few seen before it, most recent last. */
let chatsHeld: string[] = [];
const CHATS_HELD = 6;
/** Held chats of remote agents the core still has open: their chat.items and chat.reset keep them
 * current, so going back to one shows it without fetching its window again over the link. They are
 * closed when they fall out of the held few. (A chat on this Mac is closed when it isn't selected,
 * as the core reads open chats' screens: opening it again is a local call.) */
const keptOpen = new Set<string>();
/** Chats a pane beside the open one shows (see followChats): held, not dropped. */
const followed = new Set<string>();
function holdChat(id: string) {
  chatsHeld = [...chatsHeld.filter((x) => x !== id), id];
  const gone = chatsHeld.slice(0, Math.max(0, chatsHeld.length - CHATS_HELD)).filter((g) => !followed.has(g));
  if (!gone.length) return;
  chatsHeld = chatsHeld.filter((x) => !gone.includes(x));
  for (const g of gone) {
    if (keptOpen.delete(g) && g !== untracked(selectedId)) core.call("chat.close", { id: g }).catch(() => {});
  }
  dropChats(gone);
}
/** Whether a chat is let go of when another is selected: not a remote one still held. */
function closesOnLeave(id: string): boolean {
  if (followed.has(id)) return false;
  return !(keptOpen.has(id) && chatsHeld.includes(id) && isRemote(untracked(agentsById)[id]));
}
/** Done with a chat that was only read beside another, or looked at once: closed, unless it is the
 * selected one, a pane follows it, or it is held open. (Closed while still in `keptOpen`, it would
 * be taken for current when next selected, and nothing new would ever come to it.) */
export function letGo(id: string) {
  if (id === untracked(selectedId) || !closesOnLeave(id)) return;
  keptOpen.delete(id);
  core.call("chat.close", { id }).catch(() => {});
}
/** Each chat's window, numbered: a page asked for under one window isn't put into the next (a
 * chat.reset, a jump to an old message or back to the latest while it was on its way). */
const chatEpochs = new Map<string, number>();
const chatEpoch = (id: string) => chatEpochs.get(id) ?? 0;
const newWindow = (id: string) => chatEpochs.set(id, chatEpoch(id) + 1);
function dropChats(ids: string[]) {
  for (const id of ids) newWindow(id);
  const drop = <T,>(m: Record<string, T>) => {
    const next = { ...m };
    for (const id of ids) delete next[id];
    return next;
  };
  batch(() => {
    chats.update(drop);
    chatMore.update(drop);
    chatLaterSig.update(drop);
    userMarks.update(drop);
  });
}
const loadingEarlier = new Set<string>();
/** The page of items before those held: false when there is none (or one is on its way). */
/** Pages on their way: a second asker waits for the same one. */
const pagesComing = new Map<string, Promise<boolean>>();
export function loadEarlier(id: string, item?: string): Promise<boolean> {
  const coming = pagesComing.get(id);
  if (coming) return coming;
  const p = loadPage(id, item).finally(() => pagesComing.delete(id));
  pagesComing.set(id, p);
  return p;
}
async function loadPage(id: string, item?: string): Promise<boolean> {
  if (!earlierCount(id) || loadingEarlier.has(id) || chatFull(id)) return false;
  loadingEarlier.add(id);
  try {
    const epoch = chatEpoch(id);
    const before = chatOf(id)[0]?.id;
    const r = feedless(await core.call<{ items: ChatItem[]; more: number }>("chat.page", { id, item, before }));
    if (chatEpoch(id) !== epoch) return false;
    const was = earlierCount(id);
    batch(() => {
      chats.update((c) => {
        const held = c[id] ?? [];
        const have = new Set(held.map((it) => it.id));
        return { ...c, [id]: [...r.items.filter((it) => !have.has(it.id)), ...held] };
      });
      chatMore.update((m) => ({ ...m, [id]: r.more }));
    });
    // No nearer the start: nothing more to ask for (whatever paged back stops here).
    return r.items.length > 0 && r.more < was;
  } catch {
    return false;
  } finally {
    loadingEarlier.delete(id);
  }
}
/** The most items a chat holds in the app: past it, no more earlier pages (its heap is small). */
export const CHAT_HELD_MAX = 20_000;
export const chatFull = (id: string) => chatOf(id).length >= CHAT_HELD_MAX;
/** Back to `item` (a search hit, a message in Go to Message), in one page; or say why not. */
async function loadUntil(id: string, item: string) {
  if (chatOf(id).some((it) => it.id === item)) return;
  // A window around an old message: the item may be after it, where paging back never gets.
  if (laterCount(id) > 0) return void (await openAround(id, item));
  if (!earlierCount(id)) return;
  if (chatFull(id)) return void (await openAround(id, item));
  try {
    const epoch = chatEpoch(id);
    const before = chatOf(id)[0]?.id;
    // No more than the chat may still take: a message further back is refused, not loaded.
    const room = CHAT_HELD_MAX - chatOf(id).length;
    const r = feedless(await core.call<{ items: ChatItem[]; more: number }>("chat.page", { id, item, before, room }));
    if (chatEpoch(id) !== epoch) return;
    batch(() => {
      chats.update((c) => {
        const held = c[id] ?? [];
        const have = new Set(held.map((it) => it.id));
        return { ...c, [id]: [...r.items.filter((it) => !have.has(it.id)), ...held] };
      });
      chatMore.update((m) => ({ ...m, [id]: r.more }));
    });
  } catch (e) {
    if ((e as { kind?: string }).kind === "too_far") await openAround(id, item);
    else toast(String((e as Error).message));
  }
}
/** Far back: the chat shows a window around the message instead, and pages forward from there. */
async function openAround(id: string, item: string) {
  newWindow(id);
  const epoch = chatEpoch(id);
  try {
    const r = feedless(await core.call<{ items: ChatItem[]; more: number; later: number }>("chat.around", { id, item }));
    if (chatEpoch(id) !== epoch) return;
    newWindow(id);
    batch(() => {
      chats.update((c) => ({ ...c, [id]: r.items }));
      chatMore.update((m) => ({ ...m, [id]: r.more }));
      chatLaterSig.update((m) => ({ ...m, [id]: r.later }));
    });
  } catch (e) {
    toast(String((e as Error).message));
  }
}
const loadingLater = new Set<string>();
/** The page after the newest item held, in a window opened around an old message. */
export async function loadLater(id: string): Promise<boolean> {
  const held = chatOf(id);
  if (!laterCount(id) || loadingLater.has(id) || !held.length) return false;
  loadingLater.add(id);
  try {
    const epoch = chatEpoch(id);
    const r = feedless(await core.call<{ items: ChatItem[]; later: number }>("chat.later", { id, after: held[held.length - 1].id }));
    if (chatEpoch(id) !== epoch) return false;
    // Holding too much: the oldest go (they page back in), as the newest come.
    const max = CHAT_HELD_MAX;
    batch(() => {
      chats.update((c) => {
        const have = new Set((c[id] ?? []).map((it) => it.id));
        let list = [...(c[id] ?? []), ...r.items.filter((it) => !have.has(it.id))];
        const cut = Math.max(0, list.length - max);
        if (cut) {
          list = list.slice(cut);
          chatMore.update((m) => ({ ...m, [id]: (m[id] ?? 0) + cut }));
        }
        return { ...c, [id]: list };
      });
      chatLaterSig.update((m) => ({ ...m, [id]: r.later }));
    });
    return r.items.length > 0;
  } catch {
    return false;
  } finally {
    loadingLater.delete(id);
  }
}
// ---- the message ruler: every message of the user's, held or not --------------
/** One of the user's messages in a chat: its first line and its number, for the ruler. */
export type UserMark = { id: string; text: string; n: number; images?: number };
const userMarks = signal<Record<string, UserMark[]>>({});
export const userMarksOf = (id: string) => userMarks()[id] ?? [];
const marksTimers = new Map<string, ReturnType<typeof setTimeout>>();
/** The list again from the core, a moment after the chat changed (a burst asks once). */
function refreshMarks(id: string, ms = 300) {
  if (id.includes("/sub/")) return;
  clearTimeout(marksTimers.get(id));
  marksTimers.set(
    id,
    setTimeout(async () => {
      marksTimers.delete(id);
      const r = await core.call<{ users: UserMark[] }>("chat.users", { id }).catch(() => null);
      if (!r) return;
      const same = JSON.stringify(untracked(userMarks)[id] ?? []) === JSON.stringify(r.users);
      if (!same) userMarks.update((m) => ({ ...m, [id]: r.users }));
    }, ms),
  );
}
/** A chat holding far more than it opened with (read back, then down to the end): its latest
 * page again, so a long conversation doesn't keep every row it was scrolled through. */
export function trimToLatest(id: string) {
  if (laterCount(id) || !overgrown(id)) return;
  void openChat(id);
}
/** Held well past what it opened with (rows, folded steps too: a window with a long run of them
 * opens with many, and mustn't be fetched again for that). */
export const overgrown = (id: string) => chatOf(id).length > (openedWith.get(id) ?? 0) + TRIM_PAST;
const openedWith = new Map<string, number>();
const TRIM_PAST = 320;

/** Back to the end of the chat (Jump to Latest, or a send) from a window around an old message. */
export async function reopenLatest(id: string) {
  if (laterCount(id)) await openChat(id);
}

/** Tests only (test/ComposerHarness.tsx): the chat the core would send. */
export const setChatFixture = (id: string, items: ChatItem[]) => chats.update((c) => ({ ...c, [id]: items }));
/** Tests: an agent as the core would send it (`agents`), without a core. */
export const setAgentFixture = (a: Agent) => {
  coreAgents[a.id] = a;
  agentsById.update((m) => ({ ...m, [a.id]: sameAgent(m[a.id], a) }));
};
export const viewModeOf = (id: string): ViewMode => viewModes()[id] ?? (agentById(id)?.provider === "shell" ? "terminal" : "chat");
export const coreStatus = () => coreState();
export const isNewWorkspaceOpen = () => newWorkspaceOpen();
export const isPaletteOpen = () => paletteOpen();
export const isArchiveOpen = () => archiveOpen();
export const archived = () => archivedList();
export const sidebarFilter = () => filter();
export const toastList = () => toasts();
export const projects = () => recentProjects();
export const attachmentsOf = (id: string) => attachments()[id] ?? [];
/** What a pasted picture is called when its name says nothing. */
const UNNAMED = /^(?:pasted[ -]?)?image(?:[ -]?\d+)?\.\w+$/i;
/** What each file's chip says. Pictures are numbered as the agent gets them, so "image 2" in the message is the same one
 * for both; the only one keeps its name alone, if it has one. */
export function attachmentNames(list: readonly Attachment[]): Map<number, string> {
  const pictures = list.filter((a) => a.image);
  return new Map(
    list.map((a) => {
      const name = a.label ?? (a.image && UNNAMED.test(a.name) ? "" : a.name);
      if (!a.image || (name && pictures.length < 2)) return [a.key, name];
      return [a.key, [tr("Image %{n}", { n: pictures.indexOf(a) + 1 }), name].filter(Boolean).join(" · ")];
    }),
  );
}
/** A window too small for the sidebar, the chat and the side pane on screen: the sidebar gives way. */
const sidebarGivesWay = () => !sidebarKept() && paneOnScreen() && (windowState()?.contentBounds.size.width ?? 1280) - sidebarWidth() < CHAT_MIN + PANE_MIN;
export const isSidebarShown = () => sidebarShown() && !sidebarGivesWay();
/** The sidebar list is active (a row was clicked or arrowed to): it keeps the keys, so the composer doesn't take focus. */
const listActive = signal(false);
export const isListActive = () => listActive();
export const setListActive = (on: boolean) => listActive.set(on);
/** Asks the open composer to take the keyboard focus. */
const composerFocus = signal(0);
export const composerFocusRequests = () => composerFocus();
export const focusComposer = () => {
  listActive.set(false);
  composerFocus.set(composerFocus() + 1);
};
/** Shows or hides the sidebar; the layout change slides (the sidebar, the toolbar inset and the content together). */
export const toggleSidebar = () => {
  if (!reduced()) LayoutAnimation.configureNext(LayoutAnimation.create(dur.base, "easeInEaseOut", "opacity"));
  const on = !untracked(isSidebarShown);
  batch(() => {
    if (on) sidebarKept.set(untracked(paneOnScreen));
    sidebarShown.set(on);
  });
};
/** What the chat in view shows now: its items' ids (`<thread>:<item>` in the main chat). Undefined
 * until its list has said. */
const inSightSig = signal<{ chat: string; ids: ReadonlySet<string> } | undefined>(undefined);
export const inSight = (chat: string) => (inSightSig()?.chat === chat ? inSightSig()!.ids : undefined);
let sightTimer: ReturnType<typeof setTimeout> | undefined;
/** (A little later, so nothing comes and goes while the chat scrolls.) */
export function setInSight(chat: string, ids: readonly string[]) {
  clearTimeout(sightTimer);
  sightTimer = setTimeout(() => {
    const was = untracked(() => inSight(chat));
    if (!was || was.size !== ids.length || ids.some((x) => !was.has(x))) inSightSig.set({ chat, ids: new Set(ids) });
  }, 150);
}
export const draftOf = (id: string) => drafts()[id] ?? "";

export type SectionKey = "needs" | "working" | "review" | "recent" | "ended";

export function sectionOf(a: Agent): SectionKey {
  const s = statusOf(a);
  if (s.busy) return "working";
  return s.standing === "needs" || s.standing === "error" ? "needs" : s.standing === "ended" || s.standing === "snoozed" ? "ended" : s.standing === "new" ? "review" : "recent";
}
/** Its rows are drawn under this one: the workers of the swarm it coordinates. */
export const swarmWorkers = (a: Agent): Agent[] => {
  const s = leadsSwarm(a) ? swarmOf(a) : undefined;
  if (!s) return NO_AGENTS;
  return s.members.flatMap((m) => {
    const w = m.agent && !m.removed && m.agent !== a.id ? agentById(m.agent) : undefined;
    return w?.swarm?.id === s.id ? [w] : [];
  });
};
const NO_AGENTS: Agent[] = [];
/** What a coordinator's row stands for: its whole swarm, by its most pressing member. */
export function rowSection(a: Agent): SectionKey {
  const own = sectionOf(a);
  if (own === "needs" || !leadsSwarm(a)) return own;
  const s = swarmOf(a);
  if (!s || s.status === "done") return own;
  const team = swarmWorkers(a).map(sectionOf);
  if (swarmAsks(s) || team.includes("needs")) return "needs";
  return own === "working" || team.includes("working") ? "working" : own;
}

const matches = (a: Agent, q: string) => !q || `${a.title} ${a.project} ${a.providerLabel} ${a.worktree?.branch ?? ""}`.toLowerCase().includes(q);

export const sections = computed(() => {
  const q = filter().trim().toLowerCase();
  const list = agents().filter((a) => matches(a, q));
  const out: Record<SectionKey, Agent[]> = { needs: [], working: [], review: [], recent: [], ended: [] };
  for (const a of list) out[sectionOf(a)].push(a);
  return out;
});

/** It waits on the user: its own prompt or error, or its swarm's question. */
export const needsUser = (a: Agent) => sectionOf(a) === "needs" || (leadsSwarm(a) && swarmAsks(swarmOf(a)));
export const attentionCount = computed(() => agents().filter(needsUser).length);

// ---- writes --------------------------------------------------------------

const archSig = signal<string | null>(null);
/** What is asked of the chat shows in the chat: the map over it goes. */
const uncover = () => untracked(archSig) && select(untracked(selectedId));
/** `under`: the map open over the chat stays (what lay under it has gone; the next takes its place). */
/** The agent just left: a row that shows only while its agent is open stays this much longer, so the
 * rows under it don't move between the two presses of a double-click. */
const justLeft = signal<string | null>(null);
const LEFT_STAYS_MS = 600;

// ---- where the user has been ----------------------------------------------------------------------
/** The agents opened, in order, and where in them the user is: Back and Forward go along it. */
const trailSig = signal<{ ids: string[]; at: number }>({ ids: [], at: -1 });
const TRAIL_MAX = 50;
/** Set while Back or Forward opens one: the trail stays as it is. */
let onTrail = false;
function noteVisit(id: string | null) {
  if (!id || onTrail) return;
  const { ids, at } = untracked(trailSig);
  if (ids[at] === id) return;
  const next = [...ids.slice(0, at + 1), id].slice(-TRAIL_MAX);
  trailSig.set({ ids: next, at: next.length - 1 });
  seenOrder = [id, ...seenOrder.filter((x) => x !== id)].slice(0, TRAIL_MAX);
}
/** The same agents, the latest opened first, each once. */
let seenOrder: string[] = [];
/** The agents opened before the one shown, latest first, that are still there. */
export const lastVisited = (max: number): Agent[] => {
  trailSig();
  return seenOrder.filter((id) => id !== selectedId()).flatMap((id) => agentsById()[id] ?? []).slice(0, max);
};
function trailTo(by: 1 | -1): number {
  const { ids, at } = trailSig();
  const here = selectedId();
  // (From the start screen, back to the one left for it.)
  for (let i = here || by > 0 ? at + by : at; i >= 0 && i < ids.length; i += by) if (ids[i] !== here && agentsById()[ids[i]!]) return i;
  return -1;
}
/** The open chat has a map or Settings over it: Back first goes to the chat. */
const covered = () => !!selectedId() && (settingsOpen().open || !!archSig());
export const canVisit = (by: 1 | -1) => (by < 0 && covered()) || trailTo(by) >= 0;
/** Back (-1) or Forward (1) along the agents opened, past those archived since. */
export function visit(by: 1 | -1) {
  if (by < 0 && untracked(covered)) {
    closeSettings();
    return uncover();
  }
  const i = untracked(() => trailTo(by));
  if (i < 0) return;
  const { ids } = untracked(trailSig);
  closeSettings();
  onTrail = true;
  try {
    select(ids[i]!);
  } finally {
    onTrail = false;
  }
  trailSig.set({ ids, at: i });
  seenOrder = [ids[i]!, ...seenOrder.filter((x) => x !== ids[i])];
}
let leftTimer: ReturnType<typeof setTimeout> | undefined;
export function select(id: string | null, under = false) {
  const prev = selectedId();
  const covered = !!archSig();
  under &&= covered;
  if (!under) archSig.set(null);
  if (prev === id) {
    // Come back to from the map that lay over it: seen now.
    if (covered && id && id !== keptUnread && agentsById()[id]?.unread) core.call("agents.seen", { id }).catch(() => {});
    return;
  }
  keptUnread = null;
  workOver.set(null);
  if (prev && closesOnLeave(prev)) {
    keptOpen.delete(prev);
    core.call("chat.close", { id: prev }).catch(() => {});
  }
  const left = prev ? agentsById()[prev] : undefined;
  closeSubSheet();
  justLeft.set(prev);
  clearTimeout(leftTimer);
  leftTimer = setTimeout(() => {
    justLeft.set(null);
    if (untracked(staysSig)?.id !== untracked(selectedId)) staysSig.set(null);
  }, LEFT_STAYS_MS);
  selectedId.set(id);
  noteVisit(id);
  // A new session left without a message goes (the core keeps it if one arrived meanwhile).
  if (left && unlisted(left, null)) {
    agentsById.update(({ [left.id]: _, ...rest }) => rest);
    core.call<{ discarded?: boolean } | null>("agents.discard", { id: left.id }).then(
      // It was no new one after all: back on the list (unless it was removed meanwhile).
      (r) => r?.discarded === false && coreAgents[left.id] && agentsById.update((m) => (m[left.id] ? m : { ...m, [left.id]: { ...(coreAgents[left.id] ?? left), blank: undefined } })),
      () => {},
    );
  }
  if (id) {
    // An agent the workspace filter hides (from ⌘K, a notification): the sidebar shows All again.
    const a = agentsById()[id];
    const ws = selectedWorkspace();
    if (a && ws && a.role !== "bot" && repoKey(a) !== ws) setWorkspace(null);
    // Work done outside ADE (a commit from the user's terminal) shows once its agent is looked at.
    if (a?.worktree) refreshWorktreesSoon(a.machine);
    // A remote chat still open and held is current already: no window fetched again.
    if (keptOpen.has(id) && untracked(chats)[id] && !laterCount(id) && !chatOpenFailed.has(id) && !chatOpening.has(id)) holdChat(id);
    else openChat(id);
    if (!under) core.call("agents.seen", { id }).catch(() => {});
  }
}

/** A page of chat rows without the feed block the core puts before the user's messages in
 * Shepherd's Inbox: the bubble, Find, copy and ↑ recall all see what the user typed. */
function feedless<T extends { items: ChatItem[] }>(r: T): T {
  if (!r.items.some((it) => it.kind === "user" && hasFeed(it.text))) return r;
  return { ...r, items: r.items.map((it) => (it.kind === "user" ? { ...it, text: stripFeed(it.text) } : it)) };
}

/** Chats on their way from the core, for whatever waits on one (a jump to a message). */
const chatOpening = new Map<string, Promise<void>>();
/** Chats whose last open failed (their machine offline): opened again when it comes back. */
const chatOpenFailed = new Set<string>();
function openChat(id: string): Promise<void> {
  holdChat(id);
  const p = (async () => {
    try {
      const r = feedless(await core.call<{ items: ChatItem[]; more?: number; agent: Agent }>("chat.open", { id }));
      newWindow(id);
      openedWith.set(id, r.items.length);
      batch(() => {
        chats.update((c) => ({ ...c, [id]: r.items }));
        chatMore.update((m) => ({ ...m, [id]: r.more ?? 0 }));
        chatLaterSig.update((m) => ({ ...m, [id]: 0 }));
        coreAgents[id] = r.agent;
        queueMicrotask(() => prunePending(id));
        agentsById.update((m) => ({ ...m, [id]: withPicks(r.agent) }));
      });
      chatOpenFailed.delete(id);
      // (Left meanwhile: its chat.close went after this open, and the chat is closed.)
      if (isRemote(untracked(agentsById)[id]) && untracked(selectedId) === id) keptOpen.add(id);
      refreshMarks(id, 0);
    } catch (e) {
      chatOpenFailed.add(id);
      // Its machine away: the chat says so in place (ChatView), not a toast at each click.
      if ((e as { kind?: string })?.kind !== "machine_offline") toast(errorText(e, id), "error");
    } finally {
      chatOpening.delete(id);
    }
  })();
  chatOpening.set(id, p);
  if (!(untracked(chats)[id]?.length)) {
    chatLoadingSig.update((m) => ({ ...m, [id]: true }));
    void p.finally(() => chatLoadingSig.update(({ [id]: _, ...rest }) => rest));
  }
  return p;
}
/** A chat on its way from the core with nothing of it held yet: the view shows it loading, not
 * empty. */
const chatLoadingSig = signal<Record<string, true>>({});
export const chatLoading = (id: string) => !!chatLoadingSig()[id];
/** Its messages are here (it may still have none). */
export const chatHeld = (id: string) => !chatLoading(id) && !!chatMap[id];

export function setViewMode(id: string, mode: ViewMode) {
  if (id === selectedId()) uncover();
  viewModes.update((m) => ({ ...m, [id]: mode }));
}

export function toggleViewMode() {
  const id = selectedId();
  if (!id) return;
  setViewMode(id, viewModeOf(id) === "chat" ? "terminal" : "chat");
}

export async function refreshArchived() {
  const list = await run("Couldn't read the archive", () => core.call<ArchivedAgent[]>("archive.list"));
  if (list) archivedList.set(list);
}

export function setArchiveOpen(open: boolean, tab?: SessionsTab) {
  if (open) {
    paletteOpen.set(false);
    newWorkspaceOpen.set(false);
    if (tab) sessionsTab.set(tab);
    refreshArchived();
    refreshCliSessions();
  }
  archiveOpen.set(open);
}

// ---- the CLIs' own sessions ---------------------------------------------------

export type SessionsTab = "cli" | "archived";
const sessionsTab = signal<SessionsTab>("archived");
export const sessionsTabOf = () => sessionsTab();
export const setSessionsTab = (t: SessionsTab) => sessionsTab.set(t);

/** A session a CLI has that ADE doesn't: started in a terminal, or before ADE. */
export interface CliSession {
  provider: HarnessId;
  sessionId: string;
  cwd: string;
  title: string;
  mtimeMs: number;
  messages: number;
  /** The machine it is on (absent: this Mac). */
  machine?: string;
}
const cliSessionList = signal<CliSession[] | null>(null);
export const cliSessions = () => cliSessionList();

let sessionsAsked = 0;
/** Machines still being asked, and those that didn't answer (named in the dialog, not a toast each). */
export const sessionsAsking = signal(true);
export const sessionsMissing = signal<string[]>([]);
/** This Mac's and each online machine's, newest first: each shows as it comes, what was listed
 * before staying until its machine answers. */
export async function refreshCliSessions() {
  const my = ++sessionsAsked;
  const slugs = ["local", ...untracked(machinesSig).filter((m) => m.state === "online" && !isLocalSlug(m.slug)).map((m) => m.slug)];
  sessionsAsking.set(true);
  sessionsMissing.set([]);
  const ask = async (slug: string) => {
    const machine = slug === "local" ? undefined : slug;
    try {
      const list = await core.call<CliSession[]>("sessions.list", machine ? { machine } : {});
      if (my !== sessionsAsked) return;
      const others = (untracked(cliSessionList) ?? []).filter((x) => (x.machine ?? "local") !== slug && slugs.includes(x.machine ?? "local"));
      cliSessionList.set([...others, ...(machine ? list.map((x) => ({ ...x, machine })) : list)].sort((x, y) => y.mtimeMs - x.mtimeMs));
    } catch {
      if (my === sessionsAsked) sessionsMissing.update((l) => [...l, machineName(slug)]);
    }
  };
  await Promise.all(slugs.map(ask));
  if (my === sessionsAsked) sessionsAsking.set(false);
}

/** Pick up a CLI's session in ADE: it resumes there, in its own folder. */
export async function importCliSession(s: CliSession) {
  // Written to a moment ago: it may still run in a terminal, and two CLIs on one session collide.
  if (Date.now() - s.mtimeMs < 120_000) {
    const r = await AlertDialog.show({
      title: "This session may still be open",
      description: `It changed ${relativeTime(s.mtimeMs)}, so its CLI may still be running in a terminal. Opening it here too runs the same conversation twice; quit it there first.`,
      actions: [
        { id: "cancel", label: "Cancel", role: "cancel" },
        { id: "open", label: "Open Anyway" },
      ],
    });
    if (r.action !== "open") return;
  }
  const a = await run("Couldn't open the session", () => core.call<Agent>("sessions.import", { provider: s.provider, sessionId: s.sessionId, cwd: s.cwd, ...(s.machine ? { machine: s.machine } : {}) }), undefined, s.machine);
  if (!a) return;
  cliSessionList.update((l) => l?.filter((x) => x.sessionId !== s.sessionId || x.machine !== s.machine) ?? null);
  putAgent(a);
  setArchiveOpen(false);
  select(a.id);
}

/** Resume Session…: a CLI session by its id, as a new agent on this Mac or another machine. */
const resumeOpenSig = signal(false);
export const isResumeOpen = () => resumeOpenSig();
export const setResumeOpen = (open: boolean) => resumeOpenSig.set(open);
/** Resume a CLI session by id. The CLI and folder are found from its transcript unless given. */
export async function resumeSessionById(p: { sessionId: string; provider?: ProviderId; cwd?: string; machine?: string }): Promise<Agent | undefined> {
  const q: Record<string, unknown> = { sessionId: p.sessionId.trim() };
  if (p.provider) q.provider = p.provider;
  if (p.cwd?.trim()) q.cwd = p.cwd.trim();
  if (!isLocalSlug(p.machine)) q.machine = p.machine;
  const a = await run("Couldn't resume the session", () => core.call<Agent>("sessions.resume", q), undefined, p.machine);
  if (!a) return undefined;
  putAgent(a);
  select(a.id);
  return a;
}

// ---- a project's files (for @-mentions and the palette) ---------------------

const projectFileLists = signal<Record<string, string[]>>({});
const filesAsked: Record<string, number> = {};
/** The core's hash of each list held: it answers {same:true} when the list hasn't changed. */
const filesHashes: Record<string, string> = {};
/** Agents whose list left files out. */
const cutLists = new Set<string>();
/** How long a list stands before it is asked for again: another machine's crosses the link (20k
 * paths are a few hundred KB), so it stands until a turn ends there (which may have changed it). */
const FILES_LOCAL_MS = 20_000;
const FILES_REMOTE_MS = 10 * 60_000;
/** Why an agent's files couldn't be listed last time (cleared when they are). */
const filesErrors = signal<Record<string, string>>({});
export const filesError = (id: string): string | undefined => filesErrors()[id];
function askFiles(id: string, fresh?: true): Promise<void> {
  filesAsked[id] = Date.now();
  const hash = untracked(projectFileLists)[id] ? filesHashes[id] : undefined;
  return core
    .call<string[] | { files?: string[]; same?: true; hash?: string; cut?: true }>("files.list", { id, ...(fresh ? { fresh } : {}), hash: hash ?? "" })
    .then((r) => {
      // An older core (or machine) sends the list alone.
      const files = Array.isArray(r) ? r : r?.same ? untracked(projectFileLists)[id] : r?.files;
      if (!Array.isArray(r) && typeof r?.hash === "string") filesHashes[id] = r.hash;
      if (!Array.isArray(files)) return;
      if (!Array.isArray(r) && r.cut) cutLists.add(id);
      else cutLists.delete(id);
      batch(() => {
        // Kept as it is when nothing changed, so replies aren't linked and drawn again.
        projectFileLists.update((m) => (m[id] && m[id].join("\0") === files.join("\0") ? m : { ...m, [id]: files }));
        if (untracked(filesErrors)[id] !== undefined) filesErrors.update(({ [id]: _, ...m }) => m);
      });
    })
    .catch((e) => filesErrors.update((m) => ({ ...m, [id]: errorText(e, id) })));
}
/** An agent's project files, relative to its folder (loaded on first use, refreshed every 20 s,
 * or, on another machine, after its turns end). */
export function filesOf(id: string): string[] | undefined {
  const list = projectFileLists()[id];
  const stands = isRemote(untracked(agentsById)[id]) ? FILES_REMOTE_MS : FILES_LOCAL_MS;
  if (!filesAsked[id] || Date.now() - filesAsked[id] > stands) askFiles(id);
  return list;
}
/** A turn ended on another machine: its files are asked for again when next looked at. */
function filesMayHaveChanged(id: string) {
  if (filesAsked[id]) filesAsked[id] = 0;
}

const fileSets = new Map<string, { list: string[]; set: Set<string> }>();
/** The same files as a set (kept while the list doesn't change), for checking paths in replies. */
export function fileSetOf(id: string): Set<string> {
  const list = filesOf(id) ?? [];
  const hit = fileSets.get(id);
  if (hit && hit.list === list) return hit.set;
  const set = new Set(list);
  if (cutLists.has(id)) markCut(set);
  fileSets.set(id, { list, set });
  return set;
}

/** The file open in Shepherd's own viewer (a sheet over the window): a path from an agent's folder, or
 * written in full (or from "~"), read through the core of the machine the agent is on. Any file the
 * account there can read: its permissions decide, Shepherd adds none. */
const fileSheetSig = signal<{ id: string; path: string; line?: number; read?: FileText; /** A chat's image from another machine: shown from the copy here, which has no path there to ask for. */ copy?: true } | null>(null);
export const fileSheet = () => fileSheetSig();
export const showProjectFile = (id: string, rel: string, line?: number) => void showFileOf([id], rel, line);
let fileAsk = 0;
/** The file from the first of these agents that has it: by the lists held, else each one's machine is
 * asked for it (one git ignores, one just made, one outside the project). With one to ask, the sheet
 * opens at once and says what comes of it. `its`: the first is where the file was written, so it is asked
 * before any list is looked at, and no other machine's is shown when it can't be reached. */
async function showFileOf(ids: string[], rel: string, line?: number, its = false) {
  const holds = (id: string) => untracked(() => !!agentsById()[id] && fileSetOf(id).has(rel));
  const open = (id: string, read?: FileText) => fileSheetSig.set({ id, path: rel, line, read });
  const my = ++fileAsk;
  const from = untracked(selectedId);
  // (Another link was pressed meanwhile, or the user went elsewhere.)
  const current = () => my === fileAsk && untracked(selectedId) === from;
  ids = ids.filter((id) => untracked(agentsById)[id]);
  const now = (its ? ids.slice(0, 1) : ids).find(holds) ?? (ids.length === 1 ? ids[0] : undefined);
  if (now) return open(now);
  const slow = setTimeout(() => current() && toast(`Looking for ${rel}…`, "hint"), 600);
  const why = new Set<string>();
  let missing: string | undefined;
  for (const id of ids) {
    try {
      const read = await readProjectFile(id, rel);
      clearTimeout(slow);
      if (current()) open(id, read);
      return;
    } catch (e) {
      if ((e as { kind?: string }).kind === "not_found") missing ??= fileErrorText(e, id);
      else {
        why.add(fileErrorText(e, id));
        if (its && id === ids[0]) break;
      }
    }
    if (!current()) break;
  }
  clearTimeout(slow);
  // (A machine that couldn't be asked may have it.)
  if (current()) toast([missing, ...why].filter(Boolean).join(" · ") || `There is no file ${rel}.`, "error");
}
/** Why a file can't be shown. An older Shepherd there opens only the project's files. */
export const fileErrorText = (e: unknown, id: string) =>
  (e as { kind?: string })?.kind === "unknown_method" ? `${errorText(e, id)} to see its pictures and PDFs` :
  /isn't one of this project's files/.test((e as { message?: string })?.message ?? "") && isRemote(untracked(agentsById)[id]) ? `Update Shepherd on ${machineName(untracked(agentsById)[id]?.machine)} to open this file` : errorText(e, id);
/** The folders agents work in (not Shepherd's own), one per line: where its replies' paths point. */
export const agentFolders = computed(() => [...new Set(agents().filter((a) => a.role !== "bot" && a.cwd).map((a) => a.cwd))].sort().join("\n"));
const onePerMachine = (list: Agent[]) => list.filter((x, i) => list.findIndex((y) => (y.machine ?? "local") === (x.machine ?? "local")) === i).map((x) => x.id);
/** A file link written in `id`'s reply, opened: from its own folder, or, when Shepherd wrote it,
 * from the folder of the agent that holds it. `worker`: the one the reply is about, as its note names it
 * ("<machine>:<id>" for a remote one): its machine is asked first. False when the link names no file. */
export function openLinkedFile(id: string, url: string, worker?: string): boolean {
  const f = linkedFile(url);
  if (!f) return false;
  const a = agentsById()[id];
  const its = worker?.includes(":") ? worker.slice(0, worker.indexOf(":")) : (a?.role === "bot" && a.machine) || "local";
  const far = (x: Agent) => ((x.machine ?? "local") === its ? 0 : isRemote(x) ? 2 : 1);
  const near = (list: Agent[]) => [...list].sort((x, y) => far(x) - far(y));
  let ids = [id];
  let path = f.path.replace(/^\.\//, "");
  if (a && /^[~/]/.test(path)) {
    const own = folderOf(path, [a.cwd]);
    const at = own ?? (a.role === "bot" ? folderOf(path, agentFolders().split("\n").filter(Boolean)) : null);
    if (at) path = at.rel;
    if (at && !own) {
      // The same folder may be on several machines: one agent of each.
      ids = onePerMachine(near(agents().filter((x) => x.role !== "bot" && x.cwd === at.folder)));
    } else if (!at && a.role === "bot") {
      // In no agent's folder: on this Mac, or on a machine one of its workers is on.
      ids = onePerMachine(near([a, ...agents().filter((x) => isRemote(x))]));
    }
  }
  void showFileOf(ids, path, f.line, !!worker && (agentsById()[ids[0]!]?.machine ?? "local") === its);
  return true;
}
export const closeFileSheet = () => fileSheetSig.set(null);
/** An image of a remote agent's chat, large: its copy on this Mac. */
export function showCopiedImage(id: string, file: string) {
  fileAsk++;
  fileSheetSig.set({ id, path: file, copy: true, read: { path: file, size: 0, view: { path: file } } });
}

/** A file in the editor chosen in Settings, at a line when given. */
export function openProjectFile(id: string, rel: string, line?: number) {
  if (!agentsById()[id]) return;
  // Its files are on that machine, where no editor of this Mac's can open them.
  if (isRemote(agentsById()[id])) return toast(`${rel} is on ${machineName(agentsById()[id].machine)}.`, "hint");
  void run("Couldn't open the file", () => core.call("fs.openAt", { id, path: rel, line }));
}

// ---- going to a message in the chat (⌃⌘↑ ↓, "Go to Message") ------------------
const jumps = signal<{ agent: string; item: string; n: number } | null>(null);
let jumpN = 0;
export const jumpRequest = () => jumps();
/** Scroll an agent's chat to one of its items. */
export async function goToItem(agent: string, item: string) {
  closeSettings();
  if (selectedId() !== agent) select(agent);
  // Seen in the chat: from the terminal, the chat comes back first.
  if (viewModeOf(agent) !== "chat") setViewMode(agent, "chat");
  await chatOpening.get(agent);
  await loadUntil(agent, item);
  jumps.set({ agent, item, n: ++jumpN });
}

/** Another thread, at the question put to it (the main chat, which shows no notes, at its answer). */
export async function openQuestion(thread: string, ask: string) {
  closeSettings();
  select(thread);
  if (viewModeOf(thread) !== "chat") setViewMode(thread, "chat");
  await chatOpening.get(thread);
  const here = () => untracked(selectedId) === thread;
  const items = () => untracked(() => chatOf(thread));
  const isIt = (text: string | undefined) => askNote(text)?.kind === "question" && askNote(text)!.id === ask;
  const at = () => items().findLastIndex((it) => it.kind === "user" && isIt(it.text));
  let id: string | undefined = items()[at()]?.id;
  if (!id && here()) {
    // Further back than what is loaded: every message's place, from the core.
    const r = await core.call<{ users: UserMark[] }>("chat.users", { id: thread }).catch(() => null);
    id = r?.users.findLast((u) => u.text.includes(`[ADE] Question ${ask} from `))?.id;
    if (id) await loadUntil(thread, id);
  }
  if (id && threadKind(untracked(() => agentById(thread))) === "general") {
    // Its turn's last words: "Let me look." comes before them.
    const from = at();
    const next = from < 0 ? -1 : items().findIndex((x, i) => i > from && x.kind === "user");
    id = from < 0 ? undefined : items().slice(from, next < 0 ? undefined : next).findLast((x) => x.kind === "assistant")?.id;
  }
  if (id && here()) await goToItem(thread, id);
}
/** The user won't wait for that answer: nothing comes back. */
export const stopAsk = (id: string) => run("Couldn't stop waiting", () => core.call("threads.stopAsk", { id }));

/** A message in some agent's chat that matches a search. */
export interface MessageHit {
  id: string;
  title: string;
  item: string;
  kind: "user" | "assistant";
  snippet: string;
  ts?: string;
}
export async function searchMessages(q: string): Promise<MessageHit[]> {
  try {
    return await core.call<MessageHit[]>("agents.search", { q });
  } catch {
    return [];
  }
}

/** Open an agent with the find bar on `q`, at its latest match. */
export async function openAtMatch(id: string, q: string, item?: string) {
  closeSettings();
  select(id);
  // Found in the chat: from the terminal, the chat comes back first.
  if (viewModeOf(id) !== "chat") setViewMode(id, "chat");
  if (item) {
    await chatOpening.get(id);
    await loadUntil(id, item);
  }
  setFindText(q.trim().replace(/^"(.+)"$/, "$1"));
  openFind();
}

/** Pin an agent to the top of the sidebar, or unpin it. */
/** Send an agent "continue" at a time (its usage limit resets then), or cancel that (null). */
export async function resumeAgentAt(id: string, at: number | null) {
  await run(at ? "Couldn't plan the resume" : "Couldn't cancel the resume", () => core.call("agents.resumeAt", { id, at }));
}

/** A change to one of an agent's own fields, shown at once and held until the core agrees; put
 * back as it was if the core couldn't make it. */
async function changeAgent<K extends keyof Agent>(id: string, field: K, value: Agent[K], failure: string, call: () => Promise<unknown>) {
  const hold = holdName(String(field));
  holdPick(id, hold, { [field]: value } as Partial<Agent>, (a) => (a[field] ?? undefined) === (value ?? undefined));
  const r = await run(failure, call, id);
  if (r === undefined) dropPick(id, hold);
  return r;
}

export async function pinAgent(id: string, pinned: boolean) {
  await changeAgent(id, "pinned", pinned || undefined, pinned ? "Couldn't pin" : "Couldn't unpin", () => core.call("agents.pin", { id, pinned }));
}

export async function markSeen(id: string) {
  if (keptUnread === id) keptUnread = null;
  await changeAgent(id, "unread", false, "Couldn't mark as read", () => core.call("agents.seen", { id }));
}

/** The selected agent marked unread stays so until another is chosen. */
let keptUnread: string | null = null;
export async function markUnread(id: string) {
  if (selectedId() === id) keptUnread = id;
  await changeAgent(id, "unread", true, "Couldn't mark as unread", () => core.call("agents.unread", { id }));
}

/** Claude Code: go back to before one of your messages (its own /rewind). The CLI then asks what to
 * restore; restoring the conversation puts the message back in the composer. */
/** The message each agent is going back to, while ADE works Claude Code's /rewind list (a few
 * seconds): its Edit shows a spinner, and no other rewind starts meanwhile. */
const rewindingSig = signal<Record<string, string>>({});
export const rewindingTo = (id: string) => rewindingSig()[id];
/** What the user wrote in the message being gone back to, when it was sent translated. */
const goneBack = new Map<string, { original: string; text: string }>();
/** The draft each agent's last Edit left in its field. */
const filled = new Map<string, string>();
export async function rewindTo(id: string, item: string) {
  if (untracked(rewindingSig)[id]) return;
  if (viewModeOf(id) !== "chat") setViewMode(id, "chat");
  rewindingSig.update((m) => ({ ...m, [id]: item }));
  // (Its row is gone by the time its text comes back.)
  const was = untracked(() => originalOf(id, item));
  if (was) goneBack.set(id, was);
  else goneBack.delete(id);
  try {
    const r = await run("Couldn't go back", () => core.call("agents.rewind", { id, item }), id);
    // (It didn't: what comes back later is another message.)
    if (r === undefined) goneBack.delete(id);
    // (The rows after it are gone, and their ids may come again.)
    else takenRows.delete(id);
  } finally {
    rewindingSig.update(({ [id]: _, ...rest }) => rest);
  }
}

/** A new agent that carries on from a copy of this one's conversation. */
export async function forkAgent(id: string) {
  return once(`fork:${id}`, async () => {
    toast("Forking…", "hint");
    const a = await run("Couldn't fork", () => core.call<Agent>("agents.fork", { id }), id);
    if (!a) return;
    putAgent(a);
    select(a.id);
  });
}

/** Bring an archived session back: its CLI resumes the same conversation. */
/** Starts on their way (a fork, a restore, the bot): one at a time each, so a second press of the
 * same thing doesn't make a second agent. */
const starting = new Set<string>();
async function once<T>(what: string, fn: () => Promise<T>): Promise<T | undefined> {
  if (starting.has(what)) return undefined;
  starting.add(what);
  try {
    return await fn();
  } finally {
    starting.delete(what);
  }
}
export async function restoreArchived(id: string) {
  return once(`restore:${id}`, async () => {
    // Off the archive list and the sheet closed at once; the CLI then resumes.
    const row = archivedList().find((x) => x.id === id);
    archivedList.update((l) => l.filter((x) => x.id !== id));
    setArchiveOpen(false);
    toast(row?.title ? `Restoring “${row.title}”…` : "Restoring…", "hint");
    // Undone before the archive had gone through: once it has.
    if (archiveCalls.has(id)) await archiveCalls.get(id);
    const a = await run("Couldn't restore", () => core.call<Agent>("archive.restore", { id }), id);
    if (!a) {
      if (row) archivedList.update((l) => (l.some((x) => x.id === id) ? l : [row, ...l]));
      return;
    }
    putAgent(a);
    select(a.id);
  });
}

/** The empty window's start screen, as at first launch (⌘N before any project, Shepherd's "New
 * Agent"): pick the CLI, project, model and permissions in its composer and type. */
const startFocus = signal(0);
export const startFocusRequest = () => startFocus();
/** Where the start screen's agent goes: a workspace's folder (on a machine), or a scratch folder. */
export type StartPlace = {
  path: string;
  machine?: string;
  scratch?: boolean;
  /** In that very folder, whatever New Worktree says: a worktree's own, or work on the folder itself. */
  here?: boolean;
  /** Told once its agent has started, with the first message as it went. */
  started?: (id: string, text: string) => void;
};
const startPlaceSig = signal<StartPlace | null>(null);
/** The place New Agent opened the start screen for (null: the latest project). */
export const startPlace = () => startPlaceSig();

/** Its agent has started: what was asked for with that place is done (another opened since stays). */
export const startPlaceUsed = (used: StartPlace | null) =>
  startPlaceSig.update((p) => (p && p === used ? { path: p.path, machine: p.machine, scratch: p.scratch } : p));

/** A request ADE wrote on the start screen for one place, and the draft and files it set aside (`sends`: whether
 * that draft goes translated). */
const startAskSig = signal<{ text: string; had: string; sends: boolean } | null>(null);
/** The request waits there as it was written or changed: nothing has run yet. */
export const startAsk = () => startAskSig();
const ASIDE = "__aside__";
const joined = (...parts: string[]) => parts.map((x) => x.trim()).filter(Boolean).join("\n");
/** A message on its way to its new agent, with its files. `left` once another request or page took the
 * field from it; `taken`: its files, out of the field since. `sends`: whether its chat's messages go translated,
 * as it showed when it went or when it left the field; `at`: the screen it was sent from. */
type Going = { text: string; files: readonly number[]; left?: true; taken: Attachment[]; sends: boolean; at: number };
let going: Going | undefined;
/** Whether the words in the start screen's field go translated: it goes where they go. */
const fieldSends = () => untracked(() => sendsTranslated(NEW_DRAFT));
const setFieldSends = (on: boolean) => setSendsTranslated(NEW_DRAFT, on);
/** The field's choice goes along with the message that was in it, and stays for words typed there since. (Changed on
 * a screen opened since: that one's.) */
function choiceGoes(mine: Going) {
  const now = fieldSends();
  if (mine.at !== untracked(startFocus) && now !== mine.sends) return;
  mine.sends = now;
  const text = untracked(emptyDraft).trim();
  if (!(text.startsWith(mine.text) ? text.slice(mine.text.length).trim() : text)) setFieldSends(false);
}
/** The start screen's message goes, with `files`. What it returns is told how it went, with the files the
 * caller took out of the field itself, and says whether the field still is that message's. `made`: the agent
 * that started, whose messages go on as this one's choice has them. */
export function startGoes(text: string, files: readonly number[]): (made?: string, went?: readonly Attachment[]) => boolean {
  const mine: Going = (going = { text, files, taken: [], sends: fieldSends(), at: untracked(startFocus) });
  return (made, went = []) => {
    const started = made !== undefined;
    if (going === mine) going = undefined;
    if (started) {
      if (!mine.left) choiceGoes(mine);
      if (mine.sends) setSendsTranslated(made, true);
    }
    // Not started: all of it comes back, behind what the field was given to meanwhile.
    if (!started) {
      const back = [...mine.taken, ...went];
      const aside = !!mine.left && !!untracked(startAskSig);
      if (back.length) restoreAttachments(aside ? ASIDE : NEW_DRAFT, back);
      if (aside) startAskSig.update((a) => a && { ...a, had: joined(a.had, text), sends: a.sends || mine.sends });
      else if (mine.left) {
        emptyDraft.set(joined(untracked(emptyDraft), text));
        if (mine.sends) setFieldSends(true);
      }
    }
    return !mine.left;
  };
}
/** What the field holds that isn't on its way already: from here on the field is no longer that message's. */
function fieldText(): string {
  const now = untracked(emptyDraft).trim();
  if (!going || going.left) return now;
  going.left = true;
  choiceGoes(going);
  // (Typed on after it: that stays.)
  return now.startsWith(going.text) ? now.slice(going.text.length).trim() : now;
}
function backFromAside() {
  const files = untracked(() => attachmentsOf(ASIDE));
  if (!files.length) return;
  setAttachments(ASIDE, () => []);
  restoreAttachments(NEW_DRAFT, files);
}
/** The request goes with its place: left as it was it is dropped, and the draft from before is back. One
 * the user changed is theirs, and stays with that draft. */
export function dropStartAsk() {
  const ask = untracked(startAskSig);
  if (!ask) return;
  const now = fieldText();
  const theirs = now === ask.text.trim() ? "" : now;
  startAskSig.set(null);
  emptyDraft.set(joined(ask.had, theirs));
  setFieldSends(ask.sends || (!!theirs && fieldSends()));
  backFromAside();
}
/** Its agent started with it: the draft from before is back, with what was typed since. */
export function startAskSent() {
  const ask = untracked(startAskSig);
  if (!ask) return;
  startAskSig.set(null);
  emptyDraft.set(joined(ask.had, untracked(emptyDraft)));
  if (ask.sends) setFieldSends(true);
  backFromAside();
}

/** Where the start screen was opened from: Back goes there. */
type CameFrom = { agent?: string; arch?: string };
const cameFromSig = signal<CameFrom | null>(null);
export const canGoBack = () => {
  const f = cameFromSig();
  return !!f && (!!f.arch || !!agentsById()[f.agent!]);
};
export function goBack() {
  const f = untracked(cameFromSig);
  if (!f) return;
  dropStartAsk();
  if (f.agent) select(f.agent);
  if (f.arch) showArch(f.arch);
}

/** New Agent: the start screen, for `place` when given, with `ask` written there when it is for some
 * work. Nothing runs until its first message. */
export function startNewAgent(place?: StartPlace, ask?: string) {
  dropStartAsk();
  const arch = untracked(archSig) ?? undefined, agent = untracked(selectedId) ?? undefined;
  // (New Agent again while here: Back still goes where it did.)
  if (arch || agent) cameFromSig.set({ arch, agent });
  if (ask) {
    const had = fieldText();
    startAskSig.set({ text: ask, had, sends: fieldSends() });
    setFieldSends(false);
    const files = untracked(() => attachmentsOf(NEW_DRAFT));
    // (Those on their way with a message are that message's.)
    const theirs = files.filter((f) => going?.files.includes(f.key));
    going?.taken.push(...theirs);
    if (files.length) setAttachments(NEW_DRAFT, () => []), setAttachments(ASIDE, () => files.filter((f) => !theirs.includes(f)));
    emptyDraft.set(ask);
  }
  startPlaceSig.set(place ?? null);
  newAsSwarmSig.set(false);
  paletteOpen.set(false);
  archiveOpen.set(false);
  newWorkspaceOpen.set(false);
  closeSettings();
  select(null);
  refreshProjects();
  startFocus.set(startFocus() + 1);
}

/** New Workspace…: a folder on any machine, and the CLI to start there. */
export function setNewWorkspaceOpen(open: boolean) {
  if (open) {
    paletteOpen.set(false);
    archiveOpen.set(false);
  }
  newWorkspaceOpen.set(open);
  if (open) refreshProjects();
}

export function setPaletteOpen(open: boolean) {
  if (open && newWorkspaceOpen()) return;
  paletteOpen.set(open);
}

export function setFilter(q: string) {
  filter.set(q);
}

export function setDraft(id: string, text: string) {
  drafts.update((d) => ({ ...d, [id]: text }));
}

/** A toast; with an `action` (e.g. Undo), it stays long enough to use it. */
/** Toasts show over the composer while a chat with one is in view (they belong to what was just
 * done there), else over the window. A docked host counts itself while it is mounted. */
const toastDocks = signal(0);
export const toastsDocked = () => toastDocks() > 0;
export function dockToasts(): () => void {
  toastDocks.update((n) => n + 1);
  let done = false;
  return () => {
    if (done) return;
    done = true;
    toastDocks.update((n) => n - 1);
  };
}
const hcInstallingSig = signal(false);
export const hcInstalling = () => hcInstallingSig();
/** Install this Mac's herdr-core, or update it, to the version the core needs (herdr-core's own installer). */
export async function installHerdrCore() {
  if (hcInstallingSig()) return;
  hcInstallingSig.set(true);
  try {
    const r = await core.call<{ version: string; installed: boolean }>("hc.install");
    toast(r.installed ? `herdr-core ${r.version} installed` : `herdr-core ${r.version} is already here`, "info");
  } catch (e) {
    toast(`Couldn't install herdr-core: ${(e as Error).message}`, "error");
  } finally {
    hcInstallingSig.set(false);
  }
}

export function toast(title: string, tone: ToastTone = "info", action?: ToastAction) {
  const id = toastId++;
  toasts.update((t) => [...t.slice(-2), { id, title, tone, action }]);
  setTimeout(() => dismissToast(id), tone === "error" || action ? 6000 : 3200);
}

/** Toasts fade out before they leave the list. */
export function dismissToast(id: number) {
  toasts.update((t) => t.map((x) => (x.id === id ? { ...x, leaving: true } : x)));
  setTimeout(() => toasts.update((t) => t.filter((x) => x.id !== id)), 200);
}

export async function refreshProjects() {
  try {
    recentProjects.set(await core.call("projects.list"));
  } catch {}
}

// ---- project scripts: test, lint, a dev server, each in a terminal of its own -----------------
export interface ProjectScript {
  name: string;
  command: string;
  service: boolean;
  source: string;
  /** `remoteLocal`: the URL is a remote machine's localhost, which this Mac can't open. */
  run?: { id: string; state: "running" | "ended"; exitCode?: number; url?: string; port?: number; remoteLocal?: boolean };
}
const scriptsSig = signal<Record<string, ProjectScript[]>>({});
/** Runs started here: when a one-shot one ends, it says how (a server's end needs no word). */
const watchedRuns = new Map<string, { owner: string; name: string; service: boolean; stopped?: boolean }>();
/** Stop a script's run: it ends without a word (the user knows why). */
export function stopScriptRun(owner: string, runId: string) {
  const w = watchedRuns.get(runId);
  if (w) w.stopped = true;
  return stopAgent(runId).then(() => refreshScripts(owner));
}
function noteRunEnded(a: Agent) {
  const w = watchedRuns.get(a.id);
  if (!w || a.state !== "ended") return;
  watchedRuns.delete(a.id);
  void refreshScripts(w.owner);
  // A server, a run the user stopped, or one with no exit status (killed): nothing to report.
  // 130 / 143: ended by Ctrl-C or a kill (a Stop from the sidebar), not a failure.
  if (w.service || w.stopped || a.exitCode == null || a.exitCode === 130 || a.exitCode === 143) return;
  const show = { label: "Show Output", run: () => (closeSettings(), select(a.id)) };
  if (a.exitCode !== 0) toast(`“${w.name}” failed (exit ${a.exitCode})`, "error", show);
  else toast(`“${w.name}” finished`, "info", show);
  if (selectedId() !== a.id) void core.call("agents.unread", { id: a.id }).catch(() => {});
}
/** The scripts of an agent's project, as last asked (empty until then). */
export const scriptsOf = (id: string) => scriptsSig()[id] ?? [];
export async function refreshScripts(id: string): Promise<ProjectScript[]> {
  try {
    const list = await core.call<ProjectScript[]>("scripts.list", { id });
    scriptsSig.update((m) => ({ ...m, [id]: list }));
    return list;
  } catch {
    return scriptsOf(id);
  }
}
/** Run a script; its terminal shows in the sidebar, and the toast opens it. */
export async function runScript(id: string, name: string) {
  const a = await run(`Couldn't run “${name}”`, () => core.call<Agent>("scripts.run", { id, name }));
  if (!a) return;
  const sc = scriptsOf(id).find((x) => x.name === name);
  watchedRuns.set(a.id, { owner: id, name, service: !!sc?.service });
  // A quick script may have ended before the call came back.
  const now = agentsById()[a.id];
  if (now) noteRunEnded(now);
  toast(`Running “${name}”`, "info", { label: "Show", run: () => (closeSettings(), select(a.id)) });
  setTimeout(() => void refreshScripts(id), 800);
}

// ---- the pane beside Shepherd's chat: its workers, a project's instructions, routines, memory ---
export type WorkTab = "work" | "today" | "rules" | "routines" | "memory";
const workTabSig = signal<WorkTab>("work");
/** The tabs a thread has: Shepherd's own things are beside its main chat; a project's, its instructions and its notes. */
export const workTabs = (a: Agent | undefined): WorkTab[] => (threadKind(a) === "general" ? ["work", "today", "routines", "memory"] : rulesProject(a) ? ["work", "rules", "memory"] : ["work"]);
/** The tab in view: the one chosen, where this thread has it. */
export const workTab = (a: Agent | undefined): WorkTab => (workTabs(a).includes(workTabSig()) ? workTabSig() : "work");
export const setWorkTab = (t: WorkTab) => workTabSig.set(t);
/** The worker opened in the pane, by the thread it was opened from. */
const workOpenSig = signal<{ thread: string; id: string } | null>(null);
export const openWorker = (thread: string) => (workOpenSig()?.thread === thread ? workOpenSig()!.id : undefined);
export function showWorker(thread: string, id: string | null) {
  batch(() => {
    workOpenSig.set(id ? { thread, id } : null);
    if (id) {
      workTabSig.set("work");
      setWorkShown(true);
    }
  });
}
/** Shown or hidden by the user (kept across launches); undefined: shown where it fits. */
const workChoice = signal<boolean | undefined>(undefined);
/** From this much room beside the sidebar, it opens by itself: the chat keeps a readable column. */
export const WORK_ROOMY = 800;
const workRoom = () => (windowState()?.contentBounds.size.width ?? 1280) - (isSidebarShown() ? sidebarWidth() : 0);
/** No room for the chat and the pane side by side: the pane takes the chat's place while it shows. */
export const isWorkOver = () => workRoom() < WORK_CHAT_MIN + PANE_MIN;
/** Beside this pane the chat keeps more than beside the others: its model, effort and mode menus stay readable. */
export const WORK_CHAT_MIN = 460;
/** The thread whose chat it covers: opened by the user, and gone with the thread (never kept, so a
 * thread opened in a small window shows its chat). */
const workOver = signal<string | null>(null);
export const isWorkShown = () => (isWorkOver() ? workOver() !== null && workOver() === selectedId() : (workChoice() ?? workRoom() >= WORK_ROOMY));
export function setWorkShown(on: boolean) {
  if (!on) workOver.set(null);
  if (untracked(isWorkShown) === on) return;
  if (!reduced()) LayoutAnimation.configureNext(LayoutAnimation.create(dur.base, "easeInEaseOut", "opacity"));
  if (untracked(isWorkOver)) return workOver.set(on ? untracked(selectedId) : null);
  workChoice.set(on);
  core.call("prefs.set", { workPane: on }).catch(() => {});
}
/** Messages to workers begun in the pane and not sent, by worker. */
const workDrafts = signal<Record<string, string>>({});
export const workDraftOf = (id: string) => workDrafts()[id] ?? "";
export const setWorkDraft = (id: string, text: string) =>
  workDrafts.update((m) => {
    const { [id]: _, ...rest } = m;
    return text ? { ...rest, [id]: text } : rest;
  });
/** Shepherd's main chat (a toast's Show). */
const showMain = () => {
  const bot = untracked(botAgent);
  if (!bot) return;
  select(bot.id);
  setViewMode(bot.id, "chat");
};

// ---- project instructions: the user's, added to every task Shepherd dispatches in the project ----
export interface ProjectRules {
  text: string;
  suggested?: { id: string; text: string; ms: number }[];
}
const rulesSig = signal<Record<string, ProjectRules>>({});
/** Read once from the core; false until then, so an empty field is never saved over what is there. */
const rulesReadSig = signal(false);
export const rulesRead = () => rulesReadSig();
export const rulesOf = (project: string | undefined): ProjectRules => (project ? rulesSig()[project] : undefined) ?? { text: "" };
const putRules = (r: Record<string, ProjectRules> | undefined | null) => {
  if (!r) return;
  batch(() => {
    rulesSig.set(r);
    rulesReadSig.set(true);
  });
};
export const refreshRules = () => core.call<Record<string, ProjectRules>>("projects.rules").then(putRules, () => {});
export async function saveRules(project: string, text: string): Promise<boolean> {
  const r = await run("Couldn't save the instructions", () => core.call<Record<string, ProjectRules>>("projects.setRules", { project, text }));
  putRules(r);
  return !!r;
}
/** A project's section of Shepherd's notes ("" when there is none). */
export async function readProjectNotes(project: string) {
  const mine = (notesAsked.get(project) ?? 0) + 1;
  notesAsked.set(project, mine);
  const r = await core.call<{ text: string }>("projects.notes", { project });
  // An older read that comes late says nothing new.
  if (notesAsked.get(project) === mine) projectNotesSig.update((m) => ({ ...m, [project]: r.text }));
}
const notesAsked = new Map<string, number>();
/** As last read, shown at once while they are read again; undefined: not read yet. */
export const projectNotesOf = (project: string): string | undefined => projectNotesSig()[project];
const projectNotesSig = signal<Record<string, string>>({});
/** A project's thread, with this tab open beside it (made if there is none yet). */
async function openProjectTab(project: string, tab: WorkTab) {
  const t = untracked(botThreads).find((x) => rulesProject(x) === project);
  if (t) select(t.id);
  else {
    const shown = projectShown(project);
    if (!(await createThread("", shown, shown === project ? undefined : project.slice(0, -shown.length - 1)))) return;
  }
  setWorkTab(tab);
  setWorkShown(true);
}
/** An answered card's place is taken by the next one: a second press this soon was meant for the first. */
const NEXT_RULE_MS = 700;
let ruleAnsweredAt = 0;
/** Suggestions answered and on their way: their cards are gone at once, and back if it failed. */
const rulesAnswered = signal<readonly string[]>([]);
/** What Shepherd suggests for a project and the user hasn't answered. */
export const suggestedRules = (project: string | undefined) => (rulesOf(project).suggested ?? []).filter((s) => !rulesAnswered().includes(s.id));
/** Added to the instructions, kept in the project's notes, or dismissed. */
export async function answerRule(project: string, id: string, answer: "add" | "note" | "dismiss") {
  const add = answer === "add";
  if (untracked(rulesAnswered).includes(id) || Date.now() - ruleAnsweredAt < NEXT_RULE_MS) return;
  ruleAnsweredAt = Date.now();
  rulesAnswered.update((l) => [...l, id]);
  try {
    // What is typed goes first: the rule is added after it. (Dismissing changes no text.)
    if (add && !(await flushRules(project))) return void toast(untracked(() => rulesTyped(project) ?? "").length > RULES_MAX ? tr("Shorten the instructions first: they are too long to save.") : tr("The instructions couldn't be saved. Try again."), "error");
    const rule = untracked(() => rulesOf(project)).suggested?.find((s) => s.id === id)?.text;
    const r = await run(tr(answer === "note" ? "Couldn't keep the note" : "Couldn't change the instructions"), () => core.call<Record<string, ProjectRules>>("projects.answerRule", { project, id, add, ...(answer === "note" ? { note: true } : {}) }));
    if (r && answer === "note") {
      // The pane covers the chat, and its toasts, in a small window: the note itself is shown.
      if (untracked(() => isWorkOver() && isWorkShown() && workTabSig() === "rules" && rulesProject(agentById(selectedAgentId() ?? "")) === project)) setWorkTab("memory");
      else toast(tr("Kept in the notes of #%{project}", { project: projectShown(project) }), "info", { label: tr("Show"), run: () => void openProjectTab(project, "memory") });
    }
    // It failed and the card is back: pressed again, that is meant.
    if (!r) ruleAnsweredAt = 0;
    putRules(r);
    // Typed on while it was added: that text would be saved over the rule, so it gets it too.
    const typed = untracked(() => rulesTyped(project));
    if (r && add && rule && typed !== undefined && !typed.includes(rule)) typeRules(project, [typed.trimEnd(), rule].filter(Boolean).join("\n"));
  } finally {
    rulesAnswered.update((l) => l.filter((x) => x !== id));
  }
}

/** The core's limit (see RULES_MAX there). */
export const RULES_MAX = 8_000;
/** Typing stopped this long: saved. */
const RULES_SAVE_MS = 1_000;
// What is typed and not saved yet, by project: here and not in the field, so it outlives a look at
// another thread, a save that failed and one that is slow.
const rulesTypedSig = signal<Record<string, string>>({});
const rulesFailedSig = signal<Record<string, boolean>>({});
const rulesTimers = new Map<string, ReturnType<typeof setTimeout>>();
const rulesSaving = new Map<string, Promise<boolean>>();
export const rulesTyped = (project: string): string | undefined => rulesTypedSig()[project];
export const rulesFailed = (project: string) => !!rulesFailedSig()[project];
export function typeRules(project: string, text: string) {
  batch(() => {
    rulesTypedSig.update((m) => ({ ...m, [project]: text }));
    rulesFailedSig.update((m) => ({ ...m, [project]: false }));
  });
  clearTimeout(rulesTimers.get(project));
  rulesTimers.set(project, setTimeout(() => void flushRules(project), RULES_SAVE_MS));
}
/** Save what is typed, after a save under way. True: nothing is left to save. */
export async function flushRules(project: string): Promise<boolean> {
  clearTimeout(rulesTimers.get(project));
  const running = rulesSaving.get(project);
  if (running) {
    await running;
    return flushRules(project);
  }
  const typed = untracked(() => rulesTyped(project));
  const done = () => {
    rulesTypedSig.update(({ [project]: _, ...rest }) => rest);
    rulesFailedSig.update(({ [project]: _, ...rest }) => rest);
  };
  if (typed === undefined) return true;
  if (typed.length > RULES_MAX) return false;
  if (typed === untracked(() => rulesOf(project)).text) return done(), true;
  const job = saveRules(project, typed);
  rulesSaving.set(project, job);
  const ok = await job;
  rulesSaving.delete(project);
  // Typed on meanwhile: that is saved next.
  if (ok && untracked(() => rulesTyped(project)) === typed) done();
  else if (ok) rulesTimers.set(project, setTimeout(() => void flushRules(project), RULES_SAVE_MS));
  else rulesFailedSig.update((m) => ({ ...m, [project]: true }));
  return ok;
}

/** A project as `rulesProject` names it, to show: without the machine in front. */
export function projectShown(project: string): string {
  const at = project.indexOf(":");
  return at > 0 && machineBySlug(project.slice(0, at)) ? project.slice(at + 1) : project;
}
/** The project a thread is for (`buildbox:app` where its leader is on another machine): a project's thread, or a topic named as a project (the core uses it as that). */
export function rulesProject(t: Agent | undefined): string | undefined {
  if (threadKind(t) === "project") return t?.thread?.project && (isRemote(t) ? `${t.machine}:${t.thread.project}` : t.thread.project);
  const key = threadKind(t) === "custom" ? keyOf(t!.title) : "";
  return key && rulesSig()[key] ? key : undefined;
}
/** Projects Shepherd suggests rules for, with or without a thread. */
export const ruleAsks = computed(() =>
  Object.keys(rulesSig())
    .map((project) => ({ project, n: suggestedRules(project).length, thread: botThreads().find((t) => rulesProject(t) === project) }))
    .filter((x) => x.n > 0)
    .sort((x, y) => x.project.localeCompare(y.project)),
);
/** A project's instructions, beside its thread (made if there is none yet). */
export const openRules = (project: string) => openProjectTab(project, "rules");

/** `once`: a reminder, at a moment (ms). `weekly`: on `days`, 0 (Sunday) to 6. */
export type Schedule = { kind: "once"; at: number } | { kind: "daily"; time: string } | { kind: "weekdays"; time: string } | { kind: "weekly"; days: number[]; time: string } | { kind: "every"; minutes: number };
export interface Routine {
  id: string;
  title: string;
  prompt: string;
  schedule: Schedule;
  enabled: boolean;
  last?: { at: number; ok: boolean; error?: string };
  createdAt: number;
  /** A reminder that has come and waits for its thread to be free. */
  queued?: boolean;
  /** The thread it goes to, when not the main chat. */
  thread?: string;
  /** When it runs next (enabled ones). */
  next?: number;
}
const routinesSig = signal<Routine[] | null>(null);
/** null until first loaded. */
export const routines = () => routinesSig();
export async function refreshRoutines() {
  try {
    routinesSig.set(await core.call<Routine[]>("routines.list"));
  } catch {}
}
export async function saveRoutine(r: Partial<Routine>): Promise<boolean> {
  // A change to one already listed (its switch) shows at once; the list is read again after.
  const before = routinesSig();
  if (r.id && before) routinesSig.set(before.map((x) => (x.id === r.id ? ({ ...x, ...r } as Routine) : x)));
  const ok = await run("Couldn't save the routine", () => core.call("routines.save", r));
  if (!ok && r.id && before) routinesSig.set(before);
  void refreshRoutines();
  return !!ok;
}
export async function removeRoutine(id: string) {
  await run("Couldn't delete the routine", () => core.call("routines.remove", { id }));
  void refreshRoutines();
}
export async function runRoutineNow(r: Routine) {
  const last = await run(`Couldn't run “${r.title}”`, () => core.call<{ ok: boolean; error?: string }>("routines.run", { id: r.id }));
  if (last && !last.ok) toast(`“${r.title}” didn't reach the bot: ${last.error ?? "unknown error"}`, "error");
  else if (last) toast(`Sent “${r.title}” to Shepherd`, "info", { label: "Show", run: showMain });
  void refreshRoutines();
}

// ---- what came of each day, and what Shepherd wrote down of the user (the core's today.ts, memory.ts) ---
export interface DayRow {
  /** The agent it was, or the thread a routine ran in. */
  id: string;
  /** "2026-12-28" */
  day: string;
  at: number;
  title: string;
  project?: string;
  machine?: string;
  provider?: string;
  routine?: string;
  once?: boolean;
  failed?: boolean;
  text: string;
  turns: number;
  quiet?: boolean;
  /** The message it is, for a routine's. */
  item?: string;
}
const daysSig = signal<DayRow[] | null>(null);
/** How many show them: kept up only while one does. */
export const daysShown = signal(0);
/** The week's rows; null until first loaded. */
export const days = () => daysSig();
export async function refreshDays() {
  try {
    daysSig.set(await core.call<DayRow[]>("today.get"));
  } catch {}
}
const memorySig = signal<Kept[] | null>(null);
/** The latest changes of Shepherd's notes about the user; null until first loaded. */
export const memoryChanges = () => memorySig();
export async function refreshMemory() {
  try {
    memorySig.set(await core.call<Kept[]>("memory.changes"));
  } catch {}
}
export async function undoMemory(id: string) {
  await run(tr("Couldn't undo it"), () => core.call("memory.undo", { id }));
  void refreshMemory();
}

// ---- Shepherd's nightly dream: built in, above the user's routines ---------------------------
export interface Dream {
  enabled: boolean;
  /** Local "HH:MM". */
  time: string;
  last?: { at: number; ok: boolean; error?: string; summary?: string; skipped?: "busy" | "quiet" };
  next?: number;
  running?: boolean;
  /** Each project's thread tidies its own notes the same night, unless it is off. (Not from an older core.) */
  projects?: { project: string; on: boolean; last?: DreamLast; running?: boolean }[];
}
export type DreamLast = NonNullable<Dream["last"]>;
const dreamSig = signal<Dream | null>(null);
/** null until first loaded. */
export const dream = () => dreamSig();
export async function refreshDream() {
  try {
    dreamSig.set(await core.call<Dream>("dream.get"));
  } catch {}
}
/** With `project`, only that one's. */
export async function setDream(p: { enabled?: boolean; time?: string; project?: string }): Promise<boolean> {
  const before = dreamSig();
  if (before) dreamSig.set(p.project ? { ...before, projects: before.projects?.map((x) => (x.project === p.project ? { ...x, on: !!p.enabled } : x)) } : { ...before, ...p });
  const r = await run("Couldn't change the dream", () => core.call<Dream>("dream.set", p));
  if (r) dreamSig.set(r);
  else if (before) dreamSig.set(before);
  return !!r;
}
export async function dreamNow(project?: string) {
  const last = await run("Shepherd couldn't dream", () => core.call<Dream["last"]>("dream.run", project ? { project } : undefined));
  if (last && !last.ok) toast(`Shepherd couldn't dream: ${last.error ?? "unknown error"}`, "error");
  else if (last && !project) toast("Shepherd is dreaming", "info", { label: "Show", run: showMain });
  void refreshDream();
}

// ---- the welcome screen: which CLIs are installed, and where the CLIs were used lately --------
export interface CliInstall {
  id: HarnessId;
  path?: string;
  version?: string;
}
export interface RecentFolder {
  path: string;
  name: string;
  provider: ProviderId;
  lastUsed: number;
}
const clisSig = signal<CliInstall[] | null>(null);
const recentFoldersSig = signal<RecentFolder[]>([]);
/** null until the core has looked. */
export const installedClis = () => clisSig();
export const recentFolders = () => recentFoldersSig();
/** For fixtures: what the core would report. */
export const setInstalledClis = (l: CliInstall[]) => clisSig.set(l);
let welcomeLoading: Promise<unknown> | null = null;
let welcomeGen = 0;
/** One look at a time: a remount while one is running shares it (Check Again starts a fresh one). */
export function refreshWelcome(fresh = false): Promise<unknown> {
  if (welcomeLoading && !fresh) return welcomeLoading;
  // A look older than the newest one (Check Again started after it) doesn't overwrite it.
  const gen = ++welcomeGen;
  const p = (welcomeLoading = Promise.all([
    core.call<CliInstall[] | null>("clis.installed", { fresh }).then((l) => l && gen === welcomeGen && clisSig.set(l), () => {}),
    core.call<RecentFolder[]>("projects.recent").then((l) => recentFoldersSig.set(l), () => {}),
  ]).finally(() => {
    if (welcomeLoading === p) welcomeLoading = null;
  }));
  return p;
}

// ---- machines: this Mac and the others paired over the relay -------------------------
// The core is the hub: it holds each machine's link and merges its agents into ours, their ids
// namespaced ("buildbox:1a2b…"). The app only learns which machine each one is on.
const machinesSig = signal<Machine[]>([]);
export const machines = () => machinesSig();
/** Tests: the machines the core would report. */
export const setMachinesFixture = (l: Machine[]) => machinesSig.set(l);
/** Machines removed while unreachable: their key for this Mac stays until the command runs there. */
export interface PendingRevoke {
  slug: string;
  name: string;
  device: string;
  /** What to run there; on another Mac (`mac`), where to look. */
  command: string;
  mac?: true;
  atMs: number;
}
const pendingRevokesSig = signal<PendingRevoke[]>([]);
export const pendingRevokes = () => pendingRevokesSig();
export async function dismissRevoke(device: string) {
  const l = await run(tr("Couldn't dismiss it"), () => core.call<PendingRevoke[]>("machines.dismissRevoke", { device }));
  if (Array.isArray(l)) pendingRevokesSig.set(l);
}
export const isLocalSlug = (slug: string | undefined) => !slug || slug === "local";
/** An agent (or worktree) on another machine. */
export const isRemote = (x: { machine?: string } | undefined) => !!x && !isLocalSlug(x.machine);
export const remoteMachines = computed(() => machines().filter((m) => !isLocalSlug(m.slug)));
export const machineBySlug = (slug: string | undefined) => machines().find((m) => m.slug === (isLocalSlug(slug) ? "local" : slug));
/** This Mac's name, as the hub reports it. */
export const localName = () => machineBySlug("local")?.name ?? "This Mac";
export const machineName = (slug: string | undefined) => (isLocalSlug(slug) ? localName() : machineBySlug(slug)?.name ?? slug!);
/** Swarms can run there: here always, on another machine once its core is new enough. */
export const swarmsOn = (slug: string | undefined) => isLocalSlug(slug) || !!machineBySlug(slug)?.swarms;
/** Why one can't start there: it can't be reached, its core is older than swarms, or can't run them now. */
export function noSwarmsText(slug: string | undefined): string {
  const m = machineBySlug(slug);
  const stuck = machineStuckText(slug);
  if (stuck) return `${stuck}.`;
  if (m?.state === "connecting") return `Still connecting to ${m.name}.`;
  if (m?.state !== "online") return `${machineName(slug)} is offline.`;
  return m.swarms === false ? `Swarms can't run on ${m.name} now: ade-core's log there says why.` : `Update Shepherd's core on ${m.name} to run swarms there.`;
}
/** A swarm on a machine out of reach: shown as it last was, and nothing can be done with it. */
export const swarmAway = (s: Swarm | undefined) => !!s && !isLocalSlug(s.machine) && machineBySlug(s.machine)?.state !== "online";
/** The machine an agent runs on. */
export const machineOf = (id: string): Machine | undefined => machineBySlug(agentById(id)?.machine);
const LOCAL_CAPS: MachineCaps = { reveal: true, openIn: true, pickers: true, clipboard: true };
const NO_CAPS: MachineCaps = { reveal: false, openIn: false, pickers: false, clipboard: false };
/** What an agent's machine lets this Mac do with its files: everything here, nothing for a remote one
 * (the core refuses those calls too; this only hides them). */
export function capsOf(id: string): MachineCaps {
  const a = agentById(id);
  if (!isRemote(a)) return LOCAL_CAPS;
  return machineBySlug(a!.machine)?.caps ?? NO_CAPS;
}
/** A remote agent whose machine is out of reach: dimmed, and nothing can be sent to it. */
export const agentOffline = (a: Agent | undefined) =>
  isRemote(a) && (a!.machineState === "offline" || machineBySlug(a!.machine)?.state !== "online");
export const hhmm = (ms: number) => {
  const d = new Date(ms);
  return `${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`;
};
/** A machine the hub has stopped trying: it refused this Mac, or its core can't talk to this
 * one's. Nothing will reconnect it by itself, so nothing should say so. undefined: it may come back. */
export function machineStuckText(slug: string | undefined): string | undefined {
  const m = machineBySlug(slug);
  if (m?.state === "revoked") return `${m.name} revoked this Mac`;
  if (m?.state === "incompatible") return `${m.name} needs an update`;
  return undefined;
}
/** "buildbox offline since 14:02" (or "buildbox connecting…", "buildbox revoked this Mac"): an
 * offline agent's tooltip. */
export function offlineText(a: Agent): string {
  const m = machineBySlug(a.machine);
  const name = m?.name ?? a.machine ?? "";
  const stuck = machineStuckText(a.machine);
  if (stuck) return stuck;
  if (m?.state === "connecting") return `${name} connecting…`;
  const at = m?.lastSeenMs ?? m?.since;
  return at ? `${name} offline since ${hhmm(at)}` : `${name} offline`;
}
/** An offline agent's static cue in place of a spinner: "Was working · buildbox offline since 14:02". */
export const offlineCue = (a: Agent) => (statusOf(a).busy ? `Was working · ${offlineText(a)}` : offlineText(a));
/** A remote call that found its machine out of reach (or slow): it says nothing about the thing asked. */
export const unreachableError = (e: unknown) => {
  const kind = (e as { kind?: string })?.kind;
  return kind === "machine_offline" || kind === "timeout";
};
/** What the app says for an error the core gives for a remote agent (`kind`), else its message.
 * `machine`: the machine asked, when there is no agent (New Agent's folder picker). */
export function errorText(e: unknown, id?: string, machine?: string): string {
  const err = e as { message?: string; kind?: string };
  // (A worktree's or an archived agent's id says its machine itself: "<machine>:<id>".)
  const slug = () => {
    const own = ownerOf(id!);
    return agentById(own)?.machine ?? (own.includes(":") ? own.slice(0, own.indexOf(":")) : machine);
  };
  const name = () => machineName(id ? slug() : machine);
  if (err.kind === "machine_offline") return `${name()} is offline`;
  if (err.kind === "timeout") return `${name()} didn't answer in time`;
  if (err.kind === "unknown_method") return `Update Shepherd on ${name()}`;
  if (err.kind === "too_large") return "It's too large to send to another machine";
  if (err.kind === "remote_unsupported") return "That works only for agents on this Mac";
  return err.message ?? String(e);
}
export async function refreshMachines() {
  try {
    machinesSig.set((await core.call<Machine[]>("machines.list")) ?? []);
  } catch {}
}
/** A pairing link's preview; rejects with the core's `kind` (link_invalid, link_expired). */
export const parsePairLink = (link: string) => core.call<PairPreview>("machines.parse", { link });
/** Pair with the machine a link names; rejects with the core's `kind` (§4.3 of the relay spec). */
export async function pairMachine(link: string): Promise<Machine> {
  const m = await core.call<Machine>("machines.pair", { link });
  machinesSig.update((l) => [...l.filter((x) => x.slug !== m.slug), m]);
  return m;
}
/** Remove a machine: it drops this Mac's key now, or (offline) once it is reachable again. */
export async function removeMachine(slug: string): Promise<{ removed: boolean; pending: boolean } | undefined> {
  const r = await run(tr("Couldn't remove the machine"), () => core.call<{ removed: boolean; pending: boolean }>("machines.remove", { slug }));
  if (r && !r.pending) machinesSig.update((l) => l.filter((m) => m.slug !== slug));
  else if (r) machinesSig.update((l) => l.map((m) => (m.slug === slug ? { ...m, state: "removing" } : m)));
  // Another machine of that name later isn't this one.
  const { [slug]: most, ...rest } = settings().swarmWorkers ?? {};
  if (r && most !== undefined) setSetting("swarmWorkers", rest);
  return r;
}
export const reconnectMachine = (slug: string) => run(tr("Couldn't reconnect"), () => core.call("machines.reconnect", { slug }));
export async function renameMachine(slug: string, name: string) {
  const m = await run(tr("Couldn't rename the machine"), () => core.call<Machine>("machines.rename", { slug, name }));
  if (m) machinesSig.update((l) => l.map((x) => (x.slug === slug ? m : x)));
}

// ---- your other Macs: this Mac as a machine they use (remote/mac-host.ts in the core) ------
const macsSig = signal<MacsSettings | null>(null);
export const macsSettings = () => macsSig();
const macPairedSig = signal<{ name: string; at: number } | null>(null);
/** The Mac that paired last, while the Pair a Mac sheet waits for it. */
export const macPaired = () => macPairedSig();
export async function refreshMacs() {
  try {
    macsSig.set(await core.call<MacsSettings>("macs.get"));
  } catch {}
}
/** Rejects with the core's words (a bad address, no token). */
export async function setMacs(p: { enabled?: boolean; endpoint?: string; useTls?: boolean; token?: string }) {
  macsSig.set(await core.call<MacsSettings>("macs.set", p));
}
export const pairMac = () => core.call<MacPairing>("macs.pair");
export async function removeMac(id: string) {
  const r = await run(tr("Couldn't remove the Mac"), () => core.call("macs.remove", { id }));
  if (r) await refreshMacs();
  return !!r;
}

// ---- phone: this Mac as a host an iPhone pairs with over the relay -------------------
// The core hosts the route and keeps the keys and the operator token; the app sets it up, shows
// the pairing QR code and lists the paired phones (remote/phone.ts in the core).
const phoneSig = signal<PhoneSettings | null>(null);
export const phoneSettings = () => phoneSig();
const phonePairedSig = signal<{ id: string; name: string; fingerprint: string; at: number } | null>(null);
/** The phone that paired last (the `phone.paired` event), while the Pair iPhone sheet waits for it. */
export const phonePaired = () => phonePairedSig();
export async function refreshPhone() {
  try {
    phoneSig.set(await core.call<PhoneSettings>("phone.get"));
  } catch {}
}
/** {endpoint?, useTls?, token?, enabled?}; rejects with the core's words (a bad address, no token). */
export async function setPhone(p: { endpoint?: string; useTls?: boolean; token?: string; enabled?: boolean }): Promise<PhoneSettings> {
  const r = await core.call<PhoneSettings>("phone.set", p);
  phoneSig.set(r);
  return r;
}
/** The push certificate: a .p12 and its password; or taken out. Rejects with the core's words. */
export async function setPushCert(p: { file: string; password: string } | { remove: true }) {
  phoneSig.set(await core.call<PhoneSettings>("phone.push", p));
}
export const testPush = () => core.call<{ sent: number }>("phone.push", { test: true });
export const pairPhone = () => core.call<PhonePairing>("phone.pair");
export async function removePhone(id: string) {
  const r = await run(tr("Couldn't remove the phone"), () => core.call("phone.remove", { id }));
  if (r) await refreshPhone();
  return !!r;
}

// ---- Alma's own phone app, answered by the core (core/src/alma) ----------------------
const almaSig = signal<AlmaSettings | null>(null);
export const almaSettings = () => almaSig();
export async function refreshAlma() {
  try {
    almaSig.set(await core.call<AlmaSettings>("alma.get"));
  } catch {}
}
/** Rejects with the core's words (a bad address, no relay). */
export async function setAlma(p: { enabled?: boolean; way?: AlmaSettings["way"]; address?: string; port?: number; relay?: string; key?: string }) {
  almaSig.set(await core.call<AlmaSettings>("alma.set", p));
}
export const pairAlma = () => core.call<AlmaPairing>("alma.pair");
/** A new code: every phone with the old one is cut off. */
export async function resetAlma() {
  almaSig.set(await core.call<AlmaSettings>("alma.reset"));
}

/** A remote machine's projects and recent folders, for New Agent there. */
export const projectsOn = (machine: string) => core.call<Array<{ path: string; name: string }>>("projects.list", { machine }).catch(() => []);
export const recentOn = (machine: string) => core.call<RecentFolder[]>("projects.recent", { machine }).catch(() => [] as RecentFolder[]);
/** Is `path` a folder on that machine (`~` allowed)? Its resolved path when it is. An offline
 * machine or no answer rejects: that says nothing about the folder. */
export const isDirOn = (machine: string, path: string) =>
  core.call<{ path: string; ok: boolean }>("fs.isDir", { machine, path }).catch((e) => {
    const kind = (e as { kind?: string })?.kind;
    if (kind === "machine_offline" || kind === "timeout") throw e;
    return { path, ok: false };
  });
/** The folders in one folder of a remote machine (New Agent's Browse…). */
export const listDirsOn = (machine: string, path: string) =>
  core.call<{ path: string; dirs: string[]; truncated: boolean }>("fs.listDirs", { machine, path });

/** Each remote machine's CLIs: its models, start modes and effort levels (they may differ from
 * this Mac's). Local ones stay in providerModels, providerModes and providerEfforts. */
export interface ProviderLists {
  models: Partial<Record<ProviderId, ModelList>>;
  modes: Partial<Record<ProviderId, ModeSet>>;
  efforts: Partial<Record<ProviderId, EffortChoice[]>>;
}
const machineListsSig = signal<Record<string, ProviderLists>>({});
export const machineLists = (machine: string | undefined): ProviderLists | undefined => (isLocalSlug(machine) ? undefined : machineListsSig()[machine!]);
export function loadMachineLists(machine: string, fresh = false) {
  if (isLocalSlug(machine)) return;
  const set = (patch: Partial<ProviderLists>) =>
    machineListsSig.update((m) => ({ ...m, [machine]: { ...(m[machine] ?? { models: {}, modes: {}, efforts: {} }), ...patch } }));
  core.call("providers.models", fresh ? { machine, fresh } : { machine }).then((models) => set({ models: models ?? {} }), () => {});
  core.call("providers.modes", { machine }).then((modes) => set({ modes: modes ?? {} }), () => {});
  core.call("providers.efforts", { machine }).then((efforts) => set({ efforts: efforts ?? {} }), () => {});
}
/** Each remote machine's installed CLIs (`clis.installed` there); undefined until asked, or when
 * its daemon can't say (older ones): then every CLI is offered and a start explains what's missing. */
const machineClisSig = signal<Record<string, CliInstall[] | null>>({});
const clisAsked = new Set<string>();
export function clisOn(machine: string): CliInstall[] | null | undefined {
  if (!clisAsked.has(machine) && untracked(() => machineBySlug(machine))?.state === "online") {
    clisAsked.add(machine);
    core.call<CliInstall[] | null>("clis.installed", { machine }).then(
      (l) => machineClisSig.update((m) => ({ ...m, [machine]: Array.isArray(l) ? l : null })),
      () => clisAsked.delete(machine),
    );
  }
  return machineClisSig()[machine];
}
/** The start modes a CLI offers on a machine. */
export const modesOn = (machine: string | undefined, p: ProviderId) => (isLocalSlug(machine) ? providerModes()[p] : machineLists(machine)?.modes[p]);

// ---- the sidebar: workspaces (repos) to narrow it to, and sections by time -------------
/** The repo an agent belongs to: its worktree's repo, else its folder. */
/** A pull request of the repo `cwd` is in, fetched as a local branch (for New Agent's worktree). */
export const pullRequestBranch = (cwd: string, pr: string, machine?: string) =>
  run("Couldn't check out the pull request", () =>
    core.call<{ branch: string; number: number; title?: string; existing: boolean; note?: string }>("worktrees.pullRequest", isLocalSlug(machine) ? { cwd, pr } : { cwd, pr, machine }),
  );

/** Scratch agents are one workspace ("Scratch"), however many folders they have. On another
 * machine the key starts with its slug: the same path on two machines is two workspaces. */
export const repoKey = (a: Agent) => onMachine(a.machine, a.worktree?.repo ?? (a.scratch ? "scratch:" : realFolder(a)));
/** The folder an agent is in by its real path: a link to it and the folder itself are one. */
export const realFolder = (a: Agent) => a.realCwd ?? a.cwd;
/** A key kept from before (a preference), when it went through a link: what it is called now. */
const keyNow = (key: string) => {
  const a = agents().find((x) => x.realCwd && x.role !== "bot" && onMachine(x.machine, x.cwd) === key);
  return a ? repoKey(a) : (recentProjects().find((p) => p.path === key)?.real ?? key);
};
/** A worktree's workspace, as `repoKey` names its agents'. */
export const worktreeKey = (w: Worktree) => onMachine(w.machine, w.repo);
const onMachine = (machine: string | undefined, path: string) => (isLocalSlug(machine) ? path : `${machine}:${path}`);

/** "Turn Into Project": the scratch folder becomes a project where it is, with a git repository. */
export async function promoteScratch(a: Agent) {
  const r = await run("Couldn't turn it into a project", () => core.call<{ path: string; name: string; git: boolean }>("projects.promote", { path: a.cwd, machine: isRemote(a) ? a.machine : undefined }));
  if (!r) return;
  refreshProjects();
  toast(r.git ? `“${r.name}” is now a project, with a new git repository` : `“${r.name}” is now a project`);
}
const workspaceSel = signal<string | null>(null);
/** The chosen workspace while some agent is in it; else All, so a filter never hides everything. */
export const selectedWorkspace = computed(() => {
  const ws = workspaceSel() && keyNow(workspaceSel()!);
  // Kept while an agent or one of ADE's worktrees is in it: a kept worktree stays reachable.
  return ws && (agents().some((a) => a.role !== "bot" && repoKey(a) === ws) || worktreeList().some((w) => worktreeKey(w) === ws)) ? ws : null;
});
// The day the sections measure from: checked every minute, so "Today" rolls over at midnight.
const dayStart = () => {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};
const today = signal(dayStart());
setInterval(() => {
  const t = dayStart();
  if (t !== today()) today.set(t);
}, 60_000);
export function setWorkspace(key: string | null) {
  workspaceSel.set(key);
  core.call("prefs.set", { workspace: key }).catch(() => {});
}
/** A project chosen in the sidebar: the chat follows, to an agent there that needs the user, else the one last
 * open there. Neither: it stays (opening another would mark what it said as read). So does Shepherd's own
 * chat, a map, or a message being written to a new agent. */
export function chooseWorkspace(key: string | null) {
  setWorkspace(key);
  untracked(() => {
    const a = selected();
    if (!key || !a || a.blank || a.role === "bot" || archSig() || repoKey(a) === key) return;
    const there = (x: Agent | undefined) => !!x && x.role !== "bot" && repoKey(x) === key;
    const next = timeSections().needs.find(there) ?? lastVisited(TRAIL_MAX).find(there);
    if (next) select(next.id);
  });
}
/** The workspace a folder is, by any path to it. */
export const placeKey = (path: string, machine?: string) => keyNow(onMachine(machine, path));
/** The repos agents work in, most recent first, for the workspace chips. */
let workspaceKeys = "";
let workspaceOrder: string[] = [];
export const workspaces = computed(() => {
  const m = new Map<string, { key: string; name: string; activityMs: number; attention: number; machine?: string }>();
  for (const a of agents()) {
    if (a.role === "bot") continue;
    const key = repoKey(a);
    const w = m.get(key) ?? { key, name: a.worktree?.repoName ?? a.project, activityMs: 0, attention: 0, machine: isRemote(a) ? a.machine : undefined };
    // Reached both by a link and by its own path: called as the folder itself is, whoever worked last.
    if (!a.worktree && a.cwd === placeOf(key).path) w.name = a.project;
    w.activityMs = Math.max(w.activityMs, a.activityMs);
    // (Shepherd's workers are under its threads, which say so themselves.)
    if (needsUser(a) && !(workersApart() && isManagedAgent(a) && !a.pinned)) w.attention++;
    m.set(key, w);
  }
  // A repo with only a kept worktree left: its chip stays, as selectedWorkspace keeps it chosen.
  for (const t of worktreeList()) {
    const key = worktreeKey(t);
    if (!m.has(key)) m.set(key, { key, name: t.repoName, activityMs: t.createdMs, attention: 0, machine: isRemote(t) ? t.machine : undefined });
  }
  // Most recent first, but only re-sorted when a repo comes or goes: chips don't shuffle
  // under the pointer while agents work.
  const keys = [...m.keys()].sort().join("\n");
  if (keys !== workspaceKeys) {
    workspaceKeys = keys;
    workspaceOrder = [...m.values()].sort((a, b) => b.activityMs - a.activityMs).map((w) => w.key);
  }
  return workspaceOrder.map((k) => m.get(k)!);
});

// ---- a workspace's architecture (lib/arch.ts holds the maps) -----------------------
/** A key's folder, and its machine when that isn't this Mac. */
export const placeOf = (key: string): { path: string; machine?: string } => (key.startsWith("/") || key.startsWith("~") || !key.includes(":") ? { path: key } : { machine: key.slice(0, key.indexOf(":")), path: key.slice(key.indexOf(":") + 1) });
const mappable = (key: string) => !!key && !key.startsWith("scratch:") && !placeOf(key).path.startsWith("scratch:");
/** The workspaces that can have a map: No Project's scratch folders can't. */
export const mapped = computed(() => workspaces().filter((w) => mappable(w.key)));

/** Now, ticking each second while any agent works (for live durations). */
const clockNow = signal(Date.now());
export const clock = () => clockNow();
setInterval(() => {
  if (agents().some((a) => a.state === "working" || a.state === "starting")) clockNow.set(Date.now());
}, 1000);

export type TimeKey = "needs" | "pinned" | "working" | "today" | "yesterday" | "week" | "older" | "shepherd";
export const TIME_TITLES: Record<TimeKey, string> = {
  needs: "Needs You",
  pinned: "Pinned",
  working: "Working",
  today: "Today",
  yesterday: "Yesterday",
  week: "Previous 7 Days",
  older: "Older",
  shepherd: "Shepherd's Workers",
};
export const TIME_ORDER: TimeKey[] = ["needs", "pinned", "working", "today", "yesterday", "week", "older", "shepherd"];
/** The sections shown open; the rest are folded (see FoldKey). */
export const OPEN_SECTIONS: TimeKey[] = ["needs", "pinned", "working", "today", "yesterday"];

/** The agents the sidebar lists: the chosen workspace's, matching the search. */
const listedAgents = computed(() => {
  const q = filter().trim().toLowerCase();
  const ws = selectedWorkspace();
  const sel = selectedId();
  return agents().filter((a) => a.role !== "bot" && !unlisted(a, sel) && matches(a, q) && (!ws || repoKey(a) === ws));
});

/** A new session no one has written to stays out of the sidebar, except while it is open, needs
 * you, has words in its field not sent yet, or has a message on its way. */
function unlisted(a: Agent, sel: string | null) {
  return !!a.blank && a.id !== sel && !draftOf(a.id).trim() && !attachmentsOf(a.id).length && sectionOf(a) !== "needs" && !pendingSendsOf(a.id).length;
}

/** The open agent when its turn ends: its row stays in Working until another is opened (or it needs the user),
 * so it doesn't move away from who is reading it, nor the rows and numbers under it. `since`: its place there. */
const staysSig = signal<{ id: string; since: number } | null>(null);

/** Agents in the chosen workspace: what needs you, what works, then the rest by when it last moved. */
export const timeSections = computed(() => bySection(listedAgents()));

/** A paired machine the sidebar has to say something about (offline with agents listed, revoked,
 * out of date, its herdr-core down): one quiet line each over the list. A machine that is fine
 * says nothing; its agents carry its name instead. */
export interface MachineNote {
  slug: string;
  name: string;
  state: Machine["state"];
  lastSeenMs?: number;
}
export const machineNotes = computed<MachineNote[]>(() => {
  const listed = new Set(listedAgents().filter(isRemote).map((a) => a.machine!));
  return machines()
    .filter((m) => m.slug !== "local")
    .filter((m) => m.state === "revoked" || m.state === "incompatible" || (listed.has(m.slug) && (m.state !== "online" || m.hcConnected === false)))
    .map((m) => ({ slug: m.slug, name: machineName(m.slug), state: m.state, lastSeenMs: m.lastSeenMs }));
});

/** The folded groups at the list's end: Shepherd's workers, and what last moved over a week ago. */
export type FoldKey = "shepherd" | "earlier";
const foldOpenSig = signal<Record<FoldKey, boolean>>({ shepherd: false, earlier: false });
export const foldOpen = (k: FoldKey) => foldOpenSig()[k];
export const setFoldOpen = (k: FoldKey, open: boolean) => foldOpenSig.update((m) => ({ ...m, [k]: open }));
/** What a folded group shows: all of it open; folded, only the agent selected (or its coordinator). */
export const foldShown = (k: FoldKey, list: Agent[]) => (foldOpen(k) ? list : list.filter((a) => a.id === selectedId() || swarmWorkers(a).some((w) => w.id === selectedId())));
/** Workers that need the user, shown though their swarm is folded; the row counts the others. */
const FOLDED_ASKS = 2;
/** The rows under a coordinator's: its workers; folded, only the one selected and the first that need the user. */
export function nestedShown(a: Agent): Agent[] {
  const team = swarmWorkers(a);
  if (!team.length || swarmUnfolded(swarmOf(a)!)) return team;
  const asks = team.filter((w) => sectionOf(w) === "needs").slice(0, FOLDED_ASKS);
  return team.filter((w) => w.id === selectedId() || w.id === justLeft() || asks.includes(w));
}

function noteStays(was: Agent | undefined, now: Agent) {
  if (now.id !== untracked(selectedId)) return;
  if (isBusy(was?.state) && (now.state === "idle" || now.state === "done")) staysSig.set({ id: now.id, since: was!.workingSinceMs ?? was!.activityMs });
  else if (untracked(staysSig)?.id === now.id && now.state !== "idle" && now.state !== "done") staysSig.set(null);
}

function bySection(list: Agent[]): Record<TimeKey, Agent[]> {
  const t0 = today();
  const day = 86_400_000;
  const stays = staysSig();
  const out: Record<TimeKey, Agent[]> = { needs: [], pinned: [], working: [], today: [], yesterday: [], week: [], older: [], shepherd: [] };
  // A swarm's workers are drawn under their coordinator, where it is listed.
  const listed = new Set(list.map((a) => a.id));
  for (const a of list) {
    const lead = workerIn(a)?.coordinator;
    if (lead && listed.has(lead)) continue;
    const own = rowSection(a);
    const s = stays?.id === a.id && own !== "needs" && own !== "ended" ? "working" : own;
    // Shepherd's own (dispatched, or handed over): its business, folded together, unless pinned.
    if (isManagedAgent(a) && !a.pinned) {
      out.shepherd.push(a);
      continue;
    }
    // A worktree's setup and servers are terminals, not agents at work: they sort by time,
    // except a setup that failed, which needs you.
    if ((s === "needs" || s === "working") && (!a.role || (s === "needs" && a.role === "setup"))) {
      // A pinned agent stays in Pinned while it works; only needing you moves it.
      if (s === "working" && a.pinned) out.pinned.push(a);
      else out[s].push(a);
    } else if (a.pinned) out.pinned.push(a);
    else if (a.activityMs >= t0) out.today.push(a);
    else if (a.activityMs >= t0 - day) out.yesterday.push(a);
    else if (a.activityMs >= t0 - 7 * day) out.week.push(a);
    else out.older.push(a);
  }
  // A row at work keeps its place until its turn ends: by when the turn started (the newest on
  // top), not by its last write, which would swap two working agents as each one writes.
  // A swarm at work too: by when it started, whoever of it works now.
  const steady = (a: Agent) => {
    if (rowSection(a) !== "working") return stays?.id === a.id ? stays.since : a.activityMs;
    if (leadsSwarm(a) && swarmOf(a)?.status !== "done") return swarmOf(a)?.createdMs ?? a.activityMs;
    return a.workingSinceMs ?? a.waitsFor?.sinceMs ?? a.activityMs;
  };
  out.working.sort((a, b) => steady(b) - steady(a));
  out.pinned.sort((a, b) => steady(b) - steady(a));
  out.shepherd.sort((a, b) => steady(b) - steady(a));
  return out;
}

/** Shepherd's workers are listed beside its chat, by project; only without Shepherd are they here. */
export const workersApart = () => !!botAgent();

/** The worktrees of the chosen workspace (all of them under All), to see and tidy those no agent uses. */
export const workspaceWorktrees = computed(() => {
  const ws = selectedWorkspace();
  return worktreeList().filter((w) => !ws || worktreeKey(w) === ws);
});

/** The agents in the order the sidebar shows them. */
export function sidebarOrder(): Agent[] {
  const bot = botRowAgent();
  const s = timeSections();
  // As it shows: the open sections, then what of each folded group shows.
  const rows = [...OPEN_SECTIONS.flatMap((k) => s[k]), ...foldShown("earlier", [...s.week, ...s.older]), ...(workersApart() ? [] : foldShown("shepherd", s.shepherd))];
  return [...(bot ? [bot] : []), ...rows.flatMap((a) => [a, ...nestedShown(a)])];
}

// ---- the personal bot -----------------------------------------------------
/** A thread's kind: a bot from before threads has none, and is the General thread. */
export const threadKind = (a: Agent | undefined) => a?.thread?.kind ?? "general";
/** The bot: its main chat (the General thread), a Claude Code agent in ~/.ade/bot that dispatches and
 * watches the others. Routines and Today's "Ask" go to it. */
export const botAgent = computed(() => {
  const bots = agents().filter((a) => a.role === "bot" && threadKind(a) === "general");
  return bots.find((a) => a.state !== "ended") ?? bots[0];
});
/** Shepherd's threads: the main chat first, then the latest active. */
export const botThreads = computed(() => {
  const general = botAgent();
  const rest = agents()
    .filter((a) => a.role === "bot" && a !== general)
    .sort((x, y) => y.activityMs - x.activityMs);
  return general ? [general, ...rest] : rest;
});
/** The agent a chat names by its id or its first characters. A leader on another machine writes them as they are there,
 * without that machine in front. */
export const agentCalled = (id: string): Agent | undefined =>
  id ? (agentById(id) ?? agents().find((a) => a.id.startsWith(id)) ?? (id.includes(":") ? undefined : agents().find((a) => isRemote(a) && a.id.slice(a.id.indexOf(":") + 1).startsWith(id)))) : undefined;
/** Shepherd's workers (dispatched, or handed over), but a swarm's own: its coordinator answers for it. */
export const allWorkers = computed(() => agents().filter((a) => !a.role && a.provider !== "shell" && isManagedAgent(a) && !workerIn(a)));
/** Whose each worker is, for all threads at once: every row of the sidebar asks. A worker answers to
 * the thread its news goes to: its project's, else the one that started it, else the main chat (work
 * with no project). A topic also has those it started in a project. */
const workIndex = computed(() => {
  const all = botThreads();
  const byId = new Map(all.map((t) => [t.id, t]));
  // (One of the same name on another machine is another project.)
  const byProject = new Map(all.filter((t) => threadKind(t) === "project").map((t) => [rulesProject(t) ?? "", t]));
  const home = new Map<string, Agent>();
  const workers = new Map<string, Agent[]>();
  const put = (t: Agent, a: Agent) => {
    const l = workers.get(t.id);
    if (l) l.push(a);
    else workers.set(t.id, [a]);
  };
  for (const a of allWorkers()) {
    const project = projectOf(a);
    const by = a.by ? byId.get(a.by) : undefined;
    const t = (project ? ((isRemote(a) ? byProject.get(`${a.machine}:${project}`) : undefined) ?? byProject.get(project)) : undefined) ?? by ?? all[0];
    if (!t) continue;
    home.set(a.id, t);
    put(t, a);
    if (by && by !== t && threadKind(by) === "custom") put(by, a);
  }
  return { home, workers };
});
export const threadOf = (a: Agent): Agent | undefined => workIndex().home.get(a.id);
/** A thread's workers. */
export const workersOf = (t: Agent | undefined): Agent[] => (t && workIndex().workers.get(t.id)) || [];
const workFacts = (a: Agent) => ({ tree: worktreeById(a.worktree?.id), pr: a.worktree ? pullRequestOf(a.id) : undefined });
/** One that looked something up for a thread and has told it: its answer in the chat leads to it. (Not one that asks.) */
const putAway = (a: Agent) => !!a.look?.done && !a.pinned && !["needs", "error"].includes(standingOf(a)) && a.state !== "working";
const workGroups = computed(() => new Map([...workIndex().workers].map(([id, list]) => [id, groupWork(list.filter((a) => !putAway(a)), workFacts)] as const)));
const NO_WORK = groupWork([], workFacts);
/** A thread's workers by what comes next about them. */
export const workOf = (t: Agent | undefined) => (t && workGroups().get(t.id)) || NO_WORK;
export const workerLine = (a: Agent) => workLine(a, workFacts(a).tree, workFacts(a).pr);
export const workerGroup = (a: Agent) => workGroup(a, workFacts(a).tree, workFacts(a).pr);
/** A thread itself waits on the user: its CLI asks or failed, or its last reply asks them to decide. */
export const threadAsks = (t: Agent) => asksUser(t);
/** What of a thread needs the user: itself, its workers that ask or failed, and rules suggested for its project. */
export const needsIn = (t: Agent) => (threadAsks(t) ? 1 : 0) + workOf(t).needs.length + (ruleAsks().some((r) => r.thread?.id === t.id) ? 1 : 0);
/** Who waits for the user anywhere, as the Work pane beside the main chat counts them, and any other agent that asks
 * or failed. (Not the main chat itself: it is right there.) */
export const needsAnywhere = computed((): Agent[] => {
  const main = botAgent()?.id;
  return agents().filter((a) => a.id !== main && !agentOffline(a) && (a.role === "bot" ? threadAsks(a) : needsUser(a)));
});
/** What the Work pane beside a thread has under Needs you: beside the main chat, everyone's, each once. */
export function needsBeside(t: Agent | undefined): number {
  if (!t) return 0;
  if (threadKind(t) !== "general") return needsIn(t);
  const all = botThreads();
  return new Set(all.flatMap((x) => workOf(x).needs.map((a) => a.id))).size + all.filter((x) => x !== t && threadAsks(x)).length + ruleAsks().length;
}

// ---- Shepherd's threads in the sidebar -----------------------------------------------------------
const threadsOpenSig = signal(true);
export const threadsOpen = () => threadsOpenSig();
export const setThreadsOpen = (on: boolean) => threadsOpenSig.set(on);
const allThreadsSig = signal(false);
export const allThreadsShown = () => allThreadsSig();
export const setAllThreadsShown = (on: boolean) => allThreadsSig.set(on);
/** How many show at rest: the latest, and any other that has something to say. */
const THREADS_AT_REST = 6;
/** The rows under Shepherd's own (the main chat): projects, then topics, each by name so a row
 * keeps its place while its thread works. Under a thread, the worker of its that is open (`main`:
 * under Shepherd's own). Folded: only the one open. */
export const threadRows = computed((): { rows: { thread: Agent; worker?: Agent }[]; main?: Agent; more: number; total: number } => {
  const [general, ...all] = botThreads();
  const sel = selectedId();
  const worker = (id: string | null) => (id ? allWorkers().find((a) => a.id === id && !a.pinned) : undefined);
  const open = worker(sel) ?? worker(justLeft());
  const home = open && threadOf(open);
  const loud = (t: Agent) => t.id === sel || t === home || t.unread || statusOf(t).busy || needsIn(t) > 0;
  const folded = !threadsOpenSig();
  const kept = folded ? all.filter((t) => t.id === sel || t === home) : allThreadsSig() ? all : all.filter((t, i) => i < THREADS_AT_REST || loud(t));
  const rank = (t: Agent) => (threadKind(t) === "project" ? 0 : 1);
  const rows = [...kept].sort((x, y) => rank(x) - rank(y) || x.title.localeCompare(y.title) || (x.id < y.id ? -1 : 1));
  return {
    rows: rows.map((thread) => ({ thread, ...(thread === home && open ? { worker: open } : {}) })),
    ...(open && home === general ? { main: open } : {}),
    more: folded ? 0 : all.length - kept.length,
    total: all.length,
  };
});
/** Shepherd's own row: the main chat. */
export const botRowAgent = botAgent;
/** What the folded threads hide: how many need the user, or that one has a reply they haven't read. */
export const foldedCue = computed((): number | "unread" | undefined => {
  if (threadsOpenSig()) return undefined;
  const shown = new Set(threadRows().rows.map((r) => r.thread.id));
  const rest = botThreads().slice(1).filter((t) => !shown.has(t.id));
  return rest.filter((t) => needsIn(t) > 0).length || (rest.some((t) => t.unread) ? "unread" : undefined);
});
/** Its title where threads are named: the main chat is Shepherd itself. */
export const threadTitle = (a: Agent) => (threadKind(a) === "general" ? "Shepherd" : a.title);

/** A new thread, opened. A workspace's folder (`project`) makes (or opens) that project's thread;
 * so does a name that is one of the user's projects; anything else, a thread on that topic. */
export async function createThread(title: string, project?: string, machine?: string) {
  const a = await run("Couldn't make the thread", () => core.call<Agent>("threads.create", project ? { project, ...(machine ? { machine } : {}) } : { title: title.trim() || undefined }));
  if (!a) return;
  putAgent(a);
  select(a.id);
  return a;
}

/** The agents Shepherd's replies may name (its workers), as id and title: the same array while
 * none comes, goes or is renamed. */
let workerSig = "";
let workerList: { id: string; title: string }[] = [];
export const workerNames = computed(() => {
  const list = agents().filter((a) => a.role !== "bot").map((a) => ({ id: a.id, title: a.title }));
  const sig = list.map((w) => `${w.id}\u0000${w.title}`).join("\n");
  if (sig !== workerSig) {
    workerSig = sig;
    workerList = list;
  }
  return workerList;
});

// ---- agents handed over to Shepherd ("托管") ----------------------------------------------------
// Shepherd follows one as its own worker (its project's thread is told, made if there is none, and
// gets its news) until the user writes to it again. The Mac's core keeps which.
const managedSig = signal<ReadonlySet<string>>(new Set());
/** Workers Shepherd dispatched that the user took over. */
const releasedSig = signal<ReadonlySet<string>>(new Set());
/** Shepherd's: handed over, or a worker it dispatched that the user hasn't taken over. */
export const isManaged = (id: string) => isManagedAgent(agentsById()[id], id);
/** The same, for an agent as given (a notification's, before the store has it). */
export function isManagedAgent(a: Agent | undefined, id = a?.id ?? ""): boolean {
  if (releasedSig().has(id) && !managedSig().has(id)) return false;
  if (managedSig().has(id)) return true;
  return !!(a?.managed || a?.dispatched);
}
const setManaged = (d: { ids?: string[]; released?: string[] } | string[]) => {
  const x = Array.isArray(d) ? { ids: d } : d;
  batch(() => {
    if (Array.isArray(x.ids)) managedSig.set(new Set(x.ids));
    if (Array.isArray(x.released)) releasedSig.set(new Set(x.released));
  });
};
export async function handOver(id: string) {
  const a = agentsById()[id];
  if (!a) return;
  managedSig.update((s) => new Set([...s, id]));
  releasedSig.update((s) => new Set([...s].filter((x) => x !== id)));
  const r = await run("Couldn't hand it over to Shepherd", () => core.call<{ project?: string }>("agents.handOver", { id, view: isRemote(a) ? a : undefined }));
  if (r === undefined) managedSig.update((s) => new Set([...s].filter((x) => x !== id)));
  else toast(r.project ? `Handed over to Shepherd · #${r.project} reports on it` : "Handed over to Shepherd");
}
export function takeBack(id: string, say = false) {
  if (!untracked(() => isManaged(id))) return;
  const a = untracked(agentsById)[id];
  managedSig.update((s) => new Set([...s].filter((x) => x !== id)));
  if (a?.dispatched || a?.managed) releasedSig.update((s) => new Set([...s, id]));
  core.call("agents.release", { id }).catch(() => {});
  if (say) toast("You took it over from Shepherd");
}

/** Chats read while a pane shows them (the worker opened beside Shepherd's chat), closed after. */
export function followChats(ids: readonly string[]) {
  for (const id of ids) {
    if (followed.has(id)) continue;
    followed.add(id);
    // Opened again even when held: a chat closed meanwhile wasn't kept current.
    if (!chatOpening.has(id) && id !== untracked(selectedId)) void openChat(id);
  }
  for (const id of [...followed]) {
    if (ids.includes(id)) continue;
    followed.delete(id);
    letGo(id);
  }
}

/** Where the Inbox's composer sends: a thread picked with "#", or the one a reply quotes (with
 * its text; `bubble` is that bubble's key). Null: the Inbox's own agent. */
export type InboxTarget = { id: string; title: string; quote?: string; bubble?: string; decision?: string };
const inboxTargetSig = signal<InboxTarget | null>(null);
export const inboxTarget = () => inboxTargetSig();
export const setInboxTarget = (t: InboxTarget | null) => inboxTargetSig.set(t);

/** What the draft in a thread's own chat answers: set when a reply is taken back to edit. */
const replyQuotes = signal<Record<string, string>>({});
export const replyQuoteOf = (id: string) => replyQuotes()[id];
export const setReplyQuote = (id: string, quote: string | undefined) =>
  replyQuotes.update(({ [id]: _, ...rest }) => (quote ? { ...rest, [id]: quote } : rest));
/** A sent or queued message's text for its composer: in a Shepherd thread the quote it answers goes
 * back to the reply bar (unless another is there), and only the user's words into the field. */
/** `text` as the user wrote it, when it was sent translated: their words, with its files' paths. */
export function asWritten(text: string, was?: { original: string }): string {
  if (!was) return text;
  const said = splitAttached(text).text;
  return was.original + (text.startsWith(said) ? text.slice(said.length) : "");
}
function backToDraft(id: string, text: string, images = false, was?: { original: string }): string {
  const a = untracked(agentsById)[id];
  // Sent translated: the user's own words come back, not the translation.
  const own = (t: string) => asWritten(t, was);
  if (a?.role !== "bot") return own(text);
  const said = splitQuote(text, images);
  const inbox = threadKind(a) === "general";
  if (!said.quote || (inbox ? untracked(inboxTargetSig) : untracked(replyQuotes)[id])) return own(text);
  if (inbox) setInboxTarget({ id, title: "Shepherd", quote: said.quote });
  else setReplyQuote(id, said.quote);
  return own(said.text);
}

// ---- the Inbox's decisions: replies asking the user to choose, marked until read ---------------
// Read by the user (here or on a phone) or by the bot (`ade decisions read`); the core keeps which.
const decisionsReadSig = signal<Record<string, number>>({});
export const isDecisionRead = (key: string) => (decisionsReadSig()[key] ?? 0) > 0;
/** As marked: above 0 read, below 0 put back by the user, 0 not marked. */
export const decisionSetTo = (key: string) => decisionsReadSig()[key] ?? 0;
export function markDecision(key: string, read: boolean) {
  decisionsReadSig.update((m) => ({ ...m, [key]: read ? Date.now() : -Date.now() }));
  core.call<Record<string, number>>("inbox.markDecision", { key, read }).then((m) => m && decisionsReadSig.set(m), () => {});
}
/** The decisions the Inbox shows unread, by thread (the Inbox keeps it current). */
const openDecisionsSig = signal<Record<string, string[]>>({});
export const openDecisions = () => openDecisionsSig();
export const setOpenDecisions = (m: Record<string, string[]>) => openDecisionsSig.set(m);
/** The user answered in a thread: the decision quoted, else the thread's only open one, is read.
 * (With several open and none quoted, the bot marks the one it was.) */
export const decisionMarks = () => decisionsReadSig();
export function answeredIn(thread: string, quoted?: string) {
  if (quoted) return markDecision(quoted, true);
  const open = untracked(openDecisionsSig)[thread] ?? [];
  if (open.length === 1) markDecision(open[0], true);
}

/** Archive a thread (never the Inbox), as an agent is archived (⌘Z brings it back); the Inbox
 * shows if it was the one open. */
export async function archiveThread(id: string) {
  const general = botAgent();
  if (!general || general.id === id) return;
  if (selectedId() === id) select(general.id);
  await archiveAgent(id, "threads.archive");
}

/** Start the bot (or resume it) and open it. */
export const botStarting = signal(false);
export async function startBot() {
  if (botStarting()) return;
  botStarting.set(true);
  try {
    const a = await run("Couldn't start the bot", () => core.call<Agent>("bot.ensure"));
    if (!a) return;
    putAgent(a);
    select(a.id);
  } finally {
    botStarting.set(false);
  }
}

// ---- ⌘1–⌘9: the first nine agents in the sidebar ---------------------------------
/** ⌘ held a moment (alone): the sidebar shows each agent's number. */
const cmdHeldSig = signal(false);
export const isCmdHeld = () => cmdHeldSig();
let cmdTimer: number | undefined;
/** ⌘ went down alone (`true`) or up, or anything else happened (`false`). The numbers show only
 * after a short hold, so ⌘C and the like never flash them. */
export function setCmdDown(down: boolean) {
  clearTimeout(cmdTimer);
  cmdTimer = undefined;
  if (!down) return cmdHeldSig.set(false);
  cmdTimer = setTimeout(() => cmdHeldSig.set(true), CMD_HOLD_MS);
}
const CMD_HOLD_MS = 300;
/** An agent's number in the sidebar (1–9), or 0 past the ninth. */
export function agentNumberOf(id: string): number {
  const i = sidebarOrder().findIndex((a) => a.id === id);
  return i >= 0 && i < 9 ? i + 1 : 0;
}
/** ⌘n: the sidebar's nth agent. */
export function selectNumber(n: number) {
  const a = sidebarOrder()[n - 1];
  if (!a) return;
  closeSettings();
  select(a.id);
}

/** Moves the selection to the next or previous agent in sidebar order, through Shepherd's threads. */
export function selectAdjacent(delta: 1 | -1) {
  const t = threadRows();
  const under = [...(t.main ? [t.main] : []), ...t.rows.flatMap((r) => [r.thread, ...(r.worker ? [r.worker] : [])])];
  const all = sidebarOrder();
  const order = botRowAgent() ? [all[0], ...under, ...all.slice(1)] : all;
  if (!order.length) return;
  const i = order.findIndex((a) => a.id === selectedId());
  // From a selection the list doesn't show, ↓ starts at the top and ↑ at the bottom.
  const next = i < 0 ? order[delta > 0 ? 0 : order.length - 1] : order[(i + delta + order.length) % order.length];
  closeSettings();
  select(next.id);
}

// ---- commands ------------------------------------------------------------

/** `id`: the agent it was for, so an offline machine is named in the toast. */
async function run<T>(what: string, fn: () => Promise<T>, id?: string, machine?: string): Promise<T | undefined> {
  try {
    return await fn();
  } catch (e) {
    toast(`${what}: ${errorText(e, id, machine)}`, "error");
    return undefined;
  }
}

export async function createAgent(p: {
  provider: ProviderId;
  cwd: string;
  prompt?: string;
  model?: string;
  mode?: string;
  /** A reasoning effort level id; `fast`: Codex's fast service tier. */
  effort?: string;
  fast?: boolean;
  worktree?: { branch?: string; base?: string };
  /** No project: the core makes a scratch folder (`cwd` is ignored). */
  scratch?: boolean;
  /** Another machine's slug: it starts there (`cwd` is a path on that machine). */
  machine?: string;
  /** Files attached on the start page, as paths: the first message carries them. */
  images?: string[];
  /** And the ones its text names by path. */
  files?: string[];
}, o: { select?: boolean; failure?: string } = {}) {
  const a = await run(o.failure ?? "Couldn't start the agent", () => core.call<Agent>("agents.create", isLocalSlug(p.machine) ? { ...p, machine: undefined } : p), undefined, p.machine);
  if (!a) return undefined;
  putAgent(a);
  if (o.select !== false) select(a.id);
  return a;
}

// ---- queued messages ------------------------------------------------------
// A message sent while the agent works waits in ADE's queue (the core holds it, so it survives a
// restart), shown dimmed as "Queued" with Edit, Send Now and Remove. The core sends each one when
// the agent rests.

const NO_QUEUE: QueuedMessage[] = [];
export const queuedOf = (id: string) => agentsById()[id]?.queued ?? NO_QUEUE;

// ---- messages on their way ------------------------------------------------------------------
// A message shows in the chat the moment it is sent, as a bubble of its own, and the agent shows as
// working: the core first takes a snapshot of the files (for Undo Turn) and the CLI then writes the
// message to its transcript, which can take a second or more. The transcript's own row takes the
// bubble's place when it comes: the first user row after where the chat ended when it was sent,
// whatever its text (a CLI may rewrite it; an image may have none).

/** `after`: the chat's last item when it was sent ("" for an empty chat; undefined when the chat
 * showed a window around an old message, where its row is found by its text instead). */
/** A message shown as on its way; `failed`: it never reached the CLI (why), kept with Retry. */
export type PendingSend = { key: string; text: string; images: number; paths: string[]; after?: string; ms: number; failed?: string; mid?: string; answered?: boolean };
const pendingSends = signal<Record<string, PendingSend[]>>({});
// (One empty list: who keeps what they made of it sees that nothing changed.)
const NO_SENDS: PendingSend[] = [];
/** One of Shepherd's threads is in a turn whose reply isn't whole yet. (Not while a message of the user's is
 * on its way: the turn before it is over, and its reply stays the card it is.) */
export const inTurn = (id: string) => {
  const st = agentsById()[id]?.state;
  return (st === "working" || st === "starting") && !isSending(id) && !pendingSendsOf(id).some((p) => !p.failed);
};
export const pendingSendsOf = (id: string) => pendingSends()[id] ?? NO_SENDS;
/** Those still on their way (not the ones that failed). */
export const inFlightSendsOf = (id: string) => pendingSendsOf(id).filter((p) => !p.failed);
/** Sends still on their way to the core, per agent: another message waits behind them. */
const sendsInFlight = signal<Record<string, number>>({});
export const isSending = (id: string) => (sendsInFlight()[id] ?? 0) > 0;
const bumpSending = (id: string, by: 1 | -1) =>
  sendsInFlight.update((m) => {
    const n = (m[id] ?? 0) + by;
    const { [id]: _, ...rest } = m;
    return n > 0 ? { ...m, [id]: n } : rest;
  });
/** A Stop pressed while a send was on its way: it goes once the core has sent it. */
/** Whether one of the messages being sent then got there. */
const stopAfterSend = new Map<string, boolean>();
let pendingKeys = 0;
/** A message's own id (`mid`): sent again under it (Retry, or Send once more after a failure), the
 * core sends it only if the first one never reached it, as when a slow link gave out before the
 * answer came. `after`, `ms`: where and when it was first sent, to find its row by. */
interface FirstSend { mid: string; after?: string; ms: number }
export const hex16 = () => Array.from({ length: 16 }, () => Math.floor(Math.random() * 16).toString(16)).join("");
/** Sends that failed with no answer, by agent and content: the same message sent again soon is that one. */
const lostSends = new Map<string, FirstSend & { lostMs: number }>();
const LOST_FOR_MS = 5 * 60_000;
const lostKey = (id: string, text: string, paths: string[]) => JSON.stringify([id, text, paths]);
function takeLost(id: string, text: string, paths: string[]): FirstSend | undefined {
  const k = lostKey(id, text, paths);
  const l = lostSends.get(k);
  lostSends.delete(k);
  return l && Date.now() - l.lostMs < LOST_FOR_MS ? l : undefined;
}
/** Remembers one that failed, unless its row is in the chat (it got there). Not a command or a
 * shell line: they have no row to say so, and a second /compact is meant. */
function noteLost(id: string, text: string, paths: string[], first: FirstSend) {
  if (/^[/!]/.test(text)) return;
  lostSends.set(lostKey(id, text, paths), { ...first, lostMs: Date.now() });
  forgetArrived(id);
}
/** Failed sends whose row the chat now shows are over: the same words again are a new message. */
function forgetArrived(id: string) {
  if (!lostSends.size) return;
  const items = untracked(chats)[id] ?? [];
  for (const [k, l] of lostSends) {
    const [agent, text, paths] = JSON.parse(k) as [string, string, string[]];
    if (agent !== id) continue;
    const at = l.after === "" ? 0 : l.after === undefined ? 0 : items.findIndex((it) => it.id === l.after) + 1;
    // Its place isn't held: the latest rows, by when they were written (clocks a minute apart).
    const since = at > 0 || l.after === "" ? items.slice(at) : items.slice(-12).filter((it) => !(Date.parse(it.ts ?? "") < l.ms - 60_000));
    if (since.some((it) => it.kind === "user" && !isBoardItem(it) && saysIt(it, text, paths.length))) lostSends.delete(k);
  }
}

const oneSpaced = (t: string) => t.replace(/\s+/g, " ").trim();
/** A row has this message's own words, all of them: "Yes" isn't "Yesterday's log too", and two replies
 * to one bubble start with the same quote. With files, only their paths may follow; files alone: a row
 * with as many and no words of its own. */
function saysIt(it: Extract<ChatItem, { kind: "user" }>, text: string, files: number): boolean {
  const words = oneSpaced(text);
  const row = oneSpaced(it.text);
  if (words && row === words) return true;
  if (!files || !row.startsWith(words)) return false;
  const rest = row.slice(words.length);
  if (words && !rest.startsWith(" ")) return false;
  const more = splitAttached(rest.replace(/\[Image #\d+\]/g, "").trim());
  return !more.text && (!!words || (it.images ?? 0) + more.files.length >= files);
}
/** A row by its id and time: Antigravity numbers a new conversation's (/clear) from the start again. */
export const rowKey = (it: ChatItem) => `${it.id} ${(it as { ts?: string }).ts ?? ""}`;
/** The rows (rowKey) that were a message's, by agent: not taken for another of the same words later. */
const takenRows = new Map<string, Set<string>>();
export const takenRowsOf = (id: string): ReadonlySet<string> | undefined => takenRows.get(id);
/** Which pending sends the chat's rows now show, and the rows that show them. A row is one message's:
 * first by its words, those on their way before those that failed; then one on its way takes the first
 * row left after its place, whatever its text (a CLI may rewrite it). One that failed never does: that
 * row is a later message's, and this one would be gone unsent. `taken`: rows matched before. */
export function matchSends(pending: readonly PendingSend[], items: readonly ChatItem[], taken?: ReadonlySet<string>): { done: Set<string>; rows: Set<string> } {
  const done = new Set<string>();
  const rows = new Set<string>();
  if (!pending.length) return { done, rows };
  const index = new Map(items.map((it, i) => [it.id, i]));
  const find = (p: PendingSend, byWords: boolean) => {
    const from = p.after === "" ? 0 : p.after !== undefined && index.has(p.after) ? index.get(p.after)! + 1 : -1;
    let hit: ChatItem | undefined;
    if (from >= 0) {
      for (let i = from; i < items.length && !hit; i++) {
        const it = items[i];
        if (it.kind === "user" && !isBoardItem(it) && !rows.has(it.id) && !taken?.has(rowKey(it)) && (!byWords || saysIt(it, p.text, p.paths.length))) hit = it;
      }
    } else if (byWords) {
      // Its place is not in the window held: the latest rows, by text (or by images, with none).
      for (let i = items.length - 1; i >= 0 && i >= items.length - 12 && !hit; i--) {
        const it = items[i];
        if (it.kind !== "user" || rows.has(it.id) || taken?.has(rowKey(it))) continue;
        // Older than the send: an earlier message of the same words ("continue"), not this one.
        const ms = it.ts ? Date.parse(it.ts) : NaN;
        if (ms < p.ms - 5000) continue;
        if (saysIt(it, p.text, p.paths.length)) hit = it;
      }
    }
    if (!hit) return;
    done.add(p.key);
    rows.add(hit.id);
  };
  const going = pending.filter((p) => !p.failed);
  for (const p of going) find(p, true);
  for (const p of pending) if (p.failed) find(p, true);
  for (const p of going) if (!done.has(p.key)) find(p, false);
  return { done, rows };
}
function dropPending(id: string, keys: Set<string> | string) {
  const gone = typeof keys === "string" ? new Set([keys]) : keys;
  pendingSends.update((m) => {
    if (!m[id]) return m;
    const l = m[id].filter((p) => !gone.has(p.key));
    const { [id]: _, ...rest } = m;
    return l.length ? { ...m, [id]: l } : rest;
  });
}
/** Pending sends the chat now shows, let go (after each update of its rows). */
function prunePending(id: string) {
  forgetArrived(id);
  const l = untracked(pendingSends)[id];
  if (!l?.length) return;
  const items = untracked(chats)[id] ?? [];
  const { done, rows } = matchSends(l, items, takenRows.get(id));
  if (!done.size) return;
  takenRows.set(id, new Set([...(takenRows.get(id) ?? []), ...items.filter((it) => rows.has(it.id)).map(rowKey)]));
  // It got there after all: the same words again are a new message.
  for (const p of l) if (done.has(p.key)) lostSends.delete(lostKey(id, p.text, p.paths));
  dropPending(id, done);
}
/** A message shown in the chat as on its way (sent, or handed on from the queue). */
function addPending(id: string, text: string, paths: string[], first?: FirstSend) {
  const key = `send:${++pendingKeys}`;
  const items = untracked(chats)[id] ?? [];
  const after = laterCount(id) > 0 ? undefined : items.length ? items[items.length - 1].id : "";
  pendingSends.update((m) => ({ ...m, [id]: [...(m[id] ?? []), { key, text, images: paths.length, paths, after, ms: Date.now(), ...first }] }));
  watchShown(id, key);
  return key;
}
/** Never gone unseen: if the transcript doesn't show it in a minute, it stays, marked as not sent. But a CLI
 * at work holds a message in its own queue until the step under way ends, however long that takes, and only
 * then writes it down: it is lost only once the agent has rested and it still isn't there. (Called lost
 * sooner, a Retry sent it twice.) */
function watchShown(id: string, key: string, rested = false, ms = 60_000) {
  setTimeout(() => {
    if (!untracked(pendingSends)[id]?.some((p) => p.key === key && !p.failed)) return;
    // (The core's own state, not one held here for the send.)
    const a = coreAgents[id];
    if (a && (a.state === "working" || a.state === "starting" || a.state === "blocked" || a.firstWaiting || a.machineState)) return watchShown(id, key, false, 5_000);
    // Just at rest: its last rows may still be read.
    if (!rested) return watchShown(id, key, true, 5_000);
    failPending(id, key, "It didn't show up in the conversation.");
  }, ms);
}
/** A message that didn't get through: kept where it was, with Retry, Edit and Remove. */
function failPending(id: string, key: string, why: string) {
  pendingSends.update((m) => (m[id]?.some((p) => p.key === key && !p.failed) ? { ...m, [id]: m[id].map((p) => (p.key === key ? { ...p, failed: why } : p)) } : m));
}
/** Sent once the CLI had it, yet no turn came of it: looked at again a little later. */
function checkDelivered(id: string, key: string, hold: string) {
  setTimeout(() => {
    if (!untracked(pendingSends)[id]?.some((p) => p.key === key && !p.failed)) return;
    // The core's own state: the send's own "working" hold must not count as the CLI taking it.
    const a = coreAgents[id];
    // Still starting, or woken from a snooze with the message waiting for its CLI: not yet.
    if (a && a.state !== "working" && a.state !== "starting" && !a.firstWaiting && !a.prompt) {
      dropPick(id, hold);
      failPending(id, key, `${a.providerLabel ?? "The agent"} didn't take it.`);
    } else checkDelivered(id, key, hold);
  }, 12_000);
}
/** Retry, Edit or Remove a message that didn't get through. */
export async function retryUnsent(id: string, key: string, how: "retry" | "edit" | "remove") {
  const p = pendingSendsOf(id).find((x) => x.key === key);
  if (!p) return;
  const was = untracked(() => originalOf(id, key));
  dropPending(id, key);
  // One the core did send, that the CLI didn't take, is a new message; else it is the same one.
  if (how === "retry") {
    if (!p.answered && p.mid) lostSends.set(lostKey(id, p.text, p.paths), { mid: p.mid, after: p.after, ms: p.ms, lostMs: Date.now() });
    const r = await sendMessage(id, p.text, p.paths);
    // Not even queued (the agent had started working): its bubble again, unless its row came.
    if (r === undefined && !untracked(pendingSends)[id]?.some((x) => x.failed && x.text === p.text)) {
      pendingSends.update((m) => ({ ...m, [id]: [...(m[id] ?? []), p] }));
      prunePending(id);
    }
  } else if (how === "edit") {
    const before = draftOf(id).trim();
    const text = backToDraft(id, p.text, p.paths.length > 0, was);
    setDraft(id, before ? `${before}\n${text}` : text);
    focusComposer();
  }
}

/** Antigravity's plan waits for its answer, on its card or put aside, with its input open. */
export const planWaits = (a: Agent | undefined) => a?.provider === "agy" && (a.state === "blocked" || a.state === "done") && /^Approve plan\b/i.test(a.statusMsg ?? "");

/** `steer`: a word to one of Shepherd's workers from the pane beside its chat; it stays Shepherd's. */
export async function sendMessage(id: string, text: string, images: string[] = [], o: { steer?: boolean } = {}) {
  // The user writing to an agent takes it back from Shepherd.
  if (!o.steer) takeBack(id);
  // A slash command goes now: the CLI handles it at once or queues it itself. Anything else waits
  // while the agent works, behind messages already waiting, or behind one still on its way.
  const a = agentsById()[id];
  const command = text.startsWith("/");
  const again = takeLost(id, text, images);
  // (A waiting plan's reply doesn't queue: what waits there waits for the plan too.)
  if ((a?.state === "working" || (a?.queued?.length ?? 0) > 0 || isSending(id)) && !command && !planWaits(a)) {
    void reopenLatest(id);
    return queueMessage(id, text, images, again);
  }
  const mid = again?.mid ?? hex16();
  // Shown at once: not a command (its row is kept quiet), nor Claude Code's or Pi's !shell line
  // (their transcripts keep it as a command or a shell row of its own).
  let key: string | undefined;
  const hold = holdName("state");
  if (!command && !((a?.provider === "claude" || a?.provider === "pi") && text.startsWith("!")) && (text.trim() || images.length)) {
    // (Sent once already: a failed bubble of the same message gives way to this one.)
    if (again) dropPending(id, new Set((untracked(pendingSends)[id] ?? []).filter((p) => p.mid === mid).map((p) => p.key)));
    key = addPending(id, text, images, again ? { mid, after: again.after, ms: again.ms } : ({ mid } as FirstSend));
    const turn = a?.turn;
    holdPick(id, hold, { state: "working" }, (x) => (x.state !== "idle" && x.state !== "done" ? true : x.turn !== turn), 15_000);
  }
  bumpSending(id, 1);
  // herdr-core holds a message while a draft typed in the terminal is unfinished; say so.
  const slow = setTimeout(() => toast("Still sending: anything typed in the terminal holds it until it's sent or cleared.", "hint"), 4000);
  try {
    // Sent from a window around an old message: back to the end, where the reply will come.
    void reopenLatest(id);
    const r = await run("Couldn't send", () => core.call("agents.send", { id, text, images, mid }), id);
    if (r !== undefined && stopAfterSend.has(id)) stopAfterSend.set(id, true);
    if (r === undefined) {
      const p = key ? untracked(pendingSends)[id]?.find((x) => x.key === key) : undefined;
      // (No bubble any more: its row came meanwhile, so it did get there.)
      if (p) noteLost(id, text, images, { mid, after: p.after, ms: p.ms });
      // Kept, marked as not sent (the error is in the toast): a message is never just gone.
      if (key) failPending(id, key, "Couldn't send it.");
      dropPick(id, hold);
    } else if ((r as { queued?: boolean; key?: string } | null)?.queued || (r as { key?: string } | null)?.key) {
      // The core queued it behind a message still waiting for the CLI (one that woke it): its queue shows it.
      if (key) dropPending(id, key);
      dropPick(id, hold);
    } else if (key) {
      pendingSends.update((m) => (m[id] ? { ...m, [id]: m[id].map((p) => (p.key === key ? { ...p, answered: true } : p)) } : m));
      // The first one had got there: its row may be in the chat already.
      if ((r as { already?: boolean } | null)?.already) prunePending(id);
      checkDelivered(id, key, hold);
    }
    return r;
  } finally {
    clearTimeout(slow);
    bumpSending(id, -1);
    // Stop was pressed while it was on its way: now there is a turn to stop, unless nothing went.
    const went = stopAfterSend.get(id);
    if (went !== undefined && !isSending(id)) {
      stopAfterSend.delete(id);
      if (!went && untracked(agentsById)[id]?.state !== "working") endStopping(id);
      else {
        const stop = markStopping(id, 12_000);
        // (Pressed again meanwhile: that one stops it.)
        setTimeout(() => (!stops.has(id) || stops.get(id) === stop) && void pressStop(id), 300);
      }
    }
  }
}

/** Into ADE's queue, on the list at once (dimmed, Queued) under a key of its own until the core
 * gives it its own; that row's actions wait for that key. */
/** Queues `text` behind the turn under way (Codex's and Pi's /model, which they refuse mid-turn). */
export const queueText = (id: string, text: string) => queueMessage(id, text, []);
async function queueMessage(id: string, text: string, images: string[], again?: FirstSend) {
  const mid = again?.mid ?? hex16();
  const after = again ? again.after : laterCount(id) > 0 ? undefined : (untracked(chats)[id]?.at(-1)?.id ?? "");
  const temp: QueuedMessage = { key: `local:${++pendingKeys}`, text, images, ms: Date.now() };
  const local = holdName(`queue:${temp.key}`);
  const add = (entry: QueuedMessage) => (x: Agent) => ({ queued: (x.queued ?? []).some((q) => q.key === entry.key) ? x.queued : [...(x.queued ?? []), entry] });
  holdPick(id, local, add(temp), () => false, 15_000);
  const r = await run("Couldn't queue the message", () => core.call<{ key?: string; already?: boolean } | null>("agents.queue", { id, text, images, mid }), id);
  dropPick(id, local);
  if (r === undefined) noteLost(id, text, images, { mid, after, ms: again?.ms ?? temp.ms });
  // It had got there the first time (sent, or queued and perhaps sent on since): the chat has it.
  if (r?.already) return r;
  if (r?.key) {
    const real = { ...temp, key: r.key };
    holdPick(id, holdName(`queue:${r.key}`), add(real), (x) => (x.queued ?? []).some((q) => q.key === r.key));
  }
  return r;
}

/** Queued messages the user took off the list (Edit, Remove, Send Now): not shown again as sent
 * on when they leave it. */
const takenQueued = new Set<string>();
/** Told when a queued message was taken back before it went. */
export const onTakenBack = new Set<(id: string, text: string) => void>();
/** A queued message taken off the list at once (Edit, Remove, Send Now); back on it if the core
 * couldn't. */
async function takeQueued<T>(id: string, key: string, failure: string, call: () => Promise<T>): Promise<T | undefined> {
  if (key.startsWith("local:") || !(agentsById()[id]?.queued ?? []).some((q) => q.key === key)) return undefined;
  takenQueued.add(key);
  const hold = holdName(`queued:${key}`);
  holdPick(id, hold, (x) => ({ queued: (x.queued ?? []).filter((q) => q.key !== key) }), (x) => !(x.queued ?? []).some((q) => q.key === key));
  const r = await run(failure, call, id);
  if (r === undefined) {
    takenQueued.delete(key);
    dropPick(id, hold);
  }
  return r;
}
/** Take a queued message back into the composer to change it: there at once, from the row's own
 * text; taken back out (if left as it was) when the core couldn't, or had sent it already. */
export async function editQueued(id: string, key: string) {
  const m = (agentsById()[id]?.queued ?? []).find((q) => q.key === key);
  if (!m || key.startsWith("local:")) return;
  const before = draftOf(id);
  const quoteBefore = replyQuoteOf(id), targetBefore = untracked(inboxTargetSig);
  const text = backToDraft(id, m.text, false, untracked(() => originalOf(id, key)));
  const composed = before.trim() ? `${before.trim()}\n${text}` : text;
  setDraft(id, composed);
  focusComposer();
  const r = await takeQueued(id, key, "Couldn't edit the message", () => core.call<QueuedMessage | null>("agents.unqueue", { id, key }));
  if (r) return onTakenBack.forEach((f) => f(id, m.text));
  if (draftOf(id) === composed) {
    setDraft(id, before);
    if (text !== m.text) {
      setReplyQuote(id, quoteBefore);
      if (untracked(inboxTargetSig)?.id === id) setInboxTarget(targetBefore);
    }
  }
  if (r === null) toast("That message was already sent.", "hint");
}
export async function removeQueued(id: string, key: string) {
  const m = (agentsById()[id]?.queued ?? []).find((q) => q.key === key);
  const r = await takeQueued(id, key, "Couldn't remove the message", () => core.call<QueuedMessage | null>("agents.unqueue", { id, key }));
  // (Null: it had gone already.)
  if (r && m) onTakenBack.forEach((f) => f(id, m.text));
  return r;
}
/** Send it now: into the CLI's own queue, which runs it after the current turn; shown as on its
 * way until the transcript has it. */
export async function sendQueuedNow(id: string, key: string) {
  const m = (agentsById()[id]?.queued ?? []).find((q) => q.key === key);
  const r = await takeQueued(id, key, "Couldn't send", () => core.call("agents.sendQueued", { id, key }));
  if (r !== undefined && m) addPending(id, m.text, m.images);
  return r;
}
/** Queued messages the core sent on by itself (the turn ended): shown as on their way. */
function notePassedOn(id: string, before: readonly QueuedMessage[] | undefined, after: readonly QueuedMessage[] | undefined) {
  if (!before?.length) return;
  for (const q of before) {
    if ((after ?? []).some((x) => x.key === q.key)) continue;
    if (takenQueued.delete(q.key)) continue;
    addPending(id, q.text, q.images);
  }
}

/** ⇧⇥ in a Claude Code or Pi agent's own box: the next permission mode or thinking level, then
 * the one its screen shows now. */
/** Mode changes go one at a time per agent: each starts from where the last one left the CLI. */
const modeChains = new Map<string, Promise<unknown>>();
function inModeOrder<T>(id: string, fn: () => Promise<T>): Promise<T> {
  const next = (modeChains.get(id) ?? Promise.resolve()).then(fn, fn);
  modeChains.set(id, next.catch(() => {}));
  return next;
}
/** The modes each agent has been seen in: a guess at the next one skips those its session never
 * showed (Auto, Bypass where they are off). */
const modesSeen = new Map<string, Set<string>>();
function noteMode(a: Agent) {
  if (!a.modeLabel) return;
  const set = modesSeen.get(a.id) ?? new Set<string>();
  set.add(a.modeLabel);
  modesSeen.set(a.id, set);
}
export async function cycleMode(id: string) {
  // The next one in its cycle, shown at once once the cycle is known (every mode in it seen); the
  // screen says where it really went.
  const a = agentsById()[id];
  const seen = modesSeen.get(id);
  const cycle = (a ? RUNNING_MODES[a.provider] ?? [] : []).filter((m) => seen?.has(m));
  const at = a?.modeLabel ? cycle.indexOf(a.modeLabel) : -1;
  const guess = at >= 0 && cycle.length >= 2 && (seen?.size ?? 0) >= (RUNNING_MODES[a!.provider]?.length ?? 99) ? cycle[(at + 1) % cycle.length] : undefined;
  const hold = holdName("mode");
  if (guess) holdPick(id, hold, { modeLabel: guess }, (x) => x.modeLabel === guess);
  const r = await inModeOrder(id, () => run("Couldn't change the mode", () => core.call<{ mode?: string }>("agents.cycleMode", { id }), id));
  if (!r) return dropPick(id, hold);
  if (r.mode && r.mode !== guess) {
    dropPick(id, hold);
    patchAgent(id, { modeLabel: r.mode });
  }
  if (r.mode) noteMode({ ...a!, modeLabel: r.mode });
  if (!guess) toast(r.mode ? `Now ${r.mode}` : "Mode changed. See the terminal for which.");
}
/** A running CLI's mode, chosen by name: shown at once while the core steps ⇧⇥ through its
 * cycle to it; the core's word again if it can't get there. */
export async function setMode(id: string, mode: string) {
  const hold = holdName("mode");
  holdPick(id, hold, { modeLabel: mode }, (a) => a.modeLabel === mode, 20_000, true);
  const r = await inModeOrder(id, () => run("Couldn't change the mode", () => core.call<{ mode?: string; queued?: boolean; confirming?: boolean }>("agents.setMode", { id, mode }), id));
  // Codex's "Enable full access?" comes up as its card: the button shows the level once it's taken.
  if (r?.confirming) {
    dropPick(id, hold);
    return;
  }
  // Codex takes /permissions once its turn is over: it waits in the queue, and the button keeps
  // what the CLI runs now.
  if (r?.queued) {
    dropPick(id, hold);
    toast(`Switches to ${mode} after this turn`);
    return;
  }
  if (r?.mode === mode) return landed(id, hold);
  dropPick(id, hold);
  if (r?.mode) patchAgent(id, { modeLabel: r.mode });
}
/** Each agent as the core last said it. What shows (`agentsById`) is this with the picks still held
 * over it, so a hold that ends (agreed, timed out, dropped on an error) shows the core's own value,
 * never a guess made when the button was pressed. */
const coreAgents: Record<string, Agent> = {};
/** The agent shown again from the core's word and the holds left. */
function showAgent(id: string) {
  const c = coreAgents[id];
  if (!c) return;
  agentsById.update((m) => (m[id] ? { ...m, [id]: sameAgent(m[id], withPicks(c)) } : m));
}
/** An agent the core just handed back (made, forked, restored): kept and shown. */
function putAgent(a: Agent) {
  coreAgents[a.id] = a;
  agentsById.update((m) => ({ ...m, [a.id]: withPicks(a) }));
}
/** What a route just reported about an agent: the core's word, shown before its next update. */
const patchAgent = (id: string, patch: Partial<Agent>) => {
  if (coreAgents[id]) {
    coreAgents[id] = { ...coreAgents[id], ...patch };
    showAgent(id);
  } else agentsById.update((m) => (m[id] ? { ...m, [id]: { ...m[id], ...patch } } : m));
};
/** A pick the user just made (an effort, a mode, a queued message): shown at once, and held over the
 * core's updates until they agree with it or `ms` pass. A patch may be a function of the core's
 * agent, to add or take one item of a list rather than replace it. */
type Hold = { patch: Partial<Agent> | ((a: Agent) => Partial<Agent>); agrees: (a: Agent) => boolean; until: number; ms: number; under?: boolean };
const held = new Map<string, Hold>();
let holdSeq = 0;
/** A name for a hold of its own (one call's), so another call's drop leaves it. */
const holdName = (what: string) => `${what}#${++holdSeq}`;
/** `under`: its call is still on its way, until `landed`. Agreeing before then says nothing: back to what the
 * core still has (A, B, A), B is yet to come. */
function holdPick(id: string, what: string, patch: Hold["patch"], agrees: (a: Agent) => boolean, ms = 8000, under = false) {
  // A newer pick of the same kind replaces an older one still held (Set, then Clear: Clear shows,
  // though it already agrees with a core that hasn't caught up with Set). Steps (a function) stack.
  if (typeof patch !== "function") {
    const kind = `${id}\n${what.split("#")[0]}#`;
    for (const [key, h] of held) if (key.startsWith(kind) && typeof h.patch !== "function") held.delete(key);
  }
  held.set(`${id}\n${what}`, { patch, agrees, until: Date.now() + (under ? 60_000 : ms), ms, under });
  if (coreAgents[id]) showAgent(id);
  else agentsById.update((m) => (m[id] ? { ...m, [id]: { ...m[id], ...(typeof patch === "function" ? patch(m[id]) : patch) } } : m));
  // When it runs out with no update to show it: the core's value comes back by itself.
  setTimeout(() => showAgent(id), ms + 20);
}
function landed(id: string, what: string) {
  const h = held.get(`${id}\n${what}`);
  if (!h) return;
  h.under = false;
  // The core has a moment from now to say it, however long the call took.
  h.until = Date.now() + h.ms;
  setTimeout(() => showAgent(id), h.ms + 20);
  showAgent(id);
}
function dropPick(id: string, what: string) {
  if (held.delete(`${id}\n${what}`)) showAgent(id);
}
/** Every hold on an agent let go (it was archived or removed). */
function dropPicksOf(id: string) {
  for (const key of [...held.keys()]) if (key.startsWith(`${id}\n`)) held.delete(key);
}
/** An agent from the core with the picks still held over it. */
function withPicks(a: Agent): Agent {
  // Another machine's agent handed over to Shepherd (which this Mac keeps): its turns report to
  // Shepherd, not to the sidebar's unread dot.
  if (a.unread && isRemote(a) && untracked(managedSig).has(a.id)) a = { ...a, unread: false };
  if (!held.size) return a;
  let out = a;
  for (const [key, h] of held) {
    if (!key.startsWith(`${a.id}\n`)) continue;
    if (Date.now() > h.until || (!h.under && h.agrees(a))) held.delete(key);
    else out = { ...out, ...(typeof h.patch === "function" ? h.patch(out) : h.patch) };
  }
  return out;
}
/** The model, by /model while the agent rests (Claude Code, Codex, Pi, Antigravity): the footer names it at once. */
export async function pickModel(id: string, model: string, label: string) {
  const hold = holdName("model");
  holdPick(id, hold, { modelChoice: { id: model, label } }, (a) => a.modelChoice?.id?.toLowerCase() === model.toLowerCase(), 8000, true);
  try {
    await core.call("agents.send", { id, text: `/model ${model}`, images: [] });
    landed(id, hold);
  } catch (e) {
    dropPick(id, hold);
    toast(`Couldn't change the model: ${errorText(e, id)}`, "error");
  }
}
/** The effort: Claude Code's by /effort (which it also keeps as its default for new sessions),
 * Codex's by /model <slug> --reasoning=<level> (queued while a turn runs), Antigravity's by /effort. */
export async function setEffort(id: string, effort: string) {
  const hold = holdName("effort");
  holdPick(id, hold, { effort }, (a) => a.effort === effort, 8000, true);
  // Antigravity takes it while it works, for its next turn.
  const later = untracked(() => agentsById()[id]?.provider === "agy" && agentsById()[id]?.state === "working");
  const r = await run("Couldn't change the effort", () => core.call<{ effort?: string; queued?: boolean } | null>("agents.setEffort", { id, effort }), id);
  if (r === undefined) {
    dropPick(id, hold);
    return;
  }
  if (r?.queued) {
    dropPick(id, hold);
    toast(`Switches to ${effortLabel(effort)} after this turn`);
    return;
  }
  landed(id, hold);
  // Said once the CLI has it, never before an error.
  if (r?.effort && r.effort !== effort) {
    dropPick(id, hold);
    patchAgent(id, { effort: r.effort });
    toast(`Now ${effortLabel(r.effort)}`);
  } else toast(later ? `Switches to ${effortLabel(effort)} after this turn` : `Now ${effortLabel(effort)}`);
}
/** /goal: set one (the agent starts on it), clear it, or (Codex) pause and resume it. */
/** Goal changes on their way, per agent: a second press waits for nothing and does nothing. */
const goalBusy = new Set<string>();
export async function setGoal(id: string, action: "set" | "clear" | "pause" | "resume", text?: string) {
  // Busy with one already: null (not an error, which is undefined).
  if (goalBusy.has(id)) return null;
  const prev = agentsById()[id]?.goal;
  const hold = holdName("goal");
  // Shown at once; the CLI takes it a moment later.
  const next: Agent["goal"] =
    action === "set" ? { text: text ?? "", status: "active" } : action === "clear" ? undefined : prev && { ...prev, status: action === "pause" ? "paused" : "active" };
  const same = (g: Agent["goal"]) => (next ? g?.text === next.text && g?.status === next.status : !g);
  holdPick(id, hold, { goal: next }, (a) => same(a.goal), 15_000);
  goalBusy.add(id);
  try {
    const r = await run("Couldn't change the goal", () => core.call<{ goal?: Agent["goal"] | null }>("agents.goal", { id, action, text }), id);
    if (!r) {
      dropPick(id, hold);
      return undefined;
    }
    if (!same(r.goal ?? undefined)) {
      dropPick(id, hold);
      patchAgent(id, { goal: r.goal ?? undefined });
    }
    return r;
  } finally {
    goalBusy.delete(id);
  }
}
/** Codex's /stop: its background terminals end, now or once its turn is over. */
export async function stopShells(id: string) {
  const r = await run("Couldn't stop the background terminals", () => core.call<{ queued?: boolean }>("agents.stopShells", { id }), id);
  if (r?.queued) toast("Stops the background terminals after this turn");
}
/** Codex's Plan mode, on or off. */
export async function setPlan(id: string, on: boolean) {
  const hold = holdName("plan");
  holdPick(id, hold, { plan: on }, (a) => !!a.plan === on, 12_000);
  const r = await run("Couldn't change Plan mode", () => core.call<{ plan?: boolean }>("agents.setPlan", { id, on }), id);
  if (!r || !!r.plan !== on) {
    dropPick(id, hold);
    if (r) patchAgent(id, { plan: !!r.plan });
  }
}
/** The modes a running CLI's ⇧⇥ goes through, as its screen names them (core's modeOnScreen).
 * Claude Code's cycle has Auto (and Bypass) only where enabled: those not there say so when picked. */
export const RUNNING_MODES: Partial<Record<string, string[]>> = {
  claude: ["Manual", "Accept edits", "Plan", "Auto", "Bypass permissions"],
  // (Always proceed only at its start.)
  agy: ["Request review", "Plan", "Auto", "Accept edits"],
  pi: ["Thinking off", "Minimal", "Low", "Medium", "High", "Xhigh", "Max"],
};
/** The CLIs whose mode ⇧⇥ cycles in place. */
export const cyclesMode = (a: { provider: string; state: string }) => (a.provider === "claude" || a.provider === "pi" || a.provider === "agy") && a.state !== "ended";
/** The CLIs that can go back to before one of your messages: Claude Code (its /rewind, which asks what
 * to restore), Pi (/tree) and Antigravity (/rewind), whose files stay as they are. */
export const goesBack = (a: { provider: string; state: string } | undefined) => !!a && (a.provider === "claude" || a.provider === "pi" || a.provider === "agy") && a.state !== "ended";

/** Answer a prompt card. `option` lets the core re-read an arrow menu before moving. */
/** Presses a prompt option's keys; `text`, for a row that takes a typed answer, follows with Return.
 * `card`: the one it answers, so that the core refuses when another is up by now. */
export const pressKeys = (id: string, keys: string[], option?: string, text?: string, card?: { id?: string; question: string } | null) =>
  run("Couldn't answer", () => core.call("agents.keys", { id, keys, option, text, question: card?.question, ask: card?.id }), id);
// ---- whole tool outputs (a chat row carries the first 4,000 characters) -------
const fullOutputs = signal<Record<string, string>>({});
export const fullOutputOf = (agent: string, item: string): string | undefined => fullOutputs()[`${agent}\n${item}`];
export async function loadFullOutput(agent: string, item: string): Promise<string | undefined> {
  const r = await run("Couldn't load the output", () => core.call<{ text: string; kept: boolean }>("chat.output", { id: agent, item }), agent);
  if (r && !r.kept) {
    toast("This output is too old to keep in full. The terminal view still has it.", "error");
    return undefined;
  }
  // Keep the last dozen loaded: each can be megabytes.
  if (r) fullOutputs.update((m) => Object.fromEntries([...Object.entries(m).filter(([k]) => k !== `${agent}\n${item}`), [`${agent}\n${item}`, r.text]].slice(-12)));
  return r?.text;
}
// ---- sub-agent chats (a sheet over the chat) ------------------------------
// The sheet shows one sub-agent's own chat, read-only; a sub-agent it started opens on top of it,
// with breadcrumbs back. Each chat is held under its core key ("<agent>/sub/<ref>") like any chat.
export interface SubSheetEntry {
  key: string;
  ref: string;
  title: string;
  sub: SubHeader;
}
const subSheet = signal<{ agent: string; stack: SubSheetEntry[] } | null>(null);
export const subSheetState = () => subSheet();
/** The agent a chat belongs to: a sub-agent chat's key starts with it. */
export const ownerOf = (chatId: string) => chatId.split("/sub/")[0];
const subOpening = new Set<string>();

/** Open the sub-agent behind `ref`; from inside the sheet (`from` a sub-agent chat's key) it goes on
 * top, with a breadcrumb back; from the agent's own chat it starts the sheet afresh. */
export async function openSubagent(from: string, ref: string) {
  const agent = ownerOf(from);
  const key = `${agent}/sub/${ref}`;
  if (subOpening.has(key)) return;
  subOpening.add(key);
  try {
    const r = await run("Couldn't open the sub-agent", () => core.call<{ key: string; items: ChatItem[]; more: number; title: string; sub: SubHeader }>("chat.subagent", { id: agent, ref }), agent);
    if (!r) return;
    // The user moved to another agent while it opened: its sheet would land over the wrong chat.
    if (selectedId() !== agent) {
      core.call("chat.subagent.close", { key: r.key }).catch(() => {});
      return;
    }
    const entry: SubSheetEntry = { key: r.key, ref, title: r.title, sub: r.sub };
    const was = subSheet();
    const nested = from !== agent && was?.agent === agent;
    // A fresh sheet: whatever the old one held is let go.
    const keep = nested ? was!.stack.slice(0, Math.max(0, was!.stack.findIndex((e) => e.key === from)) + 1) : [];
    const drop = (was?.stack ?? []).filter((e) => !keep.some((k) => k.key === e.key) && e.key !== r.key).map((e) => e.key);
    batch(() => {
      chats.update((c) => ({ ...c, [r.key]: r.items }));
      chatMore.update((m) => ({ ...m, [r.key]: r.more }));
      subSheet.set({ agent, stack: [...keep.filter((e) => e.key !== r.key), entry] });
    });
    releaseSubChats(drop);
  } finally {
    subOpening.delete(key);
  }
}

/** Back to the breadcrumb at `index`: the chats above it close. */
export function subSheetBack(index: number) {
  const s = subSheet();
  if (!s || index >= s.stack.length - 1) return;
  subSheet.set({ ...s, stack: s.stack.slice(0, index + 1) });
  releaseSubChats(s.stack.slice(index + 1).map((e) => e.key));
}

export function closeSubSheet() {
  const s = subSheet();
  if (!s) return;
  subSheet.set(null);
  releaseSubChats(s.stack.map((e) => e.key));
}

function releaseSubChats(keys: string[]) {
  if (!keys.length) return;
  for (const key of keys) core.call("chat.subagent.close", { key }).catch(() => {});
  // After the sheet has let go of their rows: dropping them as it re-renders tears rows down twice.
  setTimeout(() => dropChats(keys.filter((k) => !subSheet()?.stack.some((e) => e.key === k))), 0);
}

/** The page before the items the sheet holds. */
export async function loadEarlierSub(key: string): Promise<void> {
  if (!earlierCount(key) || loadingEarlier.has(key)) return;
  loadingEarlier.add(key);
  try {
    const before = chatOf(key)[0]?.id;
    const r = await run("Couldn't load earlier messages", () => core.call<{ items: ChatItem[]; more: number }>("chat.subagent.page", { key, before }), key);
    if (!r) return;
    batch(() => {
      chats.update((c) => ({ ...c, [key]: [...r.items, ...(c[key] ?? [])] }));
      chatMore.update((m) => ({ ...m, [key]: r.more }));
    });
  } finally {
    loadingEarlier.delete(key);
  }
}

export const putFile = (id: string, name: string, data: string) =>
  run("Couldn't attach the file", () => core.call<{ path: string }>("agents.put", { id, name, data }), id);
/** Agents being stopped: Stop shows it at once, and a second press (a second Escape, which Claude
 * Code may take for something else) waits until the CLI has stopped or 3 s pass. */
const stoppingSig = signal<Record<string, true>>({});
export const isStopping = (id: string) => !!stoppingSig()[id];
/** Each one's own timer: an earlier Stop's never ends a later one. */
const stops = new Map<string, { timer: ReturnType<typeof setTimeout> }>();
function endStopping(id: string) {
  clearTimeout(stops.get(id)?.timer);
  stops.delete(id);
  if (untracked(stoppingSig)[id]) stoppingSig.update(({ [id]: _, ...rest }) => rest);
}
function markStopping(id: string, ms: number) {
  clearTimeout(stops.get(id)?.timer);
  const stop = { timer: setTimeout(() => endStopping(id), ms) };
  stops.set(id, stop);
  if (!untracked(stoppingSig)[id]) stoppingSig.update((m) => ({ ...m, [id]: true }));
  return stop;
}
export async function interrupt(id: string) {
  if (untracked(stoppingSig)[id]) return undefined;
  // The message is still on its way (the CLI hasn't a turn yet): stopped once it has one.
  if (untracked(() => isSending(id))) {
    markStopping(id, 12_000);
    stopAfterSend.set(id, false);
    return null;
  }
  return pressStop(id);
}
async function pressStop(id: string) {
  // (The core tries up to three times, 3 s each.)
  const stop = markStopping(id, 12_000);
  const r = await run("Couldn't interrupt", () => core.call("agents.interrupt", { id }), id);
  // Over already (its turn ended), or another Stop's by now.
  if (stops.get(id) !== stop) return r;
  if (r === undefined) endStopping(id);
  else if ((r as { outcome?: string } | null)?.outcome === "still_working") {
    endStopping(id);
    toast(tr("%{name} is still working: it didn't take Stop. Try its terminal.", { name: untracked(agentsById)[id]?.title || "The agent" }), "error", { label: tr("Open Terminal"), run: () => (select(id), setViewMode(id, "terminal")) });
  } else markStopping(id, 1500);
  return r;
}
export const stopAgent = (id: string) => run("Couldn't stop", () => core.call("agents.stop", { id }), id);
export const resumeAgent = (id: string) => run("Couldn't resume", () => core.call("agents.resume", { id }), id);
/** The core trims the name; an empty one gives the agent its automatic title back (not held). */
export const renameAgent = (id: string, title: string) =>
  title.trim()
    ? changeAgent(id, "title", title.trim(), "Couldn't rename", () => core.call("agents.rename", { id, title }))
    : run("Couldn't rename", () => core.call("agents.rename", { id, title }), id);
/** Show a file in Finder. The core checks the path: inside the agent `id`'s folder or worktree (or
 * one of its images), else inside Shepherd's data folder (its logs, the image cache). */
export const revealInFinder = (path: string, id?: string) => run("Couldn't open Finder", () => core.call("fs.reveal", id ? { id, path } : { path }));
/** Show one of Shepherd's worktrees in Finder; the core finds its folder. */
export const revealWorktree = (worktree: string) => run("Couldn't open Finder", () => core.call("fs.reveal", { worktree }));
// ---- sidebar width ------------------------------------------------------------
export const SIDEBAR_MIN = 220;
export const SIDEBAR_MAX = 360;
export const SIDEBAR_DEFAULT = 260;
const sidebarW = signal(SIDEBAR_DEFAULT);
export const sidebarWidth = () => sidebarW();
const clampSidebar = (w: number) => Math.round(Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, w)));
/** Where the last agent started, in its folder or a new worktree: New Agent and the empty window
 * open with it, across launches. */
const lastWhereSig = signal<"local" | "worktree">("local");
export const lastWhere = () => lastWhereSig();
export function setLastWhere(w: "local" | "worktree") {
  if (w === lastWhereSig()) return;
  lastWhereSig.set(w);
  core.call("prefs.set", { lastWhere: w }).catch(() => {});
}
/** While dragging: the width follows the pointer. `save` writes it to the core's prefs. */
export function setSidebarWidth(w: number, save = false) {
  const shown = untracked(isSidebarShown);
  sidebarW.set(clampSidebar(w));
  // (Dragged past what the pane beside the chat leaves it: it never goes from under the pointer.)
  if (shown && !untracked(isSidebarShown)) sidebarKept.set(true);
  if (save) core.call("prefs.set", { sidebarWidth: sidebarW() }).catch(() => {});
}

// ---- side pane widths (Changes, Files) -------------------------------------
export type SidePane = "changes" | "files" | "swarm" | "browser" | "work";
export const PANE_MIN = 300;
export const PANE_DEFAULT: Record<SidePane, number> = { changes: 360, files: 400, swarm: 380, browser: 560, work: 340 };
/** The chat keeps at least this much beside a pane, however wide it is dragged. */
export const CHAT_MIN = 380;
const paneW = signal<Record<SidePane, number>>({ ...PANE_DEFAULT });
const clampPane = (w: number) => Math.round(Math.min(1400, Math.max(PANE_MIN, w)));
export const paneWidth = (pane: SidePane) => paneW()[pane];
/** While dragging: the width follows the pointer. `save` writes it to the core's prefs. */
export function setPaneWidth(pane: SidePane, w: number, save = false) {
  paneW.update((m) => ({ ...m, [pane]: clampPane(w) }));
  if (save) core.call("prefs.set", { paneWidths: paneW() }).catch(() => {});
}

// ---- find in chat ---------------------------------------------------------
// ⌘F: a find bar over the chat. `findStep` moves the current match (+1 next, -1 previous); the
// chat view owns the matches, as they follow its items.
const findOpen = signal(false);
const findQuery = signal("");
const findSteps = signal(0);
let findDir = 1;
export const isFindOpen = () => findOpen();
export const findText = () => findQuery();
export const setFindText = (q: string) => findQuery.set(q);
export const findRequests = () => findSteps();
export const lastFindDirection = () => findDir;
/** The strip slides the chat down and back (skipped under Reduce Motion). */
function animateFind(open: boolean) {
  if (findOpen() === open) return;
  if (!reduced()) LayoutAnimation.configureNext(LayoutAnimation.create(dur.fast, "easeInEaseOut", "opacity"));
  findOpen.set(open);
}
export function openFind() {
  uncover();
  animateFind(true);
  findSteps.update((n) => n + 1);
  findDir = 0;
}
export const closeFind = () => animateFind(false);
export function findStep(dir: 1 | -1) {
  animateFind(true);
  findDir = dir;
  findSteps.update((n) => n + 1);
}

/** What "/" offers in an agent's composer, fetched once per agent. */
export type SlashCommand = { name: string; description: string; kind: "builtin" | "skill" | "custom" | "recent" };
const commandCache = signal<Record<string, SlashCommand[]>>({});
const commandFetches = new Set<string>();
/** Forget a remembered command (tagged Recent) for `id`'s CLI, everywhere that CLI runs. */
export async function forgetCommand(id: string, name: string) {
  const a = agentsById()[id];
  if (!a?.provider) return;
  const provider = a.provider;
  await run("Couldn't forget the command", () => core.call("commands.forget", { provider, name, machine: isRemote(a) ? a.machine : undefined }));
  commandCache.update((c) => Object.fromEntries(Object.entries(c).map(([k, list]) => [k, agentsById()[k]?.provider === provider ? list.filter((x) => !(x.kind === "recent" && x.name === name)) : list])));
}
export function slashCommandsOf(id: string): SlashCommand[] {
  if (!commandFetches.has(id)) {
    commandFetches.add(id);
    core.call<SlashCommand[]>("agents.commands", { id }).then(
      (list) => commandCache.update((c) => ({ ...c, [id]: list })),
      () => commandFetches.delete(id),
    );
  }
  return commandCache()[id] ?? [];
}

/** The start modes each CLI offers (New Agent), from the core. */
export type ModeSet = { label: string; options: { id: string; label: string }[] };
export const providerModes = signal<Partial<Record<ProviderId, ModeSet>>>({});

// ---- each CLI's models, as the CLI itself lists them (core/src/models.ts) -------------------
export interface ModelChoice {
  id: string;
  label: string;
  group?: string;
  /** Codex: the effort levels the model takes, its default one, and whether it offers the fast tier. */
  efforts?: string[];
  defaultEffort?: string;
  fast?: boolean;
}
export interface ModelList {
  models: ModelChoice[];
  default?: string;
}
export const providerModels = signal<Partial<Record<ProviderId, ModelList>>>({});
let modelsAt = 0;
/** Read again at most once a minute, unless `fresh` (a CLI was just installed or set up). */
export function loadModels(fresh = false, later = 3): Promise<unknown> | undefined {
  if (!fresh && Date.now() - modelsAt < 60_000) return;
  modelsAt = Date.now();
  return core.call("providers.models", { fresh }).then((m) => {
    providerModels.set(m ?? {});
    // Antigravity asks over the network, and the others didn't wait for it: asked again a little later.
    if (m && !m.agy && later > 0)
      setTimeout(() => {
        modelsAt = 0;
        void loadModels(false, later - 1);
      }, 5000);
  }, () => (modelsAt = 0));
}

/** Read the CLIs' model lists again now (after you edited a CLI's settings): this Mac's, or a machine's. */
export function refreshModels(machine?: string) {
  if (!isLocalSlug(machine)) return loadMachineLists(machine!, true);
  void loadModels(true);
  core.call("providers.efforts").then((e) => providerEfforts.set(e ?? {}), () => {});
}

/** The effort levels each CLI takes at launch, from the core: Claude Code's, and Codex's for a
 * model its catalog doesn't describe. */
export type EffortChoice = { id: string; label: string };
export const providerEfforts = signal<Partial<Record<ProviderId, EffortChoice[]>>>({});
/** "xhigh" → "Xhigh", "persistent" → "Persistent", as the core labels them. */
export const effortLabel = (id: string) => (id === "xhigh" ? "Extra High" : id.charAt(0).toUpperCase() + id.slice(1));
const CLAUDE_EFFORTS = ["low", "medium", "high", "xhigh", "max"];
/** The model a launch runs: the one chosen, else the CLI's default. */
const launchModelChoice = (p: ProviderId, model: string, machine?: string) => {
  const list = isLocalSlug(machine) ? providerModels()[p] : machineLists(machine)?.models[p];
  const id = model.trim() || list?.default;
  return id ? list?.models.find((m) => m.id === id) : undefined;
};
/** The levels a new agent can start with: Codex's and Antigravity's are the chosen model's (Codex
 * accepts any word, so only what the model lists); none for Pi (its thinking is its mode) or a terminal. */
export function effortsFor(p: ProviderId, model = "", machine?: string): EffortChoice[] {
  // Another machine: what its CLIs report (they may be other versions than this Mac's).
  const efforts = isLocalSlug(machine) ? providerEfforts() : machineLists(machine)?.efforts ?? {};
  if (p === "claude") return (efforts.claude ?? CLAUDE_EFFORTS.map((id) => ({ id, label: effortLabel(id) }))).map((o) => (o.id === "xhigh" ? { ...o, label: "Extra High" } : o));
  if (p !== "codex" && p !== "agy") return [];
  const choice = launchModelChoice(p, model, machine);
  // (An Antigravity model listed without levels takes none.)
  if (p === "agy" && choice) return (choice.efforts ?? []).map((id) => ({ id, label: effortLabel(id) }));
  const levels = choice?.efforts;
  return levels?.length ? levels.map((id) => ({ id, label: effortLabel(id) })) : efforts[p] ?? [];
}
/** Codex's fast tier, only for a model that advertises it (Codex ignores it for the others). */
export const fastOffered = (p: ProviderId, model = "", machine?: string) => p === "codex" && !!launchModelChoice(p, model, machine)?.fast;

/** The model and mode a new agent of each CLI starts with: what was last picked while the app
 * runs (New Agent, the empty window), else Settings ▸ Agents' defaults. */
type Launch = { model?: string; mode?: string; effort?: string; fast?: boolean };
const launchMemo = signal<Partial<Record<ProviderId, Launch>>>({});
export const launchModelOf = (p: ProviderId) => launchMemo()[p]?.model ?? settings().launch?.[p]?.model ?? "";
export const launchModeOf = (p: ProviderId) => launchMemo()[p]?.mode ?? settings().launch?.[p]?.mode ?? "";
/** The effort a launch passes: the one picked, if the model still takes it; "" is the CLI's default. */
export const launchEffortOf = (p: ProviderId, model = launchModelOf(p), machine?: string) => {
  const e = launchMemo()[p]?.effort ?? settings().launch?.[p]?.effort ?? "";
  return effortsFor(p, model, machine).some((o) => o.id === e) ? e : "";
};
export const launchFastOf = (p: ProviderId, model = launchModelOf(p), machine?: string) =>
  fastOffered(p, model, machine) && !!(launchMemo()[p]?.fast ?? settings().launch?.[p]?.fast);
export const setLaunchFor = (p: ProviderId, patch: Launch) =>
  launchMemo.set({ ...launchMemo(), [p]: { ...launchMemo()[p], ...patch } });

/** Where the core writes its log (Help ▸ Show Logs in Finder). */
export const logsPath = () => coreState().logs;
/** Installed editors and terminals, for the Open In menus (filled when the core starts). */
export const installedApps = signal<{ editors: string[]; terminals: string[] }>({ editors: [], terminals: [] });

// ---- Updates: Shepherd updating itself (core/src/update.ts) ---------------------------------------

export interface UpdateState {
  status: "idle" | "checking" | "current" | "available" | "downloading" | "ready" | "error";
  current: string;
  latest?: string;
  progress?: number;
  error?: string;
  checkedMs?: number;
  /** Looking for a newer one still, while one is known or downloaded. */
  looking?: true;
  /** False when the core doesn't run inside an installed Shepherd.app (a checkout). */
  installable: boolean;
}
const updateSig = signal<UpdateState | null>(null);
/** Where updating stands, as the core last said. */
export const updateState = () => updateSig();

/** Settings ▸ General ▸ Check for Updates. */
export async function checkForUpdates() {
  const s = await run("Couldn't look for updates", () => core.call<UpdateState | null>("update.check"));
  if (s) updateSig.set(s);
}

/** Download and check the newest release; it is ready to go in after. */
export async function downloadUpdate() {
  const s = await run("Couldn't download the update", () => core.call<UpdateState>("update.download"));
  if (s) updateSig.set(s);
  if (s?.error) toast(s.error, "error");
}

/** Put the downloaded release in place: Shepherd quits, and opens again as the new version. */
export async function installUpdate() {
  const r = await run("Couldn't install the update", () => core.call<{ ok: boolean }>("update.apply"));
  if (r?.ok) Application.quit();
}

// ---- Settings (⌘,): kept in the core's prefs ---------------------------------------------------
export type ChatTextSize = "small" | "default" | "large";
export type ChatWidth = "narrow" | "default" | "wide";
/** A profile's id: what Shepherd names with --profile (the three built in, or one the user added). */
export type WorkerProfileId = string;
export interface WorkerProfile {
  id?: string;
  name?: string;
  provider?: HarnessId;
  model?: string;
  effort?: string;
  useWhen?: string;
  enabled?: boolean;
  /** Another machine's model and effort for it, by its slug (its CLIs list other models). A
   * machine not here runs the profile's own; one here with no model, its CLI's default. */
  machines?: Record<string, { model?: string; effort?: string }>;
}
/** Shepherd's kinds of task, as the core's bot.ts names them (its defaults when unset). */
export const WORKER_PROFILES: { id: WorkerProfileId; name: string; useWhen: string; icon: "bolt" | "tool" | "target" }[] = [
  { id: "quick", name: "Quick look", useWhen: "read-only checks, logs, quick questions, small scripts", icon: "bolt" },
  { id: "standard", name: "Main work", useWhen: "features, bug fixes, tests and docs", icon: "tool" },
  { id: "deep", name: "Deep work", useWhen: "architecture, hard bugs, risky refactors, deep reviews", icon: "target" },
];
/** The profiles as set: the user's own list, or (as before) changes to the three built in. The
 * core's bot.ts reads them the same way. */
export function workerProfileList(): (WorkerProfile & { id: string; name: string; useWhen: string })[] {
  const raw = settings().workerProfiles;
  const list: WorkerProfile[] = Array.isArray(raw) ? raw : WORKER_PROFILES.map((d) => ({ ...(raw?.[d.id] ?? {}), id: d.id }));
  return list
    .filter((u) => u.id)
    .map((u) => {
      const d = WORKER_PROFILES.find((x) => x.id === u.id);
      return { ...u, id: u.id!, name: u.name?.trim() || d?.name || u.id!, useWhen: u.useWhen?.trim() || d?.useWhen || "" };
    });
}
export const profileIcon = (id: string) => WORKER_PROFILES.find((d) => d.id === id)?.icon ?? "sparkle";
export const setWorkerProfiles = (list: WorkerProfile[]) => setSetting("workerProfiles", list);
/** A new profile's id: from its name when it reads as one, else "profile-N"; never one in use. */
export function newProfileId(name: string, taken: string[]): string {
  const base = name.trim().toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 24) || "profile";
  let id = base;
  for (let n = 2; taken.includes(id); n++) id = `${base}-${n}`;
  return id;
}
// ---- what a swarm's workers may run on (Settings ▸ Swarms) --------------------------------------
/** A model workers may run on besides their coordinator's. Never what for: the user can't say that
 * for tasks to come, and the coordinator, who has the task, can. */
export interface SwarmModel {
  provider: ProviderId;
  model: string;
}
/** This Mac's place in `swarmModels`, beside the other machines' slugs. */
const HERE = "local";
const modelsKey = (machine?: string) => (isLocalSlug(machine) ? HERE : machine!);
/** The models allowed on a machine, each machine's CLIs having their own. None: all run as their coordinator. */
export const swarmModelsOn = (machine?: string): SwarmModel[] => (settings().swarmModels?.[modelsKey(machine)] ?? []).filter((m) => m?.provider && m.model);
export function setSwarmModels(machine: string | undefined, list: SwarmModel[]) {
  const next = { ...(settings().swarmModels ?? {}) };
  if (list.length) next[modelsKey(machine)] = list;
  else delete next[modelsKey(machine)];
  setSetting("swarmModels", Object.keys(next).length ? next : undefined);
}
/** As the core's (swarm.ts): the limit unless set, and the choices up to the most it takes. */
export const SWARM_WORKERS = 12;
export const SWARM_WORKER_CHOICES = [4, 8, 12, 16, 24, 32, 48];
export const swarmWorkersOn = (machine?: string): number => settings().swarmWorkers?.[modelsKey(machine)] ?? (isLocalSlug(machine) ? undefined : machineBySlug(machine!)?.swarmLimit) ?? SWARM_WORKERS;
/** (12 is kept too once chosen: the machine is told, where a missing one would leave what it has.) */
export const setSwarmWorkers = (machine: string | undefined, n: number) => setSetting("swarmWorkers", { ...(settings().swarmWorkers ?? {}), [modelsKey(machine)]: n });
/** Another machine's core from before this starts every worker as the coordinator runs. */
function noModelsThere(machine?: string) {
  if (isLocalSlug(machine) || machineBySlug(machine!)?.swarmModels || !swarmModelsOn(machine).length) return;
  toast(`Its workers run on the coordinator's model: update Shepherd's core on ${machineName(machine!)} to let them use the others.`, "info");
}
export interface Settings {
  /** false: Shepherd doesn't look for updates by itself (Settings ▸ General ▸ Updates). */
  autoUpdate?: boolean;
  /** The CLI New Agent starts with (it then remembers the last one used). */
  defaultProvider?: ProviderId;
  /** The editor files open in ("" or unset: the first installed). */
  editor?: string;
  /** Each CLI's default model and mode for New Agent. */
  launch?: Partial<Record<ProviderId, { model?: string; mode?: string; effort?: string; fast?: boolean }>>;
  /** Which notifications to show; unset is on. */
  notify?: { needs?: boolean; done?: boolean; error?: boolean; badge?: boolean; sound?: boolean };
  chatText?: ChatTextSize;
  /** What runs each kind of task Shepherd dispatches (Settings ▸ Shepherd; the core's bot.ts). */
  workerProfiles?: WorkerProfile[] | Partial<Record<WorkerProfileId, WorkerProfile>>;
  /** By machine: the models a swarm's workers may run on besides their coordinator's. */
  swarmModels?: Record<string, SwarmModel[]>;
  /** By machine: the most workers a swarm there has at a time. */
  swarmWorkers?: Record<string, number>;
  /** How wide the chat's column reads; unset is the middle one. */
  chatWidth?: ChatWidth;
  /** Light or dark whatever the system shows; absent follows the system. */
  theme?: "light" | "dark";
  /** The Liquid Glass style (ui/glass.ts); absent is the standard one. */
  style?: "glass";
  terminalFont?: number;
  /** The terminal's font family; unset is the system's monospaced font (SF Mono). */
  terminalFontFamily?: string;
  /** Automatic worktree cleanup (core cleanup.ts); unset is off. */
  cleanup?: { merged?: boolean; unusedDays?: number };
  /** Shortcuts the user changed (lib/commands.ts): command id → key, "" for none. */
  keys?: Record<string, string>;
  /** What new worktree branches start with; unset is "ade/". */
  branchPrefix?: string;
  /** Minutes an agent sits idle before its CLI is stopped (snoozed); unset is 240, 0 is off. */
  snoozeIdleMinutes?: number;
  /** The app's language (lib/i18n.ts); unset is English. */
  language?: "en" | "zh";
  /** Off: an agent isn't asked to write into its project's architecture map what its turn left out. */
  archKeep?: boolean;
  /** The project whose architecture was last looked at (its workspace key): the page opens on it. */
  archProject?: string;
  /** false: Shepherd says no hello and wears nothing on holidays (Settings ▸ Appearance). */
  greetings?: boolean;
  /** Its last hello (lib/greet.ts), so that it is said once. */
  greeted?: string;
  /** Translation in the chats (translate.ts); its key is the core's, never here. */
  translate?: TranslateSettings;
}
const SETTING_KEYS = ["archProject", "defaultProvider", "editor", "launch", "notify", "chatText", "chatWidth", "workerProfiles", "terminalFont", "terminalFontFamily", "theme", "style", "cleanup", "keys", "branchPrefix", "snoozeIdleMinutes", "language", "translate", "archKeep", "swarmModels", "swarmWorkers", "greetings", "greeted"] as const;
/** The branch prefix as the core uses it (worktrees.ts cleanPrefix): "ade/" unless a valid one is set. */
export function branchPrefix(): string {
  const p = settings().branchPrefix;
  if (typeof p !== "string") return "ade/";
  const s = p.trim();
  if (!s) return "";
  // Git's rules for each part of a branch name too: none starts with "." or ends with ".lock".
  const parts = s.split("/").filter(Boolean);
  const valid = /^[A-Za-z0-9][A-Za-z0-9._\/-]*$/.test(s) && !s.includes("..") && !s.includes("//") && parts.every((c) => !c.startsWith(".") && !c.endsWith(".lock"));
  return valid ? s : "ade/";
}
const settingsSig = signal<Settings>({});
export const settings = () => settingsSig();
/** They have come from the core: until then, one that is unset may only not be known yet. */
const settingsReadSig = signal(false);
export const settingsRead = () => settingsReadSig();
export function setSetting<K extends keyof Settings>(key: K, value: Settings[K]) {
  settingsSig.update((s) => ({ ...s, [key]: value }));
  core.call("prefs.set", { [key]: value ?? null }).catch(() => {});
}
// ---- which project's architecture shows (after `settings`: it keeps the last one)
export interface ArchProject { key: string; name: string; machine?: string; /** Another has its name: `name` says the folder it is in too. */ twin?: boolean }
/** Every project the page can show: those with agents, then the recent ones without, and the one
 * open even when its last agent has gone. Two of one name on a machine are told apart in the name. */
export const archProjects = computed((): ArchProject[] => {
  const open = archSig();
  const all: ArchProject[] = [
    ...mapped().map((w) => ({ key: w.key, name: w.name, machine: w.machine })),
    ...recentProjects().map((p) => ({ key: p.real ?? p.path, name: p.name })),
    ...(open ? [{ key: open, name: placeOf(open).path.split("/").pop() || open, machine: placeOf(open).machine }] : []),
  ].filter((p, i, l) => mappable(p.key) && l.findIndex((x) => x.key === p.key) === i);
  const parts = (p: ArchProject) => placeOf(p.key).path.split("/").filter(Boolean);
  return all.map((p) => {
    const twins = all.filter((x) => x !== p && x.name === p.name && x.machine === p.machine).map(parts);
    if (!twins.length) return p;
    const mine = parts(p);
    let n = 2;
    while (n < mine.length && twins.some((t) => t.slice(-n).join("/") === mine.slice(-n).join("/"))) n++;
    return { ...p, name: mine.slice(-n).join("/"), twin: true };
  });
});
/** The project a map would be of: the one open, else the one last looked at. It has its own switcher
 * and follows neither the sidebar's filter nor the chat; those only say where it starts the first time. */
export const archTarget = computed((): ArchProject | undefined => {
  const a = selected();
  const open = archSig();
  const all = archProjects();
  if (open) return all.find((p) => p.key === open);
  const keys = [settings().archProject && keyNow(settings().archProject!), selectedWorkspace(), a && a.role !== "bot" ? repoKey(a) : null];
  return keys.map((k) => all.find((p) => p.key === k)).find(Boolean) ?? all[0];
});
/** Each project's name as it is told apart from another of the same name ("client/app"), by its key. */
const projectNames = computed(() => new Map(archProjects().map((p) => [p.key, p.name])));
export const projectNameOf = (key: string) => projectNames().get(key);
/** The workspace whose map is open over the chat. */
export const archShown = () => archSig();
/** `chosen`: this project, by name. Opening the page alone (false) keeps the one kept, which may be
 * on a machine that isn't here yet. */
export function showArch(key: string | null, chosen = true) {
  if (key) {
    // (First: closing Settings would take the chat under it for seen.)
    archSig.set(key);
    const kept = untracked(settings).archProject;
    if (kept !== key && (chosen || !kept)) setSetting("archProject", key);
    closeSettings();
  } else {
    select(selectedId());
    if (selectedId()) focusComposer();
  }
}
export const toggleArch = () => (archSig() ? showArch(null) : archTarget() && showArch(archTarget()!.key, false));

/** Is this notification on (unset counts as on)? */
export const notifyOn = (k: keyof NonNullable<Settings["notify"]>) => settings().notify?.[k] !== false;
/** The chat column's widest: narrow is the old 780pt, then 900pt and 1080pt. */
export function chatWidthClass() {
  const w = settings().chatWidth;
  return w === "narrow" ? "max-w-[780px]" : w === "wide" ? "max-w-[1080px]" : "max-w-[900px]";
}
/** The chat's reading text: size and line height for the chosen size. */
export function chatTextClass() {
  const t = settings().chatText;
  return t === "small" ? "text-[14px] leading-[21px]" : t === "large" ? "text-[17px] leading-[26px]" : "text-[15px] leading-[23px]";
}
export const terminalFontSize = () => settings().terminalFont ?? 12;
export const terminalFontFamily = () => settings().terminalFontFamily?.trim() || undefined;
/** The monospaced fonts installed on this Mac that the terminal can be set in (core `fs.fonts`). */
export const monoFonts = signal<string[]>([]);
export const refreshMonoFonts = () => core.call<string[]>("fs.fonts").then((f) => monoFonts.set(Array.isArray(f) ? f : []), () => {});

const settingsOpen = signal<{ open: boolean; pane: SettingsPane }>({ open: false, pane: "general" });
export type SettingsPane = "general" | "agents" | "shepherd" | "swarms" | "machines" | "phone" | "notifications" | "appearance" | "translation" | "shortcuts" | "advanced";
export const settingsWindow = () => settingsOpen();
export const openSettings = (pane: SettingsPane = settingsOpen().pane) => settingsOpen.set({ open: true, pane });
export function closeSettings() {
  if (!untracked(settingsOpen).open) return;
  settingsOpen.update((s) => ({ ...s, open: false }));
  // Its news came while Settings covered it: seen now.
  const sel = untracked(selectedId);
  if (sel && sel !== keptUnread && !untracked(archSig) && untracked(agentsById)[sel]?.unread) core.call("agents.seen", { id: sel }).catch(() => {});
}
export const setSettingsPane = (pane: SettingsPane) => settingsOpen.update((s) => ({ ...s, pane }));
export const coreInfo = () => coreState();
/** Open an agent's folder (or a file in it) in an app; the core checks the path as `revealInFinder`. */
export const openIn = (path: string, app: string, id?: string) => run(`Couldn't open ${app}`, () => core.call("fs.openIn", id ? { id, path, app } : { path, app }));
export const openWorktreeIn = (worktree: string, app: string) => run(`Couldn't open ${app}`, () => core.call("fs.openIn", { worktree, app }));
/** Open a local file in its default app (an image in Preview), checked as `revealInFinder`. */
export const openFile = (path: string, id?: string) => run("Couldn't open the file", () => core.call("fs.openIn", id ? { id, path } : { path }));
/** A web link (a pull request, a server's page): only http(s), and through the system, never as a file. */
export function openWebUrl(url: string | undefined) {
  if (!url || !/^https?:\/\/\S+$/i.test(url)) return toast("That isn't a web link.", "error");
  void openUrl(url);
}
/** The conversation as Markdown on the clipboard. The core pipes a local one to pbcopy; a remote
 * agent's comes back as text (`chat.markdown`) and the app copies it. */
export async function copyConversation(id: string) {
  try {
    if (isRemote(agentById(id))) {
      const r = await core.call<{ markdown: string; chars: number }>("chat.markdown", { id });
      await Clipboard.writeText(r.markdown);
    } else await core.call("chat.copy", { id });
    toast("Conversation copied as Markdown");
  } catch (e) {
    toast(`Couldn't copy the conversation: ${errorText(e, id)}`, "error");
  }
}
/** Files to attach, from the Open panel. */
export async function chooseFiles(): Promise<string[]> {
  const r = await run("Couldn't open the file picker", () => core.call<{ paths: string[] }>("fs.chooseFiles", {}));
  return r?.paths ?? [];
}
export const chooseFolder = () => run("Couldn't open the folder picker", () => core.call<{ path: string | null }>("fs.chooseFolder", {}));

/** The agent archived last: ⌘Z brings it back for 30 seconds, as the toast's Undo does. */
const lastArchived = signal<string | null>(null);
let lastArchivedTimer: ReturnType<typeof setTimeout> | undefined;
export const canUndoArchive = () => lastArchived() !== null;
/** Whether a message field (the composer, or the empty window's) has the focus, and what the empty window's holds. */
const messageFocus = signal(false);
export const setMessageFocus = (on: boolean) => messageFocus.set(on);
export const isMessageFocused = () => messageFocus();
export const emptyDraft = signal("");
/** Its agent is starting (its files may still be on their way to a machine), wherever the user is. */
export const startingNew = signal(false);
/** ⌘Z undoes the archive from a message field only while it is empty: typed text keeps its own undo. */
export const undoArchiveInField = () => {
  if (!canUndoArchive() || !messageFocus()) return false;
  const sel = selectedId();
  return (sel ? draftOf(sel) : emptyDraft()) === "";
};
/** The archive the toast names: its own agent, even when a later archive came after it. */
export function undoArchiveOf(id: string) {
  if (lastArchived() === id) undoArchive();
  else void restoreArchived(id);
}
export function undoArchive(): boolean {
  const id = lastArchived();
  if (!id) return false;
  lastArchived.set(null);
  void restoreArchived(id);
  return true;
}

/** Agents on their way to the archive: gone from the list at once, and kept out of the core's
 * updates until the core has archived them (or put back if it couldn't). */
const archiving = new Set<string>();
/** Each archive still on its way, for an Undo pressed meanwhile to wait on. */
const archiveCalls = new Map<string, Promise<unknown>>();
/** `method`: threads.archive for one of Shepherd's threads (the core refuses the Inbox). */
export async function archiveAgent(id: string, method: "agents.archive" | "threads.archive" = "agents.archive") {
  const order = sidebarOrder();
  const i = order.findIndex((a) => a.id === id);
  const was = agentsById()[id];
  if (!was || archiving.has(id)) return;
  const title = was.title;
  // A coordinator's workers go with it, as they come back with it.
  const team = swarmWorkers(was);
  const gone = new Set([id, ...team.map((w) => w.id)]);
  for (const x of gone) archiving.add(x);
  if (gone.has(selectedId() ?? "")) {
    const next = order.slice(i + 1).find((a) => !gone.has(a.id)) ?? order.slice(0, i).reverse().find((a) => !gone.has(a.id));
    selectedId.set(null);
    if (next) select(next.id, true);
  }
  agentsById.update((m) => Object.fromEntries(Object.entries(m).filter(([k]) => !gone.has(k))));
  dropPicksOf(id);
  pendingSends.update(({ [id]: _, ...rest }) => rest);
  lastArchived.set(id);
  clearTimeout(lastArchivedTimer);
  lastArchivedTimer = setTimeout(() => lastArchived() === id && lastArchived.set(null), 30_000);
  const also = team.length ? ` and ${team.length} worker${team.length === 1 ? "" : "s"}` : "";
  toast(title ? `Archived “${title}”${also} · ⌘Z to undo` : "Archived · ⌘Z to undo", "info", { label: "Undo", run: () => undoArchiveOf(id) });
  const call = run("Couldn't archive", () => core.call(method, { id }).then(() => true));
  archiveCalls.set(id, call);
  const ok = await call;
  archiveCalls.delete(id);
  for (const x of gone) archiving.delete(x);
  if (!ok) {
    if (lastArchived() === id) lastArchived.set(null);
    agentsById.update((m) => ({ ...Object.fromEntries([was, ...team].filter((a) => !m[a.id]).map((a) => [a.id, coreAgents[a.id] ?? a])), ...m }));
  }
}

// ---- wiring --------------------------------------------------------------

/** Fetch everything again: after the core restarts or reconnects to herdr-core. */
async function refreshAll() {
  try {
    const hello = await core.call("hello");
    coreState.update((s) => ({ ...s, connected: !!hello.connected, hc: hello.hc, logs: hello.logs, version: hello.version, hcProblem: hello.connected ? undefined : hello.hcProblem ?? s.hcProblem }));
    if (Array.isArray(hello.machines)) machinesSig.set(hello.machines);
    if (Array.isArray(hello.pendingRevokes)) pendingRevokesSig.set(hello.pendingRevokes);
    core.call<UpdateState | null>("update.status").then((u) => u && updateSig.set(u), () => {});
    // (Together, so a swarm's workers aren't drawn first as rows of their own.)
    // (And the agents last, taken as they come: held while the swarms were waited for, an update behind
    // them would be lost.)
    await refreshSwarms();
    const list = (await core.call("agents.list")) as Agent[];
    forgetBoards();
    for (const k of Object.keys(coreAgents)) delete coreAgents[k];
    for (const a of list) coreAgents[a.id] = a;
    // Picks still held, and agents on their way to the archive, as an update has them.
    agentsById.set(Object.fromEntries(list.filter((a) => !archiving.has(a.id)).map((a) => [a.id, withPicks(a)])));
    refreshProjects();
    core.call("fs.apps").then((a) => installedApps.set(a), () => {});
    core.call("providers.modes").then((m) => providerModes.set(m), () => {});
    core.call("providers.efforts").then((e) => providerEfforts.set(e ?? {}), () => {});
    loadModels(true);
    void loadTranslate();
    void refreshRules();
    core.call("prefs.get").then((p) => {
      if (typeof p?.sidebarWidth === "number") sidebarW.set(clampSidebar(p.sidebarWidth));
      if (typeof p?.workPane === "boolean") workChoice.set(p.workPane);
      setOpenSwarms(p?.openSwarms);
      for (const k of ["changes", "files", "swarm", "browser", "work"] as const)
        if (typeof p?.paneWidths?.[k] === "number") paneW.update((m) => ({ ...m, [k]: clampPane(p.paneWidths[k]) }));
      if (typeof p?.workspace === "string") workspaceSel.set(p.workspace);
      if (p?.lastWhere === "local" || p?.lastWhere === "worktree") lastWhereSig.set(p.lastWhere);
      settingsSig.set(Object.fromEntries(SETTING_KEYS.filter((k) => p?.[k] != null).map((k) => [k, p[k]])) as Settings);
      settingsReadSig.set(true);
    }, () => {});
    refreshWorktrees();
    const sel = selectedId();
    if (sel && list.some((a) => a.id === sel)) openChat(sel);
    else if (sel) selectedId.set(null);
  } catch {}
}

/** Commit and pull request texts written and not sent yet, and a note on lines of the changes, kept
 * per agent: switching to another one and back finds them as they were. */
export interface GitDraft {
  commit?: string;
  pr?: { title: string; body: string; draft: boolean };
  /** By file. `lines`: the texts of the lines it is about, found again when the diff has moved. */
  notes?: Record<string, { at: number; lines: string[]; note: string }>;
}
const gitDrafts = new Map<string, GitDraft>();
export const gitDraftOf = (id: string): GitDraft => gitDrafts.get(id) ?? {};
export const keepGitDraft = (id: string, patch: Partial<GitDraft>) => void gitDrafts.set(id, { ...gitDrafts.get(id), ...patch });

/** A removed agent's entries in the per-agent caches: they'd stay for the life of the app. Its
 * drafts, attachments and view stay: an archive undone brings the same agent back. */
function pruneAgent(id: string) {
  const drop = <T>(m: Record<string, T>) => {
    if (!(id in m)) return m;
    const { [id]: _, ...rest } = m;
    return rest;
  };
  batch(() => {
    projectFileLists.update(drop);
    filesErrors.update(drop);
    gitStates.update(drop);
    prs.update(drop);
    turnLists.update(drop);
    turnTicks.update(drop);
    scriptsSig.update(drop);
    commandCache.update(drop);
    changeScope.update(drop);
    agentSigs.get(id)?.set(undefined);
  });
  agentSigs.delete(id);
  fileSets.delete(id);
  delete filesAsked[id];
  commandFetches.delete(id);
  chatOpenFailed.delete(id);
}

export function startStore() {
    let coreStarts = 0;
  core.on("core", (d) => {
    coreState.update((s) => ({ ...s, running: d.running, error: d.error, connected: d.running ? s.connected : false }));
    // A restarted core has no open chats: open the selected one again.
    if (d.running && coreStarts++ > 0) setTimeout(refreshAll, 300);
  });
  core.on("connection", (d) => {
    const was = coreState().connected;
    const problem = !d.connected && (d.kind === "hc_missing" || d.kind === "hc_too_old") ? { kind: d.kind, error: String(d.error ?? "") } : undefined;
    coreState.update((s) => ({ ...s, connected: !!d.connected, hc: d.version ?? s.hc, error: d.connected ? undefined : d.error, hcProblem: problem }));
    // A core that went away has no chat open any more: each is opened again when selected.
    if (!d.connected) keptOpen.clear();
    if (d.connected && !was) {
      const sel = selectedId();
      if (sel) openChat(sel);
    }
  });
  core.on("chat.reset", (d: { id: string; items: ChatItem[]; more?: number; sub?: SubHeader }) => {
    // A chat only a phone has open.
    if (!untracked(chats)[d.id] && !chatOpening.has(d.id)) return;
    batch(() => {
      newWindow(d.id);
      chats.update((c) => ({ ...c, [d.id]: feedless(d).items }));
      openedWith.set(d.id, d.items.length);
      chatMore.update((m) => ({ ...m, [d.id]: d.more ?? 0 }));
      chatLaterSig.update((m) => ({ ...m, [d.id]: 0 }));
      // A sub-agent's transcript came after its sheet opened: the header learns it.
      const s = subSheet();
      if (d.sub && s?.stack.some((e) => e.key === d.id)) subSheet.set({ ...s, stack: s.stack.map((e) => (e.key === d.id ? { ...e, sub: d.sub! } : e)) });
      // Rewound, or a new session: its messages are others now.
      refreshMarks(d.id);
    });
    prunePending(d.id);
  });
  // A rewound message comes back to the composer, as Claude Code puts it back in its own input.
  core.on("composer.fill", (d: { id: string; text: string; images?: number }) => {
    // (Something typed meanwhile stays, after it.)
    const draft = draftOf(d.id).trim();
    const back = goneBack.get(d.id);
    goneBack.delete(d.id);
    const was = back && sentBody(back.text) === sentBody(d.text, !!d.images) ? back : undefined;
    const text = backToDraft(d.id, d.text, !!d.images, was);
    // (What the last one put there, untouched, gives way.)
    setDraft(d.id, draft && draft !== filled.get(d.id) ? `${text}\n\n${draft}` : text);
    filled.set(d.id, text.trim());
    if (selectedId() === d.id) focusComposer();
  });
  // In one batch: a turn's held end let go and the agent's new state are seen together, never the
  // one without the other (a blink of "done" between two turns).
  core.on("agents", (d: { agents: Agent[]; full?: boolean }) => batch(() => {
    // An agent in a worktree whose state changed (a turn began or ended) may have changed its files
    // or commits; a streamed reply alone did not.
    const before = agentsById();
    const moved = d.agents.filter((a) => a.worktree && before[a.id]?.state !== a.state);
    if (d.full) for (const k of Object.keys(coreAgents)) if (!d.agents.some((a) => a.id === k)) delete coreAgents[k];
    for (const a of d.agents) {
      if (isBusy(coreAgents[a.id]?.state) && !isBusy(a.state)) {
        if (isRemote(a)) filesMayHaveChanged(a.id);
        // Here, at once: its reply may name a file it just made, and nothing else would ask again.
        else if (filesAsked[a.id]) refreshFiles(a.id);
      }
      noteBusy(a.id, coreAgents[a.id]?.state, a.state);
      noteStays(coreAgents[a.id], a);
      notePassedOn(a.id, coreAgents[a.id]?.queued, a.queued);
      coreAgents[a.id] = a;
      noteMode(a);
    }
    agentsById.update((m) => {
      const next: Record<string, Agent> = d.full ? {} : { ...m };
      let changed = !!d.full && Object.keys(m).length !== d.agents.length;
      for (const a of d.agents) {
        if (archiving.has(a.id)) continue;
        if (a.state !== "working" && a.state !== "starting" && !stopAfterSend.has(a.id)) endStopping(a.id);
        next[a.id] = sameAgent(m[a.id], withPicks(a));
        if (next[a.id] !== m[a.id]) changed = true;
      }
      // Nothing changed: the same map, so nothing that lists agents runs again.
      return changed ? next : m;
    });
    const sel = selectedId();
    if (sel && sel !== keptUnread && !untracked(settingsOpen).open && !untracked(archSig) && d.agents.some((a) => a.id === sel && a.unread)) core.call("agents.seen", { id: sel }).catch(() => {});
    for (const a of d.agents) if (a.role === "script") noteRunEnded(a);
    for (const a of moved) refreshWorktreesSoon(a.machine);
  }));
  core.on("projectRules", (d: { rules: Record<string, ProjectRules> }) => putRules(d?.rules));
  // This Mac's (no machine named) or one machine's: only that one is asked again.
  core.on("worktrees", (d: { machine?: string } | undefined) => void refreshWorktrees(d?.machine ?? "local"));
  core.on("machines", (d: { machines: Machine[]; pendingRevokes?: PendingRevoke[] }) => {
    if (Array.isArray(d?.pendingRevokes)) pendingRevokesSig.set(d.pendingRevokes);
    if (!Array.isArray(d?.machines)) return;
    // The selected agent's machine came online: its chat, which couldn't open while it was away, opens now.
    const sel = untracked(selectedId);
    const a = sel ? untracked(agentsById)[sel] : undefined;
    const was = isRemote(a) ? untracked(() => machineBySlug(a!.machine))?.state : undefined;
    // A machine removed: its worktrees go with it (nothing else asks for its list again).
    const kept = new Set(d.machines.filter((m) => m.state !== "removing").map((m) => m.slug));
    if (untracked(worktreesSig).some((w) => isRemote(w) && !kept.has(w.machine!))) worktreesSig.update((l) => l.filter((w) => !isRemote(w) || kept.has(w.machine!)));
    const before = new Map(untracked(machinesSig).map((m) => [m.slug, m.state]));
    machinesSig.set(d.machines);
    // A machine back online: what it has installed is asked again.
    for (const m of d.machines) if (m.state !== "online") clisAsked.delete(m.slug);
    // One back online: its core may have restarted, so its swarms' boards are read again.
    for (const m of d.machines) if (m.state === "online" && before.get(m.slug) !== "online" && !isLocalSlug(m.slug)) forgetBoards(m.slug);
    if (!sel || !isRemote(a) || was === "online") return;
    if (d.machines.find((m) => m.slug === a!.machine)?.state !== "online") return;
    if (chatOpenFailed.has(sel) || !untracked(chats)[sel]?.length) openChat(sel);
    // Its panes are as they were when it dropped: the branch, the changes and files read again.
    void refreshGit(sel);
    bumpTurns(sel);
    refreshFiles(sel);
  });
  // And at most a minute late otherwise, matching the core's longest reuse of a status.
  // (This Mac's only: another machine says when its worktrees change, and its turns' ends ask too.)
  setInterval(() => worktreeList().length && refreshWorktrees("local"), 60_000);
  // What the core did by itself (a worktree cleaned up).
  // A remote machine's notice comes named ("buildbox: …").
  core.on("notice", (d: { text: string; machine?: string; tone?: string }) => (d.tone === "error" ? toast(d.text, "error") : toast(d.text)));
  // A project's thread went to live on its project's machine: what was open or typed here goes on there.
  core.on("thread.moved", (d: { from: string; to: string; project: string; on: string }) => {
    const text = untracked(() => draftOf(d.from));
    if (text.trim()) setDraft(d.to, joined(untracked(() => draftOf(d.to)), text));
    const files = untracked(() => attachmentsOf(d.from));
    if (files.length) setAttachments(d.to, (l) => [...l, ...files]);
    if (untracked(selectedId) === d.from) select(d.to);
    toast(tr("#%{project} is led from %{on} now", { project: d.project, on: d.on }));
  });
  core.on("update", (d: UpdateState) => updateSig.set(d));
  core.on("phone", (d: PhoneSettings) => phoneSig.set(d));
  core.on("macs", (d: MacsSettings) => macsSig.set(d));
  core.on("macs.paired", (d: { name: string }) => macPairedSig.set({ name: d.name, at: Date.now() }));
  core.on("alma", (d: AlmaSettings) => almaSig.set(d));
  core.on("phone.paired", (d: { id: string; name: string; fingerprint: string }) => phonePairedSig.set({ ...d, at: Date.now() }));
  core.on("routines", () => (void refreshRoutines(), void refreshDream()));
  // (Read again only once something has shown them.)
  core.on("today", () => untracked(daysShown) > 0 && void refreshDays());
  core.on("memory", () => untracked(memorySig) && void refreshMemory());
  core.on("inbox.decisions", (d: { read?: Record<string, number> }) => d?.read && decisionsReadSig.set(d.read));
  core.on("swarms", (d: { swarms?: Swarm[] }) => Array.isArray(d?.swarms) && setSwarms(d.swarms));
  core.on("managed", (d: { ids?: string[]; released?: string[] }) => d && setManaged(d));
  core.call<{ ids: string[]; released: string[] } | string[]>("agents.managed").then((d) => d && setManaged(d), () => {});
  core.call<Record<string, number>>("inbox.decisions").then((m) => m && decisionsReadSig.set(m), () => {});
  core.on("turns", (d: { id: string }) => {
    bumpTurns(d.id);
    void refreshGit(d.id);
  });
  core.on("agent.removed", (d: { id: string }) => {
    // A new session the core cleared away (unused for a day, or its CLI gone) with words not sent yet, which only
    // this app knows of: they go on in New Agent's field.
    const unsent = untracked(() => (agentsById()[d.id]?.blank && !archiving.has(d.id) ? draftOf(d.id).trim() : ""));
    if (unsent) {
      emptyDraft.set(joined(untracked(emptyDraft), unsent));
      drafts.update(({ [d.id]: _, ...rest }) => rest);
      toast("A new session was cleared away. What you had written is in New Agent.", "hint");
    }
    delete coreAgents[d.id];
    dropPicksOf(d.id);
    pendingSends.update(({ [d.id]: _, ...rest }) => rest);
    batch(() => {
      agentsById.update((m) => {
        const { [d.id]: _, ...rest } = m;
        return rest;
      });
      if (selectedId() === d.id) selectedId.set(null);
      if (untracked(staysSig)?.id === d.id) staysSig.set(null);
    });
    if (subSheet()?.agent === d.id) closeSubSheet();
    chatsHeld = chatsHeld.filter((x) => x !== d.id);
    keptOpen.delete(d.id);
    dropChats([d.id]);
    pruneAgent(d.id);
  });
  core.on("chat.items", (d: { id: string; items: ChatItem[]; at?: number[] }) => {
    // A sub-agent sheet closed meanwhile, or a chat only a phone has open: nowhere for its rows.
    if ((d.at || d.id.includes("/sub/")) && !untracked(() => chats()[d.id])) return;
    let gap = false;
    chats.update((c) => {
      const held = c[d.id] ?? [];
      const list = [...held];
      // Where each row is: kept with the list and carried on to the next one (a chunk only replaces
      // or adds rows at the end), not made again over every row at each chunk.
      const index = chatIndexes.get(held) ?? new Map(held.map((it, i) => [it.id, i]));
      // In a window around an old message nothing new comes (the core holds it back): an unknown
      // row is one trimmed from the top, not one to add at the bottom.
      const detached = laterCount(d.id) > 0;
      // The same for a row before where the chat held here ends (`at`, its place in the whole
      // chat): a phone or another Mac paged back to it, and it comes here with its own page.
      const first = untracked(chatMore)[d.id] ?? 0;
      for (const [n, it] of feedless(d).items.entries()) {
        const i = index.get(it.id);
        if (i === undefined && (detached || (d.at && d.at[n] < first + list.length))) continue;
        if (i === undefined) {
          // Rows between were missed (they came just as the chat was opening).
          if (d.at && d.at[n] > first + list.length) gap = true;
          index.set(it.id, list.length);
          list.push(it);
        } else list[i] = it;
      }
      // Holding too much: the oldest go (they page back in), as in loadLater.
      const cut = list.length - CHAT_HELD_MAX;
      if (cut > 0) {
        chatMore.update((m) => ({ ...m, [d.id]: (m[d.id] ?? 0) + cut }));
        return { ...c, [d.id]: list.slice(cut) };
      }
      chatIndexes.set(list, index);
      return { ...c, [d.id]: list };
    });
    prunePending(d.id);
    // (A chat closed here and held as it was is read again when it is next opened.)
    if (gap && !d.id.includes("/sub/") && !chatOpening.has(d.id) && (d.id === untracked(selectedId) || keptOpen.has(d.id) || followed.has(d.id))) void openChat(d.id);
    if (d.items.some((it) => it.kind === "user" && !isBoardItem(it) && !userMarksOf(d.id).some((u) => u.id === it.id))) refreshMarks(d.id);
  });
  core.start();
  // A reload of the UI (hot update) keeps the core; ask for the list again.
  setTimeout(refreshAll, 300);
}

// ---- attachments -----------------------------------------------------------

const IMAGE = /\.(png|jpe?g|gif|webp|heic|tiff?|bmp)$/i;

function setAttachments(id: string, f: (list: Attachment[]) => Attachment[]) {
  attachments.update((m) => ({ ...m, [id]: f(m[id] ?? []) }));
}

/** Files dropped or pasted from Finder: they are already on disk. Another machine can't read this
 * Mac's disk, so for a remote agent their bytes are read here and uploaded there. */
export function attachPaths(id: string, uris: string[]) {
  const paths = uris
    .filter((u) => u.startsWith("file:"))
    .map((u) => decodeURIComponent(u.replace(/^file:\/\/(localhost)?/, "")).replace(/\/$/, ""));
  if (!paths.length) return;
  if (isRemote(agentsById()[id])) {
    for (const path of paths) {
      const key = attachKey++;
      const name = path.split("/").pop() || path;
      setAttachments(id, (l) => [...l, { key, name, image: IMAGE.test(name) }]);
      readFile(path).then(
        (bytes) => uploadChunks(id, key, name, bytes),
        () => {
          toast(`Couldn't read ${name}`, "error");
          removeAttachment(id, key);
        },
      );
    }
    return;
  }
  setAttachments(id, (l) => [...l, ...paths.map((path) => ({ key: attachKey++, name: path.split("/").pop() || path, path, image: IMAGE.test(path) }))]);
}

/** Bytes from the clipboard (a screenshot): put beside the terminal by herdr-core. */
export function attachData(id: string, file: File, label?: string): number {
  const key = attachKey++;
  const name = file.name || "image.png";
  setAttachments(id, (l) => [...l, { key, name, label, image: IMAGE.test(name) || /^image\//.test(file.type) }]);
  void upload(id, key, name, file);
  return key;
}

/** The start page's attachments: no agent yet, so pasted bytes wait in the core's staging folder
 * and move into the agent's own folder when it starts (`agents.create` `images`). */
export const NEW_DRAFT = "__new__";

/** Files that couldn't be attached, so far: a message that waited for one doesn't go without it. */
const failedFiles = new Map<string, number>();
export const failedAttachments = (id: string) => failedFiles.get(id) ?? 0;
function dropFailed(id: string, key: number) {
  // (Taken off by the user meanwhile: not missed.)
  if (attachmentsOf(id).some((a) => a.key === key)) failedFiles.set(id, failedAttachments(id) + 1);
  removeAttachment(id, key);
}

async function upload(id: string, key: number, name: string, file: File) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (isRemote(agentsById()[id])) return uploadChunks(id, key, name, bytes);
  const data = toBase64(bytes);
  const r =
    id === NEW_DRAFT
      ? await run("Couldn't attach the file", () => core.call<{ path: string }>("files.stage", { name, data }))
      : await putFile(id, name, data);
  // (Or set aside meanwhile with its draft.)
  const at = id === NEW_DRAFT && attachmentsOf(ASIDE).some((a) => a.key === key) ? ASIDE : id;
  if (r?.path) setAttachments(at, (l) => l.map((a) => (a.key === key ? { ...a, path: r.path } : a)));
  else dropFailed(at, key);
}

/** What one `agents.putChunk` carries (raw bytes; the daemon takes up to 1 MiB), and the most one
 * upload may be (the daemon's cap). Small parts, a few in flight: a keystroke's echo never waits
 * behind a whole megabyte, and the link stays busy. */
export const CHUNK_BYTES = 256 * 1024;
export const UPLOAD_MAX_BYTES = 25 * 1024 * 1024;
const CHUNKS_IN_FLIGHT = 3;
/** A file for a remote agent, in 256 KiB chunks: the daemon keeps it beside its other files and
 * answers with its path there, which the message then carries. A file over one chunk shows progress.
 * The daemon takes the parts in order: the first opens the upload, then the rest go a few at a
 * time (sent in order, they arrive in order), and the last waits for all before it. */
async function uploadChunks(id: string, key: number, name: string, bytes: Uint8Array) {
  // A few files at a time (the daemon takes 4 open uploads per agent): the rest wait their turn.
  while ((uploadsOpen[id] ?? 0) >= UPLOADS_AT_ONCE) await new Promise<void>((r) => (uploadsWaiting[id] ??= []).push(r));
  uploadsOpen[id] = (uploadsOpen[id] ?? 0) + 1;
  try {
    await uploadFile(id, key, name, bytes);
  } finally {
    uploadsOpen[id]!--;
    uploadsWaiting[id]?.shift()?.();
  }
}
const UPLOADS_AT_ONCE = 3;
const uploadsOpen: Record<string, number> = {};
const uploadsWaiting: Record<string, (() => void)[]> = {};
async function uploadFile(id: string, key: number, name: string, bytes: Uint8Array) {
  const gone = () => !attachmentsOf(id).some((a) => a.key === key);
  if (bytes.length > UPLOAD_MAX_BYTES) {
    toast(`${name} is too large to send to another machine (25 MB at most)`, "error");
    return dropFailed(id, key);
  }
  const big = bytes.length > CHUNK_BYTES;
  const set = (patch: Partial<Attachment>) => setAttachments(id, (l) => l.map((a) => (a.key === key ? { ...a, ...patch } : a)));
  if (big) set({ progress: 0 });
  try {
    const path = await sendChunks("agents.putChunk", { id }, name, bytes, gone, (part) => big && set({ progress: part }));
    if (path) set({ path, progress: undefined });
  } catch (e) {
    toast(`Couldn't attach ${name}: ${errorText(e, id)}`, "error");
    dropFailed(id, key);
  }
}
/** The chunks themselves; the path the machine gave the file, or undefined when `gone` meanwhile. */
async function sendChunks(method: string, to: Record<string, unknown>, name: string, bytes: Uint8Array, gone: () => boolean, onProgress: (part: number) => void): Promise<string | undefined> {
  const upload = hex16();
  const total = Math.max(1, Math.ceil(bytes.length / CHUNK_BYTES));
  let done = 0;
  const put = async (seq: number) => {
    const data = toBase64(bytes.subarray(seq * CHUNK_BYTES, (seq + 1) * CHUNK_BYTES));
    const r = await core.call<{ ok?: true; path?: string }>(method, { ...to, upload, seq, name, data, final: seq === total - 1 });
    done++;
    onProgress(done / total);
    return r;
  };
  const inFlight: Promise<unknown>[] = [];
  for (let seq = 0; seq < total - 1; seq++) {
    // Removed from the composer meanwhile: the rest isn't sent (the daemon drops the part).
    if (gone()) return undefined;
    const sent = put(seq);
    sent.catch(() => {}); // awaited in turn below; a part that fails meanwhile isn't "unhandled"
    inFlight.push(sent);
    if (seq === 0 || inFlight.length >= CHUNKS_IN_FLIGHT) await inFlight.shift();
  }
  await Promise.all(inFlight);
  if (gone()) return undefined;
  const r = await put(total - 1);
  if (!r?.path) throw new Error("no path came back");
  return r.path;
}

/** This Mac's files, read (a test puts its own here). */
export const disk = { read: (path: string): Promise<Uint8Array> => readFile(path) };

/** The start page's files, for an agent about to start on another machine: uploaded to its staging
 * folder, where `agents.create` takes them from; each chip shows how far it is. The list with
 * their paths there, without those taken off meanwhile; undefined when one failed (a toast says
 * which and why). */
export async function stageOn(machine: string, list: Attachment[]): Promise<Attachment[] | undefined> {
  const out: Attachment[] = [];
  const gone = (key: number) => !untracked(attachments)[NEW_DRAFT]?.some((x) => x.key === key);
  const progress = (key: number, p: number | undefined) => setAttachments(NEW_DRAFT, (l) => l.map((x) => (x.key === key ? { ...x, progress: p } : x)));
  const done = () => list.forEach((x) => progress(x.key, undefined));
  for (const a of list) {
    if (!a.path || gone(a.key)) continue;
    progress(a.key, 0);
    try {
      const bytes = await disk.read(a.path);
      if (bytes.length > UPLOAD_MAX_BYTES) throw new Error("it is over 25 MB, the most another machine takes");
      const path = await sendChunks("files.stageChunk", { machine }, a.name, bytes, () => gone(a.key), (p) => progress(a.key, p));
      if (path) out.push({ ...a, path });
    } catch (e) {
      const old = (e as { kind?: string })?.kind === "unknown_method";
      toast(`Couldn't send ${a.name} to ${machineName(machine)}: ${old ? "its Shepherd is an older version. Update it, or attach the file once the agent has started." : errorText(e, undefined, machine)}`, "error");
      done();
      return undefined;
    }
  }
  const kept = out.filter((x) => !gone(x.key));
  done();
  return kept;
}

export const removeAttachment = (id: string, key: number) => setAttachments(id, (l) => l.filter((a) => a.key !== key));
export const clearAttachments = (id: string) => setAttachments(id, () => []);
/** Put back attachments a failed send took off. */
export const restoreAttachments = (id: string, list: Attachment[]) => setAttachments(id, (l) => [...list, ...l]);

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
function toBase64(bytes: Uint8Array): string {
  let out = "";
  let i = 0;
  for (; i + 2 < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
    out += B64[n >> 18] + B64[(n >> 12) & 63] + B64[(n >> 6) & 63] + B64[n & 63];
  }
  if (i < bytes.length) {
    const n = (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8);
    out += B64[n >> 18] + B64[(n >> 12) & 63] + (i + 1 < bytes.length ? B64[(n >> 6) & 63] : "=") + "=";
  }
  return out;
}

/** The message as the CLI receives it: the text, then each attached file's path. Images go
 * apart, so the core can attach them the way each CLI takes images (natively in Codex). */
export function withAttachments(text: string, list: Attachment[]): { text: string; images: string[] } {
  const ready = list.filter((a) => a.path);
  const paths = ready.filter((a) => !a.image).map((a) => (/\s/.test(a.path!) ? `"${a.path}"` : a.path!));
  return { text: [text, paths.join(" ")].filter((x) => x.trim()).join("\n"), images: ready.filter((a) => a.image).map((a) => a.path!) };
}

// ---- worktrees ---------------------------------------------------------------
export const worktreeById = (id: string | undefined) => (id ? worktreesSig().find((w) => w.id === id) : undefined);
let worktreesTimer: ReturnType<typeof setTimeout> | undefined;
const worktreesDue = new Set<string>();
const slugOfTree = (w: { machine?: string }) => (isLocalSlug(w.machine) ? "local" : w.machine!);
/** Every machine's worktrees, or (`machine`: "local" or a slug) just that one's: another machine's
 * list crosses the link, so only the machine that changed is asked. */
export async function refreshWorktrees(machine?: string) {
  try {
    if (!machine) return worktreesSig.set((await core.call<Worktree[]>("worktrees.list")).filter((w) => !removingWorktrees.has(w.id)));
    const list = (await core.call<Worktree[]>("worktrees.list", { machine })).filter((w) => slugOfTree(w) === machine && !removingWorktrees.has(w.id));
    worktreesSig.update((l) => [...l.filter((w) => slugOfTree(w) !== machine), ...list]);
  } catch {}
}
function refreshWorktreesSoon(machine?: string) {
  worktreesDue.add(machine ? (isLocalSlug(machine) ? "local" : machine) : "");
  if (worktreesTimer) return;
  worktreesTimer = setTimeout(() => {
    worktreesTimer = undefined;
    const due = [...worktreesDue];
    worktreesDue.clear();
    if (due.includes("")) return void refreshWorktrees();
    for (const m of due) void refreshWorktrees(m);
  }, 1500);
}
/** Where a new worktree can branch from, for the repo `cwd` is in (null: not a git repository). */
export const branchesOf = (cwd: string, machine?: string) =>
  core.call<{ repo: string; current: string; branches: string[] } | null>("worktrees.branches", isLocalSlug(machine) ? { cwd } : { cwd, machine }).catch(() => null);
/** Remove a worktree with its agents. Without `force`, uncommitted changes refuse it ("dirty"). */
/** Worktrees on their way out: off the list at once, and kept off it until the core is done. */
const removingWorktrees = new Set<string>();
async function removeWorktreeNow(id: string, force: boolean, unchecked: () => void): Promise<boolean> {
  const w = worktreeById(id);
  if (removingWorktrees.has(id)) return false;
  removingWorktrees.add(id);
  worktreesSig.update((l) => l.filter((x) => x.id !== id));
  try {
    const r = await core.call<{ branchDeleted: boolean }>("worktrees.remove", { id, force });
    toast(w ? `Removed ${w.branch}${r.branchDeleted ? " and its merged branch" : ""}` : "Worktree removed");
    return true;
  } catch (e) {
    if ((e as { kind?: string }).kind === "unchecked") unchecked();
    else toast(`Couldn't remove the worktree: ${(e as Error).message}`, "error");
    if (w) worktreesSig.update((l) => (l.some((x) => x.id === id) ? l : [...l, w]));
    return false;
  } finally {
    removingWorktrees.delete(id);
  }
}
/** Git can't say what is uncommitted there (a damaged index): only if the user says so anyway. */
export async function removeWorktree(id: string, force: boolean): Promise<boolean> {
  const branch = worktreeById(id)?.branch ?? "it";
  let ask = false;
  if (await removeWorktreeNow(id, force, () => (ask = true))) return true;
  if (!ask) return false;
  const r = await AlertDialog.show({
    title: `Remove “${branch}” without checking it?`,
    description: "Git couldn't read the worktree, so there is no telling whether it has uncommitted changes. Any it has are deleted with its folder.",
    actions: [
      { id: "cancel", label: "Cancel", role: "cancel" },
      { id: "remove", label: "Remove Anyway", role: "destructive" },
    ],
  });
  return r.action === "remove" && removeWorktreeNow(id, true, () => {});
}
/** A worktree's setup run again, after it failed or was stopped. */
export async function rerunSetup(id: string) {
  await run("Couldn't run the setup", () => core.call("worktrees.setup", { id }), id);
}
const merging = new Set<string>();
export async function mergeWorktree(id: string) {
  if (merging.has(id)) return undefined;
  merging.add(id);
  const w = worktreeById(id);
  toast(`Merging ${w?.branch ?? "the branch"}${w?.baseBranch ? ` into ${w.baseBranch}` : ""}…`, "hint");
  try {
    const r = await run("Couldn't merge", () => core.call<{ into: string }>("worktrees.merge", { id }), id);
    if (r) toast(`Merged ${w?.branch ?? "the branch"} into ${r.into}`);
    refreshWorktrees();
    return r;
  } finally {
    merging.delete(id);
  }
}

// ---- the changes inspector (⌥⌘0) -------------------------------------------------
export type ChangeScope = "turn" | "uncommitted" | "branch";
const changeScope = signal<Record<string, ChangeScope>>({});
/** The one pane open beside the chat, if any. */
const sideShown = signal<SidePane | null>(null);
export function showSide(pane: SidePane | null) {
  if (untracked(sideShown) === pane) return;
  if (!reduced()) LayoutAnimation.configureNext(LayoutAnimation.create(dur.base, "easeInEaseOut", "opacity"));
  batch(() => {
    sideShown.set(pane);
    if (!pane) sidebarKept.set(false);
  });
}
/** One is beside the chat in view (as AgentView shows them: never beside Shepherd's). */
function paneOnScreen(): boolean {
  const pane = sideShown();
  const a = pane && !archSig() ? agentById(selectedAgentId() ?? "") : undefined;
  return !!a && (pane === "swarm" ? !!swarmOf(a) : a.role !== "bot" && (pane !== "browser" || !!a.cwd));
}
const sidePane = (pane: SidePane) => [() => sideShown() === pane && !archSig(), (on = untracked(sideShown) !== pane || !!untracked(archSig)) => uncover() || showSide(on ? pane : untracked(sideShown) === pane ? null : untracked(sideShown))] as const;
export const [isChangesShown, toggleChanges] = sidePane("changes");
/** The Files pane: the agent's project, a file at a time (read where the agent runs). */
export const [isFilesShown, toggleFiles] = sidePane("files");
/** The swarm pane: the board, members and map of the swarm the agent shown is in. */
export const [isSwarmShown, toggleSwarm] = sidePane("swarm");
/** The browser pane (lib/web.ts holds its pages). */
export const [isBrowserShown, toggleBrowser] = sidePane("browser");

// ---- swarms (lib/swarms.ts holds them) --------------------------------------------
/** "/swarm <task>" in an agent's chat: it becomes the coordinator. Shown at once, as a message is;
 * undefined when it couldn't start (the bubble goes, and the caller puts the draft back). */
export async function startSwarmFrom(id: string, task: string, images: string[] = []) {
  takeBack(id);
  const key = addPending(id, task, images);
  const hold = holdName("state");
  const turn = agentsById()[id]?.turn;
  holdPick(id, hold, { state: "working" }, (x) => (x.state !== "idle" && x.state !== "done" ? true : x.turn !== turn), 90_000);
  bumpSending(id, 1);
  try {
    void reopenLatest(id);
    const r = await run("Couldn't start the swarm", () => core.call<{ swarm: Swarm; agent: Agent }>("swarm.start", { agent: id, task, images, models: swarmModelsOn(agentById(id)?.machine) }), id);
    if (r) noModelsThere(agentById(id)?.machine);
    if (!r) {
      dropPending(id, key);
      dropPick(id, hold);
      return undefined;
    }
    pendingSends.update((m) => (m[id] ? { ...m, [id]: m[id].map((p) => (p.key === key ? { ...p, answered: true } : p)) } : m));
    checkDelivered(id, key, hold);
    if (r.swarm) setSwarms([r.swarm, ...untracked(swarms).filter((s) => s.id !== r.swarm.id)]);
    return r;
  } finally {
    bumpSending(id, -1);
  }
}
/** Starts whose answer didn't come: the same one asked again goes under the same id, so a core that had
 * started it after all doesn't start a second team. */
const lostStarts = new Map<string, { mid: string; ms: number }>();
/** A swarm in a new chat, from the start screen. `same`: what was asked for as it stands on this Mac
 * (files sent to another machine get new paths there each time). */
export async function createSwarm(create: Parameters<typeof createAgent>[0], task: string, same: string) {
  const lost = lostStarts.get(same);
  const mid = lost && Date.now() - lost.ms < LOST_FOR_MS ? lost.mid : hex16();
  const r = await run("Couldn't start the swarm", () => core.call<{ swarm: Swarm; agent: Agent }>("swarm.start", { machine: isLocalSlug(create.machine) ? undefined : create.machine, create: { ...create, machine: undefined }, task, mid, models: swarmModelsOn(create.machine) }), undefined, create.machine);
  if (!r?.agent) return void lostStarts.set(same, { mid, ms: Date.now() });
  lostStarts.delete(same);
  noModelsThere(create.machine);
  putAgent(r.agent);
  if (r.swarm) setSwarms([r.swarm, ...untracked(swarms).filter((s) => s.id !== r.swarm.id)]);
  return r.agent;
}
/** Under way: pressed again meanwhile, the same thing isn't asked twice. */
const swarmCalls = new Set<string>();
/** Those that take longer than a blink (another machine's): what was pressed is dimmed, and said. */
const slowCalls = signal<Record<string, { id: string; method: string; name?: string }>>({});
export const swarmBusy = (id: string, method: string) => Object.values(slowCalls()).some((c) => c.id === id && c.method === method);
/** "Pausing…": what a swarm was told and hasn't answered yet. */
export function swarmDoing(id: string): string {
  const words: Record<string, (name?: string) => string> = { "swarm.pause": () => "Pausing…", "swarm.resume": () => "Continuing…", "swarm.end": () => "Ending…", "swarm.remove": (name) => `Removing ${name}…` };
  for (const c of Object.values(slowCalls())) if (c.id === id && words[c.method]) return words[c.method]!(c.name);
  return "";
}
const swarmCall = async (what: string, method: string, p: Record<string, unknown>) => {
  const key = `${method} ${JSON.stringify(p)}`;
  if (swarmCalls.has(key)) return undefined;
  swarmCalls.add(key);
  const slow = setTimeout(() => slowCalls.update((m) => ({ ...m, [key]: { id: String(p.id), method, name: p.name as string | undefined } })), 250);
  try {
    return await run(what, () => core.call(method, p).then(() => true), undefined, swarmById(String(p.id))?.machine);
  } finally {
    clearTimeout(slow);
    swarmCalls.delete(key);
    if (untracked(slowCalls)[key]) slowCalls.update(({ [key]: _, ...rest }) => rest);
  }
};
/** The user's word on the board: to whom it names, else to who asked (`ask`, the question shown), else
 * to the coordinator. */
export const postToSwarm = (id: string, text: string, ask?: number, mid?: string) => swarmCall("Couldn't post", "swarm.post", { id, text, ask, mid });
export const dismissAsk = (id: string, ask?: number) => swarmCall("Couldn't dismiss it", "swarm.dismiss", { id, ask });
/** The board, with the cursor in its field. */
export const writeToSwarm = () => {
  setSwarmTab("board");
  toggleSwarm(true);
  boardFocus.update((n) => n + 1);
};
export const pauseSwarm = (id: string) => swarmCall("Couldn't pause the swarm", "swarm.pause", { id });
export const resumeSwarm = (id: string) => swarmCall("Couldn't continue the swarm", "swarm.resume", { id });
export const endSwarm = (id: string) => swarmCall("Couldn't end the swarm", "swarm.end", { id });
export const removeMember = (id: string, name: string) => swarmCall(`Couldn't remove ${name}`, "swarm.remove", { id, name });
/** New Swarm…: the start screen, set to start one. */
const newAsSwarmSig = signal(false);
export const newAsSwarm = () => newAsSwarmSig();
export const setNewAsSwarm = (on: boolean) => newAsSwarmSig.set(on);
export function startNewSwarm(place?: StartPlace) {
  startNewAgent(place);
  newAsSwarmSig.set(true);
}
export interface FileText {
  path: string;
  size: number;
  /** A picture's copy on this Mac, or the address a PDF or an SVG loads from. */
  view?: { path?: string; url?: string };
  text?: string;
  binary?: true;
  truncated?: true;
}
export const readProjectFile = (id: string, path: string) => core.call<FileText>("files.read", { id, path });
export const fileUrl = (path: string) => "file://" + path.split("/").map(encodeURIComponent).join("/");
/** Files shown as what they are, not as text. An SVG is both. */
export const isPicturePath = (path: string) => /\.(png|jpe?g|gif|webp|hei[cf]|bmp|tiff?|pdf|svg)$/i.test(path);
export const isSvgPath = (path: string) => /\.svg$/i.test(path);
/** A file as the viewer shows it: a picture or a PDF as a copy fetched now, anything else as its text (`read`,
 * when that was read already). */
export async function readForView(id: string, path: string, read?: FileText): Promise<FileText> {
  if (!isPicturePath(path)) return read ?? readProjectFile(id, path);
  const shown = core.call<{ size: number; path?: string; url?: string }>("files.show", { id, path }).then((r): FileText => ({ path, size: r.size, view: r.path ? { path: r.path } : { url: r.url } }));
  if (!isSvgPath(path)) return shown;
  // Its source at least, when it can't be drawn.
  const [view, text] = await Promise.all([shown.catch(() => null), read ?? readProjectFile(id, path)]);
  return view ? { ...text, view: view.view } : text;
}
/** The project's files again now, not when the 20 s cache lapses. */
export function refreshFiles(id: string) {
  askFiles(id, true);
}
/** A worktree agent's changes are its branch's by default; other agents', what isn't committed. */
export const changeScopeOf = (id: string): ChangeScope => changeScope()[id] ?? (agentById(id)?.worktree ? "branch" : "uncommitted");
export const setChangeScope = (id: string, scope: ChangeScope) => changeScope.update((m) => ({ ...m, [id]: scope }));
export const loadChanges = (id: string, scope: ChangeScope) =>
  core.call<{ diff: string | null; base?: string; turn?: number; running?: boolean; noGit?: boolean; top?: string }>("changes.diff", { id, scope });

// ---- git around an agent: its turns, and commit / push / pull request ----------------------
export interface RepoState {
  branch: string | null;
  detached: boolean;
  upstream?: string;
  ahead: number;
  behind: number;
  remote?: string;
  dirty: number;
  hasCommits: boolean;
  gh: boolean;
  defaultBranch?: string;
}
export interface PullRequest {
  number: number;
  url: string;
  title: string;
  state: "OPEN" | "CLOSED" | "MERGED";
  draft: boolean;
  review?: string;
  checks: "none" | "pending" | "pass" | "fail";
}
export interface Turn {
  n: number;
  startMs: number;
  endMs?: number;
  restored?: boolean;
  running: boolean;
}
const gitStates = signal<Record<string, RepoState | null>>({});
const prs = signal<Record<string, PullRequest | null>>({});
const turnLists = signal<Record<string, Turn[]>>({});
/** Bumped when an agent's turns change (a checkpoint closed, a turn undone): views reload. */
const turnTicks = signal<Record<string, number>>({});
export const gitStateOf = (id: string) => gitStates()[id];
export const pullRequestOf = (id: string) => prs()[id];
export const turnsOf = (id: string) => turnLists()[id] ?? [];
export const turnTick = (id: string) => turnTicks()[id] ?? 0;

/** The agent's repo state, its turns, and its pull request (GitHub is asked at most once a minute). */
export async function refreshGit(id: string, fresh = false) {
  // Its machine away or slow: that says nothing about the repo, so the last state stays.
  let away = false;
  const [st, turns] = await Promise.all([
    core.call<RepoState | null>("git.state", { id }).catch((e) => ((away ||= unreachableError(e)), null)),
    core.call<Turn[]>("turns.list", { id }).catch((e) => ((away ||= unreachableError(e)), [] as Turn[])),
  ]);
  if (away) return;
  // Written only when something changed: menus and views that read the whole record don't follow
  // every refresh.
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  batch(() => {
    if (!same(untracked(gitStates)[id], st)) gitStates.update((m) => ({ ...m, [id]: st }));
    turnLists.update((m) => ({ ...m, [id]: turns }));
  });
  const pr = st?.upstream && st.gh ? await core.call<PullRequest | null>("git.pr", { id, fresh }).catch(() => null) : null;
  if (!(id in untracked(prs)) || !same(untracked(prs)[id], pr)) prs.update((m) => ({ ...m, [id]: pr }));
}

export async function commitChanges(id: string, paths: string[], message: string, andPush: boolean) {
  const r = await run("Couldn't commit", () => core.call<{ sha: string }>("git.commit", { id, paths, message }), id);
  if (!r) return false;
  if (andPush) {
    const p = await run("Committed, but couldn't push", () => core.call<{ upstream: string }>("git.push", { id }), id);
    toast(p ? `Committed ${r.sha} and pushed to ${p.upstream}` : `Committed ${r.sha}`);
  } else toast(`Committed ${r.sha}`);
  bumpTurns(id);
  void refreshGit(id, true);
  return true;
}

export async function pushBranch(id: string) {
  const p = await run("Couldn't push", () => core.call<{ upstream: string }>("git.push", { id }), id);
  if (p) toast(`Pushed to ${p.upstream}`);
  void refreshGit(id, true);
}

export async function createPullRequest(id: string, title: string, body: string, draft: boolean) {
  const r = await run("Couldn't open the pull request", () => core.call<{ url: string }>("git.createPr", { id, title, body, draft }), id);
  if (r) {
    toast("Pull request opened");
    void refreshGit(id, true);
  }
  return r;
}

export async function discardChanges(id: string, path: string) {
  await run("Couldn't discard", () => core.call("git.discard", { id, path }).then(() => true), id);
  // Read again either way: a failed discard's file comes back on the list.
  bumpTurns(id);
}

export async function undoTurn(id: string, n: number) {
  const r = await run("Couldn't undo the turn", () => core.call<{ restored: number; removed: number; skipped?: string[] }>("turns.restore", { id, n }), id);
  if (r)
    toast(
      `Undid turn ${n}: ${r.restored} file${r.restored === 1 ? "" : "s"} put back${r.removed ? `, ${r.removed} removed` : ""}` +
        (r.skipped?.length ? ` (left ${r.skipped.join(", ")}: a repository of its own)` : ""),
    );
  bumpTurns(id);
}

function bumpTurns(id: string) {
  turnTicks.update((m) => ({ ...m, [id]: (m[id] ?? 0) + 1 }));
}
/** Open an agent's changes in the inspector. */
export function showChanges(id: string, scope?: ChangeScope) {
  select(id);
  if (scope) setChangeScope(id, scope);
  toggleChanges(true);
}
