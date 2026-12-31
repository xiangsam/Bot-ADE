// The Mac app's segmented control at a finger's size: a sunk track with one raised thumb that slides
// to the chosen segment. A segment may carry the amber dot: something there waits for the user.
import { Text, View } from "nsh";
import { Tab, Tabs } from "nsh/base";
import { tapChoice } from "../platform/haptics";
import { Dot } from "./parts";
import { glass } from "./glass";
import { type } from "./type";

export function Segmented<T extends string>(props: { options: readonly { value: T; label: string; asks?: boolean }[]; value: T; onChange: (value: T) => void; label: string; floats?: boolean }) {
  return (
    <Tabs
      orientation="horizontal"
      accessibilityLabel={props.label}
      class={`min-h-[44px] flex-row items-stretch p-[4px] ${glass() ? (props.floats ? "rounded-full glass backdrop-blur-xl" : "rounded-full bg-selection") : "rounded-[14px] bg-selection"}`}
      indicatorClass={`inset-y-[4px] transition-all duration-[240ms] ease-out motion-reduce:transition-none ${glass() ? (props.floats ? "rounded-full bg-selection" : "rounded-full bg-thumb shadow-sm") : "rounded-[10px] border border-border bg-thumb shadow-sm dark:border-transparent"}`}
    >
      <Each of={props.options} key={(o) => o.value}>
        {(o) => (
          <Tab selected={props.value === o().value} onPress={() => o().value !== props.value && (tapChoice(), props.onChange(o().value))} accessibilityLabel={`${o().label}${o().asks ? ", needs you" : ""}`} hitSlop={{ top: 4, bottom: 4 }} class={`min-h-[36px] min-w-0 flex-1 flex-row items-center justify-center gap-2 rounded-[10px] px-1 ${props.value === o().value ? "" : "active:opacity-60"}`}>
            <Text class={`${type.second} min-w-0 shrink text-center ${props.value === o().value ? "font-semibold text-foreground" : "text-muted-foreground"}`} style={{ numberOfLines: 2 }}>{o().label}</Text>
            <If when={o().asks}>
              <Dot tone="needs" />
            </If>
          </Tab>
        )}
      </Each>
    </Tabs>
  );
}
