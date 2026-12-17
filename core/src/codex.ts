// Codex rollout (~/.codex/sessions/YYYY/MM/DD/rollout-*-<id>.jsonl) → chat items.
import { execFile } from "node:child_process";
import { closeSync, existsSync, openSync, readdirSync, readFileSync, readSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { clip, toolOutput, toolTitle, type ChatItem, type ProjectionUpdate, type Usage } from "./chat.ts";
import type { Goal } from "./providers.ts";

export function codexSessionsDir(): string {
  return join(process.env.CODEX_HOME ?? join(homedir(), ".codex"), "sessions");
}

/** Up to `max` bytes from the start of a file, decoded as UTF-8. */
function readHead(path: string, max: number): string {
  const fd = openSync(path, "r");
  try {
    const buf = Buffer.alloc(max);
    const n = readSync(fd, buf, 0, buf.length, 0);
    return buf.subarray(0, n).toString("utf8");
  } finally {
    closeSync(fd);
  }
}

function readFirstLine(path: string): string {
  const s = readHead(path, 256 * 1024);
  const nl = s.indexOf("\n");
  return nl < 0 ? s : s.slice(0, nl);
}

function dayDirs(root: string, sinceMs: number): string[] {
  const out: string[] = [];
  const days = new Set<string>();
  for (const t of [sinceMs - 86400000, sinceMs, Date.now()]) {
    const d = new Date(t);
    const pad = (n: number) => String(n).padStart(2, "0");
    days.add(join(String(d.getFullYear()), pad(d.getMonth() + 1), pad(d.getDate())));
    // Local and UTC dates can differ.
    days.add(join(String(d.getUTCFullYear()), pad(d.getUTCMonth() + 1), pad(d.getUTCDate())));
  }
  for (const d of days) {
    const p = join(root, d);
    if (existsSync(p)) out.push(p);
  }
  return out;
}

export function codexIdFromPath(p: string): string | undefined {
  const m = p.match(/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl$/);
  return m?.[1];
}

/** Find the rollout a Codex started in `cwd` after `sinceMs` wrote, skipping ids already claimed. */
/** The oldest unclaimed rollout for `cwd` started since `sinceMs`; with `contains`, only one whose
 * text includes that exact message (as Codex writes it, JSON-escaped). */
export function discoverCodexRollout(cwd: string, sinceMs: number, claimed: Set<string>, contains?: string): string | undefined {
  let real = cwd;
  try {
    real = realpathSync(cwd);
  } catch {}
  const candidates: Array<{ path: string; mtime: number }> = [];
  for (const dir of dayDirs(codexSessionsDir(), sinceMs)) {
    for (const f of readdirSync(dir)) {
      if (!f.endsWith(".jsonl")) continue;
      const p = join(dir, f);
      const id = codexIdFromPath(p);
      if (!id || claimed.has(id)) continue;
      const st = statSync(p);
      if (st.birthtimeMs < sinceMs - 3000) continue;
      candidates.push({ path: p, mtime: st.birthtimeMs });
    }
  }
  candidates.sort((a, b) => a.mtime - b.mtime);
  for (const c of candidates) {
    try {
      const meta = JSON.parse(readFirstLine(c.path));
      const mcwd = meta?.payload?.cwd;
      if (meta?.type !== "session_meta" || (mcwd !== cwd && mcwd !== real)) continue;
      if (contains === undefined || readHead(c.path, 1 << 20).includes(JSON.stringify(contains).slice(1, -1))) return c.path;
    } catch {}
  }
  return undefined;
}

/** The rollout a running Codex process has open, by its pid (lsof): its path, undefined when none
 * is open, or null when lsof itself could not run. */
/** FileChange.changes: an object keyed by path (or, defensively, a list with `path`). */
function fileChanges(raw: unknown): Array<{ path: string; type?: string; content?: string; diff?: string }> {
  if (Array.isArray(raw)) return raw.map((c: any) => ({ path: String(c?.path ?? ""), type: c?.type, content: c?.content, diff: c?.unified_diff ?? c?.diff }));
  if (raw && typeof raw === "object")
    return Object.entries(raw as Record<string, any>).map(([path, c]) => ({ path, type: c?.type, content: c?.content, diff: c?.unified_diff ?? c?.diff }));
  return [];
}

function changesDiff(changes: ReturnType<typeof fileChanges>): string | undefined {
  const lines: string[] = [];
  for (const c of changes) {
    lines.push(`@@ ${c.type === "add" ? "Add " : c.type === "delete" ? "Delete " : ""}${c.path}`);
    if (typeof c.diff === "string") lines.push(...c.diff.split("\n").filter((l) => /^[-+ ]|^@@/.test(l) && !/^(---|\+\+\+) /.test(l)));
    else if (typeof c.content === "string") {
      const sign = c.type === "delete" ? "-" : "+";
      lines.push(...c.content.replace(/\n$/, "").split("\n").map((l) => sign + l));
    }
  }
  return lines.length > changes.length ? lines.slice(0, 400).join("\n") : undefined;
}

export function codexOpenRollout(pid: number): Promise<string | undefined | null> {
  return new Promise((resolve) => {
    execFile("/usr/sbin/lsof", ["-p", String(pid), "-Fn"], { timeout: 3000 }, (err, out) => {
      // lsof exits 1 when it lists nothing for a live pid; a missing binary or a timeout is a failure.
      if (err && (err as NodeJS.ErrnoException).code === "ENOENT") return resolve(null);
      if (err && (err as any).killed) return resolve(null);
      const hit = String(out ?? "")
        .split("\n")
        .filter((l) => l.startsWith("n") && /\/sessions\/.*rollout-.*\.jsonl$/.test(l))
        .map((l) => l.slice(1));
      resolve(hit.at(-1));
    });
  });
}

/** A forked Codex thread's rollout holds only its own lines; its `session_meta` names the parent
 * and where it forked (`forked_from_ordinal_exclusive`). This returns the parent's lines before
 * that point (its own parents' first), without their session_meta lines, so the fork's chat
 * shows the conversation it carries on. Empty for a line that isn't a fork's session_meta. */
export function codexForkPrefix(line: string, depth = 0): string[] {
  if (depth > 8 || !line.includes('"forked_from_id"')) return [];
  let meta: any;
  try {
    meta = JSON.parse(line);
  } catch {
    return [];
  }
  const parent = meta?.type === "session_meta" ? meta.payload?.forked_from_id : undefined;
  if (typeof parent !== "string") return [];
  const path = codexRolloutPath(parent);
  if (!path) return [];
  const upTo = Number(meta.payload.forked_from_ordinal_exclusive);
  // Only the part the fork took (Codex records where it ends): no need to read past it, and a
  // huge parent never becomes one string.
  const end = Number(meta.payload.history_base?.end_byte_offset);
  let text: string;
  if (Number.isFinite(end) && end > 0) {
    const fd = openSync(path, "r");
    try {
      const buf = Buffer.alloc(Math.min(end, 256 << 20));
      text = buf.subarray(0, readSync(fd, buf, 0, buf.length, 0)).toString("utf8");
    } finally {
      closeSync(fd);
    }
  } else text = readFileSync(path, "utf8");
  const out: string[] = [];
  let i = 0;
  for (const l of text.split("\n")) {
    if (!l) continue;
    let ordinal = i++;
    try {
      const j = JSON.parse(l);
      if (typeof j.ordinal === "number") ordinal = j.ordinal;
      if (j.type === "session_meta") {
        out.push(...codexForkPrefix(l, depth + 1));
        continue;
      }
    } catch {
      continue;
    }
    if (Number.isFinite(upTo) && ordinal >= upTo) break;
    out.push(l);
  }
  return out;
}

export function codexRolloutPath(id: string): string | undefined {
  const root = codexSessionsDir();
  if (!existsSync(root)) return undefined;
  // Newest first: walk years/months/days descending.
  const desc = (p: string) => (existsSync(p) ? readdirSync(p).sort().reverse() : []);
  for (const y of desc(root))
    for (const m of desc(join(root, y)))
      for (const d of desc(join(root, y, m)))
        for (const f of readdirSync(join(root, y, m, d)))
          if (f.endsWith(`${id}.jsonl`)) return join(root, y, m, d, f);
  return undefined;
}

const HIDDEN_USER = ["<environment_context>", "<user_instructions>", "# AGENTS.md", "<permissions", "<skills_instructions>", "<turn_aborted>"];

/** Extract the shell command from Codex's JS `exec` tool input. */
export function execCommand(input: string): string | undefined {
  const m = input.match(/(?:cmd|command)\s*:\s*"((?:[^"\\]|\\.)*)"/) ?? input.match(/(?:cmd|command)\s*:\s*`([^`]*)`/);
  if (!m) return undefined;
  try {
    return JSON.parse(`"${m[1]}"`);
  } catch {
    return m[1];
  }
}

