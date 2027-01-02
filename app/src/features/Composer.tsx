// The message composer under the chat, and the card that answers a blocked CLI.
import { tr } from "../lib/i18n";
import { cleanup, computed, createMotion, effect, keymap, Scroll, signal, Text, untracked, View, type InputRef } from "nsh";
import { keyLabel, shortcutOf } from "../lib/commands";
import { modelItems, modelName, modelsOf } from "./ModelPicker";
import { Button as BaseButton, Input } from "nsh/base";
import { Menu, windowState } from "nsh/desktop";
import type { Agent, ChatItem, PromptCard as Card } from "../lib/core";
import { shownState,
  handOver,
  isManaged,
  takeBack,
  answeredIn,
  failedAttachments,
  pendingSendsOf,
  asWritten,
  inboxTarget,
  markDecision,
  replyQuoteOf,
  setReplyQuote,
  isDecisionRead,
  openDecisions,
  setInboxTarget,
  type InboxTarget,
  botThreads,
  threadKind,
  threadTitle,
  select,
  agentOffline,
  offlineText,
  offlineCue,
  capsOf,
  attachData,
  attachmentNames,
  attachmentsOf,
  agentById,
  chatOf,
  chooseFiles,
  isRemote,
  loadMachineLists,
  modesOn,
  toast,
  forgetCommand,
  attachPaths,
  composerFocusRequests,
  focusComposer,
  isListActive,
  draftOf,
  isMessageFocused,
  isNewWorkspaceOpen,
  isPaletteOpen,
  filesOf,
  interrupt,
  pressKeys,
  removeAttachment,
  restoreAttachments,
  resumeAgent,
  resumeAgentAt,
  sendMessage,
  cycleMode,
  cyclesMode,
  setMode,
  setEffort,
  planWaits,
  pickModel,
  queueText,
  isStopping,
  inFlightSendsOf,
  setGoal,
  setPlan,
  effortLabel,
  effortsFor,
  RUNNING_MODES,
  setMessageFocus,
  setDraft,
  slashCommandsOf,
  startSwarmFrom,
  swarmsOn,
  noSwarmsText,
  type SlashCommand,
  setViewMode,
  withAttachments,
} from "../store";
import { isBoardItem, leadsSwarm, swarmOf, swarmTask } from "../lib/swarms";
import { Button, IconButton, Kbd } from "../ui/Button";
import { Icon, ShepherdAvatar } from "../ui/Icon";
import { Checkbox } from "../ui/Checkbox";
import { ContextMeter, modelLabel } from "../ui/Meter";
import { Spinner } from "../ui/Status";
import { TodoStrip, todoStripShown } from "./Todos";
import { WHEEL_LINE, dur, iconPressClass, reduced, settle } from "../ui/motion";
import { fieldSurface } from "../ui/glass";
import { tint } from "../ui/theme";
import { PickDown } from "../ui/PickMenu";
import { matchFiles, matchParts, mentionAt, mentionText, threadQuery } from "../lib/mentions";
import { splitQuote, withQuote } from "../lib/quotes";
import { recommendedAnswer } from "../lib/decisions";
import { decides } from "../lib/report";
import { answering, answerSent, AsksStrip } from "./Report";
import { cancelOut, clearOut, engineSet, noteSent, originalOf, translateOut, translatesOut, translatingOut } from "../translate";
import { SendingNote, SendsIn } from "./Translation";
import { promptHistory, recallKeyApplies, recallStep } from "../lib/history";
import { isLargePaste, pasteFileName, pasteLabel } from "../lib/paste";
import { isLimitNotice, limitReset, windowReset } from "../lib/limits";
import { bindCommand } from "../lib/commands";
import { wakeText } from "../lib/when";
import { modeIcon } from "../lib/modeicons";
import { ASKS_PERMISSION, PROMPT_KIND, promptKind, proposedPlan, waitingTool } from "../lib/promptkind";
import { TextView } from "nsh/base";

/** The prompt card's command block: 124 pt before it scrolls, 88 pt in a window under 640 pt
 * tall so the options stay in view. */
const commandBlockHeight = () => ((windowState()?.contentBounds.size.height ?? 820) < 640 ? 88 : 124);
/** Text height the block shows before it scrolls (its height minus 12 pt of padding). */
const commandVisibleHeight = () => commandBlockHeight() - 12;
/** One row of command text (12 pt mono, 16 pt leading): screen rows, so wrapped lines count. */
const COMMAND_ROW_HEIGHT = 16;

/** Splits `a \`code\` b` into plain and code runs (an unpaired backtick stays plain). */
export function codeSpans(s: string): Array<{ text: string; code: boolean }> {
  const parts = s.split("`");
  if (parts.length % 2 === 0) return [{ text: s, code: false }];
  return parts.map((text, i) => ({ text, code: i % 2 === 1 })).filter((p) => p.text);
}

/** When each agent's last question was answered here: the next one takes no answer for a moment, so a
 * second press on "Yes" isn't its answer. */
const answeredAt = new Map<string, number>();
const PAUSE_MS = 700;

/** `beside`: in the pane beside Shepherd's chat, for one of its workers. Pressed only: a number typed
 * at Shepherd must never approve what a worker asks. */
