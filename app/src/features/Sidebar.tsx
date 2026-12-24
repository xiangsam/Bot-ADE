// The sidebar, in the manner of Alma and Mail: a quiet grey column of one-line rows. Workspace
// chips narrow it to one repo; sections say what needs you, what works, then when the rest last moved.
import { tr } from "../lib/i18n";
import { computed, createMotion, effect, keymap, Scroll, signal, Text, View, type ViewRef } from "nsh";
import { Menu } from "nsh/desktop";
import type { Agent, Worktree } from "../lib/core";
import { elapsed, listTime, shortPath } from "../lib/format";
import { keyLabel } from "../lib/commands";
import { agentMenu, confirmArchive, worktreeMenu } from "./actions";
import { modeIcon } from "../lib/modeicons";
import { steady, stopAgent,
  updateState,
  downloadUpdate,
  installUpdate,
  clock,
  botRowAgent,
  allThreadsShown,
  foldedCue,
  needsIn,
  setAllThreadsShown,
  setThreadsOpen,
  threadAsks,
  threadKind,
  threadRows,
  threadsOpen,
  workersApart,
  workOf,
  coreStatus,
  hcInstalling,
  installHerdrCore,
  canUndoArchive,
  undoArchive,
  startBot,
  botStarting,
  focusComposer,
  isListActive,
  select,
  selectAdjacent,
  selectedAgentId,
  selectedWorkspace,
  setArchiveOpen,
  openSettings,
  setListActive,
  isCmdHeld,
  agentNumberOf,
  setPaletteOpen,
  setWorkspace,
  sidebarWidth,
  TIME_ORDER,
  TIME_TITLES,
  timeSections,
  toggleSidebar,
  workspaces,
  workspaceWorktrees,
  agentOffline,
  isRemote,
  machineNotes,
  foldOpen,
  foldShown,
  nestedShown,
  swarmWorkers,
  agentById,
  setFoldOpen,
  OPEN_SECTIONS,
  machineName,
  offlineText,
  offlineCue,
  machineBySlug,
  type MachineNote,
  type FoldKey,
  type TimeKey, archShown, archTarget, showArch, mapped, placeOf, startNewAgent } from "../store";
import { countsText, leadsSwarm, setSwarmUnfolded, swarmAsks, swarmCounts, swarmOf, swarmUnfolded, workerIn } from "../lib/swarms";
import { machineDotClass, machineStateText } from "./Machines";
import { IconButton } from "../ui/Button";
import { PickDown } from "../ui/PickMenu";
import { newMenuItems } from "./NewMenu";
import { newThreadMenu, threadMenu } from "./Threads";
import { Icon, moodOf, ProviderGlyph, ShepherdAvatar } from "../ui/Icon";
import { WHEEL_LINE, dur, reduced, settle } from "../ui/motion";
import { Spinner, stateLabel } from "../ui/Status";
import { tint } from "../ui/theme";
import { tip } from "../ui/Tip";

/** What the row's tooltip and VoiceOver say besides its title. */
function detail(a: Agent): string {
  const where = a.worktree ? `${a.worktree.repoName} · ${a.worktree.branch}` : a.project;
  if (a.role === "setup") return `${where} · ${a.state === "ended" ? (a.exitCode ? `setup failed (exit ${a.exitCode})` : "setup done") : "running setup"}`;
  if (a.role === "service") return `${where} · server`;
  if (a.role === "script") return `${where} · script · ${a.state === "ended" ? (a.exitCode ? `failed (exit ${a.exitCode})` : "done") : "running"}`;
  if (a.state === "blocked") return `${where} · ${a.statusMsg ? `waiting: ${a.statusMsg}` : "waiting for you"}`;
  if (a.state === "working" && a.statusMsg) return `${where} · ${a.statusMsg}`;
  return `${a.providerLabel} · ${where}`;
}

// Rows that already played their entrance: only an agent new to the sidebar rises in.
const seen = new Set<string>();
let primed = false;
const sidebarFocused = isListActive;
export const deactivateSidebar = () => setListActive(false);

/** A coding agent's permission mode as a glyph, as Alma's rows show it, quiet like the rest of the
 * row (the "asks nothing" modes are a bolt, not an alarm); the selected row's in the accent. */
function ModeMark(props: { agent: Agent; selected: boolean }) {
  const icon = computed(() => modeIcon(props.agent.provider, props.agent.modeLabel));
  return (
    <View tooltip={tip(props.agent.modeLabel ?? "Default permissions")} accessible accessibilityLabel={`Mode: ${props.agent.modeLabel ?? "Default permissions"}`}>
      <Icon name={icon()} size={12} tint={tint(props.selected ? "primary" : "faint")} />
    </View>
  );
}

/** The right end of a row: what it needs (a dot), that it works (a ring), else when it last moved;
 * before it, its mode, its worktree, and a leaf while its CLI sleeps. Hovered, Archive and Stop
 * take the time's place. */
