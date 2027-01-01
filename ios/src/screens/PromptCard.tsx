// The CLI asks: a permission, a question or a plan, answered by a tap over the message field. A permission
// has its answers side by side, where the thumb is; any other question keeps the CLI's own rows.
import { computed, effect, keyboardFrame, Scroll, signal, Text, untracked, View, windowSize, type ScrollRef } from "nsh";
import { Input } from "nsh/base";
import { approvalOf, shortCommand } from "../lib/approve";
import { PROMPT_KIND, promptKind, proposedPlan, waitingTool } from "../lib/promptkind";
import type { Agent, PromptCard as Card, PromptOption } from "../lib/types";
import { tapAsked, tapChoice, tapRefused, tapSent } from "../platform/haptics";
import { answerOf, away, chats, pressKeys, sameQuestion, setAnswer, statusOf } from "../store";
import { Icon } from "../ui/Icon";
import { Button, IconButton } from "../ui/kit";
import { Markdown } from "../ui/Reply";
import { pressClass } from "../ui/motion";
import { Dot, TextButton } from "../ui/parts";
import { tint } from "../ui/theme";
import { hugeText, type } from "../ui/type";

/** `onAnswered`: an answer has gone to the CLI. */
export function PromptCard(props: { agent: () => Agent; card: () => Card; /** The tallest it may be, where it floats over the chat. */ most?: () => number; onAnswered?: () => void }) {
  const answered = signal<string | null>(null);
  const whole = signal(false);
  /** The card as last drawn: what is still on its way when the chat is left goes on by it. */
  let last: Card | undefined;
  /** The card's own scroller, where it has one, and that of what stands under the question. */
  let all: ScrollRef | undefined;
  let rest: ScrollRef | undefined;
  const card = () => props.card();
  /** The answer being typed, kept by the store for this question alone. */
  const typing = () => answerOf(props.agent().id, card().question);
  const typingRow = () => (typing()?.open && card().options.some((o) => o.label === typing()!.row) ? typing()!.row : undefined);
  const typed = () => typing()?.text ?? "";
  const write = (text: string) => typing() && setAnswer(props.agent().id, { ...typing()!, text });
  /** Its field was opened here, not found open: only then the keyboard comes by itself. */
  let opened = false;

  /** Ticks as the user set them, over what the card says, until it says the same. */
  type Tick = { on: boolean; busy: boolean };
  const ticks = signal<Record<string, Tick>>({});
  const setTick = (label: string, t: Tick | undefined) => ticks.update(({ [label]: _, ...rest }) => (t ? { ...rest, [label]: t } : rest));
  const ticked = (o: PromptOption) => ticks()[o.label]?.on ?? !!o.checked;
  /** The keys of a multi-choice card go one after another: each moves in the CLI's one menu. */
  let line: Promise<unknown> = Promise.resolve();
  const inLine = <T,>(go: () => Promise<T>): Promise<T> => {
    const mine = line.then(go);
    line = mine.catch(() => {});
    return mine;
  };
  /** Which question this is, counted: what was meant for one before is dropped. */
  let turn = 0;
  let failedTicks = 0;
  /** The rows still at it. */
  const ticking = new Set<Promise<void>>();
  let sending = false;

  // A different card (the CLI asked again) is answerable again.
  effect(() => {
    const now = props.card();
    if (last && JSON.stringify(last) === JSON.stringify(now)) return;
    // (A tick redraws the card: the same question.)
    if (!last || !sameQuestion(last.question, now.question) || (last.id && now.id && last.id !== now.id)) {
      tapAsked();
      whole.set(false);
      turn++;
      sending = false;
      ticks.set({});
      // (Read from its start, however far down the one before was.)
      for (const l of [all, rest]) l?.scrollTo({ y: 0, animated: false });
    } else {
      const held = untracked(ticks);
      for (const o of now.options) if (held[o.label] && !held[o.label].busy && held[o.label].on === !!o.checked) setTick(o.label, undefined);
    }
    last = now;
    // (An answer still waiting for its ticks: their redraw doesn't make it pressable again.)
    if (!sending) answered.set(null);
  });
  const items = () => chats()[props.agent().id] ?? [];
  const tool = () => waitingTool(items());
  const kind = () => (card().submit ? "question" : promptKind(card().question, tool()));
  /** What is to be approved, to read before the answers. */
  const plan = () => (kind() !== "plan" ? undefined : tool()?.name === "ExitPlanMode" ? tool()?.detail : proposedPlan(items()));
  const approval = computed(() => approvalOf(card(), kind()));
  const answer = async (o: { label: string; keys: string[] }, text?: string) => {
    if (answered() || off()) return;
    const asked = { id: card().id, question: card().question };
    const { question } = asked;
    const id = props.agent().id;
    const at = turn;
    const failures = failedTicks;
    answered.set(o.label);
    sending = true;
    tapSent();
    // (After the ticks, those pressed twice too. One that didn't go is no answer to send: it has said so.)
    await Promise.all(ticking);
    const r = await inLine(async () => (failures !== failedTicks || at !== turn ? undefined : await pressKeys(id, o.keys, o.label, text, asked)));
    if (at === turn) sending = false;
    if (r !== undefined) {
      if (untracked(() => answerOf(id, question))) setAnswer(id, undefined);
      return props.onAnswered?.();
    }
    if (at !== turn) return;
    tapRefused();
    answered.set(null);
  };
  /** A tick shows at once. Its row pressed again while the key is on its way goes once more after it. */
  const tick = async (o: PromptOption) => {
    const at = turn;
    const { label } = o;
    const id = props.agent().id;
    const on = !ticked(o);
    tapChoice();
    if (untracked(ticks)[label]?.busy) return setTick(label, { on, busy: true });
    let there = !on;
    setTick(label, { on, busy: true });
    while (at === turn && untracked(ticks)[label] && untracked(ticks)[label].on !== there) {
      const now = last!.options.find((x) => x.label === label) ?? o;
      const r = await inLine(async () => (at !== turn ? undefined : pressKeys(id, now.keys, label, undefined, last)));
      if (at !== turn) return;
      if (r === undefined) {
        // (pressKeys has said why.)
        failedTicks++;
        tapRefused();
        break;
      }
      there = !there;
    }
    if (at !== turn) return;
    const mine: Tick = { on: there, busy: false };
    setTick(label, mine);
    const says = () => !!last!.options.find((x) => x.label === label)?.checked;
    // Held until the card says so too, and not for ever: the CLI may have thought otherwise.
    if (says() === there) setTick(label, undefined);
    else setTimeout(() => untracked(ticks)[label] === mine && setTick(label, undefined), 4000);
  };
  const choose = (o: PromptOption) => {
    if (off() || answered()) return;
    if (card().submit) {
      if (o.checked !== undefined) {
        const t = tick(o).finally(() => ticking.delete(t));
        return void ticking.add(t);
      }
      // (A row without a box: the CLI's own to open.)
      tapChoice();
      const [id, asked] = [props.agent().id, { id: card().id, question: card().question }];
      return void inLine(() => pressKeys(id, o.keys, o.label, undefined, asked)).then((r) => r === undefined && tapRefused());
    }
    if (o.input) {
      const x = typing();
      opened = true;
      return setAnswer(props.agent().id, { question: card().question, row: o.label, text: x?.row === o.label ? x.text : "", open: typingRow() !== o.label });
    }
    void answer(o);
  };
  /** Its Mac or machine is away: there is no one to take the answer. */
  const off = () => statusOf(props.agent().id).state !== "online" || props.agent().machineState === "offline";
  /** Said so, once it is more than a moment. */
  const dim = () => away(props.agent().id) || props.agent().machineState === "offline";
  const lines = () => card().question.split("\n\n").filter(Boolean);
  /** At most this much of what the keyboard leaves: the question stays, the rest scrolls under it. */
  const room = () => Math.max(160, (windowSize().height - keyboardFrame().height) * 0.6 - 90);
  /** While an answer is typed the other rows make way for it; a press on its own row brings them back. */
  const shown = () => (typingRow() ? card().options.filter((o) => o.label === typingRow()) : card().options);
  const Side = (p: { o: PromptOption; name: string; main?: boolean }) => (
    <View
      role="button"
      accessibilityLabel={p.o.label}
      accessibilityState={{ disabled: !!answered() || off(), selected: answered() === p.o.label }}
      onPress={() => void answer(p.o)}
      class={`min-h-[50px] items-center justify-center rounded-[14px] px-2 py-2 ${hugeText() ? "" : "flex-1"} ${p.main ? "bg-primary" : "bg-selection"} ${pressClass} ${dim() || (answered() && answered() !== p.o.label) ? "opacity-50" : ""}`}
    >
      <Text class={`${type.headline} ${p.main ? "text-primary-foreground" : "text-foreground"}`} style={{ numberOfLines: 1 }}>{p.name}</Text>
    </View>
  );
  const Body = () => (
    <>
      <View class="flex-row items-center gap-1">
        <Icon name={PROMPT_KIND[kind()].icon} size={16} tint={tint(kind() === "question" || kind() === "plan" ? "primary" : "warning")} />
        <Text class={`${type.note} text-muted-foreground`}>{PROMPT_KIND[kind()].label}</Text>
      </View>
      <Text class={`${type.body} font-semibold text-foreground`} style={{ numberOfLines: 6 }}>{lines()[0] ?? ""}</Text>
      <Scroll ref={(x: ScrollRef) => (rest = x)} style={{ maxHeight: room() }} contentClass="gap-3" keyboardShouldPersistTaps="handled">
        <Each of={lines().slice(1)} key="index">
          {(l) => (
            <If when={l().startsWith("$ ")} else={<Text class={`select-text ${type.second} text-muted-foreground`}>{l()}</Text>}>
              <View class="rounded-[10px] bg-well px-3 py-2">
                <Text class={`select-text ${type.mono} text-foreground`}>{whole() ? l() : (shortCommand(l())?.head ?? l())}</Text>
                <If when={!whole() && shortCommand(l())}>
                  <View class="-mx-2 flex-row">
                    <TextButton label={`Show All ${shortCommand(l())!.lines} Lines`} onPress={() => whole.set(true)} />
                  </View>
                </If>
              </View>
            </If>
          )}
        </Each>
        <If when={plan()}>
          <Scroll class="max-h-[240px] rounded-[10px] bg-well" contentClass="px-3 py-2">
            <Markdown text={plan() ?? ""} class={type.second} />
          </Scroll>
        </If>
        <If when={!approval()}>
          <View class="gap-2">
            <Each of={shown()} key={(o) => o.label}>
              {(o) => (
                <View>
                  <View
                    role="button"
                    accessibilityLabel={o().label}
                    accessibilityState={{ disabled: !!answered() || off(), selected: answered() === o().label || ticked(o()) }}
                    onPress={() => choose(o())}
                    class={`min-h-[50px] flex-row items-center gap-3 rounded-[14px] px-3 ${answered() === o().label ? "bg-primary" : "bg-selection"} ${pressClass} ${dim() || (answered() && answered() !== o().label) ? "opacity-50" : ""}`}
                  >
                    <If when={card().submit} else={<Text class={`${type.second} min-w-[22px] text-center ${answered() === o().label ? "text-primary-foreground" : "text-muted-foreground"}`} style={{ fontVariant: ["tabular-nums"] }}>{String(card().options.findIndex((x) => x.label === o().label) + 1)}</Text>}>
                      <View class={`h-[22px] w-[22px] items-center justify-center rounded-full ${ticked(o()) ? "bg-primary" : "border border-input bg-field"}`}>
                        <If when={ticked(o())}>
                          <Icon name="check" size={12} weight={2.4} tint={tint("primary-foreground")} />
                        </If>
                      </View>
                    </If>
                    <View class="min-w-0 flex-1 py-2">
                      <Text class={`${type.body} ${answered() === o().label ? "text-primary-foreground" : "text-foreground"}`}>{o().label}</Text>
                      <If when={o().detail}>
                        <Text class={`${type.note} ${answered() === o().label ? "text-primary-foreground" : "text-muted-foreground"}`}>{o().detail}</Text>
                      </If>
                    </View>
                  </View>
                  <If when={typingRow() === o().label}>
                    <View class="mt-2 flex-row items-center gap-1">
                      <Input
                        accessibilityLabel="Your answer"
                        autoFocus={opened}
                        value={typed()}
                        onChange={(e) => write(e.value)}
                        onSubmit={() => typed().trim() && void answer(o(), typed().trim())}
                        returnKeyType="send"
                        class={`${type.body} min-h-[50px] min-w-0 flex-1 rounded-[10px] border border-input bg-field px-3 text-foreground`}
                      />
                      <IconButton icon="send" label="Send Answer" disabled={!typed().trim() || off() || !!answered()} onPress={() => void answer(o(), typed().trim())} />
                    </View>
                  </If>
                </View>
              )}
            </Each>
          </View>
        </If>
      </Scroll>
      <If when={approval()}>
        <View class="gap-2">
          {/* (Under each other in very large text: none of the names may be cut.) */}
          <View class={`gap-2 ${hugeText() ? "" : "flex-row"}`}>
            <Side o={approval()!.deny} name="Deny" />
            <If when={approval()!.always}>
              <Side o={approval()!.always!} name="Always" />
            </If>
            <Side o={approval()!.allow} name="Allow" main />
          </View>
          <If when={approval()!.scope}>
            <Text class={`${type.note} text-center text-muted-foreground`}>{`Always: ${approval()!.scope!.replace(/^./, (c) => c.toLowerCase())}`}</Text>
          </If>
        </View>
      </If>
      <If when={card().submit}>
        <Button label={card().submit!.label} disabled={off() || !!answered()} onPress={() => void answer(card().submit!)} />
      </If>
    </>
  );
  return (
    <If
      when={props.most}
      else={
        <View accessibilityLabel="The agent asks" class="mx-4 mb-2 gap-3 rounded-[20px] border border-line bg-card p-4">
          <Body />
        </View>
      }
    >
      {/* (Over the chat it has no more than what the header and the field leave: then all of it scrolls.) */}
      <View accessibilityLabel="The agent asks" class="mx-4 mb-2 overflow-hidden rounded-[20px] border border-line bg-card">
        <Scroll ref={(x: ScrollRef) => (all = x)} style={{ maxHeight: props.most!() }} contentClass="gap-3 p-4" keyboardShouldPersistTaps="handled">
          <Body />
        </Scroll>
      </View>
    </If>
  );
}

/** After an answer: the next one that waits, so that several are cleared in one go. */
export function NextWaiting(props: { next: { id: string; title: string; ask: string }; more: number; onOpen: (id: string) => void }) {
  return (
    <View role="button" accessibilityLabel={`Next: ${props.next.title}, ${props.next.ask}`} onPress={() => props.onOpen(props.next.id)} class="mx-4 mb-2 min-h-[56px] flex-row items-center gap-3 rounded-[14px] border border-line bg-card px-4 py-2 hover:bg-hover active:bg-pressed">
      <Dot tone="needs" />
      <View class="min-w-0 flex-1">
        <Text class={`${type.body} text-foreground`} style={{ numberOfLines: 1 }}>{props.next.title}</Text>
        <Text class={`${type.note} text-warning-text`} style={{ numberOfLines: 1 }}>{props.next.ask}</Text>
      </View>
      <Text class={`${type.second} text-muted-foreground`}>{props.more ? `Next of ${props.more + 1}` : "Next"}</Text>
      <Icon name="chevron-right" size={16} tint={tint("faint")} />
    </View>
  );
}
