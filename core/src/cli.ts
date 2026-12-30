// `ade`: ADE from a shell, for the personal bot (and the user). It talks to the running ADE core
// over $ADE_HOME/core.sock and prints JSON.
//   ade overview | dispatch | inspect | message | answer | archive | worktrees | projects | machines
//       | routine | remember | forget | today | search | threads | thread read | thread ask | thread send | thread route | decisions [read]
// Ids of agents on another machine start with it ("buildbox:1a2b3c4d").
import { connect } from "node:net";
import { homedir } from "node:os";
import { resolve as resolvePath } from "node:path";
import { readFileSync } from "node:fs";
import { cliPath, projectKey, socketPath } from "./bot.ts";
import { WHEN_FLAGS } from "./routines.ts";
import { mailCall } from "./swarm.ts";

const USAGE = `usage:
  ade overview [--project <name>]
  ade dispatch --no-project [--profile <id>] [--title <t>] [--machine <slug>] "<task>"
  ade dispatch --repo <path> [--worktree] [--branch <name>] [--profile <id>] [--provider claude|codex|pi|agy] [--model <m>] [--title <t>] [--machine <slug>] "<task>"
  ade look "<question>" [--repo <path>] [--machine <slug>]
  ade look --after <id> "<question>"
  ade look --survey
  ade inspect <id> [--items 20] [--full]
  ade message <id> "<text>"
  ade answer <id> <option number> --question <key>
  ade archive <id>
  ade worktrees
  ade projects [--machine <slug>]
  ade machines
  ade threads
  ade thread read <thread> [--items 10] [--full]
  ade thread ask <thread> "<question>"
  ade thread send <thread> "<note>"
  ade thread route --project <name> "<note>"
  ade decisions
  ade decisions read <key|thread>
  ade instructions <project>
  ade instructions <project> suggest "<one rule>"
  ade profiles
  ade routine list
  ade routine add --title "<name>" <when> "<what to do then>"
  ade routine edit <id> [<when>] [--title "<name>"] [--prompt "<what to do then>"] [--on|--off]
  ade routine remove <id>
    <when>: --at "2026-12-31 09:00" | --in 20m | --daily 09:00 | --weekdays 09:00 | --weekly "mon,thu 09:00" | --every 2h
  ade remember "<one fact about the user>" [--replace "<words of the line it replaces>"]
  ade forget "<words of the line>"
  ade today [--yesterday | --date 2026-12-31]
  ade search "<words>" [--in <id>] [--limit 20]
  ade swarm …   (in a swarm: see \`ade swarm\`)
  ade arch …    (a project's architecture map: see \`ade arch\`)`;

const SWARM_USAGE = `usage (for the agents of a swarm; the user starts one with “/swarm <task>” in Shepherd):
  ade swarm status
  ade swarm read [--all]
  ade swarm post [--task "<a few words>"] "<text with @name>"
  ade swarm done "<summary>"
the coordinator also:
  ade swarm title "<short title>"
  ade swarm add <name> [--task "<a few words>"] [--n <count>] [--later] [--effort <level>] [--model <m>] [--provider claude|codex|pi|agy] [--worktree] "<brief>"
  ade swarm remove <name>
A text of - is read from stdin.`;

/** Flags (--name value, or --name alone for true) and the words left over. */
export function parseArgs(argv: string[]): { flags: Record<string, string | true>; rest: string[] } {
  const flags: Record<string, string | true> = {};
  const rest: string[] = [];
  const bool = new Set(["worktree", "no-project", "full", "all", "later", "on", "off", "yesterday", "survey"]);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--") && a.length > 2) {
      const eq = a.indexOf("=");
      const [k, v] = eq < 0 ? [a.slice(2)] : [a.slice(2, eq), a.slice(eq + 1)];
      if (v !== undefined) flags[k] = v;
      else if (bool.has(k) || i + 1 >= argv.length || argv[i + 1].startsWith("--")) flags[k] = true;
      else flags[k] = argv[++i];
    } else rest.push(a);
  }
  return { flags, rest };
}

/** `ade overview --project <name>`: that project's agents alone, from every machine's rows. */
export function ofProject(rows: unknown, project: string | true | undefined): unknown {
  if (project === undefined || !Array.isArray(rows)) return rows;
  const key = typeof project === "string" ? projectKey(project) : null;
  if (!key) throw new Error("overview: --project needs a project's name.");
  return rows.filter((r) => projectKey(r?.project) === key);
}

