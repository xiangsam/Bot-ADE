// Settings (⌘,): a window of its own, as System Settings is: a source list of panes on the
// left, grouped inset forms on the right. Each change is kept at once (no Apply button).
import { cleanup, effect, keymap, Scroll, signal, Text, untracked, View } from "nsh";
import { reduced, WHEEL_LINE } from "../ui/motion";
import { AlertDialog, Button as BaseButton, Input } from "nsh/base";
import { Menu } from "nsh/desktop";
import { HARNESSES, PROVIDER_LABEL, type ProviderId } from "../lib/core";
import { formatBytes, shortPath } from "../lib/format";
import { core } from "../lib/core";
import {
  coreInfo,
  installedClis,
  refreshWelcome,
  installedApps,
  logsPath,
  notifyOn,
  providerModes,
  effortsFor,
  fastOffered,
  loadModels,
  loadMachineLists,
  machineLists, refreshModels,
  machineName,
  machines,
  type WorkerProfile,
  workerProfileList,
  setWorkerProfiles,
  newProfileId,
  swarmModelsOn,
  setSwarmModels,
  setSwarmWorkers,
  SWARM_WORKER_CHOICES,
  SWARM_WORKERS,
  swarmWorkersOn,
  profileIcon,
  revealInFinder,
  setSetting,
  branchPrefix,
  checkForUpdates,
  downloadUpdate,
  installUpdate,
  updateState,
  setSettingsPane,
  settings,
  settingsWindow,
  closeSettings,
  toast,
  type ChatTextSize, type ChatWidth,
  type SettingsPane,
  sidebarWidth,
} from "../store";
import { Button, IconButton } from "../ui/Button";
import { Icon, ProviderGlyph, type IconName } from "../ui/Icon";
import { PickDown, type PickItem } from "../ui/PickMenu";
import { ModelPicker, modelItems, modelName, modelsOf } from "./ModelPicker";
import { Segmented } from "../ui/Segmented";
import { language, type Language } from "../lib/i18n";
import { Toggle } from "../ui/Toggle";
import { cleanUpNow } from "./actions";
import { COMMANDS, conflictsOf, keyLabel, keyOf, keystrokeOf, takenBy, recordingKey, resetKeys, setKey, type Command } from "../lib/commands";
import { glass, glassOffered } from "../ui/glass";
import { tint } from "../ui/theme";
import { Group, PaneHeader, Row } from "../ui/Form";
import { tr } from "../lib/i18n";
import { MachinesPane } from "./Machines";
import { PhonePane } from "./Phone";
import { TerminalFontRows } from "./TerminalFont";
import { tip } from "../ui/Tip";
import { PressToEdit } from "../ui/PressToEdit";
import { TranslationPane } from "./Translation";

const PANES: { id: SettingsPane; label: string; icon: IconName }[] = [
  { id: "general", label: "General", icon: "gear" },
  { id: "agents", label: "Agents", icon: "sparkle" },
  { id: "shepherd", label: "Shepherd", icon: "tray" },
  { id: "swarms", label: "Swarms", icon: "swarm" },
  { id: "machines", label: "Machines", icon: "globe" },
  { id: "phone", label: "Phone", icon: "phone" },
  { id: "notifications", label: "Notifications", icon: "bell" },
  { id: "appearance", label: "Appearance", icon: "contrast" },
  { id: "translation", label: "Translation", icon: "translate" },
  { id: "shortcuts", label: "Shortcuts", icon: "command" },
  { id: "advanced", label: "Advanced", icon: "tool" },
];
const AGENT_CLIS = HARNESSES;

export function SettingsView() {
  const pane = () => settingsWindow().pane;
  // A page of the main window: Esc goes back to where you were.
  effect(() => keymap.bind("escape", () => closeSettings(), { when: "notEditing" }));
  return (
    <View class="flex-1 flex-row bg-background">
      {/* The source list, under the window's buttons, with the way back first: as wide as the sidebar it takes the
          place of, so its edge stays where it was. (In glass 8 of that is the gap beside the pane.) */}
      <View class={glass() ? "m-[8px] mr-0 shrink-0 gap-[2px] overflow-hidden rounded-[18px] border border-sidebar-border bg-sidebar px-2 pt-[44px] shadow-md" : "shrink-0 gap-[2px] border-r border-line bg-sidebar px-2.5 pt-[52px]"} testID="settings-sidebar" style={{ width: sidebarWidth() - (glass() ? 8 : 0) }} macos={glass() ? { backdrop: { material: "sidebar", blending: "behindWindow" } } : undefined}>
        <BaseButton
          onPress={() => closeSettings()}
          accessibilityLabel={tr("Back")}
          class="mb-2 h-[28px] flex-row items-center gap-1.5 self-start rounded-[6px] px-2 hover:bg-hover focus-visible:outline-2 focus-visible:outline-ring"
        >
          <Icon name="chevron-left" size={12} tint={tint("muted-foreground")} />
          <Text class="text-[13px] text-muted-foreground">{tr("Back")}</Text>
        </BaseButton>
        <View class="gap-[2px]" role="tablist" accessibilityLabel={tr("Settings")}>
        <Each of={PANES} key={(p) => p.id}>
          {(p) => (
            <BaseButton
              role="tab"
              accessibilityLabel={tr(p().label)}
              accessibilityState={{ selected: pane() === p().id }}
              onPress={() => setSettingsPane(p().id)}
              class={`h-[28px] flex-row items-center gap-2 rounded-[6px] px-2 focus-visible:outline-2 focus-visible:outline-ring ${pane() === p().id ? "bg-selection" : "hover:bg-hover"}`}
            >
              <Icon name={p().icon} size={14} tint={tint(pane() === p().id ? "foreground" : "muted-foreground")} />
              <Text class="text-[13px] text-foreground" style={{ numberOfLines: 1 }}>{tr(p().label)}</Text>
            </BaseButton>
          )}
        </Each>
        </View>
      </View>
      {/* Each pane: its header (title, main action), then its groups, in a column of reading width. */}
      <Scroll wheelLineHeight={WHEEL_LINE} class="flex-1" contentClass="mx-auto w-full max-w-[760px] gap-5 px-8 pt-[52px] pb-10">
        <If when={pane() === "general"}>
          <General />
        </If>
        <If when={pane() === "agents"}>
          <Agents />
        </If>
        <If when={pane() === "machines"}>
          <MachinesPane />
        </If>
        <If when={pane() === "phone"}>
          <PhonePane />
        </If>
        <If when={pane() === "shepherd"}>
          <ShepherdPane />
        </If>
        <If when={pane() === "swarms"}>
          <SwarmsPane />
        </If>
        <If when={pane() === "notifications"}>
          <Notifications />
        </If>
        <If when={pane() === "appearance"}>
          <Appearance />
        </If>
        <If when={pane() === "translation"}>
          <TranslationPane />
        </If>
        <If when={pane() === "shortcuts"}>
          <ShortcutsPane />
        </If>
        <If when={pane() === "advanced"}>
          <Advanced />
        </If>
      </Scroll>
      {/* The hidden title bar's strip moves the window. */}
      <View class="absolute left-0 right-0 top-0 h-[44px]" desktop={{ windowDrag: true }} />
    </View>
  );
}

