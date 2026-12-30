// Shepherd's own things, tabs of the pane beside its main chat (features/Work.tsx). Routines: the
// built-in nightly dream, then prompts it gets on a schedule, as Reminders lists them. Notes: what
// it wrote down, about the projects and about the user.
import { codeActions, followLink, linkMenu } from "./links";
import { computed, effect, keymap, Scroll, signal, Text, untracked, View } from "nsh";
import { WHEEL_LINE } from "../ui/motion";
import { TextView } from "nsh/base";
import { markdownClasses } from "../ui/markdown";
import { Segmented } from "../ui/Segmented";
import { AlertDialog, Dialog, Input } from "nsh/base";
import { Menu } from "nsh/desktop";
import { language, tr } from "../lib/i18n";
import { clockTime, fullTime } from "../lib/format";
import type { Made } from "../lib/routines";
import { tip } from "../ui/Tip";
import {
  agentById,
  botAgent,
  botThreads,
  memoryChanges,
  readProjectFile,
  projectNotesOf,
  readProjectNotes,
  projectShown,
  rulesProject,
  dream,
  dreamNow,
  refreshDream,
  refreshRoutines,
  removeRoutine,
  routines,
  runRoutineNow,
  saveRoutine,
  setDream,
  type Dream,
  type DreamLast,
  type Routine,
  type Schedule,
} from "../store";
import { Button, IconButton } from "../ui/Button";
import { Icon } from "../ui/Icon";
import { PickDown } from "../ui/PickMenu";
import { tint } from "../ui/theme";
import { Toggle } from "../ui/Toggle";

const DAY = 86_400_000;
/** What last night's dream changed, as one line: a summary from the last 18 hours, else nothing. */
export function lastNight(d: Dream | null, now: number, project?: string): string | undefined {
  const said = (l: DreamLast | undefined) => (!l || !l.summary || l.skipped || now - l.at > 18 * 3_600_000 ? undefined : l.summary.replace(/\s*\n\s*/g, " "));
  if (project) return said(d?.projects?.find((p) => p.project === project)?.last);
  // The main chat had nothing of its own: whose notes were tidied.
  const others = (d?.projects ?? []).filter((p) => said(p.last)).map((p) => `#${projectShown(p.project)}`);
  return said(d?.last) ?? (others.length ? tr("tidied the notes of %{names}", { names: others.join(", ") }) : undefined);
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
  if (ms - now < 3_600_000 && ms > now) return tr("in %{n} min", { n: Math.max(1, Math.round((ms - now) / 60_000)) });
  const d = new Date(ms);
  const day = new Date(now);
  day.setHours(0, 0, 0, 0);
  const diff = Math.floor((new Date(ms).setHours(0, 0, 0, 0) - day.getTime()) / DAY);
  const t = clock(ms);
  if (diff === 0) return tr("Today %{time}", { time: t });
  if (diff === 1) return tr("Tomorrow %{time}", { time: t });
  if (diff === -1) return tr("Yesterday %{time}", { time: t });
  return `${dateText(ms, diff > -7 && diff < 7 ? { weekday: true } : { day: true })} ${t}`;
}

/** "Wed", "Dec 30" or "Wed, Dec 30" in the app's language, written out for Chinese: the runtime names days in the
 * Mac's language, whatever is asked for. */
export function dateText(ms: number, o: { weekday?: boolean; day?: boolean; year?: boolean }): string {
  const d = new Date(ms);
  if (language() === "zh") return [o.day ? `${o.year ? `${d.getFullYear()}年` : ""}${d.getMonth() + 1}月${d.getDate()}日` : "", o.weekday ? `周${"日一二三四五六"[d.getDay()]}` : ""].filter(Boolean).join(" ");
  return d.toLocaleDateString([], { ...(o.weekday ? { weekday: "short" } : {}), ...(o.day ? { month: "short", day: "numeric" } : {}), ...(o.year ? { year: "numeric" } : {}) });
}
/** A day as a routine's time names it: "Today", "Tomorrow", "Wed, Dec 30". */
export function dayText(ms: number, now = Date.now()): string {
  const diff = Math.round((new Date(ms).setHours(0, 0, 0, 0) - new Date(now).setHours(0, 0, 0, 0)) / DAY);
  return diff === 0 ? tr("Today") : diff === 1 ? tr("Tomorrow") : dateText(ms, { weekday: true, day: true, year: Math.abs(ms - now) > 180 * DAY });
}
/** "Mon", as the Mac shows it (2023 began on a Sunday). */
const weekday = (d: number) => dateText(new Date(2023, 0, 1 + d).getTime(), { weekday: true });
/** Monday first, as the editor has them. */
const inOrder = (days: readonly number[]) => [...days].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7));
/** A reminder that has gone. */
const isGone = (r: Routine) => r.schedule.kind === "once" && !r.enabled && !!r.last?.ok;

