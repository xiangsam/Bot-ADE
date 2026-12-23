// Shepherd's threads: a small pane at the top right of its chat, over the room beside the
// messages. The Inbox (the General thread) first, then the project threads (#) and the topic
// threads, each its own Claude Code conversation in the bot's folder. Choosing one shows its chat;
// New Thread lists the workspaces (one thread each) and a topic thread. Folded, the pane is one line: the thread in view and a cue.
import { Scroll, signal, Text, View } from "nsh";
import { WHEEL_LINE } from "../ui/motion";
import { AlertDialog } from "nsh/base";
import { Menu } from "nsh/desktop";
import type { Agent } from "../lib/core";
import { listTime } from "../lib/format";
import { archiveThread, botThreads, createThread, isLocalSlug, machineName, select, selectedAgentId, steady, threadKind, threadTitle, workspaces } from "../store";
import { IconButton } from "../ui/Button";
import { Icon, type IconName } from "../ui/Icon";
import { Spinner, stateLabel } from "../ui/Status";
import { tint } from "../ui/theme";
import { rename } from "./actions";
import { tip } from "../ui/Tip";

/** The pane's width: room for a short title and its time. */
export const THREADS_WIDTH = 220;
/** From this width of the chat's area, the pane fits beside the 780 pt message column: it opens
 * unfolded. Narrower, it starts folded, until the user unfolds it. */
export const THREADS_ROOMY = 780 + 2 * (THREADS_WIDTH + 16);
/** The user's choice, folded or not; undefined: by the room there is. */
const unfolded = signal<boolean | undefined>(undefined);

const kindIcon = (a: Agent): IconName => (threadKind(a) === "general" ? "tray" : threadKind(a) === "project" ? "hash" : "chat");
const kindLabel = (a: Agent) => (threadKind(a) === "general" ? "Inbox" : threadKind(a) === "project" ? "Project thread" : "Thread");

/** A workspace's thread key, as the core makes it from the folder's name (see projectKey). */
const keyOf = (name: string) => name.trim().toLowerCase().replace(/\s+/g, "-").replace(/[^a-z0-9._\u4e00-\u9fff-]/g, "");

/** New Thread: one per workspace in the sidebar (✓ where it has one: choosing it opens it), or a
 * thread on a topic. */
export function newThreadMenu(e?: any) {
  // One row per thread key: a repo of the same name on two machines has one thread.
  const seen = new Set<string>();
  const ws = workspaces()
    .filter((w) => !w.key.startsWith("scratch:") && !w.key.endsWith(":scratch:") && keyOf(w.name) && !seen.has(keyOf(w.name)) && !!seen.add(keyOf(w.name)))
    .slice(0, 12);
  const threadOf = (name: string) => botThreads().find((t) => threadKind(t) === "project" && t.thread?.project === keyOf(name));
  Menu.popup(
    [
      ...ws.map((w) => {
        const t = threadOf(w.name);
        const path = isLocalSlug(w.machine) ? w.key : w.key.slice(w.machine!.length + 1);
        return {
          // The machine named only when the repo is on that one alone.
          label: isLocalSlug(w.machine) || workspaces().some((x) => isLocalSlug(x.machine) && keyOf(x.name) === keyOf(w.name)) ? w.name : `${w.name} · ${machineName(w.machine!)}`,
          symbol: "number",
          checked: !!t,
          onSelect: () => (t ? select(t.id) : void createThread(w.name, path)),
        };
      }),
      ...(ws.length ? [{ type: "separator" as const }] : []),
      { label: "Topic Thread…", symbol: "bubble.left", onSelect: () => void askNewThread() },
    ],
    e?.pagePosition,
  );
}

/** Asks for a topic's name: a project's makes (or opens) that project's thread, anything else a
 * thread on that topic. */
export async function askNewThread() {
  const r = await AlertDialog.show({
    title: "New Topic Thread",
    description: "A project's name makes that project's thread.",
    input: { defaultValue: "", placeholder: "Thread name", selectTextOnFocus: true },
    actions: [
      { id: "cancel", label: "Cancel", role: "cancel" },
      { id: "create", label: "Create" },
    ],
  });
  if (r.action === "create") await createThread(typeof r.value === "string" ? r.value : "");
}

