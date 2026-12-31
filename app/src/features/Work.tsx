// The pane beside a Shepherd thread's chat. Work: the thread's workers by what the user does next
// (answer, review, or nothing yet), one opened in place to read, answer and write to. Beside the
// main chat also its routines and notes; beside a project's thread, the project's instructions and notes.
import { linkFiles } from "../lib/filelinks";
import { codeActions, followLink, linkMenu } from "./links";
import { cleanup, computed, effect, keymap, Scroll, signal, Text, untracked, View } from "nsh";
import { Input, TextView } from "nsh/base";
import { Menu } from "nsh/desktop";
import type { Agent } from "../lib/core";
import { elapsed, listTime, shortPath } from "../lib/format";
import { tr } from "../lib/i18n";
import { statusOf } from "../lib/status";
import { projectOf, WORK_GROUPS, type WorkGroup } from "../lib/work";
import {
  agentById,
  fileSetOf,
  agentOffline,
  answerRule,
  botAgent,
  botThreads,
  chatOf,
  clock,
  dream,
  flushRules,
  followChats,
  isRemote,
  isSending,
  isWorkOver,
  machineName,
  offlineText,
  openRules,
  openWebUrl,
  openWorker,
  pullRequestOf,
  refreshDream,
  refreshGit,
  refreshRules,
  ruleAsks,
  RULES_MAX,
  rulesFailed,
  rulesOf,
  projectShown,
  rulesProject,
  rulesRead,
  rulesTyped,
  select,
  sendMessage,
  setWorkDraft,
  setWorkTab,
  showChanges,
  showWorker,
  steady,
  suggestedRules,
  threadAsks,
  threadKind,
  typeRules,
  workDraftOf,
  workerGroup,
  workerLine,
  workersOf,
  workOf,
  workTab,
  workTabs,
  type WorkTab,
} from "../store";
import { Button, IconButton } from "../ui/Button";
import { Icon, ProviderGlyph, type IconName } from "../ui/Icon";
import { markdownClasses } from "../ui/markdown";
import { WHEEL_LINE } from "../ui/motion";
import { PaneResizer, shownPaneWidth } from "../ui/PaneResizer";
import { Segmented } from "../ui/Segmented";
import { Spinner, StatusMark } from "../ui/Status";
import { glass } from "../ui/glass";
import { tint } from "../ui/theme";
import { TopFade } from "../ui/TopFade";
import { tip } from "../ui/Tip";
import { agentMenu } from "./actions";
import { BotDocsView, lastNight, ProjectNotesView, RoutinesView } from "./BotHub";
import { PromptCard } from "./Composer";
import { TodayView } from "./Today";

const TAB_TITLES: Record<WorkTab, string> = { work: "Work", today: "Today", rules: "Instructions", routines: "Routines", memory: "Notes" };
/** Idle workers shown before "N more". */
const IDLE_SHOWN = 5;
/** A question answered: the next one's card comes this much later, so a second press on "Yes" can't
 * land on another worker's command. */
const NEXT_CARD_MS = 700;
/** Pull requests looked up at once: the latest workers that rest. */
const PRS_FOLLOWED = 10;

const threadName = (t: Agent) => (threadKind(t) === "project" ? `#${t.thread?.project ?? t.title}` : t.title);

