// Pi session (~/.pi/agent/sessions/--<cwd>--/<ts>_<id>.jsonl) → chat items.
import { execFile } from "node:child_process";
import { existsSync, readdirSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { clip, resultText, toolTitle, type ChatItem, type ProjectionUpdate } from "./chat.ts";

export function piSessionsDir(): string {
  return join(process.env.PI_CODING_AGENT_DIR ?? join(homedir(), ".pi", "agent"), "sessions");
}

export function piSlug(cwd: string): string {
  let real = cwd;
  try {
    real = realpathSync(cwd);
  } catch {}
  return `--${real.replace(/^[/\\]/, "").replace(/[/\\:]/g, "-")}--`;
}

const run = (cmd: string, args: string[]) =>
  new Promise<string>((resolve) => execFile(cmd, args, { timeout: 3000 }, (_e, out) => resolve(String(out ?? ""))));

/** Is any Pi other than `ownPid` running in `cwd`? Then a new session file there may be its. */
export async function otherPiInFolder(cwd: string, ownPid: number | undefined): Promise<boolean> {
  let real = cwd;
  try {
    real = realpathSync(cwd);
  } catch {}
  const pids = (await run("/bin/ps", ["-axo", "pid=,args="]))
    .split("\n")
    .map((l) => l.trim().match(/^(\d+)\s+(.*)$/))
    .filter((m): m is RegExpMatchArray => !!m && /(^|\/)pi(\s|$)/.test(m[2]))
    .map((m) => Number(m[1]))
    .filter((pid) => pid !== ownPid);
  for (const pid of pids) {
    const out = await run("/usr/sbin/lsof", ["-a", "-d", "cwd", "-p", String(pid), "-Fn"]);
    const dir = out.split("\n").find((l) => l.startsWith("n"))?.slice(1);
    if (dir === real || dir === cwd) return true;
  }
  return false;
}

/** A session file in the same folder that is newer than `current` and nobody claims: Pi's /new, /fork or /resume. */
export function piNewerSession(current: string, claimed: Set<string>, bornAfterMs = 0): { path: string; id: string } | undefined {
  const dir = current.slice(0, current.lastIndexOf("/"));
  let since = 0;
  try {
    since = statSync(current).mtimeMs;
  } catch {
    return undefined;
  }
  let best: { path: string; id: string; mtime: number } | undefined;
  for (const f of readdirSync(dir)) {
    const m = f.match(/_([0-9a-f-]{36})\.jsonl$/);
    if (!m || claimed.has(m[1])) continue;
    const p = join(dir, f);
    if (p === current) continue;
    const st = statSync(p);
    if (st.birthtimeMs < bornAfterMs) continue;
    if (st.mtimeMs > since && (!best || st.mtimeMs > best.mtime)) best = { path: p, id: m[1], mtime: st.mtimeMs };
  }
  return best && { path: best.path, id: best.id };
}

export function piSessionPath(cwd: string, sessionId: string): string | undefined {
  const root = piSessionsDir();
  const dirs = [piSlug(cwd)];
  try {
    for (const d of readdirSync(root)) if (!dirs.includes(d)) dirs.push(d);
  } catch {
    return undefined;
  }
  for (const d of dirs) {
    const p = join(root, d);
    if (!existsSync(p)) continue;
    for (const f of readdirSync(p)) if (f.endsWith(`_${sessionId}.jsonl`)) return join(p, f);
  }
  return undefined;
}

// Pi's built-in tool names are lowercase; map them to the shared titles.
const PI_TOOL: Record<string, string> = { bash: "Bash", read: "Read", write: "Write", edit: "Edit", grep: "Grep", find: "Glob", ls: "Glob" };

export class PiProjector {
  private tools = new Map<string, Extract<ChatItem, { kind: "tool" }>>();
  title?: string;
  turnState?: "working" | "done";

  push(line: string): ProjectionUpdate {
    let o: any;
    try {
      o = JSON.parse(line);
    } catch {
      return { upserts: [] };
    }
    const upserts: ChatItem[] = [];
    const ts: string | undefined = o.timestamp;
    if (o.type === "session_info" || o.type === "session_name") {
      if (o.name) this.title = String(o.name);
    }
    if (o.type !== "message") return { upserts, title: this.title };
    const m = o.message ?? {};
    if (m.role === "user") {
      const c = m.content;
      const text = typeof c === "string" ? c : (c ?? []).filter((b: any) => b.type === "text").map((b: any) => b.text).join("\n");
      const images = Array.isArray(c) ? c.filter((b: any) => b.type === "image").length : 0;
      if (text.trim() || images) {
        upserts.push({ id: o.id, kind: "user", text: text.trim(), ts, images: images || undefined });
        if (!this.title) this.title = clip(text.trim().split("\n")[0], 60);
      }
      this.turnState = "working";
    } else if (m.role === "assistant") {
      (m.content ?? []).forEach((b: any, i: number) => {
        const id = `${o.id}:${i}`;
        if (b.type === "text" && b.text?.trim()) upserts.push({ id, kind: "assistant", text: b.text, ts });
        else if (b.type === "thinking" && b.thinking?.trim()) upserts.push({ id, kind: "thinking", text: b.thinking, ts });
        else if (b.type === "toolCall") {
          const { title, detail } = toolTitle(PI_TOOL[b.name] ?? b.name, b.arguments);
          const item: Extract<ChatItem, { kind: "tool" }> = { id: b.id ?? id, kind: "tool", name: b.name, title, detail, status: "running", ts };
          this.tools.set(item.id, item);
          upserts.push({ ...item });
        }
      });
      if (m.stopReason === "error" || m.errorMessage) {
        upserts.push({ id: `${o.id}:err`, kind: "system", text: clip(String(m.errorMessage ?? "Error"), 400), tone: "error", ts });
      }
      if (m.stopReason === "aborted") upserts.push({ id: `${o.id}:abort`, kind: "system", text: "Interrupted", tone: "warn", ts });
      this.turnState = m.stopReason === "toolUse" ? "working" : "done";
    } else if (m.role === "toolResult") {
      const t = this.tools.get(m.toolCallId);
      if (t) {
        t.status = m.isError ? "error" : "done";
        t.result = clip(resultText(m.content), 4000);
        upserts.push({ ...t });
      }
    } else if (m.role === "bashExecution") {
      upserts.push({
        id: o.id,
        kind: "tool",
        name: "bash",
        title: clip(String(m.command ?? ""), 80),
        detail: m.command,
        status: m.exitCode ? "error" : "done",
        result: clip(String(m.output ?? ""), 4000),
        ts,
      });
    }
    return { upserts, title: this.title };
  }
}
