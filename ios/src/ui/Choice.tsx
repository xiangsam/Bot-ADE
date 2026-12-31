// A question of Shepherd's with its options as buttons, in a project's or topic's chat and in the main chat, as on
// the Mac (app/src/features/Report.tsx): a press sends the option at once and says what was chosen. What the reply
// says around it stays as it was written.
import { computed, signal, Text, untracked, View } from "nsh";
import type { JSX } from "nsh";
import { answersOf } from "../lib/answers";
import { answerText, choiceIn, optionName, parseReport, pickedIn, type Option } from "../lib/choice";
import { quoteOf, withQuote } from "../lib/quotes";
import { tapRefused, tapSent } from "../platform/haptics";
import { agentOf, chats, decisionsRead, inboxTarget, isGeneral, isPaired, markDecision, onTakenBack, sendMessage, shepherdOf, statusOf, toast } from "../store";
import { Icon } from "./Icon";
import { pressClass } from "./motion";
import { TextButton } from "./parts";
import { Spinner } from "./Status";
import { tint } from "./theme";
import { type } from "./type";

/** What was pressed here, by the question (`<thread>:<item>`): until the chat has the message, and after. `by`, `set`: the
 * answer and the mark there were before it; another one since counts instead. */
type Pick = { option: string; /** What was sent. */ text: string; going: boolean; by?: string; set: number };
const picks = signal<Record<string, Pick>>({});
const setPick = (key: string, p: Pick | undefined) => picks.update(({ [key]: _, ...rest }) => (p ? { ...rest, [key]: p } : rest));
/** A press this soon after a card came was meant for what was there before. */
const SETTLE_MS = 350;

const answerTo = (thread: string, item: string) => answersOf(thread, chats()[thread] ?? NONE, decisionsRead()).get(item);
const NONE: never[] = [];

export type ChoiceState = { open: true } | { open: false; picked?: string; going?: boolean };
export function choiceState(thread: string, item: string, options: readonly Option[]): ChoiceState {
  const key = `${thread}:${item}`;
  const set = decisionsRead()[key] ?? 0;
  const a = answerTo(thread, item);
  const p = picks()[key];
  if (p && (p.going || (a?.by === p.by && !(set < 0 && set !== p.set)))) return { open: false, picked: p.option, going: p.going };
  // Put back by the user: only what was said since closes it.
  if (a && (set >= 0 || (a.ts && Date.parse(a.ts) > -set))) return { open: false, picked: pickedIn(a.said, options)?.key };
  return set > 0 ? { open: false } : { open: true };
}
/** Whether this reply asks with options, and waits for one. */
export const choiceOpen = (thread: string, item: string, text: string) => {
  const c = choiceIn(text);
  return c ? choiceState(thread, item, c.ask.options).open : undefined;
};

/** An option of it was pressed here. */
export const pressed = (key: string) => !!picks()[key];

async function choose(thread: string, item: string, text: string, o: Option, options: readonly Option[]) {
  const key = `${thread}:${item}`;
  const had = untracked(() => answerTo(thread, item));
  const before = untracked(picks)[key]?.option ?? (had && pickedIn(had.said, options)?.key);
  // Chosen again: Shepherd may have begun on the first.
  const instead = !before || before === o.key ? "" : o.word === "Option" ? ` (instead of Option ${before})` : `（改选，之前是${optionName({ word: o.word, key: before })}）`;
  // Something came after it: the answer says to which it belongs.
  const items = untracked(chats)[thread] ?? [];
  const at = items.findIndex((it) => it.id === item);
  const later = items.slice(at + 1).some((it) => it.kind === "user" || it.kind === "assistant");
  const message = withQuote(later || at < 0 ? quoteOf(parseReport(text)?.headline ?? text) : undefined, answerText(o) + instead);
  setPick(key, { option: o.key, text: message, going: true, by: had?.by, set: untracked(decisionsRead)[key] ?? 0 });
  // A reply begun to this very question gives way to it; its words stay in the field.
  if (untracked(inboxTarget)?.decision === key) inboxTarget.set(null);
  tapSent();
  const general = untracked(() => isGeneral(thread));
  const to = untracked(() => (general ? shepherdOf(thread) : (agentOf(thread)?.title ?? "Shepherd")));
  const why = await sendMessage(thread, message, { inbox: general, to, decision: key });
  if (!untracked(() => isPaired(thread))) return setPick(key, undefined);
  if (why === undefined) {
    const p = untracked(picks)[key];
    if (p) setPick(key, { ...p, going: false });
    return markDecision(key, true);
  }
  setPick(key, undefined);
  tapRefused();
  toast(`Couldn't send to ${to}: ${why}`, "error");
}
/** Taken back before it went: the question waits again. */
onTakenBack.add((id, text) => {
  for (const [key, p] of Object.entries(untracked(picks))) if (p.text === text && key.startsWith(`${id}:`)) (setPick(key, undefined), markDecision(key, false));
});
/** The options again. */
function again(thread: string, item: string) {
  setPick(`${thread}:${item}`, undefined);
  markDecision(`${thread}:${item}`, false);
}

