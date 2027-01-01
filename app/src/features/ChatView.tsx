// The chat projection of one live CLI: the transcript as messages, tool rows
// and notes, newest at the bottom.
import { tr } from "../lib/i18n";
import { standingOf, statusOf } from "../lib/status";
import { askNote, asksOf, askStates, type Asked } from "../lib/asks";
import { linkWorkers, workerOfNode, WORKER_EXTENSION } from "../lib/workerlinks";
import { mentionSpans } from "../lib/mentions";
import { fileName, splitAttached } from "../lib/attached";
import { quotedIn, splitQuote } from "../lib/quotes";
import { autoTranslate, engineSet, languageLabel, noteSent, originalOf, shownText as readText, toggleTranslation, translationOf, turnTranslation } from "../translate";
import { fileEdits, folderIn, lineCount, type FileEdit } from "../lib/edits";
import { cleanup, Clipboard, computed, createMotion, effect, Image, keymap, List, Scroll, signal, Text, untracked, View, type JSX, type ListRef } from "nsh";
import { keyLabel } from "../lib/commands";
import { linkFiles, linkFolderFiles } from "../lib/filelinks";
import { Menu, type MenuItem } from "nsh/desktop";
import { Button as BaseButton, Input, TextView } from "nsh/base";
import type { Agent, ChatItem, QueuedMessage, WorkflowAgent, WorkflowRun } from "../lib/core";
import { clockTime, elapsed, fullTime, isDreamItem, workedFor } from "../lib/format";
import { dreamtOf, foldDreams } from "../lib/dreams";
import { foldFound, foundIn, looksOf, type Found, type LookPut } from "../lib/looks";
import { passedBy, passedHead, passedNote, passedStart, type Passed, type PassedOn } from "../lib/passed";
import { SaidBeside, ShepherdFace } from "./Greeting";
import { isQuietReply, queuedText, quietRows, routineHead, routineNote, routinesMade, type QuietRow } from "../lib/routines";
import { QuietChecks, RoutineCard } from "./BotHub";
import { keptIn } from "../lib/kept";
import { KeptLine } from "./Kept";
import { codeSpans, effortText, modelText } from "./Composer";
import { isBoardItem } from "../lib/swarms";
import { BoardNote } from "./Swarm";
import { NewsLine, ReportBody } from "./Report";
import { newsRows, reportOf, shapeOf, type NewsRow } from "../lib/report";
import { agentCalled, botAgent, botThreads, openQuestion, stopAsk, selectedAgentId, agentFolders, shownState, steady, threadKind, agentById, agents, capsOf, chatOf, pendingSendsOf, userMarksOf, overgrown, trimToLatest, goToItem, matchSends, takenRowsOf, retryUnsent, type PendingSend, isSending, chatLoading, chatFull, CHAT_HELD_MAX, earlierCount, laterCount, loadEarlier, loadLater, reopenLatest, chatTextClass, chatWidthClass, workerNames, goesBack, rewindTo, rewindingTo, forkAgent, copyConversation, sendMessage, closeFind, jumpRequest, fileSetOf, showProjectFile, editQueued, removeQueued, sendQueuedNow, fullOutputOf, loadFullOutput, openFile, revealInFinder, findRequests, findStep, findText, isFindOpen, lastFindDirection, queuedOf, select, setFindText, setInSight, inTurn, toast, openSubagent, ownerOf, isRemote, agentOffline, machineName, machineStuckText, offlineText, fileUrl, showCopiedImage } from "../store";
import { codeActions, followLink, linkMenu, type LinkPress } from "./links";
import { blocksOfReply, findBlocks, replyNames } from "../lib/arch";
import { showBlock } from "./Arch";
import { language } from "../lib/i18n";
import { Button, IconButton } from "../ui/Button";
import { PickIcon, type PickItem } from "../ui/PickMenu";
import { Presence } from "../ui/Presence";
import { MessageRuler } from "./MessageRuler";
import { Icon, moodOf, ProviderGlyph, ShepherdAvatar } from "../ui/Icon";
import { WHEEL_LINE, dur, glides, reduced, settle } from "../ui/motion";
import { Spinner, StatusMark } from "../ui/Status";
import { TodoChecklist } from "./Todos";
import { BAR, discStyle, glass, overMaterial } from "../ui/glass";
import { tint } from "../ui/theme";
import { markdownClasses, quietMarkdown } from "../ui/markdown";
import { tip } from "../ui/Tip";
import { TopFade } from "../ui/TopFade";

// Expanded tool / thinking rows, keyed by item id (cells are recycled).
export const expanded = signal<Record<string, boolean>>({});
/** A row opened or closed by the user, a moment ago: the chat doesn't chase its end meanwhile,
 * so what grows (or shrinks) does so under the pointer instead of scrolling away from it. */
const reshaping = signal(false);
let reshapeTimer: ReturnType<typeof setTimeout> | undefined;
export const toggle = (id: string) => {
  reshaping.set(true);
  clearTimeout(reshapeTimer);
  reshapeTimer = setTimeout(() => reshaping.set(false), 700);
  expanded.update((e) => ({ ...e, [id]: !e[id] }));
};

// Rows that already played their entrance; the first snapshot never animates.
const entered = new Set<string>();

/** A row inside a closed fold: counted as shown, so opening the fold doesn't play its entrance. */
function Seen(props: { id: string }) {
  entered.add(props.id);
  return <View />;
}

function Enter(props: { id: string; children: JSX.Element }) {
  const fresh = !entered.has(props.id);
  entered.add(props.id);
  const m = createMotion(fresh && !reduced() ? { initial: { opacity: 0, translateY: 6 } } : undefined);
  if (fresh && !reduced()) m.play({ keyframes: { opacity: [0, 1], translateY: [6, 0] }, duration: dur.base, easing: settle });
  return <View style={m.style}>{props.children}</View>;
}


/** Copies text, with a toast so the copy is seen. */
function copy(text: string, what: string) {
  Clipboard.writeText(text)
    .then(() => toast(`${what} copied`))
    .catch(() => toast(`Couldn't copy the ${what.toLowerCase()}`, "error"));
}

/** A native context menu of copy actions (empty entries are left out). A text may be loaded
 * when chosen (a tool's whole output). */
function copyMenu(items: Array<[label: string, text: string | undefined | (() => Promise<string | undefined>), what: string]>, first: MenuItem[] = []) {
  return (e: { pagePosition: { x: number; y: number } }) => {
    const copies: MenuItem[] = items
      .filter(([, t]) => !!t)
      .map(([label, t, what]) => ({
        label,
        onSelect: () => (typeof t === "function" ? t().then((x) => x && copy(x, what)) : copy(t!, what)),
      }));
    const menu: MenuItem[] = first.length && copies.length ? [...first, { type: "separator" }, ...copies] : [...first, ...copies];
    if (menu.length) Menu.popup(menu, e.pagePosition);
  };
}

/** The reading column shared by the chat and the composer area under it. */
/** The chat's column, as wide as Settings ▸ Appearance ▸ Chat width says. */
export const COLUMN = () => `w-full ${chatWidthClass()} self-center px-7`;

/** Text with `backtick` spans in mono, the backticks dropped; fenced blocks stay as typed. */
function InlineCode(props: { text: string; find?: RowFind; small?: boolean }) {
  // Pieces of the shown text: code or not, a find match or not (and the current one).
  const pieces = () => {
    const out: { text: string; code: boolean; mark: 0 | 1 | 2 }[] = [];
    const ranges = props.find?.ranges ?? [];
    let at = 0;
    for (const span of userSpans(props.text)) {
      const end = at + span.text.length;
      let cut = at;
      ranges.forEach((r, i) => {
        const a = Math.max(r.start, at);
        const b = Math.min(r.end, end);
        if (a >= b) return;
        if (a > cut) out.push({ text: span.text.slice(cut - at, a - at), code: span.code, mark: 0 });
        out.push({ text: span.text.slice(a - at, b - at), code: span.code, mark: i === props.find!.current ? 2 : 1 });
        cut = b;
      });
      if (cut < end) out.push({ text: span.text.slice(cut - at), code: span.code, mark: 0 });
      at = end;
    }
    return out;
  };
  return (
    <Each of={pieces()} key="index">
      {(p) => (
        <Text
          class={[
            p().code ? (props.small ? "font-mono text-[11px]" : "font-mono text-[13px]") : "",
            p().mark === 2 ? "rounded-[3px] bg-[#ffd60a] text-black" : p().mark === 1 ? "rounded-[3px] bg-[#ffd60a]/35" : "",
          ].join(" ")}
        >
          {p().text}
        </Text>
      )}
    </Each>
  );
}

/** What a message answers, above its text: a bar and two lines at most of the quoted message. */
export function QuoteBlock(props: { text: string; find?: RowFind; onOpen?: () => void }) {
  // A find match in it: all of it shows, as the match may be past the second line.
  const found = () => !!props.find?.ranges.some((r) => r.start < shownText(props.text).length);
  return (
    <View
      class={`border-l-2 border-primary/60 pl-2.5 ${props.onOpen ? "rounded-r-[4px] hover:bg-hover active:bg-pressed focus-visible:outline-2 focus-visible:outline-ring" : ""}`}
      accessible
      role={props.onOpen ? "button" : undefined}
      focusable={!!props.onOpen}
      onPress={props.onOpen}
      accessibilityLabel={`In reply to: ${props.text}`}
      accessibilityHint={props.onOpen ? "Shows the message it answers" : undefined}
      tooltip={tip(props.text)}
    >
      <Text class="text-[12px] leading-[17px] text-muted-foreground" style={{ numberOfLines: found() ? undefined : 2 }}>
        <InlineCode text={props.text} find={props.find} small />
      </Text>
    </View>
  );
}
/** The message a quote was pressed to find, tinted once as the chat gets there. */
const flashed = signal<{ key: string; n: number } | undefined>(undefined);
let flashN = 0;
export const flash = (key: string) => flashed.set({ key, n: ++flashN });
export function Flash(props: { id: string; column?: boolean }) {
  const m = createMotion({ initial: { opacity: 0 } });
  let seen = untracked(flashed)?.n ?? 0;
  effect(() => {
    const f = flashed();
    if (!f || f.key !== props.id || f.n === seen) return;
    seen = f.n;
    // (No movement: with Reduce Motion it tints and clears all the same.)
    m.play({ keyframes: { opacity: [0, 1, 1, 0] }, duration: 1400, easing: "easeInOut" });
  });
  // Over the message itself: a bubble, or the text's column.
  return (
    <View class={`absolute inset-0 ${props.column ? "" : "rounded-[14px] bg-primary/15"}`} style={[m.style, { pointerEvents: "none" }]} accessibilityElementsHidden>
      <If when={props.column}>
        <View class={`${COLUMN()} flex-1`}>
          <View class="-mx-2.5 flex-1 rounded-[10px] bg-primary/10" />
        </View>
      </If>
    </View>
  );
}

let quoteJump = 0;
/** Tells that a press is being worked on, once it takes a moment; call the result when it's done. */
export function lookingFor(): () => void {
  const t = setTimeout(() => toast("Looking for the message…", "hint"), 600);
  return () => clearTimeout(t);
}
/** To the message a quote came from, a few pages back at most; says so when it isn't found. */
async function openQuoted(agent: string, quote: string, from: string) {
  const n = ++quoteJump;
  const at0 = untracked(selectedAgentId);
  // Gone to another chat, or after another quote, meanwhile: not pulled back.
  const over = () => n !== quoteJump || untracked(selectedAgentId) !== at0;
  const found = lookingFor();
  try {
    for (let page = 0; page < 8; page++) {
      const items = untracked(() => chatOf(agent));
      const at = items.findIndex((it) => it.id === from);
      const id = quotedIn(items, quote, at < 0 ? undefined : at);
      if (id) {
        await goToItem(agent, id);
        setTimeout(() => flash(id), reduced() ? 60 : 350);
        return;
      }
      const more = await loadEarlier(agent);
      if (over()) return;
      if (!more) break;
    }
  } finally {
    found();
  }
  toast("Couldn't find the message it answers.", "hint");
}

/** Images came with it: a quote may be all its text (see splitQuote). */
const hasImages = (it: Extract<ChatItem, { kind: "user" }>) => !!it.images || !!it.imagePaths?.length;
/** A find's ranges for a part of the shown text that starts `by` characters in. */
const findFrom = (find: RowFind | undefined, by: number): RowFind | undefined =>
  find && by ? { ...find, ranges: find.ranges.map((r) => ({ start: r.start - by, end: r.end - by })) } : find;

/** A note ADE typed into the bot's terminal ("[ADE] Worker … finished"): ADE speaking, not the user. */
export const isAdeNote = (text: string | undefined) => !!text && /^\s*\[ADE\]/.test(text);

/** A note's text as shown: without its "[ADE]" mark and the command hints meant for the bot (an id on
 * another machine starts with it: "buildbox:1a2b3c4d"). */
export function noteBody(text: string): string {
  return text.replace(/^\s*\[ADE\]\s*/, "").replace(/\s*\(ade inspect [\w:-]+(?:; more on this work: ade message [\w:-]+)?\)\.?\s*$/, "");
}
/** The worker a note is about: the id (or its first characters) in "(0fe8e488, …)". */
export function noteWorker(text: string, ids: readonly string[]): string | undefined {
  const m = /\(((?:[a-z0-9][a-z0-9-]*:)?[0-9a-f]{8})[,)]/.exec(text) ?? /ade inspect ((?:[a-z0-9][a-z0-9-]*:)?[0-9a-f]{8,})/.exec(text);
  return m ? ids.find((id) => id.startsWith(m[1])) : undefined;
}

/** A worker note's one line ("Worker “Fix login” finished its turn."), and the rest: its id and
 * place, the question, its last reply. */
export function noteParts(text: string): { head: string; rest: string } {
  const body = noteBody(text);
  const r = routineNote(text);
  if (r) return { head: routineHead(r), rest: r.prompt };
  const m = /^(Worker “[^”]*”) \(([^)]*)\) (finished its turn\.|stopped with an error\.|ended\.|is waiting for an answer: )([\s\S]*)$/.exec(body);
  if (!m) return { head: body.split("\n")[0], rest: body.includes("\n") ? body.slice(body.indexOf("\n") + 1) : "" };
  const waiting = m[3].startsWith("is waiting");
  const tail = m[4].trim().replace(/^Its last reply(?: \([^)]*\))?:\s*/, "");
  return { head: `${m[1]} ${waiting ? "is waiting for an answer." : m[3]}`, rest: [m[2], waiting ? tail.replace(/^/, "Asks: ") : tail].filter(Boolean).join("\n") };
}

/** The thread a question or an answer came from, if it is still there (the main chat goes by its name). */
export const askThread = (n: { name: string; thread?: string }) =>
  n.thread ? agentCalled(n.thread)?.id : n.name === "the main chat" ? botAgent()?.id : undefined;
const askName = (name: string) => (name === "the main chat" ? tr("the main chat") : name);
/** Words around a thread's name: Chinese takes no spaces between its own characters. */
const named = (text: string, name: string) => tr(text, { name }).replace(/([\u4e00-\u9fff]) (?=[\u4e00-\u9fff])/g, "$1");
/** "From #app", for an answer; what else a note between threads is. */
export const askHead = (n: { kind: "question" | "answer" | "none"; name: string }) =>
  named(n.kind === "question" ? "Question from %{name}" : n.kind === "answer" ? "From %{name}" : "No answer from %{name}", askName(n.name));
/** A thread as its chat is called. */
const threadLabel = (a: Agent) => (threadKind(a) === "project" ? `#${a.thread?.project ?? a.title}` : threadKind(a) === "general" ? tr("the main chat") : a.title);

/** A step that says something to the user by itself: never folded away with the others. */
const staysInSight = (it: ChatItem) => !!dispatchOf(it) || !!routinesMade(it).length || !!keptIn(it).length || !!asksOf(it).length || !!passedBy(it).length || !!looksOf(it).length;

/** What a worker found, in the thread that had it looked into: its own words, whole, as the thread's reply would be; over
 * them whose they are. The question is right above, so it is only in the tooltip. */
export function FoundAnswer(props: { id: string; found: Found; thread?: string; ts?: string }) {
  const worker = computed(() => agentCalled(props.found.id)?.id);
  const onLink = (e: LinkPress) => followLink(props.thread ?? botAgent()?.id ?? "", e, props.found.id);
  return (
    <View class="group min-w-0 gap-1.5" onContextMenu={copyMenu([["Copy Answer", props.found.answer, "Answer"]])}>
      <View
        role={worker() ? "button" : undefined}
        focusable={!!worker()}
        accessibilityLabel={`${tr("From the code")}: ${props.found.question}${worker() ? `. ${tr("Open the worker")}` : ""}`}
        tooltip={tip([props.found.question, fullTime(props.ts)].filter(Boolean).join("\n"))}
        onPress={() => worker() && select(worker()!)}
        class={`-ml-1.5 flex-row items-center gap-1.5 self-start rounded-[6px] px-1.5 py-0.5 ${worker() ? "hover:bg-hover active:bg-pressed" : ""} focus-visible:outline-2 focus-visible:outline-ring`}
      >
        <Icon name="search" size={12} tint={tint("faint")} />
        <Text class="text-[12px] text-muted-foreground" style={{ numberOfLines: 1 }}>{[tr("From the code"), clockTime(props.ts)].filter(Boolean).join(" · ")}</Text>
      </View>
      <TextView markdown={props.found.answer} selectable links="report" onLinkPress={onLink} {...linkMenu()} codeBlockActions={codeActions()} classes={markdownClasses(chatTextClass())} />
      <View class={`-ml-1.5 flex-row items-center ${HOVER_ONLY}`}>
        <IconButton icon="copy" label={tr("Copy Answer")} size="small" tone="muted" onPress={() => copy(props.found.answer, "Answer")} />
      </View>
    </View>
  );
}
/** Whoever gets to know this thread's project now: begun by itself or by /explore, so no step of the thread's says so. */
const surveying = (thread: string) => (threadKind(agentById(thread)) === "project" ? agents().filter((a) => a.look?.survey && !a.look.done && a.by === thread) : NONE_AT_IT);
const NONE_AT_IT: Agent[] = [];
/** The step that sent a worker to look: one line, with what it is at and for how long while it looks. Opens it. */
export function LookLine(props: { look: LookPut }) {
  const a = () => agentCalled(props.look.worker);
  const looking = () => !!a() && !a()!.look?.done && standingOf(a()!) !== "ended";
  const needs = () => looking() && standingOf(a()!) === "needs";
  const now = signal(Date.now());
  effect(() => {
    if (!looking()) return;
    const t = setInterval(() => now.set(Date.now()), 1000);
    return () => clearInterval(t);
  });
  const head = () => tr(props.look.survey ? (looking() ? "Getting to know the project" : "Got to know the project") : looking() ? "Looking into it" : "Looked into it");
  const at = () => (needs() ? tr("Needs you") : looking() ? [doingNow(a()), a()!.workingSinceMs ? elapsed(now() - a()!.workingSinceMs!) : ""].filter(Boolean).join(" · ") : "");
  return (
    <View
      role={a() ? "button" : undefined}
      focusable={!!a()}
      accessibilityLabel={`${head()}${props.look.question ? `: ${props.look.question}` : ""}${a() ? `. ${tr("Open the worker")}` : ""}`}
      onPress={() => a() && select(a()!.id)}
      tooltip={tip(props.look.question)}
      class={`-mx-1.5 min-h-[24px] flex-row items-center gap-2 rounded-[6px] px-1.5 py-0.5 transition-colors duration-150 ${a() ? "hover:bg-hover active:bg-pressed" : ""} focus-visible:outline-2 focus-visible:outline-ring`}
    >
      <If when={looking() && !needs()} else={<Icon name="search" size={12} tint={tint("faint")} />}>
        <Spinner size={12} role="faint" />
      </If>
      <Text class="shrink-0 text-[12px] font-medium text-foreground" style={{ numberOfLines: 1 }}>{head()}</Text>
      <Text class="min-w-0 flex-1 text-[12px] text-muted-foreground" style={{ numberOfLines: 1 }}>{props.look.question}</Text>
      <Text class={`max-w-[40%] shrink-0 text-[12px] ${needs() ? "text-warning-text" : "text-faint"}`} style={{ numberOfLines: 1, fontVariant: ["tabular-nums"] }}>{at()}</Text>
    </View>
  );
}

