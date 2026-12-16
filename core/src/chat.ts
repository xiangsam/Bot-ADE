// Normalized chat model shared by all harness projectors.

export type ChatItem =
  | { id: string; kind: "user"; text: string; ts?: string; images?: number }
  | { id: string; kind: "assistant"; text: string; ts?: string }
  | { id: string; kind: "thinking"; text: string; ts?: string }
  | {
      id: string;
      kind: "tool";
      name: string;
      title: string;
      detail?: string;
      status: "running" | "done" | "error";
      result?: string;
      ts?: string;
    }
  | { id: string; kind: "system"; text: string; tone?: "info" | "warn" | "error"; ts?: string }
  | { id: string; kind: "command"; text: string; output?: string; ts?: string };

export interface ProjectionUpdate {
  /** Items added or changed, in timeline order. */
  upserts: ChatItem[];
  /** Session title, when the harness named it. */
  title?: string;
}

export function clip(s: string, n: number): string {
  s = s.replace(/\s+$/g, "");
  return s.length > n ? s.slice(0, n - 1) + "…" : s;
}

export function firstLine(s: string): string {
  const t = s.trim();
  const nl = t.indexOf("\n");
  return nl < 0 ? t : t.slice(0, nl);
}

/** A short human title for a tool call. */
export function toolTitle(name: string, input: any): { title: string; detail?: string } {
  const i = input ?? {};
  const base = (p: string) => (typeof p === "string" ? p.split("/").filter(Boolean).pop() ?? p : "");
  switch (name) {
    case "Bash":
    case "shell":
    case "exec_command":
    case "local_shell": {
      const cmd = Array.isArray(i.command) ? i.command.join(" ") : (i.command ?? i.cmd ?? "");
      return { title: i.description ? String(i.description) : clip(firstLine(String(cmd)), 80), detail: String(cmd) };
    }
    case "Read":
      return { title: `Read ${base(i.file_path)}`, detail: i.file_path };
    case "Write":
      return { title: `Write ${base(i.file_path)}`, detail: i.file_path };
    case "Edit":
    case "MultiEdit":
      return { title: `Edit ${base(i.file_path)}`, detail: i.file_path };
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
      return { title: files.length ? `Edit ${files.join(", ")}` : "Apply patch", detail: String(i.input ?? "") };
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
