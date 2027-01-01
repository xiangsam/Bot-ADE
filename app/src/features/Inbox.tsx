// Shepherd's main chat (the "Inbox" of the code): daily talk and work with no project. Its own
// conversation only, as bubbles: what the user said on the right, Shepherd's replies on the left, no
// tools or thinking; the workers a reply dispatched sit in its bubble. Projects and topics have their
// own threads. Reply on a bubble quotes it.
import { cleanup, computed, effect, List, signal, Text, untracked, View, type ListRef } from "nsh";
import { glides, reduced, WHEEL_LINE } from "../ui/motion";
import { TextView } from "nsh/base";
import type { Agent, ChatItem } from "../lib/core";
import { clockTime, stripFeed } from "../lib/format";
import { dreamtOf, foldDreams } from "../lib/dreams";
import { foldFound, foundIn, type Found } from "../lib/looks";
import { passedBy, passedNote, type PassedOn } from "../lib/passed";
import { followGreetings, HolidayFalls } from "./Greeting";
import { isQuietReply, queuedText, routineHead, routineNote, routinesMade, type Made } from "../lib/routines";
import { codeActions, followLink, linkMenu, type LinkPress } from "./links";
import { QuietChecks, RoutineCard } from "./BotHub";
import { keptIn, type Kept } from "../lib/kept";
import { KeptLine } from "./Kept";
import { isDecisionRequest } from "../lib/decisions";
import { newsOf, reportOf, shapeOf, type News } from "../lib/report";
import { NewsLine, quoteFor, ReportBody } from "./Report";
import { splitAttached } from "../lib/attached";
import { quotedIn, quoteOf, splitQuote } from "../lib/quotes";
import { askNote, asksOf, askStates, type Asked } from "../lib/asks";
import { linkFolderFiles } from "../lib/filelinks";
import { linkWorkers, workerOfNode, WORKER_EXTENSION } from "../lib/workerlinks";
import { laterCount, inTurn, jumpRequest, setInSight, agentFolders, chatFull, earlierCount, loadEarlier, workerNames, agentById, botAgent, botThreads, chatOf, chatTextClass, inboxTarget, isDecisionRead, markDecision, removeQueued, select, sendQueuedNow, setInboxTarget, setOpenDecisions, threadKind, threadTitle, toast, focusComposer } from "../store";
import { tr } from "../lib/i18n";
import { statusOf } from "../lib/status";
import { Icon } from "../ui/Icon";
import { markdownClasses } from "../ui/markdown";
import { Spinner, StatusDot } from "../ui/Status";
import { BAR, glass } from "../ui/glass";
import { tint } from "../ui/theme";
import { TopFade } from "../ui/TopFade";
import { expanded, toggle, askHead, AskLine, askThread, AttachedFiles, BotBar, BotProfile, COLUMN, DreamNote, FoundAnswer, PassedCard, PassedLine, dispatchOf, isAdeNote, QuoteBlock, Thumbnails, WorkerChip, doingNow, flash, Flash, runsWith, ShowOriginal, TranslateButton, TextAction, lookingFor } from "./ChatView";
import { Presence } from "../ui/Presence";
import { autoTranslate, languageLabel, originalOf, shownText as readText } from "../translate";

/** `working`: its last turn isn't over. */
export type InboxSource = { id: string; title: string; general: boolean; items: readonly ChatItem[]; working?: boolean; /** How its questions to other threads stand. */ asked?: ReturnType<typeof askStates> };
export type InboxBubble =
  | { kind: "user"; key: string; thread: string; title: string; general: boolean; text: string; quote?: string; ts?: string; files?: string[]; images?: string[]; attached?: number }
  /** Routines that had nothing to report, one after another: one line for all of them. */
  | { kind: "quiet"; key: string; thread: string; title: string; general: boolean; text: ""; names: string[]; times: number; /** What was said on the way all the same. */ said: { text: string; ts?: string }[]; /** It ended without a word. */ mute?: true; ts?: string }
  /** A dream: one line for the whole of it. */
  | { kind: "dream"; key: string; thread: string; title: string; general: boolean; text: string; live: boolean; ts?: string }
  /** What a worker found for it, in its own words. */
  | { kind: "found"; key: string; thread: string; title: string; general: boolean; text: string; found: Found; ts?: string }
  /** Another thread's words, typed in for it. */
  | { kind: "passed"; key: string; thread: string; title: string; general: boolean; text: string; name: string; ts?: string }
  | { kind: "reply"; key: string; thread: string; title: string; general: boolean; text: string; /** What it passed to other threads in this turn. */ passes?: PassedOn[]; /** Routines made or changed in this turn. */ routines?: Made[]; /** What was written down of the user in it. */ kept?: Kept[]; workers: string[]; /** Questions put to other threads in this turn. */ asks?: Asked[]; tag?: string; /** The thread whose answer brought it. */ from?: { name: string; thread?: string }; ts?: string; decision?: true; news?: News; /** Its text is all there: something came after it, or its turn is over. */ whole?: true };

/** A message the core typed for a thread ("[From the Inbox] …"), as the user wrote it. */
const MOVING = /^\s*\[ADE\] Your notes move/;
const fromPrefix = /^\[From (?:the Inbox|the main chat|“[^”]*”)\]\s*/;

