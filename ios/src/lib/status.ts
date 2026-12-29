// How an agent stands: one rule, for every place that says it (rows, dots, the panes, notes, counts).
// Only types are imported, so the phone app can keep the same file. What Shepherd DOES (send or queue,
// interrupt, snooze) goes by the core's `state`, never by this.
//
// The first that holds is it:
//   1. snoozed, ended   its CLI doesn't run
//   2. needs            it asks (a permission, a question, a plan), or a thread's reply asks the user to choose
//   3. paused           its usage limit is reached and Shepherd continues it then: over an error or the CLI's own
//                       limit menu, as there is nothing for the user to do
//   4. error            it stopped with an error
//   5. starting, working   its turn runs, or a message to it goes out next
//   6. waiting          its turn is over, but something it started still runs: not finished, so over a new reply,
//                       and never "ready for review"
//   7. new              finished, with a reply not looked at yet
//   8. idle
// A machine out of reach is the caller's to say: nothing here is current then.
import type { Agent } from "./core";

export type Standing = "snoozed" | "ended" | "needs" | "paused" | "error" | "starting" | "working" | "waiting" | "new" | "idle";

export interface Status {
  standing: Standing;
  /** Its words, the same everywhere: a key for the translation, with `vars` to fill in. */
  words: string;
  vars?: Record<string, string | number>;
  /** The colour's role in the theme. Never the only sign: each `mark` has a shape of its own. */
  role: "warning" | "destructive" | "info" | "success" | "faint";
  /** dot: full; spin: at work, it moves; ring: a still ring with a dot in it; pause; none: nothing to say. */
  mark: "dot" | "spin" | "ring" | "pause" | "none";
  /** Not finished, and nothing for the user to do: it stands under Working. */
  busy: boolean;
}

/** What of an agent the rule reads. */
export type Seen = Pick<Agent, "state"> & Partial<Pick<Agent, "asleep" | "asks" | "prompt" | "resumeAtMs" | "queued" | "waiting" | "waitsFor" | "unread">>;

/** The CLI's own menu at a usage limit (as the core knows it): what Shepherd has planned answers it. */
const limitMenu = (a: Seen) => !!a.prompt?.options.some((o) => /^(?:stop and )?wait for limit to reset\b/i.test(o.label));

export function standingOf(a: Seen): Standing {
  if (a.state === "ended") return a.asleep ? "snoozed" : "ended";
  const working = a.state === "working" || a.state === "starting";
  if ((a.state === "blocked" && !(a.resumeAtMs && limitMenu(a))) || (a.asks && !working && a.state !== "error")) return "needs";
  if (a.resumeAtMs && !working) return "paused";
  if (a.state === "error") return "error";
  if (a.state === "starting") return "starting";
  if (a.state === "working" || a.queued?.length) return "working";
  if (a.waitsFor || a.waiting) return "waiting";
  return a.unread ? "new" : "idle";
}

const LOOKS: Record<Standing, Omit<Status, "standing" | "vars">> = {
  snoozed: { words: "Snoozed", role: "faint", mark: "none", busy: false },
  ended: { words: "Ended", role: "faint", mark: "none", busy: false },
  needs: { words: "Needs you", role: "warning", mark: "dot", busy: false },
  paused: { words: "Usage limit", role: "faint", mark: "pause", busy: true },
  error: { words: "Stopped with an error", role: "destructive", mark: "dot", busy: false },
  starting: { words: "Starting", role: "info", mark: "spin", busy: true },
  working: { words: "Working", role: "info", mark: "spin", busy: true },
  waiting: { words: "Waiting on its helpers", role: "info", mark: "ring", busy: true },
  new: { words: "New reply", role: "success", mark: "dot", busy: false },
  idle: { words: "Idle", role: "faint", mark: "none", busy: false },
};

/** What it waits for, in words. (An older core only says that it waits.) */
function waitWords(w: Agent["waitsFor"]): Pick<Status, "words" | "vars"> {
  if (!w) return { words: LOOKS.waiting.words };
  const shell = w.kind === "shell";
  return w.n > 1 ? { words: shell ? "Waiting on %{n} shells" : "Waiting on %{n} sub-agents", vars: { n: w.n } } : { words: shell ? "Waiting on a shell" : "Waiting on a sub-agent" };
}

export function statusOf(a: Seen): Status {
  const standing = standingOf(a);
  return { standing, ...LOOKS[standing], ...(standing === "waiting" ? waitWords(a.waitsFor) : {}) };
}
/** Not finished, and nothing for the user to do. */
export const isBusy = (a: Seen) => LOOKS[standingOf(a)].busy;
/** It waits for the user: an answer, or a look at what went wrong. */
export const asksUser = (a: Seen) => ["needs", "error"].includes(standingOf(a));
