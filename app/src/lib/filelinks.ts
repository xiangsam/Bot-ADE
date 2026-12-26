// File paths in an agent's replies, as links: a path in `code` or in prose that is one of the
// project's files (relative to the agent's folder, or absolute inside it) becomes a link to
// "ade-file:<relative path>#L<line>", which the chat opens in the editor at that line. So does a file
// elsewhere on the disk, written in full or from "~".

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

/** "src/a.ts:42:7", "src/a.ts:42-50", "src/a.ts#L42-L50" → its path and (first) line. */
function split(token: string): { path: string; line?: number } {
  const m = token.match(/^(.+?)(?::(\d+)(?:[-–]\d+|:\d+)?|#L(\d+)(?:-L?\d+)?)$/);
  return m ? { path: m[1], line: Number(m[2] ?? m[3]) } : { path: token };
}

// (encodeURIComponent leaves parentheses, which would end the Markdown link early.)
const encode = (path: string) => encodeURIComponent(path).replace(/[()]/g, (c) => (c === "(" ? "%28" : "%29"));
const href = (rel: string, line?: number) => `${FILE_SCHEME}${encode(rel)}${line ? `#L${line}` : ""}`;

/** The file (and line) a link written in a reply names: "src/a.ts", "/w/a.ts:42", "a.ts#L42",
 * "file:///w/a.ts". Null for a web link, another scheme, or a "#heading". */
export function linkedFile(url: string): { path: string; line?: number } | null {
  let u = url.trim().replace(/^file:\/\/(localhost)?(?=\/)/i, "");
  // ("a.ts:42" isn't a scheme.)
  if (!u || u.startsWith("#") || /^[a-z][a-z0-9+.-]*:(?!\d)/i.test(u)) return null;
  try {
    u = decodeURIComponent(u);
  } catch {
    // A literal "%": as written.
  }
  return split(u);
}

/** Of `folders`, the one an absolute path is in (the deepest), and the path from there. */
export function folderOf(path: string, folders: readonly string[]): { folder: string; rel: string } | null {
  let best: { folder: string; rel: string } | null = null;
  for (const folder of folders) {
    if (best && folder.length <= best.folder.length) continue;
    for (const root of [folder, folder.startsWith("/private/") ? folder.slice(8) : `/private${folder}`])
      if (path.startsWith(`${root}/`)) best = { folder, rel: path.slice(root.length + 1) };
  }
  return best;
}

/** Shepherd's replies name its workers' files in full: an absolute path of a file in one of
 * `folders` (the agents'), or elsewhere on the disk, becomes a link, looked up when it is pressed. */
export function linkFolderFiles(markdown: string, folders: readonly string[]): string {
  if (!markdown.includes("/")) return markdown;
  return linkPaths(markdown, (path, line) => {
    // With an extension: a folder isn't opened.
    if (!onDisk(path) && !(path.startsWith("/") && /\.[A-Za-z0-9]+$/.test(path) && folderOf(path, folders))) return null;
    return `${path.startsWith("/") ? "file://" : ""}${path.split("/").map(encode).join("/")}${line ? `#L${line}` : ""}`;
  });
}

const DISK = /^(~|\/(Users|Volumes|private|tmp|var|etc|opt|usr|home|root|mnt|srv|data|Applications|Library))\//;
/** With an extension (not a version, "python3.11", nor an app, which is a folder), or a dotfile known to be a file (~/.zshrc, .env; ~/.config is a folder). */
const FILE_NAME = /(?:[^\s/]\.(?!(?:app|framework)$)\d*[A-Za-z][A-Za-z0-9]*|\/\.(?:env[\w.-]*|\w*rc|\w*profile|git(?:config|ignore|attributes)))$/;
/** A file outside the project, written in full or from "~": by where a disk's folders are ("/api/users.json"
 * is a web address's path). Not a pattern or a placeholder. */
function onDisk(path: string): boolean {
  if (!DISK.test(path) || !FILE_NAME.test(path) || /[*?<>{}$|"'\n]|\.\.\./.test(path)) return false;
  if (!/\s/.test(path)) return true;
  // With spaces (in a code span): a folder's name has them, or it is a command and what it is given.
  const first = path.split(/\s/, 1)[0]!;
  return !/\s[-/~&;]/.test(path) && !/\/s?bin\//.test(first) && !/\.\w+$/.test(first);
}

/** The link's file and line. */
export function parseFileLink(url: string): { path: string; line?: number } | null {
  if (!url.startsWith(FILE_SCHEME)) return null;
  const [p, frag] = url.slice(FILE_SCHEME.length).split("#");
  const line = frag?.startsWith("L") ? Number(frag.slice(1)) : undefined;
  return { path: decodeURIComponent(p), line: line || undefined };
}

/** A path in prose, after and before a space, punctuation or quotes, Chinese, Japanese and Korean
 * text (which has no spaces) included. */
const WIDE = "\\u2014\\u2018-\\u201D\\u2026\\u2E80-\\u9FFF\\uAC00-\\uD7AF\\uF900-\\uFAFF\\uFF00-\\uFFEF";
const PROSE_PATH = new RegExp(`(^|[\\s(*"'${WIDE}])((?:~\\/|\\.?\\/?)(?:[\\w@.-]+\\/)*[\\w@.-]*\\.[A-Za-z0-9]+(?::\\d+(?:[-–]\\d+|:\\d+)?|#L\\d+(?:-L?\\d+)?)?)(?=$|[\\s),.;:!?*"'${WIDE}])`, "g");

/** The markdown with known file paths made links; code blocks and existing links stay as they are. */
export function linkFiles(markdown: string, cwd: string, files: ReadonlySet<string>): string {
  if (!files.size && !markdown.includes("/")) return markdown;
  return linkPaths(markdown, (path, line) => {
    const rel = known(path, cwd, files);
    // (In the project but not on its list, as one git ignores: from its folder all the same.)
    return rel ? href(rel, line) : onDisk(path) ? href(folderOf(path, [cwd])?.rel ?? path, line) : null;
  });
}

/** Each path in prose or a code span that `target` gives a link for, as that link. */
function linkPaths(markdown: string, target: (path: string, line?: number) => string | null): string {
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
            const to = target(path, n);
            return to ? `[${part}](${to})` : part;
          }
          // Prose: path-like words (with a "/" or a known extension), checked against the files.
          return part.replace(PROSE_PATH, (all, pre: string, token: string) => {
            const { path, line: n } = split(token);
            const to = target(path, n);
            return to ? `${pre}[${token}](${to})` : all;
          });
        })
        .join(""),
    );
  }
  return out.join("\n");
}
