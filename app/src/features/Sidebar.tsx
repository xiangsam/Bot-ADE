// The sidebar, in the manner of Alma and Mail: a quiet grey column of one-line rows. Workspace
// chips narrow it to one repo; sections say what needs you, what works, then when the rest last moved.
import { createMotion, effect, keymap, Scroll, Text, View, type ViewRef } from "nsh";
import { Menu } from "nsh/desktop";
import type { Agent, Worktree } from "../lib/core";
import { listTime, shortPath } from "../lib/format";
import { agentMenu, worktreeMenu } from "./actions";
import {
  coreStatus,
  focusComposer,
  isListActive,
  select,
  selectAdjacent,
  selectedAgentId,
  selectedWorkspace,
  setArchiveOpen,
  setListActive,
  setNewAgentOpen,
  setPaletteOpen,
  setWorkspace,
  sidebarWidth,
  TIME_ORDER,
  TIME_TITLES,
  timeSections,
  toggleSidebar,
  workspaces,
  workspaceWorktrees,
  type TimeKey,
} from "../store";
import { IconButton } from "../ui/Button";
import { Icon, ProviderGlyph } from "../ui/Icon";
import { dur, reduced, settle } from "../ui/motion";
import { Spinner, stateLabel } from "../ui/Status";
import { tint } from "../ui/theme";

/** What the row's tooltip and VoiceOver say besides its title. */
function detail(a: Agent): string {
  const where = a.worktree ? `${a.worktree.repoName} · ${a.worktree.branch}` : a.project;
  if (a.role === "setup") return `${where} · ${a.state === "ended" ? (a.exitCode ? `setup failed (exit ${a.exitCode})` : "setup done") : "running setup"}`;
  if (a.role === "service") return `${where} · server`;
  if (a.state === "blocked") return `${where} · ${a.statusMsg ? `waiting: ${a.statusMsg}` : "waiting for you"}`;
  if (a.state === "working" && a.statusMsg) return `${where} · ${a.statusMsg}`;
  return `${a.providerLabel} · ${where}`;
}

// Rows that already played their entrance: only an agent new to the sidebar rises in.
const seen = new Set<string>();
let primed = false;
const sidebarFocused = isListActive;
export const deactivateSidebar = () => setListActive(false);

