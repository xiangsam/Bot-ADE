// The app's state. Signals stay private; screens read and change them through these functions.
import { batch, computed, signal } from "nsh";
import { core, type Agent, type ChatItem, type ProviderId } from "./lib/core";

export type ViewMode = "chat" | "terminal";

const agentsById = signal<Record<string, Agent>>({});
const selectedId = signal<string | null>(null);
const chats = signal<Record<string, ChatItem[]>>({});
const viewModes = signal<Record<string, ViewMode>>({});
const coreState = signal<{ running: boolean; connected: boolean; error?: string; hc?: string }>({ running: false, connected: false });
const newAgentOpen = signal(false);
const paletteOpen = signal(false);
const filter = signal("");
const toasts = signal<Array<{ id: number; title: string; tone: "info" | "error" }>>([]);
const recentProjects = signal<Array<{ path: string; name: string }>>([]);
const drafts = signal<Record<string, string>>({});
const sidebarShown = signal(true);
// Agents whose chat has scrolled away from the top (the toolbar shows its separator).
const scrolled = signal<Record<string, boolean>>({});
let toastId = 1;

// ---- reads ---------------------------------------------------------------

export const agents = computed(() => Object.values(agentsById()).sort((a, b) => b.activityMs - a.activityMs));
export const selected = () => (selectedId() ? agentsById()[selectedId()!] : undefined);
export const selectedAgentId = () => selectedId();
export const agentById = (id: string) => agentsById()[id];
export const chatOf = (id: string) => chats()[id] ?? [];
export const viewModeOf = (id: string): ViewMode => viewModes()[id] ?? (agentsById()[id]?.provider === "shell" ? "terminal" : "chat");
export const coreStatus = () => coreState();
export const isNewAgentOpen = () => newAgentOpen();
export const isPaletteOpen = () => paletteOpen();
export const sidebarFilter = () => filter();
export const toastList = () => toasts();
export const projects = () => recentProjects();
export const isSidebarShown = () => sidebarShown();
export const toggleSidebar = () => sidebarShown.set(!sidebarShown());
export const isScrolled = (id: string) => !!scrolled()[id];
export function setScrolled(id: string, on: boolean) {
  if (!!scrolled()[id] !== on) scrolled.update((s) => ({ ...s, [id]: on }));
}
export const draftOf = (id: string) => drafts()[id] ?? "";

export type SectionKey = "needs" | "working" | "review" | "recent" | "ended";

export function sectionOf(a: Agent): SectionKey {
  if (a.state === "blocked" || a.state === "error") return "needs";
  if (a.state === "working" || a.state === "starting") return "working";
  if (a.state === "ended") return "ended";
  if (a.unread) return "review";
  return "recent";
}

export const sections = computed(() => {
  const q = filter().trim().toLowerCase();
  const list = agents().filter((a) => !q || `${a.title} ${a.project} ${a.providerLabel}`.toLowerCase().includes(q));
  const out: Record<SectionKey, Agent[]> = { needs: [], working: [], review: [], recent: [], ended: [] };
  for (const a of list) out[sectionOf(a)].push(a);
  return out;
});

export const attentionCount = computed(() => agents().filter((a) => sectionOf(a) === "needs").length);

// ---- writes --------------------------------------------------------------

export function select(id: string | null) {
  const prev = selectedId();
  if (prev === id) return;
  if (prev) core.call("chat.close", { id: prev }).catch(() => {});
  selectedId.set(id);
  if (id) {
    openChat(id);
    core.call("agents.seen", { id }).catch(() => {});
  }
}

async function openChat(id: string) {
  try {
    const r = await core.call<{ items: ChatItem[]; agent: Agent }>("chat.open", { id });
    batch(() => {
      chats.update((c) => ({ ...c, [id]: r.items }));
      agentsById.update((m) => ({ ...m, [id]: r.agent }));
    });
  } catch (e) {
    toast(String((e as Error).message), "error");
  }
}

export function setViewMode(id: string, mode: ViewMode) {
  viewModes.update((m) => ({ ...m, [id]: mode }));
}

export function toggleViewMode() {
  const id = selectedId();
  if (!id) return;
  setViewMode(id, viewModeOf(id) === "chat" ? "terminal" : "chat");
}

export function setNewAgentOpen(open: boolean) {
  newAgentOpen.set(open);
  if (open) refreshProjects();
}

export function setPaletteOpen(open: boolean) {
  paletteOpen.set(open);
}

export function setFilter(q: string) {
  filter.set(q);
}

export function setDraft(id: string, text: string) {
  drafts.update((d) => ({ ...d, [id]: text }));
}