export function WorkPane(props: { id: string }) {
  const thread = () => agentById(props.id);
  const tab = computed(() => workTab(thread()));
  const tabs = () => workTabs(thread());
  /** Rules Shepherd suggests, waiting for the user: counted on the tab. */
  const suggested = () => suggestedRules(rulesProject(thread())).length;
  return (
    <View
      accessibilityLabel={tr("Work")}
      class={`h-full ${glass() ? "pt-[52px]" : ""} bg-background ${isWorkOver() ? "min-w-0 flex-1" : ""}`}
      style={{ width: isWorkOver() ? undefined : shownPaneWidth("work") }}
    >
      <If when={!isWorkOver()}>
        <PaneResizer pane="work" label={tr("Work width")} />
      </If>
      <View class="h-[44px] flex-row items-center px-3">
        <If when={tabs().length > 1} else={<Text role="header" class="px-1 text-[13px] font-semibold text-foreground">{tr("Work")}</Text>}>
          <Segmented<WorkTab> label={tr("Work")} value={tab()} onChange={setWorkTab} options={tabs().map((t) => ({ value: t, label: tr(TAB_TITLES[t]) + (t === "rules" && suggested() ? ` · ${suggested()}` : "") }))} />
        </If>
      </View>
      <If when={tab() === "work"}>
        <WorkTabView id={props.id} />
      </If>
      <If when={tab() === "rules" && rulesProject(thread())}>
        {/* One field per project: another project's never shows this one's draft. */}
        <Each of={[rulesProject(thread())!]} key={(p) => p}>{(p) => <RulesView project={untracked(p)} />}</Each>
      </If>
      <If when={tab() === "today"}>
        <TodayView />
      </If>
      <If when={tab() === "routines"}>
        <RoutinesView />
      </If>
      <If when={tab() === "memory"}>
        <If when={rulesProject(thread())} else={<BotDocsView />}>
          <Each of={[rulesProject(thread())!]} key={(p) => p}>{(p) => <ProjectNotesView project={untracked(p)} />}</Each>
        </If>
      </If>
    </View>
  );
}

// ---- Work ----------------------------------------------------------------------------------------