/** The right end of a row: what it needs (a dot), that it works (a ring), else when it last moved. */
function Trailing(props: { agent: Agent }) {
  const a = () => props.agent;
  const quiet = () => !a().unread && (a().state === "idle" || a().state === "done" || a().state === "ended");
  return (
    <View class="flex-row items-center gap-1.5">
      <If when={a().worktree && !a().role}>
        <Icon name="branch" size={11} tint={tint("faint")} />
      </If>
      <If when={a().state === "working" || a().state === "starting"}>
        <Spinner size={11} role="faint" />
      </If>
      <If when={a().state === "blocked"}>
        <View class="h-[7px] w-[7px] rounded-full bg-warning" />
      </If>
      <If when={a().state === "error"}>
        <View class="h-[7px] w-[7px] rounded-full bg-destructive" />
      </If>
      <If when={a().unread && a().state !== "working" && a().state !== "blocked" && a().state !== "error"}>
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

function AgentRow(props: { agent: () => Agent }) {
  const selected = () => selectedAgentId() === props.agent().id;
  const fresh = primed && !seen.has(props.agent().id);
  seen.add(props.agent().id);
  const m = createMotion(fresh && !reduced() ? { initial: { opacity: 0, translateY: 4 } } : undefined);
  if (fresh && !reduced()) m.play({ keyframes: { opacity: [0, 1], translateY: [4, 0] }, duration: dur.base, easing: settle });
  let ref: ViewRef | undefined;
  effect(() => {
    if (selected() && sidebarFocused()) ref?.focus();
  });
  const a = () => props.agent();
  const active = () => selected() || a().unread || a().state === "working" || a().state === "blocked";
  return (
    <View
      ref={(r: ViewRef) => (ref = r)}
      role="option"
      accessibilityLabel={`${a().title}, ${detail(a())}, ${stateLabel(a().state, a().unread)}`}
      accessibilityState={{ selected: selected() }}
      tooltip={detail(a())}
      focusable
      onPress={() => {
        // The selected row pressed again (Return on it, or a second click) goes on to the composer.
        if (selected() && isListActive()) return focusComposer();
        setListActive(true);
        select(a().id);
      }}
      onContextMenu={(e) => Menu.popup(agentMenu(a()), e.pagePosition)}
      style={m.style}
      class={`mx-2 h-[30px] flex-row items-center gap-2 rounded-[7px] px-2 transition-colors duration-150 ${selected() ? "bg-selection" : "hover:bg-hover"} active:bg-pressed focus-visible:outline-2 focus-visible:outline-ring`}
    >
      <ProviderGlyph provider={a().provider} size={13} active={active()} />
      <Text
        class={`min-w-0 flex-1 text-[13px] ${a().unread ? "font-semibold text-foreground" : a().state === "ended" ? "text-muted-foreground" : "text-foreground"}`}
        style={{ numberOfLines: 1 }}
      >
        {a().title}
      </Text>
      <Trailing agent={a()} />
    </View>
  );
}

function SectionTitle(props: { title: string; count?: number }) {
  return (
    <View class="flex-row items-center px-4 pb-1 pt-3" role="header">
      <Text class="flex-1 text-[11px] font-medium text-faint">{props.title}</Text>
      <If when={props.count}>
        <Text class="text-[11px] text-faint" style={{ fontVariant: ["tabular-nums"] }}>
          {String(props.count)}
        </Text>
      </If>
    </View>
  );
}

function Section(props: { k: TimeKey }) {
  const list = () => timeSections()[props.k];
  return (
    <If when={list().length > 0}>
      <View class="gap-[1px]">
        <SectionTitle title={TIME_TITLES[props.k]} count={props.k === "needs" ? list().length : undefined} />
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

function WorktreeRow(props: { tree: () => Worktree }) {
  const w = () => props.tree();
  return (
    <View
      role="button"
      focusable
      accessibilityLabel={`Worktree ${w().branch}${worktreeSummary(w()) ? `, ${worktreeSummary(w())}` : ""}. Actions`}
      onPress={(e) => Menu.popup(worktreeMenu(w()), e?.pagePosition)}
      onContextMenu={(e) => Menu.popup(worktreeMenu(w()), e.pagePosition)}
      tooltip={shortPath(w().path)}
      class="mx-2 h-[28px] flex-row items-center gap-2 rounded-[7px] px-2 hover:bg-hover active:bg-pressed focus-visible:outline-2 focus-visible:outline-ring"
    >
      <Icon name="branch" size={13} tint={tint("faint")} />
      <Text class="min-w-0 flex-1 text-[13px] text-foreground" style={{ numberOfLines: 1 }}>
        {w().branch}
      </Text>
      <Text class={`text-[11px] ${w().status?.merged ? "text-success" : "text-faint"}`} style={{ fontVariant: ["tabular-nums"] }}>
        {worktreeSummary(w())}
      </Text>
    </View>
  );
}

function Chip(props: { k: string | null; name: string; attention?: number }) {
  const on = () => selectedWorkspace() === props.k;
  return (
    <View
      role="radio"
      focusable
      accessibilityLabel={props.k ? `Workspace ${props.name}${props.attention ? `, ${props.attention} need you` : ""}` : "All workspaces"}
      accessibilityState={{ checked: on() }}
      tooltip={props.k ? shortPath(props.k) : undefined}
      onPress={() => setWorkspace(on() && props.k ? null : props.k)}
      class={`h-[26px] flex-row items-center gap-1 rounded-[7px] px-2 transition-colors duration-150 ${on() ? "bg-card shadow-sm" : "hover:bg-hover"} focus-visible:outline-2 focus-visible:outline-ring`}
    >
      <Text class={`text-[13px] ${on() ? "font-medium text-foreground" : "text-muted-foreground"}`} style={{ numberOfLines: 1 }}>
        {props.name}
      </Text>
      <If when={(props.attention ?? 0) > 0}>
        <View class="h-[6px] w-[6px] rounded-full bg-warning" />
      </If>
    </View>
  );
}

/** Workspace chips: All, then each repo, as text that sits on a white pill when chosen. */
function Workspaces() {
  return (
    <If when={workspaces().length > 1}>
      <View class="pb-1">
        <SectionTitle title="Workspaces" />
        <View class="flex-row flex-wrap gap-0.5 px-2" role="radiogroup" accessibilityLabel="Workspaces">
          <Chip k={null} name="All" />
          <Each of={workspaces().slice(0, 12)} key={(w) => w.key}>
            {(w) => <Chip k={w().key} name={w().name} attention={w().attention} />}
          </Each>
        </View>
      </View>
    </If>
  );
}

function Footer() {
  const s = () => coreStatus();
  const ok = () => s().running && s().connected;
  return (
    <View class="h-[36px] flex-row items-center gap-2 pl-4 pr-2">
      <View class={`h-[6px] w-[6px] rounded-full ${ok() ? "bg-success" : "bg-warning"}`} />
      <Text class="flex-1 text-[11px] text-faint" style={{ numberOfLines: 1 }}>
        {ok() ? `herdr-core ${s().hc ?? ""}`.trim() : s().running ? "Connecting to herdr-core…" : s().error || "Starting ADE core…"}
      </Text>
      <IconButton icon="archive" label="Archived Sessions" shortcut="⇧⌘A" tone="muted" size="small" onPress={() => setArchiveOpen(true)} />
    </View>
  );
}

export function Sidebar() {
  const empty = () => TIME_ORDER.every((k) => timeSections()[k].length === 0);
  effect(() => {
    if (primed) return;
    if (TIME_ORDER.some((k) => timeSections()[k].length)) primed = true;
  });
  setTimeout(() => (primed = true), 1500);
  effect(() => {
    if (!sidebarFocused()) return;
    return keymap.bind(
      { up: () => selectAdjacent(-1), down: () => selectAdjacent(1), enter: focusComposer, tab: focusComposer },
      { when: "notEditing", repeat: true },
    );
  });
  return (
    <View class="h-full border-r border-sidebar-border bg-sidebar" style={{ width: sidebarWidth() }} macos={{ backdrop: { material: "sidebar", blending: "behindWindow" } }}>
      {/* The title bar's row: the window's buttons, then the sidebar's own tools; it drags the window. */}
      <View class="h-[52px] flex-row items-center gap-0.5 pl-[84px] pr-3" desktop={{ windowDrag: true }}>
        <IconButton icon="sidebar" label="Hide Sidebar" shortcut="⌃⌘S" tone="muted" onPress={toggleSidebar} />
        <IconButton icon="search" label="Search" shortcut="⌘K" tone="muted" onPress={() => setPaletteOpen(true)} />
        <View class="flex-1" />
        <IconButton icon="compose" label="New Agent" shortcut="⌘N" tone="muted" onPress={() => setNewAgentOpen(true)} />
      </View>
      <Scroll class="flex-1" contentClass="pb-3" role="listbox" accessibilityLabel="Agents" onFocusIn={() => setListActive(true)}>
        <Workspaces />
        <If
          when={!empty()}
          else={
            <View class="items-center gap-1 px-6 pt-10">
              <Text class="text-[13px] font-medium text-muted-foreground">No agents yet</Text>
              <Text class="text-center text-[12px] text-faint">Start one with ⌘N.</Text>
            </View>
          }
        >
          <View>
            <Section k="needs" />
            <Section k="working" />
            <Section k="today" />
            <Section k="yesterday" />
            <Section k="week" />
            <Section k="older" />
          </View>
        </If>
        <If when={selectedWorkspace() && workspaceWorktrees().length > 0}>
          <View class="gap-[1px]">
            <SectionTitle title="Worktrees" />
            <Each of={workspaceWorktrees()} key={(w) => w.id}>
              {(w) => <WorktreeRow tree={w} />}
            </Each>
          </View>
        </If>
      </Scroll>
      <Footer />
    </View>
  );
}
