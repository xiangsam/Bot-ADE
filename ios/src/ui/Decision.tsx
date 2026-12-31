// A reply that asks the user to choose: amber until it is answered or read, and a tap says it is read (or not
// after all). In the main chat's bubbles, and in a project's or topic's own chat.
import { Text, View } from "nsh";
import { isDecisionRead, markDecision } from "../store";
import { Icon } from "./Icon";
import { Dot } from "./parts";
import { tint } from "./theme";
import { type } from "./type";

/** `of`: its key, `<thread>:<item>`. */
export function Decision(props: { of: string }) {
  const read = () => isDecisionRead(props.of);
  return (
    <View role="button" accessibilityLabel={read() ? "Read. Mark as Needing Your Call" : "Needs your call. Mark as Read"} onPress={() => markDecision(props.of, !read())} class="min-h-[44px] flex-row items-center gap-2 active:opacity-60">
      <If when={read()} else={<Dot tone="needs" />}>
        <Icon name="check" size={12} tint={tint("faint")} />
      </If>
      <Text class={`${type.note} ${read() ? "text-muted-foreground" : "font-semibold text-warning-text"}`}>{read() ? "Read" : "Needs your call"}</Text>
    </View>
  );
}
