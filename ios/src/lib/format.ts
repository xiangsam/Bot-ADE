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
  // macOS's /tmp and per-user temporary folder are under /private.
  const tmp = path.match(/^(?:\/private)?\/var\/folders\/[^/]+\/[^/]+\/T(\/.*)?$/);
  if (tmp) return "Temporary Items" + (tmp[1] ?? "");
  if (path.startsWith("/private/tmp")) path = path.slice("/private".length);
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

/** A token count the short way: 950, 19.7k, 258k, 1.2M. */
export function tokens(n: number): string {
  if (n < 1000) return String(Math.round(n));
  if (n < 100_000) return `${(n / 1000).toFixed(1).replace(/\.0$/, "")}k`;
  if (n < 1_000_000) return `${Math.round(n / 1000)}k`;
  return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
}

/** The context meter's text: "Context: 19.7k of 258k tokens (8%) · $0.0012 so far". */
export function usageText(u: { context: number; window?: number; cost?: number }): string {
  const ctx = u.window
    ? `Context: ${tokens(u.context)} of ${tokens(u.window)} tokens (${Math.round((u.context / u.window) * 100)}%)`
    : `Context: ${tokens(u.context)} tokens`;
  if (!u.cost) return ctx;
  return `${ctx} · $${u.cost < 0.01 ? u.cost.toFixed(4) : u.cost.toFixed(2)} so far`;
}

/** A sidebar row's time, as Mail lists them: the time today, "Yesterday", the weekday this week,
 * then the date. */
export function listTime(ms: number, now = Date.now()): string {
  const d = new Date(ms);
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  const day = 86_400_000;
  if (ms >= today.getTime()) return d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  if (ms >= today.getTime() - day) return "Yesterday";
  if (ms >= today.getTime() - 6 * day) return d.toLocaleDateString(undefined, { weekday: "short" });
  return d.toLocaleDateString(undefined, { month: "numeric", day: "numeric" });
}

/** "3:07" or "12s" (and "1:02:05" past an hour): how long something has run. */
export function elapsed(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}:${String(s % 60).padStart(2, "0")}`;
  return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

/** A size as Finder shows it: "Zero KB", "840 KB", "12.4 MB" (decimal units). */
export function formatBytes(n: number): string {
  if (n <= 0) return "Zero KB";
  if (n < 1e6) return `${Math.max(1, Math.round(n / 1e3))} KB`;
  if (n < 1e9) return `${(n / 1e6).toFixed(1)} MB`;
  return `${(n / 1e9).toFixed(2)} GB`;
}

const dateOf = (ts: string | number | undefined) => {
  if (ts === undefined || ts === "") return undefined;
  const d = new Date(typeof ts === "string" && /^\d+$/.test(ts) ? Number(ts) : ts);
  return Number.isNaN(d.getTime()) ? undefined : d;
};
/** "10:32": a message's time under it. */
export function clockTime(ts: string | number | undefined): string | undefined {
  const d = dateOf(ts);
  return d && `${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`;
}
/** "Wednesday, December 9, 2026 at 10:32:01": a reply menu's heading and the time's tooltip. */
export function fullTime(ts: string | number | undefined): string | undefined {
  const d = dateOf(ts);
  return d && d.toLocaleString(undefined, { weekday: "long", year: "numeric", month: "long", day: "numeric", hour: "numeric", minute: "2-digit", second: "2-digit" });
}
/** "Worked 10m 33s": from the prompt to the reply's end; nothing under a second. */
export function workedFor(from: string | number | undefined, to: string | number | undefined): string | undefined {
  const a = dateOf(from), b = dateOf(to);
  if (!a || !b) return undefined;
  const s = Math.round((b.getTime() - a.getTime()) / 1000);
  if (!(s >= 1)) return undefined;
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  return `Worked ${h ? `${h}h ${m}m` : m ? `${m}m ${sec}s` : `${sec}s`}`;
}

/** The other threads' latest that the core puts before the user's message in Shepherd's Inbox
 * (context for the bot, not the user's words): left out wherever the chat shows the message. */
const FEED = /<shepherd-feed>[\s\S]*?<\/shepherd-feed>\s*/g;
/** The project's instructions after a worker's task (from a machine whose core leaves them in). */
const RULES = /\s*<project-instructions\b[^>]*>[\s\S]*?<\/project-instructions>/g;
export const hasFeed = (text: string) => text.includes("<shepherd-feed>") || text.includes("<project-instructions");
export const stripFeed = (text: string): string => (hasFeed(text) ? text.replace(RULES, "").replace(FEED, "").replace(/^\s+/, "") : text);

/** Shepherd's nightly dream: the message ADE sent its Inbox (the core marks it; a raw one still
 * starts with its block). Shown as a quiet note, never as the user's bubble. */
export const isDreamItem = (it: { kind: string; text?: string; dream?: string }): boolean =>
  it.kind === "user" && (!!it.dream || /^\s*<shepherd-dream\b/.test(it.text ?? ""));

/** How an agent stands on this phone: a coordinator whose swarm asks the user something needs them. */
export const standing = <S extends string>(a: { state: S; swarm?: { ask?: string } }): S | "blocked" => (a.swarm?.ask ? "blocked" : a.state);
/** What a swarm's board (or its coordinator) wrote into a member's chat: not the user's words. */
export const isBoardItem = (it: { kind: string; swarm?: { kind: string } }): boolean => it.kind === "user" && !!it.swarm && it.swarm.kind !== "start";
