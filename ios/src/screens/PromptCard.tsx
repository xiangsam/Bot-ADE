// The CLI asks: a permission, a question or a plan, answered by a tap over the message field. A permission
// has its answers side by side, where the thumb is; any other question keeps the CLI's own rows.
import { computed, effect, keyboardFrame, Scroll, signal, Text, View, windowSize } from "nsh";
import { Input } from "nsh/base";
import { approvalOf, shortCommand } from "../lib/approve";
import { PROMPT_KIND, promptKind, proposedPlan, waitingTool } from "../lib/promptkind";
import type { Agent, PromptCard as Card, PromptOption } from "../lib/types";
import { tapAsked, tapChoice, tapRefused, tapSent } from "../platform/haptics";
import { chats, pressKeys, statusOf } from "../store";
import { Icon } from "../ui/Icon";
import { Button, IconButton } from "../ui/kit";
import { Markdown } from "../ui/Reply";
import { pressClass } from "../ui/motion";
import { Dot, TextButton } from "../ui/parts";
import { tint } from "../ui/theme";
import { hugeText, type } from "../ui/type";

/** `onAnswered`: an answer has gone to the CLI. */
export function PromptCard(props: { agent: () => Agent; card: () => Card; onAnswered?: () => void }) {
  const answered = signal<string | null>(null);
  const typingRow = signal<string | null>(null);
  const typed = signal("");
  const whole = signal(false);
  let lastKey = "";
  const card = () => props.card();
  // A different card (the CLI asked again) is answerable again.
  effect(() => {
    const key = JSON.stringify(props.card());
    if (key === lastKey) return;
    // (A tick redraws the card: the same question.)
    if (!lastKey || JSON.parse(lastKey).question !== props.card().question) {
      tapAsked();
      whole.set(false);
    }
    lastKey = key;
    answered.set(null);
    typingRow.set(null);
  });
  const items = () => chats()[props.agent().id] ?? [];
  const tool = () => waitingTool(items());
  const kind = () => (card().submit ? "question" : promptKind(card().question, tool()));
  /** What is to be approved, to read before the answers. */
  const plan = () => (kind() !== "plan" ? undefined : tool()?.name === "ExitPlanMode" ? tool()?.detail : proposedPlan(items()));
  const approval = computed(() => approvalOf(card(), kind()));
  const answer = async (o: { label: string; keys: string[] }, text?: string) => {
    if (answered() || off()) return;
    answered.set(o.label);
    tapSent();
    const r = await pressKeys(props.agent().id, o.keys, o.label, text, card().question);
    if (r !== undefined) return props.onAnswered?.();
    tapRefused();
    answered.set(null);
  };
  const choose = (o: PromptOption) => {
    if (off() || answered()) return;
    if (card().submit) {
      tapChoice();
      return void pressKeys(props.agent().id, o.keys, o.label, undefined, card().question).then((r) => r === undefined && tapRefused());
    }
    if (o.input) return typingRow.set(typingRow() === o.label ? null : o.label);
    void answer(o);
  };
  /** Its Mac or machine is away: there is no one to take the answer. */
  const off = () => statusOf(props.agent().id).state !== "online" || props.agent().machineState === "offline";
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
      class={`min-h-[50px] items-center justify-center rounded-[14px] px-2 py-2 ${hugeText() ? "" : "flex-1"} ${p.main ? "bg-primary" : "bg-selection"} ${pressClass} ${off() || (answered() && answered() !== p.o.label) ? "opacity-50" : ""}`}
    >
      <Text class={`${type.headline} ${p.main ? "text-primary-foreground" : "text-foreground"}`} style={{ numberOfLines: 1 }}>{p.name}</Text>
    </View>
  );
  return (
    <View accessibilityLabel="The agent asks" class="mx-4 mb-2 gap-3 rounded-[20px] border border-line bg-card p-4">
      <View class="flex-row items-center gap-1">
        <Icon name={PROMPT_KIND[kind()].icon} size={16} tint={tint(kind() === "question" || kind() === "plan" ? "primary" : "warning")} />
        <Text class={`${type.note} text-muted-foreground`}>{PROMPT_KIND[kind()].label}</Text>
      </View>
      <Text class={`${type.body} font-semibold text-foreground`} style={{ numberOfLines: 6 }}>{lines()[0] ?? ""}</Text>
      <Scroll style={{ maxHeight: room() }} contentClass="gap-3" keyboardShouldPersistTaps="handled">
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
                    accessibilityState={{ disabled: !!answered() || off(), selected: answered() === o().label || !!o().checked }}
                    onPress={() => choose(o())}
                    class={`min-h-[50px] flex-row items-center gap-3 rounded-[14px] px-3 ${answered() === o().label ? "bg-primary" : "bg-selection"} ${pressClass} ${off() || (answered() && answered() !== o().label) ? "opacity-50" : ""}`}
                  >
                    <If when={card().submit} else={<Text class={`${type.second} min-w-[22px] text-center ${answered() === o().label ? "text-primary-foreground" : "text-muted-foreground"}`} style={{ fontVariant: ["tabular-nums"] }}>{String(card().options.findIndex((x) => x.label === o().label) + 1)}</Text>}>
                      <View class={`h-[22px] w-[22px] items-center justify-center rounded-full ${o().checked ? "bg-primary" : "border border-input bg-field"}`}>
                        <If when={o().checked}>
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
                        autoFocus
                        value={typed()}
                        onChange={(e) => typed.set(e.value)}
                        onSubmit={() => typed().trim() && void answer(o(), typed().trim())}
                        returnKeyType="send"
                        class={`${type.body} min-h-[50px] min-w-0 flex-1 rounded-[10px] border border-input bg-field px-3 text-foreground`}
                      />
                      <IconButton icon="send" label="Send Answer" disabled={!typed().trim() || off()} onPress={() => void answer(o(), typed().trim())} />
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
    </View>
  );
}

/** After an answer: the next one that waits, so that several are cleared in one go. */
export function NextWaiting(props: { next: { id: string; title: string; ask: string }; more: number; onOpen: (id: string) => void }) {
  return (
    <View role="button" accessibilityLabel={`Next: ${props.next.title}, ${props.next.ask}`} onPress={() => props.onOpen(props.next.id)} class="mx-4 mb-2 min-h-[56px] flex-row items-center gap-3 rounded-[14px] border border-line bg-card px-4 py-2 active:bg-pressed">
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
