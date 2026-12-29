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
import { agentOf, agentsById, chatLoading, chats, followFeeds, inboxDraftTo, inboxTarget, isDecisionRead, macNameOf, markDecision, openDecisions, several, shepherdOf, statusOf, threads, type ThreadRow } from "../store";
import { Icon } from "../ui/Icon";
import { FileChips } from "../ui/Files";
import { QuoteBlock } from "../ui/Quote";
import { quoteOf, splitQuote } from "../lib/quotes";
import { createLatest, Latest } from "../ui/Latest";
import { copy, Markdown } from "../ui/Reply";
import { Spinner } from "../ui/Status";
import { tint } from "../ui/theme";

const label = (t: ThreadRow) => (t.kind === "project" ? `#${agentOf(t.id)?.thread?.project ?? t.title}` : t.title);
/** Who is at work, or waits: a Mac's Shepherd, or a thread (and its Mac, when there are several). */
const who = (t: ThreadRow) => (t.kind === "general" ? shepherdOf(t.id) : several() ? `${label(t)} on ${macNameOf(t.id)}` : label(t));

export function InboxTimeline(props: { id: string; onOpen: (id: string) => void; onAnswer: (general: string) => void }) {
  // The other threads, followed while the Inbox shows.
  effect(() => followFeeds(threads().filter((t) => t.id !== props.id).map((t) => t.id)));
  cleanup(() => followFeeds([]));
  const bubbles = computed(() =>
    inboxBubbles(
      threads().map((t) => ({ id: t.id, title: t.kind === "general" ? "Inbox" : label(t), general: t.kind === "general", place: several() ? macNameOf(t.id) : undefined, idOf: (own: string) => appId(macOf(t.id), own), items: chats()[t.id] ?? [] })),
    ),
  );
  effect(() => {
    const m: Record<string, string[]> = {};
    for (const b of bubbles()) if (b.kind === "reply" && b.decision && !isDecisionRead(b.key)) (m[b.thread] ??= []).push(b.key);
    openDecisions.set(m);
  });
  cleanup(() => openDecisions.set({}));
  const workers = computed(() => Object.values(agentsById()).filter((a) => a.role !== "bot").map((a) => ({ id: a.id, title: a.title })));
  const queued = computed(() => threads().flatMap((t) => (agentOf(t.id)?.queued ?? []).map((q) => ({ t, q }))));
  // (By what its CLI does: a choice it asks for is a bubble of its own here.)
  const busy = computed(() => threads().filter((t) => statusOf(t.id).state === "online").map((t) => ({ ...t, state: agentOf(t.id)?.state ?? t.state })).filter((t) => t.state === "working" || t.state === "starting" || t.state === "blocked"));
  // A thread opens its chat. A Shepherd at work is only said; one that waits can be answered.
  const opens = (t: ThreadRow) => t.kind !== "general" || (t.state === "blocked" && several());
  const reply = (b: InboxBubble) => {
    inboxDraftTo.set(null);
    inboxTarget.set({ id: b.thread, title: `${b.general ? (b.place ? "Shepherd" : "Inbox") : b.title}${b.place ? ` on ${b.place}` : ""}`, quote: quoteOf(b.text) || undefined, ...(b.kind === "reply" && b.decision ? { decision: b.key } : {}) });
  };
  const latest = createLatest();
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
          <View class="items-center py-10">
            <Spinner size={18} />
          </View>
        </If>
      }
      footer={
        <View>
          <Each of={queued()} key={(x) => `${x.t.id}:${x.q.key}`}>
            {(x) => (
              <View class="items-end px-4 py-1.5">
                <Text class="text-[11px] text-faint">{`Queued for ${who(x().t)}`}</Text>
                <View class="max-w-[85%] gap-1 rounded-[18px] border border-dashed border-line px-3.5 py-2">
                  <If when={splitQuote(x().q.text).quote}>
                    <QuoteBlock text={splitQuote(x().q.text).quote ?? ""} />
                  </If>
                  <If when={splitQuote(x().q.text).text}>
                    <Text class="text-[16px] leading-[22px] text-muted-foreground">{splitQuote(x().q.text).text}</Text>
                  </If>
                </View>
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
                class="flex-row items-center gap-2 px-4 py-2"
              >
                <If when={t().state === "blocked"} else={<Spinner size={12} role="info" />}>
                  <View class="h-[8px] w-[8px] rounded-full bg-warning" />
                </If>
                <Text class="min-w-0 shrink text-[14px] text-muted-foreground" style={{ numberOfLines: 1 }}>{`${who(t())} ${t().state === "blocked" ? "needs you" : agentOf(t().id)?.step ? `· ${agentOf(t().id)!.step}` : "is working…"}`}</Text>
              </View>
            )}
          </Each>
        </View>
      }
    >
      {(b) => (b().kind === "user" ? <UserBubble b={b() as Extract<InboxBubble, { kind: "user" }>} onOpen={props.onOpen} /> : <ReplyBubble b={b() as Extract<InboxBubble, { kind: "reply" }>} workers={workers()} onOpen={props.onOpen} onReply={reply} />)}
    </List>
    <Latest of={latest} />
    </>
  );
}

function Tag(props: { thread: string; title: string; onOpen: (id: string) => void }) {
  return (
    <View role="link" accessibilityLabel={`Open ${props.title}`} onPress={() => props.onOpen(props.thread)} class="min-w-0 shrink">
      <Text class="text-[13px] font-semibold text-primary-text" style={{ numberOfLines: 1 }}>{props.title}</Text>
    </View>
  );
}

/** The Mac a bubble is from. */
function Place(props: { name?: string }) {
  return (
    <If when={props.name}>
      <Text class="min-w-0 shrink text-[12px] text-muted-foreground" style={{ numberOfLines: 1 }}>{props.name}</Text>
    </If>
  );
}

