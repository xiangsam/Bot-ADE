// Agent manager: ADE agents are herdr-core terminals labelled `ade=agent`.
// One live CLI per agent; the chat view is projected from its transcript and
// the terminal view attaches to the same terminal.
import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { codexIdFromPath, codexOpenRollout, codexRolloutPath, discoverCodexRollout } from "./codex.ts";
import { toolOutput, type ChatItem, type Usage } from "./chat.ts";
import { HcClient, HcError, Kind, type HcTerminal } from "./hc.ts";
import { parsePrompt, type PromptCard } from "./prompt.ts";
import { PROVIDERS, MODES, isProvider, launchArgs, validModel, codexNotifyDir, sessionHookFile, type LaunchOptions, type Projector, type ProviderId } from "./providers.ts";
import { adeHome, StateStore } from "./state.ts";
import { JsonlTail } from "./tail.ts";
import { ClaudeSubagents } from "./subagents.ts";
import { textImages } from "./images.ts";

export const L = {
  kind: "ade",
  id: "ade-id",
  provider: "ade-provider",
  session: "ade-session",
  title: "ade-title",
  model: "ade-model",
  mode: "ade-mode",
} as const;

/** The launch options a terminal's labels carry. */
/** A user's message with the image files its text names: shown as thumbnails, and the paths of
 * files ADE attached taken out of the text. */
function withTextImages(it: Extract<ChatItem, { kind: "user" }>): ChatItem {
  if (!/\.(png|jpe?g|gif|webp|heic|tiff?|bmp)\b/i.test(it.text)) return it;
  const found = textImages(it.text);
  if (!found.paths.length) return it;
  const paths = [...(it.imagePaths ?? []), ...found.paths.filter((p) => !it.imagePaths?.includes(p))];
  return { ...it, text: found.text, imagePaths: paths, images: Math.max(it.images ?? 0, paths.length) };
}

/** A path as a CLI's composer reads it: quoted when it has spaces. */
export const pathArg = (p: string) => (/\s/.test(p) ? `"${p}"` : p);
const launchOf = (labels: Record<string, string> | undefined): LaunchOptions => ({ model: labels?.[L.model], mode: labels?.[L.mode] });

export type AgentState = "starting" | "idle" | "working" | "blocked" | "done" | "error" | "ended";

export interface AgentView {
  id: string;
  terminal: string;
  provider: ProviderId;
  providerLabel: string;
  cwd: string;
  project: string;
  title: string;
  state: AgentState;
  statusKind?: string | null;
  statusMsg?: string;
  turn: number;
  unread: boolean;
  createdMs: number;
  activityMs: number;
  sessionId?: string;
  exitCode?: number | null;
  prompt?: PromptCard | null;
  lastText?: string;
  items: number;
  /** The model and mode it was started with (labels), for the header. */
  model?: string;
  modeLabel?: string;
  /** How full the model's context is, from the transcript. */
  usage?: Usage;
}

class Session {
  id: string;
  provider: ProviderId;
  term: HcTerminal;
  sessionId?: string;
  projector?: Projector;
  subagents?: ClaudeSubagents;
  /** Finished Agent rows already looked up. */
  subagentsDone = new Set<string>();
  /** Background sub-agent rows were settled after the CLI ended. */
  subagentsSettled = false;
  tail?: JsonlTail;
  items = new Map<string, ChatItem>();
  order: string[] = [];
  title?: string;
  customTitle?: string;
  prompt: PromptCard | null = null;
  pendingPrompt?: string;
  lastTranscriptMs = 0;
  lastText?: string;
  promptTimer?: NodeJS.Timeout;
  createdMs: number;
  /** mtime of the SessionStart hook file last read. */
  hookMtime = 0;
  /** When the transcript was last checked for a switch (/clear, /new, ...). */
  switchCheckMs = 0;
  pid?: number;
  flushing = false;
  /** Codex: lsof checks that found no open rollout (the time-window search waits for two). */
  lsofMisses = 0;
  /** Something was sent to the CLI (from the chat or the first message): a Codex rollout must exist. */
  sentAny = false;
  /** Codex: the last text ADE sent and when, to recognise the rollout a /new started. */
  lastSent?: { text: string; ms: number };

  constructor(id: string, provider: ProviderId, term: HcTerminal) {
    this.id = id;
    this.provider = provider;
    this.term = term;
    this.sessionId = term.labels?.[L.session] || undefined;
    this.customTitle = term.labels?.[L.title] || undefined;
    this.createdMs = term.created_ms ?? Date.now();
  }

  upsert(it: ChatItem): boolean {
    const prev = this.items.get(it.id);
    if (!prev) this.order.push(it.id);
    else if (JSON.stringify(prev) === JSON.stringify(it)) return false;
    this.items.set(it.id, it);
    if (it.kind === "assistant") this.lastText = it.text;
    return true;
  }

  clearChat() {
    this.items.clear();
    this.order = [];
    this.title = undefined;
    this.lastText = undefined;
  }

  list(): ChatItem[] {
    return this.order.map((id) => this.items.get(id)!).filter(Boolean);
  }
}

interface TermStream {
  stream: string;
  agentId: string;
  channel: number;
  decoder: TextDecoder;
}

export class AgentManager extends EventEmitter {
  hc?: HcClient;
  private sessions = new Map<string, Session>();
  private openChats = new Set<string>();
  private streams = new Map<string, TermStream>();
  private emitTimer?: NodeJS.Timeout;
  private dirty = new Set<string>();
  private reconnecting = false;
  state = new StateStore();
  connected = false;

