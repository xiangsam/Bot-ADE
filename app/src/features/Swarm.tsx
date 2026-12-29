// A swarm on screen: the strip over the composer (how it stands, what it asks), and the pane beside
// the chat with its board, its members and a map of who writes to whom. The core runs the swarm
// (core/src/swarm.ts); a press here only reads it, posts to it, or pauses and ends it.
import { Canvas, cleanup, computed, createMotion, effect, List, Scroll, signal, Text, untracked, View, type ListRef } from "nsh";
import { AlertDialog, Input, TextView } from "nsh/base";
import { Menu } from "nsh/desktop";
import type { Agent, ChatItem, Swarm, SwarmPost } from "../lib/core";
import { fill } from "../lib/i18n";
import { standingOf, statusOf } from "../lib/status";
import { clockTime, elapsed, fullTime, listTime } from "../lib/format";
import { boardFailed, boardFocus, boardOf, boardOnly, boardStale, COORDINATOR, countsText, leadsSwarm, loadBoard, markBoardSeen, nameOf, postsOf, seenOf, setBoardOnly, setSwarmTab, swarmAsks, swarmById, swarmCounts, swarmOf, swarmProgress, swarmTab, type SwarmTab } from "../lib/swarms";
import { agentById, agentOffline, clock, dismissAsk, endSwarm, focusComposer, hex16, isSwarmShown, machineName, offlineText, openWebUrl, pauseSwarm, postToSwarm, removeMember, resumeSwarm, select, selectedAgentId, swarmAway, swarmBusy, swarmDoing, toggleSwarm, writeToSwarm } from "../store";
import { Button, IconButton } from "../ui/Button";
import { Icon, ProviderGlyph } from "../ui/Icon";
import { PickDown, PickIcon } from "../ui/PickMenu";
import { markdownClasses } from "../ui/markdown";
import { modelLabel } from "../ui/Meter";
import { reduced, WHEEL_LINE } from "../ui/motion";
import { Presence } from "../ui/Presence";
import { PaneResizer, shownPaneWidth } from "../ui/PaneResizer";
import { Segmented } from "../ui/Segmented";
import { Spinner, StatusDot } from "../ui/Status";
import { tint } from "../ui/theme";
import { TopFade } from "../ui/TopFade";
import { tip } from "../ui/Tip";

const working = (a: Agent | undefined) => (a?.state === "working" || a?.state === "starting") && !agentOffline(a);
const anyWorking = (s: Swarm) => s.status === "active" && s.members.some((m) => !m.removed && m.agent && working(agentById(m.agent)));
/** A member's agent, while it is still in the app. */
const agentOf = (s: Swarm, name: string) => {
  const m = s.members.find((x) => x.name === name && !x.removed);
  return m?.agent ? agentById(m.agent) : undefined;
};

// ---- small marks ----------------------------------------------------------------------------------

const PULSE = [
  [1, 0.25, 0.25, 1],
  [0.25, 1, 0.25, 0.25],
  [0.25, 0.25, 1, 0.25],
];
/** Three dots that take turns while members work; still, and grey, at rest. */
function Dots(props: { live: boolean }) {
  return (
    <View class="h-[14px] w-[14px]" accessibilityElementsHidden>
      <Each of={[0, 1, 2]} key={(i) => i}>
        {(i) => {
          const m = createMotion();
          const live = computed(() => props.live);
          effect(() => {
            if (live() && !reduced()) m.play({ keyframes: { opacity: PULSE[i()] }, duration: 1500, iterations: "infinite", easing: "easeInOut" });
            else m.reset();
          });
          const at = [[4.75, 0.5], [0.5, 8.5], [9, 8.5]][i()];
          return <View class={`absolute h-[4.5px] w-[4.5px] rounded-full ${live() ? "bg-primary" : "bg-faint"}`} style={{ ...m.style, left: at[0], top: at[1] }} />;
        }}
      </Each>
    </View>
  );
}

/** Tasks done of all, as a ring. */
function Ring(props: { done: number; total: number; over?: boolean; bare?: boolean }) {
  return (
    <View class="shrink-0 flex-row items-center gap-1.5" accessible accessibilityLabel={`${props.done} of ${props.total} tasks done`} tooltip={tip(`${props.done} of ${props.total} tasks done`)}>
      <Canvas
        style={{ width: 14, height: 14, pointerEvents: "none" }}
        draw={(c, { width }) => {
          const r = width / 2 - 1.5;
          const mid = width / 2;
          c.lineWidth = 2;
          c.strokeStyle = tint("border");
          c.beginPath();
          c.arc(mid, mid, r, 0, Math.PI * 2);
          c.stroke();
          if (!props.done) return;
          c.strokeStyle = tint(props.done >= props.total ? "success" : props.over ? "faint" : "primary");
          c.beginPath();
          c.arc(mid, mid, r, -Math.PI / 2, -Math.PI / 2 + (Math.PI * 2 * Math.min(props.done, props.total)) / props.total);
          c.stroke();
        }}
      />
      <If when={!props.bare}>
        <Text class="text-[12px] text-muted-foreground" style={{ fontVariant: ["tabular-nums"] }}>{`${props.done}/${props.total}`}</Text>
      </If>
    </View>
  );
}

function LinkButton(props: { label: string; a11y?: string; disabled?: boolean; onPress: () => void }) {
  return (
    <View role="button" focusable accessibilityLabel={props.a11y ?? props.label} accessibilityState={{ disabled: !!props.disabled }} onPress={() => !props.disabled && props.onPress()} class={`shrink-0 rounded-[5px] px-1.5 py-0.5 ${props.disabled ? "opacity-40" : "hover:bg-hover active:bg-pressed"} focus-visible:outline-2 focus-visible:outline-ring`}>
      <Text class="text-[12px] text-primary">{props.label}</Text>
    </View>
  );
}

// ---- actions --------------------------------------------------------------------------------------

export async function confirmEndSwarm(s: Swarm) {
  const r = await AlertDialog.show({
    title: `End “${s.title}”?`,
    description: "Its members stop where they are and nobody is woken again. Their chats and the board stay.",
    actions: [
      { id: "cancel", label: "Cancel", role: "cancel" },
      { id: "end", label: "End Swarm", role: "destructive" },
    ],
  });
  if (r.action === "end") await endSwarm(s.id);
}
async function confirmRemove(s: Swarm, name: string) {
  const r = await AlertDialog.show({
    title: `Remove ${name} from the swarm?`,
    description: "It stops and moves to Archived Sessions.",
    actions: [
      { id: "cancel", label: "Cancel", role: "cancel" },
      { id: "remove", label: "Remove", role: "destructive" },
    ],
  });
  if (r.action === "remove") await removeMember(s.id, name);
}
/** What can be done with a swarm: the pane's menu, and "Swarm" in its coordinator's. */
export function swarmMenu(s: Swarm) {
  return [
    s.status === "active" ? { label: "Pause Swarm", symbol: "pause", icon: "pause", disabled: swarmBusy(s.id, "swarm.pause"), onSelect: () => void pauseSwarm(s.id) } : null,
    s.status === "paused" ? { label: "Continue Swarm", symbol: "play", icon: "play", disabled: swarmBusy(s.id, "swarm.resume"), onSelect: () => void resumeSwarm(s.id) } : null,
    s.status !== "done" ? { label: "End Swarm…", symbol: "stop.circle", icon: "stop", destructive: true, disabled: swarmBusy(s.id, "swarm.end"), onSelect: () => void confirmEndSwarm(s) } : null,
  ].filter(Boolean) as any[];
}

