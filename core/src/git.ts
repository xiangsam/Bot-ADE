// Git around an agent: its repo's state, committing chosen files, pushing, a GitHub pull request
// (through `gh`), discarding a file, and per-turn checkpoints. Plain git and gh, run by the core in
// the agent's folder; the CLI is never involved.
//
// Checkpoints are commits of the whole working tree (untracked files included, ignored ones not),
// made with a temporary index so the user's index and branch are never touched, and kept alive by
// refs under refs/ade/checkpoints/<agent>/.
import { execFile } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve, isAbsolute } from "node:path";
import { randomUUID } from "node:crypto";

/** git with extra environment (a temporary index, a fixed identity). */
export function gitEnv(cwd: string, args: string[], env: Record<string, string> = {}, timeoutMs = 60_000): Promise<string> {
  return new Promise((res, rej) =>
    execFile(
      "git",
      ["-c", "core.quotePath=false", "-C", cwd, ...args],
      { timeout: timeoutMs, maxBuffer: 64 << 20, env: { ...process.env, GIT_TERMINAL_PROMPT: "0", ...env } },
      (err, stdout, stderr) => {
        // git's "hint:" lines would push the actual error (e.g. "! [rejected] … (fetch first)") out.
        if (err) rej(new Error(String(stderr || err.message).trim().split("\n").filter((l) => !/^hint:/.test(l)).slice(-4).join("\n")));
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
  /** The remote's default branch ("main"), when git knows it. */
  defaultBranch?: string;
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
  const def = remote ? (await git(top, ["symbolic-ref", "-q", "--short", `refs/remotes/${remote}/HEAD`]).catch(() => "")).trim() : "";
  const defaultBranch = def.startsWith(`${remote}/`) ? def.slice(remote!.length + 1) : undefined;
  return { branch: head || null, detached: !head, upstream: upstream || undefined, ahead, behind, remote, dirty, hasCommits, gh: !!ghPath(), defaultBranch };
}

/** Renamed files in the status, new path → old path (copies keep their source, so aren't here). */
export async function renamesOf(top: string): Promise<Map<string, string>> {
  const out = await git(top, ["status", "--porcelain", "-z"]).catch(() => "");
  const parts = out.split("\0");
  const map = new Map<string, string>();
  for (let i = 0; i < parts.length; i++) {
    const e = parts[i];
    if (!e) continue;
    if (/^R|^.R|^C|^.C/.test(e)) {
      if (/^R|^.R/.test(e)) map.set(e.slice(3), parts[i + 1]);
      i++;
    }
  }
  return map;
}

/** A path from the app, as one inside the repo; anything that leaves it is refused. */
function inside(top: string, path: string): string {
  const rel = relative(top, resolve(top, path));
  if (!rel || rel.startsWith("..") || isAbsolute(rel)) throw new Error(`${path} isn't in this repository.`);
  return rel;
}

/** Commit exactly `paths` (new, changed or deleted) with `message`; whatever else is staged stays.
 * A renamed file brings its old path along, so the rename is committed as one, not as a copy. */
export async function commitFiles(cwd: string, chosen: string[], message: string): Promise<{ sha: string }> {
  const top = await topOf(cwd);
  if (!top) throw new Error("Not in a git repository.");
  if (!message.trim()) throw new Error("Write a commit message.");
  if (!chosen.length) throw new Error("Choose at least one file.");
  const renames = await renamesOf(top);
  const paths = [...new Set(chosen.flatMap((p) => {
    const rel = inside(top, p);
    const old = renames.get(rel);
    return old ? [rel, old] : [rel];
  }))];
  // The chosen files are staged as they are; a rename's old path is already staged as gone, so it
  // only joins the commit.
  // Literally: "[id].tsx" is that file, not a pattern that takes "i.tsx" too.
  await git(top, ["--literal-pathspecs", "add", "-A", "--", ...chosen.map((p) => inside(top, p))]);
  await git(top, ["--literal-pathspecs", "commit", "-q", "-m", message.trim(), "--", ...paths], 120_000);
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

/** Throw away one file's changes: back to the last commit, or gone if it is new. A renamed file
 * goes back to its old name. */
export async function discardFile(cwd: string, chosen: string): Promise<void> {
  const top = await topOf(cwd);
  if (!top) throw new Error("Not in a git repository.");
  const path = inside(top, chosen);
  const old = (await renamesOf(top)).get(path);
  await discardOne(top, path);
  if (old) await discardOne(top, inside(top, old));
}
async function discardOne(top: string, path: string): Promise<void> {
  // Literally, as in commitFiles.
  const tracked = await git(top, ["--literal-pathspecs", "ls-files", "--error-unmatch", "--", path]).then(() => true, () => false);
  const inHead = await git(top, ["cat-file", "-e", `HEAD:${path}`]).then(() => true, () => false);
  if (inHead) await git(top, ["--literal-pathspecs", "restore", "--source=HEAD", "--staged", "--worktree", "--", path]);
  else {
    if (tracked) await git(top, ["--literal-pathspecs", "rm", "-q", "--cached", "-f", "--", path]);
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
    const head = await headOf(top);
    await fillIndex(top, index, env, head);
    const tree = (await gitEnv(top, ["write-tree"], env)).trim();
    return (await gitEnv(top, ["commit-tree", tree, ...(head ? ["-p", head] : []), "-m", "ADE checkpoint"], env)).trim();
  } finally {
    rmSync(index, { force: true });
  }
}

const headOf = (top: string) => git(top, ["rev-parse", "--verify", "-q", "HEAD"]).then((s) => s.trim(), () => "");
/** The working tree into the index at `index` (made here, unless it is there from before). */
async function fillIndex(top: string, index: string, env: Record<string, string>, head: string): Promise<void> {
  // Start from a copy of the user's index: its file stats let `add -A` skip re-hashing unchanged
  // files. Read HEAD instead when the index is split or can't be copied.
  let copied = false;
  const split = (await git(top, ["config", "--bool", "core.splitIndex"]).catch(() => "")).trim() === "true";
  if (!split) {
    try {
      const own = (await git(top, ["rev-parse", "--path-format=absolute", "--git-path", "index"])).trim();
      if (existsSync(own)) {
        copyFileSync(own, index);
        copied = true;
      }
    } catch {
      copied = false;
    }
  }
  if (!copied && head) await gitEnv(top, ["read-tree", head], env);
  if (copied) await unflag(top, env);
  // --sparse: a file the agent writes outside a sparse checkout's cone is taken too; files not
  // checked out keep their skip-worktree bit, so they aren't read as deleted.
  await gitEnv(top, ["add", "-A", ...(copied ? ["--sparse"] : []), "--", "."], env, 120_000);
}

interface Look { dir: string; seen: string; uses: number; idle?: NodeJS.Timeout }
const looks = new Map<string, Look>();
const looking = new Map<string, Promise<unknown>>();
process.on("exit", () => {
  for (const l of looks.values()) rmSync(l.dir, { recursive: true, force: true });
});
/** The working tree as it is now, for `use` alone: a pane that looks every few seconds. What it adds
 * goes to a folder of its own, never to the repository, whose objects would pile up (a database that
 * changes at each look). The folder and its index serve the next looks, so files already read aren't
 * read again, and go after a while. `env` is what git needs to see the tree. */
export async function look<T>(cwd: string, use: (tree: string, env: Record<string, string>) => Promise<T>): Promise<T | null> {
  const top = await topOf(cwd);
  if (!top) return null;
  // One at a time for a checkout.
  const mine = (looking.get(top) ?? Promise.resolve()).catch(() => {}).then(async () => {
    const [head, paths] = await Promise.all([headOf(top), git(top, ["rev-parse", "--path-format=absolute", "--git-path", "index", "--git-path", "objects"])]);
    const [own, objects] = paths.trim().split("\n");
    let at = "";
    try {
      const st = statSync(own!);
      at = `${st.mtimeMs}:${st.size}`;
    } catch {}
    // (Staged, committed or switched since: from the user's own index again.)
    const seen = `${head} ${at}`;
    let l = looks.get(top);
    clearTimeout(l?.idle);
    if (l && (l.seen !== seen || l.uses >= 20)) rmSync(l.dir, { recursive: true, force: true }), looks.delete(top), (l = undefined);
    if (!l) {
      l = { dir: mkdtempSync(join(tmpdir(), "ade-look-")), seen, uses: 0 };
      mkdirSync(join(l.dir, "objects"));
      looks.set(top, l);
    }
    const index = join(l.dir, "index");
    const env = { GIT_INDEX_FILE: index, GIT_OBJECT_DIRECTORY: join(l.dir, "objects"), GIT_ALTERNATE_OBJECT_DIRECTORIES: /[:"]/.test(objects!) ? JSON.stringify(objects) : objects! };
    try {
      if (l.uses++ && existsSync(index)) await gitEnv(top, ["add", "-A", "--sparse", "--", "."], env, 120_000);
      else await fillIndex(top, index, env, head);
      return await use((await gitEnv(top, ["write-tree"], env)).trim(), env);
    } catch (e) {
      l.uses = Infinity;
      throw e;
    } finally {
      const done = l;
      l.idle = setTimeout(() => looks.get(top) === done && (looks.delete(top), rmSync(done.dir, { recursive: true, force: true })), 60_000).unref();
    }
  });
  looking.set(top, mine);
  try {
    return await mine;
  } finally {
    if (looking.get(top) === mine) looking.delete(top);
  }
}

/** In the copied index, let `add -A` see every file on disk: clear assume-unchanged everywhere, and
 * skip-worktree where the file is there (only one that isn't checked out keeps it). */
async function unflag(top: string, env: Record<string, string>) {
  const out = await gitEnv(top, ["ls-files", "-v", "-z"], env);
  const assumed: string[] = [];
  const skipped: string[] = [];
  for (const e of out.split("\0")) {
    if (e.length < 3) continue;
    const tag = e[0];
    const path = e.slice(2);
    if (tag !== tag.toUpperCase()) assumed.push(path);
    if (tag.toUpperCase() === "S" && existsSync(join(top, path))) skipped.push(path);
  }
  for (const [flag, paths] of [["--no-assume-unchanged", assumed], ["--no-skip-worktree", skipped]] as const)
    for (let i = 0; i < paths.length; i += 200) await gitEnv(top, ["update-index", flag, "--", ...paths.slice(i, i + 200)], env);
}

export const checkpointRef = (agent: string, n: number, end: "start" | "end" | "undo") => `refs/ade/checkpoints/${agent}/${n}-${end}`;

/** Keep a snapshot from git's garbage collection. */
export const keep = (cwd: string, ref: string, sha: string) => git(cwd, ["update-ref", ref, sha]);
export const drop = (cwd: string, ref: string) => git(cwd, ["update-ref", "-d", ref]).catch(() => {});

/** Let go of every checkpoint of an agent (it is gone for good, or its worktree is). */
export async function dropAll(cwd: string, agent: string): Promise<void> {
  const refs = await git(cwd, ["for-each-ref", "--format=%(refname)", `refs/ade/checkpoints/${agent}/`]).catch(() => "");
  for (const r of refs.split("\n").filter(Boolean)) await drop(cwd, r);
}

/** What changed between two snapshots. */
export const snapshotDiff = (cwd: string, from: string, to: string) => git(cwd, ["diff", "--no-color", "--find-renames", from, to, "--"]);

/** Undo a turn: put the files it changed (from `start` to `end`) back as they were at `start`, those it
 * added removed. Files it didn't touch, the index and the branch are left alone. A file changed
 * again since the turn ended (by the user or anyone) is not overwritten: the undo is refused and
 * names them. The working tree as it was just before is kept under `undoRef`. */
export async function restoreSnapshot(cwd: string, start: string, end: string, undoRef?: string): Promise<{ restored: number; removed: number; skipped: string[] }> {
  const top = await topOf(cwd);
  if (!top) throw new Error("Not in a git repository.");
  const turn = rawDiff(await git(top, ["diff", "--raw", "-z", "--no-renames", start, end]));
  if (!turn.length) return { restored: 0, removed: 0, skipped: [] };
  const now = await snapshot(top);
  if (!now) throw new Error("Not in a git repository.");
  const since = rawDiff(await git(top, ["diff", "--raw", "-z", "--no-renames", end, now])).map((e) => e.path);
  // A path counts as changed again if it, anything under it, or a folder over it changed: a file the
  // turn made into a folder may now hold the user's files.
  const touches = (p: string, q: string) => p === q || q.startsWith(`${p}/`) || p.startsWith(`${q}/`);
  const changed = [...new Set(since.filter((q) => turn.some((e) => touches(e.path, q))))];
  if (changed.length) {
    const list = changed.slice(0, 5).join(", ") + (changed.length > 5 ? ` and ${changed.length - 5} more` : "");
    throw new Error(`Changed again since the turn ended, so they weren't put back: ${list}.`);
  }
  if (undoRef) await keep(top, undoRef, now);
  let restored = 0;
  let removed = 0;
  const skipped: string[] = [];
  // A nested repository (a gitlink) is a folder with its own history: never deleted or rewritten.
  const own = turn.filter((e) => {
    const nested = e.srcMode === "160000" || e.dstMode === "160000";
    if (nested) skipped.push(e.path);
    return !nested;
  });
  // Removals first, deepest first, with folders they leave empty; then the restores, so a file the
  // turn turned into a folder (or back) finds its place free.
  const added = own.filter((e) => e.status === "A").sort((a, b) => b.path.split("/").length - a.path.split("/").length);
  for (const e of added) {
    try {
      rmSync(join(top, e.path), { force: true });
    } catch (err) {
      if (!["ENOENT", "ENOTDIR"].includes((err as NodeJS.ErrnoException).code ?? "")) throw err;
    }
    for (let d = dirname(join(top, e.path)); d !== top && d.startsWith(`${top}/`); d = dirname(d)) {
      try {
        if (readdirSync(d).length) break;
        rmdirSync(d);
      } catch {
        break;
      }
    }
    removed++;
  }
  // Restored through a temporary index of the start snapshot: the user's index may mark a path
  // skip-worktree, or put it outside a sparse cone, and git would refuse it.
  const index = join(tmpdir(), `ade-index-${randomUUID()}`);
  try {
    const env = { GIT_INDEX_FILE: index };
    await gitEnv(top, ["read-tree", start], env);
    for (const e of own.filter((e) => e.status !== "A")) {
      await gitEnv(top, ["restore", `--source=${start}`, "--worktree", "--", e.path], env);
      restored++;
    }
  } finally {
    rmSync(index, { force: true });
  }
  return { restored, removed, skipped };
}

/** `git diff --raw -z` entries: ":srcMode dstMode srcSha dstSha STATUS\0path\0". */
export function rawDiff(out: string): { srcMode: string; dstMode: string; status: string; path: string }[] {
  const parts = out.split("\0");
  const r = [];
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const head = parts[i].replace(/^\n/, "");
    if (!head.startsWith(":")) break;
    const [srcMode, dstMode, , , status] = head.slice(1).split(" ");
    r.push({ srcMode, dstMode, status: status[0], path: parts[i + 1] });
  }
  return r;
}

// ---- pull requests into worktrees ----------------------------------------

/** "123", "#123" or a pull request's URL → its number; anything else → null. */
export function prNumber(text: string): number | null {
  const t = text.trim();
  const m = /^#?(\d{1,7})$/.exec(t) || /^https?:\/\/[^/\s]+\/[^/\s]+\/[^/\s]+\/pull\/(\d{1,7})(?:[/?#]\S*)?$/.exec(t);
  return m && Number(m[1]) > 0 ? Number(m[1]) : null;
}

export interface PrInfo {
  number: number;
  title?: string;
  /** The branch it comes from, in its own repository. */
  headRefName?: string;
  /** It comes from a fork. */
  crossRepo?: boolean;
  state?: string;
}

/** Pull request `n` of the repo `repo`, as a local branch a worktree can check out:
 * - from this repository: its own branch name, tracking the remote's (so a push updates the PR);
 * - from a fork, or when gh can't say: `pr/<n>`.
 * The head is fetched from the remote (`refs/pull/<n>/head`). A local branch of that name already
 * there is used as it is, never moved. `info` skips asking gh (tests, or a caller that knows). */
export async function fetchPullRequest(
  repo: string,
  n: number,
  info?: PrInfo,
): Promise<{ branch: string; number: number; title?: string; existing: boolean; note?: string }> {
  const remotes = (await git(repo, ["remote"]).catch(() => "")).split("\n").map((r) => r.trim()).filter(Boolean);
  const remote = remotes.includes("origin") ? "origin" : remotes[0];
  if (!remote) throw new Error("This repository has no remote to fetch the pull request from.");
  if (!info && ghPath()) {
    try {
      const j = JSON.parse(await gh(repo, ["pr", "view", String(n), "--json", "number,title,headRefName,isCrossRepository,state"], 30_000));
      info = { number: j.number, title: j.title, headRefName: j.headRefName, crossRepo: !!j.isCrossRepository, state: j.state };
    } catch (e) {
      if (/could not resolve to a pullrequest|no pull requests found/i.test((e as Error).message)) throw new Error(`No pull request #${n} in this repository.`);
      // gh can't tell (not signed in, not GitHub): the fetch below still can.
    }
  }
  // The pull request's head, fetched first into ADE's own ref: nothing of the user's moves yet.
  const tmp = `refs/ade/pr/${n}`;
  await git(repo, ["fetch", "--no-tags", remote, `+refs/pull/${n}/head:${tmp}`], 120_000).catch((e) => {
    throw new Error(`Couldn't fetch pull request #${n} from ${remote}: ${(e as Error).message}`);
  });
  const prHead = (await git(repo, ["rev-parse", tmp])).trim();
  // Its own branch name, unless that is the repo's main line (a PR from main to elsewhere).
  const mainLine = new Set(["main", "master"]);
  for (const ref of [`refs/remotes/${remote}/HEAD`]) {
    const t = (await git(repo, ["symbolic-ref", "--short", ref]).catch(() => "")).trim();
    if (t) mainLine.add(t.slice(t.indexOf("/") + 1));
  }
  const own = !!info?.headRefName && info.crossRepo === false && !mainLine.has(info.headRefName);
  let branch = own ? info!.headRefName! : `pr/${n}`;
  if (!(await git(repo, ["check-ref-format", "--branch", branch]).then(() => true, () => false))) branch = `pr/${n}`;
  const local = (await git(repo, ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`]).catch(() => "")).trim();
  const pushNote = own ? undefined : `Pushing ${branch} won't update pull request #${n}.`;
  if (!local) {
    await git(repo, ["update-ref", `refs/heads/${branch}`, prHead]);
    if (own) {
      // Tracking the remote's branch: a push from the worktree goes to the pull request.
      await git(repo, ["fetch", "--no-tags", remote, `+refs/heads/${info!.headRefName}:refs/remotes/${remote}/${info!.headRefName}`], 120_000)
        .then(() => git(repo, ["branch", `--set-upstream-to=${remote}/${info!.headRefName}`, branch]))
        .catch(() => {});
    }
    return { branch, number: n, title: info?.title, existing: false, note: pushNote };
  }
  if (local === prHead) return { branch, number: n, title: info?.title, existing: true, note: pushNote };
  // The local branch is behind the pull request and nothing has it checked out: brought up to it.
  const behind = await git(repo, ["merge-base", "--is-ancestor", local, prHead]).then(() => true, () => false);
  const out = (await git(repo, ["worktree", "list", "--porcelain"]).catch(() => "")).split("\n").includes(`branch refs/heads/${branch}`);
  if (behind && !out) {
    await git(repo, ["update-ref", `refs/heads/${branch}`, prHead, local]);
    return { branch, number: n, title: info?.title, existing: true, note: pushNote };
  }
  return {
    branch,
    number: n,
    title: info?.title,
    existing: true,
    note: behind
      ? `Using your local “${branch}”: it is checked out elsewhere, behind the pull request. Pull there to bring it up to date.`
      : `Using your local “${branch}”: it differs from the pull request.`,
  };
}

/** The branch's pull request's state and head commit (for cleanup on merge), or null. */
export async function prHead(cwd: string): Promise<{ state: string; headOid?: string } | null> {
  if (!ghPath()) return null;
  try {
    const j = JSON.parse(await gh(cwd, ["pr", "view", "--json", "state,headRefOid"], 30_000));
    return { state: String(j.state ?? ""), headOid: j.headRefOid || undefined };
  } catch {
    return null;
  }
}

/** Commits HEAD has that its upstream hasn't, and the other way; null without an upstream. */
export async function upstreamCounts(cwd: string): Promise<{ ahead: number; behind: number } | null> {
  try {
    const [behind, ahead] = (await git(cwd, ["rev-list", "--left-right", "--count", "@{upstream}...HEAD"])).trim().split(/\s+/).map(Number);
    return { ahead: ahead || 0, behind: behind || 0 };
  } catch {
    return null;
  }
}
