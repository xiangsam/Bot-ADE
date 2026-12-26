// Swarms: several agents on one task, talking on one board. The user starts one from any coding
// agent's chat ("/swarm <task>"): that agent becomes the coordinator, splits the task and adds
// workers with `ade swarm add`. Everyone posts to the board with `ade swarm post`; a post that
// names a member (@parser, @all) is typed into its chat once it rests, so a member that waits
// costs nothing. The core does the waking, posts a worker's reply when it forgot to, and calls on
// the coordinator when everyone has gone quiet. Beside Shepherd (bot.ts), not part of it: a swarm
// is one task's team, seen on its own board; the bot runs the user's work across projects.
import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createHash, randomUUID } from "node:crypto";
import { dirname, join } from "node:path";
import type { ChatItem } from "./chat.ts";
import { snippet } from "./bot.ts";
import { isHarness, type HarnessId } from "./providers.ts";
import { adeHome } from "./state.ts";

// ---- what is kept -----------------------------------------------------------------------------

export type SwarmStatus = "active" | "paused" | "done";
export type PostKind = "brief" | "done" | "reply" | "monitor";

export interface SwarmPost {
  seq: number;
  /** A member's name, "you" (the user) or "monitor" (the core). */
  from: string;
  /** Members it names (a group and @all as their members), and "you". */
  to: string[];
  text: string;
  ms: number;
  /** "reply": the core posted a worker's last reply for it. */
  kind?: PostKind;
  /** A question to the user (it names @you) that they answered or dismissed. */
  settled?: boolean;
  /** The app's id for the user's post: sent again after a lost answer, it is this one. */
  mid?: string;
}
export interface SwarmTask {
  id: number;
  title: string;
  owner: string;
  doneMs?: number;
}
export interface SwarmMember {
  name: string;
  /** Its agent; none while it waits to be needed (`--later`). */
  agent?: string;
  brief?: string;
  /** What it starts with, for one that starts later. */
  start?: { provider?: string; model?: string; effort?: string; worktree?: boolean };
  addedMs: number;
  /** The last post it was given, or read itself. */
  heard: number;
  removedMs?: number;
  /** The turn under way (or the last one) began with the board's posts, not the user's message. */
  woken?: boolean;
  /** It has posted since it was last woken. */
  spoke?: boolean;
  /** The last turn the board's posts began: its end isn't news for the user. */
  quietTurn?: number;
  /** Its agent is being made: after a crash it is looked for before another is made. */
  starting?: boolean;
  /** Found again after a crash: whether it got its brief is looked at once it rests. */
  unsure?: boolean;
  /** Its brief was taken back as the swarm ended: it goes with the next posts. */
  unbriefed?: boolean;
  /** The user wrote to it while the swarm was paused: what waits for it goes on. */
  free?: boolean;
  /** Added to work at once, and not started yet. */
  due?: boolean;
  /** It was working at the last look. */
  busy?: boolean;
  /** Its CLI's end or error has been told. */
  down?: boolean;
}
/** A model the user lets a swarm's workers run on, besides the coordinator's own (Settings ▸ Swarms).
 * What for isn't said: the coordinator knows the task, and decides worker by worker. */
export interface SwarmModel {
  provider: HarnessId;
  model: string;
}
export interface Swarm {
  id: string;
  title: string;
  goal: string;
  status: SwarmStatus;
  createdMs: number;
  updatedMs: number;
  endedMs?: number;
  summary?: string;
  /** The models its workers may run on, as they were when it began: a later change is the next swarm's. */
  models?: SwarmModel[];
  /** members[0] is the coordinator. */
  members: SwarmMember[];
  tasks: SwarmTask[];
  posts: SwarmPost[];
  seq: number;
  /** Posts to the user up to this one are answered. */
  answered: number;
  /** Times the monitor has called on the coordinator since anyone last posted. */
  nudges: number;
  /** The chat began as this swarm, so it takes the swarm's title. */
  ownsChat?: boolean;
  /** The user has seen that it went quiet: not said again until someone posts. */
  hushed?: boolean;
  /** Members that were starting when it was paused or ended: stopped as soon as they work. */
  halting?: string[];
  haltUntil?: number;
  /** The user ended it, not its coordinator. */
  endedByUser?: boolean;
  /** The user wrote to the coordinator since they paused (or ended) it: its commands may go on with it. */
  spoken?: boolean;
  /** Members the pause stopped mid-turn: they are the ones told to go on. */
  held?: string[];
  /** Workers archived with the coordinator: they come back with it. */
  archivedWith?: string[];
}

export const COORDINATOR = "coordinator";
const RESERVED = new Set(["all", COORDINATOR, "you", "user", "monitor", "everyone"]);
const NAME = /^[a-z][a-z0-9-]{0,23}$/;
/** Members at a time, the coordinator not counted, unless the user set another number for this
 * machine: each is a CLI of its own, and a coordinator that got it wrong mustn't start dozens. */
export const MAX_WORKERS = 12;
/** The most the user can set. */
export const MAX_WORKERS_SET = 48;
/** The limit as set (Settings ▸ Swarms, by machine; a core reads its own as "local"). */
export function workerLimit(prefs: Record<string, unknown> | undefined): number {
  const n = Math.floor(Number((prefs?.swarmWorkers as Record<string, unknown> | undefined)?.local));
  return n >= 1 ? Math.min(n, MAX_WORKERS_SET) : MAX_WORKERS;
}
/** `add` answers after this long at most (a sandboxed Codex waits 90 s for it). */
export const ADD_ANSWER_MS = 45_000;
const POSTS_KEPT = 500;
const POST_MAX = 8_000;
const BRIEF_MAX = 16_000;
const SWARMS_KEPT = 40;
/** A member has rested this long before its turn counts as over (its transcript comes a moment later). */
export const REST_MS = 1_500;
/** Everyone quiet this long, with the swarm not finished: the monitor calls on the coordinator. */
export const QUIET_MS = 3 * 60_000;
export const MAX_NUDGES = 3;
/** Quiet but for a command (or helper) that runs in the background: that is the swarm at work. The
 * coordinator hears of it after this long, then each hour: it may hang, and only it can tell. Told this
 * often with nothing new, the user sees it too: what looks like work may be a server left running. */
export const BEHIND_FIRST_MS = 15 * 60_000;
export const BEHIND_AGAIN_MS = 60 * 60_000;
export const BEHIND_TELLS = 4;
/** Its background work just ended: its agent has this long to go on before the swarm is said to have stopped. */
const BEHIND_GRACE_MS = 15_000;

const RUNS_ON = new Set(["dev", "start", "serve", "watch", "preview", "storybook"]);
const SERVERS = /^(?:nodemon|http-server|serve|webpack-dev-server|uvicorn|gunicorn|hypercorn|daphne|caddy|storybook|live-server|json-server|watchman|entr|fswatch)$/;
/** A command that isn't meant to end (a dev server, a watcher): no work anyone waits for. By its last
 * part ("npm run dev & npx playwright test" is a test). It can't know them all: see BEHIND_TELLS. */
