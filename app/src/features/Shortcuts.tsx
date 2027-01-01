// Help ▸ Keyboard Shortcuts: every shortcut ADE has, grouped the way the menus are.
import { keymap, Scroll, signal, Text, View } from "nsh";
import { WHEEL_LINE } from "../ui/motion";
import { Dialog } from "nsh/base";
import { Button, Kbd } from "../ui/Button";
import { keyLabel } from "../lib/commands";
import { dialogSurface } from "../ui/glass";
import { openSettings } from "../store";

const open = signal(false);
export const isShortcutsOpen = () => open();
export const setShortcutsOpen = (v: boolean) => open.set(v);

/** The rows, with each changeable command's key as it is now (Settings ▸ Shortcuts). */
const k = (id: string) => keyLabel(id) || "—";
/** Only what has a key: a command the user left without one isn't listed (Settings ▸ Shortcuts has them all). */
const groups = (): { title: string; rows: [string, string][] }[] =>
  allGroups()
    .map((g) => ({ ...g, rows: g.rows.filter(([, key]) => key.replace(/[—\s/]/g, "") !== "") }))
    .filter((g) => g.rows.length);
const allGroups = (): { title: string; rows: [string, string][] }[] => [
  {
    title: "General",
    rows: [
      ["New agent", k("newAgent")],
      ["New scratch agent (no project)", k("newScratch")],
      ["Command palette", k("palette")],
      ["Settings", k("settings")],
      ["Archived sessions", k("archived")],
      ["Usage", k("usage")],
      ["Show or hide the sidebar", k("sidebar")],
      ["Keyboard shortcuts", k("shortcuts")],
    ],
  },
  {
    title: "Agent",
    rows: [
      ["Go to an agent in the sidebar (hold ⌘ to see their numbers)", "⌘1 – ⌘9"],
      ["Back / forward through the agents you opened", `${k("back")}  ${k("forward")}`],
      ["Previous / next agent", `${k("prevAgent")}  ${k("nextAgent")}`],
      ["Move through the sidebar", "↑  ↓"],
      ["Your previous / next message", "⌃⌘↑ / ⌃⌘↓"],
      ["Mention a file", "@"],
      ["Open a file link in your editor", "⌘-click"],
      ["Recall an earlier message", "↑ in an empty field"],
      ["Go to the message field", k("focusComposer")],
      ["Pin or unpin", k("pin")],
      ["Interrupt", k("interrupt")],
      ["Next mode (all but Codex)", k("cycleMode")],
      ["Reveal in Finder", k("reveal")],
      ["Open in editor", k("openEditor")],
      ["Archive", k("archive")],
      ["Undo archive", "⌘Z"],
      ["Show or hide changes", k("changes")],
      ["Show or hide the browser", k("browser")],
      ["Show or hide Shepherd's work", k("work")],
      ["Show or hide the architecture", k("arch")],
    ],
  },
  {
    title: "Chat",
    rows: [
      ["Send", "↩"],
      ["New line", "⇧↩"],
      ["Chat / terminal", `${k("chat")}  ${k("terminal")}`],
      ["Switch view", k("switchView")],
      ["Jump to latest", "⌘↓"],
      ["Find in chat", k("find")],
      ["Next / previous match", `${k("findNext")}  ${k("findPrev")}`],
      ["Answer a question (with the message field empty, or no field focused)", "1 – 9"],
    ],
  },
];

function Group(props: { item: () => ReturnType<typeof groups>[number] }) {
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
      class={`mx-auto mt-[8%] max-h-[80%] w-[420px] max-w-full gap-3 overflow-hidden p-4 ${dialogSurface()}`}
    >
      <Text role="header" class="text-[15px] font-semibold text-foreground">
        Keyboard Shortcuts
      </Text>
      <View class="-mt-1 flex-row items-center gap-1">
        <Text class="text-[12px] text-muted-foreground">Change them in</Text>
        <View
          role="link"
          focusable
          accessibilityLabel="Open Settings ▸ Shortcuts"
          onPress={() => {
            open.set(false);
            openSettings("shortcuts");
          }}
          class="rounded-[4px] focus-visible:outline-2 focus-visible:outline-ring"
        >
          <Text class="text-[12px] text-primary">Settings ▸ Shortcuts</Text>
        </View>
      </View>
      <Scroll wheelLineHeight={WHEEL_LINE} class="min-h-0 shrink" contentClass="gap-4 pb-1">
        <Each of={groups()} key="index">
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
