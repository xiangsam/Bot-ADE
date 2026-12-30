// What is worth a phone's notification, and in which words: the Mac app's own rule (its
// features/attention.ts), for someone away from it. The words go through Apple in the clear, so they name
// the agent, its project and the kind of question, never a command, a file, a question or a reply.
import { isLimitMenu, type PromptCard } from "../../prompt.ts";

export interface NewsAgent {
  id: string;
  title: string;
  /** Its title is a name, not the start of what the user wrote (AgentView). An older machine doesn't say. */
  titled?: boolean;
  provider: string;
  providerLabel?: string;
  project?: string;
  scratch?: boolean;
  worktree?: { repoName?: string };
  state: string;
  role?: string;
  unread?: boolean;
  managed?: boolean;
  dispatched?: boolean;
  by?: string;
  blank?: boolean;
  thread?: { kind: string; project?: string };
  asks?: string;
  answering?: boolean;
  hush?: string;
  dreams?: boolean;
  reminding?: boolean;
  waiting?: boolean;
  /** What it started itself still runs: not finished (see app/src/lib/status.ts). */
  waitsFor?: { kind: string; n: number; told?: boolean };
  /** Shepherd continues it when its usage limit resets. */
  resumeAtMs?: number;
  swarm?: { id: string; name: string; quiet?: boolean; ask?: string };
  prompt?: { question?: string; submit?: unknown; options?: unknown[] } | null;
  workingSinceMs?: number;
  activityMs?: number;
  machine?: string;
  machineState?: string;
}

export interface Note {
  agent: string;
  kind: "needs" | "error" | "done" | "reminder";
  /** The agent, by the name the title has. */
  who?: string;
  /** Heard before it was sure how the agent stands (see the host's settling). */
  early?: boolean;
  title: string;
  subtitle?: string;
  body: string;
  /** What it was about: the note is dropped if this isn't so any more when it is due. */
  mark: string;
}

/** What a card asks for, in a few safe words. */
export function askWords(p: NewsAgent["prompt"]): string {
  const q = (p?.question ?? "").toLowerCase();
  if (p?.submit) return "Has a question for you.";
  if (/\bplan\b/.test(q) && /(proceed|approve|accept|implement)/.test(q)) return "Has a plan to approve.";
  if (/^\$ /m.test(q) || /run (this|the following) command|allow .*command|execute/.test(q)) return "Wants to run a command.";
  if (/(make this edit|apply (this|these) (edit|change|patch)|\b(edit|create|write|overwrite)\b).*\?/.test(q)) return "Wants to change a file.";
  if (/\b(read|fetch|access)\b.*\?/.test(q)) return "Wants to read something.";
  if (/^\s*(which|what|how|where|who|when|why)\b/.test(q)) return "Has a question for you.";
  if (/\b(allow|permission|trust|proceed)\b/.test(q)) return "Asks for permission.";
  return "Has a question for you.";
}

const CHOOSE = "Asks you to choose.";
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
const isThread = (a: NewsAgent) => a.role === "bot";
/** Terminals ADE runs, and an agent no one has written to: never news. */
const silent = (a: NewsAgent) => a.provider === "shell" || (!!a.role && !isThread(a)) || !!a.blank;
/** A swarm's member speaks through its coordinator. */
const isMember = (a: NewsAgent) => !!a.swarm && a.swarm.name !== "coordinator";
/** By its title only where that is a name: else it could be the user's own message. */
const name = (a: NewsAgent) => {
  if (isThread(a) && (a.thread?.kind ?? "general") === "general") return "Shepherd";
  const title = a.titled ? String(a.title ?? "").replace(/\s+/g, " ").trim() : "";
  return clip(title || (isThread(a) ? "A thread" : a.providerLabel ? `${a.providerLabel} agent` : "An agent"), 60);
};
const place = (a: NewsAgent) => (isThread(a) || a.scratch ? "" : a.worktree?.repoName || a.project || "");

/** How an agent stands, as far as news goes. */
export type Mark = "" | `needs:${string}` | "error" | "done" | "busy" | /** It replied a while ago, and something it started still runs. */ "waits";
const hash = (s: string) => {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
  return h.toString(36);
};
/** A thread at rest whose reply asks the user to choose, not answered yet. */
const decides = (a: NewsAgent) => isThread(a) && !!a.asks && (a.state === "done" || a.state === "idle");
export function markOf(a: NewsAgent): Mark {
  if (silent(a)) return "";
  if (a.swarm?.ask) return `needs:${hash(a.swarm.ask)}`;
  // Dreaming, or done with it: as it stood before, so that a question told of once isn't told again each night,
  // and a dream that failed is no news (the notes' own tab says it). Asking something itself, it needs the user.
  if (a.dreams && a.state !== "blocked" && a.state !== "ended") return a.asks ? `needs:${hash(a.asks)}` : "done";
  // Held by its usage limit, and Shepherd continues it: nothing for the user, whatever its CLI shows.
  if (a.resumeAtMs && (a.state !== "blocked" || (a.prompt?.options && isLimitMenu(a.prompt as PromptCard)))) return "busy";
  if (a.state === "blocked") return `needs:${hash(a.prompt?.question ?? "")}`;
  if (a.state === "error") return "error";
  if (decides(a)) return `needs:${hash(a.asks!)}`;
  if (a.state === "working" || a.state === "starting" || a.waiting || a.waitsFor) return a.waitsFor?.told && a.state === "done" ? "waits" : "busy";
  if (a.state === "done" || a.state === "idle") return "done";
  return "";
}