/** The threads' bubbles in one timeline. Each thread's own order holds (a row without a time
 * goes with the one before it); across threads, by time. */
export function inboxBubbles(sources: readonly InboxSource[]): InboxBubble[] {
  const all: { b: InboxBubble; at: number; src: number; n: number }[] = [];
  sources.forEach((src, si) => {
    let last = 0;
    let workers: string[] = [];
    let asks: Asked[] = [];
    let routines: Made[] = [];
    let kept: Kept[] = [];
    let passes: PassedOn[] = [];
    /** The routine whose turn this is, and where its bubbles begin. */
    let routine: { id: string; title: string; from: number; once: boolean } | undefined;
    const asked = src.asked ?? askStates(src.items, undefined, true);
    let from: { name: string; thread?: string } | undefined;
    let tag: string | undefined;
    let n = 0;
    const push = (b: InboxBubble) => {
      const t = b.ts ? Date.parse(b.ts) : NaN;
      last = Number.isFinite(t) ? Math.max(last, t) : last;
      all.push({ b, at: last, src: si, n: n++ });
    };
    const base = { thread: src.id, title: src.title, general: src.general };
    // A worker's news goes to the reply that ends its turn; two notes answered at once stay a plain update.
    let news: News | undefined;
    let last_: Extract<InboxBubble, { kind: "reply" }> | undefined;
    let lastItem: Extract<ChatItem, { kind: "assistant" }> | undefined;
    let waiting = false;
    const settle = () => {
      if (last_) last_.whole = true;
      if (news && last_ && !waiting && shapeOf(lastItem!, news)) (last_.news = news), delete last_.tag;
      // A routine's turn that ended with nothing said: known here at least.
      if (routine && all.length === routine.from && !workers.length && !asks.length && !passes.length && !routines.length && !kept.length) push({ kind: "quiet", key: `${src.id}:${routine.id}:mute`, ...base, text: "", names: [routine.title], times: 1, said: [], mute: true });
      routine = undefined;
      waiting = !!news && !last_;
      news = last_ = undefined;
    };
    for (const it of foldFound(foldDreams(src.items, !!src.working))) {
      if (last_) last_.whole = true;
      if (it.kind === "user") {
        // Its turn ended with nothing said: what it asked isn't the next reply's.
        if (asks.length || passes.length || routines.length || kept.length) push({ kind: "reply", key: `${src.id}:${it.id}:asks`, ...base, text: "", workers: [], ...(routines.length ? { routines } : {}), ...(kept.length ? { kept } : {}), ...(asks.length ? { asks } : {}), ...(passes.length ? { passes } : {}) });
        asks = [];
        passes = [];
        routines = [];
        kept = [];
        settle();
        news = newsOf(it);
        from = undefined;
        const due = routineNote(it.text);
        routine = due && { id: it.id, title: due.title, from: all.length, once: due.once };
        if (due) {
          tag = routineHead(due);
          continue;
        }
        const dreamt = dreamtOf(it);
        if (dreamt) {
          tag = undefined;
          push({ kind: "dream", key: `${src.id}:${it.id}`, ...base, text: dreamt.line, live: dreamt.live, ts: it.ts });
          continue;
        }
        // A worker's news or a routine the core typed in: a tag on the reply it brings.
        const between = askNote(it.text);
        if (between) {
          tag = askHead(between);
          from = { name: between.name, ...(between.thread ? { thread: between.thread } : {}) };
          continue;
        }
        const found = foundIn(it);
        if (found) {
          tag = undefined;
          push({ kind: "found", key: `${src.id}:${it.id}`, ...base, text: found.answer, found, ts: it.ts });
          continue;
        }
        if (isAdeNote(it.text)) {
          tag = MOVING.test(it.text) ? "Notes moved" : /^\s*\[ADE\] Your notes are back/.test(it.text) ? "Notes put back" : /routine/i.test(it.text) ? "Routine" : "Worker update";
          continue;
        }
        const passed = passedNote(stripFeed(it.text));
        if (passed) {
          tag = undefined;
          push({ kind: "passed", key: `${src.id}:${it.id}`, ...base, text: passed.text, name: passed.name, ts: it.ts });
          continue;
        }
        const { quote, text: said } = splitQuote(stripFeed(it.text).replace(fromPrefix, ""), !!it.images || !!it.imagePaths?.length);
        const { text, files } = splitAttached(said);
        const images = it.imagePaths ?? [];
        // Images the CLI names no files for: said, not shown.
        const attached = images.length ? 0 : (it.images ?? 0);
        if (!text.trim() && !files.length && !images.length && !attached) continue;
        tag = undefined;
        push({ kind: "user", key: `${src.id}:${it.id}`, ...base, text, ...(quote ? { quote } : {}), ...(files.length ? { files } : {}), ...(images.length ? { images } : {}), ...(attached ? { attached } : {}), ts: it.ts });
      } else if (it.kind === "assistant") {
        if (!it.text?.trim()) continue;
        if (routine && !routine.once && isQuietReply(it.text) && !workers.length && !asks.length && !passes.length && !routines.length && !kept.length) {
          // What it said on the way ("Checking…") goes too; what it started stays.
          const began = all.slice(routine.from).findIndex((x) => x.b.kind !== "reply" || x.b.workers.length || x.b.asks?.length || x.b.passes?.length || x.b.routines?.length || x.b.kept?.length);
          const said = began < 0 ? all.splice(routine.from).map((x) => ({ text: x.b.text, ts: x.b.ts })) : [];
          const before = all.at(-1)?.b;
          if (before?.kind === "quiet" && !before.mute && before.thread === src.id) {
            before.times++;
            if (!before.names.includes(routine.title)) before.names.push(routine.title);
            before.said.push(...said);
            before.ts = it.ts;
          } else push({ kind: "quiet", key: `${src.id}:${it.id}`, ...base, text: "", names: [routine.title], times: 1, said, ts: it.ts });
          routine = undefined;
          last_ = undefined;
          tag = from = undefined;
          continue;
        }
        lastItem = it;
        push((last_ = { kind: "reply", key: `${src.id}:${it.id}`, ...base, text: it.text, workers, ...(routines.length ? { routines } : {}), ...(kept.length ? { kept } : {}), ...(asks.length ? { asks } : {}), ...(passes.length ? { passes } : {}), ...(tag ? { tag } : {}), ...(from ? { from } : {}), ts: it.ts, ...(isDecisionRequest(it.text) || reportOf(it)?.ask ? { decision: true as const } : {}) }));
        workers = [];
        asks = [];
        passes = [];
        routines = [];
        kept = [];
        tag = from = undefined;
      } else if (it.kind === "tool") {
        kept = [...kept, ...keptIn(it)];
        for (const made of routinesMade(it)) routines = [...routines.filter((r) => r.id !== made.id), made];
        const w = dispatchOf(it);
        if (w && !workers.includes(w)) workers = [...workers, w];
        const on = passedBy(it);
        if (on.length) passes = [...passes, ...on];
        const put = asksOf(it);
        if (put.length) asks = [...asks, ...put.map((x) => ({ ...x, ...asked(x.id) }))];
      }
    }
    if (!src.working) settle();
    // Workers dispatched in a turn that hasn't replied yet: their own bubble.
    if (workers.length || asks.length || passes.length || routines.length || kept.length) push({ kind: "reply", key: `${src.id}:workers`, ...base, text: "", workers, ...(routines.length ? { routines } : {}), ...(kept.length ? { kept } : {}), ...(asks.length ? { asks } : {}), ...(passes.length ? { passes } : {}) });
  });
  all.sort((x, y) => x.at - y.at || x.src - y.src || x.n - y.n);
  return all.map((x) => x.b);
}