// ---- the strip ------------------------------------------------------------------------------------

/** Finished swarms whose strip was closed. */
const closed = signal<Record<string, true>>({});
/** A finished swarm's strip goes by itself after this long: the pane still has it. */
const FINISHED_FOR_MS = 60 * 60_000;

/** Over the composer of a member's chat: the swarm's name, how it stands and what it asks. A press
 * opens the pane. */
export function SwarmStrip(props: { agent: Agent }) {
  const s = computed(() => swarmOf(props.agent));
  const shows = () => !!s() && !(s()!.status === "done" && (closed()[s()!.id] || clock() - (s()!.endedMs ?? 0) > FINISHED_FOR_MS));
  // (As it last was while it fades out.)
  let last = untracked(s);
  const held = () => (last = s() ?? last)!;
  return (
    <Presence when={shows()}>
      <Strip agent={props.agent} swarm={held()} />
    </Presence>
  );
}

function Strip(props: { agent: Agent; swarm: Swarm }) {
  const s = () => props.swarm;
  const lead = () => leadsSwarm(props.agent);
  const live = () => anyWorking(s());
  const progress = () => swarmProgress(s());
  /** Its machine out of reach: as it last was, still, with nothing to press that would need it. */
  const away = () => swarmAway(s());
  const asks = () => swarmAsks(s()) && !away();
  const ask = () => (s().status !== "done" ? s().ask : undefined);
  const counts = () => {
    if (s().status === "done") return `Finished${s().endedMs ? ` in ${elapsed(s().endedMs! - s().createdMs)}` : ""}`;
    if (away()) return "Offline";
    if (swarmDoing(s().id)) return swarmDoing(s().id);
    if (s().status === "paused") return "Paused";
    return countsText({ ...swarmCounts(s(), agentById), needs: 0 }) || (live() && !needs() ? "Planning" : "");
  };
  /** Other workers stopped at a prompt or an error: said in the colour of what needs the user, and a
   * press goes there. */
  const stuck = () => (s().status === "active" && !away() ? s().members.filter((m) => m.name !== COORDINATOR && !m.removed && m.agent !== props.agent.id && ["blocked", "error"].includes((m.agent && agentById(m.agent)?.state) || "")) : []);
  const needs = () => stuck().length;
  const needsText = () => (needs() === 1 ? `${stuck()[0]!.name} needs you` : needs() ? `${needs()} need you` : "");
  // Beside the pane, or in a small window, what the row under it or the sidebar says too gives way:
  // never the title or the chevron.
  const width = signal(780);
  // What waits on the user takes room of its own, so with it more gives way, and sooner.
  const pressing = () => asks() || needs() > 0;
  const tight = () => width() < (pressing() ? 720 : 560);
  const small = () => pressing() && width() < 560;
  const tiny = () => width() < 340;
  const note = () => ask()?.text.replace(/^(?:@(?:you|user)[,:]?\s+)+/, "") ?? (s().stopped && asks() ? (lead() ? "The coordinator stopped. Resume it to go on." : "The coordinator stopped. Write to it to go on.") : asks() ? (s().behind ? `For hours only a background command has run (${s().behind}). If nothing waits for it, write to the coordinator to go on.` : "Everyone stopped with the task unfinished. Write to the coordinator to go on.") : "");
  // (Its words stay while the row fades out.)
  const held = signal({ asker: "", words: "" });
  effect(() => {
    if (note()) held.set({ asker: ask() && ask()!.from !== COORDINATOR ? ask()!.from : "", words: note() });
  });
  const asker = () => held().asker;
  /** Its own question is answered right under it; any other, on the board. */
  const reply = () => ((ask() ? s().members.find((m) => m.name === ask()!.from)?.agent === props.agent.id : lead()) ? focusComposer() : writeToSwarm());
  return (
    <View class="overflow-hidden rounded-[12px] border border-border bg-card" accessibilityLabel="Swarm" onLayout={(e) => width.set(Math.round(e.bounds.size.width))}>
      <View
        role="button"
        focusable
        onPress={() => toggleSwarm()}
        accessibilityLabel={`Swarm ${s().title}, ${[needsText(), counts()].filter(Boolean).join(", ")}${asks() ? ", waiting for your reply" : ""}. ${isSwarmShown() ? "Hide" : "Show"} its board`}
        accessibilityState={{ expanded: isSwarmShown() }}
        class="h-[38px] flex-row items-center gap-2.5 px-3 hover:bg-hover active:bg-pressed focus-visible:outline-2 focus-visible:outline-ring"
      >
        <If when={s().status !== "done"} else={<Icon name="check" size={14} tint={tint("success")} weight={2} />}>
          <If when={s().status !== "paused"} else={<Icon name="pause" size={14} tint={tint("muted-foreground")} />}>
            <Dots live={live()} />
          </If>
        </If>
        <View class="min-w-[96px] shrink flex-row items-center gap-1">
          <If when={!lead() && !tiny() && !small()}>
            <Text class="min-w-0 max-w-[120px] shrink text-[13px] text-muted-foreground" style={{ numberOfLines: 1 }}>{props.agent.swarm?.name ?? ""}</Text>
            <Text class="shrink-0 text-[13px] text-muted-foreground">in</Text>
          </If>
          <Text class={`${tiny() ? "min-w-0" : "min-w-[72px]"} shrink text-[13px] font-semibold text-foreground`} style={{ numberOfLines: 1 }}>
            {s().title}
          </Text>
        </View>
        <If when={needs() > 0}>
          <View
            role="button"
            focusable
            accessibilityLabel={`${needsText()}. Open its chat`}
            onPress={() => select(stuck()[0]!.agent!)}
            class="max-w-[170px] shrink-0 flex-row items-center gap-1.5 rounded-[5px] px-1 py-0.5 hover:bg-hover active:bg-pressed focus-visible:outline-2 focus-visible:outline-ring"
            tooltip={tip(tiny() ? needsText() : undefined)}
          >
            <View class="h-[6px] w-[6px] rounded-full bg-warning" />
            <If when={!tiny()}>
              <Text class="min-w-0 shrink text-[12px] text-warning-text" style={{ numberOfLines: 1, fontVariant: ["tabular-nums"] }}>{needsText()}</Text>
            </If>
          </View>
        </If>
        <If when={counts() && (!tiny() || (away() && s().status !== "done")) && !(tight() && pressing())}>
          <Text class="shrink-0 text-[12px] text-muted-foreground" style={{ numberOfLines: 1, fontVariant: ["tabular-nums"] }}>
            {counts()}
          </Text>
        </If>
        <View class="min-w-0 flex-1" />
        {/* (Beside "profiler needs you" in little room, the question under it says it alone.) */}
        <If when={asks() && !(needs() > 0 && small())}>
          <View class="shrink-0 flex-row items-center gap-1.5">
            <View class="h-[6px] w-[6px] rounded-full bg-warning" />
            <If when={!tiny()}>
              <Text class="text-[12px] text-warning-text">{s().stopped && !ask() ? "needs you" : "waiting for your reply"}</Text>
            </If>
          </View>
        </If>
        <If when={s().status === "paused" && !tiny() && !away()}>
          <LinkButton label="Continue" a11y="Continue the swarm" disabled={swarmBusy(s().id, "swarm.resume")} onPress={() => void resumeSwarm(s().id)} />
        </If>
        <If when={!lead() && !tight() && agentById(s().coordinator)}>
          <LinkButton label="Coordinator" a11y="Go to the coordinator's chat" onPress={() => select(s().coordinator)} />
        </If>
        <If when={progress().total > 0 && !(tiny() && (pressing() || away() || s().status === "done"))}>
          <Ring done={progress().done} total={progress().total} over={s().status === "done"} bare={tiny()} />
        </If>
        <If when={s().status === "done"}>
          <IconButton icon="close" label="Close" a11y="Close the finished swarm's strip" size="small" tone="muted" onPress={() => closed.update((m) => ({ ...m, [s().id]: true }))} />
        </If>
        <Icon name={isSwarmShown() ? "chevron-right" : "chevron-left"} size={11} tint={tint("faint")} />
      </View>
      <Presence when={!!note()} rise={4}>
        <View class={`${tiny() ? "gap-1" : "flex-row items-start gap-2"} border-t border-line py-2 pl-3 pr-1.5`} role="status" accessibilityLiveRegion="polite">
          <Text class={`${tiny() ? "pr-1.5" : "min-w-0 flex-1"} text-[13px] leading-[19px] text-foreground`} style={{ numberOfLines: 4 }} tooltip={tip(held().words.length > 160 ? held().words : undefined)}>
            <If when={asker()}>
              <Text class="text-[13px] font-medium text-muted-foreground">{`${asker()}: `}</Text>
            </If>
            {held().words}
          </Text>
          <View class={`shrink-0 flex-row items-center gap-1 ${tiny() ? "-ml-1.5" : ""}`}>
          <If when={ask()?.of}>
            <Text class="shrink-0 px-1.5 text-[12px] text-faint" style={{ fontVariant: ["tabular-nums"] }} accessibilityLabel={`The first of ${ask()?.of} questions`}>{`1 of ${ask()?.of ?? ""}`}</Text>
          </If>
          {/* (Its own chat has Resume in the field's place.) */}
          <If when={!away() && (ask() || !s().stopped || !lead())}>
            <LinkButton label="Reply" a11y={asker() ? `Reply to ${asker()}` : "Reply to the coordinator"} onPress={reply} />
          </If>
          <If when={!away() && (ask() || !s().stopped)}>
            <LinkButton label="Dismiss" a11y="Dismiss what the swarm asked" disabled={swarmBusy(s().id, "swarm.dismiss")} onPress={() => void dismissAsk(s().id, ask()?.seq)} />
          </If>
          </View>
        </View>
      </Presence>
    </View>
  );
}

