// Codex rollout (~/.codex/sessions/YYYY/MM/DD/rollout-*-<id>.jsonl) → chat items.
import { execFile } from "node:child_process";
import { lsofPath } from "./remote/platform.ts";
import { closeSync, existsSync, openSync, readdirSync, readFileSync, readSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { clip, firstLine, forgetOutput, ranFor, toolOutput, toolTitle, type ChatItem, type ProjectionUpdate, type Usage } from "./chat.ts";
import { Todos, todoItem, todoItems } from "./todos.ts";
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

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const ROLLOUT_ID = new RegExp(`(${UUID})(?:_(${UUID}))?\\.jsonl(?:\\.zst)?$`);

/** The thread a rollout belongs to. Codex 0.179 goes on in a new file, `<thread>_<segment>.jsonl`,
 * after a backtrack: the same thread. */
export function codexIdFromPath(p: string): string | undefined {
  return p.match(ROLLOUT_ID)?.[1];
}

/** Whether a rollout is a segment that continues its thread (not the thread's first file). */
export function codexIsSegment(p: string): boolean {
  return !!p.match(ROLLOUT_ID)?.[2];
}

/** Whether a rollout is a thread the user started: not one Codex runs for itself (a /review,
 * a sub-agent, a title), whose file the same Codex process has open beside the user's. */
export function codexIsUserRollout(p: string): boolean {
  try {
    const meta = JSON.parse(readFirstLine(p));
    if (meta?.type !== "session_meta") return true;
    const src = meta.payload?.source;
    if (src && typeof src === "object" && "subagent" in src) return false;
    return !meta.payload?.thread_source || meta.payload.thread_source === "user";
  } catch {
    return true;
  }
}

/** The thread's files, oldest first (their names start with when each was made). */
export function codexSegments(id: string, compressed = false): string[] {
  const root = codexSessionsDir();
  if (!existsSync(root)) return [];
  const out: string[] = [];
  const desc = (p: string) => (existsSync(p) ? readdirSync(p).sort().reverse() : []);
  // From the newest day back to the one holding the thread's first file.
  for (const y of desc(root))
    for (const m of desc(join(root, y)))
      for (const d of desc(join(root, y, m))) {
        const dir = join(root, y, m, d);
        const here = readdirSync(dir).filter((f) => f.endsWith(`${id}.jsonl`) || (compressed && f.endsWith(`${id}.jsonl.zst`)) || segmentOf(f) === id);
        for (const f of here) out.push(join(dir, f));
        if (here.some((f) => segmentOf(f) !== id)) return out.sort((a, b) => base(a).localeCompare(base(b)));
      }
  return out.sort((a, b) => base(a).localeCompare(base(b)));
}
const base = (p: string) => p.slice(p.lastIndexOf("/") + 1);
const SEGMENT = new RegExp(`-([^/]+)_(${UUID})\\.jsonl$`);
/** The thread a segment file (`…-<thread>_<segment>.jsonl`) goes on with, or undefined. */
const segmentOf = (f: string) => {
  const m = f.match(SEGMENT);
  // The thread id is the name's last part before "_" that looks like one (ids hold "-").
  return m ? (m[1]!.match(new RegExp(`(${UUID})$`))?.[1] ?? m[1]) : undefined;
};

/** A segment Codex started for thread `id` since `sinceMs` that is newer than `than`: looked for
 * only in the day folders around now, so it is cheap to ask often. */
export function codexNewSegment(id: string, than: string, sinceMs = Date.now()): string | undefined {
  let best: string | undefined;
  for (const dir of dayDirs(codexSessionsDir(), sinceMs))
    for (const f of readdirSync(dir)) {
      if (segmentOf(f) !== id) continue;
      if (base(than).localeCompare(f) < 0 && (!best || base(best).localeCompare(f) < 0)) best = join(dir, f);
    }
  return best;
}

/** Ordinal of a rollout line (Codex 0.179 numbers them), or undefined. */
function ordinalOf(l: string): number | undefined {
  const m = /^\{"timestamp":"[^"]*","ordinal":(\d+)/.exec(l);
  if (m) return Number(m[1]);
  try {
    const o = JSON.parse(l)?.ordinal;
    return typeof o === "number" ? o : undefined;
  } catch {
    return undefined;
  }
}

/** The thread's lines before the segment whose first line is `meta` (or all of them), each
 * later segment taking the place of what the earlier ones had from its first ordinal on. */
function threadLines(id: string, depth: number, meta?: string): string[] {
  let acc: string[] = [];
  for (const p of codexSegments(id)) {
    let lines: string[];
    try {
      lines = readFileSync(p, "utf8").split("\n").filter(Boolean);
    } catch {
      continue;
    }
    if (meta !== undefined && lines[0] === meta) break;
    const from = ordinalOf(lines[0] ?? "");
    if (from !== undefined && acc.length) acc = acc.filter((l) => (ordinalOf(l) ?? -1) < from);
    for (const l of lines) {
      if (l.startsWith('{"timestamp"') && l.includes('"type":"session_meta"')) {
        // The first file's own fork, its parent's conversation first.
        if (!acc.length) acc.push(...codexForkPrefix(l, depth + 1));
        continue;
      }
      acc.push(l);
    }
  }
  return acc;
}

/** A segment's session_meta: the thread's lines before it (the earlier files, less what the
 * backtrack that started it took away). Empty for any other line. */
export function codexSegmentPrefix(line: string, depth = 0): string[] {
  if (depth > 8 || !line.includes('"type":"session_meta"')) return [];
  let meta: any;
  try {
    meta = JSON.parse(line);
  } catch {
    return [];
  }
  const from = meta?.ordinal;
  const id = meta?.payload?.id;
  if (meta?.type !== "session_meta" || typeof from !== "number" || from <= 0 || typeof id !== "string") return [];
  return threadLines(id, depth, line).filter((l) => (ordinalOf(l) ?? -1) < from);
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
      if (!codexIsUserRollout(c.path)) continue;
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
    const lsof = lsofPath();
    if (!lsof) return resolve(null);
    execFile(lsof, ["-p", String(pid), "-Fn"], { timeout: 3000 }, (err, out) => {
      // lsof exits 1 when it lists nothing for a live pid; a missing binary or a timeout is a failure.
      if (err && (err as NodeJS.ErrnoException).code === "ENOENT") return resolve(null);
      if (err && (err as any).killed) return resolve(null);
      const hit = String(out ?? "")
        .split("\n")
        .filter((l) => l.startsWith("n") && /\/sessions\/.*rollout-.*\.jsonl$/.test(l))
        .map((l) => l.slice(1))
        // A /review or a sub-agent runs in the same process, its own file open beside the user's.
        .filter((p) => codexIsUserRollout(p));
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
  const segs = codexSegments(parent);
  const path = segs[0];
  if (!path) return [];
  const upTo = Number(meta.payload.forked_from_ordinal_exclusive);
  // A parent that went on in more files (a backtrack): its conversation as they make it up.
  if (segs.length > 1) return threadLines(parent, depth).filter((l) => !Number.isFinite(upTo) || (ordinalOf(l) ?? -1) < upTo);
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

/** A thread's rollout, its newest file; with `compressed`, a finished one Codex packed to
 * .jsonl.zst counts too. */
export function codexRolloutPath(id: string, compressed = false): string | undefined {
  return codexSegments(id, compressed).at(-1);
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

/** A sub-agent message's text after its "Payload:" line, unless it is encrypted. */
function agentPayload(p: any): string | undefined {
  const text = (Array.isArray(p.content) ? p.content : []).map((b: any) => (typeof b?.text === "string" ? b.text : "")).join("\n");
  const at = text.indexOf("\nPayload:\n");
  const body = (at < 0 ? "" : text.slice(at + 10)).trim();
  return body && !/^gAAAA/.test(body) ? body : undefined;
}

export type CodexTurnState = "working" | "done" | "idle" | "error";

/** What Codex's rollout says the thread runs with (`thread_settings_applied`, `turn_context`):
 * its access level as MODES.codex names it, its reasoning effort, Plan mode and the fast tier.
 * A field is only set once the rollout said it. */
export interface CodexSettings {
  access?: string;
  effort?: string;
  plan?: boolean;
  fast?: boolean;
}

/** A permission profile (":read-only", ":workspace", ":danger-full-access") with its approval
 * policy and reviewer, as MODES.codex's level (see CODEX_ACCESS): undefined for one it has no
 * level for (a custom profile). */
export function codexAccessId(profile: unknown, approval: unknown, reviewer: unknown): string | undefined {
  if (profile === ":read-only") return "read-only";
  if (profile === ":danger-full-access") return "full-access";
  if (profile !== ":workspace") return undefined;
  if (reviewer === "auto_review") return "approve-for-me";
  // on-request, or its granular form; "never" in the workspace sandbox has no level of its own.
  return approval === "never" ? undefined : "on-request";
}

/** A review's result (ExitedReviewMode's `review_output`) as markdown: its verdict, then each finding. */
function reviewText(r: any): string | undefined {
  if (!r || typeof r !== "object") return undefined;
  const out: string[] = [];
  const verdict = typeof r.overall_correctness === "string" ? r.overall_correctness : "";
  const why = typeof r.overall_explanation === "string" ? r.overall_explanation.trim() : "";
  if (verdict || why) out.push([verdict && `**${verdict[0]!.toUpperCase()}${verdict.slice(1)}.**`, why].filter(Boolean).join(" "));
  const findings = Array.isArray(r.findings) ? r.findings : [];
  for (const f of findings) {
    const loc = f?.code_location;
    const file = typeof loc?.absolute_file_path === "string" ? loc.absolute_file_path : "";
    const lines = loc?.line_range && typeof loc.line_range.start === "number" ? `:${loc.line_range.start}${loc.line_range.end && loc.line_range.end !== loc.line_range.start ? `-${loc.line_range.end}` : ""}` : "";
    const head = `- ${typeof f?.priority === "number" ? `[P${f.priority}] ` : ""}**${String(f?.title ?? "Finding").trim()}**${file ? ` — \`${file}${lines}\`` : ""}`;
    const body = typeof f?.body === "string" && f.body.trim() ? `\n  ${f.body.trim().replace(/\n/g, "\n  ")}` : "";
    out.push(head + body);
  }
  if (findings.length === 0 && out.length) out.push("No findings.");
  return out.length ? clip(out.join("\n\n"), 20_000) : undefined;
}

/** Codex's sub-agent control tools, titled by what they do to which agent. */
const COLLAB_TOOLS = new Set(["send_input", "send_message", "followup_task", "resume_agent", "wait", "wait_agent", "close_agent", "stop_agent", "interrupt_agent", "list_agents", "assign_agent_task"]);

export class CodexProjector {
  full = new Map<string, string>();
  /** How full the context is after the latest reply. */
  usage?: Usage;
  private tools = new Map<string, Extract<ChatItem, { kind: "tool" }>>();
  /** exec_command calls still running in the background, by their process session id; and
   * write_stdin calls, by call id, with the session they read. */
  private shells = new Map<string, string>();
  private stdinCalls = new Map<string, string>();
  private seenUser = new Set<string>();
  // `exec` tool rows by the command they ran, and CommandExecution ids merged into them.
  private execByCmd = new Map<string, string>();
  private commandRow = new Map<string, string>();
  /** Command rows a finished CommandExecution settled (Codex 0.179 writes it before the call's
   * output): its clean output stands, not the output's "Chunk ID … Output:" wrapper. */
  private settledCmds = new Set<string>();
  title?: string;
  turnState?: CodexTurnState;
  sessionId?: string;
  /** The thread's goal (/goal): from its goal events, achieved when the agent marks it complete
   * (shown until the next message), none once the user clears it. */
  goal?: Goal;
  private goalCalls = new Set<string>();
  /** update_plan's list: each call sends it whole. */
  todos = new Todos();
  private n = 0;
  private model?: string;
  /** It projects a sub-agent's own rollout: a forked child first replays its parent's turn, which
   * is skipped up to the child's own first turn. */
  readonly child: boolean;
  private metas = 0;
  private replaying = false;
  /** spawn_agent rows by call id, and by the child's thread and path once it started. */
  private spawns = new Set<string>();
  private spawnByThread = new Map<string, string>();
  private spawnByPath = new Map<string, string>();
  /** The thread's settings as its rollout last said them; `settingsSeq` counts the changes. */
  settings: CodexSettings = {};
  settingsSeq = 0;
  /** Its plan-usage windows (token_count.rate_limits), when the provider reports them. */
  private limits?: NonNullable<Usage["limits"]>;
  /** The rows each user turn made, for Codex's backtrack (thread_rolled_back drops the last N);
   * `before` is what came before the first. */
  private turnRows: { user: string; ids: string[] }[] = [];
  private beforeRows: string[] = [];
  private placed = new Set<string>();
  /** One row for a compaction or a review Codex writes both as an item and as an event. */
  private compactedInTurn = false;
  private reviewStartedInTurn = false;
  private reviewEndedInTurn = false;
  /** In a /review: the thread it reviews for. The reviewer's own items come into this rollout
   * under its thread (its instructions as a "user" message, hidden here). */
  private reviewOf?: string;
  /** A review's findings shown from its result: Codex's reply that repeats them is not shown again. */
  private findingsShown = false;
  /** Plans already shown (a Plan item and its `<proposed_plan>` block are one plan). */
  private plans = new Set<string>();

  constructor(opts?: { child?: boolean }) {
    this.child = !!opts?.child;
  }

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
    if (this.child) {
      // A second session_meta is the parent's: its replayed turn follows, until the child's own
      // first turn starts (one its parent began).
      if (o.type === "session_meta" && ++this.metas === 2) this.replaying = true;
      if (this.replaying) {
        if (o.type === "event_msg" && p.type === "task_started" && p.turn_attribution?.initiating_agent_path) this.replaying = false;
        else return { upserts };
      }
    }
    let removes: string[] | undefined;
    if (o.type === "turn_context" && typeof p.model === "string") {
      this.model = p.model;
      if (this.usage) this.usage = { ...this.usage, model: p.model };
    }
    if (o.type === "turn_context") this.noteSettings(p, p.effort);
    if (o.type === "session_meta") {
      this.sessionId = p.id ?? p.session_id;
    } else if (o.type === "event_msg") {
      if (p.type === "thread_settings_applied" && p.thread_settings && typeof p.thread_settings === "object") {
        const t = p.thread_settings;
        this.noteSettings(t, t.reasoning_effort ?? t.collaboration_mode?.settings?.reasoning_effort);
      } else if (p.type === "thread_rolled_back") {
        removes = this.rollBack(Number(p.num_turns));
      } else if (p.type === "context_compacted") {
        this.compacted(`compact:${this.n}`, ts, upserts);
      } else if (p.type === "entered_review_mode") {
        this.reviewStarted(`review:${this.n}`, ts, upserts);
      } else if (p.type === "exited_review_mode") {
        this.reviewEnded(`review:${this.n}`, p.review_output, ts, upserts);
      }
      if (p.type === "token_count" && p.rate_limits && typeof p.rate_limits === "object") {
        const limits = [p.rate_limits.primary, p.rate_limits.secondary]
          .filter((w: any) => w && typeof w.used_percent === "number")
          .map((w: any) => ({
            usedPercent: w.used_percent,
            ...(typeof w.window_minutes === "number" ? { windowMinutes: w.window_minutes } : {}),
            // Seconds since the epoch.
            ...(typeof w.resets_at === "number" ? { resetsAt: w.resets_at * 1000 } : {}),
          }));
        if (limits.length) {
          this.limits = limits;
          if (this.usage) this.usage = { ...this.usage, limits };
        }
      }
      if (p.type === "token_count" && p.info?.last_token_usage) {
        const last = p.info.last_token_usage;
        const context = last.total_tokens ?? (last.input_tokens ?? 0) + (last.output_tokens ?? 0);
        // The running total: its input counts the cached part too.
        const tot = p.info.total_token_usage ?? {};
        const cached = tot.cached_input_tokens ?? 0;
        const totals = { input: Math.max(0, (tot.input_tokens ?? 0) - cached), cached, output: tot.output_tokens ?? 0 };
        // Its input counts the cached part too.
        const lastCache = last.input_tokens > 0 ? Math.min(1, (last.cached_input_tokens ?? 0) / last.input_tokens) : undefined;
        if (context > 0)
          this.usage = {
            context,
            window: p.info.model_context_window || undefined,
            ...(this.model ? { model: this.model } : {}),
            ...(p.info.total_token_usage ? totals : {}),
            ...(lastCache !== undefined ? { lastCache } : {}),
            ...(this.limits ? { limits: this.limits } : {}),
          };
      }
      if (p.type === "task_started") {
        this.turnState = "working";
        this.compactedInTurn = this.reviewStartedInTurn = this.reviewEndedInTurn = false;
        this.findingsShown = false;
      } else if (p.type === "task_complete") this.turnState = "done";
      else if (p.type === "turn_aborted") {
        this.turnState = "idle";
        upserts.push({ id: `abort:${this.n}`, kind: "system", text: "Interrupted", tone: "warn", ts });
        for (const t of this.tools.values())
          if (t.status === "running") {
            // A started sub-agent outlives its parent's turn: its end settles the row.
            if (t.sub || t.bg) continue;
            if (t.todos) this.todos.stale(t.id);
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
        if (it.type === "UserMessage" && this.reviewOf && typeof p.thread_id === "string" && p.thread_id !== this.reviewOf) {
          // The reviewer's instructions.
        } else if (it.type === "UserMessage") {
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
            this.todos.user(it.id ?? `u:${this.n}`);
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
          const priorName = this.tools.get(it.id ?? "")?.name;
          const execId = this.execByCmd.get(cmd.trim());
          if (execId) {
            this.execByCmd.delete(cmd.trim());
            this.commandRow.set(it.id ?? "", execId);
            this.tools.delete(execId);
          }
          const rowId = (it.id && this.commandRow.get(it.id)) ?? execId ?? it.id ?? `c:${this.n}`;
          // A command that ran on in the background (its exec_command row): this is its end, or
          // Codex still running it. Its row keeps its title and stays a background shell.
          const bg = this.tools.get(rowId);
          if (bg?.bg === "shell" && bg.status === "running") {
            if (!done) return this.done(upserts, removes);
            bg.status = failed ? "error" : "done";
            for (const [k, v] of this.shells) if (v === bg.id) this.shells.delete(k);
            if (it.aggregated_output) Object.assign(bg, toolOutput(this.full, bg.id, String(it.aggregated_output)));
            upserts.push({ ...bg });
            return this.done(upserts, removes);
          }
          if (done) this.settledCmds.add(rowId);
          upserts.push({
            id: rowId,
            kind: "tool",
            name: priorName ?? "shell",
            title: clip(cmd.split("\n")[0], 80),
            detail: cmd,
            status: !done ? "running" : failed ? "error" : "done",
            ...(it.aggregated_output ? toolOutput(this.full, rowId, String(it.aggregated_output)) : {}),
            ...(done && p.completed_at_ms >= p.started_at_ms ? { ms: p.completed_at_ms - p.started_at_ms } : {}),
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
        } else if (it.type === "SubAgentActivity") {
          this.subActivity(it, upserts);
        } else if (it.type === "WebSearch") {
          upserts.push({ id: it.id ?? `w:${this.n}`, kind: "tool", name: "WebSearch", title: `Search web “${clip(String(it.query ?? ""), 48)}”`, status: "done", ts });
        } else if (it.type === "ContextCompaction") {
          this.compacted(it.id ?? `compact:${this.n}`, ts, upserts);
        } else if (it.type === "ImageView") {
          // Its id is the view_image call's: that row, with the picture.
          const id = it.id ?? `iv:${this.n}`;
          const path = localPath(it.path);
          const prior = this.tools.get(id);
          upserts.push(
            this.settle(id, "view_image", ts, {
              title: path ? `View ${path.split("/").pop()}` : prior?.title || "View image",
              detail: path || prior?.detail,
              status: "done",
              ...(path && existsSync(path) ? { imagePaths: [path] } : {}),
            }),
          );
        } else if (it.type === "ImageGeneration") {
          const id = it.id ?? `ig:${this.n}`;
          const path = localPath(it.saved_path);
          const prompt = typeof it.revised_prompt === "string" ? it.revised_prompt.trim() : "";
          const failed = /fail|error/i.test(String(it.status ?? ""));
          upserts.push(
            this.settle(id, "image_generation", ts, {
              title: failed ? "Couldn't generate an image" : prompt ? `Generated “${clip(firstLine(prompt), 60)}”` : "Generated an image",
              ...(prompt ? { detail: prompt } : {}),
              status: failed ? "error" : "done",
              ...(path && existsSync(path) ? { imagePaths: [path] } : {}),
            }),
          );
        } else if (it.type === "McpToolCall") {
          this.mcpDone(it, ts, upserts);
        } else if (it.type === "CollabAgentToolCall") {
          this.collabDone(it, ts, upserts);
        } else if (it.type === "EnteredReviewMode") {
          if (typeof p.thread_id === "string") this.reviewOf = p.thread_id;
          this.reviewStarted(it.id ?? `review:${this.n}`, ts, upserts);
        } else if (it.type === "ExitedReviewMode") {
          this.reviewOf = undefined;
          this.reviewEnded(it.id ?? `review:${this.n}`, it.review_output, ts, upserts);
        } else if (it.type === "Plan") {
          this.proposedPlan(it.id ?? `plan:${this.n}`, String(it.text ?? ""), ts, upserts);
        }
      }
    } else if (o.type === "response_item") {
      if (p.type === "message" && p.role === "user") {
        // Codex's note to the model of what the user did to the goal; its clear has no event.
        const text = (p.content ?? []).map((b: any) => b?.text ?? "").join("\n");
        if (/^<codex_internal_context source="user_goal">/.test(text) && /User cleared the goal\./.test(text)) this.goal = undefined;
      } else if (p.type === "reasoning") {
        // Its reasoning, written once the step is done: the summary, else the raw text a provider
        // gives (an encrypted one has neither).
        const parts = (Array.isArray(p.summary) && p.summary.length ? p.summary : Array.isArray(p.content) ? p.content : []) as any[];
        const text = parts
          .map((b) => (typeof b?.text === "string" ? b.text : ""))
          .join("\n\n")
          .trim();
        if (text) upserts.push({ id: p.id ?? `r:${this.n}`, kind: "thinking", text: clip(text, 20_000), ts });
      } else if (p.type === "agent_message") {
        this.agentMessage(p, ts, upserts);
      } else if (p.type === "message" && p.role === "assistant") {
        const text = (p.content ?? [])
          .filter((b: any) => b.type === "output_text")
          .map((b: any) => b.text)
          .join("\n")
          .trim();
        // Plan mode's plan comes in a <proposed_plan> block: it shows as the plan, the rest as the reply.
        const plan = /(?:^|\n)<proposed_plan>\s*\n([\s\S]*?)\n?<\/proposed_plan>/.exec(text);
        const id = p.id ?? `a:${this.n}`;
        const rest = plan ? (text.slice(0, plan.index) + text.slice(plan.index + plan[0].length)).trim() : text;
        // Codex's reply after a review repeats the findings already shown from its result.
        if (rest && this.findingsShown) this.findingsShown = false;
        else if (rest) upserts.push({ id, kind: "assistant", text: rest, ts });
        if (plan) this.proposedPlan(`${id}:plan`, plan[1]!, ts, upserts);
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
          // Its message is encrypted: the task's name is all there is to show.
          if (p.name === "spawn_agent") {
            title = `Agent · ${clip(String(input?.task_name ?? input?.agent_type ?? "task"), 60)}`;
            detail = undefined;
          } else if (COLLAB_TOOLS.has(p.name)) ({ title, detail } = this.collabTitle(p.name, input));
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
        if (p.name === "update_plan" && p.type === "function_call") {
          // The whole plan each call: it is the list from now (an error takes it back).
          item.todos = todoItems(input?.plan, (x) => todoItem(x.step, x.status));
          this.todos.set(item.id, item.todos);
        }
        this.tools.set(item.id, item);
        if (p.name === "write_stdin" && input?.session_id != null) this.stdinCalls.set(item.id, String(input.session_id));
        if (p.name === "spawn_agent") this.spawns.add(item.id);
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
        if (t && this.spawns.has(t.id)) {
          // Spawned: the child works on; its end (SubAgentActivity "completed") settles the row.
          const out = typeof p.output === "string" ? p.output : JSON.stringify(p.output ?? "");
          if (/"?error"?|fail/i.test(out.slice(0, 200)) && !/task_name/.test(out)) {
            t.status = "error";
            Object.assign(t, toolOutput(this.full, t.id, out));
            upserts.push({ ...t });
          }
        } else if (t && this.settledCmds.delete(t.id)) {
          // Already settled by its CommandExecution, with the command's own output.
        } else if (t) {
          const out = Array.isArray(p.output)
            ? p.output.map((b: any) => b.text ?? "").join("\n")
            : typeof p.output === "string"
              ? p.output
              : (p.output?.content ?? JSON.stringify(p.output ?? ""));
          t.status = /exit(?:ed with)? code:? [1-9]|"exit_code":\s*[1-9]|"success":\s*false/i.test(String(out).slice(0, 300)) ? "error" : "done";
          // update_plan answers "Plan updated"; in Plan mode it refuses.
          if (t.todos && (t.status === "error" || (!/^Plan updated/.test(String(out)) && /error|fail|not (allowed|available)|unavailable|plan mode/i.test(String(out).slice(0, 300))))) {
            t.status = "error";
            t.todos = undefined;
            this.todos.drop([t.id]);
          }
          Object.assign(t, toolOutput(this.full, t.id, String(out)), ranFor(t.ts, ts, t.name));
          this.shellState(t, String(out), upserts);
          upserts.push({ ...t });
        }
      }
    }
    return this.done(upserts, removes);
  }

  /** The line's update: its rows placed in their user turn, for a later backtrack. */
  private done(upserts: ChatItem[], removes?: string[]): ProjectionUpdate {
    for (const it of upserts) {
      if (this.placed.has(it.id)) continue;
      this.placed.add(it.id);
      if (it.kind === "user" && !(it as { from?: string }).from) this.turnRows.push({ user: it.id, ids: [] });
      else (this.turnRows.at(-1)?.ids ?? this.beforeRows).push(it.id);
    }
    return removes?.length ? { upserts, removes, title: this.title } : { upserts, title: this.title };
  }

  /** Codex's backtrack (Esc Esc, thread_rolled_back) dropped its last `n` user turns: those
   * messages and all that came after them. */
  private rollBack(n: number): string[] | undefined {
    if (!Number.isFinite(n) || n < 1 || !this.turnRows.length) return undefined;
    const gone = this.turnRows.splice(Math.max(0, this.turnRows.length - n));
    const ids = gone.flatMap((t) => [t.user, ...t.ids]);
    for (const id of ids) {
      this.placed.delete(id);
      this.tools.delete(id);
      this.spawns.delete(id);
      this.goalCalls.delete(id);
      forgetOutput(this.full, id);
    }
    for (const m of [this.shells, this.stdinCalls, this.spawnByThread, this.spawnByPath, this.execByCmd, this.commandRow])
      for (const [k, v] of m) if (ids.includes(v) || ids.includes(k)) m.delete(k);
    this.todos.drop(ids);
    this.todos.user(this.turnRows.at(-1)?.user ?? "");
    return ids;
  }

  /** What a settings line says, kept as `settings`: its permission profile with its approval
   * policy and reviewer, its effort, its collaboration mode (Plan) and service tier (fast). */
  private noteSettings(t: any, effort: unknown) {
    const next: CodexSettings = { ...this.settings };
    const profile = t.active_permission_profile?.id;
    if (typeof profile === "string") {
      const access = codexAccessId(profile, t.approval_policy, t.approvals_reviewer);
      if (access) next.access = access;
    }
    if (typeof effort === "string" && effort) next.effort = effort;
    if (typeof t.collaboration_mode?.mode === "string") next.plan = t.collaboration_mode.mode === "plan";
    if (typeof t.service_tier === "string") next.fast = t.service_tier === "fast";
    if (JSON.stringify(next) === JSON.stringify(this.settings)) return;
    this.settings = next;
    this.settingsSeq++;
  }

  /** A tool row given what it ended with: the call's own row when there is one, else a new one. */
  private settle(id: string, name: string, ts: string | undefined, patch: Partial<Extract<ChatItem, { kind: "tool" }>>): ChatItem {
    let row = this.tools.get(id);
    if (!row) {
      row = { id, kind: "tool", name, title: "", status: "running", ts };
      this.tools.set(id, row);
    }
    Object.assign(row, patch);
    return { ...row };
  }

  /** One "Conversation compacted" for a compaction, its item and its event alike; the context
   * starts over (the next reply says how full it is). */
  private compacted(id: string, ts: string | undefined, out: ChatItem[]) {
    if (this.compactedInTurn) return;
    this.compactedInTurn = true;
    out.push({ id, kind: "system", text: "Conversation compacted", tone: "info", ts });
    if (this.usage) this.usage = { ...this.usage, context: 0, lastCache: undefined };
  }

  private reviewStarted(id: string, ts: string | undefined, out: ChatItem[]) {
    if (this.reviewStartedInTurn) return;
    this.reviewStartedInTurn = true;
    out.push({ id, kind: "system", text: "Code review started", tone: "info", ts });
  }

  /** A /review's end: a note, and what it found as the reply. */
  private reviewEnded(id: string, output: unknown, ts: string | undefined, out: ChatItem[]) {
    if (this.reviewEndedInTurn) return;
    this.reviewEndedInTurn = true;
    out.push({ id, kind: "system", text: "Code review finished", tone: "info", ts });
    const text = reviewText(output);
    if (text) {
      out.push({ id: `${id}:findings`, kind: "assistant", text, ts });
      this.findingsShown = true;
    }
  }

  /** Plan mode's proposed plan: a row the plan card reads (as Claude Code's ExitPlanMode). */
  private proposedPlan(id: string, text: string, ts: string | undefined, out: ChatItem[]) {
    const plan = text.trim();
    if (!plan || this.plans.has(plan)) return;
    this.plans.add(plan);
    out.push({ id, kind: "tool", name: "proposed_plan", title: "Proposed a plan", detail: clip(plan, 40_000), status: "done", ts });
  }

  /** An MCP call's end (McpToolCall item): its row settles with what the tool answered. */
  private mcpDone(it: any, ts: string | undefined, out: ChatItem[]) {
    const id = String(it.id ?? `mcp:${this.n}`);
    const blocks = Array.isArray(it.result?.content) ? it.result.content : [];
    const text = blocks
      .map((b: any) => (typeof b?.text === "string" ? b.text : b?.type === "image" ? "[image]" : ""))
      .filter(Boolean)
      .join("\n");
    const err = typeof it.error?.message === "string" ? it.error.message : "";
    const failed = it.status === "failed" || it.result?.isError === true || !!err;
    const running = it.status === "in_progress" || it.status === "inProgress";
    const prior = this.tools.get(id);
    const args = it.arguments && typeof it.arguments === "object" ? it.arguments : {};
    const fresh = prior ? {} : toolTitle(`mcp__${it.server ?? "mcp"}__${it.tool ?? "tool"}`, args);
    out.push(
      this.settle(id, `mcp__${it.server ?? "mcp"}__${it.tool ?? "tool"}`, ts, {
        ...(prior ? {} : { title: typeof args.title === "string" ? args.title : fresh.title, detail: fresh.detail }),
        status: running ? "running" : failed ? "error" : "done",
        ...(text || err ? toolOutput(this.full, id, text || err) : {}),
      }),
    );
  }

  /** A sub-agent control call's end (CollabAgentToolCall item): its row settles. A spawn's row is
   * settled by the child's own end, not this. */
  private collabDone(it: any, ts: string | undefined, out: ChatItem[]) {
    const id = String(it.id ?? `collab:${this.n}`);
    const tool = String(it.tool ?? "");
    if (tool === "spawn_agent" || this.spawns.has(id)) return;
    const status = it.status === "in_progress" || it.status === "inProgress" ? "running" : /fail|error/i.test(String(it.status ?? "")) ? "error" : "done";
    const prior = this.tools.get(id);
    out.push(this.settle(id, tool || "agent", ts, { ...(prior ? {} : this.collabTitle(tool, { targets: it.receiver_thread_ids, message: it.prompt })), status }));
  }

  /** A sub-agent by what a call names it (its thread id, path or task name): its nickname when known. */
  private agentName(ref: unknown): string {
    const r = typeof ref === "string" ? ref : "";
    const row = this.tools.get(this.spawnByThread.get(r) ?? this.spawnByPath.get(r) ?? "");
    return clip(row?.sub?.name ?? (r.split("/").pop() || "agent"), 40);
  }

  /** "Message Ada", "Wait for agents", "Close Ada", … for send_input, wait_agent, close_agent and the rest. */
  private collabTitle(name: string, input: any): { title: string; detail?: string } {
    const i = input ?? {};
    const targets: unknown[] = Array.isArray(i.targets) ? i.targets : Array.isArray(i.ids) ? i.ids : [];
    const one = i.target ?? i.id ?? i.agent_id ?? i.agent ?? i.task_name ?? i.path ?? targets[0];
    const who = this.agentName(one);
    const message = typeof i.message === "string" ? i.message : typeof i.prompt === "string" ? i.prompt : typeof i.input === "string" ? i.input : undefined;
    switch (name) {
      case "send_input":
      case "send_message":
        return { title: `Message ${who}`, detail: message };
      case "followup_task":
      case "assign_agent_task":
        return { title: `New task for ${who}`, detail: message };
      case "resume_agent":
        return { title: `Resume ${who}` };
      case "wait":
      case "wait_agent":
        return { title: targets.length === 1 ? `Wait for ${this.agentName(targets[0])}` : "Wait for agents" };
      case "close_agent":
        return { title: `Close ${who}` };
      case "stop_agent":
        return { title: `Stop ${who}` };
      case "interrupt_agent":
        return { title: `Interrupt ${who}`, detail: message };
      case "list_agents":
        return { title: "List agents" };
      default:
        return { title: name };
    }
  }

  /** Codex's /stop ended its background terminals: their rows settle as stopped. */
  stopShells(): ChatItem[] {
    const out: ChatItem[] = [];
    for (const id of new Set(this.shells.values())) {
      const t = this.tools.get(id);
      if (!t || t.status !== "running") continue;
      t.status = "error";
      if (!t.result) t.result = "Stopped";
      out.push({ ...t });
    }
    this.shells.clear();
    return out;
  }

  /** Codex's long commands: an exec_command whose process runs on gives its session id ("Process
   * running with session ID 7"), and its row runs until a write_stdin on that session reads its end. */
  private shellState(t: Extract<ChatItem, { kind: "tool" }>, out: string, upserts: ChatItem[]) {
    const head = out.slice(0, 400);
    if (t.name === "exec_command") {
      const id = head.match(/Process running with session ID (\d+)/)?.[1];
      if (!id) return;
      this.shells.set(id, t.id);
      t.status = "running";
      t.bg = "shell";
      return;
    }
    const session = this.stdinCalls.get(t.id);
    if (!session) return;
    this.stdinCalls.delete(t.id);
    const code = head.match(/Process exited with code (-?\d+)/)?.[1];
    const row = this.tools.get(this.shells.get(session) ?? "");
    // Codex no longer has it: it ended without a word (Codex was quit and resumed since).
    const gone = /unknown process id/i.test(head);
    if ((code === undefined && !gone) || !row || row.status !== "running") return;
    this.shells.delete(session);
    row.status = code === "0" ? "done" : "error";
    if (gone) row.result ||= "Stopped";
    upserts.push({ ...row });
  }

  /** A sub-agent started (its activity's id is the spawn call's) or ended. */
  private subActivity(it: any, out: ChatItem[]) {
    const thread = typeof it.agent_thread_id === "string" ? it.agent_thread_id : undefined;
    if (!thread) return;
    if (it.kind === "started") {
      const t = this.tools.get(String(it.id ?? ""));
      if (!t || !this.spawns.has(t.id)) return;
      this.spawnByThread.set(thread, t.id);
      if (typeof it.agent_path === "string") this.spawnByPath.set(it.agent_path, t.id);
      t.sub = { ref: `codex:${thread}`, name: it.agent_nickname ?? it.agent_path ?? undefined, type: it.agent_role ?? undefined };
      if (t.status !== "running") t.status = "running";
      out.push({ ...t });
    } else {
      const t = this.tools.get(this.spawnByThread.get(thread) ?? "");
      if (!t) return;
      const kind = String(it.kind ?? "");
      // Codex 0.179: "interacted" when its parent gives it more to do (it runs again), "interrupted"
      // by interrupt_agent (it stops, though Codex keeps it in its list), "completed" at its answer.
      if (kind === "interacted" || kind === "resumed") {
        if (t.status === "running") return;
        t.status = "running";
      } else if (/interrupt|cancel|abort/.test(kind)) {
        t.status = "error";
        t.result = "Interrupted";
      } else if (/fail|error/.test(kind)) t.status = "error";
      else if (kind === "completed" || kind === "closed") t.status = "done";
      else return;
      out.push({ ...t });
    }
  }

  /** A message between agents: a child's final answer is its spawn row's result; in a child's own
   * rollout, the task its parent gave it shows as the prompt (its text is encrypted). */
  private agentMessage(p: any, ts: string | undefined, out: ChatItem[]) {
    const head = (Array.isArray(p.content) ? p.content : [])[0]?.text;
    const type = typeof head === "string" ? firstLine(head).replace(/^Message Type:\s*/, "") : "";
    if (this.child && type === "NEW_TASK") {
      const text = agentPayload(p);
      out.push({ id: `task:${this.n}`, kind: "user", text: text ?? `Task from ${p.author ?? "the parent"}`, ts, from: "parent" });
      return;
    }
    if (type !== "FINAL_ANSWER") return;
    const t = this.tools.get(this.spawnByPath.get(String(p.author ?? "")) ?? "");
    const text = agentPayload(p);
    if (!t || text === undefined) return;
    t.status = "done";
    Object.assign(t, toolOutput(this.full, t.id, text));
    out.push({ ...t });
  }
}

/** A file path from the rollout: Codex 0.179 writes an ImageView's as a file:// URL. */
export function localPath(v: unknown): string {
  if (typeof v !== "string") return "";
  if (!v.startsWith("file://")) return v;
  try {
    return fileURLToPath(v);
  } catch {
    return "";
  }
}
