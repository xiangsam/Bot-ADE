// A project's files, for @-mentions and the palette: what git tracks plus untracked files it doesn't
// ignore, or (outside git) a capped walk that skips the usual heavy folders. Paths are relative to
// the folder asked about, "/"-separated.
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { constants, readdirSync, realpathSync, statSync } from "node:fs";
import { open, realpath, stat } from "node:fs/promises";
import { homedir } from "node:os";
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
export async function listFiles(cwd: string, p: { fresh?: unknown; hash?: unknown } = {}): Promise<string[] | { files?: string[]; same?: true; hash: string; /** Files were left out: a name that is there once may not be the only one. */ cut?: true }> {
  const files = await projectFiles(cwd, p.fresh === true);
  if (typeof p.hash !== "string") return files;
  const hash = filesHash(files);
  const some = filesCut(files) ? { cut: true as const } : {};
  return p.hash === hash ? { same: true, hash, ...some } : { files, hash, ...some };
}

/** The real path of `rel` when it is a regular file inside `cwd` (following links on both sides), else
 * null. For the pages served to the browser pane (pages.ts): what a page's scripts may read. A file the
 * user opens has no such limit (`filePath`). */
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

const refused = (message: string, kind = "not_found") => Object.assign(new Error(message), { kind });

/** The file `path` names, from `cwd` unless it is written in full or from "~". Any file this account can
 * read: the system's permissions decide, and Shepherd adds none. (Not a pipe or a device: reading one
 * may never end.) */
export const filePath = (cwd: string, path: string): Promise<string> => inTime(path, () => resolved(cwd, path));
async function resolved(cwd: string, path: string): Promise<string> {
  if (!path) throw refused("Say which file.", "bad_request");
  const at = resolve(cwd, path === "~" || path.startsWith("~/") ? join(homedir(), path.slice(1)) : path);
  try {
    const real = await realpath(at);
    plain(await stat(real), path);
    return real;
  } catch (e: any) {
    throw unreadable(e, path);
  }
}
function plain(st: { isDirectory(): boolean; isFile(): boolean }, path: string) {
  if (st.isDirectory()) throw refused(`${path} is a folder.`, "bad_request");
  if (!st.isFile()) throw refused(`${path} isn't a file that can be shown.`, "bad_request");
}
/** Why a file couldn't be read, in words. */
function unreadable(e: any, path: string): Error {
  const short = path.length > 200 ? `${path.slice(0, 200)}…` : path;
  if (e?.code === "ENOENT" || e?.code === "ENOTDIR" || e?.code === "ENAMETOOLONG" || e?.code === "ERR_INVALID_ARG_VALUE") return refused(`There is no file ${short}.`);
  if (e?.code === "EACCES" || e?.code === "EPERM") return refused(`This account isn't allowed to read ${short}.`, "forbidden");
  if (e?.code === "ELOOP") return refused(`${short} is a link that leads back to itself.`);
  return e;
}

export interface FileRead { path: string; size: number; text?: string; binary?: true; truncated?: true }
/** Before the app stops waiting for another machine (hub.ts). */
const READ_MS = 15_000;

/** A file, for the Files pane and the file sheet: its text (cut at `READ_MAX`), or `binary` when it
 * isn't text (a NUL in its first 8 KiB). See `filePath`. Never read in the core's own thread: a file in the
 * cloud, or on a drive that went away, may take minutes. */
export const readProjectFile = (cwd: string, rel: string): Promise<FileRead> => inTime(String(rel ?? ""), () => readIt(cwd, String(rel ?? "")));

/** At most two at once, given up on after `ms`. One whose disk doesn't answer keeps its place until it does:
 * each holds one of Node's four threads, which the rest of the core needs too. */