// ---- the pane -------------------------------------------------------------------------------------

export function SwarmPanel(props: { swarm: Swarm }) {
  const s = () => props.swarm;
  const away = () => swarmAway(s());
  const counts = () =>
    s().status === "done"
      ? `Finished ${listTime(s().endedMs ?? s().updatedMs)}`
      : away()
        ? (agentById(s().coordinator) ? offlineText(agentById(s().coordinator)!) : `${machineName(s().machine)} offline`)
      : swarmDoing(s().id)
        ? swarmDoing(s().id)
      : s().status === "paused"
        ? "Paused"
        : countsText(brief()) || (needs() ? "" : "No workers yet");
  // Beside one that waits for what it runs, the idle ones give way: the line has no room for all (its tooltip has).
  const all = () => swarmCounts(s(), agentById);
  const brief = () => (all().waiting ? { ...all(), needs: 0, idle: 0, later: 0 } : { ...all(), needs: 0 });
  const needs = () => (s().status === "active" && !away() ? swarmCounts(s(), agentById).needs : 0);
  const progress = () => swarmProgress(s());
  return (
    <View
      accessibilityLabel="Swarm"
      class="h-full bg-background"
      style={{ width: shownPaneWidth("swarm") }}
    >
      <PaneResizer pane="swarm" label="Swarm width" />
      <View class="gap-2.5 px-3 pb-2 pt-2.5">
        <View class="flex-row items-start gap-2">
          <View class="min-w-0 flex-1 gap-0.5">
            <Text class="text-[13px] font-semibold leading-[18px] text-foreground" style={{ numberOfLines: 2 }} role="header" tooltip={tip(s().goal)}>
              {s().title}
            </Text>
            <Text class="text-[12px] text-muted-foreground" style={{ numberOfLines: 1, fontVariant: ["tabular-nums"] }} tooltip={tip(away() ? counts() : s().status === "active" ? countsText(all()) || undefined : undefined)}>
              <If when={needs() > 0}>
                <Text class="text-[12px] text-warning-text">{`${needs()} need${needs() === 1 ? "s" : ""} you${counts() ? " · " : ""}`}</Text>
              </If>
              {counts()}
            </Text>
          </View>
          <If when={progress().total > 0}>
            <View class="h-[24px] justify-center">
              <Ring done={progress().done} total={progress().total} over={s().status === "done"} />
            </View>
          </If>
          <If when={s().status === "active"}>
            <IconButton icon="pause" label="Pause Swarm" size="small" tone="muted" disabled={away() || swarmBusy(s().id, "swarm.pause")} onPress={() => void pauseSwarm(s().id)} />
          </If>
          <If when={s().status === "paused"}>
            <IconButton icon="play" label="Continue Swarm" size="small" tone="muted" disabled={away() || swarmBusy(s().id, "swarm.resume")} onPress={() => void resumeSwarm(s().id)} />
          </If>
          <If when={s().status !== "done"}>
            <PickIcon icon="more" label="Swarm Actions" size="small" disabled={away()} items={() => swarmMenu(s())} />
          </If>
          <IconButton icon="close" label="Hide Swarm" size="small" tone="muted" onPress={() => toggleSwarm(false)} />
        </View>
        <Segmented<SwarmTab>
          label="Swarm view"
          value={swarmTab()}
          onChange={setSwarmTab}
          class="self-start"
          options={[
            { value: "board", label: "Board" },
            { value: "members", label: "Members" },
            { value: "map", label: "Map" },
          ]}
        />
      </View>
      {/* Another swarm in the same pane is another board, with its own place and "New" line. */}
      <Each of={[s().id]} key={(id) => id}>
        {(id) => {
          const here = () => swarmById(id()) ?? s();
          return (
            <View class="min-h-0 flex-1">
              <If when={swarmTab() === "board"}>
                <Board swarm={here()} />
              </If>
              <If when={swarmTab() === "members"}>
                <Members swarm={here()} />
              </If>
              <If when={swarmTab() === "map"}>
                <SwarmMap swarm={here()} />
              </If>
            </View>
          );
        }}
      </Each>
    </View>
  );
}

