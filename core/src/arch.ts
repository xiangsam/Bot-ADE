// Architecture-Driven Development's engine: the project's map (archmap.ts) held against its files.
// Which block each file is in, what the blocks import from each other, what the map no longer says
// right, and which blocks a turn, the uncommitted work or a branch touched. Everything here is
// worked out from the files and git: an agent never reports what it changed.
import { keepScan, lastScan } from "./archkept.ts";
import { createHash } from "node:crypto";
import { realpathSync } from "node:fs";
import { lstat, readFile, realpath, stat } from "node:fs/promises";
import { basename, dirname, join, posix, relative, sep } from "node:path";
import { blockId, guide, hits, isCode, isMap, LIMITS, MAP_MAX, MAP_NAMES, matcher, mustOwn, parseMap, plain, say, tells, type ArchBlock, type ArchMap, type Say } from "./archmap.ts";
import { filesCut, projectFiles } from "./projectfiles.ts";
import { gitEnv } from "./git.ts";
import { git } from "./worktrees.ts";

/** What the map doesn't say right. `fix`: the map must change (or the code go back); else advice. */
export interface ArchProblem {
  kind: "form" | "unowned" | "gone" | "dead" | "overlap" | "unknown" | "aged" | "cycle" | "size" | "count";
  fix: boolean;
  text: string;
  /** The same, for the app to say in the user's language. */
  say?: Say;
  block?: string;
  to?: string;
  files?: string[];
  /** For `unowned`: the blocks whose files are nearest. */
  near?: string[];
  /** For `form`: where in the map. */
  line?: number;
}
export interface ArchChecked {
  root: string;
  file: string;
  map: ArchMap;
  problems: ArchProblem[];
  /** Block → its files, with those new ones whose folder says whose they are. */
  files: Map<string, string[]>;
  /** Block → the blocks its code imports, each with a file that does. */
  seen: Map<string, Map<string, string>>;
  /** Block → what its ties leave out: imports of the project's own code that couldn't be followed,
   * and the kinds of file whose imports aren't read. Said, so a tie that isn't shown misleads no one. */
  blind: Map<string, { imports: number; kinds: string[] }>;
  lines: Map<string, number>;
  /** Code in no block that needs none: tests, configs, what the map leaves out. */
  passed: string[];
  owner: (file: string) => string | undefined;
}

const real = (p: string) => {
  try {
    return realpathSync(p);
  } catch {
    return p;
  }
};
const topOf = (cwd: string) => git(cwd, ["rev-parse", "--show-toplevel"]).then((s) => s.trim() || null, () => null);

/** A file of the project's own, read: a regular one, of a size to read, that no link leads out of
 * `top`. (Git carries links, and one to a device never ends.) */
async function own(top: string, path: string, max: number): Promise<string | null> {
  try {
    const [home, at] = await Promise.all([realpath(top), realpath(path)]);
    if (!at.startsWith(home.endsWith(sep) ? home : home + sep)) return null;
    const st = await lstat(at);
    return st.isFile() && st.size <= max ? await readFile(at, "utf8") : null;
  } catch {
    return null;
  }
}

/** The map an agent in `cwd` works by: the nearest one from its folder up to the repository's top. */
export async function findMap(cwd: string): Promise<{ root: string; git: boolean; file?: string; text?: string; state: "none" | "foreign" | "map" }> {
  const from = real(cwd);
  const top = await topOf(from);
  const root = top ? real(top) : from;
  let foreign: { root: string; file: string } | null = null;
  for (let dir = from; ; dir = dirname(dir)) {
    for (const name of MAP_NAMES) {
      // (A disk that ignores case finds architecture.md twice.)
      const text = await own(root, join(dir, name), MAP_MAX);
      if (text === null) {
        // (Too long to be read is not missing: nobody is offered to write over it.)
        if (await stat(join(dir, name)).then((s) => s.isFile() && s.size > MAP_MAX, () => false)) foreign ??= { root: dir, file: name };
        continue;
      }
      if (isMap(text)) return { root: dir, git: !!top, file: name, text, state: "map" };
      foreign ??= { root: dir, file: name };
    }
    if (dir === root || dirname(dir) === dir) break;
  }
  return foreign ? { ...foreign, git: !!top, state: "foreign" } : { root, git: !!top, state: "none" };
}

// ---- what files import ----------------------------------------------------------------

