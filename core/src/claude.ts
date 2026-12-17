// Claude Code transcript (~/.claude/projects/<slug>/<session>.jsonl) → chat items.
import { existsSync, readdirSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { clip, toolOutput, resultText, toolTitle, type ChatItem, type ProjectionUpdate, type Usage } from "./chat.ts";
import { inlineImage } from "./images.ts";
import type { Goal } from "./providers.ts";

export function claudeProjectsDir(): string {
  return join(process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), ".claude"), "projects");
}

export function claudeSlug(cwd: string): string {
  let real = cwd;
  try {
    real = realpathSync(cwd);
  } catch {}
  return real.replace(/[^a-zA-Z0-9]/g, "-");
}

/** Where Claude Code writes this session's transcript (it may not exist yet). */
export function claudeTranscriptPath(cwd: string, sessionId: string): string {
  const direct = join(claudeProjectsDir(), claudeSlug(cwd), `${sessionId}.jsonl`);
  if (existsSync(direct)) return direct;
  try {
    for (const d of readdirSync(claudeProjectsDir())) {
      const p = join(claudeProjectsDir(), d, `${sessionId}.jsonl`);
      if (existsSync(p)) return p;
    }
  } catch {}
  return direct;
}

const HIDDEN_USER_PREFIXES = [
  "<local-command-stdout>",
  "<local-command-stderr>",
  "<local-command-caveat>",
  "<system-reminder>",
  "<bash-stdout>",
  "<bash-stderr>",
  "Caveat:",
];

