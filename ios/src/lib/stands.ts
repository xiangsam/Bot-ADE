// How an agent stands, for the phone's rows and pages: the Mac's one rule (status.ts, the same file), and
// what a swarm's member asks, which its coordinator says for it.
import { statusOf, type Seen, type Status } from "./status.ts";

export const stands = (a: Seen & { swarm?: { ask?: string } }): Status => (a.swarm?.ask ? statusOf({ state: "blocked" }) : statusOf(a));
/** In words: "Waiting on 2 shells". */
export const says = (s: Status): string => s.words.replace(/%\{(\w+)\}/g, (_, k) => String(s.vars?.[k] ?? ""));
export const asksYou = (s: Status) => s.standing === "needs" || s.standing === "error";