export function toast(title: string, tone: "info" | "error" = "info") {
  const id = toastId++;
  toasts.update((t) => [...t.slice(-2), { id, title, tone }]);
  setTimeout(() => toasts.update((t) => t.filter((x) => x.id !== id)), tone === "error" ? 6000 : 3200);
}

export function dismissToast(id: number) {
  toasts.update((t) => t.filter((x) => x.id !== id));
}

export async function refreshProjects() {
  try {
    recentProjects.set(await core.call("projects.list"));
  } catch {}
}

/** Moves the selection to the next or previous agent in sidebar order. */
export function selectAdjacent(delta: 1 | -1) {
  const s = sections();
  const order = [...s.needs, ...s.working, ...s.review, ...s.recent, ...s.ended];
  if (!order.length) return;
  const i = order.findIndex((a) => a.id === selectedId());
  const next = order[(i + delta + order.length) % order.length] ?? order[0];
  select(next.id);
}

// ---- commands ------------------------------------------------------------

async function run<T>(what: string, fn: () => Promise<T>): Promise<T | undefined> {
  try {
    return await fn();
  } catch (e) {
    toast(`${what}: ${(e as Error).message}`, "error");
    return undefined;
  }
}

export async function createAgent(p: { provider: ProviderId; cwd: string; prompt?: string }) {
  const a = await run("Couldn't start the agent", () => core.call<Agent>("agents.create", p));
  if (!a) return undefined;
  agentsById.update((m) => ({ ...m, [a.id]: a }));
  select(a.id);
  return a;
}

export const sendMessage = (id: string, text: string) => run("Couldn't send", () => core.call("agents.send", { id, text }));
export const pressKeys = (id: string, keys: string[]) => run("Couldn't answer", () => core.call("agents.keys", { id, keys }));
export const interrupt = (id: string) => run("Couldn't interrupt", () => core.call("agents.interrupt", { id }));
export const stopAgent = (id: string) => run("Couldn't stop", () => core.call("agents.stop", { id }));
export const resumeAgent = (id: string) => run("Couldn't resume", () => core.call("agents.resume", { id }));
export const renameAgent = (id: string, title: string) => run("Couldn't rename", () => core.call("agents.rename", { id, title }));
export const revealInFinder = (path: string) => run("Couldn't open Finder", () => core.call("fs.reveal", { path }));
export const chooseFolder = () => run("Couldn't open the folder picker", () => core.call<{ path: string | null }>("fs.chooseFolder", {}));

export async function archiveAgent(id: string) {
  const s = sections();
  const order = [...s.needs, ...s.working, ...s.review, ...s.recent, ...s.ended];
  const i = order.findIndex((a) => a.id === id);
  await run("Couldn't archive", () => core.call("agents.archive", { id }));
  if (selectedId() === id) {
    const next = order[i + 1] ?? order[i - 1];
    selectedId.set(null);
    if (next && next.id !== id) select(next.id);
  }
}

// ---- wiring --------------------------------------------------------------

export function startStore() {
  core.on("core", (d) => coreState.update((s) => ({ ...s, running: d.running, error: d.error, connected: d.running ? s.connected : false })));
  core.on("connection", (d) => coreState.update((s) => ({ ...s, connected: !!d.connected, hc: d.version ?? s.hc, error: d.connected ? undefined : d.error })));
  core.on("agents", (d: { agents: Agent[]; full?: boolean }) => {
    agentsById.update((m) => {
      const next = d.full ? {} : { ...m };
      for (const a of d.agents) next[a.id] = a;
      return next;
    });
    const sel = selectedId();
    if (sel && d.agents.some((a) => a.id === sel && a.unread)) core.call("agents.seen", { id: sel }).catch(() => {});
  });
  core.on("agent.removed", (d: { id: string }) => {
    batch(() => {
      agentsById.update((m) => {
        const { [d.id]: _, ...rest } = m;
        return rest;
      });
      if (selectedId() === d.id) selectedId.set(null);
    });
  });
  core.on("chat.items", (d: { id: string; items: ChatItem[] }) => {
    chats.update((c) => {
      const list = c[d.id] ? [...c[d.id]] : [];
      const index = new Map(list.map((it, i) => [it.id, i]));
      for (const it of d.items) {
        const i = index.get(it.id);
        if (i === undefined) {
          index.set(it.id, list.length);
          list.push(it);
        } else list[i] = it;
      }
      return { ...c, [d.id]: list };
    });
  });
  core.start();
  // A reload of the UI (hot update) keeps the core; ask for the list again.
  setTimeout(async () => {
    try {
      const hello = await core.call("hello");
      coreState.update((s) => ({ ...s, connected: !!hello.connected, hc: hello.hc }));
      const list: Agent[] = await core.call("agents.list");
      agentsById.set(Object.fromEntries(list.map((a) => [a.id, a])));
      refreshProjects();
    } catch {}
  }, 300);
}
