// Help ▸ Keyboard Shortcuts: every shortcut ADE has, grouped the way the menus are.
import { keymap, Scroll, signal, Text, View } from "nsh";
import { Dialog } from "nsh/base";
import { Button, Kbd } from "../ui/Button";

const open = signal(false);
export const isShortcutsOpen = () => open();
export const setShortcutsOpen = (v: boolean) => open.set(v);

const GROUPS: { title: string; rows: [string, string][] }[] = [
  {
    title: "General",
    rows: [
      ["New agent", "⌘N"],
      ["New scratch agent (no project)", "⌥⌘N"],
      ["Command palette", "⌘K"],
      ["Settings", "⌘,"],
      ["Archived sessions", "⇧⌘A"],
      ["Usage", "⌘U"],
      ["Show or hide the sidebar", "⌃⌘S"],
      ["Keyboard shortcuts", "⌘/"],
    ],
  },
  {
    title: "Agent",
    rows: [
      ["Previous / next agent", "⌥⌘↑  ⌥⌘↓"],
      ["Move through the sidebar", "↑  ↓"],
      ["Your previous / next message", "⌃⌘↑ / ⌃⌘↓"],
      ["Mention a file", "@"],
      ["Recall an earlier message", "↑ in an empty field"],
      ["Start several agents on one message", "⇧-click harnesses"],
      ["Go to the message field", "⌘L"],
      ["Interrupt", "⌘."],
      ["Reveal in Finder", "⇧⌘R"],
      ["Open in editor", "⇧⌘O"],
      ["Archive", "⌘⌫"],
      ["Undo archive", "⌘Z"],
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
      ["Find in chat", "⌘F"],
      ["Next / previous match", "⌘G  ⇧⌘G"],
      ["Answer a question", "1 – 9"],
    ],
  },
];

function Group(props: { item: () => (typeof GROUPS)[number] }) {
  return (
    <View class="gap-1">
      <Text role="header" class="px-1 text-[13px] font-semibold text-foreground">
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
  // Done is the default button: Return closes the sheet as Escape does.
  keymap.bind({ enter: () => open() && open.set(false) }, { when: "notEditing" });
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
      <Scroll class="min-h-0 shrink" contentClass="gap-4 pb-1">
        <Each of={GROUPS} key="index">
          {(g) => <Group item={g} />}
        </Each>
      </Scroll>
      <View class="-mx-4 h-px bg-line" />
      <View class="flex-row justify-end">
        <Button label="Done" variant="prominent" onPress={() => open.set(false)} />
      </View>
    </Dialog>
  );
}
