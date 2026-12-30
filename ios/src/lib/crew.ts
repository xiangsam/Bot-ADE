// Who works for whom, and the order the lists have: plain functions over agents, which store.ts keeps
// up to date. A worker of Shepherd's stands under the thread its news goes to, as on the Mac
// (workIndex in app/src/store.ts); a swarm's member stands under its coordinator.
import { asksYou, stands } from "./stands.ts";
import type { Agent } from "./types.ts";

/** A project's thread key, as the core makes it from the folder's name (projectKey there). */
export const keyOf = (name: string) => name.trim().toLowerCase().replace(/\s+/g, "-").replace(/[^a-z0-9._\u4e00-\u9fff-]/g, "");
const base = (path: string) => path.replace(/[\\/]+$/, "").split(/[\\/]/).pop() ?? "";
/** The project a worker works in, as its thread's key; "" for work with no project (a scratch folder). */
export const projectOf = (a: Agent) => (a.scratch ? "" : a.workProject || keyOf(base(a.worktree?.repo ?? a.cwd)));
/** The project as the lists name it: a worktree goes by its repository. */
export const projectName = (a: Agent) => (a.scratch ? "Scratch" : a.worktree?.repoName || a.project);

/** In a swarm, but not the one that leads it. */
export const isMember = (a: Agent) => !!a.swarm && a.swarm.name !== "coordinator";

type Thread = { id: string; kind: "general" | "project" | "custom"; project?: string };
/** The thread a worker's news goes to: its project's, else the one that started it, else the main
 * chat. `also`: a topic keeps those it started in a project. */
export function threadFor(a: Agent, threads: readonly Thread[]): { home: string; also?: string } | undefined {
  const project = projectOf(a);
  const by = a.by ? threads.find((t) => t.id === a.by) : undefined;
  // (One of the same name on another machine is another project: its own leader first.)
  const t = (project && by?.kind === "project" && by.project === project ? by : undefined) ?? (project ? threads.find((x) => x.kind === "project" && x.project === project) : undefined) ?? by ?? threads.find((x) => x.kind === "general");
  return t && { home: t.id, ...(by && by !== t && by.kind === "custom" ? { also: by.id } : {}) };
}

const busy = (a: Agent) => stands(a).busy;
/** One at work keeps its place: by when it began, not by its last write. */
const at = (a: Agent) => (busy(a) ? (a.workingSinceMs ?? a.activityMs) : a.activityMs);
const latest = (x: Agent, y: Agent) => at(y) - at(x) || (x.id < y.id ? -1 : 1);

export type CrewGroup = "needs" | "working" | "done";
export const CREW_GROUPS: { id: CrewGroup; title: string }[] = [
  { id: "needs", title: "Needs you" },
  { id: "working", title: "Working" },
  { id: "done", title: "Idle" },
];
export function groupCrew(list: readonly Agent[]): Record<CrewGroup, Agent[]> {
  const out: Record<CrewGroup, Agent[]> = { needs: [], working: [], done: [] };
  for (const a of list) out[asksYou(stands(a)) ? "needs" : busy(a) ? "working" : "done"].push(a);
  for (const l of Object.values(out)) l.sort(latest);
  return out;
}
/** "3 workers · 1 needs you · 2 working", in parts; none without workers. */
export function crewLine(g: Record<CrewGroup, Agent[]>): { needs: string; rest: string } | undefined {
  const n = g.needs.length + g.working.length + g.done.length;
  if (!n) return undefined;
  return {
    needs: g.needs.length ? `${g.needs.length} ${g.needs.length === 1 ? "needs" : "need"} you` : "",
    rest: [g.working.length ? `${g.working.length} working` : "", `${n} ${n === 1 ? "worker" : "workers"}`].filter(Boolean).join(" · "),
  };
}

export type ListSection = "needs" | "pinned" | "working" | "today" | "yesterday" | "earlier";
/** As the Mac's sidebar has them; the last is folded until asked for. */
export const LIST_SECTIONS: { id: ListSection; title: string }[] = [
  { id: "needs", title: "Needs You" },
  { id: "pinned", title: "Pinned" },
  { id: "working", title: "Working" },
  { id: "today", title: "Today" },
  { id: "yesterday", title: "Yesterday" },
  { id: "earlier", title: "Earlier" },
];
/** The user's agents by what they do next about each, then by when it last moved. */
export function sections(list: readonly Agent[], asks: (a: Agent) => boolean, now = Date.now()): Record<ListSection, Agent[]> {
  const out: Record<ListSection, Agent[]> = { needs: [], pinned: [], working: [], today: [], yesterday: [], earlier: [] };
  const today = new Date(now).setHours(0, 0, 0, 0);
  for (const a of list) out[asks(a) ? "needs" : a.pinned ? "pinned" : busy(a) ? "working" : a.activityMs >= today ? "today" : a.activityMs >= today - 86_400_000 ? "yesterday" : "earlier"].push(a);
  for (const l of Object.values(out)) l.sort(latest);
  return out;
}

export const matchesAgent = (a: Agent, q: string, machine: string) => `${a.title} ${projectName(a)} ${a.providerLabel} ${machine} ${a.worktree?.branch ?? ""} ${a.lastText ?? ""}`.toLowerCase().includes(q);
