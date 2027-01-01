// The sidebar, in the manner of Alma and Mail: a quiet grey column. Shepherd and its threads; one line
// that says which project the list is of (all of them, or one) and opens its map; then the agents, two
// lines each: the title with the row's whole width, and under it where it is or how it stands.
import { tr } from "../lib/i18n";
import { computed, createMotion, effect, keymap, Scroll, signal, Text, untracked, View, type ViewRef } from "nsh";
import { Menu } from "nsh/desktop";
import type { Agent, Worktree } from "../lib/core";
import { elapsed, listTime, shortPath } from "../lib/format";
import { keyLabel } from "../lib/commands";
import { agentMenu, confirmArchive, worktreeMenu } from "./actions";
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
  chooseWorkspace,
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
  type TimeKey, archProjects, projectNameOf, repoKey, archShown, archTarget, showArch, mapped, placeOf, startNewAgent } from "../store";
import { countsText, leadsSwarm, setSwarmUnfolded, swarmAsks, swarmCounts, swarmOf, swarmUnfolded, workerIn } from "../lib/swarms";
import { machineDotClass, machineStateText } from "./Machines";
import { IconButton } from "../ui/Button";
import { PickDown, type PickItem } from "../ui/PickMenu";
import { newMenuItems } from "./NewMenu";
import { newThreadMenu, threadMenu } from "./Threads";
import { Icon, moodOf, ProviderGlyph, ShepherdAvatar } from "../ui/Icon";
import { WHEEL_LINE, dur, reduced, settle } from "../ui/motion";
import { asksUser, isBusy, statusOf } from "../lib/status";
import { Spinner, StatusMark } from "../ui/Status";
import { glass } from "../ui/glass";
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
/** What a row's marks used to say, in its tooltip: the mode, and that its CLI sleeps. */
function quietly(a: Agent): string {
  if (a.role || a.provider === "shell") return "";
  return [
    a.provider !== "pi" ? tr("Mode: %{mode}", { mode: a.modeLabel ?? tr(a.provider === "agy" ? "Default mode" : "Default permissions") }) : "",
    a.asleep ? tr("Snoozed: a message wakes it") : a.state === "ended" ? tr("Stopped: Resume goes on") : "",
  ].filter(Boolean).join(" · ");
}
/** Its CLI sleeps: snoozed by Shepherd (a message wakes it), or stopped with a session to resume. */
const sleeps = (a: Agent) => !!a.asleep || (a.state === "ended" && !a.role && a.provider !== "shell");