/** The thread a message was passed on by, by the name it had ("": the main chat). */
const passedFrom = (name: string) =>
  name ? (botThreads().find((t) => threadKind(t) === "project" && (t.title === name || t.thread?.project === name.toLowerCase())) ?? botThreads().find((t) => t.title === name)) : botAgent();
/** What another thread passed on: a card with that thread's name on it, on the side the threads speak from, as the user
 * didn't write it. Its first lines, the rest a press away. `ts` under the pointer. */
export function PassedCard(props: { id: string; passed: Passed; ts?: string }) {
  const from = computed(() => passedFrom(props.passed.name)?.id);
  const label = () => { const a = from() ? agentById(from()!) : undefined; return a ? threadLabel(a) : props.passed.name || tr("the main chat"); };
  const head = () => named("From %{name}", label());
  const start = computed(() => passedStart(props.passed.text));
  const open = () => !!expanded()[`passed:${props.id}`];
  return (
    <View class="max-w-[86%] self-start overflow-hidden rounded-[14px] border border-border bg-muted" onContextMenu={copyMenu([["Copy Message", props.passed.text, "Message"]])}>
      <View
        role={from() ? "button" : undefined}
        focusable={!!from()}
        accessibilityLabel={`${head()}${from() ? `. ${tr("Open the thread")}` : ""}`}
        tooltip={tip([from() ? tr("Open the thread") : "", fullTime(props.ts)].filter(Boolean).join(" · "))}
        onPress={() => from() && select(from()!)}
        class={`flex-row items-center gap-2 px-3.5 pb-1.5 pt-2 ${from() ? "hover:bg-hover active:bg-pressed" : ""} focus-visible:outline-2 focus-visible:outline-ring`}
      >
        <Icon name="passed" size={13} tint={tint("muted-foreground")} />
        <Text class="min-w-0 flex-1 text-[12px] font-medium text-muted-foreground" style={{ numberOfLines: 1 }}>{head()}</Text>
        <Text class="shrink-0 text-[11px] text-faint">{clockTime(props.ts) ?? ""}</Text>
      </View>
      <View class="px-3.5 pb-2.5">
        <Text class={`select-text ${chatTextClass()} text-foreground`}>
          <InlineCode text={open() ? props.passed.text : (start() ?? props.passed.text)} />
        </Text>
        <If when={start()}>
          <View class="-ml-1 flex-row pt-1">
            <TextAction label={tr(open() ? "Show Less" : "Show All")} onPress={() => toggle(`passed:${props.id}`)} />
          </View>
        </If>
      </View>
    </View>
  );
}
/** The same in the chat that sent it: one line, to whom and how it begins. Opens that thread. */
export function PassedLine(props: { on: PassedOn }) {
  const to = () => agentCalled(props.on.thread);
  const head = () => named("Passed to %{name}", to() ? threadLabel(to()!) : props.on.project ? `#${props.on.project}` : props.on.title);
  return (
    <View
      role={to() ? "button" : undefined}
      focusable={!!to()}
      accessibilityLabel={`${head()}: ${passedHead(props.on.text)}${to() ? `. ${tr("Open the thread")}` : ""}`}
      onPress={() => to() && select(to()!.id)}
      tooltip={tip(props.on.text)}
      class={`-mx-1.5 min-h-[24px] flex-row items-center gap-2 rounded-[6px] px-1.5 py-0.5 transition-colors duration-150 ${to() ? "hover:bg-hover active:bg-pressed" : ""} focus-visible:outline-2 focus-visible:outline-ring`}
    >
      <Icon name="passed" size={12} tint={tint("faint")} />
      <Text class="max-w-[45%] shrink-0 text-[12px] font-medium text-foreground" style={{ numberOfLines: 1 }}>{head()}</Text>
      <Text class="min-w-0 flex-1 text-[12px] text-muted-foreground" style={{ numberOfLines: 1 }}>{passedHead(props.on.text)}</Text>
    </View>
  );
}

/** A question put to another thread: whom, what, and how it stands. Opens that thread at it. */
export function AskLine(props: { ask: Asked }) {
  const a = () => agentById(props.ask.thread);
  const head = () => named("Asked %{name}", a() ? threadLabel(a()!) : askName(props.ask.title));
  const waits = () => props.ask.state === "waiting";
  /** The thread itself, or a worker it gave the question to, waits on the user. */
  const worker = () => (waits() ? props.ask.workers?.find((w) => agentById(w)?.state === "blocked") : undefined);
  const stuck = () => waits() && (a()?.state === "blocked" || !!worker());
  const works = () => waits() && !stuck() && (a()?.state === "working" || a()?.state === "starting");
  const state = () => {
    // (Its own word: elsewhere "Answered" is a question the user has dealt with.)
    if (props.ask.state === "answered") return language() === "zh" ? "已答复" : "Answered";
    if (props.ask.state === "none") return tr("No answer");
    if (props.ask.state === "stopped") return tr("Stopped waiting");
    if (!waits()) return "";
    return stuck() ? tr("Needs you") : a()?.state === "error" ? tr("Stopped with an error") : tr("Waiting");
  };
  return (
    <View class="-mx-1.5 flex-row items-center">
      <View
        role={a() ? "button" : undefined}
        focusable={!!a()}
        accessibilityLabel={[`${head()}: ${props.ask.question}`, waits() && state() === tr("Waiting") ? tr("Waiting for its answer") : state()].filter(Boolean).join(", ") + (a() ? `. ${tr(worker() ? "Open the worker" : "Open the thread")}` : "")}
        onPress={() => (worker() ? select(worker()!) : a() && void openQuestion(props.ask.thread, props.ask.id))}
        tooltip={tip(`${head()}\n${props.ask.question}`)}
        class={`min-h-[24px] min-w-0 flex-1 flex-row items-center gap-2 rounded-[6px] px-1.5 py-0.5 transition-colors duration-150 ${a() ? "hover:bg-hover active:bg-pressed" : ""} focus-visible:outline-2 focus-visible:outline-ring`}
      >
        <Icon name="chat" size={12} tint={tint("faint")} />
        <Text class="max-w-[45%] shrink-0 text-[12px] font-medium text-foreground" style={{ numberOfLines: 1 }}>{head()}</Text>
        <Text class="min-w-0 flex-1 text-[12px] text-muted-foreground" style={{ numberOfLines: 1 }}>{props.ask.question}</Text>
        <If when={works()}>
          <Spinner size={10} role="faint" />
        </If>
        <Text class={`shrink-0 text-[12px] ${stuck() ? "text-warning-text" : "text-muted-foreground"}`}>{state()}</Text>
      </View>
      <If when={waits()}>
        <IconButton icon="close" label={tr("Stop Waiting")} tone="muted" size="small" onPress={() => void stopAsk(props.ask.id)} />
      </If>
    </View>
  );
}
/** The same in a thread's own chat. */
function AskRows(props: { agent: string; item: ChatItem }) {
  const state = computed(() => askStates(chatOf(props.agent), agentById(props.agent), !laterCount(props.agent)));
  return (
    <View class={`${COLUMN()} py-0.5`}>
      <Each of={asksOf(props.item)} key={(x) => x.id}>{(x) => <AskLine ask={{ ...x(), ...state()(x().id) }} />}</Each>
    </View>
  );
}

function NoteRow(props: { text: string }) {
  const between = computed(() => askNote(props.text));
  // A computed: the note's row redraws only when its worker comes or goes, not on every agent update.
  const worker = computed(() => (between() ? askThread(between()!) : noteWorker(props.text, agents().map((x) => x.id))));
  // One line: what happened. The detail (where, its last reply) opens below on request.
  const parts = computed(() => {
    const n = between();
    if (!n) return noteParts(props.text);
    return { head: `${askHead(n)}${n.kind === "answer" ? "" : `${language() === "zh" ? "：" : ": "}${n.text.replace(/\s+/g, " ")}`}`, rest: n.kind === "none" ? "" : n.text };
  });
  const opens = () => tr(between() ? "Open the thread" : "Open the worker");
  const open = signal(false);
  return (
    <View class={`${COLUMN()} py-0.5`} onContextMenu={copyMenu([["Copy Note", between()?.text ?? noteBody(props.text), "Note"]])}>
      <View class="-ml-1.5 flex-row items-center gap-1">
        <View
          role={worker() ? "button" : undefined}
          focusable={!!worker()}
          accessibilityLabel={`${between() ? "" : "From Shepherd: "}${parts().head}${worker() ? `. ${opens()}` : ""}`}
          onPress={() => worker() && select(worker()!)}
          tooltip={tip(worker() ? opens() : undefined)}
          class={`min-w-0 shrink flex-row items-center gap-2 rounded-[6px] px-1.5 py-1 transition-colors duration-150 ${worker() ? "hover:bg-hover active:bg-pressed" : ""} focus-visible:outline-2 focus-visible:outline-ring`}
        >
          <Icon name={between() ? "chat" : routineNote(props.text) ? (routineNote(props.text)!.once ? "bell" : "clock") : "bolt"} size={12} tint={tint("faint")} />
          <Text class="min-w-0 shrink text-[12px] leading-[18px] text-muted-foreground" style={{ numberOfLines: 1 }}>
            {parts().head}
          </Text>
        </View>
        <If when={parts().rest}>
          <View
            role="button"
            focusable
            accessibilityLabel={open() ? "Hide the details" : "Show the details"}
            accessibilityState={{ expanded: open() }}
            onPress={() => open.set(!open())}
            class="rounded-[5px] p-1 hover:bg-hover active:bg-pressed"
          >
            <Chevron open={open()} />
          </View>
        </If>
      </View>
      <If when={open() && parts().rest}>
        <Text class="select-text ml-[22px] pb-1 text-[12px] leading-[18px] text-muted-foreground">
          <InlineCode text={parts().rest} />
        </Text>
      </If>
    </View>
  );
}

/** `to`: the agent it is on its way to, before the chat has its row. */
export function UserRow(props: { agent?: string; to?: string; item: () => Extract<ChatItem, { kind: "user" }>; find?: RowFind }) {
  // Claude Code can go back to before a message (its /rewind, which then asks what to restore), and
  // Pi (its /tree) and Antigravity (its /rewind) the conversation only; Codex can't.
  const menu = (e: { pagePosition: { x: number; y: number } }) => {
    const a = props.agent ? agentById(props.agent) : undefined;
    const items: MenuItem[] = [{ label: "Copy Message", onSelect: () => copy(own() ? said() : props.item().text, "Message") }];
    if (a && goesBack(a))
      items.push({ type: "separator" }, { label: a.provider === "claude" ? "Go Back to Before This Message…" : "Go Back to Before This Message", disabled: (a.state !== "idle" && a.state !== "done") || !!rewindingTo(a.id) || agentOffline(a), onSelect: () => void rewindTo(a.id, props.item().id) });
    Menu.popup(items, e.pagePosition);
  };
  /** Another thread's words, in one of Shepherd's own chats. */
  const passed = computed(() => (props.agent && agentById(props.agent)?.role === "bot" ? passedNote(props.item().text) : undefined));
  const shots = () => props.item().imagePaths ?? [];
  // The files sent with it: chips above the bubble, as the composer showed them, not their paths.
  // What it answers (a reply from the Inbox) is a quote block, not "> …".
  const sent = computed(() => {
    const { quote, text } = splitQuote(props.item().text, hasImages(props.item()));
    return { quote, ...splitAttached(text) };
  });
  // Sent translated: the bubble keeps the user's words, and what was sent is a press away.
  const own = computed(() => originalOf(props.agent ?? props.to, props.item().id, props.item().text));
  const asSent = () => !!expanded()[`sent:${props.item().id}`];
  const said = () => (own() && !asSent() && !props.find?.ranges.length ? own()!.original : sent().text);
  // Images without a file to show (a CLI that keeps none) are still counted in the bubble.
  const unseen = () => Math.max(0, (props.item().images ?? 0) - shots().length);
  return (
    <If when={!isDreamItem(props.item())} else={<View class={`${COLUMN()} py-2`}><DreamNote line={dreamtOf(props.item())?.line ?? ""} live={!!dreamtOf(props.item())?.live} ts={props.item().ts} /></View>}>
    <If when={!foundIn(props.item())} else={<View class={`${COLUMN()} py-2`}><FoundAnswer id={props.item().id} found={foundIn(props.item())!} thread={props.agent} ts={props.item().ts} /></View>}>
    <If when={!isAdeNote(props.item().text)} else={<NoteRow text={props.item().text} />}>
    <If when={!passed()} else={<View class={`${COLUMN()} py-2`}><PassedCard id={props.item().id} passed={passed()!} ts={props.item().ts} /></View>}>
    <If when={!isBoardItem(props.item())} else={<View class={`${COLUMN()} py-2`}><BoardNote agent={props.agent} item={props.item} /></View>}>
    <View class={`${COLUMN()} group items-end gap-1 py-2`}>
      <If when={props.item().swarm?.kind === "start"}>
        <View class="flex-row items-center gap-1">
          <Icon name="swarm" size={11} tint={tint("faint")} />
          <Text class="text-[11px] text-faint">Started a swarm</Text>
        </View>
      </If>
      <If when={props.item().from === "parent"}>
        <Text class="text-[11px] text-faint">From the parent agent</Text>
      </If>
      <If when={shots().length}>
        <Thumbnails paths={shots()} agent={props.agent} />
      </If>
      <If when={sent().files.length}>
        <AttachedFiles files={sent().files} agent={props.agent} />
      </If>
      <If when={sent().text || sent().quote || unseen()}>
        <View class={`max-w-[70%] ${sent().quote ? "gap-1.5" : "gap-0.5"} rounded-[12px] bg-bubble px-4 py-2.5`} onContextMenu={menu}>
          <If when={sent().quote}>
            <QuoteBlock text={sent().quote ?? ""} find={props.find} onOpen={props.agent ? () => void openQuoted(props.agent!, sent().quote!, props.item().id) : undefined} />
          </If>
          <If when={sent().text}>
            <Text class={`select-text ${chatTextClass()} text-bubble-foreground`}>
              <InlineCode text={said()} find={findFrom(props.find, sent().quote ? shownText(sent().quote!).length + 1 : 0)} />
            </Text>
          </If>
          <Images count={unseen()} alone={!props.item().text} />
        </View>
      </If>
      <If when={own()}>
        <TextAction label={asSent() ? "Show What I Wrote" : `Sent in ${languageLabel(own()!.to)}`} onPress={() => toggle(`sent:${props.item().id}`)} />
      </If>
      <If when={props.agent && !props.agent.includes("/")}>
        <UserActions agent={props.agent!} item={props.item} copied={own() ? said() : undefined} />
      </If>
    </View>
    </If>
    </If>
    </If>
    </If>
    </If>
  );
}

/** Shepherd's nightly dream, all of its turn: one small centred line, cut short where it is longer. It is
 * no message to the user, so nothing to answer or copy; the whole line and its time are in the tooltip. */
export function DreamNote(props: { line: string; live: boolean; ts?: string }) {
  const text = () => (props.live ? tr("Dreaming…") : [tr("Dreamt"), props.line || clockTime(props.ts)].filter(Boolean).join(" · "));
  return (
    <View class="max-w-[560px] flex-row items-center justify-center gap-1.5 self-center" accessible accessibilityLabel={text()} tooltip={tip([props.line, fullTime(props.ts)].filter(Boolean).join("\n"))}>
      <Icon name="moon" size={11} tint={tint("faint")} />
      <Text class="min-w-0 shrink text-[12px] text-muted-foreground" style={{ numberOfLines: 1 }}>{text()}</Text>
    </View>
  );
}

/** Files a message carried, as the composer's chips: the name, the whole path on hover. A file of
 * the agent's project opens in the viewer; any path can be copied. On another machine it is that
 * machine's path. */