// ---- the board ------------------------------------------------------------------------------------

/** "@parser" as a link to its chat, outside code; "@you" and "@all" in bold. */
export function linkMentions(text: string, names: readonly string[]): string {
  return text
    .split(/(```[\s\S]*?(?:```|$)|`[^`\n]*`)/)
    .map((part, i) =>
      i % 2
        ? part
        : part.replace(/(^|[^\w@/.[-])@([a-z][a-z0-9-]*)/g, (whole, before: string, name: string) =>
            names.includes(name) ? `${before}[@${name}](swarm:${name})` : /^(you|user|all|everyone)$/.test(name) ? `${before}**@${name}**` : whole,
          ),
    )
    .join("");
}
/** Longer than this (or this many lines), a post is folded. */
const LONG = 700;
const LONG_LINES = 14;
export function clipPost(text: string): { text: string; cut: boolean } {
  const lines = text.split("\n");
  if (text.length <= LONG && lines.length <= LONG_LINES) return { text, cut: false };
  let out = lines.slice(0, LONG_LINES - 2).join("\n");
  if (out.length > LONG - 100) out = out.slice(0, LONG - 100).replace(/\s+\S*$/, "");
  // A code block cut open is closed, or the rest would show as code.
  if ((out.match(/^```/gm)?.length ?? 0) % 2) out += "\n```";
  return { text: `${out}${out.endsWith("```") ? "" : " …"}`, cut: true };
}

/** A post's words: on the board, and in the chat of the member it was given to. */
export function PostText(props: { text: string; swarm?: Swarm }) {
  const whole = signal(false);
  const clip = computed(() => clipPost(props.text));
  // (As one string: the swarm's other news doesn't make its links, or draw it, again.)
  const names = computed(() => props.swarm?.members.map((m) => m.name).join(" ") ?? "");
  const markdown = computed(() => linkMentions(whole() ? props.text : clip().text, names().split(" ")));
  const onLink = (e: { url?: string; href?: string }) => {
    const url = String(e.url ?? e.href ?? "");
    const name = /^swarm:([a-z0-9-]+)$/.exec(url)?.[1];
    if (!name) return /^https?:/.test(url) ? openWebUrl(url) : undefined;
    const a = props.swarm && agentOf(props.swarm, name);
    if (a) select(a.id);
  };
  return (
    <View class="gap-1">
      <TextView markdown={markdown()} selectable links="report" onLinkPress={onLink as any} classes={markdownClasses("text-[13px] leading-[19px]", { compact: true })} />
      <If when={clip().cut}>
        <View class="-ml-1.5 self-start">
          <LinkButton label={whole() ? "Show Less" : "Show More"} onPress={() => whole.set(!whole())} />
        </View>
      </If>
    </View>
  );
}

type BoardRow = { key: string; post: SwarmPost; head: boolean; fresh: boolean };
/** Posts of one member within this long stand under one name. */
const RUN_MS = 3 * 60_000;
export function boardRows(posts: readonly SwarmPost[], only: string | undefined, freshFrom: number | undefined): BoardRow[] {
  const list = only ? posts.filter((p) => p.from === only || p.to.includes(only)) : posts;
  let lined = false;
  return list.map((p, i) => {
    const before = list[i - 1];
    const fresh = !lined && freshFrom !== undefined && p.seq > freshFrom;
    if (fresh) lined = true;
    const head = !before || fresh || before.from !== p.from || p.ms - before.ms > RUN_MS || before.to.join() !== p.to.join() || (before.kind ?? "") !== (p.kind ?? "");
    return { key: String(p.seq), post: p, head, fresh };
  });
}

const toWords = (p: SwarmPost, s: Swarm) => {
  const all = s.members.filter((m) => !m.removed && m.name !== p.from).map((m) => m.name);
  if (all.length > 2 && all.every((n) => p.to.includes(n))) return "everyone";
  return p.to.map((n) => (n === "you" ? "you" : n)).join(", ");
};

