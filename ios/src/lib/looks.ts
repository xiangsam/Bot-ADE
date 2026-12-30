// What a project's thread had looked into, in its chat: the step that sent a worker (`ade look`), and what the
// worker found, which the core types in for the thread and the user reads as it is (the core's looks.ts writes
// both). Nothing is imported, so the phone app keeps the same file (core/test/phone-copies.test.ts).

interface Row { id: string; kind: string; text?: string; name?: string; detail?: string; result?: string }
/** `id`: the worker's, its first characters (a remote one's with its machine). */
export interface Found { id: string; question: string; answer: string }

const FOUND = /^\s*\[ADE\] Worker “[\s\S]*?” \(([^,\n]+), [^\n]*?\) finished its turn\. It looked into “([\s\S]*?)” and the user has its answer:\n\n([\s\S]*?)\n\n\(The user reads this answer as it is\./;
const found = new WeakMap<object, Found | null>();
export function foundIn(it: { kind: string; text?: string }): Found | undefined {
  if (it.kind !== "user" || !it.text?.includes("It looked into “")) return undefined;
  let f = found.get(it);
  if (f === undefined) {
    const m = FOUND.exec(it.text);
    found.set(it, (f = m ? { id: m[1]!, question: m[2]!, answer: m[3]! } : null));
  }
  return f ?? undefined;
}

/** `survey`: a worker gets to know the whole project. */
export interface LookPut { worker: string; question: string; survey?: true }
const NONE: LookPut[] = [];
const puts = new WeakMap<object, { result?: string; list: LookPut[] }>();
/** The workers a step sent to look (one that was refused sent nobody). */
export function looksOf(it: Row): LookPut[] {
  if (it.kind !== "tool" || !it.result || !/bash|shell|exec|command/i.test(it.name ?? "") || !/(^|[\s/;&|(])ade['"]?\s+look\b/.test(it.detail ?? "")) return NONE;
  const had = puts.get(it);
  if (had && had.result === it.result) return had.list;
  const list: LookPut[] = [];
  for (const m of it.result.matchAll(/"(look|survey)":\s*"([^"\\]+)"(?:,\s*"question":\s*("(?:[^"\\]|\\.)*"))?/g)) {
    try {
      list.push({ worker: m[2]!, question: m[3] ? String(JSON.parse(m[3])).replace(/\s+/g, " ").trim() : "", ...(m[1] === "survey" ? { survey: true as const } : {}) });
    } catch {}
  }
  puts.set(it, { result: it.result, list: list.length ? list : NONE });
  return list.length ? list : NONE;
}

const QUIET = /^[\s(（*_`"“]*nothing to report[\s)）*_`"”.。]*$/i;
/** The chat without what an answer makes needless: the thread's “(nothing to report)” to it, and the line of the step that
 * sent the worker, which the answer takes the place of. The same array when there is none. */
export function foldFound<T extends Row>(items: readonly T[]): T[] {
  let after = false;
  let drop: Set<T> | undefined;
  for (const it of items) {
    if (it.kind === "user") after = !!foundIn(it);
    else if (after && it.kind === "assistant" && (it.text ?? "").length < 60 && QUIET.test(it.text ?? "")) (drop ??= new Set()).add(it);
  }
  // From the end: a worker asked again answers each time, so a step's answer comes after it.
  const came: string[] = [];
  for (let i = items.length - 1; i >= 0; i--) {
    const f = foundIn(items[i]!);
    if (f) came.push(f.id);
    const sent = came.length ? looksOf(items[i]!) : NONE;
    if (sent.length && sent.every((l) => !l.survey && came.some((id) => l.worker.startsWith(id)))) (drop ??= new Set()).add(items[i]!);
  }
  return drop ? items.filter((it) => !drop!.has(it)) : (items as T[]);
}
