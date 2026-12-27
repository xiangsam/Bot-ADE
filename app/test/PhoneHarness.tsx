// Settings ▸ Phone on the fake core (test/fake-core.ts): off at first, a relay its machines use to
// offer. No core runs. The strip at the top ("Play …") plays what the core would send: an iPhone
// pairing a moment later (while the sheet is up), and Phone access on with a phone paired a while ago.
import { mount, Text, View } from "nsh";
import { Button as BaseButton } from "nsh/base";
import { Window } from "nsh/desktop";
import { callNames, calls, installFakeCore, play } from "./fake-core";

const Control = (props: { label: string; run: () => void }) => (
  <BaseButton onPress={props.run} accessibilityLabel={props.label} class="h-[14px] px-1">
    <Text class="text-[9px] text-faint">{props.label}</Text>
  </BaseButton>
);

installFakeCore();
Promise.all([import("../src/store"), import("../src/features/Settings")]).then(([store, { SettingsView }]) => {
  store.startStore();
  store.openSettings("phone");
  mount(() => (
    <Window id="main" defaultSize={{ width: 700, height: 680 }}>
      <View class="flex-1">
        <View class="h-[16px] flex-row items-center gap-1">
          {/* The sheet covers the strip: the phone scans the code a moment after this is pressed. */}
          <Control label="Play paired soon" run={() => setTimeout(play.phonePaired, 2500)} />
          <Control label="Play ready" run={play.phoneReady} />
        </View>
        <SettingsView />
        <Text class="absolute bottom-0 left-0 text-[1px] opacity-0">{`calls: ${callNames().join(" ")}`}</Text>
        <Text class="absolute bottom-0 right-0 text-[1px] opacity-0">{`alma: ${JSON.stringify(calls().filter((c) => c.m === "alma.set").map((c) => c.p))}`}</Text>
        <Text class="absolute bottom-0 right-0 text-[1px] opacity-0">{`params: ${JSON.stringify(calls().filter((c) => c.m === "phone.set").map((c) => c.p))}`}</Text>
      </View>
    </Window>
  ));
});
