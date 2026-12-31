// The agents under another one: a Shepherd thread's workers, or a swarm's members, by what the user
// does next about each. A page of its own on a phone, reached from the line over the thread's chat;
// beside the chat on an iPad with the room, as the Mac's Work pane is.
import { Scroll, signal, Text, View } from "nsh";
import type { JSX } from "nsh";
import { CREW_GROUPS, crewLine, projectName, type CrewGroup } from "../lib/crew";
import type { Agent } from "../lib/types";
import { agentOf, crewGroups, crewHome, crewOf, isGeneral, machineName, several, waiting } from "../store";
import { TopFade } from "../ui/Fade";
import { Icon } from "../ui/Icon";
import { Header, IconButton } from "../ui/kit";
import { crewWidth, hidePane } from "../ui/layout";
import { Empty } from "../ui/parts";
import { AgentRow, Cue, Heading, MoreRow, Row, RowMenu, ThreadMark } from "../ui/Row";
import { tint } from "../ui/theme";
import { type } from "../ui/type";
import { discStyle, glass } from "../ui/glass";

const crewWord = (id: string) => (agentOf(id)?.role === "bot" ? "Workers" : "Swarm");

const IDLE_SHOWN = 5;

function CrewList(props: { id: string; onOpen: (id: string) => void; selected?: string }) {
  const groups = () => crewGroups(props.id);
  const all = signal(false);
  /** Idle ones: the latest few, and the one open. */
  const shown = (g: CrewGroup) => (g !== "done" || all() ? groups()[g] : groups()[g].filter((a, i) => i < IDLE_SHOWN || a.id === props.selected));
  // The page says the project already; only a topic's workers may be in different ones.
  const place = (a: Agent) => (agentOf(props.id)?.thread?.kind === "custom" ? projectName(a) : a.swarm && agentOf(props.id)?.role !== "bot" ? a.swarm.name : "");
  return (
    <Scroll class="flex-1" contentClass="pb-[env(safe-area-inset-bottom)]">
      <Each of={CREW_GROUPS.filter((g) => groups()[g.id].length)} key={(g) => g.id}>
        {(g) => (
          <View accessibilityLabel={`${g().title}: ${crewWord(props.id)}`}>
            <Heading title={g().title} count={groups()[g().id].length} />
            <Each of={shown(g().id)} key={(a) => a.id}>
              {(a) => <AgentRow a={a} worker place={place(a())} onOpen={props.onOpen} marked={props.selected === a().id} on={several() ? machineName(a().machine) : undefined} />}
            </Each>
            <If when={groups()[g().id].length > shown(g().id).length}>
              <MoreRow count={groups()[g().id].length - shown(g().id).length} onPress={() => all.set(true)} />
            </If>
          </View>
        )}
      </Each>
      <If when={!crewOf(props.id).length}>
        <Empty text={isGeneral(props.id) ? "Workers without a project show here." : "Tell Shepherd what you want done, and its workers show here."} />
      </If>
    </Scroll>
  );
}

/** The page. */
export function Crew(props: { id: string; onBack?: () => void; backLabel?: string; onOpen: (id: string) => void }) {
  const name = () => (isGeneral(props.id) ? "Shepherd" : (agentOf(props.id)?.title ?? ""));
  return (
    <View class="flex-1 bg-background">
      <Header title={crewWord(props.id)} subtitle={<Text class={`${type.note} text-muted-foreground`} style={{ numberOfLines: 1 }}>{name()}</Text>} onBack={props.onBack} backLabel={props.backLabel} />
      <TopFade />
      <CrewList id={props.id} onOpen={props.onOpen} />
    </View>
  );
}

