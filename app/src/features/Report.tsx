// A Shepherd reply as a card (lib/report.ts takes it apart): the worker it is about, the outcome, a few
// facts, and a question whose options are buttons. The worker's own report opens in it; routine news is
// one line. Used in a project's thread (ChatView) and in the main chat (Inbox).
import { codeActions, linkMenu, type LinkPress } from "./links";
import { computed, signal, Text, untracked, View, type JSX } from "nsh";
import { TextView } from "nsh/base";
import { core, type ChatItem } from "../lib/core";
import { linkFolderFiles } from "../lib/filelinks";
import { clockTime } from "../lib/format";
import { tr } from "../lib/i18n";
import { quoteOf, withQuote } from "../lib/quotes";
import { answersIn, answersOf as answersTo, answerText, optionName, parseReport, pickedIn, reportOf, type News, type Option, type Report } from "../lib/report";
import { linkWorkers, workerOfNode, WORKER_EXTENSION } from "../lib/workerlinks";
import { agentById, agentCalled, agentFolders, agentOffline, agents, chatOf, decisionMarks, decisionSetTo, focusComposer, goToItem, inboxTarget, inSight, letGo, markDecision, onTakenBack, openWebUrl, pendingSendsOf, pullRequestOf, queuedOf, removeQueued, replyQuoteOf, retryUnsent, sendMessage, setInboxTarget, setReplyQuote, showChanges, showWorker, threadKind, workerNames } from "../store";
import { shownText as readText } from "../translate";
import { IconButton } from "../ui/Button";
import { Icon } from "../ui/Icon";
import { markdownClasses } from "../ui/markdown";
import { Spinner } from "../ui/Status";
import { tint } from "../ui/theme";
import { flash, WorkerChip } from "./ChatView";

/** The worker a note names: its id starts with what the note has of it. */
export const newsWorker = (news: News | undefined) => (news ? agentCalled(news.short)?.id : undefined);

// ---- questions: open, answered, on their way ----------------------------------------------------------

/** Answers sent from here, by the question (`<thread>:<item>`): what went, and the option when it was one. */
type Sent = { thread: string; text: string; option?: string; going?: true; failed?: true };
const answers = signal<Record<string, Sent>>({});
/** A press this soon after a card came was meant for what was there before. */
const SETTLE_MS = 350;
/** And one this soon after a question was put away, for that one. */
const NEXT_MS = 700;

/** Taken back before it went: the question waits again. */
onTakenBack.add((thread, text) => {
  for (const [key, a] of Object.entries(untracked(answers))) {
    if (a.thread !== thread || a.text !== text) continue;
    answers.update(({ [key]: _, ...rest }) => rest);
    markDecision(key, false);
  }
});
/** An answer on its way: the question is closed at once, and open again when it can't be sent. */
export function answerSent(thread: string, item: string, text: string, option?: string) {
  const key = `${thread}:${item}`;
  answers.update((m) => ({ ...m, [key]: { thread, text, option, going: true } }));
  markDecision(key, true);
  return (sent: boolean) => {
    // (Taken back meanwhile, or answered again: that stands.)
    if (untracked(answers)[key]?.text !== text) return;
    answers.update((m) => ({ ...m, [key]: { thread, text, option, ...(sent ? {} : { failed: true as const }) } }));
    if (!sent) markDecision(key, false);
  };
}

/** What was answered to each question of a thread. */
const answersOf = (thread: string) => answersTo(thread, chatOf(thread), decisionMarks());
/** The question a message to a thread would answer, if any. */
export const answering = (thread: string, text: string): string | undefined => {
  const marks = untracked(decisionMarks);
  const to = answersIn([...untracked(() => chatOf(thread)), { id: "\n", kind: "user", text }], (id) => (marks[`${thread}:${id}`] ?? 0) > 0);
  return [...to].find(([, a]) => a.by === "\n")?.[0];
};

export type AskState = { open: true } | { open: false; picked?: string; onWay?: true; queued?: string };
/** Whether a reply's question still waits, and what was answered. `queued`: its answer waits in the
 * thread's queue, and can be taken back. */
