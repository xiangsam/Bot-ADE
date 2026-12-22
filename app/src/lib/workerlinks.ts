// The workers a Shepherd reply names (by id, or the first 8 characters of it, as `ade` prints
// them) become chips: a link with the worker's title, which opens it. Code blocks stay as they are.

export const WORKER_LINK = "ade-agent:";

/** `markdown` with each known worker's id (bare, or in backticks) as a link to it. */
export function linkWorkers(markdown: string, workers: readonly { id: string; title: string }[]): string {
  if (!workers.length || !/[0-9a-f]{8}/i.test(markdown)) return markdown;
  const find = (hex: string) => {
    const h = hex.toLowerCase();
    // An id on another machine is "<machine>:<id>": its own part is what the bot writes.
    return workers.find((w) => {
      const own = w.id.slice(w.id.lastIndexOf(":") + 1).toLowerCase();
      return own === h || (h.length >= 8 && own.startsWith(h));
    });
  };
  const chip = (w: { id: string; title: string }) => `[\`${(w.title || "Worker").replace(/[`\[\]]/g, "").slice(0, 40)}\`](${WORKER_LINK}${encodeURIComponent(w.id)})`;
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
      return line.replace(/(\[[^\]]*\]\([^)]*\))|`([0-9a-f]{8}(?:-[0-9a-f-]{4,})?)`|(?<![\w/-])([0-9a-f]{8}(?:-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})?)(?![\w-])/gi, (m, link, tick, bare) => {
        if (link) return link;
        const w = find(tick ?? bare);
        return w ? chip(w) : m;
      });
    })
    .join("\n");
}

/** The worker a link opens, or undefined for any other link. */
export const workerOfLink = (url: string) => (url.startsWith(WORKER_LINK) ? decodeURIComponent(url.slice(WORKER_LINK.length)) : undefined);
