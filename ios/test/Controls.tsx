// The strip at the bottom of a harness: readouts the tests check, and buttons that play what the
// Mac would send ("Play …").
import { Text, View } from "nsh";
import { Button as BaseButton } from "nsh/base";
import { callNames, calls, closed, fakes, mac, pairedWith, slowPairing, vaultHas } from "./fake-mac";

const Control = (props: { label: string; run: () => void }) => (
  <BaseButton onPress={props.run} accessibilityLabel={props.label} class="h-[14px] px-1">
    <Text class="text-[8px] text-faint">{props.label}</Text>
  </BaseButton>
);

export function Controls() {
  return (
    <View class="min-h-[16px] flex-row flex-wrap items-center gap-1 bg-background">
      <Text class="text-[1px] opacity-0">{`calls: ${callNames().join(" ")}`}</Text>
      <Text class="text-[1px] opacity-0">{`last: ${JSON.stringify(calls()[calls().length - 1] ?? null)}`}</Text>
      <Text class="text-[1px] opacity-0">{`create: ${JSON.stringify(calls().filter((c) => c.m === "agents.create").pop()?.p ?? null, (k, v) => (k === "mid" ? undefined : v))}`}</Text>
      <Text class="text-[1px] opacity-0">{`send: ${JSON.stringify(calls().filter((c) => c.m === "agents.send").pop()?.p ?? null)}`}</Text>
      <Text class="text-[1px] opacity-0">{`keys: ${JSON.stringify(calls().filter((c) => c.m === "agents.keys").pop()?.p ?? null)}`}</Text>
      <Text class="text-[1px] opacity-0">{`answers: ${JSON.stringify(calls().filter((c) => c.m === "agents.keys").map((c) => c.p.option))}`}</Text>
      <Text class="text-[1px] opacity-0">{`paired: ${pairedWith() ?? "-"}`}</Text>
      <Control label="Play offline" run={() => mac?.goOffline()} />
      <Control label="Play an older Studio" run={() => fakes.Studio && (fakes.Studio.old = true)} />
      <Control label="Play asks again" run={() => mac?.asksAgain()} />
      <Control label="Play plan" run={() => mac?.plan()} />
      <Control label="Play online" run={() => mac?.goOnline()} />
      <Control label="Play look" run={() => mac?.look()} />
      <Control label="Play look done" run={() => mac?.look(true)} />
      <Control label="Play leader" run={() => Object.values(fakes).forEach((m) => m?.leader())} />
      <Control label="Play passed" run={() => mac?.passed()} />
      <Control label="Play stream a1" run={() => mac?.stream("a1")} />
      <Control label="Play Laptop gone after its folders" run={() => fakes.Laptop && (fakes.Laptop.leaves = true)} />
      <Control label="Play Laptop works" run={() => fakes.Laptop?.set("bot1", { state: "working" })} />
      <Control label="Play Laptop asks" run={() => fakes.Laptop?.set("bot1", { state: "blocked" })} />
      <Control label="Play Studio works" run={() => fakes.Studio?.set("bot1", { state: "working" })} />
      <Control label="Play Studio loses sends" run={() => fakes.Studio && (fakes.Studio.loses = true)} />
      <Control label="Play Studio start fails" run={() => fakes.Studio && (fakes.Studio.startFails = true)} />
      <Control label="Play Laptop drops the parser" run={() => fakes.Laptop?.remove("bb:b1")} />
      <Control label="Play removes Release notes" run={() => fakes.Studio?.remove("bot3")} />
      <Control label="Play removes Laptop's Shepherd" run={() => fakes.Laptop?.remove("bot1")} />
      <Control label="Play removes Studio's Shepherd" run={() => fakes.Studio?.remove("bot1")} />
      <Control label="Play Studio loses sends slowly" run={() => fakes.Studio && ((fakes.Studio.loses = true), (fakes.Studio.lag = 3000))} />
      <Control label="Play Go on arrives" run={() => fakes.Studio?.emit("chat.items", { id: "a1", items: [{ id: "u9", kind: "user", text: "Go on" }] })} />
      <Control label="Play it is back" run={() => fakes.Studio?.back()} />
      <Control label="Play slow folders" run={() => fakes.Laptop && (fakes.Laptop.slow = true)} />
      <Control label="Play Studio answers late" run={() => fakes.Studio && (fakes.Studio.late = true)} />
      <Control label="Play pairing fails" run={() => (slowPairing.fails = true)} />
      <Control
        label="Play busy"
        run={() => {
          let n = 0;
          const t = setInterval(() => (++n > 40 ? clearInterval(t) : fakes.Laptop?.set("a1", { activityMs: Date.now() })), 200);
        }}
      />
      <Control label="Play slow answers" run={() => fakes.Studio && (fakes.Studio.slowMs = 600)} />
      <Control label="Play the next fails" run={() => fakes.Studio && (fakes.Studio.failsNext = true)} />
      <Control label="Play slow dialing" run={() => fakes.Studio && (fakes.Studio.dialMs = 1500)} />
      <Control label="Play choices" run={() => fakes.Studio?.choices()} />
      <Control label="Play question 1" run={() => fakes.Studio?.asksInWords(1)} />
      <Control label="Play question 2" run={() => fakes.Studio?.asksInWords(2)} />
      <Control label="Play login ended" run={() => fakes.Studio?.set("a1", { state: "ended" })} />
      <Control label="Play parser rests" run={() => fakes.Studio?.set("buildbox:b1", { state: "idle", activity: undefined })} />
      <Control label="Play Studio's login is Shepherd's" run={() => fakes.Studio?.set("a1", { dispatched: true })} />
      <Control label="Play a worker waits" run={() => fakes.Laptop?.worker({ waitsFor: { kind: "shell", n: 1 } } as never)} />
      <Control label="Play a worker fails" run={() => fakes.Laptop?.worker({ state: "error" })} />
      <Control label="Play Studio changes while away" run={() => fakes.Studio?.awayAndBack(false)} />
      <Control label="Play Studio changes while away, first tries fail" run={() => fakes.Studio?.awayAndBack(true)} />
      <Control label="Play models fail once" run={() => fakes.Studio?.flaky.add("providers.models")} />
      <Control label="Play a reset" run={() => fakes.Studio && (fakes.Studio.resets = true)} />
      <Control label="Play a mixed main chat" run={() => fakes.Studio?.mixed()} />
      <Control label="Play Shepherd asks" run={() => fakes.Studio?.shepherdAsks()} />
      <Control label="Play Release notes asks" run={() => fakes.Studio?.set("bot3", { asks: "bot3:n1" })} />
      <Control label="Play Shepherd asks with options" run={() => fakes.Studio?.shepherdAsks("Tidy up when?\n- Option A: Today\n- Option B: Leave it for Monday")} />
      <Control label="Play a long day" run={() => fakes.Studio?.leaderNews()} />
      <Control label="Play news while away" run={() => fakes.Studio?.leaderNews(8, true)} />
      <Control label="Play a step in app" run={() => fakes.Studio?.leaderAdds("step")} />
      <Control label="Play one more in app" run={() => fakes.Studio?.leaderAdds("reply")} />
      <Control label="Play chats open slowly" run={() => fakes.Studio && (fakes.Studio.openMs = 1500)} />
      <Control label="Play short pages" run={() => fakes.Studio && (fakes.Studio.page = 12)} />
      <Control label="Play a slow Laptop's news" run={() => fakes.Laptop && ((fakes.Laptop.openMs = 1500), fakes.Laptop.shepherdNews())} />
      <Control label="Play news out of reach" run={() => fakes.Studio?.newsOutOfReach()} />
      <Control label="Play app is rewound" run={() => fakes.Studio?.rewound()} />
      <Control label="Play Studio's news, Laptop away" run={() => (fakes.Laptop?.goOffline(), fakes.Studio?.shepherdNews())} />
      <Control label="Play app fails" run={() => fakes.Studio?.set("bot2", { state: "error", exitReason: "The `user_id` file is missing" })} />
      <Control label="Play a short drop" run={() => (fakes.Studio?.goOffline(), setTimeout(() => fakes.Studio?.goOnline(), 900))} />
      <Control label="Play app asks" run={() => fakes.Studio?.leaderAsks()} />
      <Control label="Play app asks, then news" run={() => fakes.Studio?.leaderAsks(true)} />
      <Control label="Play app works" run={() => fakes.Studio?.set("bot2", { state: "working" })} />
      <Control label="Play app is blocked" run={() => fakes.Studio?.set("bot2", { state: "blocked" })} />
      <Control label="Play an old main chat" run={() => fakes.Studio?.old3()} />
      <Control label="Play an old main chat, and the link drops" run={() => (fakes.Studio?.flaky.add("chat.page"), fakes.Studio?.old3(), fakes.Studio?.goOffline())} />
      <Control label="Play an old main chat on both, Laptop silent" run={() => fakes.Laptop && (fakes.Laptop.silent.add("chat.page"), Object.values(fakes).forEach((m) => m?.old3()))} />
      <Control label="Play removes app" run={() => fakes.Studio?.remove("bot2")} />
      <Control label="Play long chats" run={() => fakes.Studio?.long()} />
      <Control label="Play slow pairing" run={() => (slowPairing.on = true)} />
      <Text class="text-[1px] opacity-0">{`mids: ${JSON.stringify(calls().filter((c) => c.m === "agents.send" || c.m === "agents.queue").map((c) => c.p.mid))}`}</Text>
      <Text class="text-[1px] opacity-0">{`sent: ${JSON.stringify(calls().filter((c) => c.m === "agents.send" || c.m === "agents.create" || c.m === "agents.queue").map((c) => [c.mac, c.p.id ?? c.p.machine ?? "", c.p.text ?? c.p.cwd]))}`}</Text>
      <Text class="text-[1px] opacity-0">{`seen: ${JSON.stringify(calls().filter((c) => c.m === "agents.seen").map((c) => [c.mac, c.p.id]))}`}</Text>
      <Text class="text-[1px] opacity-0">{`marked: ${JSON.stringify(calls().filter((c) => c.m === "inbox.markDecision").map((c) => [c.mac, c.p.key]))}`}</Text>
      <Text class="text-[1px] opacity-0">{`opened: ${JSON.stringify(calls().filter((c) => c.m === "chat.open").map((c) => [c.mac, c.p.id]))}`}</Text>
      <Text class="text-[1px] opacity-0">{`closed: ${closed().join(" ") || "-"}`}</Text>
      <Text class="text-[1px] opacity-0">{`vault: ${vaultHas()}`}</Text>
    </View>
  );
}
