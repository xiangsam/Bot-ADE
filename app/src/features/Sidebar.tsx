// The inbox: every agent grouped by what it needs from you.
import { createMotion, effect, keymap, Scroll, Text, View, type ViewRef } from "nsh";
import { Input } from "nsh/base";
import { Menu } from "nsh/desktop";
import type { Agent, Worktree } from "../lib/core";
import { relativeTime, shortPath } from "../lib/format";
import { agentMenu, worktreeMenu } from "./actions";
import {
  coreStatus,
  isFolded,
  projectGroups,
  setGrouping,
  sidebarGrouping,
  toggleFolded,
  type ProjectGroup,
  focusComposer,
  isListActive,
  select,
  selectAdjacent,
  setListActive,
  selectedAgentId,
  sections,
  setFilter,
  setArchiveOpen,
  setNewAgentOpen,
  sidebarFilter,
  type SectionKey,
  sidebarWidth,
} from "../store";
import { IconButton } from "../ui/Button";
import { Icon, ProviderMark } from "../ui/Icon";
import { dur, reduced, settle } from "../ui/motion";
import { isQuiet, stateLabel, StatusDot } from "../ui/Status";
import { tint } from "../ui/theme";


const TITLES: Record<SectionKey, string> = {
  needs: "Needs You",
  working: "Working",
  review: "Review",
  recent: "Recent",
  ended: "Ended",
};

/** Where it works: the project, or in a worktree its branch (in the projects grouping the
 * headers already say so, and the row says what it is doing). */
function subtitle(a: Agent, grouped = false): string {
  const where = grouped ? "" : a.worktree ? a.worktree.branch : a.project;
  const ended = a.role === "setup" ? (a.exitCode ? `failed (exit ${a.exitCode})` : "done") : "ended";
  if (a.role === "setup" && a.state !== "ended") return [where, "Running setup…"].filter(Boolean).join(" · ");
  if (a.state === "blocked") return a.statusMsg ? `Waiting · ${a.statusMsg}` : "Waiting for you";
  if (a.state === "working") return a.statusMsg || [where, "working"].filter(Boolean).join(" · ");
  if (a.state === "ended") return [where, ended].filter(Boolean).join(" · ");
  if (a.role === "service") return [where, "server"].filter(Boolean).join(" · ");
  return where || a.providerLabel;
}

// Rows that already played their entrance. Launch and search filtering never animate;
// only an agent that is new to the sidebar rises in.
const seen = new Set<string>();
let primed = false;
// The sidebar is the active list (a row was clicked, or keyboard focus is in it): ↑/↓ move the
// selection, as in Mail's list, and Return or Tab goes to the composer. Focus moving into the main
// area (composer, terminal) ends it.
const sidebarFocused = isListActive;
export const deactivateSidebar = () => setListActive(false);

function AgentRow(props: { agent: () => Agent; indent?: boolean; grouped?: boolean }) {
  const selected = () => selectedAgentId() === props.agent().id;
  const fresh = primed && !seen.has(props.agent().id);
  seen.add(props.agent().id);
  const m = createMotion(fresh && !reduced() ? { initial: { opacity: 0, translateY: 6 } } : undefined);
  if (fresh && !reduced()) m.play({ keyframes: { opacity: [0, 1], translateY: [6, 0] }, duration: dur.base, easing: settle });
  let ref: ViewRef | undefined;
  effect(() => {
    if (selected() && sidebarFocused()) ref?.focus();
  });
  return (
    <View
      ref={(r: ViewRef) => (ref = r)}
      role="option"
      accessibilityLabel={`${props.agent().title}, ${props.agent().providerLabel}, ${props.agent().project}, ${stateLabel(props.agent().state, props.agent().unread)}`}
      accessibilityState={{ selected: selected() }}
      focusable
      onPress={() => {
        // The selected row pressed again (Return on it, or a second click) goes on to the composer.
        if (selected() && isListActive()) return focusComposer();
        setListActive(true);
        select(props.agent().id);
      }}
      onContextMenu={(e) => {
        Menu.popup(agentMenu(props.agent()), e.pagePosition);
      }}
      style={m.style}
      class={`mx-2 flex-row items-center gap-2.5 rounded-[6px] ${props.indent ? "pl-[22px]" : "pl-2"} pr-2 py-[6px] transition-colors duration-150 ${selected() ? "bg-selection" : "hover:bg-hover"} active:bg-pressed focus-visible:outline-2 focus-visible:outline-ring`}
    >
      <ProviderMark provider={props.agent().provider} size={20} />
      <View class="min-w-0 flex-1">
        <Text class={`text-[13px] ${props.agent().unread ? "font-semibold" : "font-normal"} text-foreground`} style={{ numberOfLines: 1 }}>
          {props.agent().title}
        </Text>
        <Text class={`text-[11px] ${props.agent().state === "blocked" ? "text-warning-text" : "text-muted-foreground"}`} style={{ numberOfLines: 1 }}>
          {subtitle(props.agent(), props.grouped)}
        </Text>
      </View>
      <View class="items-end gap-1">
        <Text class="text-[11px] text-muted-foreground">{relativeTime(props.agent().activityMs)}</Text>
        <View class="h-[7px] w-[7px] items-center justify-center">
          <If when={!isQuiet(props.agent().state, props.agent().unread) && props.agent().state !== "ended"}>
            <StatusDot state={props.agent().state} unread={props.agent().unread} size={7} />
          </If>
        </View>
      </View>
    </View>
  );
}