function UserBubble(props: { b: Extract<InboxBubble, { kind: "user" }>; onOpen: (id: string) => void }) {
  return (
    <View class="items-end gap-1 px-4 py-1.5">
      <If when={props.b.files?.length}>
        <FileChips files={props.b.files!} />
      </If>
      <If when={props.b.text || !props.b.general || props.b.quote || props.b.attached}>
      <View class="max-w-[85%] gap-1 rounded-[18px] bg-bubble px-3.5 py-2" accessibilityLabel={`You${props.b.general ? (props.b.place ? " to Shepherd" : "") : ` to ${props.b.title}`}${props.b.place ? ` on ${props.b.place}` : ""}: ${props.b.text}`}>
        <If when={!props.b.general || props.b.place}>
          <View class="flex-row items-center gap-1.5">
            <If when={!props.b.general}>
              <Tag thread={props.b.thread} title={props.b.title} onOpen={props.onOpen} />
            </If>
            <Place name={props.b.place} />
          </View>
        </If>
        <If when={props.b.quote}>
          <QuoteBlock text={props.b.quote ?? ""} />
        </If>
        <If when={props.b.text}>
          <Text class="select-text text-[16px] leading-[22px] text-bubble-foreground">{props.b.text}</Text>
        </If>
        <If when={props.b.attached}>
          <Text class="text-[13px] text-muted-foreground">{props.b.attached === 1 ? "1 image attached" : `${props.b.attached} images attached`}</Text>
        </If>
      </View>
      </If>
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
    <View class="px-3 py-1.5">
      <View class="gap-2 rounded-[18px] border border-line bg-card px-3.5 py-3">
        <If when={!props.b.general || props.b.tag || props.b.place}>
          <View class="flex-row items-center gap-1.5">
            <If when={!props.b.general}>
              <Tag thread={props.b.thread} title={props.b.title} onOpen={props.onOpen} />
            </If>
            <Place name={props.b.place} />
            <If when={props.b.tag}>
              <Text class="text-[12px] text-faint">{props.b.tag!}</Text>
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
                <View role="button" accessibilityLabel={`Worker ${worker(w)?.title ?? ""}. Open`} onPress={() => worker(w) && props.onOpen(w)} class="mx-[1px] max-w-[220px] flex-row items-center self-center rounded-full border border-line bg-well px-2 py-[1px]">
                  <Text class="shrink text-[14px] font-medium text-foreground" style={{ numberOfLines: 1 }}>{worker(w)?.title ?? own.slice(0, 8)}</Text>
                </View>
              );
            }}
            class="text-[16px] leading-[23px]"
          />
        </If>
        <Each of={props.b.workers} key={(w) => w}>
          {(w) => (
            <View role="button" accessibilityLabel={`Worker ${worker(w())?.title ?? ""}, ${worker(w())?.state === "working" ? "Working" : worker(w())?.state === "blocked" ? "Needs you" : worker(w()) ? "Done" : "Archived"}. Open`} onPress={() => worker(w()) && props.onOpen(w())} class="min-h-[30px] flex-row items-center gap-1.5">
              <View class={`h-[7px] w-[7px] rounded-full ${worker(w())?.state === "working" ? "bg-info" : worker(w())?.state === "blocked" ? "bg-warning" : worker(w()) ? "bg-success" : "bg-faint"}`} />
              <Text class={`text-[13px] font-medium ${worker(w())?.state === "blocked" ? "text-warning-text" : worker(w()) ? "text-success" : "text-faint"}`}>{worker(w())?.state === "working" ? "Working" : worker(w())?.state === "blocked" ? "Needs you" : worker(w()) ? "Done" : "Archived"}</Text>
              <Text class="min-w-0 flex-1 text-[13px] text-muted-foreground" style={{ numberOfLines: 1 }}>{worker(w())?.title ?? "Worker"}</Text>
            </View>
          )}
        </Each>
        <If when={props.b.text}>
          <View class={`-mb-2 flex-row items-center justify-between ${props.b.decision || props.b.ts ? "border-t border-line" : "-mt-1"}`}>
            <View class="flex-row items-center gap-2">
              <If when={props.b.decision}>
                <View role="button" accessibilityLabel={read() ? "Read. Mark as Needing Your Call" : "Needs your call. Mark as Read"} onPress={() => markDecision(props.b.key, !read())} class="min-h-[44px] flex-row items-center gap-1.5">
                  <If when={read()} else={<View class="h-[8px] w-[8px] rounded-full bg-warning" />}>
                    <Icon name="check" size={12} tint={tint("faint")} />
                  </If>
                  <Text class={`text-[13px] ${read() ? "text-faint" : "font-medium text-warning-text"}`}>{read() ? "Read" : "Needs your call"}</Text>
                </View>
              </If>
              <Text class="text-[12px] text-faint">{clockTime(props.b.ts) ?? ""}</Text>
            </View>
            <View class="flex-row items-center">
            <View role="button" accessibilityLabel="Copy Reply" onPress={() => copy(props.b.text, "Reply")} class="h-[44px] w-[44px] items-center justify-center rounded-full active:bg-pressed">
              <Icon name="copy" size={15} tint={tint("faint")} />
            </View>
            <View role="button" accessibilityLabel={`Reply${props.b.general ? (props.b.place ? " to Shepherd" : "") : ` in ${props.b.title}`}${props.b.place ? ` on ${props.b.place}` : ""}`} onPress={() => props.onReply(props.b)} class="min-h-[44px] flex-row items-center gap-1 px-1">
              <Text class="text-[14px] text-primary-text">Reply</Text>
            </View>
            </View>
          </View>
        </If>
      </View>
    </View>
  );
}