/** How many of the Inbox's bubbles show at first, and how many more each time the top is reached. */
const INBOX_STEP = 40;

const threadLabel = (a: Agent) => (threadKind(a) === "project" ? `#${a.thread?.project ?? a.title}` : threadTitle(a));

/** At work on the one-time move of its notes: the user didn't ask for that turn, so it says what it is. */
function movesNotes(t: Agent): boolean {
  const items = chatOf(t.id);
  for (let i = items.length - 1; i >= 0; i--) if (items[i].kind === "user") return MOVING.test((items[i] as { text?: string }).text ?? "");
  return false;
}

export function InboxView(props: { agentId: string; inset?: number }) {
  // Its own conversation: the projects' and topics' are their own threads (what they need of the user
  // shows in the sidebar and in the Work pane).
  const threads = computed(() => botThreads().filter((t) => t.id === props.agentId));
  const bubbles = computed(() =>
    inboxBubbles(
      threads().map((t) => ({ id: t.id, title: threadLabel(t), general: t.id === props.agentId, items: chatOf(t.id), working: inTurn(t.id), asked: askStates(chatOf(t.id), t, !laterCount(t.id)) })),
    ),
  );
  // The decisions still open, by thread: an answer sent to one clears it (see answeredIn).
  effect(() => {
    const m: Record<string, string[]> = {};
    for (const b of bubbles()) if (b.kind === "reply" && b.decision && !isDecisionRead(b.key)) (m[b.thread] ??= []).push(b.key);
    setOpenDecisions(m);
  });
  cleanup(() => setOpenDecisions({}));
  // Messages waiting for a thread to finish its turn: each thread's queue, under the timeline.
  const queued = computed(() => threads().flatMap((t) => (t.queued ?? []).map((q) => ({ thread: t, q }))));
  // Threads at work or waiting on the user: a line each under the timeline.
  const busy = computed(() => threads().filter((t) => t.state === "working" || t.state === "starting" || t.state === "blocked"));
  followGreetings();
  let list: ListRef | undefined;
  let near = true;
  // Shepherd's face stays at the top once its profile has scrolled away.
  const pastProfile = signal(false);
  /** (Not over a card, whose words fill the width.) */
  const cardShows = signal(false);
  let cardTimer: ReturnType<typeof setTimeout> | undefined;
  cleanup(() => clearTimeout(cardTimer));
  let firstSeen = -1;
  // Only the latest bubbles are laid out: the timeline of every thread is long. Reaching the top
  // shows the step before (all held already, so at once); a list draws only the rows in view.
  const shown = signal(INBOX_STEP);
  const visible = computed(() => {
    const all = bubbles();
    return all.length > shown() ? all.slice(all.length - shown()) : all;
  });
  // The threads hold only their latest items: with fewer bubbles than the step shown, the pages
  // before them come in too, until there are enough or no thread has more.
  const earlier = () => threads().filter((t) => earlierCount(t.id) > 0 && !chatFull(t.id));
  const pages = signal(0);
  let paging = false;
  effect(() => {
    pages();
    const more = earlier();
    if (paging || !more.length || bubbles().length >= shown()) return;
    paging = true;
    void Promise.all(more.map((t) => loadEarlier(t.id))).then((got) => {
      paging = false;
      if (got.some(Boolean)) pages.set(untracked(pages) + 1);
    });
  });
  effect(() => {
    bubbles().length;
    busy().length;
    // The composer's room at the end grows too (it is measured after the first layout).
    props.inset;
    if (near) queueMicrotask(() => list?.scrollToEnd({ animated: false }));
  });
  /** To the bubble a quote answers: its own thread's, further back than what shows if need be. */
  let jump = 0;
  const toQuoted = async (b: Extract<InboxBubble, { kind: "user" }>) => {
    const n = ++jump;
    const found = lookingFor();
    try {
      if (await findQuoted(b, () => n !== jump)) return;
    } finally {
      found();
    }
    toast("Couldn't find the message it answers.", "hint");
  };
  cleanup(() => jump++);
  /** False when it isn't there; true too when something else was pressed meanwhile (`over`). */
  const findQuoted = async (b: Extract<InboxBubble, { kind: "user" }>, over: () => boolean): Promise<boolean> => {
    for (let page = 0; page < 8; page++) {
      const all = untracked(bubbles);
      const from = all.findIndex((x) => x.key === b.key);
      const same = all.slice(0, from < 0 ? undefined : from).filter((x) => x.thread === b.thread);
      const key = quotedIn(same.map((x) => ({ id: x.key, kind: x.kind === "reply" ? "assistant" : "user", text: x.text })), b.quote!);
      if (key) {
        const back = all.length - all.findIndex((x) => x.key === key);
        if (back > untracked(shown)) shown.set(back + 5);
        near = false;
        setTimeout(() => {
          const index = untracked(visible).findIndex((x) => x.key === key);
          if (index >= 0) list?.scrollToIndex({ index, animated: glides(firstSeen, index), viewPosition: 0.2, viewOffset: glass() ? BAR : 0 });
          setTimeout(() => flash(key), reduced() ? 60 : 350);
        }, 50);
        return true;
      }
      const more = await loadEarlier(b.thread);
      if (over()) return true;
      if (!more) break;
    }
    return false;
  };
  // Sent to one of its messages (a question that waits, a search).
  let jumped = untracked(jumpRequest)?.n;
  effect(() => {
    const j = jumpRequest();
    if (!j || j.agent !== props.agentId || j.n === jumped) return;
    const all = bubbles();
    const at = all.findIndex((b) => b.key === `${j.agent}:${j.item}`);
    if (at < 0) return;
    jumped = j.n;
    if (all.length - at > untracked(shown)) shown.set(all.length - at + 5);
    near = false;
    setTimeout(() => {
      const index = untracked(visible).findIndex((b) => b.key === all[at]!.key);
      if (index >= 0) list?.scrollToIndex({ index, animated: glides(firstSeen, index), viewPosition: 0.2, viewOffset: glass() ? BAR : 0 });
    }, 50);
  });
  const reply = (b: InboxBubble) => {
    setInboxTarget({ id: b.thread, title: b.general ? "Shepherd" : b.title, quote: (b.kind === "reply" ? quoteFor(b.text) : quoteOf(b.text)) || undefined, bubble: b.key, ...(b.kind === "reply" && b.decision ? { decision: b.key } : {}) });
    focusComposer();
  };
  return (
    <View class="flex-1">
    <TopFade under={glass() ? BAR : 0} />
    <List
      ref={(r: ListRef) => (list = r)}
      wheelLineHeight={WHEEL_LINE}
      class="flex-1"
      testID="inbox-list"
      scrollbarInset={{ top: glass() ? BAR : 0, bottom: props.inset ?? 0 }}
      contentStyle={{ paddingTop: 8 + (glass() ? BAR : 0), paddingBottom: 16 }}
      each={visible()}
      keyExtractor={(b) => b.key}
      onViewableItemsChange={(v) => {
        const now = v.viewableItems.map((t) => t.item as InboxBubble);
        setInSight(props.agentId, now.map((b) => b.key));
        firstSeen = v.viewableItems.reduce((a, t) => Math.min(a, t.index), Infinity);
        // (Once the view rests: the face doesn't blink as cards pass.)
        clearTimeout(cardTimer);
        cardTimer = setTimeout(() => cardShows.set(now.some((b) => b.kind === "reply" && !!b.whole && shapeOf(b.text, b.news) === "card")), 150);
      }}
      estimatedItemSize={90}
      initialScrollAtEnd
      maintainVisibleContentPosition={{ autoscrollToBottomThreshold: 120, animated: true }}
      onScroll={(e) => {
        near = e.contentSize.height - (e.offset.y + e.size.height) < 120;
        if (pastProfile() !== e.offset.y > 150) pastProfile.set(e.offset.y > 150);
        // At the top: the bubbles before come in above (the view stays where it is).
        if (!near && e.offset.y < 40 && !paging) {
          const all = untracked(bubbles).length;
          if (all > untracked(shown) || (all === untracked(shown) && untracked(earlier).length)) shown.set(untracked(shown) + INBOX_STEP);
          else if (untracked(earlier).length) pages.set(untracked(pages) + 1);
        }
      }}
      // Shepherd's face over the timeline, as a messenger's chat opens on its contact (once the
      // first bubble is shown: before, all its history has shown).
      header={() => (
        <If when={visible().length >= bubbles().length && !earlier().length}>
          <BotProfile agentId={props.agentId} />
        </If>
      )}
      empty={<BotProfile agentId={props.agentId} empty />}
      footer={() => (
        <View>
          <View class={`${COLUMN()} gap-4`}>
          <Each of={queued()} key={(x) => `${x.thread.id}:${x.q.key}`}>
            {(x) => (
              <View class="max-w-[80%] gap-1.5 self-end rounded-[14px] border border-dashed border-line px-4 py-2.5" accessibilityLabel={`Queued for ${x().thread.id === props.agentId ? "Shepherd" : threadLabel(x().thread)}: ${queuedText(splitQuote(x().q.text).text)}`}>
                <Text class="text-[12px] text-faint">{`Queued for ${x().thread.id === props.agentId ? "Shepherd" : threadLabel(x().thread)} · sent when its turn ends`}</Text>
                <If when={splitQuote(x().q.text).quote}>
                  <QuoteBlock text={splitQuote(x().q.text).quote!} />
                </If>
                <Text class={`select-text text-muted-foreground ${chatTextClass()}`}>{originalOf(x().thread.id, x().q.key)?.original ?? queuedText(splitQuote(x().q.text).text)}</Text>
                <View class="flex-row justify-end gap-3">
                  <View role="button" focusable onPress={() => void removeQueued(x().thread.id, x().q.key)} accessibilityLabel="Remove" class="rounded-[6px] px-1 hover:bg-hover focus-visible:outline-2 focus-visible:outline-ring">
                    <Text class="text-[12px] text-muted-foreground">Remove</Text>
                  </View>
                  <View role="button" focusable onPress={() => void sendQueuedNow(x().thread.id, x().q.key)} accessibilityLabel="Send Now" class="rounded-[6px] px-1 hover:bg-hover focus-visible:outline-2 focus-visible:outline-ring">
                    <Text class="text-[12px] font-medium text-primary">Send Now</Text>
                  </View>
                </View>
              </View>
            )}
          </Each>
          <Each of={busy()} key={(t) => t.id}>
            {(t) => (
              <View
                role={t().id === props.agentId ? undefined : "button"}
                focusable={t().id !== props.agentId}
                accessibilityLabel={`${t().id === props.agentId ? "Shepherd" : threadLabel(t())} ${t().state === "blocked" ? "needs you" : "is working"}${t().id === props.agentId ? "" : ". Open"}`}
                onPress={() => t().id !== props.agentId && select(t().id)}
                class="max-w-full flex-row items-center gap-2 self-start rounded-[8px] px-2 py-1 hover:bg-hover focus-visible:outline-2 focus-visible:outline-ring"
              >
                <If when={t().state === "blocked"} else={<Spinner size={11} role="faint" />}>
                  <View class="h-[7px] w-[7px] rounded-full bg-warning" />
                </If>
                <Text class="min-w-0 shrink text-[13px] text-muted-foreground" style={{ numberOfLines: 1 }}>
                  {`${t().id === props.agentId ? "Shepherd" : threadLabel(t())} ${t().state === "blocked" ? "needs you" : movesNotes(t()) ? `· ${tr("Moving its notes to the new layout, once")}` : doingNow(t()) ? `· ${doingNow(t())}` : "is working…"}`}
                </Text>
              </View>
            )}
          </Each>
          </View>
          {/* Room for the composer that floats over the end. */}
          <View style={{ height: props.inset ?? 0 }} />
        </View>
      )}
    >
      {(b) => (
        <View class={`${COLUMN()} pb-4`}>
          {b().kind === "user" ? <UserBubble b={b() as Extract<InboxBubble, { kind: "user" }>} onQuote={toQuoted} /> : b().kind === "found" ? <FoundAnswer id={b().key} found={(b() as Extract<InboxBubble, { kind: "found" }>).found} thread={b().thread} ts={b().ts} /> : b().kind === "passed" ? <PassedCard id={b().key} passed={{ name: (b() as Extract<InboxBubble, { kind: "passed" }>).name, text: b().text }} ts={b().ts} /> : b().kind === "dream" ? <DreamNote line={b().text} live={(b() as Extract<InboxBubble, { kind: "dream" }>).live} ts={b().ts} /> : b().kind === "quiet" ? <QuietLine b={b() as Extract<InboxBubble, { kind: "quiet" }>} /> : <ReplyBubble b={b() as Extract<InboxBubble, { kind: "reply" }>} onReply={reply} />}
        </View>
      )}
    </List>
    <View class="absolute left-0 right-0 top-0 items-center" style={{ pointerEvents: "box-none" }}>
      <HolidayFalls />
    </View>
    <View class="absolute left-0 right-0 items-center" style={{ pointerEvents: "box-none", top: glass() ? BAR : 0 }}>
      <Presence when={pastProfile() && !cardShows() && bubbles().length > 0} rise={-6}>
        <BotBar agentId={props.agentId} />
      </Presence>
    </View>
    </View>
  );
}

