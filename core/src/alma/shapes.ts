// Shepherd's agents and chat rows, as Alma's phone app reads them: its "herdr" snapshot (workspaces,
// tabs, panes) and its chat items. The app has no published format; these follow its sources
// (ios-native/Alma/Agents/AgentModels.swift).
import { isQuietReply } from "../routines.ts";
import type { ChatItem } from "../chat.ts";
import { isTerminalAgent } from "../remote/phone-api.ts";

export interface Workspace { workspace_id: string; label: string; folder?: string; tab_count: number; machine?: string; git_repo?: boolean; worktree_setting?: WorktreeChoice }
export interface Tab { tab_id: string; workspace_id: string; number: number; label: string; agent_status: string }
export type Pane = { pane_id: string; workspace_id: string; tab_id: string } & Record<string, unknown>;
/** Whether new chats of a project start in a worktree of their own, and from which branch ("" is the default). */
export interface WorktreeChoice { on: boolean; base: string }
export interface Snapshot { version: string; workspaces: Workspace[]; tabs: Tab[]; panes: Pane[] }

/** A place a new chat can start: a project on this Mac or a machine, no project, or Shepherd's threads. */
export interface Place { kind: "project" | "scratch" | "threads"; machine: string; folder?: string }
export const THREADS = "shepherd";
export const placeId = (p: Place): string => (p.kind === "threads" ? THREADS : p.kind === "scratch" ? `none:${p.machine}` : `dir:${p.machine}:${p.folder}`);
export function placeOf(id: string): Place | null {
  if (id === THREADS) return { kind: "threads", machine: "local" };
  const m = /^(none|dir):([^:]+)(?::(.+))?$/s.exec(id);
  if (!m) return null;
  return m[1] === "none" ? { kind: "scratch", machine: m[2]! } : m[3] ? { kind: "project", machine: m[2]!, folder: m[3] } : null;
}

const base = (p: string) => p.split("/").filter(Boolean).pop() ?? p;
const iso = (ts: unknown): string | undefined => {
  if (ts == null) return undefined;
  const d = new Date(ts as string);
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
};

export function agentPlace(a: any): Place {
  const machine = a.machine ?? "local";
  if (a.thread || a.role === "bot") return { kind: "threads", machine: "local" };
  if (a.scratch) return { kind: "scratch", machine };
  return { kind: "project", machine, folder: a.worktree?.repo ?? a.realCwd ?? a.cwd };
}

const BYPASS = new Set(["Bypass permissions", "bypassPermissions", "Full Access", "full-access", "Always proceed", "always-proceed"]);
const AUTO = new Set(["Auto", "auto", "Approve for me", "approve-for-me", "Accept edits", "acceptEdits", "accept-edits"]);
export type Access = "ask" | "auto" | "bypass";
/** A mode (its id or its label) as the app's three levels. */
export const levelOf = (mode: string): Access => (BYPASS.has(mode) ? "bypass" : AUTO.has(mode) ? "auto" : "ask");
/** What an agent may do without asking. `own`: the mode its CLI starts in by itself on its machine, for one
 * that hasn't shown its mode; not known (an older Shepherd there), it is said to have full access rather than less. */
export function accessOf(a: { provider?: string; modeLabel?: string }, own?: string): Access {
  // Pi never asks: its mode is how much it thinks.
  if (a.provider === "pi") return "bypass";
  const mode = a.modeLabel ?? own;
  // (Antigravity says its mode a moment after it starts.)
  return mode ? levelOf(mode) : a.provider === "agy" ? "ask" : "bypass";
}

/** One of Shepherd's threads, or a swarm, asked the user something in its own words: no dialog is up. */
export const waitsForYou = (a: any): boolean => !!(a.asks || a.swarm?.ask) && a.state !== "working" && a.state !== "starting";

/** The app knows an agent as blocked, working, done (over, and not looked at) or idle. */
export function statusOf(a: any): "blocked" | "working" | "done" | "idle" {
  if (a.machineState === "offline") return "idle";
  // One that failed is the user's to look at, as one that asks is.
  if (a.state === "blocked" || a.state === "error") return "blocked";
  if (a.state === "working" || a.state === "starting") return "working";
  if (waitsForYou(a)) return "done";
  // A turn the swarm's board or another thread asked for isn't news.
  return a.unread && !a.swarm?.quiet && !a.answering ? "done" : "idle";
}

