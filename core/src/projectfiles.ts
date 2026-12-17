// A project's files, for @-mentions and the palette: what git tracks plus untracked files it doesn't
// ignore, or (outside git) a capped walk that skips the usual heavy folders. Paths are relative to
// the folder asked about, "/"-separated.
import { execFile } from "node:child_process";
import { readdirSync, realpathSync, statSync } from "node:fs";
import { isAbsolute, join, resolve, sep } from "node:path";

const MAX = 20_000;
const SKIP = new Set([".git", "node_modules", ".build", "build", "dist", "target", ".next", ".venv", "venv", "__pycache__", "DerivedData", "Pods", ".cache"]);

function gitFiles(cwd: string): Promise<string[] | null> {
  return new Promise((res) =>
    execFile(
      "git",
      ["-c", "core.quotePath=false", "-C", cwd, "ls-files", "-z", "--cached", "--others", "--exclude-standard"],
      { timeout: 10_000, maxBuffer: 64 << 20 },
      (err, out) => res(err ? null : String(out).split("\0").filter(Boolean).slice(0, MAX)),
    ),
  );
}

function walk(root: string, max = 5_000, depth = 8): string[] {
  const out: string[] = [];
  const visit = (dir: string, rel: string, d: number) => {
    if (out.length >= max || d > depth) return;
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (out.length >= max) return;
      if (e.name.startsWith(".") && e.name !== ".github") continue;
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) {
        if (!SKIP.has(e.name)) visit(join(dir, e.name), r, d + 1);
      } else if (e.isFile()) out.push(r);
    }
  };
  visit(root, "", 0);
  return out;
}

const cache = new Map<string, { at: number; files: string[] }>();

/** The files of the folder `cwd` (cached for 20 s). */
export async function projectFiles(cwd: string): Promise<string[]> {
  const hit = cache.get(cwd);
  if (hit && Date.now() - hit.at < 20_000) return hit.files;
  const files = (await gitFiles(cwd)) ?? walk(cwd);
  cache.set(cwd, { at: Date.now(), files });
  return files;
}

/** The real path of `rel` when it is a regular file inside `cwd` (following links on both sides), else
 * null: a reply's link may name anything, and only the agent's own files are opened. */
export function projectPath(cwd: string, rel: string): string | null {
  if (!rel || isAbsolute(rel)) return null;
  try {
    const root = realpathSync(cwd);
    const real = realpathSync(resolve(root, rel));
    if (!real.startsWith(`${root}${sep}`)) return null;
    return statSync(real).isFile() ? real : null;
  } catch {
    return null;
  }
}