function Section(props: { k: SectionKey }) {
  const list = () => sections()[props.k];
  return (
    <If when={list().length > 0}>
      <View class="gap-[1px] pb-2">
        <View class="flex-row items-center gap-1.5 px-4 pb-1 pt-2" role="header">
          <Text class="flex-1 text-[11px] font-semibold text-muted-foreground">{TITLES[props.k]}</Text>
          <If when={props.k === "needs"}>
            <View class="h-[16px] min-w-[18px] items-center justify-center rounded-full bg-selection px-1.5">
              <Text class="text-[11px] font-semibold text-muted-foreground">{String(list().length)}</Text>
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

/** "2 changed · 3 ahead", "Merged", or nothing: what a worktree holds that its base doesn't. */
export function worktreeSummary(w: Worktree): string {
  const st = w.status;
  if (!st) return "";
  if (!st.exists) return "Folder missing";
  const parts: string[] = [];
  if (st.dirty) parts.push(`${st.dirty} changed`);
  if (st.merged) parts.push("Merged");
  else if (st.ahead) parts.push(`${st.ahead} ahead`);
  return parts.join(" · ");
}

function WorktreeRow(props: { tree: () => Worktree; count: number }) {
  return (
    <View
      role="group"
      accessible
      accessibilityLabel={`Worktree ${props.tree().branch}${worktreeSummary(props.tree()) ? `, ${worktreeSummary(props.tree())}` : ""}`}
      accessibilityActions={[{ name: "menu", label: "Show worktree actions" }]}
      onAccessibilityAction={() => Menu.popup(worktreeMenu(props.tree()))}
      onContextMenu={(e) => Menu.popup(worktreeMenu(props.tree()), e.pagePosition)}
      tooltip={shortPath(props.tree().path)}
      class="group mx-2 h-[24px] flex-row items-center gap-1.5 rounded-[6px] pl-[22px] pr-1 hover:bg-hover"
    >
      <Icon name="branch" size={12} tint={tint("muted-foreground")} />
      <Text class="min-w-0 flex-1 text-[12px] text-muted-foreground" style={{ numberOfLines: 1 }}>
        {props.tree().branch}
      </Text>
      <Text class={`text-[11px] ${props.tree().status?.merged ? "text-success" : "text-faint"}`} style={{ fontVariant: ["tabular-nums"] }}>
        {worktreeSummary(props.tree())}
      </Text>
      <View class="opacity-0 group-hover:opacity-100">
        <IconButton icon="more" label={`Actions for ${props.tree().branch}`} size="small" tone="muted" onPress={() => Menu.popup(worktreeMenu(props.tree()))} />
      </View>
    </View>
  );
}

/** One repo: a disclosure header, its own agents, then each worktree's branch and agents. */
function ProjectSection(props: { group: () => ProjectGroup }) {
  const open = () => !isFolded(props.group().key);
  return (
    <View class="gap-[1px] pb-1.5">
      <View
        role="button"
        focusable
        accessibilityLabel={`${props.group().name}, ${open() ? "expanded" : "collapsed"}`}
        accessibilityState={{ expanded: open() }}
        onPress={() => toggleFolded(props.group().key)}
        tooltip={shortPath(props.group().path)}
        class="mx-2 h-[26px] flex-row items-center gap-1.5 rounded-[6px] px-2 hover:bg-hover focus-visible:outline-2 focus-visible:outline-ring"
      >
        <View class={`transition-transform duration-150 motion-reduce:transition-none ${open() ? "rotate-90" : "rotate-0"}`}>
          <Icon name="chevron-right" size={10} weight={2} tint={tint("muted-foreground")} />
        </View>
        <Icon name="folder" size={13} tint={tint("muted-foreground")} />
        <Text class="flex-1 text-[11px] font-semibold text-muted-foreground" style={{ numberOfLines: 1 }}>
          {props.group().name}
        </Text>
      </View>
      <If when={open()}>
        <Each of={props.group().local} key={(a) => a.id}>
          {(a) => <AgentRow agent={a} grouped />}
        </Each>
        <Each of={props.group().worktrees} key={(w) => w.tree.id}>
          {(w) => (
            <View class="gap-[1px]">
              <WorktreeRow tree={() => w().tree} count={w().agents.length} />
              <Each of={w().agents} key={(a) => a.id}>
                {(a) => <AgentRow agent={a} indent grouped />}
              </Each>
            </View>
          )}
        </Each>
      </If>
    </View>
  );
}

function groupingMenu() {
  return [
    { label: "Group by Status", checked: sidebarGrouping() === "status", onSelect: () => setGrouping("status") },
    { label: "Group by Project", checked: sidebarGrouping() === "projects", onSelect: () => setGrouping("projects") },
  ];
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
    if (sidebarGrouping() === "projects") return projectGroups().length === 0;
    const s = sections();
    return !s.needs.length && !s.working.length && !s.review.length && !s.recent.length && !s.ended.length;
  };
  // Everything in the first snapshot counts as already seen: rows animate only once
  // the sidebar has shown its first agents, or has been empty for a moment.
  effect(() => {
    if (primed) return;
    const s = sections();
    if ([...s.needs, ...s.working, ...s.review, ...s.recent, ...s.ended].length || projectGroups().length) primed = true;
  });
  setTimeout(() => (primed = true), 1500);
  effect(() => {
    if (!sidebarFocused()) return;
    return keymap.bind(
      // Return on a focused row presses it (see AgentRow); this covers the list without row focus.
      { up: () => selectAdjacent(-1), down: () => selectAdjacent(1), enter: focusComposer, tab: focusComposer },
      { when: "notEditing", repeat: true },
    );
  });
  return (
    <View class="h-full border-r border-sidebar-border bg-sidebar" style={{ width: sidebarWidth() }} macos={{ backdrop: { material: "sidebar", blending: "behindWindow" } }}>
      {/* The title bar's row: the window's buttons sit at the left, and it drags the window. */}
      <View class="h-[52px] flex-row items-center justify-end gap-0.5 pr-3" desktop={{ windowDrag: true }}>
        <IconButton icon="compose" label="New Agent" shortcut="⌘N" tone="muted" onPress={() => setNewAgentOpen(true)} />
      </View>
      <View class="px-3 pb-2">
        <View class="h-[28px] flex-row items-center gap-1.5 rounded-[6px] bg-selection px-2 focus-within:outline-2 focus-within:outline-ring">
          <Icon name="search" size={13} tint={tint("muted-foreground")} />
          <Input
            value={sidebarFilter()}
            onChange={({ value }) => setFilter(value)}
            placeholder="Search"
            accessibilityLabel="Search agents"
            class="flex-1 text-[13px] text-foreground"
          />
          {/* Mail's filter button: how the list is grouped. */}
          <View
            role="button"
            focusable
            accessibilityLabel={sidebarGrouping() === "projects" ? "Grouped by project. Change grouping" : "Grouped by status. Change grouping"}
            tooltip="Group by Status or Project"
            onPress={(e) => Menu.popup(groupingMenu(), e?.pagePosition)}
            class="h-[20px] w-[20px] items-center justify-center rounded-[4px] hover:bg-hover focus-visible:outline-2 focus-visible:outline-ring"
          >
            <Icon name={sidebarGrouping() === "projects" ? "folder" : "list"} size={13} tint={sidebarGrouping() === "projects" ? tint("primary") : tint("muted-foreground")} />
          </View>
        </View>
      </View>
      <Scroll
        class="flex-1"
        contentClass="pb-3"
        role="listbox"
        accessibilityLabel="Agents"
        onFocusIn={() => setListActive(true)}

      >
        <If
          when={!empty()}
          else={
            <View class="items-center gap-1.5 px-6 pt-10">
              <Text class="text-[13px] font-medium text-muted-foreground">{sidebarFilter() ? "No matches" : "No agents yet"}</Text>
              <Text class="text-center text-[12px] text-muted-foreground">{sidebarFilter() ? "Try another word." : "Start one with ⌘N."}</Text>
            </View>
          }
        >
          <If
            when={sidebarGrouping() === "projects"}
            else={
              <View>
                <Section k="needs" />
                <Section k="working" />
                <Section k="review" />
                <Section k="recent" />
                <Section k="ended" />
              </View>
            }
          >
            <View class="pt-1">
              <Each of={projectGroups()} key={(g) => g.key}>
                {(g) => <ProjectSection group={g} />}
              </Each>
            </View>
          </If>
        </If>
      </Scroll>
      <View class="flex-row items-center border-t border-sidebar-border pr-2">
        <View class="flex-1">
          <Connection />
        </View>
        <IconButton icon="archive" label="Archived Sessions" shortcut="⇧⌘A" tone="muted" size="small" onPress={() => setArchiveOpen(true)} />
      </View>
    </View>
  );
}
