// One agent's (or Shepherd thread's) chat: its messages as the Mac app shows them (Markdown
// replies, tool rows folded to one line, a tap opens one), streamed live; a prompt card answerable
// by tap; and the composer, which sends, or queues while the agent works, and stops a turn.
import { cleanup, colorScheme, computed, effect, keyboardFrame, List, safeArea, Scroll, signal, Text, untracked, View, windowSize } from "nsh";
import { AlertDialog, Input, MenuButton, type MenuButtonItem } from "nsh/base";
import { clockTime, standing, firstLine, isBoardItem, isDreamItem } from "../lib/format";
import { effortLabel, effortOptions, modeIcon, modelNow, modelOptions, modelText, modeNow, modeText, modeWord, runningModes, runsModel } from "../lib/controls";
import { foldChat, type Fold, type Folded } from "../lib/folds";
import { PROMPT_KIND, promptKind, proposedPlan, waitingTool } from "../lib/promptkind";
import type { Agent, ChatItem, PromptCard as Card, PromptOption } from "../lib/types";
import { InboxTimeline } from "./Inbox";
import { isAdeNote, noteHead } from "../lib/inbox";
import { splitAttached } from "../lib/attached";
import { BottomFade, TopFade } from "../ui/Fade";
import { CrewPane, CrewStrip } from "./Crew";
import { DiffView, Output } from "../ui/Diff";
import { FileChips } from "../ui/Files";
import { createLatest, Latest } from "../ui/Latest";
import { Pick, PickNote } from "../ui/Pick";
import { QuoteBlock } from "../ui/Quote";
import { splitQuote, withQuote } from "../lib/quotes";
import {
  agentOf,
  backInField,
  decisionAnswered,
  draftOf,
  inboxDraft,
  inboxDraftTo,
  isPaired,
  wroteTo,
  markDecision,
  openChatId,
  setInboxDraft,
  unsentIn,
  handOver,
  isManaged,
  whenClosed,
  editQueued,
  sendQueuedNow,
  afterTurn,
  asPicked,
  loadProviders,
  pickEffort,
  pickMode,
  pickModel,
  pickPlan,
  providerLists,
  crewHome,
  crewOf,
  takeBack,
  inboxTarget,
  inboxThread,
  drafts,
  dropUnsent,
  keepUnsent,
  listed,
  macName,
  macs,
  otherPath,
  setDraft,
  short,
  toast,
  type Unsent,
  isGeneral,
  generals,
  several,
  macNameOf,
  shepherdOf,
  writeTo,
  yourMac,
  chatLoading,
  chatMore,
  chats,
  closeChat,
  interrupt,
  loadEarlier,
  machineName,
  markUnread,
  openChat,
  pinAgent,
  pressKeys,
  renameAgent,
  resumeAgent,
  sendMessage,
  sending,
  statusOf,
  stopAgent,
} from "../store";
import { Icon, type IconName } from "../ui/Icon";
import { Header, IconButton, Pill } from "../ui/kit";
import { crewBeside, hideList, listHidden, wide } from "../ui/layout";
import { copy, Markdown } from "../ui/Reply";
import { isQuiet, Spinner, stateLabel, StatusDot } from "../ui/Status";
import { tint } from "../ui/theme";

type Tool = Extract<ChatItem, { kind: "tool" }>;

/** The rows opened, by chat and row: two chats can have rows of the same ids (a fork, another Mac's). */
const expanded = signal<Record<string, boolean>>({});
const rowKey = (chat: string, id: string) => `${chat}\n${id}`;

const toggle = (key: string) => expanded.update((m) => ({ ...m, [key]: !m[key] }));

/** A stretch of steps as one line; a tap opens it in place, and the line stays over its steps. */
function FoldRow(props: { chat: string; fold: Fold }) {
  const key = () => rowKey(props.chat, `fold:${props.fold.id}`);
  const open = () => !!expanded()[key()];
  return (
    <View class="px-4 py-[2px]">
      <View
        role="button"
        accessibilityLabel={`${props.fold.summary}${props.fold.span ? ` · ${props.fold.span}` : ""}${props.fold.failed ? `, ${props.fold.failed} failed` : ""}`}
        accessibilityState={{ expanded: open(), busy: props.fold.live }}
        onPress={() => toggle(key())}
        class="min-h-[36px] max-w-full flex-row items-center gap-2 self-start rounded-[8px] px-1.5 active:bg-pressed"
      >
        <View class="w-[16px] items-center">
          <If when={props.fold.live} else={<Icon name="tool" size={13} tint={tint("faint")} />}>
            <Spinner size={12} />
          </If>
        </View>
        <Text class="min-w-0 shrink text-[14px] text-muted-foreground" style={{ numberOfLines: 1, fontVariant: ["tabular-nums"] }}>{wide() ? props.fold.summary : props.fold.short}</Text>
        <If when={props.fold.span}>
          <Text class="shrink-0 text-[14px] text-faint" style={{ fontVariant: ["tabular-nums"] }}>{props.fold.span}</Text>
        </If>
        <If when={props.fold.failed}>
          <Text class="shrink-0 text-[14px] text-destructive-text">{`· ${props.fold.failed} failed`}</Text>
        </If>
        <Icon name={open() ? "chevron-down" : "chevron-right"} size={12} tint={tint("faint")} />
      </View>
    </View>
  );
}

