// Pi asks whether to trust a folder that brings its own Pi settings, skills or extensions, and keeps
// the answer by path (trust.json in its agent folder; the nearest parent's counts). ADE's worktrees
// are in a folder of their own, so the answer the user gave for the project never reached them, and
// Pi asked again in each. This finds that answer; ADE never gives one of its own: trust lets a
// repo's extensions run. ADE's Pi extension (ext/ade-pi-session.ts) gives it to Pi for that one
// folder. Not --approve: that holds for every folder the Pi process goes to later (/resume).
import { readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import { git, type Worktree } from "./worktrees.ts";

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

/** Everything in the worktree is the checkout's own: its commit is in the checkout's history, no
 * file differs from it, and nothing git ignores is among what Pi loads (a Mac's disk finds ".PI"
 * as ".pi"). What it holds can be anyone's
 * by the time it is started again (a pull request checked out or merged there). */
async function holdsOnlyOurs(w: Worktree): Promise<boolean> {
  try {
    const head = (await git(w.path, ["rev-parse", "HEAD"])).trim();
    if (!(await isAncestor(w.repo, head, "HEAD"))) return false;
    if ((await git(w.path, ["status", "--porcelain", "--untracked-files=all"])).trim()) return false;
    return !(await git(w.path, ["status", "--porcelain", "--untracked-files=all", "--ignored", "--", ":(icase).pi", ":(icase).agents"])).trim();
  } catch {
    return false;
  }
}

/** What ADE's extension answers Pi for the worktree `w`, as a variable for its start: the user's own
 * answer for the project (the repo's, else its other worktrees' when they agree). Nothing, and so
 * Pi's question, when there is none, and instead of a "yes" for work that isn't all from the user's
 * checkout. `fresh`: ADE made the worktree just now (its setup may have written files there).
 * `all`: ADE's worktrees. */
export async function piTrustEnv(w: Worktree | undefined, all: readonly Worktree[] = [], fresh = false): Promise<string[]> {
  if (!w) return [];
  const a = answers();
  const path = real(w.path);
  const say = (trusted: "yes" | "no") => [`ADE_PI_TRUST=${JSON.stringify({ path, trusted })}`];
  // Answered for this very folder: Pi's to follow.
  if (typeof a[path] === "boolean") return [];
  let yes = answerFor(a, w.repo);
  // A folder both are in may be trusted, and the repo not: its own answer counts.
  if (yes === false) return say("no");
  if (answerFor(a, path) !== undefined) return [];
  if (yes === undefined) {
    // An answer about someone else's work says nothing about the user's own.
    const said: boolean[] = [];
    for (const o of all) {
      const v = o.repo === w.repo ? a[real(o.path)] : undefined;
      if (typeof v === "boolean" && (await fromCheckout(o))) said.push(v);
    }
    if (said.length && said.every((v) => v === said[0])) yes = said[0];
  }
  if (yes === undefined || !(await fromCheckout(w))) return [];
  if (!yes) return say("no");
  return fresh || (await holdsOnlyOurs(w)) ? say("yes") : [];
}