export function AttachedFiles(props: { files: string[]; agent?: string; start?: boolean; full?: boolean }) {
  const project = (p: string) => {
    const a = props.agent ? agentById(ownerOf(props.agent)) : undefined;
    const root = (a?.worktree?.path ?? a?.cwd ?? "").replace(/\/+$/, "");
    return a && root && p.startsWith(root + "/") ? { id: a.id, rel: p.slice(root.length + 1) } : undefined;
  };
  const menu = (p: string, at: { x: number; y: number }) => {
    const f = project(p);
    Menu.popup(
      [
        ...(f ? [{ label: "View File", onSelect: () => showProjectFile(f.id, f.rel) }] : []),
        { label: "Copy Path", onSelect: () => copy(p, "Path") },
        { label: "Copy Name", onSelect: () => copy(fileName(p), "Name") },
      ],
      at,
    );
  };
  return (
    <View class={`${props.full ? "" : "max-w-[70%]"} flex-row flex-wrap ${props.start ? "justify-start" : "justify-end"} gap-1.5`}>
      <Each of={props.files} key="index">
        {(p) => (
          <View
            role="button"
            focusable
            accessibilityLabel={`File ${fileName(p())}`}
            tooltip={tip(p())}
            onPress={(e: { pagePosition: { x: number; y: number } }) => {
              const f = project(p());
              if (f) showProjectFile(f.id, f.rel);
              else menu(p(), e.pagePosition);
            }}
            onContextMenu={(e: { pagePosition: { x: number; y: number } }) => menu(p(), e.pagePosition)}
            class="h-[26px] flex-row items-center gap-1.5 rounded-[8px] bg-selection px-2 hover:bg-hover focus-visible:outline-2 focus-visible:outline-ring"
          >
            <Icon name="doc" size={13} tint={tint("muted-foreground")} />
            <Text class="max-w-[220px] text-[12px] text-foreground" style={{ numberOfLines: 1 }}>
              {fileName(p())}
            </Text>
          </View>
        )}
      </Each>
    </View>
  );
}

const THUMBS = 4;

/** A message's images as Messages shows them: rounded tiles above the bubble, the fourth saying
 * how many more there are. A press opens the image in Preview. */
export function Thumbnails(props: { paths: string[]; agent?: string; start?: boolean }) {
  const shown = () => props.paths.slice(0, THUMBS);
  const more = () => props.paths.length - THUMBS;
  return (
    <View class={`flex-row flex-wrap ${props.start ? "justify-start" : "justify-end"} gap-1 ${shown().length > 1 ? "w-[244px]" : ""}`}>
      <Each of={shown()} key="index">
        {(path, i) => <Thumbnail path={path()} agent={props.agent} more={i() === THUMBS - 1 && more() > 0 ? more() : 0} />}
      </Each>
    </View>
  );
}

/** Images that couldn't be read, by path: a row reused for another message keeps none of them. */
const brokenImages = signal<Record<string, true>>({});
function Thumbnail(props: { path: string; more: number; agent?: string }) {
  const failed = () => !!brokenImages()[props.path];
  const name = () => props.path.split("/").pop() ?? "image";
  // A local image is checked against the agent's own images. A remote agent's is the hub's copy,
  // named by what that machine sent: shown here only, never handed to `open` (the core refuses).
  const owner = () => (props.agent && capsOf(props.agent).reveal ? props.agent : undefined);
  const remote = () => !!props.agent && isRemote(agentById(ownerOf(props.agent)));
  // Large, in the viewer. (A message still waiting to be sent has no agent to read it by.)
  const open = () => {
    if (!props.agent) return void openFile(props.path);
    const id = ownerOf(props.agent);
    if (remote()) showCopiedImage(id, props.path);
    else showProjectFile(id, props.path);
  };
  return (
    <If when={props.path} else={<PendingThumbnail more={props.more} agent={props.agent} />}>
    <View
      role="button"
      focusable
      accessibilityLabel={props.more ? `${name()} and ${props.more} more images` : name()}
      tooltip={tip(name())}
      onPress={open}
      onContextMenu={(e: { pagePosition: { x: number; y: number } }) =>
        Menu.popup(
          [
            ...(props.agent ? [{ label: "View", onSelect: open }] : []),
            ...(remote() ? [] : [{ label: "Open in Preview", onSelect: () => openFile(props.path, owner()) }]),
            ...(owner() ? [{ label: "Show in Finder", onSelect: () => revealInFinder(props.path, owner()) }] : []),
            // A remote image is the hub's copy here; the machine's own path never reaches this Mac.
            { label: remote() ? "Copy Path on This Mac" : "Copy Path", onSelect: () => copy(props.path, "Path") },
          ],
          e.pagePosition,
        )
      }
      class="h-[120px] w-[120px] overflow-hidden rounded-[18px] border border-line bg-well transition-opacity duration-150 active:opacity-80 focus-visible:outline-2 focus-visible:outline-ring"
    >
      <If
        when={!failed()}
        else={
          <View class="flex-1 items-center justify-center">
            <Icon name="image" size={22} tint={tint("muted-foreground")} />
          </View>
        }
      >
        <Image src={fileUrl(props.path)} class="h-full w-full" style={{ objectFit: "cover" }} onError={() => brokenImages.set({ ...untracked(brokenImages), [props.path]: true })} />
      </If>
      <If when={props.more}>
        <View class="absolute inset-0 items-center justify-center bg-black/45">
          <Text class="text-[17px] font-semibold text-white">{`+${props.more}`}</Text>
        </View>
      </If>
    </View>
    </If>
  );
}

/** An offline agent's empty chat: what keeps it away, and that it comes back by itself (unless
 * the machine refused this Mac or needs an update). */
const offlineChatText = (a: Agent | undefined) => {
  const stuck = machineStuckText(a?.machine);
  return stuck ? `${stuck}.` : `${machineName(a?.machine)} is offline. The chat loads when it's back.`;
};

/** How long an image from another machine may take before its tile gives up (tests shorten it). */
export const pendingImage = { waitMs: 30_000 };

/** An image still on its way from another machine: a quiet tile in its place, filled in when the
 * hub has fetched it (a later chat.items). The hub says nothing when it can't: the tile gives up
 * after a while, or at once while the machine is out of reach. */
function PendingThumbnail(props: { more: number; agent?: string }) {
  const late = signal(false);
  const timer = setTimeout(() => late.set(true), pendingImage.waitMs);
  cleanup(() => clearTimeout(timer));
  const owner = () => (props.agent ? agentById(ownerOf(props.agent)) : undefined);
  const failed = () => late() || agentOffline(owner());
  const where = () => machineName(owner()?.machine);
  return (
    <View
      accessible
      accessibilityLabel={failed() ? `Couldn't load from ${where()}` : "Image from another machine, loading"}
      tooltip={tip(failed() && agentOffline(owner()) ? offlineText(owner()!) : undefined)}
      class="h-[120px] w-[120px] items-center justify-center gap-1.5 overflow-hidden rounded-[18px] border border-line bg-well px-2"
    >
      <Icon name="image" size={22} tint={tint("faint")} />
      <If when={failed()}>
        <Text class="text-center text-[11px] leading-[14px] text-faint" style={{ numberOfLines: 2 }}>{`Couldn't load from ${where()}`}</Text>
      </If>
      <If when={props.more}>
        <View class="absolute inset-0 items-center justify-center bg-black/45">
          <Text class="text-[17px] font-semibold text-white">{`+${props.more}`}</Text>
        </View>
      </If>
    </View>
  );
}

/** A message's images: under its text a small caption; alone, the message itself, as Messages
 * shows an attachment-only send. The same words queued and sent. */
function Images(props: { count: number; alone: boolean }) {
  const label = () => `${props.count} image${props.count === 1 ? "" : "s"}`;
  return (
    <If when={props.count > 0}>
      <If
        when={props.alone}
        else={<Text class="text-[11px] leading-[15px] text-bubble-foreground/75">{`${label()} attached`}</Text>}
      >
        <View class="flex-row items-center gap-1.5">
          <Icon name="image" size={13} tint={tint("bubble-foreground")} />
          <Text class="text-[14px] leading-[20px] text-bubble-foreground">{label()}</Text>
        </View>
      </If>
    </If>
  );
}

/** A small, quiet text action under a queued message, after a faint "·". */
function QueuedAction(props: { label: string; hidden?: boolean; tooltip?: string; onPress: () => void }) {
  return (
    <If when={!props.hidden}>
      <Text class="text-[11px] text-faint">·</Text>
      <View role="button" focusable accessibilityLabel={props.label} accessibilityHint={props.tooltip} tooltip={tip(props.tooltip)} onPress={props.onPress} class="group rounded-[4px] px-0.5 focus-visible:outline-2 focus-visible:outline-ring">
        <Text class="text-[11px] text-muted-foreground group-hover:text-foreground">{props.label}</Text>
      </View>
    </If>
  );
}

/** Under a message that never reached the CLI: why, and what to do with it. */
function UnsentNote(props: { agentId: string; item: PendingSend }) {
  return (
    <View class={`${COLUMN()} -mt-1 flex-row flex-wrap items-center justify-end gap-1 pb-2 pr-1`} role="group" accessibilityLabel={`Not sent: ${props.item.failed}`}>
      <Icon name="warning" size={11} tint={tint("destructive")} />
      <Text class="text-[11px] text-destructive" tooltip={tip(props.item.failed)}>
        Not sent
      </Text>
      <QueuedAction label="Retry" onPress={() => retryUnsent(props.agentId, props.item.key, "retry")} />
      <QueuedAction label="Edit" hidden={props.item.images > 0} onPress={() => retryUnsent(props.agentId, props.item.key, "edit")} />
      <QueuedAction label="Remove" onPress={() => retryUnsent(props.agentId, props.item.key, "remove")} />
    </View>
  );
}

/** A message sent while the CLI was busy, until the transcript shows it: the user's bubble,
 * dimmed as Messages shows one not sent yet, marked Queued. */
export function QueuedRow(props: { agentId: string; item: QueuedMessage; to: string }) {
  const n = () => props.item.images.length;
  // Shown before the core has queued it: its actions wait for the core's own key.
  const local = () => props.item.key.startsWith("local:");
  const body = () => splitQuote(props.item.text, n() > 0).text.trim();
  const text = () => originalOf(props.agentId, props.item.key)?.original ?? queuedText(body());
  const quote = () => splitQuote(props.item.text, n() > 0).quote;
  const queuedMenu = () => [
    ...(routineNote(props.item.text) ? [] : [{ label: n() > 0 ? "Edit (not with images attached)" : "Edit", disabled: n() > 0, onSelect: () => editQueued(props.agentId, props.item.key) }]),
    { label: `Send to ${props.to}`, onSelect: () => sendQueuedNow(props.agentId, props.item.key) },
    { type: "separator" as const },
    { label: "Remove", onSelect: () => removeQueued(props.agentId, props.item.key) },
  ];
  return (
    <View
      class={`${COLUMN()} items-end gap-1 py-2`}
      role="group"
      accessibilityLabel={`Queued: ${text() || `${n()} image${n() === 1 ? "" : "s"}`}`}
      onContextMenu={(e) => !local() && Menu.popup(queuedMenu(), e.pagePosition)}
    >
      <If when={n()}>
        <View class="max-w-full items-end opacity-45">
          <Thumbnails paths={props.item.images} />
        </View>
      </If>
      <If when={text() || quote()}>
        <View class="max-w-[70%] gap-1.5 rounded-[12px] bg-bubble px-4 py-2.5 opacity-45">
          <If when={quote()}>
            <QuoteBlock text={quote() ?? ""} />
          </If>
          <If when={text()}>
            <Text class={`select-text ${chatTextClass()} text-bubble-foreground`}>
              <InlineCode text={text()} />
            </Text>
          </If>
        </View>
      </If>
      {/* At a narrow chat the actions wrap under the status, right-aligned, rather than clip. */}
      <View class="flex-row flex-wrap items-center justify-end gap-1 pr-1">
        <Icon name="clock" size={11} tint={tint("muted-foreground")} />
        <Text class="text-[11px] text-muted-foreground" tooltip={tip(n() > 0 ? "A message with images can't go back into the message field to edit: remove it and send it again." : undefined)}>
          Queued · sends when this turn ends
        </Text>
        <QueuedAction label="Edit" hidden={n() > 0 || local() || !!routineNote(props.item.text)} onPress={() => editQueued(props.agentId, props.item.key)} />
        <QueuedAction label={`Send to ${props.to}`} hidden={local()} tooltip={`Hands it to ${props.to}'s own queue now, instead of waiting for this turn to end`} onPress={() => sendQueuedNow(props.agentId, props.item.key)} />
        <QueuedAction label="Remove" hidden={local()} onPress={() => removeQueued(props.agentId, props.item.key)} />
      </View>
    </View>
  );
}

function AssistantRow(props: { agent: string; item: () => Extract<ChatItem, { kind: "assistant" }>; provider: string; find?: RowFind; reply?: Reply; news?: NewsRow; /** Something came after it. */ whole?: boolean }) {
  // Paths of the project's files become links that open in Shepherd's viewer (at the line, if given).
  // In a sub-agent's sheet the files are its agent's: its chat key starts with that agent's id.
  const owner = () => ownerOf(props.agent);
  // Computed: the working agent changes every 60 ms, its folder and files hardly ever, and linking
  // reads the whole reply each time.
  const cwd = computed(() => agentById(owner())?.cwd ?? "");
  const files = computed(() => fileSetOf(owner()));
  // Shepherd's replies: the workers they name as chips that open them.
  const bot = computed(() => agentById(owner())?.role === "bot");
  const folders = computed(() => (bot() ? agentFolders() : ""));
  // (Find looks in the original, so a match shows there.)
  const said = computed(() => readText(`${props.agent}:${props.item().id}`, props.item().text));
  const shown = computed(() => (props.find?.ranges.length ? props.item().text : bot() ? linkWorkers(linkFolderFiles(said(), folders().split("\n").filter(Boolean)), workerNames()) : linkFiles(said(), cwd(), files())));
  effect(() => {
    const r = props.reply;
    // (Not while it waits for the user mid-turn: more of it may come.)
    const st = agentById(props.agent)?.state;
    if (r && st !== "working" && st !== "starting" && st !== "blocked") autoTranslate(replyParts(props.agent, r), r.ts);
  });
  const onLink = (e: LinkPress) => followLink(owner(), e, props.news?.news.short);
  // Shepherd's: a worker's news, or a question with options, as a card or a line (lib/report.ts), once
  // the reply is whole; a question also when more was said after it in its turn. A find match shows in the text itself.
  const shape = computed(() => (!bot() || props.find?.ranges.length ? undefined : props.reply ? shapeOf(props.item(), props.news?.news) : props.whole && reportOf(props.item())?.ask ? "card" : undefined));
  const stepsMenu = () => (props.news ? [{ label: expanded()[`steps:${props.item().id}`] ? tr("Hide Steps") : tr("Show Steps"), onSelect: () => toggle(`steps:${props.item().id}`) }] : []);
  // A routine that found nothing: a word, not a reply.
  const quiet = computed(() => bot() && isQuietReply(props.item().text));
  return (
    <If when={!quiet()} else={
      <View class={`${COLUMN()} py-1`}>
        <Text class="text-[12px] text-faint">{[tr("Nothing to report"), clockTime(props.item().ts)].filter(Boolean).join(" · ")}</Text>
      </View>
    }>
    <If when={shape() !== "line"} else={
      <View class={`${COLUMN()} py-1`}>
        <NewsLine thread={owner()} text={said()} news={props.news!.news} ts={props.item().ts} onLink={onLink} onMenu={(e) => copyMenu([["Copy Message", said(), "Message"]], stepsMenu())(e)} />
      </View>
    }>
    <View class={`${COLUMN()} group py-2`}>
      <If when={!shape()} else={
        <View class="overflow-hidden rounded-[14px] border border-border bg-card" onContextMenu={(e) => copyMenu([["Copy Message", said(), "Message"]], stepsMenu())(e)}>
          <ReportBody thread={owner()} item={props.item().id} text={props.item().text} news={props.news?.news} ts={props.item().ts} onLink={onLink} />
        </View>
      }>
      <View class="min-w-0" onContextMenu={(e) =>
          // Built when the menu opens: scanning for code blocks on every streamed chunk costs a reply's length each time.
          copyMenu([["Copy Message", said(), "Message"], ...codeBlocks(said()).map((c, i, all) => [all.length > 1 ? `Copy Code Block ${i + 1}` : "Copy Code Block", c, "Code"] as [string, string, string])])(e)
        }>
        <TextView
          markdown={shown()}
          selectable
          links="report"
          onLinkPress={onLink}
          {...linkMenu()}
          codeBlockActions={codeActions()}
          extensions={[WORKER_EXTENSION]}
          renderCustom={(n) => (workerOfNode(n) ? <WorkerChip id={workerOfNode(n)!} /> : <Text>{n.text ?? ""}</Text>)}
          searchMatches={props.find?.ranges ?? []}
          currentSearchMatch={props.find?.current ?? null}
          classes={{
            ...markdownClasses(chatTextClass()),
            // The same look as matches in the user's bubbles: the current one solid yellow.
            searchMatch: "bg-[#ffd60a]/35",
            currentSearchMatch: "bg-[#ffd60a] text-black",
          }}
        />
        <If when={props.item().summary}>
          <View class="self-start" tooltip={tip(tr("Claude Code kept only this summary of the message"))}>
            <Text class="text-[12px] text-faint">{tr("Summary")}</Text>
          </View>
        </If>
      </View>
      </If>
      <If when={props.reply?.files.length && !(shape() && props.news)}>
        <EditedFiles agent={owner()} id={props.reply!.prompt?.id ?? props.reply!.parts[0]?.id ?? props.item().id} files={props.reply!.files} cwd={cwd()} />
      </If>
      <If when={props.reply}>
        <ReplyActions agent={props.agent} reply={props.reply!} first={stepsMenu()} />
      </If>
    </View>
    </If>
    </If>
  );
}

/** Under a reply: the files its steps edited, one closed line; opened, a row a file, and a file's own
 * edits under it. */
