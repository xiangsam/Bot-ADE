// One agent's (or Shepherd thread's) chat: its messages as the Mac app shows them (Markdown
// replies, tool rows folded to one line, a tap opens one), streamed live; a prompt card answerable
// by tap; and the composer, which sends, or queues while the agent works, and stops a turn.
import { cleanup, computed, effect, keyboardFrame, List, safeArea, Scroll, signal, Text, View } from "nsh";
import { AlertDialog, Input, TextView } from "nsh/base";
import { standing, firstLine, isBoardItem, isDreamItem } from "../lib/format";
import { PROMPT_KIND, promptKind, proposedPlan, waitingTool } from "../lib/promptkind";
import type { Agent, ChatItem, PromptCard as Card, PromptOption } from "../lib/types";
import { InboxTimeline } from "./Inbox";
import { isAdeNote, noteHead } from "../lib/inbox";
import { splitAttached } from "../lib/attached";
import { FileChips } from "../ui/Files";
import { QuoteBlock } from "../ui/Quote";
import { splitQuote, withQuote } from "../lib/quotes";
import {
  agentOf,
  answeredIn,
  handOver,
  isManaged,
  takeBack,
  inboxTarget,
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
  status,
  stopAgent,
} from "../store";
import { Icon } from "../ui/Icon";
import { Header, IconButton, Pill } from "../ui/kit";
import { markdownClasses } from "../ui/markdown";
import { Spinner, stateLabel } from "../ui/Status";
import { tint } from "../ui/theme";

type Tool = Extract<ChatItem, { kind: "tool" }>;

const expanded = signal<Record<string, boolean>>({});

function ToolRow(props: { item: () => Tool }) {
  const open = () => !!expanded()[props.item().id];
  const hasMore = () => !!(props.item().detail || props.item().result || props.item().diff);
  const state = computed(() => props.item().status);
  return (
    <View class="px-4 py-[2px]">
      <View
        role="button"
        accessibilityLabel={`${props.item().title}, ${state() === "running" ? "running" : state() === "error" ? "failed" : "done"}`}
        accessibilityState={hasMore() ? { expanded: open() } : undefined}
        onPress={() => hasMore() && expanded.update((m) => ({ ...m, [props.item().id]: !m[props.item().id] }))}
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
            <Text class="font-mono text-[12px] leading-[17px] text-foreground">{props.item().detail}</Text>
          </If>
          <If when={props.item().diff}>
            <Text class="font-mono text-[12px] leading-[17px] text-foreground">{props.item().diff}</Text>
          </If>
          <If when={props.item().result}>
            <Text class="font-mono text-[12px] leading-[17px] text-muted-foreground">{props.item().result}</Text>
          </If>
        </View>
      </If>
    </View>
  );
}

const boardOf = (it: ChatItem) => (it.kind === "user" ? it.swarm?.posts : undefined);

