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

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** A message's time for its hover tooltip: "Today at 14:05", "Yesterday at 9:30", "Dec 3 at 14:05". */
export function messageTime(ts: string | number | undefined, now = new Date()): string | undefined {
  if (ts === undefined || ts === "") return undefined;
  const d = new Date(typeof ts === "string" && /^\d+$/.test(ts) ? Number(ts) : ts);
  if (Number.isNaN(d.getTime())) return undefined;
  const time = `${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`;
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((day(now) - day(d)) / 86_400_000);
  if (days === 0) return `Today at ${time}`;
  if (days === 1) return `Yesterday at ${time}`;
  const date = `${MONTHS[d.getMonth()]} ${d.getDate()}${d.getFullYear() === now.getFullYear() ? "" : `, ${d.getFullYear()}`}`;
  return `${date} at ${time}`;
}
