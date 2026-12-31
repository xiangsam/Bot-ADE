// The rows the lists are made of, the Mac sidebar's at a finger's size: a glyph, a title and a quiet
// line under it, one cue at the right. No boxes and no lines: the ground under the open one is enough.
// The same row stands for an agent, a worker and a thread.
import { signal, Text, untracked, View } from "nsh";
import { AlertDialog, ContextMenu, type MenuButtonItem } from "nsh/base";
import type { JSX } from "nsh";
import { elapsed, firstLine, listTime } from "../lib/format";
import { says, stands } from "../lib/stands";
import { statusOf, type Status } from "../lib/status";
import { projectName } from "../lib/crew";
import { macOf } from "../lib/ids";
import type { Agent } from "../lib/types";
import { agentOff, askingMember, crewOf, flock, handOver, hasUnread, isGeneral, isManaged, machineName, macs, manyMachines, markRead, markUnread, pinAgent, renameAgent, resumeAgent, shepherdOf, stopAgent, takeBack, type Mac, type ThreadRow } from "../store";
import { Icon, ProviderGlyph, ShepherdAvatar } from "./Icon";
import { StatusMark } from "./Status";
import { tint } from "./theme";
import { type } from "./type";

/** What a thread's row begins with: the collie for Shepherd's main chat, "#" for a project, a bubble for a topic. */
export function ThreadMark(props: { of: ThreadRow }) {
  return (
    <If when={props.of.kind === "general"} else={<Icon name={props.of.kind === "project" ? "hash" : "chat"} size={22} tint={tint(props.of.unread || props.of.stands.mark !== "none" ? "foreground" : "faint")} />}>
      <ShepherdAvatar size={22} />
    </If>
  );
}

const now = signal(Date.now());
setInterval(() => untracked(flock).working && now.set(Date.now()), 1000);

/** Macs that have been out of reach for more than a moment, by key. Most reconnects are over before anyone
 * needs to hear of them: until then the page stays as it is. (Counted in ticks: the time the app was
 * suspended isn't time without the Mac.) */
const gone = signal("");
const BRIEF = 3;
const missed = new Map<string, number>();
setInterval(
  () =>
    untracked(() => {
      for (const m of macs()) m.status().state === "online" ? missed.delete(m.key) : missed.set(m.key, (missed.get(m.key) ?? 0) + 1);
      gone.set(macs().filter((m) => (missed.get(m.key) ?? 0) > BRIEF).map((m) => m.key).join(" "));
    }),
  500,
);
export const macAway = (m: Mac) => {
  const s = m.status().state;
  return s === "connecting" || s === "offline" ? gone().split(" ").includes(m.key) : s !== "online";
};
/** Every Mac is away: what shows is old, and nobody can be answered. */
export const allAway = () => macs().length > 0 && macs().every(macAway);
/** What an id's Mac last said of it is old. */
export const away = (id: string) => macs().some((m) => m.key === macOf(id) && macAway(m));

/** One cue at the right, as the Mac's rows have: how it stands (and for how long it has worked), else when it
 * last moved. */
export function Cue(props: { of: Status; activityMs: number; since?: number; off?: boolean }) {
  // (Out of reach: whether it still works isn't known.)
  const shows = () => props.of.mark !== "none" && !(props.off && props.of.busy);
  return (
    <View class={`min-w-[20px] flex-row items-center justify-end gap-2 ${props.off ? "opacity-60" : ""}`}>
      <If when={shows()} else={<Text class={`${type.note} text-faint`} style={{ fontVariant: ["tabular-nums"] }}>{listTime(props.activityMs)}</Text>}>
        <If when={props.of.standing === "working" && props.since}>
          <Text class={`${type.note} text-faint`} style={{ fontVariant: ["tabular-nums"] }}>{elapsed(now() - props.since!)}</Text>
        </If>
        <StatusMark of={props.of} />
      </If>
    </View>
  );
}

/** From a thread's glyph down to a worker's row, as the Mac draws a swarm's: a rounded elbow on the
 * last one, a line that goes on past the others. */
function Elbow(props: { last: boolean }) {
  return (
    <View class="absolute bottom-0 left-[23px] top-0 w-[18px]" style={{ pointerEvents: "none" }} accessibilityElementsHidden>
      <View class={`absolute left-0 right-0 top-[-8px] bottom-1/2 border-b border-l border-border ${props.last ? "rounded-bl-[10px]" : ""}`} />
      <If when={!props.last}>
        <View class="absolute bottom-0 left-0 top-1/2 border-l border-border" />
      </If>
    </View>
  );
}

