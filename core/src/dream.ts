// Shepherd's nightly dream: once a night, while the user is away, each thread tidies the notes it
// knows: the main chat what Shepherd knows about the user (MEMORY.md), a project's thread its own
// section of PROJECTS.md, when it had news and the user hasn't turned it off. One after another, as
// they share the file. The core decides when (a daily time, as a routine's), builds the message (a
// bounded digest between markers, then the instruction), keeps a copy of both files first, and puts
// back what a dream emptied or cut by more than 80%. The user sees one line of each, never a reply.
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { cleanSchedule, isDue, prevRun, type Routine } from "./routines.ts";

export interface DreamLast {
  at: number;
  ok: boolean;
  error?: string;
  /** Shepherd's "Dreamt: …" line. */
  summary?: string;
  /** No dream that night: the user wasn't away in time, or nothing had happened. */
  skipped?: "busy" | "quiet";
}

export interface DreamSetting {
  enabled: boolean;
  /** Local "HH:MM". */
  time: string;
  last?: DreamLast;
  /** When the last dream that went to Shepherd ended: what the next one reads from. */
  since?: number;
  /** A dream sent and not yet ended: checked on each tick, so a core restart still checks it. */
  pending?: { id: string; date: string; at: number; turn: number; /** A project's (its key); else the main chat's. */ project?: string };
  /** Tonight's threads still to dream, by project key ("": the main chat). `forced`: the user asked for it now. */
  night?: { at: number; left: string[]; forced?: true };
  /** Each project's own: on unless `off`. */
  projects?: Record<string, ProjectDream>;
}
export interface ProjectDream {
  off?: true;
  last?: DreamLast;
  since?: number;
}

export const DREAM_DEFAULT: DreamSetting = { enabled: true, time: "03:00" };
/** No message from the user for this long: they are away. */
export const AWAY_MS = 30 * 60_000;
/** Not away: look again this much later. */
export const RETRY_MS = 15 * 60_000;
/** Still not away this long after the time: no dream that night. */
export const GIVE_UP_MS = 3 * 3_600_000;
/** A dream that hasn't ended this long after it went is checked as it is. */
export const DREAM_TIMEOUT_MS = 30 * 60_000;
/** Nights of copies kept in ~/.ade/bot/.dreams. */
export const KEEP_NIGHTS = 14;
export const DIGEST_MAX = 3_000;
export const MEMORY_FILES = ["MEMORY.md", "PROJECTS.md"] as const;

export const DREAM_RE = /^\s*<shepherd-dream\b[^>]*>[\s\S]*?<\/shepherd-dream>/;

/** The setting as stored, with its defaults and a valid time. */
export function dreamSetting(raw: Partial<DreamSetting> | undefined): DreamSetting {
  const time = cleanSchedule({ kind: "daily", time: raw?.time })?.time ?? DREAM_DEFAULT.time;
  return { ...DREAM_DEFAULT, ...raw, enabled: raw?.enabled ?? true, time } as DreamSetting;
}

/** "2026-12-18" in local time. */
export function localDate(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** As a daily routine is: tonight's time has come, today, and nothing was done about it yet (a
 * dream, or a skip). Missed while ADE was closed: once on opening the same day, never a day late. */
export function dreamDue(d: DreamSetting, now: number): boolean {
  const r: Routine = { id: "dream", title: "Dream", prompt: "", schedule: { kind: "daily", time: d.time }, enabled: d.enabled && !d.pending, last: d.last, createdAt: 0 };
  return isDue(r, now, 0);
}

export type DreamStep = { do: "none" } | { do: "wait"; retryAt: number } | { do: "skip"; skipped: "busy" } | { do: "run" };

/** What the tick does now: nothing, wait for the user to be away (looking again 15 min later),
 * give up for the night (3 h after the time), or dream. */
export function dreamStep(d: DreamSetting, now: number, o: { lastUserActivity: number; retryAt?: number }): DreamStep {
  if (!dreamDue(d, now)) return { do: "none" };
  if (o.retryAt && now < o.retryAt) return { do: "none" };
  if (now - o.lastUserActivity >= AWAY_MS) return { do: "run" };
  if (now - prevRun({ kind: "daily", time: d.time }, now) >= GIVE_UP_MS) return { do: "skip", skipped: "busy" };
  return { do: "wait", retryAt: now + RETRY_MS };
}

// ---- the message ------------------------------------------------------------------------------

export interface DigestThread {
  title: string;
  key: string;
  activityMs: number;
  /** The latest messages, oldest first. */
  messages: { role: "user" | "assistant"; text: string }[];
}
export interface DigestWorker {
  title: string;
  project?: string;
  state: string;
  started: boolean;
  reply?: string;
}

const flat = (s: string, max: number) => {
  const t = stripMarkers(s).replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
};
const hhmm = (ms: number) => {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};

/** What happened since the last dream, in at most ~3,000 characters: each thread with its last
 * activity and its latest user and assistant lines, then the workers. Null when nothing did. */
