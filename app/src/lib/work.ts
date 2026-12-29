// The work beside Shepherd's chat: its workers, by what the user does next about each. Plain
// functions over agents, worktrees and pull requests; features/Work.tsx draws them.
import type { Agent, Worktree } from "./core";
import type { PullRequest } from "../store";
import { listTime } from "./format";
import { tr } from "./i18n";
import { standingOf, statusOf } from "./status";

/** A workspace's thread key, as the core makes it from the folder's name (see projectKey there). */
export const keyOf = (name: string) => name.trim().toLowerCase().replace(/\s+/g, "-").replace(/[^a-z0-9._\u4e00-\u9fff-]/g, "");
const base = (path: string) => path.replace(/[\\/]+$/, "").split(/[\\/]/).pop() ?? "";
/** The project a worker works in, as its thread's key; "" for work with no project (a scratch folder). */
export const projectOf = (a: Agent) => (a.scratch ? "" : a.workProject || keyOf(base(a.worktree?.repo ?? a.cwd)));

export type WorkGroup = "needs" | "ready" | "working" | "idle";
export const WORK_GROUPS: { id: WorkGroup; title: string }[] = [
  { id: "needs", title: "Needs you" },
  { id: "ready", title: "Ready for review" },
  { id: "working", title: "Working" },
  { id: "idle", title: "Idle" },
];

/** What the user does next about it: answer it, look at what it made, or nothing yet. */
export function workGroup(a: Agent, tree?: Worktree, pr?: PullRequest | null): WorkGroup {
  const own = statusOf(a);
  if (own.standing === "needs" || own.standing === "error") return "needs";
  // (One that waits for a shell or a sub-agent too: what its worktree holds isn't finished.)
  if (own.busy) return "working";
  if (pr) return pr.state === "OPEN" ? "ready" : "idle";
  const st = tree?.status;
  return st?.exists && !st.merged && (st.ahead > 0 || st.dirty > 0) ? "ready" : "idle";
}

const count = (n: number, one: string, many: string) => tr(n === 1 ? one : many, { n });

/** Its second line: the question, what there is to review, the step it is at, or its last words. */
export function workLine(a: Agent, tree?: Worktree, pr?: PullRequest | null): { text: string; tone?: "good" | "bad" } {
  const g = workGroup(a, tree, pr);
  if (g === "needs") return standingOf(a) === "error" ? { text: tr("Stopped with an error"), tone: "bad" } : { text: (a.prompt?.question ?? a.statusMsg ?? "").split("\n")[0] || tr("Waiting for your answer") };
  if (g === "working") {
    const now = statusOf(a);
    if (now.standing === "paused") return { text: tr("Usage limit · continues at %{time}", { time: listTime(a.resumeAtMs!) }) };
    if (now.standing === "waiting") return { text: [tr(now.words, now.vars), a.waitsFor?.n === 1 ? a.waitsFor.title : ""].filter(Boolean).join(" · ") };
    return { text: a.step || a.activity || tr(now.standing === "starting" ? "Starting…" : "Working…") };
  }
  if (g === "ready") {
    if (pr) {
      const checks = pr.checks === "pass" ? tr("Checks passing") : pr.checks === "fail" ? tr("Checks failing") : pr.checks === "pending" ? tr("Checks running") : "";
      const state = pr.review === "CHANGES_REQUESTED" ? tr("Changes requested") : pr.review === "APPROVED" ? tr("Approved") : pr.draft ? tr("Draft") : "";
      return { text: [`#${pr.number}`, checks, state].filter(Boolean).join(" · "), tone: pr.checks === "fail" || pr.review === "CHANGES_REQUESTED" ? "bad" : pr.checks === "pass" ? "good" : undefined };
    }
    const st = tree!.status!;
    return { text: [st.ahead ? count(st.ahead, "%{n} commit", "%{n} commits") : "", st.dirty ? count(st.dirty, "%{n} file not committed", "%{n} files not committed") : ""].filter(Boolean).join(" · ") };
  }
  if (pr?.state === "MERGED" || tree?.status?.merged) return { text: tr("Merged") };
  return { text: (a.lastText ?? "").split("\n").find((l) => l.trim())?.replace(/[*_`#>]+/g, "").trim() || tr("Finished") };
}

/** Workers in their groups, the latest first (one at work keeps its place: by when it began). */
export function groupWork(list: readonly Agent[], of: (a: Agent) => { tree?: Worktree; pr?: PullRequest | null }): Record<WorkGroup, Agent[]> {
  const out: Record<WorkGroup, Agent[]> = { needs: [], ready: [], working: [], idle: [] };
  for (const a of list) {
    const { tree, pr } = of(a);
    out[workGroup(a, tree, pr)].push(a);
  }
  const at = (a: Agent) => a.workingSinceMs ?? a.waitsFor?.sinceMs ?? a.activityMs;
  for (const l of Object.values(out)) l.sort((x, y) => at(y) - at(x) || (x.id < y.id ? -1 : 1));
  return out;
}
