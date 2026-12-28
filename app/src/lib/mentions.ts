// @-mentions of files: finding the "@query" being typed, ranking a project's files for it, and the
// text a completed mention becomes for each CLI.

/** The "@query" at the end of the draft (where typing happens), with where it starts. */
export function mentionAt(draft: string): { start: number; query: string } | null {
  const m = draft.match(/(^|\s)@([^\s@]*)$/);
  if (!m) return null;
  return { start: draft.length - m[2].length - 1, query: m[2] };
}

const base = (p: string) => p.slice(p.lastIndexOf("/") + 1);

/** Is every character of `q` in `s`, in order? */
function subsequence(q: string, s: string): boolean {
  let i = 0;
  for (const c of s) if (c === q[i] && ++i === q.length) return true;
  return q.length === 0;
}

/** Files for a query: names starting with it, then names holding it, then paths holding it, then
 * paths holding its letters in order; shorter paths first within each. At most `max`. */
export function matchFiles(query: string, files: readonly string[], max = 8): string[] {
  const q = query.toLowerCase();
  if (!q) return files.slice().sort((a, b) => a.split("/").length - b.split("/").length || a.length - b.length).slice(0, max);
  const tiers: string[][] = [[], [], [], []];
  for (const f of files) {
    const p = f.toLowerCase();
    const b = base(p);
    if (b.startsWith(q)) tiers[0].push(f);
    else if (b.includes(q)) tiers[1].push(f);
    else if (p.includes(q)) tiers[2].push(f);
    else if (q.length > 1 && subsequence(q, p)) tiers[3].push(f);
  }
  const out: string[] = [];
  for (const t of tiers) {
    t.sort((a, b) => a.length - b.length || a.localeCompare(b));
    for (const f of t) {
      out.push(f);
      if (out.length >= max) return out;
    }
  }
  return out;
}

/** What a chosen file becomes in the message: "@path" for Claude Code, Codex and Antigravity, which
 * read mentions; the plain path for Pi. A path with spaces is quoted. */
export function mentionText(provider: string, path: string): string {
  const p = /\s/.test(path) ? `"${path}"` : path;
  return provider === "pi" ? p : `@${p}`;
}

/** Pieces of a user message: "@path" mentions apart, to show in mono. */
export function mentionSpans(text: string): Array<{ text: string; mention: boolean }> {
  const out: Array<{ text: string; mention: boolean }> = [];
  const re = /(^|\s)(@"[^"\n]+"|@[\w.~/-]*[\w/])/g;
  let at = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const s = m.index + m[1].length;
    if (s > at) out.push({ text: text.slice(at, s), mention: false });
    out.push({ text: m[2], mention: true });
    at = s + m[2].length;
  }
  if (at < text.length) out.push({ text: text.slice(at), mention: false });
  return out;
}

/** The "#query" (or "@query") at the end of a message to Shepherd, which names one of its threads. */
export function threadQuery(draft: string): { start: number; query: string } | null {
  const m = draft.match(/(^|\s)[#@]([^\s#@]*)$/);
  return m ? { start: draft.length - m[2].length - 1, query: m[2] } : null;
}

/** Text cut where `query` matches it (the first place, any case), for bolding. A file name is matched
 * by the query's last part: "src/ap" bolds "ap" in "app.ts" (`byName`). */
export function matchParts(name: string, path: string, byName = true): { text: string; hit: boolean }[] {
  const query = byName ? path.slice(path.lastIndexOf("/") + 1) : path;
  const at = query ? name.toLowerCase().indexOf(query.toLowerCase()) : -1;
  if (at < 0) return [{ text: name, hit: false }];
  return [
    { text: name.slice(0, at), hit: false },
    { text: name.slice(at, at + query.length), hit: true },
    { text: name.slice(at + query.length), hit: false },
  ].filter((p) => p.text);
}
