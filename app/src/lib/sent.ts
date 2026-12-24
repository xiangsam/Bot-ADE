// Which message in a chat a translated send became, so its bubble can show the user's own words. By
// order, one for one, never by the text alone: two messages may be the same in translation ("Continue"),
// and the user may type that very word as well.
import { splitAttached } from "./attached";
import { splitQuote } from "./quotes";

/** One sent as typed while messages are translated has no `original`: it holds its own row. */
export interface Sent { agent: string; at: number; text: string; original: string; to: string }
export interface Said { id: string; text: string; ms: number; images?: boolean }

const FROM = /^\[From (?:the Inbox|the main chat|“[^”]*”)\]\s*/;
/** A message's own words: without where it came from, what it quotes and its files' paths. */
export const sentBody = (text: string, images = false) => splitAttached(splitQuote(text.replace(FROM, ""), images).text).text.replace(/\s+/g, " ").trim();

/** `sent` and `said` of one agent, each oldest first → the send behind each message. A send is behind
 * the first message with its words from its time on (`slack` ms earlier at most: another machine's
 * clock). `since`: what the chat holds starts here; a send before it may be behind one not held. */
export function bindSent(sent: readonly Sent[], said: readonly Said[], slack: number, since = 0): Map<string, Sent> {
  const out = new Map<string, Sent>();
  if (!sent.length) return out;
  const words = new Map<string, Said[]>();
  const wanted = new Set(sent.map((x) => sentBody(x.text)));
  for (const m of said) {
    const b = sentBody(m.text, m.images);
    if (wanted.has(b)) (words.get(b) ?? words.set(b, []).get(b)!).push(m);
  }
  // (Where each word's search goes on: a message too early for one send is so for the later ones.)
  const next = new Map<string, number>();
  for (const x of [...sent].sort((a, b) => a.at - b.at)) {
    if (x.at < since - slack) continue;
    const b = sentBody(x.text);
    const l = words.get(b);
    if (!l) continue;
    let i = next.get(b) ?? 0;
    while (i < l.length && l[i]!.ms < x.at - slack) i++;
    if (i < l.length) out.set(l[i++]!.id, x);
    next.set(b, i);
  }
  return out;
}
