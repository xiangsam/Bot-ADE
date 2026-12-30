// Home: the collie and how its flock stands, then two sides. Threads: Shepherd's Inbox, its project
// threads and topics, each saying how its workers stand; a worker that asks hangs from its thread, and
// the rest are a press away in it (screens/Crew.tsx), never loose among the user's agents. Agents:
// only the user's own, in the Mac sidebar's sections, narrowed to a project or a machine. The field
// at the list's top finds any of them. Pull to refresh fetches everything again, or reconnects at
// once while offline. A Mac that is connected says nothing; one that isn't has a banner. With several
// Macs, a row says which it is on. On a wide window it is the list beside the open page (App.tsx).
import { cleanup, computed, effect, Scroll, signal, Text, untracked, View } from "nsh";
import { AlertDialog, MenuButton, type MenuButtonItem } from "nsh/base";
import { crewLine, LIST_SECTIONS } from "../lib/crew";
import { firstLine, listTime } from "../lib/format";
import { macOf } from "../lib/ids";
import { DEVICE } from "../platform/device";
import { agentFilter, agentFilters, agentKey, agentOf, agentsAsk, agentSections, anyOnline, createThread, crewGroups, crewHome, dialing, flock, generals, heardAll, listed, machineName, macName, macNameOf, macs, onlineMacs, ownAgents, reconnect, refreshing, searchAll, setAgentFilter, several, shepherdNeeds, statusOf, threadRows, toast, workerCount, type Mac, type ThreadRow } from "../store";
import { TopFade } from "../ui/Fade";
import { Falls, Icon, ShepherdAvatar, type IconName } from "../ui/Icon";
import type { Mood, Sprinkle } from "../ui/shepherd";
import { listHidden, wide } from "../ui/layout";
import { reduced } from "../ui/motion";
import { tapChoice } from "../platform/haptics";
import { takeHello, wearNow, wordsNow } from "../platform/greetings";
import { IconButton } from "../ui/kit";
import { Banner, Dot, Empty, SearchField, SmallButton, Waiting } from "../ui/parts";
import { AgentRow, allAway, away, Cue, Heading, macAway, MoreRow, Row, RowMenu } from "../ui/Row";
import { Segmented } from "../ui/Segmented";
import { asksYou, says } from "../lib/stands";
import { tint } from "../ui/theme";
import { type } from "../ui/type";

export type Nav = { chat(id: string): void; newAgent(): void; settings(): void; /** All that waits for the user. */ waiting(): void; /** The chat beside the list. */ selected?(): string | undefined; /** The page that shows. */ page(): string };

export type Side = "threads" | "agents";
/** The side that shows: kept while a chat is open over it. */
export const side = signal<Side>("threads");
/** The chat that was open as the user chose the side: that stays, though its row is on the other. */
let chosenAt: string | undefined;
const choose = (nav: Nav, v: Side) => {
  chosenAt = untracked(() => nav.selected?.());
  side.set(v);
};
/** The side that has a chat's row: Shepherd's threads and its workers', or the user's own agents. */
function sideOf(id: string): Side {
  let top = id;
  for (let n = 0; n < 3 && crewHome(top); n++) top = crewHome(top)!;
  // (One of Shepherd's that the user pinned is on both.)
  if (side() === "agents" && ownAgents().some((a) => agentKey(a.id) === agentKey(id))) return "agents";
  return agentOf(top)?.role === "bot" ? "threads" : "agents";
}
/** Beside the open chat the list shows its row, wherever the chat was opened from. */
function followOpen(nav: Nav) {
  // (Whose it is, is known once its Mac has said what it has.)
  const open = computed(() => {
    const id = nav.selected?.();
    return id && agentOf(id) && macs().some((m) => m.key === macOf(id) && m.heard()) ? id : undefined;
  });
  effect(() => {
    const id = open();
    if (!id || id === chosenAt) return;
    chosenAt = undefined;
    untracked(() => side.set(sideOf(id)));
  });
}
const query = signal("");
const earlierOpen = signal(false);

/** A banner for each Mac that has been away for more than a moment (Row.tsx ▸ away). */
export function LinkBanners() {
  return (
    <Each of={macs().filter(macAway)} key={(m) => m.key}>
      {(m) => <LinkBanner mac={m()} />}
    </Each>
  );
}