/** The core method and its parameters for a command line. */
export function toRequest(argv: string[], env: Record<string, string | undefined> = process.env): { m: string; p: Record<string, unknown> } {
  const [cmd, ...args] = argv;
  const { flags, rest } = parseArgs(args);
  const need = (v: unknown, what: string) => {
    if (v === undefined || v === "" || v === true) throw new Error(`${cmd}: ${what} is missing.\n${USAGE}`);
    return v;
  };
  switch (cmd) {
    case "overview":
      return { m: "bot.overview", p: {} };
    case "dispatch": {
      const machine = typeof flags.machine === "string" && flags.machine !== "local" ? flags.machine : undefined;
      // No project: ADE makes it a folder of its own.
      const scratch = !!flags["no-project"];
      if (scratch && (flags.repo || flags.worktree || flags.branch)) throw new Error("dispatch: --no-project makes a folder of its own; leave out --repo, --worktree and --branch.");
      const repo = scratch ? "" : String(need(flags.repo, "--repo (or --no-project)"));
      // On another machine the path is that machine's: absolute or ~/, expanded there.
      if (!scratch && machine && !repo.startsWith("/") && !/^~(\/|$)/.test(repo)) throw new Error(`dispatch: with --machine, --repo must be absolute or start with ~/ (got “${repo}”).`);
      return {
        m: "cli.dispatch",
        p: {
          // Relative to where \`ade\` runs (the bot's folder), not to the core.
          ...(scratch ? { scratch: true } : {}),
          repo: machine || scratch ? repo : resolvePath(process.cwd(), repo.replace(/^~(?=\/|$)/, env.HOME ?? homedir())),
          task: need(rest.join(" ").trim(), "the task"),
          worktree: !!flags.worktree,
          branch: typeof flags.branch === "string" ? flags.branch : undefined,
          provider: typeof flags.provider === "string" ? flags.provider : undefined,
          profile: typeof flags.profile === "string" ? flags.profile : undefined,
          model: typeof flags.model === "string" ? flags.model : undefined,
          title: typeof flags.title === "string" ? flags.title : undefined,
          // herdr-core tells a program which terminal it runs in: the bot, when the bot calls.
          caller: env.HC_TERMINAL_ID,
          ...(machine ? { machine } : {}),
        },
      };
    }
    case "look": {
      const at = (k: string) => (typeof flags[k] === "string" ? { [k]: flags[k] } : {});
      if (flags.after === true) need(undefined, "the worker that looked before");
      if (flags.survey) return { m: "cli.look", p: { survey: true, ...at("repo"), ...at("machine"), caller: env.HC_TERMINAL_ID } };
      return { m: "cli.look", p: { question: need(rest.join(" ").trim(), "what to find out"), ...at("after"), ...at("repo"), ...at("machine"), caller: env.HC_TERMINAL_ID } };
    }
    case "inspect":
      return { m: "agents.inspect", p: { id: need(rest[0], "the id"), items: Number(flags.items) || 20, ...(flags.full ? { full: true } : {}) } };
    case "message":
      return { m: "cli.message", p: { id: need(rest[0], "the id"), text: need(rest.slice(1).join(" ").trim(), "the text") } };
    case "answer":
      return { m: "agents.answer", p: { id: need(rest[0], "the id"), option: Number(need(rest[1], "the option number")), question: typeof flags.question === "string" ? flags.question : "" } };
    case "archive":
      return { m: "cli.archive", p: { id: need(rest[0], "the id") } };
    case "worktrees":
      return { m: "worktrees.list", p: {} };
    case "projects":
      return { m: "projects.list", p: typeof flags.machine === "string" ? { machine: flags.machine } : {} };
    case "machines":
      return { m: "machines.list", p: {} };
    case "threads":
      return { m: "cli.threads", p: {} };
    case "instructions": {
      const project = need(rest[0], "the project");
      if (rest.length === 1) return { m: "cli.rules", p: { project } };
      if (rest[1] === "suggest") return { m: "cli.suggestRule", p: { project, text: need(rest.slice(2).join(" ").trim(), "the rule") } };
      throw new Error(`Only the user changes a project's instructions; suggest one with: ade instructions ${project} suggest "<one rule>"`);
    }
    case "search":
      return { m: "cli.search", p: { q: need(rest.join(" ").trim(), "what to look for"), ...(typeof flags.in === "string" ? { in: flags.in } : {}), limit: Math.max(1, Math.min(50, Number(flags.limit) || 20)), caller: env.HC_TERMINAL_ID } };
    case "remember":
    case "forget":
      if (flags.replace === true) need(undefined, "the words of the line to replace");
      return { m: "cli.memory", p: { verb: cmd, text: need(rest.join(" ").trim(), cmd === "forget" ? "which line to forget" : "what to remember"), ...(flags.replace ? { replace: flags.replace } : {}), caller: env.HC_TERMINAL_ID } };
    case "today":
      return { m: "cli.today", p: { ...(flags.yesterday ? { yesterday: true } : {}), ...(typeof flags.date === "string" ? { date: flags.date } : {}) } };
    case "routine": {
      const [verb, ...words] = rest;
      const p: Record<string, unknown> = { verb: need(verb, "list, add, edit or remove"), caller: env.HC_TERMINAL_ID };
      for (const k of [...WHEN_FLAGS, "title", "on", "off"]) if (flags[k] !== undefined) p[k] = flags[k];
      if (verb === "list") return { m: "cli.routine", p };
      if (verb === "add") return { m: "cli.routine", p: { ...p, prompt: need(words.join(" ").trim() || flags.prompt, "what to do then") } };
      if (verb === "edit" || verb === "remove") return { m: "cli.routine", p: { ...p, id: need(words[0], "the id"), ...(typeof flags.prompt === "string" ? { prompt: flags.prompt } : verb === "edit" && words.length > 1 ? { prompt: words.slice(1).join(" ") } : {}) } };
      throw new Error(USAGE);
    }
    case "profiles":
      return { m: "cli.profiles", p: {} };
    case "decisions":
      if (!rest.length) return { m: "cli.decisions", p: {} };
      if (rest[0] === "read") return { m: "cli.decisionsRead", p: { which: need(rest.slice(1).join(" ").trim(), "the decision or thread") } };
      throw new Error(USAGE);
    case "thread": {
      const [sub, ...words] = rest;
      if (sub === "read") return { m: "cli.threadRead", p: { thread: need(words.join(" ").trim(), "the thread"), items: Number(flags.items) || 10, ...(flags.full ? { full: true } : {}) } };
      // Any thread, by what \`ade threads\` calls it: the first word is the thread, the rest the note.
      if (sub === "ask")
        return { m: "cli.threadAsk", p: { thread: need(words[0], "the thread"), question: need(words.slice(1).join(" ").trim(), "the question"), caller: env.HC_TERMINAL_ID } };
      if (sub === "send")
        return { m: "cli.threadSend", p: { thread: need(words[0], "the thread"), note: need(words.slice(1).join(" ").trim(), "the note"), caller: env.HC_TERMINAL_ID } };
      if (sub === "route")
        // The thread it comes from: the one whose terminal runs \`ade\`.
        return { m: "cli.threadRoute", p: { project: need(flags.project, "--project"), note: need(words.join(" ").trim(), "the note"), caller: env.HC_TERMINAL_ID } };
      throw new Error(USAGE);
    }
    case "swarm": {
      const [verb, ...words] = rest;
      const p: Record<string, unknown> = { verb, caller: env.HC_TERMINAL_ID };
      const say = (v: unknown, what: string) => {
        if (v === undefined || v === "" || v === true) throw new Error(`swarm ${verb}: ${what} is missing.\n${SWARM_USAGE}`);
        return v;
      };
      const text = (from: number, what: string) => say(words.slice(from).join(" ").trim(), what);
      if (flags.task === true) say(undefined, "what --task says");
      if (verb === "status") return { m: "cli.swarm", p };
      if (verb === "read") return { m: "cli.swarm", p: { ...p, ...(flags.all ? { all: true } : {}) } };
      if (verb === "title" || verb === "done") return { m: "cli.swarm", p: { ...p, text: text(0, verb === "title" ? "the title" : "the summary") } };
      if (verb === "post") return { m: "cli.swarm", p: { ...p, text: text(0, "the text"), ...(flags.task ? { task: flags.task } : {}) } };
      if (verb === "remove") return { m: "cli.swarm", p: { ...p, name: say(words[0], "the name") } };
      if (verb === "add") {
        const name = say(words[0], "the name");
        for (const k of ["n", "effort", "provider", "model"]) if (flags[k] === true) say(undefined, `--${k}'s value`);
        return {
          m: "cli.swarm",
          p: {
            ...p,
            name,
            text: text(1, "the brief"),
            ...(flags.task ? { task: flags.task } : {}),
            ...(flags.n ? { n: Number(flags.n) } : {}),
            ...(flags.later ? { later: true } : {}),
            ...(flags.worktree ? { worktree: true } : {}),
            // (A coordinator told how by a core before v0.18.113: answered, not dropped in silence.)
            ...(flags.type ? { type: String(flags.type) } : {}),
            ...(flags.effort ? { effort: flags.effort } : {}),
            ...(flags.provider ? { provider: flags.provider } : {}),
            ...(flags.model ? { model: flags.model } : {}),
          },
        };
      }
      throw new Error(SWARM_USAGE);
    }
    default:
      throw new Error(USAGE);
  }
}