  async start() {
    // Housekeeping runs whether or not the first connection succeeds.
    setInterval(() => this.housekeeping(), 1500).unref();
    try {
      await this.connect();
    } catch (e) {
      this.emit("connection", { connected: false, error: String((e as Error)?.message ?? e) });
      this.scheduleReconnect();
    }
  }

  private async connect() {
    const hc = new HcClient();
    hc.on("log", (s) => this.emit("log", `hc: ${s}`));
    hc.on("exit", (err) => {
      this.connected = false;
      this.emit("connection", { connected: false, error: String(err?.message ?? err) });
      for (const s of this.streams.values()) this.emit("term.closed", { stream: s.stream, reason: "disconnected" });
      this.streams.clear();
      this.scheduleReconnect();
    });
    hc.on("subscription-closed", () => {
      if (this.hc !== hc) return;
      this.emit("log", "event subscription closed; resubscribing");
      hc.subscribe({ labels: { [L.kind]: "agent" } }, (msg) => this.onEvent(msg))
        .then(() => this.resync())
        .catch(() => hc.close());
    });
    await hc.connect();
    this.hc = hc;
    const snap = await hc.subscribe({ labels: { [L.kind]: "agent" } }, (msg) => this.onEvent(msg));
    // Finished terminals are not in the live snapshot; list them too.
    const all = await hc.call("terminal.list", { all: true, labels: { [L.kind]: "agent" } }).catch(() => null);
    const seen = new Set<string>();
    for (const t of [...snap.terminals, ...(all?.terminals ?? [])]) {
      if (seen.has(t.address)) continue;
      seen.add(t.address);
      let full = t;
      if (!t.labels) full = await hc.call("terminal.get", { terminal: t.address }).catch(() => t);
      this.adopt(full);
    }
    // Agents whose terminals vanished while we were away (only when the full list came back).
    for (const s of all ? [...this.sessions.values()] : []) {
      if (!seen.has(s.term.address)) {
        s.tail?.stop();
        this.sessions.delete(s.id);
        this.openChats.delete(s.id);
        this.emit("agent.removed", { id: s.id });
      }
    }
    this.connected = true;
    this.emit("connection", { connected: true, version: hc.version });
    this.emitAll();
  }

  private scheduleReconnect() {
    if (this.reconnecting) return;
    this.reconnecting = true;
    let delay = 500;
    const attempt = async () => {
      try {
        await this.connect();
        this.reconnecting = false;
      } catch (e) {
        delay = Math.min(delay * 2, 8000);
        setTimeout(attempt, delay);
      }
    };
    setTimeout(attempt, delay);
  }

  private adopt(t: HcTerminal): Session | undefined {
    const labels = t.labels ?? {};
    const id = labels[L.id];
    const provider = labels[L.provider];
    if (!id || !isProvider(provider)) return undefined;
    let s = this.sessions.get(id);
    if (s) {
      // A resumed agent moves to a new terminal; keep the newest live one.
      if (s.term.address !== t.address && s.term.state === "live" && t.state !== "live") return s;
      s.term = { ...s.term, ...t };
      if (labels[L.session]) s.sessionId = labels[L.session];
      return s;
    }
    s = new Session(id, provider, t);
    const waiting = this.state.state.pending?.[id];
    if (waiting && t.state === "live") s.pendingPrompt = waiting;
    this.sessions.set(id, s);
    this.startTail(s);
    this.markDirty(id);
    return s;
  }

  private startTail(s: Session) {
    const def = PROVIDERS[s.provider];
    s.projector = def.projector();
    if (!s.projector) return;
    const claimed = () => new Set([...this.sessions.values()].map((x) => x.sessionId).filter(Boolean) as string[]);
    // Codex: the open-file check (lsof) names the rollout; the time-window search, which can
    // pick another Codex's rollout in the same folder, is only the fallback after it found none twice.
    const resolve = () =>
      s.provider === "codex" && !s.sessionId && s.lsofMisses < 2 ? "" : (def.transcriptPath(s.term.cwd, s.sessionId, s.createdMs, claimed()) ?? "");
    s.tail?.stop();
    s.tail = new JsonlTail(resolve(), (lines) => this.onLines(s, lines), () => {
      const p = resolve();
      if (p && !s.sessionId && s.provider === "codex") {
        const sid = codexIdFromPath(p);
        if (sid) this.setSessionId(s, sid);
      }
      return p;
    });
    s.tail.start(400);
    if (s.provider === "claude") s.subagents = new ClaudeSubagents(() => s.tail?.file ?? "");
  }

  private setSessionId(s: Session, sid: string) {
    s.sessionId = sid;
    this.hc?.call("terminal.label", { terminal: s.term.address, labels: { [L.session]: sid } }).catch(() => {});
  }

