// The files a reply's steps edited, for the line under it: each file once, with its lines added and
// removed and the edits themselves. From the CLI's own edit steps, so it holds for every reply in
// the chat; what a shell command or a sub-agent changed isn't here (Changes has the whole turn).
import type { ChatItem } from "./core";

export interface FileEdit {
  path: string;
  added: number;
  removed: number;
  diff: string;
  /** The step kept only the start of a long diff: the counts are at least these. */
  cut?: true;
}

const base = (p: string) => p.slice(p.lastIndexOf("/") + 1);

/** One edit step's diff, by file. A Codex patch holds several, each under an "@@ path" line; "@@ " is
 * also a hunk's own line there, so only the names the step's title lists count as files. */
function parts(it: Extract<ChatItem, { kind: "tool" }>): { path: string; lines: string[]; name?: true }[] {
  const lines = (it.diff ?? "").split("\n");
  if (it.name !== "apply_patch") return it.detail && !it.detail.includes("\n") ? [{ path: it.detail, lines }] : [];
  const title = `, ${it.title.replace(/^Edit /, "")}, `;
  const out: { path: string; lines: string[]; name?: true }[] = [];
  for (const l of lines) {
    const p = /^@@ (?:Add |Delete )?(\S.*)$/.exec(l)?.[1];
    if (p && title.includes(`, ${base(p)}, `)) out.push({ path: p, lines: [] });
    else out.at(-1)?.lines.push(l);
  }
  // The patch was cut: the files its title names past there are said, their lines unknown.
  if (/^@@ \d+ more lines$/.test(lines.at(-1) ?? ""))
    for (const n of title.slice(2, -2).split(", ")) if (!out.some((f) => base(f.path) === n || base(f.path).split(", ").includes(n))) out.push({ path: n, lines: [lines.at(-1)!], name: true });
  return out;
}

/** Lines added and removed: an edit that repeats the lines around its change (old text, then new)
 * doesn't count those. */
function count(lines: readonly string[]): { added: number; removed: number } {
  let added = 0, removed = 0;
  for (let i = 0; i < lines.length; ) {
    const old: string[] = [], now: string[] = [];
    while (lines[i]?.startsWith("-")) old.push(lines[i++]!.slice(1));
    while (lines[i]?.startsWith("+")) now.push(lines[i++]!.slice(1));
    if (!old.length && !now.length) {
      i++;
      continue;
    }
    let a = 0, z = 0;
    while (a < old.length && a < now.length && old[a] === now[a]) a++;
    while (z < old.length - a && z < now.length - a && old.at(-1 - z) === now.at(-1 - z)) z++;
    removed += old.length - a - z;
    added += now.length - a - z;
  }
  return { added, removed };
}

/** `cwd`: the agent's folder, which a path that isn't whole starts from. */
export function fileEdits(items: readonly ChatItem[], cwd = ""): FileEdit[] {
  const by = new Map<string, FileEdit>();
  for (const it of items) {
    if (it.kind !== "tool" || !it.diff || it.status !== "done") continue;
    for (const p of parts(it)) {
      // Only its name is known (past where a patch was cut): the one edited file called that.
      const called = p.name ? [...by.keys()].filter((k) => base(k) === p.path) : [];
      const path = called.length === 1 ? called[0]! : p.name || !cwd || /^[/~]/.test(p.path) ? p.path : `${cwd}/${p.path.replace(/^\.\//, "")}`;
      const f = by.get(path) || { path, added: 0, removed: 0, diff: "" };
      const c = count(p.lines);
      f.added += c.added;
      f.removed += c.removed;
      if (p.lines.some((l) => /^@@ \d+ more lines$/.test(l))) f.cut = true;
      f.diff = f.diff ? `${f.diff}\n@@\n${p.lines.join("\n")}` : p.lines.join("\n");
      by.set(f.path, f);
    }
  }
  return [...by.values()];
}

/** "+12", or "+400…" when the step kept only the start of its diff. */
export const lineCount = (sign: "+" | "−", n: number, cut?: boolean) => `${sign}${n}${cut ? "…" : ""}`;

/** A file's folder as its row shows it: inside `cwd` from there, else the whole path. */
export function folderIn(path: string, cwd: string): string {
  const dir = path.slice(0, Math.max(0, path.lastIndexOf("/")));
  if (cwd && dir === cwd) return "";
  return cwd && dir.startsWith(`${cwd}/`) ? dir.slice(cwd.length + 1) : dir;
}