/** Shepherd's workers: for each kind of task it dispatches, the harness, model and effort the user
 * wants (as the Paseo personal bot's worker profiles). Shepherd only says which kind a task is. */
function ShepherdPane() {
  loadModels();
  const list = () => workerProfileList();
  const save = (next: WorkerProfile[]) =>
    setWorkerProfiles(next.map(({ id, name, provider, model, effort, useWhen, enabled, machines }) => ({ id, name, provider, model, effort, useWhen, enabled, machines: machines && Object.keys(machines).length ? machines : undefined })));
  const set = (id: string, patch: Partial<WorkerProfile>) => save(list().map((x) => (x.id === id ? { ...x, ...patch } : x)));
  const add = () => {
    const name = tr("New profile");
    save([...list(), { id: newProfileId("profile", list().map((x) => x.id)), name, provider: "claude", useWhen: "" }]);
  };
  const remove = async (id: string, name: string) => {
    const r = await AlertDialog.show({
      title: tr("Remove “%{name}”?", { name }),
      description: tr("Shepherd won't dispatch to it any more; its tasks go to another profile."),
      actions: [
        { id: "cancel", label: tr("Cancel"), role: "cancel" },
        { id: "remove", label: tr("Remove"), role: "destructive" },
      ],
    });
    if (r.action === "remove") save(list().filter((x) => x.id !== id));
  };
  const restoreDefaults = async () => {
    const r = await AlertDialog.show({
      title: tr("Restore the default profiles?"),
      description: tr("Profiles you added are removed, and your changes to the others are undone."),
      actions: [
        { id: "cancel", label: tr("Cancel"), role: "cancel" },
        { id: "restore", label: tr("Restore Defaults"), role: "destructive" },
      ],
    });
    if (r.action === "restore") setSetting("workerProfiles", undefined);
  };
  return (
    <>
      <PaneHeader title="Shepherd">
        <View class="flex-row gap-2">
          <Button label={tr("Restore Defaults")} size="small" onPress={() => void restoreDefaults()} />
          <Button label={tr("Add Profile")} size="small" onPress={add} />
        </View>
      </PaneHeader>
      <Text class="-mt-2 mb-4 max-w-[560px] px-1 text-[12px] leading-[18px] text-muted-foreground">
        {tr("When Shepherd dispatches a worker, it picks the profile whose use fits the task; what runs it is set here. Add your own for the kinds of work you hand it. A harness you name in your message wins.")}
      </Text>
      <If when={list().length === 0}>
        <Text class="text-[13px] text-muted-foreground">{tr("No profiles: Shepherd's workers start on Claude Code with its defaults.")}</Text>
      </If>
      <Each of={list()} key={(p) => p.id}>
        {(p: () => ReturnType<typeof workerProfileList>[number]) => {
          const on = () => p().enabled !== false;
          const summary = () => runsText({ ...p(), provider: p().provider ?? "claude" });
          const name = () => tr(p().name);
          return (
            <Group title={name()} icon={<Icon name={profileIcon(p().id)} size={12} tint={tint(on() ? "foreground" : "faint")} />} trailing={on() ? summary() : tr("Off")}>
              <Row label={tr("Use")} help={tr("Off: Shepherd sends these tasks to the main profile, else the first that is on.")}>
                <Toggle checked={on()} onChange={(e) => set(p().id, { enabled: e.checked ? undefined : false })} accessibilityLabel={`${name()}: ${tr("Use")}`} />
              </Row>
              <Row label={tr("Name")} help={tr("Shepherd names it by its id: %{id}.", { id: p().id })}>
                <PressToEdit value={p().name} a11y={`${name()}: ${tr("Name")}`} onSave={(v) => set(p().id, { name: v.trim() || undefined })} />
              </Row>
              <Row label={tr("Use it for")} help={tr("What Shepherd reads to pick this profile.")}>
                <PressToEdit value={p().useWhen} placeholder={tr("The kind of task, in a few words")} a11y={`${name()}: ${tr("Use it for")}`} onSave={(v) => set(p().id, { useWhen: v.trim() || undefined })} />
              </Row>
              <If when={on()}>
                <RunsOn name={name()} value={p()} onChange={(patch) => set(p().id, patch)} />
              </If>
              <Row label="" last>
                <Button label={tr("Remove Profile…")} size="small" onPress={() => void remove(p().id, name())} />
              </Row>
            </Group>
          );
        }}
      </Each>
    </>
  );
}

