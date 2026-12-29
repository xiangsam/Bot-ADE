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
import { IconButton } from "../ui/kit";
import { Markdown } from "../ui/Reply";
import { pressClass } from "../ui/motion";
import { tint } from "../ui/theme";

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
      class={`min-h-[48px] flex-1 items-center justify-center rounded-[12px] px-2 ${p.main ? "bg-primary" : "bg-secondary"} ${pressClass} ${off() || (answered() && answered() !== p.o.label) ? "opacity-50" : ""}`}
    >
      <Text class={`text-[16px] font-semibold ${p.main ? "text-primary-foreground" : "text-foreground"}`} style={{ numberOfLines: 1 }}>{p.name}</Text>
    </View>
  );
  return (
    <View accessibilityLabel="The agent asks" class="mx-3 mb-2 gap-2.5 rounded-[20px] border border-line bg-card px-4 pb-4 pt-3.5">
      <View class="flex-row items-center gap-1.5">
        <Icon name={PROMPT_KIND[kind()].icon} size={14} tint={tint(kind() === "question" || kind() === "plan" ? "primary" : "warning")} />
        <Text class="text-[13px] font-medium text-muted-foreground">{PROMPT_KIND[kind()].label}</Text>
      </View>
      <Text class="text-[16px] font-medium leading-[21px] text-foreground" style={{ numberOfLines: 6 }}>{lines()[0] ?? ""}</Text>
      <Scroll style={{ maxHeight: room() }} contentClass="gap-2.5" keyboardShouldPersistTaps="handled">
        <Each of={lines().slice(1)} key="index">
          {(l) => (
            <If when={l().startsWith("$ ")} else={<Text class="select-text text-[14px] leading-[21px] text-muted-foreground">{l()}</Text>}>
              <View class="gap-1 rounded-[10px] bg-well px-3 py-2">
                <Text class="select-text font-mono text-[13px] leading-[19px] text-foreground">{whole() ? l() : (shortCommand(l())?.head ?? l())}</Text>
                <If when={!whole() && shortCommand(l())}>
                  <View role="button" accessibilityLabel={`Show All ${shortCommand(l())!.lines} Lines`} onPress={() => whole.set(true)} class="min-h-[44px] justify-center active:opacity-60">
                    <Text class="text-[14px] font-medium text-primary-text">{`Show All ${shortCommand(l())!.lines} Lines`}</Text>
                  </View>
                </If>
              </View>
            </If>
          )}
        </Each>
        <If when={plan()}>
          <Scroll class="max-h-[240px] rounded-[10px] bg-well" contentClass="px-3 py-2">
            <Markdown text={plan() ?? ""} class="text-[15px] leading-[21px]" />
          </Scroll>
        </If>
        <If when={!approval()}>
          <View class="gap-1.5">
            <Each of={shown()} key={(o) => o.label}>
              {(o) => (
                <View>
                  <View
                    role="button"
                    accessibilityLabel={o().label}
                    accessibilityState={{ disabled: !!answered() || off(), selected: answered() === o().label || !!o().checked }}
                    onPress={() => choose(o())}
                    class={`min-h-[48px] flex-row items-center gap-3 rounded-[12px] px-3 ${answered() === o().label ? "bg-primary" : "bg-hover"} active:bg-pressed ${off() || (answered() && answered() !== o().label) ? "opacity-50" : ""}`}
                  >
                    <If when={card().submit} else={<Text class={`w-[22px] text-center text-[15px] font-medium ${answered() === o().label ? "text-primary-foreground" : "text-muted-foreground"}`} style={{ fontVariant: ["tabular-nums"] }}>{String(card().options.findIndex((x) => x.label === o().label) + 1)}</Text>}>
                      <View class={`h-[22px] w-[22px] items-center justify-center rounded-full ${o().checked ? "bg-primary" : "border border-input bg-field"}`}>
                        <If when={o().checked}>
                          <Icon name="check" size={13} weight={2.4} tint={tint("primary-foreground")} />
                        </If>
                      </View>
                    </If>
                    <View class="min-w-0 flex-1 py-2">
                      <Text class={`text-[16px] leading-[21px] ${answered() === o().label ? "text-primary-foreground" : "text-foreground"}`}>{o().label}</Text>
                      <If when={o().detail}>
                        <Text class={`text-[13px] leading-[18px] ${answered() === o().label ? "text-primary-foreground" : "text-muted-foreground"}`}>{o().detail}</Text>
                      </If>
                    </View>
                  </View>
                  <If when={typingRow() === o().label}>
                    <View class="mt-1.5 flex-row items-center gap-1">
                      <Input
                        accessibilityLabel="Your answer"
                        autoFocus
                        value={typed()}
                        onChange={(e) => typed.set(e.value)}
                        onSubmit={() => typed().trim() && void answer(o(), typed().trim())}
                        returnKeyType="send"
                        class="min-h-[44px] flex-1 rounded-[10px] bg-field border border-input px-3 text-[16px] text-foreground"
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
          <View class="flex-row gap-2">
            <Side o={approval()!.deny} name="Deny" />
            <If when={approval()!.always}>
              <Side o={approval()!.always!} name="Always" />
            </If>
            <Side o={approval()!.allow} name="Allow" main />
          </View>
          <If when={approval()!.scope}>
            <Text class="text-center text-[13px] leading-[18px] text-muted-foreground">{`Always: ${approval()!.scope!.replace(/^./, (c) => c.toLowerCase())}`}</Text>
          </If>
        </View>
      </If>
      <If when={card().submit}>
        <View role="button" accessibilityLabel={card().submit!.label} accessibilityState={{ disabled: off() || !!answered() }} onPress={() => void answer(card().submit!)} class={`min-h-[48px] items-center justify-center rounded-[12px] bg-primary ${pressClass} ${off() || answered() ? "opacity-50" : ""}`}>
          <Text class="text-[16px] font-semibold text-primary-foreground">{card().submit!.label}</Text>
        </View>
      </If>
    </View>
  );
}

/** After an answer: the next one that waits, so that several are cleared in one go. */
export function NextWaiting(props: { next: { id: string; title: string; ask: string }; more: number; onOpen: (id: string) => void }) {
  return (
    <View role="button" accessibilityLabel={`Next: ${props.next.title}, ${props.next.ask}`} onPress={() => props.onOpen(props.next.id)} class="mx-3 mb-2 min-h-[52px] flex-row items-center gap-3 rounded-[14px] border border-line bg-card px-4 py-2 active:bg-pressed">
      <View class="h-[8px] w-[8px] rounded-full bg-warning" />
      <View class="min-w-0 flex-1">
        <Text class="text-[16px] leading-[21px] text-foreground" style={{ numberOfLines: 1 }}>{props.next.title}</Text>
        <Text class="text-[13px] leading-[18px] text-warning-text" style={{ numberOfLines: 1 }}>{props.next.ask}</Text>
      </View>
      <Text class="text-[14px] text-muted-foreground">{props.more ? `Next of ${props.more + 1}` : "Next"}</Text>
      <Icon name="chevron-right" size={15} tint={tint("faint")} />
    </View>
  );
}