  private onLines(s: Session, lines: string[]) {
    const changed: ChatItem[] = [];
    for (const line of lines) {
      const upd = s.projector!.push(line);
      for (let it of upd.upserts) {
        if (it.kind === "user") it = withTextImages(it);
        // Claude's command rows, but not old ones replayed from transcripts at start.
        if (it.kind === "command" && !s.items.has(it.id) && it.ts && Date.parse(it.ts) > this.startedMs) this.noteCommand(s.provider, it.text.split(" ")[0]);
        // The projector knows nothing of sub-agent progress: keep what the row had.
        const prev = it.kind === "tool" && !it.progress ? s.items.get(it.id) : undefined;
        if (prev?.kind === "tool" && prev.progress) it = { ...it, progress: prev.progress };
        if (s.upsert(it)) changed.push(it);
      }
      if (upd.title) s.title = upd.title;
    }
    if (s.provider === "codex" && !s.sessionId && s.projector?.sessionId) this.setSessionId(s, s.projector.sessionId);
    s.lastTranscriptMs = Date.now();
    if (changed.length && this.openChats.has(s.id)) this.emit("chat.items", { id: s.id, items: changed });
    this.markDirty(s.id);
  }

  private onEvent(msg: any) {
    if (msg.method !== "event") {
      if (msg.method === "missed") this.resync();
      return;
    }
    const { type, terminal, data } = msg.params ?? {};
    const s = [...this.sessions.values()].find((x) => x.term.address === terminal);
    switch (type) {
      case "created":
      case "restarted":
        this.adopt(data);
        break;
      case "status":
        if (s) {
          s.term.status = data.status;
          s.term.status_ms = data.status_ms ?? Date.now();
          if (data.status?.state === "blocked") this.refreshPrompt(s);
          else s.prompt = null;
          if (data.status?.state === "idle" && s.pendingPrompt) this.flushPending(s);
        }
        break;
      case "turn":
        if (s) s.term.turn = data.turn;
        break;
      case "title":
        if (s) s.term.title = data.title;
        break;
      case "labels":
        if (s) s.term.labels = data.labels;
        else if (data.record) this.adopt(data.record);
        break;
      case "finished":
      case "lost":
        if (s) {
          s.term.state = type === "finished" ? "finished" : s.term.state;
          s.term.exit_code = data.exit_code;
          s.term.finished_ms = data.finished_ms ?? Date.now();
          s.term.status = null;
          s.prompt = null;
        }
        break;
      case "removed":
        if (s && s.term.address === terminal) {
          // Only forget it when nothing replaced it.
          if (s.term.state !== "live") {
            s.tail?.stop();
            this.sessions.delete(s.id);
            this.emit("agent.removed", { id: s.id });
          }
        }
        return;
    }
    if (s) this.markDirty(s.id);
  }

  private async resync() {
    if (!this.hc) return;
    const res = await this.hc.call("terminal.list", { all: true, labels: { [L.kind]: "agent" } }).catch(() => null);
    for (const t of res?.terminals ?? []) {
      const full = await this.hc.call("terminal.get", { terminal: t.address }).catch(() => t);
      this.adopt(full);
      const s = [...this.sessions.values()].find((x) => x.term.address === t.address);
      if (s) {
        s.term = { ...s.term, ...full };
        this.markDirty(s.id);
      }
    }
  }

  /** Periodic work: prompt detection for CLIs without status, session switches, initial prompts. */
  private housekeeping() {
    if (!this.connected) return;
    for (const s of this.sessions.values()) {
      if (s.term.state !== "live") {
        // Its background sub-agents ended with it: a last look, then settle what still runs.
        if (s.subagents && !s.subagentsSettled) {
          s.subagentsSettled = true;
          this.followSubagents(s, "The CLI ended before its sub-agent finished");
        }
        continue;
      }
      const def = PROVIDERS[s.provider];
      if (!def.reportsStatus && s.provider !== "shell") {
        // Codex: look for a menu on screen when the transcript is quiet.
        if (Date.now() - s.lastTranscriptMs > 1500) this.refreshPrompt(s, true);
      } else if (s.term.status?.state === "blocked") {
        this.refreshPrompt(s);
      }
      this.checkSessionSwitch(s);
      if (s.pendingPrompt) this.maybeFlush(s);
      if (s.subagents) this.followSubagents(s);
    }
  }

  /** Put each running Agent call's sub-agent progress on its row. With `settle`, background rows
   * still running afterwards end as stopped; they also do after 15 quiet minutes. */
  private followSubagents(s: Session, settle?: string) {
    // Running calls, and finished ones once (a quick sub-agent, or rows rebuilt after a restart).
    const calls: string[] = [];
    for (const it of s.items.values()) {
      if (it.kind !== "tool" || (it.name !== "Agent" && it.name !== "Task")) continue;
      if (it.status === "running") calls.push(it.id);
      else if (!it.progress && !s.subagentsDone.has(it.id)) {
        calls.push(it.id);
        s.subagentsDone.add(it.id);
      }
    }
    if (!calls.length) return;
    const changed: ChatItem[] = [];
    const stop = (row: Extract<ChatItem, { kind: "tool" }>, why: string) => {
      const next: ChatItem = { ...row, status: "error", result: why, resultChars: undefined };
      if (s.upsert(next)) changed.push(next);
    };
    for (const [call, p] of s.subagents!.scan(calls)) {
      const row = s.items.get(call);
      if (row?.kind !== "tool") continue;
      const next: ChatItem = { ...row, progress: { tools: p.tools, last: p.last } };
      // A background sub-agent's row runs until the sub-agent ends its turn; its reply is the result.
      if (p.done && row.status === "running") {
        next.status = "done";
        Object.assign(next, toolOutput(s.projector?.full ?? new Map(), call, p.summary ?? ""));
      }
      if (s.upsert(next)) changed.push(next);
    }
    for (const call of calls) {
      const row = s.items.get(call);
      if (row?.kind !== "tool" || row.status !== "running" || !s.projector?.background?.has(call)) continue;
      if (settle) stop(row, settle);
      else if ((s.subagents!.quietMs(call) ?? 0) > 15 * 60_000) stop(row, "Its sub-agent stopped writing for 15 minutes");
    }
    if (changed.length && this.openChats.has(s.id)) this.emit("chat.items", { id: s.id, items: changed });
  }