function WorkTabView(props: { id: string }) {
  const thread = () => agentById(props.id);
  const main = () => threadKind(thread()) === "general";
  const own = computed(() => workOf(thread()));
  const others = () => (main() ? botThreads().slice(1) : []);
  /** Beside the main chat, what needs the user anywhere can be answered at once. */
  const needs = computed(() => [...own().needs, ...others().flatMap((t) => workOf(t).needs)].filter((a, i, all) => all.findIndex((x) => x.id === a.id) === i));
  const asking = computed(() => others().filter(threadAsks));
  /** Projects with rules to add or dismiss: this one's, or beside the main chat all of them. */
  const rules = computed(() => ruleAsks().filter((r) => main() || r.thread?.id === props.id));
  const busy = computed(() => others().map((t) => ({ thread: t, line: threadWork(t) })).filter((x) => x.line));
  const list = (g: WorkGroup) => (g === "needs" ? needs() : own()[g]);
  const allIdle = signal(false);
  const shown = (g: WorkGroup) => (g === "idle" && !allIdle() ? list(g).slice(0, IDLE_SHOWN) : g === "needs" ? list(g).filter((a) => a.id !== first()) : list(g));
  const carded = () => needs().filter((a) => a.id === first());
  const needing = () => needs().length + asking().length + rules().length;
  const open = computed(() => {
    const id = openWorker(props.id);
    return id ? agentById(id) : undefined;
  });
  /** One that asks shows its question, on top of the list; the others open on a press. It stays that
   * one until it is answered, whoever asks meanwhile: a card never changes under the pointer. */
  const asks = computed(() => needs().filter((a) => a.state === "blocked" && a.prompt && !agentOffline(a)).map((a) => a.id).join("\n"));
  const first = signal<string | undefined>(untracked(asks).split("\n")[0] || undefined);
  effect(() => {
    const ids = asks().split("\n").filter(Boolean);
    const now = untracked(first);
    if (now && ids.includes(now)) return;
    first.set(undefined);
    if (!ids.length) return;
    const t = setTimeout(() => first.set(ids[0]), NEXT_CARD_MS);
    return () => clearTimeout(t);
  });
  // Its chat (what a question's card is about, the whole last reply) is read while it shows.
  const followedId = computed(() => open()?.id ?? first());
  effect(() => followChats(followedId() ? [followedId()!] : []));
  cleanup(() => followChats([]));
  followPullRequests(() => workersOf(thread()));
  const none = () => WORK_GROUPS.every((g) => !list(g.id).length) && !asking().length && !rules().length && !busy().length;
  void refreshDream();
  const night = () => (main() ? lastNight(dream(), Date.now()) : rulesProject(thread()) ? lastNight(dream(), Date.now(), rulesProject(thread())) : undefined);
  const bot = () => botAgent();
  const canTidy = () => !!bot() && !["ended", "error", "working", "blocked"].includes(bot()!.state) && !isSending(bot()!.id);
  const tidy = () =>
    void sendMessage(bot()!.id, "Tidy up: read `ade overview`, then tell me which agents look finished, stale or duplicated and could be archived, and which need me. Don't archive anything until I say so.");
  return (
    <If when={!open()} else={<Peek thread={props.id} agent={open()!} />}>
      <TopFade />
      <Scroll wheelLineHeight={WHEEL_LINE} class="flex-1" contentClass="gap-3 pb-6 pt-1">
        <If when={none()}>
          <View class="gap-1 px-4 pt-4">
            <Text class="text-[13px] font-medium text-foreground">{tr("No work yet")}</Text>
            <Text class="text-[12px] leading-[17px] text-muted-foreground">
              {main()
                ? tr("Ask Shepherd to do something, and its workers show here. Work on a project shows beside that project's thread.")
                : tr("Tell Shepherd what you want done, and its workers show here.")}
            </Text>
          </View>
        </If>
        <Each of={WORK_GROUPS} key={(g) => g.id}>
          {(g) => (
            <If when={g().id === "needs" ? needing() > 0 : list(g().id).length > 0}>
              <View class="gap-[1px]" role="list" accessibilityLabel={tr(g().title)}>
                <GroupTitle title={tr(g().title)} count={g().id === "needs" ? needing() : list(g().id).length} />
                <If when={g().id === "needs"}>
                  <Each of={carded()} key={(a) => a.id}>
                    {(a) => (
                      <View>
                        <WorkerRow thread={props.id} agent={a()} place={main()} />
                        <View class="px-3 pb-2 pt-1">
                          <PromptCard agent={a()} card={a().prompt} beside />
                        </View>
                      </View>
                    )}
                  </Each>
                  <Each of={asking()} key={(t) => t.id}>{(t) => <ThreadAsk thread={t()} />}</Each>
                </If>
                <Each of={shown(g().id)} key={(a) => a.id}>
                  {(a) => <WorkerRow thread={props.id} agent={a()} place={main()} />}
                </Each>
                <If when={g().id === "needs"}>
                  <Each of={rules()} key={(r) => r.project}>
                    {(r) => {
                      const line = () => tr(r().n === 1 ? "%{n} suggested rule" : "%{n} suggested rules", { n: r().n });
                      return (
                        <TwoLines
                          label={`#${projectShown(r().project)}, ${line()}. ${tr("Open")}`}
                          glyph={<Icon name="doc" size={13} tint={tint("foreground")} />}
                          title={r().thread?.title ?? projectShown(r().project)}
                          line={line()}
                          end={<Dot color="bg-warning" />}
                          onPress={() => void openRules(r().project)}
                        />
                      );
                    }}
                  </Each>
                </If>
                <If when={g().id === "idle" && list("idle").length > IDLE_SHOWN}>
                  <QuietRow label={allIdle() ? tr("Show fewer") : tr("%{n} more", { n: list("idle").length - IDLE_SHOWN })} onPress={() => allIdle.set(!allIdle())} />
                </If>
              </View>
            </If>
          )}
        </Each>
        <If when={busy().length > 0}>
          <View class="gap-[1px]" role="list" accessibilityLabel={tr("In your projects")}>
            <GroupTitle title={tr("In your projects")} />
            <Each of={busy()} key={(x) => x.thread.id}>
              {(x) => (
                <View
                  role="button"
                  focusable
                  accessibilityLabel={`${threadName(x().thread)}, ${x().line}. ${tr("Open")}`}
                  onPress={() => select(x().thread.id)}
                  class="mx-2 h-[30px] flex-row items-center gap-2 rounded-[7px] px-2 hover:bg-hover active:bg-pressed focus-visible:outline-2 focus-visible:outline-ring"
                >
                  <Icon name={threadKind(x().thread) === "project" ? "hash" : "chat"} size={13} tint={tint("faint")} />
                  <Text class="min-w-0 flex-1 text-[13px] text-foreground" style={{ numberOfLines: 1 }}>{x().thread.title}</Text>
                  <Text class="shrink-0 text-[11px] text-faint" style={{ numberOfLines: 1, fontVariant: ["tabular-nums"] }}>{x().line}</Text>
                </View>
              )}
            </Each>
          </View>
        </If>
        <If when={night() || (main() && !none())}>
          <View class="gap-1 pt-1">
            <If when={night()}>
              <View class="flex-row items-start gap-2 px-4 pb-1" accessible accessibilityLabel={tr("Last night: %{text}", { text: night()! })}>
                <View class="mt-[2px]"><Icon name="moon" size={12} tint={tint("faint")} /></View>
                <Text class="min-w-0 flex-1 text-[12px] leading-[17px] text-muted-foreground" style={{ numberOfLines: 3 }}>{tr("Last night: %{text}", { text: night()! })}</Text>
              </View>
            </If>
            <If when={!none()}>
              <QuietRow label={tr("Ask Shepherd to Tidy Up")} icon="sparkle" disabled={!canTidy()} onPress={tidy} />
            </If>
          </View>
        </If>
      </Scroll>
    </If>
  );
}