type RunsOnValue = Pick<WorkerProfile, "provider" | "model" | "effort" | "machines">;
/** Pi's levels are its thinking levels (its modes); the others', their efforts for the model. */
const levelsOf = (p: ProviderId, model?: string) => (p === "pi" ? (providerModes().pi?.options ?? []).map((o) => ({ id: o.id, label: o.label })) : effortsFor(p, model ?? ""));
const levelName = (p: ProviderId, v: RunsOnValue) => levelsOf(p, v.model).find((o) => o.id === v.effort)?.label ?? (v.effort ? v.effort.charAt(0).toUpperCase() + v.effort.slice(1) : tr("CLI default"));
/** One line that says what runs: "Codex · GPT-5.5 Codex · High". */
const runsText = (v: RunsOnValue & { provider: ProviderId }) => [PROVIDER_LABEL[v.provider], v.model ? modelName(v.provider, v.model) : tr("its default model"), v.effort ? levelName(v.provider, v) : ""].filter(Boolean).join(" · ");

/** What something runs on: the harness, its model and effort, and another model on each other machine
 * (its CLIs list their own). */
function RunsOn(props: { name: string; value: RunsOnValue; onChange: (patch: Partial<RunsOnValue>) => void }) {
  const value = () => props.value;
  const provider = (): ProviderId => value().provider ?? "claude";
  const efforts = () => levelsOf(provider(), value().model);
  const effortText = () => levelName(provider(), value());
  const others = () => machines().filter((m) => m.state !== "local");
  effect(() => {
    for (const m of others()) if (m.state === "online" && !untracked(() => machineLists(m.slug))) loadMachineLists(m.slug);
  });
  /** Its choice on a machine: undefined to run its own there (as on this Mac). */
  const setThere = (slug: string, v: { model?: string; effort?: string } | undefined) => {
    const next = { ...(value().machines ?? {}) };
    if (v) next[slug] = v;
    else delete next[slug];
    props.onChange({ machines: Object.keys(next).length ? next : undefined });
  };
  return (
    <>
      <Row label={tr("Harness")}>
        <PickDown
          flush
          glyph={provider()}
          label={PROVIDER_LABEL[provider()]}
          a11y={`${props.name} harness: ${PROVIDER_LABEL[provider()]}. Change`}
          // Another harness: its own model and effort, so those start from its defaults.
          items={() => choicesOf(AGENT_CLIS.map((c) => ({ value: c as string, label: PROVIDER_LABEL[c], glyph: c })), provider(), (v) => v !== provider() && props.onChange({ provider: v as WorkerProfile["provider"], model: undefined, effort: undefined, machines: undefined }))}
        />
      </Row>
        <Row label={tr("Model")}>
          <ModelPicker flush provider={provider()} value={value().model} onCommit={(model) => props.onChange({ model, effort: undefined })} />
        </Row>
        <If when={efforts().length > 0}>
          <Row label={provider() === "pi" ? tr("Thinking") : tr("Effort")}>
            <PickDown
              flush
              icon="bars"
              label={effortText()}
              a11y={`${props.name} effort: ${effortText()}. Change`}
              items={() => choicesOf([{ value: "", label: tr("CLI default") }, ...efforts().map((o) => ({ value: o.id, label: o.label }))], value().effort ?? "", (v) => props.onChange({ effort: v || undefined }))}
            />
          </Row>
        </If>
        {/* Each other machine: what runs this profile there, as its CLI lists models. */}
        <Each of={others()} key={(m) => m.slug}>
          {(m) => {
            const slug = () => m().slug;
            const there = () => (value().machines && Object.hasOwn(value().machines!, slug()) ? value().machines![slug()] : undefined);
            const levels = () =>
              provider() === "pi" ? (machineLists(slug())?.modes.pi?.options ?? []).map((o) => ({ id: o.id, label: o.label })) : effortsFor(provider(), there()?.model ?? "", slug());
            const modelText = () => (!there() ? tr("Same as this Mac") : there()!.model ? modelName(provider(), there()!.model, slug())! : tr("CLI default"));
            const levelText = () => levels().find((o) => o.id === there()?.effort)?.label ?? (there()?.effort || tr("CLI default"));
            return (
              <Row label={tr("Model on %{name}", { name: machineName(slug()) })} help={tr("Its own CLI's models. Same as this Mac: the model above.")}>
                <View class="flex-row items-center gap-2">
                  <PickDown
                    flush
                    label={modelText()}
                    a11y={`${props.name} on ${machineName(slug())}: ${modelText()}. Change`}
                    searchLabel={tr("Filter models")}
                    items={() => [
                          { label: tr("Same as this Mac"), checked: !there(), onSelect: () => setThere(slug(), undefined) },
                          { type: "separator" },
                          ...modelItems(provider(), there()?.model, (v) => setThere(slug(), v ? { model: v } : {}), undefined, slug()).map((it: any) =>
                            // "CLI default" is checked only when chosen for this machine.
                            it.checked && !there() ? { ...it, checked: false } : it,
                          ),
                    ]}
                  />
                  <If when={there() && levels().length > 0}>
                    <PickDown
                      flush
                      icon="bars"
                      label={levelText()}
                      a11y={`${props.name} effort on ${machineName(slug())}: ${levelText()}. Change`}
                      items={() => choicesOf([{ value: "", label: tr("CLI default") }, ...levels().map((o) => ({ value: o.id, label: o.label }))], there()?.effort ?? "", (v) =>
                          setThere(slug(), { ...(there()?.model ? { model: there()!.model } : {}), ...(v ? { effort: v } : {}) }),
                        )
                      }
                    />
                  </If>
                </View>
              </Row>
            );
          }}
        </Each>
    </>
  );
}

/** Settings ▸ Swarms: how many workers a machine can take, and the models they may run on besides their
 * coordinator's. That is all there is to say ahead of a task: who does what, how many it needs, and
 * which of these for whom is the coordinator's to decide, who has read it. */
