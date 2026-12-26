// Home: where the link to each Mac stands, Shepherd's threads (the Inbox, project threads, topics),
// then the agents by machine with one cue each (working, needs you, unread, else the time).
// Pull to refresh fetches everything again, or reconnects at once while offline. With several
// Macs, a row or a machine says which Mac it is on; with one, nothing does. On a wide window it is
// the list beside the open page (App.tsx), whose row is marked.
import { Scroll, Text, View } from "nsh";
import { AlertDialog } from "nsh/base";
import { firstLine, listTime, standing } from "../lib/format";
import type { Agent } from "../lib/types";
import { DEVICE } from "../platform/device";
import { agentGroups, agentKey, anyOnline, createThread, generals, listed, macName, macNameOf, macs, onlineMacs, reconnect, refreshing, several, statusOf, threadRows, toast, type Mac, type ThreadRow } from "../store";
import { Icon, ProviderGlyph, ShepherdAvatar, moodOf, type IconName } from "../ui/Icon";
import { TopFade } from "../ui/Fade";
import { Header, IconButton } from "../ui/kit";
import { Spinner, stateLabel } from "../ui/Status";
import { tint } from "../ui/theme";

export type Nav = { chat(id: string): void; newAgent(): void; settings(): void; /** The chat beside the list. */ selected?(): string | undefined; /** The page that shows. */ page(): string };

