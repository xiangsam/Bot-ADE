// Today, beside Shepherd's main chat: what waits for the user anywhere, then what came of the day in every project
// and on every machine, a row for each agent (and each routine that had something to say), by the part of the day.
// The days before are a press away. The core keeps the rows (its today.ts).
import { cleanup, computed, effect, Scroll, signal, Text, untracked, View } from "nsh";
import { tr } from "../lib/i18n";
import { isBusy } from "../lib/status";
import { agentById, agents, botAgent, days, daysShown, goToItem, isRemote, machineName, needsAnywhere, openRules, projectShown, refreshDays, ruleAsks, select, setWorkTab, threadKind, type DayRow } from "../store";
import type { Agent } from "../lib/core";
import { Icon, ProviderGlyph } from "../ui/Icon";
import { WHEEL_LINE } from "../ui/motion";
import { PickDown } from "../ui/PickMenu";
import { tint } from "../ui/theme";
import { TopFade } from "../ui/TopFade";
import { tip } from "../ui/Tip";
import { dateText, dayText } from "./BotHub";

const two = (n: number) => String(n).padStart(2, "0");
export const dayKey = (ms: number) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
};
/** Noon of a day, by its key: for its name. */
const noon = (key: string) => {
  const [y, m, d] = key.split("-").map(Number) as [number, number, number];
  return new Date(y, m - 1, d, 12).getTime();
};
const dayName = (key: string, now: number) => (key === dayKey(noon(dayKey(now)) - 86_400_000) ? tr("Yesterday") : dayText(noon(key), now));
const PARTS = [
  { from: 18, title: "Evening" },
  { from: 12, title: "Afternoon" },
  { from: 5, title: "Morning" },
  { from: 0, title: "Night" },
];
/** A day's rows by the part of it they came in, the latest first; and the checks that found nothing. */
export function partsOf(rows: readonly DayRow[]): { parts: { title: string; rows: DayRow[] }[]; quiet: number } {
  const said = rows.filter((r) => !r.quiet).sort((a, b) => b.at - a.at);
  const part = (r: DayRow) => PARTS.find((p) => new Date(r.at).getHours() >= p.from)!.title;
  return {
    parts: PARTS.map((p) => ({ title: p.title, rows: said.filter((r) => part(r) === p.title) })).filter((p) => p.rows.length),
    quiet: rows.reduce((n, r) => n + (r.quiet ? r.turns : 0), 0),
  };
}

export function TodayView() {
  void refreshDays();
  daysShown.set(untracked(daysShown) + 1);
  cleanup(() => daysShown.set(untracked(daysShown) - 1));
  const now = signal(Date.now());
  effect(() => {
    const t = setInterval(() => now.set(Date.now()), 30_000);
    return () => clearInterval(t);
  });
  const today = computed(() => dayKey(now()));
  /** The day looked at; today goes on to the next at midnight. */
  const picked = signal<string | null>(null);
  const day = () => picked() ?? today();
  const shown = computed(() => partsOf((days() ?? []).filter((r) => r.day === day())));
  const others = () => [...new Set((days() ?? []).map((r) => r.day))].filter((d) => d < today()).sort().reverse();
  const live = () => day() === today();
  // As the Work tab beside it has them, and the user's own agents too.
  const needs = computed(() => (live() ? needsAnywhere() : []));
  const rules = computed(() => (live() ? ruleAsks() : []));
  const working = computed(() => (live() ? agents().filter((a) => isBusy(a) && a.provider !== "shell" && !a.role).length : 0));
  const none = () => !shown().parts.length && !needs().length && !rules().length;
  const more = () => [shown().quiet ? tr(shown().quiet === 1 ? "1 check had nothing to report" : "%{n} checks had nothing to report", { n: shown().quiet }) : "", working() ? tr("%{n} still working", { n: working() }) : ""].filter(Boolean).join(" · ");
  return (
    <View class="min-h-0 flex-1">
      <View class="flex-row items-center px-2 pb-1">
        <PickDown
          placement="bottom"
          width={200}
          label={live() ? dateText(now(), { weekday: true, day: true }) : dayName(day(), now())}
          a11y={`${tr("Day")}: ${dayName(day(), now())}`}
          items={() => [today(), ...others()].map((d) => ({ label: dayName(d, untracked(now)), checked: d === day(), onSelect: () => picked.set(d === today() ? null : d) }))}
        />
      </View>
      <TopFade />
      <Scroll wheelLineHeight={WHEEL_LINE} class="flex-1" contentClass="gap-3 pb-6 pt-1">
        <If when={days() !== null && none()}>
          <View class="gap-1 px-4 pt-3">
            <Text class="text-[13px] font-medium text-foreground">{tr(live() ? "Nothing yet today" : "Nothing that day")}</Text>
            <If when={live()}>
              <Text class="text-[12px] leading-[17px] text-muted-foreground">{tr("What your agents finish shows here, from every project and machine.")}</Text>
            </If>
          </View>
        </If>
        <If when={needs().length > 0 || rules().length > 0}>
          <Part title={tr("Needs You")}>
            <Each of={needs()} key={(a) => a.id}>
              {(a) => (
                <Row
                  glyph={a().role === "bot" ? <Icon name={threadKind(a()) === "project" ? "hash" : "chat"} size={13} tint={tint("foreground")} /> : <ProviderGlyph provider={a().provider} size={13} active />}
                  title={a().title}
                  place={a().role === "bot" ? "" : placeText(a().project, isRemote(a()) ? machineName(a().machine) : undefined)}
                  where={a().role === "bot" ? "" : [a().project, isRemote(a()) ? machineName(a().machine) : ""].filter(Boolean).join(" · ")}
                  text={(a().state === "error" ? tr("Stopped with an error") : a().asks && a().state !== "blocked" ? tr("Asks you to decide") : (a().prompt?.question ?? a().statusMsg ?? "").split("\n")[0]) || tr("Waiting for your answer")}
                  end={<View class={`mt-[5px] h-[7px] w-[7px] rounded-full ${a().state === "error" ? "bg-destructive" : "bg-warning"}`} />}
                  onPress={() => select(a().id)}
                />
              )}
            </Each>
            <Each of={rules()} key={(x) => x.project}>
              {(x) => (
                <Row
                  glyph={<Icon name="doc" size={13} tint={tint("foreground")} />}
                  title={x().thread?.title ?? projectShown(x().project)}
                  text={tr(x().n === 1 ? "%{n} suggested rule" : "%{n} suggested rules", { n: x().n })}
                  end={<View class="mt-[5px] h-[7px] w-[7px] rounded-full bg-warning" />}
                  onPress={() => void openRules(x().project)}
                />
              )}
            </Each>
          </Part>
        </If>
        <Each of={shown().parts} key={(p) => p.title}>
          {(p) => (
            <Part title={tr(p().title)}>
              <Each of={p().rows} key={(r) => `${r.id}:${r.routine ?? ""}`}>{(r) => <Result row={r()} />}</Each>
            </Part>
          )}
        </Each>
        <If when={more()}>
          <View role={working() ? "button" : undefined} focusable={working() > 0} onPress={() => working() && setWorkTab("work")} accessibilityLabel={more()} class={`mx-2 rounded-[7px] px-2 py-1 ${working() ? "hover:bg-hover active:bg-pressed" : ""} focus-visible:outline-2 focus-visible:outline-ring`}>
            <Text class="text-[12px] text-faint">{more()}</Text>
          </View>
        </If>
      </Scroll>
    </View>
  );
}

