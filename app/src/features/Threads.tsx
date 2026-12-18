// Shepherd's threads: a narrow, quiet column at the left of its chat. The Inbox (the General
// thread) first, then the project threads (#) and the topic threads, each its own Claude Code
// conversation in the bot's folder. Choosing one shows its chat; New Thread… asks for a name.
import { Scroll, Text, View } from "nsh";
import { AlertDialog } from "nsh/base";
import { Menu } from "nsh/desktop";
import type { Agent } from "../lib/core";
import { listTime } from "../lib/format";
import { archiveThread, botThreads, createThread, select, selectedAgentId, steady, threadKind, threadTitle } from "../store";
import { IconButton } from "../ui/Button";
import { Icon, type IconName } from "../ui/Icon";
import { Spinner, stateLabel } from "../ui/Status";
import { tint } from "../ui/theme";
import { rename } from "./actions";

/** The column's width: room for a short title and its time, little taken from the chat. */
export const THREADS_WIDTH = 196;

const kindIcon = (a: Agent): IconName => (threadKind(a) === "general" ? "tray" : threadKind(a) === "project" ? "hash" : "chat");
const kindLabel = (a: Agent) => (threadKind(a) === "general" ? "Inbox" : threadKind(a) === "project" ? "Project thread" : "Thread");

/** Asks for a name: a project's makes (or opens) that project's thread, anything else a thread on
 * that topic. */
export async function askNewThread() {
  const r = await AlertDialog.show({
    title: "New Thread",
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
      tooltip={general() ? "Shepherd's Inbox: across your projects" : threadKind(a()) === "project" ? `#${a().thread?.project ?? a().title}` : a().title}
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

export function ThreadList() {
  return (
    <View class="h-full border-r border-line bg-background" style={{ width: THREADS_WIDTH }}>
      <View class="h-[34px] flex-row items-center pl-4 pr-2">
        <Text class="flex-1 text-[11px] font-medium text-faint" role="header">
          Threads
        </Text>
        <IconButton icon="plus" label="New Thread…" size="small" tone="muted" onPress={() => void askNewThread()} />
      </View>
      <Scroll class="flex-1" contentClass="gap-[1px] pb-3">
        <View role="listbox" accessibilityLabel="Shepherd's threads" class="gap-[1px]">
          <Each of={botThreads()} key={(a) => a.id}>
            {(a) => <ThreadRow agent={a} />}
          </Each>
        </View>
      </Scroll>
    </View>
  );
}