function Board(props: { swarm: Swarm }) {
  const s = () => props.swarm;
  const id = untracked(() => props.swarm.id);
  let list: ListRef | undefined;
  /** Where the user had read to when the pane opened; none when all of it was read. */
  const freshFrom = signal<number | undefined>(undefined);
  let opened = false;
  const away = () => swarmAway(s());
  effect(() => {
    // Out of reach: read once it is back.
    if (away()) return;
    // Grown since it was last read (or never read): only the posts after are asked for.
    if (s().seq > (postsOf(id).at(-1)?.seq ?? 0) || !boardOf(id) || boardStale(id)) void loadBoard(id);
  });
  effect(() => {
    const last = boardOf(id)?.at(-1)?.seq;
    if (last === undefined) return;
    // (What came while it was closed is still on its way.)
    if (!opened && last < untracked(() => s().seq)) return;
    if (!opened) {
      opened = true;
      const seen = untracked(() => seenOf(id)) ?? last;
      if (seen < last && seen > 0) freshFrom.set(seen);
    }
    markBoardSeen(id);
  });
  const only = () => boardOnly(id);
  const rows = computed(() => boardRows(postsOf(id), only(), freshFrom()));
  // At its end it stays at its end as posts come; scrolled back, it stays where it is.
  const near = signal(true);
  effect(() => {
    rows().length;
    if (untracked(near)) queueMicrotask(() => list?.scrollToEnd({ animated: false }));
  });
  const filterItems = () => [
    { label: "Everyone", checked: !only(), onSelect: () => setBoardOnly(id, undefined) },
    { type: "separator" as const },
    ...s().members.map((m) => ({ label: m.name, glyph: m.agent ? agentById(m.agent)?.provider : undefined, checked: only() === m.name, onSelect: () => setBoardOnly(id, m.name) })),
  ];
  return (
    <View class="min-h-0 flex-1">
      <View class="h-[30px] flex-row items-center px-3">
        {/* Its words line up with the posts under it. */}
        <View class="-ml-2">
          <PickDown keep on={!!only()} label={only() ? `With ${only()}` : "Everyone"} a11y={`Posts of ${only() ?? "everyone"}. Change`} placement="bottom" items={filterItems} />
        </View>
        <View class="flex-1" />
        <Text class="text-[11px] text-faint" style={{ fontVariant: ["tabular-nums"] }}>{rows().length ? `${rows().length} post${rows().length === 1 ? "" : "s"}` : ""}</Text>
      </View>
      <View class="min-h-0 flex-1">
        <TopFade />
        <List
          ref={(r: ListRef) => (list = r)}
          wheelLineHeight={WHEEL_LINE}
          class="flex-1"
          testID="swarm-board"
          contentClass="pb-3"
          each={rows()}
          keyExtractor={(r) => r.key}
          estimatedItemSize={70}
          initialScrollAtEnd
          onScroll={(e) => {
            const at = e.contentSize.height - (e.offset.y + e.size.height) < 60;
            if (at !== near()) near.set(at);
          }}
          empty={
            <View class="items-center px-6 pt-10">
              <If when={away() && !boardOf(id)}>
                <Text class="text-center text-[12px] leading-[17px] text-faint">{`The board shows once ${machineName(s().machine)} is back.`}</Text>
              </If>
              <If when={boardFailed(id) && !boardOf(id) && !away()}>
                <Text class="text-center text-[12px] leading-[17px] text-faint">Couldn't load the board.</Text>
                <LinkButton label="Try Again" onPress={() => void loadBoard(id)} />
              </If>
              <If when={boardOf(id)} else={<If when={!boardFailed(id) && !away()}><Spinner size={13} /></If>}>
                <Text class="text-center text-[12px] leading-[17px] text-faint">{only() ? `Nothing to or from ${only()} yet.` : "The coordinator is planning. What the members tell each other shows here."}</Text>
              </If>
            </View>
          }
        >
          {(r) => <PostRow row={r()} swarm={s()} />}
        </List>
        <If when={!near() && rows().length > 0}>
          <View class="absolute bottom-2 left-0 right-0 items-center" style={{ pointerEvents: "box-none" }}>
            <Button size="small" icon="arrow-down" label="Latest" class="shadow-md" onPress={() => (near.set(true), list?.scrollToEnd({ animated: !reduced() }))} />
          </View>
        </If>
      </View>
      <If when={boardFailed(id) && !!boardOf(id) && !away()}>
        <View class="flex-row items-center justify-center gap-1 py-1" role="status">
          <Text class="text-[12px] text-faint">Couldn't load new posts.</Text>
          <LinkButton label="Try Again" onPress={() => void loadBoard(id)} />
        </View>
      </If>
      <BoardField swarm={s()} onPosted={() => (near.set(true), setTimeout(() => list?.scrollToEnd({ animated: false }), 0))} />
    </View>
  );
}

function PostRow(props: { row: BoardRow; swarm: Swarm }) {
  const p = () => props.row.post;
  const s = () => props.swarm;
  const asking = () => s().ask?.seq === p().seq && s().status !== "done" && !swarmAway(s());
  /** Of the user's own post: who is at work, and gets it once done. */
  const waits = () =>
    p().from !== "you" || s().status !== "active" || swarmAway(s())
      ? []
      : s().members.filter((m) => !m.removed && m.heard !== undefined && m.heard < p().seq && p().to.includes(m.name) && m.agent && ["working", "blocked", "starting"].includes(agentById(m.agent)?.state ?? "")).map((m) => m.name);
  const menu = (e: any) => {
    const a = agentOf(s(), p().from);
    const items = [
      a ? { label: "Open Chat", symbol: "bubble.left", onSelect: () => select(a.id) } : null,
      p().from !== "monitor" && p().from !== "you" ? { label: `Only ${p().from}'s Posts`, symbol: "line.3.horizontal.decrease", onSelect: () => setBoardOnly(s().id, p().from) } : null,
    ].filter(Boolean) as any[];
    if (items.length) Menu.popup(items, e.pagePosition);
  };
  return (
    <View>
      <If when={props.row.fresh}>
        <View class="flex-row items-center gap-2 px-3 pt-3" accessible accessibilityLabel="New posts">
          <View class="h-[1px] flex-1 bg-primary/40" />
          <Text class="text-[11px] font-medium text-primary">New</Text>
          <View class="h-[1px] flex-1 bg-primary/40" />
        </View>
      </If>
      <If
        when={p().from !== "monitor"}
        else={
          // What the core says itself: a quiet line, not a member's post.
          <Text class="px-6 pt-3 text-center text-[11px] leading-[16px] text-faint" tooltip={tip(fullTime(p().ms))}>
            {p().text.replace(/^(?:@[a-z0-9-]+\s+)+/, "")}
          </Text>
        }
      >
        <View class={`px-3 ${props.row.head ? "pt-3" : "pt-1.5"}`} onContextMenu={menu}>
          <If when={props.row.head}>
            <View class="flex-row items-center gap-1.5 pb-0.5">
              <Text class="shrink-0 text-[12px] font-semibold text-foreground">{nameOf(p().from)}</Text>
              <If when={toWords(p(), s())}>
                <Icon name="chevron-right" size={8} tint={tint("faint")} />
                <Text class={`min-w-0 shrink text-[12px] ${asking() ? "font-medium text-warning-text" : "text-muted-foreground"}`} style={{ numberOfLines: 1 }}>
                  {toWords(p(), s())}
                </Text>
              </If>
              <View class="flex-1" />
              <If when={p().kind === "done"}>
                <Icon name="check" size={11} tint={tint("success")} weight={2} />
              </If>
              <Text class="shrink-0 text-[11px] text-faint" style={{ fontVariant: ["tabular-nums"] }} tooltip={tip(fullTime(p().ms))}>
                {clockTime(p().ms) ?? ""}
              </Text>
            </View>
          </If>
          <PostText text={p().text} swarm={s()} />
          <If when={waits().length}>
            <Text class="pt-0.5 text-[11px] text-faint">{`${waits().join(", ")} get${waits().length === 1 ? "s" : ""} it when ${waits().length === 1 ? "its turn ends" : "their turns end"}`}</Text>
          </If>
        </View>
      </If>
    </View>
  );
}

/** Drafts for each board, kept while the app runs. */
let focused = 0;
/** What was asked when each draft was begun: it answers that (0: nothing was), whatever is asked by the
 * time it is posted. */
const draftAsk: Record<string, number> = {};
/** Drafts that came back: Return alone sends the same again; once edited, one answers what shows now. */
const cameBack = new Set<string>();
/** The post each board's returned draft was: sent again as it is, it is that one, should the core have
 * had it all along (a machine's answer can be lost on the way). */