export function PromptCard(props: { agent: Agent; card: Card | null | undefined; leaving?: boolean; beside?: boolean }) {
  // While Presence fades the card out it keeps showing the last card, inert.
  let lastCard: Card | null | undefined;
  const card = () => (props.card ? (lastCard = props.card) : props.leaving ? lastCard : null);
  // One answer per card: options go inert once pressed, until the CLI shows a new prompt.
  const cardWidth = signal(1000);
  const answered = signal(false);
  const chosen = signal<string | null>(null);
  /** The row taking a typed answer ("Type something else") while its field is open, and the text. */
  const typingRow = signal<string | null>(null);
  const typedAnswer = signal("");
  let answerField: InputRef | undefined;
  /** Ticks pressed here that the CLI hasn't redrawn yet (shown at once, then from the screen). */
  const toggled = signal<Record<string, boolean>>({});
  let lastToggleKey = "";
  // Long commands: which command blocks overflow, and which have been scrolled to their end.
  const readToEnd = signal<Record<number, boolean>>({});
  /** The measured text height of each command block; rows past the visible height overflow
   * (kept as heights so a window resize re-decides). */
  const heights = signal<Record<number, number>>({});
  const overflowRows = (i: number) => {
    const h = heights()[i] ?? 0;
    return h > commandVisibleHeight() + 1 ? Math.round(h / COMMAND_ROW_HEIGHT) : 0;
  };
  let answeredKey = "";
  // A new prompt (a different card, or the same one asked again after the card went away) is answerable.
  let hadCard = !!props.card;
  let lastKey = props.card ? JSON.stringify(props.card) : "";
  // The question and its options, without what else a redraw changes (a hint line, the selected row).
  const askedBy = (c: Card) => JSON.stringify([c.id, c.question, c.options.map((o) => o.label)]);
  let lastAsked = props.card ? askedBy(props.card) : "";
  effect(() => {
    const key = props.card ? JSON.stringify(props.card) : "";
    // The same card sent again (any update of the agent) keeps an answer being typed.
    const fresh = !!key && (!hadCard || (key !== lastKey && key !== answeredKey));
    // Agent updates re-send an unchanged card; only a different card resets what was scrolled.
    if (key && (!hadCard || key !== lastKey)) readToEnd.set({});
    const again = hadCard && !!props.card && askedBy(props.card) === lastAsked;
    if (props.card) lastAsked = askedBy(props.card);
    hadCard = !!key;
    if (key) lastKey = key;
    if (fresh) {
      answered.set(false);
      chosen.set(null);
      // (Only redrawn: an answer being typed stays.)
      if (!again) {
        typingRow.set(null);
        typedAnswer.set("");
      }
    }
    // The CLI redrew its checkboxes: what was ticked here is now on screen.
    // (A card missing for a moment, between reads of the screen, keeps them.)
    if (key && key !== lastToggleKey) toggled.set({});
    if (key) lastToggleKey = key;
  });
  const answer = (o: Card["options"][number], text?: string) => {
    if (answered() || props.leaving) return;
    answered.set(true);
    chosen.set(o.label);
    typingRow.set(null);
    answeredKey = JSON.stringify(props.card);
    answeredAt.set(props.agent.id, Date.now());
    pressKeys(props.agent.id, o.keys, o.label, text, card()).then((r) => {
      // The keys never reached the CLI: let the user try again.
      if (r === undefined) {
        answered.set(false);
        chosen.set(null);
        answeredKey = "";
      }
    });
  };
  // Its machine away: the keys couldn't reach the CLI.
  const inert = () => answered() || fresh() || !!props.leaving || agentOffline(props.agent);
  // A question that comes right after an answer waits a moment (see answeredAt); beside another chat,
  // where a worker's next one comes in the last one's place, every new one does.
  const fresh = signal(false);
  // (By its words: the same question drawn again, a new card each time, doesn't end the pause.)
  const question = computed(() => props.card?.question);
  let asked = untracked(question);
  effect(() => {
    const q = question();
    if (!q) return;
    const wait = Math.max(props.beside && q !== asked ? PAUSE_MS : 0, (answeredAt.get(untracked(() => props.agent.id)) ?? 0) + PAUSE_MS - Date.now());
    asked = q;
    if (wait <= 0) return;
    fresh.set(true);
    const t = setTimeout(() => fresh.set(false), wait);
    return () => (clearTimeout(t), fresh.set(false));
  });
  // A multi-select question: the numbers tick options, and the submit row sends them.
  const multi = () => !!card()?.submit;
  const isChecked = (o: Card["options"][number]) => (o.label in toggled() ? toggled()[o.label]! : !!o.checked);
  const toggle = (o: Card["options"][number]) => {
    if (inert()) return;
    toggled.set({ ...toggled(), [o.label]: !isChecked(o) });
    void pressKeys(props.agent.id, o.keys, o.label, undefined, card()).then((r) => {
      // The keys never reached the CLI: the tick goes back to what its screen shows.
      if (r === undefined) {
        const t = { ...toggled() };
        delete t[o.label];
        toggled.set(t);
      }
    });
  };
  // A row that takes a typed answer opens its field; the keys go with the text, on Return.
  const choose = (o: Card["options"][number]) => {
    if (multi()) return toggle(o);
    if (o.input) {
      if (inert()) return;
      typingRow.set(o.label);
      setTimeout(() => answerField?.focus(), 0);
      return;
    }
    answer(o);
  };
  const sendTyped = (o: Card["options"][number]) => {
    const text = typedAnswer().trim();
    if (text) answer(o, text);
  };
  // Escape closes the field (back to the options), rather than cancelling the question.
  effect(() => {
    if (!typingRow()) return;
    return keymap.bind({ escape: () => typingRow.set(null) }, { when: "always" });
  });
  const inTerminal = () => {
    if (props.beside) select(props.agent.id);
    setViewMode(props.agent.id, "terminal");
  };
  const submit = () => {
    const s = card()?.submit;
    if (s) answer({ label: s.label, keys: s.keys });
  };
  /** In the chat its text lines up with the answers' (after their padding); the pane has no room to spare. */
  const inset = () => (props.beside ? "" : "ml-2.5");
  // Paragraphs: the question, then context (Codex: "Reason: …") and "$ command" blocks.
  const questionLines = () => (card()?.question ?? "").split("\n\n").filter(Boolean);
  const detailLines = () => questionLines().slice(1).filter((l) => !l.startsWith("$ "));
  const commandLines = () => questionLines().slice(1).filter((l) => l.startsWith("$ "));
  // What it asks about, from the tool it waits on; a plan shows as a document.
  const tool = () => waitingTool(chatOf(props.agent.id));
  const kind = () => (card()?.submit ? "question" : promptKind(card()?.question ?? props.agent.statusMsg ?? "", tool()));
  // Claude Code's waits on its ExitPlanMode call; Codex's and Antigravity's plan came before the question.
  const plan = () => (kind() !== "plan" ? undefined : tool()?.name === "ExitPlanMode" ? tool()?.detail : proposedPlan(chatOf(props.agent.id)));
  // 1–9 choose an option while the card shows: also from the message field (which keeps its focus
  // after a send) while it is empty, since a CLI with a menu open takes no message anyway. Typed
  // text keeps its digits, and so does every other field (⌘K, Find, New Agent, a commit message).
  const typing = () => draftOf(props.agent.id).length > 0;
  const fromField = () => isMessageFocused() && !typing() && !isPaletteOpen() && !isNewWorkspaceOpen();
  effect(() => {
    const c = props.card;
    if (!c || inert() || props.beside) return;
    return keymap.bind(Object.fromEntries(c.options.slice(0, 9).map((o, i) => [String(i + 1), () => choose(o)])), { when: fromField() ? "always" : "notEditing" });
  });
  return (
    <View
      class="w-full gap-2.5 rounded-[14px] border border-border bg-card px-4 py-3.5 shadow-md"
      onLayout={(e) => cardWidth.set(Math.round(e.bounds.size.width))}
      role="group"
      accessibilityLabel={tr("The agent is waiting for you")}
    >
      {/* The question and its context read as one group; commands get their own block below. */}
      <View class="gap-1">
        <View class={`${inset()} flex-row items-center gap-1`}>
          {/* The one coloured cue: a request for permission; questions and plans stay muted. */}
          <Icon name={PROMPT_KIND[kind()].icon} size={11} tint={tint(ASKS_PERMISSION.has(kind()) ? "warning" : "muted-foreground")} />
          <Text class="text-[11px] font-medium text-muted-foreground">{tr(PROMPT_KIND[kind()].label)}</Text>
        </View>
        <View class={`${inset()} flex-row items-center gap-2`}>
          <Text class="flex-1 text-[13px] font-semibold text-foreground" style={{ numberOfLines: 3 }}>
            {questionLines()[0] || props.agent.statusMsg || tr("Waiting for your answer")}
          </Text>
        </View>
        <Each of={detailLines()} key="index">
          {(line) => (
            <Text class={`${inset()} text-[12px] leading-[16px] text-muted-foreground`} style={{ numberOfLines: 4 }}>
              {line()}
            </Text>
          )}
        </Each>
      </View>
      {/* A proposed plan reads as a document, in a well that scrolls. */}
      <If when={plan()}>
        <Scroll wheelLineHeight={WHEEL_LINE} class={`${inset()} max-h-[240px] rounded-[8px] border border-line bg-well`} contentClass="px-3.5 py-3">
          <TextView
            markdown={plan() ?? ""}
            selectable
            classes={markdownClasses("text-[13px] leading-[19px]", { compact: true })}
          />
        </Scroll>
      </If>
      {/* Everything that will run stays reachable: no clamp; a long command scrolls, its last
          visible line is cut through so it reads as partial, and a caption says how long it is. */}
      <Each of={commandLines()} key="index">
        {(line, index) => {
          return (
            <View class="gap-1">
              <Scroll wheelLineHeight={WHEEL_LINE}
                testID={`prompt-command-${index()}`}
                class={`${inset()} rounded-[6px] bg-foreground/5`}
                style={{ maxHeight: commandBlockHeight() }}
                contentClass="px-2.5 py-1.5"
                onScroll={(e) => {
                  if (e.offset.y + e.size.height >= e.contentSize.height - 2 && !readToEnd()[index()])
                    readToEnd.set({ ...readToEnd(), [index()]: true });
                }}
              >
                <Text
                  class="select-text font-mono text-[12px] leading-[16px] text-foreground"
                  onLayout={(e) => {
                    // Measured, so long lines that wrap count too.
                    const h = Math.round(e.bounds.size.height);
                    if (heights()[index()] !== h) heights.set({ ...heights(), [index()]: h });
                  }}
                >
                  {line()}
                </Text>
              </Scroll>
              <If when={overflowRows(index()) && !readToEnd()[index()]}>
                <Text class={`${inset()} text-[11px] text-muted-foreground`}>{tr("%{n} lines · scroll to see all", { n: overflowRows(index()) })}</Text>
              </If>
            </View>
          );
        }}
      </Each>
      <If
        when={card() && card()!.options.length > 0}
        else={
          answered() ? (
            <View class="flex-row items-center gap-2">
              <Spinner size={12} />
              <Text class="flex-1 text-[12px] text-muted-foreground">{tr("Answer sent. Waiting for %{name}…", { name: props.agent.providerLabel })}</Text>
            </View>
          ) : (
          <View class="flex-row items-center gap-2">
            <Text class="flex-1 text-[12px] text-muted-foreground">{tr("This prompt is easiest to answer in the terminal.")}</Text>
            <Button label={tr("Open Terminal")} icon="terminal" size="small" onPress={inTerminal} />
          </View>
          )
        }
      >
        <View class={props.beside ? "gap-1.5" : "gap-1"}>
          <Each of={card()?.options ?? []} key={(o) => o.label}>
            {(option, index) => (
              <If
                when={typingRow() !== option().label || inert()}
                else={
                  <View class="flex-row items-center gap-2.5 rounded-[8px] border border-transparent bg-selection px-2.5 py-[5px]">
                    <If when={!props.beside}>
                      <Kbd>{String(index() + 1)}</Kbd>
                    </If>
                    <Input
                      ref={(r: InputRef) => (answerField = r)}
                      value={typedAnswer()}
                      onChange={({ value }) => typedAnswer.set(value)}
                      onSubmit={() => sendTyped(option())}
                      submitBehavior="submit"
                      autoFocus
                      placeholder={tr("Type your answer")}
                      accessibilityLabel={`Your answer (${option().label})`}
                      class="flex-1 text-[13px] leading-[18px] text-foreground"
                    />
                    <IconButton icon="close" label="Back to the Options (Escape)" tone="muted" size="small" onPress={() => typingRow.set(null)} />
                    <IconButton icon="send" label="Send Answer" size="small" disabled={!typedAnswer().trim()} onPress={() => sendTyped(option())} />
                  </View>
                }
              >
              <BaseButton
                onPress={() => choose(option())}
                disabled={inert()}
                role={multi() ? "checkbox" : undefined}
                accessibilityLabel={option().label}
                accessibilityState={multi() ? { checked: isChecked(option()) } : undefined}
                class={`flex-row items-center gap-2.5 rounded-[8px] px-2.5 py-[7px] border transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-ring ${
                  // Beside another chat no number answers it, so an answer looks like what it is: a button.
                  props.beside ? "border-border" : "border-transparent"
                } ${
                  !multi() && (chosen() ? chosen() === option().label : option().selected && !props.beside) ? "bg-selection" : ""
                } ${inert() ? (multi() || chosen() === option().label ? "" : "opacity-50") : "hover:bg-hover active:bg-pressed"}`}
              >
                <If when={!props.beside}>
                  <Kbd>{String(index() + 1)}</Kbd>
                </If>
                <If when={multi()}>
                  <Checkbox on={isChecked(option())} />
                </If>
                <View class="flex-1">
                  <Text class="text-[13px] text-foreground" style={{ numberOfLines: 2 }}>
                    {/* The CLI's own key hint ("(y)", "(esc)") repeats the number and Cancel. */}
                    <Each of={codeSpans(option().label.replace(/\s*\((?:y|n|esc|enter)\)$/i, ""))} key="index">
                      {(span) => <Text class={span().code ? "font-mono text-[12px]" : ""}>{span().text}</Text>}
                    </Each>
                  </Text>
                  <If when={option().detail}>
                    <Text class="text-[11px] text-muted-foreground" style={{ numberOfLines: 2 }}>
                      {option().detail}
                    </Text>
                  </If>
                </View>
              </BaseButton>
              </If>
            )}
          </Each>
        </View>
        <View class={`flex-row items-center gap-2 pt-0.5 ${props.beside ? "" : "pl-2.5"}`}>
          <If
            when={answered()}
            else={
              <Text class="flex-1 text-[11px] text-muted-foreground">
                {props.beside || (cardWidth() < 420 && !multi()) ? "" : `${multi() ? `Press 1–${Math.min(9, card()?.options.length ?? 1)} to tick, then ${card()?.submit?.label}` : `Press 1–${Math.min(9, card()?.options.length ?? 1)} to choose`}${typing() ? " (once the message field is empty)" : ""}`}
              </Text>
            }
          >
            <View class="flex-1 flex-row items-center gap-1.5">
              <Spinner size={11} />
              <Text class="text-[11px] text-muted-foreground">{tr("Answer sent. Waiting for %{name}…", { name: props.agent.providerLabel })}</Text>
            </View>
          </If>
          <BaseButton
            onPress={() => {
              // Answered as a cancel: the card dims at once, and a second press sends no second Escape.
              if (inert()) return;
              answered.set(true);
              chosen.set(null);
              answeredKey = JSON.stringify(props.card);
              answeredAt.set(props.agent.id, Date.now());
              void pressKeys(props.agent.id, ["esc"], undefined, undefined, card()).then((r) => {
                if (r === undefined) {
                  answered.set(false);
                  answeredKey = "";
                }
              });
            }}
            disabled={inert()}
            accessibilityLabel={tr("Cancel the prompt")}
            class="flex-row items-center gap-1 rounded-[6px] px-1.5 py-0.5 hover:bg-hover focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-50"
          >
            <Text class="text-[11px] text-muted-foreground">{tr("Cancel")}</Text>
          </BaseButton>
          <BaseButton
            onPress={inTerminal}
            accessibilityLabel={tr("Answer in terminal")}
            class="flex-row items-center gap-1 rounded-[6px] px-1.5 py-0.5 hover:bg-hover focus-visible:outline-2 focus-visible:outline-ring"
          >
            <Icon name="terminal" size={12} tint={tint("muted-foreground")} />
            <If when={cardWidth() >= 300}>
              <Text class="text-[11px] text-muted-foreground">{tr("Answer in terminal")}</Text>
            </If>
          </BaseButton>
          <If when={multi()}>
            <Button label={card()?.submit?.label ?? "Submit"} variant="prominent" size="small" disabled={inert()} onPress={submit} />
          </If>
        </View>
      </If>
    </View>
  );
}

/** The commands a draft like "/com" suggests: none once it has a space (an argument) or a
 * second slash (a path), else
 * names starting with the typed text, then names containing it; at most `max`. */
