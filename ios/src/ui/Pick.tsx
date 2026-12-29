// Picking one of a few things, the same everywhere: rows with a glyph, a name and a plain line under
// it, a blue check on the one that holds. A sheet from the bottom on a phone, a popover at its button
// on an iPad, and a page of New Agent's own sheet. A long list has a field to narrow it.
import { computed, Scroll, signal, Text, View } from "nsh";
import { Input, Popover, Sheet } from "nsh/base";
import type { JSX } from "nsh";
import type { Option } from "../lib/controls";
import { Icon } from "./Icon";
import { wide } from "./layout";
import { tint } from "./theme";

const LONG = 12;

export function PickList(props: { options: Option[]; value?: string; onPick: (id: string) => void; footer?: JSX.Element; empty?: string; disabled?: boolean }) {
  const query = signal("");
  const shown = computed(() => {
    const q = query().trim().toLowerCase();
    return q ? props.options.filter((o) => `${o.label} ${o.id} ${o.group ?? ""}`.toLowerCase().includes(q)) : props.options;
  });
  const icons = () => props.options.some((o) => o.icon);
  /** A group's name over its first row, when there is more than one group. */
  const heads = computed(() => new Set(props.options.map((o) => o.group ?? "")).size > 1);
  const head = (i: number) => (heads() && shown()[i]?.group && shown()[i].group !== shown()[i - 1]?.group ? shown()[i].group : undefined);
  return (
    <View class="shrink">
      <If when={props.options.length > LONG}>
        <View class="mx-3 mb-1 h-[36px] flex-row items-center gap-2 rounded-[10px] bg-secondary px-2.5">
          <Icon name="search" size={16} tint={tint("faint")} />
          <Input accessibilityLabel="Filter" placeholder="Search" autoCorrect={false} autoCapitalize="none" value={query()} onChange={(e) => query.set(e.value)} class="h-[36px] min-w-0 flex-1 text-[16px] text-foreground" />
        </View>
      </If>
      <Scroll class="shrink" contentClass="px-1.5 pb-2" keyboardShouldPersistTaps="handled">
        <Each of={shown()} key={(o) => o.id}>
          {(o, i) => (
            <View>
              <If when={head(i())}>
                <Text role="header" class="px-3 pb-1 pt-3 text-[13px] font-medium text-faint">{head(i())}</Text>
              </If>
              <View
                role="button"
                accessibilityLabel={o().label}
                accessibilityState={{ selected: props.value === o().id, disabled: !!props.disabled }}
                onPress={() => !props.disabled && props.onPick(o().id)}
                class={`min-h-[48px] flex-row items-center gap-3 rounded-[10px] px-3 py-2 active:bg-pressed ${props.disabled ? "opacity-50" : ""}`}
              >
                {/* (One without a glyph lines up with those that have one.) */}
                <If when={icons()}>
                  <View class="w-[22px] items-center">
                    <If when={o().icon}>
                      <Icon name={o().icon!} size={19} tint={tint(props.value === o().id ? "primary" : "muted-foreground")} />
                    </If>
                  </View>
                </If>
                <View class="min-w-0 flex-1">
                  <Text class="text-[16px] leading-[21px] text-foreground" style={{ numberOfLines: 2 }}>{o().label}</Text>
                  <If when={o().note}>
                    <Text class="text-[13px] leading-[17px] text-muted-foreground">{o().note}</Text>
                  </If>
                </View>
                <If when={props.value === o().id}>
                  <Icon name="check" size={18} weight={2} tint={tint("primary")} />
                </If>
              </View>
            </View>
          )}
        </Each>
        <If when={!shown().length}>
          <Text class="px-3 py-4 text-[15px] text-muted-foreground">{query().trim() ? `Nothing named “${query().trim()}”.` : (props.empty ?? "Nothing to choose from.")}</Text>
        </If>
        {props.footer}
      </Scroll>
    </View>
  );
}

/** A quiet line at a list's end: what a choice does beyond this agent, or why it can't be made now. */
export const PickNote = (props: { text: string }) => <Text class="px-3 pb-1 pt-2 text-[13px] leading-[17px] text-muted-foreground">{props.text}</Text>;

/** The button and the list it opens. */
export function Pick(props: { title: string; label: string; button: JSX.Element; options: Option[]; value?: string; onPick: (id: string) => void; onOpen?: () => void; footer?: JSX.Element; empty?: string; disabled?: boolean; class?: string }) {
  const open = signal(false);
  const show = () => {
    props.onOpen?.();
    open.set(true);
  };
  const pick = (id: string) => {
    open.set(false);
    if (id !== props.value) props.onPick(id);
  };
  const list = () => <PickList options={props.options} value={props.value} onPick={pick} footer={props.footer} empty={props.empty} disabled={props.disabled} />;
  const button = (onPress?: () => void) => (
    <View role="button" accessibilityLabel={props.label} accessibilityState={{ expanded: open() }} onPress={onPress} class={`min-h-[36px] flex-row items-center rounded-[10px] px-2 active:bg-pressed ${props.class ?? ""}`}>
      {props.button}
    </View>
  );
  return (
    <If when={wide()} else={
      <>
        {button(show)}
        <Sheet
          open={open()}
          onOpenChange={(e) => !e.open && open.set(false)}
          accessibilityLabel={props.title}
          closeOnSwipe
          grabber
          grabberClass="h-[18px] items-center justify-center"
          grabberContent={<View class="h-[5px] w-[36px] rounded-full bg-border" />}
          popupClass="max-h-[70%] rounded-t-[20px] bg-popover pb-[env(safe-area-inset-bottom)]"
          backdropClass="bg-scrim"
        >
          <Text role="header" class="px-5 pb-2 text-[17px] font-semibold text-foreground">{props.title}</Text>
          {list()}
        </Sheet>
      </>
    }>
      <Popover
        open={open()}
        onOpenChange={(e) => (e.open ? show() : open.set(false))}
        placement="top"
        align="start"
        offset={8}
        popupClass="max-h-[460px] w-[320px] rounded-[14px] border border-border bg-popover pt-2 shadow-xl"
        trigger={button()}
      >
        <Text role="header" class="px-4 pb-1 pt-1 text-[13px] font-medium text-faint">{props.title}</Text>
        {list()}
      </Popover>
    </If>
  );
}