export function scheduleText(s: Schedule, now = Date.now()): string {
  if (s.kind === "once") return tr("Once · %{when}", { when: `${dayText(s.at, now)} ${clock(s.at)}` });
  if (s.kind === "weekly") return tr("%{days} at %{time}", { days: inOrder(s.days).map(weekday).join(language() === "zh" ? "、" : ", "), time: timeText(s.time) });
  if (s.kind === "every") return s.minutes % 60 === 0 ? (s.minutes === 60 ? tr("Every hour") : tr("Every %{n} hours", { n: s.minutes / 60 })) : tr("Every %{n} minutes", { n: s.minutes });
  return tr(s.kind === "daily" ? "Daily at %{time}" : "Weekdays at %{time}", { time: timeText(s.time) });
}

/** When it runs, and next. */
export function routineLine(r: Routine, now = Date.now(), here?: string): string {
  const parts = [scheduleText(r.schedule, now)];
  if (r.queued) parts.push(tr("Waiting for Shepherd"));
  if (r.enabled && r.next && r.schedule.kind !== "once") parts.push(tr("Next: %{when}", { when: r.schedule.kind === "weekly" && r.next - now >= 3_600_000 ? dayText(r.next, now) : whenText(r.next, now) }));
  if (!r.enabled) parts.push(isGone(r) ? tr("Done") : tr("Off"));
  const to = r.thread && r.thread !== here ? agentById(r.thread) : undefined;
  if (to) parts.push(to.thread?.project ? `#${to.thread.project}` : to.title);
  return parts.join(" · ");
}
/** How its last run went, on a line of its own; "" before the first. */
export const routineLast = (r: Routine, now = Date.now()): string => (r.last && !r.queued && !isGone(r) ? tr(r.last.ok ? "Last: ✓ %{when}" : "Last: failed · %{when}", { when: whenText(r.last.at, now) }) : "");

const TEMPLATES: Omit<Routine, "id" | "createdAt" | "enabled">[] = [
  { title: "Morning summary", schedule: { kind: "weekdays", time: "09:00" }, prompt: "Read `ade today --yesterday`, `ade today` and `ade overview`, and tell me in a few lines what my agents did since yesterday and what needs me today." },
  { title: "Check on workers", schedule: { kind: "every", minutes: 60 }, prompt: "Check on the workers you dispatched. Only tell me if one needs me, failed, or finished." },
];

const editing = signal<Partial<Routine> | null>(null);
/** The sheet shows a time as the Mac does ("9:00 AM"); it is saved as "HH:MM". */
const editRoutine = (r: Partial<Routine>) => {
  const s = r.schedule;
  if (s?.kind === "once") onceTime.set(clock(s.at));
  editing.set({ ...r, schedule: s && "time" in s ? { ...s, time: timeText(s.time) } : s });
};
/** The moment as it was, when only its seconds differ: its time wasn't changed. */
const sameMinute = (at: number, was?: Schedule) => (was?.kind === "once" && Math.floor(was.at / 60_000) === Math.floor(at / 60_000) ? was.at : at);
/** A reminder's time as typed; its day is in the schedule. */
const onceTime = signal("");
/** The moment they name together, or null. */
function onceAt(at: number): number | null {
  const t = parseTime(onceTime());
  if (!t) return null;
  const [h, m] = t.split(":").map(Number) as [number, number];
  return new Date(at).setHours(h, m, 0, 0);
}

export function RoutinesView() {
  void refreshRoutines();
  void refreshDream();
  // The "next" times move on: read again each minute while the list shows.
  effect(() => {
    const t = setInterval(() => void refreshRoutines(), 60_000);
    return () => clearInterval(t);
  });
  // What is still to come first; reminders that have gone after it.
  const list = () => [...(routines() ?? [])].sort((a, b) => Number(isGone(a)) - Number(isGone(b)));
  return (
    <Scroll wheelLineHeight={WHEEL_LINE} class="flex-1" contentClass="gap-3 px-3 pb-6 pt-1">
      <View class="flex-row items-center gap-3 px-1">
        <Text class="min-w-0 flex-1 text-[12px] leading-[17px] text-muted-foreground">{tr("Ask Shepherd for a reminder or a routine, or add one here. They run while the app is open.")}</Text>
        <Button label={tr("New Routine")} size="small" onPress={() => editRoutine({ title: "", prompt: "", schedule: { kind: "daily", time: "09:00" }, enabled: true })} />
      </View>
      <If when={dream()}>
        <View class="overflow-hidden rounded-[10px] border border-line bg-card" role="list" accessibilityLabel={tr("Built in")}>
          <DreamRow d={dream()!} />
        </View>
      </If>
      <If
        when={list().length}
        else={
          <View class="items-center gap-3 rounded-[10px] border border-line bg-card px-4 py-6">
            <Icon name="clock" size={22} tint={tint("muted-foreground")} />
            <Text class="text-[13px] font-medium text-foreground">{tr("No routines yet")}</Text>
            <Text class="max-w-[360px] text-center text-[12px] text-muted-foreground">{tr("A routine sends Shepherd a prompt on a schedule: a morning summary, or a check on its workers every hour.")}</Text>
            <View class="flex-row flex-wrap justify-center gap-2">
              <Each of={TEMPLATES} key={(t) => t.title}>
                {(t) => <Button label={tr(t().title)} size="small" onPress={() => editRoutine({ ...t(), enabled: true })} />}
              </Each>
            </View>
          </View>
        }
      >
        <View class="overflow-hidden rounded-[10px] border border-line bg-card" role="list" accessibilityLabel={tr("Routines")}>
          <Each of={list()} key={(r) => r.id}>
            {(r, i) => <RoutineRow r={r()} first={i() === 0} />}
          </Each>
        </View>
      </If>
    </Scroll>
  );
}

