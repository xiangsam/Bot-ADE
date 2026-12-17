// The bot's own view has three parts (Chat · Today · Routines). Today: how every agent is doing,
// in four numbers and today's list by repo. Routines: prompts the bot gets on a schedule, as
// Reminders lists them. The chat is the bot's ordinary chat.
import { effect, keymap, Scroll, signal, Text, View } from "nsh";
import { Dialog, Input } from "nsh/base";
import { Menu } from "nsh/desktop";
import type { Agent } from "../lib/core";
import {
  agents,
  botAgent,
  refreshRoutines,
  removeRoutine,
  repoKey,
  routines,
  runRoutineNow,
  saveRoutine,
  select,
  sendMessage,
  setBotTab,
  type Routine,
  type Schedule,
} from "../store";
import { Button } from "../ui/Button";
import { Icon, ProviderGlyph } from "../ui/Icon";
import { PullDown } from "../ui/PullDown";
import { stateLabel } from "../ui/Status";
import { tint } from "../ui/theme";
import { Toggle } from "../ui/Toggle";

const DAY = 86_400_000;
/** Idle this long, it's stale: worth archiving, or a look. */
const STALE_MS = 3 * DAY;

const workers = () => agents().filter((a) => !a.role);
const isStale = (a: Agent, now: number) => (a.state === "idle" || a.state === "done") && now - a.activityMs > STALE_MS;

// ---- Today -------------------------------------------------------------------------------------

export function TodayView() {
  const now = Date.now();
  const startOfDay = new Date(now).setHours(0, 0, 0, 0);
  const counts = () => {
    const l = workers().filter((a) => a.state !== "ended");
    return {
      running: l.filter((a) => a.state === "working" || a.state === "starting").length,
      needs: l.filter((a) => a.state === "blocked" || a.state === "error").length,
      idle: l.filter((a) => (a.state === "idle" || a.state === "done") && !isStale(a, now)).length,
      stale: l.filter((a) => isStale(a, now)).length,
    };
  };
  const groups = () => {
    const today = workers().filter((a) => a.activityMs >= startOfDay);
    const by = new Map<string, Agent[]>();
    for (const a of today) by.set(repoKey(a), [...(by.get(repoKey(a)) ?? []), a]);
    return [...by.entries()].map(([key, list]) => ({ key, name: list[0]!.worktree?.repoName ?? list[0]!.project, list }));
  };
  const tidy = () => {
    const bot = botAgent();
    if (!bot) return;
    void sendMessage(
      bot.id,
      "Tidy up: read `ade overview`, then tell me which agents look finished, stale or duplicated and could be archived, and which need me. Don't archive anything until I say so.",
    );
    setBotTab("chat");
  };
  return (
    <Scroll class="flex-1" contentClass="mx-auto w-full max-w-[640px] gap-6 px-6 pb-10 pt-6">
      <View class="flex-row overflow-hidden rounded-[10px] border border-line bg-card" accessibilityLabel="Agents now">
        <Stat label="Running" value={counts().running} />
        <Stat label="Needs You" value={counts().needs} tone={counts().needs ? "warning" : undefined} />
        <Stat label="Idle" value={counts().idle} />
        <Stat label="Stale" value={counts().stale} tone={counts().stale ? "muted-strong" : undefined} last />
      </View>
      <If
        when={groups().length}
        else={<Text class="px-1 text-[13px] text-muted-foreground">No agent has worked today.</Text>}
      >
        <Each of={groups()} key={(g) => g.key}>
          {(g) => (
            <View class="gap-1.5">
              <Text class="px-3.5 text-[12px] font-semibold text-muted-foreground">{g().name}</Text>
              <View class="overflow-hidden rounded-[10px] border border-line bg-card">
                <Each of={g().list} key={(a) => a.id}>
                  {(a, i) => (
                    <View
                      role="button"
                      focusable
                      onPress={() => select(a().id)}
                      accessibilityLabel={`${a().title}, ${stateLabel(a().state)}`}
                      class={`h-[38px] flex-row items-center gap-2.5 px-3.5 hover:bg-hover active:bg-pressed focus-visible:outline-2 focus-visible:outline-ring ${i() > 0 ? "border-t border-line" : ""}`}
                    >
                      <ProviderGlyph provider={a().provider} size={13} active={a().state !== "ended"} />
                      <Text class="min-w-0 flex-1 text-[13px] text-foreground" style={{ numberOfLines: 1 }}>
                        {a().title}
                      </Text>
                      <Text class={`text-[12px] ${a().state === "blocked" || a().state === "error" ? "text-warning-text" : "text-muted-foreground"}`}>
                        {stateLabel(a().state)}
                      </Text>
                      <Text class="w-[64px] text-right text-[11px] text-faint" style={{ fontVariant: ["tabular-nums"], numberOfLines: 1 }}>
                        {clock(a().activityMs)}
                      </Text>
                    </View>
                  )}
                </Each>
              </View>
            </View>
          )}
        </Each>
      </If>
      <View class="flex-row">
        <Button label="Ask Bot to Tidy Up" onPress={tidy} disabled={!botAgent() || botAgent()!.state === "ended"} />
      </View>
    </Scroll>
  );
}