/** What it thought: its first line, and all of it after a tap. */
function ThinkingRow(props: { chat: string; item: () => Extract<ChatItem, { kind: "thinking" }> }) {
  const text = () => props.item().text.trim();
  const first = () => firstLine(text().replace(/[*_`#>]+/g, ""), 140);
  const key = () => rowKey(props.chat, props.item().id);
  const open = () => !!expanded()[key()] && !!text();
  return (
    <View class="px-4 py-[2px]">
      <View role="button" accessibilityLabel={`Thinking: ${first() || "…"}`} accessibilityState={text() ? { expanded: open() } : undefined} onPress={() => text() && toggle(key())} class="min-h-[32px] max-w-full flex-row items-center gap-2 self-start rounded-[8px] px-1.5 active:bg-pressed">
        <View class="w-[16px] items-center">
          <Icon name="sparkle" size={13} tint={tint("faint")} />
        </View>
        <Text class={`min-w-0 shrink text-[14px] text-muted-foreground ${open() ? "" : "italic"}`} style={{ numberOfLines: 1 }}>{open() ? "Thought" : first() || "Thinking…"}</Text>
        <If when={text()}>
          <Icon name={open() ? "chevron-down" : "chevron-right"} size={12} tint={tint("faint")} />
        </If>
      </View>
      <If when={open()}>
        <View class="ml-[13px] border-l border-line pl-4 pt-0.5">
          <Markdown text={text()} class="text-[15px] leading-[21px]" quiet />
        </View>
      </If>
    </View>
  );
}

/** A row of the chat: itself, or in a folded stretch the line over its steps and those that show. */
function ChatRow(props: { chat: string; item: () => ChatItem; folded: () => Folded; ends: () => ReadonlySet<string> }) {
  // Computeds: the folds are worked out again on each streamed chunk, and a row whose own didn't change isn't drawn again.
  const at = computed(() => props.folded().of.get(props.item().id));
  const head = computed(() => !!at()?.head);
  const bare = computed(() => !!at()?.bare);
  const inside = computed(() => !!at());
  return (
    <View>
      <If when={head()}>
        <FoldRow chat={props.chat} fold={at()!.fold} />
      </If>
      <If when={!bare()}>
        <If when={inside()} else={<Item chat={props.chat} item={props.item} last={props.ends().has(props.item().id)} />}>
          {/* Under the line, on a rule from its glyph. */}
          <View class="ml-[29px] border-l border-line">
            <View class="-ml-1.5">
              <Item chat={props.chat} item={props.item} />
            </View>
          </View>
        </If>
      </If>
    </View>
  );
}

function ToolRow(props: { chat: string; item: () => Tool }) {
  const key = () => rowKey(props.chat, props.item().id);
  const open = () => !!expanded()[key()];
  const hasMore = () => !!(props.item().detail || props.item().result || props.item().diff);
  const state = computed(() => props.item().status);
  return (
    <View class="px-4 py-[2px]">
      <View
        role="button"
        accessibilityLabel={`${props.item().title}, ${state() === "running" ? "running" : state() === "error" ? "failed" : "done"}`}
        accessibilityState={hasMore() ? { expanded: open() } : undefined}
        onPress={() => hasMore() && toggle(key())}
        class="min-h-[32px] flex-row items-center gap-2 self-start rounded-[8px] px-1.5 active:bg-pressed"
      >
        <View class="w-[16px] items-center">
          <If when={state() === "running"}>
            <Spinner size={12} />
          </If>
          <If when={state() === "error"}>
            <Icon name="close" size={12} weight={2} tint={tint("destructive")} />
          </If>
          <If when={state() === "done"}>
            <Icon name="tool" size={13} tint={tint("faint")} />
          </If>
        </View>
        <Text class="shrink text-[14px] text-muted-foreground" style={{ numberOfLines: 1 }}>
          {props.item().title}
        </Text>
        <If when={hasMore()}>
          <Icon name={open() ? "chevron-down" : "chevron-right"} size={12} tint={tint("faint")} />
        </If>
      </View>
      <If when={open()}>
        <View class="mt-1 gap-2 rounded-[10px] border border-line bg-code px-3 py-2.5">
          <If when={props.item().detail}>
            <Output text={props.item().detail ?? ""} />
          </If>
          <If when={props.item().diff}>
            <DiffView diff={props.item().diff ?? ""} />
          </If>
          <If when={props.item().result}>
            <Output text={props.item().result ?? ""} quiet />
          </If>
        </View>
      </If>
    </View>
  );
}

const boardOf = (it: ChatItem) => (it.kind === "user" ? it.swarm?.posts : undefined);

/** A word that does something, with a finger's room around it. */
const QuietAction = (props: { label: string; onPress: () => void }) => (
  <View role="button" accessibilityLabel={props.label} onPress={() => props.onPress()} class="min-h-[44px] justify-center px-2 active:opacity-60">
    <Text class="text-[13px] font-medium text-primary-text">{props.label}</Text>
  </View>
);

/** Under the last reply of a turn: when it came, and Copy. */
function ReplyFoot(props: { item: Extract<ChatItem, { kind: "assistant" }> }) {
  return (
    <View class="-mb-1 flex-row items-center">
      <Text class="text-[12px] text-faint" style={{ fontVariant: ["tabular-nums"] }}>{clockTime(props.item.ts) ?? ""}</Text>
      <View role="button" accessibilityLabel="Copy Reply" onPress={() => copy(props.item.text, "Reply")} class={`h-[44px] w-[44px] items-center justify-center rounded-full active:bg-pressed ${props.item.ts ? "" : "-ml-3.5"}`}>
        <Icon name="copy" size={15} tint={tint("faint")} />
      </View>
    </View>
  );
}

function Item(props: { chat: string; item: () => ChatItem; /** Its turn's last reply. */ last?: boolean }) {
  const it = () => props.item();
  // The user's message, the one it answers apart.
  const said = () => splitQuote((it() as { text?: string }).text ?? "", !!(it() as { images?: number }).images);
  return (
    <>
      {/* A worker's news the Mac typed into a Shepherd thread: one quiet line. */}
      <If when={it().kind === "user" && isAdeNote((it() as { text: string }).text)}>
        <View class="flex-row items-center gap-1.5 px-5 py-1">
          <Icon name="bolt" size={12} tint={tint("faint")} />
          <Text class="min-w-0 flex-1 text-[13px] text-faint" style={{ numberOfLines: 1 }}>{noteHead((it() as { text: string }).text)}</Text>
        </View>
      </If>
      {/* A swarm's posts, or a worker's brief: a card, not the user's bubble. */}
      <If when={isBoardItem(it() as any)}>
        <View class="px-4 py-1.5">
          <View class="gap-1.5 rounded-[14px] border border-line bg-card px-3.5 py-2.5">
            <Text class="text-[13px] font-medium text-muted-foreground">{boardOf(it()) ? "From the board" : "Brief from the coordinator"}</Text>
            <Each of={boardOf(it()) ?? [{ seq: 0, from: "", text: (it() as { text: string }).text }]} key={(p) => p.seq}>
              {(p) => (
                <View class="gap-0.5">
                  <If when={p().from}>
                    <Text class="text-[14px] font-semibold text-foreground">{p().from === "you" ? "You" : p().from === "monitor" ? "Shepherd" : p().from}</Text>
                  </If>
                  <Markdown text={p().text} class="text-[15px] leading-[21px]" />
                </View>
              )}
            </Each>
          </View>
        </View>
      </If>
      <If when={it().kind === "user" && !isBoardItem(it() as any) && !isDreamItem(it() as any) && !isAdeNote((it() as { text: string }).text)}>
        <View class="items-end gap-1 px-4 py-1.5">
          <If when={(it() as { swarm?: unknown }).swarm}>
            <Text class="text-[13px] text-faint">Started a swarm</Text>
          </If>
          <If when={splitAttached((it() as { text: string }).text).files.length}>
            <FileChips files={splitAttached((it() as { text: string }).text).files} />
          </If>
          {/* (The Mac keeps the pictures: here only that there were some.) */}
          <If when={(it() as { images?: number }).images}>
            <View class="h-[30px] flex-row items-center gap-1.5 rounded-full bg-bubble px-3">
              <Icon name="image" size={14} tint={tint("muted-foreground")} />
              <Text class="text-[13px] text-muted-foreground">{(it() as { images?: number }).images === 1 ? "1 image attached" : `${(it() as { images?: number }).images} images attached`}</Text>
            </View>
          </If>
          <If when={splitAttached(said().text).text || said().quote}>
            <View class="max-w-[85%] gap-1 rounded-[18px] bg-bubble px-3.5 py-2">
              <If when={said().quote}>
                <QuoteBlock text={said().quote ?? ""} />
              </If>
              <If when={splitAttached(said().text).text}>
                <Text class="select-text text-[16px] leading-[22px] text-bubble-foreground">{splitAttached(said().text).text}</Text>
              </If>
            </View>
          </If>
        </View>
      </If>
      <If when={it().kind === "user" && isDreamItem(it() as any)}>
        <Text class="px-6 py-1.5 text-center text-[13px] text-faint">Shepherd dreamed: it tidied its memory.</Text>
      </If>
      <If when={it().kind === "assistant"}>
        <View class="px-4 py-1.5">
          <Markdown text={(it() as { text: string }).text} class="text-[16px] leading-[23px]" />
          <If when={props.last}>
            <ReplyFoot item={it() as Extract<ChatItem, { kind: "assistant" }>} />
          </If>
        </View>
      </If>
      <If when={it().kind === "thinking"}>
        <ThinkingRow chat={props.chat} item={props.item as () => Extract<ChatItem, { kind: "thinking" }>} />
      </If>
      <If when={it().kind === "tool"}>
        <ToolRow chat={props.chat} item={props.item as () => Tool} />
      </If>
      <If when={it().kind === "system"}>
        <Text class={`px-6 py-1.5 text-center text-[13px] ${(it() as { tone?: string }).tone === "error" ? "text-destructive-text" : "text-muted-foreground"}`}>
          {(it() as { text: string }).text}
        </Text>
      </If>
      <If when={it().kind === "command"}>
        <View class="px-4 py-1">
          <Text class="font-mono text-[13px] text-muted-foreground">{(it() as { text: string }).text}</Text>
        </View>
      </If>
    </>
  );
}

/** The CLI asks: a permission, a question or a plan. Each option is a tap; a row that takes a
 * typed answer opens a field first; checkboxes tick, and the submit row sends them. */
function PromptCard(props: { agent: () => Agent; card: () => Card }) {
  const answered = signal<string | null>(null);
  const typingRow = signal<string | null>(null);
  const typed = signal("");
  let lastKey = "";
  const card = () => props.card();
  // A different card (the CLI asked again) is answerable again.
  effect(() => {
    const key = JSON.stringify(props.card());
    if (key === lastKey) return;
    lastKey = key;
    answered.set(null);
    typingRow.set(null);
  });
  const items = () => chats()[props.agent().id] ?? [];
  const tool = () => waitingTool(items());
  const kind = () => (card().submit ? "question" : promptKind(card().question, tool()));
  /** What is to be approved, to read before the answers. */
  const plan = () => (kind() !== "plan" ? undefined : tool()?.name === "ExitPlanMode" ? tool()?.detail : proposedPlan(items()));
  const answer = async (o: { label: string; keys: string[] }, text?: string) => {
    if (answered() || off()) return;
    answered.set(o.label);
    const r = await pressKeys(props.agent().id, o.keys, o.label, text, card().question);
    if (r === undefined) answered.set(null);
  };
  const choose = (o: PromptOption) => {
    if (off()) return;
    if (card().submit) return void pressKeys(props.agent().id, o.keys, o.label, undefined, card().question);
    if (o.input) return typingRow.set(o.label);
    void answer(o);
  };
  /** Its Mac or machine is away: there is no one to take the answer. */
  const off = () => statusOf(props.agent().id).state !== "online" || props.agent().machineState === "offline";
  const lines = () => card().question.split("\n\n").filter(Boolean);
  /** At most this much of what the keyboard leaves: the question stays, the rest scrolls under it. */
  const room = () => Math.max(160, (windowSize().height - keyboardFrame().height) * 0.6 - 90);
  return (
    <View accessibilityLabel="The agent asks" class="mx-3 mb-2 gap-2.5 rounded-[20px] border border-line bg-card px-4 pb-4 pt-3.5">
      <View class="flex-row items-center gap-1.5">
        <Icon name={PROMPT_KIND[kind()].icon} size={14} tint={tint(kind() === "question" || kind() === "plan" ? "primary" : "warning")} />
        <Text class="text-[13px] font-medium text-muted-foreground">{PROMPT_KIND[kind()].label}</Text>
      </View>
      <Text class="text-[16px] font-medium leading-[21px] text-foreground" style={{ numberOfLines: 6 }}>{lines()[0] ?? ""}</Text>
      <Scroll style={{ maxHeight: room() }} contentClass="gap-2.5" keyboardShouldPersistTaps="handled">
        <Each of={lines().slice(1)} key="index">
          {(l) => <Text class={`select-text ${l().startsWith("$ ") ? "font-mono text-[13px] text-foreground" : "text-[14px] text-muted-foreground"} leading-[21px]`}>{l()}</Text>}
        </Each>
      <If when={plan()}>
        <Scroll class="max-h-[240px] rounded-[10px] bg-well" contentClass="px-3 py-2">
          <Markdown text={plan() ?? ""} class="text-[15px] leading-[21px]" />
        </Scroll>
      </If>
      <View class="gap-1.5">
        <Each of={card().options} key={(o) => o.label}>
          {(o, i) => (
            <View>
              <View
                role="button"
                accessibilityLabel={o().label}
                accessibilityState={{ disabled: !!answered() || off(), selected: answered() === o().label || !!o().checked }}
                onPress={() => choose(o())}
                class={`min-h-[48px] flex-row items-center gap-3 rounded-[12px] px-3 ${answered() === o().label ? "bg-primary" : "bg-hover"} active:bg-pressed ${off() || (answered() && answered() !== o().label) ? "opacity-50" : ""}`}
              >
                <If when={card().submit} else={<Text class={`w-[22px] text-center text-[15px] font-medium ${answered() === o().label ? "text-primary-foreground" : "text-muted-foreground"}`} style={{ fontVariant: ["tabular-nums"] }}>{String(i() + 1)}</Text>}>
                  <View class={`h-[22px] w-[22px] items-center justify-center rounded-full ${o().checked ? "bg-primary" : "border border-input bg-field"}`}>
                    <If when={o().checked}>
                      <Icon name="check" size={13} weight={2.4} tint={tint("primary-foreground")} />
                    </If>
                  </View>
                </If>
                <View class="min-w-0 flex-1 py-2">
                  <Text class={`text-[16px] leading-[21px] ${answered() === o().label ? "text-primary-foreground" : "text-foreground"}`}>{o().label}</Text>
                  <If when={o().detail}>
                    <Text class={`text-[13px] ${answered() === o().label ? "text-primary-foreground" : "text-muted-foreground"}`}>{o().detail}</Text>
                  </If>
                </View>
              </View>
              <If when={typingRow() === o().label}>
                <View class="mt-1.5 flex-row items-center gap-2">
                  <Input
                    accessibilityLabel="Your answer"
                    autoFocus
                    value={typed()}
                    onChange={(e) => typed.set(e.value)}
                    onSubmit={() => typed().trim() && void answer(o(), typed().trim())}
                    returnKeyType="send"
                    class="min-h-[40px] flex-1 rounded-[10px] bg-field border border-input px-3 text-[15px] text-foreground"
                  />
                  <IconButton icon="send" label="Send Answer" disabled={!typed().trim() || off()} onPress={() => void answer(o(), typed().trim())} />
                </View>
              </If>
            </View>
          )}
        </Each>
      </View>
      </Scroll>
        <If when={card().submit}>
          <View role="button" accessibilityLabel={card().submit!.label} accessibilityState={{ disabled: off() }} onPress={() => void answer(card().submit!)} class={`min-h-[48px] items-center justify-center rounded-[12px] bg-primary ${off() ? "opacity-50" : ""}`}>
            <Text class="text-[15px] font-semibold text-primary-foreground">{card().submit!.label}</Text>
          </View>
        </If>
    </View>
  );
}

function Composer(props: { agent: () => Agent; inbox?: boolean }) {
  const text = () => draftOf(props.agent().id);
  // In the Inbox, a bubble's Reply sends to its thread, quoting it.
  const target = () => (props.inbox ? inboxTarget() : null);
  /** Whom the field writes to: the thread replied to, whom the draft is for, or the chat's agent. */
  const toId = () => target()?.id ?? (props.inbox ? inboxThread(props.agent().id) : props.agent().id);
  const toName = () => target()?.title ?? (props.inbox ? (inboxDraftTo()?.title ?? shepherdOf(toId())) : props.agent().title);
  // Undefined once it is gone: nothing goes to another in its place, no message and no Stop.
  const to = () => agentOf(toId());
  const working = () => to()?.state === "working" || to()?.state === "starting";
  const online = () => !!to() && statusOf(toId()).state === "online" && to()!.machineState !== "offline";
  const ended = () => props.agent().state === "ended";
  const type = (v: string) => (props.inbox ? setInboxDraft(toId(), v) : setDraft(props.agent().id, v));
  const send = async () => {
    const typed = text();
    if (!typed.trim() || !online()) return;
    const reply = target();
    const inbox = !!props.inbox;
    const id = toId();
    const whom = toName();
    const words = reply?.quote ? withQuote(reply.quote, typed.trim()) : typed;
    const decision = inbox ? decisionAnswered(id, reply?.decision) : undefined;
    type("");
    if (reply) inboxTarget.set(null);
    else if (inbox) wroteTo(id);
    const why = await sendMessage(id, words);
    // Forgotten meanwhile: the words meant for that Mac go with it.
    if (!untracked(() => isPaired(id))) return;
    if (why === undefined) return void (decision && markDecision(decision, true));
    // Back in the field only where nothing new is, and only for the same one; else in a row of its own.
    const free = untracked(() => (inbox ? !inboxDraft() && !inboxTarget() && (reply || inboxThread(id) === id) : !draftOf(id)));
    if (!free) return keepUnsent({ inbox, id, to: whom, text: words, decision });
    if (reply) inboxTarget.set(reply);
    if (inbox) setInboxDraft(id, typed);
    else setDraft(id, typed);
    backInField(id, words, { text: typed, inbox, decision });
    toast(`Couldn't send to ${whom}: ${why}`, "error");
  };
  const again = async (u: Unsent) => {
    dropUnsent(u.key);
    // Through the Mac that reaches it now: it is the same agent, and the message keeps its id.
    const why = await sendMessage(untracked(() => otherPath(u.id)) ?? u.id, u.text, true);
    if (why === undefined) return void (u.decision && markDecision(u.decision, true));
    if (!untracked(() => isPaired(u.id))) return;
    keepUnsent(u);
    toast(`Couldn't send to ${u.to}: ${why}`, "error");
  };
  /** "Claude Code", or Shepherd: whom the field speaks to, in few words. */
  const whomShort = () => (to()?.role === "bot" ? "Shepherd" : (to()?.providerLabel ?? "it"));
  /** The user's own choice, when the one written to is gone. */
  const writeHere = () => writeTo(props.agent().id);
  // Above the keyboard while it shows, else above the home indicator.
  const bottom = () => Math.max(keyboardFrame().height, safeArea().bottom) + 8;
  return (
    <View class={`bg-background px-3 pt-2`} style={{ paddingBottom: bottom() }}>
      <View class="w-full max-w-[796px] self-center">
      <Each of={unsentIn(props.agent().id)} key={(u) => u.key}>
        {(u) => (
          <View accessibilityLabel={`Not sent to ${u().to}`} class="mb-2 flex-row items-center gap-2 rounded-[12px] bg-danger-tint py-1.5 pl-3 pr-1">
            <View class="h-[8px] w-[8px] rounded-full bg-destructive" />
            <View class="min-w-0 flex-1">
              <Text class="text-[13px] font-semibold text-foreground" style={{ numberOfLines: 2 }}>{`Not sent to ${u().to}`}</Text>
              <Text class="text-[13px] text-foreground" style={{ numberOfLines: 2 }}>{splitQuote(u().text).text}</Text>
            </View>
            <View role="button" accessibilityLabel={`Send Again to ${u().to}`} onPress={() => void again(u())} class="min-h-[44px] justify-center px-2">
              <Text class="text-[14px] font-semibold text-primary-text">Send Again</Text>
            </View>
            <IconButton icon="close" label="Discard Message" onPress={() => dropUnsent(u().key)} />
          </View>
        )}
      </Each>
      <If when={ended()}>
        <View class="mb-2 flex-row items-center justify-between rounded-[12px] bg-well px-3 py-2">
          <Text class="min-w-0 flex-1 text-[14px] text-muted-foreground">{props.agent().exitReason ?? "This agent has ended."}</Text>
          <View role="button" accessibilityLabel="Resume" onPress={() => void resumeAgent(props.agent().id)} class="min-h-[36px] justify-center px-2">
            <Text class="text-[15px] font-semibold text-primary-text">Resume</Text>
          </View>
        </View>
      </If>
      {/* (Gone: the row under this one says so.) */}
      <If when={target() && to()}>
        <View class="mb-2 flex-row items-center gap-2 rounded-[12px] bg-well py-1.5 pl-3 pr-1">
          <View class="min-w-0 flex-1 gap-0.5 border-l-2 border-primary/60 pl-2.5" accessible accessibilityLabel={target()?.quote ? `Replying to ${target()?.title}: ${target()?.quote}` : `Sends to ${target()?.title}`}>
            <Text class="text-[13px] text-muted-foreground" style={{ numberOfLines: 1 }}>
              {target()?.quote ? "Replying to " : "To "}
              <Text class="text-[13px] font-semibold text-primary-text">{target()?.title ?? ""}</Text>
            </Text>
            <If when={target()?.quote}>
              <Text class="text-[13px] text-muted-foreground" style={{ numberOfLines: 1 }}>{target()?.quote ?? ""}</Text>
            </If>
          </View>
          <IconButton icon="close" label={target()?.quote ? "Cancel Reply" : "Send Here Instead"} onPress={writeHere} />
        </View>
      </If>
      <If when={props.inbox && !to()}>
        <View accessibilityLabel={`${toName()} isn't there any more`} class="mb-2 rounded-[12px] bg-warning-tint px-3 pt-2">
          <View class="flex-row items-center gap-2">
            <View class="h-[8px] w-[8px] rounded-full bg-warning" />
            <Text class="min-w-0 flex-1 text-[13px] text-warning-text">{`${toName()} isn't there any more.`}</Text>
          </View>
          {/* On a line of its own: two Macs' names don't fit beside each other on a phone. */}
          <View role="button" accessibilityLabel={`Write to ${shepherdOf(props.agent().id)} Instead`} onPress={writeHere} class="min-h-[44px] justify-center self-start pl-4 pr-2">
            <Text class="text-[14px] font-semibold text-primary-text" style={{ numberOfLines: 1 }}>{several() ? `Write to Shepherd on ${short(macNameOf(props.agent().id))}` : "Write to Shepherd"}</Text>
          </View>
        </View>
      </If>
      {/* Each Mac has its own Shepherd: which one hears what is written here. */}
      <If when={props.inbox && !target() && generals().length > 1}>
        <View class="mb-2 flex-row flex-wrap items-center gap-1.5">
          <Text class="text-[13px] text-muted-foreground">To Shepherd on</Text>
          <Each of={generals()} key={(g) => g.id}>
            {(g) => {
              const off = () => (statusOf(g().id).state === "online" ? "" : " (offline)");
              return <Pill text={`${short(macNameOf(g().id))}${off()}`} label={`Write to ${shepherdOf(g().id)}${off()}`} selected={g().id === toId()} onPress={() => writeTo(g().id)} />;
            }}
          </Each>
        </View>
      </If>
      {/* Shepherd's: no field, only Take Over (and Hand Over in the actions locks it again). */}
      <If when={isManaged(props.agent().id) && !props.inbox}>
        <View accessibilityLabel={`${shepherdOf(props.agent().id)} manages this agent`} class="flex-row items-center gap-3 rounded-[14px] bg-well px-3.5 py-2.5">
          <View class="min-w-0 flex-1">
            <Text class="text-[15px] font-medium text-foreground">{`${shepherdOf(props.agent().id)} manages this agent`}</Text>
            <Text class="text-[13px] text-muted-foreground" style={{ numberOfLines: 1 }}>{["It reports in the Inbox", modelText(props.agent(), providerLists(props.agent().machine!)), props.agent().modeLabel].filter(Boolean).join(" · ")}</Text>
          </View>
          <View role="button" accessibilityLabel="Take Over" onPress={() => takeBack(props.agent().id)} class="min-h-[36px] justify-center rounded-full bg-primary px-4">
            <Text class="text-[15px] font-semibold text-primary-foreground">Take Over</Text>
          </View>
        </View>
      </If>
      <If when={!isManaged(props.agent().id) || props.inbox}>
      <If when={afterTurn()[toId()]}>
        <Text class="px-3 pb-1.5 text-[13px] text-muted-foreground">{afterTurn()[toId()]}</Text>
      </If>
      {/* One box, as on the Mac: the words over what runs them, and Send. */}
      <View class="rounded-[20px] border border-input bg-field">
        <Input
          accessibilityLabel="Message"
          placeholder={!to() ? "Message" : !online() ? "Offline" : working() ? `Queue a message for ${whomShort()}` : `Message ${whomShort()}`}
          multiline
          readonly={!online()}
          value={text()}
          onChange={(e) => type(e.value)}
          class="max-h-[160px] min-h-[44px] px-4 pb-1 pt-3 text-[16px] leading-[21px] text-foreground"
        />
        <View class="min-h-[44px] flex-row items-center pl-2 pr-1">
          <View class="min-w-0 flex-1 flex-row items-center">
            <If when={to()}>
              <Controls agent={() => to()!} off={!online()} />
            </If>
          </View>
          <If when={working() && !text().trim()} else={<RoundAction icon="send" label="Send" disabled={!online() || !text().trim()} onPress={() => void send()} />}>
            <RoundAction icon="stop" label={props.inbox && several() ? `Stop ${toName()}` : "Stop"} disabled={!online()} onPress={() => void interrupt(toId())} />
          </If>
        </View>
      </View>
      </If>
      </View>
    </View>
  );
}

/** Send or Stop: a dark disc when there is something to do, else a soft one; a finger's room around it. */
function RoundAction(props: { icon: "send" | "stop"; label: string; disabled: boolean; onPress: () => void }) {
  return (
    <View role="button" accessibilityLabel={props.label} accessibilityState={{ disabled: props.disabled }} onPress={() => !props.disabled && props.onPress()} class="h-[44px] w-[44px] items-center justify-center">
      <View class={`h-[32px] w-[32px] items-center justify-center rounded-full ${props.disabled ? "bg-selection" : props.icon === "stop" ? "bg-foreground dark:bg-selection" : "bg-foreground"}`}>
        {/* (Stop is lit as long as the agent works: in the dark, quietly.) */}
        <Icon name={props.icon} size={props.icon === "stop" ? 13 : 16} weight={2.2} tint={tint(props.disabled ? "faint" : props.icon === "stop" && colorScheme() === "dark" ? "foreground" : "background")} />
      </View>
    </View>
  );
}

/** What runs the agent, under the message: its model, how hard it thinks, and what it may do by itself. */
function Controls(props: { agent: () => Agent; off: boolean }) {
  const a = () => asPicked(props.agent());
  const machine = () => a().machine!;
  effect(() => {
    if (!props.off && !providerLists(machine())) void loadProviders(machine());
  });
  const lists = () => providerLists(machine());
  /** Why nothing can be changed now. */
  const stopped = () => (props.off ? "Out of reach now." : a().state === "ended" ? (a().asleep ? "It is snoozed. Send a message to wake it first." : "It has ended. Resume it first.") : a().prompt ? "Answer its question first." : "");
  /** Claude Code (its thinking) and Antigravity keep a pick as the user's own default. */
  const kept = (what: "model" | "effort") => a().provider === "agy" || (a().provider === "claude" && what === "effort");
  const foot = (what: "model" | "effort" | "mode") => <PickNote text={stopped() || (what !== "mode" && kept(what) ? "Also used for new sessions." : "")} />;
  const efforts = () => effortOptions(lists(), a().provider, runsModel(a()));
  const pi = () => a().provider === "pi";
  const Label = (p: { icon?: IconName; text: string }) => (
    <View class="min-w-0 shrink flex-row items-center gap-1.5">
      <If when={p.icon}>
        <Icon name={p.icon!} size={15} tint={tint("muted-foreground")} />
      </If>
      <If when={p.text}>
        <Text class="min-w-0 shrink text-[14px] text-muted-foreground" style={{ numberOfLines: 1 }}>{p.text}</Text>
      </If>
    </View>
  );
  // In a narrow window the mode gives way first: its glyph says it too.
  return (
    <View accessibilityLabel="Model, thinking and permissions" class={`min-w-0 flex-1 flex-row items-center ${stopped() ? "opacity-60" : ""}`}>
      <Pick
        title="Model"
        label={`Model: ${modelText(a(), lists())}`}
        class="max-w-[42%] shrink-0"
        button={<Label text={modelText(a(), lists())} />}
        options={modelOptions(lists(), a().provider)}
        value={modelNow(a(), lists())}
        disabled={!!stopped()}
        empty="Its models aren't known yet."
        footer={foot("model")}
        onPick={(id) => void pickModel(props.agent(), id, modelOptions(lists(), a().provider).find((o) => o.id === id)?.label ?? id)}
      />
      {/* (Pi's thinking is its mode.) */}
      <If when={!pi() && (efforts().length || a().effort)}>
        <Pick
          title="Thinking"
          label={`Thinking: ${a().effort ? effortLabel(a().effort!) : "Default"}`}
          class="shrink-0"
          button={<Label icon="bars" text={a().effort ? effortLabel(a().effort!) : ""} />}
          options={efforts()}
          value={a().effort}
          disabled={!!stopped()}
          footer={foot("effort")}
          onPick={(id) => void pickEffort(props.agent().id, id, effortLabel(id))}
        />
      </If>
      <Pick
        title={modeWord(lists(), a().provider)}
        label={`${modeWord(lists(), a().provider)}: ${modeText(a(), lists())}`}
        class="min-w-0 shrink"
        button={<Label icon={modeIcon(a().provider, a().modeLabel)} text={a().modeLabel || a().plan ? modeText(a(), lists()) : ""} />}
        options={runningModes(a())}
        value={modeNow(a())}
        disabled={!!stopped()}
        footer={
          <View>
            <If when={a().provider === "codex" && !stopped()}>
              <View role="switch" accessibilityLabel="Plan Mode" accessibilityState={{ checked: !!a().plan }} onPress={() => void pickPlan(props.agent().id, !a().plan)} class="mt-1 min-h-[48px] flex-row items-center gap-3 rounded-[10px] px-3 active:bg-pressed">
                <View class="w-[22px] items-center">
                  <Icon name="pause" size={19} tint={tint(a().plan ? "primary" : "muted-foreground")} />
                </View>
                <View class="min-w-0 flex-1">
                  <Text class="text-[16px] text-foreground">Plan Mode</Text>
                  <Text class="text-[13px] leading-[17px] text-muted-foreground">Makes a plan first, beside its access</Text>
                </View>
                <Text class={`text-[15px] ${a().plan ? "font-medium text-primary-text" : "text-muted-foreground"}`}>{a().plan ? "On" : "Off"}</Text>
              </View>
            </If>
            {foot("mode")}
          </View>
        }
        onPick={(m) => void pickMode(props.agent().id, m)}
      />
    </View>
  );
}

/** What can be done with the agent, in the system's own menu. */
function ActionsMenu(props: { agent: Agent; onLeave: () => void }) {
  const a = () => props.agent;
  const items = (): MenuButtonItem[] => [
    { id: "rename", label: "Rename…", icon: "pencil" },
    { id: "pin", label: a().pinned ? "Unpin" : "Pin", icon: a().pinned ? "pin.slash" : "pin" },
    { id: "unread", label: "Mark as Unread", icon: "circlebadge" },
    ...(!a().role ? [isManaged(a().id) ? { id: "takeBack", label: `Take Over from ${shepherdOf(a().id)}`, icon: "hand.raised" } : { id: "handOver", label: `Hand Over to ${shepherdOf(a().id)}`, icon: "dog" }] : []),
    { id: "end", label: "", inline: true, items: [a().state === "ended" ? { id: "resume", label: "Resume", icon: "play" } : { id: "stop", label: "Stop Agent", icon: "stop.circle", destructive: true }] },
  ];
  return (
    <MenuButton items={items()} title={isGeneral(a().id) && several() ? shepherdOf(a().id) : undefined} accessibilityLabel="Agent Actions" onSelect={(e) => void act(a(), e.id, props.onLeave)} class="h-[44px] w-[44px] items-center justify-center rounded-full active:bg-pressed">
      <Icon name="more" size={22} tint={tint("primary")} />
    </MenuButton>
  );
}

async function act(a: Agent, action: string, leave: () => void) {
  switch (action) {
    case "rename": {
      const n = await AlertDialog.show({ title: "Rename", input: { defaultValue: a.title, placeholder: "Name" }, actions: [{ id: "cancel", label: "Cancel", role: "cancel" }, { id: "ok", label: "Rename" }] });
      if (n.action === "ok" && typeof n.value === "string") await renameAgent(a.id, n.value);
      break;
    }
    case "pin":
      return void pinAgent(a.id, !a.pinned);
    case "unread":
      // An open chat is read at once: out of it first, or the mark wouldn't last.
      leave();
      return void whenClosed(a.id, () => void markUnread(a.id));
    case "handOver":
      return void handOver(a);
    case "takeBack":
      return takeBack(a.id);
    case "stop":
      return void stopAgent(a.id);
    case "resume":
      return void resumeAgent(a.id);
  }
}

export function Chat(props: { id: string; onBack?: () => void; backLabel?: string; onOpen?: (id: string) => void; /** Out of this chat. */ onLeave?: () => void; /** Another worker of the same thread in its place. */ onSwap?: (id: string) => void; /** Its workers, on a page of their own. */ onCrew?: () => void; /** The same chat, another way. */ onMove?: (id: string) => void }) {
  void openChat(props.id);
  cleanup(() => closeChat(props.id));
  // Removed on its Mac and back under the same id: its chat is opened there again, once this page shows.
  let was = false;
  let removed = false;
  const there = computed(() => !!agentOf(props.id));
  const showing = computed(() => openChatId() === props.id || openChatId() === null);
  effect(() => {
    const now = there();
    if (was && !now) removed = true;
    was = now;
    if (!now || !removed || !showing()) return;
    removed = false;
    untracked(() => void openChat(props.id));
  });
  // In the Inbox, the Shepherd that is written to (while it is there).
  const agent = () => (isGeneral(props.id) ? agentOf(inboxThread(props.id)) : undefined) ?? agentOf(props.id);
  const items = () => chats()[props.id] ?? [];
  const inTurn = computed(() => ["working", "starting", "blocked"].includes(agent()?.state ?? ""));
  const folded = computed(() => foldChat(items(), inTurn(), (id) => !!expanded()[rowKey(props.id, `fold:${id}`)]));
  /** The last reply of each turn that is over. */
  const ends = computed(() => {
    const out = new Set<string>();
    const l = items();
    let after = inTurn() ? "turn" : "end";
    for (let i = l.length - 1; i >= 0; i--) {
      if (l[i].kind === "user") after = "end";
      else if (l[i].kind === "assistant" && after === "end") {
        out.add(l[i].id);
        after = "turn";
      }
    }
    return out;
  });
  const latest = createLatest();
  // Something new at the end while it is scrolled up.
  latest.follow(() => items().at(-1)?.id);
  const stepping = computed(() => !!folded().of.get(items().at(-1)?.id ?? "")?.fold.live);
  // Folded to a few lines, what was loaded may not fill the page, and nothing would scroll to ask for more.
  let more = 0;
  let fetching = false;
  effect(() => {
    if (inbox() || fetching || more >= 3 || !items().length || folded().rows.length >= 12 || !((chatMore()[props.id] ?? 0) > 0)) return;
    more++;
    fetching = true;
    void untracked(() => loadEarlier(props.id)).finally(() => (fetching = false));
  });
  // Shepherd's Inbox (its General thread): every thread's results, not one chat's steps.
  const inbox = () => isGeneral(props.id);
  // Its Mac dropped but another reaches the agent, or that Mac's Shepherd is gone: on the other way,
  // after a moment for a short drop to pass. (Worked out apart: other agents' news doesn't restart it.)
  let wasInbox = false;
  const gone = computed(() => {
    if (inbox()) wasInbox = true;
    return wasInbox && !agentOf(props.id);
  });
  const other = computed(() => (gone() ? generals().find((g) => g.id !== props.id && agentOf(g.id))?.id : otherPath(props.id)));
  let moving: ReturnType<typeof setTimeout> | undefined;
  effect(() => {
    clearTimeout(moving);
    const way = other();
    if (way && showing()) moving = setTimeout(() => props.onMove?.(way), gone() ? 0 : 1500);
  });
  cleanup(() => clearTimeout(moving));
  /** To another Mac's Shepherd, unless what is typed is meant for this one. */
  const answer = (general: string) => {
    if (draftOf(props.id)) return toast("Send or clear your message first.");
    writeTo(general);
  };
  // A reply that has words waits with them; one without goes.
  cleanup(() => wasInbox && !untracked(drafts)["inbox"] && inboxTarget.set(null));
  const title = () => {
    const a = agent();
    if (!a) return gone() ? "Inbox" : "Chat";
    if (a.role === "bot") return (a.thread?.kind ?? "general") === "general" ? "Inbox" : a.title;
    return a.title;
  };
  const subtitle = () => {
    const a = agent();
    if (!a) return undefined;
    const where = a.role === "bot" ? (several() ? `Shepherd on ${short(macNameOf(a.id), 18)}` : "Shepherd") : `${a.providerLabel} · ${short(machineName(a.machine), 16)}`;
    return `${where} · ${stateLabel(standing(a), a.unread)}`;
  };
  const cut = () => statusOf(agent()?.id ?? props.id).state !== "online";
  const loaded = () => (inbox() ? generals().some((g) => chats()[g.id]?.length) : items().length > 0);
  const away = () => macs().filter((m) => m.status().state !== "online" && m.status().state !== "connecting").map(macName);
  const note = () => {
    const who = several() ? `${yourMac(agent()?.id ?? props.id)} is offline` : "Offline";
    if (cut()) return loaded() ? `${who}: showing what was last loaded.` : `${who}. This chat loads when it is back.`;
    if (agent()?.machineState === "offline") return `${machineName(agent()?.machine)} is offline.`;
    return inbox() && several() && away().length ? `${listed(away())} ${away().length > 1 ? "are" : "is"} offline: newer messages there may be missing.` : "";
  };
  const offline = () => cut() || agent()?.machineState === "offline";
  // Beside the chat where there is room; else a line over it opens them.
  // A worker's chat keeps the pane of the thread it works for, with itself marked.
  const host = () => (crewOf(props.id).length ? props.id : crewHome(props.id));
  const pane = () => crewBeside() && !!host() && crewOf(host()).length > 0;
  return (
    <View class="flex-1 flex-row bg-background">
    <View class="min-w-0 flex-1">
      <Header
        title={title()}
        subtitle={
          <View class="flex-row items-center gap-1.5">
            <If when={agent() && !offline() && !isQuiet(standing(agent()!), agent()!.unread)}>
              <StatusDot state={standing(agent()!)} unread={agent()!.unread} size={6} />
            </If>
            <Text class="min-w-0 shrink text-[12px] text-muted-foreground" style={{ numberOfLines: 1 }}>{subtitle() ?? ""}</Text>
          </View>
        }
        onBack={props.onBack}
        backLabel={props.backLabel ?? "Home"}
        left={
          <If when={wide()}>
            <IconButton icon="sidebar" label={listHidden() ? "Show List" : "Hide List"} onPress={() => hideList(!listHidden())} />
          </If>
        }
        right={
          <If when={agent()}>
            <ActionsMenu agent={agent()!} onLeave={() => props.onLeave?.()} />
          </If>
        }
      />
      <If when={!pane()}>
        <CrewStrip id={props.id} onPress={() => props.onCrew?.()} />
      </If>
      <If when={note()}>
        <View accessibilityLabel={offline() ? "Offline" : note()} class="bg-warning-tint px-4 py-2">
          <Text class="text-[13px] text-warning-text">{note()}</Text>
        </View>
      </If>
      <If when={!note()}>
        <TopFade />
      </If>
      <If when={inbox()}>
        <InboxTimeline id={props.id} onOpen={(id) => props.onOpen?.(id)} onAnswer={answer} />
      </If>
      {/* Its Shepherd is gone and no other Mac has one: the page moves on when one is back. */}
      <If when={gone() && !other()}>
        <View class="flex-1 items-center justify-center px-8">
          <Text class="text-center text-[15px] text-muted-foreground">{several() ? "Shepherd isn't running on your Macs." : "Shepherd isn't running on your Mac."}</Text>
        </View>
      </If>
      <If when={!inbox() && !(gone() && !other())}>
      <List
        class="w-full max-w-[820px] flex-1 self-center"
        contentClass="py-2"
        ref={latest.ref}
        onScroll={latest.onScroll}
        scrollEventThrottle={50}
        each={folded().rows}
        keyExtractor={(it) => it.id}
        initialScrollAtEnd
        keyboardDismissMode="interactive"
        maintainVisibleContentPosition={{ autoscrollToBottomThreshold: 120 }}
        onLoadMoreAtStart={() => void loadEarlier(props.id)}
        header={
          <View>
        <If when={(chatMore()[props.id] ?? 0) > 0}>
          <View role="button" accessibilityLabel="Load Earlier Messages" onPress={() => void loadEarlier(props.id)} class="mx-auto my-2 min-h-[36px] justify-center rounded-full bg-secondary px-4">
            <Text class="text-[14px] text-primary-text">Earlier Messages</Text>
          </View>
        </If>
        <If when={chatLoading() && !items().length}>
          <View class="items-center py-10">
            <Spinner size={18} />
          </View>
        </If>
          </View>
        }
        footer={
          <View>
        <Each of={sending()[props.id] ?? []} key={(s) => s.key}>
          {(s) => (
            <View class="items-end px-4 py-1.5 opacity-60">
              <View class="max-w-[85%] gap-1 rounded-[18px] bg-bubble px-3.5 py-2">
                <If when={splitQuote(s().text).quote}>
                  <QuoteBlock text={splitQuote(s().text).quote ?? ""} />
                </If>
                <Text class="text-[16px] leading-[22px] text-bubble-foreground">{splitQuote(s().text).text}</Text>
              </View>
            </View>
          )}
        </Each>
        <If when={(agent()?.queued?.length ?? 0) > 0}>
          <View class="gap-1 px-4 py-1.5">
            <Each of={agent()?.queued ?? []} key={(q) => q.key}>
              {(q) => (
                <View class="items-end">
                  <View class="max-w-[85%] gap-1 rounded-[18px] border border-dashed border-line px-3.5 py-2">
                    <If when={splitQuote(q().text).quote}>
                      <QuoteBlock text={splitQuote(q().text).quote ?? ""} />
                    </If>
                    <If when={splitQuote(q().text).text}>
                      <Text class="text-[16px] leading-[22px] text-muted-foreground">{splitQuote(q().text).text}</Text>
                    </If>
                  </View>
                  <View class="flex-row items-center">
                    <Text class="pr-1 text-[13px] text-faint">Queued</Text>
                    <QuietAction label="Edit" onPress={() => void editQueued(props.id, q())} />
                    <QuietAction label="Send Now" onPress={() => void sendQueuedNow(props.id, q())} />
                  </View>
                </View>
              )}
            </Each>
          </View>
        </If>
        {/* (Steps under way have their own line, with its spinner.) */}
        <If when={agent()?.state === "working" && agent()?.activity && !stepping()}>
          <View class="flex-row items-center gap-2 px-4 py-2">
            <Spinner size={12} role="info" />
            <Text class="text-[14px] text-muted-foreground">{agent()?.activity}</Text>
          </View>
        </If>
          </View>
        }
      >
        {(it) => <ChatRow chat={props.id} item={it} folded={folded} ends={ends} />}
      </List>
      <Latest of={latest} />
      </If>
      <BottomFade />
      <If when={agent()?.prompt}>
        <View class="w-full max-w-[820px] self-center">
          <PromptCard agent={() => agent()!} card={() => agent()!.prompt!} />
        </View>
      </If>
      {/* What a worker of its swarm asks: an answer sent here reaches it through the coordinator. */}
      <If when={agent()?.swarm?.ask}>
        <View class="border-t border-line bg-warning-tint px-4 py-2" accessible accessibilityLabel={`The swarm asks: ${agent()?.swarm?.ask ?? ""}`}>
          <Text class="text-[14px] leading-[20px] text-foreground" style={{ numberOfLines: 5 }}>{agent()?.swarm?.ask ?? ""}</Text>
        </View>
      </If>
      <If when={agent()}>
        <Composer agent={() => agent()!} inbox={inbox()} />
      </If>
    </View>
    <If when={pane()}>
      <CrewPane id={host()!} selected={host() === props.id ? undefined : props.id} onOpen={(id) => id !== props.id && (host() === props.id ? props.onOpen?.(id) : props.onSwap?.(id))} />
    </If>
    </View>
  );
}