const clip = (t: unknown, n: number): string | undefined => {
  const l = typeof t === "string" ? t.replace(/\s+/g, " ").trim() : "";
  return l ? (l.length > n ? `${l.slice(0, n - 1)}…` : l) : undefined;
};
/** The line under a chat's name, beside its folder. A thread has no folder of its own to show: what it last said. */
function underOf(a: any): string | undefined {
  if (a.machineState === "offline") return "Not connected";
  if (waitsForYou(a)) return "Waiting for your answer";
  if (a.state === "error") return clip(a.statusMsg, 90) ?? "Stopped on an error";
  if (a.state === "ended" && !a.asleep) return "Stopped";
  if (a.thread || a.role === "bot") return clip(a.lastText, 90) ?? (a.thread?.kind === "general" ? "Daily chat, and work with no project" : "No messages yet");
  return a.title;
}

export interface SnapshotInput {
  agents: any[];
  machines: { slug: string; name: string }[];
  /** Known projects by machine, so a new chat can start where no agent is yet. */
  projects: { machine: string; path: string; name?: string; real?: string; git?: boolean }[];
  version: string;
  /** The mode a CLI starts in by itself on a machine, where that is known. */
  own?: (machine: string, provider: string) => string | undefined;
  /** The worktree choice of a workspace, by its id. */
  worktrees?: Record<string, WorktreeChoice>;
  /** New chats the phone itself made: shown though nothing was said in them yet. */
  made?: ReadonlySet<string>;
  /** The pane id the phone knows an agent by, where it isn't the agent's own (a tab made before its agent). */
  pane?: (agent: string) => string;
  /** Tabs waiting for their agent. */
  empty?: { pane: string; place: Place; label?: string }[];
}

/** The app offers Edit, Retry and Rewind by the session's kind, spelled exactly. Codex can't go back in its
 * conversation, and the app stops the agent before it asks: spelled so, it offers none of them. */
export const sessionOf = (a: any) => ({ agent: a.provider === "codex" ? "Codex" : a.provider, kind: "id", value: a.id });

