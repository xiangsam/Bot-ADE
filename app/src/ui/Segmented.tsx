// A macOS segmented control: a sunk track with one raised thumb that slides
// to the chosen segment natively (Tabs' indicator).
import { Text } from "nsh";
import { Tab, Tabs } from "nsh/base";
import { Icon, type IconName } from "./Icon";
import { glass } from "./glass";
import { tint } from "./theme";

export function Segmented<T extends string>(props: {
  options: readonly { value: T; label: string; icon?: IconName; shortcut?: string }[];
  /** None chosen when undefined: a press on any segment then reaches onChange. */
  value?: T;
  onChange: (value: T) => void;
  label: string;
  disabled?: boolean;
  class?: string;
}) {
  return (
    <Tabs
      orientation="horizontal"
      accessibilityLabel={props.label}
      class={`h-[24px] flex-row items-center ${glass() ? "rounded-full" : "rounded-[7px]"} bg-selection p-[2px] ${props.disabled ? "opacity-40" : ""} ${props.class ?? ""}`}
      indicatorClass={`inset-y-[2px] ${glass() ? "rounded-full" : "rounded-[5px]"} bg-card dark:bg-[#636366] shadow-sm border border-border dark:border-transparent transition-all duration-[240ms] ease-out motion-reduce:transition-none`}
    >
      <Each of={props.options} key={(o) => o.value}>
        {(option) => (
          <Tab
            selected={props.value === option().value}
            disabled={props.disabled}
            onPress={() => {
              if (option().value !== props.value) props.onChange(option().value);
            }}
            accessibilityLabel={option().label}
            class="h-[20px] flex-row items-center justify-center gap-1.5 rounded-[5px] px-2.5 focus-visible:outline-2 focus-visible:outline-ring"
          >
            <If when={option().icon}>
              {(name) => (
                <Icon name={name()} size={13} weight={1.7} tint={props.value === option().value ? tint("foreground") : tint("muted-foreground")} />
              )}
            </If>
            <Text
              class={`text-[12px] font-medium ${props.value === option().value ? "text-foreground" : "text-muted-foreground"}`}
            >
              {option().label}
            </Text>
          </Tab>
        )}
      </Each>
    </Tabs>
  );
}
