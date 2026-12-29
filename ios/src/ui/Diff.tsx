// What a step changed, line by line, and what it printed: the Mac app's DiffView at the phone's size. Each
// scrolls inside its own frame, so a long one doesn't push the chat away.
import { Scroll, Text, View } from "nsh";
import { type } from "./type";

export function DiffView(props: { diff: string }) {
  // The first header repeats the step's title (the file): only later ones show.
  const lines = () => {
    const all = props.diff.split("\n");
    let i = 0;
    while (i < all.length && all[i].startsWith("@@")) i++;
    return all.slice(i);
  };
  const kind = (l: string) => (l.startsWith("@@") ? "head" : l[0] === "+" ? "add" : l[0] === "-" ? "del" : "same");
  return (
    <View class="overflow-hidden rounded-[10px] border border-line">
      <Scroll class="max-h-[320px]" contentClass="py-1">
        <Each of={lines()} key="index">
          {(l) => (
            <View class={`px-3 ${kind(l()) === "add" ? "bg-diff-add" : kind(l()) === "del" ? "bg-diff-del" : ""}`}>
              <Text class={`select-text ${type.mono} ${kind(l()) === "head" ? "text-muted-foreground" : "text-foreground"}`}>
                <If when={kind(l()) === "add" || kind(l()) === "del"} else={kind(l()) === "head" ? l().replace(/^@@ ?/, "") || "⋯" : l()}>
                  <Text class={kind(l()) === "add" ? "text-success-text" : "text-destructive-text"}>{l()[0]}</Text>
                  {l().slice(1)}
                </If>
              </Text>
            </View>
          )}
        </Each>
      </Scroll>
    </View>
  );
}

export const Output = (props: { text: string; quiet?: boolean }) => (
  <Scroll class="max-h-[320px]">
    <Text class={`select-text ${type.mono} ${props.quiet ? "text-muted-foreground" : "text-foreground"}`}>{props.text}</Text>
  </Scroll>
);
