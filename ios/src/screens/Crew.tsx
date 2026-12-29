// The agents under another one: a Shepherd thread's workers, or a swarm's members, by what the user
// does next about each. A page of its own on a phone, reached from the line over the thread's chat;
// beside the chat on an iPad with the room, as the Mac's Work pane is.
import { Scroll, Text, View } from "nsh";
import { CREW_GROUPS, crewLine, projectName } from "../lib/crew";
import type { Agent } from "../lib/types";
import { agentOf, crewGroups, crewOf, isGeneral, machineName, several } from "../store";
import { TopFade } from "../ui/Fade";
import { Icon } from "../ui/Icon";
import { Header } from "../ui/kit";
import { CREW_WIDTH } from "../ui/layout";
import { AgentRow, Heading } from "../ui/Row";
import { tint } from "../ui/theme";

const crewWord = (id: string) => (agentOf(id)?.role === "bot" ? "Workers" : "Swarm");

function CrewList(props: { id: string; onOpen: (id: string) => void; selected?: string }) {
  const groups = () => crewGroups(props.id);
  // The page says the project already; only a topic's workers may be in different ones.
  const place = (a: Agent) => (agentOf(props.id)?.thread?.kind === "custom" ? projectName(a) : a.swarm && agentOf(props.id)?.role !== "bot" ? a.swarm.name : "");
  return (
    <Scroll class="flex-1" contentClass="pb-[env(safe-area-inset-bottom)]">
      <Each of={CREW_GROUPS.filter((g) => groups()[g.id].length)} key={(g) => g.id}>
        {(g) => (
          <View accessibilityLabel={`${g().title}: ${crewWord(props.id)}`}>
            <Heading title={g().title} count={groups()[g().id].length} />
            <Each of={groups()[g().id]} key={(a) => a.id}>
              {(a) => <AgentRow a={a} worker place={place(a())} onOpen={props.onOpen} marked={props.selected === a().id} on={several() ? machineName(a().machine) : undefined} />}
            </Each>
          </View>
        )}
      </Each>
      <If when={!crewOf(props.id).length}>
        <Text class="px-8 py-10 text-center text-[15px] leading-[21px] text-muted-foreground">
          {isGeneral(props.id) ? "Work that belongs to no project shows here. A project's workers are in its thread." : "Tell Shepherd what you want done, and its workers show here."}
        </Text>
      </If>
    </Scroll>
  );
}

/** The page. */
export function Crew(props: { id: string; onBack?: () => void; backLabel?: string; onOpen: (id: string) => void }) {
  const name = () => (isGeneral(props.id) ? "Inbox" : (agentOf(props.id)?.title ?? ""));
  return (
    <View class="flex-1 bg-background">
      <Header title={crewWord(props.id)} subtitle={<Text class="text-[13px] text-muted-foreground" style={{ numberOfLines: 1 }}>{name()}</Text>} onBack={props.onBack} backLabel={props.backLabel} />
      <TopFade />
      <CrewList id={props.id} onOpen={props.onOpen} />
    </View>
  );
}

/** The pane beside a chat. */
export function CrewPane(props: { id: string; onOpen: (id: string) => void }) {
  return (
    <View accessibilityLabel={crewWord(props.id)} class="border-l border-line pt-[env(safe-area-inset-top)]" style={{ width: CREW_WIDTH }}>
      <View class="h-[52px] justify-center px-5">
        <Text role="header" class="text-[17px] font-semibold text-foreground">{crewWord(props.id)}</Text>
      </View>
      <TopFade />
      <CrewList id={props.id} onOpen={props.onOpen} />
    </View>
  );
}

/** The line over a thread's chat that says how its workers stand, and opens them. */
export function CrewStrip(props: { id: string; onPress: () => void }) {
  const line = () => crewLine(crewGroups(props.id));
  return (
    <If when={line()}>
      <View role="button" accessibilityLabel={`${crewWord(props.id)}: ${[line()?.needs, line()?.rest].filter(Boolean).join(" · ")}`} onPress={() => props.onPress()} class="mx-2 min-h-[44px] flex-row items-center gap-2 rounded-[10px] px-3 active:bg-pressed">
        <Icon name="flow" size={16} tint={tint("muted-foreground")} />
        <Text class="min-w-0 flex-1 text-[14px] text-muted-foreground" style={{ numberOfLines: 1 }}>
          <If when={line()?.needs}>
            <Text class="font-semibold text-warning-text">{`${line()?.needs} · `}</Text>
          </If>
          {line()?.rest}
        </Text>
        <Icon name="chevron-right" size={14} tint={tint("faint")} />
      </View>
    </If>
  );
}
