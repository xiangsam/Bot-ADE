// Shepherd's Inbox on the phone, as on the Mac: every thread's results in one timeline of
// bubbles (no tools or thinking), a thread's name over the bubbles from it (a tap opens it), the
// replies that need the user's call marked until read, the workers a reply names as links, each
// thread's queued messages and who is at work under it. Reply answers in a bubble's thread.
import { cleanup, computed, effect, List, Text, View } from "nsh";
import { TextView } from "nsh/base";
import { clockTime } from "../lib/format";
import { inboxBubbles, linkWorkers, workerOfNode, WORKER_EXTENSION, type InboxBubble } from "../lib/inbox";
import type { Agent } from "../lib/types";
import { agentOf, agentsById, chatLoading, chats, followFeeds, inboxTarget, isDecisionRead, markDecision, openDecisions, threads } from "../store";
import { Icon } from "../ui/Icon";
import { FileChips } from "../ui/Files";
import { QuoteBlock } from "../ui/Quote";
import { quoteOf, splitQuote } from "../lib/quotes";
import { markdownClasses } from "../ui/markdown";
import { Spinner } from "../ui/Status";
import { tint } from "../ui/theme";

const label = (t: { kind: string; title: string; id: string }, project?: string) => (t.kind === "project" ? `#${project ?? t.title}` : t.title);

export function InboxTimeline(props: { id: string; onOpen: (id: string) => void }) {
  // The other threads, followed while the Inbox shows.
  effect(() => followFeeds(threads().filter((t) => t.id !== props.id).map((t) => t.id)));
  cleanup(() => followFeeds([]));
  const bubbles = computed(() =>
    inboxBubbles(
      threads().map((t) => ({ id: t.id, title: t.id === props.id ? "Inbox" : label(t, agentOf(t.id)?.thread?.project), general: t.id === props.id, items: chats()[t.id] ?? [] })),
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
  const busy = computed(() => threads().filter((t) => t.state === "working" || t.state === "starting" || t.state === "blocked"));
  const reply = (b: InboxBubble) => {
    inboxTarget.set({ id: b.thread, title: b.general ? "Inbox" : b.title, quote: quoteOf(b.text) || undefined, ...(b.kind === "reply" && b.decision ? { decision: b.key } : {}) });
  };
  return (
    <List
      class="flex-1"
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
                <Text class="text-[11px] text-faint">{`Queued for ${x().t.id === props.id ? "Shepherd" : label(x().t, agentOf(x().t.id)?.thread?.project)}`}</Text>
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
              <View role="button" accessibilityLabel={`${t().id === props.id ? "Shepherd" : label(t(), agentOf(t().id)?.thread?.project)} ${t().state === "blocked" ? "needs you" : "is working"}`} onPress={() => t().id !== props.id && props.onOpen(t().id)} class="flex-row items-center gap-2 px-4 py-2">
                <If when={t().state === "blocked"} else={<Spinner size={12} role="info" />}>
                  <View class="h-[8px] w-[8px] rounded-full bg-warning" />
                </If>
                <Text class="min-w-0 shrink text-[14px] text-muted-foreground" style={{ numberOfLines: 1 }}>{`${t().id === props.id ? "Shepherd" : label(t(), agentOf(t().id)?.thread?.project)} ${t().state === "blocked" ? "needs you" : agentOf(t().id)?.step ? `· ${agentOf(t().id)!.step}` : "is working…"}`}</Text>
              </View>
            )}
          </Each>
        </View>
      }
    >
      {(b) => (b().kind === "user" ? <UserBubble b={b() as Extract<InboxBubble, { kind: "user" }>} onOpen={props.onOpen} /> : <ReplyBubble b={b() as Extract<InboxBubble, { kind: "reply" }>} workers={workers()} onOpen={props.onOpen} onReply={reply} />)}
    </List>
  );
}