const short = (s: string) => ([...s].length > 18 ? `${[...s].slice(0, 17).join("")}…` : s);
/** Where, in a row: a long name gives way, or it would push out what the row says (the whole is in the tooltip). */
const placeText = (project?: string, machine?: string) => [project, machine].filter((x): x is string => !!x).map(short).join(" · ");

function Part(props: { title: string; children: any }) {
  return (
    <View class="gap-[1px]" role="list" accessibilityLabel={props.title}>
      <Text role="header" class="px-4 pb-1 pt-1 text-[11px] font-medium text-faint">{props.title}</Text>
      {props.children}
    </View>
  );
}

function Result(props: { row: DayRow }) {
  const r = () => props.row;
  const a = (): Agent | undefined => agentById(r().id);
  const time = () => new Date(r().at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  // A thread's: at the message itself (its chat may be the one that is open).
  const go = () => (r().item ? void goToItem(r().id, r().item!) : select(r().id));
  return (
    <Row
      glyph={r().routine ? <Icon name={r().once ? "bell" : "clock"} size={13} tint={tint("muted-foreground")} /> : <ProviderGlyph provider={(r().provider ?? "claude") as any} size={13} active={false} />}
      title={r().routine ?? a()?.title ?? r().title}
      place={r().routine ? "" : placeText(r().project, r().machine)}
      where={r().routine ? "" : [r().project, r().machine].filter(Boolean).join(" · ")}
      text={r().failed ? [tr("Stopped with an error"), r().text].filter(Boolean).join(" · ") : r().text || tr(r().routine ? "Ended without a word" : "Finished")}
      bad={r().failed}
      time={time()}
      end={<Text class="text-[11px] leading-[17px] text-faint" style={{ fontVariant: ["tabular-nums"] }}>{time()}</Text>}
      note={a() ? undefined : tr("Archived")}
      onPress={a() ? go : undefined}
    />
  );
}

/** What it is and when, then up to two lines of what came of it. */
function Row(props: { glyph: any; title: string; place?: string; where?: string; text: string; bad?: boolean; end: any; time?: string; note?: string; onPress?: () => void }) {
  return (
    <View
      role={props.onPress ? "button" : undefined}
      focusable={!!props.onPress}
      accessibilityLabel={[props.title, props.time, props.note, props.where, props.text].filter(Boolean).join(", ")}
      onPress={props.onPress}
      tooltip={tip([props.title, props.where].filter(Boolean).join("\n"))}
      class={`mx-2 flex-row items-start gap-2 rounded-[7px] px-2 py-1.5 ${props.onPress ? "hover:bg-hover active:bg-pressed" : ""} focus-visible:outline-2 focus-visible:outline-ring`}
    >
      <View class="mt-[2px] w-[13px] items-center">{props.glyph}</View>
      <View class="min-w-0 flex-1">
        <View class="flex-row items-start gap-2">
          <Text class={`min-w-0 flex-1 text-[13px] leading-[17px] ${props.onPress ? "text-foreground" : "text-muted-foreground"}`} style={{ numberOfLines: 1 }}>{props.title}</Text>
          {props.end}
        </View>
        <Text class={`text-[12px] leading-[16px] ${props.bad ? "text-destructive" : "text-muted-foreground"}`} style={{ numberOfLines: 2 }}>
          <If when={props.note || props.place}><Text class="text-faint">{`${[props.note, props.place].filter(Boolean).join(" · ")} · `}</Text></If>
          {props.text}
        </Text>
      </View>
    </View>
  );
}
