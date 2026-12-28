// The CLIs' own recent sessions, ADE's or not, so one started in a terminal can be picked up in ADE.
// Read from their transcripts: Claude Code (~/.claude/projects), Codex (~/.codex/sessions), Pi
// (~/.pi/agent/sessions) and Antigravity (~/.gemini/antigravity-cli/brain). Only the start of each file is read.
import { withoutImages } from "./images.ts";
import { closeSync, createReadStream, existsSync, openSync, readdirSync, readSync, statSync } from "node:fs";
import { createInterface } from "node:readline";
import { join } from "node:path";
import { claudeProjectsDir } from "./claude.ts";
import { codexIdFromPath, codexSessionsDir } from "./codex.ts";
import { piSessionsDir } from "./pi.ts";
import { agyDir, agyFolders, agyIdFromPath, agyTranscriptPath } from "./agy.ts";
import { PROVIDERS, type ProviderId } from "./providers.ts";
import { firstLine, releaseOutputs } from "./chat.ts";

export interface CliSession {
  provider: ProviderId;
  sessionId: string;
  cwd: string;
  /** Its first message, as the title. */
  title: string;
  /** Last written. */
  mtimeMs: number;
  /** Messages in the part read (a lower bound for long sessions). */
  messages: number;
}

const HEAD_BYTES = 512 << 10;

/** The file's first lines, and the start of the line the read cut (a huge pasted message). */
function head(path: string): { lines: string[]; cut: string } {
  const fd = openSync(path, "r");
  try {
    const buf = Buffer.alloc(HEAD_BYTES);
    const n = readSync(fd, buf, 0, HEAD_BYTES, 0);
    const lines = buf.subarray(0, n).toString("utf8").split("\n");
    // A file cut short: its last line is incomplete.
    const cut = n === HEAD_BYTES ? lines.pop() ?? "" : "";
    return { lines: lines.filter(Boolean), cut };
  } finally {
    closeSync(fd);
  }
}

/** Does this (cut) transcript line start a message from the user? */
const userLine = (l: string) => /"type":"user"|"type":"USER_INPUT"|"role":"user"|"UserMessage"|"user_message"/.test(l.slice(0, 4000));

/** Newest files first, from `dirs`, at most `max`. */
function newest(files: string[], max: number): { path: string; mtimeMs: number }[] {
  const out: { path: string; mtimeMs: number }[] = [];
  for (const path of files) {
    try {
      out.push({ path, mtimeMs: statSync(path).mtimeMs });
    } catch {}
  }
  return out.sort((a, b) => b.mtimeMs - a.mtimeMs).slice(0, max);
}

const list = (dir: string) => {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
};