export function neverEnds(command: string): boolean {
  const last = command
    .replace(/\d*&?>>?\s*(?:&\d|[^\s&|;]+)/g, " ")
    .split(/&&|\|\||[;&\n]/)
    .map((p) => p.split("|")[0]!.replace(/^[\s(]+|[\s)]+$/g, ""))
    .filter(Boolean)
    .at(-1);
  let w = (last ?? "").split(/\s+/).map((x) => x.replace(/^["']|["']$/g, ""));
  while (w.length > 1 && (/^\w+=/.test(w[0]!) || /^(?:nohup|exec|time|sudo|env|npx|bunx|uvx)$/.test(w[0]!) || w[0]!.startsWith("-"))) w = w.slice(1);
  const [cmd = "", ...rest] = [w[0]?.split("/").pop() ?? "", ...w.slice(1)];
  const has = (...x: string[]) => rest.some((r) => x.includes(r));
  const words = rest.filter((r) => !r.startsWith("-"));
  /** What a script runner or make is asked for: never an option's value, or what is passed on. */
  const asked = () => {
    const own = rest.slice(0, rest.includes("--") ? rest.indexOf("--") : undefined);
    const names = own.filter((r, i) => !r.startsWith("-") && !/^(?:--prefix|--filter|--dir|--cwd|--workspace|-[CFwfj])$/.test(own[i - 1] ?? ""));
    return names[/^run(?:-script)?$/.test(names[0] ?? "") ? 1 : 0] ?? "";
  };
  if (rest.some((r) => /^--watch(?:All)?(?:=true)?$|^--reload$/.test(r))) return true;
  if (SERVERS.test(cmd)) return true;
  if (/^(?:npm|pnpm|yarn|bun|make|just|task|turbo|nx)$/.test(cmd)) return RUNS_ON.has(asked().split(":")[0]!);
  if (/^(?:next|nuxt|astro|ng|remix|gatsby|expo|vue-cli-service|webpack|hugo|jekyll|mkdocs)$/.test(cmd)) return RUNS_ON.has(words[0] ?? "") || words[0] === "server" || words[0] === "develop";
  if (cmd === "vite") return words[0] !== "build";
  if (cmd === "vitest") return words[0] !== "run" && !has("--run");
  if (cmd === "tsc") return has("-w");
  if (cmd === "nginx") return !has("-t", "-s", "-v", "-V");
  if (cmd === "tail" || cmd === "journalctl") return rest.some((r) => /^-[a-zA-Z]*[fF]/.test(r)) || has("--follow");
  if (cmd === "php") return has("-S") || words.includes("serve");
  if (cmd === "flask") return words.includes("run");
  if (cmd === "rails") return ["s", "server"].includes(words[0] ?? "");
  if (cmd === "kubectl") return words.includes("port-forward") || has("-f") && words.includes("logs");
  if (/^docker(?:-compose)?$/.test(cmd)) return (words.includes("up") && !has("-d", "--detach")) || (words.includes("logs") && has("-f", "--follow"));
  if (/^(?:node|deno|bun|tsx|ts-node|ruby|python[\d.]*)$/.test(cmd))
    return words.includes("runserver") || /^(?:http\.server|uvicorn|gunicorn|flask)$/.test(rest[rest.indexOf("-m") + 1] ?? "") || /(?:^|\/)(?:server|serve|app)\.(?:[cm]?[jt]s|py|rb)$/.test(words[0] ?? "");
  return false;
}

// ---- words in a chat --------------------------------------------------------------------------

/** The task of a "/swarm <task>" message: "" for a bare "/swarm", undefined for any other text. */
export function swarmTask(text: string | undefined): string | undefined {
  const m = /^\s*\/swarm(?:\s+([\s\S]*))?$/.exec(text ?? "");
  return m ? (m[1] ?? "").trim() : undefined;
}

const OPEN = "<shepherd-swarm";
const CLOSE = "</shepherd-swarm>";
const BLOCK = /^\s*<shepherd-swarm kind="(start|brief|posts)">\n([\s\S]*?)\n<\/shepherd-swarm>\s*/;
/** Text from a member, as it goes inside a block: it can't end the block, or pose as another post. */
const inBlock = (t: string) => t.replace(/<(\/?)shepherd-swarm/gi, "<$1shepherd‑swarm").replace(/^\[#(?=\d+ @)/gm, " [#");
const block = (kind: "start" | "brief" | "posts", body: string) => `${OPEN} kind="${kind}">\n${body}\n${CLOSE}`;

export interface SwarmNote {
  kind: "start" | "brief" | "posts";
  posts?: { seq: number; from: string; text: string }[];
}

/** A user row whose text the core wrote for a swarm: what it is, and its text without the core's
 * instructions. Any other row is given back as it is. */
export function swarmItem(it: Extract<ChatItem, { kind: "user" }>): Extract<ChatItem, { kind: "user" }> {
  const m = it.text.includes(OPEN) ? BLOCK.exec(it.text) : null;
  if (!m) return it;
  const kind = m[1] as SwarmNote["kind"];
  const rest = it.text.slice(m[0].length);
  if (kind !== "posts") {
    // One that starts when it is first needed has the posts that woke it after its brief.
    const more = BLOCK.exec(rest);
    return { ...it, text: (more ? rest.slice(more[0].length) : rest).trim(), swarm: { kind } };
  }
  const posts: NonNullable<SwarmNote["posts"]> = [];
  for (const part of m[2]!.split(/^(?=\[#\d+ @)/m)) {
    const p = /^\[#(\d+) @([a-z0-9-]+)\] ?([\s\S]*)$/.exec(part);
    if (p) posts.push({ seq: Number(p[1]), from: p[2]!, text: p[3]!.trim() });
  }
  return { ...it, text: posts.map((p) => `@${p.from}: ${p.text}`).join("\n\n"), swarm: { kind, posts } };
}

/** A user's message without what the core put before it (see `swarmItem`). */
export const swarmText = (text: string): string => (text.includes(OPEN) ? swarmItem({ id: "", kind: "user", text }).text : text);

/** The names a text mentions ("@parser", "@all"), lowercase, outside code. An npm scope
 * ("@types/node") or an email isn't one; "@a/@b" is two. "per @you's answer" speaks of someone. */
export function mentionsIn(text: string): string[] {
  const plain = text.replace(/```[\s\S]*?(?:```|$)/g, " ").replace(/`[^`\n]*`/g, " ");
  const out = new Set<string>();
  for (const m of plain.matchAll(/(?<![A-Za-z0-9_@.]|(?<!@[A-Za-z][A-Za-z0-9-]*)\/)@([A-Za-z][A-Za-z0-9-]*)(?![\w-]|\/(?!@)|['’]s\b)/g)) out.add(m[1]!.toLowerCase().replace(/-+$/, ""));
  return [...out];
}

/** The models the app sends, kept only as what one is (they may come from another machine's Mac). */
/** (The app's picker stops there too.) */
const MODELS_MAX = 12;
export function cleanModels(raw: unknown): SwarmModel[] {
  const out: SwarmModel[] = [];
  for (const m of Array.isArray(raw) ? raw.slice(0, 40) : []) {
    // (On a command line: a word of its own, never a flag.)
    if (!isHarness(m?.provider) || typeof m.model !== "string" || !/^[\w][\w.:/@[\]-]{0,119}$/.test(m.model)) continue;
    if (!out.some((x) => x.provider === m.provider && x.model === m.model)) out.push({ provider: m.provider, model: m.model });
  }
  return out.slice(0, MODELS_MAX);
}

// ---- what members are told --------------------------------------------------------------------

const commands = (bin: string, lead: boolean) =>
  [
    ...(lead
      ? [
          `- \`${bin} swarm title "<short title>"\`: name the swarm; do this first.`,
          `- \`${bin} swarm add <name> --task "<a few words>" "<brief>"\`: add a worker. \`--n 3\` adds three alike (name-1 to name-3); \`--later\` starts it only when a post first names it; \`--effort <level>\` and \`--model <m>\` set what it runs on (below); \`--worktree\` gives it its own checkout and branch.`,
        ]
      : []),
    `- \`${bin} swarm post "<text with @name>"\`: post to the board. Whoever you name (\`@name\`, a group \`@name\` for name-1, name-2, …, \`@all\`, \`@coordinator\`) is given it when free, and it costs them a turn: name only who must act on it, and write a name without the @ to speak of someone. A post that names no one wakes no one. \`@you\` is the user.${lead ? ` \`--task "<a few words>"\` also puts a new task on the list for whom you name.` : ""}`,
    `- \`${bin} swarm read\`: posts you haven't seen (\`--all\`: the whole board). \`${bin} swarm status\`: members, what each does, open tasks.`,
    lead
      ? `- \`${bin} swarm remove <name>\`: archive a worker you no longer need. \`${bin} swarm done "<summary>"\`: the whole task is finished.`
      : `- \`${bin} swarm done "<your result, or the file it is in, and how you checked it>"\`: your task is finished; this tells @coordinator, and whoever else you name in it (who checks it, who goes on from it). It is your last post: don't post the same before it.`,
    `For text with quotes, backticks or \`$\`, pass \`-\` and pipe it in: \`${bin} swarm post - <<'EOF'\`.`,
  ].join("\n");

const WAITING = "Never wait, sleep or poll for the others: end your turn. Posts that name you arrive here as your next message, and waiting costs nothing.";

const CLI_NAME = { claude: "Claude Code", codex: "Codex", pi: "Pi", agy: "Antigravity" } as const;
/** What is known of a model, in its CLI's own words: never what it is good for, which no list says. */
export interface ModelFacts {
  label?: string;
  window?: number;
  efforts?: string[];
}
type FactsOf = (m: { provider: string; model?: string }) => ModelFacts;
const size = (n: number) => (n >= 1_000_000 ? `${+(n / 1_000_000).toFixed(1)}M` : `${Math.round(n / 1000)}k`);
/** What workers run on: the coordinator's own, an effort for each piece, and the models the user allows. */
function runsOn(models: SwarmModel[], lead: { provider?: string; model?: string } | undefined, facts: FactsOf): string {
  const own = lead?.provider ? facts({ provider: lead.provider, model: lead.model }).efforts ?? [] : [];
  const line = (m: SwarmModel) => {
    const f = facts(m);
    return `- \`${m.model}\` (${[f.label && f.label !== m.model ? oneLine(f.label.replace(/[<>`]/g, ""), 60) : "", CLI_NAME[m.provider], f.window ? `${size(f.window)} context` : "", f.efforts?.length ? `effort ${f.efforts.join(", ")}` : ""].filter(Boolean).join("; ")})`;
  };
  // (Its own model is no other one.)
  const others = models.filter((m) => m.provider !== lead?.provider || m.model !== lead?.model);
  return `What workers run on: your model and effort, unless you say otherwise for one. Judge each piece by itself: \`--effort\` lower for simple, plentiful or mechanical work, higher where a mistake is costly or the thinking is hard.${own.length ? ` Your model takes ${own.join(", ")}.` : ""}
${
    others.length
      ? `The user also lets workers run on these, with \`--model\`:\n${others.map(line).join("\n")}\nUse one where it helps this task: a lighter one for simple work, a different one for a second opinion that doesn't share your blind spots. If you don't know what a model is good at, don't guess: use your own. Others only when the user names them.`
      : "Another model (`--model <m>`, with `--provider claude|codex|pi|agy` for another CLI) only when the user asked for it."
  }`;
}

export function coordinatorGuide(bin: string, models: SwarmModel[] = [], lead?: { provider?: string; model?: string }, facts: FactsOf = () => ({})): string {
  return block(
    "start",
    `The user started a swarm in Shepherd: several agents work on the task below at once, each in its own conversation, and talk on one shared board the user can see. You are its coordinator, @coordinator.

Run these in your shell:
${commands(bin, true)}

First, design the team. There are no set roles: what this task needs decides who is in it. Look into it just enough to see how it divides. Some ways, alone or together:
- By part: each takes some of the files, sources, chapters, cases or places.
- By view: each looks at the same thing for something else, or as someone else would (a skeptic, a newcomer, an expert in one side of it).
- By attempt: each answers the same question alone, and the answers are compared.
- By step: one's result is what the next works from (add those with \`--later\`).
Take as many workers as there are pieces that can go on at once, each worth an agent of its own: two to five are usually enough, more for many pieces alike. A question of judgement divides too: by view or by attempt, so that the answer has met its best objections. Only when one agent would do it as well and sooner, say so and do it yourself, with no workers. Name each worker for its job in this task, in a short word.

${runsOn(models, lead, facts)}

