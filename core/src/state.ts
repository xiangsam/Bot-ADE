// Small persistent ADE state (~/.ade/state.json): seen turns, recent projects, archive.
import type { FarAsk, Waiting } from "./mail.ts";
import type { Look, Survey } from "./looks.ts";
import type { Ask } from "./asks.ts";
import type { NotesMove } from "./notes.ts";
import type { ProjectRules } from "./bot.ts";
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import type { Routine } from "./routines.ts";
import type { Days } from "./today.ts";
import type { MemoryChange } from "./memory.ts";
import type { DreamSetting } from "./dream.ts";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { Worktree } from "./worktrees.ts";

export interface ArchivedAgent {
  id: string;
  provider: string;
  cwd: string;
  title?: string;
  customTitle?: string;
  sessionId?: string;
  model?: string;
  mode?: string;
  /** The reasoning effort it was started with, and Codex's fast tier. */
  effort?: string;
  fast?: boolean;
  /** The bot, or a worker the bot dispatched (its id): kept so they come back as they were. */
  role?: string;
  dispatcher?: string;
  /** A bot's thread kind, and a project thread's key (or a worker's project thread). */
  thread?: string;
  project?: string;
  archivedMs: number;
  createdMs?: number;
  /** The worktree it worked in, to make again if it was removed when the agent comes back. */
  worktree?: { repo: string; branch: string; path: string; newBranch?: boolean; baseBranch?: string; base?: string };
}

export interface QueuedMessage {
  key: string;
  text: string;
  images: string[];
  ms: number;
  /** The user's message to the General thread: the other threads' feed goes before it when sent. */
  feed?: boolean;
}

export interface Checkpoint {
  n: number;
  /** The working tree when the turn began and when it ended (commits kept by refs). */
  start: string;
  end?: string;
  startMs: number;
  endMs?: number;
  /** Its files were put back as they were before it. */
  restored?: boolean;
  /** The agent was seen working in it (a message that never became a turn is let go). */
  worked?: boolean;
}

export interface AdeState {
  seenTurn: Record<string, number>;
  /** Messages waiting for an agent's turn to end, sent one at a time when it rests. */
  queue?: Record<string, QueuedMessage[]>;
  /** Agents pinned to the top of the sidebar. */
  pinned?: string[];
  /** A message to send an agent at a time: "continue" once a usage limit resets. */
  resumeAt?: Record<string, { at: number; text: string }>;
  /** Agents whose CLI Shepherd stopped after they sat idle (auto-snooze): they wake on the next message. */
  asleep?: string[];
  /** Every agent's terminal as Shepherd last knew it, by agent: herdr-core may forget a finished
   * terminal, and the agent stays (ended, resumable) on this record. Gone when it is archived. */
  kept?: Record<string, KeptTerm>;
  /** Agents marked unread by hand (until they are next looked at). */
  markedUnread?: string[];
  /** Each dispatched worker's state and turn as the bot last heard of it: survives a restart, so a
   * worker that finished while ADE was closed is still reported. */
  botSeen?: Record<string, { state: string; turn: number }>;
  /** Shepherd's workers here whose result the bot (on the Mac) has: the turn it heard. They rest sooner. */
  rested?: Record<string, number>;
  /** Workers the bot dispatched on other machines: the thread that dispatched each and its
   * project thread's key, for routing their news. */
  remoteWorkers?: Record<string, { by?: string; project?: string; task?: string; repo?: string }>;
  /** What threads had looked into, by worker; and each project's survey, by its thread's key (looks.ts). */
  looks?: Record<string, Look>;
  surveys?: Record<string, Survey>;
  /** What the leaders here have to say to the user's Macs (mail.ts), what came lately, and the Mac each was last written to from. */
  mail?: Waiting[];
  mailSeen?: string[];
  /** Projects' threads that went to live on their machine (`to`), or why one can't yet. */
  moves?: Record<string, { to?: string; at: number; why?: string; /** The old thread, until it is archived. */ closing?: string; /** Its workers, while it isn't known whether the leader there has them: nobody here is told of them. */ gave?: string[]; on?: string }>;
  /** On a machine: what a Mac wants to send here with a project's thread, until that Mac says to go ahead. */
  arriving?: Record<string, Record<string, unknown>>;
  /** On a machine: what was said last in a leader's conversation on each Mac it came from, until the user writes to it. */
  past?: Record<string, Record<string, string>>;
  lastMac?: Record<string, string>;
  /** Questions a thread on another computer is to answer. */
  farAsks?: FarAsk[];
  /** Where a project's code is, as the user said it with /explore, by its thread's key. */
  places?: Record<string, { repo: string; machine?: string }>;
  /** The sessions of workers Shepherd started (the latest 3,000). */
  workerSessions?: string[];
  /** Questions between Shepherd's threads whose answer hasn't got back yet (see asks.ts). */
  asks?: Ask[];
  /** Those the user stopped waiting for (the latest 100). `told`: the thread that asked has heard. */
  stoppedAsks?: { id: string; from: string; name: string; question: string; told?: true }[];
  /** What the user wrote for every worker Shepherd starts in a project, by its thread's key. */
  projectRules?: Record<string, ProjectRules>;
  /** Agents the user handed over to Shepherd (any agent, on any machine): its project thread
   * follows them as it follows its own workers, until the user writes to one again. */
  managed?: Record<string, { since: number; project?: string; title?: string }>;
  /** Workers Shepherd dispatched that the user took over: no longer Shepherd's (newest last). */
  released?: string[];
  /** Each agent's turns as snapshots of its working tree (see git.ts): the latest 20. */
  checkpoints?: Record<string, Checkpoint[]>;
  projects: Array<{ path: string; lastUsedMs: number; pinned?: boolean }>;
  archived: ArchivedAgent[];
  prefs: Record<string, unknown>;
  /** The Inbox's replies that asked the user to decide, by "<thread>:<item>": when marked read
   * (a time), or marked unread again (minus the time). Shared by the app and the phones. */
  decisionsRead?: Record<string, number>;
  /** First messages waiting for their CLI to be ready, by agent: kept so a core restart in the
   * meantime still sends them. */
  pending?: Record<string, string>;
  /** Claude Code /rewinds that restored the conversation, by agent, until Claude writes its next
   * message: its transcript still has what was dropped, so a core restart reading it again cuts
   * there too. Only for that terminal and session: a resumed Claude loads the old messages again. */
  rewound?: Record<string, { term: string; session: string; item: string; leaf?: string }>;
  /** Slash commands sent to each CLI (names, newest last), offered even when no list has them. */
  usedCommands?: Record<string, string[]>;
  /** Scratch folders turned into projects (see scratch.ts). */
  promoted?: string[];
  /** Worktrees ADE made (see worktrees.ts). */
  worktrees?: Worktree[];
  /** The bot's routines (see routines.ts), and when they were last looked at. */
  routines?: Routine[];
  routinesCheckedAt?: number;
  /** Shepherd's nightly dream (see dream.ts): on or off, its time, and how the last one went. */
  dream?: Partial<DreamSetting>;
  /** What came of each day (see today.ts), and what Shepherd was told to remember, to take back (memory.ts). */
  days?: Days;
  memory?: MemoryChange[];
  /** The one-time move of Shepherd's notes to the layout of today (see notes.ts). */
  notes?: NotesMove;
}