/** A thread's name over a bubble from it: press to open the thread. */
/** The questions a reply's turn put to other threads, under it. */
const AsksPart = (props: { asks: Asked[] }) => (
  <View class="gap-0.5 border-t border-line pt-1.5">
    <Each of={props.asks} key={(x) => x.id}>
      {(x) => <AskLine ask={x()} />}
    </Each>
  </View>
);

/** "From #app" over what its answer brought: the thread's name opens it. */
function FromTag(props: { b: Extract<InboxBubble, { kind: "reply" }> }) {
  const to = () => (props.b.from ? askThread(props.b.from) : undefined);
  const name = () => (props.b.from?.name === "the main chat" ? tr("the main chat") : (props.b.from?.name ?? ""));
  const parts = () => {
    const [before, ...after] = (props.b.tag ?? "").split(name());
    return { before: `${props.b.general ? "" : "· "}${before ?? ""}`, after: after.join(name()) };
  };
  return (
    <View role={to() ? "link" : undefined} focusable={!!to()} onPress={() => to() && select(to()!)} accessibilityLabel={`${props.b.tag ?? ""}${to() ? `. ${tr("Open the thread")}` : ""}`} class={`min-w-0 shrink rounded-[4px] ${to() ? "hover:bg-hover" : ""} focus-visible:outline-2 focus-visible:outline-ring`}>
      {/* One text: apart, the space before the name isn't drawn. */}
      <Text class="text-[12px] text-faint" style={{ numberOfLines: 1 }}>
        {parts().before}
        <Text class={to() ? "font-medium text-primary" : "text-faint"}>{name()}</Text>
        {parts().after}
      </Text>
    </View>
  );
}