export function matchSlash(draft: string, commands: readonly SlashCommand[], max = 6): SlashCommand[] {
  if (!draft.startsWith("/") || /\s/.test(draft)) return [];
  const q = draft.slice(1).toLowerCase();
  // A path ("/usr/local/…") is not a command.
  if (q.includes("/")) return [];
  const starts = commands.filter((c) => c.name.toLowerCase().startsWith(q));
  const inside = q ? commands.filter((c) => !c.name.toLowerCase().startsWith(q) && c.name.toLowerCase().includes(q)) : [];
  const out = [...starts, ...inside].slice(0, max);
  // Typed out in full: nothing left to suggest.
  return out.length === 1 && out[0].name.toLowerCase() === q ? [] : out;
}

/** The files over the composer while an "@" mention is typed: the name, then its folder muted. */
function FileList(props: { items: string[]; query: string; selected: number; onPick: (f: string) => void }) {
  return (
    <View role="listbox" accessibilityLabel="Files" class="gap-[1px] border-b border-line px-1.5 py-1.5">
      <Each of={props.items} key={(f) => f}>
        {(f, i) => {
          const name = () => f().slice(f().lastIndexOf("/") + 1);
          const dir = () => f().slice(0, Math.max(0, f().lastIndexOf("/")));
          const on = () => i() === props.selected;
          return (
            <BaseButton
              role="option"
              focusable={false}
              accessibilityLabel={f()}
              accessibilityState={{ selected: on() }}
              onPress={() => props.onPick(f())}
              class={`h-[28px] flex-row items-center gap-2 rounded-[7px] px-2.5 ${on() ? "bg-primary" : "hover:bg-hover"}`}
            >
              <Icon name="doc" size={13} tint={on() ? tint("primary-foreground") : tint("muted-foreground")} />
              {/* What matched in bold, as Open Quickly shows it. */}
              <View class="shrink flex-row">
                <Each of={matchParts(name(), props.query)} key={(_, k) => String(k)}>
                  {(part) => (
                    <Text class={`text-[13px] ${part().hit ? "font-semibold" : ""} ${on() ? "text-primary-foreground" : "text-foreground"}`} style={{ numberOfLines: 1 }}>
                      {part().text}
                    </Text>
                  )}
                </Each>
              </View>
              <Text class={`flex-1 text-[12px] ${on() ? "text-primary-foreground/80" : "text-muted-foreground"}`} style={{ numberOfLines: 1 }}>
                {dir()}
              </Text>
            </BaseButton>
          );
        }}
      </Each>
    </View>
  );
}

/** In place of the field while Shepherd manages the agent: who has it, and Take Over. */
function ManagedBar(props: { agent: Agent }) {
  return (
    <View class="min-h-[52px] flex-row items-center gap-2.5 px-3.5 py-2.5" accessibilityLabel="Shepherd manages this agent">
      <ShepherdAvatar size={22} quiet />
      <View class="min-w-0 flex-1">
        <Text class="text-[13px] font-medium text-foreground">Shepherd manages this agent</Text>
        <Text class="text-[12px] text-muted-foreground" style={{ numberOfLines: 1 }}>It follows the work and reports to you. Take over to write to it yourself.</Text>
      </View>
      <Button label="Take Over" size="small" onPress={() => takeBack(props.agent.id, true)} />
    </View>
  );
}

/** Shepherd's other threads over the composer while "#" is typed in one of them. `sends`: the message goes to
 * the one picked; else it is named in it. */
function ThreadList(props: { items: Agent[]; selected: number; sends: boolean; onPick: (t: Agent) => void }) {
  return (
    <View role="listbox" accessibilityLabel="Threads" class="gap-[1px] border-b border-line px-1.5 py-1.5">
      <Text class="px-2.5 pb-0.5 pt-1 text-[11px] text-faint">{tr(props.sends ? "Send to" : "Mention")}</Text>
      <Each of={props.items} key={(t) => t.id}>
        {(t, i) => {
          const on = () => i() === props.selected;
          const kind = () => threadKind(t());
          return (
            <BaseButton
              role="option"
              focusable={false}
              accessibilityLabel={`${props.sends ? "Send to" : "Mention"} ${threadTitle(t())}`}
              accessibilityState={{ selected: on() }}
              onPress={() => props.onPick(t())}
              class={`h-[28px] flex-row items-center gap-2 rounded-[7px] px-2.5 ${on() ? "bg-primary" : "hover:bg-hover"}`}
            >
              <Icon name={kind() === "general" ? "tray" : kind() === "project" ? "hash" : "chat"} size={13} tint={on() ? tint("primary-foreground") : tint("muted-foreground")} />
              <Text class={`min-w-0 shrink text-[13px] ${on() ? "text-primary-foreground" : "text-foreground"}`} style={{ numberOfLines: 1 }}>
                {threadTitle(t())}
              </Text>
              {/* The main chat goes by another name in a message. */}
              <If when={kind() === "general" && !props.sends}>
                <Text class={`text-[12px] ${on() ? "text-primary-foreground" : "text-faint"}`}>#main</Text>
              </If>
              <View class="flex-1" />
            </BaseButton>
          );
        }}
      </Each>
    </View>
  );
}

/** The suggestions over the composer while a slash command is typed. */
function SlashList(props: { items: SlashCommand[]; selected: number; onPick: (c: SlashCommand) => void; onForget: (c: SlashCommand) => void }) {
  // One name column for the rows shown, so the descriptions line up (12 pt mono ≈ 7.3 pt a character).
  const nameWidth = () => Math.min(300, Math.ceil(Math.max(...props.items.map((c) => c.name.length + 1)) * 7.3) + 4);
  return (
    <View role="listbox" accessibilityLabel="Commands" class="gap-[1px] border-b border-line px-1.5 py-1.5">
      <Each of={props.items} key={(c) => c.name}>
        {(c, i) => (
          <BaseButton
            role="option"
            focusable={false}
            accessibilityLabel={`/${c().name}${c().description ? `, ${c().description}` : ""}`}
            accessibilityState={{ selected: i() === props.selected }}
            onPress={() => props.onPick(c())}
            onContextMenu={(e: { pagePosition: { x: number; y: number } }) =>
              c().kind === "recent" && Menu.popup([{ label: `Forget /${c().name}`, onSelect: () => props.onForget(c()) }], e.pagePosition)
            }
            class={`h-[28px] flex-row items-center gap-3 rounded-[7px] px-2.5 ${i() === props.selected ? "bg-primary" : "hover:bg-hover"}`}
          >
            <Text class={`font-mono text-[12px] ${i() === props.selected ? "text-primary-foreground" : "text-foreground"}`} style={{ width: nameWidth(), numberOfLines: 1 }}>
              {`/${c().name}`}
            </Text>
            <Text class={`flex-1 text-[12px] ${i() === props.selected ? "text-primary-foreground/80" : "text-muted-foreground"}`} style={{ numberOfLines: 1 }}>
              {c().description}
            </Text>
            <If when={c().kind !== "builtin"}>
              <Text class={`text-[11px] ${i() === props.selected ? "text-primary-foreground/70" : "text-faint"}`}>{c().kind === "skill" ? "Skill" : c().kind === "recent" ? "Recent" : "Custom"}</Text>
            </If>
          </BaseButton>
        )}
      </Each>
    </View>
  );
}

const SWARM_COMMAND: SlashCommand = { name: "swarm", description: "Several agents on one task, talking on a shared board", kind: "builtin" };