/** What goes on in a thread that asks nothing of the user now (that is under Needs you), in a few
 * words; "" when nothing runs there or waits for a review. */
function threadWork(t: Agent): string {
  const w = workOf(t);
  return [
    w.ready.length ? tr("%{n} to review", { n: w.ready.length }) : "",
    w.working.length ? tr("%{n} working", { n: w.working.length }) : "",
  ].filter(Boolean).join(" · ");
}

/** The pull requests of the workers that rest: looked up when the pane shows, as turns end, and each
 * minute (their checks and reviews move on by themselves), one after another. */
function followPullRequests(list: () => Agent[]) {
  const due = computed(() =>
    list()
      .filter((a) => a.worktree && !agentOffline(a) && a.state !== "working" && a.state !== "starting" && a.state !== "blocked")
      .sort((x, y) => y.activityMs - x.activityMs)
      .slice(0, PRS_FOLLOWED)
      .map((a) => `${a.id}\n${a.turn}`)
      .join("\n\n"),
  );
  let gone = false;
  let running = false;
  const seen = new Set<string>();
  const look = async (all: boolean) => {
    if (running) return;
    running = true;
    try {
      for (const key of untracked(due).split("\n\n").filter(Boolean)) {
        if (gone) return;
        if (!all && seen.has(key)) continue;
        seen.add(key);
        await refreshGit(key.split("\n")[0]).catch(() => {});
      }
    } finally {
      running = false;
    }
    // One that came to rest meanwhile.
    if (!gone && untracked(due).split("\n\n").some((k) => k && !seen.has(k))) void look(false);
  };
  effect(() => {
    due();
    const t = setTimeout(() => void look(false), 300);
    return () => clearTimeout(t);
  });
  const each = setInterval(() => void look(true), 60_000);
  cleanup(() => {
    gone = true;
    clearInterval(each);
  });
}

function GroupTitle(props: { title: string; count?: number }) {
  return (
    <View class="flex-row items-center px-4 pb-1 pt-1" role="header">
      <Text class="flex-1 text-[11px] font-medium text-faint">{props.title}</Text>
      <If when={props.count}>
        <Text class="text-[11px] text-faint" style={{ fontVariant: ["tabular-nums"] }}>{String(props.count)}</Text>
      </If>
    </View>
  );
}

function QuietRow(props: { label: string; icon?: IconName; disabled?: boolean; onPress: () => void }) {
  return (
    <View
      role="button"
      focusable={!props.disabled}
      accessibilityLabel={props.label}
      accessibilityState={{ disabled: !!props.disabled }}
      onPress={() => !props.disabled && props.onPress()}
      class={`mx-2 h-[26px] flex-row items-center gap-2 rounded-[7px] px-2 focus-visible:outline-2 focus-visible:outline-ring ${props.disabled ? "opacity-40" : "hover:bg-hover active:bg-pressed"}`}
    >
      <View class="w-[13px] items-center">
        <If when={props.icon}>
          <Icon name={props.icon!} size={12} tint={tint("faint")} />
        </If>
      </View>
      <Text class="text-[12px] text-muted-foreground">{props.label}</Text>
    </View>
  );
}

