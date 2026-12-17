// The agent's to-do list (Claude Code's TodoWrite and Task tools, Codex's update_plan, Pi's todo):
// each call's list after it, for its row, and the latest list, for the composer's pinned strip.
import { clip, type TodoItem, type TodoList, type TodoStatus } from "./chat.ts";

/** The most items a list keeps, and the most of one item's text. */
export const TODO_MAX = 50;
export const TODO_CHARS = 200;

const STATUS: Record<string, TodoStatus> = { pending: "pending", in_progress: "in_progress", completed: "completed" };

/** One item as a list shows it; nothing for a deleted one, an unknown status or no text. */
export function todoItem(text: unknown, status: unknown, active?: unknown, id?: unknown): TodoItem | undefined {
  const s = STATUS[String(status ?? "pending")];
  const t = typeof text === "string" ? text.replace(/\s+/g, " ").trim() : "";
  if (!s || !t) return undefined;
  const item: TodoItem = { text: clip(t, TODO_CHARS), status: s };
  if (typeof active === "string" && active.trim()) item.active = clip(active.replace(/\s+/g, " ").trim(), TODO_CHARS);
  if (typeof id === "string" || typeof id === "number") item.id = String(id);
  return item;
}

/** A whole list from a tool's array, capped. */
export function todoItems(raw: unknown, map: (x: any) => TodoItem | undefined): TodoItem[] {
  if (!Array.isArray(raw)) return [];
  const out: TodoItem[] = [];
  for (const x of raw) {
    if (out.length >= TODO_MAX) break;
    const it = x && typeof x === "object" ? map(x) : undefined;
    if (it) out.push(it);
  }
  return out;
}

export const todoDone = (items: readonly TodoItem[]) => items.filter((t) => t.status === "completed").length;
export const todoCount = (items: readonly TodoItem[]) => `${todoDone(items)}/${items.length}`;

/** A change's row title once the list names its item: "Started “write summary” · 1/3". */
export function todoTitle(title: string, items: readonly TodoItem[], id?: string): string {
  const it = id ? items.find((t) => t.id === id) : undefined;
  const t = it ? title.replace(`#${id}`, `“${clip(it.text, 60)}”`) : title;
  return `${t} · ${todoCount(items)}`;
}

/** The lists a session's calls wrote, in order: the latest is the agent's list now. */
export class Todos {
  /** The latest list. */
  list?: TodoList;
  private byTool = new Map<string, TodoList>();
  /** The last prompt's item id, so a list knows the turn it was written in. */
  private lastUser?: string;

  /** A call's list after it. */
  set(toolId: string, items: TodoItem[]): TodoList {
    const l: TodoList = { items, toolId, turnUserId: this.lastUser };
    // Written again (a call settled by its result): it keeps its place in the order.
    this.byTool.set(toolId, l);
    this.list = this.latest();
    return l;
  }

  /** A prompt the user sent. */
  user(id: string) {
    this.lastUser = id;
  }

  /** Calls taken back (an error, Claude's /rewind): the latest that is left is the list again. */
  drop(ids: Iterable<string>) {
    let any = false;
    for (const id of ids) any = this.byTool.delete(id) || any;
    if (any) this.list = this.latest();
  }

  /** The turn's call never got its result (interrupted): the list may not be what the agent has. */
  stale(toolId: string) {
    const l = this.byTool.get(toolId);
    if (l && !l.stale) {
      l.stale = true;
      if (this.list?.toolId === toolId) this.list = l;
    }
  }

  /** The list as the composer pins it: none once every item is done and the user has moved on. */
  current(): (TodoList & { current: boolean }) | undefined {
    const l = this.list;
    if (!l || !l.items.length) return undefined;
    const current = l.turnUserId === this.lastUser;
    if (!current && l.items.every((t) => t.status === "completed")) return undefined;
    return { ...l, current };
  }

  private latest(): TodoList | undefined {
    let last: TodoList | undefined;
    for (const l of this.byTool.values()) last = l;
    return last;
  }
}