export function Composer(props: { agent: Agent; dimmed?: boolean }) {
  let input: InputRef | undefined;
  const draft = () => draftOf(props.agent.id);
  const busy = () => props.agent.state === "working" || props.agent.state === "starting";
  // What shows: a turn that just ended still "working" a moment, so its strip and placeholder
  // don't go and come back when the next turn starts at once (see `shownState`).
  const shownBusy = computed(() => {
    const st = shownState(props.agent);
    return st === "working" || st === "starting";
  });
  // A model chosen mid-turn is the CLI's next turn's: the note goes once this one ends.
  effect(() => {
    if (!busy() && untrackedModelAfter(props.agent.id)) modelAfter.set(without(modelAfter(), props.agent.id));
  });
  const files = () => attachmentsOf(props.agent.id);
  const uploading = () => files().some((f) => !f.path);
  // Its machine is out of reach: nothing can be sent until it is back (the draft waits).
  const offline = () => agentOffline(props.agent);
  const hasContent = () => draft().trim().length > 0 || files().length > 0;
  const footerWidth = signal(1000);
  /** No room for every label: the ones a glyph says are glyphs alone. */
  const narrow = () => footerWidth() < 680;
  /** Beside a pane in a small window: the model keeps its name, the rest are glyphs (Hand Over is in the ⋯ menu). */
  const tiny = () => footerWidth() < 420;
  /** The same with the translate button in the row: the others move closer. */
  const tight = () => tiny() && engineSet();
  const translating = () => !!translatingOut(props.agent.id);
  const canSend = () => hasContent() && !uploading() && !offline() && !translating();
  // Stop only while nothing waits to be sent: an upload in progress keeps it a (disabled) Send.
  const showStop = () => busy() && !hasContent() && !offline();
  /** The message being translated stays: Shepherd took the agent, or its machine went. */
  const tellHeld = (a: Agent) =>
    void toast(isManaged(a.id) ? `Not sent to ${a.title}: Shepherd has it now. Take over to send your message.` : `Not sent to ${a.title}: its machine is offline. Your message is still in its field.`, "info");
  /** "/swarm <task>": this agent coordinates a swarm on it. Until it has started, the message stays. */
  const sendSwarm = async (id: string, typed: string, task: string, original: boolean) => {
    const a = agentById(id);
    if (!a) return;
    if (a.role) return void toast("Start a swarm from a coding agent's chat, or with New Swarm…", "info");
    if (!swarmsOn(a.machine)) return void toast(noSwarmsText(a.machine), "info");
    if (!task) return void toast("Say what the swarm should do: /swarm <task>", "info");
    if (busy()) return void toast("Wait until this turn ends, then start the swarm.", "info");
    let words = task, sentIn: string | undefined;
    if (!original && translatesOut(id, task)) {
      const said = await translateOut(id, task, () => attachmentsOf(id).every((f) => f.path), typed);
      const now = agentById(id);
      if (!said || draftOf(id).trim() !== typed || !now) return;
      // As the message then goes: it may be at work, Shepherd's, or away by now.
      if (isManaged(id) || agentOffline(now)) return tellHeld(now);
      if (now.state === "working" || now.state === "blocked") return void toast("Not started: it works again. Start the swarm when this turn ends.", "info");
      words = said.text;
      sentIn = said.to;
    }
    const sent = attachmentsOf(id).filter((f) => f.path);
    clearOut(id);
    const { text, images } = withAttachments(words, sent);
    setDraft(id, "");
    for (const f of sent) removeAttachment(id, f.key);
    noteSent(id, words, sentIn ? task : undefined, sentIn);
    if ((await startSwarmFrom(id, text, images)) !== undefined) return;
    const now = draftOf(id);
    setDraft(id, now ? `${typed}\n${now}` : typed);
    restoreAttachments(id, sent);
  };
  /** `original`: as typed, though this session's messages are translated (this one's translation failed). */
  const send = async (original = false) => {
    if (!canSend()) return;
    // The composer stays mounted across agents: a failed send goes back to the agent it was for.
    const id = props.agent.id;
    const typed = draft().trim();
    const task = props.agent.provider === "shell" ? undefined : swarmTask(typed);
    if (task !== undefined) return void sendSwarm(id, typed, task, original);
    const inbox = isInbox();
    const asked = targetOf(id, inbox);
    const offs = targetOffs, lostFiles = failedAttachments(id);
    const title = agentById(id)?.title || "the agent";
    let words = typed;
    let sentIn: string | undefined;
    if (!original && props.agent.provider !== "shell" && translatesOut(id, typed)) {
      // It waits in the field, locked, until its translation is here; one that fails stays there.
      const said = await translateOut(id, typed, () => attachmentsOf(id).every((f) => f.path));
      // (Cancelled, failed, or the draft was taken away meanwhile: nothing to send.)
      if (!said || draftOf(id).trim() !== typed) return;
      // The agent isn't the one it was: the message stays where it is, and the user is told.
      const now = agentById(id);
      if (!now) return void toast(`Not sent to ${title}: it was archived. Undo the archive to get your message back.`, "info");
      if (isManaged(id) || agentOffline(now)) return tellHeld(now);
      if (failedAttachments(id) !== lostFiles) return void toast("Not sent: a file couldn't be attached. Your message is still in the field.", "error");
      if (asked && targetOffs === offs && !agentById(asked.id)) {
        if (inbox) setInboxTarget(null);
        return void toast(`Not sent: ${asked.title} was archived. Your message is still in the field.`, "info");
      }
      words = said.text;
      sentIn = said.to;
    }
    // Its files as they show now: they can be changed while it is translated. Whom it answers is who
    // it was written for (picked with "#" in a Shepherd thread: that thread), unless the user took
    // that off meanwhile: then as it shows now. One only picked meanwhile is for the next message.
    const after = targetOf(id, inbox);
    const to = targetOffs !== offs ? after : after && asked;
    const another = !!after && (after.id !== to?.id || after.quote !== to?.quote || after.bubble !== to?.bubble);
    const sent = attachmentsOf(id).filter((f) => f.path);
    clearOut(id);
    // A reply to a bubble carries what it answers, as a quote above the text.
    const { text, images } = withAttachments(withQuote(to?.quote, words), sent);
    setDraft(id, "");
    for (const f of sent) removeAttachment(id, f.key);
    if (to && !another && inbox) setInboxTarget(null);
    else if (to && !another) setReplyQuote(id, undefined);
    // In the Inbox, an answer clears the decision it answers.
    const thread = to?.id ?? id;
    const question = agentById(thread)?.role === "bot" ? answering(thread, text) : undefined;
    const answered = question ? answerSent(thread, question, text) : undefined;
    if (!question && inbox && decides(words)) answeredIn(thread, to?.decision);
    noteSent(to?.id ?? id, words, sentIn ? typed : undefined, sentIn);
    const r = await sendMessage(to?.id ?? id, text, images);
    answered?.(r !== undefined);
    if (r !== undefined && to && to.id !== id) toast(`Sent to ${to.title}`, "info", { label: "Open", run: () => select(to.id) });
    if (r === undefined) {
      if (to?.decision && !answered) markDecision(to.decision, false);
      // (Whichever agent shows now: the Inbox's target, or the thread's own.)
      const newer = inbox ? inboxTarget() : null;
      if (to && to.id !== id && newer && (newer.id !== to.id || newer.quote !== to.quote)) {
        // Another reply was begun meanwhile: this one waits in its own thread, not mixed into it.
        const kept = draftOf(to.id).trim();
        setReplyQuote(to.id, to.quote);
        setDraft(to.id, kept ? `${typed}\n${kept}` : typed);
        restoreAttachments(to.id, sent);
        return void toast(`Your reply to ${to.title} wasn't sent. It is in that thread's message field.`, "error", { label: "Open", run: () => select(to.id) });
      }
      // To the Inbox itself, and a reply was begun since: its bubble keeps this one, with Retry.
      if (!to && newer && pendingSendsOf(id).some((p) => p.failed && p.text === text)) return;
      if (inbox) setInboxTarget(to);
      else if (to) setReplyQuote(id, to.quote);
      const now = draftOf(id);
      setDraft(id, now ? `${typed}\n${now}` : typed);
      restoreAttachments(id, sent);
    }
  };
  // The send / stop glyph swaps by shrinking out and growing in.
  const glyph = createMotion();
  let lastStop: boolean | undefined;
  effect(() => {
    const stop = showStop();
    if (lastStop !== undefined && lastStop !== stop && !reduced()) {
      glyph.play({ keyframes: { scale: [0.4, 1], opacity: [0, 1] }, duration: dur.fast, easing: settle });
    }
    lastStop = stop;
  });
  bindCommand("focusComposer", focusComposer);
  const focused = signal(false);
  // Gone while focused (archiving swaps the view) with no blur reported: the field isn't focused anymore.
  cleanup(() => focused() && setMessageFocus(false));
  // While an input method composes (pinyin, kana), ↑ ↓ choose its candidates: hands off.
  const composing = signal(false);
  // Slash commands: suggestions while "/name" is typed; ↑↓ move, Tab or Return complete, Esc hides.
  // Shepherd's own command first, where a swarm can start.
  // (Not where one is refused: a worker's chat, or a coordinator's before its swarm is finished.)
  const inSwarm = () => !!props.agent.swarm && (!leadsSwarm(props.agent) || swarmOf(props.agent)?.status !== "done");
  const commands = () => {
    const own = slashCommandsOf(props.agent.id);
    return props.agent.role || props.agent.provider === "shell" || !swarmsOn(props.agent.machine) || inSwarm() ? own : [SWARM_COMMAND, ...own.filter((c) => c.name !== SWARM_COMMAND.name)];
  };
  const slashSel = signal(0);
  const slashHidden = signal<string | null>(null);
  const suggestions = () => (slashHidden() === draft() ? [] : matchSlash(draft(), draft().startsWith("/") ? commands() : []));
  effect(() => {
    suggestions().length;
    draft();
    slashSel.set(0);
  });
  // Shepherd's Inbox: "#" (or "@") at the start of its draft lists the other threads; the one
  // picked is where the message goes, shown as a chip over the field. Further on in it, and anywhere in another
  // of Shepherd's threads, the one picked is named in the message ("#app"): Shepherd asks it, or passes work on.
  const isInbox = () => props.agent.role === "bot" && threadKind(props.agent) === "general";
  const locked = () => isManaged(props.agent.id);
  // Kept in the store: a bubble's Reply in the Inbox sets it too.
  // In a thread's own chat: only a reply taken back to edit, which keeps what it answers.
  let targetOffs = 0;
  const target = { set: (t: InboxTarget | null) => (t || targetOffs++, isInbox() ? setInboxTarget(t) : setReplyQuote(props.agent.id, t?.quote)) };
  const targetOf = (id: string, inbox: boolean): InboxTarget | null => {
    if (inbox) return inboxTarget();
    const quote = replyQuoteOf(id);
    const a = agentById(id);
    return quote && a ? { id, title: threadKind(a) === "project" ? `#${a.thread?.project ?? a.title}` : threadTitle(a), quote } : null;
  };
  const targetNow = () => targetOf(props.agent.id, isInbox());
  // While its message is translated, Escape takes it back: it stays in the field, not sent.
  effect(() => {
    if (!focused() || !translating()) return;
    return keymap.bind({ escape: () => cancelOut(props.agent.id) }, { when: "always" });
  });
  // Handed to Shepherd, or its machine gone, while it is translated: it stays in the field.
  effect(() => {
    const id = props.agent.id;
    if (!translating() || !(locked() || offline())) return;
    untracked(() => {
      cancelOut(id);
      tellHeld(props.agent);
    });
  });
  // A press on a row may take the focus from the field first: the list stays for it while the pointer is there.
  const overList = signal(false);
  // (Nor may the pointer have moved since the list came: it stays a moment.)
  const lately = signal(false);
  let lateTimer: ReturnType<typeof setTimeout> | undefined;
  effect(() => {
    if (focused()) return void (clearTimeout(lateTimer), lately.set(true));
    lateTimer = setTimeout(() => lately.set(false), 250);
  });
  cleanup(() => clearTimeout(lateTimer));
  const listing = () => focused() || lately() || overList();
  const threadSuggestions = () => {
    if (props.agent.role !== "bot" || slashHidden() === draft()) return [];
    const m = threadQuery(draft());
    if (!m) return [];
    const q = m.query.toLowerCase();
    // Written out in full: it is named, and Return sends.
    if (q && !(isInbox() && m.start === 0) && botThreads().some((t) => t.id !== props.agent.id && calledIn(t).toLowerCase() === q)) return [];
    return botThreads()
      .filter((t) => t.id !== props.agent.id && (threadKind(t) === "general" && !!q && "main".startsWith(q)) || t.id !== props.agent.id && (!q || threadTitle(t).toLowerCase().includes(q) || (t.thread?.project ?? "").includes(q)))
      .slice(0, 8);
  };
  /** What a thread is called in a message, after the "#". */
  const calledIn = (t: Agent) => (threadKind(t) === "project" ? (t.thread?.project ?? t.title) : threadKind(t) === "general" ? "main" : threadTitle(t));
  /** At the start of a message in the main chat: that is where it goes. */
  const sendsTo = () => isInbox() && threadQuery(draft())?.start === 0;
  const completeThread = (t: Agent) => {
    const m = threadQuery(draft());
    if (m && !sendsTo()) {
      const name = calledIn(t);
      setDraft(props.agent.id, `${draft().slice(0, m.start)}#${/\s/.test(name) ? `"${name}"` : name} `);
      return void input?.focus();
    }
    target.set({ id: t.id, title: threadKind(t) === "project" ? `#${t.thread?.project ?? t.title}` : threadTitle(t) });
    setDraft(props.agent.id, "");
    input?.focus();
  };
  const complete = (c: SlashCommand) => {
    setDraft(props.agent.id, `/${c.name} `);
    input?.focus();
  };
  // File mentions: "@query" at the end of the draft lists the project's files, the same way.
  const fileSuggestions = () => {
    // "@" lists threads in Shepherd's chats, not the bot folder's files.
    if (slashHidden() === draft() || props.agent.provider === "shell" || props.agent.role === "bot" || suggestions().length) return [];
    const m = mentionAt(draft());
    return m ? matchFiles(m.query, filesOf(props.agent.id) ?? []) : [];
  };
  effect(() => {
    fileSuggestions().length;
    threadSuggestions().length;
    slashSel.set(0);
  });
  const completeFile = (f: string) => {
    const m = mentionAt(draft());
    if (!m) return;
    setDraft(props.agent.id, `${draft().slice(0, m.start)}${mentionText(props.agent.provider, f)} `);
    input?.focus();
  };
  // The answer the last message itself recommends ("Option A"), offered in the empty field: Tab
  // puts it there, and nothing goes until Return.
  const offered = () => (draft() || offline() || shownBusy() || locked() || attachmentsOf(props.agent.id).length ? undefined : advice()?.split("\n")[1]);
  /** The message and its answer ("<thread>:<item>\nOption A"). */
  const advice = computed(() => {
    const t = targetNow();
    // A reply to one of the Inbox's bubbles answers that one ("<thread>:<item>").
    const id = t?.id ?? props.agent.id;
    const items = chatOf(id);
    const item = t?.bubble ? items.find((it) => `${t.id}:${it.id}` === t.bubble) : t && !t.quote ? undefined : items.at(-1);
    if (item?.kind !== "assistant" || isDecisionRead(`${id}:${item.id}`)) return undefined;
    // In the Inbox, another thread may wait for an answer as well: then only a reply says to which.
    if (!t && isInbox() && Object.entries(openDecisions()).some(([k, v]) => k !== id && v.length)) return undefined;
    const answer = recommendedAnswer(item.text);
    return answer && `${id}:${item.id}\n${answer}`;
  });
  // (One that only just came isn't the one Tab was pressed for.)
  let advisedAt = 0;
  effect(() => {
    advice();
    advisedAt = Date.now();
  });
  effect(() => {
    const answer = offered();
    if (!focused() || composing() || !answer) return;
    return keymap.bind({ tab: () => Date.now() - advisedAt > 350 && (setDraft(props.agent.id, answer), input?.focus()) }, { when: "always" });
  });
  // Only while this composer has the focus and no input method composes.
  effect(() => {
    if (!focused() || composing()) return;
    const items = suggestions();
    const files = fileSuggestions();
    const threads = threadSuggestions();
    const n = items.length || files.length || threads.length;
    if (!n) return;
    const pick = () => (items.length ? complete(items[slashSel()]) : files.length ? completeFile(files[slashSel()]) : completeThread(threads[slashSel()]));
    return keymap.bind(
      {
        up: () => slashSel.set((slashSel() - 1 + n) % n),
        down: () => slashSel.set((slashSel() + 1) % n),
        tab: pick,
        escape: () => slashHidden.set(draft()),
      },
      { when: "always" },
    );
  });
  // ↑ in an empty composer brings back the last prompt, and ↑ again the one before; ↓ comes forward,
  // past the newest to an empty draft. Bound only while the composer has the focus and the draft is
  // empty or still the recalled prompt, so ↑ and ↓ move the caret everywhere else.
  const caret = signal({ start: 0, end: 0 });
  const recall = signal<{ id: string; at: number } | null>(null);
  // The user's prompts as one string, so a streamed reply leaves the history as it was.
  const userTexts = computed(() => chatOf(props.agent.id).flatMap((i) => (i.kind === "user" && !isBoardItem(i) ? [asWritten(props.agent.role === "bot" ? splitQuote(i.text, !!i.images || !!i.imagePaths?.length).text : i.text, originalOf(props.agent.id, i.id))] : [])).join("\u0000"));
  const history = computed(() => promptHistory(userTexts().split("\u0000")));
  effect(() => {
    if (!focused() || composing() || translating() || suggestions().length || fileSuggestions().length || threadSuggestions().length) return;
    const d = draft();
    const r = recall();
    if (d !== "" && !(r && r.id === props.agent.id)) return;
    const hist = history();
    const at = r && r.id === props.agent.id && hist[hist.length - 1 - r.at] === d ? r.at : null;
    if (d !== "" && at === null) return;
    const go = (dir: "up" | "down") => {
      const next = recallStep(hist.length, at, dir);
      if (next === undefined) return;
      const text = next === null ? "" : hist[hist.length - 1 - next];
      recall.set(next === null ? null : { id: props.agent.id, at: next });
      setDraft(props.agent.id, text);
      caret.set({ start: text.length, end: text.length });
    };
    const keys: Record<string, () => void> = {};
    if (recallStep(hist.length, at, "up") !== undefined && recallKeyApplies(d, caret(), "up")) keys.up = () => go("up");
    if (at !== null && recallKeyApplies(d, caret(), "down")) keys.down = () => go("down");
    if (!Object.keys(keys).length) return;
    return keymap.bind(keys, { when: "always" });
  });
  const submit = () => {
    const items = suggestions();
    const files = fileSuggestions();
    const threads = threadSuggestions();
    if (items.length) complete(items[slashSel()]);
    else if (files.length) completeFile(files[slashSel()]);
    else if (threads.length) completeThread(threads[slashSel()]);
    else void send();
  };
  // The goal's field, open from the target button or Edit; another agent's composer starts closed.
  // Another machine's CLIs list their own models, efforts and modes.
  effect(() => {
    if (isRemote(props.agent) && !offline()) loadMachineLists(props.agent.machine!);
  });
  const goalOpen = signal(false);
  let goalOf = props.agent.id;
  effect(() => {
    if (props.agent.id !== goalOf) goalOpen.set(false);
    goalOf = props.agent.id;
  });
  // A closed achieved goal is forgotten once a goal is live again, so the same text achieved
  // later shows its banner.
  effect(() => {
    const g = props.agent.goal;
    const id = props.agent.id;
    if (g?.status !== "achieved" && untracked(() => id in hiddenAchieved())) hiddenAchieved.set(without(untracked(hiddenAchieved), id));
  });
  // Return or Tab from the sidebar list, ⌘L, or anything else that asks.
  let lastRequest = composerFocusRequests();
  effect(() => {
    const n = composerFocusRequests();
    if (n !== lastRequest) input?.focus();
    lastRequest = n;
  });
  return (
    <View class={`w-full transition-opacity duration-200 ${props.dimmed ? "opacity-60" : "opacity-100"}`}>
      <View class={`overflow-hidden ${fieldSurface()}`}>
      <AsksStrip thread={props.agent.id} />
      {/* As in Alma, the running step sits on the composer's top edge, part of the same box. */}
      <If when={shownBusy()}>
        <RunningStrip agent={props.agent} />
      </If>
      <If when={!shownBusy() && (props.agent.resumeAtMs || limitResetOf(props.agent.id))}>
        <LimitStrip agent={props.agent} />
      </If>
      <If when={props.agent.asleep && props.agent.state === "ended"}>
        <SnoozedStrip />
      </If>
      <If when={todoStripShown(props.agent)}>
        <TodoStrip agent={props.agent} />
      </If>
      <If when={goalOpen() || goalShown(props.agent)}>
        <GoalStrip
          agent={props.agent}
          editing={goalOpen()}
          onEdit={() => goalOpen.set(true)}
          onClose={() => {
            goalOpen.set(false);
            input?.focus();
          }}
        />
      </If>
      {/* Shepherd's (handed over, or a worker it dispatched): no field, only Take Over. */}
      <If when={!locked()} else={<ManagedBar agent={props.agent} />}>
      <View onMouseEnter={() => overList.set(true)} onMouseLeave={() => overList.set(false)}>
      <If when={listing() && suggestions().length > 0}>
        <SlashList items={suggestions()} selected={slashSel()} onPick={complete} onForget={(c) => forgetCommand(props.agent.id, c.name)} />
      </If>
      <If when={listing() && fileSuggestions().length > 0}>
        <FileList items={fileSuggestions()} query={mentionAt(draft())?.query ?? ""} selected={slashSel()} onPick={completeFile} />
      </If>
      <If when={listing() && threadSuggestions().length > 0}>
        <ThreadList items={threadSuggestions()} sends={sendsTo()} selected={slashSel()} onPick={completeThread} />
      </If>
      </View>
      {/* A reply: whose message it answers, and what that said, as its bubble will show it. */}
      <If when={targetNow()?.quote}>
        <View class="flex-row items-center gap-2 pl-4 pr-2.5 pt-3">
          <View class="min-w-0 flex-1 gap-0.5 border-l-2 border-primary/60 pl-2.5" accessible accessibilityLabel={`Replying to ${targetNow()?.title}: ${targetNow()?.quote}`}>
            <Text class="text-[12px] text-muted-foreground" style={{ numberOfLines: 1 }}>
              Replying to <Text class="text-[12px] font-medium text-primary">{targetNow()?.title ?? ""}</Text>
            </Text>
            <Text class="text-[12px] text-muted-foreground" style={{ numberOfLines: 1 }}>{targetNow()?.quote ?? ""}</Text>
          </View>
          <IconButton icon="close" label="Cancel Reply" size="small" tone="muted" onPress={() => (target.set(null), input?.focus())} />
        </View>
      </If>
      <If when={targetNow() && !targetNow()!.quote}>
        <View class="flex-row items-center gap-1.5 px-3.5 pt-2.5">
          <Text class="text-[12px] text-muted-foreground">To</Text>
          <View class="h-[22px] min-w-0 shrink flex-row items-center gap-1 rounded-full bg-selection pl-2.5 pr-1" accessible accessibilityLabel={`Sends to ${targetNow()!.title}`}>
            <Text class="shrink-0 text-[12px] font-medium text-primary" style={{ numberOfLines: 1 }}>{targetNow()!.title}</Text>
            <IconButton icon="close" label="Send Here Instead" size="small" tone="muted" onPress={() => (target.set(null), input?.focus())} />
          </View>
        </View>
      </If>
      <SendingNote id={props.agent.id} draft={draft()} onOriginal={() => {
          if (uploading()) return toast("Wait for the files to finish attaching", "info");
          cancelOut(props.agent.id);
          void send(true);
        }} />
      <AttachmentChips id={props.agent.id} />
      <Input
          readonly={translating()}
          ref={(r) => (input = r)}
          value={draft()}
          onChange={({ value }) => setDraft(props.agent.id, value)}
          onSubmit={submit}
          onFocus={() => {
            focused.set(true);
            setMessageFocus(true);
          }}
          onBlur={() => {
            focused.set(false);
            setMessageFocus(false);
          }}
          onSelectionChange={(s) => caret.set(s)}
          onCompositionChange={(e) => composing.set(e.composing)}
          pasteBehavior="report"
          onPaste={(e) => {
            // Files become attachments; only plain text goes into the message.
            for (const f of e.files) attachData(props.agent.id, f);
            attachPaths(props.agent.id, e.uris);
            if (e.files.length || e.uris.length || !e.text) return;
            if (isLargePaste(e.text)) {
              const id = props.agent.id;
              const text = e.text;
              const key = attachData(id, new File([text], pasteFileName(text), { type: "text/plain" }), pasteLabel(text));
              toast("Attached the paste as a text file", "info", {
                label: "Paste as Text",
                run: () => {
                  removeAttachment(id, key);
                  // At the caret while this composer still shows that agent; else onto that agent's own draft.
                  if (props.agent.id === id && input) {
                    input.focus();
                    input.insertText(text);
                  } else setDraft(id, draftOf(id) + text);
                },
              });
            } else input?.insertText(e.text);
          }}
          multiline
          submitBehavior="submit"
          autoFocus={!isListActive()}
          placeholder={offline() ? offlineText(props.agent) : offered() ? tr("%{text} · Tab to use it", { text: offered()! }) : targetNow() ? tr("Message %{name}", { name: targetNow()!.title }) : shownBusy() ? tr("Queue a message for %{name}", { name: props.agent.role === "bot" ? "Shepherd" : props.agent.providerLabel }) : isInbox() ? tr("Message Shepherd · # sends to a thread") : props.agent.role === "bot" ? tr(botThreads().length > 1 ? "Message Shepherd · # mentions a thread" : "Message Shepherd about %{name}", { name: threadKind(props.agent) === "project" ? `#${props.agent.thread?.project ?? props.agent.title}` : props.agent.title }) : tr("Message %{name}", { name: props.agent.providerLabel })}
          accessibilityLabel="Message"
          class="max-h-[200px] min-h-[44px] px-3.5 pb-1 pt-3 text-[14px] leading-[20px] text-foreground"
        />
      <If when={busy() && modelAfter()[props.agent.id]}>
        <Text class="px-3.5 pb-0.5 text-[12px] leading-[16px] text-muted-foreground">{`Switches to ${modelAfter()[props.agent.id]!.label} after this turn`}</Text>
      </If>
      {/* The footer, as in Alma: what runs it on the left, how full it is and send on the right. */}
      <View class="h-[36px] flex-row items-center gap-2 pl-1.5 pr-1.5" onLayout={(e) => footerWidth.set(Math.round(e.bounds.size.width))}>
        {/* What runs it gives way in a narrow window; the meter and Send keep their place. */}
        <View class={`min-w-0 flex-1 flex-row items-center overflow-hidden ${tight() ? "gap-1" : "gap-2"}`}>
        {/* The Open panel picks this Mac's files: a remote agent takes them dropped or pasted. */}
        <If when={capsOf(props.agent.id).pickers}>
          <IconButton
            icon="paperclip"
            label="Attach Files"
            size="small"
            tone="muted"
            onPress={async () => {
              const id = props.agent.id;
              const paths = await chooseFiles();
              attachPaths(id, paths.map((p) => "file://" + p.split("/").map(encodeURIComponent).join("/")));
              input?.focus();
            }}
          />
        </If>
        <If when={hasGoals(props.agent)}>
          <IconButton
            icon="target"
            label="Goal"
            a11y={props.agent.goal ? `Goal: ${GOAL_STATUS[props.agent.goal.status]}` : "Add a Goal"}
            size="small"
            tone={props.agent.goal?.status === "active" ? "accent" : "muted"}
            selected={goalOpen()}
            disabled={offline()}
            onPress={() => {
              // An achieved goal makes way for the next one.
              if (props.agent.goal?.status === "achieved") hideAchieved(props.agent);
              goalOpen.set(!goalOpen());
            }}
          />
        </If>
        <If when={props.agent.provider !== "shell"}>
          <PickDown label={modelText(props.agent)} a11y={`Model: ${modelText(props.agent)}. Change`} items={() => offlineInert(offline(), (snoozed(props.agent) ? inertItems(modelMenu(props.agent)) : modelMenu(props.agent)))} searchLabel={tr("Filter models")} />
        </If>
        <If when={hasEffort(props.agent)}>
          <PickDown
            keep
            icon="bars"
            label={tiny() ? "" : props.agent.fast ? `${effortText(props.agent)} · Fast` : effortText(props.agent)}
            a11y={`Reasoning effort: ${effortText(props.agent)}${props.agent.fast ? ", fast mode" : ""}. Change`}
            tooltip={tiny() ? `Reasoning effort: ${effortText(props.agent)}` : "Reasoning effort"}
            items={() => offlineInert(offline(), effortMenu(props.agent))}
          />
        </If>
        <If when={props.agent.provider !== "shell" && modesOn(props.agent.machine, props.agent.provider)}>
          <PickDown
            icon={modeIcon(props.agent.provider, props.agent.modeLabel)}
            // (No room for a word of it: its glyph says it.)
            label={footerWidth() < 600 ? "" : modeText(props.agent)}
            tooltip={footerWidth() < 600 ? modeText(props.agent) : undefined}
            a11y={`${modeText(props.agent)}. Change`}
            items={() => offlineInert(offline(), modeMenu(props.agent))}
          />
        </If>
        {/* Hand it over to Shepherd ("托管"), or see that it is: writing to it takes it back. */}
        <If when={!props.agent.role && props.agent.provider !== "shell" && !tiny()}>
          <View
            role="button"
            focusable
            accessibilityLabel="Hand Over to Shepherd"
            tooltip={tip("Shepherd follows it as one of its workers and reports to you; the field locks until you take over")}
            onPress={() => void handOver(props.agent.id)}
            class="h-[24px] flex-row items-center gap-1 rounded-full px-2 hover:bg-hover active:bg-pressed focus-visible:outline-2 focus-visible:outline-ring"
          >
            <ShepherdAvatar size={15} quiet />
            <If when={!narrow()}>
              <Text class="text-[12px] text-muted-foreground">Hand Over</Text>
            </If>
          </View>
        </If>
        </View>
        {/* Whether this session's messages are translated before they go, and into what. Never cut off: while it is
            on, this is where it says so and is turned off. */}
        <If when={props.agent.provider !== "shell"}>
          <SendsIn id={props.agent.id} draft={draft()} short={narrow()} onChange={() => input?.focus()} />
        </If>
        <If when={props.agent.usage}>
          <View class="shrink-0">
            <ContextMeter usage={props.agent.usage!} brief={tight()} />
          </View>
        </If>
        <BaseButton
          onPress={() => (showStop() ? interrupt(props.agent.id) : send())}
          disabled={!showStop() && !canSend()}
          accessibilityLabel={offline() ? "Send: machine offline" : showStop() ? (isStopping(props.agent.id) ? "Stopping" : "Stop") : hasContent() && uploading() ? "Uploading attachments…" : "Send"}
          tooltip={tip(offline() ? offlineText(props.agent) : undefined)}
          class={`h-[26px] w-[26px] shrink-0 items-center justify-center rounded-full ${showStop() || canSend() ? "bg-foreground" : "bg-selection"} ${iconPressClass} focus-visible:outline-2 focus-visible:outline-ring`}
        >
          <View style={glyph.style}>
            <If
              when={!(showStop() && isStopping(props.agent.id))}
              else={<Spinner size={12} role="background" />}
            >
              <Icon
                name={showStop() ? "stop" : "send"}
                size={showStop() ? 11 : 13}
                weight={2.2}
                tint={showStop() || canSend() ? tint("background") : tint("faint")}
              />
            </If>
          </View>
        </BaseButton>
      </View>
      </If>
      </View>
    </View>
  );
}