/** Delete a routine once the user says so. True when it went. */
async function confirmRemoveRoutine(r: Partial<Routine>) {
  const ans = await AlertDialog.show({
    title: tr(r.schedule?.kind === "once" ? "Delete the reminder “%{title}”?" : "Delete the routine “%{title}”?", { title: r.title ?? "" }),
    actions: [
      { id: "cancel", label: tr("Cancel"), role: "cancel" },
      { id: "delete", label: tr(r.schedule?.kind === "once" ? "Delete Reminder" : "Delete Routine"), role: "destructive" },
    ],
  });
  if (ans.action !== "delete") return false;
  await removeRoutine(r.id!);
  return true;
}

const routineMenu = (r: Routine, at?: { x: number; y: number }) =>
  Menu.popup([
    { label: tr("Edit…"), symbol: "pencil", onSelect: () => editRoutine(r) },
    ...(isGone(r) || r.queued ? [] : [{ label: tr("Run Now"), symbol: "play", onSelect: () => void runRoutineNow(r) }]),
    { type: "separator" as const },
    { label: tr("Delete…"), symbol: "trash", destructive: true, onSelect: () => void confirmRemoveRoutine(r) },
  ], at);

/** A routine Shepherd made or changed, in the reply that says so: what it is and when, as it is now. A press edits it. */
export function RoutineCard(props: { made: Made; /** The thread it is shown in: not named there. */ here?: string }) {
  untracked(() => routines() === null && void refreshRoutines());
  const r = computed(() => routines()?.find((x) => x.id === props.made.id));
  const title = () => r()?.title ?? (props.made.title || tr("Routine"));
  const once = () => (r() ? r()!.schedule.kind === "once" : props.made.once);
  const line = () => (r() ? routineLine(r()!, Date.now(), props.here) : routines() === null ? "" : tr("Deleted"));
  return (
    <View class={`group -mx-1.5 flex-row items-center rounded-[8px] ${r() ? "hover:bg-hover" : ""}`} onContextMenu={(ev) => r() && routineMenu(r()!, ev.pagePosition)}>
      <View
        role={r() ? "button" : undefined}
        focusable={!!r()}
        accessibilityLabel={`${title()}. ${line()}${r() ? `. ${tr("Edit")}` : ""}`}
        onPress={() => r() && editRoutine(r()!)}
        class="min-w-0 flex-1 flex-row items-center gap-2.5 rounded-[8px] px-1.5 py-1.5 focus-visible:outline-2 focus-visible:outline-ring"
      >
        <Icon name={once() ? "bell" : "clock"} size={14} tint={tint(r()?.enabled ? "muted-foreground" : "faint")} />
        <View class="min-w-0 flex-1">
          <Text class={`text-[13px] font-medium ${r()?.enabled ? "text-foreground" : "text-muted-foreground"}`} style={{ numberOfLines: 1 }}>{title()}</Text>
          <Text class="text-[11px] text-muted-foreground" style={{ numberOfLines: 1 }}>{line()}</Text>
        </View>
      </View>
      <If when={r()}>
        <View class="pr-1">
          <IconButton icon="more" label={tr("More for %{name}", { name: title() })} size="small" tone="muted" onPress={() => routineMenu(r()!)} />
        </View>
      </If>
    </View>
  );
}

