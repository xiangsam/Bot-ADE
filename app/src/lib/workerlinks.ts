// The workers a Shepherd reply names (by id, or the first 8 characters of it, as `ade` prints
// them) become chips: a token the reply's TextView shows as a chip with the worker's title (see
// WORKER_EXTENSION), which opens it. Code blocks and links stay as they are.

export const WORKER_LINK = "ade-agent:";
/** The token a worker becomes, and the TextView extension that makes it a custom node. */
export const workerToken = (id: string) => `⟦w:${encodeURIComponent(id)}⟧`;
export const WORKER_EXTENSION = { name: "worker", pattern: "⟦w:([^⟧\\s]+)⟧" };
/** The worker a custom node stands for. */
export const workerOfNode = (n: { name: string; attributes?: Record<string, string> }) => (n.name === "worker" && n.attributes?.["1"] ? decodeURIComponent(n.attributes["1"]) : undefined);

/** `markdown` with each known worker's id (bare, or in backticks) as a link to it. */
export function linkWorkers(markdown: string, workers: readonly { id: string; title: string }[]): string {
  if (!workers.length || !/[0-9a-f]{8}/i.test(markdown)) return markdown;
  const find = (hex: string, machine?: string) => {
    const h = hex.toLowerCase();
    const on = machine ? `${machine.toLowerCase()}:` : undefined;
    // An id on another machine is "<machine>:<id>": its own part is what the bot writes, with the
    // machine before it or not.
    return workers.find((w) => {
      const id = w.id.toLowerCase();
      if (on && !id.startsWith(on)) return false;
      const own = id.slice(id.lastIndexOf(":") + 1);
      return own === h || (h.length >= 8 && own.startsWith(h));
    });
  };
  const chip = (w: { id: string; title: string }) => workerToken(w.id);
  let fenced = false;
  return markdown
    .split("\n")
    .map((line) => {
      if (/^\s*(```|~~~)/.test(line)) {
        fenced = !fenced;
        return line;
      }
      if (fenced) return line;
      // Not inside a link's own text or target ([..](..)), which it already is.
      // A code span is a chip when it is a worker's id (and its machine), else left whole: a chip
      // can't show inside code.
      return line.replace(/(\[[^\]]*\]\([^)]*\))|`([^`\n]+)`|(?<![\w/:-])(?:([a-z0-9][a-z0-9-]{0,31}):)?([0-9a-f]{8}(?:-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})?)(?![\w-])/gi, (m, link, code, machine, bare) => {
        if (link) return link;
        if (code !== undefined) {
          const c = /^(?:([a-z0-9][a-z0-9-]{0,31}):)?([0-9a-f]{8}(?:-[0-9a-f-]{4,})?)$/i.exec(code.trim());
          const w = c ? find(c[2]!, c[1]) : undefined;
          return w ? chip(w) : m;
        }
        const w = find(bare, machine);
        if (w) return chip(w);
        // "Note:1a2b3c4d": not a machine; the id alone may still be a worker's.
        const own = machine ? find(bare) : undefined;
        return own ? `${machine}:${chip(own)}` : m;
      });
    })
    .join("\n");
}

/** The worker a link opens, or undefined for any other link. */
export const workerOfLink = (url: string) => (url.startsWith(WORKER_LINK) ? decodeURIComponent(url.slice(WORKER_LINK.length)) : undefined);