export interface KeptTerm {
  address: string;
  cwd: string;
  labels: Record<string, string>;
  created_ms?: number;
  finished_ms?: number;
  exit_code?: number | null;
  /** It has had a message: never taken for a new agent nobody wrote to, whatever its transcript says now. */
  used?: true;
}

export function adeHome(): string {
  return process.env.ADE_HOME ?? join(homedir(), ".ade");
}

export class StateStore {
  state: AdeState;
  private path: string;
  private timer?: NodeJS.Timeout;

  constructor(path = join(adeHome(), "state.json")) {
    this.path = path;
    this.state = { seenTurn: {}, projects: [], archived: [], prefs: {} };
    if (existsSync(path)) {
      try {
        this.state = { ...this.state, ...JSON.parse(readFileSync(path, "utf8")) };
      } catch (e) {
        // Unreadable: kept aside, not written over by the next save.
        const aside = `${path}.corrupt-${Date.now()}`;
        try {
          renameSync(path, aside);
        } catch {}
        process.stderr.write(`state: ${path} could not be read (${(e as Error)?.message ?? e}); moved to ${aside}\n`);
      }
    }
  }

  save() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(), 150);
  }

  flush() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
    mkdirSync(dirname(this.path), { recursive: true });
    // Its own temp file, on disk before it replaces the old one: never a torn state.json.
    const tmp = `${this.path}.${process.pid}.tmp`;
    const fd = openSync(tmp, "w");
    try {
      try {
        // All of it or a throw (writeSync may write only a part, on a disk that is nearly full).
        writeFileSync(fd, JSON.stringify(this.state, null, 2));
        fsyncSync(fd);
      } finally {
        closeSync(fd);
      }
      renameSync(tmp, this.path);
    } catch (e) {
      rmSync(tmp, { force: true });
      throw e;
    }
  }

  touchProject(path: string) {
    const p = this.state.projects.find((x) => x.path === path);
    if (p) p.lastUsedMs = Date.now();
    else this.state.projects.push({ path, lastUsedMs: Date.now() });
    this.state.projects.sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || b.lastUsedMs - a.lastUsedMs);
    this.state.projects = this.state.projects.slice(0, 40);
    this.save();
  }
}
