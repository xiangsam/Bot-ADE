// The Mac app's segmented control at a finger's size: a sunk track with one raised thumb that slides
// to the chosen segment. A segment may carry the amber dot: something there waits for the user.
import { Text, View } from "nsh";
import { Tab, Tabs } from "nsh/base";
import { tapChoice } from "../platform/haptics";

export function Segmented<T extends string>(props: { options: readonly { value: T; label: string; asks?: boolean }[]; value: T; onChange: (value: T) => void; label: string }) {
  return (
    <Tabs
      orientation="horizontal"
      accessibilityLabel={props.label}
      class="h-[36px] flex-row items-center rounded-[10px] bg-selection p-[2px]"
      indicatorClass="inset-y-[2px] rounded-[8px] border border-border bg-thumb shadow-sm transition-all duration-[240ms] ease-out dark:border-transparent motion-reduce:transition-none"
    >
      <Each of={props.options} key={(o) => o.value}>
        {(o) => (
          <Tab selected={props.value === o().value} onPress={() => o().value !== props.value && (tapChoice(), props.onChange(o().value))} accessibilityLabel={`${o().label}${o().asks ? ", needs you" : ""}`} class="h-[32px] flex-1 flex-row items-center justify-center gap-1.5 rounded-[8px]">
            <Text class={`text-[14px] font-medium ${props.value === o().value ? "text-foreground" : "text-muted-foreground"}`}>{o().label}</Text>
            <If when={o().asks}>
              <View class="h-[7px] w-[7px] rounded-full bg-warning" />
            </If>
          </Tab>
        )}
      </Each>
    </Tabs>
  );
}