  /** Send the first message once the CLI is ready for input. */
  private async maybeFlush(s: Session) {
    if (s.flushing) return;
    if (PROVIDERS[s.provider].reportsStatus) {
      if (this.viewState(s) === "idle") this.flushPending(s);
      return;
    }
    // Codex reports no status: wait for its composer on screen, never send into a menu.
    if (Date.now() - s.createdMs < 1500 || s.prompt) return;
    s.flushing = true;
    try {
      const r = await this.hc!.call("terminal.read", { terminal: s.term.address });
      const text: string = r.text ?? "";
      const menu = parsePrompt(text);
      const ready = !menu && (/^\s*›/m.test(text) || /context left|send\s+⏎|⏎ send/i.test(text));
      if (ready) await this.flushPending(s);
    } catch {
    } finally {
      s.flushing = false;
    }
  }

  /** Follow the CLI to a new session: Claude's /clear and compaction, Pi's /new, Codex's /new. */
  private async checkSessionSwitch(s: Session) {
    const def = PROVIDERS[s.provider];
    // Claude and Pi report every switch to the hook file; Codex reports each finished turn's thread.
    const hooked = s.provider === "codex" ? this.readCodexNotify(s) : this.readSessionHook(s);
    if (def.sessionHook) return;
    if (hooked) return;
    if (Date.now() - s.switchCheckMs < 3000) return;
    s.switchCheckMs = Date.now();
    const claimed = new Set([...this.sessions.values()].filter((x) => x !== s).map((x) => x.sessionId).filter(Boolean) as string[]);
    const alive = () => this.sessions.get(s.id) === s && s.term.state === "live";
    if (!s.pid) {
      const t = await this.hc!.call("terminal.get", { terminal: s.term.address }).catch(() => null);
      s.pid = t?.foreground?.pid ?? t?.pid;
      if (!alive()) return;
    }
    if (s.provider === "codex") {
      if (!s.pid) return;
      const path = await codexOpenRollout(s.pid);
      if (!alive()) return;
      const sid = path && codexIdFromPath(path);
      // Count a miss only when a rollout should exist by now, or when lsof cannot run at all.
      if (path === null) s.lsofMisses = 2;
      else if (!path && s.sentAny) s.lsofMisses++;
      // Codex closes its rollout between writes, so lsof often sees nothing. A new rollout in this
      // folder holding the exact text ADE just sent is this agent's new thread (after /new).
      let found = sid;
      // An image-only message has no text to tell its session file from another one in the folder.
      if (!found && s.lastSent?.text.trim() && Date.now() - s.lastSent.ms < 120_000) {
        const own = s.sessionId ? new Set([...claimed, s.sessionId]) : claimed;
        const p = discoverCodexRollout(s.term.cwd, s.lastSent.ms, own, s.lastSent.text);
        found = p && codexIdFromPath(p);
        if (found) s.lastSent = undefined;
      }
      // Codex can touch an older rollout after /new, so these guesses only move forward; going
      // back (/resume of an older thread) is left to notify, which names the thread that ran.
      if (found && s.sessionId && !this.codexNewer(found, s.sessionId)) found = undefined;
      if (found && found !== s.sessionId && !claimed.has(found)) {
        if (!s.sessionId) {
          this.setSessionId(s, found);
          this.startTail(s);
        } else this.switchSession(s, found);
      }
    }
  }

  /** Codex: whether thread `a`'s rollout was created after thread `b`'s. */
  private codexNewer(a: string, b: string): boolean {
    const born = (id: string) => {
      const p = codexRolloutPath(id);
      try {
        return p ? statSync(p).birthtimeMs : 0;
      } catch {
        return 0;
      }
    };
    return born(a) > born(b);
  }

  /** Applies the session the CLI last reported to its hook file. True when it changed the session. */
  private readSessionHook(s: Session): boolean {
    const file = sessionHookFile(s.id);
    let mtime = 0;
    try {
      mtime = statSync(file).mtimeMs;
    } catch {
      return false;
    }
    if (mtime <= s.hookMtime) return false;
    s.hookMtime = mtime;
    try {
      const info = JSON.parse(readFileSync(file, "utf8"));
      return this.adoptSession(s, typeof info.session_id === "string" ? info.session_id : undefined);
    } catch {
      return false;
    }
  }

  /** Codex: the newest thread that finished a turn in this process and has a rollout (skips
   * internal threads such as title generation). True when it changed the session. */
  private readCodexNotify(s: Session): boolean {
    const dir = codexNotifyDir(s.id);
    let mtime = 0;
    try {
      mtime = statSync(dir).mtimeMs;
    } catch {
      return false;
    }
    if (mtime <= s.hookMtime) return false;
    s.hookMtime = mtime;
    try {
      const threads = readdirSync(dir)
        .map((name) => ({ name, at: statSync(join(dir, name)).mtimeMs }))
        .sort((x, y) => y.at - x.at);
      for (const t of threads) if (codexRolloutPath(t.name)) return this.adoptSession(s, t.name);
    } catch {}
    return false;
  }