/** Every machine's hits as one list, the newest first, and the machines that couldn't be asked. */
export function searchAnswer(rows: any[], limit: number) {
  const hits = rows.filter((r) => !r.notSearched).sort((x, y) => (Date.parse(y.ts) || 0) - (Date.parse(x.ts) || 0));
  const away = rows.filter((r) => r.notSearched).map((r) => r.machine);
  return { hits: hits.slice(0, limit).map(({ ts: _, ...h }) => h), ...(hits.length > limit ? { more: hits.length - limit } : {}), ...(away.length ? { notSearched: away } : {}) };
}

class NoSocket extends Error {
  /** No core is there to answer (not running, or starting again), rather than out of a sandbox's reach. */
  down = false;
}
/** How long a swarm's member waits for a core that is starting again (an update, a restart). */
const RESTART_MS = 20_000;

/** `ade swarm …`: a core on its way back is waited for; a sandbox (Codex's) that keeps `ade` off the
 * socket still lets a member leave a file. Asked again only when it never got there. */
async function swarmCall(p: Record<string, unknown>): Promise<unknown> {
  for (const until = Date.now() + RESTART_MS; ; await new Promise((r) => setTimeout(r, 300))) {
    try {
      return await call("cli.swarm", p);
    } catch (e) {
      if (!(e instanceof NoSocket)) throw e;
      if (!e.down) return mailCall(p);
      if (Date.now() > until) throw new Error("Shepherd isn't running here now, so nothing was posted. End your turn with what you have to say: your reply is posted to the board once it is back.");
    }
  }
}

