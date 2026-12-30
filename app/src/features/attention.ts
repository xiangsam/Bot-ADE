// Getting the user's attention while they look elsewhere: system notifications when an agent
// needs them, finishes or fails, and the count of agents waiting on the Dock icon.
import { effect, Notifications } from "nsh";
import type { WindowRef } from "nsh/desktop";
import { core, type Agent, type AgentState, type Swarm } from "../lib/core";
import { tr } from "../lib/i18n";
import { isBusy, standingOf } from "../lib/status";
import { leadsSwarm, swarmAsks, swarmOf, swarms, workerIn } from "../lib/swarms";
import { agents, botAgent, needsUser, isManagedAgent, isRemote, machineName, notifyOn, sectionOf, select, selectedAgentId, closeSettings, settingsWindow, archShown } from "../store";

export interface AttentionNote {
  id: string;
  title: string;
  body: string;
  /** Needs an answer: also bounces the Dock icon when notifications can't show. */
  urgent: boolean;
  /** Which of Settings' notifications it is. */
  kind: "needs" | "done" | "error";
}

const clipLine = (s: string | undefined, n = 140) => {
  const line = (s ?? "").replace(/\s+/g, " ").trim();
  return line.length > n ? `${line.slice(0, n - 1)}…` : line;
};

const repliedAndWaits = (a: Agent) => a.state === "done" && !!a.waitsFor?.told && standingOf(a) === "waiting";

/**
 * The notes to show for one update. An agent is only noted on a change of state (never on first
 * sight, so a restart doesn't replay old news), and not while the user is looking at it.
 */
export function attentionNotes(
  prev: Map<string, AgentState>,
  next: readonly Agent[],
  looking: (id: string) => boolean,
): AttentionNote[] {
  const out: AttentionNote[] = [];
  for (const a of next) {
    const was = prev.get(a.id);
    if (!was || was === a.state || looking(a.id)) continue;
    const id = `agent:${a.id}`;
    // Another machine's agent says where it runs: "buildbox · Fix tests needs you".
    const title = `${isRemote(a) ? `${machineName(a.machine)} · ` : ""}${workerIn(a) ? `${workerIn(a)!.title} · ${a.swarm!.name}` : a.title}`;
    // At rest, but not finished: what it started still runs, or Shepherd continues it at its limit's reset.
    // (Ten minutes on, its reply is told all the same: what runs may go on for hours.)
    const held = a.state !== "blocked" && isBusy(a) && !repliedAndWaits(a);
    if (standingOf(a) === "needs" && a.state === "blocked") {
      const q = a.prompt?.question.split("\n")[0] || a.statusMsg;
      out.push({ id, title: `${title} needs you`, body: clipLine(q) || `${a.providerLabel} is waiting for your answer.`, urgent: true, kind: "needs" });
    } else if (a.state === "error" && !held && !a.dreams) {
      out.push({ id, title: `${title} stopped with an error`, body: clipLine(a.statusMsg) || a.project, urgent: true, kind: "error" });
    } else if (a.state === "done" && !held && (was === "working" || was === "blocked") && !isManagedAgent(a) && !a.swarm?.quiet && !a.answering && !a.hush && !a.reminding) {
      // Shepherd's workers (dispatched, or handed over) finish quietly: it reports them in the Inbox.
      out.push({ id, title: repliedAndWaits(a) ? `${title} replied, and something it started still runs` : `${title} is done`, body: clipLine(a.lastText) || a.project, urgent: false, kind: "done" });
    }
  }
  return out;
}

/** A swarm that has come to need the user: a member asks something, or everyone went quiet. `prev`
 * holds what each had asked at the last look; one seen for the first time is old news. */