/** One transcript as a session: its folder, first message and size. Null for one with nothing said. */
export function readSession(provider: ProviderId, path: string, mtimeMs: number): CliSession | null {
  const { lines, cut } = head(path);
  let cwd = "";
  let sessionIdOf = "";
  if (provider === "agy") {
    sessionIdOf = agyIdFromPath(path) ?? "";
    cwd = agyFolders().get(sessionIdOf) ?? "";
  }
  let sessionId = sessionIdOf || (provider === "claude" ? (path.split("/").pop() ?? "").replace(/\.jsonl$/, "") : provider === "codex" ? codexIdFromPath(path) ?? "" : "");
  for (const l of lines.slice(0, 400)) {
    if (cwd && sessionId) break;
    try {
      const j = JSON.parse(l);
      if (provider === "claude" && typeof j.cwd === "string") cwd ||= j.cwd;
      if (provider === "codex" && j.type === "session_meta") {
        // Codex's own threads (sub-agents, title generation) aren't sessions anyone started.
        if (j.payload?.thread_source && j.payload.thread_source !== "user") return null;
        cwd ||= j.payload?.cwd ?? "";
        sessionId ||= j.payload?.id ?? "";
      }
      if (provider === "pi" && j.type === "session") {
        cwd ||= j.cwd ?? "";
        sessionId ||= j.id ?? "";
      }
    } catch {}
  }
  // A first message too big to read whole still tells the folder.
  if (!cwd && cut) {
    const m = cut.slice(0, 8000).match(/"cwd":("(?:[^"\\]|\\.)*")/);
    try {
      cwd = m ? JSON.parse(m[1]) : "";
    } catch {}
  }
  if (!cwd || !sessionId) return null;
  const projector = PROVIDERS[provider].projector();
  if (!projector) return null;
  let title = "";
  let named = "";
  const users = new Set<string>();
  for (const l of lines) {
    try {
      const u = projector.push(l);
      if (u.title) named = u.title;
      for (const it of u.upserts) if (it.kind === "user" && it.text.trim()) {
        users.add(it.id);
        title ||= firstLine(it.text);
      }
    } catch {}
  }
  // Only a huge first message (a pasted screenshot): a session, but with no title to read.
  if (!users.size && cut && userLine(cut)) return { provider, sessionId, cwd, title: named, mtimeMs, messages: 1 };
  if (!users.size) return null;
  return { provider, sessionId, cwd, title: (named || title).slice(0, 120), mtimeMs, messages: users.size };
}

/** The CLIs' recent sessions, newest first: up to `perProvider` of each, from the last `days`. */
export function listSessions(o: { perProvider?: number; days?: number } = {}): CliSession[] {
  const per = o.perProvider ?? 30;
  const since = Date.now() - (o.days ?? 30) * 86_400_000;
  const found: CliSession[] = [];
  const take = (provider: ProviderId, files: string[]) => {
    let kept = 0;
    // Read a few more than kept: some are empty (opened and left).
    for (const f of newest(files, per * 2)) {
      if (kept >= per || f.mtimeMs < since) break;
      const s = (() => {
        try {
          return readSession(provider, f.path, f.mtimeMs);
        } catch {
          return null;
        }
      })();
      if (s) {
        found.push(s);
        kept++;
      }
    }
  };
  // Claude: one folder per project, a transcript per session (sub-agents live in sub-folders).
  const cdir = claudeProjectsDir();
  take("claude", list(cdir).flatMap((d) => list(join(cdir, d)).filter((f) => f.endsWith(".jsonl")).map((f) => join(cdir, d, f))));
  // Codex: year/month/day folders, newest first, until there are enough.
  const xdir = codexSessionsDir();
  const codex: string[] = [];
  const desc = (p: string) => list(p).sort().reverse();
  outer: for (const y of desc(xdir))
    for (const m of desc(join(xdir, y)))
      for (const d of desc(join(xdir, y, m))) {
        for (const f of list(join(xdir, y, m, d))) if (f.endsWith(".jsonl")) codex.push(join(xdir, y, m, d, f));
        if (codex.length >= per * 4) break outer;
      }
  take("codex", codex);
  const pdir = piSessionsDir();
  take("pi", existsSync(pdir) ? list(pdir).flatMap((d) => list(join(pdir, d)).filter((f) => f.endsWith(".jsonl")).map((f) => join(pdir, d, f))) : []);
  // Antigravity: a folder per conversation, its sub-agents' too: only those it says a user was in.
  take("agy", agyTranscripts());
  return found.sort((a, b) => b.mtimeMs - a.mtimeMs);
}
const agyTranscripts = () => [...agyFolders().keys()].flatMap((id) => agyTranscriptPath(id) ?? []);

/** A CLI session by its id (or the first 8 characters of it, or more), from any time: each CLI's
 * transcript file is named by it (Claude `<id>.jsonl`, Codex `rollout-…-<id>.jsonl`, Pi
 * `…_<id>.jsonl`). With `provider`, only that CLI's. Throws when two sessions match. */
