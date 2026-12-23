// The bot's own view has three parts (Chat · Today · Routines). Today: how every agent is doing,
// in four numbers and today's list by repo, and what last night's dream changed. Routines: the
// built-in nightly dream, then prompts the bot gets on a schedule, as Reminders lists them. The
// chat is the bot's ordinary chat.
import { computed, effect, keymap, Scroll, signal, Text, View } from "nsh";
import { WHEEL_LINE } from "../ui/motion";
import { TextView } from "nsh/base";
import { markdownClasses } from "../ui/markdown";
import { Segmented } from "../ui/Segmented";
import { AlertDialog, Dialog, Input } from "nsh/base";
import { Menu } from "nsh/desktop";
import type { Agent } from "../lib/core";
import { listTime } from "../lib/format";
import {
  agents,
  botAgent,
  readProjectFile,
  dream,
  dreamNow,
  refreshDream,
  refreshRoutines,
  removeRoutine,
  repoKey,
  routines,
  runRoutineNow,
  saveRoutine,
  select,
  sendMessage,
  isSending,
  setBotTab,
  setDream,
  type Dream,
  type Routine,
  type Schedule,
} from "../store";
import { Button } from "../ui/Button";
import { Icon, ProviderGlyph, ShepherdAvatar } from "../ui/Icon";
import type { Mood } from "../ui/shepherd";
import { PullDown } from "../ui/PullDown";
import { keyLabel } from "../lib/commands";
import { stateLabel } from "../ui/Status";
import { tint } from "../ui/theme";
import { Toggle } from "../ui/Toggle";

const DAY = 86_400_000;
/** Idle this long, it's stale: worth archiving, or a look. */
const STALE_MS = 3 * DAY;

const workers = () => agents().filter((a) => !a.role);
const isStale = (a: Agent, now: number) => (a.state === "idle" || a.state === "done") && now - a.activityMs > STALE_MS;

// ---- Today -------------------------------------------------------------------------------------

/** What last night's dream changed, as one line: a summary from the last 18 hours, else nothing. */
export function lastNight(d: Dream | null, now: number): string | undefined {
  const l = d?.last;
  if (!l || !l.summary || l.skipped || now - l.at > 18 * 3_600_000) return undefined;
  return l.summary.replace(/\s*\n\s*/g, " ");
}

