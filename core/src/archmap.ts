// The architecture map, as text: one Markdown file in the repo (ARCHITECTURE.md) that a person can
// read and git can merge, in a form a program can check. It holds only what the code can't say: what
// the parts are called and for, which files are whose, and why something is so. What the code does
// say (who imports whom, what changed) is worked out from it each time and never written down, so the
// map can't be behind in it, and no agent has to read or keep it to do its work. Reading it, matching files to its blocks,
// and the rules for whoever writes it. Nothing here touches git or the core (arch.ts does), so the
// `ade arch` command runs it by itself.

export const MARK = "<!-- shepherd-architecture v1 -->";
export const MAP_NAMES = ["ARCHITECTURE.md", "docs/ARCHITECTURE.md", "docs/architecture.md", "architecture.md"];

export interface ArchUse { name: string; why?: string }
export interface ArchBlock {
  /** Its name in lower case with dashes: what another version of the map calls the same block. */
  id: string;
  name: string;
  area: string;
  purpose: string;
  paths: string[];
  /** Only ties no import shows (a process, a protocol): the others are read from the code. */
  uses: ArchUse[];
  decisions: string[];
  /** Written before its code. */
  planned?: true;
  line: number;
}
export interface ArchMap {
  title: string;
  intro: string;
  areas: { name: string; text: string }[];
  blocks: ArchBlock[];
  /** Files left out on purpose. */
  leftOut: string[];
  /** What can't be read as a map, by line. */
  errors: { line: number; text: string; say: Say; block?: string }[];
}

/** A map is written by whoever wrote the repository, so reading one is bounded: its size (a larger
 * file isn't read at all), a line's length, and how many paths it may name. */
export const MAP_MAX = 256 * 1024;
const LINE_MAX = 4_000;
const NAME_MAX = 60;
const PATHS_MAX = 600;
const AREAS_MAX = 100;
const BLOCKS_MAX = 300;
const PATH_MAX = 300;
/** Characters that draw nothing or reorder what does: a terminal and a pane both leave them out. */
export const plain = (s: string) => s.replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, "");

/** A sentence with its values apart, so the app can say it in the user's language: the English is
 * the key (app/src/lib/i18n.ts has the others). */
export interface Say { key: string; vars?: Record<string, string | number | Say> }
export const said = (s: Say): string => s.key.replace(/%\{(\w+)\}/g, (m, k: string) => { const v = s.vars?.[k]; return v === undefined ? m : typeof v === "object" ? said(v) : String(v); });
export const say = (key: string, vars?: Say["vars"]): { text: string; say: Say } => { const s = vars ? { key, vars } : { key }; return { text: said(s), say: s }; };

export const isMap = (text: string) => text.slice(0, 2_000).includes("<!-- shepherd-architecture");
export const blockId = (name: string) => name.trim().toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "");

const ticks = (s: string) => [...s.matchAll(/`([^`]+)`/g)].map((m) => m[1].trim()).filter(Boolean);
/** "A (why, and why), B" → its parts: a comma inside brackets separates nothing. */
function parts(s: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = "";
  for (const c of s) {
    if (c === "(") depth++;
    else if (c === ")") depth = Math.max(0, depth - 1);
    if (c === "," && !depth) (out.push(cur), (cur = ""));
    else cur += c;
  }
  return [...out, cur].map((x) => x.trim()).filter(Boolean);
}
const readUse = (s: string): ArchUse | null => {
  const m = /^\[?([^(\]]+?)\]?(?:\([^)]*\))?\s*(?:\((.*)\)|(?:—|–|:| - )\s*(.*))?\.?$/s.exec(s.replace(/[*`]/g, "").trim());
  return m && !/^(none|nothing|-)$/i.test(m[1]) ? { name: m[1].trim(), ...(m[2] ?? m[3] ? { why: (m[2] ?? m[3]).trim() } : {}) } : null;
};

