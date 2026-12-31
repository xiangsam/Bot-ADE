// A worker's news in Shepherd's chats, by the Mac's rule (lib/news.ts): one quiet line with the worker's name, and
// what Shepherd said of it under that. And "New", over what was said since the chat was last read.
import { Text, View } from "nsh";
import { clockTime } from "../lib/format";
import type { News } from "../lib/news";
import { Icon } from "./Icon";
import { tint } from "./theme";
import { type } from "./type";

const WORDS = { finished: "finished", failed: "stopped with an error", ended: "ended", blocked: "waits for an answer" } as const;

export function NewsHead(props: { news: News; ts?: string; /** Its steps show under it, or don't. */ open?: boolean; says: string; onPress?: () => void }) {
  const bad = () => props.news.event === "failed";
  return (
    <View role={props.onPress ? "button" : undefined} accessible accessibilityLabel={`${props.news.title} ${WORDS[props.news.event]}${props.onPress ? `. ${props.says}` : ""}`} accessibilityState={props.open === undefined ? undefined : { expanded: props.open }} onPress={() => props.onPress?.()} hitSlop={{ top: 6, bottom: 4 }} class={`min-h-[34px] flex-row items-center gap-2 ${props.onPress ? "active:opacity-60" : ""}`}>
      <Icon name={bad() ? "warning" : "check"} size={12} tint={tint(bad() ? "destructive" : props.news.event === "finished" ? "success" : "faint")} />
      <Text class={`${type.note} min-w-0 shrink font-semibold text-muted-foreground`} style={{ numberOfLines: 1 }}>{props.news.title}</Text>
      <If when={props.ts}>
        <Text class={`${type.note} shrink-0 text-faint`} style={{ fontVariant: ["tabular-nums"] }}>{clockTime(props.ts) ?? ""}</Text>
      </If>
      <If when={props.open !== undefined}>
        <Icon name={props.open ? "chevron-down" : "chevron-right"} size={12} tint={tint("faint")} />
      </If>
    </View>
  );
}

export function NewLine() {
  return (
    <View accessible accessibilityLabel="New since you were here" class="flex-row items-center gap-3 px-4 py-2">
      <View class="h-[1px] flex-1 bg-primary/40" />
      <Text class={`${type.note} font-semibold text-primary-text`}>New</Text>
      <View class="h-[1px] flex-1 bg-primary/40" />
    </View>
  );
}