function EditedFiles(props: { agent: string; id: string; files: readonly FileEdit[]; cwd: string }) {
  const key = () => `files:${props.id}`;
  const open = () => !!expanded()[key()];
  const total = () => props.files.reduce((t, f) => ({ added: t.added + f.added, removed: t.removed + f.removed, cut: t.cut || !!f.cut }), { added: 0, removed: 0, cut: false });
  const title = () => (props.files.length === 1 ? `Edited ${fileName(props.files[0]!.path)}` : `Edited ${props.files.length} files`);
  // The blocks of the project's architecture map these files are in, when it has one.
  const place = () => `${props.agent}:${props.id}`;
  effect(() => {
    const paths = props.files.map((f) => f.path);
    const { agent } = props;
    replyNames();
    untracked(() => findBlocks(agent, place(), paths, agentById(agent)?.turn ?? 0));
  });
  const row = "-ml-1.5 max-w-full flex-row items-center gap-1.5 self-start rounded-[6px] px-1.5 py-[3px] transition-colors duration-150 hover:bg-hover active:bg-pressed focus-visible:outline-2 focus-visible:outline-ring";
  return (
    <View class="mt-1.5">
      <View role="button" focusable accessibilityLabel={`${title()}, ${countWords(total())}`} accessibilityState={{ expanded: open() }} onPress={() => toggle(key())} class={row}>
        <Icon name="pencil" size={13} tint={tint("faint")} />
        <Text class="shrink text-[13px] text-muted-foreground" style={{ numberOfLines: 1 }}>{title()}</Text>
        <Counts {...total()} />
        <Chevron open={open()} />
      </View>
      <If when={blocksOfReply(place())?.length}>
        <View class="-ml-1.5 flex-row flex-wrap items-center">
          <View class="pl-1.5 pr-0.5">
            <Icon name="blocks" size={13} tint={tint("faint")} />
          </View>
          <Each of={blocksOfReply(place())!.slice(0, 6)} key={(b) => b.id}>
            {(b) => (
              <View role="button" focusable accessibilityLabel={`Block ${b().name}: show it in the architecture`} onPress={() => showBlock(props.agent, b().id)} class="rounded-[6px] px-1 py-[3px] hover:bg-hover active:bg-pressed focus-visible:outline-2 focus-visible:outline-ring">
                <Text class="text-[13px] text-muted-foreground">{b().name}</Text>
              </View>
            )}
          </Each>
          <If when={blocksOfReply(place())!.length > 6}>
            <Text class="px-1 text-[13px] text-faint">{`+${blocksOfReply(place())!.length - 6}`}</Text>
          </If>
        </View>
      </If>
      <If when={open()}>
        <View class="ml-[6px] border-l border-line pl-3">
          <Each of={props.files} key={(f) => f.path}>
            {(f) => {
              const fkey = () => `${key()}:${f().path}`;
              const shown = () => !!expanded()[fkey()];
              return (
                <View>
                  <View
                    role="button"
                    focusable
                    accessibilityLabel={`${fileName(f().path)}, ${countWords(f())}`}
                    accessibilityState={{ expanded: shown() }}
                    tooltip={tip(f().path)}
                    onPress={() => toggle(fkey())}
                    onContextMenu={copyMenu([["Copy Path", f().path, "Path"], ["Copy Diff", f().diff, "Diff"]])}
                    class={row}
                  >
                    <Text class="shrink-0 text-[13px] text-foreground" style={{ numberOfLines: 1 }}>{fileName(f().path)}</Text>
                    <Text class="min-w-0 shrink text-[12px] text-faint" style={{ numberOfLines: 1 }}>{folderIn(f().path, props.cwd)}</Text>
                    <Counts added={f().added} removed={f().removed} cut={f().cut} />
                    <Chevron open={shown()} />
                  </View>
                  <If when={shown()}>
                    <View class="my-1">
                      <DiffView diff={f().diff} />
                    </View>
                  </If>
                </View>
              );
            }}
          </Each>
        </View>
      </If>
    </View>
  );
}

/** Counts for VoiceOver: "3 lines added, 1 removed", "at least …" when the step kept only a start. */
const countWords = (c: { added: number; removed: number; cut?: boolean }) =>
  `${c.cut ? "at least " : ""}${c.added} ${c.added === 1 ? "line" : "lines"} added, ${c.removed} removed`;

function Counts(props: { added: number; removed: number; cut?: boolean }) {
  return (
    <View class="shrink-0 flex-row items-center gap-1.5">
      <If when={props.added}>
        <Text class="font-mono text-[11px] text-success">{lineCount("+", props.added, props.cut)}</Text>
      </If>
      <If when={props.removed}>
        <Text class="font-mono text-[11px] text-destructive">{lineCount("−", props.removed, props.cut)}</Text>
      </If>
    </View>
  );
}

/** "Thought for 11s" when the next row dates the thought's end, else "Thought". */
export function thoughtLabel(start: string | undefined, end: string | undefined): string {
  const s = start ? Date.parse(start) : NaN;
  const e = end ? Date.parse(end) : NaN;
  const sec = Math.round((e - s) / 1000);
  if (!Number.isFinite(sec) || sec < 1) return "Thought";
  return sec < 60 ? `Thought for ${sec}s` : `Thought for ${Math.floor(sec / 60)}m ${sec % 60}s`;
}

/** A thought longer than this is plain text: laid out as Markdown it holds the window up. */
const THOUGHT_MARKDOWN = 50_000;
function ThinkingRow(props: { agent: string; item: () => Extract<ChatItem, { kind: "thinking" }>; endTs?: string }) {
  const parts = () => [{ key: `${props.agent}:${props.item().id}`, text: props.item().text }];
  const translated = () => translationOf(parts());
  const open = () => !!expanded()[props.item().id];
  return (
    <View class={`${COLUMN()} py-[2px]`}>
      <View class="flex-row items-center gap-1">
      <View
        role="button"
        focusable
        accessibilityLabel="Thinking"
        accessibilityState={{ expanded: open() }}
        onPress={() => toggle(props.item().id)}
        class="-ml-1.5 flex-row items-center gap-1.5 self-start rounded-[6px] px-1.5 py-[3px] transition-colors duration-150 hover:bg-hover focus-visible:outline-2 focus-visible:outline-ring"
      >
        <Icon name="sparkle" size={13} tint={tint("faint")} />
        <Text class="shrink text-[13px] text-muted-foreground" style={{ numberOfLines: 1 }}>
          {thoughtLabel(props.item().ts, props.endTs)}
        </Text>
        <Chevron open={open()} />
      </View>
      {/* Only on an opened thought: closed ones stay one line. */}
      <If when={open() && (engineSet() || translated() === "translated")}>
        <If when={translated() !== "busy"} else={<View accessible accessibilityLabel="Translating"><Spinner size={10} role="faint" /></View>}>
          <TextAction label={translated() === "translated" ? "Show Original" : translated() === "original" ? "Show Translation" : "Translate"} onPress={() => void toggleTranslation(parts())} />
        </If>
      </If>
      </View>
      <If when={open()}>
        <View class="mt-1 border-l-2 border-line pl-3">
          {/* Its blank lines at either end would show as space under the bar, more than above it. */}
          <If when={props.item().text.length < THOUGHT_MARKDOWN} else={
            <Text class="select-text text-[13px] leading-[20px] text-muted-foreground">{readText(parts()[0]!.key, props.item().text).trim()}</Text>
          }>
          <TextView
            markdown={readText(parts()[0]!.key, props.item().text).trim()}
            options={{ preserveLineBreaks: true, html: false, images: false }}
            selectable
            links="report"
            onLinkPress={(e) => followLink(ownerOf(props.agent), e)}
            {...linkMenu()}
            codeBlockActions={codeActions()}
            classes={quietMarkdown("text-[13px] leading-[20px]")}
          />
          </If>
        </View>
      </If>
    </View>
  );
}

/** While the agent works between steps: one line at the chat's end with what the CLI's status line
 * says now ("Unraveling…", Codex's "Planning the fix"), changing as it goes, and for how long. The
 * thinking itself comes as a Thinking row once the CLI has written it. */
function LiveActivity(props: { agentId: string }) {
  const a = () => agentById(props.agentId);
  // Through the whole turn as shown, keeping its last words between the CLI's: a line that went
  // and came back with each step moved the chat under it each time.
  let lastWords: string | undefined;
  const text = computed(() => {
    const x = a();
    // Its machine away: what it last said isn't going on now (the composer's strip says so).
    if (shownState(x) !== "working" || agentOffline(x)) return (lastWords = undefined);
    if (x?.activity) lastWords = x.activity;
    return lastWords;
  });
  // While a step runs its row turns already: the line keeps its place, unseen.
  const stepRunning = computed(() => {
    const items = chatOf(props.agentId);
    for (let i = items.length - 1; i >= 0 && i >= items.length - 40; i--) {
      const it = items[i];
      if (it.kind === "tool" && it.status === "running") return true;
      if (it.kind === "user") break;
    }
    return false;
  });
  const shownAt = signal(0);
  const now = signal(Date.now());
  effect(() => {
    if (!text()) return;
    shownAt.set(Date.now());
    const t = setInterval(() => now.set(Date.now()), 1000);
    return () => clearInterval(t);
  });
  // Since its turn began, as its terminal says it: not since this window came to show it.
  const ran = () => Math.max(0, now() - (a()?.workingSinceMs ?? shownAt()));
  return (
    <If when={text()}>
      <View class={`${COLUMN()} py-[2px] transition-opacity duration-150 ${stepRunning() ? "opacity-0" : "opacity-100"}`} accessibilityElementsHidden={stepRunning()} accessibilityLiveRegion="polite" accessibilityLabel={text()!}>
        <View class="-ml-1.5 flex-row items-center gap-1.5 self-start px-1.5 py-[3px]">
          <Breathe>
            <Icon name="sparkle" size={13} tint={tint("muted-foreground")} />
          </Breathe>
          <FadeText text={text()!} />
          <If when={ran() >= 2000}>
            <Text class="text-[12px] text-faint" style={{ fontVariant: ["tabular-nums"] }}>
              {elapsed(ran())}
            </Text>
          </If>
        </View>
      </View>
    </If>
  );
}

/** Its children breathing, as a working status dot does. */
function Breathe(props: { children: JSX.Element }) {
  const m = createMotion();
  effect(() => {
    if (reduced()) m.reset();
    else m.play({ keyframes: { opacity: [1, 0.4, 1] }, duration: 1600, iterations: "infinite", easing: "easeInOut" });
  });
  return <View style={m.style}>{props.children}</View>;
}

/** A line of text that fades in afresh each time it changes. */
function FadeText(props: { text: string }) {
  const m = createMotion();
  let last = "";
  effect(() => {
    const t = props.text;
    if (t === last) return;
    const first = !last;
    last = t;
    if (!first && !reduced()) m.play({ keyframes: { opacity: [0.2, 1], translateY: [3, 0] }, duration: dur.base, easing: settle });
  });
  return (
    <View style={m.style} class="shrink">
      <Text class="text-[13px] text-muted-foreground" style={{ numberOfLines: 1 }}>
        {props.text}
      </Text>
    </View>
  );
}

/** A disclosure chevron that turns a quarter as its row opens. */
function Chevron(props: { open: boolean }) {
  const m = createMotion(props.open ? { initial: { rotate: 90 } } : undefined);
  let last = props.open;
  effect(() => {
    const open = props.open;
    if (open === last) return;
    last = open;
    const to = open ? 90 : 0;
    m.play({ keyframes: { rotate: [open ? 0 : 90, to] }, duration: reduced() ? 0 : dur.fast, easing: settle });
  });
  return (
    <View style={m.style}>
      <Icon name="chevron-right" size={11} tint={tint("muted-foreground")} />
    </View>
  );
}

function toolIcon(name: string) {
  // To-do tools first: "TodoWrite" would read as a file write, "TaskCreate" as a sub-agent.
  if (/todo|plan|^Task(Create|Update|List|Get)$/i.test(name)) return "list" as const;
  if (/bash|shell|exec|command/i.test(name)) return "terminal" as const;
  if (/read|write|edit|patch|notebook/i.test(name)) return "doc" as const;
  if (/grep|glob|search|find/i.test(name)) return "search" as const;
  if (/web|fetch/i.test(name)) return "globe" as const;
  if (/task|agent|^Teammate$|^SendMessage$/i.test(name)) return "bolt" as const;
  return "tool" as const;
}