export function snapshotOf(o: SnapshotInput): Snapshot {
  const names = new Map(o.machines.map((m) => [m.slug, m.name]));
  const spaces = new Map<string, Workspace>();
  const space = (p: Place, name?: string): Workspace => {
    const id = placeId(p);
    let w = spaces.get(id);
    if (!w) {
      w = {
        workspace_id: id,
        label: p.kind === "threads" ? "Shepherd" : p.kind === "scratch" ? "No project" : name || base(p.folder!),
        tab_count: 0,
        ...(p.folder ? { folder: p.folder } : {}),
        ...(p.machine !== "local" ? { machine: names.get(p.machine) ?? p.machine } : {}),
      };
      spaces.set(id, w);
    }
    return w;
  };
  const shown = o.agents.filter((a) => a?.id && !isTerminalAgent(a) && (!a.blank || a.thread || o.made?.has(a.id)));
  const paneOf = (id: string) => o.pane?.(id) ?? id;
  // Shepherd's own threads lead; the rest by what moved last.
  space({ kind: "threads", machine: "local" });
  const order = [...shown].sort((a, b) => Number(!!b.thread) - Number(!!a.thread) || (b.activityMs ?? 0) - (a.activityMs ?? 0));
  for (const a of order) space(agentPlace(a), a.worktree?.repoName ?? a.project);
  for (const p of o.projects) {
    const w = space({ kind: "project", machine: p.machine, folder: p.real ?? p.path }, p.name);
    if (p.git) w.git_repo = true;
  }
  for (const m of o.machines) space({ kind: "scratch", machine: m.slug });
  for (const w of spaces.values()) {
    // Where an agent has a worktree there is a repository, whether or not its machine says so.
    if (order.some((a) => a.worktree && placeId(agentPlace(a)) === w.workspace_id)) w.git_repo = true;
    if (w.git_repo) w.worktree_setting = o.worktrees?.[w.workspace_id] ?? { on: false, base: "" };
  }
  const lead = new Map<string, string>();
  for (const a of shown) if (a.swarm?.name === "coordinator") lead.set(a.swarm.id, a.id);
  const tabs: Tab[] = [];
  const panes: Pane[] = [];
  const add = (w: Workspace, pane: string, label: string, status: string, more: Record<string, unknown>) => {
    tabs.push({ tab_id: `tab:${pane}`, workspace_id: w.workspace_id, number: ++w.tab_count, label, agent_status: status });
    panes.push({ pane_id: pane, workspace_id: w.workspace_id, tab_id: `tab:${pane}`, agent_status: status, ...more });
  };
  // By age within a workspace, so tabs keep their places.
  for (const a of [...shown].sort((x, y) => (x.createdMs ?? 0) - (y.createdMs ?? 0) || (x.id < y.id ? -1 : 1))) {
    const status = statusOf(a);
    const parent = a.swarm && a.swarm.name !== "coordinator" ? lead.get(a.swarm.id) : undefined;
    add(space(agentPlace(a)), paneOf(a.id), a.title || a.providerLabel || a.provider, status, {
      ...(a.thread || a.role === "bot" ? {} : { cwd: a.cwd }),
      agent: a.provider,
      terminal_title_stripped: underOf(a),
      agent_session: sessionOf(a),
      permission_mode: accessOf(a, o.own?.(a.machine ?? "local", a.provider)),
      // To the minute: the app shows no finer, and each change is a frame to the phone.
      last_active: Math.floor((a.activityMs ?? a.createdMs ?? 0) / 60_000) * 60_000,
      ...(a.resumeAtMs && status !== "blocked" ? { scheduled_resume: { send_at: a.resumeAtMs, auto: true } } : {}),
      ...(a.state === "error" ? { blocked_kind: "disconnected" } : status === "blocked" ? { blocked_kind: /\?\s*$/.test(a.prompt?.question ?? "") && !/^(do you want|allow|would you like)/i.test(a.prompt?.question ?? "") ? "ask" : "approve" } : {}),
      ...(a.asleep ? { sleeping: true } : {}),
      // (Under its coordinator a row is named by this, not by its tab.)
      ...(parent ? { parent_pane_id: paneOf(parent), label: a.swarm.name } : {}),
    });
  }
  for (const e of o.empty ?? []) add(space(e.place, e.label), e.pane, e.label ?? "New chat", "unknown", { ...(e.place.folder ? { cwd: e.place.folder } : {}) });
  return { version: o.version, workspaces: [...spaces.values()], tabs, panes };
}

const LISTS = { workspaces: "workspace_id", tabs: "tab_id", panes: "pane_id" } as const;

/** What changed between two snapshots, as the app applies it (HerdrSnapshotDelta.swift); null when nothing did. */
export function deltaOf(a: Snapshot, b: Snapshot): Record<string, unknown> | null {
  const lists: Record<string, unknown> = {};
  for (const [k, id] of Object.entries(LISTS) as [keyof typeof LISTS, string][]) {
    const was = new Map((a[k] as any[]).map((x) => [x[id], JSON.stringify(x)]));
    const now = b[k] as any[];
    const ids = now.map((x) => x[id] as string);
    const here = new Set(ids);
    const upsert = now.filter((x) => was.get(x[id]) !== JSON.stringify(x));
    const remove = [...was.keys()].filter((x) => !here.has(x));
    const kept = [...was.keys()].filter((x) => here.has(x));
    const moved = ids.length !== kept.length || ids.some((x, i) => x !== kept[i]);
    if (upsert.length || remove.length || moved) lists[k] = { ...(upsert.length ? { upsert } : {}), ...(remove.length ? { remove } : {}), ...(moved ? { order: ids } : {}) };
  }
  const set = a.version !== b.version ? { version: b.version } : undefined;
  return Object.keys(lists).length || set ? { ...(set ? { set } : {}), ...(Object.keys(lists).length ? { lists } : {}) } : null;
}

// ---- chat rows ---------------------------------------------------------------------------

const imageUrl = (path: string) => ({ url: `/api/herdr/file?path=${encodeURIComponent(path)}` });
const images = (paths: unknown) => (Array.isArray(paths) ? paths.filter((p): p is string => typeof p === "string" && p.startsWith("/")).map(imageUrl) : []);

/** A row's diff lines as the two texts the app's own diff view compares. */
function sides(diff: string): { old_string: string; new_string: string } {
  const old: string[] = [];
  const now: string[] = [];
  for (const l of diff.split("\n")) {
    if (l.startsWith("@@")) continue;
    if (!l.startsWith("+")) old.push(l.slice(1));
    if (!l.startsWith("-")) now.push(l.slice(1));
  }
  return { old_string: old.join("\n"), new_string: now.join("\n") };
}

