// One agent: a toolbar in the title bar, then chat or terminal over the same live CLI.
import { createMotion, effect, Text, View } from "nsh";
import { Menu, MenuItem, MenuSeparator, AlertDialog } from "nsh/base";
import { shortPath } from "../lib/format";
import { agentById, archiveAgent, interrupt, renameAgent, resumeAgent, revealInFinder, setViewMode, stopAgent, viewModeOf } from "../store";
import { IconButton } from "../ui/Button";
import { Icon, ProviderMark } from "../ui/Icon";
import { dur, reduced, settle } from "../ui/motion";
import { Segmented } from "../ui/Segmented";
import { StatePill } from "../ui/Status";
import { tint } from "../ui/theme";
import { ChatView } from "./ChatView";
import { Composer, EndedBar, PromptCard } from "./Composer";
import { TerminalPane } from "./TerminalPane";

async function rename(id: string, current: string) {
  const r = await AlertDialog.show({
    title: "Rename session",
    input: { defaultValue: current, placeholder: "Session name", selectTextOnFocus: true },
    actions: [
      { id: "cancel", label: "Cancel", role: "cancel" },
      { id: "rename", label: "Rename" },
    ],
  });
  if (r.action === "rename" && typeof r.value === "string") renameAgent(id, r.value);
}

export async function confirmArchive(id: string, title: string, live: boolean) {
  const r = await AlertDialog.show({
    title: `Archive “${title}”?`,
    description: live ? "The CLI is still running. Archiving stops it; you can resume the conversation later from the archive." : "You can resume the conversation later from the archive.",
    actions: [
      { id: "cancel", label: "Cancel", role: "cancel" },
      { id: "archive", label: "Archive", role: "destructive" },
    ],
  });
  if (r.action === "archive") archiveAgent(id);
}

function MoreMenu(props: { id: string }) {
  const a = () => agentById(props.id);
  return (
    <Menu
      placement="bottom"
      align="end"
      popupClass="min-w-[220px] rounded-[10px] border border-border bg-popover p-1 shadow-xl"
      popupMacos={{ backdrop: { material: "menu", blending: "behindWindow" } }}
      popupStartingStyle={{ opacity: 0, transform: [{ scale: 0.97 }, { translateY: -4 }] }}
      popupEndingStyle={{ opacity: 0, transform: [{ scale: 0.98 }] }}
      trigger={<IconButton icon="more" label="More actions" onPress={() => {}} />}
    >
      <MenuItem onSelect={() => rename(props.id, a()?.title ?? "")} class="flex-row items-center gap-2 rounded-[6px] px-2 py-[5px] focus:bg-primary hover:bg-primary group">
        <Icon name="pencil" size={14} tint={tint("muted-foreground")} />
        <Text class="text-[13px] text-foreground group-hover:text-primary-foreground group-focus:text-primary-foreground">Rename…</Text>
      </MenuItem>
      <MenuItem onSelect={() => revealInFinder(a()?.cwd ?? "")} class="flex-row items-center gap-2 rounded-[6px] px-2 py-[5px] focus:bg-primary hover:bg-primary group">
        <Icon name="reveal" size={14} tint={tint("muted-foreground")} />
        <Text class="text-[13px] text-foreground group-hover:text-primary-foreground group-focus:text-primary-foreground">Reveal in Finder</Text>
      </MenuItem>
      <MenuSeparator class="my-1 h-px bg-line" />
      <If
        when={a()?.state === "ended"}
        else={
          <MenuItem onSelect={() => stopAgent(props.id)} class="flex-row items-center gap-2 rounded-[6px] px-2 py-[5px] focus:bg-primary hover:bg-primary group">
            <Icon name="stop" size={14} tint={tint("muted-foreground")} />
            <Text class="text-[13px] text-foreground group-hover:text-primary-foreground group-focus:text-primary-foreground">Stop CLI</Text>
          </MenuItem>
        }
      >
        <MenuItem onSelect={() => resumeAgent(props.id)} class="flex-row items-center gap-2 rounded-[6px] px-2 py-[5px] focus:bg-primary hover:bg-primary group">
          <Icon name="play" size={14} tint={tint("muted-foreground")} />
          <Text class="text-[13px] text-foreground group-hover:text-primary-foreground group-focus:text-primary-foreground">Resume</Text>
        </MenuItem>
      </If>
      <MenuItem
        destructive
        onSelect={() => confirmArchive(props.id, a()?.title ?? "", a()?.state !== "ended")}
        class="flex-row items-center gap-2 rounded-[6px] px-2 py-[5px] focus:bg-destructive hover:bg-destructive group"
      >
        <Icon name="archive" size={14} tint={tint("destructive")} />
        <Text class="text-[13px] text-destructive group-hover:text-primary-foreground group-focus:text-primary-foreground">Archive…</Text>
      </MenuItem>
    </Menu>
  );
}

function Toolbar(props: { id: string }) {
  const a = () => agentById(props.id);
  return (
    <View class="h-[52px] flex-row items-center gap-3 border-b border-line bg-toolbar px-4" macos={{ backdrop: { material: "titlebar", blending: "withinWindow" } }}>
      <ProviderMark provider={a()?.provider ?? "shell"} size={22} />
      <View class="min-w-0 flex-1">
        <Text class="text-[13.5px] font-semibold text-foreground" style={{ numberOfLines: 1 }}>
          {a()?.title ?? ""}
        </Text>
        <Text class="text-[11.5px] text-muted-foreground" style={{ numberOfLines: 1 }}>
          {`${a()?.providerLabel ?? ""} · ${shortPath(a()?.cwd ?? "")}`}
        </Text>
      </View>
      <StatePill state={a()?.state ?? "idle"} unread={a()?.unread} />
      <If when={a()?.provider !== "shell"}>
        <Segmented
          label="View"
          value={viewModeOf(props.id)}
          onChange={(v) => setViewMode(props.id, v)}
          options={[
            { value: "chat", label: "Chat", icon: "chat" },
            { value: "terminal", label: "Terminal", icon: "terminal" },
          ]}
        />
      </If>
      <If when={a()?.state === "working"}>
        <IconButton icon="stop" label="Interrupt (⌘.)" onPress={() => interrupt(props.id)} />
      </If>
      <MoreMenu id={props.id} />
    </View>
  );
}

/** The content cross-fades when the view switches between chat and terminal. */
function Body(props: { id: string }) {
  const m = createMotion();
  let last: string | undefined;
  effect(() => {
    const mode = viewModeOf(props.id);
    if (last !== undefined && last !== mode && !reduced()) m.play({ keyframes: { opacity: [0.2, 1], scale: [0.995, 1] }, duration: dur.base, easing: settle });
    last = mode;
  });
  return (
    <View class="flex-1" style={m.style}>
      {viewModeOf(props.id) === "terminal" ? <TerminalPane agentId={props.id} /> : <ChatBody id={props.id} />}
    </View>
  );
}

function ChatBody(props: { id: string }) {
  const a = () => agentById(props.id);
  return (
    <View class="flex-1">
      <ChatView agentId={props.id} />
      <View class="gap-2.5 px-6 pb-4 pt-1">
        <If when={a()?.state === "blocked"}>
          <PromptCard agent={a()!} card={a()?.prompt} />
        </If>
        {a()?.state === "ended" ? <EndedBar agent={a()!} /> : <Composer agent={a()!} />}
      </View>
    </View>
  );
}

export function AgentView(props: { id: string }) {
  return (
    <View class="flex-1 bg-background">
      <Toolbar id={props.id} />
      <Body id={props.id} />
    </View>
  );
}