function SwarmsPane() {
  loadModels();
  const others = () => machines().filter((m) => m.state !== "local");
  effect(() => {
    for (const m of others()) if (m.state === "online" && !untracked(() => machineLists(m.slug))) loadMachineLists(m.slug);
  });
  return (
    <>
      <PaneHeader title={tr("Swarms")} />
      <Text class="-mt-2 mb-4 max-w-[560px] px-1 text-[12px] leading-[18px] text-muted-foreground">
        {tr("The coordinator reads the task and designs the team for it: who does what, how many, and how hard each one thinks. Workers run on its model, unless you allow others here. Nothing needs setting.")}
      </Text>
      <Group title={tr("Most workers at a time")} help={tr("For each swarm; 12 unless you change it. Workers already added stay when you lower it. Every worker is a CLI of its own: more of them take more memory and use up your limits faster.")}>
        <WorkerLimit name={tr("This Mac")} last={!others().length} />
        <Each of={others()} key={(m) => m.slug}>
          {(m, i) => <WorkerLimit name={machineName(m().slug)} machine={m().slug} old={m().state === "online" && !m().swarmLimit} last={i() === others().length - 1} />}
        </Each>
      </Group>
      <AllowedModels title={others().length ? tr("Workers may also use, on this Mac") : tr("Workers may also use")} />
      <Each of={others()} key={(m) => m.slug}>
        {(m) => <AllowedModels title={tr("On %{name}", { name: machineName(m().slug) })} machine={m().slug} />}
      </Each>
      <Text class="max-w-[560px] px-1 text-[12px] leading-[18px] text-faint">
        {tr("You can also say it in the task: “use Codex to check the result”.")}
      </Text>
    </>
  );
}

/** One machine's limit. `old`: its core has 12 and takes no other yet. */
function WorkerLimit(props: { name: string; machine?: string; old?: boolean; last?: boolean }) {
  const now = () => swarmWorkersOn(props.machine);
  return (
    <Row label={props.name} last={props.last}>
      <If when={props.old && now() !== SWARM_WORKERS}>
        <Text class="text-[11px] text-faint">{tr("12 until its core is updated")}</Text>
      </If>
      <PickDown
        flush
        keep
        label={String(now())}
        a11y={tr("Most workers at a time on %{name}: %{n}. Change", { name: props.name, n: now() })}
        items={() => SWARM_WORKER_CHOICES.map((n) => ({ label: String(n), checked: n === now(), onSelect: () => setSwarmWorkers(props.machine, n) }))}
      />
    </Row>
  );
}

function AllowedModels(props: { title: string; machine?: string }) {
  const list = () => swarmModelsOn(props.machine);
  const save = (next: ReturnType<typeof list>) => setSwarmModels(props.machine, next);
  const has = (p: ProviderId, id: string) => list().some((x) => x.provider === p && x.model === id);
  const nameOf = (p: ProviderId, id: string) => modelName(p, id, props.machine) ?? id;
  const flip = (p: ProviderId, id: string) => save(has(p, id) ? list().filter((x) => !(x.provider === p && x.model === id)) : [...list(), { provider: p, model: id }]);
  /** Every CLI's models under its name, those allowed checked; the list stays open to pick several. */
  const items = (): PickItem[] => {
    const full = list().length >= 12;
    const by = AGENT_CLIS.map((p) => ({ p, models: modelsOf(p, props.machine) })).filter((x) => x.models.length);
    return [
      ...by.flatMap(({ p, models }) => {
        const groups = [...new Set(models.map((m) => m.group ?? ""))];
        return groups.flatMap((g) => [
          { label: g && groups.length > 1 ? `${PROVIDER_LABEL[p]} · ${g}` : PROVIDER_LABEL[p], disabled: true },
          ...models.filter((m) => (m.group ?? "") === g).map((m) => ({ label: m.label, glyph: p, stay: true, checked: has(p, m.id), disabled: full && !has(p, m.id), onSelect: () => flip(p, m.id) })),
          { type: "separator" as const },
        ]);
      }),
      ...(by.length ? [] : [{ label: tr("No models listed yet"), disabled: true }, { type: "separator" as const }]),
      { label: tr("Refresh Model List"), icon: "refresh" as const, always: true, onSelect: () => refreshModels(props.machine) },
    ];
  };
  return (
    <Group title={props.title} help={tr("The coordinator decides which worker gets which, if any. You don't say what they are for. Swarms already under way keep theirs.")}>
      {/* Above those chosen: a pick adds its row below, and the open list stays where it is. */}
      <Row label={list().length ? tr("Besides the coordinator's own") : tr("No other models")} last={!list().length}>
        <PickDown flush label={tr("Add Model")} a11y={`${props.title}: ${tr("Add Model")}`} searchLabel={tr("Filter models")} foot={list().length >= 12 ? tr("12 at most: remove one to add another") : undefined} items={items} />
      </Row>
      <Each of={list()} key={(m) => `${m.provider}/${m.model}`}>
        {(m, i) => (
          <View class={`h-[40px] flex-row items-center gap-2.5 pl-3.5 pr-2 ${i() === list().length - 1 ? "" : "border-b border-line"}`}>
            <ProviderGlyph provider={m().provider} size={14} active />
            <Text class="min-w-0 shrink text-[13px] text-foreground" style={{ numberOfLines: 1 }}>
              {nameOf(m().provider, m().model)}
            </Text>
            <Text class="min-w-0 flex-1 text-[11px] text-faint" style={{ numberOfLines: 1 }}>
              {PROVIDER_LABEL[m().provider]}
            </Text>
            <IconButton icon="close" size="small" tone="muted" label={tr("Remove %{name}", { name: nameOf(m().provider, m().model) })} onPress={() => flip(m().provider, m().model)} />
          </View>
        )}
      </Each>
    </Group>
  );
}

