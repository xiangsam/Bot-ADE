// A project's thread goes to live on the machine its project is on, by itself (AgentManager.tickMoves on the Mac,
// adoptLeader on the machine): its notes and instructions are put together with what is there, never over it.
import { execFile } from "node:child_process";
import { FEED_END, FEED_START } from "./bot.ts";
import { defaultShell } from "./remote/platform.ts";

/** Nothing was said in it for this long: a move never comes between two messages. */
export const MOVE_REST_MS = 10 * 60_000;
/** A machine that can't have it yet is asked again after this long. */
export const MOVE_AGAIN_MS = 10 * 60_000;

/** What a leader takes with it. */
export interface Luggage {
  project: string;
  title: string;
  /** Where its code is, on that machine. */
  repo: string;
  notes: string;
  rules: { text: string; suggested?: { id: string; text: string; ms: number }[] };
  /** It got to know its project already. */
  surveyed?: number;
  /** What was said last in it. */
  past?: string;
  /** Its workers there. */
  workers: string[];
}

/** A text in pieces that stay whole: a line at the margin with what is indented under it, or a code block. */
function pieces(text: string): string[] {
  const out: string[] = [];
  let fence = "";
  for (const l of text.split(/\r?\n/)) {
    const f = /^\s*(`{3,}|~{3,})/.exec(l)?.[1];
    if (fence || !l.trim() || /^\s/.test(l)) out.length ? (out[out.length - 1] += `\n${l}`) : out.push(l);
    else out.push(l);
    if (f) fence = fence ? (f[0] === fence[0] && f.length >= fence.length ? "" : fence) : f;
  }
  return out;
}
/** The text by its headings, of any level; `path`: those it is under, and itself. */
interface Part { head: string; path: string[]; body: string[] }
const parts = (text: string) => {
  const out: Part[] = [{ head: "", path: [], body: [] }];
  const over: { level: number; name: string }[] = [];
  for (const p of pieces(text)) {
    const h = /^(#{1,6})\s+(.*)/.exec(p);
    if (!h) {
      out.at(-1)!.body.push(p);
      continue;
    }
    while (over.length && over.at(-1)!.level >= h[1]!.length) over.pop();
    over.push({ level: h[1]!.length, name: h[2]!.trim().toLowerCase() });
    out.push({ head: p.split("\n")[0]!.trim(), path: over.map((x) => x.name), body: p.includes("\n") ? [p.slice(p.indexOf("\n") + 1)] : [] });
  }
  return out;
};
const under = (path: string[], top: string[]) => top.every((x, i) => path[i] === x);
/** `there` with what only `here` says, under the same headings each: nothing of either is lost, nothing is there twice. */
export function mergeNotes(there: string, here: string): string {
  if (!there.trim()) return here.trim();
  const all = parts(there);
  for (const p of parts(here)) {
    let at = all.find((x) => x.path.length === p.path.length && under(x.path, p.path));
    if (!at) {
      // A heading it hasn't: at the end of what is under the one above it.
      at = { ...p, body: [] };
      const top = p.path.slice(0, -1);
      all.splice(top.length ? all.findLastIndex((x) => under(x.path, top)) + 1 : all.length, 0, at);
    }
    const known = new Set(at.body.map((x) => x.trim()));
    const add = p.body.filter((x) => x.trim() && !known.has(x.trim()));
    if (add.length) at.body = [...(at.body.length ? [at.body.join("\n").trimEnd()] : []), ...add];
  }
  return all
    .map((p) => [p.head, p.body.join("\n").trim()].filter(Boolean).join("\n\n"))
    .filter(Boolean)
    .join("\n\n");
}

/** What was said last, put before the first message the user writes to it there: context, which its chat leaves out. */
export function pastBlock(text: string): string {
  const safe = text.replace(/<\/?shepherd-feed>/g, "");
  return `${FEED_START}\nYou lead this project since before you came to this machine. What was said last in your conversation on the user's Mac, oldest first (the user didn't write this block; don't quote it back):\n${safe}\n${FEED_END}`;
}

/** Why Claude Code can't lead a project here; undefined when it can. */
export function readyFrom(out: string): string | undefined {
  if (/^ADE-NONE$/m.test(out)) return "Claude Code isn't installed";
  try {
    const j = JSON.parse(out.slice(out.indexOf("{"), out.lastIndexOf("}") + 1));
    if (typeof j.loggedIn === "boolean") return j.loggedIn ? undefined : "Claude Code isn't logged in";
  } catch {}
  return "Claude Code there doesn't say whether it is logged in (update it)";
}
let asked: { at: number; why: Promise<string | undefined> } | undefined;
export function claudeReady(now = Date.now()): Promise<string | undefined> {
  if (asked && now - asked.at < 60_000) return asked.why;
  // (As the user's own shell has it: that is where its settings may be.)
  const why = new Promise<string | undefined>((done) =>
    execFile(defaultShell(), ["-ilc", "command -v claude >/dev/null 2>&1 && claude auth status </dev/null 2>/dev/null || { command -v claude >/dev/null 2>&1 || echo ADE-NONE; }"], { timeout: 40_000, env: { ...process.env, DISABLE_AUTOUPDATER: "1" } }, (_e, out) => done(readyFrom(String(out ?? "")))),
  );
  asked = { at: now, why };
  return why;
}