function ThreadTag(props: { thread: string; title: string }) {
  return (
    <View role="link" focusable onPress={() => select(props.thread)} accessibilityLabel={`Open ${props.title}`} class="min-w-0 shrink rounded-[4px] hover:bg-hover focus-visible:outline-2 focus-visible:outline-ring">
      <Text class="text-[12px] font-medium text-primary" style={{ numberOfLines: 1 }}>{props.title}</Text>
    </View>
  );
}

function UserBubble(props: { b: Extract<InboxBubble, { kind: "user" }>; onQuote: (b: Extract<InboxBubble, { kind: "user" }>) => void }) {
  const own = () => originalOf(props.b.thread, props.b.key.slice(props.b.thread.length + 1));
  const asSent = signal(false);
  return (
    <View class="max-w-[80%] items-end gap-1 self-end">
    <If when={props.b.images?.length}>
      <Thumbnails paths={props.b.images!} agent={props.b.thread} />
    </If>
    <If when={props.b.files?.length}>
      <AttachedFiles files={props.b.files!} agent={props.b.thread} full />
    </If>
    <If when={props.b.text || !props.b.general || props.b.quote || props.b.attached}>
    <View class="gap-1.5 rounded-[14px] bg-bubble px-4 py-2.5" accessibilityLabel={`You${props.b.general ? "" : ` to ${props.b.title}`}: ${own() && !asSent() ? own()!.original : props.b.text}`}>
      <Flash id={props.b.key} />
      <If when={!props.b.general}>
        <View class="max-w-full flex-row">
          <ThreadTag thread={props.b.thread} title={props.b.title} />
        </View>
      </If>
      <If when={props.b.quote}>
        <QuoteBlock text={props.b.quote!} onOpen={() => props.onQuote(props.b)} />
      </If>
      <If when={props.b.text}>
        <Text class={`select-text text-bubble-foreground ${chatTextClass()}`}>{own() && !asSent() ? own()!.original : props.b.text}</Text>
      </If>
      <If when={props.b.attached}>
        <Text class="text-[12px] text-muted-foreground">{props.b.attached === 1 ? "1 image attached" : `${props.b.attached} images attached`}</Text>
      </If>
    </View>
    </If>
    <If when={own()}>
      <TextAction label={asSent() ? "Show What I Wrote" : `Sent in ${languageLabel(own()!.to)}`} onPress={() => asSent.set(!asSent())} />
    </If>
    </View>
  );
}