const lostPosts: Record<string, { mid: string; text: string }> = {};
/** Each board's post still on its way (its words once it takes long), whatever tab shows. */
const posting = signal<Record<string, { shown: string }>>({});
const boardDrafts = signal<Record<string, string>>({});
function BoardField(props: { swarm: Swarm; onPosted: () => void }) {
  const s = () => props.swarm;
  const text = () => boardDrafts()[s().id] ?? "";
  const set = (id: string, v: string) => {
    if (v.trim() && (cameBack.delete(id) || !(untracked(boardDrafts)[id] ?? "").trim())) draftAsk[id] = untracked(() => swarmById(id))?.ask?.seq ?? 0;
    boardDrafts.update((m) => ({ ...m, [id]: v }));
  };
  /** On its way for longer than a blink: shown, so it isn't taken for lost. */
  const going = () => posting()[s().id]?.shown ?? "";
  const busy = () => !!posting()[s().id];
  const away = () => swarmAway(s());
  let field: { focus(): void } | undefined;
  effect(() => {
    if (boardFocus() === focused) return;
    focused = boardFocus();
    // (Reply: what is typed there answers the question shown now, a draft begun before too.)
    untracked(() => (cameBack.delete(s().id), (draftAsk[s().id] = s().ask?.seq ?? 0)));
    setTimeout(() => field?.focus(), 0);
  });
  const send = async () => {
    const said = text().trim();
    const id = s().id;
    if (!said || busy() || away()) return;
    const mid = lostPosts[id]?.text === said ? lostPosts[id]!.mid : hex16();
    delete lostPosts[id];
    const mark = (v: { shown: string } | undefined) => posting.update(({ [id]: _, ...rest }) => (v ? { ...rest, [id]: v } : rest));
    mark({ shown: "" });
    const answers = draftAsk[id] ?? 0;
    set(id, "");
    props.onPosted();
    const slow = setTimeout(() => (mark({ shown: said }), props.onPosted()), 250);
    const ok = await postToSwarm(id, said, answers, mid);
    clearTimeout(slow);
    mark(undefined);
    // Not posted: what was typed comes back, before anything typed since.
    if (!ok) {
      set(id, [said, untracked(boardDrafts)[id] ?? ""].filter(Boolean).join("\n"));
      draftAsk[id] = answers;
      cameBack.add(id);
      lostPosts[id] = { mid, text: said };
    }
  };
  return (
    <View class="gap-1.5 px-3 py-2.5">
      <If when={going()}>
        <View class="flex-row items-center gap-1.5 px-1" role="status">
          <Spinner size={10} role="faint" />
          <Text class="min-w-0 flex-1 text-[12px] text-faint" style={{ numberOfLines: 1 }}>{`Posting “${going()}”`}</Text>
        </View>
      </If>
      <View class="flex-row items-end gap-1.5 rounded-[9px] border border-input bg-field pr-1">
        <Input
          ref={(r: any) => (field = r)}
          value={text()}
          onChange={({ value }) => set(s().id, value)}
          onSubmit={() => void send()}
          multiline
          submitBehavior="submit"
          placeholder={away() ? `${machineName(s().machine)} is offline` : s().status === "done" ? "Write to go on with it" : s().status === "paused" ? "Write to continue the swarm" : s().ask ? `Answer ${s().ask!.from}, or @name` : "Message the coordinator, or @name"}
          accessibilityLabel="Message the swarm"
          class="max-h-[120px] min-h-[30px] min-w-0 flex-1 px-2.5 py-1.5 text-[13px] leading-[18px] text-foreground"
        />
        <View class="h-[30px] justify-center">
          <IconButton icon="send" label="Post" size="small" tone={text().trim() ? "accent" : "muted"} disabled={!text().trim() || busy() || away()} onPress={() => void send()} />
        </View>
      </View>
    </View>
  );
}

/** In a member's chat: the posts it was given, or its brief. Not the user's bubble. */
export function BoardNote(props: { agent?: string; item: () => Extract<ChatItem, { kind: "user" }> }) {
  const note = () => props.item().swarm!;
  const s = () => swarmOf(props.agent ? agentById(props.agent) : undefined);
  const posts = () => note().posts ?? [];
  const title = () => (note().kind === "brief" ? "Brief from the coordinator" : "From the board");
  return (
    <View class="gap-2 rounded-[12px] border border-line bg-card px-4 py-3" accessibilityLabel={title()}>
      <View class="flex-row items-center gap-1.5">
        <Icon name="swarm" size={12} tint={tint("faint")} />
        <Text class="flex-1 text-[11px] font-medium text-muted-foreground">{title()}</Text>
        <Text class="text-[11px] text-faint" tooltip={tip(fullTime(props.item().ts))}>{clockTime(props.item().ts) ?? ""}</Text>
      </View>
      <If when={note().kind === "posts"} else={<PostText text={props.item().text} swarm={s()} />}>
        <Each of={posts()} key={(p) => p.seq}>
          {(p) => (
            <View class="gap-0.5">
              <Text class="text-[12px] font-semibold text-foreground">{nameOf(p().from)}</Text>
              <PostText text={p().text} swarm={s()} />
            </View>
          )}
        </Each>
      </If>
    </View>
  );
}

// ---- the members ----------------------------------------------------------------------------------

const stateWords = (a: Agent | undefined, m: Swarm["members"][number]) => {
  if (!m.agent) return "Starts when needed";
  if (!a) return "Archived";
  if (agentOffline(a)) return "Offline";
  const s = statusOf(a);
  // (Its turns are the board's: a reply of its is no news of its own.)
  if (s.standing === "new") return "Idle";
  if (s.standing === "working" && a.workingSinceMs) return `Working ${elapsed(clock() - a.workingSinceMs)}`;
  return `${fill(s.words, s.vars)}${s.standing === "waiting" && a.waitsFor?.n === 1 ? `: ${a.waitsFor.title}` : ""}`;
};

function Members(props: { swarm: Swarm }) {
  const now = () => props.swarm.members.filter((m) => !m.removed);
  const gone = () => props.swarm.members.filter((m) => m.removed);
  return (
    <View class="min-h-0 flex-1">
    <TopFade low />
    <Scroll wheelLineHeight={WHEEL_LINE} class="min-h-0 flex-1" contentClass="gap-[1px] px-1.5 pb-3 pt-2">
      <Each of={now()} key={(m) => m.name}>
        {(m) => <MemberRow member={m()} swarm={props.swarm} />}
      </Each>
      <If when={gone().length}>
        <Text class="px-2 pb-1 pt-3 text-[11px] font-medium text-faint">Removed</Text>
        <Each of={gone()} key={(m, i) => `${m.name}:${i}`}>
          {(m) => <MemberRow member={m()} swarm={props.swarm} />}
        </Each>
      </If>
    </Scroll>
    </View>
  );
}