/** Another thread that waits on the user itself: a press opens it, where the question is. */
function ThreadAsk(props: { thread: Agent }) {
  const t = () => props.thread;
  const line = () => (t().state === "error" ? tr("Stopped with an error") : t().state === "blocked" ? (t().prompt?.question ?? "").split("\n")[0] || tr("Waiting for your answer") : tr("Asks you to decide"));
  return (
    <TwoLines
      label={`${threadName(t())}, ${line()}. ${tr("Open")}`}
      glyph={<Icon name={threadKind(t()) === "project" ? "hash" : "chat"} size={13} tint={tint("foreground")} />}
      title={t().title}
      line={line()}
      tone={t().state === "error" ? "bad" : undefined}
      end={<Dot color={t().state === "error" ? "bg-destructive" : "bg-warning"} />}
      onPress={() => select(t().id)}
    />
  );
}

const Dot = (props: { color: string }) => <View class={`h-[7px] w-[7px] rounded-full ${props.color}`} />;

function WorkerRow(props: { thread: string; agent: Agent; place: boolean }) {
  const a = () => steady(props.agent)!;
  const line = () => (agentOffline(a()) ? { text: offlineText(a()), tone: undefined } : workerLine(a()));
  const g = () => workerGroup(a());
  // Beside the main chat: whose it is, when it isn't the main chat's own.
  const place = () => (props.place && projectOf(a()) ? `${a().worktree?.repoName ?? a().project} · ` : "");
  return (
    <TwoLines
      label={`${a().title}, ${place()}${line().text}`}
      glyph={<ProviderGlyph provider={a().provider} size={13} active={g() !== "idle"} />}
      title={a().title}
      line={`${place()}${line().text}`}
      tone={line().tone}
      dim={agentOffline(a())}
      end={
        <If when={g() === "needs"} else={
          <If when={g() === "working" && !agentOffline(a())} else={<Text class="text-[11px] text-faint" style={{ fontVariant: ["tabular-nums"] }}>{listTime(a().activityMs)}</Text>}>
            <View class="flex-row items-center gap-1.5">
              <If when={a().workingSinceMs}>
                <Text class="text-[11px] text-faint" style={{ fontVariant: ["tabular-nums"] }}>{elapsed(clock() - a().workingSinceMs!)}</Text>
              </If>
              <StatusMark status={statusOf(a())} />
            </View>
          </If>
        }>
          <StatusMark status={statusOf(a())} />
        </If>
      }
      onPress={() => showWorker(props.thread, a().id)}
      onMenu={(at) => Menu.popup(agentMenu(a()), at)}
    />
  );
}

/** A row of the pane: glyph, title and what it says under it, then its cue. */
function TwoLines(props: { label: string; glyph: any; title: string; line: string; tone?: "good" | "bad"; dim?: boolean; end: any; onPress: () => void; onMenu?: (at: { x: number; y: number }) => void }) {
  return (
    <View
      role="button"
      focusable
      accessibilityLabel={props.label}
      onPress={props.onPress}
      onContextMenu={(e) => props.onMenu?.(e.pagePosition)}
      class={`mx-2 min-h-[42px] flex-row items-center gap-2 rounded-[7px] px-2 py-1 hover:bg-hover active:bg-pressed focus-visible:outline-2 focus-visible:outline-ring ${props.dim ? "opacity-50" : ""}`}
    >
      <View class="w-[13px] items-center">{props.glyph}</View>
      <View class="min-w-0 flex-1">
        <Text class="text-[13px] leading-[17px] text-foreground" style={{ numberOfLines: 1 }}>{props.title}</Text>
        <Text class={`text-[11px] leading-[15px] ${props.tone === "bad" ? "text-destructive" : "text-muted-foreground"}`} style={{ numberOfLines: 1 }}>{props.line}</Text>
      </View>
      <View class="shrink-0">{props.end}</View>
    </View>
  );
}

// ---- one worker, opened in the pane -----------------------------------------------------------------