/** Stops an agent, once the user says so: from a list or a menu it is easily the wrong one. */
export async function askStop(a: Agent) {
  const r = await AlertDialog.show({ title: `Stop ${a.title}?`, description: "Its conversation stays, and you can resume it.", actions: [{ id: "cancel", label: "Cancel", role: "cancel" }, { id: "stop", label: "Stop", role: "destructive" }] });
  if (r.action === "stop") void stopAgent(a.id);
}

/** What can be done to an agent or a thread: in its chat's menu, and in its row's. */
export const actionsFor = (a: Agent): MenuButtonItem[] => [
  // (The main chat is one row and one name, whatever its Shepherds are called.)
  ...(isGeneral(a.id) ? [] : [{ id: "rename", label: "Rename…", icon: "pencil" }, { id: "pin", label: a.pinned ? "Unpin" : "Pin", icon: a.pinned ? "pin.slash" : "pin" }]),
  hasUnread(a.id) ? { id: "read", label: "Mark as Read", icon: "checkmark.circle" } : { id: "unread", label: "Mark as Unread", icon: "circlebadge" },
  ...(!a.role ? [isManaged(a.id) ? { id: "takeBack", label: `Take Over from ${shepherdOf(a.id)}`, icon: "hand.raised" } : { id: "handOver", label: `Hand Over to ${shepherdOf(a.id)}`, icon: "dog" }] : []),
  { id: "end", label: "", inline: true, items: [a.state === "ended" ? { id: "resume", label: "Resume", icon: "play" } : { id: "stop", label: "Stop Agent…", icon: "stop.circle", destructive: true }] },
];
export async function act(a: Agent, action: string) {
  switch (action) {
    case "rename": {
      const n = await AlertDialog.show({ title: "Rename", input: { defaultValue: a.title, placeholder: "Name" }, actions: [{ id: "cancel", label: "Cancel", role: "cancel" }, { id: "ok", label: "Rename" }] });
      if (n.action === "ok" && typeof n.value === "string") await renameAgent(a.id, n.value);
      return;
    }
    case "pin":
      return void pinAgent(a.id, !a.pinned);
    case "read":
      return markRead(a.id);
    case "unread":
      return void markUnread(a.id);
    case "handOver":
      return void handOver(a);
    case "takeBack":
      return takeBack(a.id);
    case "stop":
      return void askStop(a);
    case "resume":
      return void resumeAgent(a.id);
  }
}

/** The same, on a held (or right-clicked) row. */
export function RowMenu(props: { a: () => Agent | undefined; children: JSX.Element }) {
  const a = () => props.a();
  return <ContextMenu disabled={!a() || agentOff(a()!) || away(a()!.id)} items={a() ? actionsFor(a()!) : []} onSelect={(e) => a() && void act(untracked(a)!, e.id)} trigger={props.children} />;
}

export function Row(props: { label: string; title: string; strong?: boolean; dim?: boolean; marked?: boolean; lead: JSX.Element; mark?: JSX.Element; under?: JSX.Element; cue?: JSX.Element; /** Hangs from the row above. */ nested?: "last" | "more"; onPress: () => void }) {
  return (
    <View role="button" accessibilityLabel={props.label} accessibilityState={{ selected: !!props.marked }} onPress={() => props.onPress()} class={`mx-2 min-h-[56px] flex-row items-center gap-3 rounded-[10px] py-2 pr-3 active:bg-pressed ${props.nested ? "pl-[48px]" : "pl-3"} ${props.marked ? "bg-selection" : "hover:bg-hover"}`}>
      <If when={props.nested}>
        <Elbow last={props.nested === "last"} />
      </If>
      <View class={`${props.nested ? "" : "w-[24px]"} items-center ${props.dim ? "opacity-60" : ""}`}>{props.lead}</View>
      <View class="min-w-0 flex-1">
        <View class="flex-row items-center gap-2">
          <Text class={`min-w-0 shrink ${type.body} ${props.strong ? "font-semibold" : ""} ${props.dim ? "text-muted-foreground" : "text-foreground"}`} style={{ numberOfLines: 1 }}>
            {props.title}
          </Text>
          {props.mark}
        </View>
        {props.under}
      </View>
      {props.cue}
    </View>
  );
}

