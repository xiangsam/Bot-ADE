// The changes inspector (⌥⌘0): what an agent changed, as files and their diffs. In a worktree,
// the whole branch against where it started; anywhere, what isn't committed yet. Plain git, run by
// the core in the agent's folder: the CLI is never involved.
import { batch, cleanup, Clipboard, computed, effect, keymap, Scroll, signal, Text, untracked, View } from "nsh";
import { WHEEL_LINE } from "../ui/motion";
import { keyLabel } from "../lib/commands";
import { Menu } from "nsh/desktop";
import type { Agent } from "../lib/core";
import { AlertDialog, Input } from "nsh/base";
import { commentRange, commentText, numberDiff, type DiffRow } from "../lib/diff";
import { agentById, agentOffline, errorText, gitDraftOf, keepGitDraft, isRemote, machineName, capsOf, changeScopeOf, discardChanges, draftOf, focusComposer, setDraft, loadChanges, openFile, refreshGit, revealInFinder, setChangeScope, toast, toggleChanges, turnsOf, turnTick, undoTurn, type ChangeScope } from "../store";
import { Button } from "../ui/Button";
import { GitBar } from "./Git";
import { IconButton } from "../ui/Button";
import { Icon } from "../ui/Icon";
import { Segmented } from "../ui/Segmented";
import { Spinner } from "../ui/Status";
import { glass } from "../ui/glass";
import { tint } from "../ui/theme";
import { TopFade } from "../ui/TopFade";
import { PaneResizer, shownPaneWidth } from "../ui/PaneResizer";

export interface FileChange {
  path: string;
  /** A renamed file's old path. */
  from?: string;
  status: "added" | "deleted" | "renamed" | "modified";
  binary: boolean;
  added: number;
  removed: number;
  /** Its hunks: "@@" headers and lines. */
  hunks: string;
}

/** A path as git writes it in a header: maybe quoted (C escapes, octal UTF-8 bytes), maybe with
 * the trailing tab git adds after a name with spaces. */
export function gitPath(raw: string): string {
  let p = raw.replace(/\t$/, "");
  if (p.startsWith('"') && p.endsWith('"')) {
    const bytes: number[] = [];
    const body = p.slice(1, -1);
    for (let i = 0; i < body.length; i++) {
      const c = body[i];
      if (c !== "\\") {
        bytes.push(...new TextEncoder().encode(c));
        continue;
      }
      const n = body[++i];
      if (/[0-7]/.test(n)) {
        bytes.push(parseInt(body.slice(i, i + 3), 8));
        i += 2;
      } else bytes.push(({ n: 10, t: 9, '"': 34, "\\": 92 } as Record<string, number>)[n] ?? n.charCodeAt(0));
    }
    p = new TextDecoder().decode(new Uint8Array(bytes));
  }
  return p;
}