/** The fenced code blocks of a markdown text, without their fences. */
export function codeBlocks(md: string): string[] {
  const out: string[] = [];
  const re = /^( {0,3})(`{3,}|~{3,})[^\n]*\n([\s\S]*?)^\1\2[ \t]*$/gm;
  let m: RegExpExecArray | null;
  while ((m = re.exec(md))) out.push(m[3].replace(/\n$/, ""));
  return out;
}

/** Added and removed line counts of a diff ("@@" lines are headers). */
export function diffStats(diff: string | undefined): { added: number; removed: number } {
  let added = 0;
  let removed = 0;
  for (const l of (diff ?? "").split("\n")) {
    if (l.startsWith("+")) added++;
    else if (l.startsWith("-")) removed++;
  }
  return { added, removed };
}

/** A file edit, line by line: removed lines on red, added on green, headers muted. */
export function DiffView(props: { diff: string; fill?: boolean }) {
  // The leading header repeats the pill's title (the file): only later ones, between files or
  // hunks, are shown.
  const lines = () => {
    const all = props.diff.split("\n");
    let i = 0;
    while (i < all.length && all[i].startsWith("@@")) i++;
    return all.slice(i);
  };
  return (
    <View class={`overflow-hidden rounded-[8px] border border-line bg-code ${props.fill ? "min-h-0 shrink" : ""}`}>
      <Scroll wheelLineHeight={WHEEL_LINE} class={props.fill ? "min-h-0 shrink" : "max-h-[320px]"} contentClass="py-1">
        <Each of={lines()} key="index">
          {(line) => {
            const kind = () => (line().startsWith("@@") ? "head" : line()[0] === "+" ? "add" : line()[0] === "-" ? "del" : "ctx");
            return (
              <View class={`px-2.5 ${kind() === "add" ? "bg-diff-add" : kind() === "del" ? "bg-diff-del" : kind() === "head" ? "pt-1" : ""}`}>
                <If
                  when={kind() === "add" || kind() === "del"}
                  else={
                    <Text class={`select-text font-mono text-[12px] leading-[17px] ${kind() === "head" ? "text-muted-foreground" : "text-foreground"}`}>
                      {kind() === "head" ? line().replace(/^@@ ?/, "") || "⋯" : line()}
                    </Text>
                  }
                >
                  <Text class="select-text font-mono text-[12px] leading-[17px] text-foreground">
                    <Text class={kind() === "add" ? "text-success" : "text-destructive"}>{line()[0]}</Text>
                    {line().slice(1)}
                  </Text>
                </If>
              </View>
            );
          }}
        </Each>
      </Scroll>
    </View>
  );
}

/** A sub-agent's work so far: "3 tool uses · Read main.ts" while it runs, the count once done. */
export function subagentLine(p: { tools: number; last?: string }, running: boolean): string {
  const n = p.tools === 0 ? "Starting…" : `${p.tools} tool use${p.tools === 1 ? "" : "s"}`;
  return running && p.last ? `${n} · ${p.last}` : n;
}

/** The most of a whole output the row lays out; Copy Output still takes all of it. */
const SHOWN_CHARS = 200_000;
const count = (n: number) => n.toLocaleString("en-US");

/** "Open ›" after a row whose sub-agent has a chat of its own: it opens in the sheet. */
function OpenSub(props: { label: string; onPress: () => void | Promise<unknown> }) {
  // Its transcript loads first (longer from another machine): a spinner says it's on its way.
  const opening = signal(false);
  const press = async () => {
    if (opening()) return;
    opening.set(true);
    try {
      await props.onPress();
    } finally {
      opening.set(false);
    }
  };
  return (
    <BaseButton
      onPress={() => void press()}
      accessibilityLabel={props.label}
      class="h-[20px] shrink-0 flex-row items-center gap-0.5 rounded-[5px] pl-1.5 pr-1 hover:bg-hover active:bg-pressed focus-visible:outline-2 focus-visible:outline-ring"
    >
      <Text class="text-[12px] text-muted-foreground">Open</Text>
      <If when={opening()} else={<Icon name="chevron-right" size={10} tint={tint("faint")} />}>
        <Spinner size={10} />
      </If>
    </BaseButton>
  );
}

/** What a sub-agent's Open button says to VoiceOver and tests: "Open Sub-agent Review the parser". */
export const openSubLabel = (title: string) => `Open Sub-agent ${title.replace(/^Agent · /, "")}`;

export function ToolRow(props: { agent: string; item: () => Extract<ChatItem, { kind: "tool" }>; find?: RowFind; timed?: boolean }) {
  const open = () => !!expanded()[props.item().id];
  const sub = computed(() => props.item().sub?.ref);
  const status = computed(() => (props.item().status === "running" ? "running" : props.item().status === "error" ? "error" : "done"));
  const toolName = computed(() => toolIcon(props.item().name));
  const full = () => (props.item().resultChars ? fullOutputOf(props.agent, props.item().id) : undefined);
  // A to-do call: TodoWrite and update_plan send the whole list, so it shows under the row; a change
  // to one item (Task*, Pi) shows its line, the list once opened.
  const todos = computed(() => props.item().todos);
  const todosInline = () => !!todos() && /^(TodoWrite|update_plan)$/.test(props.item().name);
  const hasMore = () => !todosInline() && !!(props.item().detail || props.item().result || props.item().diff || todos());
  const stats = () => diffStats(props.item().diff);
  const isWorkflow = computed(() => !!props.item().workflow);
  // A step that started a worker shows as that worker's live card instead; a workflow as its run.
  return (
    <If when={!isWorkflow()} else={<WorkflowCard agent={props.agent} item={props.item} find={props.find} />}>
    <If when={!dispatchOf(props.item())} else={<View class={COLUMN()}><DispatchCard id={dispatchOf(props.item())!} /></View>}>
    <If when={!routinesMade(props.item()).length} else={<View class={`${COLUMN()} py-0.5`}><Each of={routinesMade(props.item())} key={(r) => r.id}>{(r) => <RoutineCard made={r()} here={props.agent} />}</Each></View>}>
    <If when={!keptIn(props.item()).length} else={<View class={`${COLUMN()} py-0.5`}><Each of={keptIn(props.item())} key={(k) => k.id}>{(k) => <KeptLine kept={k()} />}</Each></View>}>
    <If when={!asksOf(props.item()).length} else={<AskRows agent={props.agent} item={props.item()} />}>
    <If when={!looksOf(props.item()).length} else={<View class={`${COLUMN()} py-0.5`}><Each of={looksOf(props.item())} key={(l) => l.worker}>{(l) => <LookLine look={l()} />}</Each></View>}>
    <If when={!passedBy(props.item()).length} else={<View class={`${COLUMN()} py-0.5`}><Each of={passedBy(props.item())} key="index">{(p) => <PassedLine on={p()} />}</Each></View>}>
    <View class={`${COLUMN()} py-[2px]`}>
      <View class="max-w-full flex-row items-center gap-1 self-start">
      <View
        role="button"
        focusable={hasMore()}
        accessibilityLabel={`${props.item().title}, ${props.item().status === "running" ? "running" : props.item().status === "error" ? "failed" : "done"}${props.item().diff ? `, ${countWords(stats())}` : ""}${props.timed && (props.item().ms ?? 0) >= 1000 ? `, took ${shortDuration(props.item().ms!)}` : ""}`}
        accessibilityState={hasMore() ? { expanded: open() } : undefined}
        onPress={() => hasMore() && toggle(props.item().id)}
        onContextMenu={copyMenu([
          [props.item().diff ? "Copy Path" : "Copy Command", props.item().detail, props.item().diff ? "Path" : "Command"],
          ["Copy Diff", props.item().diff, "Diff"],
          [
            "Copy Output",
            props.item().resultChars ? () => (full() ? Promise.resolve(full()) : loadFullOutput(props.agent, props.item().id)) : props.item().result,
            "Output",
          ],
        ], sub() ? [{ label: "Open Sub-agent", onSelect: () => void openSubagent(props.agent, sub()!) }] : [])}
        class={`-ml-1.5 min-w-0 shrink flex-row items-center gap-1.5 rounded-[6px] px-1.5 py-[3px] transition-colors duration-150 active:bg-pressed focus-visible:outline-2 focus-visible:outline-ring ${props.find?.rowCurrent ? "bg-[#ffd60a]/40 dark:bg-[#ffd60a]/25" : props.find?.row ? "bg-find" : "hover:bg-hover"}`}
      >
        <View class="w-[14px] items-center">
          {/* Keyed on a computed status: a ternary over props.item() would remount the spinner on every chunk. */}
          <If when={status() === "running"}>
            <Spinner size={12} />
          </If>
          <If when={status() === "error"}>
            <Icon name="close" size={12} weight={2} tint={tint("destructive")} />
          </If>
          <If when={status() === "done"}>
            <Icon name={toolName()} size={13} tint={tint("faint")} />
          </If>
        </View>
        <Text class="shrink text-[13px] text-muted-foreground" style={{ numberOfLines: 1 }}>
          {props.item().title}
        </Text>
        <If when={props.item().diff}>
          <Counts added={stats().added} removed={stats().removed} />
        </If>
        {/* In an opened group: how long each step took. */}
        <If when={props.timed && (props.item().ms ?? 0) >= 1000}>
          <Text class="text-[11px] text-faint" style={{ fontVariant: ["tabular-nums"] }}>
            {shortDuration(props.item().ms!)}
          </Text>
        </If>
        <If when={hasMore()}>
          <Chevron open={open()} />
        </If>
      </View>
      <If when={sub()}>
        <OpenSub label={openSubLabel(props.item().title)} onPress={() => openSubagent(props.agent, sub()!)} />
      </If>
      </View>
      {/* An image it viewed or made (Codex's view_image, image generation). */}
      <If when={props.item().imagePaths?.length}>
        <View class="mb-1 mt-0.5 pl-[9px]">
          <Thumbnails paths={props.item().imagePaths!} agent={props.agent} start />
        </View>
      </If>
      <If when={props.item().progress}>
        <Text class="mb-1 mt-0.5 pl-[9px] text-[11px] text-muted-foreground" style={{ numberOfLines: 1 }} accessibilityLiveRegion="polite">
          {subagentLine(props.item().progress!, props.item().status === "running")}
        </Text>
      </If>
      <If when={todos() && (todosInline() || open())}>
        <View class="mb-1 mt-0.5 gap-1 pl-[9px]">
          <If when={todosInline() && props.item().detail}>
            <Text class="select-text text-[12px] leading-[17px] text-muted-foreground">{props.item().detail}</Text>
          </If>
          <TodoChecklist items={todos()!} />
        </View>
      </If>
      <If when={open() && !todos()}>
        <View class={props.item().diff ? "mt-1.5 gap-1.5" : "mt-1.5 gap-2 rounded-[8px] border border-line bg-code px-3 py-2.5"}>
          <If when={props.item().diff} else={
            <If when={props.item().detail}>
              <Scroll wheelLineHeight={WHEEL_LINE} class="max-h-[206px]">
                <Text class="select-text font-mono text-[12px] leading-[17px] text-foreground">{props.item().detail}</Text>
              </Scroll>
            </If>
          }>
            <If when={props.item().detail && !props.item().detail!.includes("\n")}>
              <Text class="select-text text-[11px] text-muted-foreground" style={{ numberOfLines: 1 }}>
                {props.item().detail}
              </Text>
            </If>
            <DiffView diff={props.item().diff!} />
          </If>
          <If when={props.item().result}>
            <View class="h-px bg-line" />
            <ToolOutput agent={props.agent} item={props.item} />
          </If>
        </View>
      </If>
    </View>
    </If>
    </If>
    </If>
    </If>
    </If>
    </If>
    </If>
  );
}

/** A tool row's output: its start, or all of it once loaded (Show All asks the core). */
/** Tool outputs whose whole text is on its way (Show All), by agent and row. */
const outputsLoading = signal<Record<string, true>>({});
function ToolOutput(props: { agent: string; item: () => Extract<ChatItem, { kind: "tool" }> }) {
  const full = () => (props.item().resultChars ? fullOutputOf(props.agent, props.item().id) : undefined);
  // Kept by row, not in the cell: a list cell reused for another row doesn't carry it over.
  const key = () => `${props.agent}:${props.item().id}`;
  const loading = () => !!outputsLoading()[key()];
  const output = () => {
    const f = full();
    if (!f) return props.item().result;
    return f.length > SHOWN_CHARS ? `${f.slice(0, SHOWN_CHARS)}…` : f;
  };
  const showAll = async () => {
    const k = key();
    outputsLoading.set({ ...untracked(outputsLoading), [k]: true });
    try {
      await loadFullOutput(props.agent, props.item().id);
    } finally {
      const { [k]: _, ...rest } = untracked(outputsLoading);
      outputsLoading.set(rest);
    }
  };
  return (
    <View class="gap-2">
      <Scroll wheelLineHeight={WHEEL_LINE} class="max-h-[388px]">
        <Text class={`select-text font-mono text-[11px] leading-[16px] ${props.item().status === "error" ? "text-destructive" : "text-muted-foreground"}`}>
          {output()}
        </Text>
      </Scroll>
      <If when={props.item().resultChars && (!full() || full()!.length > SHOWN_CHARS)}>
        <View class="mt-1 flex-row items-center justify-between gap-3 border-t border-line pt-2">
          <Text class="text-[11px] text-muted-foreground">
            {full()
              ? `Showing the first ${count(SHOWN_CHARS)} of ${count(props.item().resultChars!)} characters · Copy Output copies ${full()!.length < props.item().resultChars! ? `the first ${count(full()!.length)}` : "all of it"}`
              : `Showing the first ${count(4000)} of ${count(props.item().resultChars!)} characters`}
          </Text>
          <If when={!full()}>
            <Button label={loading() ? "Loading…" : "Show All"} size="small" disabled={loading()} onPress={showAll} />
          </If>
        </View>
      </If>
    </View>
  );
}

/** "42s", "8m 19s", "1h 4m". */
export function shortDuration(ms: number): string {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m ${s % 60}s`;
  return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
}

/** "950 tokens", "468k tokens", "1.2M tokens". */
export function tokenCount(n: number): string {
  if (n < 1000) return `${n} tokens`;
  if (n < 1_000_000) return `${Math.round(n / 1000)}k tokens`;
  return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, "")}M tokens`;
}

/** What the card's line says after the name: progress while it runs, totals once it ends. */
export function workflowStatus(wf: WorkflowRun): string {
  const n = wf.agents.length;
  const done = wf.agents.filter((a) => a.state !== "running").length;
  const failed = wf.agents.filter((a) => a.state === "error").length;
  const agents = `${n} agent${n === 1 ? "" : "s"}`;
  const stopped = failed ? ` · ${failed} stopped` : "";
  switch (wf.status) {
    case "starting":
      return "Starting…";
    case "running":
      return n ? `${done} of ${agents} done${stopped}` : "Running";
    case "completed": {
      const parts = n ? [agents + stopped] : [];
      if (wf.durationMs) parts.push(shortDuration(wf.durationMs));
      if (wf.tokens) parts.push(tokenCount(wf.tokens));
      return parts.join(" · ") || "Done";
    }
    case "failed":
      return "Failed";
    default:
      return "Stopped";
  }
}

/** An agent's work: "3 tools · Read main.ts" while it runs, "22 tools · 4m 24s" once done. */
export function workflowAgentLine(a: WorkflowAgent): string {
  const tools = a.tools ? `${a.tools} tool${a.tools === 1 ? "" : "s"}` : "";
  if (a.state === "running") return [tools || "Starting…", a.last].filter(Boolean).join(" · ");
  if (a.state === "error") return "Stopped";
  return [tools, a.durationMs ? shortDuration(a.durationMs) : ""].filter(Boolean).join(" · ");
}

/** The run's agents under their phases, in the script's order (a phase no agent reached yet is
 * empty); agents of a phase the script didn't name come after. */
export function workflowGroups(wf: WorkflowRun): { title: string; detail?: string; agents: WorkflowAgent[] }[] {
  const groups = wf.phases.map((p) => ({ title: p.title, detail: p.detail, agents: [] as WorkflowAgent[] }));
  for (const a of wf.agents) {
    const title = a.phase ?? "";
    let g = groups.find((x) => x.title === title);
    if (!g) groups.push((g = { title, detail: undefined, agents: [] }));
    g.agents.push(a);
  }
  return groups;
}

/** A Claude Code workflow run: one quiet line like any tool row (name, then progress or totals);
 * opened, its phases with their agents, then the run's result. */
function WorkflowCard(props: { agent: string; item: () => Extract<ChatItem, { kind: "tool" }>; find?: RowFind }) {
  const id = () => props.item().id;
  const open = () => !!expanded()[id()];
  const wf = () => props.item().workflow!;
  const status = computed(() => props.item().status);
  const line = computed(() => workflowStatus(wf()));
  // While it runs, the busiest agent's latest step shows under the line.
  const live = computed(() => {
    if (status() !== "running") return "";
    const a = wf().agents.filter((x) => x.state === "running").pop();
    return a ? `${a.label} · ${workflowAgentLine(a)}` : "";
  });
  const groups = computed(() => workflowGroups(wf()));
  const full = () => (props.item().resultChars ? fullOutputOf(props.agent, id()) : undefined);
  return (
    <View class={`${COLUMN()} py-[2px]`}>
      <View
        role="button"
        focusable
        accessibilityLabel={`Workflow ${wf().name}, ${line()}`}
        accessibilityState={{ expanded: open() }}
        onPress={() => toggle(id())}
        onContextMenu={copyMenu([
          ["Copy Output", props.item().resultChars ? () => (full() ? Promise.resolve(full()) : loadFullOutput(props.agent, id())) : props.item().result, "Output"],
          ["Copy Run ID", wf().runId, "Run ID"],
        ])}
        class={`-ml-1.5 flex-row items-center gap-1.5 self-start max-w-full rounded-[6px] px-1.5 py-[3px] transition-colors duration-150 active:bg-pressed focus-visible:outline-2 focus-visible:outline-ring ${props.find?.rowCurrent ? "bg-[#ffd60a]/40 dark:bg-[#ffd60a]/25" : props.find?.row ? "bg-find" : "hover:bg-hover"}`}
      >
        <View class="w-[14px] items-center">
          <If when={status() === "running"} else={<Icon name={status() === "error" ? "close" : "flow"} size={status() === "error" ? 12 : 13} weight={status() === "error" ? 2 : undefined} tint={tint(status() === "error" ? "destructive" : "faint")} />}>
            <Spinner size={12} />
          </If>
        </View>
        <Text class="shrink text-[13px] text-muted-foreground" style={{ numberOfLines: 1 }}>
          {wf().name}
        </Text>
        <Text class={`text-[12px] ${status() === "error" ? "text-destructive" : "text-faint"}`} style={{ numberOfLines: 1 }}>
          {line()}
        </Text>
        <Chevron open={open()} />
      </View>
      <If when={live() && !open()}>
        <Text class="mb-1 mt-0.5 pl-[9px] text-[11px] text-muted-foreground" style={{ numberOfLines: 1 }} accessibilityLiveRegion="polite">
          {live()}
        </Text>
      </If>
      <If when={open()}>
        <View class="mb-2 mt-1.5 gap-2.5 pl-[9px]">
          <If when={wf().summary}>
            <Text class="select-text text-[12px] leading-[17px] text-muted-foreground">{wf().summary}</Text>
          </If>
          <Each of={groups()} key={(g) => g.title}>
            {(g) => (
              <View class="gap-0.5">
                <View class="flex-row items-baseline gap-1.5">
                  <Text class="text-[12px] font-semibold text-foreground" style={{ numberOfLines: 1 }}>
                    {g().title || "Agents"}
                  </Text>
                  <If when={g().detail}>
                    <Text class="shrink text-[11px] text-faint" style={{ numberOfLines: 1 }}>
                      {g().detail}
                    </Text>
                  </If>
                </View>
                <If when={g().agents.length} else={<Text class="pl-5 text-[12px] text-faint">{status() === "running" ? "Waiting" : "Not reached"}</Text>}>
                  <Each of={g().agents} key={(a) => a.id}>
                    {(a) => (
                      <View class="h-[22px] flex-row items-center gap-1.5" accessibilityLabel={`${a().label}, ${a().state === "running" ? "running" : a().state === "error" ? "stopped" : "done"}`}>
                        <View class="w-[14px] items-center">
                          <If when={a().state === "running"} else={<Icon name={a().state === "error" ? "close" : "check"} size={11} weight={a().state === "error" ? 2 : undefined} tint={tint(a().state === "error" ? "destructive" : "success")} />}>
                            <Spinner size={10} />
                          </If>
                        </View>
                        <Text class="text-[12px] text-foreground" style={{ numberOfLines: 1 }}>
                          {a().label}
                        </Text>
                        <Text class="shrink text-[11px] text-muted-foreground" style={{ numberOfLines: 1 }}>
                          {workflowAgentLine(a())}
                        </Text>
                        <OpenSub label={openSubLabel(a().label)} onPress={() => openSubagent(props.agent, `claude:${a().id}`)} />
                      </View>
                    )}
                  </Each>
                </If>
              </View>
            )}
          </Each>
          <If when={props.item().result}>
            <View class="rounded-[8px] border border-line bg-code px-3 py-2.5">
              <ToolOutput agent={props.agent} item={props.item} />
            </View>
          </If>
        </View>
      </If>
    </View>
  );
}

/** A slash command that starts over, as the divider Alma draws for it ("New", "Context compacted"). */
export function commandDivider(text: string): string | undefined {
  const t = text.trim();
  const cmd = t.split(/\s/)[0];
  if (cmd === "/clear" || cmd === "/new" || cmd === "/reset") return "New";
  if (cmd === "/compact") return "Context compacted";
  if (cmd === "/goal") {
    const goal = t.slice(5).trim();
    if (/^clear$/i.test(goal)) return "Goal cleared";
    if (goal) return `Goal: ${goal.length > 90 ? `${goal.slice(0, 89)}…` : goal}`;
  }
  return undefined;
}

/** Commands that change a setting the composer already shows (the model, effort, fast mode,
 * permissions) or that ADE works through (/rewind): sent from the footer or typed in the terminal,
 * they aren't conversation, so the chat leaves them out. */
const QUIET_COMMANDS = new Set(["/model", "/effort", "/fast", "/permissions", "/rewind", "/plan"]);
export const quietCommand = (text: string) => QUIET_COMMANDS.has(text.trim().split(/\s/)[0] ?? "");

function Divider(props: { text: string; color?: string }) {
  return (
    <View class={`${COLUMN()} flex-row items-center gap-3 py-2`}>
      <View class="h-px flex-1 bg-line" />
      <Text class={`text-[11px] font-medium ${props.color ?? "text-muted-foreground"}`} style={{ numberOfLines: 2 }}>
        {props.text}
      </Text>
      <View class="h-px flex-1 bg-line" />
    </View>
  );
}

function CommandRow(props: { item: () => Extract<ChatItem, { kind: "command" }>; find?: RowFind; first?: boolean }) {
  const divider = () => commandDivider(props.item().text);
  // A divider with nothing above it divides nothing (until earlier rows come in above it).
  return (
    <If when={!divider()} else={<If when={!props.first} else={<View />}><Divider text={divider()!} /></If>}>
    <View class={`${COLUMN()} items-end gap-1 py-1.5`}>
      <View class={`rounded-full border px-2.5 py-[3px] transition-colors duration-150 ${props.find?.rowCurrent ? "border-[#e0b000] bg-[#ffd60a]/40 dark:bg-[#ffd60a]/25" : props.find?.row ? "border-border bg-find" : "border-border bg-well"}`}>
        <Text class="font-mono text-[12px] text-foreground">{props.item().text}</Text>
      </View>
      <If when={props.item().output}>
        <Text class="select-text max-w-[82%] text-right text-[12px] text-muted-foreground">
          {props.item().output}
        </Text>
      </If>
    </View>
    </If>
  );
}

function SystemRow(props: { item: () => Extract<ChatItem, { kind: "system" }> }) {
  const color = () => (props.item().tone === "error" ? "text-destructive" : props.item().tone === "warn" ? "text-warning" : "text-muted-foreground");
  return (
    <If when={props.item().tone === "recap"} else={<Divider text={props.item().text} color={color()} />}>
      <View class={COLUMN()}>
        <RecapCard text={props.item().text} />
      </View>
    </If>
  );
}

/** Claude Code's recap of where the session stands, as Alma shows it: a quiet card, "Recap" on top. */
function RecapCard(props: { text: string }) {
  return (
    <View class="my-1.5 gap-1 rounded-[10px] border border-line bg-card px-3.5 py-2.5" accessibilityLabel={`Recap: ${props.text}`}>
      <View class="flex-row items-center gap-1.5">
        <Icon name="history" size={12} tint={tint("muted-foreground")} />
        <Text class="text-[12px] font-medium text-muted-foreground">Recap</Text>
      </View>
      <Text class="select-text text-[13px] leading-[20px] text-foreground">{props.text}</Text>
    </View>
  );
}

/** The worker an `ade dispatch` step started: its id, from the JSON the command printed. */
export function dispatchOf(it: ChatItem): string | undefined {
  if (it.kind !== "tool" || !/bash|shell|exec|command/i.test(it.name)) return undefined;
  if (!/(^|[\s/])ade\s+dispatch\b/.test(it.detail ?? "") || routinesMade(it).length) return undefined;
  return /"id":\s*"([0-9a-f-]{8,})"/.exec(it.result ?? "")?.[1];
}

/** A worker a Shepherd reply names, in its text: a chip with its CLI's mark and its title; press to
 * open it. (Archived: its id, dimmed.) */
export function WorkerChip(props: { id: string }) {
  const a = () => agentById(props.id);
  return (
    <View
      role="button"
      accessibilityLabel={`Worker ${a()?.title ?? props.id.slice(0, 8)}. Open`}
      onPress={() => a() && select(props.id)}
      class={`mx-[1px] h-[22px] max-w-[260px] flex-row items-center gap-1 self-center rounded-full border border-border bg-selection px-2 ${a() ? "hover:bg-hover active:bg-pressed" : "opacity-60"}`}
    >
      <ProviderGlyph provider={a()?.provider ?? "shell"} size={11} active={!!a()} />
      <Text class="shrink text-[12px] font-medium text-foreground" style={{ numberOfLines: 1 }}>{a()?.title ?? props.id.slice(props.id.lastIndexOf(":") + 1, props.id.lastIndexOf(":") + 9)}</Text>
      <If when={a()?.state === "working" || a()?.state === "starting"}>
        <Spinner size={9} role="faint" />
      </If>
    </View>
  );
}

/** What a working agent does now: what its CLI reports, else its latest step. */
export const doingNow = (a: Agent | undefined): string | undefined =>
  a?.statusMsg && !/^(working|thinking)?[.…]*$/i.test(a.statusMsg.trim()) ? a.statusMsg : a?.step;

/** The model and effort an agent runs, as its CLI says: "Opus 5.6 · High". Nothing it hasn't said. */
export const runsWith = (a: Agent | undefined): string =>
  !a || a.provider === "shell" ? "" : [a.usage?.model || a.model || a.modelChoice ? modelText(a) : "", a.effort ? effortText(a) : ""].filter(Boolean).join(" · ");

/** A worker the bot dispatched, live: what it is, where it works, how it is doing; press to open it. */
export function DispatchCard(props: { id: string }) {
  const a = () => agentCalled(props.id);
  const state = () => {
    const x = a();
    if (!x) return "Archived";
    const s = statusOf(x);
    return (s.standing === "working" && doingNow(x)) || tr(s.words, s.vars);
  };
  const standing = () => a() && standingOf(a()!);
  return (
    <View
      role="button"
      focusable={!!a()}
      accessibilityLabel={`Worker ${a()?.title ?? ""}, ${state()}. Open`}
      onPress={() => a() && select(a()?.id ?? props.id)}
      class={`-ml-1.5 my-0.5 flex-row items-center gap-2.5 rounded-[8px] px-1.5 py-1.5 transition-colors duration-150 ${a() ? "hover:bg-hover active:bg-pressed" : "opacity-60"} focus-visible:outline-2 focus-visible:outline-ring`}
    >
      <ProviderGlyph provider={a()?.provider ?? "shell"} size={14} active={!!a()} />
      <View class="min-w-0 flex-1">
        <Text class="text-[13px] font-medium text-foreground" style={{ numberOfLines: 1 }}>
          {a()?.title ?? "Worker"}
        </Text>
        <Text class="text-[11px] text-muted-foreground" style={{ numberOfLines: 1 }}>
          {a() ? [a()!.worktree ? `${a()!.worktree!.repoName} · ${a()!.worktree!.branch}` : `${a()!.providerLabel} · ${a()!.project}`, runsWith(a())].filter(Boolean).join(" · ") : props.id.slice(0, 8)}
        </Text>
      </View>
      {/* (Its words are amber or red then: no dot beside them.) */}
      <If when={a() && standing() !== "needs" && standing() !== "error"}>
        <StatusMark status={statusOf(a()!)} />
      </If>
      <Text
        class={`max-w-[45%] shrink-0 text-[12px] ${standing() === "needs" ? "text-warning-text" : standing() === "error" ? "text-destructive" : "text-muted-foreground"}`}
        style={{ numberOfLines: 1 }}
      >
        {state()}
      </Text>
    </View>
  );
}

/** The text a user bubble shows: backtick spans without their backticks (see InlineCode). */
/** A user message's pieces: `code` and @file mentions in mono, the rest as typed. */
const userSpans = (text: string) =>
  (text.includes("```") ? [{ text, code: false }] : codeSpans(text)).flatMap((p) =>
    p.code ? [p] : mentionSpans(p.text).map((m) => ({ text: m.text, code: m.mention })),
  );
