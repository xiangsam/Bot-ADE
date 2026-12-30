// Shepherd's nightly dream in a chat: a turn of ADE's, not the user's, so all of it (the message, the
// steps, the reply) is one quiet line where its message was. Nothing is imported, so the phone app keeps
// the same file (core/test/phone-copies.test.ts). The core marks what a dream's turn did (`dream`); one
// from before that is told by its message, up to the next one.

interface Row { id: string; kind: string; text?: string; ts?: string; dream?: string; tone?: string }
/** The one line: `line`, what it changed ("" when it didn't say); `live`, it dreams now. */
export interface Dreamt { line: string; live: boolean }

/** The message of a dream (the core marks it; a raw one starts with its block). */
export const isDreamItem = (it: { kind: string; text?: string; dream?: string }): boolean =>
  it.kind === "user" && (!!it.dream || /^\s*<shepherd-dream\b/.test(it.text ?? ""));

/** What a dream's reply says it changed: its first "Dreamt: …" line, without that word. */
export const dreamLine = (reply: string | undefined): string => (/^[ \t]*\**Dreamt:\**[ \t]*(\S.*)$/m.exec(reply ?? "")?.[1] ?? "").replace(/[*`]/g, "").trim();

/** A dream's row, by its message: the same object while it says the same, so its row isn't drawn again. */
const rows = new WeakMap<object, { sig: string; row: object }>();

/** The chat with each dream's turn as its message alone, which carries `dreamt`. A failure in it stays (the
 * CLI's error). `live`: the chat is in a turn. The same array when there is no dream in it. */
export function foldDreams<T extends Row>(items: readonly T[], live: boolean): T[] {
  if (!items.some((it) => it.dream || isDreamItem(it))) return items as T[];
  const out: T[] = [];
  let head: { it: T; at: number; line: string } | undefined;
  const end = (over: boolean) => {
    if (!head) return;
    const dreamt: Dreamt = { line: head.line, live: !over && !head.line };
    const sig = `${dreamt.live} ${dreamt.line}`;
    let c = rows.get(head.it);
    if (c?.sig !== sig) rows.set(head.it, (c = { sig, row: { ...head.it, dreamt } }));
    out[head.at] = c.row as T;
    head = undefined;
  };
  for (const it of items) {
    if (it.kind === "user") {
      end(true);
      if (isDreamItem(it)) head = { it, at: out.length, line: "" };
      out.push(it);
    } else if (it.kind === "system" && it.tone === "error") end(true), out.push(it);
    // (Stopped: over without its line.)
    else if (head && it.kind === "system" && it.tone === "warn") end(true);
    // (A command of the user's begins a turn without a message.)
    else if (it.kind === "command" && !it.dream) end(true), out.push(it);
    // (Its message may be further back than what is held: what it did is still no reply.)
    else if (!head) it.dream || out.push(it);
    // It has said its line: what isn't marked as the dream's is another turn's (a background task that ended, say).
    else if (head.line && !it.dream) end(true), out.push(it);
    else if (it.kind === "assistant") head.line = dreamLine(it.text) || head.line;
  }
  end(!live);
  return out;
}
/** What a dream's row carries, once foldDreams has been over the chat. */
export const dreamtOf = (it: object): Dreamt | undefined => (it as { dreamt?: Dreamt }).dreamt;
