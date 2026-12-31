// Shepherd's main chat on the phone (the "Inbox" of the code), as on the Mac: daily talk and work with no
// project. Its own conversation only, as bubbles (no tools or thinking), the replies that need the user's
// call marked until read, the workers a reply names as links. Projects and topics have their own threads,
// a row each on Home. Reply on a bubble quotes it. With several Macs each one's Shepherd is here, and each
// bubble says which Mac it came from.
import { cleanup, computed, effect, List, Text, untracked, View } from "nsh";
import { choiceIn } from "../lib/choice";
import { clockTime } from "../lib/format";
import { inboxBubbles, linkWorkers, workerOfNode, WORKER_EXTENSION, type InboxBubble } from "../lib/inbox";
import { appId, macOf, ownId } from "../lib/ids";
import type { Agent } from "../lib/types";
import { agentOf, agentsById, chatLoading, chatMore, chats, followFeeds, generals, inboxDraftTo, inboxTarget, isDecisionRead, loadEarlier, openDecisions, queuedRows, several, shepherdOf, statusOf, threadNamed, type ThreadRow, threadPlace, workerWith } from "../store";
import { IconButton } from "../ui/kit";
import { Choice, choiceOpen, pressed } from "../ui/Choice";
import { Decision } from "../ui/Decision";
import { Bubble, Dot, DreamNote, PassedCard, SmallButton, TextButton, Waiting } from "../ui/parts";
import { FileChips } from "../ui/Files";
import { quoteOf, splitQuote } from "../lib/quotes";
import { Latest, type createLatest } from "../ui/Latest";
import { copy, Markdown } from "../ui/Reply";
import { Spinner, StatusMark } from "../ui/Status";
import { says, stands } from "../lib/stands";
import { type } from "../ui/type";

/** Fewer bubbles than this don't fill a page: what came before them is fetched. */
const FEW = 12;

