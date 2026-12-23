// Git worktrees: an agent can work on its own checkout of a repo, on its own branch, beside
// others on the same repo. ADE's core owns the git side; what runs in a worktree (setup commands,
// dev servers, the agents themselves) runs as herdr-core terminals, labelled with the worktree.
//
// Layout: ~/.ade/worktrees/<repo>-<hash>/<slug>, so the repo itself stays clean.
// Per repo, `ade.json` (else Paseo's `paseo.json`) may say what a worktree needs:
//   { "worktree": { "setup": "npm install" | [...], "teardown": [...], "setupAsync": false,
//                   "include": [".env"],
//                   "terminals": [{ "name": "web", "command": "npm run dev -- --port $ADE_PORT" }] } }
// It is read from the repo's own checkout, never from a worktree, so a worktree can't change what
// runs when the next one is made.
import { createHash, randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { connect, createServer } from "node:net";
import { basename, dirname, join, normalize, sep } from "node:path";
import { adeHome } from "./state.ts";

export interface Worktree {
  id: string;
  /** The repo's main checkout. */
  repo: string;
  path: string;
  branch: string;
  /** The commit it started from: what "changes" are measured against. */
  base: string;
  /** The branch the base came from ("main"), for merge checks. */
  baseBranch?: string;
  /** ADE made the branch (so it may delete it once merged). */
  newBranch: boolean;
  createdMs: number;
  /** The port each of its servers got (ADE_PORT), kept so a server comes back on the same one. */
  ports?: Record<string, number>;
  /** The agent it was made for: its scripts get it as ADE_AGENT_ID. */
  agentId?: string;
  /** Made before anything named it (ade/work): its branch takes the agent's title once there is one. */
  provisional?: boolean;
}

/** What new branches start with (prefs.branchPrefix): "ade/" unless the user chose another. Only
 * letters, digits and . _ - / are kept; "" is allowed (no prefix). */
export function cleanPrefix(p: unknown): string {
  if (typeof p !== "string") return "ade/";
  const s = p.trim();
  if (!s) return "";
  // Git's rules for each part of a branch name too: none starts with "." or ends with ".lock".
  const parts = s.split("/").filter(Boolean);
  const valid = /^[A-Za-z0-9][A-Za-z0-9._\/-]*$/.test(s) && !s.includes("..") && !s.includes("//") && parts.every((c) => !c.startsWith(".") && !c.endsWith(".lock"));
  return valid ? s : "ade/";
}

/** The branch a provisional worktree's branch becomes once its agent has a title, or null. */
export function titledBranch(title: string, prefix = "ade/"): string | null {
  const line = title.trim().split("\n")[0].replace(/^\/\S+\s*/, "").trim();
  if (!line) return null;
  const slug = slugify(line);
  return slug === "work" ? null : `${prefix}${slug}`;
}

/** Give a provisional worktree's branch its title's name: only ADE's own branch, still checked out
 * there, never pushed (no upstream, no remote branch of that name). Returns the new branch, or null
 * when it stays as it is. */
export async function renameBranch(w: Worktree, title: string, prefix = "ade/"): Promise<string | null> {
  const wanted = titledBranch(title, prefix);
  if (!wanted || !w.newBranch || !existsSync(w.path)) return null;
  const head = (await git(w.path, ["symbolic-ref", "-q", "--short", "HEAD"]).catch(() => "")).trim();
  if (head !== w.branch) return null;
  const upstream = await git(w.path, ["rev-parse", "--abbrev-ref", `${w.branch}@{upstream}`]).then(
    () => true,
    () => false,
  );
  if (upstream) return null;
  const remote = (await git(w.repo, ["for-each-ref", "--format=%(refname)", `refs/remotes/*/${w.branch}`]).catch(() => "")).trim();
  if (remote) return null;
  let branch = wanted;
  for (let i = 2; await branchExists(w.repo, branch); i++) branch = `${wanted}-${i}`;
  await git(w.path, ["branch", "-m", w.branch, branch]);
  return branch;
}

export interface WorktreeStatus {
  /** Files changed and not committed. */
  dirty: number;
  /** Commits on the branch since its base. */
  ahead: number;
  /** The branch is merged into its base branch. */
  merged: boolean;
  exists: boolean;
  /** HEAD is on no branch: its commits go with the worktree when it is removed. */
  detached: boolean;
}

export interface WorktreeConfig {
  setup: string[];
  teardown: string[];
  terminals: { name?: string; command: string }[];
  /** Files git doesn't carry (.env) copied from the repo's checkout into a new worktree. */
  include: string[];
  /** The agent's first message doesn't wait for setup. */
  setupAsync: boolean;
}

/** Run git; resolves with stdout, rejects with git's own message. */
export function git(cwd: string, args: string[], timeoutMs = 60_000): Promise<string> {
  return new Promise((res, rej) =>
    execFile("git", ["-c", "core.quotePath=false", "-C", cwd, ...args], { timeout: timeoutMs, maxBuffer: 32 << 20, env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } }, (err, stdout, stderr) => {
      // git's progress ("Preparing worktree …") and hints aren't the error.
      if (err) rej(new Error(String(stderr || err.message).trim().split("\n").filter((l) => !/^(Preparing worktree|hint:)/.test(l)).slice(-3).join("\n")));
      else res(String(stdout));
    }),
  );
}