function Item(props: { item: () => ChatItem }) {
  const it = () => props.item();
  // The user's message, the one it answers apart.
  const said = () => splitQuote((it() as { text?: string }).text ?? "", !!(it() as { images?: number }).images);
  return (
    <>
      {/* A worker's news the Mac typed into a Shepherd thread: one quiet line. */}
      <If when={it().kind === "user" && isAdeNote((it() as { text: string }).text)}>
        <Text class="px-5 py-1 text-[13px] text-faint" style={{ numberOfLines: 1 }}>{`⚡ ${noteHead((it() as { text: string }).text)}`}</Text>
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
                  <TextView markdown={p().text} links="report" classes={markdownClasses("text-[15px] leading-[21px]")} />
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
          <If when={splitAttached(said().text).text || said().quote}>
            <View class="max-w-[85%] gap-1 rounded-[18px] bg-bubble px-3.5 py-2">
              <If when={said().quote}>
                <QuoteBlock text={said().quote ?? ""} />
              </If>
              <If when={splitAttached(said().text).text}>
                <Text class="text-[16px] leading-[22px] text-bubble-foreground">{splitAttached(said().text).text}</Text>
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
          <TextView markdown={(it() as { text: string }).text} links="report" classes={markdownClasses("text-[16px] leading-[23px]")} />
        </View>
      </If>
      <If when={it().kind === "thinking"}>
        <Text class="px-4 py-1 text-[14px] italic text-faint" style={{ numberOfLines: 2 }}>
          {firstLine((it() as { text: string }).text, 140) || "Thinking…"}
        </Text>
      </If>
      <If when={it().kind === "tool"}>
        <ToolRow item={props.item as () => Tool} />
      </If>
      <If when={it().kind === "system"}>
        <Text class={`px-6 py-1.5 text-center text-[13px] ${(it() as { tone?: string }).tone === "error" ? "text-destructive" : "text-muted-foreground"}`}>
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
    if (answered()) return;
    answered.set(o.label);
    const r = await pressKeys(props.agent().id, o.keys, o.label, text, card().question);
    if (r === undefined) answered.set(null);
  };
  const choose = (o: PromptOption) => {
    if (card().submit) return void pressKeys(props.agent().id, o.keys, o.label, undefined, card().question);
    if (o.input) return typingRow.set(o.label);
    void answer(o);
  };
  const lines = () => card().question.split("\n\n").filter(Boolean);
  return (
    <View accessibilityLabel="The agent asks" class="mx-3 mb-2 gap-2 rounded-[16px] border border-line bg-card px-4 py-3">
      <View class="flex-row items-center gap-1.5">
        <Icon name={PROMPT_KIND[kind()].icon} size={14} tint={tint(kind() === "question" || kind() === "plan" ? "primary" : "warning")} />
        <Text class="text-[12px] font-semibold uppercase text-muted-foreground">{PROMPT_KIND[kind()].label}</Text>
      </View>
      <Each of={lines()} key="index">
        {(l, i) => <Text class={`${i() === 0 ? "text-[16px] font-medium text-foreground" : l().startsWith("$ ") ? "font-mono text-[13px] text-foreground" : "text-[14px] text-muted-foreground"} leading-[21px]`}>{l()}</Text>}
      </Each>
      <If when={plan()}>
        <Scroll class="max-h-[240px] rounded-[10px] bg-well" contentClass="px-3 py-2">
          <TextView markdown={plan() ?? ""} classes={markdownClasses("text-[15px] leading-[21px]")} />
        </Scroll>
      </If>
      <View class="gap-1.5">
        <Each of={card().options} key={(o) => o.label}>
          {(o, i) => (
            <View>
              <View
                role="button"
                accessibilityLabel={o().label}
                accessibilityState={{ disabled: !!answered(), selected: answered() === o().label || !!o().checked }}
                onPress={() => choose(o())}
                class={`min-h-[44px] flex-row items-center gap-2.5 rounded-[12px] px-3 ${answered() === o().label ? "bg-primary" : "bg-selection"} active:bg-pressed ${answered() && answered() !== o().label ? "opacity-50" : ""}`}
              >
                <Text class={`text-[13px] font-semibold ${answered() === o().label ? "text-primary-foreground" : "text-faint"}`}>{card().submit ? (o().checked ? "☑" : "☐") : String(i() + 1)}</Text>
                <View class="min-w-0 flex-1 py-2">
                  <Text class={`text-[15px] ${answered() === o().label ? "text-primary-foreground" : "text-foreground"}`}>{o().label}</Text>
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
                  <IconButton icon="send" label="Send Answer" disabled={!typed().trim()} onPress={() => void answer(o(), typed().trim())} />
                </View>
              </If>
            </View>
          )}
        </Each>
        <If when={card().submit}>
          <View role="button" accessibilityLabel={card().submit!.label} onPress={() => void answer(card().submit!)} class="min-h-[44px] items-center justify-center rounded-[12px] bg-primary">
            <Text class="text-[15px] font-semibold text-primary-foreground">{card().submit!.label}</Text>
          </View>
        </If>
      </View>
    </View>
  );
}

