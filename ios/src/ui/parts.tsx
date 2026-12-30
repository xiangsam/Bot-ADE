// Parts several screens need, drawn once (DESIGN.md ▸ Parts): a dot, small buttons, a banner, a search
// field, and what a page shows when it has nothing or is waiting.
import { signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import type { JSX } from "nsh";
import { clockTime } from "../lib/format";
import { passedStart } from "../lib/passed";
import { Icon } from "./Icon";
import { IconButton } from "./kit";
import { pressClass } from "./motion";
import { QuoteBlock } from "./Quote";
import { Spinner } from "./Status";
import { tint } from "./theme";
import { hugeText, type } from "./type";

/** One thing to say about a row or a line: amber asks, red failed, green is new or connected, grey is away. */
export function Dot(props: { tone: "needs" | "error" | "on" | "off" }) {
  const c = () => ({ needs: "bg-warning", error: "bg-destructive", on: "bg-success", off: "bg-faint" })[props.tone];
  return <View class={`h-[8px] w-[8px] rounded-full ${c()}`} accessibilityElementsHidden />;
}

/** A small button inside a card, a banner or an empty page: a capsule. One filled at most on a page. */
export function SmallButton(props: { label: string; /** What VoiceOver says, when the label needs its object. */ says?: string; onPress: () => void; kind?: "filled" | "quiet"; disabled?: boolean }) {
  const filled = () => props.kind === "filled";
  return (
    <View role="button" accessibilityLabel={props.says ?? props.label} accessibilityState={{ disabled: !!props.disabled }} onPress={() => !props.disabled && props.onPress()} hitSlop={5} class={`min-h-[36px] items-center justify-center rounded-full px-4 ${filled() ? "bg-primary" : "bg-selection"} ${pressClass} ${props.disabled ? "opacity-50" : ""}`}>
      <Text class={`${type.second} font-semibold ${filled() ? "text-primary-foreground" : "text-primary-text"}`} style={{ numberOfLines: 1 }}>{props.label}</Text>
    </View>
  );
}

/** Words that do something, with no ground of their own: Cancel, Edit, Show All. */
export function TextButton(props: { label: string; says?: string; onPress: () => void; tone?: "primary" | "muted" | "destructive"; strong?: boolean; disabled?: boolean }) {
  const c = () => (props.tone === "destructive" ? "text-destructive-text" : props.tone === "muted" ? "text-muted-foreground" : "text-primary-text");
  return (
    <View role="button" accessibilityLabel={props.says ?? props.label} accessibilityState={{ disabled: !!props.disabled }} onPress={() => !props.disabled && props.onPress()} class={`min-h-[44px] justify-center px-2 active:opacity-60 ${props.disabled ? "opacity-50" : ""}`}>
      <Text class={`${type.second} ${props.strong ? "font-semibold" : ""} ${c()}`} style={{ numberOfLines: 1 }}>{props.label}</Text>
    </View>
  );
}

/** Something the page has to say about itself, over what it is about: one line, a second only for what to
 * do, and at most one button. `tone`: warning for what is away or waits, danger for what failed. `lines`: more
 * of them, for words of others that have to be read whole (an error, a question). */
export function Banner(props: { text: string; note?: string; label?: string; tone?: "plain" | "warning" | "danger"; busy?: boolean; lines?: number; action?: JSX.Element; class?: string }) {
  const ground = () => (props.tone === "danger" ? "bg-danger-tint" : props.tone === "warning" ? "bg-warning-tint" : "bg-well");
  return (
    <View accessibilityLabel={props.label} accessibilityLiveRegion="polite" class={`min-h-[50px] gap-2 rounded-[14px] py-1 pl-4 pr-2 ${hugeText() ? "justify-center" : "flex-row items-center"} ${ground()} ${props.class ?? ""}`}>
      <View class={`min-w-0 flex-row items-center gap-2 ${hugeText() ? "" : "flex-1"}`}>
        <If when={props.busy} else={
          <If when={props.tone === "warning" || props.tone === "danger"}>
            <Dot tone={props.tone === "danger" ? "error" : "needs"} />
          </If>
        }>
          <Spinner size={12} />
        </If>
        <View class="min-w-0 flex-1 py-1">
          <Text class={`${type.second} text-foreground`} style={{ numberOfLines: props.lines ?? (hugeText() ? 4 : 2) }}>{props.text}</Text>
          <If when={props.note}>
            <Text class={`${type.note} text-muted-foreground`} style={{ numberOfLines: 3 }}>{props.note}</Text>
          </If>
        </View>
      </View>
      <View class={hugeText() ? "self-end" : ""}>{props.action}</View>
    </View>
  );
}

/** What the user wrote, and the message it answers over it. `queued`: not sent yet, a dashed box. What else
 * a page has to say about it goes over (`top`) or under the words. */
export function Bubble(props: { text?: string; quote?: string; queued?: boolean; label?: string; top?: JSX.Element; children?: JSX.Element }) {
  return (
    <View accessibilityLabel={props.label} class={`max-w-[85%] gap-1 rounded-[20px] px-4 py-2 ${props.queued ? "border border-dashed border-input" : "bg-bubble"}`}>
      {props.top}
      <If when={props.quote}>
        <QuoteBlock text={props.quote ?? ""} />
      </If>
      <If when={props.text}>
        <Text class={`select-text ${type.body} ${props.queued ? "text-muted-foreground" : "text-bubble-foreground"}`}>{props.text}</Text>
      </If>
      {props.children}
    </View>
  );
}

/** Narrows the list under it. It grows with the reader's text size. */
export function SearchField(props: { label: string; value: string; onChange: (v: string) => void; class?: string }) {
  return (
    <View class={`min-h-[44px] flex-row items-center gap-2 rounded-[10px] bg-secondary pl-3 ${props.class ?? ""}`}>
      <Icon name="search" size={16} tint={tint("faint")} />
      <Input accessibilityLabel={props.label} placeholder="Search" autoCorrect={false} autoCapitalize="none" value={props.value} onChange={(e) => props.onChange(e.value)} class="min-h-[44px] min-w-0 flex-1 text-[16px] text-foreground" />
      <If when={props.value}>
        <IconButton icon="close" label="Clear Search" tone="muted-foreground" onPress={() => props.onChange("")} />
      </If>
    </View>
  );
}

/** A page or a list with nothing in it: one sentence that says what comes here, and the way to it. */
export function Empty(props: { text: string; action?: JSX.Element; face?: JSX.Element }) {
  return (
    <View class="items-center gap-3 px-8 py-10">
      {props.face}
      <Text class={`${type.second} text-center text-muted-foreground`}>{props.text}</Text>
      {props.action}
    </View>
  );
}

/** Before anything has come. */
export const Waiting = (props: { label?: string }) => (
  <View class="items-center py-10" accessibilityLabel={props.label ?? "Loading"}>
    <Spinner size={18} />
  </View>
);

/** Shepherd's nightly dream, all of its turn: one small centred line. It is no message to you, so there is
 * nothing to answer. */
export function DreamNote(props: { line: string; live: boolean; ts?: string; /** Its Mac, when there are several. */ place?: string }) {
  const text = () => [props.live ? "Dreaming…" : "Dreamt", props.live ? "" : props.line || clockTime(props.ts), props.place].filter(Boolean).join(" · ");
  return (
    <View class="flex-row items-center justify-center gap-1.5 px-8 py-2" accessible accessibilityLabel={text()}>
      <Icon name="moon" size={12} tint={tint("faint")} />
      <Text class={`${type.note} min-w-0 shrink text-muted-foreground`} style={{ numberOfLines: 1 }}>{text()}</Text>
    </View>
  );
}

/** What one thread handed to another: a card with the sender's name, as you didn't write it. Its first lines,
 * the rest a tap away. `to`: whom, where that isn't the page. */
export function PassedCard(props: { from: string; to?: string; place?: string; text: string; ts?: string; onOpen?: () => void }) {
  const open = signal(false);
  const start = () => passedStart(props.text, 260, 5);
  const head = () => [`From ${props.from}${props.to ? ` to ${props.to}` : ""}`, props.place].filter(Boolean).join(" · ");
  return (
    <View class="px-4 py-1.5">
      <View class="max-w-[92%] self-start rounded-[20px] bg-well px-4 pb-3 pt-1">
        <View role={props.onOpen ? "link" : undefined} accessibilityLabel={`${head()}${props.onOpen ? ". Open" : ""}`} onPress={() => props.onOpen?.()} class={`min-h-[36px] flex-row items-center gap-2 ${props.onOpen ? "active:opacity-60" : ""}`}>
          <Icon name="passed" size={13} tint={tint("muted-foreground")} />
          <Text class={`${type.note} min-w-0 shrink font-semibold text-muted-foreground`} style={{ numberOfLines: 1 }}>{head()}</Text>
          <Text class={`${type.note} shrink-0 text-faint`}>{clockTime(props.ts) ?? ""}</Text>
        </View>
        <Text class={`${type.body} text-foreground`}>{open() ? props.text : (start() ?? props.text)}</Text>
        <If when={start()}>
          <View class="-mb-2 flex-row">
            <TextButton label={open() ? "Show Less" : "Show All"} onPress={() => open.set(!open())} />
          </View>
        </If>
      </View>
    </View>
  );
}
/** The same in the chat that sent it: to whom, and how it begins. */
export function PassedLine(props: { to: string; text: string; onOpen?: () => void }) {
  return (
    <View role={props.onOpen ? "button" : undefined} accessibilityLabel={`Passed to ${props.to}: ${props.text}${props.onOpen ? ". Open" : ""}`} onPress={() => props.onOpen?.()} class={`min-h-[44px] flex-row items-center gap-2 px-4 ${props.onOpen ? "active:opacity-60" : ""}`}>
      <Icon name="passed" size={12} tint={tint("faint")} />
      <Text class={`${type.note} max-w-[50%] shrink-0 font-semibold text-foreground`} style={{ numberOfLines: 1 }}>{`Passed to ${props.to}`}</Text>
      <Text class={`${type.note} min-w-0 flex-1 text-muted-foreground`} style={{ numberOfLines: 1 }}>{props.text}</Text>
    </View>
  );
}

/** The line over what a worker found, in its own words: whose they are. */
export function FoundHead(props: { question: string; ts?: string; onOpen?: () => void }) {
  return (
    <View role={props.onOpen ? "link" : undefined} accessibilityLabel={`From the code: ${props.question}${props.onOpen ? ". Open the worker" : ""}`} onPress={() => props.onOpen?.()} class={`min-h-[32px] flex-row items-center gap-2 self-start ${props.onOpen ? "active:opacity-60" : ""}`}>
      <Icon name="search" size={13} tint={tint("faint")} />
      <Text class={`${type.note} text-muted-foreground`}>{["From the code", clockTime(props.ts)].filter(Boolean).join(" · ")}</Text>
    </View>
  );
}
/** The step that sent a worker to look: what into, and what it is at while it looks. */
export function LookLine(props: { head: string; question: string; at?: string; busy: boolean; asks?: boolean; onOpen?: () => void }) {
  return (
    <View role={props.onOpen ? "button" : undefined} accessibilityLabel={`${props.head}${props.question ? `: ${props.question}` : ""}${props.asks ? ", needs you" : ""}${props.onOpen ? ". Open the worker" : ""}`} onPress={() => props.onOpen?.()} class={`min-h-[44px] flex-row items-center gap-2 px-4 ${props.onOpen ? "active:opacity-60" : ""}`}>
      <If when={props.busy} else={<Icon name="search" size={12} tint={tint("faint")} />}>
        <Spinner size={12} role="faint" />
      </If>
      <View class="min-w-0 flex-1">
        <Text class={`${type.note} text-foreground`} style={{ numberOfLines: 1 }}>{props.question || props.head}</Text>
        <Text class={`${type.note} ${props.asks ? "font-semibold text-warning-text" : "text-muted-foreground"}`} style={{ numberOfLines: 1 }}>{props.asks ? "Needs you" : [props.question ? props.head : "", props.at].filter(Boolean).join(" · ")}</Text>
      </View>
    </View>
  );
}
