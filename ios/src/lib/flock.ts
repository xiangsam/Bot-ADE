// The card on the lock screen and in the Dynamic Island: what each Mac says of its flock, put together for
// the one card. Plain functions; platform/notify.ts shows it.
export interface MacCard {
  /** When it was so (ms). */
  at: number;
  needs: number;
  working: number;
  front?: { title: string; place?: string; ask?: string; since?: number };
  /** The agent to open, as this app knows it. */
  agent?: string;
}
/** What the extension draws (ext/flock/swift/FlockBridge.swift reads it). */
export interface CardState { at: number; needs: number; working: number; title?: string; place?: string; ask?: string; since?: number; link?: string }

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
  const f = o!.front;
  const title = s(f?.title);
  return { at, needs: Math.max(0, Math.trunc(needs)), working: Math.max(0, Math.trunc(working)), ...(title ? { front: { title, ...(s(f.place) ? { place: s(f.place) } : {}), ...(s(f.ask) ? { ask: s(f.ask) } : {}), ...(n(f.since) ? { since: n(f.since) } : {}) } } : {}), ...(s(o!.agent, 200) ? { agent: s(o!.agent, 200) } : {}) };
}

/** A Mac's card older than this says nothing about now: it doesn't hold the others' back. */
const OLD = 12 * 3_600_000;
/** Every Mac's card as one: the counts together, the one that asks first, else the longest at work. */
export function mergeCards(cards: readonly MacCard[], now: number): CardState | undefined {
  const live = cards.filter((c) => now - c.at < OLD);
  if (!live.length) return undefined;
  const asks = live.filter((c) => c.needs && c.front).sort((a, b) => b.at - a.at)[0];
  const works = live.filter((c) => c.working && c.front).sort((a, b) => (a.front!.since ?? now) - (b.front!.since ?? now))[0];
  const c = asks ?? works;
  const needs = live.reduce((n, x) => n + x.needs, 0);
  const working = live.reduce((n, x) => n + x.working, 0);
  return { at: Math.max(...live.map((x) => x.at)), needs, working, ...(c?.front ?? {}), link: openLink(needs + working === 1 || (needs === 1 && asks) ? c?.agent : undefined) };
}