const AT_ONCE = 2;
let busy = 0;
const waiting: (() => void)[] = [];
export function inTime<T>(name: string, go: () => Promise<T>, ms = READ_MS): Promise<T> {
  return new Promise<T>((res, no) => {
    const start = () => {
      busy++;
      go().then(res, no).finally(() => {
        clearTimeout(timer);
        busy--;
        waiting.shift()?.();
      });
    };
    const timer = setTimeout(() => {
      const i = waiting.indexOf(start);
      if (i >= 0) waiting.splice(i, 1);
      no(refused(`Reading ${name} takes too long: a disk doesn't answer.`, "slow"));
    }, ms);
    if (busy < AT_ONCE) start();
    else waiting.push(start);
  });
}
/** The largest picture or PDF the viewer is sent. */
export const SHOW_MAX = 25 << 20;
/** A page of `filePage` is at most this many raw bytes. */
export const FILE_PAGE_MAX = 4 << 20;
export interface FilePage { data: string; total: number; /** Another one once the file was written again. */ stamp: string; /** Its real path: two names of a file are one. */ file: string }
/** Part of a file's bytes, for a picture or a PDF in the viewer (hub.ts asks for one page after another).
 * `have`: the stamp of the copy the caller holds; no bytes are sent when it is still that one. See `filePath` for
 * which files, and `inTime`. */
export const filePage = (cwd: string, path: string, offset?: unknown, limit?: unknown, have?: unknown): Promise<FilePage> =>
  inTime(path, async () => {
    const real = await resolved(cwd, path);
    const file = await open(real, constants.O_RDONLY | constants.O_NONBLOCK).catch((e) => {
      throw unreadable(e, path);
    });
    try {
      const st = await file.stat();
      plain(st, path);
      if (st.size > SHOW_MAX) throw refused(`It is ${Math.ceil(st.size / (1 << 20))} MB: files up to ${SHOW_MAX >> 20} MB are shown here.`, "too_big");
      // (Also by when it was put there: a copy that keeps the time of what it was copied from is another file.)
      const stamp = `${Math.round(st.mtimeMs)}-${Math.round(st.ctimeMs)}-${st.size}`;
      if (have === stamp) return { data: "", total: st.size, stamp, file: real };
      const from = Math.max(0, Math.floor(Number(offset) || 0));
      const want = limit == null ? FILE_PAGE_MAX : Math.max(0, Math.floor(Number(limit) || 0));
      const buf = Buffer.alloc(Math.max(0, Math.min(FILE_PAGE_MAX, want, st.size - from)));
      let n = 0;
      while (n < buf.length) {
        const { bytesRead } = await file.read(buf, n, buf.length - n, from + n);
        if (!bytesRead) break;
        n += bytesRead;
      }
      return { data: buf.subarray(0, n).toString("base64"), total: st.size, stamp, file: real };
    } catch (e) {
      throw unreadable(e, path);
    } finally {
      await file.close().catch(() => {});
    }
  });
async function readIt(cwd: string, rel: string): Promise<FileRead> {
  const real = await resolved(cwd, rel);
  // (Not blocking, and looked at again once open: it may have been swapped for a pipe.)
  const file = await open(real, constants.O_RDONLY | constants.O_NONBLOCK).catch((e) => {
    throw unreadable(e, rel);
  });
  try {
    const st = await file.stat();
    plain(st, rel);
    const size = st.size;
    const buf = Buffer.alloc(Math.min(size, READ_MAX));
    let n = 0;
    while (n < buf.length) {
      const { bytesRead } = await file.read(buf, n, buf.length - n, n);
      if (!bytesRead) break;
      n += bytesRead;
    }
    const bytes = buf.subarray(0, n);
    if (bytes.subarray(0, 8192).includes(0)) return { path: rel, size, binary: true };
    let text = bytes.toString("utf8");
    // A cut through a character: drop its broken end.
    if (size > n) text = text.replace(/\uFFFD+$/, "");
    return { path: rel, size, text, ...(size > n ? { truncated: true as const } : {}) };
  } catch (e) {
    throw unreadable(e, rel);
  } finally {
    await file.close().catch(() => {});
  }
}