function ThreadRow(props: { agent: () => Agent }) {
  const a = () => steady(props.agent())!;
  const selected = () => selectedAgentId() === props.agent().id;
  const general = () => threadKind(a()) === "general";
  const working = () => a().state === "working" || a().state === "starting";
  const quiet = () => !a().unread && !working() && a().state !== "blocked" && a().state !== "error";
  const lit = () => selected() || a().unread || a().state === "blocked";
  return (
    <View
      role="option"
      focusable
      accessibilityLabel={`${threadTitle(a())}, ${kindLabel(a())}, ${stateLabel(a().state, a().unread)}`}
      accessibilityState={{ selected: selected() }}
      tooltip={tip(general() ? "Shepherd's Inbox: across your projects" : threadKind(a()) === "project" ? `#${a().thread?.project ?? a().title}` : a().title)}
      onPress={() => select(a().id)}
      onContextMenu={(e) =>
        !general() &&
        Menu.popup(
          [
            { label: "Rename…", symbol: "pencil", onSelect: () => void rename(a().id, a().title) },
            { label: "Archive Thread", symbol: "archivebox", destructive: true, onSelect: () => void archiveThread(a().id) },
          ],
          e.pagePosition,
        )
      }
      class={`mx-1.5 h-[28px] flex-row items-center gap-2 rounded-[6px] px-2 transition-colors duration-150 ${selected() ? "bg-selection" : "hover:bg-hover"} active:bg-pressed focus-visible:outline-2 focus-visible:outline-ring`}
    >
      <Icon name={kindIcon(a())} size={13} tint={tint(lit() ? "foreground" : "faint")} />
      <Text class={`min-w-0 flex-1 text-[13px] ${a().unread ? "font-semibold text-foreground" : a().state === "ended" ? "text-muted-foreground" : "text-foreground"}`} style={{ numberOfLines: 1 }}>
        {threadTitle(a())}
      </Text>
      {/* One cue at the right, as the sidebar's rows have: working, needs you, unread, else the time. */}
      <If when={working()}>
        <Spinner size={10} role="faint" />
      </If>
      <If when={a().state === "blocked"}>
        <View class="h-[7px] w-[7px] rounded-full bg-warning" />
      </If>
      <If when={a().state === "error"}>
        <View class="h-[7px] w-[7px] rounded-full bg-destructive" />
      </If>
      <If when={a().unread && !working() && a().state !== "blocked" && a().state !== "error"}>
        <View class="h-[7px] w-[7px] rounded-full bg-success" />
      </If>
      <If when={quiet()}>
        <Text class="text-[11px] text-faint" style={{ fontVariant: ["tabular-nums"] }}>
          {listTime(a().activityMs)}
        </Text>
      </If>
    </View>
  );
}

/** The most pressing cue among the threads but the one in view, as the sidebar draws them: one
 * stopped with an error, one waiting on the user, one with a reply they haven't read. */
const othersCue = () => {
  const o = botThreads().filter((t) => t.id !== selectedAgentId());
  if (o.some((t) => t.state === "error")) return { dot: "bg-destructive", label: "A thread stopped with an error" };
  if (o.some((t) => t.state === "blocked")) return { dot: "bg-warning", label: "A thread needs you" };
  if (o.some((t) => t.unread)) return { dot: "bg-success", label: "A thread has a new reply" };
  return null;
};

export function ThreadPane(props: { room: () => number }) {
  const open = () => unfolded() ?? props.room() >= THREADS_ROOMY;
  const current = () => botThreads().find((t) => t.id === selectedAgentId());
  return (
    <View
      class="absolute right-4 top-3 z-20 overflow-hidden rounded-[10px] border border-border bg-popover shadow-md"
      style={{ width: THREADS_WIDTH }}
      accessibilityLabel="Threads"
    >
      <View class="h-[34px] flex-row items-center gap-1 pl-3 pr-1.5">
        <View
          role="button"
          focusable
          accessibilityLabel={open() ? "Fold Threads" : "Show Threads"}
          accessibilityState={{ expanded: open() }}
          onPress={() => unfolded.set(!open())}
          class="h-[26px] min-w-0 flex-1 flex-row items-center gap-1.5 rounded-[6px] hover:bg-hover active:bg-pressed focus-visible:outline-2 focus-visible:outline-ring"
        >
          <Icon name={open() ? "chevron-down" : "chevron-right"} size={11} tint={tint("faint")} />
          <Text class="min-w-0 flex-1 text-[12px] font-medium text-muted-foreground" role="header" style={{ numberOfLines: 1 }}>
            {open() || !current() ? "Threads" : threadTitle(current()!)}
          </Text>
          {/* Folded, one cue: another thread needs you or has a reply. */}
          <If when={!open() && othersCue()}>
            <View class={`h-[7px] w-[7px] rounded-full ${othersCue()!.dot}`} accessible accessibilityLabel={othersCue()!.label} />
          </If>
        </View>
        <IconButton icon="plus" label="New Thread" size="small" tone="muted" onPress={(e) => newThreadMenu(e)} />
      </View>
      <If when={open()}>
        <Scroll wheelLineHeight={WHEEL_LINE} class="max-h-[320px]" contentClass="gap-[1px] pb-1.5">
          <View role="listbox" accessibilityLabel="Shepherd's threads" class="gap-[1px]">
            <Each of={botThreads()} key={(a) => a.id}>
              {(a) => <ThreadRow agent={a} />}
            </Each>
          </View>
        </Scroll>
      </If>
    </View>
  );
}