/** One cue at the right, as the Mac's sidebar rows have. */
function Cue(props: { state: Agent["state"]; unread: boolean; activityMs: number; off?: boolean }) {
  // (Out of reach: whether it still works isn't known.)
  const working = () => !props.off && busy();
  const busy = () => props.state === "working" || props.state === "starting";
  return (
    <View class={`min-w-[44px] items-end justify-center ${props.off ? "opacity-60" : ""}`}>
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

/** The links to the Macs: one quiet line for those connected, a banner for each that isn't. */
export function LinkBanners() {
  const up = () => macs().filter((m) => m.status().state === "online");
  const rest = () => macs().filter((m) => m.status().state !== "online");
  const text = () => `Connected to ${listed(up().map(macName), 30)}`;
  return (
    <View>
      <If when={up().length}>
        <View accessibilityLabel={`Connection: ${text()}`} class="mx-4 mt-3 flex-row items-center gap-2.5 rounded-[12px] bg-well px-3.5 py-2.5">
          <View class="h-[8px] w-[8px] rounded-full bg-success" />
          <Text class="min-w-0 flex-1 text-[14px] font-medium text-foreground">{text()}</Text>
        </View>
      </If>
      <Each of={rest()} key={(m) => m.key}>
        {(m) => <LinkBanner mac={m()} />}
      </Each>
    </View>
  );
}

function LinkBanner(props: { mac: Mac }) {
  const s = () => props.mac.status();
  const name = () => macName(props.mac);
  const secs = () => (s().state === "offline" && s().retryAt ? Math.max(1, Math.round((s().retryAt! - Date.now()) / 1000)) : 0);
  const text = () => {
    switch (s().state) {
      case "online":
        return `Connected to ${name()}`;
      case "connecting":
        return `Connecting to ${name()}…`;
      case "offline": {
        return `${several() ? `${name()} is offline` : "Offline"}${secs() && !s().error ? ` · retrying in ${secs()}s` : ""}`;
      }
      case "revoked":
        return `This ${DEVICE} was removed from ${several() ? name() : "your Mac"}`;
      case "identity_changed":
        return `${several() ? name() : "Your Mac"}'s identity changed`;
      case "incompatible":
        return several() ? `Update Shepherd to reach ${name()}` : "Update Shepherd";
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
          <Text class="text-[12px] leading-[16px] text-muted-foreground">{`${s().error}${secs() ? ` Retrying in ${secs()}s.` : ""}`}</Text>
        </If>
      </View>
      <If when={s().state === "offline"}>
        <View role="button" accessibilityLabel={several() ? `Try Again: ${name()}` : "Try Again"} onPress={() => reconnect(props.mac)} class="min-h-[32px] justify-center rounded-full bg-background px-3">
          <Text class="text-[13px] font-semibold text-primary">Try Again</Text>
        </View>
      </If>
    </View>
  );
}

const threadIcon = (t: ThreadRow): IconName => (t.kind === "general" ? "tray" : t.kind === "project" ? "hash" : "chat");
const threadKind = (t: ThreadRow) => (t.kind === "general" ? "Inbox" : t.kind === "project" ? "Project thread" : "Thread");

/** Which Mac a thread is on, when that needs saying: the Inbox is all of theirs. */
const threadMac = (t: ThreadRow) => (several() && !(t.kind === "general" && generals().length > 1) ? macNameOf(t.id) : undefined);

async function askNewThread(nav: Nav) {
  // Several Macs answer: which one makes it is the choice.
  const on = onlineMacs();
  const from = nav.page();
  const r = await AlertDialog.show({
    title: "New Thread",
    description: "A project's name makes that project's thread.",
    input: { defaultValue: "", placeholder: "Thread name" },
    actions: [
      { id: "cancel", label: "Cancel", role: "cancel" },
      ...on.map((m) => ({ id: m.key, label: several() ? `Create on ${macName(m)}` : "Create" })),
    ],
  });
  const mac = on.find((m) => m.key === r.action);
  if (!mac) return;
  const a = await createThread(typeof r.value === "string" ? r.value : "", mac);
  if (!a) return;
  // Gone on to something else meanwhile: that stays.
  if (nav.page() === from) nav.chat(a.id);
  else toast(`Made the thread ${a.title}`);
}

function ThreadItem(props: { t: () => ThreadRow; nav: Nav; last: boolean }) {
  const t = () => props.t();
  const marked = () => props.nav.selected?.() === t().id || (t().kind === "general" && generals().some((g) => g.id === props.nav.selected?.()));
  const dim = () => several() && statusOf(t().id).state !== "online" && statusOf(t().id).state !== "connecting";
  const under = () => [threadMac(t()), firstLine(t().lastReply ?? "", 90)].filter(Boolean).join(" · ");
  return (
    <View
      role="button"
      accessibilityLabel={`${t().title}, ${threadKind(t())}${threadMac(t()) ? ` on ${threadMac(t())}` : ""}, ${stateLabel(t().state, t().unread)}`}
      accessibilityState={{ selected: marked() }}
      onPress={() => props.nav.chat(t().id)}
      class={`min-h-[52px] flex-row items-center gap-3 pl-4 pr-3 active:bg-pressed ${marked() ? "bg-selection" : ""} ${props.last ? "" : "border-b border-line"}`}
    >
      <View class={`w-[22px] items-center ${dim() ? "opacity-60" : ""}`}>
        <Icon name={threadIcon(t())} size={18} tint={tint(t().unread || t().state === "blocked" ? "foreground" : "muted-foreground")} />
      </View>
      <View class="min-w-0 flex-1 py-2">
        <Text class={`text-[16px] ${t().unread ? "font-semibold" : ""} ${dim() ? "text-muted-foreground" : "text-foreground"}`} style={{ numberOfLines: 1 }}>
          {t().title}
        </Text>
        <If when={under()}>
          <Text class="text-[13px] text-muted-foreground" style={{ numberOfLines: 1 }}>
            {under()}
          </Text>
        </If>
      </View>
      <Cue state={t().state} unread={t().unread} activityMs={t().activityMs} off={dim()} />
    </View>
  );
}

function AgentItem(props: { a: () => Agent; nav: Nav; dim: boolean; last: boolean; on?: string }) {
  const a = () => props.a();
  const marked = () => !!props.nav.selected?.() && agentKey(props.nav.selected()!) === agentKey(a().id);
  const sub = () => (standing(a()) === "blocked" ? (a().swarm?.ask ?? "Needs you") : a().activity || firstLine(a().lastText ?? "", 90) || a().project);
  return (
    <View
      role="button"
      accessibilityLabel={`${a().title}${props.on ? ` on ${props.on}` : ""}, ${stateLabel(standing(a()), a().unread)}`}
      accessibilityState={{ selected: marked() }}
      onPress={() => props.nav.chat(a().id)}
      class={`min-h-[60px] flex-row items-center gap-3 pl-4 pr-3 active:bg-pressed ${marked() ? "bg-selection" : ""} ${props.last ? "" : "border-b border-line"}`}
    >
      <View class={props.dim ? "opacity-60" : ""}>
        <ProviderGlyph provider={a().provider} size={22} />
      </View>
      <View class="min-w-0 flex-1 py-2.5">
        <View class="flex-row items-center gap-1.5">
          <If when={a().pinned}>
            <Icon name="target" size={12} tint={tint("faint")} />
          </If>
          <Text class={`min-w-0 flex-1 text-[16px] ${a().unread ? "font-semibold" : ""} ${props.dim ? "text-muted-foreground" : "text-foreground"}`} style={{ numberOfLines: 1 }}>
            {a().title}
          </Text>
        </View>
        <Text class={`text-[13px] ${standing(a()) === "blocked" ? "text-warning-text" : "text-muted-foreground"}`} style={{ numberOfLines: 1 }}>
          {sub()}
        </Text>
      </View>
      <Cue state={standing(a())} unread={a().unread} activityMs={a().activityMs} off={props.dim} />
    </View>
  );
}

export function Home(props: { nav: Nav }) {
  const inbox = () => threadRows()[0];
  return (
    <View class="flex-1 bg-background">
      <Header
        title="Shepherd"
        large
        right={
          <View class="flex-row">
            <IconButton icon="gear" label="Settings" onPress={() => props.nav.settings()} />
            <IconButton icon="compose" label="New Agent" onPress={() => props.nav.newAgent()} disabled={!anyOnline()} />
          </View>
        }
      />
      <TopFade />
      <Scroll class="flex-1" contentClass="pb-[env(safe-area-inset-bottom)] gap-1" refreshing={refreshing()} onRefresh={() => reconnect()}>
        <LinkBanners />

        <View class="gap-1.5 px-4 pt-4">
          <View class="flex-row items-center gap-2 px-1">
            <ShepherdAvatar size={22} mood={moodOf(inbox())} />
            <Text role="header" class="flex-1 text-[20px] font-bold text-foreground">
              Threads
            </Text>
            <View role="button" accessibilityLabel="New Thread" accessibilityState={{ disabled: !anyOnline() }} onPress={() => anyOnline() && void askNewThread(props.nav)} class={`h-[36px] justify-center px-2 ${anyOnline() ? "" : "opacity-40"}`}>
              <Text class="text-[15px] text-primary">New Thread</Text>
            </View>
          </View>
          <View accessibilityLabel="Shepherd's threads" class="overflow-hidden rounded-[12px] bg-card border border-line">
            <Each of={threadRows()} key={(t) => (t.kind === "general" && generals().length > 1 ? "inbox" : t.id)}>
              {(t, i) => <ThreadItem t={t} nav={props.nav} last={i() === threadRows().length - 1} />}
            </Each>
            <If when={!threadRows().length}>
              <Text class="px-4 py-3.5 text-[15px] text-muted-foreground">{several() ? "Shepherd isn't running on your Macs." : "Shepherd isn't running on your Mac."}</Text>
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
                  <If when={g().through}>
                    <Text class="text-[13px] font-normal text-muted-foreground">{`  through ${g().through}`}</Text>
                  </If>
                </Text>
                <If when={g().offline}>
                  <Text class="text-[13px] text-warning-text">Offline</Text>
                </If>
              </View>
              <View accessibilityLabel={`Agents on ${g().name}${g().through ? ` through ${g().through}` : ""}`} class="overflow-hidden rounded-[12px] bg-card border border-line">
                <Each of={g().agents} key={(a) => a.id}>
                  {(a, i) => <AgentItem a={a} nav={props.nav} dim={g().offline} on={several() ? g().name : undefined} last={i() === g().agents.length - 1} />}
                </Each>
              </View>
            </View>
          )}
        </Each>
        <If when={!agentGroups().length && anyOnline()}>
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