export function parseMap(text: string): ArchMap {
  const map: ArchMap = { title: "", intro: "", areas: [], blocks: [], leftOut: [], errors: [] };
  let area: { name: string; text: string } | null = null;
  let block: ArchBlock | null = null;
  let field = "";
  /** How far in the field's own bullet stands (-1: it isn't one): its items stand further in. */
  let inset = -1;
  let fence = false;
  /** Under a block that can't be one: its lines are nobody's. */
  let skip = false;
  const seen = new Map<string, string>();
  const add = (a: string, b: string) => (a ? `${a} ${b}` : b);
  text.split(/\r?\n/).forEach((raw, i) => {
    // (Read on as if whole, its files would be said to have no place.)
    if (raw.length > LINE_MAX) map.errors.push({ line: i + 1, ...say("The line is longer than %{n} characters, and its end isn't read. Put its items on lines of their own.", { n: LINE_MAX }) });
    const cut = plain(raw.slice(0, LINE_MAX)).trimEnd();
    const lead = /^[ \t]*/.exec(cut)![0];
    const line = lead + cut.slice(lead.length).replace(/[ \t]+/g, " ");
    if (/^\s*(```|~~~)/.test(line)) return void (fence = !fence);
    if (fence || /^\s*<!--.*-->\s*$/.test(line)) return;
    const h = /^(#{1,6})\s+(.+)$/.exec(line);
    if (h) {
      field = "";
      let end = h[2].length;
      while (end > 1 && h[2][end - 1] === "#") end--;
      const name = h[2].slice(0, end).replace(/[*`]/g, "").trim();
      if (h[1].length === 1) return void (map.title ||= name.replace(/^architecture\s*[:—–-]?\s*/i, "") || name);
      if (h[1].length === 2) {
        block = null;
        skip = map.areas.length >= AREAS_MAX;
        if (skip) return void (map.errors.at(-1)?.text.startsWith("Too many") || map.errors.push({ line: i + 1, ...say("Too many areas: what comes after %{n} isn't read.", { n: AREAS_MAX }) }));
        map.areas.push((area = { name, text: "" }));
        return;
      }
      if (h[1].length > 3) return void map.errors.push({ line: i + 1, ...say("“%{name}” is a level below a block. The map stops at blocks.", { name }), block: block?.id });
      if (!area) return void map.errors.push({ line: i + 1, ...say("Block “%{name}” is under no area (## heading).", { name }) });
      if (name.length > NAME_MAX) return void ((block = null), (skip = true), map.errors.push({ line: i + 1, ...say("A block's name is a few words, not a sentence.") }));
      if (map.blocks.length >= BLOCKS_MAX) return void ((block = null), (skip = true), map.errors.at(-1)?.text.startsWith("Too many") || map.errors.push({ line: i + 1, ...say("Too many blocks: what comes after %{n} isn't read.", { n: BLOCKS_MAX }) }));
      skip = false;
      const id = blockId(name);
      if (seen.has(id)) map.errors.push({ line: i + 1, ...say("There are two blocks named “%{name}”.", { name }), block: id });
      seen.set(id, name);
      map.blocks.push((block = { id, name, area: area.name, purpose: "", paths: [], uses: [], decisions: [], line: i + 1 }));
      return;
    }
    const s = line.trim();
    // (The note that the code is what counts.)
    if (s.startsWith(">")) return;
    if (!s) return void (field === "text" && (field = ""));
    const item = /^(\s*)[-*+]\s+(.*)$/.exec(line);
    const named = /^\**\s*(paths?|files|uses|depends on|decisions?|status|not mapped|left out)\s*:?\**\s*:?\s*(.*)$/i.exec(item ? item[2] : s);
    const key = named && /:/.test((item ? item[2] : s).slice(0, named[0].length - named[2].length)) ? named[1].toLowerCase() : "";
    if (skip) return;
    if (!block) {
      if (key === "not mapped" || key === "left out") return void map.leftOut.push(...ticks(named![2]));
      if (area) area.text = add(area.text, s.replace(/^[-*+]\s+/, ""));
      else map.intro = add(map.intro, s.replace(/^[-*+]\s+/, ""));
      return;
    }
    // A bullet beside the field's is a field of the author's own, as is what is under it: not the map's.
    if (!key && item && field && item[1].length <= inset) field = "own";
    if (key) {
      inset = item ? item[1].length : -1;
      const rest = named![2].trim();
      field = /^(path|file)/.test(key) ? "paths" : /^(uses|depends)/.test(key) ? "uses" : /^decision/.test(key) ? "decisions" : key;
      if (field === "status") {
        if (/planned/i.test(rest)) block.planned = true;
      } else if (rest) take(block, field, rest, true);
      return;
    }
    if (field === "own") return;
    if (item && field && field !== "status") return take(block, field, item[2], false);
    // A line that goes on from the one above.
    if (!item && field === "decisions" && block.decisions.length) return void (block.decisions[block.decisions.length - 1] += ` ${s}`);
    if (!item && field) return take(block, field, s, true);
    if (!item) block.purpose = add(block.purpose, s);
  });
  function take(b: ArchBlock, f: string, s: string, many: boolean) {
    if (f === "paths") b.paths.push(...(ticks(s).length ? ticks(s) : parts(s)));
    else if (f === "uses") for (const x of many ? parts(s) : [s]) {
      const u = readUse(x);
      if (u) b.uses.push(u);
    }
    else if (f === "decisions") b.decisions.push(s);
  }
  let named = 0;
  for (const b of map.blocks) {
    const long = b.paths.length;
    b.paths = b.paths.filter((x) => x.length <= PATH_MAX && (named += braces(x).length) <= PATHS_MAX);
    if (b.paths.length < long) map.errors.push({ line: b.line, ...say("“%{name}” has paths that aren't read: %{n} in a map at most, each up to %{long} characters.", { name: b.name, n: PATHS_MAX, long: PATH_MAX }), block: b.id });
    if (!b.purpose) map.errors.push({ line: b.line, ...say("“%{name}” doesn't say what it is for.", { name: b.name }), block: b.id });
    if (!b.paths.length && !b.planned) map.errors.push({ line: b.line, ...say("“%{name}” has no Paths, and isn't marked “Status: planned”.", { name: b.name }), block: b.id });
  }
  map.leftOut = map.leftOut.filter((x) => x.length <= PATH_MAX).slice(0, 100);
  return map;
}

