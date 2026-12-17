// The chat projection of one live CLI: the transcript as messages, tool rows
// and notes, newest at the bottom.
import { Clipboard, computed, createMotion, effect, Image, keymap, List, Scroll, signal, Text, View, type JSX, type ListRef } from "nsh";
import { Menu, type MenuItem } from "nsh/desktop";
import { Input, TextView } from "nsh/base";
import type { ChatItem } from "../lib/core";
import { firstLine, messageTime } from "../lib/format";
import { codeSpans } from "./Composer";
import { agentById, chatOf, closeFind, fullOutputOf, loadFullOutput, openFile, revealInFinder, findRequests, findStep, findText, isFindOpen, lastFindDirection, queuedOf, setFindText, setScrolled, toast } from "../store";
import { Button, IconButton } from "../ui/Button";
import { Presence } from "../ui/Presence";
import { Icon, ProviderMark } from "../ui/Icon";
import { dur, reduced, settle } from "../ui/motion";
import { Spinner } from "../ui/Status";
import { tint } from "../ui/theme";

// Expanded tool / thinking rows, keyed by item id (cells are recycled).
const expanded = signal<Record<string, boolean>>({});
const toggle = (id: string) => expanded.update((e) => ({ ...e, [id]: !e[id] }));

// Rows that already played their entrance; the first snapshot never animates.
const entered = new Set<string>();

function Enter(props: { id: string; children: JSX.Element }) {
  const fresh = !entered.has(props.id);
  entered.add(props.id);
  const m = createMotion(fresh && !reduced() ? { initial: { opacity: 0, translateY: 6 } } : undefined);
  if (fresh && !reduced()) m.play({ keyframes: { opacity: [0, 1], translateY: [6, 0] }, duration: dur.base, easing: settle });
  return <View style={m.style}>{props.children}</View>;
}


/** Copies text, with a toast so the copy is seen. */
function copy(text: string, what: string) {
  Clipboard.writeText(text)
    .then(() => toast(`${what} copied`))
    .catch(() => toast(`Couldn't copy the ${what.toLowerCase()}`, "error"));
}

/** A native context menu of copy actions (empty entries are left out). A text may be loaded
 * when chosen (a tool's whole output). */
function copyMenu(items: Array<[label: string, text: string | undefined | (() => Promise<string | undefined>), what: string]>) {
  return (e: { pagePosition: { x: number; y: number } }) => {
    const menu: MenuItem[] = items
      .filter(([, t]) => !!t)
      .map(([label, t, what]) => ({
        label,
        onSelect: () => (typeof t === "function" ? t().then((x) => x && copy(x, what)) : copy(t!, what)),
      }));
    if (menu.length) Menu.popup(menu, e.pagePosition);
  };
}

/** The reading column shared by the chat and the composer area under it. */
export const COLUMN = "w-full max-w-[780px] self-center px-7";

/** Text with `backtick` spans in mono, the backticks dropped; fenced blocks stay as typed. */
function InlineCode(props: { text: string; find?: RowFind }) {
  // Pieces of the shown text: code or not, a find match or not (and the current one).
  const pieces = () => {
    const out: { text: string; code: boolean; mark: 0 | 1 | 2 }[] = [];
    const ranges = props.find?.ranges ?? [];
    let at = 0;
    for (const span of userSpans(props.text)) {
      const end = at + span.text.length;
      let cut = at;
      ranges.forEach((r, i) => {
        const a = Math.max(r.start, at);
        const b = Math.min(r.end, end);
        if (a >= b) return;
        if (a > cut) out.push({ text: span.text.slice(cut - at, a - at), code: span.code, mark: 0 });
        out.push({ text: span.text.slice(a - at, b - at), code: span.code, mark: i === props.find!.current ? 2 : 1 });
        cut = b;
      });
      if (cut < end) out.push({ text: span.text.slice(cut - at), code: span.code, mark: 0 });
      at = end;
    }
    return out;
  };
  return (
    <Each of={pieces()} key="index">
      {(p) => (
        <Text
          class={[
            p().code ? "font-mono text-[13px]" : "",
            p().mark === 2 ? "rounded-[3px] bg-[#ffd60a] text-black" : p().mark === 1 ? "rounded-[3px] bg-white/30" : "",
          ].join(" ")}
        >
          {p().text}
        </Text>
      )}
    </Each>
  );
}