const plain = (s: string) => s.replace(/`/g, "");

function OptionRow(props: { o: Option; disabled: boolean; onPress: () => void }) {
  return (
    <View
      role="button"
      accessibilityLabel={`${optionName(props.o)}${props.o.recommended ? ", Recommended" : ""}: ${plain(props.o.title)}${props.o.detail ? `. ${plain(props.o.detail)}` : ""}`}
      accessibilityHint="Sends this answer"
      accessibilityState={{ disabled: props.disabled }}
      onPress={() => !props.disabled && props.onPress()}
      class={`min-h-[50px] flex-row items-center gap-3 rounded-[14px] border bg-card px-3 py-2 active:bg-pressed ${props.o.recommended ? "border-primary" : "border-input"} ${pressClass} ${props.disabled ? "opacity-50" : ""}`}
    >
      <View class={`h-[28px] min-w-[28px] shrink-0 items-center justify-center rounded-full px-1 ${props.o.recommended ? "bg-primary" : "bg-selection"}`}>
        <Text class={`${type.second} font-semibold ${props.o.recommended ? "text-primary-foreground" : "text-foreground"}`}>{props.o.key}</Text>
      </View>
      <View class="min-w-0 flex-1">
        <Text class={`${type.body} text-foreground`}>{plain(props.o.title)}</Text>
        <If when={props.o.detail}>
          <Text class={`${type.note} text-muted-foreground`}>{plain(props.o.detail!)}</Text>
        </If>
        <If when={props.o.recommended}>
          <Text class={`${type.note} text-primary-text`}>Recommended</Text>
        </If>
      </View>
    </View>
  );
}

/** `said`: how the reply's own Markdown is drawn there. */
export function Choice(props: { thread: string; item: string; text: string; said: (text: string) => JSX.Element }) {
  const choice = computed(() => choiceIn(props.text));
  const ask = () => choice()!.ask;
  const state = computed(() => choiceState(props.thread, props.item, ask().options));
  const picked = () => {
    const s = state();
    return s.open ? undefined : ask().options.find((o) => o.key === s.picked);
  };
  const going = () => {
    const s = state();
    return !s.open && !!s.going;
  };
  /** A prompt of its CLI's comes first: until that is answered it hears nothing. */
  const blocked = () => agentOf(props.thread)?.state === "blocked";
  const off = () => statusOf(props.thread).state !== "online" || agentOf(props.thread)?.machineState === "offline";
  const cameAt = Date.now();
  const press = (key: string) => {
    if (Date.now() - cameAt < SETTLE_MS || untracked(() => !state().open || blocked() || off())) return;
    const { options } = untracked(ask);
    void choose(props.thread, props.item, props.text, options.find((o) => o.key === key)!, options);
  };
  return (
    <If when={choice()}>
      <View class="gap-3">
        <If when={choice()!.before}>{props.said(choice()!.before!)}</If>
        <View accessibilityLabel={`Question: ${plain(ask().question)}`} class="gap-2">
          <Text class={`${type.body} ${state().open ? "font-semibold text-foreground" : "text-muted-foreground"}`}>{plain(ask().question)}</Text>
          <If
            when={state().open}
            else={
              <View class="gap-1">
                <View class="min-h-[44px] flex-row items-center gap-2">
                <If when={going()} else={<Icon name="check" size={16} tint={tint("success")} />}>
                  <Spinner size={12} />
                </If>
                <Text class={`${type.body} min-w-0 flex-1 text-foreground`}>{picked() ? `You chose ${picked()!.key}: ${plain(picked()!.title)}` : "Answered"}</Text>
                <If when={!going()}>
                  <TextButton label="Choose Again" onPress={() => again(props.thread, props.item)} />
                </If>
                </View>
                {/* What it offered stays to be read. */}
                <If when={picked()?.detail}>
                  <Text class={`${type.note} pl-6 text-muted-foreground`}>{plain(picked()!.detail!)}</Text>
                </If>
                <Each of={ask().options.filter((o) => o.key !== picked()?.key)} key={(o) => o.key}>
                  {(o) => <Text class={`${type.note} pl-6 text-muted-foreground`}>{`${o().key}: ${[plain(o().title), plain(o().detail ?? "")].filter(Boolean).join(" · ")}`}</Text>}
                </Each>
              </View>
            }
          >
            <Each of={ask().options} key={(o) => o.key}>{(o) => <OptionRow o={o()} disabled={blocked() || off()} onPress={() => press(o().key)} />}</Each>
            <If when={blocked()}>
              <Text class={`${type.note} text-muted-foreground`}>Answer what it asks below first.</Text>
            </If>
          </If>
        </View>
        <If when={choice()!.after}>{props.said(choice()!.after!)}</If>
      </View>
    </If>
  );
}
