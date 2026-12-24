// Home: where the link to the Mac stands, Shepherd's threads (the Inbox, project threads, topics),
// then the agents by machine with one cue each (working, needs you, unread, else the time).
// Pull to refresh fetches everything again, or reconnects at once while offline.
import { Scroll, Text, View } from "nsh";
import { AlertDialog } from "nsh/base";
import { firstLine, listTime, standing } from "../lib/format";
import type { Agent } from "../lib/types";
import { agentGroups, createThread, macName, reconnect, refreshing, status, threads, type ThreadRow } from "../store";
import { Icon, ProviderGlyph, ShepherdAvatar, moodOf, type IconName } from "../ui/Icon";
import { Header, IconButton } from "../ui/kit";
import { Spinner, stateLabel } from "../ui/Status";
import { tint } from "../ui/theme";

export type Nav = { chat(id: string): void; newAgent(): void; settings(): void };

/** One cue at the right, as the Mac's sidebar rows have. */
function Cue(props: { state: Agent["state"]; unread: boolean; activityMs: number }) {
  const working = () => props.state === "working" || props.state === "starting";
  return (
    <View class="min-w-[44px] items-end justify-center">
      <If when={working()}>
        <Spinner size={14} role="info" />
      </If>
      <If when={props.state === "blocked"}>
        <View class="h-[10px] w-[10px] rounded-full bg-warning" />
      </If>
      <If when={props.state === "error"}>
        <View class="h-[10px] w-[10px] rounded-full bg-destructive" />
      </If>
      <If when={props.unread && !working() && props.state !== "blocked" && props.state !== "error"}>
        <View class="h-[10px] w-[10px] rounded-full bg-info" />
      </If>
      <If when={!working() && props.state !== "blocked" && props.state !== "error" && !props.unread}>
        <Text class="text-[13px] text-faint" style={{ fontVariant: ["tabular-nums"] }}>
          {listTime(props.activityMs)}
        </Text>
      </If>
    </View>
  );
}

/** The link to the Mac: a quiet line while online, a banner with Try Again while not. */
export function LinkBanner() {
  const s = () => status();
  const text = () => {
    switch (s().state) {
      case "online":
        return `Connected to ${macName()}`;
      case "connecting":
        return `Connecting to ${macName()}…`;
      case "offline": {
        const secs = s().retryAt ? Math.max(1, Math.round((s().retryAt! - Date.now()) / 1000)) : 0;
        return `Offline${secs ? ` · retrying in ${secs}s` : ""}`;
      }
      case "revoked":
        return "This iPhone was removed from your Mac";
      case "identity_changed":
        return "Your Mac's identity changed";
      case "incompatible":
        return "Update Shepherd";
    }
  };
  const bad = () => s().state !== "online" && s().state !== "connecting";
  return (
    <View accessibilityLabel={`Connection: ${text()}`} class={`mx-4 mt-3 flex-row items-center gap-2.5 rounded-[12px] px-3.5 py-2.5 ${bad() ? "bg-warning-tint" : "bg-well"}`}>
      <If when={s().state === "connecting"}>
        <Spinner size={12} />
      </If>
      <If when={s().state !== "connecting"}>
        <View class={`h-[8px] w-[8px] rounded-full ${s().state === "online" ? "bg-success" : "bg-warning"}`} />
      </If>
      <View class="min-w-0 flex-1">
        <Text class={`text-[14px] font-medium ${bad() ? "text-warning-text" : "text-foreground"}`}>{text()}</Text>
        <If when={bad() && s().error}>
          <Text class="text-[12px] leading-[16px] text-muted-foreground">{s().error}</Text>
        </If>
      </View>
      <If when={s().state === "offline"}>
        <View role="button" accessibilityLabel="Try Again" onPress={() => void reconnect()} class="min-h-[32px] justify-center rounded-full bg-background px-3">
          <Text class="text-[13px] font-semibold text-primary">Try Again</Text>
        </View>
      </If>
    </View>
  );
}

const threadIcon = (t: ThreadRow): IconName => (t.kind === "general" ? "tray" : t.kind === "project" ? "hash" : "chat");
const threadKind = (t: ThreadRow) => (t.kind === "general" ? "Inbox" : t.kind === "project" ? "Project thread" : "Thread");

async function askNewThread(nav: Nav) {
  const r = await AlertDialog.show({
    title: "New Thread",
    description: "A project's name makes that project's thread.",
    input: { defaultValue: "", placeholder: "Thread name" },
    actions: [
      { id: "cancel", label: "Cancel", role: "cancel" },
      { id: "create", label: "Create" },
    ],
  });
  if (r.action !== "create") return;
  const a = await createThread(typeof r.value === "string" ? r.value : "");
  if (a) nav.chat(a.id);
}