/** A pull-down's choices, the current one checked. */
const choicesOf = <T extends string>(options: { value: T; label: string; glyph?: ProviderId }[], value: T, onChange: (v: T) => void): PickItem[] =>
  options.map((o) => ({ label: o.label, glyph: o.glyph, checked: o.value === value, onSelect: () => onChange(o.value) }));

function General() {
  const editors = () => installedApps().editors;
  const editor = () => settings().editor ?? "";
  const provider = () => settings().defaultProvider ?? "claude";
  return (
    <>
      <PaneHeader title={tr("General")} />
      <Group>
        {/* The two languages are named in their own words, whichever is shown. */}
        <Row label={tr("Language")}>
          <Segmented<Language>
            label={tr("Language")}
            value={language()}
            onChange={(v) => setSetting("language", v === "en" ? undefined : v)}
            options={[
              { value: "en", label: "English" },
              { value: "zh", label: "中文" },
            ]}
          />
        </Row>
        <Row label={tr("Default agent")} help={tr("New Agent starts with this one, then remembers the last one you used.")}>
          <PickDown
            flush
            label={tr(PROVIDER_LABEL[provider()])}
            glyph={provider()}
            a11y={tr("Default agent")}
            items={() => choicesOf(([...HARNESSES, "shell"] as ProviderId[]).map((p) => ({ value: p, label: tr(PROVIDER_LABEL[p]), glyph: p })),
                provider(),
                (v) => setSetting("defaultProvider", v),
              )
            }
          />
        </Row>
        <Row label={tr("Open files in")} last>
          <PickDown
            flush
            label={editor() || (editors()[0] ? tr("Automatic (%{name})", { name: editors()[0] }) : tr("Automatic"))}
            a11y={tr("Open files in")}
            items={() => choicesOf([{ value: "", label: tr("Automatic") }, ...editors().map((n) => ({ value: n, label: n }))], editor(), (v) =>
                setSetting("editor", v || undefined),
              )
            }
          />
        </Row>
      </Group>
      <Updates />
      <Worktrees />
    </>
  );
}

/** Settings ▸ General ▸ Updates: this version, the newest one, and the one step to get it. */
function Updates() {
  const u = () => updateState();
  const version = () => u()?.current ?? "";
  const line = (): string => {
    const s = u();
    if (!s) return "";
    if (!s.installable) return tr("This copy runs from source; it doesn't update itself.");
    if (s.looking) return tr("Checking…");
    switch (s.status) {
      case "checking":
        return tr("Checking…");
      case "current":
        return tr("Up to date");
      case "available":
        return tr("Version %{v} is available", { v: s.latest ?? "" });
      case "downloading":
        return tr("Downloading %{v}… %{p}%", { v: s.latest ?? "", p: Math.round((s.progress ?? 0) * 100) });
      case "ready":
        return tr("Version %{v} is ready. Shepherd quits and opens again to install it.", { v: s.latest ?? "" });
      default:
        return "";
    }
  };
  return (
    <Group title={tr("Updates")}>
      <Row label={version() ? `Shepherd ${version()}` : "Shepherd"} detail={line()} warn={u()?.error}>
        <If when={u()?.installable}>
          {/* A newer one may be out since the last was found: looking again is there beside it. */}
          <If when={u()?.status !== "downloading"}>
            <Button label={tr("Check for Updates")} size="small" disabled={u()?.status === "checking" || !!u()?.looking} onPress={() => void checkForUpdates()} />
          </If>
          <If when={u()?.status === "ready"}>
            <Button label={tr("Restart to Update")} size="small" onPress={() => void installUpdate()} />
          </If>
          <If when={u()?.status === "available"}>
            <Button label={tr("Update")} size="small" onPress={() => void downloadUpdate()} />
          </If>
        </If>
      </Row>
      <Row label={tr("Check for updates automatically")} last>
        <Toggle
          checked={settings().autoUpdate !== false}
          onChange={(e) => setSetting("autoUpdate", e.checked ? undefined : false)}
          accessibilityLabel={tr("Check for updates automatically")}
        />
      </Row>
    </Group>
  );
}

/** Settings ▸ Shortcuts: each command's key; a click records a new one. */
export function ShortcutsPane() {
  const recording = signal<string | null>(null);
  /** A key just refused, said under its row until the next try. */
  const refused = signal<{ id: string; text: string } | null>(null);
  const record = (id: string | null) => {
    recording.set(id);
    recordingKey.set(!!id);
    if (id) refused.set(null);
  };
  cleanup(() => recordingKey.set(false));
  const groups = (["General", "Agent", "Chat"] as const).map((g) => ({ title: g, list: COMMANDS.filter((c) => c.group === g) }));
  return (
    <>
      <PaneHeader title={tr("Shortcuts")}>
        <If when={!!settings().keys}>
          <Button label={tr("Restore Defaults")} size="small" onPress={resetKeys} />
        </If>
      </PaneHeader>
      <Each of={groups} key={(g) => g.title}>
        {(g) => (
          <Group title={tr(g().title)}>
            <Each of={g().list} key={(c) => c.id}>
              {(c, i) => (
                <Row
                  label={tr(c().label)}
                  warn={refused()?.id === c().id ? refused()!.text : takenText(c().id) ?? clashText(c().id)}
                  last={i() === g().list.length - 1}
                >
                  <KeyRecorder
                    command={c()}
                    recording={recording() === c().id}
                    onRecord={(on) => record(on ? c().id : null)}
                    onRefuse={(text) => refused.set({ id: c().id, text })}
                  />
                </Row>
              )}
            </Each>
          </Group>
        )}
      </Each>
    </>
  );
}

/** A key saved before it was refused (an older ADE): "⌘C is taken by Copy: choose another." */
function takenText(id: string): string | undefined {
  const k = keyOf(id);
  const owner = k ? takenBy(k) : null;
  return owner ? tr("%{key} is taken by %{owner}: choose another.", { key: keymap.label(k), owner: ownerText(owner) }) : undefined;
}