export function TodayView() {
  void refreshDream();
  // The clock, each minute: Today and Stale move on while the tab stays open.
  const clock = signal(Date.now());
  effect(() => {
    const id = setInterval(() => clock.set(Date.now()), 60_000);
    return () => clearInterval(id);
  });
  const startOfDay = () => new Date(clock()).setHours(0, 0, 0, 0);
  const counts = computed(() => {
    const now = clock();
    const l = workers().filter((a) => a.state !== "ended");
    return {
      running: l.filter((a) => a.state === "working" || a.state === "starting").length,
      needs: l.filter((a) => a.state === "blocked" || a.state === "error").length,
      idle: l.filter((a) => (a.state === "idle" || a.state === "done") && !isStale(a, now)).length,
      stale: l.filter((a) => isStale(a, now)).length,
    };
  });
  // Shepherd over its herd: asleep with the bot stopped; a paw up while agents need you; at
  // work while they run; pleased once they've all finished.
  const herd = computed((): { mood: Mood; line: string } => {
    const c = counts();
    const n = (k: number) => `${k} agent${k === 1 ? "" : "s"}`;
    if (!botAgent() || botAgent()!.state === "ended") return { mood: "sleep", line: "Shepherd is asleep. Start it from the sidebar to hand it work." };
    if (botAgent()!.state === "error") return { mood: "sad", line: `Shepherd stopped with an error. Its terminal (${keyLabel("terminal") || "View ▸ Terminal"}) says why.` };
    if (c.needs) return { mood: "alert", line: `${n(c.needs)} need${c.needs === 1 ? "s" : ""} you.` };
    if (c.running) return { mood: "work", line: `Herding ${n(c.running)} at work.` };
    if (c.idle) return { mood: "happy", line: `${n(c.idle)} finished. Nothing needs you.` };
    return { mood: "sit", line: "All quiet. Ask Shepherd for anything." };
  });
  const groups = () => {
    const today = workers().filter((a) => a.activityMs >= startOfDay());
    const by = new Map<string, Agent[]>();
    for (const a of today) by.set(repoKey(a), [...(by.get(repoKey(a)) ?? []), a]);
    return [...by.entries()].map(([key, list]) => ({ key, name: list[0]!.worktree?.repoName ?? list[0]!.project, list }));
  };
  const tidy = () => {
    const bot = botAgent();
    // Once: while it goes, or the bot works on it, a second press would ask twice.
    if (!bot || isSending(bot.id) || bot.state === "working") return;
    void sendMessage(
      bot.id,
      "Tidy up: read `ade overview`, then tell me which agents look finished, stale or duplicated and could be archived, and which need me. Don't archive anything until I say so.",
    );
    setBotTab("chat");
  };
  return (
    <Scroll wheelLineHeight={WHEEL_LINE} class="flex-1" contentClass="mx-auto w-full max-w-[640px] gap-6 px-6 pb-10 pt-6">
      <View class="flex-row items-center gap-3 px-1" accessibilityLabel={herd().line}>
        <ShepherdAvatar size={56} mood={herd().mood} />
        <Text class="flex-1 text-[14px] leading-[20px] text-foreground">{herd().line}</Text>
      </View>
      <If when={lastNight(dream(), clock())}>
        <View class="flex-row items-start gap-2 px-1" accessible accessibilityLabel={`Last night: ${lastNight(dream(), clock())}`}>
          <View class="mt-[3px]">
            <Icon name="moon" size={12} tint={tint("faint")} />
          </View>
          <Text class="min-w-0 flex-1 text-[12px] leading-[18px] text-muted-foreground" style={{ numberOfLines: 2 }}>
            {`Last night: ${lastNight(dream(), clock())}`}
          </Text>
        </View>
      </If>
      <View class="flex-row overflow-hidden rounded-[10px] border border-line bg-card" accessibilityLabel="Agents now">
        <Stat label="Running" value={counts().running} />
        <Stat label="Needs You" value={counts().needs} tone={counts().needs ? "warning" : undefined} />
        <Stat label="Idle" value={counts().idle} />
        <Stat label="Stale" value={counts().stale} tone={counts().stale ? "muted-strong" : undefined} last />
      </View>
      <If
        when={groups().length}
        else={<Text class="px-4 text-[13px] text-muted-foreground">No agent has worked today.</Text>}
      >
        {/* One quiet list, as the sidebar: repo names as headers, plain rows under them. */}
        <View class="gap-3" role="list" accessibilityLabel="Today's agents">
          <Each of={groups()} key={(g) => g.key}>
            {(g) => (
              <View class="gap-0.5">
                <Text role="header" class="px-4 pb-0.5 text-[12px] font-semibold text-muted-foreground">
                  {g().name}
                </Text>
                <Each of={g().list} key={(a) => a.id}>
                  {(a) => (
                    <View
                      role="button"
                      focusable
                      onPress={() => select(a().id)}
                      accessibilityLabel={`${a().title}, ${statusOf(a(), clock()) || "idle"}, ${listTime(a().activityMs)}`}
                      class="h-[30px] flex-row items-center gap-2.5 rounded-[6px] px-4 hover:bg-hover active:bg-pressed focus-visible:outline-2 focus-visible:outline-ring"
                    >
                      <ProviderGlyph provider={a().provider} size={13} active={a().state !== "ended"} />
                      <Text class="min-w-0 flex-1 text-[13px] text-foreground" style={{ numberOfLines: 1 }}>
                        {a().title}
                      </Text>
                      <If when={statusOf(a(), clock())}>
                        <Text class={`text-[12px] ${a().state === "blocked" || a().state === "error" ? "text-warning-text" : "text-muted-foreground"}`}>
                          {statusOf(a(), clock())}
                        </Text>
                      </If>
                      <Text class="w-[64px] text-right text-[11px] text-faint" style={{ fontVariant: ["tabular-nums"], numberOfLines: 1 }}>
                        {listTime(a().activityMs)}
                      </Text>
                    </View>
                  )}
                </Each>
              </View>
            )}
          </Each>
        </View>
      </If>
      <View class="flex-row">
        <Button label="Ask Shepherd to Tidy Up" onPress={tidy} disabled={!botAgent() || botAgent()!.state === "ended" || botAgent()!.state === "error" || botAgent()!.state === "working" || isSending(botAgent()!.id)} />
      </View>
    </Scroll>
  );
}