  private adoptSession(s: Session, sid: string | undefined): boolean {
    if (!sid || sid === s.sessionId) return false;
    if ([...this.sessions.values()].some((x) => x !== s && x.sessionId === sid)) return false;
    if (!s.sessionId) {
      this.setSessionId(s, sid);
      this.startTail(s);
      this.markDirty(s.id);
    } else this.switchSession(s, sid);
    return true;
  }

  private switchSession(s: Session, sid: string) {
    this.emit("log", `agent ${s.id}: session ${s.sessionId ?? "-"} -> ${sid}`);
    this.setSessionId(s, sid);
    s.clearChat();
    this.startTail(s);
    if (this.openChats.has(s.id)) this.emit("chat.reset", { id: s.id, items: s.list() });
    this.markDirty(s.id);
  }

  private async refreshPrompt(s: Session, requireMarker = false) {
    if (!this.hc || s.term.state !== "live") return;
    try {
      const r = await this.hc.call("terminal.read", { terminal: s.term.address });
      let card = parsePrompt(r.text ?? "");
      if (card && requireMarker && !card.options.some((o) => o.selected)) card = null;
      if (card && requireMarker && !/enter|esc|confirm|cancel|\?|approve|allow|sign in|continue/i.test(`${card.question} ${card.hint ?? ""}`)) card = null;
      const before = JSON.stringify(s.prompt);
      s.prompt = card;
      if (JSON.stringify(card) !== before) this.markDirty(s.id);
    } catch {}
  }

  /** The first message, waiting for the CLI: in memory and in the state file (see `adopt`). */
  private setPending(s: Session, text: string | undefined) {
    s.pendingPrompt = text;
    const pending = { ...(this.state.state.pending ?? {}) };
    if (text) pending[s.id] = text;
    else delete pending[s.id];
    this.state.state.pending = pending;
    this.state.save();
  }

  private async flushPending(s: Session) {
    const text = s.pendingPrompt;
    if (!text || !this.hc) return;
    s.pendingPrompt = undefined;
    try {
      await this.hc.call("terminal.send", { terminal: s.term.address, text });
      s.sentAny = true;
      s.lastSent = { text, ms: Date.now() };
      this.setPending(s, undefined);
    } catch (e: any) {
      this.emit("log", `initial prompt failed: ${e.message}`);
      s.pendingPrompt = text;
    }
  }

  viewState(s: Session): AgentState {
    if (s.term.state !== "live") return "ended";
    if (s.prompt && (s.term.status?.state === "blocked" || !PROVIDERS[s.provider].reportsStatus)) return "blocked";
    const st = s.term.status?.state;
    if (st === "working" || st === "blocked" || st === "idle" || st === "done" || st === "error") return st as AgentState;
    if (!PROVIDERS[s.provider].reportsStatus) {
      const t = s.projector?.turnState;
      if (t === "working") return "working";
      if (t === "done") return "done";
      return Date.now() - s.createdMs < 4000 && !s.items.size ? "starting" : "idle";
    }
    return Date.now() - s.createdMs < 4000 ? "starting" : "idle";
  }

  view(s: Session): AgentView {
    const def = PROVIDERS[s.provider];
    const state = this.viewState(s);
    const turn = s.term.turn ?? 0;
    const seen = this.state.state.seenTurn[s.id] ?? 0;
    const firstUser = s.list().find((i) => i.kind === "user") as any;
    const title =
      s.customTitle ||
      s.title ||
      (firstUser?.text ? firstUser.text.split("\n")[0].slice(0, 60) : "") ||
      (s.provider === "shell" ? "Terminal" : `New ${def.label} session`);
    return {
      id: s.id,
      terminal: s.term.address,
      provider: s.provider,
      providerLabel: def.label,
      model: s.term.labels?.[L.model],
      usage: s.projector?.usage,
      modeLabel: MODES[s.provider]?.options.find((m) => m.id === s.term.labels?.[L.mode])?.label,
      cwd: s.term.cwd,
      project: basename(s.term.cwd) || s.term.cwd,
      title,
      state,
      statusKind: s.term.status?.kind ?? (s.prompt ? "permission" : null),
      statusMsg: s.term.status?.msg ?? s.prompt?.question.split("\n")[0],
      turn,
      unread: (state === "done" || state === "ended" || state === "idle") && turn > seen,
      createdMs: s.createdMs,
      activityMs: Math.max(s.term.status_ms ?? 0, s.lastTranscriptMs, s.createdMs, s.term.finished_ms ?? 0),
      sessionId: s.sessionId,
      exitCode: s.term.exit_code,
      prompt: state === "blocked" ? s.prompt : null,
      lastText: s.lastText ? s.lastText.slice(0, 160) : undefined,
      items: s.items.size,
    };
  }

  private markDirty(id: string) {
    this.dirty.add(id);
    if (this.emitTimer) return;
    this.emitTimer = setTimeout(() => {
      this.emitTimer = undefined;
      const views = [...this.dirty].map((id) => this.sessions.get(id)).filter(Boolean).map((s) => this.view(s!));
      this.dirty.clear();
      if (views.length) this.emit("agents", { agents: views });
    }, 60);
  }

  private emitAll() {
    this.emit("agents", { agents: this.list(), full: true });
  }

  list(): AgentView[] {
    return [...this.sessions.values()].map((s) => this.view(s)).sort((a, b) => b.activityMs - a.activityMs);
  }

  private need(id: string): Session {
    const s = this.sessions.get(id);
    if (!s) throw new HcError(`no agent ${id}`, "not_found");
    return s;
  }