/** What has a key, in the chosen language ("Go to agent 3" carries its number). */
function ownerText(owner: string): string {
  const n = owner.match(/^Go to agent (\d+)$/)?.[1];
  return n ? tr("Go to agent %{n}", { n }) : tr(owner);
}

/** "Command palette uses it too: only one of them runs." */
function clashText(id: string): string | undefined {
  const zh = language() === "zh";
  const others = conflictsOf(id).map((x, i) => (i && !zh ? x.label.toLowerCase() : tr(x.label)));
  if (!others.length) return undefined;
  const names = others.length < 2 ? others[0] : tr("%{a} and %{b}", { a: others.slice(0, -1).join(zh ? "、" : ", "), b: others[others.length - 1] });
  return tr(others.length < 2 ? "%{names} uses it too: only one of them runs." : "%{names} use it too: only one of them runs.", { names });
}

/** A command's key, quiet as text until pressed; then it takes the next keystroke as the new one. */
function KeyRecorder(props: { command: Command; recording: boolean; onRecord: (on: boolean) => void; onRefuse: (text: string) => void }) {
  let ref: any;
  return (
    <View
      ref={(r: any) => (ref = r)}
      role="button"
      focusable
      captureKeys={props.recording ? "all" : "none"}
      accessibilityLabel={`${tr(props.command.label)}: ${props.recording ? tr("type the new shortcut") : keyLabel(props.command.id) || tr("none")}`}
      accessibilityHint={tr("Press to change")}
      tooltip={tip(props.recording ? undefined : tr("Click, then press the new keys. Esc cancels; ⌫ clears it."))}
      onPress={() => {
        props.onRecord(!props.recording);
        ref?.focus?.();
      }}
      onBlur={() => props.recording && props.onRecord(false)}
      // One row at a time back to its own default, as System Settings does.
      onContextMenu={(e) =>
        Menu.popup(
          [{ label: tr("Restore Default"), disabled: keyOf(props.command.id) === props.command.key, onSelect: () => setKey(props.command.id, undefined) }],
          e.pagePosition,
        )
      }
      onKeyDown={(e) => {
        if (!props.recording) return;
        const m = e.modifiers;
        const bare = !m.platform && !m.control && !m.alt && !m.shift;
        if (e.key === "Escape") return props.onRecord(false);
        if (bare && (e.key === "Backspace" || e.key === "Delete")) {
          setKey(props.command.id, "");
          return props.onRecord(false);
        }
        const k = keystrokeOf(e);
        if (!k) return;
        // macOS's, the Edit menu's or a fixed one of ADE's: it would never run, or take theirs.
        const owner = takenBy(k);
        if (owner) {
          props.onRefuse(tr("%{key} is taken by %{owner}. Choose another.", { key: keymap.label(k), owner: ownerText(owner) }));
          return props.onRecord(false);
        }
        setKey(props.command.id, k);
        props.onRecord(false);
      }}
      class={`h-[24px] w-[108px] flex-row items-center justify-center rounded-[6px] border px-2 focus-visible:outline-2 focus-visible:outline-ring ${props.recording ? "border-ring bg-field" : "border-transparent hover:bg-hover"}`}
    >
      <Text class={`text-[12px] ${props.recording || keyLabel(props.command.id) ? "text-muted-foreground" : "text-faint"}`} style={{ numberOfLines: 1 }}>
        {props.recording ? tr("Type shortcut…") : keyLabel(props.command.id) || tr("None")}
      </Text>
    </View>
  );
}

const UNUSED_DAYS = [0, 3, 7, 30];
/** Auto-snooze's choices, in minutes idle (0 is off); unset is 4 hours. */
const SNOOZE_MINUTES = [0, 60, 240, 1440];
const snoozeText = (m: number) =>
  !m ? tr("Off") : m === 1440 ? tr("After 1 day") : m === 60 ? tr("After 1 hour") : m % 60 === 0 ? tr("After %{n} hours", { n: m / 60 }) : tr("After %{n} minutes", { n: m });
const unusedText = (d: number) => (d ? tr("After %{n} days", { n: d }) : tr("Never"));

/** Automatic cleanup: both off until turned on. */
function Worktrees() {
  const prefix = signal<string | null>(null);
  let prefixTimer: ReturnType<typeof setTimeout> | undefined;
  const savePrefix = () => {
    clearTimeout(prefixTimer);
    const v = prefix();
    if (v === null) return;
    prefix.set(null);
    if (v !== settings().branchPrefix) setSetting("branchPrefix", v);
  };
  cleanup(savePrefix);
  const c = () => settings().cleanup ?? {};
  return (
    <Group title={tr("Worktrees")}>
      <Row
        label={tr("Branch prefix")}
        help={`${tr("New branches are named like %{example}.", { example: `${branchPrefix()}fix-login` })}${branchPrefix() && !/[\/-]$/.test(branchPrefix()) ? tr(" End it with / to keep them in a folder.") : ""}`}
        warn={typeof settings().branchPrefix === "string" && branchPrefix() !== settings().branchPrefix!.trim() ? tr("Only letters, digits and . _ - / work here, so ade/ is used.") : undefined}
      >
        <Input
          value={prefix() ?? settings().branchPrefix ?? "ade/"}
          onChange={({ value }) => {
            // Kept a moment after typing stops (or on leaving the field), not on every key.
            prefix.set(value);
            clearTimeout(prefixTimer);
            prefixTimer = setTimeout(savePrefix, 600);
          }}
          onBlur={savePrefix}
          onSubmit={savePrefix}
          placeholder={tr("None")}
          accessibilityLabel={tr("Branch prefix")}
          autoCorrect={false}
          autoCapitalize="none"
          class="h-[24px] w-[108px] rounded-[6px] border border-input bg-field px-2 text-[12px] text-foreground focus:outline-2 focus:outline-ring"
        />
      </Row>
      <Row
        label={tr("Clean up after merged pull requests")}
        help={tr("Only worktrees Shepherd made, once their agents are idle. Never one an agent is working in, or one with uncommitted changes, unpushed commits or ignored files of its own (a local .env). Branches are kept.")}
      >
        <Toggle
          checked={!!c().merged}
          onChange={(e) => setSetting("cleanup", { ...c(), merged: e.checked })}
          accessibilityLabel={tr("Clean up worktrees whose pull request is merged")}
        />
      </Row>
      <Row label={tr("Remove unused worktrees")} help={tr("Worktrees with no open agent for this long, by the same rules.")}>
        <PickDown
          flush
          label={unusedText(c().unusedDays ?? 0)}
          a11y={tr("Remove unused worktrees")}
          items={() => choicesOf(UNUSED_DAYS.map((d) => ({ value: String(d), label: unusedText(d) })),
              String(c().unusedDays ?? 0),
              (v) => setSetting("cleanup", { ...c(), unusedDays: Number(v) || undefined }),
            )
          }
        />
      </Row>
      <Row label={tr("Check now")} last>
        <Button label={tr("Clean Up Now…")} size="small" onPress={() => void cleanUpNow(c().unusedDays || 7)} />
      </Row>
    </Group>
  );
}