let gitThere: Promise<boolean> | undefined;
/** Whether git can run on this machine at all (asked once): without it every folder looks like no
 * repository, which isn't what to tell the user. */
export function hasGit(): Promise<boolean> {
  return (gitThere ??= new Promise((res) => execFile("git", ["--version"], { timeout: 10_000 }, (err) => res(!err))));
}

/** The repo a folder belongs to (its main checkout, also from inside a worktree), or null. */
export async function repoOf(cwd: string): Promise<string | null> {
  try {
    const common = (await git(cwd, ["rev-parse", "--path-format=absolute", "--git-common-dir"])).trim();
    // <repo>/.git for a normal repo; a bare repo has no checkout to branch from.
    if (basename(common) === ".git") return join(common, "..");
    return (await git(cwd, ["rev-parse", "--show-toplevel"])).trim() || null;
  } catch {
    return null;
  }
}

/** A branch-safe slug from a task or name: "Fix the login bug" → "fix-the-login-bug". */
export function slugify(text: string): string {
  const s = text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/\p{Mark}/gu, "")
    .replace(/[^\p{Letter}\p{Number}]+/gu, "-")
    .replace(/^-+|-+$/g, "");
  // At most 40, ending on a whole word when one fits.
  let cut = s.slice(0, 40);
  if (s.length > 40 && s[40] !== "-" && cut.lastIndexOf("-") >= 12) cut = cut.slice(0, cut.lastIndexOf("-"));
  return cut.replace(/-+$/g, "") || "work";
}

/** Where a repo's worktrees go. */
export function worktreesRoot(repo: string): string {
  const tag = createHash("sha1").update(repo).digest("hex").slice(0, 6);
  return join(adeHome(), "worktrees", `${slugify(basename(repo))}-${tag}`);
}

/** A repo's worktree config: ade.json first, else paseo.json; nothing when neither says. */
export function readConfig(repo: string): WorktreeConfig {
  const list = (v: unknown): string[] =>
    (typeof v === "string" ? [v] : Array.isArray(v) ? v : []).filter((x): x is string => typeof x === "string" && !!x.trim()).map((x) => x.trim());
  for (const name of ["ade.json", "paseo.json"]) {
    const file = join(repo, name);
    try {
      if (!existsSync(file) || statSync(file).size > 256 << 10) continue;
      const w = JSON.parse(readFileSync(file, "utf8"))?.worktree ?? {};
      const terminals = (Array.isArray(w.terminals) ? w.terminals : [])
        .filter((t: any) => t && typeof t.command === "string" && t.command.trim())
        .map((t: any) => ({ name: typeof t.name === "string" && t.name.trim() ? t.name.trim() : undefined, command: t.command.trim() }));
      return { setup: list(w.setup), teardown: list(w.teardown), terminals, include: [...list(w.include), ...includeFile(repo)], setupAsync: w.setupAsync === true };
    } catch {
      // A broken file: treated as none; the worktree still works without it.
    }
  }
  return { setup: [], teardown: [], terminals: [], include: includeFile(repo), setupAsync: false };
}

