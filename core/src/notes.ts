// The one-time move of Shepherd's notes to their layout of today. Before, PROJECTS.md was by status
// (In flight, Done) with worker ids in it, and MEMORY.md held facts about single projects. Now
// PROJECTS.md has a section per project, which its thread keeps, MEMORY.md is about the user, and a
// standing rule for a project's workers is one of its instructions. Sorting the words takes judgement,
// so Shepherd does it, once, when it rests; the core decides when, keeps a copy of both files for
// good, checks what comes back, and puts back what each try began with if something was lost.
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { projectKey } from "./bot.ts";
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

// ---- one project's notes: its section of PROJECTS.md ---------------------------------------------

/** Is this heading the project's (by its thread's key)? "name": it is just that ("My App" for my-app,
 * "`App`", "#app"). "more": with more after it ("app (web)", "app - the web app"), unless that is another
 * project's whole name (`others`: "app (copy)" when there is an app-copy). Never another name that
 * starts the same ("app web", "app-ios"). */
function headingIs(title: string, key: string, others: readonly string[]): "name" | "more" | undefined {
  const plain = title.slice(0, 300).replace(/\s+/g, " ").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[`*]/g, "").trim().replace(/^# ?/, "").replace(/\/+$/, "");
  const keyOf = (name: string) => {
    // "web/app" is a folder in web, not app; a whole path is the project's place.
    return name.includes("/") && !/^[/~]/.test(name) ? null : projectKey(name);
  };
  const whole = keyOf(plain);
  if (whole === key) return "name";
  if (keyOf(plain.split(/ ?[(（:：·—]| [-–|/] /)[0]) !== key) return undefined;
  return whole && others.includes(whole) ? undefined : "more";
}
/** Which lines are in a code block. A block that never ends is no block: its opening line is text. */
function codeLines(lines: readonly string[]): { code: boolean[]; open?: string } {
  const code = lines.map(() => false);
  let open: string | undefined;
  /** No end was found for a fence this long: nor is there one for the next. */
  const endless: Record<string, number> = {};
  for (let i = 0; i < lines.length; i++) {
    const f = /^\s*(?:[-*+]\s+)*(`{3,}(?=[^`]*$)|~{3,})/.exec(lines[i])?.[1];
    if (!f) continue;
    const ends = new RegExp(`^\\s*${f[0]}{${f.length},}\\s*$`);
    const end = f.length >= (endless[f[0]] ?? Infinity) ? -1 : lines.findIndex((l, n) => n > i && ends.test(l));
    if (end < 0) {
      endless[f[0]] = Math.min(endless[f[0]] ?? Infinity, f.length);
      open ??= f;
      continue;
    }
    code.fill(true, i, end + 1);
    i = end;
  }
  return { code, open };
}
/** The lines of a project's sections, each from its heading to the next of its level or above:
 * [heading, end, headed by just its name]. A "#" line in a code block is no heading. */
function sectionsOf(lines: readonly string[], key: string, others: readonly string[], code = codeLines(lines).code): [number, number, boolean][] {
  const out: [number, number, boolean][] = [];
  let from = -1;
  let name = false;
  lines.forEach((l, i) => {
    const h = code[i] ? null : /^\uFEFF? {0,3}(#{1,2})\s+(.*)$/.exec(l);
    if (!h) return;
    if (from >= 0) out.push([from, i, name]);
    const is = h[1] === "##" ? headingIs(h[2].trim().replace(/\s#+$/, ""), key, others) : undefined;
    from = is ? i : -1;
    name = is === "name";
  });
  if (from >= 0) out.push([from, lines.length, name]);
  return out;
}
/** What the notes say of a project, without its heading; "" when they say nothing. (`others`: the keys of
 * the projects ADE knows.) */
export function projectNotes(text: string, key: string, others: readonly string[] = []): string {
  const lines = text.split(/\r?\n/);
  return sectionsOf(lines, key, others)
    .map(([a, b]) => lines.slice(a + 1, b).join("\n").trim())
    .filter(Boolean)
    .join("\n\n");
}
/** A note as a list item; a code block it leaves open is closed, or it would take in what follows. */
function noteItem(note: string): string {
  const lines = note.trim().split(/\r?\n/);
  const { code, open } = codeLines(lines);
  // A "#" line of its own would start a section.
  const text = lines.map((l, i) => (code[i] ? l : l.replace(/^(\s*)(#{1,6}\s)/, "$1\\$2")));
  return `- ${[...text, ...(open ? [open] : [])].join("\n  ")}`;
}
/** Is this very item there? Part of a longer one ("Run the tests" in "Run the tests on Linux only")
 * says something else. */
function hasNote(notes: string, item: string): boolean {
  const all = `\n${notes}\n`;
  for (let at = all.indexOf(`\n${item}\n`); at >= 0; at = all.indexOf(`\n${item}\n`, at + 1)) {
    const next = all.slice(at + item.length + 2).split("\n")[0];
    if (!next.trim() || /^([-*+]\s|#)/.test(next)) return true;
  }
  return false;
}
/** The notes with a line added to a project's section (made at the end if it has none), unless it is
 * there. It goes before the section's own subheadings, so it never looks like part of one. */
export function withProjectNote(text: string, key: string, note: string, others: readonly string[] = []): string {
  const item = noteItem(note);
  if (hasNote(projectNotes(text, key, others), item)) return text;
  const lines = text.split(/\r?\n/);
  const { code } = codeLines(lines);
  const all = sectionsOf(lines, key, others, code);
  const at = all.find((x) => x[2]) ?? all[0];
  const done = (t: string) => (text.includes("\r\n") ? t.replace(/\n/g, "\r\n") : t);
  if (!at) return done(`${lines.join("\n").trimEnd() || "# Projects"}\n\n## ${key}\n\n${item}\n`);
  const [a, b] = at;
  const subheading = lines.findIndex((l, i) => i > a && i < b && !code[i] && /^ {0,3}#{3,6}\s/.test(l));
  let end = subheading > 0 ? subheading : b;
  while (end > a + 1 && !lines[end - 1].trim()) end--;
  const rest = lines.slice(end);
  while (rest.length && !rest[0].trim()) rest.shift();
  return done([...lines.slice(0, end), ...(end === a + 1 ? [""] : []), item, "", ...rest].join("\n").trimEnd() + "\n");
}
/** The file's text, "" when there is none. One that is there and can't be read is an error: it must
 * neither look empty nor be written over. */
const readProjects = (dir: string) => (existsSync(join(dir, "PROJECTS.md")) ? readFileSync(join(dir, "PROJECTS.md"), "utf8") : "");
export const readProjectNotes = (dir: string, key: string, others: readonly string[] = []) => projectNotes(readProjects(dir), key, others);
/** Written aside and moved into place, so a thread never reads half a file. A link stays a link, and
 * the file keeps its permissions. */
export function addProjectNote(dir: string, key: string, note: string, others: readonly string[] = []) {
  const text = readProjects(dir);
  const next = withProjectNote(text, key, note, others);
  if (next !== text) writeProjects(dir, next);
}
/** The notes with a project's section saying `body` (made at the end if it has none). */
export function withSection(text: string, key: string, body: string, others: readonly string[] = []): string {
  const lines = text.split(/\r?\n/);
  const all = sectionsOf(lines, key, others);
  const at = all.find((x) => x[2]) ?? all[0];
  const nl = text.includes("\r\n") ? "\r\n" : "\n";
  const own = body.trim().split(/\r?\n/);
  if (!at) return [text.trimEnd() || "# Projects", "", `## ${key}`, "", ...own, ""].join(nl);
  // (`body` is all the notes say of it: a second section of the same project goes.)
  for (const x of [...all].reverse()) lines.splice(x[0], x[1] - x[0], ...(x === at ? [lines[at[0]]!, "", ...own, ""] : []));
  return lines.join(nl).trimEnd() + nl;
}
/** The notes without a project's section. */
export function dropProjectNotes(dir: string, key: string, others: readonly string[] = []) {
  const text = readProjects(dir);
  const lines = text.split(/\r?\n/);
  const all = sectionsOf(lines, key, others);
  if (!all.length) return;
  for (const [a, b] of [...all].reverse()) lines.splice(a, b - a);
  writeProjects(dir, lines.join(text.includes("\r\n") ? "\r\n" : "\n").trimEnd() + "\n");
}
/** A project's section, written anew. */
export function putProjectNotes(dir: string, key: string, body: string, others: readonly string[] = []) {
  const text = readProjects(dir);
  const next = withSection(text, key, body, others);
  if (next !== text) writeProjects(dir, next);
}
/** A long section cut to less than this share of it was lost, not tidied. */
const SHRUNK = 0.2;
const LONG = 1_000;
/** After a dream: a project's section that is gone or empty is put back as `from` has it, and so is that of the
 * project that dreamt (`own`) when it was long and little of it is left. Only those: what other threads wrote
 * meanwhile stays. Returns their keys. */
export function restoreSections(dir: string, from: string, keys: readonly string[], own?: string): string[] {
  const before = readProjects(from);
  const now = readProjects(dir);
  let next = now;
  const back: string[] = [];
  for (const k of keys) {
    const was = projectNotes(before, k, keys);
    const is = projectNotes(next, k, keys);
    if (!was || (is && !(k === own && was.length >= LONG && is.length < was.length * SHRUNK))) continue;
    next = withSection(next, k, was, keys);
    back.push(k);
  }
  if (next !== now) writeProjects(dir, next);
  return back;
}
function writeProjects(dir: string, next: string) {
  const link = join(dir, "PROJECTS.md");
  if (!existsSync(link)) return writeFileSync(link, next);
  const path = realpathSync(link);
  const mode = statSync(path).mode & 0o777;
  writeFileSync(`${path}.new`, next, { mode });
  chmodSync(`${path}.new`, mode);
  renameSync(`${path}.new`, path);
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
- A rule of the user's that every task in a project needs, whatever it is ("always branch from dev"), is no note any more: \`${bin} instructions <project> suggest "<rule>"\`, and the user adds it or not. A rule for some tasks only (one kind of data, releases, one part of the code) stays in the project's section, with when it applies.
Don't edit CLAUDE.md, and don't dispatch, message or start anything. ADE keeps a copy of the old files in .dreams/old-layout. When done, tell the user in one or two lines what moved and which rules wait for them, in their language.`;
}
