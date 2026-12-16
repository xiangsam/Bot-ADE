// The inbox: every agent grouped by what it needs from you.
import { createMotion, effect, Scroll, Text, View } from "nsh";
import { ContextMenu, Input, MenuItem } from "nsh/base";
import type { Agent } from "../lib/core";
import { relativeTime } from "../lib/format";
import { coreStatus, select, selectedAgentId, sections, setFilter, setNewAgentOpen, sidebarFilter, type SectionKey } from "../store";
import { IconButton } from "../ui/Button";
import { Icon, ProviderMark } from "../ui/Icon";
import { dur, reduced, settle } from "../ui/motion";
import { StatusDot } from "../ui/Status";
import { tint } from "../ui/theme";
import { confirmArchive } from "./AgentView";

const TITLES: Record<SectionKey, string> = {
  needs: "Needs You",
  working: "Working",
  review: "Review",
  recent: "Recent",
  ended: "Ended",
};

function subtitle(a: Agent): string {
  if (a.state === "blocked") return a.statusMsg ? `Waiting · ${a.statusMsg}` : "Waiting for you";
  if (a.state === "working") return a.statusMsg || `${a.project} · working`;
  if (a.state === "ended") return `${a.project} · ended`;
  return a.project;
}

function AgentRow(props: { agent: () => Agent }) {
  const selected = () => selectedAgentId() === props.agent().id;
  // A row arriving in a section rises in once.
  const m = createMotion();
  if (!reduced()) m.play({ keyframes: { opacity: [0, 1], translateY: [4, 0] }, duration: dur.base, easing: settle });
  return (
    <ContextMenu
      trigger={
        <View
          role="button"
          accessibilityLabel={`${props.agent().title}, ${props.agent().providerLabel}, ${props.agent().state}`}
          accessibilityState={{ selected: selected() }}
          focusable
          onPress={() => select(props.agent().id)}
          style={m.style}
          class={`mx-2 flex-row items-center gap-2.5 rounded-[8px] px-2 py-[6px] transition-colors duration-150 ${selected() ? "bg-selection" : "hover:bg-hover"} active:bg-pressed focus-visible:outline-2 focus-visible:outline-ring`}
        >
          <ProviderMark provider={props.agent().provider} size={20} />
          <View class="min-w-0 flex-1">
            <Text class={`text-[13px] ${props.agent().unread ? "font-semibold" : "font-medium"} text-foreground`} style={{ numberOfLines: 1 }}>
              {props.agent().title}
            </Text>
            <Text class={`text-[11.5px] ${props.agent().state === "blocked" ? "text-warning" : "text-muted-foreground"}`} style={{ numberOfLines: 1 }}>
              {subtitle(props.agent())}
            </Text>
          </View>
          <View class="items-end gap-1">
            <Text class="text-[10.5px] text-faint">{relativeTime(props.agent().activityMs)}</Text>
            <StatusDot state={props.agent().state} unread={props.agent().unread} size={7} />
          </View>
        </View>
      }
      popupClass="min-w-[180px] rounded-[10px] border border-border bg-popover p-1 shadow-xl"
    >
      <MenuItem onSelect={() => select(props.agent().id)} class="rounded-[6px] px-2 py-[5px] hover:bg-primary focus:bg-primary group">
        <Text class="text-[13px] text-foreground group-hover:text-primary-foreground group-focus:text-primary-foreground">Open</Text>
      </MenuItem>
      <MenuItem
        destructive
        onSelect={() => confirmArchive(props.agent().id, props.agent().title, props.agent().state !== "ended")}
        class="rounded-[6px] px-2 py-[5px] hover:bg-destructive focus:bg-destructive group"
      >
        <Text class="text-[13px] text-destructive group-hover:text-primary-foreground group-focus:text-primary-foreground">Archive…</Text>
      </MenuItem>
    </ContextMenu>
  );
}

function Section(props: { k: SectionKey }) {
  const list = () => sections()[props.k];
  return (
    <If when={list().length > 0}>
      <View class="gap-[1px] pb-2">
        <View class="flex-row items-center gap-1.5 px-4 pb-1 pt-2">
          <Text class="text-[11px] font-semibold text-muted-foreground">{TITLES[props.k]}</Text>
          <If when={props.k === "needs"}>
            <View class="h-[16px] min-w-[16px] items-center justify-center rounded-full bg-warning px-1">
              <Text class="text-[10px] font-bold text-primary-foreground">{String(list().length)}</Text>
            </View>
          </If>
        </View>
        <Each of={list()} key={(a) => a.id}>
          {(a) => <AgentRow agent={a} />}
        </Each>
      </View>
    </If>
  );
}

function Connection() {
  const s = () => coreStatus();
  const ok = () => s().running && s().connected;
  return (
    <View class="flex-row items-center gap-2 px-4 py-2.5">
      <View class={`h-[7px] w-[7px] rounded-full ${ok() ? "bg-success" : "bg-warning"}`} />
      <Text class="flex-1 text-[11px] text-muted-foreground" style={{ numberOfLines: 1 }}>
        {ok() ? `herdr-core ${s().hc ?? ""}`.trim() : s().running ? "Connecting to herdr-core…" : s().error || "Starting ADE core…"}
      </Text>
    </View>
  );
}

export function Sidebar() {
  const empty = () => {
    const s = sections();
    return !s.needs.length && !s.working.length && !s.review.length && !s.recent.length && !s.ended.length;
  };
  return (
    <View class="h-full w-[280px] border-r border-sidebar-border bg-sidebar" macos={{ backdrop: { material: "sidebar", blending: "behindWindow" } }}>
      {/* The title bar's row: the window's buttons sit at the left. */}
      <View class="h-[52px] flex-row items-center justify-end gap-0.5 pr-3">
        <IconButton icon="compose" label="New agent (⌘N)" onPress={() => setNewAgentOpen(true)} />
      </View>
      <View class="px-3 pb-2">
        <View class="h-[28px] flex-row items-center gap-1.5 rounded-[7px] bg-selection px-2">
          <Icon name="search" size={13} tint={tint("muted-foreground")} />
          <Input
            value={sidebarFilter()}
            onChange={({ value }) => setFilter(value)}
            placeholder="Search"
            accessibilityLabel="Search agents"
            class="flex-1 text-[13px] text-foreground"
          />
        </View>
      </View>
      <Scroll class="flex-1" contentClass="pb-3">
        <If
          when={!empty()}
          else={
            <View class="items-center gap-1.5 px-6 pt-10">
              <Text class="text-[12.5px] font-medium text-muted-foreground">{sidebarFilter() ? "No matches" : "No agents yet"}</Text>
              <Text class="text-center text-[11.5px] text-faint">{sidebarFilter() ? "Try another word." : "Start one with ⌘N."}</Text>
            </View>
          }
        >
          <Section k="needs" />
          <Section k="working" />
          <Section k="review" />
          <Section k="recent" />
          <Section k="ended" />
        </If>
      </Scroll>
      <View class="border-t border-sidebar-border">
        <Connection />
      </View>
    </View>
  );
}