function LinkBanner(props: { mac: Mac }) {
  const s = () => props.mac.status();
  const name = () => macName(props.mac);
  /** What went wrong, and what to do about it. */
  const says = (): [text: string, note?: string] => {
    if (dialing(props.mac)) return [`Connecting to ${name()}…`];
    switch (s().state) {
      case "revoked":
        return [`This ${DEVICE} was removed from ${name()}`, "Forget the Mac in Settings, then pair again."];
      case "identity_changed":
        return [`${name()}'s identity changed`, "It isn't the Mac you paired with. Pair again."];
      case "incompatible":
        return [`${name()} has another version of Shepherd`, "Update the older one."];
      case "offline":
        return [`${name()} is offline`, s().error];
      default:
        return [`Connecting to ${name()}…`];
    }
  };
  return (
    <Banner
      class="mx-4 mb-2"
      label={`Connection: ${says()[0]}`}
      text={says()[0]}
      note={says()[1]}
      busy={dialing(props.mac)}
      tone={dialing(props.mac) ? "plain" : s().state === "identity_changed" ? "danger" : "warning"}
      action={
        <If when={s().state === "offline" && !dialing(props.mac)}>
          <SmallButton label="Try Again" says={several() ? `Try Again: ${name()}` : undefined} onPress={() => reconnect(props.mac)} />
        </If>
      }
    />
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
    description: "Use a project's name to make its thread.",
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
  const dim = () => away(t().id);
  const crew = () => crewLine(groups());
  const rest = () => groups().needs.length - asking().length;
  const said = () => [threadMac(t()), firstLine((t().lastReply ?? "").replace(/[*_`#>]+/g, ""), 120)].filter(Boolean).join(" · ");
  const crewSaid = () => [crew()?.needs, crew()?.rest].filter(Boolean).join(", ").replaceAll(" · ", ", ");
  return (
    <View>
      <RowMenu a={() => agentOf(t().id)}>
      <Row
        label={`${t().title}, ${threadKind(t())}${threadMac(t()) ? ` on ${threadMac(t())}` : ""}, ${says(t().stands)}${crewSaid() ? `, ${crewSaid()}` : ""}`}
        title={t().title}
        strong={t().unread}
        dim={dim()}
        marked={marked()}
        onPress={() => props.nav.chat(t().id)}
        lead={<Icon name={threadIcon(t())} size={22} tint={tint(t().unread || t().stands.mark !== "none" ? "foreground" : "faint")} />}
        under={
          <View class={dim() ? "opacity-60" : ""}>
            <If when={said()}>
              <Text class={`${type.note} text-muted-foreground`} style={{ numberOfLines: general() ? 2 : 1 }}>{said()}</Text>
            </If>
            <If when={crew()}>
              <Text class={`${type.note} text-faint`} style={{ numberOfLines: 1 }}>
                <If when={rest()}>
                  <Text class="text-warning-text">{`${rest()}${asking().length ? " more" : ""} ${rest() === 1 ? "needs" : "need"} you · `}</Text>
                </If>
                {crew()?.rest}
              </Text>
            </If>
          </View>
        }
        cue={<Cue of={t().stands} activityMs={t().activityMs} since={agentOf(t().id)?.workingSinceMs} off={dim()} />}
      />
      </RowMenu>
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
    <Waiting />
  </If>
);

/** Threads at rest that show before "N more"; one with something to say always does. */
const THREADS_SHOWN = 6;
const moreOpen = signal<Record<string, boolean>>({});

function ThreadsSide(props: { nav: Nav }) {
  // Those with something to answer first; else as they last moved.
  const of = (kind: ThreadRow["kind"]) => {
    const asks = (t: ThreadRow) => Number(asksYou(t.stands) || crewGroups(t.id).needs.length > 0);
    return threadRows().filter((t) => t.kind === kind).sort((x, y) => asks(y) - asks(x));
  };
  const loud = (t: ThreadRow) => t.unread || t.stands.mark !== "none" || crewGroups(t.id).needs.length > 0 || markedBy(props.nav, t.id);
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
        <Empty text={several() ? "Shepherd isn't running on your Macs." : "Shepherd isn't running on your Mac."} />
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
        <MenuButton items={items()} accessibilityLabel={`Show: ${chosen()?.label ?? "All Agents"}`} onSelect={(e) => choose(e.id)} class="min-h-[44px] flex-row items-center gap-1 rounded-[10px] px-2 hover:bg-hover active:bg-pressed">
          <Text class={`${type.second} text-primary-text`}>{chosen()?.label ?? "All Agents"}</Text>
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
        <Empty text="No agents yet." action={<SmallButton label="Start an Agent" onPress={() => props.nav.newAgent()} />} />
      </If>
      {/* Where the others are. */}
      <If when={workerCount()}>
        <View role="button" accessibilityLabel={`${workerCount()} working for Shepherd. Show its threads`} onPress={() => choose(props.nav, "threads")} class="mx-2 mt-2 min-h-[44px] flex-row items-center gap-3 rounded-[10px] px-3 hover:bg-hover active:bg-pressed">
          <View class="w-[24px] items-center">
            <ShepherdAvatar size={22} />
          </View>
          <Text class={`${type.note} min-w-0 flex-1 text-muted-foreground`} style={{ numberOfLines: 2 }}>{`${workerCount()} more in Shepherd's threads`}</Text>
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
        <Empty text={`Nothing named “${query().trim()}”.`} />
      </If>
    </View>
  );
}

/** The app's own face: the collie, as the flock has it (ears up when someone needs you, at work, at
 * rest), and in words how many need you and how many work. */
function Face(props: { nav: Nav; /** A holiday's hello: this falls past the page, once. */ onFalls: (kind: Sprinkle) => void }) {
  const f = () => flock();
  const mood = (): Mood => (allAway() ? "sleep" : f().needs ? "alert" : f().working ? "work" : threadRows().some((t) => t.unread) ? "happy" : "sit");
  // Glad of a hello and of a pat, for a moment; what it has to say comes first.
  const glad = signal(false);
  const hearts = signal(0);
  let calm: ReturnType<typeof setTimeout> | undefined;
  const cheer = () => {
    glad.set(true);
    clearTimeout(calm);
    calm = setTimeout(() => glad.set(false), 2200);
  };
  cleanup(() => clearTimeout(calm));
  // (Under an open chat nobody sees it: said once Home is there again.)
  const seen = computed(() => (wide() ? !listHidden() : props.nav.page() === "home"));
  effect(() => {
    const hello = seen() ? takeHello() : undefined;
    if (!hello) return;
    untracked(cheer);
    if (hello.falls && !reduced()) props.onFalls(hello.falls);
  });
  const pat = () => {
    if (allAway()) return;
    cheer();
    tapChoice();
    if (!reduced()) hearts.set(untracked(hearts) + 1);
  };
  const face = (): Mood => (glad() && (mood() === "sit" || mood() === "happy") ? "happy" : mood());
  const up = () => macs().filter((m) => m.status().state === "online");
  const needs = () => (allAway() ? 0 : f().needs);
  const line = () => {
    if (allAway()) {
      const last = Math.max(...macs().map((m) => (m.status().state === "offline" && m.heard() ? m.status().since : 0)));
      return last ? `Offline since ${listTime(last)}` : macs().some((m) => m.status().state === "connecting") ? "Connecting…" : "Offline";
    }
    return f().working ? `${f().working} working` : f().needs ? "" : heardAll() ? (wordsNow() ? `${wordsNow()} · all quiet` : "All quiet") : "Connecting…";
  };
  return (
    <View class="bg-background pt-[env(safe-area-inset-top)]">
      <View class="min-h-[52px] flex-row items-center gap-3 pl-4 pr-2 pt-1">
        <View onPress={pat} accessible={up().length > 0} accessibilityLabel={up().length ? `Connected to ${listed(up().map(macName), 30)}` : undefined}>
          <ShepherdAvatar size={44} brief mood={face()} wear={wearNow()} quiet={allAway()} />
          <If when={hearts()}>
            <View class="absolute" style={{ pointerEvents: "none", left: 0, top: -12 }}>
              <Each of={[hearts()]} key={(n) => n}>{() => <Falls kind="hearts" width={44} height={36} onDone={() => hearts.set(0)} />}</Each>
            </View>
          </If>
        </View>
        {/* What needs you is a press away: the one, or the list of them. */}
        <View role={needs() ? "button" : undefined} accessibilityLabel={needs() ? `${needs()} ${needs() === 1 ? "needs" : "need"} you. Show` : undefined} onPress={needs() ? () => props.nav.waiting() : undefined} class={`min-w-0 flex-1 ${needs() ? "active:opacity-60" : ""}`}>
          <Text role="header" class={`${type.title} text-foreground`} adjustsFontSizeToFit minimumFontScale={0.5} style={{ numberOfLines: 1 }}>Shepherd</Text>
          {/* (One line: where there isn't room, those at work give way.) */}
          <Text class={`${type.note} text-muted-foreground`} style={{ numberOfLines: 1 }}>
            <If when={needs()}>
              <Text class="font-semibold text-warning-text">{`${needs()} ${needs() === 1 ? "needs" : "need"} you${line() ? " · " : ""}`}</Text>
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
      <View class="px-4 pt-2">
        <Segmented
          label="Threads or agents"
          value={side()}
          onChange={(v) => choose(props.nav, v)}
          options={[
            { value: "threads", label: "Threads", asks: !allAway() && shepherdNeeds().workers.length + shepherdNeeds().threads.length > 0 },
            { value: "agents", label: "Agents", asks: !allAway() && agentsAsk() },
          ]}
        />
      </View>
      </If>
    </View>
  );
}

export function Home(props: { nav: Nav }) {
  followOpen(props.nav);
  const falling = signal<Sprinkle | undefined>(undefined);
  return (
    <View class="flex-1 bg-background">
      <Face nav={props.nav} onFalls={(k) => falling.set(k)} />
      <TopFade />
      <Scroll class="flex-1" contentClass="pb-[env(safe-area-inset-bottom)] pt-4" keyboardDismissMode="interactive" keyboardShouldPersistTaps="handled" refreshing={refreshing()} onRefresh={() => reconnect()}>
        <LinkBanners />
        <SearchField label="Search threads and agents" value={query()} onChange={(v) => query.set(v)} class="mx-4 mb-1" />
        <If when={query().trim()} else={
          <If when={side() === "agents"} else={<ThreadsSide nav={props.nav} />}>
            <AgentsSide nav={props.nav} />
          </If>
        }>
          <Results nav={props.nav} />
        </If>
      </Scroll>
      <If when={falling()}>
        <View class="absolute left-0 right-0 top-0 items-center" style={{ pointerEvents: "none" }}>
          <Falls kind={falling()!} width={400} height={420} onDone={() => falling.set(undefined)} />
        </View>
      </If>
    </View>
  );
}
