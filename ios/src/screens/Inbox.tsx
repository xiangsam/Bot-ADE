// Shepherd's Inbox on the phone, as on the Mac: every thread's results in one timeline of
// bubbles (no tools or thinking), a thread's name over the bubbles from it (a tap opens it), the
// replies that need the user's call marked until read, the workers a reply names as links, each
// thread's queued messages and who is at work under it. Reply answers in a bubble's thread. With
// several Macs it is all of theirs, and each bubble says which Mac it came from.
import { cleanup, computed, effect, List, Text, View } from "nsh";
import { clockTime } from "../lib/format";
import { inboxBubbles, linkWorkers, workerOfNode, WORKER_EXTENSION, type InboxBubble } from "../lib/inbox";
import { appId, macOf, ownId } from "../lib/ids";
import type { Agent } from "../lib/types";
import { agentOf, agentsById, chatLoading, chats, followFeeds, inboxDraftTo, inboxTarget, isDecisionRead, markDecision, openDecisions, queuedRows, several, shepherdOf, statusOf, threadNamed, threads, type ThreadRow, threadPlace, workerWith } from "../store";
import { Icon } from "../ui/Icon";
import { IconButton } from "../ui/kit";
import { Bubble, Dot, DreamNote, PassedCard, TextButton, Waiting } from "../ui/parts";
import { FileChips } from "../ui/Files";
import { quoteOf, splitQuote } from "../lib/quotes";
import { Latest, type createLatest } from "../ui/Latest";
import { copy, Markdown } from "../ui/Reply";
import { Spinner, StatusMark } from "../ui/Status";
import { says, stands } from "../lib/stands";
import { tint } from "../ui/theme";
import { type } from "../ui/type";

const label = (t: ThreadRow) => (t.kind === "project" ? `#${agentOf(t.id)?.thread?.project ?? t.title}` : t.title);
/** Who is at work, or waits: a Mac's Shepherd, or a thread (and its Mac, when there are several). */
const who = (t: ThreadRow) => (t.kind === "general" ? shepherdOf(t.id) : threadPlace(t.id) ? `${label(t)} on ${threadPlace(t.id)}` : label(t));

export function InboxTimeline(props: { id: string; latest: ReturnType<typeof createLatest>; onOpen: (id: string) => void; onAnswer: (general: string) => void; /** The field is for a reply now. */ onReply: () => void }) {
  // The other threads, followed while the Inbox shows.
  effect(() => followFeeds(threads().filter((t) => t.id !== props.id).map((t) => t.id)));
  cleanup(() => followFeeds([]));
  const bubbles = computed(() =>
    inboxBubbles(
      threads().map((t) => ({ id: t.id, title: t.kind === "general" ? "Inbox" : label(t), general: t.kind === "general", place: threadPlace(t.id), idOf: (own: string) => workerWith(t.id, own)?.id ?? appId(macOf(t.id), own), working: t.state === "working" || t.state === "starting" || t.state === "blocked", items: chats()[t.id] ?? [] })),
    ),
  );
  effect(() => {
    const m: Record<string, string[]> = {};
    for (const b of bubbles()) if (b.kind === "reply" && b.decision && !isDecisionRead(b.key)) (m[b.thread] ??= []).push(b.key);
    openDecisions.set(m);
  });
  cleanup(() => openDecisions.set({}));
  const workers = computed(() => Object.values(agentsById()).filter((a) => a.role !== "bot").map((a) => ({ id: a.id, title: a.title })));
  const queued = computed(() => threads().flatMap((t) => queuedRows(t.id).map((q) => ({ t, q }))));
  // (By what its CLI does: a choice it asks for is a bubble of its own here.)
  const busy = computed(() => threads().filter((t) => statusOf(t.id).state === "online").filter((t) => t.state === "working" || t.state === "starting" || t.state === "blocked"));
  // A thread opens its chat. A Shepherd at work is only said; one that waits can be answered.
  const opens = (t: ThreadRow) => t.kind !== "general" || (t.state === "blocked" && several());
  const reply = (b: InboxBubble) => {
    inboxDraftTo.set(null);
    inboxTarget.set({ id: b.thread, title: `${b.general ? (b.place ? "Shepherd" : "Inbox") : b.title}${b.place ? ` on ${b.place}` : ""}`, quote: quoteOf(b.text) || undefined, ...(b.kind === "reply" && b.decision ? { decision: b.key } : {}) });
    props.onReply();
  };
  const latest = props.latest;
  latest.follow(() => bubbles().at(-1)?.key);
  return (
    <>
    <List
      ref={latest.ref}
      onScroll={latest.onScroll}
      scrollEventThrottle={50}
      class="w-full max-w-[820px] flex-1 self-center"
      contentClass="py-2"
      each={bubbles()}
      keyExtractor={(b) => b.key}
      initialScrollAtEnd
      keyboardDismissMode="interactive"
      maintainVisibleContentPosition={{ autoscrollToBottomThreshold: 120 }}
      header={
        <If when={chatLoading() && !bubbles().length}>
          <Waiting />
        </If>
      }
      footer={
        <View>
          <Each of={queued()} key={(x) => `${x.t.id}:${x.q.key}`}>
            {(x) => (
              <View class="items-end gap-1 px-4 py-1">
                <Text class={`${type.note} text-faint`}>{`Queued for ${who(x().t)}`}</Text>
                <Bubble queued text={splitQuote(x().q.text).text} quote={splitQuote(x().q.text).quote} />
              </View>
            )}
          </Each>
          <Each of={busy()} key={(t) => t.id}>
            {(t) => (
              <View
                role={opens(t()) ? "button" : undefined}
                accessible
                accessibilityLabel={t().kind === "general" && opens(t()) ? `Answer ${who(t())}` : `${who(t())} ${t().state === "blocked" ? "needs you" : "is working"}`}
                onPress={opens(t()) ? () => (t().kind === "general" ? props.onAnswer(t().id) : props.onOpen(t().id)) : undefined}
                class={`flex-row items-center gap-2 px-4 ${opens(t()) ? "min-h-[44px] active:opacity-60" : "py-2"}`}
              >
                <If when={t().state === "blocked"} else={<Spinner size={12} role="info" />}>
                  <Dot tone="needs" />
                </If>
                <Text class={`${type.second} min-w-0 shrink text-muted-foreground`} style={{ numberOfLines: 1 }}>{`${who(t())} ${t().state === "blocked" ? "needs you" : agentOf(t().id)?.step ? `· ${agentOf(t().id)!.step}` : "is working…"}`}</Text>
              </View>
            )}
          </Each>
        </View>
      }
    >
      {/* (In a view of its own: the list gives a row to another message as it scrolls, and what it draws has to
          change with it. A row that is the choice itself makes it once.) */}
      {(b) => (
        <View>
          {b().kind === "passed" ? <PassedBubble b={b() as Extract<InboxBubble, { kind: "passed" }>} onOpen={props.onOpen} /> : b().kind === "dream" ? <DreamNote line={b().text} live={(b() as Extract<InboxBubble, { kind: "dream" }>).live} ts={b().ts} place={b().place} /> : b().kind === "user" ? <UserBubble b={b() as Extract<InboxBubble, { kind: "user" }>} onOpen={props.onOpen} /> : <ReplyBubble b={b() as Extract<InboxBubble, { kind: "reply" }>} workers={workers()} onOpen={props.onOpen} onReply={reply} />}
        </View>
      )}
    </List>
    <Latest of={latest} />
    </>
  );
}

