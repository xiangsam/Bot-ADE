// The card on the lock screen and in the Dynamic Island: what each Mac says of its flock, put together for
// the one card. Plain functions; platform/notify.ts shows it.
export interface MacCard {
  /** When it was so (ms). */
  at: number;
  needs: number;
  working: number;
  /** The ones to name: who asks first, then who has worked the longest. `agent`: as this app knows it. */
  rows: CardRow[];
  /** With nobody at work or waiting: when the last one stopped. */
  ended?: number;
}
/** `ask`: it waits for the user, or `failed`; `since`: at work; `wait`: it replied, and this still runs. */
export interface CardRow { title: string; place?: string; ask?: string; failed?: true; since?: number; wait?: string; agent?: string }
/** What the extension draws (ext/flock/swift/FlockBridge.swift reads it). */
export interface CardState { at: number; needs: number; working: number; rows: (Omit<CardRow, "agent"> & { link?: string })[]; link?: string; ended?: number; /** For how many minutes it can be believed. */ fresh?: number }
export const CARD_ROWS = 3;

const LINK = "ade://open#";
/** The link that opens an agent's chat here, or home. */
export const openLink = (agent?: string) => LINK + (agent ? encodeURIComponent(agent) : "");
/** The agent such a link names ("" for home); undefined for another link. */
export function readOpenLink(url: string): string | undefined {
  if (!url.startsWith(LINK)) return undefined;
  try {
    return decodeURIComponent(url.slice(LINK.length));
  } catch {
    return "";
  }
}

/** A payload is untrusted: only what a card holds, of the right kinds and within bounds. */
export function readCard(x: unknown): MacCard | undefined {
  const o = x as Record<string, any> | null;
  const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
  const s = (v: unknown, max = 80) => (typeof v === "string" && v ? v.slice(0, max) : undefined);
  const at = n(o?.at);
  const needs = n(o?.needs);
  const working = n(o?.working);
  if (at === undefined || needs === undefined || working === undefined) return undefined;
  const row = (f: any, agent: unknown): CardRow[] => {
    const title = s(f?.title);
    return title ? [{ title, ...(s(f.place) ? { place: s(f.place) } : {}), ...(s(f.ask) ? { ask: s(f.ask) } : {}), ...(f.failed === true ? { failed: true as const } : {}), ...(n(f.since) ? { since: n(f.since) } : {}), ...(s(f.wait) ? { wait: s(f.wait) } : {}), ...(s(agent, 200) ? { agent: s(agent, 200) } : {}) }] : [];
  };
  // (A Mac from before `rows` names one.)
  const rows = Array.isArray(o!.rows) ? o!.rows.slice(0, CARD_ROWS).flatMap((r) => row(r, r?.agent)) : row(o!.front, o!.agent);
  return { at, needs: Math.max(0, Math.trunc(needs)), working: Math.max(0, Math.trunc(working)), rows, ...(n(o!.ended) ? { ended: n(o!.ended) } : {}) };
}

/** A Mac's card older than this says nothing about now: it doesn't hold the others' back. */
const OLD = 12 * 3_600_000;
/** And its work isn't said beside another Mac's fresh news once it is older than this: it was closed, or cut off. */
const WORK_OLD = 30 * 60_000;
/** Every Mac's card as one: the counts together, who asks first, then who has worked the longest. */
export function mergeCards(cards: readonly MacCard[], now: number): CardState | undefined {
  const kept = cards.filter((c) => now - c.at < OLD);
  const fresh = kept.some((c) => now - c.at < WORK_OLD);
  const live = kept.map((c) => (fresh && now - c.at >= WORK_OLD ? { ...c, working: 0, rows: c.rows.filter((r) => r.ask) } : c));
  if (!live.length) return undefined;
  const asks = [...live].sort((a, b) => b.at - a.at).flatMap((c) => c.rows.filter((r) => r.ask));
  const works = live.flatMap((c) => c.rows.filter((r) => !r.ask)).sort((a, b) => (a.since ?? now) - (b.since ?? now));
  // An agent on a machine two Macs reach is in both their cards: one row, counted once.
  const seen = new Set<string>();
  const twice: CardRow[] = [];
  const all = [...asks, ...works].filter((r) => {
    const own = r.agent?.includes(":") ? r.agent.slice(r.agent.lastIndexOf(":") + 1) : undefined;
    if (own && seen.has(own)) return twice.push(r), false;
    if (own) seen.add(own);
    return true;
  });
  const rows = all.slice(0, CARD_ROWS);
  const needs = live.reduce((n, x) => n + x.needs, 0) - twice.filter((r) => r.ask).length;
  const working = live.reduce((n, x) => n + x.working, 0) - twice.filter((r) => !r.ask).length;
  const ended = Math.max(0, ...live.map((x) => x.ended ?? 0));
  return { at: Math.max(...live.map((x) => x.at)), ...(!needs && !working && ended ? { ended } : {}), needs, working, rows: rows.map(({ agent, ...r }) => ({ ...r, ...(agent ? { link: openLink(agent) } : {}) })), link: openLink(needs + working === 1 || (needs === 1 && asks.length) ? rows[0]?.agent : undefined) };
}
