// Pi asks whether to trust a folder that brings its own Pi settings, skills or extensions, and keeps
// the answer by path (trust.json in its agent folder; the nearest parent's counts). ADE's worktrees
// are in a folder of their own, so the answer the user gave for the project never reached them, and
// Pi asked again in each. This finds that answer; ADE never gives one of its own: trust lets a
// repo's extensions run. ADE's Pi extension (ext/ade-pi-session.ts) gives it to Pi for that one
// folder. Not --approve: that holds for every folder the Pi process goes to later (/resume).
import { createHash } from "node:crypto";
import { existsSync, lstatSync, readFileSync, readlinkSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, relative, sep } from "node:path";
import { piFiles } from "../ext/pi-files.ts";
import { git, repoOf, worktreesRoot, type Worktree } from "./worktrees.ts";

type Answers = Record<string, boolean | null>;
const real = (p: string) => {
  try {
    return realpathSync(p);
  } catch {
    return p;
  }
};

/** Pi's agent folder, as Pi reads the variable (empty: the default; "~" is the home folder). */
function piAgentDir(): string | undefined {
  const d = process.env.PI_CODING_AGENT_DIR;
  if (!d) return join(homedir(), ".pi", "agent");
  if (d === "~" || d.startsWith("~/")) return join(homedir(), d.slice(1));
  return isAbsolute(d) ? d : undefined;
}

/** Pi's saved answers; none when it has none, or when Pi would refuse the file. */
function answers(): Answers {
  try {
    const dir = piAgentDir();
    const v = dir && JSON.parse(readFileSync(join(dir, "trust.json"), "utf8").replace(/^\uFEFF/, ""));
    if (!v || typeof v !== "object" || Array.isArray(v)) return {};
    return Object.values(v).every((x) => x === null || typeof x === "boolean") ? v : {};
  } catch {
    return {};
  }
}

/** The answer for a folder: its own or its nearest parent's, as Pi looks for it. */
function answerFor(a: Answers, path: string): boolean | undefined {
  for (let p = real(path); ; p = dirname(p)) {
    const v = a[p];
    if (typeof v === "boolean") return v;
    if (dirname(p) === p) return undefined;
  }
}

const isAncestor = (cwd: string, commit: string, of: string) => git(cwd, ["merge-base", "--is-ancestor", commit, of]).then(() => true, () => false);

/** On a branch ADE made from the user's checkout: not a pull request or a branch from elsewhere. */
const fromCheckout = async (w: Worktree) => w.newBranch && (await isAncestor(w.repo, w.base, "HEAD"));

const within = (p: string, dir: string) => p === dir || p.startsWith(dir.endsWith(sep) ? dir : dir + sep);
const zlist = (s: string) => s.split("\0").filter(Boolean);

/** Is what is on disk git's file `id`, byte for byte? (Not git's word for it: an index flag or a filter
 * can hide a change.) */
function isBlob(file: string, id: string): boolean {
  const data = lstatSync(file).isSymbolicLink() ? Buffer.from(readlinkSync(file)) : readFileSync(file);
  return createHash(id.length === 64 ? "sha256" : "sha1").update(`blob ${data.length}\0`).update(data).digest("hex") === id;
}

/** Does the worktree `top` bring Pi nothing but the project's own for `cwd`? Each file Pi finds there is
 * as in the project's folder, or as it was when the two parted; and none it had then is gone. (Settings
 * may name a file elsewhere in the repo; that one isn't looked at.) */
async function bringsOnlyOurs(repo: string, top: string, cwd: string): Promise<boolean> {
  try {
    const tracked = async (d: string) => zlist(await git(d, ["ls-files", "-z"]));
    const theirs = piFiles(top, cwd, await tracked(top));
    const ours = piFiles(repo, join(repo, relative(top, cwd)), await tracked(repo));
    const differ = [...theirs].filter(([f, x]) => ours.get(f)?.mark !== x.mark).map(([, x]) => x);
    const gone = [...ours].filter(([f]) => !theirs.has(f)).map(([, x]) => x);
    if (!differ.length && !gone.length) return true;
    const parted = (await git(top, ["merge-base", "HEAD", (await git(repo, ["rev-parse", "HEAD"])).trim()])).trim();
    const then = new Map(zlist(await git(top, ["ls-tree", "-r", "-z", "--full-tree", parted])).map((l) => [l.slice(l.indexOf("\t") + 1), l.slice(0, l.indexOf("\t")).split(" ")[2]]));
    return !gone.some((x) => then.has(x.at)) && differ.every((x) => x.plain && then.has(x.at) && isBlob(join(top, x.at), then.get(x.at)!));
  } catch {
    return false;
  }
}