/** Checks that had nothing to report, one after another, as one small line; a press opens what there is under it. */
export function QuietChecks(props: { names: string[]; times: number; ts?: string; mute?: boolean; center?: boolean; open?: boolean; onPress?: () => void }) {
  const who = () => (props.names.length > 1 ? tr("%{n} checks", { n: props.times }) : props.names[0]!);
  const rest = () => (props.names.length === 1 && props.times > 1 ? `× ${props.times} ` : "") + "· " + [tr(props.mute ? "Ended without a word" : "Nothing to report"), clockTime(props.ts)].filter(Boolean).join(" · ");
  return (
    <View
      role={props.onPress ? "button" : undefined}
      focusable={!!props.onPress}
      accessibilityLabel={`${who()} ${rest()}`}
      accessibilityState={props.onPress ? { expanded: !!props.open } : undefined}
      onPress={props.onPress}
      tooltip={tip([props.names.join(", "), fullTime(props.ts)].filter(Boolean).join("\n"))}
      class={`max-w-full flex-row items-center gap-1.5 rounded-[6px] px-1.5 py-0.5 ${props.center ? "self-center" : "-ml-1.5 self-start"} ${props.onPress ? "hover:bg-hover active:bg-pressed" : ""} focus-visible:outline-2 focus-visible:outline-ring`}
    >
      <Icon name="clock" size={11} tint={tint("faint")} />
      {/* A long name gives way; what is said of it doesn't. */}
      <View class="min-w-0 shrink flex-row items-center gap-[3px]">
        <Text class="min-w-0 shrink text-[11px] font-medium text-muted-foreground" style={{ numberOfLines: 1 }}>{who()}</Text>
        <Text class="shrink-0 text-[11px] font-medium text-muted-foreground">{rest()}</Text>
      </View>
      <If when={props.onPress}>
        <Icon name={props.open ? "chevron-down" : "chevron-right"} size={9} tint={tint("faint")} />
      </If>
    </View>
  );
}

function RoutineRow(props: { r: Routine; first: boolean }) {
  const r = () => props.r;
  const menu = (at?: { x: number; y: number }) => routineMenu(r(), at);
  return (
    <View
      class={`group min-h-[52px] flex-row items-center gap-3 px-3.5 py-2 ${props.first ? "" : "border-t border-line"}`}
      onContextMenu={(ev) => menu(ev.pagePosition)}
    >
      <Icon name={r().schedule.kind === "once" ? "bell" : "clock"} size={16} tint={tint(r().enabled ? "muted-foreground" : "faint")} />
      <View
        role="button"
        focusable
        onPress={() => editRoutine(r())}
        accessibilityLabel={`${r().title}. ${routineLine(r())}.${routineLast(r()) ? ` ${routineLast(r())}.` : ""} ${tr("Edit")}`}
        class="min-w-0 flex-1 gap-0.5 rounded-[4px] focus-visible:outline-2 focus-visible:outline-ring"
      >
        <Text class={`text-[13px] ${r().enabled ? "text-foreground" : "text-muted-foreground"}`} style={{ numberOfLines: 1 }}>
          {r().title}
        </Text>
        <Text class="text-[11px] text-muted-foreground" style={{ numberOfLines: 1 }}>
          {routineLine(r())}
        </Text>
        <If when={routineLast(r())}>
          <Text class={`text-[11px] ${r().last!.ok ? "text-faint" : "text-destructive"}`} style={{ numberOfLines: 1 }}>
            {routineLast(r())}
          </Text>
        </If>
      </View>
      <If when={!isGone(r()) && !r().queued}>
        <View class="hidden group-hover:flex group-focus-within:flex">
          <IconButton icon="play" label={tr("Run Now")} size="small" tone="muted" onPress={() => void runRoutineNow(r())} />
        </View>
        <Toggle checked={r().enabled} onChange={(e) => void saveRoutine({ id: r().id, enabled: e.checked })} accessibilityLabel={tr("%{name} on", { name: r().title })} />
      </If>
    </View>
  );
}

// ---- the nightly dream: built in, above the user's routines -------------------------------------

/** "Nightly at 3:00 AM while you're away". */
export const dreamWhen = (d: Dream) => tr("Nightly at %{time} while you're away", { time: timeText(d.time) });