const shownText = (text: string) => userSpans(text).map((s) => s.text).join("");
const plainCache = new Map<string, string>();
/** An assistant reply's text as its TextView lays it out (what `searchMatches` ranges index). */
function replyPlain(markdown: string): string {
  let t = plainCache.get(markdown);
  if (t === undefined) {
    t = TextView.plainText(TextView.parse(markdown));
    if (plainCache.size > 500) plainCache.clear();
    plainCache.set(markdown, t);
  }
  return t;
}

// ---- folded steps --------------------------------------------------------------
// As in Alma: once a stretch of tool calls and thinking is over (text, a message or the end of the
// turn came after it), it folds into one line, "Ran 4 commands, edited 2 files · 1m 12s ›".

/** A finished stretch of two or more steps, as a summary. */
export function foldSummary(steps: readonly ChatItem[]): string {
  let commands = 0, edits = 0, reads = 0, searches = 0, thoughts = 0, other = 0;
  const files = new Set<string>();
  for (const it of steps) {
    if (it.kind === "thinking") thoughts++;
    else if (it.kind !== "tool") other++;
    else if (it.diff || /edit|write|patch|notebook/i.test(it.name)) {
      edits++;
      files.add(it.detail || it.title);
    } else if (/bash|shell|exec|command/i.test(it.name)) commands++;
    else if (/^read|view/i.test(it.name)) reads++;
    else if (/grep|glob|search|find/i.test(it.name)) searches++;
    else other++;
  }
  const n = (k: number, one: string, many = `${one}s`) => `${k} ${k === 1 ? one : many}`;
  const parts: string[] = [];
  if (commands) parts.push(`Ran ${n(commands, "command")}`);
  if (edits) parts.push(`${parts.length ? "edited" : "Edited"} ${n(files.size || edits, "file")}`);
  if (reads) parts.push(`${parts.length ? "read" : "Read"} ${n(reads, "file")}`);
  if (searches) parts.push(`${parts.length ? "searched" : "Searched"} ${searches === 1 ? "once" : `${searches} times`}`);
  if (other) parts.push(parts.length ? n(other, "other step") : n(other, "step"));
  if (thoughts) parts.push(parts.length ? (thoughts === 1 ? "thought" : `thought ${thoughts} times`) : thoughts === 1 ? "Thought" : `Thought ${thoughts} times`);
  return parts.join(", ");
}

/** "2m 14s" between the first and last step, when the transcript dates them. */
function spanText(steps: readonly ChatItem[]): string {
  const ts = steps.map((s) => (s.ts ? Date.parse(s.ts) : NaN)).filter((x) => !Number.isNaN(x));
  if (ts.length < 2) return "";
  // To the end of the step that ended last, when they say how long they ran.
  const ends = steps.map((s) => (s.ts && s.kind === "tool" && s.ms ? Date.parse(s.ts) + s.ms : NaN)).filter((x) => !Number.isNaN(x));
  const sec = Math.round((Math.max(...ts, ...ends) - Math.min(...ts)) / 1000);
  if (sec < 1) return "";
  return sec < 60 ? `${sec}s` : `${Math.floor(sec / 60)}m ${sec % 60}s`;
}

/** `live`: the stretch the agent is in now, shown as a queue: its summary line, then only its
 * last LIVE_ROWS steps (`tail`) until the summary is pressed. */
export type Fold = { head: boolean; headId: string; open: boolean; summary: string; failed: number; live?: true; tail?: true };
/** While a turn goes on, its current stretch of steps shows at most this many rows under its summary. */
export const LIVE_ROWS = 4;

/** Which rows fold: index → its stretch. `live`: the agent is still in a turn, so the last
 * stretch stays open while it grows. `forced`: rows a find match is in (their stretch opens). */
/** Each folded stretch's summary, by its first step: worked out again only when one of its steps
 * changed (a new object), not for the whole chat on each streamed update. */
const foldCache = new WeakMap<ChatItem, { steps: readonly ChatItem[]; summary: string; failed: number }>();
function foldText(steps: readonly ChatItem[]): { summary: string; failed: number } {
  const hit = foldCache.get(steps[0]);
  if (hit && hit.steps.length === steps.length && hit.steps.every((x, k) => x === steps[k])) return hit;
  const span = spanText(steps);
  const out = {
    steps,
    summary: foldSummary(steps) + (span ? ` · ${span}` : ""),
    failed: steps.filter((s) => s.kind === "tool" && s.status === "error").length,
  };
  foldCache.set(steps[0], out);
  return out;
}

/** Each stretch's fold objects, by its first step: dropped with the item. */
const foldsSeen = new WeakMap<ChatItem, { head?: Fold; rest?: Fold; tail?: Fold }>();
export function foldsOf(items: readonly ChatItem[], live: boolean, opened: Record<string, boolean>, forced: Set<number> = new Set()): Map<number, Fold> {
  const out = new Map<number, Fold>();
  // A dispatched worker's card, or a workflow's, stays in sight: it ends a stretch instead of folding into it.
  const isStep = (it: ChatItem) => (it.kind === "tool" && !staysInSight(it) && !it.workflow) || it.kind === "thinking";
  for (let i = 0; i < items.length; ) {
    if (!isStep(items[i])) {
      i++;
      continue;
    }
    let j = i;
    while (j < items.length && isStep(items[j])) j++;
    const done = j < items.length || !live;
    const steps = items.slice(i, j);
    const settled = done && steps.length >= 2 && !steps.some((s) => s.kind === "tool" && s.status === "running");
    // The stretch still growing: a queue, its summary over its last rows.
    const queue = !settled && !done && steps.length >= 2;
    if (settled || queue) {
      const headId = items[i].id;
      let open = !!opened[`fold:${headId}`];
      for (let k = i; k < j; k++) if (forced.has(k)) open = true;
      const { summary, failed } = foldText(steps);
      // A short queue shows all its rows, its first one too (under the summary).
      const headTail = queue && j - i <= LIVE_ROWS;
      const keep = (kind: "head" | "rest" | "tail"): Fold => {
        const tailed = kind === "tail" || (kind === "head" && headTail);
        // The same object as last time when nothing in it changed: its rows aren't touched.
        let seen = foldsSeen.get(items[i]);
        if (!seen) foldsSeen.set(items[i], (seen = {}));
        const was = seen[kind];
        if (was && was.open === open && was.summary === summary && was.failed === failed && !!was.live === queue && !!was.tail === tailed) return was;
        const f: Fold = { head: kind === "head", headId, open, summary, failed };
        if (queue) f.live = true;
        if (tailed) f.tail = true;
        seen[kind] = f;
        return f;
      };
      const head = keep("head");
      const rest = j - i > 1 ? keep("rest") : head;
      const tail = queue ? keep("tail") : rest;
      for (let k = i; k < j; k++) out.set(k, k === i ? head : k >= j - LIVE_ROWS && queue ? tail : rest);
    }
    i = j;
  }
  return out;
}

function FoldRow(props: { fold: Fold }) {
  return (
    <View class={`${COLUMN()} py-[2px]`}>
      <View
        role="button"
        focusable
        accessibilityLabel={`${props.fold.summary}${props.fold.failed ? `, ${props.fold.failed} failed` : ""}`}
        accessibilityState={{ expanded: props.fold.open }}
        onPress={() => toggle(`fold:${props.fold.headId}`)}
        class="-ml-1.5 flex-row items-center gap-1.5 self-start max-w-full rounded-[6px] px-1.5 py-[3px] transition-colors duration-150 hover:bg-hover active:bg-pressed focus-visible:outline-2 focus-visible:outline-ring"
      >
        <If when={props.fold.live} else={<Icon name="tool" size={13} tint={tint("faint")} />}>
          <View class="w-[13px] items-center">
            <Spinner size={11} role="faint" />
          </View>
        </If>
        <Text class="shrink text-[13px] text-muted-foreground" style={{ numberOfLines: 1 }}>
          {props.fold.summary}
        </Text>
        <If when={props.fold.failed}>
          <Text class="text-[13px] text-destructive">{`· ${props.fold.failed} failed`}</Text>
        </If>
        <Chevron open={props.fold.open} />
      </View>
    </View>
  );
}

/** One find match: in a message, the range of its shown text; in a tool or command row, the row. */
export type FindMatch = { index: number; start?: number; end?: number };

/** Where `query` is found (case-insensitive): each occurrence in user and assistant messages,
 * once per tool or command row (title, command, output); thinking and notes are not searched. */
/** Each row's searchable text, lowercased, by the item object: a markdown reply is made plain once,
 * not on every keystroke and streamed update. */
const searchCache = new WeakMap<ChatItem, string>();
function searchText(it: ChatItem): string {
  let t = searchCache.get(it);
  if (t !== undefined) return t;
  if (it.kind === "user") {
    // As its bubble shows it: the quote it answers, then the text.
    const { quote, text } = splitQuote(it.text, hasImages(it));
    t = quote ? `${shownText(quote)}\n${shownText(text)}` : shownText(text);
  }
  else if (it.kind === "assistant") t = replyPlain(it.text);
  else if (it.kind === "tool") t = [it.title, it.detail, it.result].filter(Boolean).join("\n");
  else if (it.kind === "command") t = [it.text, it.output].filter(Boolean).join("\n");
  else t = "";
  t = t.toLowerCase();
  searchCache.set(it, t);
  return t;
}

export function findMatches(items: readonly ChatItem[], query: string): FindMatch[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const out: FindMatch[] = [];
  items.forEach((it, index) => {
    if (it.kind === "user" || it.kind === "assistant") {
      const text = searchText(it);
      for (let at = text.indexOf(q); at >= 0; at = text.indexOf(q, at + q.length)) out.push({ index, start: at, end: at + q.length });
    } else if ((it.kind === "tool" || (it.kind === "command" && !quietCommand(it.text))) && searchText(it).includes(q)) out.push({ index });
  });
  return out;
}

/** What one row shows of the find: its ranges, and which of them is current (or the row). */
type RowFind = { ranges: { start: number; end: number }[]; current: number | null; row: boolean; rowCurrent: boolean };

const NO_CHECKS = new Map<number, QuietRow>();
export function Row(props: { agent: string; item: () => ChatItem; provider: string; find?: RowFind; fold?: Fold; endTs?: string; /** Something came after it. */ whole?: boolean; first?: boolean; reply?: Reply; news?: NewsRow; checks?: QuietRow }) {
  // Through computeds: the chat's folds and replies are worked out again on each streamed chunk,
  // but a row whose own fold or reply is the same object isn't touched.
  const fold = computed(() => props.fold);
  const reply = computed(() => props.reply);
  const kind = computed(() => props.item().kind);
  const id = computed(() => props.item().id);
  // A folded stretch: its first row shows the summary, the others nothing until it opens. The
  // summary stays the same view as the fold opens and closes; only the rows under it come and go.
  // A quiet command (a setting the composer shows) isn't drawn at all.
  const quiet = () => kind() === "command" && quietCommand((props.item() as Extract<ChatItem, { kind: "command" }>).text);
  // What a worker's news made needless: its note and the steps to the reply, until asked for.
  const news = computed(() => props.news);
  const needless = () => !!news() && news()!.at !== "reply" && !expanded()[`steps:${news()!.reply}`] && !props.find;
  // Checks that found nothing: one line for them, on the last row, the rest under it until asked for.
  const checks = computed(() => props.checks);
  const folded = () => !!checks() && !expanded()[`quiet:${checks()!.key}`] && !props.find;
  const hidden = () => quiet() || (folded() && checks()!.at !== "last") || needless() || (!!fold() && !fold()!.open && !fold()!.head && !fold()!.tail);
  const body = () => (
          <>
            {kind() === "user" ? (
              <UserRow agent={props.agent} item={props.item as () => Extract<ChatItem, { kind: "user" }>} find={props.find} />
            ) : kind() === "assistant" ? (
              <AssistantRow agent={props.agent} item={props.item as () => Extract<ChatItem, { kind: "assistant" }>} provider={props.provider} find={props.find} reply={reply()} news={news()} whole={props.whole} />
            ) : kind() === "thinking" ? (
              <ThinkingRow agent={props.agent} item={props.item as () => Extract<ChatItem, { kind: "thinking" }>} endTs={props.endTs} />
            ) : kind() === "tool" ? (
              <ToolRow agent={props.agent} item={props.item as () => Extract<ChatItem, { kind: "tool" }>} find={props.find} timed={!!fold()?.open} />
            ) : kind() === "command" ? (
              <CommandRow item={props.item as () => Extract<ChatItem, { kind: "command" }>} find={props.find} first={props.first} />
            ) : (
              <SystemRow item={props.item as () => Extract<ChatItem, { kind: "system" }>} />
            )}
          </>
  );
  return (
    <If when={!hidden()} else={<Seen id={id()} />}>
      <Enter id={id()}>
        <View>
          <If when={checks()?.at === (folded() ? "last" : "first") && !props.find}>
            <View class={`${COLUMN()} py-1`}>
              <QuietChecks {...checks()!.line!} open={!folded()} onPress={() => toggle(`quiet:${checks()!.key}`)} />
            </View>
          </If>
          <If when={fold()?.head && !folded()}>
            <FoldRow fold={fold()!} />
          </If>
          <If when={!folded() && (!fold() || fold()!.open || fold()!.tail)}>
            {/* Under a fold's summary, as in Alma: indented, on a line from its icon. */}
            <If when={fold()} else={body()}>
              <View class={COLUMN()}>
                <View class="-mr-7 ml-[6px] border-l border-line">{body()}</View>
              </View>
            </If>
          </If>
          <Flash id={id()} column />
        </View>
      </Enter>
    </If>
  );
}

/** Where each chat was read to when it was left (the row at the top of the view and how far into
 * it): opened again, it is back there. A chat left at its end isn't here and opens at its end. */
const readingAt = new Map<string, { item: string; offset: number }>();
/** Opened at the end, the end is held while the chat settles (rows measuring, the window coming in,
 * from another machine perhaps seconds later): until nothing has changed for this long... */
