// Empty state, command palette and toasts.
import { createMotion, effect, Text, View } from "nsh";
import { Command, Dialog, type CommandEntry } from "nsh/base";
import {
  agentById,
  agents,
  dismissToast,
  interrupt,
  isPaletteOpen,
  select,
  selected,
  setArchiveOpen,
  setNewAgentOpen,
  setPaletteOpen,
  setViewMode,
  toastList,
  viewModeOf,
} from "../store";
import { Button, Kbd } from "../ui/Button";
import { Icon, ProviderGlyph, type IconName } from "../ui/Icon";
import { dur, reduced, settle } from "../ui/motion";
import { tint } from "../ui/theme";
import { confirmArchive } from "./actions";

export function EmptyState() {
  const m = createMotion(reduced() ? undefined : { initial: { opacity: 0, translateY: 8 } });
  if (!reduced()) m.play({ keyframes: { opacity: [0, 1], translateY: [8, 0] }, duration: dur.slower, easing: settle });
  return (
    <View class="flex-1 bg-background">
      <View class="h-[52px]" desktop={{ windowDrag: true }} />
      <View class="flex-1 items-center justify-center gap-5 pb-16" style={m.style}>
        <View class="flex-row gap-2">
          <ProviderGlyph provider="claude" size={26} active />
          <ProviderGlyph provider="codex" size={26} active />
          <ProviderGlyph provider="pi" size={26} active />
        </View>
        <View class="items-center gap-1.5">
          <Text class="text-[20px] font-semibold text-foreground">Your agents, one window</Text>
          <Text class="max-w-[380px] text-center text-[13px] leading-[19px] text-muted-foreground">
            Run Claude Code, Codex or Pi as real CLIs. Read them as a chat, drop into the terminal at any moment.
          </Text>
        </View>
        <Button label="New Agent" icon="plus" variant="prominent" size="large" onPress={() => setNewAgentOpen(true)} />
        <View class="flex-row items-center gap-4 pt-2">
          <View class="flex-row items-center gap-1.5">
            <Kbd>⌘K</Kbd>
            <Text class="text-[11px] text-muted-foreground">Command palette</Text>
          </View>
          <View class="flex-row items-center gap-1.5">
            <Kbd>⌘J</Kbd>
            <Text class="text-[11px] text-muted-foreground">Chat ⇄ Terminal</Text>
          </View>
        </View>
      </View>
    </View>
  );
}

export function CommandPalette() {
  const items = () => {
    const a = selected();
    const list: { id: string; label: string; group: string; shortcut?: string; keywords?: string[] }[] = [
      { id: "new", label: "New Agent…", group: "Actions", shortcut: "mod+n" },
      { id: "archived", label: "Archived Sessions…", group: "Actions", shortcut: "mod+shift+a" },
    ];
    if (a) {
      list.push({ id: "toggle", label: viewModeOf(a.id) === "chat" ? "Show Terminal" : "Show Chat", group: "Actions", shortcut: "mod+j" });
      if (a.state === "working") list.push({ id: "interrupt", label: "Interrupt", group: "Actions", shortcut: "mod+." });
      list.push({ id: "archive", label: `Archive “${a.title}”…`, group: "Actions" });
    }
    for (const x of agents()) list.push({ id: `go:${x.id}`, label: x.title, group: "Agents", keywords: [x.project, x.providerLabel] });
    return list;
  };
  const run = (id: string) => {
    setPaletteOpen(false);
    const a = selected();
    if (id === "new") setNewAgentOpen(true);
    else if (id === "archived") setArchiveOpen(true);
    else if (id === "toggle" && a) setViewMode(a.id, viewModeOf(a.id) === "chat" ? "terminal" : "chat");
    else if (id === "interrupt" && a) interrupt(a.id);
    else if (id === "archive" && a) confirmArchive(a.id, a.title, a.state !== "ended");
    else if (id.startsWith("go:")) select(id.slice(3));
  };
  return (
    <Dialog
      open={isPaletteOpen()}
      onOpenChange={(e) => setPaletteOpen(e.open)}
      closeOnEscape
      accessibilityLabel="Command palette"
      animation="fade"
      backdropClass="bg-transparent"
      class="mx-auto mt-[14%] w-[560px] max-w-full overflow-hidden rounded-[14px] border border-border bg-transparent shadow-2xl"
    >
      {/* Frosted like Spotlight: a material behind a translucent fill (a Dialog takes no macos props). */}
      <View class="overflow-hidden rounded-[13px] bg-popover-glass" macos={{ backdrop: { material: "popover", blending: "withinWindow" } }}>
        <Command
          items={items()}
          autoFocus
          placeholder="Search agents and actions"
          onSelect={({ id }) => run(id)}
          onCancel={() => setPaletteOpen(false)}
          class="max-h-[420px]"
          searchBarClass="h-[46px] flex-row items-center gap-2 border-b border-line px-4"
          searchClass="flex-1 text-[15px] text-foreground"
          searchPrefix={<Icon name="search" size={16} tint={tint("muted-foreground")} />}
          listClass="p-1.5"
          itemClass="group rounded-[6px] px-2.5 py-[6px] focus:bg-primary"
          renderItem={(e) => <PaletteRow entry={e} />}
          groupClass="px-3 pt-2 pb-1 text-[11px] font-semibold text-muted-foreground"
          empty={<Text class="p-4 text-center text-[13px] text-muted-foreground">No results</Text>}
        />
      </View>
    </Dialog>
  );
}

