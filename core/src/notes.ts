// The one-time move of Shepherd's notes to their layout of today. Before, PROJECTS.md was by status
// (In flight, Done) with worker ids in it, and MEMORY.md held facts about single projects. Now
// PROJECTS.md has a section per project, which its thread keeps, MEMORY.md is about the user, and a
// standing rule for a project's workers is one of its instructions. Sorting the words takes judgement,
// so Shepherd does it, once, when it rests; the core decides when, keeps a copy of both files for
// good, checks what comes back, and puts back what each try began with if something was lost.
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { MEMORY_FILES } from "./dream.ts";

export const NOTES_LAYOUT = 2;
/** Tried this often; then the old notes stay as they are (they still read well). */
export const MOVE_TRIES = 2;
export const MOVE_RETRY_MS = 3_600_000;
/** The user wrote nothing for this long: the move doesn't come between two messages of theirs. */
export const MOVE_QUIET_MS = 2 * 60_000;

export interface NotesMove {
  /** The layout the notes have: NOTES_LAYOUT once moved (or never old). */
  layout?: number;
  /** Asked of Shepherd and not yet ended: looked at on each tick, so a restart still checks it. */
  pending?: { id: string; at: number; turn: number };
  tries?: number;
  retryAt?: number;
  error?: string;
  /** An undone move Shepherd hasn't heard of yet (its CLI had ended, or was at work). */
  tell?: { problem: string; files: string; again: boolean };
}

export type Notes = Record<(typeof MEMORY_FILES)[number], string>;

const read = (path: string) => {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return "";
  }
};
export const readNotes = (dir: string): Notes => ({ "MEMORY.md": read(join(dir, "MEMORY.md")), "PROJECTS.md": read(join(dir, "PROJECTS.md")) });

/** Anything written in them but the lines ADE made the files with? */
export function hasNotes(n: Notes): boolean {
  const own = (t: string) => t.split("\n").filter((l) => l.trim() && !/^#{1,2} /.test(l) && !/^(One section per project:|What every thread should know|What is in flight|Nothing in flight yet\.)/.test(l.trim()));
  return MEMORY_FILES.some((f) => own(n[f]).length > 0);
}

/** Where the old notes are kept: beside the dreams' copies, and never tidied away with them. */
export const oldNotesDir = (dir: string) => join(dir, ".dreams", "old-layout");

/** The notes as the try under way began: what it is checked against, and what comes back. */
export const tryNotesDir = (dir: string) => join(dir, ".dreams", "move-before");

const copyNotes = (from: string, to: string) => {
  mkdirSync(to, { recursive: true });
  for (const f of MEMORY_FILES) if (existsSync(join(from, f))) copyFileSync(join(from, f), join(to, f));
};
/** Before a try, both files are copied aside. The first copy ever is kept for good; the try's own is
 * made anew each time, since threads and the user write notes between two tries. */
export function keepOldNotes(dir: string) {
  if (!existsSync(oldNotesDir(dir))) copyNotes(dir, oldNotesDir(dir));
  rmSync(tryNotesDir(dir), { recursive: true, force: true });
  copyNotes(dir, tryNotesDir(dir));
}
/** Put back what the try began with. What the files hold now is kept first (another thread may have
 * written to them meanwhile): the folder's name in .dreams is returned. */
export function restoreOldNotes(dir: string, now: number): string {
  const name = `move-failed-${now}`;
  copyNotes(dir, join(dir, ".dreams", name));
  copyNotes(tryNotesDir(dir), dir);
  return name;
}

/** What went wrong with a move, or undefined. `projects`: the folder names of projects ADE knows; one the
 * old notes name must still be named (as it is written: "ADE" the app isn't `ade` the folder). The files are judged together: words go from one to the other. */
export function moveProblem(before: Notes, after: Notes, projects: readonly string[]): string | undefined {
  const all = (n: Notes) => `${n["MEMORY.md"]}\n${n["PROJECTS.md"]}`;
  const was = all(before);
  const now = all(after);
  if (MEMORY_FILES.some((f) => before[f].trim() && !after[f].trim())) return "a file was emptied";
  if (now.trim().length < was.trim().length * 0.3) return "most of the notes were gone";
  // (Followed by "/", it is a branch, `ade/login`, or a folder on the way to another.)
  const names = (text: string, key: string) => new RegExp(`(?<![\\p{L}\\p{N}_.-])${key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}_/-])`, "u").test(text);
  const lost = projects.filter((k) => names(was, k) && !names(now, k));
  if (lost.length) return `${lost.join(", ")} ${lost.length === 1 ? "was" : "were"} gone`;
  if (/^##\s+(in flight|done|进行中|已完成)\s*$/im.test(after["PROJECTS.md"])) return "PROJECTS.md was still sorted by status";
  return undefined;
}

/** What Shepherd hears when its move was undone: it may have told the user it is done, and a thread
 * may have written to the notes meanwhile. */
export function moveFailedMessage(problem: string, kept: string, again: boolean): string {
  return `[ADE] Your notes are back as they were before the move: something was lost (${problem}).
The files as they were until now are in .dreams/${kept}. If another thread or the user added something there while you moved the notes, add it to PROJECTS.md or MEMORY.md; change nothing else.
${again ? "ADE asks for the move once more later; don't start it yourself." : "ADE doesn't ask for the move again; the notes stay as they are."} Tell the user in one line that the notes are unchanged, in their language.`;
}

/** What Shepherd is asked. */
export function moveMessage(bin: string): string {
  return `[ADE] Your notes move to a new layout, once. Each project now has its own section and its own instructions.
Read PROJECTS.md and MEMORY.md, then rewrite both:
- PROJECTS.md: one \`## <project>\` section per project, named as its folder is. In it: what the project is for, where it is (machine and path), what the user decided and why, what comes next. Leave out what isn't known. No "In flight" or "Done" headings, worker ids, branches or states. Finished work becomes a short line in its project's section.
- MEMORY.md: only what holds everywhere: the user, how they like to work, their machines. Move facts about one project from here into its section.
- Drop no project and no decision, but leave out throwaway folders (in /tmp) with nothing worth keeping. If this conversation holds a decision about a project that the notes lack, add it. Write dates as absolute dates.
- A standing rule for every worker in a project ("always branch from dev") is no note any more: \`${bin} instructions <project> suggest "<rule>"\`, and the user adds it or not. Only rules the user gave.
Don't edit CLAUDE.md, and don't dispatch, message or start anything. ADE keeps a copy of the old files in .dreams/old-layout. When done, tell the user in one or two lines what moved and which rules wait for them, in their language.`;
}