const HOLD_END_MS = 1500;
/** ...or this long after opening at most; the user's own scroll lets go at once. */
const HOLD_END_MAX_MS = 15_000;
const NO_NEWS: Map<number, NewsRow> = new Map();
export function ChatView(props: { agentId: string; inset?: number }) {
  const agent = () => agentById(props.agentId);
  // Just the state: the agent changes on every update, its state seldom.
  // As shown: a turn that just ended still counts as working a moment (see `shownState`).
  const agentState = computed(() => shownState(agent()));
  // (A dream's turn is one row.)
  const items = computed(() => foldFound(foldDreams(chatOf(props.agentId), agentState() === "working" || agentState() === "starting")));
  // Mark the rows present when the view opens as entered: only new ones animate.
  for (const it of items()) entered.add(it.id);
  let list: ListRef | undefined;
  // Back where it was read to, if it was left scrolled up and that row is still held.
  const saved = readingAt.get(props.agentId);
  const savedIndex = saved ? items().findIndex((it) => it.id === saved.item) : -1;
  if (saved && savedIndex < 0) readingAt.delete(props.agentId);
  // Opened at the end: held there while it settles (rows measuring, the window replaced), so it
  // doesn't open a little above its end; the user's own scroll lets go at once.
  const openedAt = Date.now();
  let holdEnd = savedIndex < 0 ? openedAt + HOLD_END_MS : 0;
  const letGo = () => (holdEnd = 0);
  effect(() => {
    items();
    const now = Date.now();
    if (holdEnd && now < holdEnd) {
      holdEnd = Math.min(openedAt + HOLD_END_MAX_MS, now + HOLD_END_MS);
      // Rows that came in and grew below the view may not scroll it: back to the end once laid out.
      setTimeout(() => holdEnd && Date.now() < holdEnd && list?.scrollToEnd({ animated: false }), 0);
    }
  });
  // Until the saved place is back, scroll events are the list settling, not the user reading.
  // (Its rows still at their estimates, a place near the end would look like the end and be
  // followed there: not followed until it is back.)
  const restoring = signal(savedIndex >= 0);
  // Measured as it scrolls, one measure at a time (the last scroll before leaving counts too).
  let measuring = false;
  let measureAgain = false;
  const remember = () => {
    if (measuring) return void (measureAgain = true);
    measuring = true;
    void list?.measureScrollPosition().then((at) => {
      const it = at ? untracked(items)[at.index] : undefined;
      if (it && untracked(away)) readingAt.set(props.agentId, { item: it.id, offset: at!.offset + untracked(top) });
      measuring = false;
      if (measureAgain) {
        measureAgain = false;
        remember();
      }
    }, () => (measuring = false));
  };
  // The first message, shown as soon as the agent is made: the CLI takes a moment or two to start
  // and only then writes it to its transcript. Held a little after the core sends it, until the
  // transcript's own row comes (which then takes its place without playing its entrance again).
  const firstHeld = signal<string | undefined>(undefined);
  let firstTimer: ReturnType<typeof setTimeout> | undefined;
  cleanup(() => clearTimeout(firstTimer));
  effect(() => {
    const t = agent()?.firstText;
    clearTimeout(firstTimer);
    if (t) firstHeld.set(t);
    else if (untracked(firstHeld)) firstTimer = setTimeout(() => firstHeld.set(undefined), 15_000);
  });
  const firstPending = computed(() => {
    const h = firstHeld();
    return h && !items().some((it) => it.kind === "user") ? h : undefined;
  });
  // Messages sent since, still on their way to the transcript (see sendMessage).
  const sending = computed(() => {
    const pending = pendingSendsOf(props.agentId);
    const { done } = matchSends(pending, items(), takenRowsOf(props.agentId));
    return pending.filter((p) => !done.has(p.key));
  });
  /** The items for the list; a message shown while on its way enters quietly when its row comes. */
  const listed = () => {
    const l = items();
    if (untracked(firstHeld)) {
      const u = l.find((it) => it.kind === "user");
      if (u) entered.add(u.id);
    }
    const pending = untracked(() => pendingSendsOf(props.agentId));
    if (pending.length) for (const id of matchSends(pending, l, takenRowsOf(props.agentId)).rows) entered.add(id);
    return l;
  };
  // Scrolled up past the autoscroll threshold: new rows stop following, so offer the way back.
  const away = signal(false);
  const missed = signal(false);
  let seenCount = items().length;
  effect(() => {
    const n = items().length;
    if (away() && n > seenCount) missed.set(true);
    if (!away()) seenCount = n;
  });
  let trimTimer: ReturnType<typeof setTimeout> | undefined;
  cleanup(() => clearTimeout(trimTimer));
  const toLatest = async () => {
    clearTimeout(trimTimer);
    readingAt.delete(props.agentId);
    atId = undefined;
    // In a window opened around an old message: the latest first, then to its end.
    if (laterCount(props.agentId)) await reopenLatest(props.agentId);
    list?.scrollToEnd({ animated: glides(untracked(firstSeen), untracked(items).length - 1) });
    away.set(false);
    missed.set(false);
    seenCount = items().length;
    // Read far back, now at the end: only the latest page kept (earlier pages come back on scroll).
    // Not if the user scrolled back up meanwhile: the rows they read would go from under them.
    clearTimeout(trimTimer);
    trimTimer = setTimeout(() => {
      if (!untracked(away)) trimToLatest(props.agentId);
    }, 700);
  };
  // The bot's face stays at the top: past its profile (or with the profile not loaded), a small
  // bar with it pins there, still acting out its state.
  const pastProfile = signal(false);
  const pinnedBot = computed(() => agent()?.role === "bot" && threadKind(agent()!) !== "project" && items().length > 0 && (pastProfile() || earlierCount(props.agentId) > 0));
  // The ruler: which of the user's messages is in view (the turn the top of the view is in).
  const width = signal(0);
  const firstSeen = signal(-1);
  const marks = () => userMarksOf(props.agentId);
  const currentMark = computed(() => {
    const l = listed();
    const f = firstSeen();
    // (In a window around an old message the latest isn't held: what shows is always back.)
    if (f < 0 || !l.length || !(away() || laterCount(props.agentId) > 0)) return -1;
    let id: string | undefined;
    for (let i = Math.min(f, l.length - 1); i >= 0 && !id; i--) if (l[i].kind === "user" && !isBoardItem(l[i])) id = l[i].id;
    for (let i = f; i < l.length && !id; i++) if (l[i].kind === "user" && !isBoardItem(l[i])) id = l[i].id;
    return id ? marks().findIndex((m) => m.id === id) : -1;
  });
  keymap.bind({ "mod+down": toLatest }, { when: "notEditing" });
  // Your own messages, one at a time: ⌃⌘↑ the one before, ⌃⌘↓ the one after (from the end at first).
  // The message last stepped to, by id (pages coming in above move every index); once scrolled
  // away from it, from what the view shows instead.
  let atId: string | undefined;
  const userIndices = () => items().flatMap((it, i) => (it.kind === "user" && !isBoardItem(it) ? [i] : []));
  let stepping = 0;
  const stepFrom = () => {
    const i = atId ? items().findIndex((it) => it.id === atId) : -1;
    if (i >= 0) return i;
    return untracked(away) ? untracked(firstSeen) : -1;
  };
  const toIndex = (index: number) => {
    atId = items()[index]?.id;
    // Its own scroll, which doesn't count as the user's.
    stepping = Date.now() + 800;
    letGo();
    list?.scrollToIndex({ index, animated: glides(untracked(firstSeen), index), viewPosition: 0.1, viewOffset: top() });
  };
  keymap.bind(
    {
      "ctrl+mod+up": () => {
        const at = stepFrom();
        const us = userIndices();
        const prev = [...us].reverse().find((i) => at < 0 || i < at);
        if (prev !== undefined) toIndex(prev);
      },
      "ctrl+mod+down": () => {
        const at = stepFrom();
        const next = userIndices().find((i) => at >= 0 && i > at);
        if (next !== undefined) toIndex(next);
        else toLatest();
      },
    },
    { when: "always" },
  );
  // Each request is followed once: later updates to the chat don't pull the view back to it.
  let jumped = 0;
  let jumpTimer: ReturnType<typeof setTimeout> | undefined;
  cleanup(() => clearTimeout(jumpTimer));
  effect(() => {
    const j = jumpRequest();
    if (!j || j.agent !== props.agentId || j.n === jumped) return;
    const index = items().findIndex((it) => it.id === j.item);
    if (index < 0) return;
    jumped = j.n;
    clearTimeout(jumpTimer);
    jumpTimer = setTimeout(() => {
      // A row folded into a stretch of steps (a to-do call) opens its fold to be seen.
      const f = untracked(folds).get(index);
      if (f && !f.open) toggle(`fold:${f.headId}`);
      toIndex(index);
    }, 50);
  });
  /** How much of the list lies under the toolbar: it floats, in glass. */
  const top = () => (glass() ? BAR : 0);
  // Find: matches follow the items and the query; the current one is scrolled to and tinted.
  const matches = computed(() => (isFindOpen() ? findMatches(items(), findText()) : []));
  const turnOpen = computed(() => (agent()?.role === "bot" ? (agentState() === "working" || agentState() === "starting") && inTurn(props.agentId) : agentState() === "working" || agentState() === "starting"));
  // Where each reply ends: the actions under it (copy, retry, more), as Alma has them.
  const replies = computed(() => replyEnds(items(), turnOpen(), agent()?.cwd));
  // Shepherd's: a worker's note and the reply it brought are one.
  const news = computed(() => (agent()?.role === "bot" ? newsRows(items(), turnOpen(), staysInSight) : NO_NEWS));
  const checks = computed(() => (agent()?.role === "bot" ? quietRows(items(), turnOpen(), staysInSight) : NO_CHECKS));
  const current = signal(-1);
  const show = (k: number) => {
    const m = matches();
    if (!m.length) return current.set(-1);
    const i = ((k % m.length) + m.length) % m.length;
    current.set(i);
    // A hit in a step's output, not its title: the step opens, so what matched is seen.
    const it = items()[m[i].index];
    if (it?.kind === "tool" && m[i].start === undefined && !untracked(expanded)[it.id] && !it.title.toLowerCase().includes(findText().trim().toLowerCase())) toggle(it.id);
    letGo();
    list?.scrollToIndex({ index: m[i].index, animated: glides(untracked(firstSeen), m[i].index), viewPosition: 0.3, viewOffset: glass() ? BAR + 40 : 0 });
  };
  // A new query starts from the latest match, as chats are read from the end.
  let lastQuery = "";
  effect(() => {
    const q = findText();
    const m = matches();
    if (q !== lastQuery) {
      lastQuery = q;
      show(m.length - 1);
    } else if (current() >= m.length) current.set(m.length - 1);
    // The same query, its first matches come only now (Find opened again, a chat just loaded).
    else if (current() < 0 && m.length) show(m.length - 1);
  });
  let lastStep = findRequests();
  effect(() => {
    const n = findRequests();
    if (n === lastStep) return;
    lastStep = n;
    const dir = lastFindDirection();
    if (dir) show(current() < 0 ? (dir > 0 ? 0 : matches().length - 1) : current() + dir);
  });
  // Each row's share of the matches, by item index.
  const rowFinds = computed(() => {
    const out = new Map<number, RowFind>();
    matches().forEach((m, k) => {
      let f = out.get(m.index);
      if (!f) out.set(m.index, (f = { ranges: [], current: null, row: false, rowCurrent: false }));
      if (m.start === undefined) {
        f.row = true;
        if (k === current()) f.rowCurrent = true;
      } else {
        if (k === current()) f.current = f.ranges.length;
        f.ranges.push({ start: m.start, end: m.end! });
      }
    });
    return out;
  });
  const folds = computed(() => {
    const st = agentState();
    const live = st === "working" || st === "starting" || st === "blocked";
    return foldsOf(items(), live, expanded(), new Set(rowFinds().keys()));
  });
  return (
    // (The wheel or the touchpad over the chat is the user's scroll: the end held since opening lets go.)
    <View class="flex-1" onLayout={(e) => width.set(e.bounds.size.width)} onWheel={letGo}>
      <If when={isFindOpen()}>
        {/* (In glass it stands over the chat, which stays where it is.) */}
        <View class={glass() ? "absolute left-0 right-0 z-20" : ""} style={{ top: glass() ? BAR : undefined }}>
          <FindBar count={matches().length} current={current()} agentId={props.agentId} />
        </View>
      </If>
      <TopFade under={top()} />
      <List wheelLineHeight={WHEEL_LINE}
        ref={(r: ListRef) => {
          list = r;
          if (saved && untracked(restoring))
            queueMicrotask(() => {
              const i = untracked(items).findIndex((it) => it.id === saved.item);
              if (i >= 0) list?.scrollToIndex({ index: i, viewOffset: untracked(top) - saved.offset, animated: false });
              // Back up the chat: the way to the latest shows, as after scrolling there.
              setTimeout(() => {
                restoring.set(false);
                away.set(true);
              }, 300);
            });
        }}
        testID="chat-list"
        // The scroll bar ends above the composer: the ground under it (see AgentView) would cut it.
        scrollbarInset={{ top: top(), bottom: props.inset ?? 0 }}
        each={listed()}
        keyExtractor={(it) => it.id}
        estimatedItemSize={56}
        initialScrollAtEnd={savedIndex < 0}
        initialScrollIndex={savedIndex >= 0 ? savedIndex : undefined}
        scrollEventThrottle={50}
        onScrollDragStart={letGo}
        onViewableItemsChange={(v) => {
          const first = v.viewableItems.reduce((a, t) => Math.min(a, t.index), Infinity);
          firstSeen.set(Number.isFinite(first) ? first : -1);
          if (untracked(agent)?.role === "bot") setInSight(props.agentId, v.viewableItems.map((t) => (t.item as ChatItem).id));
        }}
        onScroll={(e) => {
          if (pastProfile() !== e.offset.y > 150) pastProfile.set(e.offset.y > 150);
          const gap = e.contentSize.height - (e.offset.y + e.size.height);
          // Just opened at the end and moved off it by the list itself (rows measured, the window
          // came in): back to the end, where it opened.
          if (holdEnd && Date.now() < holdEnd && gap > 1) return list?.scrollToEnd({ animated: false });
          if (untracked(restoring)) return;
          if (away() !== gap > 120) away.set(gap > 120);
          // Where it is read to, kept for when it is opened again; at the end, nothing to keep.
          if (gap > 120) remember();
          else {
            measureAgain = false;
            readingAt.delete(props.agentId);
          }
          // Back up before Jump to Latest's trim: the rows being read stay.
          if (gap > 120) clearTimeout(trimTimer);
          // Scrolled by the user: ⌃⌘↑ ↓ step from what shows now.
          if (Date.now() > stepping) atId = undefined;
          if (gap <= 120) missed.set(false);
          // Scrolled back down to the end after reading far back: a few seconds there and only the
          // latest is kept again, so a long chat stays light (earlier pages come back on scroll).
          if (gap <= 120 && !laterCount(props.agentId) && overgrown(props.agentId)) {
            clearTimeout(trimTimer);
            trimTimer = setTimeout(() => {
              if (!untracked(away)) trimToLatest(props.agentId);
            }, 3000);
          }
          // Read back to the top of what is held: the page before it comes in above.
          if (gap > 120 && e.offset.y < 40 && earlierCount(props.agentId)) void loadEarlier(props.agentId);
        }}
        // At the end it follows what comes in; not while a row the user opened or closed settles.
        maintainVisibleContentPosition={reshaping() || restoring() ? {} : { autoscrollToBottomThreshold: 120, animated: true }}
        class="flex-1"
        contentStyle={{ paddingTop: 16 + top(), paddingBottom: 24 }}
        empty={
          <If when={!chatLoading(props.agentId)} else={
            <View class="flex-1 items-center justify-center pt-24" accessibilityLabel="Loading the conversation">
              <Spinner size={16} />
            </View>
          }>
          {/* Its machine away and nothing of the chat held: said in place, not a toast at each click. */}
          <If when={!agentOffline(agent())} else={
            <View class="flex-1 items-center justify-center gap-2 pt-24" accessible accessibilityLabel={offlineChatText(agent())}>
              <Icon name="globe" size={22} tint={tint("faint")} />
              {/* Since when is the composer's to say, under it. */}
              <Text class="mt-1 text-[13px] text-muted-foreground">{offlineChatText(agent())}</Text>
            </View>
          }>
          <If when={!firstPending() && !sending().length}>
          <If when={agent()?.role !== "bot"} else={<BotProfile agentId={props.agentId} empty />}>
          <View class="flex-1 items-center justify-center gap-2 pt-24">
            <ProviderGlyph provider={agent()?.provider ?? "shell"} size={30} active />
            <Text class="mt-2 text-[15px] font-semibold text-foreground">{agent()?.providerLabel ?? ""}</Text>
            <Text class="text-[13px] text-muted-foreground">{agent()?.project ? `in ${agent()!.project}` : ""}</Text>
            <Text class="mt-3 text-[12px] text-muted-foreground">Messages appear here as the session runs.</Text>
          </View>
          </If>
          </If>
          </If>
          </If>
        }
        header={
          <View>
          {/* The bot's chat opens on its face, as a messenger's chat opens on its contact. */}
          <If when={agent()?.role === "bot" && earlierCount(props.agentId) === 0 && items().length > 0}>
            <BotProfile agentId={props.agentId} />
          </If>
          <If when={earlierCount(props.agentId) > 0}>
            <If
              when={!chatFull(props.agentId)}
              else={
                <Text class="pb-2 text-center text-[12px] text-faint">{`Showing ${CHAT_HELD_MAX.toLocaleString()} items. Copy Conversation as Markdown has all of it.`}</Text>
              }
            >
            <View class="items-center pb-2">
              <View
                role="button"
                focusable
                accessibilityLabel="Show earlier messages"
                onPress={() => void loadEarlier(props.agentId)}
                class="rounded-[6px] px-2 py-1 hover:bg-hover focus-visible:outline-2 focus-visible:outline-ring"
              >
                <Text class="text-[12px] text-muted-foreground">Show Earlier Messages</Text>
              </View>
            </View>
            </If>
          </If>
          </View>
        }
        footer={
          <View>
            <If when={firstPending()}>
              <Enter id={`first:${props.agentId}`}>
                <UserRow to={props.agentId} item={() => ({ id: `first:${props.agentId}`, kind: "user", text: firstPending()! })} />
              </Enter>
            </If>
            <If when={laterCount(props.agentId) > 0}>
              <View class="items-center pt-2">
                <View
                  role="button"
                  focusable
                  accessibilityLabel="Show later messages"
                  onPress={() => void loadLater(props.agentId)}
                  class="rounded-[6px] px-2 py-1 hover:bg-hover focus-visible:outline-2 focus-visible:outline-ring"
                >
                  <Text class="text-[12px] text-muted-foreground">Show Later Messages</Text>
                </View>
              </View>
            </If>
            <Each of={sending()} key={(p) => p.key}>
              {(p) => (
                <Enter id={p().key}>
                  <UserRow to={props.agentId} item={() => ({ id: p().key, kind: "user", text: p().text, images: p().images || undefined })} />
                  <If when={p().failed}>
                    <UnsentNote agentId={props.agentId} item={p()} />
                  </If>
                </Enter>
              )}
            </Each>
            <LiveActivity agentId={props.agentId} />
            <Each of={surveying(props.agentId)} key={(a) => a.id}>{(a) => <View class={`${COLUMN()} py-0.5`}><LookLine look={{ worker: a().id, question: "", survey: true }} /></View>}</Each>
            <Each of={queuedOf(props.agentId)} key={(m) => m.key}>
              {(m) => <QueuedRow agentId={props.agentId} item={m()} to={agent()?.providerLabel ?? "the agent"} />}
            </Each>
            {/* Room for the composer that floats over the chat's end. */}
            <View style={{ height: props.inset ?? 0 }} />
          </View>
        }
      >
        {(item, index) => <Row agent={props.agentId} item={item} provider={agent()?.provider ?? "shell"} find={rowFinds().get(index())} fold={folds().get(index())} endTs={items()[index() + 1]?.ts} whole={index() < items().length - 1} first={index() === 0} reply={replies().get(index())} news={news().get(index())} checks={checks().get(index())} />}
      </List>
      <View class="absolute left-0 right-0 items-center" style={{ pointerEvents: "box-none", top: top() + (glass() && isFindOpen() ? 40 : 0) }}>
        <Presence when={pinnedBot()} rise={-6}>
          <BotBar agentId={props.agentId} />
        </Presence>
      </View>
      {/* Beside the text column only: at a narrow chat it would sit over the messages. */}
      <If when={marks().length >= 2 && width() >= 820}>
        <MessageRuler marks={marks()} current={currentMark()} onGo={(m) => void goToItem(props.agentId, m.id)} />
      </If>
      <View class="absolute left-0 right-0 items-center" style={{ pointerEvents: "box-none", bottom: (props.inset ?? 0) + 12 }}>
        <Presence when={away() || laterCount(props.agentId) > 0} rise={6}>
          <JumpToLatest onPress={toLatest} missed={missed()} />
        </Presence>
      </View>
    </View>
  );
}