How to run it:
- This swarm is run by the commands above and nothing else. If a skill or another tool here also offers swarms or teams of agents, leave it alone: its members would not be on this board, and the user would not see them.
- A worker knows only its brief: what its piece is and what it is for, what is another's, what it may work from, what form the result takes and where it goes, how to tell it is right. Give it the outcome, not the steps. It works in your folder with your permissions. A result too long for a post goes in a file, and the post says where.
- Where a wrong result would matter, have someone who didn't make it check it: claims against their sources, numbers worked out again, an argument attacked, code run. Add that worker with \`--later\`, and have the others name it in their \`swarm done\`; it tells them what is wrong and tells you when it holds.
- Two workers never edit the same file. For code that can't be divided so, or builds that would break each other, use \`--worktree\`: they commit there, and you bring the branches together.
- A post reaches everyone it names by itself: don't repeat it for them, or remind someone who works.
- Don't do the workers' work yourself. Judge what comes back, settle questions and contradictions, and make one whole of the parts.
- ${WAITING}
- When the user must decide something, post it to @you, and say it in your reply as well.
- When it is all done and checked, run \`${bin} swarm done\` and tell the user the result in your reply.

After adding the workers, tell the user in a few lines who does what, then end your turn. The task, whose own words on the team or its models come first:`,
  );
}

/** The first message of a swarm's coordinator. */
export const openingMessage = (bin: string, task: string, ...on: [models?: SwarmModel[], lead?: { provider?: string; model?: string }, facts?: FactsOf]) => `${coordinatorGuide(bin, ...on)}\n\n${task.trim()}`;

export function workerGuide(bin: string, o: { name: string; title: string; others: string[]; branch?: string }): string {
  return block(
    "brief",
    `You are @${o.name}, a worker in the swarm “${inBlock(o.title)}”: several agents on one task, each in its own conversation, talking on one shared board. The coordinator is @coordinator.${o.others.length ? ` The others: ${o.others.map((n) => `@${n}`).join(", ")}.` : ""}${o.branch ? ` You have your own checkout, on the branch ${o.branch}: commit your work there.` : " You share the project folder with them: keep to what your brief gives you."}

Run these in your shell:
${commands(bin, false)}

- Ask whoever knows, by name, on the board. Say what the others need: a changed interface, a finding, something you broke.
- ${WAITING}
- When your task is finished, run \`${bin} swarm done\`. If you end your turn without posting anything, your last reply is posted to @coordinator for you.
- If a post asks nothing of you, reply with just OK.
- Don't push or merge unless your brief says so.

Your brief, from @coordinator:`,
  );
}

const postsBlock = (posts: SwarmPost[]) => block("posts", posts.map((p) => `[#${p.seq} @${p.from}] ${inBlock(p.text)}`).join("\n"));

// ---- the engine -------------------------------------------------------------------------------

/** An agent as a swarm needs to know it. */
export interface Look {
  state: "starting" | "idle" | "working" | "blocked" | "done" | "error" | "ended";
  /** Its turn is over and a message typed now begins the next one. */
  resting: boolean;
  /** A message for it still waits for its CLI (or its worktree's setup). */
  pending?: boolean;
  asleep: boolean;
  turn: number;
  /** What it said since its last message (looked up only when asked for). */
  reply?: () => string | undefined;
  /** Nothing was ever sent to it. */
  fresh?: () => boolean;
  /** Its turn is over but its background work runs on: it may go on by itself. */
  background?: boolean;
  /** What of its own still runs in the background, in a few words (never a server). */
  behind?: string;
  /** Which run of it: a command started again is another. */
  behindId?: string;
  /** Why its CLI ended or failed. */
  why?: string;
  /** When its CLI ended. */
  endedMs?: number;
  /** The title the user (or a swarm) gave it. */
  named?: string;
  cwd: string;
  provider: string;
  model?: string;
  mode?: string;
  effort?: string;
  branch?: string;
}
export interface SwarmHost {
  look(agent: string): Look | undefined;
  create(p: { provider: string; cwd: string; prompt: string; title: string; model?: string; mode?: string; effort?: string; worktree?: { name: string; base?: string }; swarm: string }): Promise<{ id: string }>;
  /** The agent created for this place in a swarm (`swarm` above), if there is one. */
  find(key: string): string | undefined;
  /** Forgets the message it hasn't got yet. */
  dropPending(agent: string): void;
  send(agent: string, text: string): Promise<unknown>;
  archive(agent: string): Promise<unknown>;
  interrupt(agent: string): Promise<unknown>;
  rename(agent: string, title: string): Promise<unknown>;
  /** The `ade` command, as members run it. */
  bin: string;
  /** The efforts a CLI's model takes; none when that isn't known. */
  efforts(provider: string, model?: string): string[];
  /** The most workers a swarm here has at a time, as it is set now. */
  maxWorkers?(): number;
  /** (Tests: `add` answers sooner.) */
  answerMs?: number;
  changed(): void;
  log(s: string): void;
}

const err = (message: string, kind = "refused") => Object.assign(new Error(message), { kind });
const oneLine = (t: string, max: number) => {
  const s = t.replace(/\s+/g, " ").trim();
  return s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s;
};

/** What a swarm is called until its coordinator names it: its task's first line. */
export const swarmTitle = (task: string) => oneLine(task.trim().split("\n")[0]!, 60);

/** A worker's last reply, without the bare OK that says there was nothing to do. */
const lastWords = (v: Look): string | undefined => v.reply?.()?.trim().replace(/(?:^|\n)\s*ok[.!]?$/i, "").trim() || undefined;

/** One read back from disk that the rest can work with. */
const sound = (x: any): x is Swarm =>
  !!x && typeof x.id === "string" && typeof x.title === "string" && ["active", "paused", "done"].includes(x.status) &&
  Number.isFinite(x.seq) && Array.isArray(x.tasks) && x.tasks.every((t: any) => t && typeof t.title === "string") &&
  Array.isArray(x.posts) && x.posts.every((p: any) => p && Number.isFinite(p.seq) && typeof p.text === "string" && typeof p.from === "string" && Array.isArray(p.to)) &&
  Array.isArray(x.members) && x.members.every((m: any) => m && typeof m.name === "string") && typeof x.members[0]?.agent === "string";

export class Swarms {
  list: Swarm[] = [];
  /** Another core runs these: nothing is done with them here, and their file is left alone. */
  off = false;
  /** Whether they are still this core's to run: asked before each pass and each save. */
  mine: () => boolean = () => true;
  given(): boolean {
    if (!this.off && !this.mine()) this.off = true;
    return this.off;
  }
  private path: string;
  private host: SwarmHost;
  private timer?: ReturnType<typeof setTimeout>;
  private saveAt = 0;
  /** What each worker had last said when it was given posts: said again, it isn't its answer to them. */
  private before = new Map<string, { turn: number; reply?: string }>();
  /** Members (by swarm and name) a message or a start is on its way to. */
  private sending = new Set<string>();
  /** Swarms whose coordinator adds workers right now: it starts them itself, and hears what failed. */
  private adding = new Set<string>();
  private retry = new Map<string, { at: number; wait: number }>();
  /** Since when each member rests, and each swarm is quiet. */
  private restSince = new Map<string, number>();
  private quietSince = new Map<string, number>();
  /** Workers on their way back with their coordinator (see `restoring`): they take their places. */
  private returning = new Map<string, { ids: string[]; until: number }>();
  /** Swarms quiet but for something in the background: what, how often the coordinator was told, and when
   * it is next. Kept through the coordinator's own turns, which its telling begins. */
  private behindOf = new Map<string, { id: string; what: string; told: number; next: number; touched?: boolean }>();
  /** The last look's time. */
  private at = 0;
  /** Those said to be stalled. */
  private stalledNow = new Set<string>();

  constructor(host: SwarmHost, path = join(adeHome(), "swarms.json")) {
    this.host = host;
    this.path = path;
    try {
      if (existsSync(path)) {
        const l = JSON.parse(readFileSync(path, "utf8"));
        this.list = Array.isArray(l) ? l.filter(sound) : [];
        if (!Array.isArray(l) || l.length !== this.list.length) {
          const aside = `${path}.corrupt-${Date.now()}`;
          writeFileSync(aside, JSON.stringify(l), { mode: 0o600 });
          host.log(`swarms: some entries can't be read; a copy is in ${aside}`);
          this.flush();
        }
      }
    } catch (e) {
      const aside = `${path}.corrupt-${Date.now()}`;
      try {
        renameSync(path, aside);
      } catch {}
      host.log(`swarms: ${(e as Error).message}; moved to ${aside}`);
    }
  }

