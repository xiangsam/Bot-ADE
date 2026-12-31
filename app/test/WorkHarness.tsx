// Shepherd's page on the fake core (test/fake-core.ts, `play.work`): its threads in the sidebar, the
// main chat, and the Work pane with work in every state. No core runs.
import { mount, Text, View } from "nsh";
import { Button as BaseButton } from "nsh/base";
import { Window } from "nsh/desktop";
import { calls, installFakeCore, play, state } from "./fake-core";

installFakeCore();

const Control = (props: { label: string; run: () => void }) => (
  <BaseButton onPress={props.run} accessibilityLabel={props.label} class="h-[2px] w-[2px]">
    <Text class="text-[1px] opacity-0">{props.label}</Text>
  </BaseButton>
);

Promise.all([import("../src/store"), import("../src/features/Sidebar"), import("../src/features/AgentView"), import("../src/features/Shell")]).then(([store, { Sidebar }, { AgentView }, { EmptyState }]) => {
  store.startStore();
  setTimeout(() => (play.work(), setTimeout(() => store.select("bot"), 50)), 100);
  mount(() => (
    <Window id="main" defaultSize={{ width: 1280, height: 820 }}>
      <View class="flex-1">
        <View class="h-[2px] flex-row overflow-hidden">
          <Text class="text-[1px] opacity-0">{`sent: ${JSON.stringify(calls().filter((c) => /^(agents\.(send|queue|keys|release)|projects\.(setRules|answerRule)|threads\.create|prefs\.set)$/.test(c.m)).map((c) => [c.m, c.p]))}`}</Text>
          <Control label="Play suggest rule" run={play.suggestRule} />
          <Control label="Play second ask" run={play.secondAsk} />
          <Control label="Play ask next" run={play.askNext} />
          <Control label="Play answered" run={play.askAnswered} />
          <Control label="Play suggest elsewhere" run={play.suggestElsewhere} />
          <Control label="Play notes move" run={play.notesMove} />
          <Control label="Play slow rules" run={() => void (play.slowRules = 1500)} />
          <Control label="Play failing rules" run={() => void (play.failRules = !play.failRules)} />
          <Control label="Play failing notes" run={() => void (play.failNotes = !play.failNotes)} />
          <Control label="Play suggest two" run={play.suggestTwo} />
          <Control label="Play reports" run={play.reports} />
          <Control label="Play asks" run={play.asks} />
          <Control label="Play send fails" run={() => (state.fail = { "agents.send": "failed" })} />
          <Control label="Play sends work" run={() => (state.fail = {})} />
          <Control label="Play many questions" run={play.manyQuestions} />
          <Control label="Play a question, then more" run={() => play.askThenMore()} />
          <Control label="Play thread works" run={play.threadWorks} />
          <Control label="Play dream" run={() => (play.dream(), play.work())} />
          <Control label="Play waits" run={play.waits} />
          <Control label="Play waited" run={() => play.patch("w-wait", { waitsFor: undefined, tasks: undefined } as any)} />
          <Control label="Play standings" run={play.standings} />
          <Control label="Play Chinese" run={() => void store.setSetting("language", "zh")} />
          <Control label="Play select worker" run={() => store.select("w-busy")} />
        </View>
        <View class="flex-1 flex-row">
          <Sidebar />
          <View class="flex-1 bg-background">{store.selectedAgentId() ? <AgentView id={store.selectedAgentId()!} /> : <EmptyState />}</View>
        </View>
      </View>
    </Window>
  ));
});
