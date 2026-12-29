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
import type { Agent } from "../lib/types";
import { agentOff, askingMember, crewOf, flock, machineName, manyMachines, markUnread, pinAgent, stopAgent } from "../store";
import { Icon, ProviderGlyph } from "./Icon";
import { StatusMark } from "./Status";
import { tint } from "./theme";

const now = signal(Date.now());
setInterval(() => untracked(flock).working && now.set(Date.now()), 1000);

/** One cue at the right, as the Mac's rows have: how it stands (and for how long it has worked), else when it
 * last moved. */
export function Cue(props: { of: Status; activityMs: number; since?: number; off?: boolean }) {
  // (Out of reach: whether it still works isn't known.)
  const shows = () => props.of.mark !== "none" && !(props.off && props.of.busy);
  return (
    <View class={`min-w-[20px] flex-row items-center justify-end gap-1.5 ${props.off ? "opacity-60" : ""}`}>
      <If when={shows()} else={<Text class="text-[13px] leading-[18px] text-faint" style={{ fontVariant: ["tabular-nums"] }}>{listTime(props.activityMs)}</Text>}>
        <If when={props.of.standing === "working" && props.since}>
          <Text class="text-[13px] leading-[18px] text-faint" style={{ fontVariant: ["tabular-nums"] }}>{elapsed(now() - props.since!)}</Text>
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
      <View class={`absolute left-0 right-0 top-[-8px] h-[34px] border-b border-l border-border ${props.last ? "rounded-bl-[8px]" : ""}`} />
      <If when={!props.last}>
        <View class="absolute bottom-0 left-0 top-[26px] border-l border-border" />
      </If>
    </View>
  );
}

/** What a held (or right-clicked) row offers: the few things done to an agent from outside its chat. */
function RowMenu(props: { a: () => Agent; children: JSX.Element }) {
  const a = () => props.a();
  const live = () => a().state !== "ended";
  const items = (): MenuButtonItem[] => [
    { id: "pin", label: a().pinned ? "Unpin" : "Pin", icon: a().pinned ? "pin.slash" : "pin" },
    ...(a().unread ? [] : [{ id: "unread", label: "Mark as Unread", icon: "circlebadge" }]),
    ...(live() ? [{ id: "stop", label: "Stop Agent…", icon: "stop.circle", destructive: true }] : []),
  ];
  const choose = async (id: string) => {
    const x = untracked(a);
    if (id === "pin") return void pinAgent(x.id, !x.pinned);
    if (id === "unread") return void markUnread(x.id);
    // (Asked first: from a list it is easily the wrong one.)
    const r = await AlertDialog.show({ title: `Stop ${x.title}?`, description: "Its conversation stays, and you can resume it.", actions: [{ id: "cancel", label: "Cancel", role: "cancel" }, { id: "stop", label: "Stop", role: "destructive" }] });
    if (r.action === "stop") void stopAgent(x.id);
  };
  return <ContextMenu disabled={agentOff(a())} items={items()} onSelect={(e) => void choose(e.id)} trigger={props.children} />;
}

export function Row(props: { label: string; title: string; strong?: boolean; dim?: boolean; marked?: boolean; lead: JSX.Element; mark?: JSX.Element; under?: JSX.Element; cue?: JSX.Element; /** Hangs from the row above. */ nested?: "last" | "more"; onPress: () => void }) {
  return (
    <View role="button" accessibilityLabel={props.label} accessibilityState={{ selected: !!props.marked }} onPress={() => props.onPress()} class={`mx-2 min-h-[56px] flex-row items-center gap-3 rounded-[10px] py-2 pr-3 active:bg-pressed ${props.nested ? "pl-[48px]" : "pl-3"} ${props.marked ? "bg-selection" : ""}`}>
      <If when={props.nested}>
        <Elbow last={props.nested === "last"} />
      </If>
      <View class={`${props.nested ? "" : "w-[24px]"} items-center ${props.dim ? "opacity-60" : ""}`}>{props.lead}</View>
      <View class="min-w-0 flex-1 gap-[1px]">
        <View class="flex-row items-center gap-1.5">
          <Text class={`min-w-0 shrink text-[16px] leading-[21px] ${props.strong ? "font-semibold" : ""} ${props.dim ? "text-muted-foreground" : "text-foreground"}`} style={{ numberOfLines: 1 }}>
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
  const off = () => agentOff(a());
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
      lead={<ProviderGlyph provider={a().provider} size={props.nested ? 16 : 20} active={!off() && (unread() || !!props.marked || s().mark !== "none")} />}
      under={
        <View class={`flex-row items-center gap-1.5 ${off() ? "opacity-60" : ""}`}>
          <Text class={`min-w-0 shrink text-[13px] leading-[18px] ${s().standing === "needs" ? "text-warning-text" : "text-muted-foreground"}`} style={{ numberOfLines: 1 }}>
            {said() || where()}
          </Text>
          <If when={said() && where()}>
            <Text class="max-w-[45%] shrink-0 text-[13px] leading-[18px] text-faint" style={{ numberOfLines: 1 }}>{`· ${where()}`}</Text>
          </If>
        </View>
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
      class={`flex-row items-center gap-1.5 px-5 ${props.onToggle ? "min-h-[44px] pt-2" : "pb-1 pt-4"}`}
    >
      <Text class="text-[13px] font-medium text-faint">{props.title}</Text>
      <If when={props.onToggle}>
        <Icon name={props.folded ? "chevron-right" : "chevron-down"} size={12} tint={tint("faint")} />
      </If>
      <View class="flex-1" />
      <If when={props.count !== undefined}>
        <Text class="text-[13px] text-faint" style={{ fontVariant: ["tabular-nums"] }}>{String(props.count)}</Text>
      </If>
    </View>
  );
}

/** The last row of a list that shows only its first few. */
export const MoreRow = (props: { count: number; onPress: () => void }) => (
  <View role="button" accessibilityLabel={`${props.count} More`} onPress={() => props.onPress()} class="mx-2 min-h-[44px] flex-row items-center rounded-[10px] pl-[48px] pr-3 active:bg-pressed">
    <Text class="text-[14px] text-primary-text">{`${props.count} more`}</Text>
  </View>
);
