// Shepherd's own things, tabs of the pane beside its main chat (features/Work.tsx). Routines: the
// built-in nightly dream, then prompts it gets on a schedule, as Reminders lists them. Notes: what
// it wrote down, about the projects and about the user.
import { computed, effect, keymap, Scroll, signal, Text, untracked, View } from "nsh";
import { WHEEL_LINE } from "../ui/motion";
import { TextView } from "nsh/base";
import { markdownClasses } from "../ui/markdown";
import { Segmented } from "../ui/Segmented";
import { AlertDialog, Dialog, Input } from "nsh/base";
import { Menu } from "nsh/desktop";
import { tr } from "../lib/i18n";
import {
  botAgent,
  botThreads,
  readProjectFile,
  projectNotesOf,
  readProjectNotes,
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
export function lastNight(d: Dream | null, now: number): string | undefined {
  const l = d?.last;
  if (!l || !l.summary || l.skipped || now - l.at > 18 * 3_600_000) return undefined;
  return l.summary.replace(/\s*\n\s*/g, " ");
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
  return `${d.toLocaleDateString([], diff > -7 && diff < 7 ? { weekday: "short" } : { month: "short", day: "numeric" })} ${t}`;
}

export function scheduleText(s: Schedule): string {
  if (s.kind === "every") return s.minutes % 60 === 0 ? (s.minutes === 60 ? tr("Every hour") : tr("Every %{n} hours", { n: s.minutes / 60 })) : tr("Every %{n} minutes", { n: s.minutes });
  return tr(s.kind === "daily" ? "Daily at %{time}" : "Weekdays at %{time}", { time: timeText(s.time) });
}

/** When it runs, and next. */
export function routineLine(r: Routine, now = Date.now()): string {
  const parts = [scheduleText(r.schedule)];
  if (r.enabled && r.next) parts.push(tr("Next: %{when}", { when: whenText(r.next, now) }));
  if (!r.enabled) parts.push(tr("Off"));
  return parts.join(" · ");
}
/** How its last run went, on a line of its own; "" before the first. */
export const routineLast = (r: Routine, now = Date.now()): string => (r.last ? tr(r.last.ok ? "Last: ✓ %{when}" : "Last: failed · %{when}", { when: whenText(r.last.at, now) }) : "");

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
    <Scroll wheelLineHeight={WHEEL_LINE} class="flex-1" contentClass="gap-3 px-3 pb-6 pt-1">
      <View class="flex-row items-center gap-3 px-1">
        <Text class="min-w-0 flex-1 text-[12px] leading-[17px] text-muted-foreground">{tr("Shepherd gets each prompt at its time, while the app is open.")}</Text>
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
async function confirmRemoveRoutine(r: { id?: string; title?: string }) {
  const ans = await AlertDialog.show({
    title: tr("Delete the routine “%{title}”?", { title: r.title ?? "" }),
    actions: [
      { id: "cancel", label: tr("Cancel"), role: "cancel" },
      { id: "delete", label: tr("Delete Routine"), role: "destructive" },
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
      { label: tr("Edit…"), symbol: "pencil", onSelect: () => editRoutine(r()) },
      { label: tr("Run Now"), symbol: "play", onSelect: () => void runRoutineNow(r()) },
      { type: "separator" as const },
      { label: tr("Delete…"), symbol: "trash", destructive: true, onSelect: () => void confirmRemoveRoutine(r()) },
    ], at);
  return (
    <View
      class={`group min-h-[52px] flex-row items-center gap-3 px-3.5 py-2 ${props.first ? "" : "border-t border-line"}`}
      onContextMenu={(ev) => menu(ev.pagePosition)}
    >
      <Icon name="clock" size={16} tint={tint(r().enabled ? "muted-foreground" : "faint")} />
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
      <View class="hidden group-hover:flex group-focus-within:flex">
        <IconButton icon="play" label={tr("Run Now")} size="small" tone="muted" onPress={() => void runRoutineNow(r())} />
      </View>
      <Toggle checked={r().enabled} onChange={(e) => void saveRoutine({ id: r().id, enabled: e.checked })} accessibilityLabel={`${r().title} on`} />
    </View>
  );
}

// ---- the nightly dream: built in, above the user's routines -------------------------------------

/** "Nightly at 3:00 AM while you're away". */
export const dreamWhen = (d: Dream) => tr("Nightly at %{time} while you're away", { time: timeText(d.time) });

/** How the last dream went: its summary, a skip, or the error. */
export function dreamResult(d: Dream, now = Date.now()): string | undefined {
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
        <Text class="text-[12px] text-muted-foreground">{tr("Shepherd tidies its memory once a night, when you've been away for half an hour.")}</Text>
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
  const kindLabel = () => tr(s().kind === "daily" ? "Daily at" : s().kind === "weekdays" ? "Weekdays at" : "Every");
  return (
    <Dialog
      open={!!e()}
      // Kept open while it saves: a close then would leave the answer to close the next one.
      onOpenChange={(ev) => !ev.open && !busy() && close()}
      closeOnEscape={!busy()}
      accessibilityLabel={tr(e()?.id ? "Edit Routine" : "New Routine")}
      animation="fade"
      backdropClass="bg-transparent"
      class="mx-auto mt-[12%] w-[460px] max-w-full gap-3 rounded-[14px] border border-border bg-popover p-4 shadow-2xl"
    >
      <If when={e()}>
        <Text role="header" class="text-[15px] font-semibold text-foreground">
          {tr(e()!.id ? "Edit Routine" : "New Routine")}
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
                    { label: tr("Daily at…"), checked: s().kind === "daily", onSelect: () => set({ schedule: { kind: "daily", time: "time" in s() ? (s() as any).time : "09:00" } }) },
                    { label: tr("Weekdays at…"), checked: s().kind === "weekdays", onSelect: () => set({ schedule: { kind: "weekdays", time: "time" in s() ? (s() as any).time : "09:00" } }) },
                    { label: tr("Every…"), checked: s().kind === "every", onSelect: () => set({ schedule: { kind: "every", minutes: 60 } }) },
              ]}
            />
            <If
              when={s().kind === "every"}
              else={
                <Input
                  value={(s() as { time: string }).time ?? ""}
                  onChange={({ value }) => set({ schedule: { ...(s() as any), time: value } })}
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
          <Button label={tr(e()!.id ? "Save" : "Add Routine")} variant="prominent" disabled={!ready() || busy()} onPress={() => void save()} />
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
          <TextView markdown={shown()!.text!} selectable classes={markdownClasses("text-[13px] leading-[19px]")} />
        </If>
      </View>
    </Scroll>
  );
}

/** One project's notes, beside its thread: its section of PROJECTS.md. Read again when shown, when a turn
 * of its thread or of the main chat (the dream) ends, and on Reload. */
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
          {tr("What Shepherd knows about this project. It tells a worker only what its task needs. To change something, tell Shepherd.")}
        </Text>
        <IconButton icon="refresh" label={tr("Reload")} size="small" tone="muted" disabled={loading()} onPress={() => void load()} />
      </View>
      <If when={failed() && text()}>
        <Text class="px-1 text-[12px] leading-[17px] text-destructive">{tr("Couldn't read the notes again. This is how they were last read.")}</Text>
      </If>
      <View class="rounded-[10px] border border-line bg-card px-3.5 py-3" accessibilityLabel={tr("Project notes")}>
        <If
          when={text()}
          else={<Text class="text-[13px] leading-[19px] text-muted-foreground">{tr(failed() ? "Couldn't read the notes. Try Reload." : text() === undefined ? "Reading…" : "Nothing yet. Decisions you make in this thread are kept here.")}</Text>}
        >
          <TextView markdown={text()!} selectable classes={markdownClasses("text-[13px] leading-[19px]")} />
        </If>
      </View>
    </Scroll>
  );
}
