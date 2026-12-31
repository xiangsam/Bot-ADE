// The swarms the core runs (core/src/swarm.ts), as the app shows them: which agents are in one, what
// each swarm needs, its board (loaded as it grows), and what of the swarm view is open.
import { asksUser, isBusy, standingOf } from "./status";
import { batch, computed, signal, untracked } from "nsh";
import { core, type Agent, type ChatItem, type Swarm, type SwarmPost } from "./core";

export const COORDINATOR = "coordinator";

/** The task of a "/swarm <task>" message: "" for a bare "/swarm", undefined for any other text. */
export function swarmTask(text: string): string | undefined {
  const m = /^\s*\/swarm(?:\s+([\s\S]*))?$/.exec(text);
  return m ? (m[1] ?? "").trim() : undefined;
}

/** A row the swarm's board (or its coordinator) wrote into a member's chat: not the user's words. */
export const isBoardItem = (it: ChatItem | undefined): boolean => it?.kind === "user" && !!it.swarm && it.swarm.kind !== "start";

const swarmsSig = signal<Swarm[]>([]);
export const swarms = () => swarmsSig();
const byId = computed(() => new Map(swarmsSig().map((s) => [s.id, s])));
export const swarmById = (id: string | undefined): Swarm | undefined => (id ? byId().get(id) : undefined);
/** The swarm an agent is in: as its coordinator, or as a worker. */
export const swarmOf = (a: Agent | undefined): Swarm | undefined => swarmById(a?.swarm?.id);
export const leadsSwarm = (a: Agent | undefined): boolean => !!a?.swarm && a.swarm.name === COORDINATOR;
/** The swarm an agent is a worker of. */
export const workerIn = (a: Agent | undefined): Swarm | undefined => (a?.swarm && !leadsSwarm(a) ? swarmOf(a) : undefined);
/** How a member is written: "@parser"; the user is "You". */
export const nameOf = (name: string) => (name === "you" ? "You" : name === "monitor" ? "Shepherd" : name);

/** What each swarm held looked like as it came: compared with, not made again. */
const asText = new WeakMap<Swarm, string>();
export function setSwarms(list: Swarm[]) {
  const was = untracked(swarmsSig);
  const old = new Map(was.map((s) => [s.id, s]));
  let same = was.length === list.length;
  // One that didn't change stays the same object, so what shows it isn't drawn again.
  const next = list.map((s, i) => {
    const o = old.get(s.id);
    const text = JSON.stringify(s);
    if (o && (asText.get(o) ?? JSON.stringify(o)) === text) {
      if (was[i] !== o) same = false;
      return o;
    }
    asText.set(s, text);
    same = false;
    return s;
  });
  if (!same) swarmsSig.set(next);
}
export async function refreshSwarms() {
  try {
    const list = await core.call<Swarm[]>("swarms.list");
    if (Array.isArray(list)) setSwarms(list);
  } catch {
    // An older core has none.
  }
}

/** A swarm waits on the user: a member asked them, its coordinator stopped, or everyone went quiet
 * with the task unfinished. */
export const swarmAsks = (s: Swarm | undefined): boolean => !!s && s.status !== "done" && (!!s.ask || (s.status === "active" && (!!s.stalled || !!s.stopped)));

// ---- the board ----------------------------------------------------------------------------------
const boards = signal<Record<string, SwarmPost[]>>({});
const NO_POSTS: SwarmPost[] = [];
export const boardOf = (id: string) => boards()[id];
export const postsOf = (id: string) => boards()[id] ?? NO_POSTS;
const loading = new Set<string>();
/** Boards that couldn't be read, after a few tries. */
const failedSig = signal<Record<string, boolean>>({});
export const boardFailed = (id: string) => !!failedSig()[id];
const setFailed = (id: string, on: boolean) => {
  if (!!untracked(failedSig)[id] !== on) failedSig.update((m) => ({ ...m, [id]: on }));
};
/** Boards to read again from the start: shown as they were until then. */
const staleSig = signal<Record<string, true>>({});
export const boardStale = (id: string) => !!staleSig()[id];
/** Counts each time the boards were forgotten: an answer asked for before it is dropped. */
let era = 0;
/** How many posts the app keeps of one board: as many as the core. */
const KEPT = 500;
/** Brings a board up to date: only the posts after those it has. */
export async function loadBoard(id: string, tries = 3): Promise<void> {
  if (loading.has(id)) return;
  loading.add(id);
  let again = false, lost = false, grew = false;
  const mine = era;
  setFailed(id, false);
  try {
    const anew = !!untracked(staleSig)[id];
    const since = anew ? 0 : (untracked(boards)[id]?.at(-1)?.seq ?? 0);
    const r = await core.call<{ id: string; seq: number; posts: SwarmPost[] }>("swarm.board", { id, since });
    if (mine === era) batch(() => {
      const now = anew ? undefined : untracked(boards)[id];
      if (anew) staleSig.update(({ [id]: _, ...rest }) => rest);
      const fresh = (r?.posts ?? []).filter((p) => p.seq > (now?.at(-1)?.seq ?? 0));
      grew = fresh.length > 0;
      if (!now || fresh.length) boards.update((m) => ({ ...m, [id]: [...(now ?? []), ...fresh].slice(-KEPT) }));
      // First seen in this run of the app: none of it is new.
      if (untracked(seenSig)[id] === undefined) seenSig.update((m) => ({ ...m, [id]: r?.seq ?? 0 }));
    });
    // (Only while it brings something: a count ahead of its posts isn't chased.)
    again = mine !== era || (grew && (untracked(() => swarmById(id))?.seq ?? 0) > r.seq);
  } catch {
    // The core restarted, or a call was lost: a moment later, again.
    lost = true;
  } finally {
    loading.delete(id);
  }
  if (again) return loadBoard(id);
  if (!lost || !untracked(() => swarmById(id))) return;
  if (tries <= 1) return setFailed(id, true);
  await new Promise((r) => setTimeout(r, 1200));
  return loadBoard(id, tries - 1);
}
/** A core that restarted may have counted on: every board is read again from the start when shown.
 * (What was read stays in view meanwhile.) `machine`: only those of the swarms there. */