function ReplyBubble(props: { b: Extract<InboxBubble, { kind: "reply" }>; onReply: (b: InboxBubble) => void }) {
  const replying = () => inboxTarget()?.bubble === props.b.key;
  // (Not while its thread works: the text may still grow.)
  effect(() => {
    const st = agentById(props.b.thread)?.state;
    if (props.b.text && st !== "working" && st !== "starting" && st !== "blocked") autoTranslate([{ key: props.b.key, text: props.b.text }], props.b.ts);
  });
  // The workers it names, as chips that open them.
  const shown = computed(() => linkWorkers(linkFolderFiles(readText(props.b.key, props.b.text), agentFolders().split("\n").filter(Boolean)), workerNames()));
  const onLink = (e: LinkPress) => followLink(props.b.thread, e, props.b.news?.short);
  const item = () => props.b.key.slice(props.b.thread.length + 1);
  const shape = computed(() => (props.b.whole ? shapeOf(props.b.text, props.b.news) : undefined));
  const end = () => (
    <View class="flex-row items-center">
      <TranslateButton parts={[{ key: props.b.key, text: props.b.text }]} />
      <View role="button" focusable accessibilityLabel={`Reply${props.b.general ? "" : ` in ${props.b.title}`}`} onPress={() => props.onReply(props.b)} class="flex-row items-center gap-1 rounded-[6px] px-1.5 py-0.5 hover:bg-hover active:bg-pressed focus-visible:outline-2 focus-visible:outline-ring">
        <Icon name="chat" size={12} tint={tint("muted-foreground")} />
        <Text class="text-[12px] text-muted-foreground">{tr("Reply")}</Text>
      </View>
    </View>
  );
  const more = () => props.b.workers.length > 0 || !!props.b.routines?.length || !!props.b.kept?.length || !!props.b.passes?.length;
  /** What it did besides: workers sent out, routines, what it wrote down, what it passed on. */
  const Extras = () => (
    <>
      <If when={props.b.workers.length}>
        <View class="gap-0.5 border-t border-line pt-1.5">
          <Each of={props.b.workers} key={(w) => w}>
            {(w) => <WorkerLine id={w()} />}
          </Each>
        </View>
      </If>
      <If when={props.b.routines?.length}>
        <View class={`gap-0.5 ${props.b.text ? "border-t border-line pt-1.5" : ""}`}>
          <Each of={props.b.routines!} key={(r) => r.id}>{(r) => <RoutineCard made={r()} here={props.b.thread} />}</Each>
        </View>
      </If>
      <If when={props.b.kept?.length}>
        <View class={props.b.text ? "border-t border-line pt-1" : ""}>
          <Each of={props.b.kept!} key={(k) => k.id}>{(k) => <KeptLine kept={k()} />}</Each>
        </View>
      </If>
      <If when={props.b.passes?.length}>
        <View class={props.b.text ? "border-t border-line pt-1" : ""}>
          <Each of={props.b.passes!} key="index">{(p) => <PassedLine on={p()} />}</Each>
        </View>
      </If>
    </>
  );
  return (
    <If when={!shape() || (shape() === "line" && more())} else={
      <If when={shape() === "card" || !!props.b.asks?.length} else={<NewsLine thread={props.b.thread} text={readText(props.b.key, props.b.text)} news={props.b.news!} ts={props.b.ts} onLink={onLink} />}>
        <View class={`overflow-hidden rounded-[14px] border ${replying() ? "border-primary" : "border-border"} bg-card`}>
          <Flash id={props.b.key} />
          <If when={props.b.from}>
            <View class="flex-row px-3.5 pt-2.5">
              <FromTag b={props.b} />
            </View>
          </If>
          <ReportBody thread={props.b.thread} item={item()} text={props.b.text} news={props.b.news} under={!!props.b.from} ts={props.b.ts} onLink={onLink} before={props.b.asks?.length || more() ? <View class="gap-2 px-3.5 pb-1"><Extras /><If when={props.b.asks?.length}><AsksPart asks={props.b.asks!} /></If></View> : undefined} end={end()} />
        </View>
      </If>
    }>
    <View class={`max-w-[92%] gap-2 self-start rounded-[14px] border px-4 py-3 ${replying() ? "border-primary" : "border-border"} bg-card`}>
      <Flash id={props.b.key} />
      <If when={!props.b.general || props.b.tag}>
        <View class="flex-row items-center gap-1.5">
          <If when={!props.b.general}>
            <ThreadTag thread={props.b.thread} title={props.b.title} />
          </If>
          <If when={props.b.tag}>
            <If when={!props.b.from} else={<FromTag b={props.b} />}>
              <Text class="min-w-0 shrink text-[12px] text-faint" style={{ numberOfLines: 1 }}>{`${props.b.general ? "" : "· "}${props.b.tag}`}</Text>
            </If>
          </If>
        </View>
      </If>
      <If when={props.b.text}>
        <TextView
          markdown={shown()}
          selectable
          links="report"
          onLinkPress={onLink}
          {...linkMenu()}
          codeBlockActions={codeActions()}
          extensions={[WORKER_EXTENSION]}
          renderCustom={(n) => (workerOfNode(n) ? <WorkerChip id={workerOfNode(n)!} /> : <Text>{n.text ?? ""}</Text>)}
          classes={markdownClasses(chatTextClass())}
        />
      </If>
      <Extras />
      <If when={props.b.asks?.length}>
        <AsksPart asks={props.b.asks!} />
      </If>
      <If when={props.b.text}>
        <View class={`flex-row items-center justify-between ${props.b.asks?.length || props.b.workers.length || props.b.routines?.length || props.b.kept?.length ? "" : "border-t border-line pt-1.5"}`}>
          <View class="flex-row items-center gap-2">
            {/* A reply asking the user to decide: waiting until read (here, on a phone, or by the bot). */}
            <If when={props.b.decision}>
              <View
                role="button"
                focusable
                accessibilityLabel={isDecisionRead(props.b.key) ? "Read. Mark as Needing Your Call" : "Needs your call. Mark as Read"}
                onPress={() => markDecision(props.b.key, !isDecisionRead(props.b.key))}
                class="flex-row items-center gap-1.5 rounded-[6px] px-1.5 py-0.5 hover:bg-hover active:bg-pressed focus-visible:outline-2 focus-visible:outline-ring"
              >
                <If when={isDecisionRead(props.b.key)} else={<View class="h-[7px] w-[7px] rounded-full bg-warning" />}>
                  <Icon name="check" size={11} tint={tint("faint")} />
                </If>
                <Text class={`text-[12px] ${isDecisionRead(props.b.key) ? "text-faint" : "font-medium text-warning-text"}`}>{isDecisionRead(props.b.key) ? "Read" : "Needs your call"}</Text>
              </View>
            </If>
            <View class="flex-row items-center gap-1">
              <Text class="text-[11px] text-faint" style={{ fontVariant: ["tabular-nums"] }}>{clockTime(props.b.ts) ?? ""}</Text>
              <ShowOriginal parts={[{ key: props.b.key, text: props.b.text }]} />
            </View>
          </View>
          <View class="flex-row items-center">
          <TranslateButton parts={[{ key: props.b.key, text: props.b.text }]} />
          <View role="button" focusable accessibilityLabel={`Reply${props.b.general ? "" : ` in ${props.b.title}`}`} onPress={() => props.onReply(props.b)} class="flex-row items-center gap-1 rounded-[6px] px-1.5 py-0.5 hover:bg-hover active:bg-pressed focus-visible:outline-2 focus-visible:outline-ring">
            <Icon name="chat" size={12} tint={tint("muted-foreground")} />
            <Text class="text-[12px] text-muted-foreground">{tr("Reply")}</Text>
          </View>
          </View>
        </View>
      </If>
    </View>
    </If>
  );
}

