// What a CLI's prompt asks about, for the card's small type label: running a command, changing a
// file, reading, a plan, a question, or a plain permission. Read from the tool the agent is waiting
// on (the latest running one) and, failing that, the question's wording.
import type { ChatItem } from "./core";

export type PromptKind = "trust" | "command" | "edit" | "read" | "plan" | "question" | "permission";

/** The kinds that ask for permission (to run, change or read): their glyph takes the warning tint. */
export const ASKS_PERMISSION: ReadonlySet<PromptKind> = new Set(["trust", "command", "edit", "read", "permission"]);

export const PROMPT_KIND: Record<PromptKind, { label: string; icon: "terminal" | "pencil" | "doc" | "list" | "chat" | "lock" }> = {
  trust: { label: "Trust Folder", icon: "lock" },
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

/** The plan the agent proposed this turn: Codex's and Antigravity's (written first, then asked
 * about), the latest since the last user message. */
export function proposedPlan(items: readonly ChatItem[]): string | undefined {
  for (let i = items.length - 1; i >= 0 && i >= items.length - 60; i--) {
    const it = items[i];
    if (it.kind === "user") return undefined;
    if (it.kind === "tool" && (it.name === "proposed_plan" || it.name === "ExitPlanMode")) return it.detail;
  }
  return undefined;
}

export function promptKind(question: string, tool?: { name: string }): PromptKind {
  // A CLI's first question in a new folder: whether to trust it (its wording says "execute files").
  if (/trust this folder|^\s*trust (this repository|project folder)\?|do you trust|quick safety check|trust the (files|contents)/i.test(question)) return "trust";
  // Claude Code's /rewind asks what to restore: a choice, not a permission.
  if (/restore to the point before/i.test(question)) return "question";
  const n = tool?.name ?? "";
  if (n === "ExitPlanMode") return "plan";
  // Codex's menu after Plan mode's plan: "Implement this plan?"
  if (/implement this plan|stay in plan mode|fresh thread with this plan/i.test(question)) return "plan";
  if (n === "AskUserQuestion" || n === "ask_question") return "question";
  if (/^(Bash|shell|exec_command|local_shell|bash|run_command)$/.test(n)) return "command";
  if (/^(Edit|MultiEdit|Write|NotebookEdit|apply_patch|edit|write|(write|edit)_file|write_to_file|(multi_)?replace_file_content)$/.test(n)) return "edit";
  if (/^(Read|Glob|Grep|WebFetch|WebSearch|read|ls|find|grep|(read|view)_file|list_dir|grep_search|find_by_name|read_url_content|search_web)$/.test(n)) return "read";
  const q = question.toLowerCase();
  if (/\bplan\b/.test(q) && /(proceed|approve|accept|implement)/.test(q)) return "plan";
  if (/^\$ /m.test(question) || /run (this|the following) command|allow .*command|execute/.test(q)) return "command";
  if (/(make this edit|apply (this|these) (edit|change|patch)|edit|create|write|overwrite)\b.*\?/.test(q)) return "edit";
  if (/\b(read|fetch|access)\b.*\?/.test(q)) return "read";
  return "permission";
}