export function UserRow(props: { item: () => Extract<ChatItem, { kind: "user" }>; find?: RowFind }) {
  const shots = () => props.item().imagePaths ?? [];
  // Images without a file to show (a CLI that keeps none) are still counted in the bubble.
  const unseen = () => Math.max(0, (props.item().images ?? 0) - shots().length);
  return (
    <View class={`${COLUMN} items-end gap-1 py-2`}>
      <If when={shots().length}>
        <Thumbnails paths={shots()} />
      </If>
      <If when={props.item().text || unseen()}>
        <View class="max-w-[70%] gap-0.5 rounded-[18px] bg-bubble px-3.5 py-2" tooltip={messageTime(props.item().ts)} onContextMenu={copyMenu([["Copy Message", props.item().text, "Message"]])}>
          <If when={props.item().text}>
            <Text class="select-text text-[14px] leading-[20px] text-bubble-foreground">
              <InlineCode text={props.item().text} find={props.find} />
            </Text>
          </If>
          <Images count={unseen()} alone={!props.item().text} />
        </View>
      </If>
    </View>
  );
}

const THUMBS = 4;
const fileUrl = (path: string) => "file://" + path.split("/").map(encodeURIComponent).join("/");

/** A message's images as Messages shows them: rounded tiles above the bubble, the fourth saying
 * how many more there are. A press opens the image in Preview. */
function Thumbnails(props: { paths: string[] }) {
  const shown = () => props.paths.slice(0, THUMBS);
  const more = () => props.paths.length - THUMBS;
  return (
    <View class={`flex-row flex-wrap justify-end gap-1 ${shown().length > 1 ? "w-[244px]" : ""}`}>
      <Each of={shown()} key="index">
        {(path, i) => <Thumbnail path={path()} more={i() === THUMBS - 1 && more() > 0 ? more() : 0} />}
      </Each>
    </View>
  );
}

function Thumbnail(props: { path: string; more: number }) {
  const failed = signal(false);
  const name = () => props.path.split("/").pop() ?? "image";
  return (
    <View
      role="button"
      focusable
      accessibilityLabel={props.more ? `${name()} and ${props.more} more images` : name()}
      tooltip={name()}
      onPress={() => openFile(props.path)}
      onContextMenu={(e: { pagePosition: { x: number; y: number } }) =>
        Menu.popup(
          [
            { label: "Open in Preview", onSelect: () => openFile(props.path) },
            { label: "Show in Finder", onSelect: () => revealInFinder(props.path) },
            { label: "Copy Path", onSelect: () => copy(props.path, "Path") },
          ],
          e.pagePosition,
        )
      }
      class="h-[120px] w-[120px] overflow-hidden rounded-[18px] border border-line bg-well transition-opacity duration-150 active:opacity-80 focus-visible:outline-2 focus-visible:outline-ring"
    >
      <If
        when={!failed()}
        else={
          <View class="flex-1 items-center justify-center">
            <Icon name="image" size={22} tint={tint("muted-foreground")} />
          </View>
        }
      >
        <Image src={fileUrl(props.path)} class="h-full w-full" style={{ objectFit: "cover" }} onError={() => failed.set(true)} />
      </If>
      <If when={props.more}>
        <View class="absolute inset-0 items-center justify-center bg-black/45">
          <Text class="text-[17px] font-semibold text-white">{`+${props.more}`}</Text>
        </View>
      </If>
    </View>
  );
}

/** A message's images: under its text a small caption; alone, the message itself, as Messages
 * shows an attachment-only send. The same words queued and sent. */
function Images(props: { count: number; alone: boolean }) {
  const label = () => `${props.count} image${props.count === 1 ? "" : "s"}`;
  return (
    <If when={props.count > 0}>
      <If
        when={props.alone}
        else={<Text class="text-[11px] leading-[15px] text-bubble-foreground/75">{`${label()} attached`}</Text>}
      >
        <View class="flex-row items-center gap-1.5">
          <Icon name="image" size={13} tint={tint("bubble-foreground")} />
          <Text class="text-[14px] leading-[20px] text-bubble-foreground">{label()}</Text>
        </View>
      </If>
    </If>
  );
}

/** A message sent while the CLI was busy, until the transcript shows it: the user's bubble,
 * dimmed as Messages shows one not sent yet, marked Queued. */