// ---- which block a file is in -----------------------------------------------------------

/** `glob`: as the map has it. `head`: its fixed start; `segs`: the pattern by folder, null when it is
 * all fixed. */
export interface Rule { block: string; glob: string; head: string; segs: string[] | null; weight: number }
const clean = (g: string) => g.trim().replace(/^\.?\//, "").replace(/\/+$/, "");
/** `a/{b,c}/d` → a/b/d, a/c/d: each is as specific as it reads. (Past 64, the braces are only text.) */
export function braces(glob: string): string[] {
  let out = [glob];
  for (;;) {
    const next = out.flatMap((g) => {
      const m = /\{([^{}]*)\}/.exec(g);
      return m && m[1].includes(",") ? m[1].split(",").map((x) => g.slice(0, m.index) + x.trim() + g.slice(m.index + m[0].length)) : [g];
    });
    if (next.length > 64) return [glob];
    if (next.length === out.length) return next;
    out = next;
  }
}
/** Two pointers and the last star to go back to: never slower than pattern × text, whatever is in it. */
function wild<T>(pat: readonly T[] | string, text: readonly T[] | string, star: (p: any) => boolean, eq: (p: any, t: any) => boolean): boolean {
  let p = 0, t = 0, back = -1, from = 0;
  while (t < text.length) {
    if (p < pat.length && star(pat[p])) (back = p++), (from = t);
    else if (p < pat.length && eq(pat[p], text[t])) p++, t++;
    else if (back >= 0) (p = back + 1), (t = ++from);
    else return false;
  }
  while (p < pat.length && star(pat[p])) p++;
  return p === pat.length;
}
const segment = (p: string, t: string) => p === t || (/[*?]/.test(p) && wild(p, t, (c) => c === "*", (a, b) => a === "?" || a === b));
function rule(block: string, glob: string, one: string): Rule {
  const g = clean(one);
  const at = g.search(/[*?]/);
  // `**` stands for folders when it is alone between slashes; beside a name it is `*` at any depth.
  // What a pattern names is taken with everything in it.
  const segs = at < 0 ? null : [...g.split("/").flatMap((x) => (x === "**" || !x.includes("**") ? [x] : x.startsWith("**") ? ["**", x.replace(/\*+/g, "*")] : [x.replace(/\*+/g, "*")])), "**"];
  // The longest fixed start wins, then the longest pattern: `src/remote/hub.ts` over `src/remote/**`.
  return { block, glob, head: at < 0 ? g : g.slice(0, at), segs, weight: (at < 0 ? g.length + 0.5 : at) * 1_000 + g.length };
}
export const hits = (r: Rule, f: string) => f.startsWith(r.head) && (r.segs ? wild(r.segs, f.split("/"), (p) => p === "**", segment) : r.head === "" || f.length === r.head.length || f[r.head.length] === "/");

/** The block each file is in: the most specific path decides. */
export function matcher(map: ArchMap) {
  const rules = map.blocks.flatMap((b) => b.paths.flatMap((p) => braces(p).map((x) => rule(b.id, p, x)))).sort((a, b) => b.weight - a.weight);
  const out = map.leftOut.flatMap((p) => braces(p).map((x) => rule("", p, x)));
  /** `named`: the path itself says a folder that is usually nobody's source (build/, dist/). */
  const of = (f: string): { block: string; also?: string; named?: true } | null => {
    const first = rules.find((r) => hits(r, f));
    if (!first) return null;
    const tie = rules.find((r) => r.weight === first.weight && r.block !== first.block && hits(r, f));
    return { block: first.block, ...(tie ? { also: tie.block } : {}), ...(BUILT.test(first.segs ? first.head : `${first.head}/`) ? { named: true as const } : {}) };
  };
  return { of, leftOut: (f: string) => out.some((r) => hits(r, f)), rules };
}

const CODE = /\.(tsx?|jsx?|[mc][jt]s|py|go|rs|java|kts?|swift|[ch]|cc|cpp|hpp|mm?|cs|rb|php|exs?|scala|dart|lua|sh|sql|vue|svelte|proto|zig)$/i;
const BUILT = /(^|\/)(vendor|third_party|dist|build|out|target)\//i;
const NOT = /(^|\/)(node_modules|vendor|third_party|dist|build|out|target|generated|__generated__|\.[^/]+)\/|\.d\.ts$|\.min\.js$|\.(pb|generated|gen)\.\w+$|_pb2\.py$/i;
const TEST = /(^|\/)(tests?|__tests__|specs?|e2e|fixtures|examples?)\/|[._-](test|spec)\.\w+$|(^|\/)test_[^/]+\.py$|_test\.\w+$|(^|\/)[\w.-]+\.config\.\w+$/i;
/** A file the map must account for. (Tests go with a block when its paths take them in; one left
 * over is no gap in the architecture.) */
export const mustOwn = (f: string) => isCode(f) && !NOT.test(f) && !TEST.test(f);
/** Generated, whatever folder it is in. */
const MADE = /(^|\/)(node_modules|generated|__generated__)\/|\.d\.ts$|\.min\.js$|\.(pb|generated|gen)\.\w+$|_pb2\.py$/i;
/** Code whose imports say what its block uses. */
export const tells = (f: string, named?: boolean) => mustOwn(f) || (!!named && isCode(f) && !MADE.test(f) && !TEST.test(f));
/** (A command in bin/ has no ending.) */
export const isCode = (f: string) => CODE.test(f) || /(^|\/)s?bin\/[^/.]+$/.test(f);

// ---- the rules, for whoever writes the map -------------------------------------------------

export const LIMITS = { areas: 9, perArea: 9, blocks: 60 };

/** Said in the map itself, to whoever opens it. */
export const NOTE = "> An overview for people. The code is the source of truth: where the two differ, the code is right. Work on the code needs no reading or editing of this file: new files find their place by their folder, and Shepherd says when something has none.";

/** `ade arch`: the form of the map. For whoever writes one; ordinary work needs none of it. */
export const guide = (ade = "ade") => `The architecture map of a project: ARCHITECTURE.md at the root of the repository.
It is an overview for people: what the parts of the system are and which files are whose. The code is
the source of truth. Shepherd reads who uses whom and what changed from the code itself, so the map
never says it, and nobody needs to read the map to work on the code. Its form:

${MARK}
# Architecture: <project>
${NOTE}

<One to three sentences: what the system does and how its areas fit together.>

Not mapped: \`<glob>\`, \`<glob>\`          (optional: source files left out on purpose)

## <Area>
<One sentence.>

### <Block>
<One or two sentences: what it is for, in words a newcomer understands.>
- Paths: \`<glob>\`, \`<glob>\`
- Uses: <Block> (<how>)                   (optional: only a tie no import shows: a process it
                                           starts, a protocol, a service it calls)
- Decisions:                              (optional)
  - <a choice that looks odd without its reason, and the reason>
- Status: planned                         (only for a block whose code isn't written yet)

How big things are
- Two levels, always: areas, and the blocks in them. A block is a part you could hand to one person:
  it has one purpose, others use it through a small surface, and you would name it when explaining the
  system. A file or a folder is not a block just for being one.
- 2 to ${LIMITS.areas} areas, up to ${LIMITS.perArea} blocks in each, about 40 blocks in all (${LIMITS.blocks} at most). A small project has 5 to 12.
- Areas go from what the user touches down to what everything rests on.

What to write
- Only what will still be true after months of ordinary work: what a part is for, not how it works or
  what it does step by step. No classes, functions, counts, versions, dates, to-dos or behaviour. That
  is in the code, and here it would mislead whoever trusts it.
- Every source file is in one block. The most specific path wins, so a block may take \`src/net/**\`
  and another \`src/net/cache.ts\`. Prefer folders to lists of files: new files then need no edit.
  Tests, configs, data and generated files may be left out; the check says what it passed over.
- A dependency that shouldn't be there is worth telling the user about.

When to edit it
- When a part appears, goes, moves, or becomes something else. Most work changes none of that: leave
  the map alone, and never log changes in it. Shepherd says when a new file has no place in it.
- Don't split or merge blocks as a side effect of other work. Say it would help, and let the user ask.

\`${ade} arch check\` (run in the repository) lists what doesn't hold, \`${ade} arch list\` the blocks with
their paths, and \`${ade} arch of <file>\` the block a file is in.
`;