/** A footer menu while its machine is out of reach: shown, but nothing in it can be chosen. */
function offlineInert(offline: boolean, items: any[]): any[] {
  return offline ? inertItems(items) : items;
}
const inertItems = (items: any[]): any[] => items.map((it) => (it && it.type !== "separator" ? { ...it, disabled: true } : it));

/** The model it runs. Pi's replies name it without its provider, which two providers may share:
 * the label the core keeps says whose it is. */
function runsModel(a: Pick<Agent, "model" | "usage" | "provider">): string | undefined {
  const said = a.usage?.model;
  return a.provider === "pi" && said && a.model?.endsWith(`/${said}`) ? a.model : (said ?? a.model);
}

/** The model in the footer: one chosen since the last reply (/model), else what the CLI last
 * answered with, else what it was started with. */
export function modelText(a: Pick<Agent, "model" | "usage" | "modelChoice" | "machine"> & { provider?: Agent["provider"] }): string {
  const p = a.provider === "codex" || a.provider === "pi" || a.provider === "agy" ? a.provider : "claude";
  const c = a.modelChoice;
  if (c) return (c.id && modelName(p, c.id, a.machine)) || c.label;
  if (p === "claude") return modelLabel(a.usage?.model) ?? modelLabel(a.model) ?? "Default model";
  // The others: the name their model list gives it (Pi's replies name the model without its provider).
  const id = runsModel(a as Agent);
  const listed = id ? modelsOf(p, a.machine).find((m) => m.id === id || m.id.endsWith(`/${id}`)) : undefined;
  return listed?.label ?? modelLabel(id) ?? "Default model";
}

