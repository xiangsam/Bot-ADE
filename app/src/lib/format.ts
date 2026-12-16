export function relativeTime(ms: number, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 45) return "now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h`;
  const d = Math.round(h / 24);
  if (d < 7) return `${d}d`;
  const date = new Date(ms);
  return `${date.getMonth() + 1}/${date.getDate()}`;
}

export function shortPath(path: string, home?: string): string {
  if (home && path.startsWith(home)) return "~" + path.slice(home.length);
  const m = path.match(/^\/Users\/[^/]+(\/.*)?$/);
  if (m) return "~" + (m[1] ?? "");
  return path;
}

export function firstLine(s: string, max = 120): string {
  const t = s.trim().split("\n")[0] ?? "";
  return t.length > max ? t.slice(0, max - 1) + "…" : t;
}
