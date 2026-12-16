// One agent: a toolbar in the title bar, then chat or terminal over the same live CLI.
import { createMotion, effect, Text, View } from "nsh";
import { Menu } from "nsh/desktop";
import { shortPath } from "../lib/format";
import { agentById, interrupt, isScrolled, isSidebarShown, setViewMode, toggleSidebar, viewModeOf } from "../store";
import { IconButton } from "../ui/Button";
import { ProviderMark } from "../ui/Icon";
import { dur, reduced, settle } from "../ui/motion";
import { Segmented } from "../ui/Segmented";
import { isQuiet, StatePill } from "../ui/Status";
import { ChatView, COLUMN } from "./ChatView";
import { Composer, EndedBar, PromptCard } from "./Composer";
import { agentMenu } from "./actions";
import { TerminalPane } from "./TerminalPane";

function Toolbar(props: { id: string }) {
  const a = () => agentById(props.id);
  const chat = () => viewModeOf(props.id) === "chat";
  return (
    <View
      desktop={{ windowDrag: true }}
      class={`h-[52px] flex-row items-center gap-3 border-b bg-background pr-3 transition-colors duration-150 ${!isSidebarShown() ? "pl-[84px]" : "pl-3"} ${chat() && !isScrolled(props.id) ? "border-transparent" : "border-line"}`}
    >
      <IconButton icon="sidebar" label={isSidebarShown() ? "Hide Sidebar" : "Show Sidebar"} shortcut="⌃⌘S" tone="muted" onPress={toggleSidebar} />
      <ProviderMark provider={a()?.provider ?? "shell"} size={22} />
      <View class="min-w-0 flex-1">
        <Text class="text-[13px] font-semibold text-foreground" style={{ numberOfLines: 1 }}>
          {a()?.title ?? ""}
        </Text>
        <Text class="text-[11px] text-muted-foreground" style={{ numberOfLines: 1 }}>
          {`${a()?.providerLabel ?? ""} · ${shortPath(a()?.cwd ?? "")}`}
        </Text>
      </View>
      <If when={a() && !isQuiet(a()!.state, a()!.unread)}>
        <StatePill state={a()?.state ?? "idle"} unread={a()?.unread} />
      </If>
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
        <IconButton icon="stop" label="Interrupt" shortcut="⌘." tone="muted" onPress={() => interrupt(props.id)} />
      </If>
      <IconButton
        icon="more"
        label="More"
        tone="muted"
        onPress={() => {
          const agent = a();
          if (agent) Menu.popup(agentMenu(agent));
        }}
      />
    </View>
  );
}

/** The content cross-fades when the view switches between chat and terminal. */
function Body(props: { id: string }) {
  const m = createMotion();
  let last: string | undefined;
  effect(() => {
    const mode = viewModeOf(props.id);
    if (last !== undefined && last !== mode && !reduced()) m.play({ keyframes: { opacity: [0.2, 1], scale: [0.995, 1] }, duration: dur.fast, easing: settle });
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
      <View class={`${COLUMN} gap-2.5 pb-4 pt-1`}>
        <If when={a()?.state === "blocked"}>
          <PromptCard agent={a()!} card={a()?.prompt} />
        </If>
        {a()?.state === "ended" ? <EndedBar agent={a()!} /> : <Composer agent={a()!} dimmed={a()?.state === "blocked"} />}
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