/** How the last dream went: its summary, a skip, or the error. */
export function dreamResult(d: Pick<Dream, "last" | "running">, now = Date.now()): string | undefined {
  const l = d.last;
  if (d.running) return tr("Dreaming…");
  if (!l) return undefined;
  const when = whenText(l.at, now);
  if (l.skipped) return `${tr(l.skipped === "busy" ? "Skipped: you were busy" : "Skipped: nothing new")} · ${when}`;
  if (!l.ok) return `${l.error ?? tr("Failed")} · ${when}`;
  if (!l.summary) return tr("Dreamt %{when}", { when });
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
        { label: tr("Change Time…"), symbol: "clock", onSelect: () => editDreamTime(d()) },
        { label: tr("Dream Now"), symbol: "moon.zzz", disabled: !!d().running, onSelect: () => void dreamNow() },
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
        accessibilityLabel={`${tr("Dream")}. ${dreamWhen(d())}${dreamResult(d()) ? `. ${dreamResult(d())}` : ""}. ${tr("Change time")}`}
        class="min-w-0 flex-1 gap-0.5 rounded-[4px] focus-visible:outline-2 focus-visible:outline-ring"
      >
        <Text class={`text-[13px] ${d().enabled ? "text-foreground" : "text-muted-foreground"}`} style={{ numberOfLines: 1 }}>
          {tr("Dream")}
        </Text>
        <Text class="text-[11px] text-muted-foreground" style={{ numberOfLines: 1 }}>
          {d().enabled ? dreamWhen(d()) : `${dreamWhen(d())} · ${tr("Off")}`}
        </Text>
        <If when={dreamResult(d())}>
          <Text class={`text-[11px] ${d().last && !d().last!.ok && !d().running ? "text-destructive" : "text-faint"}`} style={{ numberOfLines: 2 }}>
            {dreamResult(d())}
          </Text>
        </If>
      </View>
      <View class="hidden group-hover:flex group-focus-within:flex">
        <IconButton icon="play" label={tr("Dream Now")} size="small" tone="muted" disabled={!!d().running} onPress={() => void dreamNow()} />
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
      accessibilityLabel={tr("Dream Time")}
      animation="fade"
      backdropClass="bg-transparent"
      class="mx-auto mt-[12%] w-[360px] max-w-full gap-3 rounded-[14px] border border-border bg-popover p-4 shadow-2xl"
    >
      <If when={e()}>
        <Text role="header" class="text-[15px] font-semibold text-foreground">
          {tr("Dream Time")}
        </Text>
        <Text class="text-[12px] text-muted-foreground">{tr("Each thread tidies its own notes once a night, when you've been away for half an hour.")}</Text>
        <View class="min-h-[40px] flex-row items-center gap-2 rounded-[10px] border border-line bg-card px-3.5">
          <Text class="flex-1 text-[13px] text-foreground">{tr("Nightly at")}</Text>
          <Input
            value={dreamTime()}
            onChange={({ value }) => dreamTime.set(value)}
            onSubmit={() => void save()}
            submitBehavior="submit"
            autoFocus
            placeholder={timeText("03:00")}
            accessibilityLabel={tr("Time")}
            class={`h-[24px] w-[84px] rounded-[6px] border px-2 text-center text-[12px] text-foreground focus:outline-2 focus:outline-ring ${ok() ? "border-input" : "border-destructive"}`}
            style={{ fontVariant: ["tabular-nums"] }}
          />
        </View>
        <View class="-mx-4 h-px bg-line" />
        <View class="flex-row items-center justify-end gap-2">
          <Button label={tr("Cancel")} onPress={close} />
          <Button label={tr("Save")} variant="prominent" disabled={!ok()} onPress={() => void save()} />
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
  const once = () => (s().kind === "once" ? (s() as { at: number }).at : 0);
  /** A reminder that has gone, or was moved, needs a time still to come. */
  const ahead = () => (onceAt(once()) ?? 0) > Date.now();
  const timeOk = () => { const x = s(); return x.kind === "every" ? true : x.kind === "once" ? ahead() : !!parseTime(x.time); };
  const daysOk = () => { const x = s(); return x.kind !== "weekly" || x.days.length > 0; };
  /** A reminder is called one, here too. */
  const name = () => tr(s().kind === "once" ? (e()?.id ? "Edit Reminder" : "New Reminder") : e()?.id ? "Edit Routine" : "New Routine");
  const typed = () => { const x = s(); return x.kind === "once" ? onceTime() : "time" in x ? x.time : "09:00"; };
  const pickOnce = () => {
    onceTime.set(typed());
    set({ schedule: { kind: "once", at: Date.now() + DAY } });
  };
  /** The next two weeks, and the day it has when that is later. */
  const dayItems = () => {
    const days = Array.from({ length: 14 }, (_, i) => { const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() + i); return d.getTime(); });
    const same = (a: number) => new Date(a).toDateString() === new Date(once()).toDateString();
    if (once() > days.at(-1)! && !days.some(same)) days.push(once());
    return days.map((d) => ({ label: dayText(d), checked: same(d), onSelect: () => set({ schedule: { kind: "once", at: d } }) }));
  };
  const ready = () => !!e()?.title?.trim() && !!e()?.prompt?.trim() && timeOk() && daysOk();
  // One save at a time: a second press (or ⌘↩) while it goes would add the routine twice.
  const busy = signal(false);
  const save = async () => {
    if (!ready() || busy()) return;
    const sc = s();
    const before = routines()?.find((x) => x.id === e()!.id);
    const schedule: Schedule = sc.kind === "every" ? sc : sc.kind === "once" ? { kind: "once", at: sameMinute(onceAt(sc.at)!, before?.schedule) } : { ...sc, time: parseTime(sc.time)! };
    busy.set(true);
    // (Whether it is on is the core's to say: given a new time, one that has gone goes again.)
    const { id, title, prompt } = e()!;
    const ok = await saveRoutine({ ...(id ? { id } : {}), title, prompt, schedule });
    busy.set(false);
    if (ok) close();
  };
  effect(() => {
    if (e()) return keymap.bind({ "mod+enter": () => void save() }, { when: "always" });
  });
  const kindLabel = () => tr({ once: "Once", daily: "Daily at", weekdays: "Weekdays at", weekly: "Weekly at", every: "Every" }[s().kind]);
  return (
    <Dialog
      open={!!e()}
      // Kept open while it saves: a close then would leave the answer to close the next one.
      onOpenChange={(ev) => !ev.open && !busy() && close()}
      closeOnEscape={!busy()}
      accessibilityLabel={name()}
      animation="fade"
      backdropClass="bg-transparent"
      class="mx-auto mt-[12%] w-[460px] max-w-full gap-3 rounded-[14px] border border-border bg-popover p-4 shadow-2xl"
    >
      <If when={e()}>
        <Text role="header" class="text-[15px] font-semibold text-foreground">
          {name()}
        </Text>
        <View class="overflow-hidden rounded-[10px] border border-line bg-card">
          <View class="min-h-[40px] flex-row items-center gap-3 border-b border-line px-3.5">
            <Text class="w-[64px] text-[13px] text-foreground">{tr("Title")}</Text>
            <Input
              value={e()!.title ?? ""}
              onChange={({ value }) => set({ title: value })}
              autoFocus={!e()!.id}
              placeholder={tr("Morning summary")}
              accessibilityLabel={tr("Title")}
              class="h-[26px] flex-1 rounded-[6px] px-1 text-[13px] text-foreground focus:outline-2 focus:outline-ring"
            />
          </View>
          <View class="min-h-[40px] flex-row items-center gap-2 px-3.5">
            <Text class="w-[64px] text-[13px] text-foreground">{tr("When")}</Text>
            <PickDown
              placement="bottom"
              label={kindLabel()}
              a11y={`${tr("Schedule")}: ${kindLabel()}`}
              items={() => [
                    { label: tr("Once…"), checked: s().kind === "once", onSelect: () => s().kind !== "once" && pickOnce() },
                    { label: tr("Daily at…"), checked: s().kind === "daily", onSelect: () => set({ schedule: { kind: "daily", time: typed() } }) },
                    { label: tr("Weekdays at…"), checked: s().kind === "weekdays", onSelect: () => set({ schedule: { kind: "weekdays", time: typed() } }) },
                    { label: tr("Weekly at…"), checked: s().kind === "weekly", onSelect: () => s().kind !== "weekly" && set({ schedule: { kind: "weekly", days: [new Date().getDay()], time: typed() } }) },
                    { label: tr("Every…"), checked: s().kind === "every", onSelect: () => set({ schedule: { kind: "every", minutes: 60 } }) },
              ]}
            />
            <If when={s().kind === "once"}>
              <PickDown placement="bottom" label={dayText(once())} a11y={`${tr("Day")}: ${dayText(once())}`} items={dayItems} />
            </If>
            <If
              when={s().kind === "every"}
              else={
                <Input
                  value={typed()}
                  onChange={({ value }) => (s().kind === "once" ? onceTime.set(value) : set({ schedule: { ...(s() as any), time: value } }))}
                  placeholder={timeText("09:00")}
                  accessibilityLabel={tr("Time")}
                  class={`h-[24px] w-[84px] rounded-[6px] border px-2 text-center text-[12px] text-foreground focus:outline-2 focus:outline-ring ${timeOk() ? "border-input" : "border-destructive"}`}
                  style={{ fontVariant: ["tabular-nums"] }}
                />
              }
            >
              <PickDown
              placement="bottom"
                label={scheduleText(s()).replace(/^(Every |每 ?)/, "")}
                a11y={tr("How often")}
                items={() => MINUTES.map((m) => ({ label: scheduleText({ kind: "every", minutes: m }).replace(/^(Every |每 ?)/, ""), checked: (s() as any).minutes === m, onSelect: () => set({ schedule: { kind: "every", minutes: m } }) }))}
              />
            </If>
          </View>
          <If when={s().kind === "weekly"}>
            <View class="flex-row items-center gap-1 px-3.5 pb-2.5 pl-[91px]" role="group" accessibilityLabel={tr("Days")}>
              <Each of={[1, 2, 3, 4, 5, 6, 0]} key={(d) => d}>
                {(d) => {
                  const days = () => (s().kind === "weekly" ? (s() as { days: number[] }).days : []);
                  const on = () => days().includes(d());
                  return (
                    <View
                      role="checkbox"
                      focusable
                      accessibilityLabel={weekday(d())}
                      accessibilityState={{ checked: on() }}
                      onPress={() => set({ schedule: { ...(s() as Extract<Schedule, { kind: "weekly" }>), days: (on() ? days().filter((x) => x !== d()) : [...days(), d()]).sort() } })}
                      class={`h-[24px] min-w-[38px] items-center justify-center rounded-[6px] border px-1.5 ${on() ? "border-primary bg-selection" : "border-input hover:bg-hover"} focus-visible:outline-2 focus-visible:outline-ring`}
                    >
                      <Text class={`text-[12px] ${on() ? "font-medium text-foreground" : "text-muted-foreground"}`}>{weekday(d())}</Text>
                    </View>
                  );
                }}
              </Each>
            </View>
          </If>
          {/* Under the days: they stay where the pointer is. */}
          <If when={(s().kind === "once" && !!onceAt(once()) && !ahead()) || !daysOk()}>
            <Text class="px-3.5 pb-2 pl-[91px] text-[12px] text-destructive">{tr(daysOk() ? "That time has passed" : "Choose a day")}</Text>
          </If>
        </View>
        <Text class="-mb-1.5 px-1 text-[12px] font-semibold text-muted-foreground">{tr("Prompt")}</Text>
        <Input
          value={e()!.prompt ?? ""}
          onChange={({ value }) => set({ prompt: value })}
          multiline
          placeholder={tr("What should the bot do? It can read every agent with the ade overview command.")}
          accessibilityLabel={tr("Prompt")}
          class="min-h-[96px] max-h-[200px] rounded-[10px] border border-line bg-card px-3.5 py-2.5 text-[13px] leading-[19px] text-foreground focus:outline-2 focus:outline-ring"
        />
        <View class="-mx-4 h-px bg-line" />
        <View class="flex-row items-center gap-2">
          <If when={e()!.id}>
            <Button
              label={tr("Delete…")}
              variant="destructive"
              disabled={busy()}
              onPress={async () => {
                if (await confirmRemoveRoutine(e()!)) close();
              }}
            />
          </If>
          <View class="flex-1" />
          <Button label={tr("Cancel")} disabled={busy()} onPress={close} />
          <Button label={tr(e()!.id ? "Save" : s().kind === "once" ? "Add Reminder" : "Add Routine")} variant="prominent" disabled={!ready() || busy()} onPress={() => void save()} />
        </View>
      </If>
    </Dialog>
  );
}

