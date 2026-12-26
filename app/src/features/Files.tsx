// The Files pane: the agent's project as a tree (git's files, untracked ones too, ignored ones
// not), and one file at a time, read-only. The core reads them where the agent runs, so an agent on
// another machine shows that machine's files.
import { Clipboard, computed, effect, openUrl, Scroll, signal, Text, untracked, View } from "nsh";
import { WHEEL_LINE } from "../ui/motion";
import { Dialog, Input, TextView } from "nsh/base";
import { Menu, windowState } from "nsh/desktop";
import { linkedFile } from "../lib/filelinks";
import { matchFiles, mentionText } from "../lib/mentions";
import { openLinkedFile, agentById, capsOf, closeFileSheet, isSidebarShown, sidebarWidth, draftOf, errorText, fileErrorText, fileSheet, isRemote, machineName, turnTick, filesError, filesOf, focusComposer, openProjectFile, readProjectFile, refreshFiles, setDraft, toast, toggleFiles, showProjectFile, type FileText } from "../store";
import { openPage } from "../lib/web";
import { Button, IconButton } from "../ui/Button";
import { PickIcon, type PickItem } from "../ui/PickMenu";
import { Icon } from "../ui/Icon";
import { Spinner } from "../ui/Status";
import { tint } from "../ui/theme";
import { TopFade } from "../ui/TopFade";
import { PaneResizer, shownPaneWidth } from "../ui/PaneResizer";
import { markdownClasses } from "../ui/markdown";
import { Segmented } from "../ui/Segmented";

/** A web page of the project: the browser pane shows it. */
const isPagePath = (path: string) => /\.html?$/i.test(path);
/** A Markdown file: shown as it reads, its source a switch away. */
export const isMarkdownPath = (path: string) => /\.(md|markdown|mdx)$/i.test(path);