/** `.worktreeinclude`: one path per line (Paseo's file), "#" comments. */
function includeFile(repo: string): string[] {
  try {
    return readFileSync(join(repo, ".worktreeinclude"), "utf8")
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith("#"));
  } catch {
    return [];
  }
}

/** Copy the included files into a new worktree: only files inside the repo, never over one that is
 * already there. Returns what was copied. */
export function copyIncluded(repo: string, path: string, include: string[]): string[] {
  const done: string[] = [];
  for (const rel of include) {
    const clean = normalize(rel).replace(/^(\.\/)+/, "");
    if (!clean || clean.startsWith("..") || clean.startsWith(sep)) continue;
    const from = join(repo, clean);
    const to = join(path, clean);
    try {
      if (!statSync(from).isFile() || existsSync(to)) continue;
      mkdirSync(dirname(to), { recursive: true });
      copyFileSync(from, to);
      done.push(clean);
    } catch {}
  }
  return done;
}

/** Nothing listens on `port`: nothing answers on it, and it binds on every address (a bind on
 * 127.0.0.1 alone succeeds beside a server on :: or 0.0.0.0). */
export async function portFree(port: number): Promise<boolean> {
  const answers = await new Promise<boolean>((res) => {
    const sock = connect({ port, host: "127.0.0.1" });
    const done = (v: boolean) => {
      sock.destroy();
      res(v);
    };
    sock.setTimeout(300, () => done(false));
    sock.once("connect", () => done(true));
    sock.once("error", () => done(false));
  });
  if (answers) return false;
  for (const host of ["::", "0.0.0.0", "127.0.0.1"]) {
    const ok = await new Promise<boolean>((res) => {
      const srv = createServer();
      srv.once("error", (e: any) => res(e?.code === "EAFNOSUPPORT" || e?.code === "EADDRNOTAVAIL"));
      srv.listen({ port, host, exclusive: true }, () => srv.close(() => res(true)));
    });
    if (!ok) return false;
  }
  return true;
}

/** A free TCP port on this Mac, from `from` up (dev servers in different worktrees don't collide). */
export async function freePort(from = 3000, to = 4000, taken: number[] = []): Promise<number> {
  for (let p = from; p <= to; p++) if (!taken.includes(p) && (await portFree(p))) return p;
  throw new Error(`No free port between ${from} and ${to}.`);
}