function Tag(props: { thread: string; title: string; onOpen: (id: string) => void }) {
  return (
    <View role="link" accessibilityLabel={`Open ${props.title}`} onPress={() => props.onOpen(props.thread)} hitSlop={13} class="min-w-0 shrink active:opacity-60">
      <Text class={`${type.note} font-semibold text-primary-text`} style={{ numberOfLines: 1 }}>{props.title}</Text>
    </View>
  );
}

/** The Mac a bubble is from. */
function Place(props: { name?: string }) {
  return (
    <If when={props.name}>
      <Text class={`${type.note} min-w-0 shrink text-muted-foreground`} style={{ numberOfLines: 1 }}>{props.name}</Text>
    </If>
  );
}

/** One thread's words to another: whose, and to whom unless that is this Inbox's own Shepherd. */
function PassedBubble(props: { b: Extract<InboxBubble, { kind: "passed" }>; onOpen: (id: string) => void }) {
  const from = () => threadNamed(props.b.thread, props.b.name);
  return <PassedCard from={from()?.label ?? (props.b.name || "Shepherd")} to={props.b.general ? undefined : props.b.title} place={props.b.place} text={props.b.text} ts={props.b.ts} onOpen={from() && from()!.kind !== "general" ? () => props.onOpen(from()!.id) : props.b.general ? undefined : () => props.onOpen(props.b.thread)} />;
}

function UserBubble(props: { b: Extract<InboxBubble, { kind: "user" }>; onOpen: (id: string) => void }) {
  return (
    <View class="items-end gap-1 px-4 py-1">
      <If when={props.b.files?.length}>
        <FileChips files={props.b.files!} />
      </If>
      <If when={props.b.text || !props.b.general || props.b.quote || props.b.attached}>
        <Bubble
          label={`You${props.b.general ? (props.b.place ? " to Shepherd" : "") : ` to ${props.b.title}`}${props.b.place ? ` on ${props.b.place}` : ""}: ${props.b.text}`}
          text={props.b.text}
          quote={props.b.quote}
          top={
            <If when={!props.b.general || props.b.place}>
              <View class="flex-row items-center gap-2">
                <If when={!props.b.general}>
                  <Tag thread={props.b.thread} title={props.b.title} onOpen={props.onOpen} />
                </If>
                <Place name={props.b.place} />
              </View>
            </If>
          }
        >
          <If when={props.b.attached}>
            <Text class={`${type.note} text-muted-foreground`}>{props.b.attached === 1 ? "1 image attached" : `${props.b.attached} images attached`}</Text>
          </If>
        </Bubble>
      </If>
    </View>
  );
}