function Agents() {
  void refreshWelcome();
  return (
    <>
      <PaneHeader title={tr("Agents")} />
      <Each of={AGENT_CLIS} key={(p) => p}>
        {(p) => {
          const launch = () => settings().launch?.[p()] ?? {};
          const set = (patch: { model?: string; mode?: string; effort?: string; fast?: boolean }) =>
            setSetting("launch", {
              ...settings().launch,
              [p()]: { ...launch(), ...patch },
            });
          const modes = () => providerModes()[p()];
          const modeLabel = () => modes()?.options.find((o) => o.id === launch().mode)?.label ?? tr("CLI default");
          // The levels the default model takes (Codex's differ by model).
          const efforts = () => effortsFor(p(), launch().model ?? "");
          const effortText = () => efforts().find((o) => o.id === launch().effort)?.label ?? tr("CLI default");
          const fast = () => fastOffered(p(), launch().model ?? "");
          // (Model, Permissions, Effort: the CLIs' own words, in either language.)
          return (
            <Group title={PROVIDER_LABEL[p()]} icon={<ProviderGlyph provider={p()} size={12} active />} trailing={installNote(p())}>
                <Row label="Model">
                  <ModelPicker flush provider={p()} value={launch().model} onCommit={(model) => set({ model })} />
                </Row>
                <Row label={modes()?.label ?? "Mode"} last={!efforts().length && !fast()}>
                  <PickDown
                    flush
                    label={modeLabel()}
                    a11y={`${PROVIDER_LABEL[p()]} default ${modes()?.label ?? "mode"}`}
                    items={() => choicesOf([
                          { value: "", label: tr("CLI default") },
                          ...(modes()?.options ?? []).map((o) => ({
                            value: o.id,
                            label: o.label,
                          })),
                        ],
                        launch().mode ?? "",
                        (v) => set({ mode: v || undefined }),
                      )
                    }
                  />
                </Row>
                <If when={efforts().length > 0}>
                  <Row label="Effort" last={!fast()}>
                    <PickDown
                      flush
                      icon="bars"
                      label={effortText()}
                      a11y={`${PROVIDER_LABEL[p()]} default effort`}
                      items={() => choicesOf([{ value: "", label: tr("CLI default") }, ...efforts().map((o) => ({ value: o.id, label: o.label }))], launch().effort ?? "", (v) =>
                          set({ effort: v || undefined }),
                        )
                      }
                    />
                  </Row>
                </If>
                <If when={fast()}>
                  <Row label="Fast" help={tr("Codex's fast service tier, for the models that offer it.")} last>
                    <Toggle checked={!!launch().fast} onChange={(e) => set({ fast: e.checked || undefined })} accessibilityLabel={`${PROVIDER_LABEL[p()]} fast mode`} />
                  </Row>
                </If>
            </Group>
          );
        }}
      </Each>
      <Group title={tr("Behavior")}>
        <Row
          label={tr("Snooze idle agents")}
          help={tr("Its CLI is stopped to save memory. It keeps its place and its chat, and wakes when you send it a message. Not while its chat is open. Shepherd's workers rest ten minutes after it has their result.")}
          last
        >
          <PickDown
            flush
            label={snoozeText(settings().snoozeIdleMinutes ?? 240)}
            a11y={tr("Snooze idle agents")}
            items={() => choicesOf(SNOOZE_MINUTES.map((m) => ({ value: String(m), label: snoozeText(m) })),
                String(settings().snoozeIdleMinutes ?? 240),
                (v) => setSetting("snoozeIdleMinutes", Number(v)),
              )
            }
          />
        </Row>
      </Group>
    </>
  );
}

/** "2.1.351", "Not installed", or nothing before the core has looked. */
function installNote(id: ProviderId): string {
  const c = installedClis()?.find((x) => x.id === id);
  if (!c) return "";
  return c.path ? (c.version ?? tr("Installed")) : tr("Not installed");
}