export function findSession(id: string, provider?: ProviderId): { provider: ProviderId; sessionId: string; cwd: string; title: string } | null {
  const want = id.trim().toLowerCase();
  if (want.length < 8 || !/^[\w.-]+$/.test(want)) return null;
  const hits: { provider: ProviderId; path: string }[] = [];
  const ends = (f: string) => {
    if (!f.endsWith(".jsonl")) return false;
    const base = f.slice(0, -6).toLowerCase();
    // The id is the name's end (after "-" or "_"), or the whole name; a prefix of it matches too.
    const tail = base.match(/([0-9a-f]{8}-[0-9a-f-]{27,})$/)?.[1] ?? base;
    return tail === want || tail.startsWith(want);
  };
  const add = (p: ProviderId, path: string) => hits.push({ provider: p, path });
  if (!provider || provider === "claude") {
    const cdir = claudeProjectsDir();
    for (const d of list(cdir)) for (const f of list(join(cdir, d))) if (ends(f)) add("claude", join(cdir, d, f));
  }
  if (!provider || provider === "codex") {
    const xdir = codexSessionsDir();
    for (const y of list(xdir)) for (const m of list(join(xdir, y))) for (const d of list(join(xdir, y, m))) for (const f of list(join(xdir, y, m, d))) if (ends(f)) add("codex", join(xdir, y, m, d, f));
  }
  if (!provider || provider === "pi") {
    const pdir = piSessionsDir();
    for (const d of list(pdir)) for (const f of list(join(pdir, d))) if (ends(f)) add("pi", join(pdir, d, f));
  }
  if (!provider || provider === "agy")
    for (const id of list(join(agyDir(), "brain"))) if (id.toLowerCase().startsWith(want)) add("agy", agyTranscriptPath(id)!);
  const found = hits
    .map((h) => {
      try {
        const s = readSession(h.provider, h.path, statSync(h.path).mtimeMs);
        return s && s.cwd ? s : null;
      } catch {
        return null;
      }
    })
    .filter((x): x is CliSession => !!x);
  const ids = new Set(found.map((f) => `${f.provider}:${f.sessionId}`));
  if (ids.size > 1) throw Object.assign(new Error(`More than one session starts with ${id}: give more of its id.`), { kind: "ambiguous" });
  const f = found[0];
  return f ? { provider: f.provider, sessionId: f.sessionId, cwd: f.cwd, title: f.title } : null;
}

// ---- searching what archived agents said --------------------------------------------------------

type Said = { id: string; kind: "user" | "assistant"; text: string; ts?: string };
/** Each transcript's messages, kept while the file is unchanged (searches run as the user types).
 * Least recently used first out, past SAID_BUDGET characters in all. */
const saidCache = new Map<string, { mtimeMs: number; said: Said[]; chars: number }>();
const SAID_BUDGET = 50_000_000;
let saidChars = 0;
function keepSaid(path: string, mtimeMs: number, said: Said[]) {
  const old = saidCache.get(path);
  if (old) {
    saidChars -= old.chars;
    saidCache.delete(path);
  }
  const chars = said.reduce((n, s) => n + s.text.length, 0);
  // Full: the files already kept stay, rather than each scan pushing out what the next one needs
  // (a search reads them all in the same order, so least-recently-used would never hit).
  if (saidChars + chars > SAID_BUDGET) return;
  saidCache.set(path, { mtimeMs, said, chars });
  saidChars += chars;
}

/** Bumped by each new search: an older one still reading stops, its answer no longer wanted. */
let searchGen = 0;
/** What the search cache holds now, for tests. */
export const saidCacheSize = () => ({ files: saidCache.size, chars: saidChars });
const MAX_SEARCH_FILE = 64 * 1024 * 1024;