/** Shepherd's own notes, as it keeps them in its folder: PROJECTS.md (a section per project) and
 * MEMORY.md (what it remembers, tidied by the nightly dream). Read again when shown, when its turn
 * ends, and on Reload. */
const BOT_DOCS = [
  { value: "PROJECTS.md", label: "Projects" },
  { value: "MEMORY.md", label: "About you" },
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
    if (!id) return text.set({ doc: want, error: tr("Start Shepherd to see its notes.") });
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
    // (A line taken back in the chat.)
    memoryChanges();
    void load();
  });
  const shown = () => (text()?.doc === doc() ? text() : null);
  return (
    <Scroll wheelLineHeight={WHEEL_LINE} class="flex-1" contentClass="gap-3 px-3 pb-6 pt-1">
      <View class="flex-row items-center gap-2 px-1">
        <View class="-ml-2">
          <PickDown
            keep
            placement="bottom"
            width={200}
            label={tr(BOT_DOCS.find((d) => d.value === doc())!.label)}
            a11y={`${tr("Shepherd's notes")}: ${tr(BOT_DOCS.find((d) => d.value === doc())!.label)}`}
            items={() => BOT_DOCS.map((d) => ({ label: tr(d.label), detail: d.value, checked: d.value === doc(), onSelect: () => botDocSig.set(d.value) }))}
          />
        </View>
        <View class="flex-1" />
        <IconButton icon="refresh" label={tr("Reload")} size="small" tone="muted" disabled={loading()} onPress={() => void load()} />
      </View>
      <Text class="px-1 text-[12px] text-muted-foreground">
        {tr(doc() === "MEMORY.md" ? "What Shepherd remembers; the nightly dream tidies it." : "What each project is for, what you decided, and what comes next.")}
      </Text>
      <View class="rounded-[10px] border border-line bg-card px-3.5 py-3" accessibilityLabel={doc()}>
        <If
          when={shown()?.text}
          else={
            <Text class="text-[13px] text-muted-foreground">
              {!shown() ? tr("Reading…") : shown()!.error ?? tr(shown()!.missing ? "Shepherd hasn't written %{file} yet." : "%{file} is empty.", { file: doc() })}
            </Text>
          }
        >
          <TextView markdown={shown()!.text!} selectable links="report" onLinkPress={(e) => followLink(botAgent()?.id ?? "", e)} {...linkMenu()} codeBlockActions={codeActions()} classes={markdownClasses("text-[13px] leading-[19px]")} />
        </If>
      </View>
    </Scroll>
  );
}