function MemberRow(props: { member: Swarm["members"][number]; swarm: Swarm }) {
  const m = () => props.member;
  const a = () => (m().agent ? agentById(m().agent!) : undefined);
  const tasks = () => props.swarm.tasks.filter((t) => t.owner === m().name && (!t.dropped || m().removed));
  const lead = () => m().name === COORDINATOR;
  const here = () => !!a() && selectedAgentId() === a()!.id;
  const menu = (e: any) =>
    Menu.popup(
      [
        a() ? { label: "Open Chat", symbol: "bubble.left", onSelect: () => select(a()!.id) } : null,
        { label: "Show Its Posts", symbol: "text.bubble", onSelect: () => (setBoardOnly(props.swarm.id, m().name), setSwarmTab("board")) },
        !lead() && !m().removed && props.swarm.status !== "done" ? { type: "separator" } : null,
        !lead() && !m().removed && props.swarm.status !== "done" ? { label: "Remove from Swarm…", symbol: "person.badge.minus", destructive: true, disabled: swarmAway(props.swarm), onSelect: () => void confirmRemove(props.swarm, m().name) } : null,
      ].filter(Boolean) as any[],
      e?.pagePosition,
    );
  return (
    <View
      role="button"
      focusable
      accessibilityLabel={`${m().name}, ${m().removed ? "removed" : stateWords(a(), m())}${tasks().length ? `, ${tasks().filter((t) => t.doneMs).length} of ${tasks().length} tasks done` : ""}. ${a() ? "Open its chat" : "Actions"}`}
      onPress={(e) => (a() ? select(a()!.id) : menu(e))}
      onContextMenu={menu}
      class={`flex-row items-start gap-2.5 rounded-[8px] px-2 py-2 ${here() ? "bg-selection" : "hover:bg-hover"} active:bg-pressed focus-visible:outline-2 focus-visible:outline-ring ${m().removed ? "opacity-60" : ""}`}
    >
      <View class="h-[18px] w-[14px] items-center justify-center">
        <If when={a()} else={<Icon name="circle" size={12} tint={tint("faint")} />}>
          <ProviderGlyph provider={a()!.provider} size={14} active={working(a()) || a()!.state === "blocked"} />
        </If>
      </View>
      <View class="min-w-0 flex-1 gap-1">
        <View class="h-[18px] flex-row items-center gap-1.5">
          <Text class="min-w-0 shrink text-[13px] font-medium text-foreground" style={{ numberOfLines: 1 }}>
            {m().name}
          </Text>
          <If when={a()?.worktree}>
            <Icon name="branch" size={11} tint={tint("faint")} />
          </If>
          <Text class="min-w-0 flex-1 text-[11px] text-faint" style={{ numberOfLines: 1 }}>
            {modelLabel(a()?.model)}
          </Text>
          <Text class={`shrink-0 text-[11px] ${agentOffline(a()) ? "text-faint" : a() && standingOf(a()!) === "needs" ? "text-warning-text" : a() && standingOf(a()!) === "error" ? "text-destructive" : "text-muted-foreground"}`} style={{ fontVariant: ["tabular-nums"] }}>
            {m().removed ? "" : stateWords(a(), m())}
          </Text>
          <If when={a() && !m().removed && !agentOffline(a())}>
            <StatusDot status={statusOf({ ...a()!, unread: false })} size={7} />
          </If>
        </View>
        <Each of={tasks()} key={(t) => t.id}>
          {(t) => (
            <View class="flex-row items-start gap-1.5" accessible accessibilityLabel={`${t().title}, ${t().doneMs ? "done" : "not done"}`}>
              <View class="h-[17px] justify-center">
                <Icon name={t().doneMs ? "check" : "circle"} size={11} tint={tint(t().doneMs ? "success" : "faint")} />
              </View>
              <Text class={`min-w-0 flex-1 text-[12px] leading-[17px] ${t().doneMs ? "text-muted-foreground" : "text-foreground"}`} style={{ numberOfLines: 2 }}>
                {t().title}
              </Text>
            </View>
          )}
        </Each>
        <If when={m().last}>
          <Text class="text-[12px] leading-[17px] text-muted-foreground" style={{ numberOfLines: 2 }}>
            {`“${m().last?.text}”`}
          </Text>
        </If>
      </View>
    </View>
  );
}

// ---- the map --------------------------------------------------------------------------------------

export interface MapNode { name: string; x: number; y: number; w: number }
export const NODE_H = 28;
const ROW_MIN = NODE_H + 8;
/** In a team over this, the coordinator's own arrows (one or two for everybody) would be a grey block:
 * they show for the member pointed at. */
const CROWD = 14;
/** A node's width: its name's (12 pt, about 6.8 pt a letter), its dot and its padding. */
const nodeWidth = (name: string, most: number) => Math.round(Math.min(most, Math.max(56, name.length * 6.8 + 40)));
/** As a team's chart: the user on top once they are in it, the coordinator under them, then the
 * workers in two columns, with the room between them left for the arrows. */
export function mapNodes(s: Pick<Swarm, "members" | "links">, w: number, h: number): MapNode[] {
  const others = s.members.filter((m) => !m.removed && m.name !== COORDINATOR).map((m) => m.name);
  const you = s.links.some((l) => l.from === "you" || l.to === "you");
  const rows = (you ? 2 : 1) + (others.length > 1 ? Math.ceil(others.length / 2) : others.length);
  // Never closer than their names can be read: a big team's map is taller than its pane, and scrolls.
  const gap = rows > 1 ? Math.min(92, Math.max(ROW_MIN, (h - 2 * NODE_H) / (rows - 1))) : 0;
  const top = Math.max(NODE_H, Math.min(56, (h - gap * (rows - 1)) / 2));
  const most = w < 360 ? 92 : Math.min(150, w / 2 - 44);
  const at = (row: number) => top + row * gap;
  const lead = you ? 1 : 0;
  return [
    { name: COORDINATOR, x: w / 2, y: at(lead), w: nodeWidth(COORDINATOR, 150) },
    ...(you ? [{ name: "you", x: w / 2, y: at(0), w: 56 }] : []),
    ...others.map((name, i) => {
      const width = nodeWidth(name, most);
      const x = others.length === 1 ? w / 2 : i % 2 ? w - 14 - width / 2 : 14 + width / 2;
      return { name, x, y: at(lead + 1 + Math.floor(i / 2)), w: width };
    }),
  ];
}
/** Where a line from `a` towards the point `b` leaves `a`'s box. */
export function leave(a: MapNode, b: { x: number; y: number }): [number, number] {
  const dx = b.x - a.x, dy = b.y - a.y;
  if (!dx && !dy) return [a.x, a.y];
  const k = Math.min(dx ? (a.w / 2 + 3) / Math.abs(dx) : Infinity, dy ? (NODE_H / 2 + 3) / Math.abs(dy) : Infinity, 1);
  return [a.x + dx * k, a.y + dy * k];
}
/** The two ends of an arrow and the point it bends towards. A coordinator's arrows leave along its
 * lower edge, the nearest rows outermost, so each has a place of its own and none crosses another;
 * two of one column are joined through the middle; one to the user goes round the coordinator. */
