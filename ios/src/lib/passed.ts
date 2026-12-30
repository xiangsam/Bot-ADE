// What one of Shepherd's threads hands to another, in both their chats: the message as it came ("[From
// “app”] …", typed in by ADE, so in the user's place though they didn't write it), and the step that sent it
// (`ade thread send` or `route`). Nothing is imported, so the phone app keeps the same file
// (core/test/phone-copies.test.ts).

/** `name`: the thread as it is called ("app"); "": the main chat. */
export interface Passed { name: string; text: string }
const FROM = /^\s*\[From (the main chat|“([^”]*)”)\]\s*/;
/** Undefined for anything else, a reply the user sent from the Inbox too. */
export function passedNote(text: string | undefined): Passed | undefined {
  const m = text ? FROM.exec(text) : null;
  if (!m) return undefined;
  const name = m[2] ?? "";
  let rest = text!.slice(m[0].length);
  // Shepherd often writes once more who it is from: "[来自 #app] …".
  const again = /^\s*[[【（(]\s*(?:from|来自|來自)\s*[:：]?\s*([^\]】）)\n]{1,80})[\]】）)]\s*[:：]?\s*/i.exec(rest);
  if (again && (name ? again[1]!.toLowerCase().includes(name.toLowerCase()) : /^\s*#?(the )?(main chat|main|shepherd|inbox|主对话|主聊天)\s*$/i.test(again[1]!))) rest = rest.slice(again[0].length);
  return { name, text: rest.trim() };
}

interface Step { kind: string; name?: string; detail?: string; result?: string }
/** `project`: the thread's, when it has one. */
export interface PassedOn { thread: string; title: string; project?: string; text: string; queued: boolean }
const NONE: PassedOn[] = [];
const found = new WeakMap<object, { result?: string; list: PassedOn[] }>();
/** What a step passed on, and to whom. (One an older Shepherd ran doesn't say what: it stays a command.) */
export function passedBy(it: Step): PassedOn[] {
  if (it.kind !== "tool" || !it.result || !/bash|shell|exec|command/i.test(it.name ?? "") || !/(^|[\s/;&|(])ade['"]?\s+thread\s+(send|route)\b/.test(it.detail ?? "")) return NONE;
  const had = found.get(it);
  if (had && had.result === it.result) return had.list;
  const list = it.result.split(/(?="thread":\s*")/).flatMap((part) => {
    const of = (k: string) => {
      const m = new RegExp(`"${k}":\\s*("(?:[^"\\\\]|\\\\.)*")`).exec(part)?.[1];
      try {
        return m ? (JSON.parse(m) as string) : undefined;
      } catch {
        return undefined;
      }
    };
    const [thread, text, project] = [of("thread"), of("passed"), of("project")];
    return thread && text ? [{ thread, title: of("title") ?? "", ...(project ? { project } : {}), text: text.trim(), queued: /"queued":\s*true/.test(part) }] : [];
  });
  const kept = list.length ? list : NONE;
  found.set(it, { result: it.result, list: kept });
  return kept;
}
/** The start of a long one, ended at a line or a word; undefined for one that shows whole. */
export function passedStart(text: string, max = 420, lines = 6): string | undefined {
  const all = text.split("\n");
  if (text.length <= max && all.length <= lines) return undefined;
  let out = "";
  for (const l of all.slice(0, lines)) {
    const next = out ? `${out}\n${l}` : l;
    if (next.length > max) {
      // (Whole lines, unless the first is a long one by itself.)
      if (out.trim().length < max / 3) out = next.slice(0, max).replace(/\s+\S*$/, "") || next.slice(0, max);
      break;
    }
    out = next;
  }
  return `${out.trimEnd().replace(/[，。、：；,.:;]$/, "")}…`;
}
/** Its first words, for a line. */
export const passedHead = (text: string) => text.replace(/[*_`#>]+/g, "").replace(/\s+/g, " ").trim();
