// The Files pane: the agent's project as a tree (git's files, untracked ones too, ignored ones
// not), and one file at a time, read-only. The core reads them where the agent runs, so an agent on
// another machine shows that machine's files.
import { Clipboard, computed, effect, openUrl, Scroll, signal, Text, untracked, View } from "nsh";
import { Input, TextView } from "nsh/base";
import { Menu } from "nsh/desktop";
import { matchFiles, mentionText } from "../lib/mentions";
import { agentById, capsOf, draftOf, errorText, turnTick, filesError, filesOf, focusComposer, openProjectFile, readProjectFile, refreshFiles, setDraft, toast, toggleFiles, type FileText } from "../store";
import { Button, IconButton } from "../ui/Button";
import { Icon } from "../ui/Icon";
import { Spinner } from "../ui/Status";
import { tint } from "../ui/theme";
import { PaneResizer, shownPaneWidth } from "../ui/PaneResizer";
import { markdownClasses } from "../ui/markdown";
import { Segmented } from "../ui/Segmented";

/** A Markdown file: shown as it reads, its source a switch away. */
export const isMarkdownPath = (path: string) => /\.(md|markdown|mdx)$/i.test(path);

/** Where a link in a Markdown file points in the project, from that file's folder ("" if outside it). */
export function linkedPath(from: string, href: string): string {
  const target = href.split("#")[0]!.split("?")[0]!;
  if (!target || /^[a-z][a-z0-9+.-]*:/i.test(target)) return "";
  const parts = target.startsWith("/") ? [] : from.split("/").slice(0, -1);
  for (const seg of target.replace(/^\/+/, "").split("/")) {
    if (seg === "..") {
      if (!parts.length) return "";
      parts.pop();
    } else if (seg && seg !== ".") {
      // A literal "%" ("100%-done.md") isn't an escape: kept as written.
      let name = seg;
      try {
        name = decodeURIComponent(seg);
      } catch {}
      parts.push(name);
    }
  }
  return parts.join("/");
}

/** The most lines the viewer draws; the rest is a click away in the editor (or the terminal). */
export const VIEW_LINES = 5_000;

export interface TreeRow {
  path: string;
  name: string;
  depth: number;
  dir: boolean;
}

/** Each folder's subfolders and files, from the flat list. */
export function folderIndex(files: readonly string[]): Map<string, { dirs: string[]; files: string[] }> {
  const index = new Map<string, { dirs: Set<string>; files: string[] }>();
  const at = (dir: string) => {
    let e = index.get(dir);
    if (!e) index.set(dir, (e = { dirs: new Set(), files: [] }));
    return e;
  };
  at("");
  for (const f of files) {
    const parts = f.split("/");
    let parent = "";
    for (let i = 0; i < parts.length - 1; i++) {
      const dir = parent ? `${parent}/${parts[i]}` : parts[i];
      at(parent).dirs.add(dir);
      parent = dir;
    }
    at(parent).files.push(f);
  }
  const byName = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: "base", numeric: true });
  const out = new Map<string, { dirs: string[]; files: string[] }>();
  for (const [dir, e] of index) out.set(dir, { dirs: [...e.dirs].sort(byName), files: e.files.sort(byName) });
  return out;
}

/** The rows a tree shows: folders first, a folder's contents only while it is open. */
export function treeRows(index: Map<string, { dirs: string[]; files: string[] }>, open: ReadonlySet<string>): TreeRow[] {
  const rows: TreeRow[] = [];
  const name = (p: string) => p.slice(p.lastIndexOf("/") + 1);
  const visit = (dir: string, depth: number) => {
    const e = index.get(dir);
    if (!e) return;
    for (const d of e.dirs) {
      rows.push({ path: d, name: name(d), depth, dir: true });
      if (open.has(d)) visit(d, depth + 1);
    }
    for (const f of e.files) rows.push({ path: f, name: name(f), depth, dir: false });
  };
  visit("", 0);
  return rows;
}

const sizeText = (n: number) => (n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);

