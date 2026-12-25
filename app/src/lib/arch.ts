// The architecture page's data: a workspace's map as the core reads and checks it (core/src/arch.ts),
// with what some work touched. Nothing here is the agent's word: the core works it out.
import { signal, untracked } from "nsh";
import { agentById, agents, errorText, machineName, placeOf, repoKey, sendMessage, toast } from "../store";
import { core, type Agent } from "./core";
import { tr } from "./i18n";

export type ArchScope = "turn" | "uncommitted" | "branch";
export interface ArchFile { path: string; add: number; del: number; state: "added" | "deleted" | "changed" }
export interface ArchBlock {
  id: string;
  name: string;
  area: string;
  purpose: string;
  paths: string[];
  /** The blocks its code imports, each with a file that does. Read from the code. */
  links: { id: string; file: string }[];
  /** Ties the map tells of and no import shows (a process, a protocol). */
  uses: { name: string; why?: string; id: string }[];
  decisions: string[];
  planned?: true;
  files: number;
  /** What its ties leave out: imports that couldn't be followed, kinds of file whose imports aren't read. */
  blind?: { imports: number; kinds: string[] };
}
/** A sentence as its wording and values, for tr(). */
export interface ArchSay { key: string; vars?: Record<string, string | number | ArchSay> }
export interface ArchProblem { kind: string; fix: boolean; text: string; say?: ArchSay; block?: string; to?: string; files?: string[] }
export interface ArchTouched { id: string; files: ArchFile[]; add: number; del: number; map?: "new" | "edited" }
export interface ArchView {
  state: "none" | "foreign" | "map";
  git: boolean;
  file?: string;
  inside?: string;
  title?: string;
  intro?: string;
  areas?: { name: string; text: string }[];
  blocks?: ArchBlock[];
  problems?: ArchProblem[];
  touched?: ArchTouched[];
  outside?: ArchFile[];
  removed?: string[];
  scope: ArchScope;
  branch: boolean;
  hash: string;
}
export type ArchAsk = "create" | "convert" | "update" | "tidy";

/** Whose changes are marked: what isn't committed in the workspace's folder, or one agent's (its
 * latest turn, or all of its branch). */
export interface ArchMarks { agent?: string; scope: ArchScope }
interface Asked { kind: ArchAsk; agent?: string; fresh?: boolean }
interface Held { view?: ArchView; of?: string; error?: string; loading?: boolean; asked?: Asked; at?: string }
/** By workspace (its key: a folder, after its machine's slug when that isn't this Mac). */
const held = signal<Record<string, Held | undefined>>({});
const put = (ws: string, p: Partial<Held>) => held.update((m) => ({ ...m, [ws]: { ...m[ws], ...p } }));
export const archOf = (ws: string) => held()[ws]?.view;
/** Whether the map held was read for the marks chosen now. */
export const archCurrent = (ws: string) => held()[ws]?.of === marksKey(archMarks(ws));
export const archError = (ws: string) => held()[ws]?.error;
export const archLoading = (ws: string) => !!held()[ws]?.loading;
const atWork = (a: Agent | undefined) => a?.state === "working" || a?.state === "starting" || a?.state === "blocked" || (a?.queued?.length ?? 0) > 0;
/** What was asked for from the page, while the agent it was asked of is at it. */
export const archAsked = (ws: string): Asked | undefined => {
  const x = held()[ws]?.asked;
  return x && (x.fresh || atWork(agentById(x.agent ?? ""))) ? x : undefined;
};
/** The block chosen. */
export const chosenBlock = (ws: string) => held()[ws]?.at;
export const chooseBlock = (ws: string, block: string | undefined) => put(ws, { at: block });

const marks = signal<Record<string, ArchMarks | undefined>>({});
const PLAIN: ArchMarks = { scope: "uncommitted" };
export const archMarks = (ws: string): ArchMarks => {
  const m = marks()[ws];
  return m?.agent && agentById(m.agent) ? m : PLAIN;
};
export const setArchMarks = (ws: string, m: ArchMarks) => {
  // (The same again reads nothing: what went wrong stays said, with Try Again.)
  if (marksKey(m) === marksKey(untracked(() => archMarks(ws)))) return;
  marks.update((x) => ({ ...x, [ws]: m }));
  put(ws, { error: undefined });
};
const marksKey = (m: ArchMarks) => `${m.agent ?? ""}:${m.scope}`;

