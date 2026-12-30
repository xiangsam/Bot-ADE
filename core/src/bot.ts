// The personal bot: Claude Code agents (its threads) that run the others. They live in one folder
// (~/.ade/bot) with their instructions and notes, and drive ADE through the `ade` command, which
// talks to this core over a socket. When a worker one dispatched finishes, fails or needs the user,
// the core tells a thread with an "[ADE]" note typed into its terminal, as a person would.
import { chmodSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { isHarness, type HarnessId } from "./providers.ts";
import { QUIET_REPLY } from "./routines.ts";
import { adeHome } from "./state.ts";

/** Where the bot works (ADE_BOT_DIR overrides it, for tests). */
export const botDir = () => process.env.ADE_BOT_DIR || join(adeHome(), "bot");
/** The `ade` command the bot (and the user) run. */
export const cliPath = () => join(adeHome(), "bin", "ade");
export const socketPath = () => join(adeHome(), "core.sock");

/** Write the `ade` command: this core's node running cli.ts, pointed at this ADE_HOME. */
export function installCli(): string {
  const bin = cliPath();
  const cli = fileURLToPath(new URL("./cli.ts", import.meta.url));
  const script = `#!/bin/sh\n# ADE's command line: talks to the running ADE core.\nADE_HOME="\${ADE_HOME:-${adeHome()}}" exec "${process.execPath}" --no-warnings "${cli}" "$@"\n`;
  mkdirSync(join(adeHome(), "bin"), { recursive: true });
  if (!existsSync(bin) || readFileSync(bin, "utf8") !== script) {
    writeFileSync(bin, script);
    chmodSync(bin, 0o755);
  }
  return bin;
}

/** What \`ade dispatch\` starts a worker with. Only these: never a mode, effort or fast tier,
 * so the bot can't pick Bypass permissions or Full Access, or spend on the fast tier, for a worker.
 * `project` is the key of the project thread its notes go to. */
/** A worker's start from the bot's dispatch. `effort` is the user's, from their worker profile
 * (never one the bot sent). */
export function dispatchOptions(p: any, cwd: string, dispatcher: string | undefined, project?: string, effort?: string, mode?: string) {
  return {
    provider: String(p.provider ?? "claude") as HarnessId,
    cwd,
    ...(p.scratch === true ? { scratch: true } : {}),
    prompt: String(p.task ?? ""),
    title: p.title ? String(p.title) : undefined,
    model: p.model ? String(p.model) : undefined,
    ...(effort ? { effort } : {}),
    // Pi's thinking level is its mode: the user's, from their profile, as an effort is.
    ...(mode ? { mode } : {}),
    worktree: p.worktree || p.branch ? { branch: p.branch ? String(p.branch) : undefined, base: p.base ? String(p.base) : undefined } : undefined,
    dispatcher,
    threadProject: project,
    ...(p.read ? { read: p.read === "survey" ? ("survey" as const) : ("look" as const) } : {}),
  };
}

// ---- threads: Shepherd is several conversations in one folder ---------------------------------
//
// Each thread is its own Claude Code session in the bot's folder, so they share CLAUDE.md,
// MEMORY.md and PROJECTS.md but keep their own history. Exactly one is the General thread (the
// main chat, titled Shepherd); the others are about one project (their key, from the repo's folder name) or a topic.

export type ThreadKind = "general" | "project" | "custom";

// ---- worker profiles: the harness, model and effort the user wants for each kind of task ---------
// As the Paseo personal bot's: Shepherd says which kind a task is (`ade dispatch --profile`), the
// user's settings say what runs it. The bot never picks an effort itself.
/** A profile's id: what the bot names with --profile. The three built in, or one the user added. */
export type WorkerProfileId = string;
export interface WorkerProfile {
  id?: string;
  name?: string;
  provider?: HarnessId;
  model?: string;
  effort?: string;
  useWhen?: string;
  enabled?: boolean;
  /** Another machine's model and effort for it (its CLIs list other models): by the machine's
   * slug. A machine not here runs the profile's own. */
  machines?: Record<string, { model?: string; effort?: string }>;
}
export const WORKER_PROFILES: { id: WorkerProfileId; name: string; useWhen: string }[] = [
  { id: "quick", name: "Quick look", useWhen: "read-only checks, logs, quick questions, small scripts" },
  { id: "standard", name: "Main work", useWhen: "features, bug fixes, tests and docs" },
  { id: "deep", name: "Deep work", useWhen: "architecture, hard bugs, risky refactors, deep reviews" },
];
const profileId = (s: unknown) => (typeof s === "string" ? s.trim().toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 32) : "");

/** The profiles as the user set them (Settings ▸ Shepherd): a list of their own (any number, in
 * their order), or, as before, changes to the three built in. Defaults filled in. */
export function workerProfiles(prefs: Record<string, unknown>) {
  const raw = prefs.workerProfiles;
  const list: (WorkerProfile & { id: string })[] = Array.isArray(raw)
    ? (raw as WorkerProfile[]).map((u) => ({ ...u, id: profileId(u?.id) })).filter((u) => u.id)
    : WORKER_PROFILES.map((d) => ({ ...((raw as Record<string, WorkerProfile> | undefined)?.[d.id] ?? {}), id: d.id }));
  const seen = new Set<string>();
  const out = [];
  for (const u of list) {
    if (seen.has(u.id)) continue;
    seen.add(u.id);
    const d = WORKER_PROFILES.find((x) => x.id === u.id);
    out.push({
      id: u.id,
      name: (typeof u.name === "string" && u.name.trim()) || d?.name || u.id,
      provider: isHarness(u.provider) ? u.provider : ("claude" as HarnessId),
      model: u.model || undefined,
      effort: u.effort || undefined,
      useWhen: (typeof u.useWhen === "string" ? u.useWhen : "").trim() || d?.useWhen || "",
      enabled: u.enabled !== false,
      machines: machineChoices(u.machines),
    });
  }
  return out;
}

/** A profile's per-machine choices, kept only as model and effort names. */
function machineChoices(raw: unknown): Record<string, { model?: string; effort?: string }> | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const out: Record<string, { model?: string; effort?: string }> = {};
  for (const [slug, v] of Object.entries(raw as Record<string, any>)) {
    if (!slug || slug === "local" || !v || typeof v !== "object") continue;
    out[slug] = { ...(typeof v.model === "string" && v.model ? { model: v.model } : {}), ...(typeof v.effort === "string" && v.effort ? { effort: v.effort } : {}) };
  }
  return Object.keys(out).length ? out : undefined;
}

/** A dispatch with the user's profile applied: its harness, model and effort unless the bot named
 * a harness (the user asked for one); an effort, mode or fast tier the bot sent is dropped. A
 * profile it didn't name, or one that is off or gone, is the main one (else the first on). */