function Composer(props: { agent: () => Agent; inbox?: boolean }) {
  const text = signal("");
  // In the Inbox, a bubble's Reply sends to its thread, quoting it.
  const target = () => (props.inbox ? inboxTarget() : null);
  const working = () => props.agent().state === "working" || props.agent().state === "starting";
  const online = () => status().state === "online" && props.agent().machineState !== "offline";
  const ended = () => props.agent().state === "ended";
  const send = async () => {
    const t = text();
    if (!t.trim()) return;
    text.set("");
    const to = target();
    if (to) inboxTarget.set(null);
    if (props.inbox) answeredIn(to?.id ?? props.agent().id, to?.decision);
    const ok = await sendMessage(to?.id ?? props.agent().id, to?.quote ? withQuote(to.quote, t.trim()) : t);
    if (!ok) {
      text.set(t);
      if (to) inboxTarget.set(to);
    }
  };
  // As the Mac's footer says them: "High", "Extra High".
  const effortLabel = (e: string | undefined) => (!e ? undefined : e === "xhigh" ? "Extra High" : e.charAt(0).toUpperCase() + e.slice(1));
  const chips = () => [props.agent().model, props.agent().modeLabel, effortLabel(props.agent().effort)].filter((x): x is string => !!x);
  // Above the keyboard while it shows, else above the home indicator.
  const bottom = () => Math.max(keyboardFrame().height, safeArea().bottom) + 8;
  return (
    <View class="border-t border-line bg-background px-3 pt-2" style={{ paddingBottom: bottom() }}>
      <If when={chips().length}>
        <View accessibilityLabel="Model and mode" class="mb-2 flex-row flex-wrap gap-1.5">
          <Each of={chips()} key="index">
            {(c) => <Pill text={c()} />}
          </Each>
        </View>
      </If>
      <If when={ended()}>
        <View class="mb-2 flex-row items-center justify-between rounded-[12px] bg-well px-3 py-2">
          <Text class="min-w-0 flex-1 text-[14px] text-muted-foreground">{props.agent().exitReason ?? "This agent has ended."}</Text>
          <View role="button" accessibilityLabel="Resume" onPress={() => void resumeAgent(props.agent().id)} class="min-h-[36px] justify-center px-2">
            <Text class="text-[15px] font-semibold text-primary">Resume</Text>
          </View>
        </View>
      </If>
      <If when={target()}>
        <View class="mb-2 flex-row items-center gap-2 rounded-[12px] bg-well py-1.5 pl-3 pr-1">
          <View class="min-w-0 flex-1 gap-0.5 border-l-2 border-primary/60 pl-2.5" accessible accessibilityLabel={target()?.quote ? `Replying to ${target()?.title}: ${target()?.quote}` : `Sends to ${target()?.title}`}>
            <Text class="text-[13px] text-muted-foreground" style={{ numberOfLines: 1 }}>
              {target()?.quote ? "Replying to " : "To "}
              <Text class="text-[13px] font-semibold text-primary">{target()?.title ?? ""}</Text>
            </Text>
            <If when={target()?.quote}>
              <Text class="text-[13px] text-muted-foreground" style={{ numberOfLines: 1 }}>{target()?.quote ?? ""}</Text>
            </If>
          </View>
          <IconButton icon="close" label={target()?.quote ? "Cancel Reply" : "Send Here Instead"} onPress={() => inboxTarget.set(null)} />
        </View>
      </If>
      {/* Shepherd's: no field, only Take Over (and Hand Over in the actions locks it again). */}
      <If when={isManaged(props.agent().id) && !props.inbox}>
        <View accessibilityLabel="Shepherd manages this agent" class="flex-row items-center gap-3 rounded-[14px] bg-well px-3.5 py-2.5">
          <View class="min-w-0 flex-1">
            <Text class="text-[15px] font-medium text-foreground">Shepherd manages this agent</Text>
            <Text class="text-[13px] text-muted-foreground">It reports in the Inbox.</Text>
          </View>
          <View role="button" accessibilityLabel="Take Over" onPress={() => takeBack(props.agent().id)} class="min-h-[36px] justify-center rounded-full bg-primary px-4">
            <Text class="text-[15px] font-semibold text-primary-foreground">Take Over</Text>
          </View>
        </View>
      </If>
      <If when={!isManaged(props.agent().id) || props.inbox}>
      <View class="flex-row items-end gap-2">
        <Input
          accessibilityLabel="Message"
          placeholder={online() ? (working() ? "Queue a message" : "Message") : "Offline"}
          multiline
          readonly={!online()}
          value={text()}
          onChange={(e) => text.set(e.value)}
          class="max-h-[140px] min-h-[40px] flex-1 rounded-[20px] bg-field border border-input px-3.5 py-2 text-[16px] text-foreground"
        />
        <If when={working() && !text().trim()} else={<IconButton icon="send" label="Send" disabled={!online() || !text().trim()} onPress={() => void send()} />}>
          <IconButton icon="stop" label="Stop" tone="destructive" disabled={!online()} onPress={() => void interrupt(props.agent().id)} />
        </If>
      </View>
      </If>
    </View>
  );
}