function modeText(a: Agent): string {
  const set = modesOn(a.machine, a.provider);
  const mode = a.modeLabel ?? `Default ${(set?.label ?? "mode").toLowerCase()}`;
  // Codex's Plan mode sits beside its access level: shown, so a planning agent reads as one.
  return a.provider === "codex" && a.plan ? `${mode} · Plan` : mode;
}

/** Opens the agent's terminal with a hint: where a CLI's own picker does the rest. */
function inTerminal(a: Agent, hint: string, command?: string) {
  if (command) void sendMessage(a.id, command);
  setViewMode(a.id, "terminal");
  toast(hint, "hint");
}

/** A model chosen while a turn runs, by agent: shown until the turn ends. */
const modelAfter = signal<Record<string, { id: string; label: string }>>({});
/** Noted while it is sent; not sent, it isn't promised. */
function noteModelAfter(a: Agent, model: string, label: string, sent: Promise<unknown>) {
  const next = { id: model, label };
  modelAfter.set({ ...untracked(modelAfter), [a.id]: next });
  void sent.then((r) => r === undefined && untrackedModelAfter(a.id) === next && modelAfter.set(without(untracked(modelAfter), a.id)));
}
const untrackedModelAfter = (id: string) => untracked(() => modelAfter()[id]);
const without = <T,>(r: Record<string, T>, id: string) => {
  const { [id]: _, ...rest } = r;
  return rest;
};

/** Claude Code switches models by name mid-session (/model); the others pick in their own menu. */
export function modelMenu(a: Agent) {
  const current = (a.modelChoice?.id ?? runsModel(a) ?? "").toLowerCase();
  if (a.provider === "claude") {
    // The models Claude Code lists (its aliases, your model picker); the one it runs checked.
    const listed = modelsOf("claude", a.machine);
    // Picked in Claude Code's own /model menu, the choice has a name only ("Set model to DeepSeek
    // V4.1 Flash"): the entry of that name, as the pill shows it (the started model is old news).
    const named = a.modelChoice && !a.modelChoice.id ? a.modelChoice.label.toLowerCase() : undefined;
    const now = named
      ? listed.find((m) => m.label.split(" · ")[0]!.trim().toLowerCase() === named)?.id
      : (listed.find((m) => m.id.toLowerCase() === current)?.id ?? listed.find((m) => m.group === "Claude" && current.includes(m.id))?.id);
    const items = modelItems("claude", now, (m) => {
      if (!m) return;
      if (a.state === "working" || a.state === "starting") {
        noteModelAfter(a, m, modelName("claude", m, a.machine) ?? m, sendMessage(a.id, `/model ${m}`));
      } else void pickModel(a.id, m, modelName("claude", m, a.machine) ?? m);
    }, () => inTerminal(a, "Choose a model in Claude Code's menu.", "/model"), a.machine);
    // Its first row is "Default": a running session has a model already, so that row goes.
    return items.slice(items[1]?.type === "separator" ? 2 : 1);
  }
  if (a.provider === "shell") return [{ label: "A terminal has no model", disabled: true }];
  // Codex ("/model <slug>"), Pi ("/model provider/model") and Antigravity switch at once by name. The
  // first two don't take it mid-turn, so a pick then waits in the queue for the turn's end;
  // Antigravity takes it, for the next turn.
  const p = a.provider;
  const listed = modelsOf(p, a.machine);
  const now = listed.find((m) => m.id.toLowerCase() === current)?.id ?? (current ? listed.find((m) => m.id.toLowerCase().endsWith(`/${current}`))?.id : undefined);
  const terminal = () => inTerminal(a, `Choose a model in ${a.providerLabel}'s menu.`, "/model");
  if (!listed.length)
    return [
      { label: modelText(a), checked: true, disabled: true },
      { type: "separator" as const },
      { label: "Choose in Terminal…", onSelect: terminal },
    ];
  const items = modelItems(p, now, (m) => {
    if (!m) return;
    const label = modelName(p, m, a.machine) ?? m;
    // (While its plan waits, Antigravity takes it at once: plan with one, build with another.)
    if (!planWaits(a) && (a.state === "working" || a.state === "starting" || a.state === "blocked")) {
      noteModelAfter(a, m, label, p === "agy" && a.state === "working" ? sendMessage(a.id, `/model ${m}`) : queueText(a.id, `/model ${m}`));
    } else void pickModel(a.id, m, label);
  }, terminal, a.machine);
  return [...items.slice(items[1]?.type === "separator" ? 2 : 1), ...(p === "agy" ? [{ type: "separator" as const }, KEPT] : [])];
}
/** Claude Code (its effort) and Antigravity keep what is picked as the user's own default. */
const KEPT = { label: "Also used for new sessions.", disabled: true };