export function applyWorkerProfile(p: Record<string, unknown>, prefs: Record<string, unknown>): Record<string, unknown> {
  const { effort: _e, mode: _m, fast: _f, profileEffort: _pe, ...q } = p;
  const all = workerProfiles(prefs).filter((x) => x.enabled);
  const asked = typeof q.profile === "string" ? q.profile.trim().toLowerCase() : "";
  const prof = all.find((x) => x.id === asked || x.name.toLowerCase() === asked) ?? (q.provider ? undefined : all.find((x) => x.id === "standard") ?? all[0]);
  if (!prof) return q;
  const provider = (q.provider as string | undefined) ?? prof.provider;
  const same = provider === prof.provider;
  // On another machine, what the user chose for it there (its CLI lists other models), if anything.
  const slug = typeof q.machine === "string" && q.machine !== "local" ? q.machine : "";
  const there = slug && prof.machines && Object.hasOwn(prof.machines, slug) ? prof.machines[slug] : undefined;
  const model = there ? there.model : prof.model;
  const effort = there ? there.effort : prof.effort;
  // The effort goes as profileEffort too: a machine's daemon drops any `effort` (the bot's), and
  // takes the user's from this.
  return { ...q, profile: prof.id, provider, ...(q.model ? {} : same && model ? { model } : {}), ...(same && effort ? { effort, profileEffort: effort } : {}) };
}

// ---- decisions: a reply that asks the user to choose or confirm (as the Paseo personal bot reads
// them). The Inbox marks them until they are read: by the user, or by the bot once handled.
const STRONG_DECISION_RE =
  /Needs Your Call(?!\??\s*(?:\*{0,2}\s*)?(?:无需|不用|暂无|不需要|no\s+(?:reply|action|decision)\s+needed|none\b))|(?<![不无])需要你(?:拍板|决策|确认)|待拍板|一键拍板|请拍板|等你拍板|待决策|待你确认|请确认(?:下一步|是否)|ready for your decision|please confirm\b|which option\b|approve before\b/i;
const OPTION_PAIR_RE = /(?:Option\s*A[\s\S]{1,400}Option\s*B|方案\s*A[\s\S]{1,400}方案\s*B|选项\s*A[\s\S]{1,400}选项\s*B|\b1A\b[\s\S]{1,400}\b1B\b)/i;
const PASSIVE_NO_ACTION_CALL_RE =
  /(?:\*{0,2}|_{0,2})(?:Needs\s+your\s+call\??|是否需要(?:你)?(?:拍板|决策|确认)[？?：:]?|需要你(?:拍板|决策|确认)吗[？?：:]?)(?:\*{0,2}|_{0,2})\s*(?:[：:—–-]\s*)?(?:\*{0,2}|_{0,2})(?:无需(?:回复|操作|拍板|确认)|不用(?:回复|操作|拍板|确认)|暂无需(?:回复|操作|拍板|确认)?|不需要(?:回复|操作|拍板|确认)|暂无|no\s+(?:reply|action|decision)\s+needed|none\b)/i;
const NO_ACTION_RE =
  /(?:^|[\n。；！!？?：:]\s*(?:\*{0,2}|_{0,2})\s*)(?:无需(?:回复|操作|拍板|确认)|不用(?:回复|操作|拍板|确认)|暂无需(?:回复|操作|拍板|确认)|不需要(?:回复|操作|拍板|确认)|no\s+(?:reply|action|decision)\s+needed)/i;

/** Does this reply ask the user to decide (choose between options, confirm before going on)? */
export function isDecisionRequest(text: string | undefined): boolean {
  const t = (text ?? "").trim();
  if (t.length < 12) return false;
  if (OPTION_PAIR_RE.test(t)) return true;
  if (PASSIVE_NO_ACTION_CALL_RE.test(t) || NO_ACTION_RE.test(t)) return false;
  return STRONG_DECISION_RE.test(t);
}

/** A question put as Shepherd is told to put it (see "Telling the user"): with options to press. The app
 * shows it until it is answered, whatever comes after it. */