async function moreActions(a: Agent) {
  const ended = a.state === "ended";
  const r = await AlertDialog.show({
    title: a.title,
    actions: [
      { id: "rename", label: "Rename…" },
      { id: "pin", label: a.pinned ? "Unpin" : "Pin" },
      { id: "unread", label: "Mark as Unread" },
      ...(!a.role ? [isManaged(a.id) ? { id: "takeBack", label: "Take Over from Shepherd" } : { id: "handOver", label: "Hand Over to Shepherd" }] : []),
      ended ? { id: "resume", label: "Resume" } : { id: "stop", label: "Stop Agent", role: "destructive" },
      { id: "cancel", label: "Cancel", role: "cancel" },
    ],
  });
  switch (r.action) {
    case "rename": {
      const n = await AlertDialog.show({ title: "Rename", input: { defaultValue: a.title, placeholder: "Name" }, actions: [{ id: "cancel", label: "Cancel", role: "cancel" }, { id: "ok", label: "Rename" }] });
      if (n.action === "ok" && typeof n.value === "string") await renameAgent(a.id, n.value);
      break;
    }
    case "pin":
      return void pinAgent(a.id, !a.pinned);
    case "unread":
      return void markUnread(a.id);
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

export function Chat(props: { id: string; onBack: () => void; onOpen?: (id: string) => void }) {
  void openChat(props.id);
  cleanup(() => closeChat(props.id));
  const agent = () => agentOf(props.id);
  const items = () => chats()[props.id] ?? [];
  // Shepherd's Inbox (its General thread): every thread's results, not one chat's steps.
  const inbox = () => agent()?.role === "bot" && (agent()?.thread?.kind ?? "general") === "general";
  cleanup(() => inbox() && inboxTarget.set(null));
  const title = () => {
    const a = agent();
    if (!a) return "Chat";
    if (a.role === "bot") return (a.thread?.kind ?? "general") === "general" ? "Inbox" : a.title;
    return a.title;
  };
  const subtitle = () => {
    const a = agent();
    if (!a) return undefined;
    const where = a.role === "bot" ? "Shepherd" : `${a.providerLabel} · ${machineName(a.machine)}`;
    return `${where} · ${stateLabel(standing(a), a.unread)}`;
  };
  const offline = () => status().state !== "online" || agent()?.machineState === "offline";
  return (
    <View class="flex-1 bg-background">
      <Header
        title={title()}
        subtitle={subtitle()}
        onBack={props.onBack}
        backLabel="Home"
        right={<IconButton icon="more" label="Agent Actions" disabled={!agent()} onPress={() => agent() && void moreActions(agent()!)} />}
      />
      <If when={offline()}>
        <View accessibilityLabel="Offline" class="bg-warning-tint px-4 py-2">
          <Text class="text-[13px] text-warning-text">{status().state !== "online" ? "Offline: showing what was last loaded." : `${machineName(agent()?.machine)} is offline.`}</Text>
        </View>
      </If>
      <If when={inbox()}>
        <InboxTimeline id={props.id} onOpen={(id) => props.onOpen?.(id)} />
      </If>
      <If when={!inbox()}>
      <List
        class="flex-1"
        contentClass="py-2"
        each={items()}
        keyExtractor={(it) => it.id}
        initialScrollAtEnd
        keyboardDismissMode="interactive"
        maintainVisibleContentPosition={{ autoscrollToBottomThreshold: 120 }}
        onLoadMoreAtStart={() => void loadEarlier(props.id)}
        header={
          <View>
        <If when={(chatMore()[props.id] ?? 0) > 0}>
          <View role="button" accessibilityLabel="Load Earlier Messages" onPress={() => void loadEarlier(props.id)} class="mx-auto my-2 min-h-[36px] justify-center rounded-full bg-secondary px-4">
            <Text class="text-[14px] text-primary">Earlier Messages</Text>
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
                  <Text class="text-[11px] text-faint">Queued</Text>
                  <View class="max-w-[85%] gap-1 rounded-[18px] border border-dashed border-line px-3.5 py-2">
                    <If when={splitQuote(q().text).quote}>
                      <QuoteBlock text={splitQuote(q().text).quote ?? ""} />
                    </If>
                    <If when={splitQuote(q().text).text}>
                      <Text class="text-[16px] leading-[22px] text-muted-foreground">{splitQuote(q().text).text}</Text>
                    </If>
                  </View>
                </View>
              )}
            </Each>
          </View>
        </If>
        <If when={agent()?.state === "working" && agent()?.activity}>
          <View class="flex-row items-center gap-2 px-4 py-2">
            <Spinner size={12} role="info" />
            <Text class="text-[14px] text-muted-foreground">{agent()?.activity}</Text>
          </View>
        </If>
          </View>
        }
      >
        {(it) => <Item item={it} />}
      </List>
      </If>
      <If when={agent()?.prompt}>
        <PromptCard agent={() => agent()!} card={() => agent()!.prompt!} />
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
  );
}
