// Settings ▸ Machines on the fake core (test/fake-core.ts): this Mac and buildbox, pairing links
// that work, have expired or were used. No core runs. The strip at the top ("Play …") plays what
// the hub would send: buildbox revoking this Mac, needing an update, a long name, nothing paired.
import { mount, Text, View } from "nsh";
import { Button as BaseButton } from "nsh/base";
import { Window } from "nsh/desktop";
import { callNames, calls, emit, installFakeCore, play, state } from "./fake-core";

const Control = (props: { label: string; run: () => void }) => (
  <BaseButton onPress={props.run} accessibilityLabel={props.label} class="h-[14px] px-1">
    <Text class="text-[9px] text-faint">{props.label}</Text>
  </BaseButton>
);

installFakeCore();
Promise.all([import("../src/store"), import("../src/features/Settings")]).then(([store, { SettingsView }]) => {
  store.startStore();
  store.openSettings("machines");
  mount(() => (
    <Window id="main" defaultSize={{ width: 700, height: 640 }}>
      <View class="flex-1">
        <View class="flex-row flex-wrap items-center gap-1">
          <Control label="Play update found" run={() => (store.openSettings("general"), emit("update", { status: "available", current: "0.18.139", latest: "0.18.140", installable: true }))} />
          <Control label="Play update ready" run={() => emit("update", { status: "ready", current: "0.18.139", latest: "0.18.140", progress: 1, installable: true })} />
          <Control label="Play update downloading" run={() => emit("update", { status: "downloading", current: "0.18.139", latest: "0.18.140", progress: 0.4, installable: true })} />
          <Control label="Play revoked" run={play.revoked} />
          <Control label="Play outdated" run={play.outdated} />
          <Control label="Play long name" run={play.longName} />
          <Control label="Play alone" run={play.alone} />
          <Control label="Play offline" run={play.offline} />
          <Control label="Play newer core" run={play.newerCore} />
          <Control label="Play pending revoke" run={play.pendingRevoke} />
          <Control label="Play relay away" run={() => {
            state.macs = { ...state.macs, enabled: true, state: "connecting", error: "relay unreachable", relay: { endpoint: "relay.exmple.net:7440", useTls: false }, hasToken: true };
            emit("macs", state.macs);
          }} />
          <Control label="Play too often" run={() => emit("macs", (state.macs = { ...state.macs, state: "connecting", error: "relay answered 429" }))} />
          <Control label="Play not a relay" run={() => emit("macs", (state.macs = { ...state.macs, state: "refused", error: "not a Shepherd relay" }))} />
          <Control label="Play mac refused" run={() => {
            state.macs = { ...state.macs, enabled: true, state: "refused", relay: { endpoint: "relay.example.net:7440", useTls: false }, hasToken: true };
            emit("macs", state.macs);
          }} />
          <Control label="Play mac paired soon" run={() => setTimeout(() => {
            state.macs = { ...state.macs, devices: [{ id: "d_1", name: "Air", fingerprint: "sha256:1", addedMs: 1, online: true }] };
            emit("macs", state.macs);
            emit("macs.paired", { name: "Air" });
          }, 1200)} />
          <Control label="Play agents pane" run={() => store.setSettingsPane("agents")} />
          <Control label="Play shepherd pane" run={() => store.setSettingsPane("shepherd")} />
        </View>
        <SettingsView />
        <Text class="absolute bottom-0 left-0 text-[1px] opacity-0">{`calls: ${callNames().join(" ")}`}</Text>
        <Text class="absolute bottom-0 right-0 text-[1px] opacity-0">{`prefs: ${JSON.stringify(calls().filter((c) => c.m === "prefs.set").pop()?.p ?? null)}`}</Text>
      </View>
    </Window>
  ));
});
