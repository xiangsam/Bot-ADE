// Automatic worktree cleanup, off unless the user turns it on (prefs.cleanup):
// - merged: a worktree whose pull request is merged goes (its agents archived) once that is safe;
// - unusedDays: a worktree nobody has used for that many days goes, unless it has local work.
// A worktree some agent is using right now is never touched.

export interface CleanupPrefs {
  /** Archive a worktree's agents and remove it once its pull request is merged. */
  merged?: boolean;
  /** Remove a worktree no agent has used for this many days (0 or unset: never). */
  unusedDays?: number;
}

/** What the core knows about one of ADE's worktrees. */
export interface CleanupFacts {
  /** Its sessions (agents, setup, services): their state and when each last did something. */
  sessions: { state: string; activityMs: number }[];
  /** The newest of: when it was made, its sessions' activity, its archived agents' archiving. */
  lastUsedMs: number;
  exists: boolean;
  /** Uncommitted changes, every untracked file included. */
  dirty: number;
  /** Files git ignores that are no copy of the repo's own (a local .env, a database): kept. */
  ignored: number;
  /** Git would refuse to remove it without force (submodules, locked): left alone. */
  unremovable?: boolean;
  detached: boolean;
  head?: string;
  /** Against its upstream, when it has one. */
  upstream?: { ahead: number; behind: number };
  /** Commits since its base, and whether the branch is in its base branch. */
  aheadOfBase: number;
  mergedLocally: boolean;
  pr?: { state: string; headOid?: string } | null;
}

/** Agents that ended don't count as using it; those idle this long may be archived on merge. */
export const MERGED_IDLE_MS = 10 * 60_000;
const BUSY = new Set(["working", "starting", "blocked"]);

export function cleanupReason(f: CleanupFacts, p: CleanupPrefs | undefined, now = Date.now()): "merged" | "unused" | null {
  if (!p || !f.exists || f.dirty > 0 || f.ignored > 0 || f.detached || f.unremovable) return null;
  const live = f.sessions.filter((s) => s.state !== "ended");
  if (p.merged && f.pr?.state === "MERGED" && f.head && f.pr.headOid === f.head) {
    // Nothing of its own left: the merged head is what it has, and it agrees with its upstream.
    const synced = !f.upstream || (f.upstream.ahead === 0 && f.upstream.behind === 0);
    const resting = live.every((s) => !BUSY.has(s.state) && now - s.activityMs >= MERGED_IDLE_MS);
    if (synced && resting) return "merged";
  }
  const days = p.unusedDays ?? 0;
  if (days > 0 && live.length === 0 && now - f.lastUsedMs >= days * 86_400_000) {
    // Local work stays: commits not on its upstream, or (with none) not in its base branch.
    const unpushed = f.upstream ? f.upstream.ahead > 0 : f.aheadOfBase > 0 && !f.mergedLocally;
    if (!unpushed) return "unused";
  }
  return null;
}

/** Why one went, after its name: "its pull request was merged", "unused for 7 days". */
export const cleanupWhy = (r: { reason: string; days?: number }) => (r.reason === "merged" ? "its pull request was merged" : `unused for ${r.days} days`);

/** The toast for a sweep: one worktree by name, several by count. */
export function cleanupText(done: { branch: string; reason: string; days?: number; archived?: string[] }[]): string {
  const agents = done.flatMap((d) => d.archived ?? []);
  const also = agents.length ? ` Archived ${agents.map((t) => `“${t}”`).join(", ")}.` : "";
  if (done.length === 1) return `Removed “${done[0].branch}”: ${cleanupWhy(done[0])}.${also}`;
  return `Removed ${done.length} worktrees: ${done.map((d) => d.branch).join(", ")}.${also}`;
}
