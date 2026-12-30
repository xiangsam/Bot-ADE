// A project's leader on the machine its project is on: what `ade` does there for it (remote/daemon.ts). The same
// handlers as on the Mac, for the threads of projects alone, and never for another machine: that a Mac's main chat does.
import { portableHandlers, type CallCtx, type Handler } from "./handlers.ts";
import type { AgentManager } from "./agents.ts";
import { HcError } from "./hc.ts";
import { cleanMail } from "./mail.ts";
import { claudeReady } from "./moves.ts";

/** What a leader's `ade` may ask of its machine. */
export const LEADER_METHODS: ReadonlySet<string> = new Set([
  "hello", "bot.overview", "agents.inspect", "agents.answer", "cli.dispatch", "cli.message", "cli.archive", "cli.look", "cli.rules", "cli.suggestRule",
  "cli.threads", "cli.threadRead", "cli.threadSend", "cli.threadAsk", "cli.profiles", "cli.decisions", "cli.decisionsRead", "cli.search",
  "worktrees.list", "worktrees.branches", "projects.list", "machines.list",
]);

const refused = (message: string) => new HcError(message, "refused");

/** Answers a leader's `ade`; also what its looks and surveys go through (AgentManager.hubCall). */
export function leaderCalls(mgr: AgentManager, version: string): (m: string, p: Record<string, unknown>) => Promise<any> {
  const own: Record<string, Handler> = {
    ...portableHandlers(mgr, { dispatcher: (p) => mgr.agentOfTerminal(p.caller) }),
    hello: () => ({ version, connected: mgr.connected }),
    "cli.look": (p) => mgr.look({ ...p, caller: mgr.agentOfTerminal(p?.caller) }),
    "cli.rules": (p) => mgr.readRules(p.project),
    "cli.suggestRule": (p) => mgr.suggestRule(p.project, p.text),
    "cli.threads": () => mgr.threads(),
    "cli.threadRead": (p) => mgr.readThread(String(p.thread ?? ""), Number(p.items) || 10, p.full === true),
    "cli.threadSend": (p) => mgr.routeToThread(String(p.thread ?? ""), String(p.note ?? ""), mgr.agentOfTerminal(p.caller)),
    "cli.threadAsk": (p) => mgr.askThread(String(p.thread ?? ""), String(p.question ?? ""), mgr.agentOfTerminal(p.caller)),
    "cli.profiles": () => mgr.workerProfiles(),
    "cli.decisions": () => mgr.openDecisions(),
    "cli.decisionsRead": (p) => mgr.markDecisionsRead(String(p?.which ?? "")),
    // (It knows of no other: the Macs it is paired with reach it, not it them.)
    "machines.list": () => [{ slug: "local", state: "local" }],
  };
  const ctx: CallCtx = { via: "cli" };
  return async (m, p) => {
    const h = LEADER_METHODS.has(m) ? own[m] : undefined;
    if (!h) throw new HcError(`unknown method ${m}`, "unknown_method");
    if (p.machine !== undefined && p.machine !== "local") throw refused("You work on this machine only. Work on another one is the main chat's, on the user's Mac.");
    p = { ...p };
    delete p.machine;
    if (m === "cli.dispatch") {
      // (As the Mac's router does: the user's profile, and what was agreed with the task.)
      p = mgr.withProjectRules(mgr.applyWorkerProfile(p));
      // Never a mode, an effort of its own or a fast tier.
      for (const k of ["mode", "effort", "fast"]) delete p[k];
    }
    return h(p, ctx);
  };
}

/** What the apps ask of the leaders here, through a paired Mac: `leader.<name>`. */
export function leaderHandlers(mgr: AgentManager): Record<string, Handler> {
  return {
    create: (p) => mgr.createThread({ project: String(p.project ?? ""), ...(p.mode ? { mode: String(p.mode) } : {}), ...(p.model ? { model: String(p.model) } : {}), ...(p.effort ? { effort: String(p.effort) } : {}) }),
    archive: (p) => mgr.archiveThread(String(p.id)),
    rules: () => mgr.projectRules(),
    setRules: (p) => mgr.setProjectRules(p.project, p.text),
    answerRule: (p) => mgr.answerRule(p.project, String(p.id ?? ""), p.add === true, p.note === true),
    notes: (p) => mgr.projectNotes(p.project),
    decisions: () => mgr.decisions(),
    markDecision: (p) => mgr.markDecision(String(p.key ?? ""), p.read !== false),
    stopAsk: (p) => mgr.stopAsk(String(p.id ?? "")),
    release: (p) => mgr.release(String(p.id ?? "")),
    handOver: (p) => mgr.handOver(String(p.id ?? "")),
    read: (p) => mgr.readThread(String(p.id ?? ""), Number(p.items) || 10, p.full === true),
    // What the leaders have to say to a Mac's threads, and what those say to them (mail.ts).
    mails: (_p, c) => mgr.mailWaiting(String(c.device ?? "")),
    mailed: (p) => (mgr.mailTaken(Array.isArray(p.ids) ? p.ids.map(String) : []), null),
    mail: async (p, c) => {
      const m = cleanMail(p.mail);
      if (!m) throw new HcError("That isn't a message.", "bad_request");
      const busy = mgr.sessions.get(m.to) && !["idle", "done"].includes(mgr.list().find((a) => a.id === m.to)?.state ?? "");
      await mgr.receiveMail(m, `hub:${c.device}`);
      return { queued: !!busy };
    },
    ready: async () => ({ why: (await claudeReady()) ?? null }),
    // A project's thread comes from a Mac in two steps: what it brings, then, once that Mac has looked again that
    // nothing changed there meanwhile, the word to go ahead.
    adopt: (p, c) => mgr.leaderArrives(p, String(c.device ?? "")),
    settled: (p, c) => mgr.leaderTaken(p.project, String(c.device ?? "")),
    settle: (p, c) => mgr.adoptLeader(p, String(c.device ?? "")),
    dream: (p) => mgr.dreamNow(p.project),
    dreams: () => mgr.dream().projects,
    setDream: (p) => mgr.setDream({ project: p.project, enabled: p.enabled }).projects,
  };
}
/** The manager's events of theirs that a paired Mac hears, and by what name. */
export const LEADER_EVENTS: Record<string, string> = { projectRules: "leader.rules", "inbox.decisions": "leader.decisions", routines: "leader.dreams", mail: "leader.mail" };

/** One line of a leader's `ade`. Only from a leader's own terminal: a worker's, or a shell's, is refused. */
export async function leaderAnswer(mgr: AgentManager, call: ReturnType<typeof leaderCalls>, m: string, p: Record<string, unknown>): Promise<unknown> {
  const by = mgr.agentOfTerminal(typeof p.caller === "string" ? p.caller : undefined);
  if (!by || !mgr.isThread(by)) throw refused("On this machine `ade` is for a project's leader, and `ade swarm …` for a swarm's members.");
  return call(m, p);
}