const ACTION_ICONS: Record<string, IconName> = { new: "plus", archived: "tray", toggle: "terminal", interrupt: "stop", archive: "archive" };

/** One palette row: an agent's mark and project, or an action's icon, and its shortcut. */
function PaletteRow(props: { entry: CommandEntry }) {
  const agentId = props.entry.id.startsWith("go:") ? props.entry.id.slice(3) : undefined;
  const a = () => (agentId ? agentById(agentId) : undefined);
  return (
    <View class="flex-1 flex-row items-center gap-2.5">
      {agentId ? (
        <ProviderGlyph provider={a()?.provider ?? "shell"} size={14} active />
      ) : (
        <View class="h-[16px] w-[16px] items-center justify-center">
          {/* Canvas icons take one tint: a white copy shows on the highlighted row. */}
          <View class="absolute group-focus:opacity-0">
            <Icon name={ACTION_ICONS[props.entry.id] ?? "command"} size={14} tint={tint("muted-foreground")} />
          </View>
          <View class="absolute opacity-0 group-focus:opacity-100">
            <Icon name={ACTION_ICONS[props.entry.id] ?? "command"} size={14} tint={tint("primary-foreground")} />
          </View>
        </View>
      )}
      <Text class="shrink text-[13px] text-foreground group-focus:text-primary-foreground" style={{ numberOfLines: 1 }}>
        {props.entry.label}
      </Text>
      <If when={a()}>
        <Text class="shrink text-[12px] text-muted-foreground group-focus:text-primary-foreground/80" style={{ numberOfLines: 1 }}>
          {`${a()?.providerLabel} · ${a()?.project}`}
        </Text>
      </If>
      <View class="flex-1" />
      <If when={props.entry.shortcutLabel}>
        <Text class="text-[12px] text-muted-foreground group-focus:text-primary-foreground/80">{props.entry.shortcutLabel ?? ""}</Text>
      </If>
    </View>
  );
}

function ToastView(props: { id: number; title: string; tone: "info" | "error"; leaving?: boolean }) {
  const m = createMotion(reduced() ? undefined : { initial: { opacity: 0, translateY: 12 } });
  if (!reduced()) m.play({ keyframes: { opacity: [0, 1], translateY: [12, 0] }, duration: dur.slow, easing: settle });
  effect(() => {
    if (props.leaving) m.play({ keyframes: { opacity: [1, 0], translateY: [0, 6] }, duration: reduced() ? 0 : dur.fast, easing: "easeIn" });
  });
  return (
    <View
      style={m.style}
      role="alert"
      class="flex-row items-center gap-2.5 rounded-[10px] border border-border bg-popover-glass px-3.5 py-2.5 shadow-xl"
      macos={{ backdrop: { material: "hudWindow", blending: "withinWindow" } }}
    >
      <Icon name={props.tone === "error" ? "warning" : "check"} size={15} tint={props.tone === "error" ? tint("destructive") : tint("success")} />
      <Text class="max-w-[420px] text-[12px] text-foreground" style={{ numberOfLines: 3 }}>
        {props.title}
      </Text>
      <View role="button" focusable accessibilityLabel="Dismiss" onPress={() => dismissToast(props.id)} class="rounded-[5px] p-0.5 hover:bg-hover focus-visible:outline-2 focus-visible:outline-ring">
        <Icon name="close" size={12} tint={tint("muted-foreground")} />
      </View>
    </View>
  );
}

export function Toasts() {
  return (
    <View class="absolute bottom-24 left-0 right-0 items-center gap-2" style={{ pointerEvents: "box-none" }}>
      <Each of={toastList()} key={(t) => t.id}>
        {(t) => <ToastView id={t().id} title={t().title} tone={t().tone} leaving={t().leaving} />}
      </Each>
    </View>
  );
}
