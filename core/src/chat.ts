// Normalized chat model shared by all harness projectors.

export type ChatItem =
  | { id: string; kind: "user"; text: string; ts?: string; images?: number; /** Image files to show as thumbnails. */ imagePaths?: string[] }
  | { id: string; kind: "assistant"; text: string; ts?: string }
  | { id: string; kind: "thinking"; text: string; ts?: string }
  | {
      id: string;
      kind: "tool";
      name: string;
      title: string;
      detail?: string;
      /** File edits as diff lines: "-" removed, "+" added, " " context, "@@" a hunk or file header. */
      diff?: string;
      status: "running" | "done" | "error";
      result?: string;
      /** The whole output's length when `result` shows only its start (`chat.output` has all of it). */
      resultChars?: number;
      /** A Claude Code sub-agent's work so far (Agent rows). */
      progress?: { tools: number; last?: string };
      ts?: string;
    }
  | { id: string; kind: "system"; text: string; tone?: "info" | "warn" | "error"; ts?: string }
  | { id: string; kind: "command"; text: string; output?: string; ts?: string };

/** How full the model's context is after its latest reply, from the transcript's usage. */
export interface Usage {
  /** Tokens in the context: the latest request's input (cached included) and its reply. */
  context: number;
  /** The model's context window, when the transcript says it. */
  window?: number;
  /** What the session has cost so far, in dollars, when the transcript says it. */
  cost?: number;
  /** The model the latest reply came from, as the transcript names it. */
  model?: string;
  /** The session's tokens so far: input not read from a cache (cache writes included), input read from one, and output. */
  input?: number;
  cached?: number;
  output?: number;
}

export interface ProjectionUpdate {
  /** Items added or changed, in timeline order. */
  upserts: ChatItem[];
  /** Items no longer in the conversation (Claude Code's /rewind went back before them). */
  removes?: string[];
  /** Session title, when the harness named it. */
  title?: string;
}

export function clip(s: string, n: number): string {
  s = s.replace(/\s+$/g, "");
  return s.length > n ? s.slice(0, n - 1) + "…" : s;
}

/** How much of a tool's output a chat row carries. */
export const RESULT_CHARS = 4000;
/** The most of one output the core keeps for "Show All". */
export const FULL_CHARS = 2_000_000;
/** The most of all of one agent's outputs the core keeps: the oldest go first. */
const FULL_BUDGET = 8_000_000;

/** A tool row's output: its first RESULT_CHARS, the whole kept in `full` (by row id) when longer. */
export function toolOutput(full: Map<string, string>, id: string, text: string): { result: string; resultChars?: number } {
  const t = text.replace(/\s+$/g, "");
  if (t.length <= RESULT_CHARS) {
    full.delete(id);
    return { result: t, resultChars: undefined };
  }
  full.delete(id);
  full.set(id, t.slice(0, FULL_CHARS));
  let total = 0;
  for (const v of full.values()) total += v.length;
  for (const [k, v] of full) {
    if (total <= FULL_BUDGET || k === id) break;
    full.delete(k);
    total -= v.length;
  }
  return { result: clip(t, RESULT_CHARS), resultChars: t.length };
}

export function firstLine(s: string): string {
  const t = s.trim();
  const nl = t.indexOf("\n");
  return nl < 0 ? t : t.slice(0, nl);
}

/** A short human title for a tool call. */
const DIFF_MAX_LINES = 400;

/** Old and new text as diff lines (whole blocks: the CLIs send replaced spans, not line diffs). */
function replaceDiff(pairs: Array<{ old?: unknown; new?: unknown }>): string | undefined {
  const out: string[] = [];
  for (const p of pairs) {
    const o = typeof p.old === "string" ? p.old : "";
    const n = typeof p.new === "string" ? p.new : "";
    if (!o && !n) continue;
    if (out.length) out.push("@@");
    if (o) for (const l of o.split("\n")) out.push(`-${l}`);
    if (n) for (const l of n.split("\n")) out.push(`+${l}`);
  }
  return capDiff(out);
}

function capDiff(lines: string[]): string | undefined {
  if (!lines.length) return undefined;
  if (lines.length <= DIFF_MAX_LINES) return lines.join("\n");
  return [...lines.slice(0, DIFF_MAX_LINES), `@@ ${lines.length - DIFF_MAX_LINES} more lines`].join("\n");
}