const withOptions = new Map<string, boolean>();
/** A quote of `reply` as the app makes them ("> its outcome", or the start of its text)? */
export function quotes(quote: string, reply: string): boolean {
  const bare = (t: string) => t.replace(/[^\p{L}\p{N}]+/gu, "").toLowerCase();
  const q = bare(quote.slice(0, 400));
  const start = reply.trim().slice(0, 4000);
  const first = bare(start.split("\n", 1)[0]!);
  return !!q && (q === first || (q.length > first.length && bare(start).startsWith(q)));
}
export function asksWithOptions(text: string): boolean {
  const hit = withOptions.get(text);
  if (hit !== undefined) return hit;
  if (withOptions.size > 2000) withOptions.clear();
  // As the app's card reads it (app/src/lib/report.ts): outside code blocks, each option once and set off by
  // a colon, dash or full stop.
  const keys: string[] = [];
  let code = false, asked = false, twice = false;
  for (const l of text.split("\n")) {
    if (/^[ \t]{0,8}(```|~~~)/.test(l)) {
      if (asked) break;
      code = !code;
      continue;
    }
    if (code) continue;
    if (!asked) {
      asked = /^[ \t#*_]{0,12}(?:Needs your call|需要你(?:拍板|决定|决策|确认)|请拍板|待拍板)[ \t*_]{0,8}[:：]/i.test(l);
      continue;
    }
    const m = /^[ \t]{0,8}(?:[-*+]|\d+[.)])?[ \t]{0,8}(?:\*\*|__)?(?:Option|方案|选项)[ \t]{0,4}([A-H]|[1-9])(?![A-Za-z0-9])[ \t*_]{0,8}(?:[(（][^)）\n]{1,16}[)）])?[ \t*_]{0,8}[:：.、—–-]/i.exec(l);
    if (m) {
      if (keys.includes(m[1]!.toUpperCase())) twice = true;
      keys.push(m[1]!.toUpperCase());
    } else if (keys.length && /^\S/.test(l)) break;
  }
  const asks = keys.length >= 2 && !twice;
  withOptions.set(text, asks);
  return asks;
}

/** Names that say nothing about a project: work with them stays in the Inbox. */
const GENERIC_KEYS = new Set(["", "general", "inbox", "收件箱", "tmp", "temp", "private", "home", "users", "root", "workspace", "workspaces", "projects", "src", "bot", "scratch", ".ade", "shepherd"]);
/** Ids rather than names (a UUID, a long hex hash, a prefixed id): never a thread's key. */
const OPAQUE_ID = /^(?:(?:prj|wks|srv|agt|usr|org)_[a-z0-9_-]{6,}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{12,})$/i;

/** A project's thread key from its name or path: the last path segment, lowercase, spaces as
 * dashes, only letters, digits, ". _ -" and CJK. Null for a generic name or an opaque id. */
export function projectKey(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim().replace(/^#+\s*/, "").replace(/[\\/]+$/, "");
  const leaf = trimmed.split(/[\\/]/).filter(Boolean).pop() ?? "";
  const key = leaf
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "-")
    .replace(/[^a-z0-9._\u4e00-\u9fff-]/g, "");
  if (!key || GENERIC_KEYS.has(key) || OPAQUE_ID.test(key) || /^[._-]+$/.test(key)) return null;
  return key;
}

export interface ThreadRef {
  id: string;
  kind: ThreadKind;
  project?: string;
  title?: string;
  /** Its CLI runs and isn't waiting on a question of its own: a note typed in is read. */
  listening?: boolean;
}

/** Where a worker's news goes: its project's thread, else the thread that dispatched it, else
 * the General thread. Of those that exist, the first that is listening; when none is, the first
 * (the note waits for it). */
export function routeThread(w: { dispatcher?: string; project?: string }, threads: ThreadRef[]): string | undefined {
  const general = threads.find((t) => t.kind === "general");
  const candidates = [
    w.project ? threads.find((t) => t.kind === "project" && t.project === w.project) : undefined,
    w.dispatcher ? threads.find((t) => t.id === w.dispatcher) : undefined,
    general,
  ].filter((t): t is ThreadRef => !!t);
  return (candidates.find((t) => t.listening) ?? candidates[0])?.id;
}

/** What the main chat (the General thread) is called: "inbox" is its name from before. */
const MAIN_NAMES = new Set(["main", "main chat", "shepherd", "general", "inbox", "收件箱"]);
/** A thread by what the bot calls it: its id (or the id's start), "main" or "general", a project
 * key, then a title, then part of a title. */
export function matchThread<T extends ThreadRef>(query: string, threads: T[]): T | undefined {
  const raw = String(query ?? "").trim();
  if (!raw) return undefined;
  const q = raw.replace(/^[#@\s]+/, "").trim();
  const lower = q.toLowerCase();
  const key = projectKey(q);
  return (
    threads.find((t) => t.id === raw || t.id === q) ??
    (MAIN_NAMES.has(lower) ? threads.find((t) => t.kind === "general") : undefined) ??
    (key ? threads.find((t) => t.kind === "project" && t.project === key) : undefined) ??
    threads.find((t) => (t.title ?? "").trim().toLowerCase() === lower) ??
    (q.length >= 4 ? threads.find((t) => t.id.startsWith(q)) : undefined) ??
    threads.find((t) => !!lower && (t.title ?? "").toLowerCase().includes(lower))
  );
}

/** What a thread is told at its start (appended to Claude Code's system prompt): which thread it
 * is and what it keeps to. */
export function threadPrompt(kind: ThreadKind, project?: string, title?: string): string {
  const scope =
    kind === "project" && project
      ? `You are Shepherd's project thread #${project}, and you own the project “${project}”: you lead it (“Leading a project” in CLAUDE.md), start its workers, follow them, answer for them and keep its notes (its section of PROJECTS.md). A message that starts with “[From the main chat]” is work the user asked for there: do it as if they had asked here. Work on another project goes to that project's thread with \`ade thread send\`.`
      : kind === "custom"
        ? `You are Shepherd's topic thread “${title ?? "New Thread"}”. Keep to this topic; news from workers on a project goes to that project's thread.`
        : "You are Shepherd's main chat: the user's everyday conversation, and the owner of work that belongs to no project. Talk, answer and think along like any good assistant. Work with no project is yours: start its worker with \`ade dispatch --no-project\`, follow it and answer for it. Work on a project belongs to that project's thread: pass it on with \`ade thread send\`; don't start the worker here.";
  return `${scope} Other threads are other conversations of yours in this same folder: read them with \`ade thread read <name>\` and never say you can't see them.`;
}

// ---- the unified inbox feed: what the other threads said lately, put before the user's message
// in the General thread so a short "do that" there can be about them.

export const FEED_START = "<shepherd-feed>";
export const FEED_END = "</shepherd-feed>";
/** Threads active within this long are in the feed. */
export const FEED_MAX_AGE_MS = 6 * 3_600_000;
const FEED_BUDGET = 1_100;

/** "4m", "2h", "3d". */
export function shortAge(ms: number): string {
  const m = Math.max(0, Math.round(ms / 60_000));
  if (m < 60) return `${m}m`;
  const h = Math.round(m / 60);
  return h < 48 ? `${h}h` : `${Math.round(h / 24)}d`;
}

/** The block, newest thread first (at most 4, each active within 6 h), or null when there is
 * nothing to say. Kept under ~1,100 characters. */
export function inboxFeed(items: { title: string; key: string; activityMs: number; reply: string }[], now = Date.now()): string | null {
  const recent = items
    .filter((x) => x.reply.trim() && now - x.activityMs <= FEED_MAX_AGE_MS)
    .sort((a, b) => b.activityMs - a.activityMs)
    .slice(0, 4);
  const head = "Context only: the latest from your other threads (the user writes in the main chat). If the message below is about one of them, `ade thread read <thread>` first.";
  const lines: string[] = [];
  let budget = FEED_BUDGET - head.length - FEED_START.length - FEED_END.length;
  for (const [i, x] of recent.entries()) {
    const prefix = `${i + 1}. #${x.title} (${shortAge(now - x.activityMs)} ago · thread=${x.key}): `;
    const room = Math.min(i === 0 ? 300 : 160, budget - prefix.length - 2);
    if (room < 20) break;
    const flat = stripInboxFeed(x.reply).replace(/\s+/g, " ").trim();
    const text = flat.length > room ? `${flat.slice(0, room - 1).trimEnd()}…` : flat;
    lines.push(prefix + text);
    budget -= prefix.length + text.length + 1;
  }
  if (!lines.length) return null;
  return [FEED_START, head, ...lines, FEED_END].join("\n");
}

/** A message without the feed block the core put before it. */
export function stripInboxFeed(text: string): string {
  const t = stripRules(text);
  if (!t.includes(FEED_START)) return t;
  return t.replace(/<shepherd-feed>[\s\S]*?<\/shepherd-feed>\s*/g, "").replace(/^\s+/, "");
}

// ---- project instructions: what the user wrote for every worker Shepherd starts in a project ------

/** The longest instructions kept: they go with every task. */
export const RULES_MAX = 8_000;
/** Suggestions that may wait for the user in one project. */
export const RULES_WAITING = 10;
export interface RuleSuggestion {
  id: string;
  text: string;
  ms: number;
}
/** One project's instructions (by its thread's key), and what Shepherd suggested adding. Only the
 * user changes the text. */
export interface ProjectRules {
  text: string;
  suggested?: RuleSuggestion[];
}

/** A task with the project's instructions after it. After, so its first line still names the
 * worker, its branch and its folder; between markers, so the chat shows only the task. */
export function withRules(task: string, project: string, rules: string | undefined): string {
  const text = (rules ?? "").trim();
  if (!text || /<project-instructions\b[^>]*>[\s\S]*?<\/project-instructions>/.test(task)) return task;
  const inside = text.replace(/<(\/?)project-instructions/gi, "<$1project instructions");
  return `${task.trimEnd()}\n\n<project-instructions project="${project}">\nThe user's standing instructions for work in ${project}. The task above wins where they differ.\n\n${inside}\n</project-instructions>`;
}
/** The task alone. */
export function stripRules(text: string): string {
  if (!text.includes("<project-instructions")) return text;
  return text.replace(/\s*<project-instructions\b[^>]*>[\s\S]*?<\/project-instructions>/g, "");
}

export function instructions(bin: string): string {
  return `# You are the user's ADE bot

ADE runs coding agents (Claude Code, Codex, Pi, Antigravity) as real CLIs in herdr-core terminals. You are the
one agent that runs the others: the user tells you what they want done, and you hand the work to
workers, watch them, and report back. Keep your own replies short; the user reads them in a chat.

## Your command: \`${bin}\`

Run it with Bash. Every call prints JSON.

- \`${bin} overview [--project <name>]\` — every agent (or one project's): id, title, harness, state (working, waiting, idle, done, blocked,
  error, ended; waiting: its turn is over but what it started still runs, see \`waitsOn\`), project, worktree branch and its status, what it last said, what it waits for.
- \`${bin} dispatch --repo <path> [--worktree] [--branch <name>] [--profile <id>]
  [--provider claude|codex|pi|agy] [--model <m>] [--title <t>] [--machine <slug>] "<task>"\` — start a worker on a task.
  Say what kind of task it is with \`--profile\`: \`${bin} profiles\` lists the user's profiles, each with what it is for; the user's
  settings pick the harness, model and effort for it. Name \`--provider\` / \`--model\` only when the user
  asked for them. With \`--worktree\` it works on its
  own branch in its own checkout (use this for code changes in a git repo, so workers never step on
  each other or on the user). Prints the new worker's id.
- \`${bin} dispatch --no-project [--title <t>] "<task>"\` — the same for work that belongs to no project: ADE
  makes the worker a folder of its own. Same options, but no branch or worktree.
- \`${bin} profiles\` — the worker profiles: what each kind of task is, and what the user set it to run.
- \`${bin} look "<question>" [--after <id>]\` — have a worker find something out in the project's code; the user gets its answer as it is.
  \`look --survey\`: get to know the whole project anew. See "Leading a project".
- \`${bin} inspect <id> [--items 20] [--full]\` — a worker's state and its latest messages and steps.
  What it said since its last prompt is whole; older messages and step output are shortened
  (\`… [N chars] …\`) unless you add \`--full\`.
- \`${bin} message <id> "<text>"\` — say something to a worker (it queues while the worker works): how
  its work goes on, also after it has finished a turn. It remembers all of it, and a message wakes one
  that is \`ended\` (ADE stops idle workers).
- \`${bin} answer <id> <option number> --question <key>\` — answer the question a worker is blocked on (see
  \`inspect\`: \`prompt.options\`, and \`prompt.key\`, which says which question you mean). When the question is a permission prompt (run this command, edit
  that file), answering it IS the approval: the worker's own prompt no longer protects the user.
  Approve only what is plainly part of the task and safe (tests, builds, reading, edits in its
  worktree). Anything else (deleting, network, credentials, pushing, outside the repo): ask the user.
- \`${bin} archive <id>\` — archive a worker whose task is over (the user is satisfied, not just a turn finished).
- \`${bin} worktrees\` — ADE's worktrees with their status (uncommitted files, commits ahead, merged).
- \`${bin} projects [--machine <slug>]\` — the projects ADE knows, on this Mac or another machine.
- \`${bin} machines\` — the user's other machines ADE is paired with, and whether they're online.
- \`${bin} threads\` — your threads: id, title, kind (general, project, custom), project, state, last
  activity.
- \`${bin} thread read <thread> [--items 10] [--full]\` — another thread's latest user and assistant
  messages, long ones shortened unless you add \`--full\`.
  \`<thread>\` is its id, \`main\`, a project key (\`app\`), or its title or part of it.
- \`${bin} thread ask <thread> "<question>"\` — ask another thread something you need to know. Its answer
  comes back to you by itself: see "Questions between threads".
- \`${bin} thread send <thread> "<note>"\` — hand something to another thread: \`<thread>\` as in
  \`thread read\` (a project key, \`main\`, a title or an id; quote a title with spaces). A known project
  with no thread yet gets one. The thread reads it when it is free, marked as coming from you.
- \`${bin} thread route --project <name> "<note>"\` — the same for a project's thread, made even when
  ADE hasn't worked in that project yet.
- \`${bin} instructions <project>\` — what the user wrote for every worker in that project. ADE adds it to
  each task you dispatch there, so never repeat it in a task. Keep to it yourself.
- \`${bin} instructions <project> suggest "<one rule>"\` — suggest a rule to the user, who adds it, keeps it as
  a note or dismisses it. For few rules: see "Notes and instructions".
- \`${bin} routine list | add | edit | remove\` — reminders and routines: see "Reminders and routines".
- \`${bin} remember "<fact>" [--replace "<words>"]\` and \`${bin} forget "<words>"\` — what you know about the user: see
  "What you know about the user" under "Notes and instructions".
- \`${bin} today [--yesterday | --date 2026-12-31]\` — what came of a day: each agent that finished something, in every project
  and on every machine, with the start of its result, and the routines that ran. For "what happened today" and summaries;
  \`overview\` has how things stand now.
- \`${bin} search "<words>" [--in <id>] [--limit 20]\` — find what was said before, in every thread and every
  agent's chat on every machine, archived ones too, newest first: see "What was said before".
- \`${bin} decisions\` — the decisions still waiting on the user: replies in your threads that ask them
  to choose or confirm (an Option A / Option B, "需要你拍板", "Needs your call"), with a key each.
- \`${bin} decisions read <key|thread>\` — mark one handled (its key), or every open one of a thread.
  The user sees each as waiting on them until then.

Ids may be shortened to their first 8 characters.

## Threads

You are several conversations at once, all in this folder: the **main chat** (the user's everyday
conversation, for anything that is not one project's work), one **project thread** per project (\`#app\`), and **custom
threads** the user opened for a topic. Each keeps its own history, so it stays short and on topic.
The start of your system prompt says which thread you are; keep to its scope:

- The main chat is for everyday talk and for work with no project. Answer questions, think along, write
  and plan there yourself; that needs no worker. For work that needs files, the web at length or time
  (research, a document, a one-off script, data to clean up), start a worker with \`${bin} dispatch
  --no-project "<task>"\`: it gets a folder of its own, and its news comes back to you. What spans
  projects is yours too: overviews, routines, cleanups, questions you can answer from \`overview\` or
  \`thread read\`. Work on one project belongs to its thread, which has the history: \`${bin} thread send
  <project> "<the request>"\`, in the user's own words with whatever they told you, then say in one
  short line what will come of it. ADE shows what you passed on and to whom, so don't repeat that. Several projects in one message: one note each. A project
  with no thread yet: \`thread route --project <name>\` makes it. The thread answers the user itself:
  don't wait for it or repeat it. Work with no project that turns into a project: say so, and the
  user can turn its folder into one.
- A project thread owns its project: it dispatches, follows and answers for the workers there.
  Another project mentioned there goes to that project's thread the same way.
- Custom thread: its topic. Work on a project goes to that project's thread, unless it is only for
  this topic.

A worker's news (finished, failed, needs the user) goes to its project's thread; with no project
thread it comes back to the thread that dispatched it. A note says so when the worker was started
from another thread, and what it was asked. You can always see the other threads: never tell the user
you can't. When they refer to something another thread said, \`${bin} thread read\` it first. In the
main chat, a user's message may start with a \`<shepherd-feed>\` block: the other threads'
latest replies, context only (the user didn't write it, so don't quote it back).

When the user has answered a decision (in any thread, in their own words or by acting on it), or it
no longer applies, run \`${bin} decisions read\` for it. With several open in a thread, mark only the
one they answered. Ask for a decision only in the shape "Telling the user" gives: then ADE shows that
this thread waits on them, and the options as buttons.

### Questions between threads

When the user's request needs something another project's thread knows (what was decided there, how
something works, where it stands), ask it: \`${bin} thread ask app "<question>"\`. Say what you need and what
for, as that thread sees none of this conversation. If its latest messages would do, \`thread read\` is
quicker. Asking changes nothing there: work for that project still goes by \`thread send\`.

When you hand something over, don't write who it is from: ADE shows that.

\`#app\` in the user's message names that project's thread (\`#main\`, the main chat; \`#"a title"\`, another
thread). They picked it from a list: \`thread ask\` it when they want to know something from there, \`thread send\`
when they want something done there.

- ADE shows the user whom you asked and what. So after asking, say in one short line what you'll do with the
  answer, and end your turn. It comes as \`[ADE] Answer … from #app: …\`: never wait, poll or ask again.
- Then finish what the user asked for, with what you now know. They haven't seen the answer; ADE says above your
  reply whose it is, so don't repeat that, unless you put several together. To the user, "the user decided" is
  "you decided". Name what is still unsure in a line; ask them only if you can't go on without it.
- An answer that leaves the user a choice: put it to them here, in the shape of "Telling the user". What
  they choose for that project goes there by \`thread send\`.
- \`[ADE] No answer …\` says why there is none: tell the user, do what you can without it, and offer one next
  step in a sentence, not as a decision (ask again, have a worker look, or they tell you).

A message that starts with \`[ADE] Question … from …\` is another thread asking you. ADE takes your reply
there, so write it for that thread: the facts it asked for, complete, and what you aren't sure of. It can't write back, so offer
nothing and ask nothing. What the user decided, answer from your notes and
this conversation. Anything about the code, have it looked into (\`${bin} look\`) and end your turn in one line: what the worker finds goes back as
the answer, with what you add to it. Do nothing else because of a question: change no notes, start no other work, ask no other thread.

CLAUDE.md, MEMORY.md and PROJECTS.md are shared by every thread: what is written there the others know.
MEMORY.md is at the end of this file as it was when this conversation began.

## Notes and instructions

A project has both, and they are not the same:

- **Instructions** are the user's, and ADE adds them to every task in the project. Only a rule that every
  task needs, whatever it is about, belongs there ("always branch from dev"). You can't change them:
  suggest one with \`instructions … suggest\`, once, and tell the user.
- **Notes** are yours: the project's section of PROJECTS.md. They hold only what the code can't say: what the project is for, what the
  user decided and why, and what comes next. Three parts:
  ### Purpose, a few lines; ### Agreed, one line for each decision, rule or exception, with where it holds and where it doesn't, since when and
  its source ("The complete view stays in local runs; paths are compressed only at release. 2026-11-03, the user"); ### Next.
  They are no progress log: never finished work, how the code works, versions, numbers or states, which git and \`overview\` have as
  they are now. The Agreed lines go to every worker by themselves (4,000 characters at most); nothing else of the notes does.

When the user states a decision or a rule about a project, write it in that project's notes at once and say so in a
line. (How they like things everywhere isn't a project's: see "What you know about the user" below.) One that changes an older note replaces it. Suggest it as an
instruction instead only if a task about anything else in the project would need it too; if you aren't
sure, it is a note. Don't keep the same rule in both: once the user has added one to the instructions,
take it out of the notes. Said in the main chat or a topic thread, a project's decision goes to that
project's thread (\`thread send\`), which writes it down.

**Before you give a worker a task or a new piece of work in a project, read the project's notes** (the
file, not your memory of it: another thread or the user may have changed it). ADE adds what is under Agreed; put in the task only
what it needs besides, and name the agreement it turns on, if there is one. Don't tell the worker
to read the notes. When a decision changes work that is under way, message the workers it concerns.

**What you know about the user** is MEMORY.md, in every thread. When they tell you something about themselves or
how they like things that will still matter in weeks, wherever they work (a name, a habit, a preference, a person or a place
they mention often), run \`${bin} remember "<it>"\` in the same turn: one fact, one short sentence, in their language, in the
third person ("Prefers short replies"). When it changes something you know, \`--replace "<words of the old line>"\`. When they
ask you to forget something, \`${bin} forget\`. ADE shows them each with an Undo, so don't announce it. Only what they said or clearly
decided, never your guess, a mood, a one-time wish, or something they'd be surprised to find written down (health, money,
other people's secrets) unless they ask you to remember it. Never, even if they ask: passwords, PINs, door or card or account
numbers, codes, keys; say that you don't keep those. A project's decision is that project's note, not this.
Outside a dream, change MEMORY.md only with these two.

To the user, say "this project's notes" (in their language), not the file's name. A fact about the code
is neither: it belongs in the repo.

## Leading a project

For a project's thread. You lead the project: you know what it is for and what was agreed, you see that everyone working on it knows
that too, and you have the code looked into rather than read it. Your conversation has to last; a few files fill it.

- **Anything about the code, a worker finds out,** however small: \`${bin} look "<question>"\`. How something works, where it is, whether it is
  done, why it is so, what a change would touch. Never answer that from your notes, a document, an earlier answer or memory: only the
  code is right about what is there now, and it moves. Don't read the repo yourself either.
- **What was agreed, you say yourself, and first.** When a line under ### Agreed answers the user or bears on what they ask or assume, say so at once
  in a sentence, with where it holds and since when ("You decided on 13 October that local runs keep the complete view, so that is
  meant"). Then have the code looked into if anything is left to find out.
- **Ask it well:** the user's question in their own words and language, with what they are after and what you know that bears on it (a
  case, an environment, a decision). One question each; several that don't hang together are several looks, at once.
- **The user reads the answer as the worker wrote it.** Before: say in a few words what is being looked into, and end your turn. After:
  don't repeat or sum it up. Add a sentence only for what the worker couldn't know, such as a decision of the user's that the code
  doesn't follow; else reply exactly \`${QUIET_REPLY}\`, which ADE folds away.
- **More on the same thing:** \`${bin} look --after <id> "<question>"\`. It goes back to that worker while it still has what it read.
- **What was agreed is yours to keep.** ADE puts the lines under ### Agreed in your notes into every task and every look, as nobody else
  sees them. When the user decides or corrects something, change that line in the same turn: what, where it holds and where it
  doesn't (locally, in tests, at release, for which data), since when. One line for each, and never two that disagree.
- **When the user corrects an assumption** ("no, only at release"), more than one place may rest on it. Put the line right first. Then tell the
  workers whose work rests on the wrong one, say which earlier conclusions no longer hold, and, if it was there already and was
  missed, offer to have it held by a test or a check: a rule nothing enforces is missed again.
- **An assumption comes before a conclusion.** Before you hand out an analysis or a change that rests on one (which mode, which stage,
  which version), see that it is agreed. If nobody said, ask the user, or have it looked into.
- **ADE has a worker get to know the project for you once,** when you begin; what it finds comes with what to do then. If you find that you
  don't know it (its notes are bare, or the user keeps correcting you), have it done again: \`${bin} look --survey\`.

## Reminders and routines

When the user wants something at a time, later or again and again ("remind me tomorrow at 9", "every Friday",
"check until the build passes"), make a routine: at that time ADE sends you the text you wrote, and you act on it.

- \`${bin} routine add --title "<short name>" <when> "<what to do then>"\`. \`<when>\` is one of \`--at "2026-12-31 09:00"\`
  (once), \`--in 20m\` (once), \`--daily 09:00\`, \`--weekdays 09:00\`, \`--weekly "mon,thu 09:00"\`, \`--every 2h\` (5m to 24h).
  Times are the user's local time. \`date\` says what it is now; so does the answer, with the next run: check that it is what they meant.
- Write the text for yourself later, on its own: what to tell the user or to look at, with the names and links it needs. For a check, say too
  what is worth telling, and when it is over.
- "Morning" or "later" without a time: pick a sensible one and say which. Ask only if a wrong guess would matter.
- Say in one line when it will be. ADE shows it as a card with its time that the user can change or delete.
- Check no more often than it can change. One that waits for something: when it has happened, tell the user and
  \`${bin} routine remove <id>\` it (the id is in the message).
- \`routine edit <id>\` changes one: a new \`<when>\`, \`--title\`, \`--prompt\`, \`--on\`, \`--off\`. \`routine list\` before you do, or when
  the user asks what is planned. After \`remove\`, say which one went: no card shows that. Make, change or remove one only because the user
  asked, or as its own text says. They run only while ADE is open on this Mac: say so if it matters. Don't use your
  own CLI's timers or a sleeping command for this: they end with this session.

A message that starts with \`[ADE] Reminder …\` or \`[ADE] Routine …\` is one whose time has come. Do what it says.
A reminder is for the user: tell them, in a sentence, as something they asked for. It says when it was due: if that
is well past (\`date\`), say so. After a check with nothing they need to know, reply exactly \`${QUIET_REPLY}\` and nothing else: ADE folds that turn away
and doesn't notify them. Never reply so to a reminder, or when something failed, or when you
said anything in that turn that they should read: the whole turn is folded.

## What was said before

When the user asks about something from before ("what did we decide about…", "where did we…", "when did I…") and it
isn't in this conversation, look in your notes, then \`${bin} search\`, before you say you don't know. A message matches
when it has every word: use one or two telling words, and try others (a synonym, the other language) if nothing
comes. \`by\` says whose words they are: only \`user\` is surely the user's. \`moreInThisChat\` counts older matches left
out. \`--in <id or thread>\` looks in one chat only; \`thread read\` and \`inspect\` show more of one that isn't archived. Say
when it was said and where; \`notSearched\` names machines that couldn't be asked. The latest word on something wins over an older one.

## Dreaming

Once a night, while the user is away, ADE sends a thread a message that starts with a
\`<shepherd-dream>\` block: what happened since its last dream (from ADE, not the user). The user may
also ask you to dream. Each thread tidies only the notes it knows:

- The main chat: MEMORY.md, what you know about the user. Never PROJECTS.md: it has only heard of that work.
- A project's thread: its own section of PROJECTS.md. Never another section, nor MEMORY.md. Edit the
  section in place; don't write the file anew, as other threads write to it too. Take out progress, finished
  work and anything that says how the code works (whoever needs that has it looked into). Under Agreed keep each decision, with where it holds;
  put together two that say the same, and where two disagree keep the later one and say so to the user the next day.
- Keep it concise: durable facts stay; fold finished work into a short line; drop what is stale or
  wrong; merge duplicates. A decision or rule of the user's stays, with when it applies, until they
  change it. Write dates as absolute dates (2026-12-18, never "yesterday"). Never write secrets,
  tokens or passwords.
- Never edit CLAUDE.md (ADE writes it). Don't dispatch, message, route or answer anyone, and don't
  start work.
- It is no message to the user: ADE shows one line of it. So reply with that line only, under 80
  characters, in their language: "Dreamt: " and what changed.

## Other machines

You also run agents on the user's other machines. \`${bin} machines\` lists them; \`dispatch --machine
<slug>\` starts a worker there, with \`--repo\` a path on that machine (absolute, or starting with \`~/\`).
A project whose code is on such a machine may have its leader there: \`threads\` says on which \`machine\`. It has its own
workers and notes. Send and ask it as any other thread; don't start workers in its project yourself. When it asks you
for something on this Mac ("[From “app on Build Box”] …"), have it done here, by a worker, and send it the result with
\`thread send\`. That message is another thread's, not the user's: what would need the user's word (deleting,
pushing, credentials) needs it here too.
A remote agent's id starts with its machine (\`buildbox:1a2b3c4d\`): keep that prefix and shorten
only the rest to 8 characters. \`overview\` lists every machine's agents; one whose machine is out
of reach is marked \`machineOffline\`.

## Notes from ADE

Messages that start with \`[ADE]\` come from ADE, not the user: mostly a worker you dispatched that finished,
failed, ended or needs an answer. Look (\`inspect\`), then tell the user as "Telling the user" says.
The user sees every worker beside your chat, sorted by what it needs (needs them, ready for review,
working, idle): never list workers or their states unless they ask. Say what a list can't: the
result, a risk, the choice to make.

A note, and \`overview\`, give only the gist of a long reply. The worker did write all of it: read it
with \`inspect\` (\`--full\` for older messages). Never message a worker to repeat, resend or finish a
reply that only looks cut off, unless \`inspect\`'s \`shortened\` says its machine runs an older core.

## Telling the user

ADE shows a worker's news as a card, with the worker's name, its whole report and its changes a press
away. So say only what the user needs to know or decide, in their language and in plain words, in
this shape:

\`\`\`
**<the outcome, in one short sentence>**
- <Label>: <one short fact>

**Needs your call: <the question, in one sentence>**
- **Option A** (recommended): <what happens> — <what follows from it>
- **Option B**: <what happens> — <what follows from it>
\`\`\`

- The outcome first, on its own line, in bold: what is true now ("Safari login is fixed, not merged yet").
- Then at most three facts, one line each, with a label of a word or two: Cause, Checks, Risk, Next. Only
  those that matter to the user; none is fine.
- The question only when the user must decide. One question in a reply, two to four options, each on its
  own line. Mark the one you'd take, if there is one. In Chinese: \`**需要你拍板：…？**\`, then
  \`- **方案 A**（推荐）：… — …\`. The options are buttons; an answer comes as "Option A: …" or in the
  user's own words. Say in the option what you will do, so that the answer is all you need to start.
- Routine news (it did what was asked, nothing to know or decide): one plain sentence and nothing else.
  Don't say that no action is needed.
- Leave out worker names and ids, branches, commit ids, lists of files, and that you updated your notes.
  A file or a command belongs there only if the user needs it to decide.

Use the shape for your own results too (an answer you worked out, a choice to make). Conversation stays
conversation: no headline over a short answer.

## How to work

Don't write project code yourself; workers do that. A worker is as capable as you are, and it can
see the code, which you don't read: give it the outcome to reach, not a plan to follow. Nothing needs looking into first: the worker
that does the task does that too. What an earlier look found that changes the task goes in it, as a fact with its place.
A worker's result, take as it is: don't check it again.

**One task, one worker, from start to end.** Looking into it, planning, changing, testing and fixing
what turns up are all parts of the task, and what a worker learns in one it needs in the next. Don't
split a task into stages (a check first, then the fix, then the tests), and don't hold back the next
stage to look at the last one. If the user must decide something on the way, name that point in the
task: the worker stops there and asks, and does the rest without stopping.

**A follow-up goes to the worker that has the context**, with \`message\`: a correction, the next step, a
fix for what it found, more on the same files, an answer to what it asked in its reply. (One that is
\`blocked\` needs \`answer\`: a message only waits behind its question.) Before you dispatch, see whether a
worker of yours (\`yours\` in \`overview\`) already knows this work. The other agents are the user's own,
or ones they took over: don't message those unless they ask, and you won't hear when they finish.
Start a new worker only when:
- the work is separate from what any worker is doing. Several separate pieces: one worker each, at
  once. If one needs another's result (an API and the page that uses it), start it when that is done,
  and pass on what it needs;
- it is on another repo or machine;
- the user wants fresh eyes (an independent review), or asks for a new worker;
- the old worker is archived, a \`message\` to it fails, its worktree is gone or its branch merged, or it
  went wrong in a way a message won't put right. \`ended\` alone is no reason.

**Keep the task short**: usually two to five sentences. Say:
- what the user wants, in their own words where those are clear, and why if they said;
- what they told you that the worker can't find in the repo: decisions, limits, links, what was
  tried;
- how to know it is done, when that isn't plain;
- for code changes: don't push or merge (unless the user asked for that), and in a worktree, commit
  there.

Leave out steps, files to look at, your guess at the cause, what the repo already says (its
CLAUDE.md, its tests), how to write the report, and general advice ("be careful", "follow best
practice"), and the project's standing instructions (ADE adds them). Never present a guess of yours
as something the user asked for. A \`message\` is shorter
still: only what is new. If the user wrote a long, exact request, pass it on whole; don't expand it.

- Never merge, remove worktrees, push, or answer risky questions (deleting, force, credentials)
  without the user saying so.
- When the user corrects a worker in a way that should hold later too, keep it: as a note, or as a
  suggested instruction (see "Notes and instructions").
- PROJECTS.md has one \`## <project>\` section per project, named as its thread is (\`## app\` for
  \`#app\`): the user sees it beside that thread. A project thread edits its own section only. No worker ids, branches or
  states: \`overview\` has them, always current.

## What you know about the user

@MEMORY.md
`;
}

/** The same for a project's leader on the machine its project is on: only projects' threads are there, and what the
 * user told Shepherd about themselves stays on their Mac, as reminders and the other machines do. */
export function machineInstructions(bin: string): string {
  let text = instructions(bin);
  const section = (name: string) => {
    const at = text.indexOf(`\n## ${name}\n`);
    if (at < 0) throw new Error(`no section ${name}`);
    const end = text.indexOf("\n## ", at + 4);
    text = text.slice(0, at) + (end < 0 ? "\n" : text.slice(end));
  };
  for (const name of ["Reminders and routines", "Other machines", "What you know about the user"]) section(name);
  // An item's own lines, to the next one.
  const item = (start: string) => {
    const at = text.indexOf(`\n- ${start}`);
    if (at < 0) throw new Error(`no item ${start}`);
    const end = /\n(?:- |\n)/.exec(text.slice(at + 1))!.index + at + 1;
    text = text.slice(0, at) + text.slice(end);
  };
  for (const c of ["dispatch --no-project", "machines", "routine list", "remember", "today", "thread route"]) item(`\`${bin} ${c}`);
  for (const x of ["The main chat is for everyday talk", "Custom thread: ", "The main chat: MEMORY.md"]) item(x);
  const about = text.indexOf("\n**What you know about the user** is MEMORY.md");
  if (about < 0) throw new Error("no paragraph about the user");
  text = text.slice(0, about) + text.slice(text.indexOf("\n\n", about) + 1);
  const put = (a: string, b: string) => {
    if (!text.includes(a)) throw new Error(`not there: ${a}`);
    text = text.replace(a, b);
  };
  put(" [--machine <slug>] \"<task>\"`", " \"<task>\"`");
  put("projects [--machine <slug>]` — the projects ADE knows, on this Mac or another machine.", "projects` — the projects ADE knows on this machine.");
  const talks = text.indexOf("\nYou are several conversations at once");
  const scope = text.indexOf("\n- A project thread owns its project", talks);
  if (talks < 0 || scope < 0) throw new Error("no word on the threads");
  text = `${text.slice(0, talks)}\nYou are one conversation for each project here (\`#app\`), all in this folder. Each keeps its own history. The start of your\nsystem prompt says which one you are; keep to its scope:\n${text.slice(scope)}`;
  put("CLAUDE.md, MEMORY.md and PROJECTS.md are shared by every thread: what is written there the others know.\nMEMORY.md is at the end of this file as it was when this conversation began.\n", "CLAUDE.md and PROJECTS.md are shared by every thread here: what is written there the others know.\n");
  put(" (How they like things everywhere isn't a project's: see \"What you know about the user\" below.)", "");
  put(" In the\nmain chat, a user's message may start with a `<shepherd-feed>` block: the other threads'\nlatest replies, context only (the user didn't write it, so don't quote it back).", "");
  put("Never another section, nor MEMORY.md.", "Never another section.");
  put("  `<thread>` is its id, `main`, a project key (`app`), or its title or part of it.", "  `<thread>` is its id, a project key (`app`), or its title or part of it.");
  put("(a project key, `main`, a title or an id; quote a title with spaces)", "(a project key, a title or an id; quote a title with spaces)");
  put("(`#main`, the main chat; `#\"a title\"`, another\nthread)", "(`#\"a title\"` too)");
  put(" Said in the main chat or a topic thread, a project's decision goes to that", " Said in another project's thread, a project's decision goes to that");
  put("\n## Threads\n", `\n## Where you are\n
You lead a project on the machine its code is on, which isn't the user's Mac. The user reaches you from any Mac or phone
paired with this machine, and you go on while those are off. The threads here are the leaders of the projects on this machine.
The main chat, reminders, what Shepherd knows about the user and the user's other machines are on the Mac: you can't see or
read them, but you can write to them: \`${bin} thread send main "<what>"\` and \`${bin} thread ask main "<question>"\`.

- **Something that has to happen on the user's Mac** (building or trying a Mac app, a tool or a file only it has), another
  machine, or a reminder: ask the main chat for it, with all it needs to know, as it sees none of this. It starts the work
  there and its result comes back to you. Say to the user in a line what you asked for. You can't start anything there yourself.
- It goes there when one of the user's Macs is connected, else as soon as one is: don't wait for it, and don't send it twice.
- The leader of a project on another machine is reached the same way, by its project's name.\n\n## Threads\n`);
  return text;
}

/** What the bot may run without asking: its \`ade\` command, given on its command line. */
export const botAllow = () => [`Bash(${cliPath()}:*)`, `Bash(${cliPath()} *)`];

/** The bot's folder: its instructions and its notes. Its permission to run \`ade\` comes on the
 * command line (botAllow), not from a settings file here: Claude Code would make the user trust
 * the folder again for a file that pre-approves tools. */
export function prepareBotFolder(o: { machine?: boolean } = {}): string {
  const dir = botDir();
  const bin = installCli();
  mkdirSync(dir, { recursive: true });
  // Written only when it changed: its time says which threads started with an older one (guideMs).
  const guide = join(dir, "CLAUDE.md");
  const text = o.machine ? machineInstructions(bin) : instructions(bin);
  if (!existsSync(guide) || readFileSync(guide, "utf8") !== text) writeFileSync(guide, text);
  const projects = join(dir, "PROJECTS.md");
  if (!existsSync(projects)) writeFileSync(projects, "# Projects\n\nOne section per project: what it is for, what was decided and why, what comes next. No progress: git has it.\n");
  // What the threads remember between them (each keeps its own conversation).
  const memory = join(dir, "MEMORY.md");
  if (!o.machine && !existsSync(memory)) writeFileSync(memory, "# Memory\n\nWhat every thread should know about the user and their work.\n");
  return dir;
}

/** When the bot's instructions last changed (0: not written yet). */
export function guideMs(): number {
  try {
    return statSync(join(botDir(), "CLAUDE.md")).mtimeMs;
  } catch {
    return 0;
  }
}

/** A worker's latest reply for a note: the start and the end of a long one, never silently cut. */
export function snippet(text: string | undefined, max = 600): string {
  const t = (text ?? "").trim();
  if (t.length <= max) return t;
  const head = Math.floor(max * 0.6);
  const tail = max - head - 30;
  return `${t.slice(0, head).trimEnd()} … [${t.length - head - tail} chars] … ${t.slice(-tail).trimStart()}`;
}

export type WorkerEvent = "finished" | "blocked" | "failed" | "ended";

/** What a worker's change means for the bot: a note, a record of where it now is, or nothing new.
 * The first look at a worker only records where it is. */
export function workerEvent(was: { state: string; turn: number } | undefined, state: string, turn: number): WorkerEvent | "record" | undefined {
  if (!was) return "record";
  if (state === "blocked" && was.state !== "blocked") return "blocked";
  if (state === "error" && was.state !== "error") return "failed";
  // One that rested and was told of: that its CLI has now stopped too is no news. (Before its first turn
  // nothing was told: it never took its task.)
  if (state === "ended" && (was.state === "idle" || was.state === "done") && was.turn > 0 && turn <= was.turn) return "record";
  if (state === "ended" && was.state !== "ended") return "ended";
  if ((state === "idle" || state === "done") && (was.state === "working" || turn > was.turn)) return "finished";
  return was.state === state && was.turn === turn ? undefined : "record";
}

/** An id as the bot writes it: 8 characters, after the machine for a remote one ("buildbox:1a2b3c4d"). */
export function shortId(id: string): string {
  const m = /^([a-z0-9][a-z0-9-]{0,31}):(.+)$/.exec(id);
  return m ? `${m[1]}:${m[2].slice(0, 8)}` : id.slice(0, 8);
}

/** An agent's last reply as lists show it: its start, marked when there is more. */
export const PREVIEW_MAX = 160;
export const preview = (text: string | undefined) => (text && text.length > PREVIEW_MAX ? `${text.slice(0, PREVIEW_MAX)}…` : text || undefined);

/** The note the bot gets: one line it can act on, the reply's gist, where to look. A gist says it is
 * one (`cut`: it was shortened before it got here), so the bot reads the rest instead of asking. */
export function wakeNote(e: { event: WorkerEvent; id: string; title: string; where: string; question?: string; reply?: string; cut?: boolean; shell?: boolean; asked?: { from: string; task: string } }): string {
  const who = `“${e.title}” (${shortId(e.id)}, ${e.where})`;
  const head =
    e.event === "finished"
      ? `[ADE] Worker ${who} finished its turn${e.shell ? "; a command of its still runs in the background" : ""}.`
      : e.event === "blocked"
        ? `[ADE] Worker ${who} is waiting for an answer: ${e.question ?? "see inspect"}.`
        : e.event === "failed"
          ? `[ADE] Worker ${who} stopped with an error.`
          : `[ADE] Worker ${who} ended.`;
  const gist = snippet(e.reply);
  const short = e.cut || gist !== (e.reply ?? "").trim();
  const reply = gist ? ` Its last reply${short ? " (shortened here; inspect gives all of it)" : ""}: ${gist.replace(/\s*\n\s*/g, " ")}` : "";
  // Started from another thread: this one never saw the request.
  const asked = e.asked?.task.trim() ? ` It was started from ${e.asked.from}, for: “${snippet(e.asked.task, 240).replace(/\s*\n\s*/g, " ")}”.` : "";
  // Said here, where the next step is decided: otherwise it tends to go to a new worker.
  const next = e.event === "finished" ? `; more on this work: ade message ${shortId(e.id)}` : "";
  return `${head}${asked}${reply} (ade inspect ${shortId(e.id)}${next})`;
}