/** The user and assistant messages of a CLI session's transcript, read by the provider's own projector. */
export async function said(provider: ProviderId, cwd: string, sessionId: string): Promise<Said[]> {
  const def = PROVIDERS[provider];
  const path = def?.transcriptPath(cwd, sessionId, 0, new Set());
  if (!path || !existsSync(path)) return [];
  const st = statSync(path);
  if (st.size > MAX_SEARCH_FILE) return [];
  const hit = saidCache.get(path);
  if (hit && hit.mtimeMs === st.mtimeMs) {
    // Used again: to the back of the line.
    saidCache.delete(path);
    saidCache.set(path, hit);
    return hit.said;
  }
  const projector = def.projector();
  const items = new Map<string, Said>();
  if (projector)
    // Streamed, line by line: neither the core's other calls nor its memory wait on a whole file.
    // (Its tool outputs are let go at each line: kept, they would push out live agents' own.)
    for await (const line of createInterface({ input: createReadStream(path, "utf8"), crlfDelay: Infinity })) {
      if (!line) continue;
      try {
        for (const it of withoutImages(() => projector.push(line)).upserts)
          if ((it.kind === "user" || it.kind === "assistant") && it.text) items.set(it.id, { id: it.id, kind: it.kind, text: it.text, ts: it.ts });
      } catch {
        // a line the projector can't read
      }
      if (projector.full?.size) releaseOutputs(projector.full);
    }
  const out = [...items.values()];
  keepSaid(path, st.mtimeMs, out);
  return out;
}

/** Every user and assistant message of a transcript of any size, streamed and not kept: for one
 * too big for the cache (a shelved agent's very long chat, searched from ⌘K). */
export async function* saidStream(provider: ProviderId, cwd: string, sessionId: string): AsyncGenerator<Said> {
  const def = PROVIDERS[provider];
  const path = def?.transcriptPath(cwd, sessionId, 0, new Set());
  const projector = path && existsSync(path) ? def.projector() : undefined;
  if (!projector) return;
  for await (const line of createInterface({ input: createReadStream(path!, "utf8"), crlfDelay: Infinity })) {
    if (!line) continue;
    try {
      for (const it of withoutImages(() => projector.push(line)).upserts) if ((it.kind === "user" || it.kind === "assistant") && it.text) yield { id: it.id, kind: it.kind, text: it.text, ts: it.ts };
    } catch {}
    if (projector.full?.size) releaseOutputs(projector.full);
  }
}

/** Archived agents whose conversation has `q` (case-insensitive; "quoted" for exact case): the first
 * hit of each, newest archived first, as a snippet. */
export async function searchArchived(
  list: { id: string; provider: string; cwd: string; sessionId?: string; archivedMs: number }[],
  q: string,
  limit = 30,
): Promise<{ id: string; snippet: string }[]> {
  const exact = /^".+"$/.test(q.trim());
  const needle = exact ? q.trim().slice(1, -1) : q.trim().toLowerCase();
  const gen = ++searchGen;
  if (needle.length < 3) return [];
  const out: { id: string; snippet: string }[] = [];
  for (const a of [...list].sort((x, y) => y.archivedMs - x.archivedMs)) {
    if (gen !== searchGen) return [];
    if (!a.sessionId || !(a.provider in PROVIDERS) || a.provider === "shell") continue;
    for (const m of await said(a.provider as ProviderId, a.cwd, a.sessionId)) {
      const at = exact ? m.text.indexOf(needle) : m.text.toLowerCase().indexOf(needle);
      if (at < 0) continue;
      // From a word's start: the first space in the 30 characters before the hit.
      let from = Math.max(0, at - 30);
      if (from > 0) {
        const sp = m.text.slice(from, at).search(/\s/);
        if (sp >= 0) from += sp + 1;
      }
      const end = at + needle.length + 50;
      out.push({ id: a.id, snippet: `${from > 0 ? "…" : ""}${m.text.slice(from, end).replace(/\s+/g, " ").trim()}${end < m.text.length ? "…" : ""}` });
      break;
    }
    if (out.length >= limit) break;
  }
  return out;
}