/** Snoozed by Shepherd: its terminal is gone until a message wakes it. */
const snoozed = (a: Agent) => !!a.asleep && a.state === "ended";

/** All but Pi take an effort level (Pi's thinking is its mode), and goals. */
const hasEffort = (a: Agent) => a.provider === "claude" || a.provider === "codex" || a.provider === "agy";
const hasGoals = hasEffort;

/** The effort in the footer: the level its screen or launch names, else "Effort". */
export function effortText(a: Agent): string {
  if (!a.effort) return "Default effort";
  return effortsFor(a.provider, "", a.machine).find((o) => o.id === a.effort)?.label ?? effortLabel(a.effort);
}

/** Claude Code switches effort by /effort (and keeps it as its default: the menu says so); Codex
 * picks it after the model in its own /model menu; Antigravity has /effort, with the model's levels. */
export function effortMenu(a: Agent): any[] {
  const sep = { type: "separator" as const };
  if (a.provider === "claude")
    return [
      { label: "Reasoning effort", disabled: true },
      ...effortsFor("claude", "", a.machine).map((o) => ({
        label: o.label,
        checked: o.id === a.effort,
        // Snoozed: its CLI is stopped, and nothing reaches it until a message wakes it.
        disabled: !!a.prompt || snoozed(a),
        onSelect: () => o.id !== a.effort && void setEffort(a.id, o.id),
      })),
      // Claude Code's /fast is for Opus models only.
      ...(/opus/i.test(a.modelChoice?.id ?? a.usage?.model ?? a.model ?? "")
        ? [sep, { label: "Fast Mode…", icon: "bolt", disabled: snoozed(a), onSelect: () => inTerminal(a, "Turn fast mode on or off in Claude Code's panel.", "/fast") }]
        : []),
      sep,
      KEPT,
    ];
  if (a.provider === "codex" || a.provider === "agy") {
    // The levels the model it runs lists; Codex's picked with "/model <slug> --reasoning=<level>".
    // (Antigravity picked another for its next turn: that one's.)
    const next = a.provider === "agy" && a.state === "working" ? modelAfter()[a.id]?.id : undefined;
    const model = next ?? a.modelChoice?.id ?? a.usage?.model ?? a.model ?? "";
    const levels = effortsFor(a.provider, model, a.machine);
    return [
      { label: "Reasoning effort", disabled: true },
      ...(levels.length
        ? [
            ...(a.effort ? [] : [{ label: "Model default", checked: true, disabled: true }]),
            ...levels.map((o) => ({
              label: o.label,
              checked: o.id === a.effort,
              disabled: !!a.prompt || snoozed(a),
              onSelect: () => o.id !== a.effort && void setEffort(a.id, o.id),
            })),
          ]
        : [{ label: a.effort ? effortText(a) : "Model default", checked: true, disabled: true }]),
      ...(a.fast ? [{ label: "Fast mode", icon: "bolt", checked: true, disabled: true }] : []),
      ...(a.provider === "codex"
        ? [sep, { label: "Change in Terminal…", icon: "terminal", disabled: snoozed(a), onSelect: () => inTerminal(a, "Choose the effort after the model in Codex's menu.", "/model") }]
        : levels.length
          ? [sep, KEPT]
          : []),
    ];
  }
  return [];
}

/** The start modes, the current one checked; a running CLI changes them in its own terminal. */
/** Codex's access levels as its /permissions sets them (core CODEX_ACCESS), by their labels. */
const CODEX_ACCESS_LEVELS = ["Read Only", "Ask for approval", "Approve for me", "Full Access"];

export function modeMenu(a: Agent): any[] {
  const set = modesOn(a.machine, a.provider);
  const hint =
    a.provider === "claude" || a.provider === "agy"
      ? ["Press ⇧⇥ in the terminal to cycle the mode.", undefined]
      : a.provider === "codex"
        ? ["Choose the access level in Codex's menu.", "/permissions"]
        : ["Press ⇧⇥ in the terminal to cycle the thinking level.", undefined];
  const current = a.modeLabel ?? `Default ${(set?.label ?? "mode").toLowerCase()}`;
  // Claude Code, Antigravity and Pi: pick one (the core steps ⇧⇥ to it, or sends Pi's /thinking); Codex: one of
  // its access levels. The one it's on stays listed even if it's not among them (Default access).
  // Codex: its access levels, set by /permissions <profile> (the core waits for the turn's end).
  const names = cyclesMode(a) ? RUNNING_MODES[a.provider] ?? [] : a.provider === "codex" && a.state !== "ended" ? CODEX_ACCESS_LEVELS : [];
  const list = names.includes(current) || !names.length ? names : [current, ...names];
  // Antigravity started to always proceed stays so until its next start.
  const fixed = a.provider === "agy" && current === "Always proceed";
  return [
    { label: set?.label ?? "Mode", disabled: true },
    ...(list.length
      ? list.map((m) => ({ label: m, icon: modeIcon(a.provider, m), checked: m === current, disabled: !!a.prompt || snoozed(a) || (fixed && m !== current), onSelect: () => m !== current && void setMode(a.id, m) }))
      : [{ label: current, icon: modeIcon(a.provider, current), checked: true, onSelect: () => {} }]),
    { type: "separator" as const },
    // Codex's Plan mode sits beside its access level, toggled in place.
    ...(a.provider === "codex" && a.state !== "ended"
      ? [{ label: "Plan Mode", icon: modeIcon("codex", "plan"), checked: !!a.plan, disabled: !!a.prompt, onSelect: () => void setPlan(a.id, !a.plan) }, { type: "separator" as const }]
      : []),
    fixed
      ? { label: "Set when it started. Start a new agent for another mode.", disabled: true }
      : { label: "Change in Terminal…", icon: "terminal", disabled: snoozed(a), onSelect: () => inTerminal(a, hint[0]!, hint[1]) },
  ];
}

const GOAL_STATUS = { active: "Active", paused: "Paused", achieved: "Achieved" } as const;
/** Achieved goals closed here, by agent (its text): they stay hidden until another one comes. */
const hiddenAchieved = signal<Record<string, string>>({});
const hideAchieved = (a: Agent) => a.goal && hiddenAchieved.set({ ...hiddenAchieved(), [a.id]: a.goal.text });
/** A goal is a banner while it's there; an achieved one until it's closed. */
const goalShown = (a: Agent) => !!a.goal && !(a.goal.status === "achieved" && hiddenAchieved()[a.id] === a.goal.text);
/** One line, as the core sends it on. */
const goalLine = (s: string) => s.replace(/\s+/g, " ").trim();

/** A goal that couldn't be set, for the field that opens again (another one: the first closed). */
let goalRetry: { id: string; text: string } | undefined;

/** On the composer's top edge: the agent's goal and what to do with it, or a field to set one. */
function GoalStrip(props: { agent: Agent; editing: boolean; onEdit: () => void; onClose: () => void }) {
  const goal = () => (goalShown(props.agent) ? props.agent.goal : undefined);
  const live = () => goal() && goal()!.status !== "achieved";
  // Edit opens the field on the goal's text; a new goal starts empty.
  const text = signal("");
  let field: InputRef | undefined;
  // Each time the field opens (or the composer moves to another agent while open): this agent's
  // live goal to edit, else empty. Never a goal left from another agent.
  effect(() => {
    if (!props.editing) return;
    const id = props.agent.id;
    const again = goalRetry?.id === id ? goalRetry.text : undefined;
    if (again !== undefined) goalRetry = undefined;
    untracked(() => text.set(again ?? (live() ? goal()!.text : "")));
    setTimeout(() => field?.focus(), 0);
  });
  effect(() => {
    if (!props.editing) return;
    return keymap.bind({ escape: props.onClose }, { when: "always" });
  });
  // The core takes up to 4,000 characters.
  const ready = () => !!goalLine(text()) && goalLine(text()).length <= 4000 && !asking();
  // Closes at once (the goal shows set); on an error it opens again with the text to try again.
  const submit = async () => {
    if (!ready()) return;
    const typed = goalLine(text());
    const id = props.agent.id;
    props.onClose();
    // undefined: it failed (null: another change was still going, nothing to redo).
    if ((await setGoal(id, "set", typed)) !== undefined) return;
    goalRetry = { id, text: typed };
    props.onEdit();
  };
  // A question waits in the CLI: /goal would be typed into it. Or its machine is away.
  const asking = () => !!props.agent.prompt || agentOffline(props.agent);
  return (
    <View class="min-h-[34px] flex-row items-center gap-2 border-b border-line bg-well py-1 pl-3.5 pr-1.5" role="group" accessibilityLabel="The agent's goal" accessibilityLiveRegion="polite">
      <Icon
        name={goal()?.status === "achieved" && !props.editing ? "check" : "target"}
        size={12}
        tint={tint(goal()?.status === "active" && !props.editing ? "primary" : "muted-foreground")}
      />
      <If
        when={props.editing}
        else={
          <>
            <Text class="text-[12px] font-medium text-foreground">{`Goal · ${goal() ? GOAL_STATUS[goal()!.status] : ""}`}</Text>
            <Text class="min-w-0 flex-1 text-[12px] text-muted-foreground" style={{ numberOfLines: 1 }} tooltip={tip(goal()?.text)}>
              {goal()?.text ?? ""}
            </Text>
            <If
              when={live()}
              else={<IconButton icon="close" label="Close" tone="muted" size="small" onPress={() => hideAchieved(props.agent)} />}
            >
              <If when={props.agent.provider === "codex" && goal()?.status === "active"}>
                <Button label="Pause" size="small" disabled={asking()} onPress={() => void setGoal(props.agent.id, "pause")} />
              </If>
              <If when={props.agent.provider === "codex" && goal()?.status === "paused"}>
                <Button label="Resume" size="small" disabled={asking()} onPress={() => void setGoal(props.agent.id, "resume")} />
              </If>
              <Button label="Edit" size="small" disabled={asking()} onPress={props.onEdit} />
              <Button label="Clear" size="small" disabled={asking()} onPress={() => void setGoal(props.agent.id, "clear")} />
            </If>
          </>
        }
      >
        <Input
          ref={(r: InputRef) => (field = r)}
          value={text()}
          onChange={({ value }) => text.set(value)}
          onSubmit={submit}
          submitBehavior="submit"
          placeholder="When is the work done?"
          accessibilityLabel="Goal"
          class="min-w-0 flex-1 text-[12px] leading-[18px] text-foreground"
        />
        <Button label="Set Goal" size="small" variant="prominent" disabled={!ready()} tooltip={props.agent.prompt ? "Answer the question first" : "The agent keeps going until it is done"} onPress={submit} />
        <IconButton icon="close" label="Close (Escape)" tone="muted" size="small" onPress={props.onClose} />
      </If>
    </View>
  );
}