function Stat(props: { label: string; value: number; tone?: "warning" | "muted-strong"; last?: boolean }) {
  return (
    <View class={`flex-1 gap-0.5 px-4 py-3 ${props.last ? "" : "border-r border-line"}`} accessible accessibilityLabel={`${props.label}: ${props.value}`}>
      <Text
        class={`text-[26px] font-semibold leading-[30px] ${!props.value ? "text-faint" : props.tone === "warning" ? "text-warning-text" : props.tone === "muted-strong" ? "text-muted-foreground" : "text-foreground"}`}
        style={{ fontVariant: ["tabular-nums"] }}
      >
        {String(props.value)}
      </Text>
      <Text class="text-[12px] text-muted-foreground">{props.label}</Text>
    </View>
  );
}

/** Idle is the usual state: only the others are said ("Working", "Needs you", "Stale"). */
function statusOf(a: Agent, now: number): string {
  if (isStale(a, now)) return "Stale";
  if (a.state === "idle" || a.state === "done") return "";
  return stateLabel(a.state);
}

/** A time as the Mac shows it (9:00 AM, or 09:00 on a 24-hour Mac), as the sidebar's. */
const clock = (ms: number) => new Date(ms).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });

/** A schedule's "HH:MM" in that style. */
export function timeText(hhmm: string): string {
  const [h, m] = hhmm.split(":").map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return hhmm;
  return clock(new Date(2000, 0, 1, h, m).getTime());
}

/** What was typed in the time field ("9:00 AM", "9am", "21:30", "9.15 pm", or a 12-hour Mac's
 * "上午9:00" / "오후 9:00" as timeText fills it in) as "HH:MM", or null. */