export type CodexTurnState = "working" | "done" | "idle" | "error";

export class CodexProjector {
  full = new Map<string, string>();
  /** How full the context is after the latest reply. */
  usage?: Usage;
  private tools = new Map<string, Extract<ChatItem, { kind: "tool" }>>();
  private seenUser = new Set<string>();
  // `exec` tool rows by the command they ran, and CommandExecution ids merged into them.
  private execByCmd = new Map<string, string>();
  private commandRow = new Map<string, string>();
  title?: string;
  turnState?: CodexTurnState;
  sessionId?: string;
  /** The thread's goal (/goal): from its goal events, achieved when the agent marks it complete
   * (shown until the next message), none once the user clears it. */
  goal?: Goal;
  private goalCalls = new Set<string>();
  private n = 0;
  private model?: string;

  push(line: string): ProjectionUpdate {
    let o: any;
    try {
      o = JSON.parse(line);
    } catch {
      return { upserts: [] };
    }
    const upserts: ChatItem[] = [];
    const ts: string | undefined = o.timestamp;
    const p = o.payload ?? {};
    this.n++;
    if (o.type === "turn_context" && typeof p.model === "string") {
      this.model = p.model;
      if (this.usage) this.usage = { ...this.usage, model: p.model };
    }
    if (o.type === "session_meta") {
      this.sessionId = p.id ?? p.session_id;
    } else if (o.type === "event_msg") {
      if (p.type === "token_count" && p.info?.last_token_usage) {
        const last = p.info.last_token_usage;
        const context = last.total_tokens ?? (last.input_tokens ?? 0) + (last.output_tokens ?? 0);
        // The running total: its input counts the cached part too.
        const tot = p.info.total_token_usage ?? {};
        const cached = tot.cached_input_tokens ?? 0;
        const totals = { input: Math.max(0, (tot.input_tokens ?? 0) - cached), cached, output: tot.output_tokens ?? 0 };
        if (context > 0) this.usage = { context, window: p.info.model_context_window || undefined, ...(this.model ? { model: this.model } : {}), ...(p.info.total_token_usage ? totals : {}) };
      }
      if (p.type === "task_started") this.turnState = "working";
      else if (p.type === "task_complete") this.turnState = "done";
      else if (p.type === "turn_aborted") {
        this.turnState = "idle";
        upserts.push({ id: `abort:${this.n}`, kind: "system", text: "Interrupted", tone: "warn", ts });
        for (const t of this.tools.values())
          if (t.status === "running") {
            t.status = "error";
            t.result = "Interrupted";
            upserts.push({ ...t });
          }
      } else if (p.type === "error" || p.type === "stream_error") {
        upserts.push({ id: `err:${this.n}`, kind: "system", text: clip(String(p.message ?? "Error"), 400), tone: "error", ts });
      } else if (p.type === "thread_goal_updated" && typeof p.goal?.objective === "string") {
        const st = String(p.goal.status ?? "");
        const status = st === "active" ? "active" : st === "paused" ? "paused" : /^(complete|completed|achieved)$/.test(st) ? "achieved" : undefined;
        if (status) this.goal = { text: p.goal.objective, status };
      } else if (p.type === "thread_name_updated" || p.type === "thread_renamed") {
        if (p.name || p.thread_name) this.title = String(p.name ?? p.thread_name);
      } else if (p.type === "item_completed") {
        const it = p.item ?? {};
        if (it.type === "UserMessage") {
          const text = (it.content ?? [])
            .filter((b: any) => b.type === "text")
            .map((b: any) => b.text)
            .join("\n")
            // Codex writes "[Image #1]" where an attached image sits; the bubble counts them instead.
            .replace(/\[Image #\d+\] ?/g, "")
            .trim();
          const imageBlocks = (it.content ?? []).filter((b: any) => /image/i.test(b.type));
          const images = imageBlocks.length;
          const imagePaths = imageBlocks.map((b: any) => b.path).filter((p: unknown): p is string => typeof p === "string" && existsSync(p));
          if ((text || images) && !HIDDEN_USER.some((h) => text.startsWith(h))) {
            this.seenUser.add(text);
            if (this.goal?.status === "achieved") this.goal = undefined;
            upserts.push({ id: it.id ?? `u:${this.n}`, kind: "user", text, ts, images: images || undefined, imagePaths: imagePaths.length ? imagePaths : undefined });
            if (!this.title) this.title = clip(text.split("\n")[0], 60);
          }
        } else if (it.type === "Reasoning") {
          const text = (it.summary_text ?? []).join("\n").trim();
          if (text) upserts.push({ id: it.id ?? `r:${this.n}`, kind: "thinking", text, ts });
        } else if (it.type === "CommandExecution") {
          const cmd = Array.isArray(it.command) ? it.command[it.command.length - 1] : String(it.command ?? "");
          const done = it.status !== "in_progress";
          const failed = typeof it.exit_code === "number" && it.exit_code !== 0;
          // The same command already shows as the `exec` tool call that ran it: update that row.
          const execId = this.execByCmd.get(cmd.trim());
          if (execId) {
            this.execByCmd.delete(cmd.trim());
            this.commandRow.set(it.id ?? "", execId);
            this.tools.delete(execId);
          }
          const rowId = (it.id && this.commandRow.get(it.id)) ?? execId ?? it.id ?? `c:${this.n}`;
          upserts.push({
            id: rowId,
            kind: "tool",
            name: "shell",
            title: clip(cmd.split("\n")[0], 80),
            detail: cmd,
            status: !done ? "running" : failed ? "error" : "done",
            ...(it.aggregated_output ? toolOutput(this.full, rowId, String(it.aggregated_output)) : {}),
            ts,
          });
        } else if (it.type === "FileChange") {
          // Same id as the apply_patch call it completes: keep that row's patch, settle its status.
          const id = it.id ?? `f:${this.n}`;
          const changes = fileChanges(it.changes);
          const prior = this.tools.get(id);
          const files = changes.map((c) => c.path.split("/").pop()).filter(Boolean);
          const item: Extract<ChatItem, { kind: "tool" }> = {
            ...(prior ?? { id, kind: "tool", name: "apply_patch", title: "", ts }),
            title: files.length ? `Edit ${files.join(", ")}` : prior?.title || "Edit files",
            diff: prior?.diff ?? changesDiff(changes),
            status: it.status === "failed" ? "error" : "done",
            ...(it.stderr ? toolOutput(this.full, id, String(it.stderr)) : {}),
          };
          this.tools.delete(id);
          upserts.push(item);
        } else if (it.type === "WebSearch") {
          upserts.push({ id: it.id ?? `w:${this.n}`, kind: "tool", name: "WebSearch", title: `Search web “${clip(String(it.query ?? ""), 48)}”`, status: "done", ts });
        }
      }
    } else if (o.type === "response_item") {
      if (p.type === "message" && p.role === "user") {
        // Codex's note to the model of what the user did to the goal; its clear has no event.
        const text = (p.content ?? []).map((b: any) => b?.text ?? "").join("\n");
        if (/^<codex_internal_context source="user_goal">/.test(text) && /User cleared the goal\./.test(text)) this.goal = undefined;
      } else if (p.type === "message" && p.role === "assistant") {
        const text = (p.content ?? [])
          .filter((b: any) => b.type === "output_text")
          .map((b: any) => b.text)
          .join("\n")
          .trim();
        if (text) upserts.push({ id: p.id ?? `a:${this.n}`, kind: "assistant", text, ts });
      } else if (p.type === "function_call" || p.type === "custom_tool_call" || p.type === "local_shell_call") {
        let input: any = p.input ?? p.arguments ?? p.action;
        if (typeof input === "string" && p.type === "function_call") {
          try {
            input = JSON.parse(input);
          } catch {}
        }
        let title: string;
        let detail: string | undefined;
        let diff: string | undefined;
        if (p.name === "exec" && typeof input === "string") {
          const cmd = execCommand(input);
          title = cmd ? clip(cmd.split("\n")[0], 80) : "Run script";
          detail = cmd ?? input;
        } else if (p.type === "local_shell_call") {
          const cmd = Array.isArray(input?.command) ? input.command.join(" ") : "";
          title = clip(cmd, 80);
          detail = cmd;
        } else {
          const name = p.namespace ? `${p.namespace}__${p.name}` : p.name;
          // apply_patch is a custom tool: its input is the patch text itself.
          ({ title, detail, diff } = toolTitle(name ?? "tool", typeof input === "string" ? { input } : input));
          if (input?.title) title = String(input.title);
        }
        const item: Extract<ChatItem, { kind: "tool" }> = {
          id: p.call_id ?? p.id ?? `t:${this.n}`,
          kind: "tool",
          name: p.name ?? "tool",
          title,
          detail,
          diff,
          status: "running",
          ts,
        };
        this.tools.set(item.id, item);
        if (p.name === "update_goal") this.goalCalls.add(item.id);
        if (p.name === "exec" && detail) this.execByCmd.set(detail.trim(), item.id);
        upserts.push({ ...item });
      } else if (p.type === "function_call_output" || p.type === "custom_tool_call_output") {
        // The agent marked the goal complete: Codex writes no goal event for that.
        if (this.goalCalls.delete(p.call_id) && typeof p.output === "string") {
          try {
            const g = JSON.parse(p.output)?.goal;
            if (g?.status === "complete" && typeof g.objective === "string") this.goal = { text: g.objective, status: "achieved" };
          } catch {}
        }
        const t = this.tools.get(p.call_id);
        if (t) {
          const out = Array.isArray(p.output)
            ? p.output.map((b: any) => b.text ?? "").join("\n")
            : typeof p.output === "string"
              ? p.output
              : (p.output?.content ?? JSON.stringify(p.output ?? ""));
          t.status = /exit(?:ed with)? code:? [1-9]|"exit_code":\s*[1-9]|"success":\s*false/i.test(String(out).slice(0, 300)) ? "error" : "done";
          Object.assign(t, toolOutput(this.full, t.id, String(out)));
          upserts.push({ ...t });
        }
      }
    }
    return { upserts, title: this.title };
  }
}