export function swarmNotes(prev: Map<string, string>, next: readonly Swarm[], looking: (id: string) => boolean): AttentionNote[] {
  const out: AttentionNote[] = [];
  for (const s of next) {
    const was = prev.get(s.id);
    const now = swarmAsks(s) ? (s.ask ? `ask:${s.ask.seq}` : s.stopped ? "stopped" : "stalled") : "";
    prev.set(s.id, now);
    if (was === undefined || !now || now === was || looking(s.coordinator)) continue;
    const title = isRemote(s) ? `${machineName(s.machine)} · ${s.title}` : s.title;
    out.push({ id: `agent:${s.coordinator}`, title: s.ask ? `${title} waits for your reply` : s.stopped ? `${title} stopped` : `${title} has gone quiet`, body: clipLine(s.ask?.text) || (s.stopped ? "Its coordinator's CLI ended. Open its chat to resume it." : "Its members stopped with the task unfinished."), urgent: true, kind: "needs" });
  }
  return out;
}

/** The Dock badge: agents waiting on the user, plus finished work not yet looked at. */
export const badgeCount = (list: readonly Agent[]) => list.filter((a) => needsUser(a) || sectionOf(a) === "review").length;

/** The states as last seen, for the next look. A routine's turn may end a moment before its words are read:
 * it counts as over once they say whether there is news. One that waits for what it started is still at work
 * here, so that its end is told when that ends: Claude Code and Pi go on by themselves and end a turn again;
 * Codex and Antigravity don't, and their reply is told then. */
export function remember(prev: Map<string, AgentState>, list: readonly Agent[]) {
  const was = new Map(prev);
  prev.clear();
  for (const a of list) prev.set(a.id, a.state !== "blocked" && isBusy(a) && !repliedAndWaits(a) ? "working" : a.hush && a.state === "done" ? (was.get(a.id) ?? a.state) : a.state);
}

/** Starts notifications and the Dock badge for `win`. Call once, while the root renders. */
export function startAttention(win: WindowRef) {
  const prev = new Map<string, AgentState>();
  const asked = new Map<string, string>();
  let permission: Promise<string> | null = null;
  const allowed = () => {
    permission ??= Notifications.permission()
      .then((p) => (p === "default" ? Notifications.requestPermission() : p))
      .catch(() => "unavailable");
    return permission;
  };
  // (Settings covers the agent: its news isn't seen there.)
  const looking = (id: string) => !!win.state()?.focused && selectedAgentId() === id && !settingsWindow().open && !archShown();

  effect(() => {
    const list = agents();
    const notes = [...attentionNotes(prev, list, looking), ...swarmNotes(asked, swarms(), looking)];
    remember(prev, list);
    if (!notes.length) return;
    allowed().then((p) => {
      for (const n of notes) {
        // Settings ▸ Notifications: each kind can be turned off.
        if (!notifyOn(n.kind)) continue;
        if (p === "granted") Notifications.show({ id: n.id, title: n.title, body: n.body, silent: !notifyOn("sound") }).catch(() => {});
        else if (n.urgent) win.requestAttention();
      }
    });
  });

  // A reminder is told at its time in its own name, whatever Shepherd is at and whether or not finished agents are
  // told of: the user asked for this one.
  core.on("reminder", (r: { id: string; title: string; thread?: string }) => {
    void allowed().then((p) => {
      if (p === "granted") Notifications.show({ id: `reminder:${r.id}:${r.thread ?? ""}`, title: tr("Reminder"), body: clipLine(r.title), silent: !notifyOn("sound") }).catch(() => {});
      else win.requestAttention();
    });
  });

  let lastBadge = -1;
  effect(() => {
    const n = notifyOn("badge") ? badgeCount(agents()) : 0;
    if (n === lastBadge) return;
    lastBadge = n;
    Notifications.setBadge(n).catch(() => {});
  });

  try {
    return Notifications.on("press", ({ id }) => {
      // (A reminder's has an id of its own, or two at once would show as one.)
      const agent = id.startsWith("agent:") ? id.slice("agent:".length) : id.startsWith("reminder:") ? id.split(":").slice(2).join(":") || botAgent()?.id : undefined;
      if (!agent) return;
      win.show();
      win.focus();
      closeSettings();
      select(agent);
    });
  } catch {
    return () => {};
  }
}