function ThreadItem(props: { t: () => ThreadRow; nav: Nav; last: boolean }) {
  const t = () => props.t();
  return (
    <View
      role="button"
      accessibilityLabel={`${t().title}, ${threadKind(t())}, ${stateLabel(t().state, t().unread)}`}
      onPress={() => props.nav.chat(t().id)}
      class={`min-h-[52px] flex-row items-center gap-3 pl-4 pr-3 active:bg-pressed ${props.last ? "" : "border-b border-line"}`}
    >
      <Icon name={threadIcon(t())} size={18} tint={tint(t().unread || t().state === "blocked" ? "foreground" : "muted-foreground")} />
      <View class="min-w-0 flex-1 py-2">
        <Text class={`text-[16px] ${t().unread ? "font-semibold" : ""} text-foreground`} style={{ numberOfLines: 1 }}>
          {t().title}
        </Text>
        <If when={t().lastReply}>
          <Text class="text-[13px] text-muted-foreground" style={{ numberOfLines: 1 }}>
            {firstLine(t().lastReply ?? "", 90)}
          </Text>
        </If>
      </View>
      <Cue state={t().state} unread={t().unread} activityMs={t().activityMs} />
    </View>
  );
}

function AgentItem(props: { a: () => Agent; nav: Nav; dim: boolean; last: boolean }) {
  const a = () => props.a();
  const sub = () => (standing(a()) === "blocked" ? (a().swarm?.ask ?? "Needs you") : a().activity || firstLine(a().lastText ?? "", 90) || a().project);
  return (
    <View
      role="button"
      accessibilityLabel={`${a().title}, ${stateLabel(standing(a()), a().unread)}`}
      onPress={() => props.nav.chat(a().id)}
      class={`min-h-[60px] flex-row items-center gap-3 pl-4 pr-3 active:bg-pressed ${props.dim ? "opacity-50" : ""} ${props.last ? "" : "border-b border-line"}`}
    >
      <ProviderGlyph provider={a().provider} size={22} />
      <View class="min-w-0 flex-1 py-2.5">
        <View class="flex-row items-center gap-1.5">
          <If when={a().pinned}>
            <Icon name="target" size={12} tint={tint("faint")} />
          </If>
          <Text class={`min-w-0 flex-1 text-[16px] ${a().unread ? "font-semibold" : ""} text-foreground`} style={{ numberOfLines: 1 }}>
            {a().title}
          </Text>
        </View>
        <Text class={`text-[13px] ${standing(a()) === "blocked" ? "text-warning-text" : "text-muted-foreground"}`} style={{ numberOfLines: 1 }}>
          {sub()}
        </Text>
      </View>
      <Cue state={standing(a())} unread={a().unread} activityMs={a().activityMs} />
    </View>
  );
}

export function Home(props: { nav: Nav }) {
  const inbox = () => threads()[0];
  return (
    <View class="flex-1 bg-background">
      <Header
        title="Shepherd"
        large
        right={
          <View class="flex-row">
            <IconButton icon="gear" label="Settings" onPress={() => props.nav.settings()} />
            <IconButton icon="compose" label="New Agent" onPress={() => props.nav.newAgent()} disabled={status().state !== "online"} />
          </View>
        }
      />
      <Scroll class="flex-1" contentClass="pb-[env(safe-area-inset-bottom)] gap-1" refreshing={refreshing()} onRefresh={() => void reconnect()}>
        <LinkBanner />

        <View class="gap-1.5 px-4 pt-4">
          <View class="flex-row items-center gap-2 px-1">
            <ShepherdAvatar size={22} mood={moodOf(inbox())} />
            <Text role="header" class="flex-1 text-[20px] font-bold text-foreground">
              Threads
            </Text>
            <View role="button" accessibilityLabel="New Thread" onPress={() => void askNewThread(props.nav)} class="h-[36px] justify-center px-2">
              <Text class="text-[15px] text-primary">New Thread</Text>
            </View>
          </View>
          <View accessibilityLabel="Shepherd's threads" class="overflow-hidden rounded-[12px] bg-card border border-line">
            <Each of={threads()} key={(t) => t.id}>
              {(t, i) => <ThreadItem t={t} nav={props.nav} last={i() === threads().length - 1} />}
            </Each>
            <If when={!threads().length}>
              <Text class="px-4 py-3.5 text-[15px] text-muted-foreground">Shepherd isn't running on your Mac.</Text>
            </If>
          </View>
        </View>

        <Each of={agentGroups()} key={(g) => g.slug}>
          {(g) => (
            <View class="gap-1.5 px-4 pt-5">
              <View class="flex-row items-center gap-2 px-1">
                <Icon name="laptop" size={16} tint={tint("muted-foreground")} />
                <Text role="header" class="flex-1 text-[20px] font-bold text-foreground" style={{ numberOfLines: 1 }}>
                  {g().name}
                </Text>
                <If when={g().offline}>
                  <Text class="text-[13px] text-warning-text">Offline</Text>
                </If>
              </View>
              <View accessibilityLabel={`Agents on ${g().name}`} class="overflow-hidden rounded-[12px] bg-card border border-line">
                <Each of={g().agents} key={(a) => a.id}>
                  {(a, i) => <AgentItem a={a} nav={props.nav} dim={g().offline} last={i() === g().agents.length - 1} />}
                </Each>
              </View>
            </View>
          )}
        </Each>
        <If when={!agentGroups().length && status().state === "online"}>
          <View class="items-center gap-3 px-8 py-10">
            <Text class="text-center text-[15px] text-muted-foreground">No agents yet.</Text>
            <View role="button" accessibilityLabel="Start an Agent" onPress={() => props.nav.newAgent()} class="min-h-[44px] justify-center rounded-full bg-secondary px-4">
              <Text class="text-[15px] font-semibold text-primary">Start an Agent</Text>
            </View>
          </View>
        </If>
      </Scroll>
    </View>
  );
}