/** Its thread tidies these notes once a night, on unless the user turns it off here. */
function NightlyRow(props: { project: string }) {
  void refreshDream();
  const own = () => dream()?.projects?.find((p) => p.project === props.project);
  const on = () => !!dream()?.enabled && !!own()?.on;
  const line = () => (!dream()?.enabled ? tr("The nightly dream is off (main chat ▸ Routines)") : dreamResult(own()!) ?? dreamWhen(dream()!));
  return (
    <If when={own()}>
      <View class="group min-h-[44px] flex-row items-center gap-3 rounded-[10px] border border-line bg-card px-3.5 py-2">
        <Icon name="moon" size={14} tint={tint(on() ? "muted-foreground" : "faint")} />
        <View class="min-w-0 flex-1 gap-0.5" accessible accessibilityLabel={`${tr("Tidied every night")}. ${line()}`}>
          <Text class={`text-[13px] ${on() ? "text-foreground" : "text-muted-foreground"}`} style={{ numberOfLines: 1 }}>{tr("Tidied every night")}</Text>
          <Text class={`text-[11px] ${on() && own()!.last && !own()!.last!.ok && !own()!.running ? "text-destructive" : "text-faint"}`} style={{ numberOfLines: 1 }} tooltip={tip(line())}>{line()}</Text>
        </View>
        <View class="hidden group-hover:flex group-focus-within:flex">
          <IconButton icon="play" label={tr("Tidy Now")} size="small" tone="muted" disabled={!!dream()?.running} onPress={() => void dreamNow(props.project)} />
        </View>
        <Toggle checked={on()} disabled={!dream()?.enabled} onChange={(e) => void setDream({ project: props.project, enabled: e.checked })} accessibilityLabel={tr("Tidied every night")} />
      </View>
    </If>
  );
}