/** A patch over several files, by file: each starts under an "@@ path" line, and so does a hunk, so only
 * the names the row's title lists count (as the Mac app has it, lib/edits.ts). */
function filesOf(it: Extract<ChatItem, { kind: "tool" }>): { path: string; diff: string }[] {
  if (it.name !== "apply_patch" || !it.diff) return [];
  const title = `, ${it.title.replace(/^Edit /, "")}, `;
  const out: { path: string; lines: string[] }[] = [];
  for (const l of it.diff.split("\n")) {
    const p = /^@@ (?:Add |Delete )?(\S.*)$/.exec(l)?.[1];
    if (p && title.includes(`, ${base(p)}, `)) out.push({ path: p, lines: [] });
    else out.at(-1)?.lines.push(l);
  }
  return out.map((f) => ({ path: f.path, diff: f.lines.join("\n") }));
}

const COMMANDS = new Set(["bash", "shell", "exec_command", "local_shell", "run_command", "exec"]);

function toolOf(it: Extract<ChatItem, { kind: "tool" }>): Record<string, unknown> {
  const input: Record<string, unknown> = {};
  let name = it.name;
  if (COMMANDS.has(name.toLowerCase())) {
    name = "Bash";
    input.command = it.detail ?? it.title;
  } else if (it.diff !== undefined) {
    name = "Edit";
    input.file_path = it.detail && !it.detail.includes("\n") ? it.detail : it.title.replace(/^\w+ /, "");
    Object.assign(input, sides(it.diff));
  } else if (it.todos) {
    // The name under which the app draws a list.
    name = "TodoWrite";
    input.todos = todoRows(it.todos);
  } else if (it.name === "Read" || it.name === "read") input.file_path = it.detail;
  else if (it.sub || it.name === "Task" || it.name === "Agent") Object.assign(input, { description: it.title.replace(/^Agent · /, ""), prompt: it.detail ?? "" });
  else if (it.detail) input.detail = it.detail;
  // "Read main.ts" beside the app's own "Read" says it twice.
  const summary = it.title.replace(new RegExp(`^${name.replace(/[^\w]/g, "\\$&")} (?=\\S)`, "i"), "");
  return {
    id: it.id,
    name,
    summary,
    input,
    ...(it.result !== undefined ? { result: it.result + (it.resultChars ? `\n… ${it.resultChars.toLocaleString("en")} characters in all` : "") } : {}),
    result_images: images(it.imagePaths),
    is_error: it.status === "error",
    done: it.status !== "running",
  };
}

/** Settings the composer shows: the Mac's chat leaves their rows out too. */
const QUIET = new Set(["/model", "/effort", "/fast", "/permissions", "/rewind", "/plan"]);
/** What the core puts around a user's words, for the agent alone. */
const FEED = /<shepherd-feed>[\s\S]*?<\/shepherd-feed>\s*/g;
const RULES = /\s*<project-instructions\b[^>]*>[\s\S]*?<\/project-instructions>/g;
/** The hints for the bot at a note's end. */
const HINT = /\s*\(ade inspect [\w:-]+(?:; more on this work: ade message [\w:-]+)?\)\.?\s*$/;
const heading = (t: string) => clip(t.split("\n").find((l) => l.trim()), 120) ?? "";

/** A message in the user's place that the user didn't write: the app folds these under who sent them. */
function sentBy(it: Extract<ChatItem, { kind: "user" }>, text: string): { from: string; text: string }[] | null {
  if (/^\s*\[ADE\]/.test(text)) return [{ from: "Shepherd", text: text.replace(/^\s*\[ADE\]\s*/, "").replace(HINT, "") }];
  const m = /^\s*\[From (the main chat|“[^”]*”)\]\s*/.exec(text);
  if (m) return [{ from: m[1]!.replace(/^the main chat$/, "Shepherd").replace(/[“”]/g, ""), text: text.slice(m[0].length) }];
  if (it.swarm?.kind === "posts" && it.swarm.posts?.length) return it.swarm.posts;
  if (it.swarm?.kind === "brief") return [{ from: "coordinator", text }];
  if (it.from === "parent") return [{ from: "parent agent", text }];
  return null;
}