function call(m: string, p: Record<string, unknown>): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const sock = connect(socketPath());
    sock.once("error", (err: NodeJS.ErrnoException) => reject(Object.assign(new NoSocket("ADE isn't running (no core socket). Open ADE first."), { down: err.code === "ENOENT" || err.code === "ECONNREFUSED" })));
    sock.setTimeout(120_000, () => {
      sock.destroy();
      reject(new Error("ADE didn't answer in time."));
    });
    sock.once("connect", () => sock.write(JSON.stringify({ id: 1, m, p, from: process.env.HC_TERMINAL_ID }).replace(/[\u2028\u2029]/g, (c) => (c === "\u2028" ? "\\u2028" : "\\u2029")) + "\n"));
    let answered = false;
    // One line, ended by "\n" only: readline also ends one at U+2028 and U+2029, which a reply may hold.
    const chunks: string[] = [];
    sock.setEncoding("utf8");
    sock.on("data", (d: string) => {
      if (answered) return;
      const end = d.indexOf("\n");
      chunks.push(end < 0 ? d : d.slice(0, end));
      if (end < 0) return;
      answered = true;
      const line = chunks.join("");
      sock.end();
      let msg: any;
      try {
        msg = JSON.parse(line);
      } catch {
        return reject(new Error("ADE answered something unreadable."));
      }
      if (msg.e) reject(new Error(msg.e.message));
      else resolve(msg.r);
    });
    sock.once("close", () => answered || reject(new Error("ADE closed the connection without answering.")));
  });
}

if (import.meta.main) {
  // Reads the project alone: no core, and nothing outside a sandbox's reach.
  if (process.argv[2] === "arch") {
    const { cli } = await import("./arch.ts");
    const r = await cli(process.argv.slice(3), process.cwd(), cliPath()).catch((e) => ({ text: `${e?.message ?? e}\n`, ok: false }));
    process.stdout.write(r.text, () => process.exit(r.ok ? 0 : 1));
    await new Promise(() => {});
  }
  try {
    const { m, p } = toRequest(process.argv.slice(2));
    if (m === "cli.swarm" && p.text === "-") p.text = readFileSync(0, "utf8");
    let all = await (m === "cli.swarm" ? swarmCall(p) : call(m, p));
    // Each machine gave its own: the newest of them all.
    if (m === "cli.search" && Array.isArray(all)) {
      all = searchAnswer(all, Number(p.limit));
    }
    const r = m === "bot.overview" ? ofProject(all, parseArgs(process.argv.slice(3)).flags.project) : all;
    process.stdout.write(JSON.stringify(r, null, 2) + "\n");
  } catch (e: any) {
    process.stderr.write(`${e.message}\n`);
    process.exit(1);
  }
}
