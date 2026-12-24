// The architecture pane's data: a project's map as the core reads and checks it (core/src/arch.ts),
// with what the agent's work touched. Nothing here is the agent's word: the core works it out.
import { signal, untracked } from "nsh";
import { agentById, errorText, isRemote, machineName, sendMessage, toast } from "../store";
import { core } from "./core";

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
export interface ArchProblem { kind: string; fix: boolean; text: string; block?: string; to?: string; files?: string[] }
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

interface Held { view?: ArchView; error?: string; loading?: boolean; asked?: ArchAsk; at?: string }
const held = signal<Record<string, Held | undefined>>({});
const put = (id: string, p: Partial<Held>) => held.update((m) => ({ ...m, [id]: { ...m[id], ...p } }));
export const archOf = (id: string) => held()[id]?.view;
export const archError = (id: string) => held()[id]?.error;
export const archLoading = (id: string) => !!held()[id]?.loading;
/** What was asked of the agent from the pane and isn't done yet. */
export const archAsked = (id: string) => held()[id]?.asked;
export const archAskDone = (id: string) => untracked(held)[id]?.asked && put(id, { asked: undefined });
/** The block chosen in the pane. */
export const chosenBlock = (id: string) => held()[id]?.at;
export const chooseBlock = (id: string, block: string | undefined) => put(id, { at: block });

const scopes = signal<Record<string, ArchScope>>({});
export const archScope = (id: string): ArchScope => scopes()[id] ?? "turn";
export const setArchScope = (id: string, s: ArchScope) => scopes.update((m) => ({ ...m, [id]: s }));

const seq: Record<string, number> = {};
const inFlight = new Set<string>();
/** The map again. Quiet: no spinner, and a failure keeps what shows. */
const failed = (e: unknown, id: string) => {
  const a = agentById(id);
  return (e as { kind?: string })?.kind === "unknown_method" && isRemote(a) ? `Update Shepherd's core on ${machineName(a?.machine)} to see its architecture here.` : errorText(e, id);
};
const names = (v: ArchView | undefined) => JSON.stringify((v?.blocks ?? []).map((b) => [b.id, b.name]));
export async function refreshArch(id: string, o: { quiet?: boolean; fresh?: boolean; poll?: boolean } = {}) {
  // (A look while the last one is still under way, over a slow link: that one tells.)
  if (o.poll && inFlight.has(id)) return;
  const my = (seq[id] = (seq[id] ?? 0) + 1);
  inFlight.add(id);
  const had = untracked(held)[id]?.view;
  const scope = untracked(() => archScope(id));
  if (!o.quiet) put(id, { loading: true });
  try {
    const r = await core.call<ArchView | { same: true }>("arch.get", { id, scope, ...(had?.scope === scope ? { hash: had.hash } : {}), ...(o.fresh ? { fresh: true } : {}) });
    if (seq[id] !== my) return;
    if (!("same" in r)) {
      // Blocks renamed, split or gone: the names under replies are looked up again.
      if (had && names(had) !== names(r)) forgetReplies(id);
      put(id, { view: r, error: undefined, loading: false });
    } else if (untracked(held)[id]?.error || untracked(held)[id]?.loading) put(id, { error: undefined, loading: false });
  } catch (e) {
    if (seq[id] === my) put(id, { loading: false, ...(o.quiet && had?.scope === scope ? {} : { error: failed(e, id) }) });
  } finally {
    if (seq[id] === my) inFlight.delete(id);
  }
}

/** A press in the pane that is work for the agent: sent as the user's message, in the chat to see. */
export async function askArch(id: string, kind: ArchAsk) {
  if (untracked(held)[id]?.asked) return;
  put(id, { asked: kind });
  try {
    const { text } = await core.call<{ text: string }>("arch.request", { id, kind });
    await sendMessage(id, text);
  } catch (e) {
    put(id, { asked: undefined });
    toast(`Couldn't ask for it: ${errorText(e, id)}`, "error");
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