/** What it last said, whole: from its chat once read, else the start the list carries. */
function lastSaid(a: Agent): string {
  const items = chatOf(a.id);
  for (let i = items.length - 1; i >= 0; i--) if (items[i].kind === "assistant" && (items[i] as { text?: string }).text?.trim()) return (items[i] as { text: string }).text;
  return a.lastText ?? "";
}

function Peek(props: { thread: string; agent: Agent }) {
  const a = () => props.agent;
  const pr = () => pullRequestOf(a().id);
  // Its files and addresses as links, as in its chat.
  const cwd = computed(() => a().cwd);
  const linked = computed(() => linkFiles(lastSaid(a()), cwd(), fileSetOf(a().id)));
  const away = () => agentOffline(a());
  const back = () => showWorker(props.thread, null);
  const meta = () => [a().providerLabel, isRemote(a()) ? machineName(a().machine) : "", a().worktree?.branch ?? (a().scratch ? tr("No project") : a().project)].filter(Boolean).join(" · ");
  const draft = () => workDraftOf(a().id);
  /** The keyboard is in its field. */
  const writing = signal(false);
  // Escape goes back to the list; what is typed stays for this worker.
  effect(() => keymap.bind({ escape: back }, { when: writing() ? "always" : "notEditing" }));
  const waiting = () => a().queued?.length ?? 0;
  const send = async () => {
    const id = a().id;
    const text = draft().trim();
    if (!text || away() || a().state === "blocked") return;
    setWorkDraft(id, "");
    // It stays Shepherd's: a word on the way, not taking the work over.
    if ((await sendMessage(id, text, [], { steer: true })) === undefined && !untracked(() => workDraftOf(id))) setWorkDraft(id, text);
  };
  return (
    <View class="min-h-0 flex-1">
      <View class="flex-row items-center gap-1 px-2 pb-1">
        <IconButton icon="chevron-left" label={tr("Back to Work")} size="small" tone="muted" onPress={back} />
        <View class="min-w-0 flex-1">
          <Text role="header" class="text-[13px] font-semibold text-foreground" style={{ numberOfLines: 1 }}>{a().title}</Text>
        </View>
        <IconButton icon="chat" label={tr("Open Full Chat")} size="small" tone="muted" onPress={() => select(a().id)} />
      </View>
      <TopFade />
      <Scroll wheelLineHeight={WHEEL_LINE} class="flex-1" contentClass="gap-3 px-4 pb-4 pt-1">
        <View class="gap-0.5">
          <Text class="text-[12px] text-muted-foreground" style={{ numberOfLines: 1 }} tooltip={tip(shortPath(a().cwd))}>{meta()}</Text>
          {/* (One that asks says so in its card.) */}
          <If when={away() || a().state !== "blocked"}>
            <Text class={`text-[12px] ${workerLine(a()).tone === "bad" ? "text-destructive" : "text-foreground"}`} style={{ numberOfLines: 2 }}>
              {away() ? offlineText(a()) : workerGroup(a()) === "idle" ? tr("Finished %{time}", { time: listTime(a().activityMs) }) : workerLine(a()).text}
            </Text>
          </If>
        </View>
        <If when={pr() || a().worktree}>
        <View class="flex-row flex-wrap gap-2">
          <If when={pr()}>
            <Button label={tr("Open Pull Request")} size="small" onPress={() => openWebUrl(pr()!.url)} />
          </If>
          <If when={a().worktree}>
            <Button label={tr("Review Changes")} size="small" onPress={() => showChanges(a().id)} />
          </If>
        </View>
        </If>
        <If when={a().state === "blocked" && !away()}>
          <PromptCard agent={a()} card={a().prompt} beside />
        </If>
        <If when={lastSaid(a())}>
          <View class="gap-1">
            <Text class="text-[11px] font-medium text-faint">{tr("Last reply")}</Text>
            <TextView markdown={linked()} selectable links="report" onLinkPress={(e) => followLink(a().id, e)} {...linkMenu()} codeBlockActions={codeActions()} classes={markdownClasses("text-[13px] leading-[19px]")} />
          </View>
        </If>
      </Scroll>
      <View class="gap-1 px-3 pb-3 pt-1">
        <If when={waiting()}>
          <Text class="px-1 text-[11px] text-faint">{tr("Sent when its turn ends: %{n}", { n: waiting() })}</Text>
        </If>
        <View class="flex-row items-end gap-1.5 rounded-[10px] border border-input bg-card py-1 pl-2.5 pr-1">
          <Input
            value={draft()}
            onChange={({ value }) => setWorkDraft(a().id, value)}
            onFocus={() => writing.set(true)}
            onBlur={() => writing.set(false)}
            onSubmit={() => void send()}
            submitBehavior="submit"
            multiline
            disabled={away() || a().state === "blocked"}
            placeholder={away() ? offlineText(a()) : a().state === "blocked" ? tr("Answer its question first") : tr("Message this worker")}
            accessibilityLabel={tr("Message this worker")}
            class="max-h-[110px] min-h-[24px] flex-1 py-[3px] text-[13px] leading-[18px] text-foreground"
          />
          <IconButton icon="send" label={tr("Send")} size="small" tone="accent" disabled={!draft().trim() || away() || a().state === "blocked"} onPress={() => void send()} />
        </View>
      </View>
    </View>
  );
}

