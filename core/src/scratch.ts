// Scratch agents: work that needs no project. Each gets its own empty folder in
// ~/.ade/scratch/<date>-<slug>-<id>, kept when the agent is archived. "Turn into Project" makes the
// folder a project where it is (and a git repository, if it isn't one).
import { randomUUID } from "node:crypto";
import { mkdirSync, realpathSync } from "node:fs";
import { basename, join, sep } from "node:path";
import { adeHome } from "./state.ts";
import { git, repoOf, slugify } from "./worktrees.ts";

export function scratchRoot(): string {
  return join(adeHome(), "scratch");
}

/** "2026-12-17-fix-the-login-a3f9": the local day, the first words of the task, a short id. */
export function scratchName(text: string | undefined, now = new Date(), id = randomUUID().slice(0, 4)): string {
  const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  let slug = slugify((text ?? "").trim().split("\n")[0].replace(/^\/\S+\s*/, ""));
  // At most 24, ending on a whole word when one fits.
  if (slug.length > 24) slug = (slug[24] === "-" ? slug.slice(0, 24) : slug.slice(0, 24).replace(/-[^-]*$/, "")) || slug.slice(0, 24);
  return `${day}-${slug === "work" ? "scratch" : slug}-${id}`;
}

/** A folder's name as a project: a scratch folder's without its date and id
 * ("2026-12-17-try-the-parser-a3f9" → "try-the-parser"). */
export function projectName(path: string): string {
  const base = basename(path) || path;
  if (!inScratch(path)) return base;
  return base.replace(/^\d{4}-\d{2}-\d{2}-/, "").replace(/-[0-9a-f]{4}$/, "") || base;
}

const real = (p: string) => {
  try {
    return realpathSync(p);
  } catch {
    return p;
  }
};

/** The scratch root's real path, kept once it exists (it is asked for every agent's view). */
let rootCache: { root: string; real: string } | null = null;
function realRoot(): string {
  const root = scratchRoot();
  if (rootCache?.root === root) return rootCache.real;
  try {
    rootCache = { root, real: realpathSync(root) };
    return rootCache.real;
  } catch {
    return root;
  }
}

/** `path` is one of the scratch folders (not the scratch root itself, nor something deeper). */
export function inScratch(path: string): boolean {
  const root = realRoot() + sep;
  const r = real(path);
  return r.startsWith(root) && !r.slice(root.length).includes(sep) && r.length > root.length;
}

/** A new, empty scratch folder. Refused when ADE's own folder is inside a git repository: the
 * scratch folder would be part of it. */
export async function newScratch(text?: string): Promise<string> {
  mkdirSync(scratchRoot(), { recursive: true });
  const inRepo = await repoOf(scratchRoot());
  if (inRepo) throw new Error(`ADE's folder is inside the git repository ${inRepo}, so a scratch folder would be too. Choose a project folder.`);
  // The id makes two the same day and task apart; on the rare clash, another id.
  for (let i = 0; ; i++) {
    const dir = join(scratchRoot(), scratchName(text));
    try {
      mkdirSync(dir);
      return dir;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST" || i >= 4) throw e;
    }
  }
}

/** Make a scratch folder a git repository if it isn't one yet. Returns whether it made one. */
export async function initGit(dir: string): Promise<boolean> {
  if (await repoOf(dir)) return false;
  await git(dir, ["init", "-q"]);
  return true;
}