function Tag(props: { thread: string; title: string; onOpen: (id: string) => void }) {
  return (
    <View role="link" accessibilityLabel={`Open ${props.title}`} onPress={() => props.onOpen(props.thread)} class="min-w-0 shrink">
      <Text class="text-[13px] font-semibold text-primary" style={{ numberOfLines: 1 }}>{props.title}</Text>
    </View>
  );
}

function UserBubble(props: { b: Extract<InboxBubble, { kind: "user" }>; onOpen: (id: string) => void }) {
  return (
    <View class="items-end gap-1 px-4 py-1.5">
      <If when={props.b.files?.length}>
        <FileChips files={props.b.files!} />
      </If>
      <If when={props.b.text || !props.b.general || props.b.quote || props.b.attached}>
      <View class="max-w-[85%] gap-1 rounded-[18px] bg-bubble px-3.5 py-2" accessibilityLabel={`You${props.b.general ? "" : ` to ${props.b.title}`}: ${props.b.text}`}>
        <If when={!props.b.general}>
          <View class="flex-row">
            <Tag thread={props.b.thread} title={props.b.title} onOpen={props.onOpen} />
          </View>
        </If>
        <If when={props.b.quote}>
          <QuoteBlock text={props.b.quote ?? ""} />
        </If>
        <If when={props.b.text}>
          <Text class="text-[16px] leading-[22px] text-bubble-foreground">{props.b.text}</Text>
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
  return (
    <View class="px-3 py-1.5">
      <View class="gap-2 rounded-[18px] border border-line bg-card px-3.5 py-3">
        <If when={!props.b.general || props.b.tag}>
          <View class="flex-row items-center gap-1.5">
            <If when={!props.b.general}>
              <Tag thread={props.b.thread} title={props.b.title} onOpen={props.onOpen} />
            </If>
            <If when={props.b.tag}>
              <Text class="text-[12px] text-faint">{props.b.tag!}</Text>
            </If>
          </View>
        </If>
        <If when={props.b.text}>
          <TextView
            markdown={linkWorkers(props.b.text, props.workers)}
            links="report"
            extensions={[WORKER_EXTENSION]}
            renderCustom={(n) => {
              const w = workerOfNode(n);
              if (!w) return <Text>{n.text ?? ""}</Text>;
              return (
                <View role="button" accessibilityLabel={`Worker ${worker(w)?.title ?? ""}. Open`} onPress={() => worker(w) && props.onOpen(w)} class="mx-[1px] max-w-[220px] flex-row items-center self-center rounded-full border border-line bg-well px-2 py-[1px]">
                  <Text class="shrink text-[14px] font-medium text-foreground" style={{ numberOfLines: 1 }}>{worker(w)?.title ?? w.slice(0, 8)}</Text>
                </View>
              );
            }}
            classes={markdownClasses("text-[16px] leading-[23px]")}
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
          <View class="flex-row items-center justify-between border-t border-line pt-2">
            <View class="flex-row items-center gap-2">
              <If when={props.b.decision}>
                <View role="button" accessibilityLabel={read() ? "Read. Mark as Needing Your Call" : "Needs your call. Mark as Read"} onPress={() => markDecision(props.b.key, !read())} class="min-h-[32px] flex-row items-center gap-1.5">
                  <If when={read()} else={<View class="h-[8px] w-[8px] rounded-full bg-warning" />}>
                    <Icon name="check" size={12} tint={tint("faint")} />
                  </If>
                  <Text class={`text-[13px] ${read() ? "text-faint" : "font-medium text-warning-text"}`}>{read() ? "Read" : "Needs your call"}</Text>
                </View>
              </If>
              <Text class="text-[12px] text-faint">{clockTime(props.b.ts) ?? ""}</Text>
            </View>
            <View role="button" accessibilityLabel={`Reply${props.b.general ? "" : ` in ${props.b.title}`}`} onPress={() => props.onReply(props.b)} class="min-h-[32px] flex-row items-center gap-1 px-1">
              <Text class="text-[14px] text-primary">Reply</Text>
            </View>
          </View>
        </If>
      </View>
    </View>
  );
}