/** Find in the chat, as Safari's and Xcode's find bar: a strip under the toolbar that moves the
 * chat down, with the field, "3 of 12", previous / next and Done. */
function FindBar(props: { count: number; current: number; agentId: string }) {
  const earlier = () => earlierCount(props.agentId) > 0;
  // Shift-Return steps back only in the find field; elsewhere (the composer) it stays a new line.
  const focused = signal(false);
  effect(() => {
    if (focused()) return keymap.bind({ "shift+enter": () => findStep(-1), escape: closeFind }, { when: "always" });
  });
  keymap.bind({ escape: closeFind }, { when: "notEditing" });
  return (
    <View class="h-[40px] flex-row items-center gap-2 bg-background px-3" role="search" accessibilityLabel="Find in chat">
      <View class="h-[26px] max-w-[520px] flex-1 flex-row items-center gap-1.5 rounded-[7px] bg-selection px-2 focus-within:outline-2 focus-within:outline-ring">
        <Icon name="search" size={13} tint={tint("muted-foreground")} />
        <Input
          autoFocus
          value={findText()}
          onChange={({ value }) => setFindText(value)}
          onSubmit={() => findStep(1)}
          submitBehavior="submit"
          placeholder="Find in chat"
          accessibilityLabel="Find in chat"
          selectTextOnFocus
          onFocus={() => focused.set(true)}
          onBlur={() => focused.set(false)}
          class="flex-1 text-[13px] text-foreground"
        />
        <Text class="text-[11px] text-muted-foreground" style={{ fontVariant: ["tabular-nums"] }} accessibilityLiveRegion="polite">
          {findText().trim() ? (props.count ? `${props.current + 1} of ${props.count}` : earlier() ? "No matches in recent messages" : "No matches") : ""}
        </Text>
      </View>
      {/* A long chat holds its latest items: Find searches those, and can reach further back. */}
      <If when={earlier() && !!findText().trim() && !chatFull(props.agentId)}>
        <Button label="Search Earlier" size="small" onPress={() => void loadEarlier(props.agentId)} />
      </If>
      <View class="flex-row items-center">
        <IconButton icon="chevron-up" label="Previous" shortcut={keyLabel("findPrev")} size="small" tone="muted" onPress={() => findStep(-1)} />
        <IconButton icon="chevron-down" label="Next" shortcut={keyLabel("findNext")} size="small" tone="muted" onPress={() => findStep(1)} />
      </View>
      <View class="flex-1" />
      <Button label="Done" size="small" onPress={closeFind} />
    </View>
  );
}

/** The round "back to the latest" button over the end of the chat. */
function JumpToLatest(props: { onPress: () => void; missed: boolean }) {
  return (
    <View
      role="button"
      focusable
      accessibilityLabel={props.missed ? "Jump to latest, new messages" : "Jump to latest"}
      tooltip={tip("Jump to Latest (⌘↓)")}
      onPress={props.onPress}
      class={`h-[28px] w-[28px] items-center justify-center rounded-full ${glass() ? "" : "border border-border bg-popover-glass shadow-md"} transition-colors duration-150 hover:bg-hover active:bg-pressed focus-visible:outline-2 focus-visible:outline-ring`}
      style={discStyle()}
      macos={overMaterial()}
    >
      <Icon name="arrow-down" size={13} weight={1.8} tint={tint("foreground")} />
      <If when={props.missed}>
        <View class="absolute right-[-1px] top-[-1px] h-[8px] w-[8px] rounded-full border border-background bg-primary" />
      </If>
    </View>
  );
}

/** Shepherd's face kept at the top of its chat once its profile has scrolled away: a round badge
 * with nothing but its face, whose moves say what it is doing (only a screen reader hears it). */
export function BotBar(props: { agentId: string }) {
  const agent = () => agentById(props.agentId);
  const doing = () => {
    const st = shownState(agent());
    return st === "working" || st === "starting" ? "working" : st === "blocked" ? "needs you" : "idle";
  };
  return (
    <View class="mt-2">
      <ShepherdFace agentId={props.agentId} size={72} badge={`Shepherd, ${doing()}`} />
      <SaidBeside agentId={props.agentId} size={76} />
    </View>
  );
}

/** The top of the personal bot's chat: Shepherd's face (acting out its state), its name and what
 * it runs on. Empty, it also says what to ask it. */
export function BotProfile(props: { agentId: string; empty?: boolean }) {
  const agent = () => agentById(props.agentId);
  return (
    <View class={`items-center gap-1 ${props.empty ? "flex-1 justify-center pt-16" : "pb-6 pt-6"}`}>
      <View>
        <ShepherdFace agentId={props.agentId} size={88} />
        <SaidBeside agentId={props.agentId} size={88} />
      </View>
      <Text class="mt-2 text-[17px] font-semibold text-foreground">Shepherd</Text>
      {/* Which of its threads: the main chat is Shepherd itself; the others say what they keep to. */}
      <Text class="text-[13px] text-muted-foreground">
        {threadKind(agent()) === "project"
          ? `#${agent()?.thread?.project ?? agent()?.title} · ${tr("on %{name}", { name: agent()?.providerLabel ?? tr("its CLI") })}${isRemote(agent()) ? ` · ${machineName(agent()!.machine)}` : ""}`
          : threadKind(agent()) === "custom"
            ? `${agent()?.title ?? tr("Thread")} · ${tr("on %{name}", { name: agent()?.providerLabel ?? tr("its CLI") })}`
            : tr("Your personal bot, on %{name}", { name: agent()?.providerLabel ?? tr("its CLI") })}
      </Text>
      <If when={props.empty}>
        <Text class="mt-3 max-w-[360px] text-center text-[12px] leading-[18px] text-muted-foreground">
          {threadKind(agent()) === "project"
            ? tr("This thread keeps to this project. It starts the workers here and answers for them.")
            : threadKind(agent()) === "custom"
              ? tr("This thread keeps to its topic. Shepherd's other threads go on as they were.")
              : tr("Talk about anything, or hand it work: what belongs to no project it does here, and a project’s work goes to that project’s thread.")}
        </Text>
      </If>
    </View>
  );
}

/** The end of one reply: its replies' text (the assistant messages since the prompt), the prompt it
 * answered, when it ended, and whether it is the latest (only that one can be retried or forked). */
export interface Reply {
  text: string;
  prompt?: Extract<ChatItem, { kind: "user" }>;
  ts?: string;
  latest: boolean;
  /** The files its steps edited. */
  files: readonly FileEdit[];
  /** Its messages, for its translation. */
  parts: readonly { id: string; text: string }[];
}

/** Each reply's last assistant message, by index: the one the reply's actions go under. A reply
 * still being written (the agent works after it) has none yet. */
/** Each reply as last worked out, by its last message: kept (the same object) while its messages
 * are the same objects, so a streamed chunk neither joins every reply's text again nor gives every
 * reply's actions a new one to draw. */
const replyCache = new WeakMap<ChatItem, { span: readonly ChatItem[]; reply: Reply }>();
export function replyEnds(items: readonly ChatItem[], working: boolean, cwd = ""): Map<number, Reply> {
  const out = new Map<number, Reply>();
  let start = 0;
  let last = -1;
  const close = (latest: boolean) => {
    if (last < 0) return;
    const before = start > 0 ? items[start - 1] : undefined;
    // An [ADE] note is Shepherd speaking, not a prompt to send again.
    const prompt = before?.kind === "user" && !isAdeNote(before.text) && !isDreamItem(before) && !passedNote(before.text) && !before.swarm ? before : undefined;
    const hit = replyCache.get(items[last]);
    if (hit && hit.reply.prompt === prompt && hit.reply.latest === latest && hit.span.length === last + 1 - start && hit.span.every((x, k) => x === items[start + k])) {
      out.set(last, hit.reply);
      return;
    }
    const span = items.slice(start, last + 1);
    const parts = span.filter((it): it is Extract<ChatItem, { kind: "assistant" }> => it.kind === "assistant").map((it) => ({ id: it.id, text: it.text }));
    const text = parts.map((p) => p.text).join("\n\n");
    // (Read only for the replies in view.)
    let files: readonly FileEdit[] | undefined;
    const reply: Reply = { text, prompt, ts: items[last].ts, latest, parts, get files() { return (files ??= fileEdits(span, cwd)); } };
    replyCache.set(items[last], { span, reply });
    out.set(last, reply);
  };
  items.forEach((it, i) => {
    if (it.kind === "user") {
      close(false);
      start = i + 1;
      last = -1;
    } else if (it.kind === "assistant") last = i;
  });
  if (!working) close(true);
  return out;
}

/** Shown on hover (and to the keyboard), the latest reply's always: they take their room either way,
 * so nothing moves when they appear. */
const HOVER_ONLY = "opacity-0 group-hover:opacity-100 group-focus-within:opacity-100";

const replyParts = (agent: string, r: Reply) => r.parts.map((p) => ({ key: `${agent}:${p.id}`, text: p.text }));
type Parts = readonly { key: string; text: string }[];
/** Translates what it is given, and turns between the translation and the original. */
export function TranslateButton(props: { parts: Parts }) {
  const st = () => translationOf(props.parts);
  // (Without an engine there is nothing to press: the chat stays as it was.)
  return (
    <If when={engineSet()}>
    <If
      when={st() !== "busy"}
      else={
        <View class="h-[24px] w-[24px] items-center justify-center" accessibilityLabel="Translating">
          <Spinner size={11} />
        </View>
      }
    >
      <IconButton icon="translate" label={st() === "translated" ? "Show Original" : st() === "original" ? "Show Translation" : st() === "partial" ? "Translate the Rest" : "Translate"} size="small" tone={st() === "translated" ? "accent" : "muted"} onPress={() => void toggleTranslation(props.parts)} />
    </If>
    </If>
  );
}
/** Beside a translated text's time: the way back. */
export function ShowOriginal(props: { parts: Parts }) {
  return (
    <If when={translationOf(props.parts) === "translated" || translationOf(props.parts) === "partial"}>
      <TextAction label="Show Original" onPress={() => turnTranslation(props.parts, true)} />
    </If>
  );
}
export function TextAction(props: { label: string; onPress: () => void }) {
  return (
    <View role="button" focusable accessibilityLabel={props.label} onPress={props.onPress} class="group/act rounded-[4px] px-[3px] hover:bg-hover active:bg-pressed focus-visible:outline-2 focus-visible:outline-ring">
      <Text class="text-[11px] text-muted-foreground">{props.label}</Text>
    </View>
  );
}

/** Under a reply: Copy, Retry (the latest, while the agent rests) and More, then when it ended and
 * how long the turn took. More has the other copies and the conversation's actions. */
function ReplyActions(props: { agent: string; reply: Reply; first?: { label: string; onSelect: () => void }[] }) {
  const a = () => agentById(props.agent);
  const resting = () => a()?.state === "idle" || a()?.state === "done";
  // The prompt's images go again with it; a prompt whose images aren't all here as files can't be retried whole.
  const shots = () => props.reply.prompt?.imagePaths ?? [];
  const wholePrompt = () => (props.reply.prompt?.images ?? 0) <= shots().length && shots().every(Boolean) && !(shots().length && isRemote(a()));
  const canRetry = () => props.reply.latest && !!props.reply.prompt?.text && wholePrompt() && resting() && !agentOffline(a());
  const took = () => workedFor(props.reply.prompt?.ts, props.reply.ts);
  const parts = () => replyParts(props.agent, props.reply);
  const translated = () => translationOf(parts());
  // Copy takes what is shown.
  const shown = () => (translated() === "translated" || translated() === "partial" ? parts().map((p) => readText(p.key, p.text)).join("\n\n") : props.reply.text);
  const more = (): PickItem[] => [
    ...(props.first ?? []).map((m) => ({ ...m, icon: "list" as const })),
    { label: "Copy as Markdown", icon: "copy", onSelect: () => copy(shown(), "Reply") },
    { label: "Copy as Plain Text", icon: "doc", onSelect: () => copy(replyPlain(shown()), "Reply") },
    { type: "separator" },
    ...(props.reply.latest && a()?.sessionId && !a()?.role ? [{ label: "Fork Conversation", icon: "branch" as const, onSelect: () => void forkAgent(props.agent) }] : []),
    { label: "Copy Conversation as Markdown", icon: "chat", onSelect: () => void copyConversation(props.agent) },
    ...(fullTime(props.reply.ts) ? [{ type: "separator" as const }, { label: fullTime(props.reply.ts)!, disabled: true }] : []),
  ];
  return (
    <View class={`-ml-1.5 mt-1 h-[26px] flex-row items-center gap-0.5 ${props.reply.latest ? "" : HOVER_ONLY}`}>
      <IconButton icon="copy" label="Copy" size="small" tone="muted" onPress={() => copy(shown(), "Reply")} />
      <TranslateButton parts={parts()} />
      <If when={canRetry()}>
        <IconButton
          icon="refresh"
          label="Retry"
          a11y="Retry: send the same message again"
          size="small"
          tone="muted"
          // Once: while it goes (and the turn it starts runs), a second press would send it twice.
          disabled={isSending(props.agent) || agentById(props.agent)?.state === "working"}
          onPress={() => {
            if (isSending(props.agent)) return;
            const { id, text } = props.reply.prompt!;
            const was = originalOf(props.agent, id);
            noteSent(props.agent, text, was?.original, was?.to);
            void sendMessage(props.agent, text, shots());
          }}
        />
      </If>
      <PickIcon icon="more" label="More" size="small" align="start" width={280} items={more} />
      <Text class="pl-1.5 text-[11px] text-faint" style={{ fontVariant: ["tabular-nums"] }} tooltip={tip(fullTime(props.reply.ts))}>
        {[clockTime(props.reply.ts), took()].filter(Boolean).join(" · ")}
      </Text>
      <ShowOriginal parts={parts()} />
    </View>
  );
}

/** Under one of your messages, on hover: when you sent it, Copy, and in all but Codex Edit (it
 * goes back to before the message and puts it in the composer, as Claude's /rewind does). */
function UserActions(props: { agent: string; item: () => Extract<ChatItem, { kind: "user" }>; copied?: string }) {
  const a = () => agentById(props.agent);
  const canEdit = () => goesBack(a());
  const resting = () => (a()?.state === "idle" || a()?.state === "done") && !agentOffline(a());
  return (
    <View class={`-mr-1.5 h-[24px] flex-row items-center gap-0.5 ${HOVER_ONLY}`}>
      <Text class="pr-1 text-[11px] text-faint" style={{ fontVariant: ["tabular-nums"] }} tooltip={tip(fullTime(props.item().ts))}>
        {clockTime(props.item().ts) ?? ""}
      </Text>
      <If when={props.item().text}>
        <IconButton icon="copy" label="Copy" size="small" tone="muted" onPress={() => copy(props.copied ?? props.item().text, "Message")} />
      </If>
      <If when={canEdit()}>
        <If
          when={rewindingTo(props.agent) !== props.item().id}
          else={
            <View class="h-[24px] w-[24px] items-center justify-center" accessibilityLabel="Going back to before this message">
              <Spinner size={11} />
            </View>
          }
        >
          <IconButton
            icon="pencil"
            label={resting() ? "Edit" : `Edit (when ${a()?.providerLabel ?? "the agent"} is done)`}
            a11y="Edit: go back to before this message and put it in the composer"
            size="small"
            tone="muted"
            disabled={!resting() || !!rewindingTo(props.agent)}
            onPress={() => void rewindTo(props.agent, props.item().id)}
          />
        </If>
      </If>
    </View>
  );
}