function Stat(props: { label: string; value: number; tone?: "warning" | "muted-strong"; last?: boolean }) {
  return (
    <View class={`flex-1 gap-0.5 px-4 py-3 ${props.last ? "" : "border-r border-line"}`} accessible accessibilityLabel={`${props.label}: ${props.value}`}>
      <Text
        class={`text-[26px] font-semibold leading-[30px] ${props.tone === "warning" ? "text-warning-text" : props.tone === "muted-strong" ? "text-destructive" : "text-foreground"}`}
        style={{ fontVariant: ["tabular-nums"] }}
      >
        {String(props.value)}
      </Text>
      <Text class="text-[12px] text-muted-foreground">{props.label}</Text>
    </View>
  );
}

const clock = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

// ---- Routines ----------------------------------------------------------------------------------

/** "Today 09:00", "Tomorrow 09:00", "Mon 09:00", "in 25 min". */
export function whenText(ms: number, now = Date.now()): string {
  if (ms - now < 3_600_000 && ms > now) return `in ${Math.max(1, Math.round((ms - now) / 60_000))} min`;
  const d = new Date(ms);
  const day = new Date(now);
  day.setHours(0, 0, 0, 0);
  const diff = Math.floor((new Date(ms).setHours(0, 0, 0, 0) - day.getTime()) / DAY);
  const t = clock(ms);
  if (diff === 0) return `Today ${t}`;
  if (diff === 1) return `Tomorrow ${t}`;
  if (diff === -1) return `Yesterday ${t}`;
  return `${d.toLocaleDateString([], diff > -7 && diff < 7 ? { weekday: "short" } : { month: "short", day: "numeric" })} ${t}`;
}

export function scheduleText(s: Schedule): string {
  if (s.kind === "every") return s.minutes % 60 === 0 ? (s.minutes === 60 ? "Every hour" : `Every ${s.minutes / 60} hours`) : `Every ${s.minutes} minutes`;
  return `${s.kind === "daily" ? "Daily" : "Weekdays"} at ${s.time}`;
}

export function routineLine(r: Routine, now = Date.now()): string {
  const parts = [scheduleText(r.schedule)];
  if (r.enabled && r.next) parts.push(`Next: ${whenText(r.next, now)}`);
  if (!r.enabled) parts.push("Off");
  if (r.last) parts.push(`Last: ${r.last.ok ? "✓" : "Failed"} ${whenText(r.last.at, now)}`);
  return parts.join(" · ");
}

const TEMPLATES: Omit<Routine, "id" | "createdAt" | "enabled">[] = [
  { title: "Morning summary", schedule: { kind: "weekdays", time: "09:00" }, prompt: "Read `ade overview` and tell me in a few lines what my agents did since yesterday and what needs me today." },
  { title: "Check on workers", schedule: { kind: "every", minutes: 60 }, prompt: "Check on the workers you dispatched. Only tell me if one needs me, failed, or finished." },
];

const editing = signal<Partial<Routine> | null>(null);