function Trailing(props: { agent: Agent; selected: boolean; hovered: boolean }) {
  // As shown: a turn that just ended keeps its spinner a moment (see `shownState`).
  const a = () => steady(props.agent)!;
  const quiet = () => !a().unread && (a().state === "idle" || a().state === "done" || a().state === "ended");
  const coding = () => !a().role && (a().provider === "claude" || a().provider === "codex");
  // A leaf while its CLI sleeps: snoozed by Shepherd (a message wakes it), or stopped with a session to resume.
  const asleep = () => !!a().asleep || (a().state === "ended" && !a().role && a().provider !== "shell");
  const live = () => a().state !== "ended";
  // Its machine away: nothing it says is current, so nothing turns or counts, and nothing that
  // needs the machine is offered on hover.
  const away = () => agentOffline(a());
  const busy = () => a().state === "working" || a().state === "starting";
  // A coordinator that rests while its swarm goes on: its row says how the swarm stands.
  const swarm = () => (leadsSwarm(a()) && !busy() && a().state !== "blocked" && a().state !== "error" ? swarmOf(a()) : undefined);
  const asks = () => swarmAsks(swarm()) || (swarm()?.status === "active" && swarmWorkers(a()).some((w) => w.state === "blocked" || w.state === "error"));
  const teamBusy = () => (swarm() && swarm()!.status !== "done" && !asks() && !away() ? swarmWorkers(a()).filter((w) => w.state === "working" || w.state === "starting") : []);
  const since = () => Math.min(...teamBusy().map((w) => w.workingSinceMs ?? clock()));
  const own = () => !asks() && !teamBusy().length;
  return (
    <View class="flex-row items-center gap-1.5">
      <If when={coding() && (props.hovered || !leadsSwarm(a()) || !swarmWorkers(a()).length)}>
        <ModeMark agent={a()} selected={props.selected} />
      </If>
      <If when={a().worktree && !a().role}>
        <Icon name="branch" size={11} tint={tint("faint")} />
      </If>
      <If when={props.hovered && a().role !== "bot" && !away()}>
        <View class="flex-row items-center">
          <IconButton icon="archive" label="Archive" tone="muted" size="small" onPress={() => void confirmArchive(a().id, a().title, live())} />
          <If when={live()}>
            <IconButton icon="stop" label={`Stop ${a().providerLabel}`} tone="muted" size="small" onPress={() => stopAgent(a().id)} />
          </If>
        </View>
      </If>
      <If when={!props.hovered || a().role === "bot" || away()}>
      <If when={asks()}>
        <View class="h-[7px] w-[7px] rounded-full bg-warning" />
      </If>
      <If when={teamBusy().length}>
        <Text class="text-[11px] text-faint" style={{ fontVariant: ["tabular-nums"] }}>
          {elapsed(clock() - since())}
        </Text>
        <Spinner size={11} role="faint" />
      </If>
      <If when={own() && asleep() && quiet()}>
        <View
          tooltip={tip(a().asleep ? "Snoozed: its CLI was stopped to save memory. Send a message to wake it." : "Stopped: its CLI isn't running. Open it and press Resume to go on.")}
          accessible
          accessibilityLabel={a().asleep ? "Snoozed" : "Stopped"}
        >
          <Icon name="leaf" size={11} tint={tint("success")} />
        </View>
      </If>
      <If when={busy() && away()}>
        <View tooltip={tip(offlineCue(a()))} accessible accessibilityLabel={offlineCue(a())}>
          <Icon name="pause" size={11} tint={tint("faint")} />
        </View>
      </If>
      <If when={busy() && !away() && a().role !== "service"}>
        <If when={a().workingSinceMs && !a().role}>
          <Text class="text-[11px] text-faint" style={{ fontVariant: ["tabular-nums"] }}>
            {elapsed(clock() - a().workingSinceMs!)}
          </Text>
        </If>
        <Spinner size={11} role="faint" />
      </If>
      {/* A server that runs is fine, not busy: a steady dot, never a ring. */}
      <If when={a().role === "service" && a().state !== "ended" && a().state !== "error" && a().state !== "blocked"}>
        <View class="h-[6px] w-[6px] rounded-full bg-success" />
      </If>
      <If when={a().state === "blocked" || !!a().asks}>
        <View class="h-[7px] w-[7px] rounded-full bg-warning" />
      </If>
      <If when={a().state === "error"}>
        <View class="h-[7px] w-[7px] rounded-full bg-destructive" />
      </If>
      <If when={own() && !a().asks && a().unread && !busy() && a().state !== "blocked" && a().state !== "error"}>
        <View class="h-[7px] w-[7px] rounded-full bg-success" />
      </If>
      <If when={own() && quiet() && !a().asks && a().role !== "service"}>
        <Text class="text-[11px] text-faint" style={{ fontVariant: ["tabular-nums"] }}>
          {listTime(a().activityMs)}
        </Text>
      </If>
      </If>
    </View>
  );
}

/** An agent's row, and under a coordinator's the rows of its swarm's workers. */
function AgentRows(props: { agent: () => Agent }) {
  const team = () => nestedShown(props.agent());
  return (
    <View class="gap-[1px]">
      <AgentRow agent={props.agent} />
      <Each of={team()} key={(w) => w.id}>
        {(w, i) => <AgentRow agent={w} nested={() => (i() === team().length - 1 ? "last" : "more")} />}
      </Each>
    </View>
  );
}

/** From the coordinator's glyph down to a worker's row, as Finder's outlines: a rounded elbow on the
 * last one, a line that goes on past the others. */
function TreeLine(props: { last: boolean }) {
  return (
    <View class="h-[30px] w-[13px] shrink-0" style={{ pointerEvents: "none" }} accessibilityElementsHidden>
      <View class={`absolute left-[6px] top-[-1px] h-[16px] w-[8px] border-b border-l border-border ${props.last ? "rounded-bl-[5px]" : ""}`} />
      <If when={!props.last}>
        <View class="absolute bottom-0 left-[6px] top-[15px] border-l border-border" />
      </If>
    </View>
  );
}