/** Where a link in a Markdown file points in the project, from that file's folder ("" if outside it). */
export function linkedPath(from: string, href: string): string {
  const target = href.split("#")[0]!.split("?")[0]!;
  if (!target || /^[a-z][a-z0-9+.-]*:/i.test(target)) return "";
  const parts = target.startsWith("/") ? [] : from.split("/").slice(0, -1);
  for (const seg of target.replace(/^\/+/, "").split("/")) {
    if (seg === "..") {
      // (Above where it starts: the machine's to work out.)
      if (["", "~", "..", undefined].includes(parts.at(-1))) return "";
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
  const fileItems = (path: string): PickItem[] => [
    { label: "Add to Message", icon: "compose", onSelect: () => mention(path) },
    ...(isPagePath(path) ? [{ label: "Open Page", icon: "browser" as const, onSelect: () => void openPage(props.id, { path }) }] : []),
    // A remote agent's files are on its machine: no editor here can open them.
    ...(capsOf(props.id).openIn ? [{ label: "Open in Editor", icon: "reveal" as const, onSelect: () => openProjectFile(props.id, path) }] : []),
    { label: "Copy Path", icon: "copy", onSelect: () => void Clipboard.writeText(path).then(() => toast("Copied the path"), () => {}) },
  ];

  return (
    <View
      role="region"
      accessibilityLabel="Files"
      class="h-full bg-background"
      style={{ width: shownPaneWidth("files") }}
    >
      <PaneResizer pane="files" label="Files width" />
      <View class="flex-row items-center gap-2 px-3 pb-2 pt-2.5">
        <View class="h-[26px] min-w-0 flex-1 flex-row items-center gap-1.5 rounded-[7px] bg-selection px-2">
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
        <TopFade low />
        <Scroll wheelLineHeight={WHEEL_LINE} class={`${chosen() ? "max-h-[42%]" : "flex-1"} shrink-0`} contentClass="py-1.5" role="tree" accessibilityLabel="Project files">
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
                  onContextMenu={(e) => !r().dir && Menu.popup(fileItems(r().path).map(({ label, onSelect }) => ({ label, onSelect })), e.pagePosition)}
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
          <View class="mx-3 h-px shrink-0 bg-line" />
          <View class="min-h-0 flex-1">
            <View class="flex-row items-center gap-2 px-3 pb-1.5 pt-2">
              <Text class="min-w-0 flex-1 text-[11px] text-muted-foreground" style={{ numberOfLines: 1 }}>
                {`${chosen()}${shown()?.path === chosen() ? ` · ${sizeText(shown()!.size)}` : ""}`}
              </Text>
              <If when={loading()}>
                <Spinner size={11} />
              </If>
              <PickIcon icon="more" label="More" size="small" width={200} items={() => (chosen() ? fileItems(chosen()!) : [])} />
              <IconButton icon="close" label="Close File" size="small" tone="muted" onPress={() => chosen.set(null)} />
            </View>
            {/* On a line of their own: beside them a narrow pane had no room for the name. */}
            <View class="flex-row items-center gap-2 px-3 pb-1.5">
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
                <Scroll wheelLineHeight={WHEEL_LINE} class="min-h-0 flex-1" contentClass="px-3 pb-4 pt-2">
                  <TextView markdown={shown()?.text ?? ""} selectable links="report" onLinkPress={onMarkdownLink} classes={markdownClasses("text-[13px] leading-[20px]", { compact: true })} />
                  <If when={shown()?.truncated}>
                    <Text class="pt-3 text-[11px] text-muted-foreground">{`Showing the first ${sizeText(shown()!.text!.length)}.`}</Text>
                  </If>
                </Scroll>
              </If>
              <If when={!rendered()}>
                <Scroll wheelLineHeight={WHEEL_LINE} class="min-h-0 flex-1" contentClass="pb-3">
                  <View class="flex-row">
                    <Text class="w-[44px] shrink-0 select-none pr-2 text-right font-mono text-[11px] leading-[17px] text-faint" style={{ fontVariant: ["tabular-nums"] }}>
                      {numbers()}
                    </Text>
                    <Scroll wheelLineHeight={WHEEL_LINE} horizontal class="min-w-0 flex-1" contentClass="pr-3">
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

// ---- the file viewer: a file the agent's reply names, opened over the window ---------------------
const LINE_H = 17;

/** A file in a sheet over the window (a reply's file link, ⌘K's files): Markdown rendered
 * with its source a switch away, other text with line numbers, scrolled to the line named. The
 * file is read through the core, so a remote agent's file shows the same. */
export function FileSheet() {
  const f = () => fileSheet();
  const shown = signal<FileText | null>(null);
  const error = signal<string | null>(null);
  const source = signal(false);
  let scroll: { scrollTo(o: { y: number; animated?: boolean }): void } | undefined;
  let seq = 0;
  effect(() => {
    const at = f();
    const my = ++seq;
    untracked(() => {
      shown.set(null);
      error.set(null);
      source.set(false);
    });
    if (!at) return;
    (at.read ? Promise.resolve(at.read) : readProjectFile(at.id, at.path)).then(
      (r) => {
        if (my !== seq) return;
        shown.set(r);
        // The line named: a few lines of context above it.
        if (at.line && !isMarkdownPath(at.path)) queueMicrotask(() => scroll?.scrollTo({ y: Math.max(0, (at.line! - 4) * LINE_H), animated: false }));
      },
      (e) => my === seq && error.set(fileErrorText(e, at.id)),
    );
  });
  const rendered = () => isMarkdownPath(f()?.path ?? "") && !source();
  const lines = () => (shown()?.text ?? "").replace(/\n$/, "").split("\n");
  const cut = () => lines().length > VIEW_LINES;
  const body = () => (cut() ? lines().slice(0, VIEW_LINES) : lines());
  const numbers = () => body().map((_, i) => String(i + 1)).join("\n");
  const remote = () => isRemote(agentById(f()?.id ?? ""));
  const name = () => (f()?.path ?? "").slice((f()?.path ?? "").lastIndexOf("/") + 1);
  const where = () => {
    const p = f()?.path ?? "";
    const all = p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "";
    // Cut in its middle: the folder it is in says the most.
    const dir = all.length > 64 ? `${all.slice(0, 20)}…${all.slice(-43)}` : all;
    const m = remote() ? machineName(agentById(f()!.id)?.machine) : "";
    return [dir, m].filter(Boolean).join(" · ");
  };
  const onMarkdownLink = ({ url }: { url: string }) => {
    if (/^(https?|mailto):/i.test(url)) return void openUrl(url);
    const at = f();
    if (!at || url.startsWith("#")) return;
    // Written in full: the project's ("/docs/a.md"), or the disk's. Else from the file's own folder.
    const link = linkedFile(url.replace(/\?[^#]*/, ""));
    if (!link) return;
    if (/^[~/]/.test(link.path)) {
      const to = linkedPath(at.path, url);
      return void ((filesOf(at.id) ?? []).includes(to) ? showProjectFile(at.id, to, link.line) : openLinkedFile(at.id, url));
    }
    const to = linkedPath(at.path, link.path.split("/").map(encodeURIComponent).join("/"));
    const dir = at.path.includes("/") ? at.path.slice(0, at.path.lastIndexOf("/") + 1) : "";
    // ("": it leads above the project.)
    showProjectFile(at.id, to || `${dir}${link.path}`, link.line);
  };
  const more = (): PickItem[] => {
    const at = f();
    if (!at) return [];
    return [
      ...(capsOf(at.id).openIn ? [{ label: "Open in Editor", icon: "reveal" as const, onSelect: () => openProjectFile(at.id, at.path, at.line) }] : []),
      { label: "Copy Path", icon: "copy", onSelect: () => void Clipboard.writeText(at.path).then(() => toast("Copied the path"), () => {}) },
    ];
  };
  // Centred on the chat's area, not the window: the sidebar's width is left out.
  const box = () => {
    const win = windowState()?.contentBounds.size ?? { width: 1200, height: 820 };
    const left = isSidebarShown() ? sidebarWidth() : 0;
    const room = Math.max(320, win.width - left);
    const width = Math.min(860, Math.round(room * 0.92));
    return { width, height: Math.max(320, win.height - 96), marginLeft: left + Math.round((room - width) / 2) };
  };
  return (
    <Dialog
      open={!!f()}
      onOpenChange={(e) => !e.open && closeFileSheet()}
      closeOnEscape
      accessibilityLabel={`File ${f()?.path ?? ""}`}
      animation="fade"
      style={box()}
      class="my-auto overflow-hidden rounded-[14px] border border-border bg-background shadow-2xl"
    >
      <View class="h-[46px] flex-row items-center gap-2 border-b border-line pl-4 pr-2">
        <Icon name={remote() ? "globe" : "doc"} size={13} tint={tint("faint")} />
        <Text role="header" class="shrink text-[13px] font-medium text-foreground" style={{ numberOfLines: 1 }}>
          {name()}
        </Text>
        <Text class="min-w-0 flex-1 text-[12px] text-faint" style={{ numberOfLines: 1 }}>
          {where()}
        </Text>
        <If when={!shown() && !error()}>
          <Spinner size={11} />
        </If>
        <If when={isMarkdownPath(f()?.path ?? "")}>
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
        {/* (Of the project only: a page's scripts can read what is served beside it.) */}
        <If when={isPagePath(f()?.path ?? "") && !/^[~/]|^\.\.\//.test(f()!.path)}>
          <Button
            label="Open Page"
            size="small"
            onPress={() => {
              const at = f()!;
              closeFileSheet();
              void openPage(at.id, { path: at.path });
            }}
          />
        </If>
        <PickIcon icon="more" label="File Actions" size="small" width={200} items={more} />
        <IconButton icon="close" label="Close File" size="small" tone="muted" onPress={closeFileSheet} />
      </View>
      <If
        when={shown()?.text !== undefined}
        else={
          <Text class="px-4 py-3 text-[12px] text-muted-foreground">
            {error() ?? (shown()?.binary ? "A binary file: nothing to show as text." : "Loading…")}
          </Text>
        }
      >
        <If when={rendered()}>
          <Scroll wheelLineHeight={WHEEL_LINE} class="min-h-0 flex-1" contentClass="px-6 pb-6 pt-3">
            <TextView markdown={shown()?.text ?? ""} selectable links="report" onLinkPress={onMarkdownLink} classes={markdownClasses("text-[14px] leading-[22px]")} />
          </Scroll>
        </If>
        <If when={!rendered()}>
          <Scroll wheelLineHeight={WHEEL_LINE} class="min-h-0 flex-1" contentClass="pb-4 pt-2" ref={(r: any) => (scroll = r)}>
            <View class="flex-row">
              <Text class="w-[52px] shrink-0 select-none pr-3 text-right font-mono text-[11px] text-faint" style={{ lineHeight: LINE_H, fontVariant: ["tabular-nums"] }}>
                {numbers()}
              </Text>
              <Scroll wheelLineHeight={WHEEL_LINE} horizontal class="min-w-0 flex-1" contentClass="pr-4">
                <Text class="select-text font-mono text-[12px] text-foreground" style={{ lineHeight: LINE_H }}>{body().join("\n")}</Text>
              </Scroll>
            </View>
          </Scroll>
        </If>
        <If when={cut() || shown()?.truncated}>
          <Text class="border-t border-line px-4 py-1.5 text-[11px] text-muted-foreground">
            {cut() ? `Showing the first ${VIEW_LINES.toLocaleString()} lines.` : `Showing the first ${sizeText(shown()!.text!.length)}.`}
          </Text>
        </If>
      </If>
    </Dialog>
  );
}