/** Routines that ran and had nothing to say: a small line, as the dream's, however many in a row. */
function QuietLine(props: { b: Extract<InboxBubble, { kind: "quiet" }> }) {
  // (Kept by the line's key: the row is made again when more arrives.)
  const key = () => `quiet:${props.b.key}`;
  const open = () => !!expanded()[key()];
  const more = () => props.b.said.length > 0;
  return (
    <View class="gap-1.5">
      <Flash id={props.b.key} />
      <QuietChecks names={props.b.names} times={props.b.times} ts={props.b.ts} mute={props.b.mute} center open={open()} onPress={more() ? () => toggle(key()) : undefined} />
      <If when={open() && more()}>
        <View class="max-w-[80%] gap-1 self-center">
          <Each of={props.b.said} key="index">{(s) => <Text class="select-text text-[12px] leading-[17px] text-muted-foreground">{[clockTime(s().ts), s().text].filter(Boolean).join("  ")}</Text>}</Each>
        </View>
      </If>
    </View>
  );
}

/** A worker the reply dispatched, on one line as Paseo's bot shows it: "● Done  Fix login ↗". */
function WorkerLine(props: { id: string }) {
  const a = () => agentById(props.id);
  const st = () => {
    const x = a();
    if (!x) return { word: "Archived", status: undefined, text: "text-faint" };
    const s = statusOf(x);
    const text = { warning: "text-warning-text", destructive: "text-destructive", info: "text-primary", success: "text-success", faint: "text-muted-foreground" }[s.role];
    return { word: tr(s.words, s.vars), status: s, text };
  };
  return (
    <View
      role={a() ? "button" : undefined}
      focusable={!!a()}
      accessibilityLabel={`Worker ${a()?.title ?? ""}, ${st().word}${a() ? ". Open" : ""}`}
      onPress={() => a() && select(props.id)}
      class="-mx-1.5 h-[24px] flex-row items-center gap-1.5 rounded-[6px] px-1.5 hover:bg-hover active:bg-pressed focus-visible:outline-2 focus-visible:outline-ring"
    >
      <If when={st().status} else={<View class="h-[6px] w-[6px] rounded-full bg-faint" />}>
        <StatusDot status={st().status!} size={7} />
      </If>
      <Text class={`text-[12px] font-medium ${st().text}`}>{st().word}</Text>
      <Text class="min-w-0 flex-1 text-[12px] text-muted-foreground" style={{ numberOfLines: 1 }}>{[a()?.title ?? props.id.slice(0, 8), a()?.state === "working" ? doingNow(a()) : undefined].filter(Boolean).join(" · ")}</Text>
      <If when={runsWith(a())}>
        <Text class="max-w-[35%] shrink-0 text-[11px] text-faint" style={{ numberOfLines: 1 }}>{runsWith(a())}</Text>
      </If>
      <Icon name="reveal" size={11} tint={tint("faint")} />
    </View>
  );
}

/** For the sidebar's Shepherd row and tests: the general thread whose view is the Inbox. */
export const isInboxAgent = (a: Agent | undefined) => !!a && a.role === "bot" && threadKind(a) === "general" && a.id === botAgent()?.id;