export function FilesPanel(props: { id: string }) {
  const a = () => agentById(props.id);
  const all = () => filesOf(props.id);
  const index = computed(() => folderIndex(all() ?? []));
  const query = signal("");
  const open = signal<ReadonlySet<string>>(new Set());
  const chosen = signal<string | null>(null);
  const shown = signal<FileText | null>(null);
  const loading = signal(false);
  const error = signal<string | null>(null);

  const rows = (): TreeRow[] => {
    const q = query().trim();
    if (!q) return treeRows(index(), open());
    return matchFiles(q, all() ?? [], 200).map((p) => ({ path: p, name: p.slice(p.lastIndexOf("/") + 1), depth: 0, dir: false }));
  };
  const toggleDir = (dir: string) =>
    open.update((s) => {
      const next = new Set(s);
      if (next.has(dir)) next.delete(dir);
      else next.add(dir);
      return next;
    });

  // Another agent in the same pane: its own project, from the top.
  let was = props.id;
  effect(() => {
    if (props.id === was) return;
    was = props.id;
    untracked(() => {
      seq++;
      chosen.set(null);
      shown.set(null);
      error.set(null);
      query.set("");
      open.set(new Set());
    });
  });

  let seq = 0;
  const load = async (path: string) => {
    const my = ++seq;
    loading.set(true);
    try {
      const r = await readProjectFile(props.id, path);
      if (my !== seq) return;
      shown.set(r);
      error.set(null);
    } catch (e) {
      if (my !== seq) return;
      shown.set(null);
      error.set(errorText(e, props.id));
    } finally {
      if (my === seq) loading.set(false);
    }
  };
  // The chosen file, and again when a turn ends (the agent may have changed it). Only those: the
  // agent's other updates (many a second while it works) don't read it again.
  const turnNo = computed(() => a()?.turn);
  const working = computed(() => a()?.state === "working");
  effect(() => {
    const p = chosen();
    turnNo();
    working();
    // And when its machine comes back (the store bumps the tick).
    turnTick(props.id);
    if (p) untracked(() => void load(p));
  });
  const refresh = () => {
    refreshFiles(props.id);
    const p = chosen();
    if (p) void load(p);
  };

  // The tree from the keyboard: ↑/↓ between rows, → opens a folder (or goes into it), ← closes it
  // (or goes up to its folder).
  const rowKey = (r: TreeRow) => `${r.dir ? "d" : "f"}:${r.path}`;
  const rowRefs = new Map<string, any>();
  const focusRow = (r: TreeRow | undefined) => r && rowRefs.get(rowKey(r))?.focus?.();
  const onRowKey = (r: TreeRow, e: { key: string; modifiers: { shift: boolean; platform: boolean; alt: boolean; control: boolean } }) => {
    const m = e.modifiers;
    if (m.platform || m.alt || m.control) return;
    const list = rows();
    const i = list.findIndex((x) => rowKey(x) === rowKey(r));
    if (e.key === "ArrowDown") focusRow(list[i + 1]);
    else if (e.key === "ArrowUp") focusRow(list[i - 1]);
    else if (e.key === "ArrowRight" && r.dir) {
      if (!open().has(r.path)) toggleDir(r.path);
      else if (list[i + 1]?.depth > r.depth) focusRow(list[i + 1]);
    } else if (e.key === "ArrowLeft") {
      if (r.dir && open().has(r.path)) toggleDir(r.path);
      else if (r.depth > 0) {
        const up = r.path.slice(0, r.path.lastIndexOf("/"));
        focusRow(list.find((x) => x.dir && x.path === up));
      }
    }
  };

  // A Markdown file reads rendered; its source is a switch away (kept while other files open).
  const source = signal(false);
  const rendered = () => isMarkdownPath(chosen() ?? "") && !source();
  const onMarkdownLink = ({ url }: { url: string }) => {
    if (/^(https?|mailto):/i.test(url)) return void openUrl(url);
    const to = linkedPath(chosen() ?? "", url);
    if (to && (all() ?? []).includes(to)) chosen.set(to);
  };
  const lines = () => (shown()?.text ?? "").replace(/\n$/, "").split("\n");
  const cut = () => lines().length > VIEW_LINES;
  const body = () => (cut() ? lines().slice(0, VIEW_LINES) : lines());
  const numbers = () => body().map((_, i) => String(i + 1)).join("\n");

  const mention = (path: string) => {
    const x = a();
    if (!x) return;
    const draft = draftOf(props.id);
    setDraft(props.id, `${draft}${draft && !/\s$/.test(draft) ? " " : ""}${mentionText(x.provider, path)} `);
    focusComposer();
  };
  const fileMenu = (path: string, at?: { x: number; y: number }) =>
    Menu.popup(
      [
        { label: "Add to Message", onSelect: () => mention(path) },
        // A remote agent's files are on its machine: no editor here can open them.
        ...(capsOf(props.id).openIn ? [{ label: "Open in Editor", onSelect: () => openProjectFile(props.id, path) }] : []),
        { label: "Copy Path", onSelect: () => Clipboard.writeText(path).then(() => toast("Copied the path"), () => {}) },
      ],
      at,
    );

  return (
    <View
      role="region"
      accessibilityLabel="Files"
      class="h-full border-l border-sidebar-border bg-sidebar"
      style={{ width: shownPaneWidth("files") }}
      macos={{ backdrop: { material: "sidebar", blending: "behindWindow" } }}
    >
      <PaneResizer pane="files" label="Files width" />
      <View class="flex-row items-center gap-2 border-b border-line px-3 pb-2.5 pt-2.5">
        <View class="h-[26px] min-w-0 flex-1 flex-row items-center gap-1.5 rounded-[7px] bg-field px-2">
          <Icon name="search" size={12} tint={tint("muted-foreground")} />
          <Input
            value={query()}
            onChange={({ value }) => query.set(value)}
            placeholder={all() ? `Filter ${all()!.length.toLocaleString()} files` : "Filter files"}
            accessibilityLabel="Filter files"
            class="min-w-0 flex-1 text-[12px] text-foreground"
          />
        </View>
        <IconButton icon="refresh" label="Refresh" size="small" tone="muted" onPress={refresh} />
        <IconButton icon="close" label="Hide Files" size="small" tone="muted" onPress={() => toggleFiles(false)} />
      </View>
      <If
        when={all()}
        else={
          <View class="flex-1 items-center justify-center gap-2 px-6 pb-10">
            <If when={!filesError(props.id)}>
              <Spinner size={14} />
            </If>
            <Text class="text-center text-[12px] text-muted-foreground">{filesError(props.id) ?? "Loading files…"}</Text>
          </View>
        }
      >
        <Scroll class={`${chosen() ? "max-h-[42%]" : "flex-1"} shrink-0 border-b border-line`} contentClass="py-1.5" role="tree" accessibilityLabel="Project files">
          <If when={rows().length > 0} else={<Text class="px-4 py-3 text-[12px] text-muted-foreground">{query().trim() ? "No files match." : "No files."}</Text>}>
            <Each of={rows()} key={rowKey}>
              {(r) => (
                <View
                  role="treeitem"
                  focusable
                  ref={(el: any) => el && rowRefs.set(rowKey(r()), el)}
                  onKeyDown={(e) => onRowKey(r(), e)}
                  accessibilityLabel={r().dir ? `${r().name}, folder` : query().trim() ? r().path : r().name}
                  accessibilityState={r().dir ? { expanded: open().has(r().path) } : { selected: chosen() === r().path }}
                  onPress={() => (r().dir ? toggleDir(r().path) : chosen.set(r().path))}
                  onContextMenu={(e) => !r().dir && fileMenu(r().path, e.pagePosition)}
                  class={`mx-1.5 h-[24px] flex-row items-center gap-1.5 rounded-[5px] pr-2 ${!r().dir && chosen() === r().path ? "bg-selection" : "hover:bg-hover"} focus-visible:outline-2 focus-visible:outline-ring`}
                  style={{ paddingLeft: 6 + r().depth * 14 }}
                >
                  <View class="w-[10px] items-center">
                    <If when={r().dir}>
                      <Icon name={open().has(r().path) ? "chevron-down" : "chevron-right"} size={9} tint={tint("muted-foreground")} />
                    </If>
                  </View>
                  <Icon name={r().dir ? "folder" : "doc"} size={13} tint={tint("muted-foreground")} />
                  <Text class={`min-w-0 shrink text-[12px] text-foreground ${query().trim() ? "" : "flex-1"}`} style={{ numberOfLines: 1 }}>
                    {r().name}
                  </Text>
                  {/* Filtered, a file's folder says where it is. */}
                  <If when={query().trim() && r().path.includes("/")}>
                    <Text class="min-w-0 flex-1 text-[11px] text-muted-foreground" style={{ numberOfLines: 1 }}>
                      {r().path.slice(0, r().path.lastIndexOf("/"))}
                    </Text>
                  </If>
                </View>
              )}
            </Each>
          </If>
        </Scroll>
        <If when={chosen()}>
          <View class="min-h-0 flex-1">
            <View class="flex-row items-center gap-2 px-3 pb-1.5 pt-2">
              <Text class="min-w-0 flex-1 text-[11px] text-muted-foreground" style={{ numberOfLines: 1 }}>
                {`${chosen()}${shown()?.path === chosen() ? ` · ${sizeText(shown()!.size)}` : ""}`}
              </Text>
              <If when={loading()}>
                <Spinner size={11} />
              </If>
              <If when={isMarkdownPath(chosen() ?? "")}>
                <Segmented
                  label="Show"
                  value={source() ? "source" : "preview"}
                  onChange={(v) => source.set(v === "source")}
                  options={[
                    { value: "preview", label: "Preview" },
                    { value: "source", label: "Source" },
                  ]}
                />
              </If>
              <Button label="Add to Message" size="small" onPress={() => mention(chosen()!)} />
              <IconButton icon="more" label="More" size="small" tone="muted" onPress={(e?: { pagePosition?: { x: number; y: number } }) => fileMenu(chosen()!, e?.pagePosition)} />
              <IconButton icon="close" label="Close File" size="small" tone="muted" onPress={() => chosen.set(null)} />
            </View>
            <If
              when={shown()?.path === chosen() && shown()?.text !== undefined}
              else={
                <Text class="px-3 py-2 text-[12px] text-muted-foreground">
                  {error() ?? (shown()?.binary ? "A binary file: nothing to show as text." : "Loading…")}
                </Text>
              }
            >
              <If when={rendered()}>
                <Scroll class="min-h-0 flex-1" contentClass="px-4 pb-4 pt-2">
                  <TextView markdown={shown()?.text ?? ""} selectable links="report" onLinkPress={onMarkdownLink} classes={markdownClasses("text-[13px] leading-[20px]", { compact: true })} />
                  <If when={shown()?.truncated}>
                    <Text class="pt-3 text-[11px] text-muted-foreground">{`Showing the first ${sizeText(shown()!.text!.length)}.`}</Text>
                  </If>
                </Scroll>
              </If>
              <If when={!rendered()}>
                <Scroll class="min-h-0 flex-1" contentClass="pb-3">
                  <View class="flex-row">
                    <Text class="w-[44px] shrink-0 select-none pr-2 text-right font-mono text-[11px] leading-[17px] text-faint" style={{ fontVariant: ["tabular-nums"] }}>
                      {numbers()}
                    </Text>
                    <Scroll horizontal class="min-w-0 flex-1" contentClass="pr-3">
                      <Text class="select-text font-mono text-[12px] leading-[17px] text-foreground">{body().join("\n")}</Text>
                    </Scroll>
                  </View>
                  <If when={cut() || shown()?.truncated}>
                    <Text class="px-3 pt-2 text-[11px] text-muted-foreground">
                      {cut() ? `Showing the first ${VIEW_LINES.toLocaleString()} lines.` : `Showing the first ${sizeText(shown()!.text!.length)}.`}
                    </Text>
                  </If>
                </Scroll>
              </If>
            </If>
          </View>
        </If>
      </If>
    </View>
  );
}
