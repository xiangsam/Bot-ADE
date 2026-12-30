// What Shepherd's threads on different computers say to each other: a Mac's own, and the leaders of projects on the
// machines (leaders.ts). Only the Macs dial, so what a leader says waits on its machine until a Mac takes it; a Mac
// hands it to its own thread, or on to a leader on another machine.

export interface Mail {
  id: string;
  /** A message handed on, a question, or what came of one. */
  kind: "note" | "ask" | "answer";
  /** The thread it is for: its id on the computer that gets it, or what it was called ("main", a project, a title). */
  to: string;
  /** Who wrote it: its id where it is, and its name as notes give it. */
  from: string;
  name: string;
  text: string;
  /** The question's id (`ask`, `answer`). */
  ask?: string;
  /** `answer`: there is none, and `text` says why. */
  none?: true;
}
/** One that waits on a machine, for the Mac the user last wrote to its thread from. */
export interface Waiting extends Mail {
  at: number;
  /** When it was written (`at` moves on when a Mac takes it). */
  posted?: number;
  device?: string;
}
/** A thread on another computer. */
export interface FarThread {
  /** Its address: "buildbox:<id>". */
  id: string;
  title: string;
  project: string;
  /** Its machine's name. */
  on: string;
  online: boolean;
  state: string;
  unread: boolean;
  activityMs: number;
  lastText?: string;
}
/** The way to the other computers, as this core has it. */
export interface Far {
  threads(): FarThread[];
  /** Rejects when it can't be on its way. `later`: it waits here for a Mac. */
  send(to: string, m: Mail): Promise<{ queued?: boolean; later?: true } | void>;
  /** A thread's latest messages there (a Mac's alone: a machine can't read one). */
  read?(to: string, items: number, full: boolean): Promise<any>;
  /** The machines, and whether they can have leaders. */
  machines?(): { slug: string; name: string; online: boolean; leaders: boolean }[];
  /** Asks a machine something about its leaders (leaders.ts). */
  call?(machine: string, name: string, p: Record<string, unknown>): Promise<any>;
  /** These workers are a leader's there from now on: no news of them is this Mac's. */
  forget?(ids: string[]): void;
}
/** A question of a thread here that a thread on another computer is to answer. */
export interface FarAsk {
  id: string;
  from: string;
  /** Who was asked: its address and name. */
  to: string;
  name: string;
  question: string;
  at: number;
}

/** After this long without the Mac it was meant for, any other of the user's takes it. */
export const MEANT_MS = 10 * 60_000;
export const MAIL_MAX = 200;
/** Nobody came for it: an answer isn't waited for any more, and a message is old news. */
export const stale = (m: Waiting, now: number) => now - (m.posted ?? m.at) > (m.kind === "answer" ? 2 : 30) * 86_400_000;

/** What a Mac may take now of what waits. (An answer is for the Mac that asked, and no other.) */
export function mailFor(list: readonly Waiting[], device: string, now: number): Waiting[] {
  return list.filter((m) => !m.device || m.device === device || (m.kind !== "answer" && now - m.at > MEANT_MS));
}
/** An address on another computer: "buildbox:<id>" on a Mac, "hub:<device>:<id>" on a machine. */
export const isFar = (id: string) => id.includes(":");
/** A mail as it came over the wire, or nothing. */
export function cleanMail(x: any): Mail | undefined {
  const s = (v: unknown, max: number) => (typeof v === "string" && v.trim() ? v.slice(0, max) : undefined);
  if (!x || typeof x !== "object" || !["note", "ask", "answer"].includes(x.kind)) return undefined;
  // (No control characters: it is typed into a terminal.)
  const id = s(x.id, 80), to = s(x.to, 300), from = s(x.from, 300), text = s(typeof x.text === "string" ? x.text.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, "") : undefined, 100_000);
  const name = (s(x.name, 120) ?? "a thread").replace(/[\]“”\u0000-\u001f\u007f-\u009f]/g, " ").trim();
  const ask = typeof x.ask === "string" && /^[0-9a-f]{8}$/.test(x.ask) ? x.ask : undefined;
  if (!id || !to || !from || !text || (x.kind !== "note" && !ask)) return undefined;
  return { id, kind: x.kind, to, from, name, text, ...(ask ? { ask } : {}), ...(x.none === true ? { none: true as const } : {}) };
}