/** The worktree `cwd` is in and its project's folder, whoever made it. The project must list it: a
 * folder that only says it is a worktree of a trusted project isn't one. */
async function worktreeOf(cwd: string): Promise<{ repo: string; top: string; all: string[] } | undefined> {
  try {
    const top = real((await git(cwd, ["rev-parse", "--show-toplevel"])).replace(/\n$/, ""));
    const found = await repoOf(cwd);
    if (!found || real(found) === top) return undefined;
    const repo = real(found);
    const all = (await git(repo, ["worktree", "list", "--porcelain"]))
      .split("\n")
      .filter((l) => l.startsWith("worktree "))
      .map((l) => real(l.slice(9)))
      .filter((p) => p !== repo);
    return all.includes(top) ? { repo, top, all } : undefined;
  } catch {
    return undefined;
  }
}

/** What ADE's extension answers Pi in `cwd`, a worktree of a project, as a variable for its start: the
 * user's own answer for the project, else what they said in its other worktrees. A "yes" goes to every
 * worktree of the project that brings Pi nothing else (see bringsOnlyOurs). Nothing, and so Pi's
 * question, when there is no answer or it does. `made`: ADE's worktrees. */
export async function piTrustEnv(cwd: string, made: readonly Worktree[] = []): Promise<string[]> {
  const a = answers();
  if (!Object.keys(a).length) return [];
  const w = await worktreeOf(cwd);
  if (!w) return [];
  const path = real(cwd);
  // git can be told of a top that isn't above the folder (a made-up .git).
  if (!within(path, w.top)) return [];
  const rel = relative(w.top, path);
  const say = (trusted: "yes" | "no") => [`ADE_PI_TRUST=${JSON.stringify({ path, trusted })}`];
  // Answered for this very folder: Pi's to follow.
  if (typeof a[path] === "boolean") return [];
  let yes = answerFor(a, join(w.repo, rel));
  // A folder both are in may be trusted, and the repo not: its own answer counts.
  if (yes === false) return say("no");
  if (answerFor(a, path) !== undefined) return [];
  if (yes === undefined) {
    // Said in its other worktrees, those of ADE's since removed too, for this folder or one it is in.
    // One "no" anywhere in them beside a "yes", and Pi asks.
    const root = real(worktreesRoot(w.repo));
    const said: { p: string; top: string; there: boolean; here: boolean }[] = [];
    for (const p of Object.keys(a)) {
      if (typeof a[p] !== "boolean") continue;
      let top = w.all.find((t) => within(p, t));
      const there = !!top;
      if (!top && p !== root && within(p, root)) top = join(root, relative(root, p).split(sep)[0]);
      if (!top || (!there && existsSync(top))) continue;
      said.push({ p, top, there, here: within(join(top, rel), p) });
    }
    if (said.every((x) => a[x.p])) {
      for (const x of said) if (x.here && (!x.there || (await bringsOnlyOurs(w.repo, x.top, x.p)))) yes = true;
    } else if (said.every((x) => !a[x.p])) {
      // A "no" to someone else's work says nothing about the user's own.
      const mine = (top: string) => made.find((m) => real(m.path) === top);
      const own = mine(w.top);
      for (const x of said) {
        const m = x.here ? mine(x.top) : undefined;
        if (m && own && (await fromCheckout(m)) && (await fromCheckout(own))) return say("no");
      }
    }
  }
  return yes && (await bringsOnlyOurs(w.repo, w.top, path)) ? say("yes") : [];
}