export function arrow(a: MapNode, b: MapNode, nodes: readonly MapNode[], w: number): { from: [number, number]; bend: { x: number; y: number }; to: [number, number] } {
  const side = (n: MapNode) => (Math.abs(n.x - w / 2) < 1 ? 0 : n.x < w / 2 ? -1 : 1);
  const straight = (k: { x: number; y: number }) => ({ from: leave(a, k), bend: k, to: leave(b, k) });
  const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  const lead = nodes.find((n) => n.name === COORDINATOR);
  if (lead && (a === lead || b === lead)) {
    const other = a === lead ? b : a;
    const s = side(other);
    if (!s) return straight(mid);
    const column = nodes.filter((n) => side(n) === s);
    const x = lead.x + (s * (column.length - column.indexOf(other)) * (lead.w / 2 - 16)) / column.length;
    const at: [number, number] = [x, lead.y + NODE_H / 2 + 3];
    const k = { x, y: at[1] + (other.y - at[1]) * 0.7 };
    const end = leave(other, k);
    return a === lead ? { from: at, bend: k, to: end } : { from: end, bend: k, to: at };
  }
  if (lead && (a.name === "you" || b.name === "you")) {
    const s = side(a.name === "you" ? b : a);
    return straight(s ? { x: lead.x + s * (lead.w / 2 + 30), y: lead.y } : { x: lead.x + lead.w / 2 + 60, y: lead.y });
  }
  return straight(side(a) && side(a) === side(b) ? { x: w / 2 + side(a) * 6, y: mid.y } : mid);
}

function SwarmMap(props: { swarm: Swarm }) {
  const s = () => props.swarm;
  const size = signal({ w: 0, h: 0 });
  const over = signal<string | null>(null);
  const nodes = computed(() => mapNodes(s(), size().w, size().h));
  const tall = () => Math.max(size().h, ...nodes().map((n) => n.y + NODE_H));
  const at = computed(() => new Map(nodes().map((n) => [n.name, n])));
  const links = computed(() => s().links.filter((l) => at().has(l.from) && at().has(l.to)));
  const crowd = () => nodes().length > CROWD;
  const drawn = () => (crowd() ? links().filter((l) => (l.from !== COORDINATOR && l.to !== COORDINATOR) || (over() && over() !== COORDINATOR && (l.from === over() || l.to === over()))) : links());
  const wrote = (name: string) => links().filter((l) => l.from === name).reduce((n, l) => n + l.n, 0);
  const got = (name: string) => links().filter((l) => l.to === name).reduce((n, l) => n + l.n, 0);
  return (
    <View class="min-h-0 flex-1">
      <View class="min-h-0 flex-1" onLayout={(e) => size.set({ w: Math.round(e.bounds.size.width), h: Math.round(e.bounds.size.height) })}>
        <If when={size().w > 0}>
          <Scroll wheelLineHeight={WHEEL_LINE} class="flex-1">
          <View style={{ height: tall() }}>
          <Canvas
            style={{ position: "absolute", left: 0, top: 0, width: size().w, height: tall(), pointerEvents: "none" }}
            draw={(c) => {
              // (In a big team the coordinator's arrows aren't drawn: pointed at, it dims no others.)
              const hot = crowd() && over() === COORDINATOR ? null : over();
              for (const l of drawn()) {
                const a = at().get(l.from)!, b = at().get(l.to)!;
                const both = links().some((x) => x.from === l.to && x.to === l.from);
                const { from: [x1, y1], bend: k, to: [x2, y2] } = arrow(a, b, nodes(), size().w);
                // Two ways between the same two: side by side.
                const all = Math.hypot(x2 - x1, y2 - y1) || 1;
                const off = both ? 3.5 : 0;
                const ox = (-(y2 - y1) / all) * off, oy = ((x2 - x1) / all) * off;
                const len = Math.hypot(x2 - k.x, y2 - k.y) || 1;
                const ux = (x2 - k.x) / len, uy = (y2 - k.y) / len;
                const lit = hot === l.from || hot === l.to;
                c.strokeStyle = c.fillStyle = tint(lit ? "primary" : hot ? "border" : "faint");
                c.lineWidth = Math.min(3.5, 1 + Math.log2(l.n) * 0.6);
                const tip = 5 + c.lineWidth;
                c.beginPath();
                c.moveTo(x1 + ox, y1 + oy);
                c.quadraticCurveTo(k.x + ox, k.y + oy, x2 + ox - ux * tip, y2 + oy - uy * tip);
                c.stroke();
                c.beginPath();
                c.moveTo(x2 + ox, y2 + oy);
                c.lineTo(x2 + ox - ux * tip - uy * tip * 0.55, y2 + oy - uy * tip + ux * tip * 0.55);
                c.lineTo(x2 + ox - ux * tip + uy * tip * 0.55, y2 + oy - uy * tip - ux * tip * 0.55);
                c.closePath();
                c.fill();
              }
            }}
          />
          <Each of={nodes()} key={(n) => n.name}>
            {(n) => {
              const a = () => agentOf(s(), n().name);
              const words = () => `${nameOf(n().name)}: wrote ${wrote(n().name)}, was written to ${got(n().name)}`;
              return (
                <View
                  role="button"
                  focusable
                  accessibilityLabel={`${words()}${a() ? ". Open its chat" : ""}`}
                  tooltip={tip(words())}
                  onMouseEnter={() => over.set(n().name)}
                  onMouseLeave={() => over() === n().name && over.set(null)}
                  onPress={() => a() && select(a()!.id)}
                  class={`absolute flex-row items-center justify-center gap-1.5 rounded-full border bg-card px-2.5 ${a() && selectedAgentId() === a()!.id ? "border-primary" : a() || n().name === "you" ? "border-border" : "border-dashed border-border opacity-70"} hover:border-primary focus-visible:outline-2 focus-visible:outline-ring`}
                  style={{ left: n().x - n().w / 2, top: n().y - NODE_H / 2, width: n().w, height: NODE_H }}
                >
                  <If when={a() && !agentOffline(a())}>
                    <StatusDot status={statusOf({ ...a()!, unread: false })} size={6} />
                  </If>
                  <If when={(!a() || agentOffline(a())) && n().name !== "you"}>
                    <View class="h-[6px] w-[6px] rounded-full border border-faint" />
                  </If>
                  <Text class={`min-w-0 shrink text-[12px] ${n().name === COORDINATOR ? "font-semibold" : ""} text-foreground`} style={{ numberOfLines: 1 }}>
                    {nameOf(n().name)}
                  </Text>
                </View>
              );
            }}
          </Each>
          </View>
          </Scroll>
        </If>
      </View>
      <Text class="px-4 pb-3 text-center text-[11px] text-faint">{links().length ? (crowd() ? "Thicker arrows mean more posts. Point at a member for its posts with the coordinator." : "Thicker arrows mean more posts.") : "Arrows show here as members write to each other."}</Text>
    </View>
  );
}
