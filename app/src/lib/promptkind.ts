// What a CLI's prompt asks about, for the card's small type label: running a command, changing a
// file, reading, a plan, a question, or a plain permission. Read from the tool the agent is waiting
// on (the latest running one) and, failing that, the question's wording.
import type { ChatItem } from "./core";

export type PromptKind = "command" | "edit" | "read" | "plan" | "question" | "permission";

/** The kinds that ask for permission (to run, change or read): their glyph takes the warning tint. */
export const ASKS_PERMISSION: ReadonlySet<PromptKind> = new Set(["command", "edit", "read", "permission"]);

export const PROMPT_KIND: Record<PromptKind, { label: string; icon: "terminal" | "pencil" | "doc" | "list" | "chat" | "lock" }> = {
  command: { label: "Run Command", icon: "terminal" },
  edit: { label: "Edit File", icon: "pencil" },
  read: { label: "Read", icon: "doc" },
  plan: { label: "Plan", icon: "list" },
  question: { label: "Question", icon: "chat" },
  permission: { label: "Permission", icon: "lock" },
};

/** The tool the agent waits on: the latest running tool since the last user message. */
export function waitingTool(items: readonly ChatItem[]): Extract<ChatItem, { kind: "tool" }> | undefined {
  for (let i = items.length - 1; i >= 0 && i >= items.length - 40; i--) {
    const it = items[i];
    if (it.kind === "user") return undefined;
    if (it.kind === "tool" && it.status === "running") return it;
  }
  return undefined;
}

export function promptKind(question: string, tool?: { name: string }): PromptKind {
  // Claude Code's /rewind asks what to restore: a choice, not a permission.
  if (/restore to the point before/i.test(question)) return "question";
  const n = tool?.name ?? "";
  if (n === "ExitPlanMode") return "plan";
  if (n === "AskUserQuestion") return "question";
  if (/^(Bash|shell|exec_command|local_shell|bash)$/.test(n)) return "command";
  if (/^(Edit|MultiEdit|Write|NotebookEdit|apply_patch|edit|write)$/.test(n)) return "edit";
  if (/^(Read|Glob|Grep|WebFetch|WebSearch|read|ls|find|grep)$/.test(n)) return "read";
  const q = question.toLowerCase();
  if (/\bplan\b/.test(q) && /(proceed|approve|accept|implement)/.test(q)) return "plan";
  if (/^\$ /m.test(question) || /run (this|the following) command|allow .*command|execute/.test(q)) return "command";
  if (/(make this edit|apply (this|these) (edit|change|patch)|edit|create|write|overwrite)\b.*\?/.test(q)) return "edit";
  if (/\b(read|fetch|access)\b.*\?/.test(q)) return "read";
  return "permission";
}
