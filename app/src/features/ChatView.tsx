// The chat projection of one live CLI: the transcript as messages, tool rows
// and notes, newest at the bottom.
import { computed, createMotion, List, signal, Text, View, type JSX } from "nsh";
import { TextView } from "nsh/base";
import type { ChatItem } from "../lib/core";
import { firstLine } from "../lib/format";
import { agentById, chatOf } from "../store";
import { Icon, ProviderMark } from "../ui/Icon";
import { dur, reduced, settle } from "../ui/motion";
import { Spinner } from "../ui/Status";
import { tint } from "../ui/theme";

// Expanded tool / thinking rows, keyed by item id (cells are recycled).
const expanded = signal<Record<string, boolean>>({});
const toggle = (id: string) => expanded.update((e) => ({ ...e, [id]: !e[id] }));

// Rows that already played their entrance; the first snapshot never animates.
const entered = new Set<string>();

function Enter(props: { id: string; children: JSX.Element }) {
  const fresh = !entered.has(props.id);
  entered.add(props.id);
  const m = createMotion(fresh && !reduced() ? { initial: { opacity: 0, translateY: 8 } } : undefined);
  if (fresh && !reduced()) m.play({ keyframes: { opacity: [0, 1], translateY: [8, 0] }, duration: dur.slow, easing: settle });
  return <View style={m.style}>{props.children}</View>;
}


const COLUMN = "w-full max-w-[780px] self-center px-7";

function UserRow(props: { item: () => Extract<ChatItem, { kind: "user" }> }) {
  return (
    <View class={`${COLUMN} items-end py-2`}>
      <View class="max-w-[82%] rounded-[18px] bg-bubble px-3.5 py-2">
        <Text class="select-text text-[14px] leading-[20px] text-bubble-foreground">
          {props.item().text}
        </Text>
        <If when={props.item().images}>
          <Text class="text-[11px] text-bubble-foreground/75">{`${props.item().images} image${props.item().images === 1 ? "" : "s"} attached`}</Text>
        </If>
      </View>
    </View>
  );
}

function AssistantRow(props: { item: () => Extract<ChatItem, { kind: "assistant" }>; provider: string }) {
  return (
    <View class={`${COLUMN} flex-row gap-3 py-2`}>
      <View class="pt-[2px]">
        <ProviderMark provider={props.provider} size={20} />
      </View>
      <View class="flex-1 min-w-0">
        <TextView
          markdown={props.item().text}
          selectable
          links="open"
          classes={{
            root: "gap-2.5",
            paragraph: "text-[14px] leading-[21px] text-foreground",
            heading1: "text-[19px] font-semibold text-foreground mt-1",
            heading2: "text-[16px] font-semibold text-foreground mt-1",
            heading3: "text-[14px] font-semibold text-foreground",
            listItem: "text-[14px] leading-[21px] text-foreground",
            listMarker: "text-muted-foreground",
            code: "font-mono text-[12.5px] bg-code rounded-[4px] px-1 text-foreground",
            codeBlock: "rounded-[10px] bg-code border border-line",
            codeBlockHeader: "px-3 pt-2 text-[11px] text-muted-foreground",
            codeBlockCode: "font-mono text-[12.5px] leading-[18px] px-3 py-2.5 text-foreground",
            blockquote: "border-l-2 border-border pl-3",
          }}
        />
      </View>
    </View>
  );
}

function ThinkingRow(props: { item: () => Extract<ChatItem, { kind: "thinking" }> }) {
  const open = () => !!expanded()[props.item().id];
  return (
    <View class={`${COLUMN} py-1 pl-[60px]`}>
      <View
        role="button"
        accessibilityLabel={open() ? "Hide thinking" : "Show thinking"}
        onPress={() => toggle(props.item().id)}
        class="flex-row items-center gap-1.5 self-start rounded-[6px] px-1.5 py-0.5 hover:bg-hover"
      >
        <Icon name="brain" size={13} tint={tint("faint")} />
        <Text class="text-[12px] italic text-muted-foreground" style={{ numberOfLines: 1 }}>
          {open() ? "Thinking" : firstLine(props.item().text.replace(/\*\*/g, ""), 90)}
        </Text>
        <Icon name={open() ? "chevron-down" : "chevron-right"} size={11} tint={tint("faint")} />
      </View>
      <If when={open()}>
        <Text class="select-text mt-1 pl-2 text-[12.5px] leading-[19px] italic text-muted-foreground">
          {props.item().text}
        </Text>
      </If>
    </View>
  );
}

function toolIcon(name: string) {
  if (/bash|shell|exec|command/i.test(name)) return "terminal" as const;
  if (/read|write|edit|patch|notebook/i.test(name)) return "doc" as const;
  if (/grep|glob|search|find/i.test(name)) return "search" as const;
  if (/web|fetch/i.test(name)) return "globe" as const;
  if (/todo|plan/i.test(name)) return "list" as const;
  if (/task|agent/i.test(name)) return "bolt" as const;
  return "tool" as const;
}

