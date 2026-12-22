// New sessions on the fake core: one no one has written to is listed only while open, and leaving
// it drops it; one that got a message stays.
import { mount, Text, View } from "nsh";
import { Window } from "nsh/desktop";
import { callNames, installFakeCore } from "./fake-core";

installFakeCore();
import("../src/store").then((store) => {
  store.startStore();
  mount(() => (
    <Window id="main" defaultSize={{ width: 500, height: 300 }}>
      <View class="flex-1">
        <Text>{`listed: ${store.sidebarOrder().map((a) => a.id).join(",")}`}</Text>
        <Text>{`calls: ${callNames().filter((m) => m === "agents.discard" || m === "agents.archive").join(",")}`}</Text>
        <View role="button" accessibilityLabel="New" class="h-[16px]" onPress={() => store.createAgent({ provider: "claude", cwd: "/w" })} />
        <View role="button" accessibilityLabel="Back" class="h-[16px]" onPress={() => store.select("a1")} />
        <View role="button" accessibilityLabel="Send" class="h-[16px]" onPress={() => store.sendMessage(store.selectedAgentId() ?? "", "hello")} />
      </View>
    </Window>
  ));
});