export function RoutinesView() {
  void refreshRoutines();
  // The "next" times move on: read again each minute while the list shows.
  effect(() => {
    const t = setInterval(() => void refreshRoutines(), 60_000);
    return () => clearInterval(t);
  });
  const list = () => routines() ?? [];
  return (
    <Scroll class="flex-1" contentClass="mx-auto w-full max-w-[640px] gap-3 px-6 pb-10 pt-6">
      <View class="flex-row items-center px-1">
        <Text class="flex-1 text-[12px] text-muted-foreground">The bot gets each prompt at its time, while ADE is open.</Text>
        <Button label="New Routine" size="small" onPress={() => editing.set({ title: "", prompt: "", schedule: { kind: "daily", time: "09:00" }, enabled: true })} />
      </View>
      <If
        when={list().length}
        else={
          <View class="items-center gap-3 rounded-[10px] border border-line bg-card px-6 py-8">
            <Icon name="clock" size={22} tint={tint("muted-foreground")} />
            <Text class="text-[13px] font-medium text-foreground">No routines yet</Text>
            <Text class="max-w-[360px] text-center text-[12px] text-muted-foreground">A routine sends the bot a prompt on a schedule: a morning summary, or a check on its workers every hour.</Text>
            <View class="flex-row gap-2">
              <Each of={TEMPLATES} key={(t) => t.title}>
                {(t) => <Button label={t().title} size="small" onPress={() => editing.set({ ...t(), enabled: true })} />}
              </Each>
            </View>
          </View>
        }
      >
        <View class="overflow-hidden rounded-[10px] border border-line bg-card" role="list" accessibilityLabel="Routines">
          <Each of={list()} key={(r) => r.id}>
            {(r, i) => <RoutineRow r={r()} first={i() === 0} />}
          </Each>
        </View>
      </If>
    </Scroll>
  );
}

function RoutineRow(props: { r: Routine; first: boolean }) {
  const r = () => props.r;
  const menu = (at?: { x: number; y: number }) =>
    Menu.popup([
      { label: "Edit…", onSelect: () => editing.set({ ...r() }) },
      { label: "Run Now", onSelect: () => void runRoutineNow(r()) },
      { type: "separator" as const },
      { label: "Delete", onSelect: () => void removeRoutine(r().id) },
    ], at);
  return (
    <View
      class={`group min-h-[52px] flex-row items-center gap-3 px-3.5 py-2 ${props.first ? "" : "border-t border-line"}`}
      onContextMenu={(ev) => menu(ev.pagePosition)}
    >
      <View
        role="button"
        focusable
        onPress={() => editing.set({ ...r() })}
        accessibilityLabel={`${r().title}. ${routineLine(r())}. Edit`}
        class="min-w-0 flex-1 gap-0.5 rounded-[4px] focus-visible:outline-2 focus-visible:outline-ring"
      >
        <Text class={`text-[13px] ${r().enabled ? "text-foreground" : "text-muted-foreground"}`} style={{ numberOfLines: 1 }}>
          {r().title}
        </Text>
        <Text class={`text-[11px] ${r().last && !r().last!.ok ? "text-destructive" : "text-muted-foreground"}`} style={{ numberOfLines: 1 }}>
          {routineLine(r())}
        </Text>
      </View>
      <View class="hidden group-hover:flex group-focus-within:flex">
        <Button label="Run Now" size="small" onPress={() => void runRoutineNow(r())} />
      </View>
      <Toggle checked={r().enabled} onChange={(e) => void saveRoutine({ id: r().id, enabled: e.checked })} accessibilityLabel={`${r().title} on`} />
    </View>
  );
}

const MINUTES = [15, 30, 60, 120, 240, 480];

