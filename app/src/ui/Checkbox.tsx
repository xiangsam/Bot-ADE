// ADE's one checkbox: a 14 pt rounded square, as AppKit draws it (filled with a tick when on, a dash
// when mixed, a hairline box with a faint shadow when off). The row around it does the pressing.
import { View } from "nsh";
import { Icon } from "./Icon";
import { tint } from "./theme";

export function Checkbox(props: { on: boolean; mixed?: boolean }) {
  return (
    <View
      class={`h-[14px] w-[14px] items-center justify-center rounded-[3.5px] border ${props.on || props.mixed ? "border-transparent bg-primary" : "border-input bg-card shadow-[0_0.5px_1px_rgba(0,0,0,0.12)]"}`}
    >
      <If when={props.mixed} else={<If when={props.on}><Icon name="check" size={10} weight={2.4} tint={tint("primary-foreground")} /></If>}>
        <View class="h-[1.5px] w-[8px] rounded-full bg-primary-foreground" />
      </If>
    </View>
  );
}