/** One of our rows is one of the app's, but for a command with output, a patch over several files and posts
 * from a swarm's board, which are more, and a setting's command, which is none. */
export function itemsOf(it: ChatItem): Record<string, unknown>[] {
  // What a dream did and said is behind its one line.
  if (it.dream && it.kind !== "user" && !(it.kind === "system" && it.tone === "error")) return [];
  const time = iso(it.ts);
  const at = time ? { time } : {};
  switch (it.kind) {
    case "user": {
      if (it.dream || /^\s*<shepherd-dream\b/.test(it.text)) return [{ id: it.id, kind: "notice", text: "Shepherd went over its notes for the night.", ...at }];
      const text = it.text.replace(RULES, "").replace(FEED, "").trimStart();
      const by = sentBy(it, text);
      if (by) return by.map((p, i) => ({ id: i ? `${it.id}:${i}` : it.id, kind: "teammate", from: p.from, summary: heading(p.text), text: p.text, ...at }));
      return [{ id: it.id, kind: "user", text, images: images(it.imagePaths), ...at }];
    }
    case "assistant":
      if (isQuietReply(it.text)) return [{ id: it.id, kind: "notice", text: "Nothing to report.", ...at }];
    case "thinking":
      return [{ id: it.id, kind: it.kind, text: it.text, ...at }];
    case "tool": {
      // What Shepherd wrote down of the user, or forgot: said, as the Mac's chat does (undone by telling it).
      const kept = /(^|[\s/])ade\s+(?:remember|forget)\b/.test(it.detail ?? "") ? [...(it.result ?? "").matchAll(/"change":\s*(\{(?:[^{}"]|"(?:[^"\\]|\\.)*")*\})/g)] : [];
      const said = kept.flatMap((m) => {
        try {
          const c = JSON.parse(m[1]!);
          return [c.text ? `Remembered: ${c.text}${c.old ? ` (was: ${c.old})` : ""}` : `Forgot: ${c.old}`];
        } catch {
          return [];
        }
      });
      if (said.length) return [{ id: it.id, kind: "notice", text: said.join("\n"), ...at }];
      const files = filesOf(it);
      if (files.length < 2) return [{ id: it.id, kind: "tool", tool: toolOf(it), ...at }];
      return files.map((f, i) => {
        const id = i ? `${it.id}:${i}` : it.id;
        const one = { ...it, id, title: `Edit ${base(f.path)}`, detail: f.path, diff: f.diff, result: i ? undefined : it.result, resultChars: i ? undefined : it.resultChars };
        return { id, kind: "tool", tool: toolOf(one), ...at };
      });
    }
    case "system":
      return [{ id: it.id, kind: it.tone === "recap" ? "recap" : "notice", text: it.text, ...at }];
    case "command":
      if (QUIET.has(it.text.trim().split(/\s/)[0]!)) return [];
      return [{ id: it.id, kind: "notice", command: "input", text: it.text, ...at }, ...(it.output ? [{ id: `${it.id}:out`, kind: "notice", command: "output", text: it.output, ...at }] : [])];
  }
}

/** The app's keys for "send what waits now" (Claude Code's own): with Shepherd's queue, api.ts sends it. */
export const SEND_NOW = ["ctrl+x", "ctrl+s"];
export const queuedOf = (a: any): { id: string; text: string; send_keys: string[] }[] => (a?.queued ?? []).map((q: any) => ({ id: String(q.key), text: String(q.text ?? ""), send_keys: SEND_NOW }));
function todoRows(items: any[]): Record<string, unknown>[] {
  return items.map((t) => ({ content: t.text, status: t.status, ...(t.active ? { activeForm: t.active } : {}) }));
}
export const todosOf = (a: any): Record<string, unknown>[] => todoRows(a?.todos?.items ?? []);
export const settingsOf = (a: any): Record<string, unknown> => ({
  // The one picked last, before the first reply that names it.
  ...(a?.modelChoice?.id || a?.usage?.model || a?.model ? { model: a.modelChoice?.id ?? a.usage?.model ?? a.model } : {}),
  ...(a?.effort ? { effort: a.effort } : {}),
  ...(a?.usage?.context ? { contextTokens: a.usage.context } : {}),
  ...(a?.usage?.window ? { contextWindow: a.usage.window } : {}),
});
