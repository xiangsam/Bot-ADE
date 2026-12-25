// Questions between Shepherd's threads, as the chats show them: the step that asked, and the notes ADE types
// in ("[ADE] Question … from …", "[ADE] Answer … from …"; the core's asks.ts writes them).
import type { Agent, ChatItem } from "./core";

/** "": not known here (its end is in a part of the chat that isn't loaded). */
export type AskState = "waiting" | "answered" | "none" | "stopped" | "";
export interface Asked { id: string; /** The thread it went to. */ thread: string; title: string; question: string; state: AskState; /** The workers its answer waits for. */ workers?: string[] }
/** `name`: "#app", "“Release notes”" or "the main chat"; `thread`: its id's first characters (the main chat has none). */
export interface AskNote { kind: "question" | "answer" | "none"; id: string; name: string; thread?: string; text: string; /** What was asked, with an answer. */ question?: string }

const NOTE = /^\s*\[ADE\] (Question|Answer|No answer) ([0-9a-f]{8}) from (the main chat|a thread that is gone|(#.+?|“[\s\S]*?”) \(([0-9a-f]{8})\)): ([\s\S]*)$/;
const KIND = { Question: "question", Answer: "answer", "No answer": "none" } as const;

export function askNote(text: string | undefined): AskNote | undefined {
  const m = text ? NOTE.exec(text) : null;
  if (!m) return undefined;
  const kind = KIND[m[1] as keyof typeof KIND];
  // (The last one: an answer may hold such words itself.)
  const cut = kind === "question" ? -1 : m[6]!.lastIndexOf("\n\n(You asked: “");
  const asked = cut < 0 ? null : /\(You asked: “([\s\S]*)”\)\s*$/.exec(m[6]!.slice(cut));
  return {
    kind,
    id: m[2]!,
    name: m[4] ?? m[3]!,
    ...(m[5] ? { thread: m[5] } : {}),
    text: (asked ? m[6]!.slice(0, cut) : m[6]!.replace(/\n\n\(ADE takes your reply back there: [^\n]*\)\s*$/, "")).trim(),
    ...(asked ? { question: asked[1]! } : {}),
  };
}

/** The questions an `ade thread ask` step put to other threads (one that was refused asked nothing). */
export function asksOf(it: ChatItem): Put[] {
  if (it.kind !== "tool" || !/bash|shell|exec|command/i.test(it.name) || !/(^|[\s/;&|(])ade['"]?\s+thread\s+ask\b/.test(it.detail ?? "")) return NONE;
  let l = found.get(it);
  if (!l) {
    l = (it.result ?? "").split(/(?="asked":)/).flatMap((part) => {
      const of = (k: string) => {
        const m = new RegExp(`"${k}":\\s*("(?:[^"\\\\]|\\\\.)*")`).exec(part)?.[1];
        return m ? (JSON.parse(m) as string) : undefined;
      };
      const [id, thread] = [of("asked"), of("thread")];
      return id && thread ? [{ id, thread, title: of("title") ?? "", question: (of("question") ?? "").replace(/\s+/g, " ").trim() }] : [];
    });
    found.set(it, l);
  }
  return l;
}
const NONE: Put[] = [];
const found = new WeakMap<object, Put[]>();
type Put = Omit<Asked, "state" | "workers">;

/** How each question of a chat stands. `core`: the thread, which knows those still waited on and those the
 * user stopped; `whole`: the chat's end is loaded. */
export function askStates(items: readonly ChatItem[], core: Pick<Agent, "asking" | "unasked"> | undefined, whole: boolean): (id: string) => Pick<Asked, "state" | "workers"> {
  const ends = new Map<string, AskState>();
  for (const it of items) {
    const n = it.kind === "user" ? askNote(it.text) : undefined;
    if (n && n.kind !== "question") ends.set(n.id, n.kind === "answer" ? "answered" : "none");
  }
  return (id) => {
    const open = core?.asking?.find((x) => x.id === id);
    return ends.has(id) ? { state: ends.get(id)! } : open ? { state: "waiting", workers: open.workers } : { state: core?.unasked?.includes(id) ? "stopped" : whole ? "none" : "" };
  };
}
