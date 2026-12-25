// What a folder brings that Pi loads by itself: its .pi and .agents/skills. Used by the core
// (src/pitrust.ts) and by ADE's Pi extension to tell whether a worktree brings anything but the
// project's own.
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";

/** More than this isn't looked through: Pi asks. */
const MOST = 5_000;
const LARGEST = 20 << 20;
const IN_ALL = 50 << 20;

export interface PiFile {
  /** What it holds, or where it points. */
  mark: string;
  /** Where it is in the checkout. */
  at: string;
  /** No link but the ones listed leads to it: git's file at `at` tells what it was. */
  plain: boolean;
}

/** Packages somebody installed there: Pi's own (.pi/npm, .pi/git) and an extension's node_modules. */
const isInstalled = (rel: string) => /(^|\/)\.pi\/(npm|git)(\/|$)/i.test(rel) || /(^|\/)node_modules(\/|$)/.test(rel);
/** Nothing Pi loads by itself: a Mac's folder file, and plans or to-dos an agent keeps in .pi. */
const isIdle = (rel: string) => /(^|\/)\.DS_Store$/.test(rel) || /(^|\/)\.pi\/(?!(extensions|skills|prompts|themes|npm|git)\/|(APPEND_)?SYSTEM\.md$).*\.md$/i.test(rel);

/** Each file Pi finds for `cwd` in the checkout `top` (real paths): in .pi and .agents/skills there and in
 * the folders above it. By its path as Pi finds it; what a link leads to is listed under the link's path.
 * `tracked`: all of git's files. Installed packages count only where git tracks them: then they came with
 * the work, not from an install. Throws when it can't all be read. */
export function piFiles(top: string, cwd: string, tracked: readonly string[]): Map<string, PiFile> {
  const out = new Map<string, PiFile>();
  let bytes = 0;
  const relOf = (p: string) => path.relative(top, p).split(path.sep).join("/");
  const put = (key: string, f: PiFile) => {
    if (out.size >= MOST) throw new Error("too much to look through");
    out.set(key, f);
  };
  /** `rel`: as Pi finds it. `file`: where that is, its folder's real path. `into`: links being followed. */
  const walk = (rel: string, file: string, into: readonly string[], plain: boolean, whole: boolean) => {
    const st = fs.lstatSync(file, { throwIfNoEntry: false });
    if (!st || isIdle(rel)) return;
    const at = relOf(file);
    if (st.isSymbolicLink()) {
      const to = fs.readlinkSync(file);
      let real: string;
      try {
        real = fs.realpathSync(file);
      } catch {
        return put(`link:${rel}`, { mark: `${to} (nothing there)`, at, plain });
      }
      // Outside the checkout: the same only when it is the very same place.
      if (real !== top && !real.startsWith(top + path.sep)) return put(`link:${rel}`, { mark: `${to} (${real})`, at, plain: false });
      put(`link:${rel}`, { mark: to, at, plain });
      if (into.includes(real)) return;
      return walk(rel, real, [...into, real], plain && path.resolve(path.dirname(file), to) === real, whole);
    }
    if (isInstalled(rel) && !whole) {
      for (const f of tracked) {
        // In a submodule: git here can't tell what of it was installed.
        if (at.startsWith(`${f}/`)) throw new Error("a submodule");
        if (f !== at && !f.startsWith(`${at}/`)) continue;
        const t = path.join(top, f);
        // A folder that git lists as one file is another repo's (a submodule).
        if (fs.lstatSync(t, { throwIfNoEntry: false })?.isDirectory()) throw new Error("a submodule");
        walk(rel + f.slice(at.length), t, into, plain, true);
      }
      return;
    }
    if (st.isDirectory()) {
      // (One inside .pi may hold what an extension there loads.)
      const skillsOnly = /(^|\/)\.agents$/i.test(rel) && !/(^|\/)\.pi\//i.test(rel);
      for (const n of fs.readdirSync(file)) if (!skillsOnly || /^skills$/i.test(n)) walk(`${rel}/${n}`, path.join(file, n), into, plain, whole);
      return;
    }
    bytes += st.size;
    if (st.size > LARGEST || bytes > IN_ALL) throw new Error("too much to look through");
    put(rel, { mark: st.isFile() ? createHash("sha256").update(fs.readFileSync(file)).digest("hex") : "other", at, plain });
  };
  for (let d = cwd; ; d = path.dirname(d)) {
    // (A Mac's disk finds ".PI" as ".pi".)
    if (fs.existsSync(d)) for (const n of fs.readdirSync(d)) if (/^\.(pi|agents)$/i.test(n)) walk(relOf(path.join(d, n)), path.join(d, n), [], true, false);
    if (d === top || path.dirname(d) === d) return out;
  }
}