export function askState(thread: string, item: string, options: readonly Option[]): AskState {
  const key = `${thread}:${item}`;
  const s = answers()[key];
  if (s) {
    const queued = queuedOf(thread).find((q) => q.text === s.text);
    if (queued) return { open: false, picked: s.option, onWay: true, ...(queued.key.startsWith("local:") ? {} : { queued: queued.key }) };
    if (s.going || pendingSendsOf(thread).some((x) => !x.failed && x.text === s.text)) return { open: false, picked: s.option, onWay: true };
  }
  const set = decisionSetTo(key);
  const a = answersOf(thread).get(item);
  // Put back by the user, or not sent: only what was said since closes it.
  if (a && (set >= 0 || (a.ts && Date.parse(a.ts) > -set))) return { open: false, picked: pickedIn(a.said, options)?.key };
  return set > 0 ? { open: false, picked: s && !s.failed ? s.option : undefined } : { open: true };
}
/** How an answer names the reply it is for: its outcome alone, when it has one. */
export const quoteFor = (text: string) => quoteOf(parseReport(text)?.headline ?? text);
async function answer(thread: string, item: string, text: string, o: Option, options: readonly Option[]) {
  const key = `${thread}:${item}`;
  // Something came after it: the answer says to which it belongs.
  const items = untracked(() => chatOf(thread));
  const at = items.findIndex((it) => it.id === item);
  const later = items.slice(at + 1).some((it) => it.kind === "user" || it.kind === "assistant");
  // Chosen again: Shepherd may have begun on the first.
  const said = untracked(() => answersOf(thread).get(item))?.said;
  const was = said === undefined ? undefined : pickedIn(said, options);
  const instead = !was || was.key === o.key ? "" : o.word === "Option" ? ` (instead of Option ${was.key})` : `（改选，之前是${optionName(was)}）`;
  const message = withQuote(later || at < 0 ? quoteFor(text) : undefined, answerText(o) + instead);
  // One that didn't get through gives way to this one, or Retry would send both.
  const lost = untracked(answers)[key];
  if (lost?.failed) for (const p of untracked(() => pendingSendsOf(thread))) if (p.failed && p.text === lost.text) void retryUnsent(thread, p.key, "remove");
  // Begun in words before the option was pressed: the next message isn't an answer to this any more.
  if (untracked(() => replyQuoteOf(thread)) === quoteFor(text)) setReplyQuote(thread, undefined);
  if (untracked(inboxTarget)?.bubble === key) setInboxTarget(null);
  const done = answerSent(thread, item, message, o.key);
  done((await sendMessage(thread, message)) !== undefined);
}

const ASK_AGE_MS = 7 * 86_400_000;
/** A thread's questions that still wait, the first asked first. */
export function openAsks(thread: string): { item: string; question: string }[] {
  const out: { item: string; question: string }[] = [];
  for (const it of chatOf(thread)) {
    if (it.kind !== "assistant") continue;
    const ask = reportOf(it)?.ask;
    if (!ask || (it.ts && Date.now() - Date.parse(it.ts) > ASK_AGE_MS) || !askState(thread, it.id, ask.options).open) continue;
    out.push({ item: it.id, question: ask.question });
  }
  return out;
}

/** Over the message field: the questions that wait and aren't in sight. */
export function AsksStrip(props: { thread: string }) {
  const asks = computed(() => {
    const seen = inSight(props.thread);
    return seen && agentById(props.thread)?.role === "bot" ? openAsks(props.thread).filter((a) => !seen.has(a.item) && !seen.has(`${props.thread}:${a.item}`)) : [];
  });
  const words = () => tr(asks().length === 1 ? "1 question waits for you: %{q}" : "%{n} questions wait for you: %{q}", { n: asks().length, q: asks()[0]?.question ?? "" });
  const go = async () => {
    const { thread } = props;
    const item = asks()[0]!.item;
    await goToItem(thread, item);
    // (The main chat's bubbles go by both.)
    setTimeout(() => (flash(item), flash(`${thread}:${item}`)), 350);
  };
  let putAway = 0;
  const done = () => {
    if (Date.now() - putAway < NEXT_MS) return;
    putAway = Date.now();
    markDecision(`${props.thread}:${asks()[0]!.item}`, true);
  };
  return (
    <If when={asks().length > 0}>
      <View class="flex-row items-center border-b border-line pr-1.5">
        <View role="button" focusable accessibilityLabel={`${words()}. ${tr("Show")}`} onPress={() => void go()} class="min-w-0 flex-1 flex-row items-center gap-2 py-1.5 pl-3.5 pr-2 hover:bg-hover active:bg-pressed focus-visible:outline-2 focus-visible:outline-ring">
          <View class="h-[7px] w-[7px] rounded-full bg-warning" />
          <Text class="min-w-0 flex-1 text-[12px] text-warning-text" style={{ numberOfLines: 1 }}>{words()}</Text>
          <Text class="shrink-0 text-[12px] text-muted-foreground">{tr("Show")}</Text>
        </View>
        <IconButton icon="close" label={tr("Mark as Answered")} size="small" tone="muted" onPress={done} />
      </View>
    </If>
  );
}