export const forgetBoards = (machine?: string) => {
  era++;
  const ids = Object.keys(untracked(boards)).filter((id) => !machine || id.startsWith(`${machine}:`));
  if (ids.length) staleSig.update((m) => ({ ...m, ...Object.fromEntries(ids.map((id) => [id, true as const])) }));
};

/** The last post seen of each board: the "New" line goes after it. */
const seenSig = signal<Record<string, number>>({});
export const seenOf = (id: string) => seenSig()[id];
export const markBoardSeen = (id: string) => {
  const seq = untracked(() => postsOf(id)).at(-1)?.seq;
  if (seq !== undefined && untracked(seenSig)[id] !== seq) seenSig.update((m) => ({ ...m, [id]: seq }));
};

// ---- what is open -------------------------------------------------------------------------------
export type SwarmTab = "board" | "members" | "graph";
const tabSig = signal<SwarmTab>("board");
export const swarmTab = () => tabSig();
export const setSwarmTab = (t: SwarmTab) => tabSig.set(t);
/** Asks for the board's field: the pane's board takes the cursor once it is there. */
export const boardFocus = signal(0);
/** Only one member's posts on the board. */
const onlySig = signal<Record<string, string>>({});
export const boardOnly = (id: string): string | undefined => onlySig()[id];
export const setBoardOnly = (id: string, name: string | undefined) => onlySig.update(({ [id]: _, ...rest }) => (name ? { ...rest, [id]: name } : rest));

/** The swarms whose rows the user opened in the sidebar (kept across launches, the latest). */
const openSig = signal<readonly string[]>([]);
const OPEN_KEPT = 50;
/** Its members' rows show under the coordinator's. Folded until opened: a swarm has up to a dozen
 * workers, and a few of them would leave no room for the other agents. */
export const swarmUnfolded = (s: Swarm): boolean => openSig().includes(s.id);
export const setOpenSwarms = (ids: unknown) => Array.isArray(ids) && openSig.set(ids.filter((x): x is string => typeof x === "string"));
export function setSwarmUnfolded(id: string, open: boolean) {
  if (untracked(openSig).includes(id) === open) return;
  openSig.update((l) => (open ? [...l, id].slice(-OPEN_KEPT) : l.filter((x) => x !== id)));
  core.call("prefs.set", { openSwarms: untracked(openSig) }).catch(() => {});
}

/** Its turn is over, its command (or helper) runs on. */
export const runsBehind = (a: Agent | undefined): boolean => !!a && standingOf(a) === "waiting";
/** "2 working · 1 idle": its workers in words, by how each stands (lib/status.ts). `idle`: at rest until a post
 * names it, or not started yet; `waiting`: on what it runs itself. */
export function swarmCounts(s: Swarm, agentOf: (id: string) => Agent | undefined) {
  let working = 0, idle = 0, needs = 0, later = 0, total = 0, waiting = 0;
  for (const m of s.members) {
    if (m.removed || m.name === COORDINATOR) continue;
    total++;
    const a = m.agent ? agentOf(m.agent) : undefined;
    if (!m.agent) later++;
    else if (a && asksUser(a)) needs++;
    else if (runsBehind(a)) waiting++;
    else if (a && isBusy(a)) working++;
    else idle++;
  }
  return { working, idle, needs, later, total, waiting };
}
export function countsText(c: ReturnType<typeof swarmCounts>): string {
  const n = c.idle + c.later;
  return [c.needs ? `${c.needs} need${c.needs === 1 ? "s" : ""} you` : "", c.working ? `${c.working} working` : "", c.waiting ? `${c.waiting} waiting` : "", n ? `${n} idle` : ""].filter(Boolean).join(" · ");
}
/** Its tasks done, of those still wanted. */
export const swarmProgress = (s: Swarm) => {
  const wanted = s.tasks.filter((t) => !t.dropped);
  return { done: wanted.filter((t) => t.doneMs).length, total: wanted.length };
};
