// One agent's (or Shepherd thread's) chat: its messages as the Mac app shows them (Markdown
// replies, tool rows folded to one line, a tap opens one), streamed live; a prompt card answerable
// by tap; and the composer, which sends, or queues while the agent works, and stops a turn.
import { cleanup, colorScheme, computed, effect, keyboardFrame, keymap, List, safeArea, signal, Text, untracked, View, windowSize, type InputRef, type ViewRef } from "nsh";
import { Input, MenuButton } from "nsh/base";
import { clockTime, firstLine, isBoardItem, isDreamItem } from "../lib/format";
import { choiceIn } from "../lib/choice";
import { newsRows, shapeOf, type News, type NewsRow } from "../lib/news";
import { dreamtOf, foldDreams } from "../lib/dreams";
import { foldFound, foundIn, looksOf } from "../lib/looks";
import { passedBy, passedHead, passedNote } from "../lib/passed";
import { DreamNote, FoundHead, LookLine, PassedCard, PassedLine } from "../ui/parts";
import { effortLabel, effortOptions, modeIcon, modelNow, modelOptions, modelText, modeNow, modeText, modeWord, runningModes, runsModel } from "../lib/controls";
import { foldChat, type Fold, type Folded } from "../lib/folds";
import { macOf } from "../lib/ids";
import type { Agent, ChatItem } from "../lib/types";
import { InboxTimeline, type OutOfSight } from "./Inbox";
import { dispatchOf, isAdeNote, noteHead } from "../lib/inbox";
import { splitAttached } from "../lib/attached";
import { BottomFade, TopFade, Under } from "../ui/Fade";
import { tapRefused, tapSent } from "../platform/haptics";
import { CrewPane, CrewStrip } from "./Crew";
import { NextWaiting, PromptCard } from "./PromptCard";
import { AsksLine, Choice, choiceOpen, openAsks, type Waiting as WaitingAsk } from "../ui/Choice";
import { NewLine, NewsHead } from "../ui/News";
import { followPlace } from "../ui/place";
import { Decision } from "../ui/Decision";
import { DiffView, Output } from "../ui/Diff";
import { FileChips } from "../ui/Files";
import { createLatest, Latest } from "../ui/Latest";
import { Pick, PickNote } from "../ui/Pick";
import { splitQuote, withQuote } from "../lib/quotes";
import {
  agentOf,
  backInField,
  decisionAnswered,
  draftOf,
  inboxDraft,
  inboxDraftTo,
  agentKey,
  isDecisionRead,
  isPaired,
  wroteTo,
  waitingList,
  markDecision,
  openChatId,
  setInboxDraft,
  unsentIn,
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
  type Mac,
  type Unsent,
  isGeneral,
  generals,
  several,
  macNameOf,
  shepherdOf,
  writeTo,
  chatLoading,
  chatMore,
  dialing,
  chats,
  chatsCame,
  closeChat,
  interrupt,
  loadEarlier,
  machineName,
  openChat,
  reconnect,
  resumeAgent,
  resuming,
  queuedRows,
  sendMessage,
  sending,
  statusOf,
  away,
  macAway,
  threadNamed,
  threadPlace,
  threadWith,
  workerWith,
  surveying,
  stopping,
} from "../store";
import { Icon, ShepherdAvatar, type IconName } from "../ui/Icon";
import { Header, IconButton, Pill, SwitchRow } from "../ui/kit";
import { Divider } from "../ui/Divider";
import { crewBeside, hideList, listHidden, wide } from "../ui/layout";
import { iconPressClass } from "../ui/motion";
import { Banner, Bubble, Empty, SmallButton, TextButton, Waiting } from "../ui/parts";
import { copy, Markdown } from "../ui/Reply";
import { Spinner, StatusMark } from "../ui/Status";
import { says, stands } from "../lib/stands";
import { turnsShown } from "../lib/turns";
import { act, actionsFor } from "../ui/Row";
import { tint } from "../ui/theme";
import { type } from "../ui/type";
import { discStyle, fieldSurface, glass, headerLeast } from "../ui/glass";

type Tool = Extract<ChatItem, { kind: "tool" }>;

/** The rows opened, by chat and row: two chats can have rows of the same ids (a fork, another Mac's). */
const expanded = signal<Record<string, boolean>>({});
const rowKey = (chat: string, id: string) => `${chat}\n${id}`;

const toggle = (key: string) => expanded.update((m) => ({ ...m, [key]: !m[key] }));

/** A step's line: its words start where a reply's do, its pressed ground a little before them. */
/** A worker's news opened to its steps. */
const newsKey = (chat: string, reply: string) => rowKey(chat, `news:${reply}`);
const stepClass = "min-h-[44px] max-w-full flex-row items-center gap-2 self-start rounded-[10px] px-2 hover:bg-hover active:bg-pressed";

/** A stretch of steps as one line; a tap opens it in place, and the line stays over its steps. */
function FoldRow(props: { chat: string; fold: Fold }) {
  const key = () => rowKey(props.chat, `fold:${props.fold.id}`);
  const open = () => !!expanded()[key()];
  return (
    <View class="px-2">
      <View
        role="button"
        accessibilityLabel={`${props.fold.summary}${props.fold.span ? ` · ${props.fold.span}` : ""}${props.fold.failed ? `, ${props.fold.failed} failed` : ""}`}
        accessibilityState={{ expanded: open(), busy: props.fold.live }}
        onPress={() => toggle(key())}
        class={stepClass}
      >
        <View class="w-[16px] items-center">
          <If when={props.fold.live} else={<Icon name="tool" size={16} tint={tint("faint")} />}>
            <Spinner size={12} />
          </If>
        </View>
        <Text class={`${type.second} min-w-0 shrink text-muted-foreground`} style={{ numberOfLines: 1, fontVariant: ["tabular-nums"] }}>{wide() ? props.fold.summary : props.fold.short}</Text>
        <If when={props.fold.span}>
          <Text class={`${type.second} shrink-0 text-faint`} style={{ fontVariant: ["tabular-nums"] }}>{props.fold.span}</Text>
        </If>
        <If when={props.fold.failed}>
          <Text class={`${type.second} shrink-0 text-destructive-text`}>{`· ${props.fold.failed} failed`}</Text>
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
    <View class="px-2">
      <View role="button" accessibilityLabel={`Thinking: ${first() || "…"}`} accessibilityState={text() ? { expanded: open() } : undefined} onPress={() => text() && toggle(key())} class={stepClass}>
        <View class="w-[16px] items-center">
          <Icon name="sparkle" size={16} tint={tint("faint")} />
        </View>
        <Text class={`${type.second} min-w-0 shrink text-muted-foreground ${open() ? "" : "italic"}`} style={{ numberOfLines: 1 }}>{open() ? "Thought" : first() || "Thinking…"}</Text>
        <If when={text()}>
          <Icon name={open() ? "chevron-down" : "chevron-right"} size={12} tint={tint("faint")} />
        </If>
      </View>
      <If when={open()}>
        <View class="ml-4 border-l border-line pl-4">
          <Markdown text={text()} class={type.second} quiet />
        </View>
      </If>
    </View>
  );
}

