// A macOS segmented control: a sunk track with one raised thumb that slides
// to the chosen segment natively (Tabs' indicator).
import { Text } from "nsh";
import { Tab, Tabs } from "nsh/base";
import { Icon, type IconName } from "./Icon";
import { tint } from "./theme";

export function Segmented<T extends string>(props: {
  options: readonly { value: T; label: string; icon?: IconName; shortcut?: string }[];
  value: T;
  onChange: (value: T) => void;
  label: string;
  class?: string;
}) {
  return (
    <Tabs
      orientation="horizontal"
      accessibilityLabel={props.label}
      class={`h-[28px] flex-row items-center rounded-[8px] bg-selection p-[2px] ${props.class ?? ""}`}
      indicatorClass="inset-y-[2px] rounded-[6px] bg-card shadow-sm border border-border transition-all duration-200 ease-in-out"
    >
      <Each of={props.options} key={(o) => o.value}>
        {(option) => (
          <Tab
            selected={props.value === option().value}
            onPress={() => {
              if (option().value !== props.value) props.onChange(option().value);
            }}
            accessibilityLabel={option().label}
            class="h-[24px] flex-row items-center justify-center gap-1.5 rounded-[6px] px-3 focus-visible:outline-2 focus-visible:outline-ring"
          >
            <If when={option().icon}>
              {(name) => (
                <Icon name={name()} size={14} weight={1.7} tint={props.value === option().value ? tint("foreground") : tint("muted-foreground")} />
              )}
            </If>
            <Text
              class={`text-[12px] ${props.value === option().value ? "font-semibold text-foreground" : "font-medium text-muted-foreground"}`}
            >
              {option().label}
            </Text>
          </Tab>
        )}
      </Each>
    </Tabs>
  );
}