function tagValue(s: string, tag: string): string | undefined {
  const m = s.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`));
  return m ? m[1].trim() : undefined;
}

/**
 * Stateful projector: feed it transcript lines in order; it returns the items
 * each line created or changed. Assistant entries that share one API message
 * id are separate lines (one per content block), so blocks are keyed by the
 * entry uuid + block index.
 */
/** A message the user typed (not a tool's result, not Claude's own note). */
function isPrompt(o: any): boolean {
  if (o.type !== "user" || o.isMeta) return false;
  const c = o.message?.content;
  return typeof c === "string" || (Array.isArray(c) && !c.some((b: any) => b?.type === "tool_result"));
}

export class ClaudeProjector {
  full = new Map<string, string>();
  /** Agent calls whose sub-agent runs in the background: the core settles their rows. */
  background = new Set<string>();
  /** How full the context is after the latest reply. */
  usage?: Usage;
  private tallied = new Map<string, { input: number; cached: number; output: number }>();
  private totals = { input: 0, cached: 0, output: 0 };
  private tools = new Map<string, Extract<ChatItem, { kind: "tool" }>>();
  private commands = new Map<string, Extract<ChatItem, { kind: "command" }>>();
  private lastCommand?: Extract<ChatItem, { kind: "command" }>;
  title?: string;
  /** The goal /goal set: active until Claude's Stop hook finds it met (achieved, shown until the
   * next message) or /goal clear takes it away. */
  goal?: Goal;
  /** The main thread's lines in order, each with the items it first made: a prompt whose parent is
   * an earlier line (Claude Code's /rewind) drops what came after that line. */
  private chain: { uuid: string; items: string[] }[] = [];
  private seen = new Set<string>();
  private prompts = new Set<string>();

  push(line: string): ProjectionUpdate {
    let o: any;
    try {
      o = JSON.parse(line);
    } catch {
      return { upserts: [] };
    }
    const main = typeof o?.uuid === "string" && !o.isSidechain;
    let removes: string[] | undefined;
    // (Claude writes parentUuid on every line, null at the start; a line without it says nothing.)
    if (main && "parentUuid" in o && isPrompt(o) && this.chain.length && o.parentUuid !== this.chain[this.chain.length - 1]!.uuid) {
      const at = o.parentUuid == null ? -1 : this.chain.findIndex((c) => c.uuid === o.parentUuid);
      if (o.parentUuid == null || at >= 0) {
        const dropped = this.chain.slice(at + 1).flatMap((c) => c.items);
        // Only a real rewind: it goes back before a message the user sent, never just a line or two.
        if (dropped.some((id) => this.prompts.has(id))) {
          removes = dropped;
          this.chain = this.chain.slice(0, at + 1);
          for (const id of dropped) {
            this.seen.delete(id);
            this.prompts.delete(id);
            this.tools.delete(id);
          }
        }
      }
    }
    const upd = this.project(o);
    if (main) {
      const fresh = upd.upserts.filter((u) => !this.seen.has(u.id)).map((u) => u.id);
      for (const id of fresh) this.seen.add(id);
      for (const u of upd.upserts) if (u.kind === "user") this.prompts.add(u.id);
      if (this.goal?.status === "achieved" && upd.upserts.some((u) => u.kind === "user")) this.goal = undefined;
      this.chain.push({ uuid: o.uuid, items: fresh });
    }
    return removes ? { ...upd, removes } : upd;
  }

  private project(o: any): ProjectionUpdate {
    const upserts: ChatItem[] = [];
    const ts: string | undefined = o.timestamp;
    const u = o.type === "assistant" && !o.isSidechain ? o.message?.usage : undefined;
    if (u) {
      const context = (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.output_tokens ?? 0);
      const model = typeof o.message?.model === "string" && !o.message.model.startsWith("<") ? o.message.model : this.usage?.model;
      // Each content block's line repeats its message's usage: count a message once, at its latest.
      const t = { input: (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0), cached: u.cache_read_input_tokens ?? 0, output: u.output_tokens ?? 0 };
      const key = String(o.message?.id ?? o.uuid ?? this.tallied.size);
      const was = this.tallied.get(key);
      this.tallied.set(key, t);
      for (const k of ["input", "cached", "output"] as const) this.totals[k] += t[k] - (was?.[k] ?? 0);
      if (context > 0) this.usage = { context, ...(model ? { model } : {}), ...this.totals };
      else if (this.usage) this.usage = { ...this.usage, ...this.totals };
    }
    switch (o.type) {
      case "user": {
        if (o.isMeta || o.isSidechain) break;
        const c = o.message?.content;
        if (typeof c === "string") {
          this.userText(o.uuid, c, ts, upserts, 0);
        } else if (Array.isArray(c)) {
          let images = 0;
          const paths: string[] = [];
          const texts: string[] = [];
          for (const b of c) {
            if (b?.type === "tool_result") {
              const t = this.tools.get(b.tool_use_id);
              if (t) {
                const text = resultText(b.content);
                if (!b.is_error && /^Async agent launched/.test(text)) {
                  // A background sub-agent: the row runs on (the core follows the sub-agent's own
                  // transcript) and its internal launch note is not output.
                  this.background.add(t.id);
                  continue;
                }
                t.status = b.is_error ? "error" : "done";
                Object.assign(t, toolOutput(this.full, t.id, text));
                upserts.push({ ...t });
              }
            } else if (b?.type === "text") texts.push(b.text);
            else if (b?.type === "image") {
              images++;
              const path = inlineImage(b.source?.media_type, b.source?.data);
              if (path) paths.push(path);
            }
          }
          if (texts.length || images) this.userText(o.uuid, texts.join("\n"), ts, upserts, images, paths);
        }
        break;
      }
      case "attachment": {
        const at = o.attachment;
        // /goal's state: set (not met, a sentinel), achieved (met, with the hook's reason), or
        // cleared (met, a sentinel without a reason).
        if (!o.isSidechain && at?.type === "goal_status" && typeof at.condition === "string") {
          if (!at.met) this.goal = { text: at.condition, status: "active" };
          else if (at.sentinel && at.reason == null) this.goal = undefined;
          else this.goal = { text: at.condition, status: "achieved" };
          break;
        }
        // A message typed while Claude was working: it waits in Claude's queue.
        if (o.isSidechain || at?.type !== "queued_command" || typeof at.prompt !== "string") break;
        if (at.commandMode && at.commandMode !== "prompt") break;
        this.userText(at.source_uuid ?? o.uuid, at.prompt, ts, upserts, 0);
        break;
      }
      case "assistant": {
        if (o.isSidechain) break;
        const c = o.message?.content;
        if (!Array.isArray(c)) break;
        c.forEach((b: any, i: number) => {
          const id = `${o.uuid}:${i}`;
          if (b?.type === "text" && b.text?.trim()) {
            if (b.text.trim() === "No response requested.") return;
            upserts.push({ id, kind: "assistant", text: b.text, ts });
          } else if (b?.type === "thinking" && b.thinking?.trim()) {
            upserts.push({ id, kind: "thinking", text: b.thinking, ts });
          } else if (b?.type === "tool_use") {
            const { title, detail, diff } = toolTitle(b.name, b.input);
            const item: Extract<ChatItem, { kind: "tool" }> = {
              id: b.id ?? id,
              kind: "tool",
              name: b.name,
              title,
              detail,
              diff,
              status: "running",
              ts,
            };
            this.tools.set(item.id, item);
            upserts.push({ ...item });
          }
        });
        if (o.isApiErrorMessage || o.error) {
          upserts.push({ id: `${o.uuid}:err`, kind: "system", text: String(o.error ?? "API error"), tone: "error", ts });
        }
        break;
      }
      case "system": {
        if (o.subtype === "local_command" && typeof o.content === "string") {
          const name = tagValue(o.content, "command-name");
          const out = tagValue(o.content, "local-command-stdout");
          if (name) {
            const args = tagValue(o.content, "command-args");
            const cmd: Extract<ChatItem, { kind: "command" }> = {
              id: o.uuid,
              kind: "command",
              text: args ? `${name} ${args}` : name,
              ts,
            };
            this.commands.set(cmd.id, cmd);
            this.lastCommand = cmd;
            upserts.push({ ...cmd });
          } else if (out != null && this.lastCommand) {
            this.lastCommand.output = clip(out, 2000);
            upserts.push({ ...this.lastCommand });
          }
        } else if (o.subtype === "compact_boundary") {
          upserts.push({ id: o.uuid, kind: "system", text: "Conversation compacted", tone: "info", ts });
        } else if (o.level === "error" && typeof o.content === "string") {
          upserts.push({ id: o.uuid, kind: "system", text: clip(o.content, 400), tone: "error", ts });
        }
        break;
      }
      case "ai-title":
      case "custom-title": {
        const t = o.title ?? o.aiTitle ?? o.customTitle;
        if (typeof t === "string" && t.trim()) this.title = t.trim();
        break;
      }
      case "summary": {
        if (typeof o.summary === "string" && !this.title) this.title = o.summary;
        break;
      }
    }
    return { upserts, title: this.title };
  }

  private userText(uuid: string, text: string, ts: string | undefined, out: ChatItem[], images: number, paths: string[] = []) {
    const t = text.trim();
    if (!t && !images) return;
    if (HIDDEN_USER_PREFIXES.some((p) => t.startsWith(p))) {
      const stdout = tagValue(t, "local-command-stdout");
      if (stdout != null && this.lastCommand) {
        this.lastCommand.output = clip(stdout, 2000);
        out.push({ ...this.lastCommand });
      }
      return;
    }
    if (t.startsWith("<command-name>") || t.startsWith("<command-message>")) {
      const name = tagValue(t, "command-name") ?? "";
      const args = tagValue(t, "command-args");
      const cmd: Extract<ChatItem, { kind: "command" }> = { id: uuid, kind: "command", text: args ? `${name} ${args}` : name, ts };
      this.lastCommand = cmd;
      out.push({ ...cmd });
      return;
    }
    if (t.startsWith("[Request interrupted by user")) {
      out.push({ id: uuid, kind: "system", text: "Interrupted", tone: "warn", ts });
      // Running tools of an interrupted turn never get results.
      for (const tool of this.tools.values()) {
        // A background sub-agent outlives its parent's turn.
        if (tool.status === "running" && !this.background.has(tool.id)) {
          tool.status = "error";
          tool.result = "Interrupted";
          out.push({ ...tool });
        }
      }
      return;
    }
    // Claude writes "[Image #1]" where a pasted image sits; the thumbnails show it instead.
    const shown = images ? t.replace(/\[Image #\d+\] ?/g, "").trim() : t;
    out.push({ id: uuid, kind: "user", text: shown, ts, images: images || undefined, imagePaths: paths.length ? paths : undefined });
  }
}
