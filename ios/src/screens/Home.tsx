// Home: the collie and how its flock stands, then two sides. Threads: Shepherd's Inbox, its project
// threads and topics, each saying how its workers stand; a worker that asks hangs from its thread, and
// the rest are a press away in it (screens/Crew.tsx), never loose among the user's agents. Agents:
// only the user's own, in the Mac sidebar's sections, narrowed to a project or a machine. The field
// at the list's top finds any of them. Pull to refresh fetches everything again, or reconnects at
// once while offline. A Mac that is connected says nothing; one that isn't has a banner. With several
// Macs, a row says which it is on. On a wide window it is the list beside the open page (App.tsx).
import { Scroll, signal, Text, View } from "nsh";
import { AlertDialog, Input, MenuButton, type MenuButtonItem } from "nsh/base";
import { crewLine, LIST_SECTIONS } from "../lib/crew";
import { firstLine } from "../lib/format";
import { DEVICE } from "../platform/device";
import { agentFilter, agentFilters, agentKey, agentOf, agentsAsk, agentSections, anyOnline, createThread, crewGroups, crewHome, flock, generals, heardAll, listed, machineName, macName, macNameOf, macs, onlineMacs, ownAgents, reconnect, refreshing, searchAll, setAgentFilter, several, shepherdNeeds, statusOf, threadRows, toast, workerCount, type Mac, type ThreadRow } from "../store";
import { TopFade } from "../ui/Fade";
import { Icon, ShepherdAvatar, type IconName } from "../ui/Icon";
import type { Mood } from "../ui/shepherd";
import { IconButton } from "../ui/kit";
import { AgentRow, Cue, Heading, MoreRow, Row } from "../ui/Row";
import { Segmented } from "../ui/Segmented";
import { Spinner, stateLabel } from "../ui/Status";
import { tint } from "../ui/theme";

export type Nav = { chat(id: string): void; newAgent(): void; settings(): void; /** All that waits for the user. */ waiting(): void; /** The chat beside the list. */ selected?(): string | undefined; /** The page that shows. */ page(): string };

export type Side = "threads" | "agents";
/** The side that shows: kept while a chat is open over it. */
export const side = signal<Side>("threads");
const query = signal("");
const earlierOpen = signal(false);

/** A banner for each Mac that isn't connected. */
export function LinkBanners() {
  return (
    <Each of={macs().filter((m) => m.status().state !== "online")} key={(m) => m.key}>
      {(m) => <LinkBanner mac={m()} />}
    </Each>
  );
}

function LinkBanner(props: { mac: Mac }) {
  const s = () => props.mac.status();
  const name = () => macName(props.mac);
  const secs = () => (s().state === "offline" && s().retryAt ? Math.max(1, Math.round((s().retryAt! - Date.now()) / 1000)) : 0);
  const text = () => {
    switch (s().state) {
      case "online":
        return `Connected to ${name()}`;
      case "connecting":
        return `Connecting to ${name()}…`;
      case "offline": {
        return `${several() ? `${name()} is offline` : "Offline"}${secs() && !s().error ? ` · retrying in ${secs()}s` : ""}`;
      }
      case "revoked":
        return `This ${DEVICE} was removed from ${several() ? name() : "your Mac"}`;
      case "identity_changed":
        return `${several() ? name() : "Your Mac"}'s identity changed`;
      case "incompatible":
        return several() ? `Update Shepherd to reach ${name()}` : "Update Shepherd";
    }
  };
  const bad = () => s().state !== "online" && s().state !== "connecting";
  return (
    <View accessibilityLabel={`Connection: ${text()}`} class={`mx-4 mt-3 flex-row items-center gap-2.5 rounded-[12px] px-3.5 py-2.5 ${bad() ? "bg-warning-tint" : "bg-well"}`}>
      <If when={s().state === "connecting"}>
        <Spinner size={12} />
      </If>
      <If when={s().state !== "connecting"}>
        <View class={`h-[8px] w-[8px] rounded-full ${s().state === "online" ? "bg-success" : "bg-warning"}`} />
      </If>
      <View class="min-w-0 flex-1">
        <Text class={`text-[14px] font-medium ${bad() ? "text-warning-text" : "text-foreground"}`}>{text()}</Text>
        <If when={bad() && s().error}>
          <Text class="text-[12px] leading-[16px] text-muted-foreground">{`${s().error}${secs() ? ` Retrying in ${secs()}s.` : ""}`}</Text>
        </If>
      </View>
      <If when={s().state === "offline"}>
        <View role="button" accessibilityLabel={several() ? `Try Again: ${name()}` : "Try Again"} onPress={() => reconnect(props.mac)} class="min-h-[32px] justify-center rounded-full bg-background px-3">
          <Text class="text-[13px] font-semibold text-primary-text">Try Again</Text>
        </View>
      </If>
    </View>
  );
}

