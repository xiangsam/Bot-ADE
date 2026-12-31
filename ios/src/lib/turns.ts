// An agent works before the message that started its turn is here. Until something new has come, its chat reads as it
// did at rest: what was folded stays folded, and a reply that was whole stays whole.
import type { ChatItem } from "./types";

const mark = (it: ChatItem | undefined) => (it ? `${it.id}:${(it as { text?: string }).text?.length ?? (it as { status?: string }).status ?? ""}` : "");

/** Whether a chat is in a turn that has begun to show. One for each page: it remembers how each chat was at rest. */
export function turnsShown() {
  const rest = new Map<string, string>();
  return (id: string, working: boolean, items: readonly ChatItem[]): boolean => {
    const now = mark(items.at(-1));
    if (!working) rest.set(id, now);
    return working && rest.get(id) !== now;
  };
}