  private needHc(): HcClient {
    if (!this.hc || !this.connected) throw new HcError("Not connected to herdr-core", "disconnected");
    return this.hc;
  }

  // ---- commands -----------------------------------------------------------

  async create(p: { provider: ProviderId; cwd: string; prompt?: string; title?: string; model?: string; mode?: string }): Promise<AgentView> {
    const hc = this.needHc();
    if (!isProvider(p.provider)) throw new Error(`unknown provider ${p.provider}`);
    if (!p.cwd || !existsSync(p.cwd) || !statSync(p.cwd).isDirectory()) throw new Error(`Folder not found: ${p.cwd}`);
    const def = PROVIDERS[p.provider];
    const id = randomUUID();
    const sid = def.presetSession ? randomUUID() : undefined;
    const labels: Record<string, string> = { [L.kind]: "agent", [L.id]: id, [L.provider]: p.provider };
    if (sid) labels[L.session] = sid;
    if (p.title) labels[L.title] = p.title;
    if (p.model?.trim()) {
      if (!validModel(p.model.trim())) throw new Error(`“${p.model.trim()}” isn't a model name.`);
      labels[L.model] = p.model.trim();
    }
    if (p.mode && MODES[p.provider]?.options.some((m) => m.id === p.mode)) labels[L.mode] = p.mode;
    const argv = [...def.startArgv(sid, id), ...launchArgs(p.provider, launchOf(labels))];
    const t: HcTerminal = await hc.call("terminal.run", {
      argv,
      cwd: p.cwd,
      labels,
      no_parent: true,
      size: { cols: 120, rows: 36 },
    });
    const full: HcTerminal = { ...t, labels: { ...(t.labels ?? {}), ...labels }, cwd: t.cwd ?? p.cwd };
    const s = this.adopt(full)!;
    if (p.prompt?.trim()) this.setPending(s, p.prompt.trim());
    this.state.touchProject(p.cwd);
    this.markDirty(id);
    return this.view(s);
  }

  async resume(id: string): Promise<AgentView> {
    const hc = this.needHc();
    const s = this.need(id);
    if (s.term.state === "live") return this.view(s);
    // The resumed CLI's background sub-agents are settled again when it ends.
    s.subagentsSettled = false;
    const def = PROVIDERS[s.provider];
    const before = s.sessionId;
    if (s.sessionId && !this.canResume(s.provider, s.term.cwd, s.sessionId)) {
      // Nothing was ever said in it, so the CLI has no transcript to resume: start fresh.
      s.sessionId = undefined;
      s.clearChat();
    }
    const argv = [
      ...(s.sessionId ? def.resumeArgv(s.sessionId, id) : def.startArgv(def.presetSession ? (s.sessionId = randomUUID()) : undefined, id)),
      ...launchArgs(s.provider, launchOf(s.term.labels)),
    ];
    const labels: Record<string, string> = { ...(s.term.labels ?? {}) };
    if (s.sessionId) labels[L.session] = s.sessionId;
    else delete labels[L.session];
    const old = s.term.address;
    const t: HcTerminal = await hc.call("terminal.run", { argv, cwd: s.term.cwd, labels, no_parent: true, size: { cols: 120, rows: 36 } });
    s.term = { ...t, labels, cwd: t.cwd ?? s.term.cwd, state: "live" };
    s.createdMs = Date.now();
    s.prompt = null;
    s.pid = undefined;
    if (s.sessionId !== before) {
      this.startTail(s);
      if (this.openChats.has(id)) this.emit("chat.reset", { id, items: s.list() });
    }
    s.lsofMisses = 0;
    s.sentAny = false;
    // The new terminal counts turns from zero.
    this.state.state.seenTurn[id] = 0;
    this.state.save();
    hc.call("terminal.rm", { terminal: old }).catch(() => {});
    this.markDirty(id);
    return this.view(s);
  }

  /** Does the CLI have a transcript for this session to resume? */
  private canResume(provider: ProviderId, cwd: string, sid: string): boolean {
    const p = PROVIDERS[provider].transcriptPath(cwd, sid, 0, new Set());
    return !!p && existsSync(p);
  }

  /** Send a message. `images` are image files to attach: Codex gets each one pasted on its own,
   * which its composer turns into a real attachment ("[Image #1]"); Claude Code and Pi get the
   * paths after the text, as their own paste does, and open them with their image-reading tools. */
  private startedMs = Date.now();

  /** Forget a remembered slash command. */
  forgetCommand(provider: string, name: string) {
    const all = { ...(this.state.state.usedCommands ?? {}) };
    if (!all[provider]?.includes(name)) return;
    all[provider] = all[provider].filter((n) => n !== name);
    this.state.state.usedCommands = all;
    this.state.save();
  }

  /** Slash commands sent to `provider`'s CLI. */
  usedCommands(provider: string): string[] {
    return this.state.state.usedCommands?.[provider] ?? [];
  }

  /** Remember a slash command sent to a CLI. Only a bare "/name" counts (a message that merely
   * starts with a slash, "/tmp is full", does not), and only one sent or recorded from now on. */
  private noteCommand(provider: ProviderId, text: string) {
    const name = /^\/([A-Za-z0-9][\w:.-]{0,63})$/.exec(text.trim())?.[1];
    if (!name) return;
    const all = { ...(this.state.state.usedCommands ?? {}) };
    const before = all[provider] ?? [];
    if (before[before.length - 1] === name) return;
    all[provider] = [...before.filter((n) => n !== name), name].slice(-60);
    this.state.state.usedCommands = all;
    this.state.save();
  }