const threadIcon = (t: ThreadRow): IconName => (t.kind === "general" ? "tray" : t.kind === "project" ? "hash" : "chat");
const threadKind = (t: ThreadRow) => (t.kind === "general" ? "Inbox" : t.kind === "project" ? "Project thread" : "Thread");

/** Which Mac a thread is on, when that needs saying: the Inbox is all of theirs. */
const threadMac = (t: ThreadRow) => (several() && !(t.kind === "general" && generals().length > 1) ? macNameOf(t.id) : undefined);

async function askNewThread(nav: Nav) {
  // Several Macs answer: which one makes it is the choice.
  const on = onlineMacs();
  const from = nav.page();
  const r = await AlertDialog.show({
    title: "New Thread",
    description: "A project's name makes that project's thread.",
    input: { defaultValue: "", placeholder: "Thread name" },
    actions: [
      { id: "cancel", label: "Cancel", role: "cancel" },
      ...on.map((m) => ({ id: m.key, label: several() ? `Create on ${macName(m)}` : "Create" })),
    ],
  });
  const mac = on.find((m) => m.key === r.action);
  if (!mac) return;
  const a = await createThread(typeof r.value === "string" ? r.value : "", mac);
  if (!a) return;
  // Gone on to something else meanwhile: that stays.
  if (nav.page() === from) nav.chat(a.id);
  else toast(`Made the thread ${a.title}`);
}

/** The row a chat stands for in the list: itself, or the thread its agent works for. */
const markedBy = (nav: Nav, id: string) => {
  // (Up from a swarm's member to its coordinator, and on to the thread that has it.)
  for (let x = nav.selected?.(), n = 0; x && n < 3; x = crewHome(x), n++) if (x === id || agentKey(x) === agentKey(id)) return true;
  return false;
};

/** How many of a thread's workers that ask show under it; its line counts the others. */
const ASKS_SHOWN = 2;

