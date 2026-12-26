// The strip at the bottom of a harness: readouts the tests check, and buttons that play what the
// Mac would send ("Play …").
import { Text, View } from "nsh";
import { Button as BaseButton } from "nsh/base";
import { callNames, calls, mac, pairedWith, vaultHas } from "./fake-mac";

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
      <Text class="text-[1px] opacity-0">{`create: ${JSON.stringify(calls().filter((c) => c.m === "agents.create").pop()?.p ?? null)}`}</Text>
      <Text class="text-[1px] opacity-0">{`send: ${JSON.stringify(calls().filter((c) => c.m === "agents.send").pop()?.p ?? null)}`}</Text>
      <Text class="text-[1px] opacity-0">{`keys: ${JSON.stringify(calls().filter((c) => c.m === "agents.keys").pop()?.p ?? null)}`}</Text>
      <Text class="text-[1px] opacity-0">{`paired: ${pairedWith() ?? "-"}`}</Text>
      <Control label="Play offline" run={() => mac?.goOffline()} />
      <Control label="Play plan" run={() => mac?.plan()} />
      <Control label="Play online" run={() => mac?.goOnline()} />
      <Control label="Play stream a1" run={() => mac?.stream("a1")} />
      <Text class="text-[1px] opacity-0">{`vault: ${vaultHas()}`}</Text>
    </View>
  );
}