  async send(id: string, text: string, images: string[] = []) {
    const hc = this.needHc();
    const s = this.need(id);
    this.noteCommand(s.provider, text);
    if (s.term.state !== "live") throw new Error("This session has ended. Resume it first.");
    const sentMs = Date.now();
    let r;
    if (images.length && s.provider === "codex") {
      r = await this.pasteAndSubmit(s, [...images.map(pathArg), text].filter((x) => x.trim()));
    } else {
      const full = [text, images.map(pathArg).join(" ")].filter((x) => x.trim()).join("\n");
      r = await hc.call("terminal.send", { terminal: s.term.address, text: full, force: false });
    }
    s.sentAny = true;
    s.lastSent = { text, ms: sentMs };
    return r;
  }

  /** Paste each piece as its own paste, then press Enter. herdr-core's send pastes only one
   * piece, and would wait out the "draft" a separate paste leaves, so this goes through a
   * short-lived stream at the terminal's own size (attaching never resizes it). */
  private async pasteAndSubmit(s: Session, pieces: string[]) {
    const hc = this.needHc();
    const t = await hc.call("terminal.get", { terminal: s.term.address });
    // This path presses Enter itself, which would pick a dialog's highlighted option: refuse
    // while herdr-core or the core's own reading of the screen sees one.
    if (t.status?.state === "blocked" || s.prompt) throw new Error("Answer the CLI's question first.");
    const res = await hc.call("terminal.attach", { terminal: s.term.address, cols: t.cols, rows: t.rows, history: 0 });
    hc.registerStream(res.channel, { onData: () => {}, onClose: () => {} });
    try {
      for (const p of pieces) {
        hc.sendData(res.channel, `\x1b[200~${p}\x1b[201~`);
        await new Promise((r) => setTimeout(r, 150));
      }
    } finally {
      hc.sendData(res.channel, "", Kind.CLOSE);
    }
    return hc.call("terminal.keys", { terminal: s.term.address, keys: ["enter"] });
  }

  async keys(id: string, keys: string[], option?: string) {
    const hc = this.needHc();
    const s = this.need(id);
    // Arrow menus: the selection may have moved in the terminal since the card was drawn;
    // re-read the screen and use the keys for the option as it stands now.
    if (option && keys.some((k) => k === "up" || k === "down")) {
      const screen = await hc.call("terminal.read", { terminal: s.term.address }).catch(() => null);
      const fresh = parsePrompt(screen?.text ?? "")?.options.find((o) => o.label === option);
      if (fresh) keys = fresh.keys;
    }
    const r = await hc.call("terminal.keys", { terminal: s.term.address, keys });
    s.prompt = null;
    this.markDirty(id);
    setTimeout(() => this.refreshPrompt(s, !PROVIDERS[s.provider].reportsStatus), 700);
    return r;
  }

  async interrupt(id: string) {
    const hc = this.needHc();
    const s = this.need(id);
    return hc.call("terminal.interrupt", { terminal: s.term.address, timeout: 3 });
  }

  async stop(id: string) {
    const hc = this.needHc();
    const s = this.need(id);
    if (s.term.state === "live") await hc.call("terminal.kill", { terminal: s.term.address });
    this.markDirty(id);
  }

  async archive(id: string) {
    const hc = this.needHc();
    const s = this.need(id);
    const v = this.view(s);
    if (s.term.state === "live") await hc.call("terminal.kill", { terminal: s.term.address }).catch(() => {});
    await hc.call("terminal.rm", { terminal: s.term.address }).catch(() => {});
    this.state.state.archived.unshift({
      id,
      provider: s.provider,
      cwd: s.term.cwd,
      title: v.title,
      // Only a title the user gave is restored as one; automatic titles come back by themselves.
      customTitle: s.customTitle,
      sessionId: s.sessionId,
      model: s.term.labels?.[L.model],
      mode: s.term.labels?.[L.mode],
      archivedMs: Date.now(),
      createdMs: s.createdMs,
    });
    // The archive keeps 200 agents; those past it go for good, with their attachments.
    for (const gone of this.state.state.archived.slice(200)) rmSync(join(adeHome(), "files", gone.id), { recursive: true, force: true });
    this.state.state.archived = this.state.state.archived.slice(0, 200);
    delete this.state.state.seenTurn[id];
    if (this.state.state.pending) delete this.state.state.pending[id];
    this.state.save();
    rmSync(sessionHookFile(id), { force: true });
    rmSync(codexNotifyDir(id), { recursive: true, force: true });
    s.tail?.stop();
    this.sessions.delete(id);
    this.openChats.delete(id);
    this.emit("agent.removed", { id });
  }

  async rename(id: string, title: string) {
    const hc = this.needHc();
    const s = this.need(id);
    s.customTitle = title.trim() || undefined;
    await hc.call("terminal.label", { terminal: s.term.address, labels: { [L.title]: title.trim() } });
    this.markDirty(id);
  }

  markSeen(id: string) {
    const s = this.sessions.get(id);
    if (!s) return;
    this.state.state.seenTurn[id] = s.term.turn ?? 0;
    this.state.save();
    this.markDirty(id);
  }