async function branchExists(repo: string, branch: string): Promise<boolean> {
  try {
    await git(repo, ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`]);
    return true;
  } catch {
    return false;
  }
}

/** Make a worktree of `repo`. With `branch` naming an existing branch, it is checked out there;
 * otherwise a new branch `ade/<slug>` starts from `base` (default: what the repo has checked out). */
export async function createWorktree(o: {
  repo: string;
  name: string;
  branch?: string;
  base?: string;
  path?: string;
  /** Coming back from the archive: what the worktree was (its branch is ADE's, its base branch). */
  restore?: { newBranch: boolean; baseBranch?: string; base: string };
  /** Folders not to take though free: those archived conversations will come back to. */
  reserved?: readonly string[];
  /** Nothing named it yet: the branch is renamed from the agent's title later. */
  provisional?: boolean;
  /** What a new branch's name starts with (default "ade/"). */
  prefix?: string;
}): Promise<Worktree> {
  let prefix = o.prefix ?? "ade/";
  const repo = await repoOf(o.repo);
  if (!repo) throw new Error(`${o.repo} isn't in a git repository.`);
  const root = worktreesRoot(repo);
  mkdirSync(root, { recursive: true });
  const wanted = o.branch?.trim();
  if (wanted) await git(repo, ["check-ref-format", "--branch", wanted]).catch(() => Promise.reject(new Error(`“${wanted}” isn't a valid branch name.`)));
  const existing = wanted ? await branchExists(repo, wanted) : false;
  // A prefix's folder that is itself a branch here ("main/" beside main): git can't make
  // "main/x", so ADE's own prefix is used instead.
  const dirs = prefix.split("/").slice(0, -1);
  for (let i = 1; i <= dirs.length; i++) if (await branchExists(repo, dirs.slice(0, i).join("/"))) prefix = "ade/";
  const stem = slugify(wanted ? (prefix && wanted.startsWith(prefix) ? wanted.slice(prefix.length) : wanted.replace(/^ade\//, "")) : o.name);
  let slug = stem;
  const taken = (p: string) => existsSync(p) || !!o.reserved?.includes(p);
  for (let i = 2; taken(join(root, slug)); i++) slug = `${stem}-${i}`;
  // A given folder (one a removed worktree had) is used when it is free.
  const path = o.path && !existsSync(o.path) ? o.path : join(root, slug);
  let branch = wanted || `${prefix}${slug}`;
  if (!wanted) for (let i = 2; await branchExists(repo, branch); i++) branch = `${prefix}${slug}-${i}`;
  const baseBranch = existing
    ? undefined
    : (o.base?.trim() || (await git(repo, ["rev-parse", "--abbrev-ref", "HEAD"]).then((s) => s.trim()).catch(() => ""))) || undefined;
  // Coming back to a branch that is gone here but pushed: made again from the remote's, tracking it,
  // so the conversation finds its own commits rather than whatever HEAD is now.
  const pushed =
    wanted && !existing && o.restore
      ? (await git(repo, ["for-each-ref", "--format=%(refname:short)", `refs/remotes/*/${wanted}`]).catch(() => ""))
          .trim()
          .split("\n")
          .filter(Boolean)
          // origin's first: another remote may be someone's fork.
          .sort((a, b) => Number(!a.startsWith("origin/")) - Number(!b.startsWith("origin/")))[0]
      : undefined;
  if (existing) await git(repo, ["worktree", "add", path, branch]);
  else if (pushed) await git(repo, ["worktree", "add", "--track", "-b", branch, path, pushed]);
  else await git(repo, ["worktree", "add", "-b", branch, path, o.base?.trim() || "HEAD"]);
  const base = existing
    ? (await git(repo, ["merge-base", branch, "HEAD"]).catch(() => git(path, ["rev-parse", "HEAD"]))).trim()
    : (await git(path, ["rev-parse", "HEAD"])).trim();
  return {
    id: randomUUID().slice(0, 12),
    repo,
    path,
    branch,
    base: o.restore?.base ?? base,
    baseBranch: o.restore ? o.restore.baseBranch : baseBranch && baseBranch !== "HEAD" ? baseBranch : undefined,
    newBranch: o.restore ? o.restore.newBranch : !existing,
    createdMs: Date.now(),
    ...(o.provisional && !wanted && !o.restore ? { provisional: true } : {}),
  };
}

/** What the branch's own work is measured from: where it meets its base branch now (so merging or
 * rebasing onto main doesn't count main's commits as its work), else the commit it started from. */
export async function baseOf(w: Worktree): Promise<string> {
  if (!w.baseBranch) return w.base;
  return git(w.path, ["merge-base", "HEAD", w.baseBranch]).then(
    (s) => s.trim() || w.base,
    () => w.base,
  );
}

/** Ignored folders that setup and builds make again: losing them loses nothing. */
const REBUILT = new Set(["node_modules", "dist", "build", "out", ".next", ".nuxt", ".svelte-kit", "target", ".venv", "venv", "__pycache__", ".pytest_cache", ".mypy_cache", ".turbo", ".cache", ".parcel-cache", "coverage", ".gradle", "DerivedData", "Pods", ".dart_tool"]);

/** The largest ignored file compared with the repo's copy byte by byte. */
const SAME_MAX = 8 * 1024 * 1024;

/** Files git ignores in a worktree that would be lost with it: each ignored file that isn't the
 * same as the repo's own (a copied-in .env is), and each ignored folder that isn't one builds
 * make again (node_modules/, dist/ …; a secrets/ folder counts). */
export async function ignoredWork(w: Worktree): Promise<number> {
  const out = await git(w.path, ["status", "--porcelain", "--ignored=matching", "--untracked-files=all"]).catch(() => null);
  // Unknown isn't nothing: cleanup keeps it.
  if (out === null) return 1;
  let n = 0;
  for (const line of out.split("\n")) {
    if (!line.startsWith("!! ")) continue;
    const rel = line.slice(3).replace(/^"|"$/g, "");
    if (rel.endsWith("/")) {
      if (!REBUILT.has(basename(rel.slice(0, -1)))) n++;
      if (n >= 50) break;
      continue;
    }
    // A file inside a folder builds make again is theirs too; Finder's litter is no work. (An
    // editor's swap file is: unsaved edits, an editor likely still open there.)
    if (rel.split("/").slice(0, -1).some((d) => REBUILT.has(d))) continue;
    if (/(^|\/)(\.DS_Store|Thumbs\.db|desktop\.ini)$/.test(rel)) continue;
    // Compared by size first; a large one the same size is counted, not read.
    try {
      const theirs = join(w.repo, rel);
      if (!existsSync(theirs)) n++;
      else {
        const size = statSync(join(w.path, rel)).size;
        if (size !== statSync(theirs).size || size > SAME_MAX || !readFileSync(join(w.path, rel)).equals(readFileSync(theirs))) n++;
      }
    } catch {
      n++;
    }
    if (n >= 50) break;
  }
  return n;
}

/** Rejects when git can't tell what is uncommitted (a corrupt index): that is never "clean". */
export async function worktreeStatus(w: Worktree): Promise<WorktreeStatus> {
  if (!existsSync(w.path)) return { dirty: 0, ahead: 0, merged: false, exists: false, detached: false };
  const base = await baseOf(w);
  const [porcelain, ahead, merged, detached] = await Promise.all([
    // Every untracked file, whatever the user's status.showUntrackedFiles says: what would be lost.
    git(w.path, ["status", "--porcelain", "--untracked-files=all"]).catch((e) => {
      throw Object.assign(new Error(`Couldn't check ${w.branch} for uncommitted changes: ${(e as Error).message}`), { kind: "unchecked" });
    }),
    git(w.path, ["rev-list", "--count", `${base}..HEAD`]).catch(() => "0"),
    w.baseBranch
      ? git(w.repo, ["merge-base", "--is-ancestor", w.branch, w.baseBranch]).then(
          () => true,
          () => false,
        )
      : Promise.resolve(false),
    git(w.path, ["symbolic-ref", "-q", "HEAD"]).then(
      () => false,
      () => true,
    ),
  ]);
  const n = Number(ahead.trim()) || 0;
  // Merged: in its base branch, and with work of its own since it started (a branch that never
  // moved is "in" main too). A detached HEAD isn't the branch, so it is never called merged.
  const own = merged ? Number((await git(w.path, ["rev-list", "--count", `${w.base}..HEAD`]).catch(() => "0")).trim()) || 0 : 0;
  return { dirty: porcelain.split("\n").filter(Boolean).length, ahead: n, merged: merged && own > 0 && !detached, exists: true, detached };
}

/** The changes in the checkout `cwd` is in, against `base` (a commit; default HEAD, so only
 * what isn't committed), untracked files included. The index is left alone: an agent commits
 * from it. Null outside a git repository. */
export async function changesDiff(cwd: string, base = "HEAD"): Promise<string | null> {
  const top = await git(cwd, ["rev-parse", "--show-toplevel"]).then((s) => s.trim(), () => "");
  if (!top) return null;
  // A repo with no commits yet: everything is new, measured from the empty tree.
  const from = base === "HEAD" && !(await git(top, ["rev-parse", "--verify", "-q", "HEAD"]).then(() => true, () => false)) ? "4b825dc642cb6eb9a060e54bf8d69288fbee4904" : base;
  const tracked = await git(top, ["diff", "--no-color", "--find-renames", from, "--"], 60_000);
  const untracked = (await git(top, ["ls-files", "--others", "--exclude-standard", "-z"]).catch(() => "")).split("\0").filter(Boolean);
  const parts = [tracked];
  for (const f of untracked.slice(0, 300)) {
    let size = 0;
    try {
      size = statSync(join(top, f)).size;
    } catch {
      continue;
    }
    if (size > 1 << 20) {
      parts.push(`diff --git a/${f} b/${f}\nnew file mode 100644\nBinary files /dev/null and b/${f} differ\n`);
      continue;
    }
    // --no-index exits 1 when the files differ, which they always do here.
    parts.push(await gitDiffNoIndex(top, f));
  }
  return parts.join("");
}

function gitDiffNoIndex(top: string, file: string): Promise<string> {
  return new Promise((res) =>
    execFile("git", ["-c", "core.quotePath=false", "-C", top, "diff", "--no-color", "--no-index", "--", "/dev/null", file], { timeout: 20_000, maxBuffer: 8 << 20 }, (_err, stdout) => res(String(stdout ?? ""))),
  );
}

/** The worktree's changes against its base, committed or not. */
export async function worktreeDiff(w: Worktree): Promise<string> {
  return (await changesDiff(w.path, await baseOf(w))) ?? "";
}

/** Remove a worktree: refuses with uncommitted changes unless `force`. Its branch goes too when ADE
 * made it and it is merged (git's own `branch -d` check); otherwise the branch stays. */
export async function removeWorktree(w: Worktree, force = false, o: { keepBranch?: boolean } = {}): Promise<{ branchDeleted: boolean }> {
  if (existsSync(w.path)) {
    if (!force) {
      const st = await worktreeStatus(w);
      if (st.dirty) throw new Error(`${st.dirty} uncommitted change${st.dirty === 1 ? "" : "s"} in ${w.branch}. Commit them first, or remove it anyway.`);
    }
    await git(w.repo, ["worktree", "remove", ...(force ? ["--force"] : []), w.path]);
  } else {
    await git(w.repo, ["worktree", "prune"]).catch(() => "");
  }
  let branchDeleted = false;
  if (w.newBranch && !o.keepBranch) {
    branchDeleted = await git(w.repo, ["branch", "-d", w.branch]).then(
      () => true,
      () => false,
    );
  }
  return { branchDeleted };
}

/** Merge the branch into the branch it started from, in the repo's own checkout. That checkout
 * must have that branch out and no uncommitted changes to tracked files; a merge that conflicts is
 * taken back, leaving everything as it was. */
export async function mergeWorktree(w: Worktree): Promise<{ into: string }> {
  const into = w.baseBranch;
  if (!into) throw new Error(`${w.branch} has no branch to merge into.`);
  const st = await worktreeStatus(w);
  if (st.dirty) throw new Error(`${w.branch} has uncommitted changes. Commit them first.`);
  if (!st.ahead) throw new Error(`${w.branch} has no commits to merge.`);
  const current = (await git(w.repo, ["rev-parse", "--abbrev-ref", "HEAD"])).trim();
  if (current !== into) throw new Error(`${basename(w.repo)} has ${current} checked out, not ${into}. Check out ${into} there to merge.`);
  if ((await git(w.repo, ["status", "--porcelain", "--untracked-files=no"])).trim())
    throw new Error(`${basename(w.repo)} has uncommitted changes on ${into}. Commit or stash them to merge.`);
  try {
    await git(w.repo, ["merge", "--no-ff", "--no-edit", w.branch]);
  } catch (e: any) {
    await git(w.repo, ["merge", "--abort"]).catch(() => "");
    throw new Error(`${w.branch} doesn't merge cleanly into ${into}; nothing was changed. Ask the agent to merge ${into} into its branch first.\n${e.message}`);
  }
  return { into };
}