// ---- a project's instructions ------------------------------------------------------------------------

function RulesView(props: { project: string }) {
  const project = props.project;
  void refreshRules();
  const text = () => rulesTyped(project) ?? rulesOf(project).text;
  const over = () => text().length - RULES_MAX;
  // Left for another thread or tab: saved now, not at the end of the pause.
  cleanup(() => void flushRules(project));
  const status = () =>
    over() > 0 ? tr("%{n} characters too long to save", { n: over() }) : rulesFailed(project) ? tr("Not saved") : rulesTyped(project) !== undefined ? tr("Saving…") : text().trim() ? tr("Saved") : "";
  return (
    <Scroll wheelLineHeight={WHEEL_LINE} class="flex-1" contentClass="gap-3 px-3 pb-6 pt-1">
      <Text class="px-1 text-[12px] leading-[17px] text-muted-foreground">{tr("Every worker Shepherd starts here gets these. Only you change them. For a rule that fits only some tasks, tell Shepherd, and it goes in Notes.")}</Text>
      <Each of={suggestedRules(project)} key={(s) => s.id}>
        {(s) => (
          <View class="gap-2 rounded-[10px] border border-line bg-card p-3" accessibilityLabel={tr("Shepherd suggests: %{text}", { text: s().text })}>
            <Text class="text-[11px] font-medium text-faint">{tr("Shepherd suggests")}</Text>
            <Text class="select-text text-[13px] leading-[18px] text-foreground">{s().text}</Text>
            <View class="flex-row justify-end gap-2">
              <Button label={tr("Dismiss")} size="small" onPress={() => void answerRule(project, s().id, "dismiss")} />
              <Button label={tr("Keep as Note")} size="small" onPress={() => void answerRule(project, s().id, "note")} />
              <Button label={tr("Add")} accessibilityLabel={tr("Add to Instructions")} size="small" variant="prominent" onPress={() => void answerRule(project, s().id, "add")} />
            </View>
          </View>
        )}
      </Each>
      <Input
        value={text()}
        onChange={({ value }) => typeRules(project, value)}
        onBlur={() => void flushRules(project)}
        multiline
        // Until it is read, an edit could save over what is there.
        disabled={!rulesRead()}
        placeholder={tr("For example: Branch from dev. Run the tests before you finish.")}
        accessibilityLabel={tr("Instructions")}
        class={`min-h-[180px] rounded-[10px] border bg-card px-3 py-2.5 text-[13px] leading-[19px] text-foreground focus:outline-2 focus:outline-ring ${over() > 0 ? "border-destructive" : "border-line"}`}
      />
      <Text class={`px-1 text-[11px] ${over() > 0 || rulesFailed(project) ? "text-destructive" : "text-faint"}`} accessibilityLiveRegion="polite">{status()}</Text>
    </Scroll>
  );
}