const asked = (a: Agent) => a.swarm?.ask ?? (a.prompt?.question ? firstLine(a.prompt.question, 90) : a.statusMsg ? firstLine(a.statusMsg, 90) : "");
const words = (a: Agent) => {
  const s = stands(a);
  if (s.standing === "needs") return asked(a) || "Waiting for your answer";
  if (s.standing === "waiting") return `${says(s)}${a.waitsFor?.title ? `: ${firstLine(a.waitsFor.title, 60)}` : ""}`;
  if (s.standing === "paused") return `${says(s)} · continues at ${listTime(a.resumeAtMs!)}`;
  if (a.state === "error") return firstLine(a.exitReason ?? "", 90) || "Stopped with an error";
  if (a.state === "working" || a.state === "starting") return a.step || a.activity || firstLine(a.lastText ?? "", 90);
  return firstLine((a.lastText ?? "").replace(/[*_`#>]+/g, ""), 90);
};

/** An agent: what it asks, does or last said, and where. `place`: what to call where, instead of its
 * project (a worker says its thread). `on`: the machine, for its label, when that needs saying. */
export function AgentRow(props: { a: () => Agent; onOpen: (id: string) => void; marked?: boolean; on?: string; place?: string; worker?: boolean; nested?: "last" | "more" }) {
  const a = () => props.a();
  const off = () => agentOff(a()) || away(a().id);
  // A swarm is one row, its coordinator's: a member that asks speaks through it.
  const member = () => (stands(a()).standing === "needs" ? undefined : askingMember(a()));
  const said = () => (member() ? `${member()!.swarm?.name ?? member()!.title}: ${words(member()!)}` : words(a()));
  const team = () => crewOf(a().id).length;
  const where = () => [props.place ?? projectName(a()), team() ? `swarm of ${team() + 1}` : "", manyMachines() || props.worker ? (props.on ?? (a().id.includes(":") ? machineName(a().machine) : "")) : ""].filter(Boolean).join(" · ");
  // (A worker's news is its thread's to tell: its own row isn't unread.)
  const unread = () => a().unread && !props.worker;
  const s = () => (member() ? statusOf({ state: "blocked" }) : stands(unread() === a().unread ? a() : { ...a(), unread: false }));
  return (
    <RowMenu a={a}>
    <Row
      label={`${a().title}${props.on ? ` on ${props.on}` : ""}, ${says(s())}`}
      title={a().title}
      strong={unread()}
      dim={off()}
      marked={props.marked}
      nested={props.nested}
      onPress={() => props.onOpen(a().id)}
      lead={<ProviderGlyph provider={a().provider} size={props.nested ? 16 : 22} active={!off() && (unread() || !!props.marked || s().mark !== "none")} />}
      under={
        // (One line of text: where there isn't room for both, the place is what gives way.)
        <Text class={`${type.note} ${off() ? "opacity-60" : ""} ${s().standing === "needs" ? "text-warning-text" : "text-muted-foreground"}`} style={{ numberOfLines: 1 }}>
          {said() || where()}
          <If when={said() && where()}>
            <Text class="text-faint">{` · ${where()}`}</Text>
          </If>
        </Text>
      }
      cue={<Cue of={s()} activityMs={a().activityMs} since={a().workingSinceMs} off={off()} />}
    />
    </RowMenu>
  );
}

/** A quiet heading over rows; with `onToggle` a press folds them, and it says how many are away. */
export function Heading(props: { title: string; count?: number; folded?: boolean; onToggle?: () => void }) {
  return (
    <View
      role={props.onToggle ? "button" : "header"}
      accessibilityLabel={props.onToggle ? `${props.title}, ${props.folded ? "folded" : "open"}` : props.title}
      accessibilityState={props.onToggle ? { expanded: !props.folded } : undefined}
      onPress={props.onToggle ? () => props.onToggle?.() : undefined}
      class={`flex-row items-center gap-2 px-5 ${props.onToggle ? "min-h-[44px] pt-2 active:opacity-60" : "pb-1 pt-4"}`}
    >
      <Text class={`${type.note} font-semibold text-muted-foreground`}>{props.title}</Text>
      <If when={props.onToggle}>
        <Icon name={props.folded ? "chevron-right" : "chevron-down"} size={12} tint={tint("faint")} />
      </If>
      <View class="flex-1" />
      <If when={props.count !== undefined}>
        <Text class={`${type.note} text-faint`} style={{ fontVariant: ["tabular-nums"] }}>{String(props.count)}</Text>
      </If>
    </View>
  );
}

/** The last row of a list that shows only its first few. */
export const MoreRow = (props: { count: number; onPress: () => void }) => (
  <View role="button" accessibilityLabel={`${props.count} More`} onPress={() => props.onPress()} class="mx-2 min-h-[44px] flex-row items-center rounded-[10px] pl-[48px] pr-3 hover:bg-hover active:bg-pressed">
    <Text class={`${type.second} text-primary-text`}>{`${props.count} more`}</Text>
  </View>
);
