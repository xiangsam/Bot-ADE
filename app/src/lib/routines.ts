// A routine in a chat, read from its text: the message ADE typed in when its time came ("[ADE] Routine
// “Morning check” (1a2b3c4d): …"; the core's routines.ts writes it), a reply that says there is nothing to
// report, and the step in which Shepherd made or changed one.
import type { ChatItem } from "./core";
import { tr } from "./i18n";

const NOTE = /^\s*\[ADE\] (Routine|Reminder) “([\s\S]*?)” \(([0-9a-f]{8})(?:, [^)]*)?\): ([\s\S]*)$/;
export function routineNote(text: string | undefined): { title: string; short: string; once: boolean; prompt: string } | undefined {
  const m = text?.includes("[ADE] R") ? NOTE.exec(text) : null;
  return m ? { title: m[2]!, short: m[3]!, once: m[1] === "Reminder", prompt: m[4]! } : undefined;
}

export const isQuietReply = (text: string | undefined) => !!text && text.length < 60 && /^[\s(（*_`"“]*nothing to report[\s)）*_`"”.。]*$/i.test(text);

/** A note as shown: "Reminder · Call the bank". */
export const routineHead = (n: { title: string; once: boolean }) => `${tr(n.once ? "Reminder" : "Routine")} · ${n.title}`;
/** A message waiting in a queue, as shown: a routine's by its name, not in ADE's words. */
export const queuedText = (text: string) => {
  const n = routineNote(text);
  return n ? routineHead(n) : text;
};

export type Made = { id: string; title: string; once: boolean };
const NONE: Made[] = [];
const madeCache = new WeakMap<object, Made[]>();
/** The routines a step's `ade routine add` (or edit) commands made: from the JSON each printed ("now", then the
 * routine; a list's has "routines" there). */
export function routinesMade(it: ChatItem): Made[] {
  if (it.kind !== "tool" || !it.result || !/bash|shell|exec|command/i.test(it.name) || !/(^|[\s/])ade\s+routine\s+(add|edit)\b/.test(it.detail ?? "")) return NONE;
  let out = madeCache.get(it);
  if (!out) {
    out = [];
    for (const m of it.result.matchAll(/"now":\s*"[^"]*",\s*"id":\s*"([0-9a-f]{8}-[0-9a-f-]{27})"(?:,\s*"title":\s*("(?:[^"\\]|\\.)*"))?(?:,\s*"when":\s*"([^"]*))?/g)) {
      let title = "";
      try {
        title = m[2] ? JSON.parse(m[2]) : "";
      } catch {}
      out = [...out.filter((x) => x.id !== m[1]), { id: m[1]!, title, once: !!m[3]?.startsWith("Once") }];
    }
    madeCache.set(it, out);
  }
  return out;
}

/** Checks of a thread, one after another, that had nothing to report: their rows fold into one line, on the
 * last of them; opened, it is on the first. By index. */
export type QuietRow = { key: string; /** Closed, the line is on the last row; open, on the first, over what it opened. */ at?: "first" | "last"; line?: { names: string[]; times: number; ts?: string } };
/** By a run's first row, and by note: worked out once, not on every streamed chunk. */
const runCache = new WeakMap<object, { sig: string; first: QuietRow; mid: QuietRow; last: QuietRow }>();
const notes = new WeakMap<object, ReturnType<typeof routineNote> | null>();
const noteOf = (it: ChatItem) => {
  if (it.kind !== "user") return undefined;
  let n = notes.get(it);
  if (n === undefined) notes.set(it, (n = routineNote(it.text) ?? null));
  return n ?? undefined;
};
export function quietRows(items: readonly ChatItem[], working: boolean, keeps: (it: ChatItem) => boolean): Map<number, QuietRow> {
  const out = new Map<number, QuietRow>();
  let run: { key: string; names: string[]; times: number; ts?: string; rows: number[] } | undefined;
  const end = () => {
    if (!run) return;
    const { key, names, times, ts, rows } = run;
    const sig = `${names.join("|")}|${times}|${ts ?? ""}`;
    let c = runCache.get(items[rows[0]!]!);
    if (c?.sig !== sig) {
      const line = { names, times, ts };
      runCache.set(items[rows[0]!]!, (c = { sig, first: { key, at: "first", line }, mid: { key }, last: { key, at: "last", line } }));
    }
    for (const i of rows) out.set(i, c.mid);
    out.set(rows[0]!, c.first);
    out.set(rows.at(-1)!, c.last);
    run = undefined;
  };
  for (let i = 0; i < items.length; ) {
    const it = items[i]!;
    let j = i + 1;
    while (j < items.length && items[j]!.kind !== "user") j++;
    const note = noteOf(it);
    let last: ChatItem | undefined;
    for (let k = j - 1; k > i && !last; k--) if (items[k]!.kind === "assistant") last = items[k];
    if (note && !note.once && last?.kind === "assistant" && isQuietReply(last.text) && (j < items.length || !working) && !items.slice(i, j).some(keeps)) {
      run ??= { key: it.id, names: [], times: 0, rows: [] };
      run.times++;
      if (!run.names.includes(note.title)) run.names.push(note.title);
      run.ts = last.ts;
      for (let k = i; k < j; k++) run.rows.push(k);
    } else end();
    i = j;
  }
  end();
  return out;
}