const JS = /\.(tsx?|jsx?|[mc][jt]s|vue|svelte)$/i;
// (Every run is bounded: a file is whatever the repository holds, and this thread is every chat's.)
const IMPORTS_JS = /(?:\bfrom\s{0,99}|\bimport\s{0,99}(?:\(\s{0,99})?|\brequire\s{0,9}\(\s{0,99})["']([^"'\n]{1,400})["']/g;
/** Without its block comments (one never closed goes to the end). */
function uncommented(text: string): string {
  let out = "";
  for (let at = 0; ; ) {
    const a = text.indexOf("/*", at);
    const b = a < 0 ? -1 : text.indexOf("*/", a + 2);
    if (b < 0) return out + text.slice(at);
    out += text.slice(at, a);
    at = b + 2;
  }
}
const SCANNED = /\.(tsx?|jsx?|[mc][jt]s|vue|svelte|py|go)$/i;
const SCAN_MAX = 512 * 1024;
const SCAN_FILES = 8_000;

export function importsOf(file: string, text: string): string[] {
  const out = new Set<string>();
  if (JS.test(file)) {
    // (A commented-out line or a string that reads like an import counts too: rare, and it says so.)
    const code = uncommented(text.replace(/^[ \t]*\/\/.*$/gm, ""));
    for (const m of code.matchAll(IMPORTS_JS)) out.add(m[1]);
  } else if (/\.py$/i.test(file)) {
    for (const m of text.matchAll(/^[ \t]*from[ \t]+([.\w]+)[ \t]+import[ \t]+(?:\(([^)]{0,4000})\)|([^\n#]{1,2000}))/gm)) {
      const names = (m[2] ?? m[3] ?? "").split(",").map((x) => x.trim().split(/\s+/)[0]).filter((x) => /^\w+$/.test(x));
      out.add(m[1]);
      for (const n of names) out.add(`${m[1].endsWith(".") ? m[1] : `${m[1]}.`}${n}`);
    }
    for (const m of text.matchAll(/^[ \t]*import[ \t]+([^\n#]+)/gm)) for (const x of m[1].split(",")) out.add(x.trim().split(/\s+/)[0]);
  } else if (/\.go$/i.test(file)) {
    let list = false;
    for (const l of text.split("\n")) {
      const x = l.trim();
      if (!list && !/^import\b/.test(x)) continue;
      if (/^import\s*\(/.test(x)) list = true;
      const q = /^(?:import\b)?[^"/]{0,200}"([^"]{1,400})"/.exec(x);
      if (q) out.add(q[1]);
      if (list && x.replace(/"[^"]*"|\/\/.*$/g, "").includes(")")) list = false;
    }
  }
  return [...out].slice(0, IMPORTS_MAX);
}
/** No file a person wrote has more. */
const IMPORTS_MAX = 2_000;

/** Python's own top modules: `import types` is Python's, whatever file here has that name. */
const PY = new Set("abc argparse array ast asyncio atexit base64 binascii bisect builtins bz2 calendar cmath cmd code codecs collections colorsys concurrent configparser contextlib contextvars copy copyreg csv ctypes curses dataclasses datetime decimal difflib dis doctest email encodings enum errno faulthandler fcntl filecmp fileinput fnmatch fractions ftplib functools gc getopt getpass gettext glob graphlib grp gzip hashlib heapq hmac html http imaplib importlib inspect io ipaddress itertools json keyword linecache locale logging lzma mailbox marshal math mimetypes mmap multiprocessing netrc numbers operator optparse os pathlib pdb pickle pkgutil platform plistlib poplib posixpath pprint profile pstats pty pwd py_compile queue quopri random re readline resource runpy sched secrets select selectors shelve shlex shutil signal site smtplib socket socketserver sqlite3 ssl stat statistics string struct subprocess symtable sys sysconfig syslog tarfile tempfile termios textwrap threading time timeit tkinter token tokenize tomllib trace traceback tracemalloc tty types typing unicodedata unittest urllib uuid venv warnings wave weakref webbrowser wsgiref xml xmlrpc zipapp zipfile zipimport zlib zoneinfo".split(" "));

/** What the project's own settings say of its imports. */
export interface Names {
  /** Go module → its folder. */
  modules?: Map<string, string>;
  /** A package of the repository by its name → its folder. */
  packages?: Map<string, string>;
  /** Folder → its aliases ("#lib/*" → "src/lib/*"), from tsconfig paths and package.json imports. */
  aliases?: Map<string, [string, string[]][]>;
}
/** Finds the project's file an import names: undefined when it names none of it (a library), null
 * when it does and which can't be told. */
export function resolver(files: Iterable<string>, names: Names = {}, blockOf: (file: string) => string | undefined = () => undefined) {
  const all = files instanceof Set ? (files as Set<string>) : new Set(files);
  const modules = [...(names.modules ?? [])].sort((a, b) => b[0].length - a[0].length);
  const packages = names.packages ?? new Map<string, string>();
  /** A Go package is a folder: null when its files are in more than one block. */
  const dirs = new Map<string, string | null>();
  for (const f of all) {
    if (!f.endsWith(".go") || f.endsWith("_test.go")) continue;
    const d = posix.dirname(f);
    const had = dirs.get(d);
    if (had === undefined) dirs.set(d, f);
    else if (had !== null && blockOf(had) !== blockOf(f)) dirs.set(d, null);
  }
  const folders = new Set<string>(["."]);
  for (const f of all) for (let d = posix.dirname(f); !folders.has(d); d = posix.dirname(d)) folders.add(d);
  /** `p`: as posix.join gives it, so already normal. */
  const js = (p: string) => {
    if (p.startsWith("../") || !folders.has(posix.dirname(p))) return undefined;
    const bare = p.replace(/\.[mc]?jsx?$/, "");
    for (const x of [p, ...["ts", "tsx", "js", "jsx", "mts", "mjs", "vue", "svelte"].flatMap((e) => [`${p}.${e}`, `${bare}.${e}`]), ...["ts", "tsx", "js", "jsx"].map((e) => `${p}/index.${e}`)]) if (all.has(x)) return x;
    return undefined;
  };
  const py = (p: string) => !folders.has(posix.dirname(p)) ? undefined : [`${p}.py`, `${p}/__init__.py`].find((x) => all.has(x));
  const up = <T>(from: string, at: (dir: string) => T | undefined): T | undefined => {
    // (No project is deeper than this; one made to be costs no more.)
    for (let d = from, n = 0; ; d = posix.dirname(d), n++) {
      const hit = at(d);
      if (hit !== undefined || d === "." || d === "/" || n >= 40) return hit;
    }
  };
  return (from: string, spec: string): string | null | undefined => {
    const here = posix.dirname(from);
    if (JS.test(from)) {
      const clean = spec.split("?")[0];
      // (A style, a picture or a built file isn't one of the map's: no tie is lost with it.)
      const lost = /\.(?!([mc]?[jt]sx?|vue|svelte)$)[a-z0-9]{2,5}$/i.test(clean) ? undefined : null;
      if (spec.startsWith(".")) return js(posix.join(here, clean)) ?? lost;
      const set = up(here, (d) => {
        for (const [k, to] of names.aliases?.get(d) ?? []) {
          const star = k.indexOf("*");
          if (star < 0 ? spec !== k : !(spec.length >= k.length - 1 && spec.startsWith(k.slice(0, star)) && spec.endsWith(k.slice(star + 1)))) continue;
          const rest = star < 0 ? "" : spec.slice(star, spec.length - (k.length - star - 1));
          for (const t of to) {
            const hit = js(posix.join(d, t.replace("*", () => rest)));
            if (hit) return hit;
          }
          // (A catch-all "*" also names every library.)
          return k === "*" ? undefined : null;
        }
        return undefined;
      });
      if (set !== undefined) return set;
      // Another package of the same repository, by its name.
      const name = /^(?:@[^/]+\/)?[^/]+/.exec(spec)?.[0] ?? "";
      const home = packages.get(name);
      if (home !== undefined) {
        const rest = spec.slice(name.length + 1) || "index";
        return js(posix.join(home, "src", rest)) ?? js(posix.join(home, rest)) ?? (all.has(posix.join(home, "package.json")) ? posix.join(home, "package.json") : null);
      }
      const alias = /^(?:@|~|src)\/(.+)$/.exec(clean);
      if (!alias) return spec.startsWith("#") ? null : undefined;
      // The usual aliases: the nearest folder above that has the file, itself or under src/.
      return up(here, (d) => js(posix.join(d, "src", alias[1])) ?? js(posix.join(d, alias[1]))) ?? lost;
    }
    if (from.endsWith(".py")) {
      const dots = /^\.+/.exec(spec)?.[0].length ?? 0;
      const path = spec.slice(dots).replace(/\./g, "/");
      if (dots) {
        let d = here;
        for (let i = 1; i < dots; i++) d = posix.dirname(d);
        return py(posix.join(d, path));
      }
      const hit = up(here, (d) => py(posix.join(d, path)) ?? py(posix.join(d, "src", path)));
      // (Python's own or the project's of that name: which one depends on how it is started.)
      return hit && PY.has(path.split("/")[0]) ? null : hit;
    }
    if (from.endsWith(".go"))
      for (const [m, home] of modules) if (spec === m || spec.startsWith(`${m}/`)) return dirs.get(posix.join(home, spec.slice(m.length + 1))) ?? null;
    return undefined;
  };
}

/** JSON as tsconfig has it: with comments and commas left over. */
export function looseJson(text: string): any {
  const out: string[] = [];
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '"') {
      const from = i;
      while (++i < text.length && text[i] !== '"') if (text[i] === "\\") i++;
      out.push(text.slice(from, i + 1));
    } else if (text.startsWith("//", i)) {
      const end = text.indexOf("\n", i);
      if (end < 0) break;
      i = end - 1;
    } else if (text.startsWith("/*", i)) {
      const end = text.indexOf("*/", i + 2);
      if (end < 0) break;
      i = end + 1;
    } else if (text[i] === "}" || text[i] === "]") {
      while (out.length && !out.at(-1)!.trim()) out.pop();
      if (out.at(-1) === ",") out.pop();
      out.push(text[i]);
    } else out.push(text[i]);
  }
  return JSON.parse(out.join(""));
}
/** What package.json, tsconfig.json and go.mod say of names, read again only when one changes. */
async function namesOf(root: string, all: string[]): Promise<Names> {
  const modules = new Map<string, string>();
  const packages = new Map<string, string>();
  const aliases = new Map<string, [string, string[]][]>();
  const add = (dir: string, k: unknown, to: unknown[]) => {
    const list = to.filter((x): x is string => typeof x === "string").slice(0, 8);
    if (typeof k !== "string" || !list.length) return;
    const l = aliases.get(dir) ?? [];
    // (The longest first, a catch-all last.)
    if (l.length < 100) aliases.set(dir, [...l, [k, list] as [string, string[]]].sort((a, b) => b[0].length - a[0].length));
  };
  /** A condition map's first path: {"import": {"default": "./x.js"}}. */
  const first = (v: any, depth = 0): unknown => (v && typeof v === "object" && depth < 4 ? Object.values(v).map((x) => first(x, depth + 1)).find((x) => typeof x === "string") : v);
  const named = all.filter((x) => /(^|\/)(package\.json|go\.mod|[tj]sconfig(\.[\w-]+)?\.json)$/.test(x) && !/(^|\/)node_modules\//.test(x)).slice(0, 600);
  // (Side by side, a few dozen at once.)
  const texts = new Map(await Promise.all(named.map(async (f) => [f, await own(root, join(root, f), 256 * 1024)] as const)));
  for (const f of named) {
    const text = texts.get(f);
    if (!text) continue;
    const dir = posix.dirname(f);
    try {
      if (f.endsWith("go.mod")) {
        const m = /^module[ \t]+"?([^\s"]+)/m.exec(text)?.[1];
        if (m) modules.set(m, dir);
      } else if (f.endsWith("package.json")) {
        const j = JSON.parse(text);
        if (typeof j?.name === "string" && j.name && dir !== ".") packages.set(j.name, dir);
        for (const [k, v] of Object.entries(j?.imports ?? {})) add(dir, k, [first(v)]);
      } else {
        const o = looseJson(text)?.compilerOptions;
        const base = typeof o?.baseUrl === "string" ? o.baseUrl : ".";
        for (const [k, v] of Object.entries(o?.paths ?? {})) if (Array.isArray(v)) add(dir, k, v.map((x) => (typeof x === "string" ? posix.join(base, x) : x)));
        if (typeof o?.baseUrl === "string" && !o.paths?.["*"]) add(dir, "*", [posix.join(base, "*")]);
      }
    } catch {}
  }
  return { modules, packages, aliases };
}

/** (`ctime`: a file put back with its old time and size is still another.) */
interface Scan { mtime: number; ctime: number; size: number; lines: number; imports: string[] }
const scans = new Map<string, Map<string, Scan>>();
/** When each was last put on disk: a project at work isn't written at every look. */
const keptAt = new Map<string, number>();
const KEEP_MS = 60_000;
/** What reads the imports, by its version: raised when it changes, so that what an older one read isn't kept. */
const READER = 1;
const isScan = (s: any): s is Scan => !!s && typeof s.mtime === "number" && typeof s.ctime === "number" && typeof s.size === "number" && typeof s.lines === "number" && Array.isArray(s.imports) && s.imports.every((x: unknown) => typeof x === "string");
type Stats = Awaited<ReturnType<typeof lstat>>;
/** How each of `files` stands on the disk, many at once: git would ask one after another, and on a network's disk
 * that is nearly all of the wait. One that is gone isn't in the answer; null: it can't be told. */
async function statsOf(root: string, files: string[]): Promise<Map<string, Stats | null>> {
  const out = new Map<string, Stats | null>();
  let i = 0;
  await Promise.all(
    Array.from({ length: 64 }, async () => {
      while (i < files.length) {
        const f = files[i++]!;
        try {
          out.set(f, await lstat(join(root, f)));
        } catch (e: any) {
          if (e?.code !== "ENOENT" && e?.code !== "ENOTDIR") out.set(f, null);
        }
      }
    }),
  );
  return out;
}
/** The code of `files`, read once and again only when one changes (after a restart too: it is kept on disk);
 * many at a time, as each may wait on a network's disk. */
async function scan(root: string, files: string[], stats: Map<string, Stats | null>): Promise<Map<string, Scan>> {
  const had = scans.get(root) ?? (await lastScan<Scan>(root, READER)) ?? new Map<string, Scan>();
  let read = 0;
  const now = new Map<string, Scan>();
  let i = 0;
  const work = async () => {
    while (i < files.length) {
      const f = files[i++];
      try {
        // (Not through a link: what it leads to is another file's, or not the project's.)
        const st = stats.get(f);
        if (!st?.isFile()) continue;
        const old = had.get(f);
        if (isScan(old) && old.mtime === st.mtimeMs && old.ctime === st.ctimeMs && old.size === st.size) {
          now.set(f, old);
          continue;
        }
        read++;
        const text = st.size <= SCAN_MAX ? await readFile(join(root, f), "utf8") : "";
        now.set(f, { mtime: Number(st.mtimeMs), ctime: Number(st.ctimeMs), size: Number(st.size), lines: text ? text.split("\n").length : Math.round(st.size / 40), imports: SCANNED.test(f) ? importsOf(f, text) : [] });
      } catch {}
    }
  };
  await Promise.all(Array.from({ length: 64 }, work));
  scans.delete(root);
  scans.set(root, now);
  for (const k of scans.keys()) if (scans.size > 6) scans.delete(k);
  if (read && Date.now() - (keptAt.get(root) ?? 0) >= KEEP_MS) {
    keptAt.set(root, Date.now());
    void keepScan(root, now, READER);
  }
  return now;
}

// ---- the check --------------------------------------------------------------------------

/** The first few, as a part of a sentence the app may say in another language. */
const few = (l: string[], n = 3): string | Say => (l.length > n ? { key: "%{list} and %{n} more", vars: { list: l.slice(0, n).join(", "), n: l.length - n } } : l.join(", "));
const some = (l: string[], n = 3) => `${l.slice(0, n).join(", ")}${l.length > n ? ` and ${l.length - n} more` : ""}`;
/** Files by the folder they share, so forty new files read as one line. */
function byFolder(files: string[]): [string, string[]][] {
  const m = new Map<string, string[]>();
  for (const f of files) m.set(posix.dirname(f), [...(m.get(posix.dirname(f)) ?? []), f]);
  return [...m];
}

/** (Every chat is on this thread: a big project lets them through, a few milliseconds at a time.) */
export function breather() {
  let at = performance.now();
  return (): Promise<void> | undefined => {
    if (performance.now() - at < 8) return undefined;
    return new Promise((r) => setImmediate(() => ((at = performance.now()), r())));
  };
}

const checks = new Map<string, Promise<ArchChecked>>();
/** A check already under way for the same map, or a new one: a chat that opens asks for each of its
 * replies at once, and one look at the project answers them all. */
function sharedCheck(root: string, file: string, text: string): Promise<ArchChecked> {
  const key = `${root}\0${digest(text)}`;
  let p = checks.get(key);
  if (!p) checks.set(key, (p = check(root, file, text, true).finally(() => checks.delete(key))));
  return p;
}

export async function check(root: string, file: string, text: string, fresh = false): Promise<ArchChecked> {
  const map = parseMap(text);
  // (Git still lists a file that was deleted and not staged.)
  const listed = await projectFiles(root, fresh);
  const stats = await statsOf(root, listed);
  // (Git leaves files out of a sparse checkout: those aren't gone. Asked of its index alone, and only when some are missing.)
  const away = stats.size < listed.length ? new Set((await git(root, ["ls-files", "-t", "-z"]).catch(() => "")).split("\0").flatMap((l) => (l.startsWith("S ") ? [l.slice(2)] : []))) : undefined;
  const all = away ? listed.filter((f) => stats.has(f) || away.has(f)) : listed;
  const m = matcher(map);
  /** The list was cut: what isn't in it may still be there. */
  const part = filesCut(listed);
  const files = new Map<string, string[]>(map.blocks.map((b) => [b.id, []]));
  const owners = new Map<string, string>();
  const problems: ArchProblem[] = map.errors.map((e) => ({ kind: "form", fix: true, ...say("Line %{line}: %{what}", { line: e.line, what: e.say }), block: e.block, line: e.line }));
  const unowned: string[] = [];
  const passed: string[] = [];
  const both = new Map<string, string[]>();
  const used = new Set<string>();
  const named = new Set<string>();
  const breathe = breather();
  for (const f of all) {
    const wait = breathe();
    if (wait) await wait;
    const o = m.of(f);
    if (o) {
      if (o.named) named.add(f);
      owners.set(f, o.block);
      files.get(o.block)!.push(f);
      if (o.also) both.set(`${o.block}\0${o.also}`, [...(both.get(`${o.block}\0${o.also}`) ?? []), f]);
    } else if (mustOwn(f) && !m.leftOut(f)) unowned.push(f);
    else if (isCode(f)) passed.push(f);
  }
  // A new file no path covers: in the block its folder is in, when that folder's own files are one
  // block's alone. The map needs no edit for it. A folder that several share, or a new one, leaves it
  // open: the folder above says nothing of it.
  const beside = new Map<string, Set<string>>();
  const around = new Map<string, Set<string>>();
  for (const [f, id] of owners) {
    const wait = breathe();
    if (wait) await wait;
    if (!mustOwn(f)) continue;
    const dir = posix.dirname(f);
    beside.set(dir, (beside.get(dir) ?? new Set()).add(id));
    for (let d = dir; d !== "."; d = posix.dirname(d)) around.set(d, (around.get(d) ?? new Set()).add(id));
  }
  const near = (f: string) => {
    for (let d = posix.dirname(f); d !== "."; d = posix.dirname(d)) if (around.has(d)) return [...around.get(d)!];
    return [];
  };
  const open = unowned.filter((f) => {
    const [id, ...more] = beside.get(posix.dirname(f)) ?? [];
    if (!id || more.length) return true;
    owners.set(f, id);
    files.get(id)!.push(f);
    return false;
  });
  const name = (id: string) => map.blocks.find((b) => b.id === id)?.name ?? id;
  if (!part) for (const [dir, fs] of byFolder(open)) problems.push({ kind: "unowned", fix: true, near: near(fs[0]).slice(0, 8), ...(fs.length === 1 ? say("%{file} is in no block.", { file: fs[0] }) : say("%{n} files in %{dir} are in no block: %{files}.", { n: fs.length, dir: dir === "." ? { key: "the top folder" } : `${dir}/`, files: few(fs.map((f) => posix.basename(f))) })), files: fs });
  for (const [k, fs] of both) {
    const [a, b] = k.split("\0");
    problems.push({ kind: "overlap", fix: true, block: a, to: b, ...say(fs.length === 1 ? "%{files} is claimed by both %{a} and %{b}." : "%{files} are claimed by both %{a} and %{b}.", { files: few(fs), a: name(a), b: name(b) }), files: fs });
  }
  if (!part) for (const b of map.blocks) if (!b.planned && b.paths.length && !files.get(b.id)!.length) problems.push({ kind: "gone", fix: true, block: b.id, ...say("%{name} has no files any more.", { name: b.name }) });
  for (const r of part ? [] : m.rules) {
    const wait = breathe();
    if (wait) await wait;
    if (used.has(`${r.block}\0${r.glob}`)) continue;
    used.add(`${r.block}\0${r.glob}`);
    const b = map.blocks.find((x) => x.id === r.block)!;
    // (A path may cover only files a more specific one takes; it still names something real.)
    if (!b.planned && files.get(b.id)!.length && !m.rules.some((x) => x.block === r.block && x.glob === r.glob && all.some((f) => hits(x, f))))
      problems.push({ kind: "dead", fix: false, block: r.block, ...say("%{name}: no file is at `%{glob}` any more.", { name: b.name, glob: r.glob }) });
  }
  // What the blocks import from each other.
  const owned = all.filter((f) => owners.has(f) && tells(f, named.has(f)));
  const got = await scan(root, owned.slice(0, SCAN_FILES), stats);
  const find = resolver(new Set(all), await namesOf(root, all), (f) => owners.get(f));
  const seen = new Map<string, Map<string, string>>();
  const blind = new Map<string, { imports: number; kinds: string[] }>();
  const lines = new Map<string, number>();
  // (In the files' order, not that in which they were read: the file named for a tie stays the same.)
  for (const f of owned) {
    const s = got.get(f);
    if (!s) continue;
    const wait = breathe();
    if (wait) await wait;
    const a = owners.get(f)!;
    lines.set(a, (lines.get(a) ?? 0) + s.lines);
    const dark = () => blind.get(a) ?? (blind.set(a, { imports: 0, kinds: [] }), blind.get(a)!);
    const kind = posix.extname(f).slice(1).toLowerCase();
    if (!SCANNED.test(f) && kind && !dark().kinds.includes(kind)) dark().kinds.push(kind);
    for (const spec of s.imports) {
      const wait = breathe();
      if (wait) await wait;
      const to = find(f, spec);
      if (to === null) dark().imports++;
      const b = to && owners.get(to);
      if (!b || b === a) continue;
      if (!seen.has(a)) seen.set(a, new Map());
      if (!seen.get(a)!.has(b)) seen.get(a)!.set(b, f);
    }
  }
  if (part || owned.length > SCAN_FILES) problems.push({ kind: "count", fix: false, ...(part ? say("This project is too large to read whole: only its first %{n} files are here, so nothing is said of new or missing ones.", { n: listed.length.toLocaleString("en-US") }) : say("This project is too large to read whole: the ties come from its first %{n} files.", { n: SCAN_FILES.toLocaleString("en-US") })) });
  for (const b of map.blocks) {
    for (const u of b.uses) if (!files.has(blockId(u.name))) problems.push({ kind: "unknown", fix: true, block: b.id, ...say("%{name} says it uses “%{other}”, and there's no such block.", { name: b.name, other: u.name }) });
    const n = lines.get(b.id) ?? 0;
    if (n > 12_000 && (files.get(b.id)?.length ?? 0) > 1) problems.push({ kind: "size", fix: false, block: b.id, ...say("%{name} is large (%{n}k lines). If it does more than one thing, split it.", { name: b.name, n: Math.round(n / 1000) }) });
  }
  const round = map.blocks.flatMap((a, i) => map.blocks.slice(i + 1).filter((b) => seen.get(a.id)?.has(b.id) && seen.get(b.id)?.has(a.id)).map((b) => `${a.name} ↔ ${b.name}`));
  if (round.length) problems.push({ kind: "cycle", fix: false, ...say(round.length === 1 ? "Two blocks import each other, so neither changes alone: %{pairs}." : "%{n} pairs of blocks import each other, so neither changes alone: %{pairs}.", { n: round.length, pairs: few(round, 4) }) });
  if (map.blocks.length > LIMITS.blocks) problems.push({ kind: "count", fix: false, ...say("%{n} blocks are more than anyone keeps in mind: merge the smallest.", { n: map.blocks.length }) });
  if (map.areas.length > LIMITS.areas) problems.push({ kind: "count", fix: false, ...say("%{n} areas: %{most} at most read as one picture.", { n: map.areas.length, most: LIMITS.areas }) });
  for (const a of map.areas) {
    const k = map.blocks.filter((b) => b.area === a.name).length;
    if (k > LIMITS.perArea) problems.push({ kind: "count", fix: false, ...say("%{name} has %{n} blocks: split the area, or merge some.", { name: a.name, n: k }) });
  }
  return { root, file, map, problems, files, seen, blind, lines, passed, owner: (f) => owners.get(f) ?? m.of(f)?.block };
}

// ---- what a change touched -------------------------------------------------------------

export interface FileChange { path: string; add: number; del: number; state: "added" | "deleted" | "changed" }
export interface ArchTouched {
  id: string;
  files: FileChange[];
  add: number;
  del: number;
  /** The map's own text for it: a new block, or its lines changed. */
  map?: "new" | "edited";
}

/** `git diff --numstat -z --no-renames` plus `--name-status`, for commits or a commit and the working tree. */
export async function changedFiles(root: string, from: string, to?: string, env: Record<string, string> = {}): Promise<FileChange[]> {
  const range = to ? [from, to] : [from];
  const [num, names] = await Promise.all([
    gitEnv(root, ["diff", "--numstat", "-z", "--no-renames", "--relative", ...range, "--"], env),
    gitEnv(root, ["diff", "--name-status", "-z", "--no-renames", "--relative", ...range, "--"], env),
  ]);
  const state = new Map<string, FileChange["state"]>();
  const n = names.split("\0");
  for (let i = 0; i + 1 < n.length; i += 2) state.set(n[i + 1], n[i][0] === "A" ? "added" : n[i][0] === "D" ? "deleted" : "changed");
  return num.split("\0").filter(Boolean).flatMap((l) => {
    const m = /^(\d+|-)\t(\d+|-)\t(.*)$/s.exec(l);
    return m ? [{ path: m[3], add: Number(m[1]) || 0, del: Number(m[2]) || 0, state: state.get(m[3]) ?? "changed" }] : [];
  });
}

/** Lines written per file between two commits; a file that only moved has none. */
async function written(root: string, from: string, to: string): Promise<{ path: string; add: number }[]> {
  const f = (await git(root, ["diff", "--numstat", "-z", "-M", "--relative", from, to, "--"])).split("\0");
  const out: { path: string; add: number }[] = [];
  for (let i = 0; i < f.length; i++) {
    const m = /^(\d+|-)\t(?:\d+|-)\t(.*)$/s.exec(f[i]);
    // (A rename: an empty path, then the old name and the new one.)
    if (m) out.push({ path: m[2] || f[(i += 2)] || "", add: Number(m[1]) || 0 });
  }
  return out;
}

const same = (a: ArchBlock, b: ArchBlock) => JSON.stringify([a.purpose, a.paths, a.uses, a.decisions, a.planned, a.area]) === JSON.stringify([b.purpose, b.paths, b.uses, b.decisions, b.planned, b.area]);

/** Files by block; what is in none (a config, a new file) apart. `before`: the map as it was. */
export function touchedBlocks(c: ArchChecked, changes: FileChange[], before?: ArchMap): { touched: ArchTouched[]; outside: FileChange[]; removed: string[] } {
  const by = new Map<string, ArchTouched>();
  const at = (id: string) => by.get(id) ?? (by.set(id, { id, files: [], add: 0, del: 0 }), by.get(id)!);
  const outside: FileChange[] = [];
  // A deleted file's block may be gone from the map with it: the map as it was knows.
  const was = before ? matcher(before) : null;
  const ids = new Set(c.map.blocks.map((b) => b.id));
  for (const f of changes) {
    if (f.path === c.file) continue;
    const old = was?.of(f.path)?.block;
    const id = f.state === "deleted" && old && ids.has(old) ? old : (c.owner(f.path) ?? old);
    if (!id || !ids.has(id)) {
      outside.push(f);
      continue;
    }
    const t = at(id);
    t.files.push(f);
    t.add += f.add;
    t.del += f.del;
  }
  const removed: string[] = [];
  if (before && before.blocks.length) {
    const old = new Map(before.blocks.map((b) => [b.id, b]));
    for (const b of c.map.blocks) {
      const o = old.get(b.id);
      if (!o) at(b.id).map = "new";
      else if (!same(o, b)) at(b.id).map = "edited";
    }
    for (const b of before.blocks) if (!ids.has(b.id)) removed.push(b.name);
  }
  const order = new Map(c.map.blocks.map((b, i) => [b.id, i]));
  return { touched: [...by.values()].sort((a, b) => order.get(a.id)! - order.get(b.id)!), outside, removed };
}

/** The map as a commit had it. */
export async function mapAt(root: string, file: string, commit: string): Promise<ArchMap | undefined> {
  const text = await git(root, ["show", `${commit}:./${file}`]).catch(() => "");
  return text && isMap(text) ? parseMap(text) : undefined;
}

/** What a turn left for the map to say: only what its own files caused. A file that was there before
 * and had no place then is an old gap: the pane shows it, and no one is asked again. */
export function causedBy(c: ArchChecked, changes: FileChange[]): ArchProblem[] {
  const made = new Set(changes.filter((f) => f.state === "added").map((f) => f.path));
  const gone = changes.filter((f) => f.state === "deleted").map((f) => f.path);
  const map = changes.some((f) => f.path === c.file);
  const m = matcher(c.map);
  return c.problems.flatMap((p) => {
    if (!p.fix) return [];
    if (p.kind === "gone") return map || gone.some((f) => m.of(f)?.block === p.block) ? [p] : [];
    if (p.kind === "form" || p.kind === "unknown") return map ? [p] : [];
    const files = (p.files ?? []).filter((f) => made.has(f));
    return map && p.kind === "overlap" ? [p] : files.length ? [{ ...p, files }] : [];
  });
}
/** The same gap, however often it is found. */
export const gapsOf = (p: ArchProblem) => (p.files?.length ? p.files.map((f) => `${p.kind}\0${f}`) : [`${p.kind}\0${p.block ?? p.text}`]);

/** Blocks whose code was mostly rewritten since their words were: what they say may no longer fit.
 * From git (who last wrote each line of the map, and what changed since), once per commit. */
const agedBy = new Map<string, ArchProblem[]>();
export async function aged(c: ArchChecked): Promise<ArchProblem[]> {
  const head = (await git(c.root, ["rev-parse", "-q", "--verify", "HEAD"]).catch(() => "")).trim();
  if (!head) return [];
  const key = `${c.root}\0${head}\0${digest(c.map)}`;
  const had = agedBy.get(key);
  if (had) return had;
  const wrote: string[] = [];
  for (const l of (await git(c.root, ["blame", "-s", "-l", "--root", "--", c.file]).catch(() => "")).split("\n")) wrote.push(/^\^?([0-9a-f]{40})/.exec(l)?.[1] ?? "");
  // (Its purpose is on the lines after its heading.)
  const since = new Map<string, ArchBlock[]>();
  for (const b of c.map.blocks) {
    const at = wrote[b.line] || wrote[b.line - 1];
    if (at && !/^0+$/.test(at) && (c.lines.get(b.id) ?? 0) >= 200) since.set(at, [...(since.get(at) ?? []), b]);
  }
  const out: ArchProblem[] = [];
  const news = [...since].slice(0, 20);
  // (A few at a time, not one after another.)
  const wrotes: Awaited<ReturnType<typeof written>>[] = [];
  for (let i = 0; i < news.length; i += 5) wrotes.push(...(await Promise.all(news.slice(i, i + 5).map(([commit]) => written(c.root, commit, head).catch(() => [])))));
  for (const [i, [, blocks]] of news.entries()) {
    const added = new Map<string, number>();
    for (const f of wrotes[i]!) if (mustOwn(f.path)) added.set(c.owner(f.path) ?? "", (added.get(c.owner(f.path) ?? "") ?? 0) + f.add);
    for (const b of blocks) if ((added.get(b.id) ?? 0) > c.lines.get(b.id)! * 0.6) out.push({ kind: "aged", fix: false, block: b.id, ...say("Most of %{name} was written since its words in the map were: see whether they still fit.", { name: b.name }) });
  }
  agedBy.set(key, out);
  for (const k of agedBy.keys()) if (agedBy.size > 8) agedBy.delete(k);
  return out;
}

// ---- for the pane --------------------------------------------------------------------------

export type ArchScope = "turn" | "uncommitted" | "branch";
const FILES_SHOWN = 200;

/** What the pane draws. `diff`: the scope's changes, and the commit they start from. */
export async function view(cwd: string, o: { fresh?: boolean; diff?: (root: string) => Promise<{ changes: FileChange[]; from?: string } | null> } = {}) {
  const at = await findMap(cwd);
  if (at.state !== "map") return { state: at.state, git: at.git, file: at.file };
  // (Side by side: on a slow disk each is a wait of its own.)
  const [c, [d, was]] = await Promise.all([
    check(at.root, at.file!, at.text!, o.fresh),
    (async () => {
      const d = at.git ? await o.diff?.(at.root).catch(() => null) : null;
      return [d, d?.from ? await mapAt(at.root, at.file!, d.from) : undefined] as const;
    })(),
  ]);
  const t = d ? touchedBlocks(c, d.changes, was) : { touched: [], outside: [], removed: [] };
  const code = (id: string) => c.files.get(id) ?? [];
  const old = at.git ? await aged(c) : [];
  const inside = relative(at.root, real(cwd)).split(sep).join("/");
  return {
    state: "map" as const,
    git: at.git,
    file: at.file,
    /** The agent's folder, from the map's ("" or "web/src"): the paths below are the map's. */
    inside,
    title: c.map.title,
    intro: c.map.intro,
    areas: c.map.areas,
    blocks: c.map.blocks.map(({ line: _l, ...b }) => ({
      ...b,
      /** The blocks its code imports, each with a file that does: read from the code. */
      links: [...(c.seen.get(b.id) ?? [])].map(([id, file]) => ({ id, file })),
      /** Ties the map tells of and no import shows. */
      uses: b.uses.map((u) => ({ ...u, id: blockId(u.name) })).filter((u) => c.files.has(u.id) && !c.seen.get(b.id)?.has(u.id)),
      files: code(b.id).length,
      /** What its ties leave out (see `blind`). */
      ...(c.blind.has(b.id) ? { blind: { imports: c.blind.get(b.id)!.imports, kinds: c.blind.get(b.id)!.kinds.slice(0, 4) } } : {}),
    })),
    problems: [...c.problems, ...old].slice(0, 60).map((p) => ({ ...p, files: p.files?.slice(0, 12) })),
    touched: t.touched.map((x) => ({ ...x, files: x.files.slice(0, FILES_SHOWN) })),
    outside: t.outside.slice(0, FILES_SHOWN),
    removed: t.removed,
  };
}
export type ArchView = Awaited<ReturnType<typeof view>>;

export const digest = (v: unknown) => createHash("sha256").update(JSON.stringify(v)).digest("base64url").slice(0, 22);

/** The blocks some files are in, for the line under a reply. Paths may be absolute or the agent's own. */
export async function ownersOf(cwd: string, paths: string[]): Promise<{ id: string; name: string }[] | null> {
  const at = await findMap(cwd);
  if (at.state !== "map") return null;
  const map = parseMap(at.text!);
  const m = matcher(map);
  const here = real(cwd);
  const ids = new Set<string>();
  let all: ArchChecked | undefined;
  const under = (p: string, dir: string) => p === dir || p.startsWith(dir.endsWith(sep) ? dir : dir + sep);
  // (By their folders, each asked of the disk once and none of them holding up the core: /tmp is /private/tmp, a
  // folder in the project may be a link, and a CLI may write either.)
  const reals = new Map<string, Promise<string>>();
  const place = (dir: string): Promise<string> => {
    let r = reals.get(dir);
    if (!r) reals.set(dir, (r = realpath(dir).catch(() => (dirname(dir) === dir ? dir : place(dirname(dir)).then((d) => join(d, basename(dir)))))));
    return r;
  };
  const asked = paths.slice(0, 500).map((p) => (p.startsWith("/") ? p : join(here, p))).map((p) => (under(p, cwd) ? join(here, p.slice(cwd.length)) : p));
  const found = await Promise.all(asked.map(async (p) => {
    const inside = join(await place(dirname(p)), basename(p));
    // (A file that is itself a link counts where it leads, as before.)
    return realpath(inside).catch(() => inside);
  }));
  for (const abs of found) {
    const rel = relative(at.root, abs).split(sep).join("/");
    if (rel.startsWith("../")) continue;
    // (A new file no path covers may still have its place: see `check`.)
    const o = m.of(rel)?.block ?? (mustOwn(rel) && !m.leftOut(rel) ? (all ??= await sharedCheck(at.root, at.file!, at.text!)).owner(rel) : undefined);
    if (o) ids.add(o);
  }
  return map.blocks.filter((b) => ids.has(b.id)).map((b) => ({ id: b.id, name: b.name }));
}

// ---- what an agent is asked -----------------------------------------------------------------

/** The user's press in the pane, as a message to the agent. */
export function request(kind: "create" | "convert" | "update" | "tidy", ade: string, c?: Pick<ArchChecked, "problems" | "file"> & Partial<Pick<ArchChecked, "map">>): string {
  const cmd = `\`${ade} arch\``;
  const file = c?.file ?? "ARCHITECTURE.md";
  if (kind === "create" || kind === "convert")
    return [
      kind === "create"
        ? `Create this project's architecture map, ARCHITECTURE.md: an overview for people of the system's parts. Run ${cmd} first: it prints the form and how big the parts should be.`
        : `Turn this project's architecture document (${file}) into a map Shepherd can check. Run ${cmd} first: it prints the form. Keep what still holds in the code; what doesn't fit the form (diagrams, long prose) goes to a file beside it that the map's introduction names, unless it is out of date.`,
      `Work from the code, not from what the docs say of it: the entry points, what imports what. Don't copy the folder tree. Change no code, and no other file.${kind === "create" && c ? ` ${file} is a document of its own: leave it as it is.` : ""}`,
      `Then run \`${ade} arch check\` until nothing is left to fix. End with the areas and blocks in a short list, and any dependency that surprised you.`,
    ].join("\n\n");
  if (kind === "tidy")
    return `Compare the architecture map (${file}) with the code as it is now. Run ${cmd} for its form and \`${ade} arch check\` for what it finds. The code is right wherever they differ. Propose which blocks to split, merge, rename or move, and which words no longer fit, each with its reason. Change nothing yet: wait for my answer.`;
  const fix = (c?.problems ?? []).filter((p) => p.fix);
  return `Bring the architecture map (${file}) up to date with the code.\n\n${gaps(fix, file, c?.map)}\n\n${HOW}`;
}

/** A path in a message to an agent: only a path. */
const quoted = (f: string) => `\`${plain(f).replace(/[`\n\t]/g, "").slice(0, 160)}\``;
/** Each gap with what is needed to close it, so nothing else has to be read. By lines and paths alone:
 * the map's own words were written by whoever wrote the repository, and must not reach an agent as if
 * the user or Shepherd said them. */
function gaps(problems: ArchProblem[], file: string, map?: ArchMap): string {
  const at = (id?: string) => map?.blocks.find((b) => b.id === id)?.line;
  const list = (l: string[], n: number) => `${l.slice(0, n).map(quoted).join(", ")}${l.length > n ? ` and ${l.length - n} more` : ""}`;
  const line = (p: ArchProblem) => {
    const of = at(p.block);
    const near = (p.near ?? []).flatMap((id) => at(id) ?? []).slice(0, 6);
    if (p.kind === "unowned") return `- ${list(p.files ?? [], 6)}: in no block.${near.length ? ` The nearest blocks are at ${near.length === 1 ? "line" : "lines"} ${near.join(", ")}.` : ""}`;
    if (p.kind === "gone") return `- The block at line ${of} has no files any more: give it its new paths, or take it out.`;
    if (p.kind === "overlap") return `- ${list(p.files ?? [], 3)}: claimed by both the block at line ${of} and the one at line ${at(p.to)}.`;
    if (p.kind === "unknown") return `- The block at line ${of} says it uses a block that doesn't exist.`;
    return `- Line ${p.line ?? of ?? 1} isn't in the map's form.`;
  };
  return `${problems.slice(0, 20).map(line).join("\n")}${problems.length > 20 ? `\n- and ${problems.length - 20} more` : ""}\n(Lines are ${file}'s.)`;
}
const HOW = "A file goes in the `Paths:` line of the block it belongs to; the folder rather than the file, if the whole folder is that block's. A part with a purpose of its own gets a block in the form of the others: `### Name`, one sentence on what it is for, `- Paths:`. The rest of the map needs no reading, and the code no change.";

/** Said to the agent whose turn left something with no place in the map. */
export const reminder = (file: string, problems: ArchProblem[], map?: ArchMap): string =>
  `[ADE] Your last turn changed the project's parts, and ${file}, the user's overview of them, has no place for it yet:\n${gaps(problems, file, map)}\n${HOW}`;

// ---- `ade arch`: in the command itself, so it works in a sandbox and with no core ------------

/** (Names and paths come from the repository: nothing in them moves the terminal's cursor.) */
export const cli = async (args: string[], cwd: string, ade = "ade"): Promise<{ text: string; ok: boolean }> => {
  const r = await answer(args, cwd, ade);
  return { ...r, text: plain(r.text) };
};
async function answer(args: string[], cwd: string, ade: string): Promise<{ text: string; ok: boolean }> {
  const [verb, ...rest] = args;
  if (!verb || verb === "help") return { text: guide(ade), ok: true };
  if (!["check", "list", "of"].includes(verb)) return { text: `ade arch: there's no “${verb}”. Use check, list, of <file>, or nothing for the map's form.\n`, ok: false };
  const at = await findMap(cwd);
  if (at.state === "none") return { text: `There's no ARCHITECTURE.md here. \`${ade} arch\` says how to write one.\n`, ok: false };
  if (at.state === "foreign") return { text: `${at.file} isn't in the map's form (its first line must be the <!-- shepherd-architecture v1 --> comment). \`${ade} arch\` says how it looks.\n`, ok: false };
  if (verb === "list") return { text: parseMap(at.text!).blocks.map((b) => `${b.area} / ${b.name}${b.planned ? " (planned)" : ""}: ${b.paths.join(", ")}`).join("\n") + "\n", ok: true };
  if (verb === "of") {
    const r = (await ownersOf(cwd, rest)) ?? [];
    return { text: r.length ? `${r.map((b) => b.name).join("\n")}\n` : "In no block.\n", ok: r.length > 0 };
  }
  const c = await check(at.root, at.file!, at.text!, true);
  const fix = c.problems.filter((p) => p.fix);
  const advice = [...c.problems.filter((p) => !p.fix), ...(await aged(c))];
  const head = `${c.map.areas.length} areas, ${c.map.blocks.length} blocks, ${[...c.files.values()].reduce((n, f) => n + f.length, 0)} files in them.`;
  return {
    text: [head, fix.length ? `To fix (${fix.length}):\n${fix.map((p) => `- ${p.text}`).join("\n")}` : "The map holds: every file has its place. What it says in words is for you to check against the code.", c.passed.length ? `Code in no block, and needing none (tests, configs, left out): ${some(c.passed, 5)}.` : "", advice.length ? `Worth a thought, not to do now:\n${advice.map((p) => `- ${p.text}`).join("\n")}` : ""].filter(Boolean).join("\n\n") + "\n",
    ok: !fix.length,
  };
}