export function dreamDigest(threads: DigestThread[], workers: DigestWorker[], max = DIGEST_MAX): string | null {
  if (!threads.length && !workers.length) return null;
  const out: string[] = [];
  // (Room kept to say what was left out.)
  let room = max - 120;
  let shown = 0;
  const add = (line: string) => {
    if (room - line.length - 1 < 0) return false;
    out.push(line);
    room -= line.length + 1;
    return true;
  };
  if (threads.length) add("Threads:");
  for (const t of [...threads].sort((a, b) => b.activityMs - a.activityMs)) {
    if (!add(`- #${flat(t.title, 60)} (thread=${flat(t.key, 40)}, last ${localDate(t.activityMs)} ${hhmm(t.activityMs)})`)) break;
    shown++;
    const lastUser = [...t.messages].reverse().find((m) => m.role === "user");
    const lastBot = [...t.messages].reverse().find((m) => m.role === "assistant");
    for (const m of [lastUser, lastBot]) if (m && m.text.trim()) add(`  ${m.role === "user" ? "user" : "you"}: ${flat(m.text, 220)}`);
  }
  if (workers.length && room > 40) add("Workers:");
  for (const w of workers) {
    const head = `- “${flat(w.title, 60)}”${w.project ? ` (${flat(w.project, 40)})` : ""}: ${w.started ? "started, " : ""}${w.state}`;
    if (!add(w.reply?.trim() ? `${head}. Last: ${flat(w.reply, 160)}` : head)) break;
    shown++;
  }
  const left = threads.length + workers.length - shown;
  if (left > 0) out.push(`(${left} more left out here: \`ade threads\` and \`ade overview\` list all.)`);
  return out.length ? out.join("\n") : null;
}

/** The message a thread gets: the digest between markers, then what to do. */
export function dreamMessage(date: string, digest: string | null, project?: string): string {
  const task = project
    ? `This is the nightly dream of the project “${project}” (from ADE, not the user, who is away). Above is what its workers did since the last one; the rest is in this conversation. Read PROJECTS.md and tidy this project's section only (## ${project}), as the "Dreaming" section of CLAUDE.md says: take out progress, finished work and what says how the code works, and keep what was agreed, each line with where it holds. Edit it in place: the other sections and MEMORY.md aren't yours.`
    : `This is your nightly dream (from ADE, not the user, who is away). Above is what happened since the last one. Read MEMORY.md and tidy what you know about the user, as the "Dreaming" section of CLAUDE.md says. Leave PROJECTS.md alone: each project's thread keeps its own section.`;
  return `<shepherd-dream date="${date}">
${digest ?? "Nothing new since the last dream."}
</shepherd-dream>

${task} Don't dispatch, message or route anything, and don't start work. This is no message to the user: reply with one line only, under 80 characters, in their language: "Dreamt: " and what changed.`;
}

/** Is this the dream message (or its row)? */
export const isDreamText = (text: string | undefined) => !!text && DREAM_RE.test(text);
/** The night a dream message is for. */
export function dreamDate(text: string): string | undefined {
  return isDreamText(text) ? /date="([^"]*)"/.exec(text)?.[1] : undefined;
}

/** A text without the core's blocks (the feed, a dream's digest): for excerpts. */
function stripMarkers(s: string): string {
  return s.replace(/<shepherd-(feed|dream)\b[^>]*>[\s\S]*?<\/shepherd-\1>\s*/g, "");
}

/** What Shepherd's reply says it dreamt, as one line: its first "Dreamt: …" (an older dream wrote several). */
export function dreamSummary(reply: string | undefined): string | undefined {
  const line = /^[ \t]*\**Dreamt:\**[ \t]*(\S.*)$/m.exec(reply ?? "")?.[1]?.trim();
  return line && (line.length > 160 ? `${line.slice(0, 159).trimEnd()}…` : line);
}

// ---- the safety net ---------------------------------------------------------------------------

export const dreamsDir = (botDir: string) => join(botDir, ".dreams");

/** Copy MEMORY.md and PROJECTS.md to .dreams/<date>/, and keep the latest 14 nights. */
export function backupMemory(botDir: string, date: string, keep = KEEP_NIGHTS): string {
  const to = join(dreamsDir(botDir), date);
  mkdirSync(to, { recursive: true });
  for (const f of MEMORY_FILES) if (existsSync(join(botDir, f))) copyFileSync(join(botDir, f), join(to, f));
  pruneDreams(botDir, keep);
  return to;
}

export function pruneDreams(botDir: string, keep = KEEP_NIGHTS) {
  const dir = dreamsDir(botDir);
  let nights: string[];
  try {
    nights = readdirSync(dir).filter((n) => /^\d{4}-\d{2}-\d{2}$/.test(n) && statSync(join(dir, n)).isDirectory()).sort();
  } catch {
    return;
  }
  for (const n of nights.slice(0, Math.max(0, nights.length - keep))) rmSync(join(dir, n), { recursive: true, force: true });
}

/** The files as the dream under way began: what it is checked against, and what comes back. */
export const beforeDir = (botDir: string) => join(dreamsDir(botDir), "before");
export function keepBefore(botDir: string) {
  const to = beforeDir(botDir);
  rmSync(to, { recursive: true, force: true });
  mkdirSync(to, { recursive: true });
  for (const f of MEMORY_FILES) if (existsSync(join(botDir, f))) copyFileSync(join(botDir, f), join(to, f));
}

/** After a dream: a file now empty, or cut by more than 80%, is put back from the copy in `from`. Returns the
 * files put back. (A project's part of one: restoreSections in notes.ts.) */
export function restoreShrunk(botDir: string, from: string): string[] {
  const back: string[] = [];
  for (const f of MEMORY_FILES) {
    const copy = join(from, f);
    if (!existsSync(copy)) continue;
    const before = readFileSync(copy, "utf8");
    let now = "";
    try {
      now = readFileSync(join(botDir, f), "utf8");
    } catch {}
    if (before.trim() && (!now.trim() || now.length < before.length * 0.2)) {
      copyFileSync(copy, join(botDir, f));
      back.push(f);
    }
  }
  return back;
}