  flush() {
    clearTimeout(this.timer);
    this.timer = undefined;
    if (this.given()) return;
    mkdirSync(dirname(this.path), { recursive: true });
    const tmp = `${this.path}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.list), { mode: 0o600 });
    renameSync(tmp, this.path);
  }

  /** Said to the app and saved. What a crash may lose (a post, a read) is saved a little later, many
   * at once: the file holds every board. Who is in a swarm and what they were given, at once. */
  private changed(sw?: Swarm, save: "soon" | "later" = "soon") {
    if (sw) sw.updatedMs = Date.now();
    this.host.changed();
    const at = Date.now() + (save === "soon" ? 200 : 2000);
    if (this.timer && this.saveAt <= at) return;
    clearTimeout(this.timer);
    this.saveAt = at;
    this.timer = setTimeout(() => {
      try {
        this.flush();
      } catch (e) {
        this.host.log(`swarms not saved: ${(e as Error).message}`);
      }
    }, at - Date.now());
    this.timer.unref?.();
  }

  // ---- looking up ----

  /** The latest swarm an agent is in, and who it is there. */
  of(agent: string | undefined): { swarm: Swarm; member: SwarmMember } | undefined {
    if (!agent) return undefined;
    for (const swarm of this.list) {
      const member = swarm.members.find((m) => m.agent === agent && !m.removedMs);
      if (member) return { swarm, member };
    }
    return undefined;
  }
  need(id: string): Swarm {
    const sw = this.list.find((x) => x.id === id);
    if (!sw) throw err("That swarm is gone.", "not_found");
    return sw;
  }
  private workers = (sw: Swarm) => sw.members.slice(1).filter((m) => !m.removedMs);
  /** Its members now: removed ones, and those whose agent was archived, left out. */
  private present = (sw: Swarm) => sw.members.filter((m) => !m.removedMs && (!m.agent || this.host.look(m.agent)));
  /** The questions open to the user, of members still here. */
  private asks = (sw: Swarm) => {
    const open = sw.posts.filter((p) => p.to.includes("you") && p.seq > sw.answered && !p.settled);
    if (!open.length) return open;
    const here = new Set(this.present(sw).map((m) => m.name));
    return open.filter((p) => here.has(p.from));
  };
  /** What `from` asked the user is answered. */
  private settle(sw: Swarm, from: readonly string[]) {
    for (const p of this.asks(sw)) if (from.includes(p.from)) p.settled = true;
  }

  /** For an agent's view: its swarm, its name there, and whether its turn's end is only the
   * swarm's news (a worker's; the coordinator's own when the board woke it). */
  tag(agent: string, turn: number): { id: string; name: string; quiet?: boolean; ask?: string } | undefined {
    const at = this.of(agent);
    if (!at) return undefined;
    const { swarm, member } = at;
    const boards = !!member.woken || (member.quietTurn !== undefined && member.quietTurn === turn);
    const quiet = boards && (member.name !== COORDINATOR || (swarm.status === "active" && !this.asks(swarm).length));
    // On the coordinator, what a worker asks the user: the phone has no board to show it on.
    const ask = member.name === COORDINATOR && swarm.status !== "done" ? this.asks(swarm)[0] : undefined;
    return { id: swarm.id, name: member.name, ...(quiet ? { quiet: true } : {}), ...(ask ? { ask: `${ask.from}: ${oneLine(ask.text.replace(/^(?:@(?:you|user)[,:]?\s+)+/i, ""), 300)}` } : {}) };
  }
  /** A worker of a finished swarm: its CLI may rest sooner. */
  finished(agent: string): boolean {
    const at = this.of(agent);
    return !!at && at.member.name !== COORDINATOR && at.swarm.status === "done";
  }

  // ---- starting and ending ----

  /** Makes `agent` the coordinator of a new swarm; the message that tells it so (`openingMessage`) is
   * the caller's to send. An earlier swarm it coordinated must be finished. */
  begin(agent: string, task: string, o: { ownsChat?: boolean; models?: SwarmModel[] } = {}): Swarm {
    const goal = task.trim();
    if (!goal) throw err("Say what the swarm should do: /swarm <task>.");
    const at = this.of(agent);
    if (at && at.member.name !== COORDINATOR) throw err(`This agent is @${at.member.name} in the swarm “${at.swarm.title}”. Start a swarm from another agent.`);
    if (at && at.swarm.status !== "done") throw err(`This agent already coordinates “${at.swarm.title}”. Just tell it what to change, or end that swarm first.`);
    const now = Date.now();
    const swarm: Swarm = {
      id: `sw_${randomUUID().replace(/-/g, "").slice(0, 10)}`,
      title: swarmTitle(goal),
      ...(o.ownsChat ? { ownsChat: true } : {}),
      ...(o.models?.length ? { models: o.models } : {}),
      goal: goal.slice(0, 4000),
      status: "active",
      createdMs: now,
      updatedMs: now,
      // Its first turn is the user's: its end is news, as any chat's.
      members: [{ name: COORDINATOR, agent, addedMs: now, heard: 0 }],
      tasks: [],
      posts: [],
      seq: 0,
      answered: 0,
      nudges: 0,
    };
    this.list = [swarm, ...this.list];
    // The oldest finished ones go; never one that still runs.
    for (let i = this.list.length - 1; i > 0 && this.list.length > SWARMS_KEPT; i--) if (this.list[i]!.status === "done") this.list.splice(i, 1);
    this.changed(swarm);
    return swarm;
  }
  /** The start message never got to the agent. */
  drop(id: string) {
    this.list = this.list.filter((x) => x.id !== id);
    this.changed();
  }

  end(sw: Swarm, summary?: string) {
    sw.status = "done";
    sw.endedMs = Date.now();
    sw.summary = summary?.trim().slice(0, 2000) || undefined;
    sw.answered = sw.seq;
    // What no one was given yet is old news if the swarm goes on later.
    for (const m of sw.members) m.heard = sw.seq;
    this.changed(sw);
  }
  private reopen(sw: Swarm) {
    if (sw.status === "active") return;
    sw.status = "active";
    sw.endedMs = sw.summary = undefined;
    sw.halting = sw.endedByUser = undefined;
    sw.nudges = 0;
  }
  /** A coordinator's command that gives out work. After the user paused, only once they wrote to it
   * again: one of its commands may still be on its way when it is stopped. */
  private goOn(sw: Swarm) {
    if (sw.status === "paused") {
      if (!sw.spoken) throw err("The user paused the swarm. End your turn: you are told when they continue it.");
      return this.resume(sw.id, false);
    }
    if (sw.status === "done" && sw.endedByUser && !sw.spoken) throw err("The user ended the swarm. End your turn.");
    this.reopen(sw);
  }
  /** The user's posts that someone here hasn't been given. */
  private undelivered = (sw: Swarm) => sw.posts.filter((p) => p.from === "you" && this.present(sw).some((m) => p.to.includes(m.name) && p.seq > m.heard));

  /** The user's: hold the swarm (whoever works stops; no one is woken), or go on. */
  async pause(id: string) {
    const sw = this.need(id);
    if (sw.status !== "active") return;
    sw.status = "paused";
    sw.spoken = undefined;
    this.changed(sw);
    const busy = this.present(sw).filter((m) => m.agent && this.host.look(m.agent)?.state === "working");
    sw.held = busy.map((m) => m.name);
    for (const m of sw.members) m.free = undefined;
    this.haltLater(sw);
    await Promise.all(busy.map((m) => this.host.interrupt(m.agent!).catch((e) => this.host.log(`swarm pause: ${e.message}`))));
  }
  /** Those a message or a start is on its way to: stopped once it is there (see `halt`). */
  private haltLater(sw: Swarm) {
    const on = (m: SwarmMember) => {
      const v = m.agent ? this.host.look(m.agent) : undefined;
      return this.sending.has(`${sw.id}/${m.name}`) || (!m.free && (v?.pending || v?.state === "starting"));
    };
    sw.halting = this.present(sw).filter(on).map((m) => m.name);
    // (Not for ever: later work of theirs is the user's own.)
    sw.haltUntil = Date.now() + 90_000;
  }
  /** Paused: a message still waiting for this agent's CLI waits on, unless the user wrote to it since. */
  holds(agent: string): boolean {
    const at = this.of(agent);
    return at?.swarm.status === "paused" && !at.member.free;
  }
  /** The user ends it: whoever works stops, and no one is woken. */
  async stop(id: string) {
    const sw = this.need(id);
    if (sw.status === "done") return;
    if (sw.status === "active") await this.pause(id);
    else this.haltLater(sw);
    this.end(sw);
    sw.endedByUser = true;
    sw.spoken = undefined;
    this.halt(sw, Date.now());
  }
  resume(id: string, tellLead = true) {
    const sw = this.need(id);
    if (sw.status !== "paused") return;
    this.reopen(sw);
    this.quietSince.delete(sw.id);
    // Those it stopped mid-turn go on, and the coordinator knows it.
    const to = [...new Set([COORDINATOR, ...(sw.held ?? [])])].filter((n) => (tellLead || n !== COORDINATOR) && this.present(sw).some((m) => m.name === n));
    sw.held = undefined;
    if (!to.length) return this.changed(sw);
    this.post(sw, "monitor", `${to.map((n) => `@${n}`).join(" ")} The user paused the swarm and now continues it. Go on from where you were; if nothing is left for you to do now, just end your turn.`, { kind: "monitor", to });
  }

  // ---- posting ----

  /** Who a mention stands for: a member, a group (its numbered members), @all, @you. */
  private resolve(sw: Swarm, word: string): string[] {
    const all = this.present(sw).map((m) => m.name);
    if (word === "you" || word === "user") return ["you"];
    if (word === "all" || word === "everyone") return all;
    if (all.includes(word)) return [word];
    return all.filter((n) => n.startsWith(`${word}-`) && /^\d+$/.test(n.slice(word.length + 1)));
  }

  private post(sw: Swarm, from: string, text: string, o: { kind?: PostKind; to?: string[] } = {}): SwarmPost {
    const to = new Set(o.to ?? mentionsIn(text).flatMap((w) => this.resolve(sw, w)));
    to.delete(from);
    const p: SwarmPost = { seq: ++sw.seq, from, to: [...to], text, ms: Date.now(), ...(o.kind ? { kind: o.kind } : {}) };
    sw.posts = [...sw.posts, p].slice(-POSTS_KEPT);
    if (from !== "monitor" && o.kind !== "reply") sw.nudges = 0;
    if (from !== "monitor") sw.hushed = undefined;
    if (from === "you") this.behindOf.delete(sw.id);
    const m = sw.members.find((x) => x.name === from && !x.removedMs);
    if (m) m.spoke = true;
    this.changed(sw, from === "you" ? "soon" : "later");
    return p;
  }

  /** The user's post from the board: to whom it names; else it answers the question they were shown
   * (`ask`, its post), else it is the coordinator's. A paused swarm goes on with it. */
  userPost(id: string, text: string, ask?: number, mid?: unknown): SwarmPost {
    const sw = this.need(id);
    const had = typeof mid === "string" && mid ? sw.posts.find((p) => p.mid === mid) : undefined;
    if (had) return had;
    const t = this.words(text, POST_MAX, "the message");
    const now = this.of(sw.members[0]!.agent)?.swarm;
    if (now && now !== sw) throw err(`This swarm is over: its coordinator now leads “${now.title}”. Post there.`);
    const named = mentionsIn(t).flatMap((w) => this.resolve(sw, w)).filter((n) => n !== "you");
    // Meant for someone, but for no one here: said, not sent to someone else.
    const first = /^@([a-z][a-z0-9-]*)/i.exec(t)?.[1];
    if (!named.length && first && mentionsIn(t).includes(first.toLowerCase())) throw err(`No one in this swarm is called @${first}.`, "not_found");
    const here = this.present(sw).map((m) => m.name);
    const open = this.asks(sw).filter((p) => here.includes(p.from));
    // (`ask` 0: they were shown none. One that closed meanwhile: never taken for another's answer.)
    const shown = ask === 0 ? undefined : ask === undefined ? open[0] : open.find((p) => p.seq === ask);
    if (ask && !shown && !named.length) throw err("The question you were answering is closed. Look at what is asked now, then post again.");
    const asker = shown?.from;
    const to = named.length ? named : asker ? [asker] : [COORDINATOR];
    if (sw.status === "paused") this.resume(id);
    this.reopen(sw);
    // One that names no one answers the question shown alone: another of the same member's still waits,
    // and it is told which one this is for.
    if (named.length || !shown) this.settle(sw, to);
    else shown.settled = true;
    const several = !named.length && open.filter((p) => p.from === asker).length > 1;
    const p = this.post(sw, "you", several ? `(To #${shown!.seq}, “${oneLine(shown!.text.replace(/^(?:@(?:you|user)[,:]?\s+)+/i, ""), 120)}”) ${t}` : t, { to });
    if (typeof mid === "string" && /^[\w-]{8,64}$/.test(mid)) p.mid = mid;
    return p;
  }
  /** The user wrote to an agent in its own chat: that answers what it asked them, and the turn is
   * theirs. Written to the coordinator, it may be meant for a worker's question, which only the user
   * was given: the coordinator gets the question too, and passes the answer on. */
  userSpoke(agent: string) {
    const at = this.of(agent);
    if (!at) return;
    const { swarm, member } = at;
    member.woken = false;
    member.quietTurn = undefined;
    swarm.nudges = 0;
    swarm.hushed = undefined;
    this.behindOf.delete(swarm.id);
    swarm.halting = swarm.halting?.filter((n) => n !== member.name);
    member.free = true;
    if (member.name === COORDINATOR) swarm.spoken = true;
    this.settle(swarm, [member.name]);
    const others = member.name === COORDINATOR && swarm.status === "active" ? this.asks(swarm) : [];
    if (others.length) {
      this.settle(swarm, others.map((p) => p.from));
      this.post(swarm, "monitor", `@coordinator The user just wrote to you while this was asked of them:\n\n${others.map((p) => `@${p.from} asked (#${p.seq}): ${snippet(p.text, 1500)}`).join("\n\n")}\n\nIf their message answers it, pass the answer on to who asked. If it doesn't, ask @you again.`, { kind: "monitor", to: [COORDINATOR] });
      return;
    }
    this.changed(swarm);
  }
  /** The user has seen what the swarm asked (`ask`, its post), or that it went quiet. */
  dismiss(id: string, ask?: number) {
    const sw = this.need(id);
    const open = this.asks(sw);
    // (One already answered: never the next one, which they haven't seen.)
    const one = ask ? open.find((p) => p.seq === ask) : open[0];
    if (one) one.settled = true;
    else if (!ask) sw.hushed = true;
    this.changed(sw);
  }

  // ---- the members' commands (`ade swarm …`) ----

  private words(x: unknown, max: number, what: string): string {
    const t = typeof x === "string" ? x.trim() : "";
    if (!t) throw err(`Say ${what}.`);
    if (t.length > max) throw err(`That is ${t.length} characters; at most ${max.toLocaleString("en-US")} fit. Put long material in a file and name it.`);
    return t;
  }

  /** A command from the agent `caller`, which must be in a swarm. */
  async command(caller: string | undefined, p: Record<string, unknown>): Promise<unknown> {
    const at = this.of(caller);
    if (!at) throw err("You aren't in a swarm. Only the user starts one, by sending “/swarm <task>” in Shepherd.");
    const { swarm: sw, member: me } = at;
    const lead = me.name === COORDINATOR;
    const leads = (what: string) => {
      if (!lead) throw err(`Only @coordinator can ${what}. Ask it on the board.`);
    };
    switch (p.verb) {
      case "status":
        return this.status(sw, me);
      case "read":
        return this.read(sw, me, p.all === true);
      case "title": {
        leads("name the swarm");
        const title = oneLine(this.words(p.text, 200, "the title"), 60);
        const was = sw.title;
        sw.title = title;
        this.changed(sw);
        // A chat that began as this swarm takes its name; one the user named, or had before, keeps its own.
        const named = this.host.look(me.agent!)?.named;
        if (sw.ownsChat && (!named || named === was)) await this.host.rename(me.agent!, title).catch(() => {});
        return { title };
      }
      case "add":
        leads("add workers");
        return this.add(sw, p);
      case "remove": {
        leads("remove workers");
        const names = this.resolve(sw, String(p.name ?? "").replace(/^@/, "").toLowerCase()).filter((n) => n !== COORDINATOR && n !== "you");
        if (!names.length) throw err(`There is no worker “${p.name}”.`, "not_found");
        for (const n of names) await this.remove(sw, n);
        return { removed: names };
      }
      case "post": {
        const text = this.words(p.text, POST_MAX, "what to post");
        const task = lead && typeof p.task === "string" ? oneLine(p.task, 80) : "";
        const words = mentionsIn(text);
        const named = [...new Set(words.flatMap((w) => this.resolve(sw, w)))].filter((n) => n !== me.name);
        const unknown = words.filter((w) => !this.resolve(sw, w).length && w !== me.name);
        const owners = named.filter((n) => n !== "you" && n !== COORDINATOR);
        if (task && !owners.length) throw err("--task needs a worker to give it to: name one with @name.");
        if (lead && named.some((n) => n !== "you")) this.goOn(sw);
        const post = this.post(sw, me.name, text, { to: named });
        if (task) for (const o of owners) sw.tasks.push({ id: sw.tasks.length + 1, title: task, owner: o });
        return {
          seq: post.seq,
          to: post.to,
          ...(unknown.length ? { unknown: unknown.map((w) => `@${w}`), members: this.present(sw).map((m) => `@${m.name}`) } : {}),
          ...(post.to.length ? {} : { note: "It is on the board, but it names no one, so no one is woken." }),
          ...(sw.status === "done" ? { note: "The swarm is finished: this is on the board, but no one is woken." } : {}),
        };
      }
      case "done": {
        const text = this.words(p.text, POST_MAX, "what was done");
        if (lead) {
          // What the user wrote meanwhile is part of the task: never closed over unread.
          // Nor what a member wrote to it that it wasn't given.
          const mine = sw.posts.filter((p) => p.seq > me.heard && p.from !== "monitor" && p.to.includes(COORDINATOR));
          const late = this.undelivered(sw);
          if (late.length || mine.length) {
            if (mine.length) me.heard = Math.max(me.heard, mine.at(-1)!.seq);
            this.changed(sw);
            throw err(
              mine.length
                ? `Not finished yet: these came on the board and you hadn't been given them.\n\n${mine.map((p) => `#${p.seq} @${p.from}: ${snippet(p.text, 4000)}`).join("\n\n")}\n\nDeal with them, then run \`swarm done\` again.`
                : `Not finished yet: the user just wrote to ${[...new Set(late.flatMap((p) => p.to))].map((n) => `@${n}`).join(", ")} on the board: ${late.map((p) => `“${oneLine(p.text, 300)}”`).join(" ")} End your turn, and run \`swarm done\` when that is dealt with.`,
            );
          }
          const open = sw.tasks.filter((t) => !t.doneMs && this.workers(sw).some((m) => m.name === t.owner));
          this.post(sw, me.name, text, { kind: "done", to: [] });
          this.end(sw, text);
          return { finished: true, ...(open.length ? { stillOpen: open.map((t) => `${t.title} (@${t.owner})`) } : {}), next: "Tell the user the result in your reply." };
        }
        for (const t of sw.tasks) if (t.owner === me.name) t.doneMs ??= Date.now();
        // (A report asks the user nothing: the coordinator tells them the result.)
        const post = this.post(sw, me.name, text, { kind: "done", to: [COORDINATOR, ...mentionsIn(text).flatMap((w) => this.resolve(sw, w)).filter((n) => n !== "you")] });
        return { seq: post.seq, to: post.to, next: "End your turn; a post that names you brings you back." };
      }
      default:
        throw err("Unknown swarm command. Run `ade swarm status`, `read`, `post` or `done`.");
    }
  }

  private status(sw: Swarm, me: SwarmMember) {
    return {
      you: `@${me.name}`,
      title: sw.title,
      goal: sw.goal,
      state: sw.status,
      members: this.present(sw).map((m) => {
        const v = m.agent ? this.host.look(m.agent) : undefined;
        const last = sw.posts.findLast((p) => p.from === m.name);
        return {
          name: `@${m.name}`,
          state: this.stateOf(m, v),
          task: sw.tasks.findLast((t) => t.owner === m.name && !t.doneMs)?.title,
          ...(v?.branch ? { branch: v.branch } : {}),
          lastPost: last ? `#${last.seq} ${oneLine(last.text, 120)}` : undefined,
        };
      }),
      tasks: sw.tasks.map((t) => ({ task: t.title, owner: `@${t.owner}`, done: !!t.doneMs })),
      unread: sw.posts.filter((p) => p.seq > me.heard && p.from !== me.name).length,
    };
  }
  private stateOf(m: SwarmMember, v: Look | undefined): string {
    if (!m.agent) return "not started";
    if (!v) return "archived";
    if (v.state === "blocked") return "waiting for the user's answer";
    if (v.state === "error") return "stopped with an error";
    if (v.state === "ended" && !v.asleep) return "stopped";
    return v.state === "working" || v.state === "starting" ? v.state : "waiting";
  }

  private read(sw: Swarm, me: SwarmMember, all: boolean) {
    const from = sw.posts.filter((p) => all || (p.seq > me.heard && p.from !== me.name));
    // The oldest first, so none is passed over; the whole board shows its latest.
    const page = all ? from.slice(-60) : from.slice(0, 40);
    const last = page.at(-1)?.seq;
    // The whole board's latest page leaves older unread ones to be given to it.
    if (last && last > me.heard && !(all && sw.posts.some((p) => p.seq > me.heard && p.seq < page[0]!.seq && p.to.includes(me.name)))) {
      me.heard = last;
      this.changed(undefined, "later");
    }
    return {
      posts: page.map((p) => ({ seq: p.seq, from: `@${p.from}`, to: p.to.map((n) => `@${n}`), text: p.text })),
      ...(from.length > page.length ? { more: from.length - page.length } : {}),
    };
  }

  private async add(sw: Swarm, p: Record<string, unknown>) {
    const base = String(p.name ?? "").trim().replace(/^@/, "").toLowerCase();
    if (!NAME.test(base) || RESERVED.has(base)) throw err(`“${p.name ?? ""}” can't be a worker's name: use a short lowercase word like pricing or api-tests.`);
    const brief = this.words(p.text, BRIEF_MAX, "the brief: what it owns, what it must not touch, what done looks like");
    const n = p.n == null ? 1 : Math.floor(Number(p.n));
    const most = this.host.maxWorkers?.() ?? MAX_WORKERS;
    if (!(n >= 1 && n <= most)) throw err(`--n takes 1 to ${most}.`);
    const names = p.n == null ? [base] : Array.from({ length: n }, (_, i) => `${base}-${i + 1}`);
    // Never a name used before: the board's old posts would read as the new one's.
    const used = names.filter((x) => sw.members.some((m) => m.name === x));
    if (used.length) throw err(`${used.map((x) => `@${x}`).join(", ")} already ${used.length === 1 ? "is or was a member" : "are or were members"}. To give it more work, post to it; for a new worker, take a new name.`);
    const back = this.returning.get(sw.id);
    const now = this.present(sw).length - 1 + (back && Date.now() < back.until ? back.ids.filter((id) => !this.host.look(id)).length : 0);
    if (now + n > most) throw err(`A swarm here has at most ${most} workers at a time (${now} now). Remove one that is finished, or give its next task to one of them. Only the user changes that number (Settings ▸ Swarms).`);
    const model = p.model == null ? undefined : String(p.model).trim();
    const lead = this.host.look(sw.members[0]!.agent!);
    // A model the user allows says its CLI by itself.
    const allowed = model ? sw.models?.filter((x) => x.model === model && (p.provider == null || x.provider === p.provider)) ?? [] : [];
    const provider = p.provider != null ? String(p.provider) : (allowed.find((x) => x.provider === lead?.provider) ?? allowed[0])?.provider;
    if (provider && !isHarness(provider)) throw err(`A worker can be claude, codex, pi or agy, not “${provider}”.`);
    const effort = p.effort == null ? undefined : String(p.effort).trim().toLowerCase();
    if (effort !== undefined) {
      const cli = provider ?? lead?.provider ?? "claude";
      const levels = this.host.efforts(cli, model ?? (cli === lead?.provider ? lead?.model : undefined));
      if (!/^[a-z]{1,16}$/.test(effort) || (levels.length && !levels.includes(effort))) throw err(`“${p.effort}” isn't an effort it takes${levels.length ? `: ${levels.join(", ")}` : ""}.`);
    }
    this.goOn(sw);
    const title = oneLine(typeof p.task === "string" && p.task.trim() ? p.task : brief.split("\n")[0]!, 80);
    const post = this.post(sw, COORDINATOR, brief, { kind: "brief", to: names });
    const added = names.map((name): SwarmMember => ({
      name,
      brief,
      start: { ...(provider ? { provider } : {}), ...(model ? { model } : {}), ...(effort ? { effort } : {}), ...(p.worktree === true ? { worktree: true } : {}) },
      addedMs: Date.now(),
      heard: post.seq,
      ...(p.later === true ? {} : { due: true }),
    }));
    sw.members.push(...added);
    for (const name of names) sw.tasks.push({ id: sw.tasks.length + 1, title, owner: name });
    this.changed(sw);
    const note = p.type ? { note: "--type is no more: it runs as you do unless --effort or --model says otherwise." } : {};
    if (p.later === true) return { added: names.map((x) => `@${x}`), starts: "when a post first names it", ...note };
    const failed: string[] = [];
    this.adding.add(sw.id);
    let late = false;
    // Those the answer already named.
    let told = 0;
    const startAll = async () => {
      for (const m of added) {
        // Paused or ended meanwhile: those not started yet wait until it goes on.
        if (sw.status !== "active") break;
        if (m.agent || m.removedMs || this.sending.has(`${sw.id}/${m.name}`)) continue;
        try {
          await this.start(sw, m, []);
        } catch (e) {
          // Never there: its name is free again.
          failed.push(`@${m.name}: ${(e as Error).message}`);
          sw.members = sw.members.filter((x) => x !== m);
          sw.tasks = sw.tasks.filter((t) => t.owner !== m.name);
          this.changed(sw);
        }
      }
      this.adding.delete(sw.id);
      const after = failed.slice(told);
      if (late && after.length) this.post(sw, "monitor", `@coordinator Couldn't start ${after.join("; ")}. ${after.length === 1 ? "Its name is" : "Their names are"} free again.`, { kind: "monitor", to: [COORDINATOR] });
    };
    // Many, or each with a checkout of its own, take longer than the command waits: the rest start
    // after it has answered.
    const all = startAll();
    let timer: ReturnType<typeof setTimeout> | undefined;
    late = await Promise.race([all.then(() => false), new Promise<boolean>((r) => (timer = setTimeout(() => r(true), this.host.answerMs ?? ADD_ANSWER_MS)))]);
    clearTimeout(timer);
    if (late) {
      told = failed.length;
      all.catch((e) => this.host.log(`swarm ${sw.id} add: ${e.message}`));
      return { added: added.filter((m) => m.agent).map((m) => `@${m.name}`), starting: added.filter((m) => !m.agent && sw.members.includes(m)).map((m) => `@${m.name}`), ...(failed.length ? { failed } : {}), ...note, next: "The rest start by themselves; don't add them again. When you've added everyone, tell the user who does what and end your turn." };
    }
    if (failed.length === added.length) throw err(`Couldn't start ${failed.join("; ")}`, "error");
    if (sw.status !== "active") return { added: added.filter((m) => m.agent).map((m) => `@${m.name}`), next: `The user ${sw.status === "paused" ? "paused" : "ended"} the swarm. End your turn.` };
    return { added: added.filter((m) => sw.members.includes(m)).map((m) => `@${m.name}`), ...(failed.length ? { failed } : {}), ...note, next: "They work now. When you've added everyone, tell the user who does what and end your turn." };
  }

  /** The post that is a worker's brief. */
  private briefOf = (sw: Swarm, m: SwarmMember) => sw.posts.find((p) => p.kind === "brief" && p.to.includes(m.name))?.seq ?? m.heard + 1;
  /** A worker's first message: the guide, the posts that woke it, its brief. */
  private opening(sw: Swarm, m: SwarmMember, posts: SwarmPost[]): string {
    const others = this.present(sw).map((x) => x.name).filter((x) => x !== COORDINATOR && x !== m.name);
    const guide = workerGuide(this.host.bin, { name: m.name, title: sw.title, others, branch: m.start?.worktree ? "made for you" : undefined });
    return `${guide}\n\n${posts.length ? `${postsBlock(posts)}\n\n` : ""}${m.brief ?? ""}`;
  }
  /** Starts a worker's agent on its brief, with the posts that woke it (one added with --later). It
   * runs as the coordinator does: its folder, CLI, model, effort and permissions, unless it was given
   * another CLI or model, which then starts with its own defaults for what wasn't said. */
  private async start(sw: Swarm, m: SwarmMember, posts: SwarmPost[]) {
    const lead = this.host.look(sw.members[0]!.agent!);
    if (!lead) throw err("The coordinator's agent is gone.", "not_found");
    const provider = m.start?.provider ?? lead.provider;
    const same = provider === lead.provider;
    const key = `${sw.id}/${m.name}`;
    // Made just before the core went down: that one is it.
    const made = m.starting ? this.host.find(key) : undefined;
    if (made) {
      Object.assign(m, { agent: made, woken: true, spoke: false, busy: true, starting: undefined, due: undefined });
      m.unsure = true;
      m.heard = Math.min(m.heard, this.briefOf(sw, m) - 1);
      return this.changed(sw);
    }
    this.sending.add(key);
    m.starting = true;
    try {
      // On disk before there is an agent.
      this.flush();
      const a = await this.host.create({
        swarm: key,
        provider,
        cwd: lead.cwd,
        prompt: this.opening(sw, m, posts),
        title: m.name,
        model: m.start?.model ?? (same ? lead.model : undefined),
        // (Pi's level is its mode.)
        mode: (provider === "pi" && m.start?.effort) || (same ? lead.mode : undefined),
        effort: provider === "pi" ? undefined : m.start?.effort ?? (same && !m.start?.model ? lead.effort : undefined),
        // From the coordinator's branch when it has a checkout of its own, not from the main one's.
        worktree: m.start?.worktree ? { name: `${m.name} ${sw.title}`, base: lead.branch } : undefined,
      });
      // Removed while it started.
      if (m.removedMs) return void (await this.host.archive(a.id));
      m.agent = a.id;
      m.due = undefined;
      m.woken = true;
      m.spoke = false;
      m.busy = true;
      if (posts.length) m.heard = Math.max(m.heard, posts.at(-1)!.seq);
      // Ended or paused while it was made: its brief isn't typed.
      if (sw.status !== "active" && !sw.halting?.includes(m.name)) sw.halting = [...(sw.halting ?? []), m.name];
      if (sw.status !== "active") sw.haltUntil = Date.now() + 90_000;
      this.changed(sw);
      this.halt(sw, Date.now());
    } finally {
      m.starting = undefined;
      this.sending.delete(key);
    }
  }

  /** The user's (or the coordinator's): a worker leaves; its agent goes to the archive. */
  async remove(sw: Swarm, name: string) {
    const m = sw.members.find((x) => x.name === name && !x.removedMs);
    if (!m || m === sw.members[0]) throw err(`There is no worker “${name}”.`, "not_found");
    if (m.agent && this.host.look(m.agent)) await this.host.archive(m.agent);
    m.removedMs = Date.now();
    this.changed(sw);
  }

  // ---- following the members ----

  /** Every 1.5 s, while herdr-core is connected: who finished a turn, whom to wake, who is stuck. */
  tick(now = Date.now()) {
    if (this.given()) return;
    for (const sw of this.list) {
      try {
        this.step(sw, now);
      } catch (e) {
        this.host.log(`swarm ${sw.id}: ${(e as Error).message}`);
      }
    }
  }
  private step(sw: Swarm, now: number) {
    if (sw.status !== "active") this.halt(sw, now);
    if (sw.status === "done") return;
    const lead = sw.members[0]!;
    const at = this.host.look(lead.agent!);
    // Archived: the swarm stays as it is, for when it comes back.
    if (!at) return;
    for (const m of sw.members) this.follow(sw, m, now);
    if (sw.status !== "active") return;
    for (const m of sw.members) this.deliver(sw, m, now);
    this.watch(sw, now);
  }

  /** One that was starting as the swarm was paused or ended works now: it is stopped too. */
  private halt(sw: Swarm, now: number) {
    if (!sw.halting?.length || sw.status === "active") return;
    // Ended: a message still waiting for a CLI is taken back. (Paused, it waits: see `holds`.)
    if (sw.status === "done")
      for (const m of sw.members) {
        if (!m.agent || !sw.halting.includes(m.name) || !this.host.look(m.agent)?.pending) continue;
        this.host.dropPending(m.agent);
        if (m.name !== COORDINATOR && !sw.posts.some((p) => p.from === m.name)) m.unbriefed = true;
        m.busy = m.woken = false;
        sw.halting = sw.halting.filter((n) => n !== m.name);
        this.changed(sw);
      }
    if (now > (sw.haltUntil ?? 0)) return void (sw.halting = undefined);
    for (const m of sw.members) {
      if (!sw.halting?.includes(m.name) || !m.agent || this.host.look(m.agent)?.state !== "working") continue;
      sw.halting = sw.halting.filter((n) => n !== m.name);
      sw.held = [...(sw.held ?? []), m.name];
      void this.host.interrupt(m.agent).catch((e) => this.host.log(`swarm pause: ${e.message}`));
      this.changed(sw);
    }
  }

  /** One member's turn ends or its CLI fails: what the board should say of it. */
  private follow(sw: Swarm, m: SwarmMember, now: number) {
    if (m.removedMs || !m.agent) return;
    const key = `${sw.id}/${m.name}`;
    const v = this.host.look(m.agent);
    if (!v) return;
    const lead = m === sw.members[0];
    const failed = v.state === "error" || (v.state === "ended" && !v.asleep);
    if (failed !== !!m.down) {
      m.down = failed || undefined;
      m.busy = false;
      if (failed && !lead && sw.status === "active")
        this.post(sw, "monitor", `@coordinator @${m.name} ${v.state === "error" ? "stopped with an error" : "stopped: its CLI ended"}${v.why ? ` (${oneLine(v.why, 300)})` : ""}. A post that names it starts it again.`, { kind: "monitor", to: [COORDINATOR] });
      this.changed(sw);
      return;
    }
    if (!v.resting) {
      this.restSince.delete(key);
      if (!m.busy && v.state === "working") m.busy = true;
      return;
    }
    const since = this.restSince.get(key) ?? now;
    this.restSince.set(key, since);
    // (One waiting on a build it runs in the background goes on when that ends; a server never does.)
    if (!m.busy || now - since < (v.background ? QUIET_MS : REST_MS) || this.sending.has(key)) return;
    m.busy = false;
    if (m.woken) {
      m.quietTurn = v.turn;
      // A worker's turns stay the board's until the user writes to it; the coordinator's next may be the user's.
      if (lead) m.woken = false;
      // It ended its turn without a word on the board: its reply is what it has to say.
      // (A bare OK is its way to say there was nothing to do.) One that speaks to the user is a
      // question to them, as on the board; of the coordinator's, only that is news to anyone.
      const said = !m.spoke && sw.status === "active" ? lastWords(v) : undefined;
      const toUser = /^[\s>*_]*@(?:you|user)(?![A-Za-z0-9-]|\.[A-Za-z]|['’][A-Za-z]|\/(?!@))/i.test(said ?? "");
      const reply = lead && !toUser ? undefined : said;
      const was = this.before.get(key);
      if (reply && !(was && was.turn === v.turn && was.reply === reply)) {
        this.post(sw, m.name, snippet(reply, 6000), { kind: "reply", to: [...(lead ? [] : [COORDINATOR]), ...(toUser ? ["you"] : [])] });
        return;
      }
    }
    this.changed(sw);
  }

  /** The posts that name it, once it rests (or starts it, for one that waited to be needed). */
  private deliver(sw: Swarm, m: SwarmMember, now: number) {
    if (m.removedMs) return;
    const key = `${sw.id}/${m.name}`;
    if (this.sending.has(key) || (this.retry.get(key)?.at ?? 0) > now) return;
    let posts = sw.posts.filter((p) => p.seq > m.heard && p.to.includes(m.name));
    if (!posts.length && !(m.due && !m.agent && !this.adding.has(sw.id))) return;
    const last = posts.at(-1)!;
    let go: Promise<unknown>;
    if (!m.agent) go = this.start(sw, m, posts);
    else {
      const v = this.host.look(m.agent);
      if (!v) return;
      const stopped = v.state === "ended" && !v.asleep;
      // One the user stopped stays stopped: a worker until a later post names it, the coordinator
      // until the user writes to it.
      if (stopped ? (m === sw.members[0] ? !posts.some((p) => p.from === "you" && p.ms > (v.endedMs ?? now)) : last.ms <= (v.endedMs ?? now)) : v.state === "error" ? false : !v.asleep && (!v.resting || now - (this.restSince.get(key) ?? now) < REST_MS)) return;
      if (m.unsure) {
        m.unsure = undefined;
        if (v.fresh?.()) m.unbriefed = true;
        else {
          m.heard = Math.max(m.heard, this.briefOf(sw, m));
          posts = posts.filter((p) => p.kind !== "brief");
          this.changed(sw);
          if (!posts.length) return;
        }
      }
      this.before.set(key, { turn: v.turn, reply: lastWords(v) });
      const was = { woken: m.woken, spoke: m.spoke };
      this.sending.add(key);
      m.woken = true;
      m.spoke = false;
      go = this.host
        .send(m.agent, m.unbriefed ? this.opening(sw, m, posts.filter((p) => p.kind !== "brief")) : postsBlock(posts))
        .then(() => {
          m.unbriefed = undefined;
          m.heard = Math.max(m.heard, last.seq);
          m.busy = true;
          this.restSince.delete(key);
          this.changed(sw);
        })
        .catch((e) => {
          Object.assign(m, was);
          throw e;
        })
        .finally(() => this.sending.delete(key));
    }
    go.then(
      () => this.retry.delete(key),
      (e) => {
        const wait = Math.min(60_000, (this.retry.get(key)?.wait ?? 2_500) * 2);
        this.retry.set(key, { at: Date.now() + wait, wait });
        this.host.log(`swarm ${sw.id} → @${m.name}: ${e.message} (again in ${wait / 1000}s)`);
      },
    );
  }

  /** Everyone quiet with the work not finished: the coordinator is called on, at most
   * MAX_NUDGES times in a row; after that it is the user's to look at (`stalled`). A member whose
   * turn is over but whose command runs on isn't stopped: the user hears of that only after hours. */
  private watch(sw: Swarm, now: number) {
    this.at = now;
    this.lookQuiet(sw, now);
    const stalled = this.stalled(sw);
    if (stalled === this.stalledNow.has(sw.id)) return;
    if (stalled) this.stalledNow.add(sw.id);
    else this.stalledNow.delete(sw.id);
    this.changed(sw);
  }
  private stalled = (sw: Swarm) => sw.status === "active" && !sw.hushed && (!!this.longBehind(sw) || (sw.nudges >= MAX_NUDGES && (this.quietSince.get(sw.id) ?? Infinity) <= this.at));
  /** What has run in the background for hours while nothing else happened. */
  private longBehind(sw: Swarm): string | undefined {
    const b = this.behindOf.get(sw.id);
    return b && b.told >= BEHIND_TELLS ? b.what : undefined;
  }
  private lookQuiet(sw: Swarm, now: number) {
    const quiet =
      this.workers(sw).some((m) => m.agent) &&
      !this.asks(sw).length &&
      this.present(sw).every((m) => {
        if (this.sending.has(`${sw.id}/${m.name}`) || m.busy) return false;
        if (!m.agent) return true;
        const v = this.host.look(m.agent)!;
        // (One stopped or failed is no one's to wait for; one with a question waits for the user.)
        return v.resting || v.asleep || (m !== sw.members[0] && (v.state === "ended" || v.state === "error"));
      });
    const since = this.quietSince.get(sw.id);
    if (!quiet) {
      // (The coordinator's own turn, begun by being told, changes nothing. A worker's puts the next note
      // off; asked "does it hang?" each time, it doesn't start the count again.)
      if (this.workers(sw).some((m) => m.agent && (m.busy || !this.host.look(m.agent)?.resting) && this.host.look(m.agent)?.state === "working")) {
        const b = this.behindOf.get(sw.id);
        if (b) b.touched = true;
      }
      return void this.quietSince.delete(sw.id);
    }
    const behind = this.present(sw).flatMap((m) => {
      const v = m.agent ? this.host.look(m.agent) : undefined;
      return v?.behind ? [{ name: m.name, id: `${m.name}:${v.behindId ?? v.behind}`, what: oneLine(v.behind, 120), alone: v.provider === "codex" }] : [];
    });
    const was = this.behindOf.get(sw.id);
    if (behind.length) {
      this.quietSince.delete(sw.id);
      const what = behind.map((b) => `${b.name}: ${b.what}`).join("; ");
      const id = behind.map((b) => b.id).join(" ");
      if (was?.id !== id) {
        if (was) sw.hushed = undefined;
        return void this.behindOf.set(sw.id, { id, what, told: 0, next: now + BEHIND_FIRST_MS });
      }
      if (was.touched) return void this.behindOf.set(sw.id, { id, what, told: was.told, next: now + (was.told ? BEHIND_AGAIN_MS : BEHIND_FIRST_MS) });
      if (now < was.next || was.told >= BEHIND_TELLS) return;
      this.behindOf.set(sw.id, { id, what, told: was.told + 1, next: now + BEHIND_AGAIN_MS });
      const alone = behind.filter((b) => b.alone).map((b) => b.name);
      this.post(
        sw,
        "monitor",
        `@coordinator Everyone rests, but ${behind.map((b) => `${b.name}'s background command still runs (${b.what})`).join("; ")}. If the swarm waits for it, end your turn${alone.length === behind.length ? "" : ": whoever runs it goes on when it ends"}. ${alone.length ? `${alone.join(" and ")} isn't told when it ends: ask for its result later. ` : ""}If it hangs, or nothing depends on it, give the next step.`,
        { kind: "monitor", to: [COORDINATOR] },
      );
      return;
    }
    if (was) {
      this.behindOf.delete(sw.id);
      // What the user dismissed was about that command: a stop after it is another thing.
      sw.hushed = undefined;
      return void this.quietSince.set(sw.id, now + BEHIND_GRACE_MS);
    }
    if (since === undefined) return void this.quietSince.set(sw.id, now);
    if (sw.nudges >= MAX_NUDGES || now - since < QUIET_MS) return;
    this.quietSince.delete(sw.id);
    sw.nudges++;
    const open = sw.tasks.filter((t) => !t.doneMs && this.workers(sw).some((m) => m.name === t.owner));
    this.post(
      sw,
      "monitor",
      `@coordinator Everyone has been quiet for a while and the swarm isn't finished. ${open.length ? `Open: ${open.map((t) => `${t.title} (@${t.owner})`).join("; ")}.` : "Every task is done."} Give the next step to whoever has it, ask @you if the user must decide, or run \`swarm done\`.`,
      { kind: "monitor", to: [COORDINATOR] },
    );
  }

  // ---- archiving ----

  /** The workers to archive with their coordinator (told apart so they come back with it). */
  archiving(agent: string): string[] {
    const at = this.of(agent);
    if (!at || at.member.name !== COORDINATOR) return [];
    const ids = this.workers(at.swarm).flatMap((m) => (m.agent && this.host.look(m.agent) ? [m.agent] : []));
    at.swarm.archivedWith = ids.length ? ids : undefined;
    this.changed(at.swarm);
    return ids;
  }
  restoring(agent: string): string[] {
    const at = this.of(agent);
    if (!at || at.member.name !== COORDINATOR || !at.swarm.archivedWith) return [];
    const ids = at.swarm.archivedWith;
    at.swarm.archivedWith = undefined;
    this.returning.set(at.swarm.id, { ids, until: Date.now() + 60_000 });
    this.changed(at.swarm);
    return ids;
  }

  // ---- for the app ----

  /** Every swarm whose coordinator is here, without its posts (`board` gives those). */
  views() {
    return this.list.filter((sw) => this.host.look(sw.members[0]!.agent!)).map((sw) => this.view(sw));
  }
  view(sw: Swarm) {
    const links = new Map<string, number>();
    const last = new Map<string, SwarmPost>();
    for (const p of sw.posts) {
      last.set(p.from, p);
      for (const t of p.to) links.set(`${p.from} ${t}`, (links.get(`${p.from} ${t}`) ?? 0) + 1);
    }
    // The first asked first; answered, the next one shows.
    const asks = this.asks(sw);
    const ask = asks[0];
    const lead = this.host.look(sw.members[0]!.agent!);
    return {
      id: sw.id,
      title: sw.title,
      goal: sw.goal,
      status: sw.status,
      createdMs: sw.createdMs,
      updatedMs: sw.updatedMs,
      endedMs: sw.endedMs,
      summary: sw.summary,
      coordinator: sw.members[0]!.agent!,
      seq: sw.seq,
      members: sw.members.map((m) => {
        const p = last.get(m.name);
        return {
          name: m.name,
          agent: m.agent,
          removed: !!m.removedMs || (!!m.agent && !this.host.look(m.agent)) || undefined,
          // The last post it was given: a later one waits for its turn to end.
          heard: m.heard,
          last: p ? { seq: p.seq, ms: p.ms, text: oneLine(p.text, 160) } : undefined,
        };
      }),
      tasks: sw.tasks.map((t) => ({ ...t, ...(sw.members.find((m) => m.name === t.owner)?.removedMs && !t.doneMs ? { dropped: true } : {}) })),
      links: [...links].map(([k, n]) => ({ from: k.split(" ")[0]!, to: k.split(" ")[1]!, n })),
      ask: ask ? { seq: ask.seq, from: ask.from, text: oneLine(ask.text, 600), ...(asks.length > 1 ? { of: asks.length } : {}) } : undefined,
      // Its coordinator's CLI ended: nothing more happens until it runs again.
      stopped: (sw.status === "active" && lead?.state === "ended" && !lead.asleep) || undefined,
      stalled: this.stalled(sw) || undefined,
      behind: this.stalled(sw) ? this.longBehind(sw) : undefined,
    };
  }
  /** Its posts after `since`. */
  board(id: string, since = 0) {
    const sw = this.need(id);
    return { id, seq: sw.seq, posts: sw.posts.filter((p) => p.seq > since) };
  }
}

// ---- a way in for a sandboxed Codex -------------------------------------------------------------
// Codex's sandbox keeps its commands off the core's socket, as off the network, but lets them write
// to /tmp. So `ade swarm …` (and nothing else) may leave its request there as a file. It is open
// only while such a Codex is in a swarm, and serves only those agents: one with full access has the
// socket, and any other agent named in a request is refused.

export const mailDir = (home = adeHome()) => `/tmp/ade-swarm-${process.getuid?.() ?? 0}-${createHash("sha256").update(home).digest("hex").slice(0, 10)}`;
const REQ = /^([0-9a-f-]{36})\.req$/;

/** Its folder is this user's own, a real one, that no one else can open. */
export function mailReady(dir: string, make = false): boolean {
  try {
    if (make) mkdirSync(dir, { mode: 0o700 });
  } catch {}
  try {
    const st = lstatSync(dir);
    if (!st.isDirectory() || st.uid !== (process.getuid?.() ?? st.uid)) return false;
    if (st.mode & 0o077) {
      if (!make) return false;
      chmodSync(dir, 0o700);
    }
    return true;
  } catch {
    return false;
  }
}

export class SwarmMail {
  private timer?: ReturnType<typeof setInterval>;
  private o: { dir: string; open: () => boolean; answer: (p: Record<string, unknown>) => Promise<unknown>; log: (s: string) => void };
  constructor(o: SwarmMail["o"]) {
    this.o = o;
  }
  start(ms = 400) {
    this.timer ??= setInterval(() => void this.look(), ms);
    this.timer.unref?.();
  }
  /** `mine`: its folder goes too (another core may have it by now). */
  stop(mine = true) {
    clearInterval(this.timer);
    this.timer = undefined;
    if (mine) rmSync(this.o.dir, { recursive: true, force: true });
  }
  /** The requests waiting, each answered in a file beside it. */
  async look() {
    if (!this.o.open()) return;
    const { dir } = this.o;
    if (!mailReady(dir, true)) return;
    for (const f of readdirSync(dir).slice(0, 50)) {
      const path = join(dir, f);
      try {
        const st = lstatSync(path);
        const id = REQ.exec(f)?.[1];
        // Answers no one took, and anything else left here.
        if (!id) {
          if (Date.now() - st.mtimeMs > 120_000) rmSync(path, { recursive: true, force: true });
          continue;
        }
        const text = st.isFile() && st.size <= 200_000 ? readFileSync(path, "utf8") : "";
        rmSync(path, { recursive: true, force: true });
        let out: unknown;
        try {
          out = { r: (await this.o.answer(JSON.parse(text))) ?? null };
        } catch (e) {
          out = { e: { message: String((e as Error).message) } };
        }
        writeFileSync(join(dir, `${id}.tmp`), JSON.stringify(out), { mode: 0o600, flag: "wx" });
        renameSync(join(dir, `${id}.tmp`), join(dir, `${id}.res`));
      } catch (e) {
        this.o.log(`swarm mail: ${(e as Error).message}`);
      }
    }
  }
}

/** `ade`'s side: leaves a request and waits for its answer. */
export async function mailCall(p: Record<string, unknown>, dir = mailDir(), timeout = 90_000, restart = 20_000): Promise<unknown> {
  // (Gone for a moment while the core starts again.)
  for (const until = Date.now() + restart; !mailReady(dir) && Date.now() < until; ) await new Promise((r) => setTimeout(r, 300));
  if (!mailReady(dir)) throw new Error("Shepherd can't be reached from this sandbox. End your turn with what you have to say: your reply is posted to the board for you.");
  const id = randomUUID();
  try {
    writeFileSync(join(dir, `${id}.tmp`), JSON.stringify(p), { mode: 0o600, flag: "wx" });
    renameSync(join(dir, `${id}.tmp`), join(dir, `${id}.req`));
  } catch {
    throw new Error("This sandbox is read-only, so nothing can be posted from it. End your turn with what you have to say: your reply is posted to the board for you.");
  }
  const res = join(dir, `${id}.res`);
  for (const until = Date.now() + timeout; Date.now() < until; await new Promise((r) => setTimeout(r, 100))) {
    if (!existsSync(res)) continue;
    const msg = JSON.parse(readFileSync(res, "utf8"));
    rmSync(res, { force: true });
    if (msg.e) throw new Error(msg.e.message);
    return msg.r;
  }
  rmSync(join(dir, `${id}.req`), { force: true });
  throw new Error("Shepherd didn't answer in time.");
}
