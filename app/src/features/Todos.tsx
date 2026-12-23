// An agent's to-do list: as a checklist on its tool rows, and pinned on the composer's top edge.
import { Scroll, signal, Text, View } from "nsh";
import { WHEEL_LINE } from "../ui/motion";
import { Button as BaseButton } from "nsh/base";
import type { Agent, TodoItem } from "../lib/core";
import { goToItem } from "../store";
import { Button } from "../ui/Button";
import { Icon } from "../ui/Icon";
import { Spinner } from "../ui/Status";
import { tint } from "../ui/theme";
import { tip } from "../ui/Tip";

const STATUS_WORD = { pending: "to do", in_progress: "in progress", completed: "done" } as const;

/** What an item says: while in progress, what the agent says it is doing ("Running tests"). */
export const todoText = (t: TodoItem) => (t.status === "in_progress" && t.active ? t.active : t.text);

/** The item it works on now: the first in progress, else the first not done. */
export function todoNow(items: readonly TodoItem[]): TodoItem | undefined {
  return items.find((t) => t.status === "in_progress") ?? items.find((t) => t.status !== "completed");
}

/** "2/5". */
export const todoCount = (items: readonly TodoItem[]) => `${items.filter((t) => t.status === "completed").length}/${items.length}`;

/** The items, one compact line each: a ring to do, a half ring (or a spinner while the turn runs)
 * in progress, a check and a struck, muted line done. */
export function TodoChecklist(props: { items: TodoItem[]; spin?: boolean }) {
  return (
    <View>
      <Each of={props.items} key="index">
        {(t) => (
          <View class="min-h-[20px] flex-row items-center gap-2" accessibilityLabel={`${t().text}, ${STATUS_WORD[t().status]}`}>
            <View class="w-[14px] items-center">
              <If
                when={t().status === "completed"}
                else={
                  <If when={t().status === "in_progress"} else={<Icon name="circle" size={11} tint={tint("faint")} />}>
                    <If when={props.spin} else={<Icon name="circle-half" size={11} tint={tint("primary")} />}>
                      <Spinner size={10} />
                    </If>
                  </If>
                }
              >
                <Icon name="check" size={11} weight={2} tint={tint("success")} />
              </If>
            </View>
            <Text
              class={`shrink text-[12px] leading-[17px] ${t().status === "completed" ? "text-faint line-through" : t().status === "in_progress" ? "font-medium text-foreground" : "text-muted-foreground"}`}
              style={{ numberOfLines: 1 }}
              tooltip={tip(t().text)}
            >
              {todoText(t())}
            </Text>
          </View>
        )}
      </Each>
    </View>
  );
}

/** The list pins while a turn runs, and after it until the next message when written in it; the
 * core drops a finished list once a later message was sent. */
export function todoStripShown(a: Pick<Agent, "state" | "todos">): boolean {
  const t = a.todos;
  if (!t || !t.total) return false;
  return a.state === "working" || a.state === "starting" || a.state === "blocked" || t.current;
}

/** Opened strips, by agent: each keeps its own. */
const openStrips = signal<Record<string, boolean>>({});

/** On the composer's top edge: what the agent works on now and how far down its list it is;
 * opened, the whole list (at most about six lines, then it scrolls) and a way to its row. */
export function TodoStrip(props: { agent: Agent }) {
  const todos = () => props.agent.todos!;
  const open = () => !!openStrips()[props.agent.id];
  const allDone = () => todos().done === todos().total;
  const now = () => todoNow(todos().items);
  const line = () => (allDone() ? "All done" : now() ? todoText(now()!) : "");
  const count = () => `${todos().done}/${todos().total}`;
  return (
    <View class="border-b border-line bg-well" role="group" accessibilityLabel="The agent's to-dos">
      <BaseButton
        onPress={() => openStrips.set({ ...openStrips(), [props.agent.id]: !open() })}
        accessibilityLabel={`To-dos, ${count()} done${line() ? `, ${line()}` : ""}${todos().stale ? ", interrupted" : ""}`}
        accessibilityState={{ expanded: open() }}
        class="h-[30px] flex-row items-center gap-2 pl-3.5 pr-2 hover:bg-hover focus-visible:outline-2 focus-visible:outline-ring"
      >
        <View class="w-[14px] items-center">
          {/* The running strip above already spins: the list's own mark stays still. */}
          <If when={!allDone()} else={<Icon name="check" size={11} weight={2} tint={tint("success")} />}>
            <Icon name="list" size={12} tint={tint("muted-foreground")} />
          </If>
        </View>
        <Text class="text-[12px] font-medium text-foreground">To-dos</Text>
        <Text class="min-w-0 flex-1 text-[12px] text-muted-foreground" style={{ numberOfLines: 1 }} tooltip={tip(now()?.text)} accessibilityLiveRegion="polite">
          {line()}
        </Text>
        <If when={todos().stale}>
          <Text class="text-[11px] text-faint" tooltip={tip("Its last change was interrupted: the list may be behind")}>Interrupted</Text>
        </If>
        <Text class="text-[12px] text-faint" style={{ fontVariant: ["tabular-nums"] }}>
          {count()}
        </Text>
        <Icon name={open() ? "chevron-down" : "chevron-up"} size={10} tint={tint("muted-foreground")} />
      </BaseButton>
      <If when={open()}>
        <View class="pb-1.5 pl-3.5 pr-2">
          <Scroll wheelLineHeight={WHEEL_LINE} class="max-h-[124px]">
            <TodoChecklist items={todos().items} />
          </Scroll>
          <View class="flex-row justify-end">
            <Button label="Show in Chat" size="small" onPress={() => void goToItem(props.agent.id, todos().toolId)} />
          </View>
        </View>
      </If>
    </View>
  );
}
