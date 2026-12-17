// File paths in an agent's replies, as links: a path in `code` or in prose that is one of the
// project's files (relative to the agent's folder, or absolute inside it) becomes a link to
// "ade-file:<relative path>#L<line>", which the chat opens in the editor at that line.

export const FILE_SCHEME = "ade-file:";

/** A path as the project knows it (relative), or null when it isn't one of its files. */
function known(path: string, cwd: string, files: ReadonlySet<string>): string | null {
  let p = path.replace(/^\.\//, "");
  // The folder as written, and through macOS's /tmp → /private/tmp kind of link.
  const roots = [cwd, cwd.startsWith("/private/") ? cwd.slice(8) : `/private${cwd}`];
  const root = roots.find((r) => p.startsWith(`${r}/`));
  if (root) p = p.slice(root.length + 1);
  return files.has(p) ? p : null;
}

/** "src/a.ts:42:7" → its path and line. */
function split(token: string): { path: string; line?: number } {
  const m = token.match(/^(.*?)(?::(\d+))?(?::\d+)?$/);
  return m && m[2] ? { path: m[1], line: Number(m[2]) } : { path: token };
}

const href = (rel: string, line?: number) => `${FILE_SCHEME}${encodeURIComponent(rel)}${line ? `#L${line}` : ""}`;

/** The link's file and line. */
export function parseFileLink(url: string): { path: string; line?: number } | null {
  if (!url.startsWith(FILE_SCHEME)) return null;
  const [p, frag] = url.slice(FILE_SCHEME.length).split("#");
  const line = frag?.startsWith("L") ? Number(frag.slice(1)) : undefined;
  return { path: decodeURIComponent(p), line: line || undefined };
}

/** The markdown with known file paths made links; code blocks and existing links stay as they are. */
export function linkFiles(markdown: string, cwd: string, files: ReadonlySet<string>): string {
  if (!files.size) return markdown;
  const out: string[] = [];
  let fenced = false;
  let blank = true; // the line before was blank (or there was none)
  let indented = false; // ... or was itself an indented code line
  let inList = false;
  for (const line of markdown.split("\n")) {
    // An indented code block (4 spaces or a tab after a blank line, outside a list) stays as it is.
    const code: boolean = !fenced && /^( {4}|\t)/.test(line) && (blank || indented) && !inList;
    if (line.trim()) {
      if (/^\s*([-*+]|\d+[.)])\s/.test(line)) inList = true;
      else if (!/^\s/.test(line)) inList = false;
    }
    indented = code;
    blank = !line.trim();
    if (code) {
      out.push(line);
      continue;
    }
    if (/^\s*(```|~~~)/.test(line)) {
      fenced = !fenced;
      out.push(line);
      continue;
    }
    if (fenced) {
      out.push(line);
      continue;
    }
    // Split off code spans and links, which are handled (or kept) whole.
    const parts = line.split(/(`[^`\n]+`|\[[^\]\n]*\]\([^)\n]*\))/);
    out.push(
      parts
        .map((part, i) => {
          if (i % 2 === 1) {
            if (!part.startsWith("`")) return part;
            const { path, line: n } = split(part.slice(1, -1).trim());
            const rel = known(path, cwd, files);
            return rel ? `[${part}](${href(rel, n)})` : part;
          }
          // Prose: path-like words (with a "/" or a known extension), checked against the files.
          return part.replace(/(^|[\s(*])((?:\.?\/?[\w@.-]+\/)*[\w@.-]+\.[A-Za-z0-9]+(?::\d+){0,2})(?=$|[\s),.;:!?*])/g, (all, pre: string, token: string) => {
            const { path, line: n } = split(token);
            const rel = known(path, cwd, files);
            return rel ? `${pre}[${token}](${href(rel, n)})` : all;
          });
        })
        .join(""),
    );
  }
  return out.join("\n");
}