export function parseTime(text: string): string | null {
  let t = text.trim().toLowerCase();
  const eastern = t.match(/上午|下午|午前|午後|오전|오후/)?.[0];
  if (eastern) t = t.replace(eastern, "").trim();
  const m = t.match(/^(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)?$/);
  if (!m) return null;
  let h = Number(m[1]);
  const min = Number(m[2] ?? 0);
  const ap = m[3]?.[0] ?? (eastern ? (/下午|午後|오후/.test(eastern) ? "p" : "a") : undefined);
  if (min > 59) return null;
  if (ap) {
    if (h < 1 || h > 12) return null;
    h = (h % 12) + (ap === "p" ? 12 : 0);
  } else if (h > 23 || m[2] === undefined) return null;
  return `${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
}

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
  return `${s.kind === "daily" ? "Daily" : "Weekdays"} at ${timeText(s.time)}`;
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
/** The sheet shows a time as the Mac does ("9:00 AM"); it is saved as "HH:MM". */
const editRoutine = (r: Partial<Routine>) => editing.set({ ...r, schedule: r.schedule && r.schedule.kind !== "every" ? { ...r.schedule, time: timeText(r.schedule.time) } : r.schedule });

export function RoutinesView() {
  void refreshRoutines();
  void refreshDream();
  // The "next" times move on: read again each minute while the list shows.
  effect(() => {
    const t = setInterval(() => void refreshRoutines(), 60_000);
    return () => clearInterval(t);
  });
  const list = () => routines() ?? [];
  return (
    <Scroll wheelLineHeight={WHEEL_LINE} class="flex-1" contentClass="mx-auto w-full max-w-[640px] gap-3 px-6 pb-10 pt-6">
      <View class="flex-row items-center px-1">
        <Text class="flex-1 text-[12px] text-muted-foreground">The bot gets each prompt at its time, while Shepherd is open.</Text>
        <Button label="New Routine" size="small" onPress={() => editRoutine({ title: "", prompt: "", schedule: { kind: "daily", time: "09:00" }, enabled: true })} />
      </View>
      <If when={dream()}>
        <View class="overflow-hidden rounded-[10px] border border-line bg-card" role="list" accessibilityLabel="Built in">
          <DreamRow d={dream()!} />
        </View>
      </If>
      <If
        when={list().length}
        else={
          <View class="items-center gap-3 rounded-[10px] border border-line bg-card px-6 py-8">
            <Icon name="clock" size={22} tint={tint("muted-foreground")} />
            <Text class="text-[13px] font-medium text-foreground">No routines yet</Text>
            <Text class="max-w-[360px] text-center text-[12px] text-muted-foreground">A routine sends the bot a prompt on a schedule: a morning summary, or a check on its workers every hour.</Text>
            <View class="flex-row gap-2">
              <Each of={TEMPLATES} key={(t) => t.title}>
                {(t) => <Button label={t().title} size="small" onPress={() => editRoutine({ ...t(), enabled: true })} />}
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

/** Delete a routine once the user says so. True when it went. */
async function confirmRemoveRoutine(r: { id?: string; title?: string }) {
  const ans = await AlertDialog.show({
    title: `Delete the routine “${r.title}”?`,
    actions: [
      { id: "cancel", label: "Cancel", role: "cancel" },
      { id: "delete", label: "Delete Routine", role: "destructive" },
    ],
  });
  if (ans.action !== "delete") return false;
  await removeRoutine(r.id!);
  return true;
}

function RoutineRow(props: { r: Routine; first: boolean }) {
  const r = () => props.r;
  const menu = (at?: { x: number; y: number }) =>
    Menu.popup([
      { label: "Edit…", onSelect: () => editRoutine(r()) },
      { label: "Run Now", onSelect: () => void runRoutineNow(r()) },
      { type: "separator" as const },
      { label: "Delete…", onSelect: () => void confirmRemoveRoutine(r()) },
    ], at);
  return (
    <View
      class={`group min-h-[52px] flex-row items-center gap-3 px-3.5 py-2 ${props.first ? "" : "border-t border-line"}`}
      onContextMenu={(ev) => menu(ev.pagePosition)}
    >
      <View
        role="button"
        focusable
        onPress={() => editRoutine(r())}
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

// ---- the nightly dream: built in, above the user's routines -------------------------------------

/** "Nightly at 3:00 AM while you're away". */
export const dreamWhen = (d: Dream) => `Nightly at ${timeText(d.time)} while you're away`;

/** How the last dream went: its summary, a skip, or the error. */
export function dreamResult(d: Dream, now = Date.now()): string | undefined {
  const l = d.last;
  if (d.running) return "Dreaming…";
  if (!l) return undefined;
  const when = whenText(l.at, now);
  if (l.skipped) return `Skipped: ${l.skipped === "busy" ? "you were busy" : "nothing new"} · ${when}`;
  if (!l.ok) return `${l.error ?? "Failed"} · ${when}`;
  if (!l.summary) return `Dreamt ${when}`;
  const flat = l.summary.replace(/\s*\n\s*/g, " ").trim();
  return `${flat.charAt(0).toUpperCase()}${flat.slice(1)} · ${when}`;
}

/** The Dream Time sheet: open, and the time as typed (its own signal, so the field keeps its focus). */
const editingDream = signal(false);
const dreamTime = signal("");
const editDreamTime = (d: Dream) => {
  dreamTime.set(timeText(d.time));
  editingDream.set(true);
};

function DreamRow(props: { d: Dream }) {
  const d = () => props.d;
  const menu = (at?: { x: number; y: number }) =>
    Menu.popup(
      [
        { label: "Change Time…", symbol: "clock", onSelect: () => editDreamTime(d()) },
        { label: "Dream Now", symbol: "moon.zzz", disabled: !!d().running, onSelect: () => void dreamNow() },
      ],
      at,
    );
  return (
    <View class="group min-h-[52px] flex-row items-center gap-3 px-3.5 py-2" onContextMenu={(ev) => menu(ev.pagePosition)}>
      <Icon name="moon" size={16} tint={tint(d().enabled ? "muted-foreground" : "faint")} />
      <View
        role="button"
        focusable
        onPress={() => editDreamTime(d())}
        accessibilityLabel={`Dream. ${dreamWhen(d())}${dreamResult(d()) ? `. ${dreamResult(d())}` : ""}. Change time`}
        class="min-w-0 flex-1 gap-0.5 rounded-[4px] focus-visible:outline-2 focus-visible:outline-ring"
      >
        <Text class={`text-[13px] ${d().enabled ? "text-foreground" : "text-muted-foreground"}`} style={{ numberOfLines: 1 }}>
          Dream
        </Text>
        <Text class="text-[11px] text-muted-foreground" style={{ numberOfLines: 1 }}>
          {d().enabled ? dreamWhen(d()) : `${dreamWhen(d())} · Off`}
        </Text>
        <If when={dreamResult(d())}>
          <Text class={`text-[11px] ${d().last && !d().last!.ok && !d().running ? "text-destructive" : "text-faint"}`} style={{ numberOfLines: 2 }}>
            {dreamResult(d())}
          </Text>
        </If>
      </View>
      <View class="hidden group-hover:flex group-focus-within:flex">
        <Button label="Dream Now" size="small" disabled={!!d().running} onPress={() => void dreamNow()} />
      </View>
      <Toggle checked={d().enabled} onChange={(e) => void setDream({ enabled: e.checked })} accessibilityLabel="Dream on" />
    </View>
  );
}

/** The dream's time, as a routine's is edited: typed as the Mac shows times, saved as "HH:MM". */
export function DreamSheet() {
  const e = () => editingDream();
  const close = () => editingDream.set(false);
  const ok = () => !!parseTime(dreamTime());
  const save = async () => {
    if (!ok()) return;
    if (await setDream({ time: parseTime(dreamTime())! })) close();
  };
  effect(() => {
    if (e()) return keymap.bind({ "mod+enter": () => void save() }, { when: "always" });
  });
  return (
    <Dialog
      open={e()}
      onOpenChange={(ev) => !ev.open && close()}
      closeOnEscape
      accessibilityLabel="Dream Time"
      animation="fade"
      backdropClass="bg-transparent"
      class="mx-auto mt-[12%] w-[360px] max-w-full gap-3 rounded-[14px] border border-border bg-popover p-4 shadow-2xl"
    >
      <If when={e()}>
        <Text role="header" class="text-[15px] font-semibold text-foreground">
          Dream Time
        </Text>
        <Text class="text-[12px] text-muted-foreground">Shepherd tidies its memory once a night, when you've been away for half an hour.</Text>
        <View class="min-h-[40px] flex-row items-center gap-2 rounded-[10px] border border-line bg-card px-3.5">
          <Text class="flex-1 text-[13px] text-foreground">Nightly at</Text>
          <Input
            value={dreamTime()}
            onChange={({ value }) => dreamTime.set(value)}
            onSubmit={() => void save()}
            submitBehavior="submit"
            autoFocus
            placeholder={timeText("03:00")}
            accessibilityLabel="Time"
            class={`h-[24px] w-[84px] rounded-[6px] border px-2 text-center text-[12px] text-foreground focus:outline-2 focus:outline-ring ${ok() ? "border-input" : "border-destructive"}`}
            style={{ fontVariant: ["tabular-nums"] }}
          />
        </View>
        <View class="-mx-4 h-px bg-line" />
        <View class="flex-row items-center justify-end gap-2">
          <Button label="Cancel" onPress={close} />
          <Button label="Save" variant="prominent" disabled={!ok()} onPress={() => void save()} />
        </View>
      </If>
    </Dialog>
  );
}

const MINUTES = [15, 30, 60, 120, 240, 480];

/** New Routine / Edit Routine: title, when, and the prompt. */
export function RoutineSheet() {
  const e = () => editing();
  const close = () => editing.set(null);
  const set = (patch: Partial<Routine>) => editing.set({ ...editing()!, ...patch });
  const s = () => e()?.schedule ?? ({ kind: "daily", time: "09:00" } as Schedule);
  const timeOk = () => s().kind === "every" || !!parseTime((s() as { time: string }).time);
  const ready = () => !!e()?.title?.trim() && !!e()?.prompt?.trim() && timeOk();
  // One save at a time: a second press (or ⌘↩) while it goes would add the routine twice.
  const busy = signal(false);
  const save = async () => {
    if (!ready() || busy()) return;
    const sc = s();
    const schedule = sc.kind === "every" ? sc : { ...sc, time: parseTime(sc.time)! };
    busy.set(true);
    const ok = await saveRoutine({ ...e()!, schedule });
    busy.set(false);
    if (ok) close();
  };
  effect(() => {
    if (e()) return keymap.bind({ "mod+enter": () => void save() }, { when: "always" });
  });
  const kindLabel = () => (s().kind === "daily" ? "Daily at" : s().kind === "weekdays" ? "Weekdays at" : "Every");
  return (
    <Dialog
      open={!!e()}
      // Kept open while it saves: a close then would leave the answer to close the next one.
      onOpenChange={(ev) => !ev.open && !busy() && close()}
      closeOnEscape={!busy()}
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
                  onChange={({ value }) => set({ schedule: { ...(s() as any), time: value } })}
                  placeholder={timeText("09:00")}
                  accessibilityLabel="Time"
                  class={`h-[24px] w-[84px] rounded-[6px] border px-2 text-center text-[12px] text-foreground focus:outline-2 focus:outline-ring ${timeOk() ? "border-input" : "border-destructive"}`}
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
        <Text class="-mb-1.5 px-1 text-[12px] font-semibold text-muted-foreground">Prompt</Text>
        <Input
          value={e()!.prompt ?? ""}
          onChange={({ value }) => set({ prompt: value })}
          multiline
          placeholder="What should the bot do? It can read every agent with the ade overview command."
          accessibilityLabel="Prompt"
          class="min-h-[96px] max-h-[200px] rounded-[10px] border border-line bg-card px-3.5 py-2.5 text-[13px] leading-[19px] text-foreground focus:outline-2 focus:outline-ring"
        />
        <View class="-mx-4 h-px bg-line" />
        <View class="flex-row items-center gap-2">
          <If when={e()!.id}>
            <Button
              label="Delete…"
              variant="destructive"
              disabled={busy()}
              onPress={async () => {
                if (await confirmRemoveRoutine(e()!)) close();
              }}
            />
          </If>
          <View class="flex-1" />
          <Button label="Cancel" disabled={busy()} onPress={close} />
          <Button label={e()!.id ? "Save" : "Add Routine"} variant="prominent" disabled={!ready() || busy()} onPress={() => void save()} />
        </View>
      </If>
    </Dialog>
  );
}

/** Shepherd's own notes, as it keeps them in its folder: PROJECTS.md (what is in flight) and
 * MEMORY.md (what it remembers, tidied by the nightly dream). Read again when shown, when its turn
 * ends, and on Reload. */
const BOT_DOCS = [
  { value: "PROJECTS.md", label: "Projects" },
  { value: "MEMORY.md", label: "Memory" },
] as const;
type BotDoc = (typeof BOT_DOCS)[number]["value"];
const botDocSig = signal<BotDoc>("PROJECTS.md");
export function BotDocsView() {
  const doc = () => botDocSig();
  const text = signal<{ doc: BotDoc; text?: string; missing?: boolean; error?: string } | null>(null);
  const loading = signal(false);
  const load = async () => {
    const id = botAgent()?.id;
    const want = doc();
    if (!id) return text.set({ doc: want, error: "Start Shepherd to see its notes." });
    loading.set(true);
    try {
      const r = await readProjectFile(id, want);
      if (doc() === want) text.set({ doc: want, text: r.text ?? "" });
    } catch (e) {
      const kind = (e as { kind?: string })?.kind;
      if (doc() === want) text.set(kind === "not_found" || /not found|no such/i.test(String((e as Error)?.message)) ? { doc: want, missing: true } : { doc: want, error: (e as Error).message });
    } finally {
      loading.set(false);
    }
  };
  // Shown, another document chosen, or the bot's turn over (it may have written them): read again.
  effect(() => {
    doc();
    botAgent()?.turn;
    botAgent()?.state === "working";
    void load();
  });
  const shown = () => (text()?.doc === doc() ? text() : null);
  return (
    <Scroll wheelLineHeight={WHEEL_LINE} class="flex-1" contentClass="mx-auto w-full max-w-[720px] gap-3 px-6 pb-10 pt-6">
      <View class="flex-row items-center gap-2 px-1">
        <Segmented<BotDoc> label="Shepherd's notes" value={doc()} onChange={(v) => botDocSig.set(v)} options={BOT_DOCS.map((d) => ({ value: d.value, label: d.label }))} />
        <Text class="flex-1 text-[12px] text-faint" style={{ numberOfLines: 1 }}>
          {doc() === "MEMORY.md" ? "What Shepherd remembers; the nightly dream tidies it." : "What Shepherd has in flight and what is done."}
        </Text>
        <Button label={loading() ? "Reading…" : "Reload"} size="small" disabled={loading()} onPress={() => void load()} />
      </View>
      <View class="rounded-[10px] border border-line bg-card px-5 py-4" accessibilityLabel={doc()}>
        <If
          when={shown()?.text}
          else={
            <Text class="text-[13px] text-muted-foreground">
              {!shown() ? "Reading…" : shown()!.error ?? (shown()!.missing ? `Shepherd hasn't written ${doc()} yet.` : `${doc()} is empty.`)}
            </Text>
          }
        >
          <TextView markdown={shown()!.text!} selectable classes={markdownClasses("text-[14px] leading-[22px]")} />
        </If>
      </View>
    </Scroll>
  );
}