// ---- the card ------------------------------------------------------------------------------------------

type OnLink = (e: LinkPress) => void;

/** A part of the reply, its workers and files as links like in any reply. */
function Said(props: { text: string; onLink: OnLink; size: string; strong?: boolean }) {
  const shown = computed(() => linkWorkers(linkFolderFiles(props.text, agentFolders().split("\n").filter(Boolean)), workerNames()));
  const classes = () => {
    const c = markdownClasses(props.size);
    return props.strong ? { ...c, paragraph: `${props.size} font-semibold text-foreground` } : c;
  };
  return (
    <TextView
      markdown={shown()}
      selectable
      links="report"
      onLinkPress={props.onLink}
      {...linkMenu()}
      codeBlockActions={codeActions()}
      extensions={[WORKER_EXTENSION]}
      renderCustom={(n) => (workerOfNode(n) ? <WorkerChip id={workerOfNode(n)!} /> : <Text>{n.text ?? ""}</Text>)}
      classes={classes()}
    />
  );
}

const EVENT_WORDS = { finished: "Finished", failed: "Stopped with an error", ended: "Ended", blocked: "Waits for an answer" } as const;
function EventGlyph(props: { event: News["event"] }) {
  return (
    <If when={props.event !== "blocked"} else={<View class="h-[7px] w-[7px] rounded-full bg-warning" />}>
      <Icon name={props.event === "failed" ? "warning" : "check"} size={12} tint={tint(props.event === "failed" ? "destructive" : props.event === "ended" ? "faint" : "success")} />
    </If>
  );
}
/** The worker's name: a press opens it beside the chat. */
function WorkerName(props: { thread: string; news: News; class?: string }) {
  const id = computed(() => newsWorker(props.news));
  const title = () => agentById(id() ?? "")?.title ?? props.news.title;
  return (
    <View
      role={id() ? "button" : undefined}
      focusable={!!id()}
      accessibilityLabel={id() ? tr("%{name}: open the worker", { name: title() }) : title()}
      onPress={() => id() && showWorker(props.thread, id()!)}
      class={`min-w-0 shrink rounded-[4px] ${id() ? "hover:bg-hover active:bg-pressed" : ""} focus-visible:outline-2 focus-visible:outline-ring`}
    >
      <Text class={`font-medium text-foreground ${props.class ?? "text-[12px]"}`} style={{ numberOfLines: 1 }}>{title()}</Text>
    </View>
  );
}

/** Routine news: one line, the worker and what Shepherd said of it. */
export function NewsLine(props: { thread: string; text: string; news: News; ts?: string; onLink: OnLink; onMenu?: (e: any) => void }) {
  return (
    <View class="flex-row items-start gap-2 py-0.5" onContextMenu={props.onMenu}>
      <View class="h-[20px] w-[13px] shrink-0 items-center justify-center" accessibilityLabel={tr(EVENT_WORDS[props.news.event])}>
        <EventGlyph event={props.news.event} />
      </View>
      <View class="min-w-0 flex-1 gap-px">
        <WorkerName thread={props.thread} news={props.news} class="text-[13px] leading-[20px]" />
        <Said text={props.text} onLink={props.onLink} size="text-[13px] leading-[20px]" />
      </View>
      <Text class="shrink-0 text-[11px] leading-[20px] text-faint" style={{ fontVariant: ["tabular-nums"] }}>{clockTime(props.ts) ?? ""}</Text>
    </View>
  );
}

/** Facts line up under each other: as wide as the longest label, up to a limit. */
const labelWidth = (facts: Report["facts"]) => Math.min(88, Math.max(...facts.map((f) => [...f.label].reduce((w, c) => w + (c.charCodeAt(0) > 0x2e7f ? 13.2 : 7.4), 0))) + 2);