  /** A file pasted or dropped into the composer, kept under $ADE_HOME/files/<agent> so its path
   * outlives the terminal: Resume and Restore start a new one, and the CLI may read it again. */
  async putFile(id: string, name: string, base64: string): Promise<{ path: string }> {
    this.need(id);
    const dir = join(adeHome(), "files", id);
    mkdirSync(dir, { recursive: true });
    const safe = basename(String(name)).replace(/[^\w.@+-]+/g, "-").replace(/^[-.]+/, "").slice(-120) || "file";
    let path = join(dir, safe);
    for (let n = 2; existsSync(path); n++) path = join(dir, safe.replace(/(\.[^.]*)?$/, `-${n}$1`));
    writeFileSync(path, Buffer.from(base64, "base64"));
    return { path };
  }

  openChat(id: string): { items: ChatItem[]; agent: AgentView } {
    const s = this.need(id);
    this.openChats.add(id);
    s.tail?.poll();
    return { items: s.list(), agent: this.view(s) };
  }

  closeChat(id: string) {
    this.openChats.delete(id);
  }

  /** A tool row's whole output, when its chat row carries only the start. */
  toolOutput(id: string, item: string): { text: string; kept: boolean } {
    const s = this.need(id);
    const full = s.projector?.full?.get(item);
    const row = s.items.get(item);
    // An old output can be gone from the core's budget; the row's start is all there is then.
    return { text: full ?? (row?.kind === "tool" ? (row.result ?? "") : ""), kept: full !== undefined || !(row?.kind === "tool" && row.resultChars) };
  }

  async readScreen(id: string): Promise<string> {
    const hc = this.needHc();
    const s = this.need(id);
    const r = await hc.call("terminal.read", { terminal: s.term.address, lines: 0 });
    return r.text ?? "";
  }

  // ---- terminal streams ---------------------------------------------------

  async attach(id: string, cols: number, rows: number): Promise<{ stream: string }> {
    const hc = this.needHc();
    const s = this.need(id);
    if (s.term.state !== "live") throw new Error("This session has ended.");
    const stream = randomUUID().slice(0, 8);
    const res = await hc.call("terminal.attach", {
      terminal: s.term.address,
      cols: Math.max(20, cols | 0),
      rows: Math.max(5, rows | 0),
      history: 2000,
    });
    const ts: TermStream = { stream, agentId: id, channel: res.channel, decoder: new TextDecoder("utf-8") };
    this.streams.set(stream, ts);
    hc.registerStream(res.channel, {
      onData: (bytes) => {
        const text = ts.decoder.decode(bytes, { stream: true });
        if (text) this.emit("term.data", { stream, data: text });
      },
      onClose: (reason) => {
        this.streams.delete(stream);
        this.emit("term.closed", { stream, reason });
      },
    });
    return { stream };
  }

  termInput(stream: string, data: string) {
    const ts = this.streams.get(stream);
    if (!ts || !this.hc) return;
    this.hc.sendData(ts.channel, data);
  }

  termResize(stream: string, cols: number, rows: number) {
    const ts = this.streams.get(stream);
    if (!ts || !this.hc) return;
    this.hc.resize(ts.channel, Math.max(20, cols | 0), Math.max(5, rows | 0));
  }

  termFocus(stream: string, focused: boolean) {
    const ts = this.streams.get(stream);
    if (!ts || !this.hc) return;
    this.hc.focus(ts.channel, focused);
  }

  detach(stream: string) {
    const ts = this.streams.get(stream);
    if (!ts || !this.hc) return;
    this.streams.delete(stream);
    this.hc.closeStream(ts.channel);
  }

  projects() {
    const fromAgents = [...this.sessions.values()].map((s) => s.term.cwd);
    const known = this.state.state.projects.map((p) => p.path);
    const all = [...known, ...fromAgents.filter((p) => !known.includes(p))];
    return all.filter((p) => existsSync(p)).map((path) => ({ path, name: basename(path) || path }));
  }

  archived() {
    return this.state.state.archived;
  }

  async restoreArchived(archivedId: string): Promise<AgentView> {
    const a = this.state.state.archived.find((x) => x.id === archivedId);
    if (!a) throw new Error("Not found in archive");
    const hc = this.needHc();
    const provider = a.provider as ProviderId;
    const def = PROVIDERS[provider];
    const labels: Record<string, string> = { [L.kind]: "agent", [L.id]: a.id, [L.provider]: provider };
    if (a.sessionId && !this.canResume(provider, a.cwd, a.sessionId)) a.sessionId = undefined;
    if (a.sessionId) labels[L.session] = a.sessionId;
    if (a.customTitle) labels[L.title] = a.customTitle;
    if (a.model) labels[L.model] = a.model;
    if (a.mode) labels[L.mode] = a.mode;
    const fresh = def.presetSession ? randomUUID() : undefined;
    if (!a.sessionId && fresh) labels[L.session] = fresh;
    const argv = [...(a.sessionId ? def.resumeArgv(a.sessionId, a.id) : def.startArgv(fresh, a.id)), ...launchArgs(provider, launchOf(labels))];
    const t: HcTerminal = await hc.call("terminal.run", { argv, cwd: a.cwd, labels, no_parent: true, size: { cols: 120, rows: 36 } });
    this.state.state.archived = this.state.state.archived.filter((x) => x.id !== archivedId);
    this.state.state.seenTurn[a.id] = 0;
    this.state.save();
    const s = this.adopt({ ...t, labels, cwd: t.cwd ?? a.cwd })!;
    return this.view(s);
  }
}