/** A Codex apply_patch body as diff lines: file headers become "@@ path" lines. */
export function patchDiff(patch: string): string | undefined {
  const out: string[] = [];
  for (const l of patch.split("\n")) {
    const f = l.match(/^\*\*\* (Add|Update|Delete) File: (.+)$/);
    if (f) out.push(`@@ ${f[1] === "Update" ? "" : `${f[1]} `}${f[2]}`);
    else if (/^\*\*\* (Begin|End) Patch|^\*\*\* End of File/.test(l)) continue;
    else if (/^\*\*\* Move to: /.test(l)) out.push(`@@ → ${l.slice(13)}`);
    else if (l.startsWith("@@")) out.push(l.trim() === "@@" ? "@@" : l);
    else if (/^[-+ ]/.test(l)) out.push(l);
  }
  return capDiff(out);
}

export function toolTitle(name: string, input: any): { title: string; detail?: string; diff?: string } {
  const i = input ?? {};
  // Claude names it file_path, Pi path.
  const file = i.file_path ?? i.path;
  const base = (p: string) => (typeof p === "string" ? p.split("/").filter(Boolean).pop() ?? p : "");
  switch (name) {
    case "Bash":
    case "shell":
    case "exec_command":
    case "local_shell": {
      const cmd = Array.isArray(i.command) ? i.command.join(" ") : (i.command ?? i.cmd ?? "");
      return { title: i.description ? String(i.description) : clip(firstLine(String(cmd)), 80), detail: String(cmd) };
    }
    case "ExitPlanMode":
      // The plan itself (markdown): the prompt card shows it as a document.
      return { title: "Proposed a plan", detail: typeof i.plan === "string" ? clip(i.plan, 40_000) : undefined };
    case "AskUserQuestion": {
      const q = Array.isArray(i.questions) ? i.questions[0]?.question : i.question;
      return { title: q ? `Asked: ${clip(firstLine(String(q)), 80)}` : "Asked a question" };
    }
    case "Read":
      return { title: `Read ${base(file)}`, detail: file };
    case "Write":
      return { title: `Write ${base(file)}`, detail: file, diff: typeof i.content === "string" ? capDiff(i.content.split("\n").map((l: string) => `+${l}`)) : undefined };
    case "Edit":
    case "MultiEdit":
      {
        const pairs = Array.isArray(i.edits)
          ? i.edits.map((e: any) => ({ old: e.old_string ?? e.oldText, new: e.new_string ?? e.newText }))
          : [{ old: i.old_string ?? i.oldText, new: i.new_string ?? i.newText }];
        return { title: `Edit ${base(file)}`, detail: file, diff: replaceDiff(pairs) };
      }
    case "NotebookEdit":
      return { title: `Edit ${base(i.notebook_path)}`, detail: i.notebook_path };
    case "Grep":
      return { title: `Search “${clip(String(i.pattern ?? ""), 48)}”`, detail: i.path };
    case "Glob":
      return { title: `Find ${clip(String(i.pattern ?? ""), 60)}`, detail: i.path };
    case "WebFetch":
      return { title: `Fetch ${clip(String(i.url ?? ""), 60)}`, detail: i.prompt };
    case "WebSearch":
      return { title: `Search web “${clip(String(i.query ?? ""), 48)}”` };
    case "Task":
    case "Agent":
      return { title: `Agent · ${clip(String(i.description ?? i.subagent_type ?? "task"), 60)}`, detail: i.prompt };
    case "TodoWrite": {
      const todos = Array.isArray(i.todos) ? i.todos : [];
      const done = todos.filter((t: any) => t.status === "completed").length;
      return {
        title: `Update plan · ${done}/${todos.length}`,
        detail: todos.map((t: any) => `${t.status === "completed" ? "✓" : t.status === "in_progress" ? "▸" : "○"} ${t.content}`).join("\n"),
      };
    }
    case "apply_patch": {
      const files = String(i.input ?? i.patch ?? "")
        .split("\n")
        .filter((l: string) => /^\*\*\* (Add|Update|Delete) File: /.test(l))
        .map((l: string) => base(l.replace(/^\*\*\* \w+ File: /, "")));
      const patch = String(i.input ?? i.patch ?? "");
      return { title: files.length ? `Edit ${files.join(", ")}` : "Apply patch", detail: patch, diff: patchDiff(patch) };
    }
    default: {
      const s = JSON.stringify(i);
      return { title: name.replace(/^mcp__/, "").replace(/__/g, " · "), detail: s && s !== "{}" ? clip(s, 400) : undefined };
    }
  }
}

export function resultText(content: any): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content))
    return content
      .map((b) => (b?.type === "text" ? b.text : b?.type === "image" ? "[image]" : ""))
      .filter(Boolean)
      .join("\n");
  return "";
}