const plain = (s: string) => s.replace(/`/g, "");
function OptionRow(props: { o: Option; disabled: boolean; onPress: () => void }) {
  return (
    <View
      role="button"
      focusable
      disabled={props.disabled}
      accessibilityLabel={`${optionName(props.o)}${props.o.recommended ? `, ${tr("Recommended")}` : ""}: ${plain(props.o.title)}${props.o.detail ? `. ${plain(props.o.detail)}` : ""}`}
      accessibilityHint={tr("Sends this answer")}
      onPress={props.onPress}
      class={`min-h-[36px] flex-row items-center gap-2.5 rounded-[8px] border px-2.5 py-1.5 transition-colors duration-150 ${props.o.recommended ? "border-primary/60" : "border-input"} hover:bg-hover active:bg-pressed focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-50`}
    >
      <View class="h-[20px] min-w-[20px] shrink-0 items-center justify-center rounded-[5px] bg-selection px-1">
        <Text class="text-[12px] font-medium text-muted-foreground">{props.o.key}</Text>
      </View>
      <View class="min-w-0 flex-1">
        <View class="flex-row flex-wrap items-center gap-x-2">
          <Text class="shrink text-[14px] leading-[20px] text-foreground">{plain(props.o.title)}</Text>
          <If when={props.o.recommended}>
            <Text class="text-[11px] font-medium text-primary">{tr("Recommended")}</Text>
          </If>
        </View>
        <If when={props.o.detail}>
          <Text class="text-[12px] leading-[17px] text-muted-foreground">{plain(props.o.detail!)}</Text>
        </If>
      </View>
    </View>
  );
}

function Ask(props: { thread: string; item: string; text: string; ask: NonNullable<Report["ask"]>; shown: NonNullable<Report["ask"]>; onLink: OnLink; replies?: boolean }) {
  const state = computed(() => askState(props.thread, props.item, props.ask.options));
  const cameAt = Date.now();
  const blocked = () => agentById(props.thread)?.state === "blocked";
  const picked = () => {
    const s = state();
    return s.open ? undefined : props.shown.options.find((o) => o.key === s.picked);
  };
  const pick = (key: string) => {
    if (Date.now() - cameAt < SETTLE_MS || !untracked(state).open || untracked(blocked)) return;
    // It goes in the reply's own words, whatever language it is read in.
    void answer(props.thread, props.item, props.text, props.ask.options.find((o) => o.key === key)!, props.ask.options);
  };
  // One still in the queue is taken back first; one on its way can't be.
  const again = () => {
    const s = untracked(state);
    if (s.open) return;
    if (s.queued) void removeQueued(props.thread, s.queued);
    else if (!s.onWay) markDecision(`${props.thread}:${props.item}`, false);
  };
  const canAgain = () => {
    const s = state();
    return !s.open && (!s.onWay || !!s.queued);
  };
  /** In the user's own words: a reply to this very question, whatever came since. */
  const ownWords = () => {
    const { thread, item } = props;
    const quote = quoteFor(props.text);
    if (threadKind(agentById(thread)!) === "general") setInboxTarget({ id: thread, title: "Shepherd", quote, bubble: `${thread}:${item}`, decision: `${thread}:${item}` });
    else setReplyQuote(thread, quote);
    focusComposer();
  };
  return (
    <View class="gap-2 border-t border-line px-3.5 py-3">
      <If
        when={state().open}
        else={
          <View class="gap-1">
          <View class="flex-row flex-wrap items-center gap-x-2 gap-y-0.5">
            <Text class="shrink text-[13px] leading-[19px] text-muted-foreground">{props.shown.question}</Text>
            <View class="shrink flex-row items-center gap-1.5">
              <Icon name="check" size={12} tint={tint("success")} />
              <Text class="shrink text-[13px] leading-[19px] text-foreground">{picked() ? tr("You chose %{key}: %{title}", { key: picked()!.key, title: picked()!.title }) : tr("Answered")}</Text>
            </View>
            <If when={canAgain()}>
              <View role="button" focusable accessibilityLabel={tr("Choose Again")} onPress={again} class="rounded-[4px] px-1 hover:bg-hover active:bg-pressed focus-visible:outline-2 focus-visible:outline-ring">
                <Text class="text-[12px] text-muted-foreground">{tr("Choose Again")}</Text>
              </View>
            </If>
          </View>
          {/* What it offered stays to be read. */}
          <If when={picked()?.detail}>
            <Text class="text-[12px] leading-[17px] text-muted-foreground">{plain(picked()!.detail!)}</Text>
          </If>
          <Each of={props.shown.options.filter((o) => o.key !== picked()?.key)} key={(o) => o.key}>
            {(o) => <Text class="text-[12px] leading-[17px] text-muted-foreground">{`${o().key}: ${[plain(o().title), plain(o().detail ?? "")].filter(Boolean).join(" · ")}`}</Text>}
          </Each>
          </View>
        }
      >
        <View class="flex-row items-start gap-2">
          <View class="mt-[7px] h-[7px] w-[7px] shrink-0 rounded-full bg-warning" accessibilityLabel={tr("Needs your call")} />
          <View class="min-w-0 flex-1">
            <Said text={props.shown.question} onLink={props.onLink} size="text-[14px] leading-[21px]" strong />
          </View>
        </View>
        <Each of={props.shown.options} key={(o) => o.key}>
          {(o) => <OptionRow o={o()} disabled={blocked()} onPress={() => pick(o().key)} />}
        </Each>
        <If when={!blocked()} else={<Text class="text-[12px] text-muted-foreground">{tr("Answer the permission below first.")}</Text>}>
          <View class="-ml-1.5 flex-row items-center gap-1">
            {/* (The main chat's card has Reply for it.) */}
            <If when={!props.replies}>
              <Foot label={tr("Answer in Your Own Words")} onPress={ownWords} />
            </If>
            <Foot label={tr("Mark as Answered")} onPress={() => markDecision(`${props.thread}:${props.item}`, true)} />
          </View>
        </If>
      </If>
    </View>
  );
}

/** A quiet text button in the card's last line. */
function Foot(props: { label: string; onPress: () => void; expanded?: boolean }) {
  return (
    <View role="button" focusable accessibilityLabel={props.label} accessibilityState={props.expanded === undefined ? undefined : { expanded: props.expanded }} onPress={props.onPress} class="flex-row items-center gap-1 rounded-[6px] px-1.5 py-1 hover:bg-hover active:bg-pressed focus-visible:outline-2 focus-visible:outline-ring">
      <Text class="text-[12px] text-muted-foreground">{props.label}</Text>
      <If when={props.expanded !== undefined}>
        <Icon name={props.expanded ? "chevron-up" : "chevron-down"} size={10} tint={tint("faint")} />
      </If>
    </View>
  );
}

/** Reports read, by the reply they belong to, and which are open: kept as rows come and go. */
const reports = signal<Record<string, { open: boolean; text?: string; error?: true }>>({});
/** What a worker had said when its news came: later turns have replies of their own. */
async function loadReport(key: string, worker: string, ts: string | undefined) {
  const set = (r: { text?: string; error?: true }) => reports.update((m) => ({ ...m, [key]: { open: m[key]?.open ?? true, ...r } }));
  try {
    const { items } = await core.call<{ items: ChatItem[] }>("chat.open", { id: worker });
    // Only looked at: not followed, unless it shows or is held open.
    letGo(worker);
    const till = ts ? Date.parse(ts) + 5_000 : Infinity;
    const said = items.filter((it): it is Extract<ChatItem, { kind: "assistant" }> => it.kind === "assistant" && !!it.text.trim() && !(it.ts && Date.parse(it.ts) > till)).at(-1);
    set(said ? { text: said.text } : { error: true });
  } catch {
    set({ error: true });
  }
}

/** Everything of the card but its frame: `head` is what the main chat puts over it. */
export function ReportBody(props: { thread: string; item: string; text: string; news?: News; /** Under a line of its own that says whose it is. */ under?: boolean; ts?: string; onLink: OnLink; /** Between what it says and its actions. */ before?: JSX.Element; end?: JSX.Element }) {
  const key = () => `${props.thread}:${props.item}`;
  const own = computed(() => parseReport(props.text));
  // Translated: only when it still has the same parts, else as Shepherd wrote it.
  const shown = computed(() => {
    const was = own();
    const t = parseReport(readText(key(), props.text));
    const same = t && was && !!t.headline === !!was.headline && t.facts.length === was.facts.length && t.ask?.options.map((o) => o.key).join() === was.ask?.options.map((o) => o.key).join();
    return (same ? t : was)!;
  });
  const worker = computed(() => newsWorker(props.news));
  const w = () => agentById(worker() ?? "");
  const pr = () => (w()?.worktree ? pullRequestOf(w()!.id) : undefined);
  const report = () => reports()[key()];
  const toggle = () => {
    const open = !report()?.open;
    const read = report()?.text !== undefined;
    reports.update((m) => ({ ...m, [key()]: { ...(m[key()]?.text !== undefined ? { text: m[key()]!.text } : {}), open } }));
    if (open && !read && worker()) void loadReport(key(), worker()!, props.news?.ts);
  };
  return (
    <View>
      <If when={props.news}>
        <View class="flex-row items-center gap-1.5 px-3.5 pt-2.5">
          <EventGlyph event={props.news!.event} />
          <WorkerName thread={props.thread} news={props.news!} />
          <Text class="shrink-0 text-[12px] text-muted-foreground">{`· ${tr(EVENT_WORDS[props.news!.event])}`}</Text>
          <View class="flex-1" />
          <Text class="shrink-0 text-[11px] text-faint" style={{ fontVariant: ["tabular-nums"] }}>{clockTime(props.ts) ?? ""}</Text>
        </View>
      </If>
      <If when={shown().headline || shown().facts.length || shown().body}>
        <View class={`gap-1.5 px-3.5 pb-3 ${props.news || props.under ? "pt-1" : "pt-3"}`}>
          <If when={shown().headline}>
            <Said text={shown().headline!} onLink={props.onLink} size="text-[15px] leading-[22px]" strong />
          </If>
          <If when={shown().facts.length}>
            <View class="gap-[3px]">
              <Each of={shown().facts} key="index">
                {(f) => (
                  <View class="flex-row items-start gap-2.5">
                    <Text class="shrink-0 text-[13px] leading-[20px] text-muted-foreground" style={{ width: labelWidth(shown().facts) }}>{f().label}</Text>
                    <View class="min-w-0 flex-1">
                      <Said text={f().text} onLink={props.onLink} size="text-[13px] leading-[20px]" />
                    </View>
                  </View>
                )}
              </Each>
            </View>
          </If>
          <If when={shown().body}>
            <Said text={shown().body!} onLink={props.onLink} size="text-[14px] leading-[21px]" />
          </If>
        </View>
      </If>
      <If when={shown().ask}>
        <Ask thread={props.thread} item={props.item} text={props.text} ask={own()!.ask!} shown={shown().ask!} onLink={props.onLink} replies={!!props.end} />
      </If>
      <If when={shown().after}>
        <View class="border-t border-line px-3.5 py-2.5">
          <Said text={shown().after!} onLink={props.onLink} size="text-[13px] leading-[20px]" />
        </View>
      </If>
      <If when={props.before}>{props.before!}</If>
      <If when={(props.news && w()) || props.end}>
        <View class="min-h-[34px] flex-row flex-wrap items-center gap-1 px-2 pb-1.5">
          <If when={props.news && w()}>
            <Foot label={tr(report()?.open ? "Hide Report" : "Full Report")} expanded={!!report()?.open} onPress={toggle} />
            <If when={pr()}>
              <Foot label={tr("Open Pull Request")} onPress={() => openWebUrl(pr()!.url)} />
            </If>
            <If when={w()?.worktree && !agentOffline(w())}>
              <Foot label={tr("Review Changes")} onPress={() => showChanges(w()!.id)} />
            </If>
          </If>
          <If when={props.end}>
            <View class="flex-1" />
            {props.end!}
          </If>
        </View>
      </If>
      <If when={report()?.open}>
        <View class="border-t border-line bg-well px-3.5 py-3" accessibilityLabel={tr("The worker's own words")}>
          <If when={report()?.text !== undefined} else={
            <If when={report()?.error} else={<Spinner size={12} role="faint" />}>
              <Text class="text-[12px] leading-[18px] text-muted-foreground">{tr("Couldn't read its report. Open the worker to see its chat.")}</Text>
            </If>
          }>
            <TextView markdown={report()!.text!} selectable links="report" onLinkPress={props.onLink} {...linkMenu()} codeBlockActions={codeActions()} classes={markdownClasses("text-[13px] leading-[19px]")} />
          </If>
        </View>
      </If>
    </View>
  );
}
