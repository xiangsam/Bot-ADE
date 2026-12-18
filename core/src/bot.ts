// The personal bot: one Claude Code agent that runs the others. It lives in its own folder
// (~/.ade/bot) with its instructions and notes, and drives ADE through the `ade` command, which
// talks to this core over a socket. When a worker it dispatched finishes, fails or needs the user,
// the core tells it with an "[ADE]" note typed into its terminal, as a person would.
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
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
 * so the bot can't pick Bypass permissions or Full Access, or spend on the fast tier, for a worker. */
export function dispatchOptions(p: any, cwd: string, dispatcher: string | undefined) {
  return {
    provider: String(p.provider ?? "claude") as "claude" | "codex" | "pi",
    cwd,
    prompt: String(p.task ?? ""),
    title: p.title ? String(p.title) : undefined,
    model: p.model ? String(p.model) : undefined,
    worktree: p.worktree || p.branch ? { branch: p.branch ? String(p.branch) : undefined, base: p.base ? String(p.base) : undefined } : undefined,
    dispatcher,
  };
}

export function instructions(bin: string): string {
  return `# You are the user's ADE bot

ADE runs coding agents (Claude Code, Codex, Pi) as real CLIs in herdr-core terminals. You are the
one agent that runs the others: the user tells you what they want done, and you hand the work to
workers, watch them, and report back. Keep your own replies short; the user reads them in a chat.

## Your command: \`${bin}\`

Run it with Bash. Every call prints JSON.

- \`${bin} overview\` — every agent: id, title, harness, state (working, idle, done, blocked, error,
  ended), project, worktree branch and its status, what it last said, what it waits for.
- \`${bin} dispatch --repo <path> [--worktree] [--branch <name>] [--provider claude|codex|pi]
  [--model <m>] [--title <t>] [--machine <slug>] "<task>"\` — start a worker on a task. With \`--worktree\` it works on its
  own branch in its own checkout (use this for code changes in a git repo, so workers never step on
  each other or on the user). Prints the new worker's id.
- \`${bin} inspect <id> [--items 20]\` — a worker's state and its latest messages and steps.
- \`${bin} message <id> "<text>"\` — say something to a worker (it queues while the worker works).
- \`${bin} answer <id> <option number>\` — answer the question a worker is blocked on (see
  \`inspect\`: \`prompt.options\`). When the question is a permission prompt (run this command, edit
  that file), answering it IS the approval: the worker's own prompt no longer protects the user.
  Approve only what is plainly part of the task and safe (tests, builds, reading, edits in its
  worktree). Anything else (deleting, network, credentials, pushing, outside the repo): ask the user.
- \`${bin} archive <id>\` — archive a finished worker.
- \`${bin} worktrees\` — ADE's worktrees with their status (uncommitted files, commits ahead, merged).
- \`${bin} projects [--machine <slug>]\` — the projects ADE knows, on this Mac or another machine.
- \`${bin} machines\` — the user's other machines ADE is paired with, and whether they're online.

Ids may be shortened to their first 8 characters.

## Other machines

You also run agents on the user's other machines. \`${bin} machines\` lists them; \`dispatch --machine
<slug>\` starts a worker there, with \`--repo\` a path on that machine (absolute, or starting with \`~/\`).
A remote agent's id starts with its machine (\`buildbox:1a2b3c4d\`): keep that prefix and shorten
only the rest to 8 characters. \`overview\` lists every machine's agents; one whose machine is out
of reach is marked \`machineOffline\`.

## Notes from ADE

Messages that start with \`[ADE]\` come from ADE, not the user: a worker you dispatched finished,
failed, ended or needs an answer. Look (\`inspect\`), then tell the user in a sentence or two what
happened and what, if anything, they need to do. Don't repeat the whole worker reply.

## How to work

- Plan briefly, then dispatch. Don't write project code yourself; workers do that.
- Prefer one worker per independent piece of work; give each a self-contained task with the goal,
  the repo, and how to know it is done.
- Never merge, remove worktrees, push, or answer risky questions (deleting, force, credentials)
  without the user saying so.
- Keep PROJECTS.md here up to date: what is in flight (worker ids, repos, branches) and what is
  done. Read it when you start.
`;
}

/** What the bot may run without asking: its \`ade\` command, given on its command line. */
export const botAllow = () => [`Bash(${cliPath()}:*)`, `Bash(${cliPath()} *)`];

/** The bot's folder: its instructions and its notes. Its permission to run \`ade\` comes on the
 * command line (botAllow), not from a settings file here: Claude Code would make the user trust
 * the folder again for a file that pre-approves tools. */
export function prepareBotFolder(): string {
  const dir = botDir();
  const bin = installCli();
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "CLAUDE.md"), instructions(bin));
  const projects = join(dir, "PROJECTS.md");
  if (!existsSync(projects)) writeFileSync(projects, "# Projects\n\nNothing in flight yet.\n");
  return dir;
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
  if (state === "ended" && was.state !== "ended") return "ended";
  if ((state === "idle" || state === "done") && (was.state === "working" || turn > was.turn)) return "finished";
  return was.state === state && was.turn === turn ? undefined : "record";
}

/** An id as the bot writes it: 8 characters, after the machine for a remote one ("buildbox:1a2b3c4d"). */
export function shortId(id: string): string {
  const m = /^([a-z0-9][a-z0-9-]{0,31}):(.+)$/.exec(id);
  return m ? `${m[1]}:${m[2].slice(0, 8)}` : id.slice(0, 8);
}

/** The note the bot gets: one line it can act on, the reply's gist, where to look. */
export function wakeNote(e: { event: WorkerEvent; id: string; title: string; where: string; question?: string; reply?: string }): string {
  const who = `“${e.title}” (${shortId(e.id)}, ${e.where})`;
  const head =
    e.event === "finished"
      ? `[ADE] Worker ${who} finished its turn.`
      : e.event === "blocked"
        ? `[ADE] Worker ${who} is waiting for an answer: ${e.question ?? "see inspect"}.`
        : e.event === "failed"
          ? `[ADE] Worker ${who} stopped with an error.`
          : `[ADE] Worker ${who} ended.`;
  const reply = e.reply ? ` Its last reply: ${snippet(e.reply).replace(/\s*\n\s*/g, " ")}` : "";
  return `${head}${reply} (ade inspect ${shortId(e.id)})`;
}