function Notifications() {
  const n = () => settings().notify ?? {};
  const toggle = (k: "needs" | "done" | "error" | "badge" | "sound") => (e: { checked: boolean }) => setSetting("notify", { ...n(), [k]: e.checked });
  return (
    <>
      <PaneHeader title={tr("Notifications")} />
      <Group title={tr("Notify me when an agent")} help={tr("Not while you're looking at that agent. macOS asks once for permission.")}>
        <Row label={tr("Needs you")}>
          <Toggle checked={notifyOn("needs")} onChange={toggle("needs")} accessibilityLabel={tr("Notify when an agent needs you")} />
        </Row>
        <Row label={tr("Finishes")}>
          <Toggle checked={notifyOn("done")} onChange={toggle("done")} accessibilityLabel={tr("Notify when an agent finishes")} />
        </Row>
        <Row label={tr("Stops with an error")} last>
          <Toggle checked={notifyOn("error")} onChange={toggle("error")} accessibilityLabel={tr("Notify when an agent stops with an error")} />
        </Row>
      </Group>
      <Group>
        <Row label={tr("Play a sound")} disabled={!notifyOn("needs") && !notifyOn("done") && !notifyOn("error")}>
          <Toggle
            checked={notifyOn("sound")}
            disabled={!notifyOn("needs") && !notifyOn("done") && !notifyOn("error")}
            onChange={toggle("sound")}
            accessibilityLabel={tr("Play a sound with notifications")}
          />
        </Row>
        <Row label={tr("Badge on the Dock icon")} help={tr("Counts the agents that need you or have something to review.")} last>
          <Toggle checked={notifyOn("badge")} onChange={toggle("badge")} accessibilityLabel={tr("Badge on the Dock icon")} />
        </Row>
      </Group>
    </>
  );
}

function Appearance() {
  const size = () => settings().chatText ?? "default";
  return (
    <>
    <PaneHeader title={tr("Appearance")} />
    <Group>
      <Row label={tr("Appearance")}>
        <Segmented<"system" | "light" | "dark">
          label={tr("Appearance")}
          value={settings().theme ?? "system"}
          onChange={(v) => setSetting("theme", v === "system" ? undefined : v)}
          options={[
            { value: "system", label: tr("System") },
            { value: "light", label: tr("Light") },
            { value: "dark", label: tr("Dark") },
          ]}
        />
      </Row>
      {/* (Of its own, not a fourth appearance: glass is light and dark too.) */}
      <If when={glassOffered()}>
        <Row label={tr("Style")}>
          <Segmented<"standard" | "glass">
            label={tr("Style")}
            value={settings().style ?? "standard"}
            onChange={(v) => setSetting("style", v === "standard" ? undefined : v)}
            options={[
              { value: "standard", label: tr("Standard") },
              { value: "glass", label: tr("Liquid Glass") },
            ]}
          />
        </Row>
      </If>
      <Row label={tr("Chat width")}>
        <Segmented<ChatWidth>
          label={tr("Chat width")}
          value={settings().chatWidth ?? "default"}
          onChange={(v) => setSetting("chatWidth", v === "default" ? undefined : v)}
          options={[
            { value: "narrow", label: tr("Narrow") },
            { value: "default", label: tr("Medium") },
            { value: "wide", label: tr("Wide") },
          ]}
        />
      </Row>
      <Row label={tr("Chat text")}>
        <Segmented<ChatTextSize>
          label={tr("Chat text size")}
          value={size()}
          onChange={(v) => setSetting("chatText", v === "default" ? undefined : v)}
          options={[
            { value: "small", label: tr("Small") },
            { value: "default", label: tr("Default") },
            { value: "large", label: tr("Large") },
          ]}
        />
      </Row>
      <Row label={tr("Shepherd's greetings and holiday outfits")} last>
        <Toggle checked={settings().greetings !== false} onChange={(e) => setSetting("greetings", e.checked ? undefined : false)} accessibilityLabel={tr("Shepherd's greetings and holiday outfits")} />
      </Row>
    </Group>
    <Group title={tr("Terminal")}>
      <TerminalFontRows />
    </Group>
    </>
  );
}

function Advanced() {
  const info = signal<{
    home: string;
    imageBytes: number;
    imageCount: number;
    agents: number;
    archived: number;
  } | null>(null);
  const load = () =>
    core
      .call<{
        home: string;
        imageBytes: number;
        imageCount: number;
        agents: number;
        archived: number;
      }>("app.info")
      .then(
        (i) => info.set(i),
        () => {},
      );
  effect(() => {
    if (settingsWindow().open) void load();
  });
  const c = () => coreInfo();
  return (
    <>
      <PaneHeader title={tr("Advanced")} />
      <Group title="Shepherd">
        <Row label={tr("Data folder")} detail={info() ? shortPath(info()!.home) : "…"}>
          <Button label={tr("Show in Finder")} size="small" disabled={!info()} onPress={() => info() && revealInFinder(info()!.home)} />
        </Row>
        <Row label={tr("Logs")} detail={logsPath() ? shortPath(logsPath()!) : "…"}>
          <Button label={tr("Show in Finder")} size="small" disabled={!logsPath()} onPress={() => logsPath() && revealInFinder(logsPath()!)} />
        </Row>
        <Row
          label={tr("Image cache")}
          detail={info() ? tr(info()!.imageCount === 1 ? "%{n} image · %{size}" : "%{n} images · %{size}", { n: info()!.imageCount, size: formatBytes(info()!.imageBytes) }) : "…"}
          help={tr("Images from transcripts, made again when needed. Those on screen are kept.")}
          last
        >
          <Button
            label={tr("Clear")}
            size="small"
            disabled={!info()?.imageCount}
            onPress={() =>
              core.call("images.clear").then(
                () => {
                  toast(tr("Image cache cleared"));
                  void load();
                },
                () => toast(tr("Couldn't clear the image cache"), "error"),
              )
            }
          />
        </Row>
      </Group>
      <Group title="herdr-core">
        <Row label={tr("Status")} last>
          <View class="flex-row items-center gap-1.5">
            <View class={`h-[6px] w-[6px] rounded-full ${c().connected ? "bg-success" : "bg-destructive"}`} />
            <Text class="text-[12px] text-muted-foreground">
              {c().connected ? (c().hc ? tr("Connected · %{version}", { version: c().hc! }) : tr("Connected")) : (c().error ?? tr("Not connected"))}
            </Text>
          </View>
        </Row>
      </Group>
    </>
  );
}