const seq: Record<string, number> = {};
const inFlight = new Set<string>();
const failed = (e: unknown, ws: string) => {
  const { machine } = placeOf(ws);
  return (e as { kind?: string })?.kind === "unknown_method" && machine ? tr("Update Shepherd's core on %{name} to see its architecture here.", { name: machineName(machine) }) : errorText(e, undefined, machine);
};
const names = (v: ArchView | undefined) => JSON.stringify((v?.blocks ?? []).map((b) => [b.id, b.name]));
/** The map again. Quiet: no spinner, and a failure keeps what shows. */
export async function refreshArch(ws: string, o: { quiet?: boolean; fresh?: boolean; poll?: boolean } = {}) {
  // (A look while the last one is still under way, over a slow link: that one tells.)
  if (o.poll && inFlight.has(ws)) return;
  const my = (seq[ws] = (seq[ws] ?? 0) + 1);
  inFlight.add(ws);
  const m = untracked(() => archMarks(ws));
  const had = untracked(held)[ws];
  const same = had?.of === marksKey(m);
  if (!o.quiet) put(ws, { loading: true });
  try {
    const more = { ...(same && had?.view ? { hash: had.view.hash } : {}), ...(o.fresh ? { fresh: true } : {}) };
    const { path, machine } = placeOf(ws);
    const r = await (m.agent ? core.call<ArchView | { same: true }>("arch.get", { id: m.agent, scope: m.scope, ...more }) : core.call<ArchView | { same: true }>("arch.folder", { cwd: path, machine, ...more }));
    if (seq[ws] !== my) return;
    if (!("same" in r)) {
      // Blocks renamed, split or gone: the names under replies are looked up again.
      if (had?.view && names(had.view) !== names(r)) untracked(agents).forEach((a) => repoKey(a) === ws && forgetReplies(a.id));
      put(ws, { view: r, of: marksKey(m), error: undefined, loading: false });
    } else if (untracked(held)[ws]?.error || untracked(held)[ws]?.loading) put(ws, { error: undefined, loading: false });
  } catch (e) {
    if (seq[ws] === my) put(ws, { loading: false, ...(o.quiet && same ? {} : { error: failed(e, ws) }) });
  } finally {
    if (seq[ws] === my) inFlight.delete(ws);
  }
}

/** The agent `id` is at what was asked for: said on the page while it works. */
function atIt(ws: string, kind: ArchAsk, id: string) {
  // (Its first moments: not yet shown as working.)
  put(ws, { asked: { kind, agent: id, fresh: true } });
  setTimeout(() => untracked(held)[ws]?.asked?.agent === id && put(ws, { asked: { kind, agent: id } }), 8000);
}
/** A press on the page that is work for an agent: sent to `to` as the user's message, or written on a new
 * agent's start screen (`open`), which the user looks over and sends. */
export async function askArch(ws: string, kind: ArchAsk, to: { id: string } | { open: (text: string, started: (id: string, text: string) => void) => void }) {
  if (untracked(() => archAsked(ws))) return;
  put(ws, { asked: { kind, fresh: true, ...("id" in to ? { agent: to.id } : {}) } });
  const { path, machine } = placeOf(ws);
  try {
    const { text } = await core.call<{ text: string }>("arch.ask", { cwd: path, machine, kind });
    // (It doesn't throw when it fails: it has said so itself.)
    if ("open" in to) {
      put(ws, { asked: undefined });
      // (Rewritten into something else before it went: that isn't this.)
      const start = text.trim().split("\n")[0]!.slice(0, 60);
      return to.open(text, (id, sent) => sent.includes(start) && atIt(ws, kind, id));
    }
    if ((await sendMessage(to.id, text)) !== undefined) atIt(ws, kind, to.id);
    else put(ws, { asked: undefined });
  } catch (e) {
    put(ws, { asked: undefined });
    toast(tr("Couldn't ask for it: %{why}", { why: errorText(e, undefined, machine) }), "error");
  }
}

// ---- the blocks a reply's files are in ---------------------------------------------------
type Named = { id: string; name: string }[];
const replies = signal<Record<string, Named | undefined>>({});
/** Agents whose project has no map (or whose machine can't say), and the turn it was so. */
const without = new Map<string, number>();
export const blocksOfReply = (key: string) => replies()[key];
/** Counts up when the names are to be asked for again. */
const again = signal(0);
export const replyNames = () => again();
function forgetReplies(id: string) {
  for (const k of asked) if (k.startsWith(`${id}:`)) asked.delete(k);
  replies.update((m) => Object.fromEntries(Object.entries(m).filter(([k]) => !k.startsWith(`${id}:`))));
  again.update((x) => x + 1);
}
export function findBlocks(id: string, key: string, paths: string[], turn: number) {
  const k = `${key}:${paths.length}`;
  if (!paths.length || without.get(id) === turn || asked.has(k)) return;
  asked.add(k);
  core.call<Named | null>("arch.owners", { id, paths }).then(
    (r) => {
      if (!r) return void (without.set(id, turn), asked.delete(k));
      if (JSON.stringify(untracked(replies)[key]) !== JSON.stringify(r)) replies.update((m) => ({ ...m, [key]: r }));
    },
    () => void (without.set(id, turn), asked.delete(k)),
  );
}
const asked = new Set<string>();