export interface NewsContext {
  /** Shepherd's: its worker, whose end the thread tells. */
  managed: (a: NewsAgent) => boolean;
  machine: (a: NewsAgent) => string;
  now: number;
}

/** What became of an agent that is worth telling. `was`: undefined at first sight, which is never news. */
export function noteFor(a: NewsAgent, was: Mark | undefined, busySince: number | undefined, ctx: NewsContext): Note | undefined {
  const mark = markOf(a);
  if (was === undefined || mark === was || !mark || mark === "busy") return undefined;
  // Its CLI had ended and runs again (woken for a dream, say): the question its last reply asked is an old one.
  if (was === "" && isThread(a) && a.asks && a.state !== "blocked" && !a.swarm?.ask) return undefined;
  const subtitle = [place(a), ctx.machine(a)].filter(Boolean).join(" · ") || undefined;
  const min = busySince !== undefined ? Math.round((ctx.now - busySince) / 60_000) : 0;
  const after = min >= 1 ? ` after ${min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${min % 60} min`}` : "";
  const who = a.providerLabel ?? "It";
  const base = { agent: a.id, subtitle, mark, who: name(a) };
  if (mark.startsWith("needs:")) {
    if (a.swarm?.ask) return { ...base, kind: "needs", title: `${name(a)} waits for your reply`, body: "Someone in its swarm has a question." };
    return { ...base, kind: "needs", title: `${name(a)} needs you`, body: decides(a) ? CHOOSE : askWords(a.prompt) };
  }
  if (mark === "error") return { ...base, kind: "error", title: `${name(a)} stopped with an error`, body: `${isThread(a) ? "It" : who} stopped${after}.` };
  // Done: only at the end of a turn, and only what the user would hear of on the Mac.
  if (was !== "busy" && !was.startsWith("needs:")) return undefined;
  if (isMember(a) || a.swarm?.quiet || a.answering || a.hush || a.reminding || ctx.managed(a)) return undefined;
  if (isThread(a)) return { ...base, kind: "done", title: `${name(a)} has news`, body: "A new reply is ready." };
  if (mark === "waits") return { ...base, kind: "done", title: `${name(a)} replied`, body: `Something ${a.providerLabel ?? "it"} started still runs.` };
  return { ...base, kind: "done", title: `${name(a)} is done`, body: `${who} finished${after}.` };
}

/** Whether a note still holds when it is due: not answered, gone on, or read meanwhile. */
export const stillNews = (n: Note, a: NewsAgent | undefined): boolean => !!a && (n.kind === "reminder" || (markOf(a) === n.mark && (n.kind !== "done" || !!a.unread)));

/** The flock for the lock screen: the same count as the phone's home page. */
export interface Card {
  /** When this was so (ms). */
  at: number;
  needs: number;
  working: number;
  /** The ones to name, three at most: who asks, then who has worked the longest. */
  rows: CardRow[];
  /** With nobody at work or waiting: when the last one stopped. */
  ended?: number;
  /** The first of them, for an app from before `rows`. */
  front?: Omit<CardRow, "agent">;
}
/** `ask`: it waits for the user, or `failed`; `since`: at work; `wait`: it replied, and this still runs. */
export interface CardRow { agent: string; title: string; place?: string; ask?: string; failed?: true; since?: number; wait?: string }
const waitWords = (w: NewsAgent["waitsFor"]) => (!w ? undefined : `Waiting on ${w.n > 1 ? w.n : "a"} ${w.kind === "shell" ? "shell" : "sub-agent"}${w.n > 1 ? "s" : ""}`);
const atWork = (a: NewsAgent) => a.state === "working" || a.state === "starting";
const CARD_ROWS = 3;
export function cardOf(list: Iterable<NewsAgent>, now: number): Card {
  const needs: NewsAgent[] = [];
  const working: NewsAgent[] = [];
  let ended = 0;
  for (const a of list) {
    if (!silent(a)) ended = Math.max(ended, a.activityMs ?? 0);
    if (silent(a) || a.machineState === "offline") continue;
    const m = markOf(a);
    if (m.startsWith("needs:") || m === "error") needs.push(a);
    // (A thread at work is its workers at work.)
    else if ((m === "busy" || m === "waits") && !isThread(a)) working.push(a);
  }
  working.sort((x, y) => (x.workingSinceMs ?? now) - (y.workingSinceMs ?? now));
  const row = (a: NewsAgent, asks: boolean): CardRow => ({
    agent: a.id,
    title: name(a),
    ...(place(a) ? { place: clip(place(a), 40) } : {}),
    ...(asks ? { ask: (a.state === "error" ? "Stopped with an error" : decides(a) ? CHOOSE : askWords(a.prompt)).replace(/\.$/, ""), ...(a.state === "error" ? { failed: true as const } : {}) } : atWork(a) ? (a.workingSinceMs ? { since: a.workingSinceMs } : {}) : a.waitsFor ? { wait: waitWords(a.waitsFor) } : {}),
  });
  const rows = [...needs.map((a) => row(a, true)), ...working.map((a) => row(a, false))].slice(0, CARD_ROWS);
  const { agent: _a, ...front } = rows[0] ?? {};
  return { at: now, needs: needs.length, working: working.length, rows, ...(!rows.length && ended ? { ended } : {}), ...(rows[0] ? { front: front as Card["front"] } : {}) };
}