export function InboxTimeline(props: { id: string; latest: ReturnType<typeof createLatest>; onOpen: (id: string) => void; onAnswer: (general: string) => void; /** The field is for a reply now. */ onReply: () => void }) {
  // The other Macs' main chats, followed while this one shows.
  effect(() => followFeeds(generals().filter((t) => t.id !== props.id).map((t) => t.id)));
  cleanup(() => followFeeds([]));
  const bubbles = computed(() =>
    inboxBubbles(
      generals().map((t) => ({ id: t.id, place: threadPlace(t.id), idOf: (own: string) => workerWith(t.id, own)?.id ?? appId(macOf(t.id), own), working: t.state === "working" || t.state === "starting" || t.state === "blocked", items: chats()[t.id] ?? [] })),
    ),
  );
  effect(() => {
    const m: Record<string, string[]> = {};
    for (const b of bubbles()) if (b.kind === "reply" && b.decision && !isDecisionRead(b.key)) (m[b.thread] ??= []).push(b.key);
    openDecisions.set(m);
  });
  cleanup(() => openDecisions.set({}));
  const workers = computed(() => Object.values(agentsById()).filter((a) => a.role !== "bot").map((a) => ({ id: a.id, title: a.title })));
  const queued = computed(() => generals().flatMap((t) => queuedRows(t.id).map((q) => ({ t, q }))));
  // (By what its CLI does: a choice it asks for is a bubble of its own here.)
  const busy = computed(() => generals().filter((t) => statusOf(t.id).state === "online").filter((t) => t.state === "working" || t.state === "starting" || t.state === "blocked"));
  // One at work is only said; another Mac's that waits can be answered.
  const opens = (t: ThreadRow) => t.state === "blocked" && several();
  // Each chat comes with its latest page. Its steps aren't shown here, so that may be a few bubbles only.
  const earlier = computed(() => generals().filter((t) => (chatMore()[t.id] ?? 0) > 0).map((t) => t.id));
  /** The page on its way, by chat: each Mac's own, so one that is slow doesn't hold up the others. */
  const coming = new Map<string, Promise<boolean>>();
  const page = (id: string) => {
    const has = coming.get(id);
    if (has) return has;
    const p = loadEarlier(id).finally(() => coming.delete(id));
    coming.set(id, p);
    return p;
  };
  const before = () => untracked(earlier).forEach((id) => void page(id));
  // How many were asked for by themselves: five at most, a moment after one that failed; anew once its Mac was away.
  const filled = new Map<string, number>();
  const filling = new Set<string>();
  let left = false;
  cleanup(() => (left = true));
  const online = (id: string) => statusOf(id).state === "online";
  const wants = (id: string) => online(id) && bubbles().length < FEW && earlier().includes(id) && (filled.get(id) ?? 0) < 5;
  const fill = async (id: string) => {
    filling.add(id);
    while (!left && untracked(() => wants(id))) {
      filled.set(id, (filled.get(id) ?? 0) + 1);
      if (!(await page(id))) await new Promise((r) => setTimeout(r, 1500));
    }
    filling.delete(id);
    if (!untracked(() => online(id))) filled.delete(id);
  };
  effect(() => {
    for (const t of generals()) {
      if (!online(t.id)) filled.delete(t.id);
      else if (wants(t.id) && !filling.has(t.id)) void fill(t.id);
    }
  });
  const reply = (b: InboxBubble) => {
    inboxDraftTo.set(null);
    inboxTarget.set({ id: b.thread, title: shepherdOf(b.thread), quote: quoteOf(b.text) || undefined, ...(b.kind === "reply" && b.decision ? { decision: b.key } : {}) });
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
      onLoadMoreAtStart={before}
      header={
        <View>
          <If when={chatLoading() && !bubbles().length}>
            <Waiting />
          </If>
          <If when={earlier().length}>
            <View class="items-center py-2">
              <SmallButton label="Earlier Messages" says="Load Earlier Messages" onPress={before} />
            </View>
          </If>
        </View>
      }
      footer={
        <View>
          <Each of={queued()} key={(x) => `${x.t.id}:${x.q.key}`}>
            {(x) => (
              <View class="items-end gap-1 px-4 py-1">
                <Text class={`${type.note} text-faint`}>{`Queued for ${shepherdOf(x().t.id)}`}</Text>
                <Bubble queued text={splitQuote(x().q.text).text} quote={splitQuote(x().q.text).quote} />
              </View>
            )}
          </Each>
          <Each of={busy()} key={(t) => t.id}>
            {(t) => (
              <View
                role={opens(t()) ? "button" : undefined}
                accessible
                accessibilityLabel={opens(t()) ? `Answer ${shepherdOf(t().id)}` : `${shepherdOf(t().id)} ${t().state === "blocked" ? "needs you" : "is working"}`}
                onPress={opens(t()) ? () => props.onAnswer(t().id) : undefined}
                class={`flex-row items-center gap-2 px-4 ${opens(t()) ? "min-h-[44px] active:opacity-60" : "py-2"}`}
              >
                <If when={t().state === "blocked"} else={<Spinner size={12} role="info" />}>
                  <Dot tone="needs" />
                </If>
                <Text class={`${type.second} min-w-0 shrink text-muted-foreground`} style={{ numberOfLines: 1 }}>{`${shepherdOf(t().id)} ${t().state === "blocked" ? "needs you" : agentOf(t().id)?.step ? `· ${agentOf(t().id)!.step}` : "is working…"}`}</Text>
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
          {b().kind === "passed" ? <PassedBubble b={b() as Extract<InboxBubble, { kind: "passed" }>} onOpen={props.onOpen} /> : b().kind === "dream" ? <DreamNote line={b().text} live={(b() as Extract<InboxBubble, { kind: "dream" }>).live} ts={b().ts} place={b().place} /> : b().kind === "user" ? <UserBubble b={b() as Extract<InboxBubble, { kind: "user" }>} /> : <ReplyBubble b={b() as Extract<InboxBubble, { kind: "reply" }>} workers={workers()} onOpen={props.onOpen} onReply={reply} />}
        </View>
      )}
    </List>
    <Latest of={latest} />
    </>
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

/** A project's or topic's words to Shepherd: whose. */
function PassedBubble(props: { b: Extract<InboxBubble, { kind: "passed" }>; onOpen: (id: string) => void }) {
  const from = () => threadNamed(props.b.thread, props.b.name);
  return <PassedCard from={from()?.label ?? (props.b.name || "Shepherd")} place={props.b.place} text={props.b.text} ts={props.b.ts} onOpen={from() && from()!.kind !== "general" ? () => props.onOpen(from()!.id) : undefined} />;
}

function UserBubble(props: { b: Extract<InboxBubble, { kind: "user" }> }) {
  return (
    <View class="items-end gap-1 px-4 py-1">
      <If when={props.b.files?.length}>
        <FileChips files={props.b.files!} />
      </If>
      <If when={props.b.text || props.b.quote || props.b.attached}>
        <Bubble
          label={`You${props.b.place ? ` to Shepherd on ${props.b.place}` : ""}: ${props.b.text}`}
          text={props.b.text}
          quote={props.b.quote}
          top={<Place name={props.b.place} />}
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
  const worker = (id: string): Agent | undefined => agentOf(id);
  // A reply names workers as its own Mac does: matched among that Mac's, by the ids it knows.
  const mac = () => macOf(props.b.thread);
  const named = () => props.workers.filter((w) => macOf(w.id) === mac()).map((w) => ({ ...w, id: ownId(w.id) }));
  const item = () => props.b.key.slice(props.b.thread.length + 1);
  /** With options, all of it there. (One pressed stays so while Shepherd begins on it.) */
  const asks = () => (!!props.b.whole || pressed(props.b.key)) && !!choiceIn(props.b.text);
  const Said = (p: { text: string }) => (
      <Markdown
        text={linkWorkers(p.text, named())}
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
  );
  return (
    <View class="px-4 py-1">
      <View class="gap-2 rounded-[20px] border border-line bg-card px-4 py-3">
        <If when={props.b.tag || props.b.place}>
          <View class="flex-row items-center gap-2">
            <Place name={props.b.place} />
            <If when={props.b.tag}>
              <Text class={`${type.note} text-faint`}>{props.b.tag!}</Text>
            </If>
          </View>
        </If>
        <If when={props.b.text}>
          <If when={asks()} else={<Said text={props.b.text} />}>
            <Choice thread={props.b.thread} item={item()} text={props.b.text} said={(text) => <Said text={text} />} />
          </If>
        </If>
        <Each of={props.b.workers} key={(w) => w}>
          {(w) => <WorkerLine a={worker(w())} onOpen={() => props.onOpen(w())} />}
        </Each>
        <If when={props.b.text}>
          <View class={`-mb-2 flex-row items-center justify-between ${props.b.decision || props.b.ts ? "border-t border-line" : "-mt-1"}`}>
            <View class="flex-row items-center gap-2">
              {/* (One answered by its option says so itself.) */}
              <If when={props.b.decision && !(asks() && choiceOpen(props.b.thread, item(), props.b.text) === false)}>
                <Decision of={props.b.key} />
              </If>
              <Text class={`${type.note} text-faint`}>{clockTime(props.b.ts) ?? ""}</Text>
            </View>
            <View class="flex-row items-center">
              <IconButton icon="copy" label="Copy Reply" tone="muted-foreground" onPress={() => copy(props.b.text, "Reply")} />
              <TextButton label="Reply" says={`Reply${props.b.place ? ` to Shepherd on ${props.b.place}` : ""}`} onPress={() => props.onReply(props.b)} />
            </View>
          </View>
        </If>
      </View>
    </View>
  );
}