const firstLine = (s: string | undefined) => (s ?? "").split("\n").find((l) => l.trim())?.replace(/[*_`#>]+/g, "").trim() ?? "";
/** What a swarm's row says of its workers: how many need the user (in amber), else how many there are;
 * `one`, where there is room, what the others do too. */
function teamLine(a: Agent, one: boolean): { needs: string; rest: string } | undefined {
  const s = leadsSwarm(a) && swarmWorkers(a).length ? swarmOf(a) : undefined;
  if (!s) return undefined;
  const c = swarmCounts(s, agentById);
  const needs = c.needs && !agentOffline(a) ? tr("%{n}/%{of} need you", { n: c.needs, of: c.total }) : "";
  const all = tr(c.total === 1 ? "%{n} worker" : "%{n} workers", { n: c.total });
  const doing = one ? [c.working ? tr("%{n} working", { n: c.working }) : "", c.waiting ? tr("%{n} waiting", { n: c.waiting }) : ""].filter(Boolean) : [];
  return { needs, rest: [needs ? "" : all, ...(agentOffline(a) ? [] : doing)].filter(Boolean).join(" · ") };
}
const projectName = (a: Agent) => (a.scratch ? tr("No project") : (projectNameOf(repoKey(a)) ?? a.worktree?.repoName ?? a.project));
/** A row's second line, but for a swarm's (`teamLine`). In all projects: which one, and on which machine;
 * in one project: how the work stands. */
function under(a: Agent, one: boolean): string {
  if (!one) return [projectName(a), isRemote(a) ? machineName(a.machine) : ""].filter(Boolean).join(" · ");
  if (a.role && a.role !== "bot") return detail(a).split(" · ").slice(1).join(" · ") || detail(a);
  if (agentOffline(a)) return offlineText(a);
  if (leadsSwarm(a) && swarmWorkers(a).length) return "";
  const s = statusOf(a);
  if (s.standing === "needs") return firstLine(a.prompt?.question ?? a.statusMsg ?? undefined) || tr("Waiting for your answer");
  if (s.mark === "spin") return a.step || a.activity || tr("Working…");
  if (s.busy || s.standing === "error") return tr(s.words, s.vars);
  return firstLine(a.lastText) || a.worktree?.branch || a.providerLabel;
}

// Rows that already played their entrance: only an agent new to the sidebar rises in.
const seen = new Set<string>();
let primed = false;
const sidebarFocused = isListActive;
export const deactivateSidebar = () => setListActive(false);

/** The right end of a row: what it needs (a dot), that it works (a ring), else when it last moved.
 * Hovered, Archive and Stop take the time's place. (Its mode, branch and sleep are in the tooltip.) */
function Trailing(props: { agent: Agent; selected: boolean; hovered: boolean }) {
  // As shown: a turn that just ended keeps its spinner a moment (see `shownState`).
  const a = () => steady(props.agent)!;
  const status = () => statusOf(a());
  const standing = () => status().standing;
  const live = () => a().state !== "ended";
  // Its machine away: nothing it says is current, so nothing turns or counts, and nothing that
  // needs the machine is offered on hover.
  const away = () => agentOffline(a());
  const busy = () => status().mark === "spin";
  /** Its turn is over, but it isn't finished: a still sign, unless its machine is away. */
  const still = () => status().busy && !busy() && !away() && !a().role;
  const quiet = () => status().mark === "none" || (status().busy && !busy() && away());
  // A coordinator that rests while its swarm goes on: its row says how the swarm stands.
  const swarm = () => (leadsSwarm(a()) && !busy() && !asksUser(a()) ? swarmOf(a()) : undefined);
  const asks = () => swarmAsks(swarm()) || (swarm()?.status === "active" && swarmWorkers(a()).some(asksUser));
  const teamBusy = () => (swarm() && swarm()!.status !== "done" && !asks() && !away() ? swarmWorkers(a()).filter((w) => statusOf(w).mark === "spin") : []);
  const since = () => Math.min(...teamBusy().map((w) => w.workingSinceMs ?? clock()));
  const own = () => !asks() && !teamBusy().length;
  return (
    <View class="flex-row items-center gap-1.5">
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
      <If when={standing() === "needs" || standing() === "error" || (own() && (standing() === "new" || still()))}>
        <StatusMark status={status()} />
      </If>
      <If when={own() && quiet() && a().role !== "service" && a().role !== "bot"}>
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
  const hovered = signal(false);
  // In a swarm: a worker goes by its name there; the coordinator's row folds and unfolds them.
  const title = () => (props.nested ? (a().swarm?.name ?? a().title) : a().title);
  const team = () => (props.nested ? undefined : leadsSwarm(a()) && swarmWorkers(a()).length ? swarmOf(a()) : undefined);
  const open = () => !!team() && swarmUnfolded(team()!);
  const swarmWords = () => {
    const s = props.nested ? undefined : team();
    // (Its machine away, the row says that; how the swarm stood isn't current.)
    if (s && offline()) return "Swarm";
    if (s) return `${s.status === "done" ? "Swarm finished" : s.status === "paused" ? "Swarm paused" : swarmAsks(s) ? "Swarm waits for your reply" : "Swarm"}${s.status !== "done" && countsText(swarmCounts(s, agentById)) ? `, ${countsText(swarmCounts(s, agentById))}` : ""}`;
    const w = workerIn(a());
    return w ? `in the swarm “${w.title}”` : "";
  };
  const status = () => statusOf(a());
  const says = () => [detail(a()), swarmWords()].filter(Boolean).join(" · ");
  /** Two lines, but Shepherd's own row and a worker's under its coordinator. */
  const tall = () => !props.nested && a().role !== "bot";
  const line = () => (tall() ? under(steady(a())!, !!selectedWorkspace()) : "");
  const workers = () => (tall() ? teamLine(a(), !!selectedWorkspace()) : undefined);
  /** The title and the machine's name whole: the row may have cut them. */
  const whole = () => (a().role === "bot" ? tr("Shepherd's main chat") : [title(), detail(a()), status().busy && status().mark !== "spin" ? tr(status().words, status().vars) + (a().waitsFor?.n === 1 ? `: ${a().waitsFor!.title}` : "") : "", [workers()?.needs, workers()?.rest].filter(Boolean).join(" · "), isRemote(a()) ? machineName(a().machine) : "", quietly(a())].filter(Boolean).join(" · "));
  return (
    <View
      ref={(r: ViewRef) => (ref = r)}
      onMouseEnter={() => hovered.set(true)}
      onMouseLeave={() => hovered.set(false)}
      role="option"
      accessibilityLabel={`${title()}, ${isRemote(a()) ? `on ${machineName(a().machine)}, ` : ""}${offline() ? `${offlineText(a())}, ` : ""}${says()}, ${offline() && status().busy ? "Was working" : tr(status().words, status().vars)}`}
      accessibilityHint={quietly(a()) || undefined}
      accessibilityState={{ selected: selected(), ...(team() ? { expanded: open() } : {}) }}
      tooltip={tip(offline() ? `${title()} · ${offlineCue(a())}` : whole())}
      focusable
      onPress={() => {
        // The selected row pressed again (Return on it, or a second click) goes on to the composer.
        if (selected() && isListActive()) return focusComposer();
        setListActive(true);
        select(a().id);
      }}
      onContextMenu={(e) => Menu.popup(agentMenu(a()), e.pagePosition)}
      style={m.style}
      class={`group mx-2 ${tall() ? "h-[44px]" : "h-[30px]"} flex-row items-center rounded-[7px] px-2 transition-colors duration-150 ${selected() ? "bg-selection" : "hover:bg-hover"} active:bg-pressed focus-visible:outline-2 focus-visible:outline-ring`}
    >
      {/* Dimmed inside the row: the row's own opacity is its entrance motion's. */}
      <View class={`min-w-0 flex-1 flex-row items-center gap-2 ${offline() ? "opacity-50" : ""}`}>
      <If when={props.nested}>
        <TreeLine last={props.nested!() === "last"} />
      </If>
      <If when={a().role === "bot"} else={<ProviderGlyph provider={a().provider} size={13} active={active()} />}>
        <ShepherdAvatar size={20} mood={moodOf(steady(a()))} />
      </If>
      <View class="min-w-0 flex-1 gap-[1px]">
        <Text
          class={`text-[13px] leading-[17px] ${(a().unread && !(status().busy && status().mark !== "spin")) || a().role === "bot" ? "font-semibold text-foreground" : a().state === "ended" || sleeps(a()) ? "text-muted-foreground" : "text-foreground"}`}
          style={{ numberOfLines: 1 }}
        >
          {title()}
        </Text>
        <If when={line() || workers()}>
          <Text class={`text-[11px] leading-[14px] ${a().state === "error" && selectedWorkspace() ? "text-destructive" : "text-muted-foreground"}`} style={{ numberOfLines: 1, fontVariant: ["tabular-nums"] }}>
            {/* (A swarm's workers first: in a narrow row the machine's name gives way, not they.) */}
            <If when={workers()?.needs}>
              <Text class="text-[11px] text-warning-text">{`${workers()!.needs}${workers()!.rest || line() ? " · " : ""}`}</Text>
            </If>
            {[workers()?.rest, line()].filter(Boolean).join(" · ")}
          </Text>
        </If>
      </View>
      <If when={team()}>
        <View
          role="button"
          focusable
          accessibilityLabel={open() ? `Hide ${title()}'s workers` : `Show ${title()}'s workers`}
          accessibilityValue={{ text: countsText(swarmCounts(team()!, agentById)) }}
          onPress={() => setSwarmUnfolded(team()!.id, !open())}
          // Folded, it leaves the title its room until the pointer or the keyboard is on the row.
          class={`h-[18px] w-[18px] shrink-0 flex-row items-center justify-center rounded-[5px] hover:bg-hover active:bg-pressed focus-visible:outline-2 focus-visible:outline-ring ${open() ? "" : "-ml-[26px] opacity-0 focus-visible:ml-0 focus-visible:opacity-100 group-hover:ml-0 group-hover:opacity-100"}`}
        >
          <Icon name={open() ? "chevron-down" : "chevron-right"} size={10} tint={tint("faint")} />
        </View>
      </If>
      <If when={a().role === "bot"}>
        <ThreadsFold />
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
        <SectionTitle title={tr(TIME_TITLES[props.k])} count={props.k === "needs" ? list().length : undefined} />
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
      <Fold k="earlier" title={tr("Earlier")} list={() => [...props.of().week, ...props.of().older]} />
      {/* With Shepherd running, they are beside its threads. */}
      <Fold k="shepherd" title={tr(TIME_TITLES.shepherd)} list={() => (workersApart() ? [] : props.of().shepherd)} />
    </View>
  );
}

/** A folded group: its title with how many, and (Shepherd's) how many work or wait; opened, its
 * rows. The agent selected shows even folded. */
function Fold(props: { k: FoldKey; title: string; list: () => Agent[] }) {
  const list = () => props.list();
  const open = () => foldOpen(props.k);
  const working = () => list().filter(isBusy).length;
  const waiting = () => list().filter(asksUser).length;
  return (
    <If when={list().length > 0}>
      <View class="gap-[1px]">
        <View
          role="button"
          focusable
          onPress={() => setFoldOpen(props.k, !open())}
          accessibilityLabel={`${props.title}, ${list().length}${working() ? `, ${working()} working` : ""}${waiting() ? `, ${waiting()} need${waiting() === 1 ? "s" : ""} you` : ""}. ${open() ? "Hide" : "Show"}`}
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
        <If when={all()} else={<SectionTitle title={tr("Worktrees")} />}>
          <View
            role="button"
            focusable
            onPress={() => worktreesOpen.set(!worktreesOpen())}
            accessibilityLabel={`Worktrees, ${list().length}. ${worktreesOpen() ? "Hide" : "Show"}`}
            accessibilityState={{ expanded: worktreesOpen() }}
            class="mx-2 flex-row items-center gap-1 rounded-[6px] px-2 pb-1 pt-3 hover:bg-hover focus-visible:outline-2 focus-visible:outline-ring"
          >
            <Text class="text-[11px] font-medium text-faint">{tr("Worktrees")}</Text>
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

type WorkspaceTag = ReturnType<typeof workspaces>[number];
/** The projects by machine: this Mac's first, then each other machine's in the order its latest comes. */
function groupByMachine(list: WorkspaceTag[]) {
  const groups: { machine?: string; tags: WorkspaceTag[] }[] = [{ tags: [] }];
  for (const w of list) {
    let g = groups.find((x) => x.machine === w.machine);
    if (!g) groups.push((g = { machine: w.machine, tags: [] }));
    g.tags.push(w);
  }
  return groups.filter((g) => g.tags.length);
}

/** Which project the list below is of: all, or the one chosen; pressed, every project by machine. At its
 * end, the map of the project in view. */
function ProjectBar() {
  const chosen = () => workspaces().find((w) => w.key === selectedWorkspace());
  const nameOf = (w: WorkspaceTag) => (/(?:^|:)scratch:/.test(w.key) ? tr("No project") : (projectNameOf(w.key) ?? w.name));
  const name = () => (chosen() ? nameOf(chosen()!) : tr("All Projects"));
  /** Another project needs the user, which the list of this one doesn't show. */
  const elsewhere = () => !!chosen() && workspaces().some((w) => w.key !== chosen()!.key && w.attention > 0);
  /** The order as the menu opened: what needs the user first, its machine and it in there. Kept while
   * it is open (only the dots change), so no row moves under the pointer. */
  let order: string[] = [];
  const arrange = () => {
    const first = (x: { attention: number }, y: { attention: number }) => Number(y.attention > 0) - Number(x.attention > 0);
    order = groupByMachine([...untracked(workspaces)].sort(first)).sort((x, y) => first(x.tags[0]!, y.tags[0]!)).flatMap((g) => g.tags.map((w) => w.key));
  };
  const items = (): PickItem[] => {
    // (Those that come meanwhile go last, as they come.)
    for (const w of workspaces()) if (!order.includes(w.key)) order.push(w.key);
    const at = (w: WorkspaceTag) => order.indexOf(w.key);
    const groups = groupByMachine([...workspaces()].sort((x, y) => at(x) - at(y))).sort((x, y) => at(x.tags[0]!) - at(y.tags[0]!));
    return [
      { label: tr("All Projects"), checked: !chosen(), onSelect: () => setWorkspace(null) },
      ...groups.flatMap((g) => [
        { type: "separator" as const },
        ...(groups.length > 1 || g.machine ? [{ label: g.machine ? machineName(g.machine) : tr("This Mac"), disabled: true }] : []),
        ...g.tags.map((w) => ({ id: w.key, label: nameOf(w), checked: w.key === selectedWorkspace(), dot: w.attention > 0, onSelect: () => chooseWorkspace(w.key) })),
      ]),
    ];
  };
  // The chosen project's own map: it is named beside the icon. In all projects, the one last looked at.
  const map = () => (chosen() ? archProjects().find((p) => p.key === chosen()!.key) : archTarget());
  const where = () => `${map()!.name}${map()!.machine ? ` · ${machineName(map()!.machine)}` : ""}`;
  return (
    <If when={workspaces().length > 0 || map()}>
      <View
        class="mx-2 mb-0.5 mt-3 h-[30px] flex-row items-center gap-1"
        onContextMenu={(e) =>
          chosen() && mapped().some((w) => w.key === chosen()!.key) &&
          Menu.popup([{ label: tr("New Agent Here"), symbol: "square.and.pencil", onSelect: () => startNewAgent(placeOf(chosen()!.key)) }], e.pagePosition)
        }
      >
        <If when={workspaces().length > 0} else={<View class="flex-1" />}>
          <View class="min-w-0 flex-1 flex-row">
            <PickDown
              label=""
              a11y=""
              placement="bottom"
              width={232}
              tall
              onOpen={arrange}
              searchLabel={tr("Filter projects")}
              items={items}
              trigger={
                <View
                  role="button"
                  focusable
                  accessibilityLabel={`${tr("Agents in %{name}. Change", { name: chosen()?.machine ? `${name()} · ${machineName(chosen()!.machine)}` : name() })}${elsewhere() ? `, ${tr("another needs you")}` : ""}`}
                  tooltip={tip(chosen() ? (chosen()!.machine ? `${machineName(chosen()!.machine)}: ${placeOf(chosen()!.key).path}` : shortPath(chosen()!.key)) : undefined)}
                  class="h-[28px] min-w-0 max-w-full flex-row items-center gap-1.5 rounded-[7px] px-2 hover:bg-hover active:bg-pressed aria-expanded:bg-selection focus-visible:outline-2 focus-visible:outline-ring"
                >
                  <Text class="min-w-0 shrink text-[13px] font-semibold text-foreground" style={{ numberOfLines: 1 }}>{name()}</Text>
                  <If when={chosen()?.machine}>
                    <Text class="min-w-0 text-[11px] text-muted-foreground" style={{ numberOfLines: 1, flexShrink: 1000 }}>{machineName(chosen()!.machine)}</Text>
                  </If>
                  <Icon name="chevron-down" size={9} tint={tint("faint")} />
                  <If when={elsewhere()}>
                    <View class="h-[6px] w-[6px] rounded-full bg-warning" />
                  </If>
                </View>
              }
            />
          </View>
        </If>
        <If when={map()}>
          <IconButton
            icon="blocks"
            label={tr("Architecture of %{name}", { name: where() })}
            shortcut={keyLabel("arch")}
            tone="muted"
            selected={archShown() === map()!.key}
            onPress={() => archShown() !== map()!.key && showArch(map()!.key, !!chosen())}
          />
        </If>
      </View>
    </If>
  );
}

/** At the end of Shepherd's row: fold its threads (a dot for what that hides), and New Thread. */
function ThreadsFold() {
  const open = () => threadsOpen();
  /** Nothing at the row's end: the + stands where the rows under it have their dots. */
  const bare = () => {
    const b = steady(botRowAgent());
    return !!b && statusOf(b).mark === "none";
  };
  return (
    // Folded, how many (or how many need the user) stays; the rest shows under the pointer or the keyboard.
    <View class={`flex-row items-center transition-opacity duration-150 ${bare() ? "-mr-[13px]" : ""} ${open() ? "opacity-0 group-hover:opacity-100 group-focus-within:opacity-100" : ""}`}>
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
  const own = () => statusOf(a());
  /** Its workers at work, or (none is) those that only wait for what they started. */
  const crew = () => (workOf(a()).working.some((w) => statusOf(w).mark === "spin") ? "working" : workOf(a()).working.length ? "waiting" : undefined);
  const cue = () =>
    own().standing === "error" ? "error" : needs() ? "needs" : own().mark === "spin" ? "working" : own().busy ? "waiting" : own().standing === "new" ? "unread" : (crew() ?? (ready() ? "ready" : "rest"));
  const says = () => {
    switch (cue()) {
      case "error": return tr("Stopped with an error");
      case "needs": return tr(needs() === 1 ? "%{n} needs you" : "%{n} need you", { n: needs() });
      case "working": return tr("Working");
      case "waiting": return own().busy ? tr(own().words, own().vars) : tr("Waiting");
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
      tooltip={tip(`${project() ? `#${a().thread?.project ?? a().title}` : a().title}${isRemote(a()) ? ` · ${machineName(a().machine)}` : ""} · ${threadAsks(a()) && a().state !== "error" ? tr("Waiting for your answer") : says()}`)}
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
      <If when={cue() === "waiting"}>
        <StatusMark status={own().busy ? own() : statusOf(workOf(a()).working[0]!)} />
      </If>
      {/* At rest, nothing: when a thread last spoke is in its chat. */}
      <If when={cue() === "ready"}>
        <Text class="text-[11px] text-faint" style={{ fontVariant: ["tabular-nums"] }}>{says()}</Text>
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
    // (In glass a pane that floats on the page, clear of the window's edges, with the desktop's colours in it.)
    <View class={glass() ? "h-full bg-background p-[8px] pr-0" : "h-full"} style={{ width: sidebarWidth() }}>
      <If when={glass()}>
        <View class="absolute left-0 right-0 top-0 h-[8px]" desktop={{ windowDrag: true }} />
      </If>
    <View class={glass() ? "flex-1 overflow-hidden rounded-[18px] border border-sidebar-border bg-sidebar shadow-md" : "flex-1 border-r border-sidebar-border bg-sidebar"} macos={{ backdrop: { material: "sidebar", blending: "behindWindow" } }}>
      {/* The title bar's row: the window's buttons, then the sidebar's own tools; it drags the window. */}
      <View class={`${glass() ? "mb-[8px] h-[34px] pl-[80px] pr-2" : "h-[52px] pl-[84px] pr-3"} flex-row items-center gap-0.5`} desktop={{ windowDrag: true }}>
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
        {/* Shepherd's row is an option too (first in ↑ ↓ order), in its own list above the project line. */}
        <View role="listbox" accessibilityLabel="Shepherd" onFocusIn={() => setListActive(true)}>
          <BotRow />
        </View>
        <ProjectBar />
        {/* The agent rows alone are the list: ↑ ↓ and Return work once one has the focus. */}
        <View role="listbox" accessibilityLabel="Agents" onFocusIn={() => setListActive(true)}>
        <If
          when={!empty()}
          else={
            <If
              when={!selectedWorkspace()}
              else={
                <View class="items-center gap-1 px-6 pt-6">
                  <Text class="text-center text-[13px] font-medium text-muted-foreground">{tr("No agents in %{name}", { name: workspaces().find((w) => w.key === selectedWorkspace())?.name ?? tr("this project") })}</Text>
                  <View role="button" focusable accessibilityLabel="Show All" onPress={() => setWorkspace(null)} class="rounded-[5px] px-1.5 py-0.5 hover:bg-hover focus-visible:outline-2 focus-visible:outline-ring">
                    <Text class="text-[12px] text-primary">{tr("Show All")}</Text>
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
    </View>
  );
}