/** The pane beside a chat. */
export function CrewPane(props: { id: string; selected?: string; onOpen: (id: string) => void }) {
  return (
    <View accessibilityLabel={crewWord(props.id)} class="border-l border-line pt-[env(safe-area-inset-top)]" style={{ width: crewWidth() }}>
      <View class="min-h-[52px] flex-row items-center pl-5 pr-2">
        <Text role="header" class={`${type.headline} min-w-0 flex-1 text-foreground`} style={{ numberOfLines: 1 }}>{crewWord(props.id)}</Text>
        {/* (Mirrored: the pane it puts away is at the right.) */}
        <View class="-scale-x-100">
          <IconButton icon="sidebar" label={`Hide ${crewWord(props.id)}`} onPress={() => hidePane("crew", true)} />
        </View>
      </View>
      <TopFade />
      <CrewList id={props.id} selected={props.selected} onOpen={props.onOpen} />
    </View>
  );
}

export const anyWaiting = () => waiting().threads.length + waiting().agents.length > 0;

/** Everything that waits for the user, from every thread and among their own: what the words by the
 * collie open when there is more than one, and what an iPad shows before anything is open. */
export function Waiting(props: { onBack?: () => void; onOpen: (id: string) => void; right?: JSX.Element }) {
  const place = (id: string) => {
    const t = agentOf(crewHome(id));
    return !t || t.role !== "bot" ? undefined : t.thread?.kind === "project" ? `#${t.thread.project ?? t.title}` : t.thread?.kind === "custom" ? t.title : "Shepherd";
  };
  return (
    <View class="flex-1 bg-background">
      <Header title="Needs You" onBack={props.onBack} backLabel="Home" right={props.right} />
      <TopFade />
      <Scroll class="flex-1" contentClass="w-full max-w-[720px] pb-[env(safe-area-inset-bottom)] pt-1">
        <Each of={waiting().threads} key={(t) => t.id}>
          {(t) => (
            <RowMenu a={() => agentOf(t().id)}>
            <Row
              label={`${t().title}, Needs you`}
              title={t().title}
              lead={<ThreadMark of={t()} />}
              under={<Text class={`${type.note} ${t().stands.standing === "error" ? "text-destructive-text" : "text-warning-text"}`} style={{ numberOfLines: 1 }}>{t().stands.standing === "error" ? "Stopped with an error" : (agentOf(t().id)?.prompt?.question.split("\n")[0] ?? "Asks you to choose")}</Text>}
              cue={<Cue of={t().stands} activityMs={t().activityMs} />}
              onPress={() => props.onOpen(t().id)}
            />
            </RowMenu>
          )}
        </Each>
        <Each of={waiting().agents} key={(a) => a.id}>
          {(a) => <AgentRow a={a} worker={!!crewHome(a().id)} place={place(a().id)} on={several() ? machineName(a().machine) : undefined} onOpen={props.onOpen} />}
        </Each>
        <If when={!anyWaiting()}>
          <Empty text="Nothing needs you now." />
        </If>
      </Scroll>
    </View>
  );
}

/** The line over a thread's chat that says how its workers stand, and opens them. */
export function CrewStrip(props: { id: string; onPress: () => void }) {
  const line = () => crewLine(crewGroups(props.id));
  return (
    <If when={line()}>
      <View role="button" accessibilityLabel={`${crewWord(props.id)}: ${[line()?.needs, line()?.rest].filter(Boolean).join(" · ")}`} onPress={() => props.onPress()} class={`min-h-[44px] flex-row items-center gap-2 ${glass() ? "mx-4 mt-1 rounded-full px-4" : "mx-2 rounded-[10px] px-3 hover:bg-hover active:bg-pressed"}`} style={discStyle()}>
        <Icon name="flow" size={16} tint={tint("muted-foreground")} />
        <Text class={`${type.second} min-w-0 flex-1 text-muted-foreground`} style={{ numberOfLines: 1 }}>
          <If when={line()?.needs}>
            <Text class="font-semibold text-warning-text">{`${line()?.needs} · `}</Text>
          </If>
          {line()?.rest}
        </Text>
        <Icon name="chevron-right" size={16} tint={tint("faint")} />
      </View>
    </If>
  );
}