/** `git diff` output, file by file. */
export function parseDiff(diff: string): FileChange[] {
  const files: FileChange[] = [];
  let cur: (FileChange & { lines: string[]; inHunks: boolean }) | undefined;
  const done = () => {
    if (!cur) return;
    const { lines, inHunks: _, ...f } = cur;
    files.push({ ...f, hunks: lines.join("\n") });
  };
  for (const line of diff.split("\n")) {
    if (line.startsWith("diff --git ")) {
      done();
      const m = /^diff --git (?:"a\/(.*)"|a\/(.*)) (?:"b\/(.*)"|b\/(.*))$/.exec(line);
      const b = m?.[3] !== undefined ? gitPath(`"${m[3]}"`) : m?.[4];
      cur = { path: b ?? line.slice(11), status: "modified", binary: false, added: 0, removed: 0, hunks: "", lines: [], inHunks: false };
      continue;
    }
    if (!cur) continue;
    if (!cur.inHunks) {
      if (line.startsWith("new file mode")) cur.status = "added";
      else if (line.startsWith("deleted file mode")) cur.status = "deleted";
      else if (line.startsWith("rename from ")) {
        cur.status = "renamed";
        cur.from = gitPath(line.slice(12));
      } else if (line.startsWith("rename to ")) cur.path = gitPath(line.slice(10));
      else if (line.startsWith("Binary files ")) cur.binary = true;
      else if (line.startsWith("+++ ") && gitPath(line.slice(4)) !== "/dev/null") cur.path = gitPath(line.slice(4)).replace(/^b\//, "");
      else if (line.startsWith("--- ") && gitPath(line.slice(4)) !== "/dev/null" && cur.status === "deleted") cur.path = gitPath(line.slice(4)).replace(/^a\//, "");
      if (!line.startsWith("@@")) continue;
      cur.inHunks = true;
    }
    if (line.startsWith("+")) cur.added++;
    else if (line.startsWith("-")) cur.removed++;
    else if (line.startsWith("\\")) continue;
    cur.lines.push(line);
  }
  done();
  return files;
}

const MAX_LINES = 4000;
const STATUS_MARK: Record<FileChange["status"], string> = { added: "A", deleted: "D", renamed: "R", modified: "M" };
const STATUS_WORD: Record<FileChange["status"], string> = { added: "added", deleted: "deleted", renamed: "renamed", modified: "modified" };

/** `hide`: take the file off the list at once; the list loads again after (it comes back if the
 * discard failed). */
async function confirmDiscard(id: string, f: FileChange, hide: () => void) {
  const r = await AlertDialog.show({
    title: `Discard the changes to “${f.path.split("/").pop()}”?`,
    description: f.status === "added" ? "The file is new: it will be deleted. This can't be undone." : "It goes back to its last commit. This can't be undone.",
    actions: [
      { id: "cancel", label: "Cancel", role: "cancel" },
      { id: "discard", label: "Discard Changes", role: "destructive" },
    ],
  });
  if (r.action !== "discard") return;
  hide();
  await discardChanges(id, f.path);
}

async function confirmUndo(id: string, n: number, files: number, hide: () => void) {
  const r = await AlertDialog.show({
    title: `Undo turn ${n}?`,
    description: `The ${files} file${files === 1 ? "" : "s"} it changed go back to how they were before it; files it added are removed. Commits, the index and other files are left alone, and if any of these files changed since the turn ended, nothing is undone. The conversation doesn't change: tell the agent what you undid.`,
    actions: [
      { id: "cancel", label: "Cancel", role: "cancel" },
      { id: "undo", label: "Undo Turn", role: "destructive" },
    ],
  });
  if (r.action !== "undo") return;
  hide();
  await undoTurn(id, n);
}

function FileRow(props: {
  file: () => FileChange;
  root: string;
  agent: string;
  selected: boolean;
  onPress: () => void;
  onDiscard?: () => void;
  onStep: (by: 1 | -1) => void;
  setRef: (el: any) => void;
}) {
  const name = () => props.file().path.split("/").pop() ?? props.file().path;
  const dir = () => props.file().path.split("/").slice(0, -1).join("/");
  const full = () => `${props.root}/${props.file().path}`;
  return (
    <View
      role="option"
      focusable
      accessibilityState={{ selected: props.selected }}
      accessibilityLabel={`${props.file().path}, ${STATUS_WORD[props.file().status]}, ${props.file().added} added, ${props.file().removed} removed`}
      ref={(el: any) => el && props.setRef(el)}
      onKeyDown={(e) => {
        const m = e.modifiers;
        if (m.platform || m.alt || m.control || m.shift) return;
        if (e.key === "ArrowDown") props.onStep(1);
        else if (e.key === "ArrowUp") props.onStep(-1);
      }}
      onPress={props.onPress}
      onContextMenu={(e) =>
        Menu.popup(
          [
            // A remote agent's files are on its machine: only their path can be copied here.
            ...(capsOf(props.agent).openIn ? [{ label: "Open", disabled: props.file().status === "deleted", onSelect: () => openFile(full(), props.agent) }] : []),
            ...(capsOf(props.agent).reveal
              ? [{ label: "Reveal in Finder", disabled: props.file().status === "deleted", onSelect: () => revealInFinder(full(), props.agent) }]
              : []),
            { label: "Copy Path", onSelect: () => Clipboard.writeText(props.file().path).then(() => toast("Copied the path"), () => {}) },
            ...(props.onDiscard ? [{ type: "separator" as const }, { label: "Discard Changes…", onSelect: props.onDiscard }] : []),
          ],
          e.pagePosition,
        )
      }
      class={`mx-1.5 h-[26px] flex-row items-center gap-2 rounded-[5px] px-2 ${props.selected ? "bg-selection" : "hover:bg-hover"} focus-visible:outline-2 focus-visible:outline-ring`}
    >
      <Text
        class={`w-[12px] text-center font-mono text-[10px] font-semibold ${props.file().status === "added" ? "text-success" : props.file().status === "deleted" ? "text-destructive" : "text-muted-foreground"}`}
      >
        {STATUS_MARK[props.file().status]}
      </Text>
      <Text class="shrink-0 text-[12px] text-foreground" style={{ numberOfLines: 1 }}>
        {name()}
      </Text>
      <Text class="min-w-0 flex-1 text-[11px] text-muted-foreground" style={{ numberOfLines: 1 }}>
        {dir()}
      </Text>
      <If when={!props.file().binary} else={<Text class="text-[11px] text-muted-foreground">Binary</Text>}>
        <Text class="text-[11px]" style={{ fontVariant: ["tabular-nums"] }}>
          <Text class="text-success">{props.file().added ? `+${props.file().added}` : ""}</Text>
          {props.file().added && props.file().removed ? " " : ""}
          <Text class="text-destructive">{props.file().removed ? `−${props.file().removed}` : ""}</Text>
        </Text>
      </If>
    </View>
  );
}

export function ChangesPanel(props: { id: string }) {
  const a = () => agentById(props.id) as Agent | undefined;
  const files = signal<FileChange[] | null>(null);
  const loading = signal(false);
  const error = signal<string | null>(null);
  const base = signal<string | undefined>(undefined);
  const turn = signal<{ n?: number; running?: boolean }>({});
  const chosen = signal<string | null>(null);
  // The repo's top folder: the diff's paths are relative to it, not to the agent's folder.
  const top = signal<string | undefined>(undefined);
  const scope = () => changeScopeOf(props.id);
  // Only what the panel follows: the agent's other updates (many a second while it works) don't reload it.
  const hasWorktree = computed(() => !!a()?.worktree);
  const cwd = computed(() => a()?.cwd ?? "");
  const turnNo = computed(() => a()?.turn);
  const working = computed(() => a()?.state === "working");

  // Each request starts at once (a slow one of another machine's holds up none after it); only the
  // latest one asked shows, and nothing once the panel is gone.
  let seq = 0;
  let disposed = false;
  cleanup(() => (disposed = true));
  const load = async () => {
    const mine = ++seq;
    loading.set(true);
    const id = props.id;
    const asked = scope();
    const current = () => !disposed && mine === seq && id === props.id && asked === scope();
    try {
      const r = await loadChanges(id, asked);
      if (!current()) return;
      const where = isRemote(a()) ? machineName(a()!.machine) : "this Mac";
      error.set(r.diff === null ? (r.noGit ? `Git isn't installed on ${where}.` : "Not in a git repository.") : null);
      base.set(r.base);
      top.set((r as { top?: string }).top);
      turn.set({ n: r.turn, running: r.running });
      const list = parseDiff(r.diff ?? "");
      files.set(list);
      if (!list.some((f) => f.path === chosen())) chosen.set(list[0]?.path ?? null);
    } catch (e) {
      // Not behind the last list: an error shows in its place.
      if (current()) batch(() => {
        error.set(errorText(e, id));
        files.set(null);
      });
    } finally {
      if (!disposed && mine === seq) loading.set(false);
    }
  };
  const refresh = () => {
    void load();
    void refreshGit(props.id, true);
  };

  // Another agent: nothing of the last one's shows while its own loads.
  effect(() => {
    props.id;
    batch(() => {
      files.set(null);
      chosen.set(null);
      error.set(null);
      base.set(undefined);
      top.set(undefined);
      turn.set({});
    });
  });
  // Again when the scope changes, and when a turn ends (the agent may have edited or committed).
  effect(() => {
    props.id;
    scope();
    turnNo();
    working();
    turnTick(props.id);
    load();
    void refreshGit(props.id);
  });
  const latest = () => turnsOf(props.id).at(-1);
  const canUndo = () => scope() === "turn" && !!turn().n && latest()?.n === turn().n && !latest()?.running && !latest()?.restored && (files()?.length ?? 0) > 0;

  // ↑/↓ in the list choose the next file, as a Mac list does.
  const rowRefs = new Map<string, any>();
  const step = (path: string, by: 1 | -1) => {
    const list = files() ?? [];
    const next = list[list.findIndex((f) => f.path === path) + by];
    if (!next) return;
    chosen.set(next.path);
    rowRefs.get(next.path)?.focus?.();
  };

  const file = () => files()?.find((f) => f.path === chosen());
  const totals = () => (files() ?? []).reduce((t, f) => ({ added: t.added + f.added, removed: t.removed + f.removed }), { added: 0, removed: 0 });
  const hunks = () => {
    const lines = (file()?.hunks ?? "").split("\n");
    return lines.length > MAX_LINES ? lines.slice(0, MAX_LINES).join("\n") : file()?.hunks ?? "";
  };
  const cut = () => (file()?.hunks ?? "").split("\n").length > MAX_LINES;

  return (
    <View
      role="region"
      accessibilityLabel="Changes"
      class={`h-full ${glass() ? "pt-[52px]" : ""} bg-background`}
      style={{ width: shownPaneWidth("changes") }}
    >
      <PaneResizer pane="changes" label="Changes width" />
      <View class="gap-2 px-3 pb-2 pt-2.5">
        <View class="flex-row items-center gap-2">
          <View class="flex-1">
            <Segmented<ChangeScope>
              label="Changes"
              value={scope()}
              onChange={(v) => setChangeScope(props.id, v)}
              options={[
                { value: "turn", label: "This Turn" },
                { value: "uncommitted", label: "Uncommitted" },
                ...(hasWorktree() ? [{ value: "branch" as const, label: "Branch" }] : []),
              ]}
              class="self-start"
            />
          </View>
          {/* One ring at a time: the refresh glyph turns into the spinner while it loads. */}
          <If when={!loading()} else={<View class="h-[24px] w-[24px] items-center justify-center"><Spinner size={12} /></View>}>
            <IconButton icon="refresh" label="Refresh" size="small" tone="muted" onPress={refresh} />
          </If>
          <IconButton icon="close" label="Hide Changes" shortcut={keyLabel("changes")} size="small" tone="muted" onPress={() => toggleChanges(false)} />
        </View>
        <If when={files()?.length}>
          <View class="flex-row items-center gap-2">
            <Text class="min-w-0 flex-1 text-[11px] text-muted-foreground" style={{ fontVariant: ["tabular-nums"], numberOfLines: 1 }}>
              {`${scope() === "turn" && turn().n ? `Turn ${turn().n}${turn().running ? " · running" : ""} · ` : ""}${files()!.length} file${files()!.length === 1 ? "" : "s"} · +${totals().added} −${totals().removed}${scope() === "branch" && base() ? ` · since ${base()}` : ""}`}
            </Text>
            <If when={canUndo()}>
              <Button label="Undo Turn…" size="small" onPress={() => confirmUndo(props.id, turn().n!, files()!.length, () => files.set([]))} />
            </If>
          </View>
        </If>
      </View>
      <If
        when={files()?.length}
        else={
          <View class="flex-1 items-center justify-center gap-1 px-6 pb-10">
            <Icon name="check" size={20} tint={tint("muted-foreground")} />
            <Text class="text-[13px] font-medium text-muted-foreground">{error() ?? (files() ? "No changes" : "Loading…")}</Text>
            <If when={!error() && files()}>
              <Text class="text-center text-[12px] text-muted-foreground">
                {scope() === "branch"
                  ? "Nothing on this branch yet."
                  : scope() === "turn"
                    ? turn().n
                      ? latest()?.restored && latest()?.n === turn().n
                        ? `Turn ${turn().n} was undone.`
                        : `Turn ${turn().n} changed no files.`
                      : "Each message you send starts a turn; what it changes shows here."
                    : "Everything is committed."}
              </Text>
            </If>
          </View>
        }
      >
        <TopFade low />
        <Scroll wheelLineHeight={WHEEL_LINE} class="max-h-[38%] shrink-0" contentClass="py-1.5" role="listbox" accessibilityLabel="Changed files">
          <Each of={files() ?? []} key={(f) => f.path}>
            {(f) => (
              <FileRow
                file={f}
                root={top() ?? cwd()}
                agent={props.id}
                selected={chosen() === f().path}
                onPress={() => chosen.set(f().path)}
                onDiscard={scope() === "uncommitted" && !agentOffline(a()) ? () => confirmDiscard(props.id, f(), () => files.set((files() ?? []).filter((x) => x.path !== f().path))) : undefined}
                onStep={(by) => step(f().path, by)}
                setRef={(el) => rowRefs.set(f().path, el)}
              />
            )}
          </Each>
        </Scroll>
        <View class="mx-3 h-px shrink-0 bg-line" />
        <View class="min-h-0 flex-1 gap-2 p-3">
          <If when={file()}>
            <Text class="text-[11px] text-muted-foreground" style={{ numberOfLines: 1 }}>
              {file()!.from ? `${file()!.from} → ${file()!.path}` : file()!.path}
            </Text>
            <If
              when={!file()!.binary && hunks()}
              else={<Text class="text-[12px] text-muted-foreground">{file()!.binary ? "A binary file: no text to compare." : "Only its mode changed."}</Text>}
            >
              <ReviewDiff id={props.id} diff={hunks()} path={file()!.path} onComment={(text) => addComment(props.id, text)} />
            </If>
            <If when={cut()}>
              <Text class="text-[11px] text-muted-foreground">{`Showing the first ${MAX_LINES.toLocaleString()} lines.`}</Text>
            </If>
          </If>
        </View>
      </If>
      <If when={a()}>
        <GitBar agent={a()!} />
      </If>
    </View>
  );
}


/** A review comment goes into the agent's message, on a line of its own, to send with the rest. */
function addComment(id: string, text: string) {
  const draft = draftOf(id).replace(/\s+$/, "");
  setDraft(id, `${draft}${draft ? "\n" : ""}${text}\n`);
  toast("Added to your message");
  focusComposer();
}

/** The changes' diff, numbered, with comments: + on a line (⇧ to take in more) opens a note under
 * the lines chosen; Add to Message puts "path:12-15 — note" in the agent's message. A note not
 * added yet is kept per agent (`id`) and file. */
export function ReviewDiff(props: { id: string; diff: string; path: string; onComment: (text: string) => void }) {
  const rows = computed(() => numberDiff(props.diff));
  // The rows a note is about (indices), and the note.
  const sel = signal<{ from: number; to: number } | null>(null);
  const anchor = signal(0);
  const note = signal("");
  // Lines chosen from the keyboard (⇧↑/⇧↓) before their note opens with Return.
  const marked = signal<{ from: number; to: number } | null>(null);
  /** The note being written, kept (or, empty or gone, let go). */
  const keep = () => {
    const r = sel();
    const { [props.path]: _, ...rest } = gitDraftOf(props.id).notes ?? {};
    keepGitDraft(props.id, { notes: r && note().trim() ? { ...rest, [props.path]: { at: r.from, lines: chosen().map((x) => x.text), note: note() } } : rest });
  };
  // The note left on this file, on its lines: where they were, or the nearest place they are now.
  const restore = () => {
    const was = gitDraftOf(props.id).notes?.[props.path];
    if (!was) return;
    const list = rows();
    const here = (i: number) => was.lines.every((t, n) => list[i + n]?.text === t);
    const at = list.map((_, i) => i).filter(here).sort((a, b) => Math.abs(a - was.at) - Math.abs(b - was.at))[0];
    if (at === undefined) return;
    restored = true;
    anchor.set(at);
    sel.set({ from: at, to: at + was.lines.length - 1 });
    note.set(was.note);
  };
  /** The note's field has the keyboard. */
  const noteFocus = signal(false);
  // (A note brought back doesn't take the keyboard from where it is.)
  let restored = false;
  // Another agent or file, or the diff changed: the note's lines may be gone. A reload that brings
  // the same diff (each turn end reloads) keeps the note being written.
  let shown = "";
  let shownFile = "";
  effect(() => {
    const file = `${props.id}\0${props.path}`;
    const now = `${file}\0${props.diff}`;
    if (now !== shown) {
      if (!shown) untracked(restore);
      else {
        // The agent changed this file while a note on it is typed: the typing goes on.
        const typing = file === shownFile && untracked(() => !!sel() && noteFocus());
        sel.set(null);
        marked.set(null);
        // The cursor's line may be past this diff's end: start again from the top.
        cursor.set(-1);
        if (!typing) scroller?.scrollTo?.({ y: 0, animated: false });
        untracked(restore);
        // (A field that goes while it has the keyboard reports no blur.)
        if (!typing || !untracked(sel)) noteFocus.set(false);
        if (typing && untracked(sel)) restored = false;
        else if (typing && untracked(() => gitDraftOf(props.id).notes?.[props.path])) toast("The lines your note is about changed. It comes back if they do.", "hint");
      }
      shownFile = file;
      shown = now;
    }
  });
  const chosen = () => {
    const r = sel();
    return r ? rows().slice(r.from, r.to + 1) : [];
  };
  const shownRange = () => sel() ?? marked();
  const range = () => commentRange(chosen());
  const pick = (i: number, extend: boolean) => {
    if (extend && sel()) {
      const a = anchor();
      sel.set({ from: Math.min(a, i), to: Math.max(a, i) });
      keep();
    } else {
      restored = false;
      anchor.set(i);
      sel.set({ from: i, to: i });
      note.set("");
    }
  };
  let box: any;
  const cancel = () => {
    noteFocus.set(false);
    sel.set(null);
    keep();
    marked.set(null);
    // Back to the diff, where the keyboard was before the note.
    box?.focus?.();
  };
  // The keyboard's way through the diff: one Tab stop, ↑/↓ between lines (⇧ to take in more),
  // Return to write a note on them, as the gutter's + does for the pointer.
  const cursor = signal(-1);
  const keyFocus = signal(false);
  let scroller: any;
  const lineAt = (from: number, step: 1 | -1) => {
    const list = rows();
    for (let i = from; i >= 0 && i < list.length; i += step) if (list[i].kind !== "head") return i;
    return -1;
  };
  const moveTo = (i: number, extend: boolean) => {
    if (i < 0) return;
    const was = cursor();
    cursor.set(i);
    if (extend && sel()) pick(i, true);
    else if (extend) {
      // A range, from where the cursor was: Return writes its note.
      const a = marked() ? anchor() : was;
      if (!marked()) anchor.set(was);
      marked.set({ from: Math.min(a, i), to: Math.max(a, i) });
    } else marked.set(null);
    scroller?.scrollTo?.({ y: Math.max(0, i * 17 - 120), animated: false });
  };
  const onKey = (e: { key: string; modifiers: { shift: boolean; platform: boolean; alt: boolean; control: boolean } }) => {
    const m = e.modifiers;
    if (m.platform || m.alt || m.control) return;
    // No cursor yet, or one past a shorter diff's end: the first line.
    const none = cursor() < 0 || cursor() >= rows().length;
    const at = none ? lineAt(0, 1) : cursor();
    if (e.key === "ArrowDown") moveTo(none ? at : lineAt(at + 1, 1), m.shift);
    else if (e.key === "ArrowUp") moveTo(none ? at : lineAt(at - 1, -1), m.shift);
    else if (e.key === "Escape" && marked()) marked.set(null);
    else if ((e.key === "Enter" || e.key === " ") && at >= 0) {
      cursor.set(at);
      const r = marked();
      if (r) {
        marked.set(null);
        restored = false;
        sel.set(r);
        note.set("");
      } else pick(at, m.shift);
    }
  };
  // What VoiceOver reads as the cursor moves: "Line 12, added: …".
  const cursorText = () => {
    const r = rows()[cursor()];
    if (!r || r.kind === "head") return "";
    const what = r.kind === "add" ? "added" : r.kind === "del" ? "removed" : "unchanged";
    return `Line ${r.newNo ?? r.oldNo ?? ""}, ${what}: ${r.text.slice(1)}`;
  };
  const add = () => {
    const r = range();
    if (!r) return;
    noteFocus.set(false);
    props.onComment(commentText(props.path, r, note()));
    sel.set(null);
    note.set("");
    keep();
  };
  // Escape is taken only while a note is open and the keyboard is in it or on the diff: otherwise
  // it stays the find bar's, a menu's… (a note brought back stays when Escape is for something else).
  effect(() => {
    if (sel() && (noteFocus() || keyFocus())) return keymap.bind({ escape: cancel }, { when: "always" });
  });
  const label = () => {
    const r = range();
    if (!r) return "";
    const n = r.start === r.end ? `line ${r.start}` : `lines ${r.start}–${r.end}`;
    return r.removed ? `Comment on removed ${n}` : `Comment on ${n}`;
  };
  return (
    <View
      focusable
      role="group"
      accessibilityLabel={`Changes in ${props.path}`}
      accessibilityHint="Up and Down move between lines. Shift-Up and Shift-Down choose more. Return writes a note."
      accessibilityValue={{ text: cursorText() }}
      ref={(r: any) => (box = r)}
      onFocus={() => {
        keyFocus.set(true);
        if (cursor() < 0) cursor.set(lineAt(0, 1));
      }}
      onBlur={() => keyFocus.set(false)}
      onKeyDown={onKey}
      // Focus shows on the cursor's row, as a Mac list shows it: no ring around the panel.
      class="min-h-0 shrink overflow-hidden rounded-[8px] border border-line bg-code"
    >
      <Scroll wheelLineHeight={WHEEL_LINE} ref={(r: any) => (scroller = r)} class="min-h-0 shrink" contentClass="py-1">
        <Each of={rows()} key="index">
          {(row, i) => (
            <>
              <DiffLine
                row={row()}
                chosen={!!shownRange() && i() >= shownRange()!.from && i() <= shownRange()!.to}
                cursor={keyFocus() && cursor() === i()}
                first={i() === 0}
                onPick={(extend) => {
                  cursor.set(i());
                  pick(i(), extend);
                }}
              />
              <If when={sel()?.to === i()}>
                <View class="mx-2 my-1.5 gap-1.5 rounded-[8px] border border-border bg-card p-2 shadow-sm">
                  <Text class="text-[11px] font-medium text-muted-foreground">{label()}</Text>
                  <Input
                    value={note()}
                    onChange={({ value }) => (note.set(value), keep())}
                    onSubmit={add}
                    onFocus={() => noteFocus.set(true)}
                    onBlur={() => noteFocus.set(false)}
                    submitBehavior="submit"
                    multiline
                    autoFocus={!restored}
                    placeholder="What should the agent change here?"
                    accessibilityLabel={label().replace(/^Comment on/, "Note on")}
                    class="max-h-[120px] min-h-[44px] rounded-[6px] border border-input bg-background px-2 py-1.5 text-[12px] leading-[17px] text-foreground focus:outline-2 focus:outline-ring"
                  />
                  <View class="flex-row items-center gap-1.5">
                    <Text class="flex-1 text-[10px] text-faint">⇧-click + for more lines</Text>
                    <Button label="Cancel" size="small" onPress={cancel} />
                    <Button label="Add to Message" size="small" variant="prominent" onPress={add} />
                  </View>
                </View>
              </If>
            </>
          )}
        </Each>
      </Scroll>
    </View>
  );
}

function DiffLine(props: { row: DiffRow; chosen: boolean; cursor?: boolean; first: boolean; onPick: (extend: boolean) => void }) {
  const r = () => props.row;
  const no = () => r().newNo ?? r().oldNo;
  // The first hunk's header repeats the file; later ones mark a gap. Rows are kept by index, so
  // another file can turn a header into a line here: the kind is read live, not once.
  const head = (
    <View class={`flex-row px-2.5 ${props.first ? "h-0 overflow-hidden" : "pt-1"}`}>
      <Text class="select-text font-mono text-[12px] leading-[17px] text-muted-foreground">{r().text.replace(/^@@[^@]*@@ ?/, "") || "⋯"}</Text>
    </View>
  );
  return (
    <If when={r().kind !== "head"} else={head}>
      <View
        class={`group flex-row items-start ${r().kind === "add" ? "bg-diff-add" : r().kind === "del" ? "bg-diff-del" : props.chosen ? "bg-selection" : ""}`}
      >
        {/* Chosen lines keep their tint, marked by a bar at the gutter's edge. */}
        <View class={`self-stretch ${props.cursor ? "w-[3px] bg-primary" : props.chosen ? "w-[2px] bg-primary" : "w-[2px]"}`} />
        {/* The pointer's way in: the keyboard's is the diff itself (one Tab stop, ↑/↓). */}
        <View
          role="button"
          focusable={false}
          onPress={(e) => props.onPick(!!e?.modifiers?.shift)}
          accessibilityLabel={`Comment on line ${no() ?? ""}`}
          class={`h-[17px] w-[32px] flex-row items-center justify-end gap-0.5 rounded-[3px] pr-1.5 ${props.cursor ? "bg-primary/30" : ""}`}
        >
          <Text class={`font-mono text-[10px] leading-[17px] text-faint group-hover:hidden ${props.chosen ? "hidden" : ""}`} style={{ fontVariant: ["tabular-nums"] }}>
            {no() != null ? String(no()) : ""}
          </Text>
          <View class={`h-[14px] w-[14px] items-center justify-center rounded-[4px] bg-primary ${props.chosen ? "flex" : "hidden group-hover:flex"}`}>
            <Icon name="plus" size={10} weight={2.2} tint={tint("primary-foreground")} />
          </View>
        </View>
        {/* The sign in its own column: a wrapped line continues under the code, not the sign. */}
        <Text class={`w-[12px] shrink-0 font-mono text-[12px] leading-[17px] ${r().kind === "add" ? "text-success" : "text-destructive"}`}>
          {r().kind === "add" || r().kind === "del" ? r().text[0] : ""}
        </Text>
        <Text class="min-w-0 flex-1 select-text pr-2.5 font-mono text-[12px] leading-[17px] text-foreground">{r().text.slice(1)}</Text>
      </View>
    </If>
  );
}