/** One project's notes, beside its thread: its section of PROJECTS.md. Read again when shown, when a turn
 * of its thread ends (the dream too), and on Reload. */
export function ProjectNotesView(props: { project: string }) {
  const project = props.project;
  const text = () => projectNotesOf(project);
  const failed = signal(false);
  const loading = signal(false);
  let asked = 0;
  const load = async () => {
    const mine = ++asked;
    loading.set(true);
    try {
      await readProjectNotes(project);
      if (mine === asked) failed.set(false);
    } catch {
      if (mine === asked) failed.set(true);
    } finally {
      if (mine === asked) loading.set(false);
    }
  };
  const turns = computed(() => botThreads().filter((t) => t.id === botAgent()?.id || rulesProject(t) === project).map((t) => `${t.id} ${t.turn} ${t.state === "working"}`).join("\n"));
  effect(() => {
    turns();
    untracked(() => void load());
  });
  return (
    <Scroll wheelLineHeight={WHEEL_LINE} class="flex-1" contentClass="gap-3 px-3 pb-6 pt-1">
      <View class="flex-row items-start gap-2 px-1">
        <Text class="min-w-0 flex-1 text-[12px] leading-[17px] text-muted-foreground">
          {tr("What this project is for and what you agreed. Agreed lines go to every worker. To change something, tell Shepherd.")}
        </Text>
        <IconButton icon="refresh" label={tr("Reload")} size="small" tone="muted" disabled={loading()} onPress={() => void load()} />
      </View>
      <NightlyRow project={project} />
      <If when={failed() && text()}>
        <Text class="px-1 text-[12px] leading-[17px] text-destructive">{tr("Couldn't read the notes again. This is how they were last read.")}</Text>
      </If>
      <View class="rounded-[10px] border border-line bg-card px-3.5 py-3" accessibilityLabel={tr("Project notes")}>
        <If
          when={text()}
          else={<Text class="text-[13px] leading-[19px] text-muted-foreground">{tr(failed() ? "Couldn't read the notes. Try Reload." : text() === undefined ? "Reading…" : "Nothing yet. Decisions you make in this thread are kept here.")}</Text>}
        >
          <TextView markdown={text()!} selectable links="report" onLinkPress={(e) => followLink(botAgent()?.id ?? "", e)} {...linkMenu()} codeBlockActions={codeActions()} classes={markdownClasses("text-[13px] leading-[19px]")} />
        </If>
      </View>
    </Scroll>
  );
}