function ToolRow(props: { item: () => Extract<ChatItem, { kind: "tool" }> }) {
  const open = () => !!expanded()[props.item().id];
  const hasMore = () => !!(props.item().detail || props.item().result);
  return (
    <View class={`${COLUMN} py-[3px] pl-[60px]`}>
      <View
        role="button"
        accessibilityLabel={`${props.item().title}, ${props.item().status}`}
        onPress={() => hasMore() && toggle(props.item().id)}
        class="flex-row items-center gap-2 self-start max-w-full rounded-[7px] border border-line bg-well px-2 py-[5px] hover:bg-hover active:bg-pressed transition-all duration-150"
      >
        <View class="w-[14px] items-center">
          {props.item().status === "running" ? (
            <Spinner size={12} />
          ) : props.item().status === "error" ? (
            <Icon name="close" size={12} weight={2} tint={tint("destructive")} />
          ) : (
            <Icon name="check" size={12} weight={2} tint={tint("success")} />
          )}
        </View>
        <Icon name={toolIcon(props.item().name)} size={13} tint={tint("muted-foreground")} />
        <Text class="text-[12.5px] text-foreground shrink" style={{ numberOfLines: 1 }}>
          {props.item().title}
        </Text>
        <If when={hasMore()}>
          <Icon name={open() ? "chevron-down" : "chevron-right"} size={11} tint={tint("faint")} />
        </If>
      </View>
      <If when={open()}>
        <View class="mt-1.5 gap-2 rounded-[9px] border border-line bg-code px-3 py-2.5">
          <If when={props.item().detail}>
            <Text class="select-text font-mono text-[12px] leading-[17px] text-foreground" style={{ numberOfLines: 12 }}>
              {props.item().detail}
            </Text>
          </If>
          <If when={props.item().result}>
            <View class="h-px bg-line" />
            <Text class={`select-text font-mono text-[11.5px] leading-[16px] ${props.item().status === "error" ? "text-destructive" : "text-muted-foreground"}`} style={{ numberOfLines: 24 }}>
              {props.item().result}
            </Text>
          </If>
        </View>
      </If>
    </View>
  );
}

function CommandRow(props: { item: () => Extract<ChatItem, { kind: "command" }> }) {
  return (
    <View class={`${COLUMN} items-end gap-1 py-1.5`}>
      <View class="rounded-full border border-border bg-well px-2.5 py-[3px]">
        <Text class="font-mono text-[12px] text-foreground">{props.item().text}</Text>
      </View>
      <If when={props.item().output}>
        <Text class="select-text max-w-[82%] text-right text-[12px] text-muted-foreground">
          {props.item().output}
        </Text>
      </If>
    </View>
  );
}

function SystemRow(props: { item: () => Extract<ChatItem, { kind: "system" }> }) {
  const color = () => (props.item().tone === "error" ? "text-destructive" : props.item().tone === "warn" ? "text-warning" : "text-muted-foreground");
  return (
    <View class={`${COLUMN} flex-row items-center gap-3 py-2`}>
      <View class="h-px flex-1 bg-line" />
      <Text class={`text-[11.5px] font-medium ${color()}`} style={{ numberOfLines: 2 }}>
        {props.item().text}
      </Text>
      <View class="h-px flex-1 bg-line" />
    </View>
  );
}

function Row(props: { item: () => ChatItem; provider: string }) {
  const kind = computed(() => props.item().kind);
  const id = computed(() => props.item().id);
  return (
    <Enter id={id()}>
      {kind() === "user" ? (
        <UserRow item={props.item as () => Extract<ChatItem, { kind: "user" }>} />
      ) : kind() === "assistant" ? (
        <AssistantRow item={props.item as () => Extract<ChatItem, { kind: "assistant" }>} provider={props.provider} />
      ) : kind() === "thinking" ? (
        <ThinkingRow item={props.item as () => Extract<ChatItem, { kind: "thinking" }>} />
      ) : kind() === "tool" ? (
        <ToolRow item={props.item as () => Extract<ChatItem, { kind: "tool" }>} />
      ) : kind() === "command" ? (
        <CommandRow item={props.item as () => Extract<ChatItem, { kind: "command" }>} />
      ) : (
        <SystemRow item={props.item as () => Extract<ChatItem, { kind: "system" }>} />
      )}
    </Enter>
  );
}

function Working(props: { label: string }) {
  return (
    <View class={`${COLUMN} flex-row items-center gap-2 py-3 pl-[60px]`}>
      <Spinner size={13} role="success" />
      <Text class="text-[12.5px] text-muted-foreground">{props.label}</Text>
    </View>
  );
}

export function ChatView(props: { agentId: string }) {
  const agent = () => agentById(props.agentId);
  const items = () => chatOf(props.agentId);
  // Mark the rows present when the view opens as entered: only new ones animate.
  for (const it of items()) entered.add(it.id);
  return (
    <View class="flex-1">
      <List
        each={items()}
        keyExtractor={(it) => it.id}
        estimatedItemSize={56}
        initialScrollAtEnd
        maintainVisibleContentPosition={{ autoscrollToBottomThreshold: 120, animated: true }}
        class="flex-1"
        contentClass="pt-4 pb-6"
        empty={
          <View class="flex-1 items-center justify-center gap-2 pt-24">
            <ProviderMark provider={agent()?.provider ?? "shell"} size={36} />
            <Text class="mt-2 text-[15px] font-semibold text-foreground">{agent()?.providerLabel ?? ""}</Text>
            <Text class="text-[13px] text-muted-foreground">{agent()?.project ? `in ${agent()!.project}` : ""}</Text>
            <Text class="mt-3 text-[12px] text-faint">Messages appear here as the session runs.</Text>
          </View>
        }
        footer={
          <View>
            <If when={agent()?.state === "working" || agent()?.state === "starting"}>
              <Working label={agent()?.state === "starting" ? "Starting…" : (agent()?.statusMsg || "Working…")} />
            </If>
          </View>
        }
      >
        {(item) => <Row item={item} provider={agent()?.provider ?? "shell"} />}
      </List>
    </View>
  );
}