/** A row of the chat: itself, or in a folded stretch the line over its steps and those that show. */
function ChatRow(props: { chat: string; item: () => ChatItem; folded: () => Folded; ends: () => ReadonlySet<string>; /** The reply that may still grow. */ growing: () => string | undefined; news: () => ReadonlyMap<string, NewsRow>; /** The row "New" stands over. */ fresh: () => string | undefined; /** Its outer view. */ onView: (v: ViewRef) => void; onOpen?: (id: string) => void }) {
  // Computeds: the folds are worked out again on each streamed chunk, and a row whose own didn't change isn't drawn again.
  const at = computed(() => props.folded().of.get(props.item().id));
  const head = computed(() => !!at()?.head);
  const bare = computed(() => !!at()?.bare);
  const inside = computed(() => !!at());
  const news = computed(() => props.news().get(props.item().id));
  return (
    <View ref={(v: ViewRef) => props.onView(v)}>
      <If when={props.fresh() === props.item().id}>
        <NewLine />
      </If>
      <If when={head()}>
        <FoldRow chat={props.chat} fold={at()!.fold} />
      </If>
      <If when={!bare()}>
        <If when={inside()} else={<Item chat={props.chat} item={props.item} last={props.ends().has(props.item().id)} growing={props.growing() === props.item().id} news={news()?.at === "reply" ? news()!.news : undefined} onOpen={props.onOpen} />}>
          {/* Under the line, on a rule from its glyph. */}
          <View class="ml-6 border-l border-line">
            <Item chat={props.chat} item={props.item} />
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
    <View class="px-2">
      <View
        role="button"
        accessibilityLabel={`${props.item().title}, ${state() === "running" ? "running" : state() === "error" ? "failed" : "done"}`}
        accessibilityState={hasMore() ? { expanded: open() } : undefined}
        onPress={() => hasMore() && toggle(key())}
        class={stepClass}
      >
        <View class="w-[16px] items-center">
          <If when={state() === "running"}>
            <Spinner size={12} />
          </If>
          <If when={state() === "error"}>
            <Icon name="close" size={12} weight={2} tint={tint("destructive")} />
          </If>
          <If when={state() === "done"}>
            <Icon name="tool" size={16} tint={tint("faint")} />
          </If>
        </View>
        <Text class={`${type.second} min-w-0 shrink text-muted-foreground`} style={{ numberOfLines: 1 }}>
          {props.item().title}
        </Text>
        <If when={hasMore()}>
          <Icon name={open() ? "chevron-down" : "chevron-right"} size={12} tint={tint("faint")} />
        </If>
      </View>
      <If when={open()}>
        <View class="mx-2 mb-2 gap-2 rounded-[10px] border border-line bg-code px-3 py-2">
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

/** Under the last reply of a turn: whether it waits for the user's choice, when it came, and Copy. */
function ReplyFoot(props: { item: Extract<ChatItem, { kind: "assistant" }>; decision?: string }) {
  return (
    <View class="-mb-1 flex-row items-center">
      <If when={props.decision}>
        <View class="mr-3"><Decision of={props.decision!} /></View>
      </If>
      <Text class={`${type.note} text-faint`} style={{ fontVariant: ["tabular-nums"] }}>{clockTime(props.item.ts) ?? ""}</Text>
      <View role="button" accessibilityLabel="Copy Reply" onPress={() => copy(props.item.text, "Reply")} class={`h-[44px] w-[44px] items-center justify-center rounded-full hover:bg-hover active:bg-pressed ${props.item.ts ? "" : "-ml-3.5"}`}>
        <Icon name="copy" size={16} tint={tint("faint")} />
      </View>
    </View>
  );
}

function Item(props: { chat: string; item: () => ChatItem; /** Its turn's last reply. */ last?: boolean; /** More of it may come. */ growing?: boolean; /** The worker's news it tells. */ news?: News; onOpen?: (id: string) => void }) {
  const it = () => props.item();
  /** Another thread's words, in one of Shepherd's chats. */
  const passed = () => (it().kind === "user" && agentOf(props.chat)?.role === "bot" ? passedNote((it() as { text: string }).text) : undefined);
  /** The reply that one of Shepherd's threads waits on, or that was marked read: its key. (`asks` has it as the
   * thread's own machine knows it.) */
  const decision = () => {
    const a = agentOf(props.chat);
    if (a?.role !== "bot" || it().kind !== "assistant") return undefined;
    const key = `${props.chat}:${it().id}`;
    // (One with options says itself how it stands, and has its own way to be put away.)
    if (choice() && choiceOpen(props.chat, it().id, (it() as { text: string }).text) !== undefined) return undefined;
    return a.asks?.endsWith(`:${it().id}`) || isDecisionRead(key) ? key : undefined;
  };
  /** A worker's routine news: a line, until its steps are asked for. */
  const shows = () => !!expanded()[newsKey(props.chat, it().id)];
  const line = () => !!props.news && !shows() && shapeOf((it() as { text: string }).text, props.news) === "line";
  const worker = () => (props.news && props.onOpen ? workerWith(props.chat, props.news.short) : undefined);
  /** One of Shepherd's threads asks with options: they are buttons, once the reply is whole. */
  const choice = () => it().kind === "assistant" && !props.growing && agentOf(props.chat)?.role === "bot" && !!choiceIn((it() as { text: string }).text);
  // The user's message, the one it answers apart.
  const said = () => splitQuote((it() as { text?: string }).text ?? "", !!(it() as { images?: number }).images);
  return (
    <>
      {/* A worker's news the Mac typed into a Shepherd thread: one quiet line. */}
      <If when={it().kind === "user" && !foundIn(it() as any) && isAdeNote((it() as { text: string }).text)}>
        <View class="flex-row items-center gap-2 px-4 py-1">
          <Icon name="bolt" size={12} tint={tint("faint")} />
          <Text class={`${type.note} min-w-0 flex-1 text-muted-foreground`} style={{ numberOfLines: 1 }}>{noteHead((it() as { text: string }).text)}</Text>
        </View>
      </If>
      {/* A swarm's posts, or a worker's brief: a card, not the user's bubble. */}
      <If when={isBoardItem(it() as any)}>
        <View class="px-4 py-1.5">
          <View class="gap-2 rounded-[14px] border border-line bg-card px-4 py-3">
            <Text class={`${type.note} text-muted-foreground`}>{boardOf(it()) ? "From the board" : "Brief from the coordinator"}</Text>
            <Each of={boardOf(it()) ?? [{ seq: 0, from: "", text: (it() as { text: string }).text }]} key={(p) => p.seq}>
              {(p) => (
                <View class="gap-1">
                  <If when={p().from}>
                    <Text class={`${type.second} font-semibold text-foreground`}>{p().from === "you" ? "You" : p().from === "monitor" ? "Shepherd" : p().from}</Text>
                  </If>
                  <Markdown text={p().text} class={type.body} />
                </View>
              )}
            </Each>
          </View>
        </View>
      </If>
      <If when={it().kind === "user" && !isBoardItem(it() as any) && !isDreamItem(it() as any) && !passed() && !isAdeNote((it() as { text: string }).text)}>
        <View class="items-end gap-1 px-4 py-1.5">
          <If when={(it() as { swarm?: unknown }).swarm}>
            <Text class={`${type.note} text-faint`}>Started a swarm</Text>
          </If>
          <If when={splitAttached((it() as { text: string }).text).files.length}>
            <FileChips files={splitAttached((it() as { text: string }).text).files} />
          </If>
          {/* (The Mac keeps the pictures: here only that there were some.) */}
          <If when={(it() as { images?: number }).images}>
            <View class="min-h-[28px] flex-row items-center gap-2 rounded-full bg-bubble px-3">
              <Icon name="image" size={12} tint={tint("muted-foreground")} />
              <Text class={`${type.note} text-bubble-foreground`}>{(it() as { images?: number }).images === 1 ? "1 image attached" : `${(it() as { images?: number }).images} images attached`}</Text>
            </View>
          </If>
          <If when={splitAttached(said().text).text || said().quote}>
            <Bubble text={splitAttached(said().text).text} quote={said().quote} />
          </If>
        </View>
      </If>
      <If when={it().kind === "user" && isDreamItem(it() as any)}>
        <DreamNote line={dreamtOf(it())?.line ?? ""} live={!!dreamtOf(it())?.live} ts={it().ts} />
      </If>
      <If when={it().kind === "assistant"}>
        <View class="px-4 py-1.5">
          <If when={props.news}>
            <NewsHead news={props.news!} ts={line() ? it().ts : undefined} open={shows()} says={shows() ? "Hide its steps" : "Show its steps"} onPress={() => toggle(newsKey(props.chat, it().id))} />
          </If>
          <If when={!line()} else={<Markdown text={(it() as { text: string }).text} class={type.second} />}>
          <If when={choice()} else={<Markdown text={(it() as { text: string }).text} class={type.read} />}>
            <Choice thread={props.chat} item={it().id} text={(it() as { text: string }).text} said={(text) => <Markdown text={text} class={type.read} />} />
          </If>
          <If when={(it() as { summary?: true }).summary}>
            <Text class={`${type.note} text-faint`}>Summary</Text>
          </If>
          <If when={props.last} else={<If when={decision()}><Decision of={decision()!} /></If>}>
            <ReplyFoot item={it() as Extract<ChatItem, { kind: "assistant" }>} decision={decision()} />
          </If>
          </If>
          <If when={props.news && shows() && worker()}>
            <View class="flex-row"><SmallButton label="Open Worker" onPress={() => props.onOpen?.(worker()!.id)} /></View>
          </If>
        </View>
      </If>
      <If when={it().kind === "thinking"}>
        <ThinkingRow chat={props.chat} item={props.item as () => Extract<ChatItem, { kind: "thinking" }>} />
      </If>
      <Each of={looksOf(it() as any)} key={(l) => l.worker}>
        {(l) => {
          const w = () => workerWith(props.chat, l().worker);
          const busy = () => !!w() && !w()!.look?.done && !["ended", "snoozed", "needs"].includes(stands(w()!).standing);
          const asks = () => !!w() && !w()!.look?.done && stands(w()!).standing === "needs";
          return <LookLine head={l().survey ? (busy() ? "Getting to know the project" : "Got to know the project") : busy() ? "Looking into it" : "Looked into it"} question={l().question} at={busy() ? w()!.step : undefined} busy={busy()} asks={asks()} onOpen={w() && props.onOpen ? () => props.onOpen!(w()!.id) : undefined} />;
        }}
      </Each>
      <If when={foundIn(it() as any)}>
        <View class="gap-1 px-4 py-1.5">
          <FoundHead question={foundIn(it() as any)!.question} ts={it().ts} onOpen={workerWith(props.chat, foundIn(it() as any)!.id) && props.onOpen ? () => props.onOpen!(workerWith(props.chat, foundIn(it() as any)!.id)!.id) : undefined} />
          <Markdown text={foundIn(it() as any)!.answer} class={type.read} />
          <ReplyFoot item={{ id: it().id, kind: "assistant", text: foundIn(it() as any)!.answer }} />
        </View>
      </If>
      <Each of={passedBy(it() as any)} key="index">
        {(p) => {
          const to = () => threadWith(props.chat, p().thread);
          return <PassedLine to={to()?.label ?? (p().project ? `#${p().project}` : p().title)} text={passedHead(p().text)} onOpen={to() && props.onOpen ? () => props.onOpen!(to()!.id) : undefined} />;
        }}
      </Each>
      <If when={passed()}>
        <PassedCard from={threadNamed(props.chat, passed()!.name)?.label ?? (passed()!.name || "Shepherd")} text={passed()!.text} ts={it().ts} onOpen={threadNamed(props.chat, passed()!.name) && props.onOpen ? () => props.onOpen!(threadNamed(props.chat, passed()!.name)!.id) : undefined} />
      </If>
      <If when={it().kind === "tool" && !passedBy(it() as any).length && !looksOf(it() as any).length}>
        <ToolRow chat={props.chat} item={props.item as () => Tool} />
      </If>
      <If when={it().kind === "system"}>
        <Text class={`${type.note} px-8 py-2 text-center ${(it() as { tone?: string }).tone === "error" ? "text-destructive-text" : "text-muted-foreground"}`}>
          {(it() as { text: string }).text}
        </Text>
      </If>
      <If when={it().kind === "command"}>
        <View class="px-4 py-1">
          <Text class={`${type.mono} text-muted-foreground`}>{(it() as { text: string }).text}</Text>
        </View>
      </If>
    </>
  );
}

function Composer(props: { agent: () => Agent; inbox?: boolean; /** Its field, to put the cursor in. */ field: (f: InputRef | undefined) => void; /** A message was put at the chat's end. */ onSent: () => void }) {
  const text = () => draftOf(props.agent().id);
  // In the main chat, a bubble's Reply sends to its own Mac's Shepherd, quoting it.
  const target = () => (props.inbox ? inboxTarget() : null);
  /** Whom the field writes to: the one replied to, whom the draft is for, or the chat's agent. */
  const toId = () => target()?.id ?? (props.inbox ? inboxThread(props.agent().id) : props.agent().id);
  const toName = () => target()?.title ?? (props.inbox ? (inboxDraftTo()?.title ?? shepherdOf(toId())) : props.agent().title);
  // Undefined once it is gone: nothing goes to another in its place, no message and no Stop.
  const to = () => agentOf(toId());
  const working = () => to()?.state === "working" || to()?.state === "starting";
  const online = () => !!to() && statusOf(toId()).state === "online" && to()!.machineState !== "offline";
  const ended = () => props.agent().state === "ended";
  const write = (v: string) => (props.inbox ? setInboxDraft(toId(), v) : setDraft(props.agent().id, v));
  const send = async () => {
    const typed = text();
    if (!typed.trim() || !online()) return;
    const reply = target();
    const inbox = !!props.inbox;
    const id = toId();
    const whom = toName();
    const words = reply?.quote ? withQuote(reply.quote, typed.trim()) : typed;
    const decision = inbox ? decisionAnswered(id, reply?.decision) : undefined;
    write("");
    if (reply) inboxTarget.set(null);
    else if (inbox) wroteTo(id);
    tapSent();
    const going = sendMessage(id, words, { inbox, to: whom, decision });
    props.onSent();
    const why = await going;
    // Forgotten meanwhile: the words meant for that Mac go with it.
    if (!untracked(() => isPaired(id))) return;
    if (why === undefined) return void (decision && markDecision(decision, true));
    tapRefused();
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
    const going = sendMessage(untracked(() => otherPath(u.id)) ?? u.id, u.text, { again: true, inbox: u.inbox, to: u.to, decision: u.decision });
    props.onSent();
    const why = await going;
    if (why === undefined) return void (u.decision && markDecision(u.decision, true));
    if (!untracked(() => isPaired(u.id))) return;
    keepUnsent(u);
    toast(`Couldn't send to ${u.to}: ${why}`, "error");
  };
  // On a hardware keyboard Return sends, as on the Mac, and Shift-Return makes a new line. (These are its keys
  // alone: Return on the screen's keyboard makes a new line. While characters are being chosen, it is theirs.)
  const writing = signal(false);
  effect(() => {
    if (writing()) return keymap.bind({ enter: () => void send(), "mod+enter": () => void send() }, { when: "always" });
  });
  /** "Claude Code", or Shepherd: whom the field speaks to, in few words. */
  const whomShort = () => (to()?.role === "bot" ? "Shepherd" : (to()?.providerLabel ?? "it"));
  /** The user's own choice, when the one written to is gone. */
  const writeHere = () => writeTo(props.agent().id);
  // Above the keyboard while it shows, else above the home indicator.
  const bottom = () => Math.max(keyboardFrame().height, safeArea().bottom) + 8;
  return (
    <View class={`w-full max-w-[820px] self-center px-4 pt-2 ${glass() ? "" : "bg-background"}`} style={{ paddingBottom: bottom(), pointerEvents: "box-none" }}>
      {/* (What runs on beneath the field isn't pressed by a finger that lands just under it.) */}
      <If when={glass()}>
        <View class="absolute bottom-0 left-0 right-0" style={{ height: bottom() }} onStartShouldSetResponder={() => true} />
      </If>
      <Each of={unsentIn(props.agent().id)} key={(u) => u.key}>
        {(u) => (
          <Banner
            class="mb-2"
            tone="danger"
            label={`Not sent to ${u().to}`}
            text={`Not sent to ${u().to}`}
            lines={3}
            note={splitQuote(u().text).text}
            action={
              <View class="flex-row items-center">
                <TextButton label="Send Again" says={`Send Again to ${u().to}`} strong onPress={() => void again(u())} />
                <IconButton icon="close" label="Discard Message" tone="muted-foreground" onPress={() => dropUnsent(u().key)} />
              </View>
            }
          />
        )}
      </Each>
      <If when={ended()}>
        <Banner class="mb-2" text={props.agent().exitReason ?? "This agent has ended."} lines={4} action={<SmallButton label={resuming(props.agent().id) ? "Resuming…" : "Resume"} disabled={resuming(props.agent().id)} onPress={() => void resumeAgent(props.agent().id)} />} />
      </If>
      {/* (Gone: the row under this one says so.) */}
      <If when={target() && to()}>
        <Banner
          class="mb-2"
          label={target()?.quote ? `Replying to ${target()?.title}: ${target()?.quote}` : `Sends to ${target()?.title}`}
          text={`${target()?.quote ? "Replying to" : "To"} ${target()?.title ?? ""}`}
          note={target()?.quote ? firstLine(target()!.quote!, 80) : undefined}
          action={<IconButton icon="close" label={target()?.quote ? "Cancel Reply" : "Send Here Instead"} tone="muted-foreground" onPress={writeHere} />}
        />
      </If>
      <If when={props.inbox && !to()}>
        <Banner
          class="mb-2"
          tone="warning"
          label={`${toName()} isn't there any more`}
          text={`${toName()} is gone`}
          action={<SmallButton label={several() ? `Write to ${short(macNameOf(props.agent().id), 12)}` : "Write to Shepherd"} says={`Write to ${shepherdOf(props.agent().id)} Instead`} onPress={writeHere} />}
        />
      </If>
      {/* Each Mac has its own Shepherd: which one hears what is written here. */}
      <If when={props.inbox && !target() && generals().length > 1}>
        <View class="mb-2 flex-row flex-wrap items-center gap-2">
          <Text class={`${type.note} text-muted-foreground`}>To Shepherd on</Text>
          <Each of={generals()} key={(g) => g.id}>
            {(g) => {
              const off = () => (away(g().id) ? " (offline)" : "");
              return <Pill text={`${short(macNameOf(g().id))}${off()}`} label={`Write to ${shepherdOf(g().id)}${off()}`} selected={g().id === toId()} onPress={() => writeTo(g().id)} />;
            }}
          </Each>
        </View>
      </If>
      {/* Shepherd's: no field, only Take Over (and Hand Over in the actions locks it again). */}
      <If when={isManaged(props.agent().id) && !props.inbox}>
        <Banner
          label={`${shepherdOf(props.agent().id)} manages this agent`}
          text={`${shepherdOf(props.agent().id)} manages this agent`}
          note={["It reports to you", modelText(props.agent(), providerLists(props.agent().machine!)), props.agent().modeLabel].filter(Boolean).join(" · ")}
          action={<SmallButton label="Take Over" kind={props.agent().prompt ? "quiet" : "filled"} onPress={() => takeBack(props.agent().id)} />}
        />
      </If>
      <If when={!isManaged(props.agent().id) || props.inbox}>
      <If when={afterTurn()[toId()]}>
        <Text class={`${type.note} px-4 pb-2 text-muted-foreground`}>{afterTurn()[toId()]}</Text>
      </If>
      {/* One box, as on the Mac: the words over what runs them, and Send. */}
      <View class={fieldSurface()}>
        <Input
          ref={(f) => props.field(f ?? undefined)}
          onFocus={() => writing.set(true)}
          onBlur={() => writing.set(false)}
          accessibilityLabel="Message"
          placeholder={!to() ? "Message" : stopping(toId()) ? "Stopping…" : working() ? `Queue a message for ${whomShort()}` : `Message ${whomShort()}`}
          multiline
          value={text()}
          onChange={(e) => write(e.value)}
          class={`${type.body} max-h-[160px] min-h-[44px] px-4 pb-1 pt-3 text-foreground`}
        />
        <View class="min-h-[44px] flex-row items-center pl-2 pr-1">
          <View class="min-w-0 flex-1 flex-row items-center">
            <If when={to()}>
              <Controls agent={() => to()!} off={away(toId()) || to()!.machineState === "offline"} />
            </If>
          </View>
          <If when={working() && !text().trim()} else={<RoundAction icon="send" label="Send" disabled={!online() || !text().trim()} onPress={() => void send()} />}>
            <RoundAction icon="stop" busy={stopping(toId())} label={stopping(toId()) ? "Stopping…" : props.inbox && several() ? `Stop ${toName()}` : "Stop"} disabled={!online() || stopping(toId())} onPress={() => void interrupt(toId())} />
          </If>
        </View>
      </View>
      </If>
    </View>
  );
}

/** Send or Stop: a dark disc when there is something to do, else a soft one; a finger's room around it. */
function RoundAction(props: { icon: "send" | "stop"; label: string; disabled: boolean; busy?: boolean; onPress: () => void }) {
  return (
    <View role="button" accessibilityLabel={props.label} accessibilityState={{ disabled: props.disabled }} onPress={() => !props.disabled && props.onPress()} class={`h-[44px] w-[44px] items-center justify-center ${props.disabled ? "" : iconPressClass}`}>
      <View class={`h-[32px] w-[32px] items-center justify-center rounded-full ${props.disabled ? "bg-selection" : props.icon === "stop" ? "bg-foreground dark:bg-selection" : "bg-foreground"}`}>
        {/* (Stop is lit as long as the agent works: in the dark, quietly.) */}
        <If when={props.busy} else={<Icon name={props.icon} size={props.icon === "stop" ? 12 : 16} weight={2.2} tint={tint(props.disabled ? "faint" : props.icon === "stop" && colorScheme() === "dark" ? "foreground" : "background")} />}>
          <Spinner size={16} />
        </If>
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
  const stopped = () => (props.off ? "It is offline." : a().state === "ended" ? (a().asleep ? "Snoozed. Send a message to wake it." : "Ended. Resume it first.") : a().prompt ? "Answer its question first." : "");
  /** Claude Code (its thinking) and Antigravity keep a pick as the user's own default. */
  const kept = (what: "model" | "effort") => a().provider === "agy" || (a().provider === "claude" && what === "effort");
  const foot = (what: "model" | "effort" | "mode") => <PickNote text={stopped() || (what !== "mode" && kept(what) ? "Also used for new sessions." : "")} />;
  const efforts = () => effortOptions(lists(), a().provider, runsModel(a()));
  const pi = () => a().provider === "pi";
  const Label = (p: { icon?: IconName; text: string }) => (
    <View class="min-w-0 shrink flex-row items-center gap-1">
      <If when={p.icon}>
        <Icon name={p.icon!} size={16} tint={tint("muted-foreground")} />
      </If>
      <If when={p.text}>
        <Text class={`${type.second} min-w-0 shrink text-muted-foreground`} style={{ numberOfLines: 1 }}>{p.text}</Text>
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
              {/* (Its words under the list's glyphs.) */}
              <View class="-mx-1 overflow-hidden rounded-[10px]">
                <SwitchRow label="Plan Mode" note="Makes a plan first" on={!!a().plan} onChange={(on) => void pickPlan(props.agent().id, on)} />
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
  const choose = (id: string) => {
    if (id !== "unread") return void act(a(), id);
    // An open chat is read at once: out of it first, or the mark wouldn't last.
    const x = a();
    props.onLeave();
    whenClosed(x.id, () => void act(x, id));
  };
  return (
    <MenuButton items={actionsFor(a())} title={isGeneral(a().id) && several() ? shepherdOf(a().id) : undefined} accessibilityLabel="Agent Actions" onSelect={(e) => choose(e.id)} class={`h-[44px] w-[44px] items-center justify-center rounded-full ${glass() ? "" : "hover:bg-hover active:bg-pressed"}`} style={discStyle()}>
      <Icon name="more" size={22} tint={tint(glass() ? "foreground" : "primary")} />
    </MenuButton>
  );
}

export function Chat(props: { id: string; onBack?: () => void; backLabel?: string; onOpen?: (id: string) => void; /** Out of this chat. */ onLeave?: () => void; /** Another worker of the same thread in its place. */ onSwap?: (id: string) => void; /** Its workers, on a page of their own. */ onCrew?: () => void; /** The same chat, another way. */ onMove?: (id: string) => void }) {
  // (Latched: opened, it is read at once, and with several Macs one may be heard of only later.)
  let unread = false;
  effect(() => {
    if (isGeneral(props.id) ? generals().some((g) => g.unread) : agentOf(props.id)?.unread) unread = true;
  });
  // (Not when the asking is over: out of reach, there was no answer, and what is held may be old.)
  const before = untracked(chatsCame)[props.id] ?? 0;
  const ready = computed(() => (chatsCame()[props.id] ?? 0) > before);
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
  // In the main chat, the Shepherd that is written to (while it is there).
  const agent = () => (isGeneral(props.id) ? agentOf(inboxThread(props.id)) : undefined) ?? agentOf(props.id);
  const shown = turnsShown();
  const inTurn = computed(() => shown(props.id, ["working", "starting", "blocked"].includes(agent()?.state ?? ""), chats()[props.id] ?? []));
  // (A dream's turn is one row.)
  const all = computed(() => foldFound(foldDreams(chats()[props.id] ?? [], inTurn())));
  /** A worker's news and the reply it brought are one: its note and the steps to the reply show when asked for. */
  const news = computed(() => {
    const out = new Map<string, NewsRow>();
    if (agentOf(props.id)?.role === "bot") for (const [i, r] of newsRows(all(), inTurn(), (it) => !!dispatchOf(it) || !!passedBy(it).length || !!looksOf(it).length)) out.set(all()[i]!.id, r);
    return out;
  });
  const items = computed(() => (news().size ? all().filter((it) => (news().get(it.id)?.at ?? "reply") === "reply" || expanded()[newsKey(props.id, news().get(it.id)!.reply)]) : all()));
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
  // (One that was whole stays so as the next turn begins: its agent works before the message that started it is here.)
  let whole = "";
  const growing = computed(() => {
    const it = items().at(-1);
    if (it?.kind !== "assistant") return undefined;
    const now = `${it.id}:${it.text.length}`;
    if (agent()?.state !== "working" && agent()?.state !== "starting") whole = now;
    return whole === now ? undefined : it.id;
  });
  const steps = computed(() => new Set((chats()[props.id] ?? []).filter((it) => it.kind === "tool" || it.kind === "thinking").map((it) => it.id)));
  /** In glass, what floats over the chat's top and bottom, as measured. */
  const over = signal(untracked(headerLeast));
  const below = signal(0);
  /** The field and what stands between it and a card that asks. */
  const foot = signal(0);
  const room = () => (glass() ? { top: over(), bottom: below() } : { top: 0, bottom: 0 });
  const latest = createLatest(room);
  const inboxLatest = createLatest(room);
  /** The main chat's own. */
  const inboxAsks = signal<OutOfSight | undefined>(undefined);
  const fresh = followPlace({
    key: agentKey(props.id),
    latest,
    unread: () => unread,
    ready,
    // (All it holds, folded or not: what was seen last may have gone into a line since.)
    ids: () => (isGeneral(props.id) ? [] : (chats()[props.id] ?? []).map((it) => it.id)),
    rows: () => (isGeneral(props.id) ? [] : folded().rows.map((r) => r.id)),
    says: (id) => !steps().has(id),
    earlier: () => loadEarlier(props.id),
  });
  /** Questions of its that wait, out of sight. */
  const asks = computed(() => (isGeneral(props.id) || !latest.sight() || agentOf(props.id)?.role !== "bot" || agent()?.prompt ? [] : openAsks(props.id).filter((a) => ![...latest.sight()!].some(a.is))));
  const showAsk = async (a: WaitingAsk) => {
    for (let n = 0; n < 10; n++) {
      const index = untracked(folded).rows.findIndex((r) => a.is(r.id));
      if (index >= 0) return latest.to(index);
      if (!(await loadEarlier(props.id))) break;
    }
    toast("Couldn't find the question.");
  };
  let field: InputRef | undefined;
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
  // Shepherd's main chat: bubbles, not its steps; with several Macs each one's.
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
  /** An answer went from here: what waits next is offered, once. */
  const cleared = signal(false);
  let asked = !!untracked(() => agentOf(props.id)?.asks);
  effect(() => {
    const now = !!agentOf(props.id)?.asks;
    if (asked && !now) cleared.set(true);
    asked = now;
  });
  const waitingElse = computed(() => waitingList().filter((w) => w.id !== props.id));
  const next = () => (props.onSwap ? waitingElse()[0] : undefined);
  /** To another Mac's Shepherd, unless what is typed is meant for this one. */
  const answer = (general: string) => {
    if (draftOf(props.id)) return toast("Send or clear your message first.");
    writeTo(general);
  };
  // A reply that has words waits with them; one without goes.
  cleanup(() => wasInbox && !untracked(drafts)["inbox"] && inboxTarget.set(null));
  const title = () => {
    const a = agent();
    if (!a) return gone() ? "Shepherd" : "Chat";
    if (a.role === "bot") return (a.thread?.kind ?? "general") === "general" ? "Shepherd" : a.title;
    return a.title;
  };
  const subtitle = () => {
    const a = agent();
    if (!a) return undefined;
    // (The main chat's title is Shepherd already.)
    if (inbox()) return [threadPlace(a.id), says(stands(a))].filter(Boolean).join(" · ");
    const where = a.role === "bot" ? (threadPlace(a.id) ? `Shepherd on ${short(threadPlace(a.id)!, 18)}` : "Shepherd") : `${a.providerLabel} · ${short(machineName(a.machine), 16)}`;
    return `${where} · ${says(stands(a))}`;
  };
  // (A drop that is over in a moment changes nothing here: Row.tsx ▸ macAway. A machine's too.)
  const cut = () => away(agent()?.id ?? props.id);
  const machineGone = signal(untracked(() => agent()?.machineState === "offline"));
  const machineOff = computed(() => agent()?.machineState === "offline");
  let brief: ReturnType<typeof setTimeout> | undefined;
  effect(() => {
    clearTimeout(brief);
    if (!machineOff()) machineGone.set(false);
    else if (!untracked(machineGone)) brief = setTimeout(() => machineGone.set(true), 2000);
  });
  cleanup(() => clearTimeout(brief));
  const loaded = () => (inbox() ? generals().some((g) => chats()[g.id]?.length) : items().length > 0);
  const own = () => macs().find((m) => m.key === macOf(agent()?.id ?? props.id));
  const missing = () => macs().filter((m) => macAway(m) && m.status().state !== "connecting");
  /** The Macs that Try Again reaches for: not one that refuses this device, or speaks another version. */
  const lost = () => (cut() ? [own()] : inbox() ? missing() : []).filter((m) => m?.status().state === "offline") as Mac[];
  const connecting = () => (cut() && dialing(own()) ? own() : lost().find(dialing));
  const note = () => {
    if (connecting()) return `Connecting to ${macName(connecting())}…`;
    if (cut()) {
      const s = own()?.status();
      if (s && s.state !== "offline" && s.error) return s.error;
      return `${macNameOf(agent()?.id ?? props.id)} is offline. ${loaded() ? "Newer messages may be missing." : "This chat loads when it is back."}`;
    }
    if (machineGone()) return `${machineName(agent()?.machine)} is offline.`;
    return inbox() && several() && missing().length ? `${listed(missing().map(macName))} ${missing().length > 1 ? "are" : "is"} offline: newer messages there may be missing.` : "";
  };
  const offline = () => cut() || machineGone();
  /** Read, and there is nothing in it: what to do here. */
  const blank = () => !!chats()[props.id] && !items().length && !sending()[props.id]?.length && !queuedRows(props.id).length && !agent()?.prompt && !agent()?.activity && !!agent();
  // Beside the chat where there is room; else a line over it opens them.
  // A worker's chat keeps the pane of the thread it works for, with itself marked.
  const host = () => (crewOf(props.id).length ? props.id : crewHome(props.id));
  const pane = () => crewBeside() && !!host() && crewOf(host()).length > 0;
  return (
    <View class="flex-1 flex-row bg-background">
    <View class="min-w-0 flex-1">
      {/* (In glass what is over the chat floats, and it runs on under it: so much room at its ends.) */}
      <View class={glass() ? "absolute left-0 right-0 top-0 z-30" : ""} style={{ pointerEvents: "box-none" }} onLayout={(e) => over.set(Math.round(e.bounds.size.height))}>
      <Under at="top" height={over() + 24} />
      <Header
        over
        title={title()}
        subtitle={
          <View class="flex-row items-center gap-1">
            <If when={agent() && !offline() && stands(agent()!).mark !== "none"}>
              <StatusMark of={stands(agent()!)} size={12} />
            </If>
            <Text class={`${type.note} min-w-0 shrink text-muted-foreground`} style={{ numberOfLines: 1 }}>{subtitle() ?? ""}</Text>
          </View>
        }
        onBack={props.onBack}
        backLabel={props.backLabel ?? "Home"}
        left={
          <If when={wide()}>
            <IconButton glass icon="sidebar" label={listHidden() ? "Show List" : "Hide List"} onPress={() => hideList(!listHidden())} />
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
        <View class={`w-full max-w-[820px] self-center px-4 pb-2 ${glass() ? "pt-2" : "pt-1"}`}>
          <Banner
            tone={connecting() ? "plain" : "warning"}
            busy={!!connecting()}
            label={offline() && !connecting() ? "Offline" : note()}
            text={note()}
            lines={4}
            action={
              <If when={lost().length && !connecting()}>
                <SmallButton label="Try Again" onPress={() => lost().forEach((m) => reconnect(m))} />
              </If>
            }
          />
        </View>
      </If>
      </View>
      <If when={!note() && !glass()}>
        <TopFade />
      </If>
      <If when={inbox()}>
        <InboxTimeline onAsks={(of) => inboxAsks.set(of)} room={room} id={props.id} unread={() => unread} latest={inboxLatest} onReply={() => field?.focus()} onOpen={(id) => props.onOpen?.(id)} onAnswer={answer} />
      </If>
      {/* Its Shepherd is gone and no other Mac has one: the page moves on when one is back. */}
      <If when={gone() && !other()}>
        <View class="flex-1 justify-center">
          <Empty text={several() ? "Shepherd isn't running on your Macs." : "Shepherd isn't running on your Mac."} />
        </View>
      </If>
      <If when={!inbox() && !(gone() && !other())}>
      <List
        class="w-full max-w-[820px] flex-1 self-center"
        contentStyle={{ paddingTop: 8 + room().top, paddingBottom: 8 + room().bottom }}
        scrollbarInset={room()}
        ref={latest.ref}
        onScroll={latest.onScroll}
        onScrollDragStart={latest.onMoved}
        onViewableItemsChange={(v) => latest.onSight(v.viewableItems.map((t) => t.item.id))}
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
          <View class="items-center py-2">
            <SmallButton label="Earlier Messages" says="Load Earlier Messages" onPress={() => void loadEarlier(props.id)} />
          </View>
        </If>
        <If when={chatLoading() && !items().length}>
          <Waiting />
        </If>
        <If when={blank()}>
          <Empty
            face={agent()?.role === "bot" ? <ShepherdAvatar size={48} mood="sit" /> : undefined}
            text={agent()?.role === "bot" ? "Tell Shepherd what you want done." : isManaged(props.id) || !["idle", "starting"].includes(agent()?.state ?? "") ? "No messages yet." : `Tell ${agent()?.providerLabel} what to do.`}
          />
        </If>
          </View>
        }
        footer={
          <View>
        <Each of={sending()[props.id] ?? []} key={(s) => s.key}>
          {(s) => (
            <View class="items-end px-4 py-1.5 opacity-60">
              <Bubble text={splitQuote(s().text).text} quote={splitQuote(s().text).quote} />
            </View>
          )}
        </Each>
        <If when={queuedRows(props.id).length}>
          <View class="gap-1 px-4 py-1.5">
            <Each of={queuedRows(props.id)} key={(q) => q.key}>
              {(q) => (
                <View class="items-end">
                  <Bubble queued text={splitQuote(q().text).text} quote={splitQuote(q().text).quote} />
                  <View class="flex-row items-center">
                    <Text class={`${type.note} pr-1 text-muted-foreground`}>Queued</Text>
                    {/* (The Mac has yet to say it has it: nothing to do with it before.) */}
                    <TextButton label="Edit" disabled={!q().at} onPress={() => {
                      if (!q().at) return;
                      if (!draftOf(props.id).trim()) field?.focus();
                      void editQueued(props.id, q().at!);
                    }} />
                    <TextButton label="Send Now" disabled={!q().at} onPress={() => q().at && void sendQueuedNow(props.id, q().at!)} />
                  </View>
                </View>
              )}
            </Each>
          </View>
        </If>
        {/* Its project being explored: begun by itself or by /explore, so no step of its own says so. */}
        <Each of={surveying(props.id)} key={(a) => a.id}>
          {(a) => <LookLine head="Getting to know the project" question="" at={a().step} busy={stands(a()).standing !== "needs"} asks={stands(a()).standing === "needs"} onOpen={props.onOpen ? () => props.onOpen!(a().id) : undefined} />}
        </Each>
        {/* (Steps under way have their own line, with its spinner.) */}
        <If when={agent()?.state === "working" && agent()?.activity && !stepping() && !offline()}>
          <View class="flex-row items-center gap-2 px-4 py-2">
            <Spinner size={12} role="info" />
            <Text class={`${type.second} min-w-0 shrink text-muted-foreground`}>{agent()?.activity}</Text>
          </View>
        </If>
          </View>
        }
      >
        {(it) => <ChatRow chat={props.id} item={it} folded={folded} ends={ends} growing={growing} news={news} fresh={fresh} onView={(v) => latest.row(v, () => it().id)} onOpen={props.onOpen} />}
      </List>
      </If>
      <If when={!glass()}>
        <BottomFade />
      </If>
      <View class={glass() ? "absolute bottom-0 left-0 right-0 z-20" : ""} style={{ pointerEvents: "box-none" }} onLayout={(e) => below.set(Math.round(e.bounds.size.height))}>
      <Under at="bottom" height={below() + 12} />
      <If when={!(gone() && !other())}>
        <Latest of={inbox() ? inboxLatest : latest} />
      </If>
      <If when={(inbox() ? inboxAsks()?.asks() : asks())?.length}>
        <View class="w-full max-w-[820px] self-center">
          <AsksLine asks={(inbox() ? inboxAsks()?.asks() : asks()) ?? []} onShow={(a) => void (inbox() ? inboxAsks()?.show(a) : showAsk(a))} />
        </View>
      </If>
      <If when={agent()?.prompt}>
        <View class="w-full max-w-[820px] self-center">
          <PromptCard agent={() => agent()!} card={() => agent()!.prompt!} most={glass() ? () => Math.max(120, windowSize().height - over() - foot() - 16) : undefined} onAnswered={() => cleared.set(true)} />
        </View>
      </If>
      <View style={{ pointerEvents: "box-none" }} onLayout={(e) => foot.set(Math.round(e.bounds.size.height))}>
      <If when={cleared() && !agent()?.prompt && next()}>
        <View class="w-full max-w-[820px] self-center">
          <NextWaiting next={next()!} more={waitingElse().length - 1} onOpen={(id) => props.onSwap?.(id)} />
        </View>
      </If>
      {/* What a worker of its swarm asks: an answer sent here reaches it through the coordinator. */}
      <If when={agent()?.swarm?.ask}>
        <View class="w-full max-w-[820px] self-center px-4 pb-1">
          <Banner tone="warning" label={`The swarm asks: ${agent()?.swarm?.ask ?? ""}`} text={agent()?.swarm?.ask ?? ""} lines={5} />
        </View>
      </If>
      <If when={agent()}>
        <Composer agent={() => agent()!} inbox={inbox()} field={(f) => (field = f)} onSent={() => (inbox() ? inboxLatest : latest).sent()} />
      </If>
      </View>
      </View>
    </View>
    <If when={pane()}>
      <CrewPane id={host()!} selected={host() === props.id ? undefined : props.id} onOpen={(id) => id !== props.id && (host() === props.id ? props.onOpen?.(id) : props.onSwap?.(id))} />
      <Divider side="crew" label="Workers width" />
    </If>
    </View>
  );
}
