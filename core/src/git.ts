// Git around an agent: its repo's state, committing chosen files, pushing, a GitHub pull request
// (through `gh`), discarding a file, and per-turn checkpoints. Plain git and gh, run by the core in
// the agent's folder; the CLI is never involved.
//
// Checkpoints are commits of the whole working tree (untracked files included, ignored ones not),
// made with a temporary index so the user's index and branch are never touched, and kept alive by
// refs under refs/ade/checkpoints/<agent>/.
import { execFile } from "node:child_process";
import { existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";

/** git with extra environment (a temporary index, a fixed identity). */
export function gitEnv(cwd: string, args: string[], env: Record<string, string> = {}, timeoutMs = 60_000): Promise<string> {
  return new Promise((res, rej) =>
    execFile(
      "git",
      ["-c", "core.quotePath=false", "-C", cwd, ...args],
      { timeout: timeoutMs, maxBuffer: 64 << 20, env: { ...process.env, GIT_TERMINAL_PROMPT: "0", ...env } },
      (err, stdout, stderr) => {
        if (err) rej(new Error(String(stderr || err.message).trim().split("\n").slice(-4).join("\n")));
        else res(String(stdout));
      },
    ),
  );
}
const git = (cwd: string, args: string[], timeoutMs?: number) => gitEnv(cwd, args, {}, timeoutMs);

/** `gh`, found where Homebrew and the installer put it: a GUI app's PATH often lacks them. */
export function ghPath(): string | null {
  for (const p of ["/opt/homebrew/bin/gh", "/usr/local/bin/gh", "/usr/bin/gh"]) if (existsSync(p)) return p;
  return null;
}
function gh(cwd: string, args: string[], timeoutMs = 60_000): Promise<string> {
  const bin = ghPath();
  if (!bin) return Promise.reject(new Error("GitHub CLI (gh) isn't installed."));
  return new Promise((res, rej) =>
    execFile(bin, args, { cwd, timeout: timeoutMs, maxBuffer: 8 << 20, env: { ...process.env, GH_PROMPT_DISABLED: "1", NO_COLOR: "1" } }, (err, stdout, stderr) => {
      if (err) rej(new Error(String(stderr || err.message).trim().split("\n").slice(-3).join("\n")));
      else res(String(stdout));
    }),
  );
}

export const topOf = (cwd: string) => git(cwd, ["rev-parse", "--show-toplevel"]).then((s) => s.trim(), () => null as string | null);

export interface RepoState {
  branch: string | null;
  detached: boolean;
  /** Its upstream ("origin/x"), and how far apart they are. */
  upstream?: string;
  ahead: number;
  behind: number;
  /** The remote a push goes to (the upstream's, else origin, else the first). */
  remote?: string;
  /** Files with changes not committed (tracked or new). */
  dirty: number;
  hasCommits: boolean;
  /** Is `gh` there to open a pull request with? */
  gh: boolean;
}

export async function repoState(cwd: string): Promise<RepoState | null> {
  const top = await topOf(cwd);
  if (!top) return null;
  const [head, upstream, remotes, porcelain] = await Promise.all([
    git(top, ["symbolic-ref", "-q", "--short", "HEAD"]).then((s) => s.trim(), () => ""),
    git(top, ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"]).then((s) => s.trim(), () => ""),
    git(top, ["remote"]).then((s) => s.split("\n").filter(Boolean), () => [] as string[]),
    git(top, ["status", "--porcelain", "-z"]).catch(() => ""),
  ]);
  const hasCommits = await git(top, ["rev-parse", "--verify", "-q", "HEAD"]).then(() => true, () => false);
  let ahead = 0;
  let behind = 0;
  if (upstream) {
    const lr = await git(top, ["rev-list", "--left-right", "--count", `${upstream}...HEAD`]).catch(() => "0\t0");
    const [b, a] = lr.trim().split(/\s+/).map(Number);
    behind = b || 0;
    ahead = a || 0;
  } else if (hasCommits && head) {
    // Never pushed: every commit is "ahead".
    ahead = Number((await git(top, ["rev-list", "--count", "HEAD", "--not", "--remotes"]).catch(() => "0")).trim()) || 0;
  }
  const remote = upstream ? upstream.split("/")[0] : remotes.includes("origin") ? "origin" : remotes[0];
  // -z: entries are NUL-separated; a rename has a second (source) path after it.
  const entries = porcelain.split("\0").filter(Boolean);
  let dirty = 0;
  for (let i = 0; i < entries.length; i++) {
    dirty++;
    if (/^R|^C/.test(entries[i])) i++;
  }
  return { branch: head || null, detached: !head, upstream: upstream || undefined, ahead, behind, remote, dirty, hasCommits, gh: !!ghPath() };
}

/** Commit exactly `paths` (new, changed or deleted) with `message`; whatever else is staged stays. */
export async function commitFiles(cwd: string, paths: string[], message: string): Promise<{ sha: string }> {
  const top = await topOf(cwd);
  if (!top) throw new Error("Not in a git repository.");
  if (!message.trim()) throw new Error("Write a commit message.");
  if (!paths.length) throw new Error("Choose at least one file.");
  await git(top, ["add", "-A", "--", ...paths]);
  await git(top, ["commit", "-q", "-m", message.trim(), "--", ...paths], 120_000);
  return { sha: (await git(top, ["rev-parse", "--short", "HEAD"])).trim() };
}

/** Push the branch; the first push sets its upstream. */
export async function push(cwd: string): Promise<{ upstream: string }> {
  const st = await repoState(cwd);
  if (!st) throw new Error("Not in a git repository.");
  if (st.detached || !st.branch) throw new Error("Not on a branch (detached HEAD): nothing to push.");
  if (!st.remote) throw new Error("This repository has no remote to push to.");
  if (st.upstream) await git(cwd, ["push", "-q"], 180_000);
  else await git(cwd, ["push", "-q", "-u", st.remote, `HEAD:refs/heads/${st.branch}`], 180_000);
  const up = (await git(cwd, ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"]).catch(() => "")).trim();
  return { upstream: up || `${st.remote}/${st.branch}` };
}

export interface PullRequest {
  number: number;
  url: string;
  title: string;
  state: "OPEN" | "CLOSED" | "MERGED";
  draft: boolean;
  review?: string;
  /** The checks, rolled up: none, pending, passing, failing. */
  checks: "none" | "pending" | "pass" | "fail";
}

/** The pull request of the branch checked out in `cwd`, if GitHub has one. */
export async function pullRequest(cwd: string): Promise<PullRequest | null> {
  if (!ghPath()) return null;
  let raw: string;
  try {
    raw = await gh(cwd, ["pr", "view", "--json", "number,url,title,state,isDraft,reviewDecision,statusCheckRollup"], 30_000);
  } catch (e) {
    if (/no pull requests found|could not find|not a git repository|no git remotes/i.test((e as Error).message)) return null;
    throw e;
  }
  const j = JSON.parse(raw);
  return { number: j.number, url: j.url, title: j.title, state: j.state, draft: !!j.isDraft, review: j.reviewDecision || undefined, checks: rollup(j.statusCheckRollup ?? []) };
}

/** GitHub's check runs and statuses as one state. */
export function rollup(checks: { status?: string; conclusion?: string; state?: string }[]): PullRequest["checks"] {
  if (!checks.length) return "none";
  let pending = false;
  for (const c of checks) {
    const v = (c.conclusion || c.state || "").toUpperCase();
    if (["FAILURE", "ERROR", "CANCELLED", "TIMED_OUT", "ACTION_REQUIRED", "STARTUP_FAILURE"].includes(v)) return "fail";
    if (!v || v === "PENDING" || v === "EXPECTED" || (c.status && c.status.toUpperCase() !== "COMPLETED")) pending = true;
  }
  return pending ? "pending" : "pass";
}

/** Open a pull request for the (pushed) branch. */
export async function createPullRequest(cwd: string, p: { title: string; body: string; base?: string; draft?: boolean }): Promise<{ url: string }> {
  if (!p.title.trim()) throw new Error("Give the pull request a title.");
  const args = ["pr", "create", "--title", p.title.trim(), "--body", p.body ?? ""];
  if (p.base) args.push("--base", p.base);
  if (p.draft) args.push("--draft");
  const out = await gh(cwd, args, 120_000);
  const url = out.trim().split("\n").reverse().find((l) => /^https?:\/\//.test(l.trim()));
  return { url: url?.trim() ?? out.trim() };
}

/** Throw away one file's changes: back to the last commit, or gone if it is new. */
export async function discardFile(cwd: string, path: string): Promise<void> {
  const top = await topOf(cwd);
  if (!top) throw new Error("Not in a git repository.");
  const tracked = await git(top, ["ls-files", "--error-unmatch", "--", path]).then(() => true, () => false);
  const inHead = await git(top, ["cat-file", "-e", `HEAD:${path}`]).then(() => true, () => false);
  if (inHead) await git(top, ["restore", "--source=HEAD", "--staged", "--worktree", "--", path]);
  else {
    if (tracked) await git(top, ["rm", "-q", "--cached", "-f", "--", path]);
    rmSync(join(top, path), { force: true, recursive: false });
  }
}

// ---- checkpoints --------------------------------------------------------------------------

const ID = { GIT_AUTHOR_NAME: "ADE", GIT_AUTHOR_EMAIL: "ade@localhost", GIT_COMMITTER_NAME: "ADE", GIT_COMMITTER_EMAIL: "ade@localhost" };

/** A commit of the working tree as it is now, untracked files included; null outside a repo. The
 * user's index and branch are untouched (a temporary index). */
export async function snapshot(cwd: string): Promise<string | null> {
  const top = await topOf(cwd);
  if (!top) return null;
  const index = join(tmpdir(), `ade-index-${randomUUID()}`);
  const env = { ...ID, GIT_INDEX_FILE: index };
  try {
    const head = await git(top, ["rev-parse", "--verify", "-q", "HEAD"]).then((s) => s.trim(), () => "");
    if (head) await gitEnv(top, ["read-tree", head], env);
    await gitEnv(top, ["add", "-A", "--", "."], env, 120_000);
    const tree = (await gitEnv(top, ["write-tree"], env)).trim();
    return (await gitEnv(top, ["commit-tree", tree, ...(head ? ["-p", head] : []), "-m", "ADE checkpoint"], env)).trim();
  } finally {
    rmSync(index, { force: true });
  }
}

export const checkpointRef = (agent: string, n: number, end: "start" | "end") => `refs/ade/checkpoints/${agent}/${n}-${end}`;

/** Keep a snapshot from git's garbage collection. */
export const keep = (cwd: string, ref: string, sha: string) => git(cwd, ["update-ref", ref, sha]);
export const drop = (cwd: string, ref: string) => git(cwd, ["update-ref", "-d", ref]).catch(() => {});

/** What changed between two snapshots. */
export const snapshotDiff = (cwd: string, from: string, to: string) => git(cwd, ["diff", "--no-color", "--find-renames", from, to, "--"]);

/** Put the files a turn changed back as they were at `from`: those it changed are restored, those
 * it added are removed. Other files, the index and the branch are left alone. */
export async function restoreSnapshot(cwd: string, from: string): Promise<{ restored: number; removed: number }> {
  const top = await topOf(cwd);
  if (!top) throw new Error("Not in a git repository.");
  const now = await snapshot(top);
  if (!now) throw new Error("Not in a git repository.");
  const out = await git(top, ["diff", "--name-status", "-z", "--no-renames", from, now]);
  const parts = out.split("\0").filter(Boolean);
  let restored = 0;
  let removed = 0;
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const [status, path] = [parts[i], parts[i + 1]];
    if (status === "A") {
      rmSync(join(top, path), { force: true });
      removed++;
    } else {
      await git(top, ["restore", `--source=${from}`, "--worktree", "--", path]);
      restored++;
    }
  }
  return { restored, removed };
}
