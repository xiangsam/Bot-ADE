// Help ▸ Keyboard Shortcuts: every shortcut ADE has, grouped the way the menus are.
import { Scroll, signal, Text, View } from "nsh";
import { Dialog } from "nsh/base";
import { Kbd } from "../ui/Button";

const open = signal(false);
export const isShortcutsOpen = () => open();
export const setShortcutsOpen = (v: boolean) => open.set(v);

const GROUPS: { title: string; rows: [string, string][] }[] = [
  {
    title: "General",
    rows: [
      ["New agent", "⌘N"],
      ["Command palette", "⌘K"],
      ["Archived sessions", "⇧⌘A"],
      ["Show or hide the sidebar", "⌃⌘S"],
      ["Keyboard shortcuts", "⌘/"],
    ],
  },
  {
    title: "Agent",
    rows: [
      ["Previous / next agent", "⌥⌘↑  ⌥⌘↓"],
      ["Move through the sidebar", "↑  ↓"],
      ["Go to the message field", "⌘L"],
      ["Interrupt", "⌘."],
      ["Reveal in Finder", "⇧⌘R"],
      ["Open in editor", "⇧⌘O"],
      ["Archive", "⌘⌫"],
    ],
  },
  {
    title: "Chat",
    rows: [
      ["Send", "↩"],
      ["New line", "⇧↩"],
      ["Chat / terminal", "⌘1  ⌘2"],
      ["Switch view", "⌘J"],
      ["Jump to latest", "⌘↓"],
      ["Answer a question", "1 – 9"],
    ],
  },
];

function Group(props: { item: () => (typeof GROUPS)[number] }) {
  return (
    <View class="gap-1">
      <Text role="header" class="px-1 text-[11px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">
        {props.item().title}
      </Text>
      <View class="overflow-hidden rounded-[10px] border border-border bg-card">
        <Each of={props.item().rows} key="index">
          {(row, i) => (
            <View class={`flex-row items-center px-3 py-[7px] ${i() > 0 ? "border-t border-line" : ""}`} accessible accessibilityLabel={`${row()[0]}, ${row()[1]}`}>
              <Text class="flex-1 text-[13px] text-foreground">{row()[0]}</Text>
              <View class="flex-row gap-1">
                <Each of={row()[1].split("  ")} key="index">
                  {(k) => <Kbd>{k()}</Kbd>}
                </Each>
              </View>
            </View>
          )}
        </Each>
      </View>
    </View>
  );
}

export function ShortcutsDialog() {
  return (
    <Dialog
      open={open()}
      onOpenChange={(e) => open.set(e.open)}
      closeOnEscape
      accessibilityLabel="Keyboard shortcuts"
      animation="fade"
      backdropClass="bg-transparent"
      class="mx-auto mt-[8%] max-h-[80%] w-[420px] max-w-full gap-3 overflow-hidden rounded-[14px] border border-border bg-popover p-4 shadow-2xl"
    >
      <Text role="header" class="text-[15px] font-semibold text-foreground">
        Keyboard Shortcuts
      </Text>
      <Scroll class="min-h-0 shrink" contentClass="gap-4">
        <Each of={GROUPS} key="index">
          {(g) => <Group item={g} />}
        </Each>
      </Scroll>
    </Dialog>
  );
}