export function QueuedRow(props: { text: string; images: string[]; to: string }) {
  const n = () => props.images.length;
  return (
    <View class={`${COLUMN} items-end gap-1 py-2`} accessible accessibilityLabel={`Queued: ${props.text || `${n()} image${n() === 1 ? "" : "s"}`}`}>
      <If when={n()}>
        <View class="max-w-full items-end opacity-45">
          <Thumbnails paths={props.images} />
        </View>
      </If>
      <If when={props.text}>
        <View class="max-w-[70%] rounded-[18px] bg-bubble px-3.5 py-2 opacity-45">
          <Text class="select-text text-[14px] leading-[20px] text-bubble-foreground">
            <InlineCode text={props.text} />
          </Text>
        </View>
      </If>
      <View class="flex-row items-center gap-1 pr-1">
        <Icon name="clock" size={11} tint={tint("muted-foreground")} />
        <Text class="text-[11px] text-muted-foreground">{`Queued for ${props.to}`}</Text>
      </View>
    </View>
  );
}

function AssistantRow(props: { item: () => Extract<ChatItem, { kind: "assistant" }>; provider: string; find?: RowFind }) {
  return (
    <View class={`${COLUMN} flex-row gap-3 py-2`}>
      <View class="pt-[2px]">
        <ProviderMark provider={props.provider} size={20} />
      </View>
      <View class="flex-1 min-w-0" tooltip={messageTime(props.item().ts)} onContextMenu={copyMenu([["Copy Message", props.item().text, "Message"], ...codeBlocks(props.item().text).map((c, i, all) => [all.length > 1 ? `Copy Code Block ${i + 1}` : "Copy Code Block", c, "Code"] as [string, string, string])])}>
        <TextView
          markdown={props.item().text}
          selectable
          links="open"
          searchMatches={props.find?.ranges ?? []}
          currentSearchMatch={props.find?.current ?? null}
          classes={{
            // The same look as matches in the user's bubbles: the current one solid yellow.
            searchMatch: "bg-[#ffd60a]/35",
            currentSearchMatch: "bg-[#ffd60a] text-black",
            root: "gap-2.5",
            paragraph: "text-[14px] leading-[21px] text-foreground",
            heading1: "text-[17px] font-semibold text-foreground mt-1",
            heading2: "text-[16px] font-semibold text-foreground mt-1",
            heading3: "text-[14px] font-semibold text-foreground",
            listItem: "text-[14px] leading-[21px] text-foreground",
            listMarker: "text-muted-foreground",
            code: "font-mono text-[12px] bg-code rounded-[4px] px-1 text-foreground",
            codeBlock: "rounded-[10px] bg-code border border-line",
            codeBlockHeader: "px-3 pt-2 text-[11px] text-muted-foreground",
            codeBlockCode: "font-mono text-[12px] leading-[18px] px-3 py-2.5 text-foreground",
            blockquote: "border-l-2 border-border pl-3",
          }}
        />
      </View>
    </View>
  );
}

function ThinkingRow(props: { item: () => Extract<ChatItem, { kind: "thinking" }> }) {
  const open = () => !!expanded()[props.item().id];
  return (
    <View class={`${COLUMN} py-1 pl-[60px]`}>
      <View
        role="button"
        focusable
        accessibilityLabel="Thinking"
        accessibilityState={{ expanded: open() }}
        onPress={() => toggle(props.item().id)}
        class="flex-row items-center gap-1.5 self-start rounded-[6px] px-1.5 py-0.5 transition-colors duration-150 hover:bg-hover focus-visible:outline-2 focus-visible:outline-ring"
      >
        <Icon name="sparkle" size={13} tint={tint("muted-foreground")} />
        <Text class="text-[12px] italic text-muted-foreground" style={{ numberOfLines: 1 }}>
          {open() ? "Thinking" : firstLine(props.item().text.replace(/\*\*/g, ""), 90)}
        </Text>
        <Chevron open={open()} />
      </View>
      <If when={open()}>
        <Text class="select-text mt-1 pl-2 text-[12px] leading-[19px] italic text-muted-foreground">
          {props.item().text}
        </Text>
      </If>
    </View>
  );
}