function AgentRow(props: { agent: () => Agent; nested?: () => "last" | "more" }) {
  const selected = () => selectedAgentId() === props.agent().id && !archShown();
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
  // Its machine out of reach: dimmed, and the tooltip says since when.
  const offline = () => agentOffline(a());
  // One list for every machine: a remote row names its machine, small, after its title.
  // (Under its coordinator, whose row says it.)
  const badge = () => isRemote(a()) && !props.nested;
  const hovered = signal(false);
  // In a swarm: a worker goes by its name there; the coordinator's row folds and unfolds them.
  const title = () => (props.nested ? (a().swarm?.name ?? a().title) : a().title);
  const team = () => (props.nested ? undefined : leadsSwarm(a()) && swarmWorkers(a()).length ? swarmOf(a()) : undefined);
  const open = () => !!team() && swarmUnfolded(team()!);
  // Folded, the row says how many need the user (that they work, its own end says for all).
  const teamNeeds = () => swarmWorkers(a()).filter((w) => w.state === "blocked" || w.state === "error").length;
  const swarmWords = () => {
    const s = props.nested ? undefined : team();
    // (Its machine away, the row says that; how the swarm stood isn't current.)
    if (s && offline()) return "Swarm";
    if (s) return `${s.status === "done" ? "Swarm finished" : s.status === "paused" ? "Swarm paused" : swarmAsks(s) ? "Swarm waits for your reply" : "Swarm"}${s.status !== "done" && countsText(swarmCounts(s, agentById)) ? `, ${countsText(swarmCounts(s, agentById))}` : ""}`;
    const w = workerIn(a());
    return w ? `in the swarm “${w.title}”` : "";
  };
  const says = () => [detail(a()), swarmWords()].filter(Boolean).join(" · ");
  return (
    <View
      ref={(r: ViewRef) => (ref = r)}
      onMouseEnter={() => hovered.set(true)}
      onMouseLeave={() => hovered.set(false)}
      role="option"
      accessibilityLabel={`${title()}, ${isRemote(a()) ? `on ${machineName(a().machine)}, ` : ""}${offline() ? `${offlineText(a())}, ` : ""}${says()}, ${offline() && (a().state === "working" || a().state === "starting") ? "Was working" : stateLabel(a().state, a().unread)}`}
      accessibilityState={{ selected: selected(), ...(team() ? { expanded: open() } : {}) }}
      tooltip={tip(offline() ? offlineCue(a()) : says())}
      focusable
      onPress={() => {
        // The selected row pressed again (Return on it, or a second click) goes on to the composer.
        if (selected() && isListActive()) return focusComposer();
        setListActive(true);
        select(a().id);
      }}
      onContextMenu={(e) => Menu.popup(agentMenu(a()), e.pagePosition)}
      style={m.style}
      class={`mx-2 h-[30px] flex-row items-center rounded-[7px] px-2 transition-colors duration-150 ${selected() ? "bg-selection" : "hover:bg-hover"} active:bg-pressed focus-visible:outline-2 focus-visible:outline-ring`}
    >
      {/* Dimmed inside the row: the row's own opacity is its entrance motion's. */}
      <View class={`min-w-0 flex-1 flex-row items-center gap-2 ${offline() ? "opacity-50" : ""}`}>
      <If when={props.nested}>
        <TreeLine last={props.nested!() === "last"} />
      </If>
      <If when={a().role === "bot"} else={<ProviderGlyph provider={a().provider} size={13} active={active()} />}>
        <ShepherdAvatar size={20} mood={moodOf(steady(a()))} />
      </If>
      <Text
        class={`min-w-0 flex-1 text-[13px] ${a().unread ? "font-semibold text-foreground" : a().state === "ended" ? "text-muted-foreground" : "text-foreground"}`}
        style={{ numberOfLines: 1 }}
      >
        {title()}
      </Text>
      <If when={team()}>
        <View
          role="button"
          focusable
          accessibilityLabel={open() ? `Hide ${title()}'s workers` : `Show ${title()}'s workers`}
          accessibilityValue={{ text: countsText(swarmCounts(team()!, agentById)) }}
          onPress={() => setSwarmUnfolded(team()!.id, !open())}
          class="h-[18px] shrink-0 flex-row items-center gap-1 rounded-[5px] px-1 hover:bg-hover active:bg-pressed focus-visible:outline-2 focus-visible:outline-ring"
        >
          <If when={!open()}>
            <Text class={`text-[11px] ${teamNeeds() && !offline() ? "text-warning-text" : "text-faint"}`} style={{ fontVariant: ["tabular-nums"] }}>
              {teamNeeds() && !offline() ? `${teamNeeds()}/${swarmWorkers(a()).length}` : String(swarmWorkers(a()).length)}
            </Text>
          </If>
          <Icon name={open() ? "chevron-down" : "chevron-right"} size={10} tint={tint("faint")} />
        </View>
      </If>
      <If when={a().role === "bot"}>
        <ThreadsFold />
      </If>
      <If when={badge()}>
        <Text class="max-w-[64px] shrink-0 text-[10px] text-faint" style={{ numberOfLines: 1 }} tooltip={tip(`On ${machineName(a().machine)}`)}>
          {machineName(a().machine)}
        </Text>
      </If>
      {/* ⌘ held: its number (⌘1–⌘9) in place of its time or state. */}
      <If when={isCmdHeld() && agentNumberOf(a().id)} else={<Trailing agent={a()} selected={selected()} hovered={hovered()} />}>
        <Text class="rounded-[4px] bg-hover px-1 text-[11px] font-medium text-muted-foreground" style={{ fontVariant: ["tabular-nums"] }}>
          {`⌘${agentNumberOf(a().id)}`}
        </Text>
      </If>
      </View>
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

function Section(props: { k: TimeKey; list: () => Agent[] }) {
  const list = () => props.list();
  return (
    <If when={list().length > 0}>
      <View class="gap-[1px]">
        <SectionTitle title={TIME_TITLES[props.k]} count={props.k === "needs" ? list().length : undefined} />
        <Each of={list()} key={(a) => a.id}>
          {(a) => <AgentRows agent={a} />}
        </Each>
      </View>
    </If>
  );
}

/** The list: what needs you, what works, today and yesterday; then, folded, what last moved
 * earlier and Shepherd's workers. */
function Sections(props: { of: () => Record<TimeKey, Agent[]> }) {
  return (
    <View>
      <Each of={OPEN_SECTIONS} key={(k) => k}>
        {(k) => <Section k={k()} list={() => props.of()[k()]} />}
      </Each>
      <Fold k="earlier" title="Earlier" list={() => [...props.of().week, ...props.of().older]} />
      {/* With Shepherd running, they are beside its threads. */}
      <Fold k="shepherd" title={TIME_TITLES.shepherd} list={() => (workersApart() ? [] : props.of().shepherd)} />
    </View>
  );
}

/** A folded group: its title with how many, and (Shepherd's) how many work or wait; opened, its
 * rows. The agent selected shows even folded. */
function Fold(props: { k: FoldKey; title: string; list: () => Agent[] }) {
  const list = () => props.list();
  const open = () => foldOpen(props.k);
  const working = () => list().filter((a) => a.state === "working" || a.state === "starting").length;
  const waiting = () => list().filter((a) => a.state === "blocked").length;
  return (
    <If when={list().length > 0}>
      <View class="gap-[1px]">
        <View
          role="button"
          focusable
          onPress={() => setFoldOpen(props.k, !open())}
          accessibilityLabel={`${props.title}, ${list().length}${working() ? `, ${working()} working` : ""}${waiting() ? `, ${waiting()} waiting` : ""}. ${open() ? "Hide" : "Show"}`}
          accessibilityState={{ expanded: open() }}
          class="mx-2 flex-row items-center gap-1 rounded-[6px] px-2 pb-1 pt-3 hover:bg-hover focus-visible:outline-2 focus-visible:outline-ring"
        >
          <Text class="text-[11px] font-medium text-faint">{props.title}</Text>
          <Icon name={open() ? "chevron-down" : "chevron-right"} size={9} tint={tint("faint")} />
          <View class="flex-1" />
          <If when={!open() && waiting()}>
            <View class="h-[6px] w-[6px] rounded-full bg-warning" />
          </If>
          <If when={!open() && working()}>
            <Spinner size={9} role="faint" />
          </If>
          <Text class="text-[11px] text-faint" style={{ fontVariant: ["tabular-nums"] }}>
            {String(list().length)}
          </Text>
        </View>
        <Each of={foldShown(props.k, list())} key={(a) => a.id}>
          {(a) => <AgentRows agent={a} />}
        </Each>
      </View>
    </If>
  );
}

/** A machine that needs a word (offline, revoked, out of date, its herdr-core down): one quiet line
 * over the list. A press opens Settings ▸ Machines. */
function MachineNoteRow(props: { note: MachineNote }) {
  const n = () => props.note;
  const m = () => machineBySlug(n().slug);
  const noHc = () => n().state === "online" && m()?.hcConnected === false;
  const stateText = () => (noHc() ? (m()?.hcProblem ?? "herdr-core not running") : machineStateText(n()));
  return (
    <View
      role="button"
      focusable
      onPress={() => openSettings("machines")}
      accessibilityLabel={`Machine ${n().name}, ${stateText()}`}
      tooltip={tip(stateText())}
      class="mx-2 flex-row items-center gap-1.5 rounded-[6px] px-2 py-1 hover:bg-hover focus-visible:outline-2 focus-visible:outline-ring"
    >
      <View class={`h-[6px] w-[6px] rounded-full ${machineDotClass(noHc() ? "connecting" : n().state)}`} />
      <Text class="min-w-0 shrink text-[12px] text-muted-foreground" style={{ numberOfLines: 1 }}>
        {n().name}
      </Text>
      <Text class="min-w-0 flex-1 text-[11px] text-faint" style={{ numberOfLines: 1 }}>
        {n().state === "offline" ? "Offline" : stateText()}
      </Text>
    </View>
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

/** ADE's worktrees, agents or none (one kept on archive is found here). In a workspace: open.
 * Under All: folded at the end, each row with its repo. */
const worktreesOpen = signal(false);
function WorktreesSection() {
  const list = () => workspaceWorktrees();
  const all = () => !selectedWorkspace();
  const open = () => !all() || worktreesOpen();
  return (
    <If when={list().length > 0}>
      <View class="gap-[1px]">
        <If when={all()} else={<SectionTitle title="Worktrees" />}>
          <View
            role="button"
            focusable
            onPress={() => worktreesOpen.set(!worktreesOpen())}
            accessibilityLabel={`Worktrees, ${list().length}. ${worktreesOpen() ? "Hide" : "Show"}`}
            accessibilityState={{ expanded: worktreesOpen() }}
            class="mx-2 flex-row items-center gap-1 rounded-[6px] px-2 pb-1 pt-3 hover:bg-hover focus-visible:outline-2 focus-visible:outline-ring"
          >
            <Text class="text-[11px] font-medium text-faint">Worktrees</Text>
            <Icon name={worktreesOpen() ? "chevron-down" : "chevron-right"} size={9} tint={tint("faint")} />
            <View class="flex-1" />
            <Text class="text-[11px] text-faint" style={{ fontVariant: ["tabular-nums"] }}>
              {String(list().length)}
            </Text>
          </View>
        </If>
        <If when={open()}>
          <Each of={list()} key={(w) => w.id}>
            {(w) => <WorktreeRow tree={w} repo={all()} />}
          </Each>
        </If>
      </View>
    </If>
  );
}

function WorktreeRow(props: { tree: () => Worktree; repo?: boolean }) {
  const w = () => props.tree();
  return (
    <View
      role="button"
      focusable
      accessibilityLabel={`Worktree ${w().branch}${worktreeSummary(w()) ? `, ${worktreeSummary(w())}` : ""}. Actions`}
      onPress={(e) => Menu.popup(worktreeMenu(w()), e?.pagePosition)}
      onContextMenu={(e) => Menu.popup(worktreeMenu(w()), e.pagePosition)}
      tooltip={tip(shortPath(w().path))}
      class="mx-2 h-[28px] flex-row items-center gap-2 rounded-[7px] px-2 hover:bg-hover active:bg-pressed focus-visible:outline-2 focus-visible:outline-ring"
    >
      <Icon name="branch" size={13} tint={tint("faint")} />
      <Text class="min-w-0 flex-1 text-[13px] text-foreground" style={{ numberOfLines: 1 }}>
        {props.repo ? `${w().repoName} · ${w().branch}` : w().branch}
      </Text>
      <Text class={`text-[11px] ${w().status?.merged ? "text-success" : "text-faint"}`} style={{ fontVariant: ["tabular-nums"] }}>
        {worktreeSummary(w())}
      </Text>
    </View>
  );
}

/** One workspace as a tag: its name, a dot while one of its agents needs you. Its machine is the
 * line above its group, so a long machine name is written once, not on every tag. */
function Chip(props: { k: string | null; name: string; attention?: number; machine?: string }) {
  const on = () => selectedWorkspace() === props.k;
  return (
    <View
      role="radio"
      focusable
      accessibilityLabel={props.k ? `Workspace ${props.name}${props.machine ? ` on ${machineName(props.machine)}` : ""}${props.attention ? `, ${props.attention} need you` : ""}` : "All workspaces"}
      accessibilityState={{ checked: on() }}
      tooltip={tip(props.k ? (props.machine ? `${machineName(props.machine)}: ${props.k.slice(props.machine.length + 1)}` : shortPath(props.k)) : undefined)}
      onPress={() => setWorkspace(on() && props.k ? null : props.k)}
      onContextMenu={(e) =>
        props.k && mapped().some((w) => w.key === props.k) &&
        Menu.popup(
          [
            { label: "Show Architecture", symbol: "square.grid.2x2", onSelect: () => showArch(props.k) },
            { label: "New Agent Here", symbol: "square.and.pencil", onSelect: () => startNewAgent(placeOf(props.k!)) },
          ],
          e.pagePosition,
        )
      }
      class={`h-[22px] max-w-[150px] shrink-0 flex-row items-center gap-1.5 overflow-hidden rounded-[6px] px-2 transition-colors duration-150 ${on() ? "bg-selection" : "bg-hover/60 hover:bg-hover active:bg-pressed"} focus-visible:outline-2 focus-visible:outline-ring`}
    >
      <Text class={`min-w-0 shrink text-[12px] ${on() ? "font-medium text-foreground" : "text-muted-foreground"}`} style={{ numberOfLines: 1 }}>
        {props.name}
      </Text>
      <If when={(props.attention ?? 0) > 0}>
        <View class="h-[6px] w-[6px] rounded-full bg-warning" />
      </If>
    </View>
  );
}

type WorkspaceTag = ReturnType<typeof workspaces>[number];
/** The tags that show, grouped by machine: this Mac's first (with All), then each other machine's
 * in the order its latest workspace comes. */
function groupByMachine(list: WorkspaceTag[]) {
  const groups: { machine?: string; tags: WorkspaceTag[] }[] = [{ tags: [] }];
  for (const w of list) {
    let g = groups.find((x) => x.machine === w.machine);
    if (!g) groups.push((g = { machine: w.machine, tags: [] }));
    g.tags.push(w);
  }
  return groups;
}

/** How many workspace tags show before "+N" (the most recent; the one chosen always shows). */
const WORKSPACE_TAGS = 8;
/** Workspaces as quiet tags that wrap, a group per machine under its name: All, then the latest,
 * then "+N" for the rest. */
function Workspaces() {
  const shown = () => {
    const all = workspaces();
    const top = all.slice(0, WORKSPACE_TAGS);
    const sel = selectedWorkspace();
    const chosen = sel && !top.some((w) => w.key === sel) ? all.find((w) => w.key === sel) : undefined;
    return chosen ? [...top, chosen] : top;
  };
  const groups = () => groupByMachine(shown());
  const more = () => workspaces().filter((w) => !shown().some((s) => s.key === w.key));
  const isLast = (machine?: string) => groups()[groups().length - 1].machine === machine;
  return (
    <If when={workspaces().length > 1 || !!selectedWorkspace()}>
      <View class="gap-1.5 pb-1" role="radiogroup" accessibilityLabel="Workspaces">
        <SectionTitle title="Workspaces" />
        <Each of={groups()} key={(g) => g.machine ?? "local"}>
          {(g) => (
            <View class="mx-2 gap-1 px-1">
              <If when={g().machine}>
                <View class="flex-row items-center gap-1 pt-0.5" tooltip={tip(machineName(g().machine))}>
                  <Icon name="laptop" size={11} tint={tint("faint")} />
                  <Text class="min-w-0 shrink text-[11px] text-faint" style={{ numberOfLines: 1 }}>
                    {machineName(g().machine)}
                  </Text>
                </View>
              </If>
              <View class="flex-row flex-wrap items-center gap-1">
                <If when={!g().machine}>
                  <Chip k={null} name="All" />
                </If>
                <Each of={g().tags} key={(w) => w.key}>
                  {(w) => <Chip k={w().key} name={w().name} attention={w().attention} machine={w().machine} />}
                </Each>
                <If when={isLast(g().machine) && more().length > 0}>
                  <PickDown
                    label=""
                    a11y=""
                    placement="bottom"
                    items={() => more().map((w) => ({ label: `${w.name}${w.attention ? " ●" : ""}`, detail: w.machine ? machineName(w.machine) : undefined, onSelect: () => setWorkspace(w.key) }))}
                    trigger={
                      <View
                        role="button"
                        focusable
                        accessibilityLabel={`${more().length} more workspaces`}
                        class="h-[22px] shrink-0 flex-row items-center rounded-[6px] px-2 hover:bg-hover active:bg-pressed aria-expanded:bg-selection focus-visible:outline-2 focus-visible:outline-ring"
                      >
                        <Text class="text-[12px] text-faint">{`+${more().length}`}</Text>
                      </View>
                    }
                  />
                </If>
              </View>
            </View>
          )}
        </Each>
      </View>
    </If>
  );
}

/** The map of the workspace in view: chosen below, or else the open agent's. It names which. */
function ArchRow() {
  const on = () => !!archShown();
  const where = () => `${archTarget()!.name}${archTarget()!.machine ? ` · ${machineName(archTarget()!.machine)}` : ""}`;
  return (
    <If when={archTarget()}>
      <View
        role="button"
        focusable
        accessibilityLabel={tr("Architecture of %{name}", { name: where() })}
        accessibilityState={{ selected: on() }}
        tooltip={tip(tr("The parts of %{name}, and what changed in them", { name: where() }))}
        onPress={() => !on() && showArch(archTarget()!.key, false)}
        class={`mx-2 mb-1 h-[30px] flex-row items-center gap-2 rounded-[7px] px-2 focus-visible:outline-2 focus-visible:outline-ring ${on() ? "bg-selection" : "hover:bg-hover active:bg-pressed"}`}
      >
        {/* As wide as Shepherd's face above it, so the two names line up. */}
        <View class="w-[20px] items-center">
          <Icon name="blocks" size={15} tint={tint(on() ? "foreground" : "muted-foreground")} />
        </View>
        <Text class="shrink-0 text-[13px] text-foreground">{tr("Architecture")}</Text>
        <Text class="min-w-0 flex-1 text-right text-[11px] text-faint" style={{ numberOfLines: 1 }}>
          {where()}
        </Text>
      </View>
    </If>
  );
}

/** At the end of Shepherd's row: fold its threads (a dot for what that hides), and New Thread. */
function ThreadsFold() {
  const open = () => threadsOpen();
  return (
    <View class="flex-row items-center">
      <If when={threadRows().total > 0}>
        <View
          role="button"
          focusable
          accessibilityLabel={`${open() ? tr("Hide threads") : tr("Show threads")}${typeof foldedCue() === "number" ? `, ${tr(foldedCue() === 1 ? "%{n} needs you" : "%{n} need you", { n: foldedCue()! })}` : foldedCue() ? `, ${tr("one has a new reply")}` : ""}`}
          accessibilityState={{ expanded: open() }}
          onPress={() => setThreadsOpen(!open())}
          class="h-[20px] flex-row items-center gap-1 rounded-[5px] px-1 hover:bg-hover active:bg-pressed focus-visible:outline-2 focus-visible:outline-ring"
        >
          {/* The number beside amber is how many need the user, as in a thread's row; at rest, how many are folded. */}
          <If when={typeof foldedCue() === "number"}>
            <Text class="text-[11px] text-warning-text" style={{ fontVariant: ["tabular-nums"] }}>{String(foldedCue())}</Text>
          </If>
          <If when={foldedCue()}>
            <View class={`h-[6px] w-[6px] rounded-full ${foldedCue() === "unread" ? "bg-success" : "bg-warning"}`} />
          </If>
          <If when={!open() && !foldedCue()}>
            <Text class="text-[11px] text-faint" style={{ fontVariant: ["tabular-nums"] }}>{String(threadRows().total)}</Text>
          </If>
          <Icon name={open() ? "chevron-down" : "chevron-right"} size={10} tint={tint("faint")} />
        </View>
      </If>
      <IconButton icon="plus" label={tr("New Thread")} size="small" tone="muted" onPress={(e) => newThreadMenu(e)} />
    </View>
  );
}

/** The worker open in the chat, under the thread it answers to. */
function OpenWorker(props: { agent: () => Agent }) {
  return (
    <View class="pl-[21px]">
      <AgentRow agent={props.agent} nested={() => "last"} />
    </View>
  );
}

/** One of Shepherd's threads: a project's (#) or a topic's, with one cue at the right: what needs
 * the user there (it or its workers), that it works, a new reply, what waits for a review, or when. */
function ThreadRow(props: { agent: () => Agent }) {
  const a = () => steady(props.agent())!;
  const project = () => threadKind(a()) === "project";
  const selected = () => selectedAgentId() === props.agent().id && !archShown();
  const needs = () => needsIn(a());
  const ready = () => workOf(a()).ready.length;
  const cue = () =>
    a().state === "error" ? "error" : needs() ? "needs" : a().state === "working" || a().state === "starting" ? "working" : a().unread ? "unread" : workOf(a()).working.length ? "working" : ready() ? "ready" : "time";
  const says = () => {
    switch (cue()) {
      case "error": return tr("Failed");
      case "needs": return tr(needs() === 1 ? "%{n} needs you" : "%{n} need you", { n: needs() });
      case "working": return tr("Working");
      case "unread": return tr("New reply");
      case "ready": return tr("%{n} to review", { n: ready() });
      default: return tr("Idle");
    }
  };
  let ref: ViewRef | undefined;
  effect(() => {
    if (selected() && sidebarFocused()) ref?.focus();
  });
  return (
    <View
      ref={(r: ViewRef) => (ref = r)}
      role="option"
      focusable
      accessibilityLabel={`${a().title}, ${project() ? tr("Project thread") : tr("Thread")}, ${says()}${a().unread && cue() !== "unread" ? `, ${tr("New reply")}` : ""}`}
      accessibilityState={{ selected: selected() }}
      tooltip={tip(`${project() ? `#${a().thread?.project ?? a().title}` : a().title} · ${threadAsks(a()) && a().state !== "error" ? tr("Waiting for your answer") : says()}`)}
      onPress={() => {
        if (selected() && isListActive()) return focusComposer();
        setListActive(true);
        select(a().id);
      }}
      onContextMenu={(e) => threadMenu(a(), e.pagePosition)}
      class={`mx-2 h-[28px] flex-row items-center gap-2 rounded-[7px] pl-[36px] pr-2 transition-colors duration-150 ${selected() ? "bg-selection" : "hover:bg-hover"} active:bg-pressed focus-visible:outline-2 focus-visible:outline-ring`}
    >
      <Icon name={project() ? "hash" : "chat"} size={13} tint={tint(selected() || a().unread || needs() ? "foreground" : "faint")} />
      <Text class={`min-w-0 flex-1 text-[13px] ${a().unread ? "font-semibold text-foreground" : "text-foreground"}`} style={{ numberOfLines: 1 }}>
        {a().title}
      </Text>
      <If when={cue() === "needs" && needs() > 1}>
        <Text class="text-[11px] text-warning-text" style={{ fontVariant: ["tabular-nums"] }}>{String(needs())}</Text>
      </If>
      <If when={cue() === "needs" || cue() === "error" || cue() === "unread"}>
        <View class={`h-[7px] w-[7px] rounded-full ${cue() === "error" ? "bg-destructive" : cue() === "needs" ? "bg-warning" : "bg-success"}`} />
      </If>
      <If when={cue() === "working"}>
        <Spinner size={11} role="faint" />
      </If>
      <If when={cue() === "ready" || cue() === "time"}>
        <Text class="text-[11px] text-faint" style={{ fontVariant: ["tabular-nums"] }}>{cue() === "ready" ? says() : listTime(a().activityMs)}</Text>
      </If>
    </View>
  );
}

/** Shepherd, pinned above everything: its row, or a way to start it. */
function BotRow() {
  return (
    <View class="pb-1 pt-1">
      <If
        when={botRowAgent()}
        else={
          <View
            role="button"
            focusable
            accessibilityLabel="Start Shepherd, the bot that runs the other agents"
            tooltip={tip("An agent that hands work to the others and tells you when they finish")}
            onPress={startBot}
            class="mx-2 h-[30px] flex-row items-center gap-2 rounded-[7px] px-2 hover:bg-hover active:bg-pressed focus-visible:outline-2 focus-visible:outline-ring"
          >
            <ShepherdAvatar size={20} mood="sleep" quiet />
            <Text class="flex-1 text-[13px] text-muted-foreground">{botStarting() ? "Starting Shepherd…" : "Start Shepherd"}</Text>
            <If when={botStarting()}>
              <Spinner size={11} />
            </If>
          </View>
        }
      >
        {/* Shepherd's own row is its main chat; under it, a thread per project, then the topics. */}
        <View class="gap-[1px]">
          <AgentRow agent={() => botRowAgent()!} />
          <If when={threadRows().main}>
            <OpenWorker agent={() => threadRows().main!} />
          </If>
          <Each of={threadRows().rows} key={(r) => r.thread.id}>
            {(r) => (
              <View class="gap-[1px]">
                <ThreadRow agent={() => r().thread} />
                <If when={r().worker}>
                  <OpenWorker agent={() => r().worker!} />
                </If>
              </View>
            )}
          </Each>
          <If when={threadRows().more > 0 || (allThreadsShown() && threadsOpen() && threadRows().total > 6)}>
            <View
              role="button"
              focusable
              accessibilityLabel={allThreadsShown() ? tr("Show fewer threads") : tr("Show %{n} more threads", { n: threadRows().more })}
              onPress={() => setAllThreadsShown(!allThreadsShown())}
              class="mx-2 h-[26px] justify-center rounded-[7px] pl-[57px] pr-2 hover:bg-hover active:bg-pressed focus-visible:outline-2 focus-visible:outline-ring"
            >
              <Text class="text-[12px] text-faint">{allThreadsShown() ? tr("Show fewer") : tr("%{n} more", { n: threadRows().more })}</Text>
            </View>
          </If>
        </View>
      </If>
    </View>
  );
}

/** A newer Shepherd, quietly at the sidebar's foot: one press downloads it, the next installs it. */
function UpdateNote() {
  const u = () => updateState();
  const text = () => {
    const x = u();
    if (!x?.installable) return "";
    if (x.status === "available") return `Update to ${x.latest}`;
    if (x.status === "downloading") return `Downloading… ${Math.round((x.progress ?? 0) * 100)}%`;
    if (x.status === "ready") return "Restart to Update";
    return "";
  };
  return (
    <If when={text()}>
      <View
        role="button"
        focusable
        onPress={() => (u()?.status === "ready" ? void installUpdate() : u()?.status === "available" ? void downloadUpdate() : undefined)}
        accessibilityLabel={text()}
        class="h-[22px] flex-row items-center gap-1 rounded-full px-2 hover:bg-hover focus-visible:outline-2 focus-visible:outline-ring"
      >
        <Icon name="arrow-down" size={10} tint={tint("primary")} />
        <Text class="text-[11px] font-medium text-primary" style={{ numberOfLines: 1 }}>
          {text()}
        </Text>
      </View>
    </If>
  );
}

function Footer() {
  const s = () => coreStatus();
  const ok = () => s().running && s().connected;
  return (
    <View class="h-[36px] flex-row items-center gap-2 pl-2 pr-2">
      <IconButton icon="gear" label="Settings" shortcut={keyLabel("settings")} tone="muted" size="small" onPress={() => openSettings()} />
      {/* Only trouble is worth a word here; a healthy connection says nothing. */}
      <If when={!ok()}>
        <View class="h-[6px] w-[6px] rounded-full bg-warning" />
      </If>
      <Text class="flex-1 text-[11px] text-faint" style={{ numberOfLines: 1 }} tooltip={tip(ok() ? `herdr-core ${s().hc ?? ""}`.trim() : s().hcProblem?.error)}>
        {ok() ? "" : s().hcProblem ? (s().hcProblem!.kind === "hc_missing" ? "herdr-core isn't installed" : "herdr-core is too old") : s().running ? "Connecting to herdr-core…" : s().error || "Starting Shepherd’s core…"}
      </Text>
      {/* Missing or too old: installed or updated here, to the version Shepherd needs. */}
      <If when={!ok() && s().running && s().hcProblem}>
        <View
          role="button"
          focusable
          onPress={() => void installHerdrCore()}
          accessibilityLabel={hcInstalling() ? "Installing herdr-core" : s().hcProblem?.kind === "hc_missing" ? "Install herdr-core" : "Update herdr-core"}
          tooltip={tip(s().hcProblem?.error)}
          class="flex-row items-center gap-1 rounded-[5px] bg-primary px-2 py-[2px] hover:opacity-90 focus-visible:outline-2 focus-visible:outline-ring"
        >
          <If when={hcInstalling()}>
            <Spinner size={9} role="primary-foreground" />
          </If>
          <Text class="text-[11px] font-medium text-primary-foreground">{hcInstalling() ? "Installing…" : s().hcProblem?.kind === "hc_missing" ? "Install" : "Update"}</Text>
        </View>
      </If>
      <UpdateNote />
      <IconButton icon="archive" label="Archived Sessions" shortcut={keyLabel("archived")} tone="muted" size="small" onPress={() => setArchiveOpen(true, "archived")} />
    </View>
  );
}

/** ← folds the selected coordinator's workers (from a worker: goes to the coordinator), → unfolds
 * them, as in Finder's list view. */
function foldSwarm(open: boolean) {
  const a = agentById(selectedAgentId() ?? "");
  const s = swarmOf(a);
  if (!a || !s) return;
  if (leadsSwarm(a)) setSwarmUnfolded(s.id, open);
  else if (!open && agentById(s.coordinator)) select(s.coordinator);
}

export function Sidebar() {
  // A machine that revoked this Mac or needs an update keeps its header with no agents listed.
  const empty = () => TIME_ORDER.every((k) => timeSections()[k].length === 0) && !machineNotes().length;
  effect(() => {
    if (primed) return;
    if (TIME_ORDER.some((k) => timeSections()[k].length)) primed = true;
  });
  setTimeout(() => (primed = true), 1500);
  // ⌘Z brings back the agent just archived, for that while, when no text field has the focus. From an
  // empty message field the Edit menu's "Undo Archive" takes it; any other field keeps its own undo.
  effect(() => {
    if (canUndoArchive()) return keymap.bind("mod+z", () => void undoArchive(), { when: "notEditing" });
  });
  effect(() => {
    if (!sidebarFocused()) return;
    return keymap.bind(
      { up: () => selectAdjacent(-1), down: () => selectAdjacent(1), enter: focusComposer, left: () => foldSwarm(false), right: () => foldSwarm(true) },
      { when: "notEditing", repeat: true },
    );
  });
  return (
    <View class="h-full border-r border-sidebar-border bg-sidebar" style={{ width: sidebarWidth() }} macos={{ backdrop: { material: "sidebar", blending: "behindWindow" } }}>
      {/* The title bar's row: the window's buttons, then the sidebar's own tools; it drags the window. */}
      <View class="h-[52px] flex-row items-center gap-0.5 pl-[84px] pr-3" desktop={{ windowDrag: true }}>
        <IconButton icon="sidebar" label="Hide Sidebar" shortcut={keyLabel("sidebar")} tone="muted" onPress={toggleSidebar} />
        <IconButton icon="search" label="Search" shortcut={keyLabel("palette")} tone="muted" onPress={() => setPaletteOpen(true)} />
        <View class="flex-1" />
        {/* As Alma's: a short menu headed by the workspace in view, each CLI to start there at once. */}
        <PickDown
          label=""
          a11y="New Agent"
          placement="bottom"
          width={230}
          items={newMenuItems}
          trigger={
            <View
              focusable
              role="button"
              accessibilityLabel="New Agent"
              tooltip={tip(keyLabel("newAgent") ? `New Agent  ${keyLabel("newAgent")}` : "New Agent")}
              class="h-[28px] w-[28px] items-center justify-center rounded-[6px] hover:bg-hover active:bg-pressed aria-expanded:bg-selection focus-visible:outline-2 focus-visible:outline-ring"
            >
              <Icon name="compose" size={16} tint={tint("muted-foreground")} weight={1.7} />
            </View>
          }
        />
      </View>
      <Scroll wheelLineHeight={WHEEL_LINE} class="flex-1" contentClass="pb-3">
        {/* Shepherd's row is an option too (first in ↑ ↓ order), in its own list above the chips. */}
        <View role="listbox" accessibilityLabel="Shepherd" onFocusIn={() => setListActive(true)}>
          <BotRow />
        </View>
        <ArchRow />
        <Workspaces />
        {/* The agent rows alone are the list: ↑ ↓ and Return work once one has the focus. */}
        <View role="listbox" accessibilityLabel="Agents" onFocusIn={() => setListActive(true)}>
        <If
          when={!empty()}
          else={
            <If
              when={!selectedWorkspace()}
              else={
                <View class="items-center gap-1 px-6 pt-6">
                  <Text class="text-center text-[13px] font-medium text-muted-foreground">No agents in {workspaces().find((w) => w.key === selectedWorkspace())?.name ?? "this workspace"}</Text>
                  <View role="button" focusable accessibilityLabel="Show All" onPress={() => setWorkspace(null)} class="rounded-[5px] px-1.5 py-0.5 hover:bg-hover focus-visible:outline-2 focus-visible:outline-ring">
                    <Text class="text-[12px] text-primary">Show All</Text>
                  </View>
                </View>
              }
            >
              <View class="items-center gap-1 px-6 pt-10">
                <Text class="text-[13px] font-medium text-muted-foreground">No agents yet</Text>
                <Text class="text-center text-[12px] text-faint">{keyLabel("newAgent") ? `Start one with ${keyLabel("newAgent")}.` : "Start one with File ▸ New Agent."}</Text>
              </View>
            </If>
          }
        >
          <If when={machineNotes().length}>
            <View class="pt-2">
              <Each of={machineNotes()} key={(n) => n.slug}>
                {(n) => <MachineNoteRow note={n()} />}
              </Each>
            </View>
          </If>
          <Sections of={timeSections} />
        </If>
        </View>
        <WorktreesSection />
      </Scroll>
      <Footer />
    </View>
  );
}
