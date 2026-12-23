// The files a message carries. The composer sends each attached file as its path on a line after
// the text (withAttachments: quoted when it has a space); the chat shows that line as file chips,
// as the composer did, not as a raw path. Only a last line made wholly of absolute paths (two
// segments at least, so "/compact" stays a command) counts.

const PATH = /^(?:"(\/[^"\n]+)"|(~?\/[^\s"]+))(?:\s+|$)/;

/** The text without its trailing line of attached paths, and those paths. */
export function splitAttached(text: string): { text: string; files: string[] } {
  const i = text.lastIndexOf("\n");
  let rest = text.slice(i + 1).trim();
  if (!rest) return { text, files: [] };
  const files: string[] = [];
  while (rest) {
    const m = PATH.exec(rest);
    if (!m) return { text, files: [] };
    const p = m[1] ?? m[2]!;
    if (!/^~?\/[^/]+\/./.test(p)) return { text, files: [] };
    files.push(p);
    rest = rest.slice(m[0].length);
  }
  return { text: i < 0 ? "" : text.slice(0, i).replace(/\s+$/, ""), files };
}

/** A path's last part: what its chip says. */
export const fileName = (p: string) => p.replace(/\/+$/, "").split("/").pop() || p;
