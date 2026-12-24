// A project's files, for @-mentions and the palette: what git tracks plus untracked files it doesn't
// ignore, or (outside git) a capped walk that skips the usual heavy folders. Paths are relative to
// the folder asked about, "/"-separated.
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { closeSync, openSync, readdirSync, readSync, realpathSync, statSync } from "node:fs";
import { isAbsolute, join, resolve, sep } from "node:path";

const MAX = 20_000;
const SKIP = new Set([".git", "node_modules", ".build", "build", "dist", "target", ".next", ".venv", "venv", "__pycache__", "DerivedData", "Pods", ".cache"]);

/** Lists that left files out. */
const cut = new WeakSet<string[]>();
/** Whether this list is only a part of the project: what isn't in it may still be there. */
export const filesCut = (files: string[]) => cut.has(files);
function capped(files: string[], max: number): string[] {
  if (files.length <= max) return files;
  const out = files.slice(0, max);
  cut.add(out);
  return out;
}

function gitFiles(cwd: string): Promise<string[] | null> {
  return new Promise((res) =>
    execFile(
      "git",
      ["-c", "core.quotePath=false", "-C", cwd, "ls-files", "-z", "--cached", "--others", "--exclude-standard"],
      { timeout: 10_000, maxBuffer: 64 << 20 },
      (err, out) => res(err ? null : capped(String(out).split("\0").filter(Boolean), MAX)),
    ),
  );
}

function walk(root: string, max = 5_000, depth = 8): string[] {
  const out: string[] = [];
  const visit = (dir: string, rel: string, d: number) => {
    if (out.length >= max || d > depth) return void cut.add(out);
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (out.length >= max) return void cut.add(out);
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

/** The files of the folder `cwd` (cached for 20 s; `fresh`: listed again). */
export async function projectFiles(cwd: string, fresh = false): Promise<string[]> {
  const hit = cache.get(cwd);
  if (hit && !fresh && Date.now() - hit.at < 20_000) return hit.files;
  const files = (await gitFiles(cwd)) ?? walk(cwd);
  cache.set(cwd, { at: Date.now(), files });
  return files;
}

const hashes = new WeakMap<string[], string>();
/** A short digest of a list of files: an app that has it already is told `{same: true}` rather
 * than sent twenty thousand paths again (another machine's list crosses a slow link). */
export function filesHash(files: string[]): string {
  let h = hashes.get(files);
  if (!h) hashes.set(files, (h = createHash("sha256").update(files.join("\0")).digest("base64url").slice(0, 22)));
  return h;
}

/** files.list: the list, or, for a caller that sends the hash of the list it has, `{files, hash}`,
 * or `{same: true, hash}` when it hasn't changed. */
export async function listFiles(cwd: string, p: { fresh?: unknown; hash?: unknown } = {}): Promise<string[] | { files?: string[]; same?: true; hash: string }> {
  const files = await projectFiles(cwd, p.fresh === true);
  if (typeof p.hash !== "string") return files;
  const hash = filesHash(files);
  return p.hash === hash ? { same: true, hash } : { files, hash };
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

/** The most of a file the Files pane is sent: past it the text is cut (`truncated`). */
export const READ_MAX = 512 * 1024;

/** One of the agent's files, for the Files pane: its text (cut at `READ_MAX`), or `binary` when it
 * isn't text (a NUL in its first 8 KiB). Only a regular file inside `cwd` (`projectPath`). */
export function readProjectFile(cwd: string, rel: string): { path: string; size: number; text?: string; binary?: true; truncated?: true } {
  const real = projectPath(cwd, String(rel ?? ""));
  if (!real) throw Object.assign(new Error("That isn't one of this project's files."), { kind: "not_found" });
  const size = statSync(real).size;
  const fd = openSync(real, "r");
  try {
    const buf = Buffer.alloc(Math.min(size, READ_MAX));
    const n = readSync(fd, buf, 0, buf.length, 0);
    const bytes = buf.subarray(0, n);
    if (bytes.subarray(0, 8192).includes(0)) return { path: rel, size, binary: true };
    let text = bytes.toString("utf8");
    // A cut through a character: drop its broken end.
    if (size > n) text = text.replace(/\uFFFD+$/, "");
    return { path: rel, size, text, ...(size > n ? { truncated: true as const } : {}) };
  } finally {
    closeSync(fd);
  }
}