/** A worker a reply sent out: how it stands, and its name. None: it is archived. */
function WorkerLine(props: { a?: Agent; onOpen: () => void }) {
  const st = () => (props.a ? stands(props.a) : undefined);
  const word = () => (st() ? says(st()!) : "Archived");
  const ink = () => ({ warning: "text-warning-text", destructive: "text-destructive-text", success: "text-success-text", info: "text-muted-foreground", faint: "text-muted-foreground" })[st()?.role ?? "faint"];
  return (
    <View role="button" accessibilityLabel={`Worker ${props.a?.title ?? ""}, ${word()}${props.a ? ". Open" : ""}`} onPress={() => props.a && props.onOpen()} class={`min-h-[44px] flex-row items-center gap-2 ${props.a ? "active:opacity-60" : ""}`}>
      <If when={st() && st()!.mark !== "none"} else={<Dot tone="off" />}>
        <StatusMark of={st()!} size={12} />
      </If>
      <Text class={`${type.note} shrink-0 ${ink()}`}>{word()}</Text>
      <Text class={`${type.note} min-w-0 flex-1 text-foreground`} style={{ numberOfLines: 1 }}>{props.a?.title ?? "Worker"}</Text>
    </View>
  );
}

function ReplyBubble(props: { b: Extract<InboxBubble, { kind: "reply" }>; workers: { id: string; title: string }[]; onOpen: (id: string) => void; onReply: (b: InboxBubble) => void }) {
  const read = () => isDecisionRead(props.b.key);
  const worker = (id: string): Agent | undefined => agentOf(id);
  // A reply names workers as its own Mac does: matched among that Mac's, by the ids it knows.
  const mac = () => macOf(props.b.thread);
  const named = () => props.workers.filter((w) => macOf(w.id) === mac()).map((w) => ({ ...w, id: ownId(w.id) }));
  return (
    <View class="px-4 py-1">
      <View class="gap-2 rounded-[20px] border border-line bg-card px-4 py-3">
        <If when={!props.b.general || props.b.tag || props.b.place}>
          <View class="flex-row items-center gap-2">
            <If when={!props.b.general}>
              <Tag thread={props.b.thread} title={props.b.title} onOpen={props.onOpen} />
            </If>
            <Place name={props.b.place} />
            <If when={props.b.tag}>
              <Text class={`${type.note} text-faint`}>{props.b.tag!}</Text>
            </If>
          </View>
        </If>
        <If when={props.b.text}>
          <Markdown
            text={linkWorkers(props.b.text, named())}
            extensions={[WORKER_EXTENSION]}
            renderCustom={(n) => {
              const own = workerOfNode(n);
              if (!own) return <Text>{n.text ?? ""}</Text>;
              const w = appId(mac(), own);
              return (
                <View role="button" accessibilityLabel={`Worker ${worker(w)?.title ?? ""}. Open`} onPress={() => worker(w) && props.onOpen(w)} hitSlop={{ top: 11, bottom: 11 }} class="mx-[1px] max-w-[220px] flex-row items-center self-center rounded-full border border-line bg-well px-2 hover:bg-hover active:bg-pressed">
                  <Text class={`${type.second} shrink text-foreground`} style={{ numberOfLines: 1 }}>{worker(w)?.title ?? own.slice(0, 8)}</Text>
                </View>
              );
            }}
            class={type.body}
          />
        </If>
        <Each of={props.b.workers} key={(w) => w}>
          {(w) => <WorkerLine a={worker(w())} onOpen={() => props.onOpen(w())} />}
        </Each>
        <If when={props.b.text}>
          <View class={`-mb-2 flex-row items-center justify-between ${props.b.decision || props.b.ts ? "border-t border-line" : "-mt-1"}`}>
            <View class="flex-row items-center gap-2">
              <If when={props.b.decision}>
                <View role="button" accessibilityLabel={read() ? "Read. Mark as Needing Your Call" : "Needs your call. Mark as Read"} onPress={() => markDecision(props.b.key, !read())} class="min-h-[44px] flex-row items-center gap-2 active:opacity-60">
                  <If when={read()} else={<Dot tone="needs" />}>
                    <Icon name="check" size={12} tint={tint("faint")} />
                  </If>
                  <Text class={`${type.note} ${read() ? "text-muted-foreground" : "font-semibold text-warning-text"}`}>{read() ? "Read" : "Needs your call"}</Text>
                </View>
              </If>
              <Text class={`${type.note} text-faint`}>{clockTime(props.b.ts) ?? ""}</Text>
            </View>
            <View class="flex-row items-center">
              <IconButton icon="copy" label="Copy Reply" tone="muted-foreground" onPress={() => copy(props.b.text, "Reply")} />
              <TextButton label="Reply" says={`Reply${props.b.general ? (props.b.place ? " to Shepherd" : "") : ` in ${props.b.title}`}${props.b.place ? ` on ${props.b.place}` : ""}`} onPress={() => props.onReply(props.b)} />
            </View>
          </View>
        </If>
      </View>
    </View>
  );
}