/** A disclosure chevron that turns a quarter as its row opens. */
function Chevron(props: { open: boolean }) {
  const m = createMotion(props.open ? { initial: { rotate: 90 } } : undefined);
  let last = props.open;
  effect(() => {
    const open = props.open;
    if (open === last) return;
    last = open;
    const to = open ? 90 : 0;
    m.play({ keyframes: { rotate: [open ? 0 : 90, to] }, duration: reduced() ? 0 : dur.fast, easing: settle });
  });
  return (
    <View style={m.style}>
      <Icon name="chevron-right" size={11} tint={tint("muted-foreground")} />
    </View>
  );
}

function toolIcon(name: string) {
  if (/bash|shell|exec|command/i.test(name)) return "terminal" as const;
  if (/read|write|edit|patch|notebook/i.test(name)) return "doc" as const;
  if (/grep|glob|search|find/i.test(name)) return "search" as const;
  if (/web|fetch/i.test(name)) return "globe" as const;
  if (/todo|plan/i.test(name)) return "list" as const;
  if (/task|agent/i.test(name)) return "bolt" as const;
  return "tool" as const;
}

/** The fenced code blocks of a markdown text, without their fences. */
export function codeBlocks(md: string): string[] {
  const out: string[] = [];
  const re = /^( {0,3})(`{3,}|~{3,})[^\n]*\n([\s\S]*?)^\1\2[ \t]*$/gm;
  let m: RegExpExecArray | null;
  while ((m = re.exec(md))) out.push(m[3].replace(/\n$/, ""));
  return out;
}

/** Added and removed line counts of a diff ("@@" lines are headers). */
export function diffStats(diff: string | undefined): { added: number; removed: number } {
  let added = 0;
  let removed = 0;
  for (const l of (diff ?? "").split("\n")) {
    if (l.startsWith("+")) added++;
    else if (l.startsWith("-")) removed++;
  }
  return { added, removed };
}

/** A file edit, line by line: removed lines on red, added on green, headers muted. */
export function DiffView(props: { diff: string; fill?: boolean }) {
  // The leading header repeats the pill's title (the file): only later ones, between files or
  // hunks, are shown.
  const lines = () => {
    const all = props.diff.split("\n");
    let i = 0;
    while (i < all.length && all[i].startsWith("@@")) i++;
    return all.slice(i);
  };
  return (
    <View class={`overflow-hidden rounded-[8px] border border-line bg-code ${props.fill ? "min-h-0 shrink" : ""}`}>
      <Scroll class={props.fill ? "min-h-0 shrink" : "max-h-[320px]"} contentClass="py-1">
        <Each of={lines()} key="index">
          {(line) => {
            const kind = () => (line().startsWith("@@") ? "head" : line()[0] === "+" ? "add" : line()[0] === "-" ? "del" : "ctx");
            return (
              <View class={`px-2.5 ${kind() === "add" ? "bg-diff-add" : kind() === "del" ? "bg-diff-del" : kind() === "head" ? "pt-1" : ""}`}>
                <If
                  when={kind() === "add" || kind() === "del"}
                  else={
                    <Text class={`select-text font-mono text-[11.5px] leading-[17px] ${kind() === "head" ? "text-muted-foreground" : "text-foreground"}`}>
                      {kind() === "head" ? line().replace(/^@@ ?/, "") || "⋯" : line()}
                    </Text>
                  }
                >
                  <Text class="select-text font-mono text-[11.5px] leading-[17px] text-foreground">
                    <Text class={kind() === "add" ? "text-success" : "text-destructive"}>{line()[0]}</Text>
                    {line().slice(1)}
                  </Text>
                </If>
              </View>
            );
          }}
        </Each>
      </Scroll>
    </View>
  );
}

/** A sub-agent's work so far: "3 tool uses · Read main.ts" while it runs, the count once done. */
export function subagentLine(p: { tools: number; last?: string }, running: boolean): string {
  const n = p.tools === 0 ? "Starting…" : `${p.tools} tool use${p.tools === 1 ? "" : "s"}`;
  return running && p.last ? `${n} · ${p.last}` : n;
}

/** The most of a whole output the row lays out; Copy Output still takes all of it. */
const SHOWN_CHARS = 200_000;
const count = (n: number) => n.toLocaleString("en-US");

export function ToolRow(props: { agent: string; item: () => Extract<ChatItem, { kind: "tool" }>; find?: RowFind }) {
  const open = () => !!expanded()[props.item().id];
  const full = () => (props.item().resultChars ? fullOutputOf(props.agent, props.item().id) : undefined);
  const loading = signal(false);
  const output = () => {
    const f = full();
    if (!f) return props.item().result;
    return f.length > SHOWN_CHARS ? `${f.slice(0, SHOWN_CHARS)}…` : f;
  };
  const showAll = async () => {
    loading.set(true);
    await loadFullOutput(props.agent, props.item().id);
    loading.set(false);
  };
  const hasMore = () => !!(props.item().detail || props.item().result || props.item().diff);
  const stats = () => diffStats(props.item().diff);
  return (
    <View class={`${COLUMN} py-[3px] pl-[60px]`}>
      <View
        role="button"
        focusable={hasMore()}
        accessibilityLabel={`${props.item().title}, ${props.item().status === "running" ? "running" : props.item().status === "error" ? "failed" : "done"}`}
        accessibilityState={hasMore() ? { expanded: open() } : undefined}
        onPress={() => hasMore() && toggle(props.item().id)}
        onContextMenu={copyMenu([
          [props.item().diff ? "Copy Path" : "Copy Command", props.item().detail, props.item().diff ? "Path" : "Command"],
          ["Copy Diff", props.item().diff, "Diff"],
          [
            "Copy Output",
            props.item().resultChars ? () => (full() ? Promise.resolve(full()) : loadFullOutput(props.agent, props.item().id)) : props.item().result,
            "Output",
          ],
        ])}
        class={`flex-row items-center gap-2 self-start max-w-full rounded-[6px] border px-2 py-[5px] transition-colors duration-150 active:bg-pressed focus-visible:outline-2 focus-visible:outline-ring ${props.find?.rowCurrent ? "border-[#e0b000] bg-[#ffd60a]/40 dark:bg-[#ffd60a]/25" : props.find?.row ? "border-line bg-find" : "border-line bg-well hover:bg-hover"}`}
      >
        <View class="w-[14px] items-center">
          {props.item().status === "running" ? (
            <Spinner size={12} />
          ) : props.item().status === "error" ? (
            <Icon name="close" size={12} weight={2} tint={tint("destructive")} />
          ) : (
            <Icon name={toolIcon(props.item().name)} size={13} tint={tint("muted-foreground")} />
          )}
        </View>
        <Text class="text-[12px] text-foreground shrink" style={{ numberOfLines: 1 }}>
          {props.item().title}
        </Text>
        <If when={props.item().diff}>
          <Text class="font-mono text-[11px] text-success">{`+${stats().added}`}</Text>
          <Text class="font-mono text-[11px] text-destructive">{`−${stats().removed}`}</Text>
        </If>
        <If when={hasMore()}>
          <Chevron open={open()} />
        </If>
      </View>
      <If when={props.item().progress}>
        <Text class="mb-1 mt-0.5 pl-[9px] text-[11px] text-muted-foreground" style={{ numberOfLines: 1 }} accessibilityLiveRegion="polite">
          {subagentLine(props.item().progress!, props.item().status === "running")}
        </Text>
      </If>
      <If when={open()}>
        <View class={props.item().diff ? "mt-1.5 gap-1.5" : "mt-1.5 gap-2 rounded-[8px] border border-line bg-code px-3 py-2.5"}>
          <If when={props.item().diff} else={
            <If when={props.item().detail}>
              <Scroll class="max-h-[206px]">
                <Text class="select-text font-mono text-[12px] leading-[17px] text-foreground">{props.item().detail}</Text>
              </Scroll>
            </If>
          }>
            <If when={props.item().detail && !props.item().detail!.includes("\n")}>
              <Text class="select-text text-[11px] text-muted-foreground" style={{ numberOfLines: 1 }}>
                {props.item().detail}
              </Text>
            </If>
            <DiffView diff={props.item().diff!} />
          </If>
          <If when={props.item().result}>
            <View class="h-px bg-line" />
            <Scroll class="max-h-[388px]">
              <Text class={`select-text font-mono text-[11px] leading-[16px] ${props.item().status === "error" ? "text-destructive" : "text-muted-foreground"}`}>
                {output()}
              </Text>
            </Scroll>
            <If when={props.item().resultChars && (!full() || full()!.length > SHOWN_CHARS)}>
              <View class="mt-1 flex-row items-center justify-between gap-3 border-t border-line pt-2">
                <Text class="text-[11px] text-muted-foreground">
                  {full()
                    ? `Showing the first ${count(SHOWN_CHARS)} of ${count(props.item().resultChars!)} characters · Copy Output copies ${full()!.length < props.item().resultChars! ? `the first ${count(full()!.length)}` : "all of it"}`
                    : `Showing the first ${count(4000)} of ${count(props.item().resultChars!)} characters`}
                </Text>
                <If when={!full()}>
                  <Button label={loading() ? "Loading…" : "Show All"} size="small" disabled={loading()} onPress={showAll} />
                </If>
              </View>
            </If>
          </If>
        </View>
      </If>
    </View>
  );
}

function CommandRow(props: { item: () => Extract<ChatItem, { kind: "command" }>; find?: RowFind }) {
  return (
    <View class={`${COLUMN} items-end gap-1 py-1.5`}>
      <View class={`rounded-full border px-2.5 py-[3px] transition-colors duration-150 ${props.find?.rowCurrent ? "border-[#e0b000] bg-[#ffd60a]/40 dark:bg-[#ffd60a]/25" : props.find?.row ? "border-border bg-find" : "border-border bg-well"}`}>
        <Text class="font-mono text-[12px] text-foreground">{props.item().text}</Text>
      </View>
      <If when={props.item().output}>
        <Text class="select-text max-w-[82%] text-right text-[12px] text-muted-foreground">
          {props.item().output}
        </Text>
      </If>
    </View>
  );
}

function SystemRow(props: { item: () => Extract<ChatItem, { kind: "system" }> }) {
  const color = () => (props.item().tone === "error" ? "text-destructive" : props.item().tone === "warn" ? "text-warning" : "text-muted-foreground");
  return (
    <View class={`${COLUMN} flex-row items-center gap-3 py-2`}>
      <View class="h-px flex-1 bg-line" />
      <Text class={`text-[11px] font-medium ${color()}`} style={{ numberOfLines: 2 }}>
        {props.item().text}
      </Text>
      <View class="h-px flex-1 bg-line" />
    </View>
  );
}

/** The text a user bubble shows: backtick spans without their backticks (see InlineCode). */
const userSpans = (text: string) => (text.includes("```") ? [{ text, code: false }] : codeSpans(text));
const plainCache = new Map<string, string>();
/** An assistant reply's text as its TextView lays it out (what `searchMatches` ranges index). */
function replyPlain(markdown: string): string {
  let t = plainCache.get(markdown);
  if (t === undefined) {
    t = TextView.plainText(TextView.parse(markdown));
    if (plainCache.size > 500) plainCache.clear();
    plainCache.set(markdown, t);
  }
  return t;
}

/** One find match: in a message, the range of its shown text; in a tool or command row, the row. */
export type FindMatch = { index: number; start?: number; end?: number };

/** Where `query` is found (case-insensitive): each occurrence in user and assistant messages,
 * once per tool or command row (title, command, output); thinking and notes are not searched. */
export function findMatches(items: readonly ChatItem[], query: string): FindMatch[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const out: FindMatch[] = [];
  items.forEach((it, index) => {
    if (it.kind === "user" || it.kind === "assistant") {
      const text = (it.kind === "user" ? userSpans(it.text).map((s) => s.text).join("") : replyPlain(it.text)).toLowerCase();
      for (let at = text.indexOf(q); at >= 0; at = text.indexOf(q, at + q.length)) out.push({ index, start: at, end: at + q.length });
    } else if (it.kind === "tool" || it.kind === "command") {
      const text = it.kind === "tool" ? [it.title, it.detail, it.result] : [it.text, it.output];
      if (text.filter(Boolean).join("\n").toLowerCase().includes(q)) out.push({ index });
    }
  });
  return out;
}

/** What one row shows of the find: its ranges, and which of them is current (or the row). */
type RowFind = { ranges: { start: number; end: number }[]; current: number | null; row: boolean; rowCurrent: boolean };

function Row(props: { agent: string; item: () => ChatItem; provider: string; find?: RowFind }) {
  const kind = computed(() => props.item().kind);
  const id = computed(() => props.item().id);
  return (
    <Enter id={id()}>
      <View>
      {kind() === "user" ? (
        <UserRow item={props.item as () => Extract<ChatItem, { kind: "user" }>} find={props.find} />
      ) : kind() === "assistant" ? (
        <AssistantRow item={props.item as () => Extract<ChatItem, { kind: "assistant" }>} provider={props.provider} find={props.find} />
      ) : kind() === "thinking" ? (
        <ThinkingRow item={props.item as () => Extract<ChatItem, { kind: "thinking" }>} />
      ) : kind() === "tool" ? (
        <ToolRow agent={props.agent} item={props.item as () => Extract<ChatItem, { kind: "tool" }>} find={props.find} />
      ) : kind() === "command" ? (
        <CommandRow item={props.item as () => Extract<ChatItem, { kind: "command" }>} find={props.find} />
      ) : (
        <SystemRow item={props.item as () => Extract<ChatItem, { kind: "system" }>} />
      )}
      </View>
    </Enter>
  );
}

function Working(props: { label: string }) {
  return (
    <View class={`${COLUMN} flex-row items-center gap-2 py-3 pl-[60px]`}>
      <Spinner size={13} role="success" />
      <Text class="text-[12px] text-muted-foreground">{props.label}</Text>
    </View>
  );
}

export function ChatView(props: { agentId: string }) {
  const agent = () => agentById(props.agentId);
  const items = () => chatOf(props.agentId);
  // Mark the rows present when the view opens as entered: only new ones animate.
  for (const it of items()) entered.add(it.id);
  let list: ListRef | undefined;
  // Scrolled up past the autoscroll threshold: new rows stop following, so offer the way back.
  const away = signal(false);
  const missed = signal(false);
  let seenCount = items().length;
  effect(() => {
    const n = items().length;
    if (away() && n > seenCount) missed.set(true);
    if (!away()) seenCount = n;
  });
  const toLatest = () => {
    list?.scrollToEnd({ animated: !reduced() });
    away.set(false);
    missed.set(false);
    seenCount = items().length;
  };
  keymap.bind({ "mod+down": toLatest }, { when: "notEditing" });
  // Find: matches follow the items and the query; the current one is scrolled to and tinted.
  const matches = computed(() => (isFindOpen() ? findMatches(items(), findText()) : []));
  const current = signal(-1);
  const show = (k: number) => {
    const m = matches();
    if (!m.length) return current.set(-1);
    const i = ((k % m.length) + m.length) % m.length;
    current.set(i);
    list?.scrollToIndex({ index: m[i].index, animated: !reduced(), viewPosition: 0.3 });
  };
  // A new query starts from the latest match, as chats are read from the end.
  let lastQuery = "";
  effect(() => {
    const q = findText();
    const m = matches();
    if (q !== lastQuery) {
      lastQuery = q;
      show(m.length - 1);
    } else if (current() >= m.length) current.set(m.length - 1);
  });
  let lastStep = findRequests();
  effect(() => {
    const n = findRequests();
    if (n === lastStep) return;
    lastStep = n;
    const dir = lastFindDirection();
    if (dir) show(current() < 0 ? (dir > 0 ? 0 : matches().length - 1) : current() + dir);
  });
  // Each row's share of the matches, by item index.
  const rowFinds = computed(() => {
    const out = new Map<number, RowFind>();
    matches().forEach((m, k) => {
      let f = out.get(m.index);
      if (!f) out.set(m.index, (f = { ranges: [], current: null, row: false, rowCurrent: false }));
      if (m.start === undefined) {
        f.row = true;
        if (k === current()) f.rowCurrent = true;
      } else {
        if (k === current()) f.current = f.ranges.length;
        f.ranges.push({ start: m.start, end: m.end! });
      }
    });
    return out;
  });
  return (
    <View class="flex-1">
      <If when={isFindOpen()}>
        <FindBar count={matches().length} current={current()} />
      </If>
      <List
        ref={(r: ListRef) => (list = r)}
        testID="chat-list"
        each={items()}
        keyExtractor={(it) => it.id}
        estimatedItemSize={56}
        initialScrollAtEnd
        scrollEventThrottle={50}
        onScroll={(e) => {
          setScrolled(props.agentId, e.offset.y > 4);
          const gap = e.contentSize.height - (e.offset.y + e.size.height);
          if (away() !== gap > 120) away.set(gap > 120);
          if (gap <= 120) missed.set(false);
        }}
        maintainVisibleContentPosition={{ autoscrollToBottomThreshold: 120, animated: true }}
        class="flex-1"
        contentClass="pt-4 pb-6"
        empty={
          <View class="flex-1 items-center justify-center gap-2 pt-24">
            <ProviderMark provider={agent()?.provider ?? "shell"} size={36} />
            <Text class="mt-2 text-[15px] font-semibold text-foreground">{agent()?.providerLabel ?? ""}</Text>
            <Text class="text-[13px] text-muted-foreground">{agent()?.project ? `in ${agent()!.project}` : ""}</Text>
            <Text class="mt-3 text-[12px] text-muted-foreground">Messages appear here as the session runs.</Text>
          </View>
        }
        footer={
          <View>
            <Each of={queuedOf(props.agentId)} key={(m) => m.key}>
              {(m) => <QueuedRow text={m().text} images={m().images} to={agent()?.providerLabel ?? "the agent"} />}
            </Each>
            <If when={agent()?.state === "working" || agent()?.state === "starting"}>
              <Working label={agent()?.state === "starting" ? "Starting…" : (agent()?.statusMsg || "Working…")} />
            </If>
          </View>
        }
      >
        {(item, index) => <Row agent={props.agentId} item={item} provider={agent()?.provider ?? "shell"} find={rowFinds().get(index())} />}
      </List>
      <View class="absolute bottom-3 left-0 right-0 items-center" style={{ pointerEvents: "box-none" }}>
        <Presence when={away()} rise={6}>
          <JumpToLatest onPress={toLatest} missed={missed()} />
        </Presence>
      </View>
    </View>
  );
}

/** Find in the chat, as Safari's and Xcode's find bar: a strip under the toolbar that moves the
 * chat down, with the field, "3 of 12", previous / next and Done. */
function FindBar(props: { count: number; current: number }) {
  keymap.bind(
    {
      "shift+enter": () => findStep(-1),
      escape: closeFind,
    },
    { when: "always" },
  );
  return (
    <View class="h-[40px] flex-row items-center gap-2 border-b border-line bg-background px-3" role="search" accessibilityLabel="Find in chat">
      <View class="h-[26px] max-w-[520px] flex-1 flex-row items-center gap-1.5 rounded-[7px] bg-selection px-2 focus-within:outline-2 focus-within:outline-ring">
        <Icon name="search" size={13} tint={tint("muted-foreground")} />
        <Input
          autoFocus
          value={findText()}
          onChange={({ value }) => setFindText(value)}
          onSubmit={() => findStep(1)}
          submitBehavior="submit"
          placeholder="Find in chat"
          accessibilityLabel="Find in chat"
          selectTextOnFocus
          class="flex-1 text-[13px] text-foreground"
        />
        <Text class="text-[11px] text-muted-foreground" style={{ fontVariant: ["tabular-nums"] }} accessibilityLiveRegion="polite">
          {findText().trim() ? (props.count ? `${props.current + 1} of ${props.count}` : "No matches") : ""}
        </Text>
      </View>
      <View class="flex-row items-center">
        <IconButton icon="chevron-up" label="Previous" shortcut="⇧⌘G" size="small" tone="muted" onPress={() => findStep(-1)} />
        <IconButton icon="chevron-down" label="Next" shortcut="⌘G" size="small" tone="muted" onPress={() => findStep(1)} />
      </View>
      <View class="flex-1" />
      <Button label="Done" size="small" onPress={closeFind} />
    </View>
  );
}

/** The round "back to the latest" button over the end of the chat. */
function JumpToLatest(props: { onPress: () => void; missed: boolean }) {
  return (
    <View
      role="button"
      focusable
      accessibilityLabel={props.missed ? "Jump to latest, new messages" : "Jump to latest"}
      tooltip="Jump to Latest (⌘↓)"
      onPress={props.onPress}
      class="h-[28px] w-[28px] items-center justify-center rounded-full border border-border bg-popover-glass shadow-md transition-colors duration-150 hover:bg-hover active:bg-pressed focus-visible:outline-2 focus-visible:outline-ring"
      macos={{ backdrop: { material: "popover", blending: "withinWindow" } }}
    >
      <Icon name="arrow-down" size={13} weight={1.8} tint={tint("foreground")} />
      <If when={props.missed}>
        <View class="absolute right-[-1px] top-[-1px] h-[8px] w-[8px] rounded-full border border-background bg-primary" />
      </If>
    </View>
  );
}