export { elapsed } from "../lib/format";
import { elapsed } from "../lib/format";
import { markdownClasses } from "../ui/markdown";
import { tip } from "../ui/Tip";

/** As in Alma, above the composer while a turn runs: the step that runs now, for how long, and Stop. */
/** When the usage limit the agent's latest reply reports resets: only from what it said since your last message. */
/** Now, each minute: a reset that passes takes its strip away. */
const limitNow = signal(Date.now());
setInterval(() => limitNow.set(Date.now()), 60_000);
function limitResetOf(id: string): number | null {
  const items = chatOf(id);
  for (let i = items.length - 1; i >= 0 && i >= items.length - 8; i--) {
    const it = items[i];
    if (it.kind === "user") return null;
    if (it.kind === "assistant" || it.kind === "system") {
      // Read against when it was said: a reset that has passed offers nothing.
      const said = it.ts ? new Date(it.ts) : new Date();
      if (!isLimitNotice(it.text)) continue;
      // Codex says when its windows reset (exactly): that, over the time its notice words.
      const at = windowReset(agentById(id)?.usage?.limits) ?? limitReset(it.text, Number.isNaN(said.getTime()) ? new Date() : said);
      if (at) return at > limitNow() ? at : null;
    }
  }
  return null;
}

/** On the composer's top edge while Shepherd has the agent's CLI stopped: a message wakes it. */
function SnoozedStrip() {
  return (
    <View class="min-h-[30px] flex-row items-center gap-2 border-b border-line bg-well py-1 pl-3.5 pr-3" accessible accessibilityLabel="Snoozed. Send a message to wake it.">
      <Icon name="leaf" size={11} tint={tint("success")} />
      <Text class="flex-1 text-[12px] text-muted-foreground" style={{ numberOfLines: 1 }}>
        Snoozed · send a message to wake it
      </Text>
    </View>
  );
}

/** On the composer's top edge after a usage limit: when it resets, and continuing then. */
function LimitStrip(props: { agent: Agent }) {
  const at = () => props.agent.resumeAtMs ?? limitResetOf(props.agent.id);
  const time = () => (at() ? wakeText(at()!) : "");
  return (
    <View class="min-h-[34px] flex-row items-center gap-2 border-b border-line bg-well py-1 pl-3.5 pr-1.5" accessibilityLiveRegion="polite">
      <Icon name="clock" size={11} tint={tint("muted-foreground")} />
      <Text class="flex-1 text-[12px] text-muted-foreground" style={{ numberOfLines: 1 }}>
        {props.agent.resumeAtMs ? `Shepherd sends “continue” at ${time()}` : "Usage limit reached"}
      </Text>
      <If
        when={props.agent.resumeAtMs}
        // A minute after the reset: one sent while the limit still holds is used up.
        else={<Button label={`Continue at ${time()}`} size="small" disabled={agentOffline(props.agent)} onPress={() => resumeAgentAt(props.agent.id, at()! + 60_000)} />}
      >
        <Button label="Cancel" size="small" disabled={agentOffline(props.agent)} onPress={() => resumeAgentAt(props.agent.id, null)} />
      </If>
    </View>
  );
}

/** On the composer's top edge while the agent works: what it is doing now (the running step's
 * title and its command, or what the CLI says) and how long this turn has run. Stopping is the
 * send button's (a stop square while it works). */
/** Tests: how many running strips were made (one per turn as shown, not per turn the core reports). */
export let runningStripsMade = 0;
function RunningStrip(props: { agent: Agent }) {
  runningStripsMade++;
  const now = signal(Date.now());
  // Its machine away: what it last said is all there is, so nothing turns or counts.
  const away = () => agentOffline(props.agent);
  effect(() => {
    if (away()) return;
    const timer = setInterval(() => now.set(Date.now()), 1000);
    return () => clearInterval(timer);
  });
  // The running step, and when this turn began (the latest message of the user's).
  const scan = computed(() => {
    const items = chatOf(props.agent.id);
    let step: Extract<ChatItem, { kind: "tool" }> | undefined;
    let began: string | undefined;
    for (let i = items.length - 1; i >= 0 && i >= items.length - 200; i--) {
      const it = items[i];
      if (!step && it.kind === "tool" && it.status === "running") step = it;
      if (it.kind === "user") {
        began = it.ts;
        break;
      }
    }
    return { step, began };
  });
  const step = () => scan().step;
  const since = () => {
    // When the core saw it start working, as its terminal counts: a message sent meanwhile starts no new
    // clock. Not at work yet, one still on its way does (the transcript's row comes after).
    const sent = inFlightSendsOf(props.agent.id)[0]?.ms;
    const began = scan().began;
    const t = props.agent.workingSinceMs ?? sent ?? (began ? Date.parse(began) : scan().step?.ts ? Date.parse(scan().step!.ts!) : NaN);
    return Number.isNaN(t) ? undefined : now() - t;
  };
  const doing = () =>
    props.agent.state === "starting" ? `Starting ${props.agent.providerLabel}…` : props.agent.statusMsg && props.agent.statusMsg !== "Working" ? props.agent.statusMsg : "Working…";
  const title = () => firstLineOf(step()?.title || step()?.name || "");
  const detail = () => {
    const d = firstLineOf(step()?.detail ?? "");
    return d && d !== title() ? d : "";
  };
  return (
    <If
      when={!away()}
      else={
        <View class="h-[32px] flex-row items-center gap-2 border-b border-line pl-3.5 pr-3" accessible accessibilityLabel={offlineCue(props.agent)}>
          <Icon name="pause" size={12} tint={tint("faint")} />
          <Text class="min-w-0 flex-1 text-[12px] text-muted-foreground" style={{ numberOfLines: 1 }}>
            {offlineCue(props.agent)}
          </Text>
        </View>
      }
    >
    <View
      class="h-[32px] flex-row items-center gap-2 border-b border-line pl-3.5 pr-3"
      accessibilityLiveRegion="polite"
      accessibilityLabel={step() ? `Running ${title()}` : doing()}
    >
      <Spinner size={12} role="primary" />
      <If
        when={step()}
        else={<Breathing class="min-w-0 flex-1 text-[12px] text-muted-foreground">{doing()}</Breathing>}
      >
        <View class="min-w-0 flex-1 flex-row items-center gap-1.5">
          <Text class="shrink-0 text-[12px] font-medium text-foreground" style={{ numberOfLines: 1 }}>
            {title()}
          </Text>
          <If when={detail()}>
            <Text class="min-w-0 flex-1 font-mono text-[11px] text-faint" style={{ numberOfLines: 1 }}>
              {detail()}
            </Text>
          </If>
        </View>
      </If>
      <If when={since() !== undefined}>
        <Text class="text-[11px] text-faint" style={{ fontVariant: ["tabular-nums"] }} accessibilityLabel={`Running for ${elapsed(since()!)}`}>
          {elapsed(since()!)}
        </Text>
      </If>
    </View>
    </If>
  );
}

/** A label that breathes while nothing more specific is known ("Working…", "Starting…"). */
function Breathing(props: { class: string; children: string }) {
  const m = createMotion();
  effect(() => {
    if (reduced()) m.reset();
    else m.play({ keyframes: { opacity: [1, 0.5, 1] }, duration: 1800, iterations: "infinite", easing: "easeInOut" });
  });
  return (
    <View class="min-w-0 flex-1" style={m.style}>
      <Text class={props.class} style={{ numberOfLines: 1 }}>
        {props.children}
      </Text>
    </View>
  );
}

const firstLineOf = (s: string) => s.split("\n")[0];

export function EndedBar(props: { agent: Agent }) {
  return (
    <View class="w-full flex-row items-center gap-3 rounded-[14px] border border-border bg-card px-4 py-3">
      <Icon name="clock" size={15} tint={tint("muted-foreground")} />
      <View class="flex-1">
        <Text class="text-[13px] font-medium text-foreground">Session ended</Text>
        <Text class="text-[12px] text-muted-foreground">
          {props.agent.exitReason ? `${props.agent.providerLabel} couldn't start. ${props.agent.exitReason}` : props.agent.exitCode != null ? `${props.agent.providerLabel} exited with code ${props.agent.exitCode}.` : `${props.agent.providerLabel} is no longer running.`}
          {props.agent.sessionId && !props.agent.exitReason ? " Resume continues the same conversation." : ""}
        </Text>
      </View>
      <Button
        label="Resume"
        icon="play"
        variant="prominent"
        disabled={agentOffline(props.agent)}
        tooltip={agentOffline(props.agent) ? offlineText(props.agent) : undefined}
        onPress={() => resumeAgent(props.agent.id)}
      />
    </View>
  );
}

/** The files a message will carry, each with its remove button (a spinner until it has a path). */
export function AttachmentChips(props: { id: string; class?: string }) {
  const files = () => attachmentsOf(props.id);
  const names = computed(() => attachmentNames(files()));
  return (
      <If when={files().length > 0}>
        <View class={`flex-row flex-wrap gap-1.5 px-3 pb-0.5 pt-2.5 ${props.class ?? ""}`}>
          <Each of={files()} key={(f) => f.key}>
            {(f) => (
              <View class="h-[26px] flex-row items-center gap-1.5 rounded-[8px] bg-selection pl-2 pr-1">
                {f().path ? <Icon name={f().image ? "image" : "doc"} size={13} tint={tint("muted-foreground")} /> : <Spinner size={11} />}
                <Text class="max-w-[180px] text-[12px] text-foreground" style={{ numberOfLines: 1 }}>
                  {names().get(f().key) ?? f().name}
                </Text>
                {/* A large file on its way to another machine. */}
                <If when={f().progress != null}>
                  <Text class="text-[11px] text-muted-foreground" style={{ fontVariant: ["tabular-nums"] }}>{`${Math.round(f().progress! * 100)}%`}</Text>
                </If>
                <BaseButton
                  onPress={() => removeAttachment(props.id, f().key)}
                  accessibilityLabel={`Remove ${names().get(f().key) ?? f().name}`}
                  class="h-[18px] w-[18px] items-center justify-center rounded-[4px] hover:bg-hover focus-visible:outline-2 focus-visible:outline-ring"
                >
                  <Icon name="close" size={10} tint={tint("muted-foreground")} />
                </BaseButton>
              </View>
            )}
          </Each>
        </View>
      </If>
  );
}
