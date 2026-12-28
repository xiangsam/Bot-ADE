// What Shepherd wrote down of the user in a step of a chat (`ade remember`, `ade forget`), from the JSON the
// command printed.
import type { ChatItem } from "./core";

/** One change of its notes: a line added, one put in the place of another, or one forgotten. */
export type Kept = { id: string; text?: string; old?: string; undone?: boolean };
const NONE: Kept[] = [];
const cache = new WeakMap<object, Kept[]>();
export function keptIn(it: ChatItem): Kept[] {
  if (it.kind !== "tool" || !it.result || !/bash|shell|exec|command/i.test(it.name) || !/(^|[\s/])ade\s+(remember|forget)\b/.test(it.detail ?? "")) return NONE;
  let out = cache.get(it);
  if (!out) {
    out = [];
    for (const m of it.result.matchAll(/"change":\s*(\{(?:[^{}"]|"(?:[^"\\]|\\.)*")*\})/g))
      try {
        const c = JSON.parse(m[1]!);
        if (typeof c.id === "string" && (typeof c.text === "string" || typeof c.old === "string")) out.push(c);
      } catch {}
    cache.set(it, out);
  }
  return out;
}