/** New Routine / Edit Routine: title, when, and the prompt. */
export function RoutineSheet() {
  const e = () => editing();
  const close = () => editing.set(null);
  const set = (patch: Partial<Routine>) => editing.set({ ...editing()!, ...patch });
  const s = () => e()?.schedule ?? ({ kind: "daily", time: "09:00" } as Schedule);
  const timeOk = () => s().kind === "every" || /^([01]?\d|2[0-3]):[0-5]\d$/.test((s() as { time: string }).time);
  const ready = () => !!e()?.title?.trim() && !!e()?.prompt?.trim() && timeOk();
  const save = async () => {
    if (!ready()) return;
    if (await saveRoutine(e()!)) close();
  };
  effect(() => {
    if (e()) return keymap.bind({ "mod+enter": () => void save() }, { when: "always" });
  });
  const kindLabel = () => (s().kind === "daily" ? "Daily at" : s().kind === "weekdays" ? "Weekdays at" : "Every");
  return (
    <Dialog
      open={!!e()}
      onOpenChange={(ev) => !ev.open && close()}
      closeOnEscape
      accessibilityLabel={e()?.id ? "Edit Routine" : "New Routine"}
      animation="fade"
      backdropClass="bg-transparent"
      class="mx-auto mt-[12%] w-[460px] max-w-full gap-3 rounded-[14px] border border-border bg-popover p-4 shadow-2xl"
    >
      <If when={e()}>
        <Text role="header" class="text-[15px] font-semibold text-foreground">
          {e()!.id ? "Edit Routine" : "New Routine"}
        </Text>
        <View class="overflow-hidden rounded-[10px] border border-line bg-card">
          <View class="min-h-[40px] flex-row items-center gap-3 border-b border-line px-3.5">
            <Text class="w-[64px] text-[13px] text-foreground">Title</Text>
            <Input
              value={e()!.title ?? ""}
              onChange={({ value }) => set({ title: value })}
              autoFocus={!e()!.id}
              placeholder="Morning summary"
              accessibilityLabel="Title"
              class="h-[26px] flex-1 rounded-[6px] px-1 text-[13px] text-foreground focus:outline-2 focus:outline-ring"
            />
          </View>
          <View class="min-h-[40px] flex-row items-center gap-2 px-3.5">
            <Text class="w-[64px] text-[13px] text-foreground">When</Text>
            <PullDown
              label={kindLabel()}
              a11y={`Schedule: ${kindLabel()}`}
              onPress={(ev) =>
                Menu.popup(
                  [
                    { label: "Daily at…", checked: s().kind === "daily", onSelect: () => set({ schedule: { kind: "daily", time: "time" in s() ? (s() as any).time : "09:00" } }) },
                    { label: "Weekdays at…", checked: s().kind === "weekdays", onSelect: () => set({ schedule: { kind: "weekdays", time: "time" in s() ? (s() as any).time : "09:00" } }) },
                    { label: "Every…", checked: s().kind === "every", onSelect: () => set({ schedule: { kind: "every", minutes: 60 } }) },
                  ],
                  ev?.pagePosition,
                )
              }
            />
            <If
              when={s().kind === "every"}
              else={
                <Input
                  value={(s() as { time: string }).time ?? ""}
                  onChange={({ value }) => set({ schedule: { ...(s() as any), time: value.trim() } })}
                  placeholder="09:00"
                  accessibilityLabel="Time, as hours and minutes"
                  class={`h-[24px] w-[64px] rounded-[6px] border px-2 text-center text-[12px] text-foreground focus:outline-2 focus:outline-ring ${timeOk() ? "border-input" : "border-destructive"}`}
                  style={{ fontVariant: ["tabular-nums"] }}
                />
              }
            >
              <PullDown
                label={scheduleText(s()).replace(/^Every /, "")}
                a11y="How often"
                onPress={(ev) =>
                  Menu.popup(
                    MINUTES.map((m) => ({ label: scheduleText({ kind: "every", minutes: m }).replace(/^Every /, ""), checked: (s() as any).minutes === m, onSelect: () => set({ schedule: { kind: "every", minutes: m } }) })),
                    ev?.pagePosition,
                  )
                }
              />
            </If>
          </View>
        </View>
        <Input
          value={e()!.prompt ?? ""}
          onChange={({ value }) => set({ prompt: value })}
          multiline
          placeholder="What should the bot do? It can read every agent with `ade overview`."
          accessibilityLabel="Prompt"
          class="min-h-[96px] max-h-[200px] rounded-[10px] border border-line bg-card px-3.5 py-2.5 text-[13px] leading-[19px] text-foreground focus:outline-2 focus:outline-ring"
        />
        <View class="-mx-4 h-px bg-line" />
        <View class="flex-row items-center gap-2">
          <If when={e()!.id}>
            <Button
              label="Delete"
              variant="destructive"
              onPress={() => {
                void removeRoutine(e()!.id!);
                close();
              }}
            />
          </If>
          <View class="flex-1" />
          <Button label="Cancel" onPress={close} />
          <Button label={e()!.id ? "Save" : "Add Routine"} variant="prominent" disabled={!ready()} onPress={() => void save()} />
        </View>
      </If>
    </Dialog>
  );
}