function ThreadItem(props: { t: () => ThreadRow; nav: Nav; bare?: boolean }) {
  const t = () => props.t();
  const general = () => t().kind === "general";
  const groups = () => crewGroups(t().id);
  const asking = () => (props.bare ? [] : groups().needs.slice(0, ASKS_SHOWN));
  // (A worker of its that is open marks its own row when that shows.)
  const marked = () => !asking().some((a) => markedBy(props.nav, a.id)) && (markedBy(props.nav, t().id) || (general() && generals().some((g) => markedBy(props.nav, g.id))));
  const dim = () => several() && statusOf(t().id).state !== "online" && statusOf(t().id).state !== "connecting";
  const crew = () => crewLine(groups());
  const rest = () => groups().needs.length - asking().length;
  const said = () => [threadMac(t()), firstLine((t().lastReply ?? "").replace(/[*_`#>]+/g, ""), 120)].filter(Boolean).join(" · ");
  const crewSaid = () => [crew()?.needs, crew()?.rest].filter(Boolean).join(", ").replaceAll(" · ", ", ");
  return (
    <View>
      <Row
        label={`${t().title}, ${threadKind(t())}${threadMac(t()) ? ` on ${threadMac(t())}` : ""}, ${stateLabel(t().state, t().unread)}${crewSaid() ? `, ${crewSaid()}` : ""}`}
        title={t().title}
        strong={t().unread}
        dim={dim()}
        marked={marked()}
        onPress={() => props.nav.chat(t().id)}
        lead={<Icon name={threadIcon(t())} size={20} tint={tint(t().unread || t().state === "blocked" || t().state === "working" ? "foreground" : "faint")} />}
        under={
          <View>
            <If when={said()}>
              <Text class="text-[13px] leading-[18px] text-muted-foreground" style={{ numberOfLines: general() ? 2 : 1 }}>{said()}</Text>
            </If>
            <If when={crew()}>
              <Text class="text-[13px] leading-[18px] text-faint" style={{ numberOfLines: 1 }}>
                <If when={rest()}>
                  <Text class="text-warning-text">{`${rest()}${asking().length ? " more" : ""} ${rest() === 1 ? "needs" : "need"} you · `}</Text>
                </If>
                {crew()?.rest}
              </Text>
            </If>
          </View>
        }
        cue={<Cue state={t().state} unread={t().unread} activityMs={t().activityMs} since={agentOf(t().id)?.workingSinceMs} off={dim()} />}
      />
      <Each of={asking()} key={(a) => a.id}>
        {(a, i) => <AgentRow a={a} worker place="" nested={i() === asking().length - 1 ? "last" : "more"} on={several() ? machineName(a().machine) : undefined} marked={markedBy(props.nav, a().id)} onOpen={(id) => props.nav.chat(id)} />}
      </Each>
    </View>
  );
}

/** A worker's thread, as its row says it: "#app", "Inbox". */
const homeName = (id: string) => {
  const t = agentOf(crewHome(id));
  const kind = t?.thread?.kind ?? "general";
  return !t ? undefined : kind === "general" ? "Inbox" : kind === "project" ? `#${t.thread?.project ?? t.title}` : t.title;
};

/** Before a Mac has said what it has. (One that can't be reached has its banner.) */
const Loading = () => (
  <If when={macs().some((m) => m.status().state === "online" || m.status().state === "connecting")}>
    <View class="items-center py-10" accessibilityLabel="Loading">
      <Spinner size={18} />
    </View>
  </If>
);

/** Threads at rest that show before "N more"; one with something to say always does. */
const THREADS_SHOWN = 6;
const moreOpen = signal<Record<string, boolean>>({});

function ThreadsSide(props: { nav: Nav }) {
  // Those with something to answer first; else as they last moved.
  const of = (kind: ThreadRow["kind"]) => {
    const asks = (t: ThreadRow) => Number(t.state === "blocked" || t.state === "error" || crewGroups(t.id).needs.length > 0);
    return threadRows().filter((t) => t.kind === kind).sort((x, y) => asks(y) - asks(x));
  };
  const loud = (t: ThreadRow) => t.unread || t.state !== "idle" && t.state !== "done" && t.state !== "ended" || crewGroups(t.id).needs.length > 0 || markedBy(props.nav, t.id);
  const shown = (kind: ThreadRow["kind"]) => (moreOpen()[kind] ? of(kind) : of(kind).filter((t, i) => i < THREADS_SHOWN || loud(t)));
  const Threads = (p: { kind: ThreadRow["kind"] }) => (
    <>
    <Each of={shown(p.kind)} key={(t) => (t.kind === "general" && generals().length > 1 ? "inbox" : t.id)}>
      {(t) => <ThreadItem t={t} nav={props.nav} />}
    </Each>
    <If when={of(p.kind).length > shown(p.kind).length}>
      <MoreRow count={of(p.kind).length - shown(p.kind).length} onPress={() => moreOpen.update((m) => ({ ...m, [p.kind]: true }))} />
    </If>
    </>
  );
  return (
    <View accessibilityLabel="Shepherd's threads">
      <Threads kind="general" />
      <If when={of("project").length}>
        <Heading title="Projects" />
        <Threads kind="project" />
      </If>
      <If when={of("custom").length}>
        <Heading title="Topics" />
        <Threads kind="custom" />
      </If>
      <If when={!threadRows().length && !heardAll()}>
        <Loading />
      </If>
      <If when={!threadRows().length && heardAll()}>
        <Text class="px-8 py-10 text-center text-[15px] text-muted-foreground">{several() ? "Shepherd isn't running on your Macs." : "Shepherd isn't running on your Mac."}</Text>
      </If>
    </View>
  );
}

/** Which agents the list has: all, or one project's or machine's, from the system's menu. */
function FilterMenu() {
  const chosen = () => agentFilters().find((f) => f.kind === agentFilter()?.kind && f.id === agentFilter()?.id);
  const items = (): MenuButtonItem[] => {
    const part = (kind: "project" | "machine", label: string): MenuButtonItem[] => {
      const l = agentFilters().filter((f) => f.kind === kind);
      return l.length ? [{ id: kind, label, inline: true, items: l.map((f) => ({ id: `${kind}:${f.id}`, label: f.label, subtitle: f.asks ? "Needs you" : f.off ? "Offline" : undefined, icon: kind === "project" ? "number" : "desktopcomputer", checked: chosen() === f })) }] : [];
    };
    return [{ id: "all", label: "All Agents", checked: !chosen() }, ...part("project", "Projects"), ...part("machine", "Machines")];
  };
  const choose = (id: string) => {
    const f = agentFilters().find((x) => `${x.kind}:${x.id}` === id);
    setAgentFilter(f ? { kind: f.kind, id: f.id } : null);
  };
  return (
    <If when={agentFilters().length}>
      <View class="flex-row px-3 pt-1">
        <MenuButton items={items()} accessibilityLabel={`Show: ${chosen()?.label ?? "All Agents"}`} onSelect={(e) => choose(e.id)} class="min-h-[36px] flex-row items-center gap-1 rounded-[8px] px-2 active:bg-pressed">
          <Text class="text-[15px] font-medium text-primary-text">{chosen()?.label ?? "All Agents"}</Text>
          <Icon name="chevron-down" size={12} tint={tint("primary")} />
        </MenuButton>
      </View>
    </If>
  );
}

function AgentsSide(props: { nav: Nav }) {
  const lists = () => agentSections();
  return (
    <View accessibilityLabel="Your agents">
      <FilterMenu />
      <Each of={LIST_SECTIONS.filter((x) => lists()[x.id].length)} key={(x) => x.id}>
        {(x) => {
          const list = () => lists()[x().id];
          const away = () => x().id === "earlier" && !earlierOpen();
          return (
            <View>
              <If when={x().id === "earlier"} else={<Heading title={x().title} />}>
                <Heading title={x().title} count={list().length} folded={away()} onToggle={() => earlierOpen.update((o) => !o)} />
              </If>
              {/* (Folded, the open one stays in sight.) */}
              <Each of={away() ? list().filter((a) => markedBy(props.nav, a.id)) : list()} key={(a) => a.id}>
                {(a) => <AgentRow a={a} onOpen={(id) => props.nav.chat(id)} marked={markedBy(props.nav, a().id)} on={several() ? machineName(a().machine) : undefined} />}
              </Each>
            </View>
          );
        }}
      </Each>
      <If when={!ownAgents().length && !heardAll()}>
        <Loading />
      </If>
      <If when={!ownAgents().length && anyOnline() && heardAll()}>
        <View class="items-center gap-3 px-8 py-10">
          <Text class="text-center text-[15px] text-muted-foreground">No agents yet.</Text>
          <View role="button" accessibilityLabel="Start an Agent" onPress={() => props.nav.newAgent()} class="min-h-[44px] justify-center rounded-full bg-secondary px-4">
            <Text class="text-[15px] font-semibold text-primary-text">Start an Agent</Text>
          </View>
        </View>
      </If>
      {/* Where the others are. */}
      <If when={workerCount()}>
        <View role="button" accessibilityLabel={`${workerCount()} working for Shepherd. Show its threads`} onPress={() => side.set("threads")} class="mx-2 mt-2 min-h-[44px] flex-row items-center gap-3 rounded-[10px] px-3 active:bg-pressed">
          <View class="w-[24px] items-center">
            <ShepherdAvatar size={20} />
          </View>
          <Text class="min-w-0 flex-1 text-[13px] text-muted-foreground" style={{ numberOfLines: 1 }}>{`Shepherd has ${workerCount()} more, in its threads`}</Text>
          <Icon name="chevron-right" size={12} tint={tint("faint")} />
        </View>
      </If>
    </View>
  );
}

function Results(props: { nav: Nav }) {
  const found = () => searchAll(query());
  return (
    <View accessibilityLabel="Search results">
      <Each of={found().threads} key={(t) => t.id}>
        {(t) => <ThreadItem t={t} nav={props.nav} bare />}
      </Each>
      <Each of={found().agents} key={(a) => a.id}>
        {(a) => <AgentRow a={a} worker={!!crewHome(a().id)} place={homeName(a().id)} on={several() ? machineName(a().machine) : undefined} onOpen={(id) => props.nav.chat(id)} marked={markedBy(props.nav, a().id)} />}
      </Each>
      <If when={query().trim() && !found().threads.length && !found().agents.length}>
        <Text class="px-8 py-10 text-center text-[15px] text-muted-foreground">{`Nothing named “${query().trim()}”.`}</Text>
      </If>
    </View>
  );
}

/** The app's own face: the collie, as the flock has it (ears up when someone needs you, at work, at
 * rest), and in words how many need you and how many work. */
function Face(props: { nav: Nav }) {
  const f = () => flock();
  const mood = (): Mood => (!f().reachable ? "sleep" : f().needs ? "alert" : f().working ? "work" : threadRows().some((t) => t.unread) ? "happy" : "sit");
  const up = () => macs().filter((m) => m.status().state === "online");
  const line = () => (f().working ? `${f().working} working` : f().needs ? "" : f().reachable ? "All quiet" : "Out of reach");
  return (
    <View class="bg-background pt-[env(safe-area-inset-top)]">
      <View class="min-h-[64px] flex-row items-center gap-2.5 pl-4 pr-2">
        <View accessible={up().length > 0} accessibilityLabel={up().length ? `Connected to ${listed(up().map(macName), 30)}` : undefined}>
          <ShepherdAvatar size={44} brief mood={mood()} quiet={!f().reachable} />
        </View>
        {/* What needs you is a press away: the one, or the list of them. */}
        <View role={f().needs ? "button" : undefined} accessibilityLabel={f().needs ? `${f().needs} ${f().needs === 1 ? "needs" : "need"} you. Show` : undefined} onPress={f().needs ? () => props.nav.waiting() : undefined} class="min-w-0 flex-1 rounded-[10px] active:opacity-60">
          <Text role="header" class="text-[22px] font-bold leading-[27px] text-foreground">Shepherd</Text>
          <Text class="text-[13px] leading-[18px] text-muted-foreground" style={{ numberOfLines: 1 }}>
            <If when={f().needs}>
              <Text class="font-medium text-warning-text">{`${f().needs} ${f().needs === 1 ? "needs" : "need"} you${line() ? " · " : ""}`}</Text>
            </If>
            {line()}
          </Text>
        </View>
        <IconButton icon="gear" label="Settings" onPress={() => props.nav.settings()} />
        <If when={side() === "agents"} else={<IconButton icon="compose" label="New Thread" onPress={() => void askNewThread(props.nav)} disabled={!anyOnline()} />}>
          <IconButton icon="compose" label="New Agent" onPress={() => props.nav.newAgent()} disabled={!anyOnline()} />
        </If>
      </View>
      {/* (A search goes through both sides: nothing to choose between.) */}
      <If when={!query().trim()}>
      <View class="px-4 pb-1 pt-1">
        <Segmented
          label="Threads or agents"
          value={side()}
          onChange={(v) => side.set(v)}
          options={[
            { value: "threads", label: "Threads", asks: shepherdNeeds().workers.length + shepherdNeeds().threads.length > 0 },
            { value: "agents", label: "Agents", asks: agentsAsk() },
          ]}
        />
      </View>
      </If>
    </View>
  );
}

export function Home(props: { nav: Nav }) {
  return (
    <View class="flex-1 bg-background">
      <Face nav={props.nav} />
      <TopFade />
      <Scroll class="flex-1" contentClass="pb-[env(safe-area-inset-bottom)] pt-2" keyboardDismissMode="interactive" keyboardShouldPersistTaps="handled" refreshing={refreshing()} onRefresh={() => reconnect()}>
        <LinkBanners />
        <View class="mx-4 mb-1 mt-1 h-[36px] flex-row items-center gap-2 rounded-[10px] bg-secondary pl-2.5">
          <Icon name="search" size={16} tint={tint("faint")} />
          <Input accessibilityLabel="Search threads and agents" placeholder="Search" value={query()} onChange={(e) => query.set(e.value)} class="h-[36px] min-w-0 flex-1 text-[16px] text-foreground" />
          <If when={query()}>
            <IconButton icon="close" label="Clear Search" tone="muted-foreground" onPress={() => query.set("")} />
          </If>
        </View>
        <If when={query().trim()} else={
          <If when={side() === "agents"} else={<ThreadsSide nav={props.nav} />}>
            <AgentsSide nav={props.nav} />
          </If>
        }>
          <Results nav={props.nav} />
        </If>
      </Scroll>
    </View>
  );
}
