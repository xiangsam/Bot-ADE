// New Agent: first what it should do, then who does it (Claude Code, Codex, Pi, Antigravity; never a
// terminal), then a few rows that say the rest and open a list each: the project and machine, the
// model, how hard it thinks, and what it may do by itself, from that machine's own lists. Start stays
// in reach at the bottom. A sheet on a phone, a panel in the middle of an iPad.
import { effect, fontScale, keyboardFrame, safeArea, Scroll, signal, Text, untracked, View, windowSize } from "nsh";
import { Dialog, Input, Sheet } from "nsh/base";
import { effortOptions, modeIcon, modelOptions, modeWord, startModes, type Option } from "../lib/controls";
import type { CreateParams } from "../mac";
import { PROVIDER_LABEL, type ProviderId } from "../lib/types";
import { canStart, createAgent, dropBlank, loadProviders, machineName, projectsOn, providerLists, several, startable, startChoices, toast } from "../store";
import { Icon, ProviderGlyph, type IconName } from "../ui/Icon";
import { Button, IconButton, Section } from "../ui/kit";
import { wide } from "../ui/layout";
import { pressClass } from "../ui/motion";
import { Banner, TextButton } from "../ui/parts";
import { PickList } from "../ui/Pick";
import { tint } from "../ui/theme";
import { type } from "../ui/type";

type Cli = Exclude<ProviderId, "shell">;
const CLIS: Cli[] = ["claude", "codex", "pi", "agy"];

/** What the sheet shows: the form, or the list one of its rows opened. */
type Page = "form" | "project" | "machine" | "model" | "effort" | "mode";

const PANEL_WIDTH = 540;
const PANEL_HEIGHT = 640;
/** The iPad's panel, in the middle of what the keyboard leaves of the window. */
const panel = () => {
  const { top } = safeArea();
  const bottom = Math.max(keyboardFrame().height, safeArea().bottom);
  const room = windowSize().height - top - bottom - 32;
  const height = Math.min(PANEL_HEIGHT, room);
  return { width: PANEL_WIDTH, height, marginLeft: "auto", marginRight: "auto", marginTop: top + 16 + (room - height) / 2, marginBottom: "auto" } as const;
};
/** Large text: what stands beside each other goes under each other. */
const large = () => fontScale() > 1.3;

/** One of the CLIs, as a tile: its glyph in its colour once chosen. `half`: two to a line. */
function CliTile(props: { cli: Cli; selected: boolean; half: boolean; onPress: () => void }) {
  return (
    <View
      role="button"
      accessibilityLabel={`Agent: ${PROVIDER_LABEL[props.cli]}`}
      accessibilityState={{ selected: props.selected }}
      onPress={() => props.onPress()}
      style={{ flexGrow: 1, flexBasis: props.half ? "45%" : "auto" }}
      class={`min-h-[76px] min-w-[72px] items-center justify-center gap-2 rounded-[14px] border px-1 py-3 ${pressClass} ${props.selected ? "border-primary bg-info-tint" : "border-line bg-card"}`}
    >
      <ProviderGlyph provider={props.cli} size={22} active={props.selected} />
      <Text class={`${type.note} text-center ${props.selected ? "text-foreground" : "text-muted-foreground"}`} style={{ numberOfLines: 1 }}>{PROVIDER_LABEL[props.cli]}</Text>
    </View>
  );
}

/** A row that says what is chosen and opens the list to change it. */
function ChoiceRow(props: { icon: IconName; title: string; value: string; note?: string; last?: boolean; onPress: () => void }) {
  return (
    <View role="button" accessibilityLabel={`${props.title}: ${props.value}`} onPress={() => props.onPress()} class="flex-row items-center gap-3 pl-4 hover:bg-hover active:bg-pressed">
      <View class="w-[22px] items-center">
        <Icon name={props.icon} size={22} tint={tint("muted-foreground")} />
      </View>
      <View class={`min-h-[50px] min-w-0 flex-1 flex-row items-center gap-2 py-2 pr-4 ${props.last ? "" : "border-b border-line"}`}>
        <View class={`min-w-0 flex-1 ${large() ? "" : "flex-row items-center gap-2"}`}>
          <Text class={`${type.body} text-foreground`}>{props.title}</Text>
          <Text class={`${type.body} text-muted-foreground ${large() ? "" : "min-w-0 flex-1 text-right"}`} style={{ numberOfLines: large() ? 2 : 1 }}>{props.value}</Text>
        </View>
        <Icon name="chevron-right" size={16} tint={tint("faint")} />
      </View>
    </View>
  );
}

export function NewAgentSheet(props: { open: boolean; onClose: () => void; onStarted: (id: string) => void }) {
  const machine = signal("");
  const folder = signal<string | undefined>(undefined);
  const cli = signal<Cli>("claude");
  const model = signal<string | undefined>(undefined);
  const mode = signal<string | undefined>(undefined);
  const effort = signal<string | undefined>(undefined);
  const prompt = signal("");
  /** First messages whose start failed after others were typed. */
  const unstarted = signal<{ text: string; why?: string }[]>([]);
  /** Why the last start failed. */
  const failure = signal("");
  let scroll: { scrollToEnd(o?: { animated?: boolean }): void } | undefined;
  // It and Start under it come into view.
  effect(() => {
    if (failure()) setTimeout(() => scroll?.scrollToEnd({ animated: true }), 50);
  });
  const folders = signal<{ path: string; name: string }[]>([]);
  const looking = signal(false);
  /** The folders didn't come, though the machine is there. */
  const failed = signal(false);
  const tries = signal(0);
  const busy = signal(false);

  const ready = () => !!machine() && canStart(machine());
  effect(() => {
    if (props.open && !untracked(ready)) machine.set(untracked(startable)[0]?.id ?? "");
  });
  // Its folders, once per opening and machine; asked again when a drop cut the answer short.
  let asked = 0;
  let foldersOf = "";
  effect(() => {
    if (!props.open) return void (foldersOf = "");
    const m = machine();
    const up = ready();
    void tries();
    if (foldersOf === m) return;
    // From here the list held is no one's, until this machine answers.
    foldersOf = "";
    failed.set(false);
    folder.set(undefined);
    folders.set([]);
    looking.set(up);
    const n = ++asked;
    if (!up) return;
    void loadProviders(m);
    void projectsOn(m).then((list) => {
      if (n !== asked || machine() !== m) return;
      looking.set(false);
      if (!list) return failed.set(true);
      foldersOf = m;
      folders.set(list);
      if (list.length) folder.set(list[0].path);
    });
  });
  // A different CLI or machine: its own lists, so the picks start over.
  effect(() => {
    void cli();
    void machine();
    model.set(undefined);
    mode.set(undefined);
    effort.set(undefined);
  });
  const lists = () => providerLists(machine());
  const models = () => modelOptions(lists(), cli());
  const modes = () => startModes(lists(), cli());
  // A Mac or machine from before Antigravity doesn't list its modes, and can't start it.
  const clis = () => CLIS.filter((id) => id !== "agy" || !!lists()?.modes.agy);
  const efforts = () => effortOptions(lists(), cli(), model());
  // Known only once that machine's lists are here.
  effect(() => {
    if (lists() && !clis().includes(cli())) cli.set("claude");
  });
  // Another model has other levels.
  effect(() => {
    if (effort() && !efforts().some((e) => e.id === effort())) effort.set(undefined);
  });
  const page = signal<Page>("form");
  effect(() => {
    if (!props.open) page.set("form");
  });
  const NONE = "";
  /** "Default (Opus)": what the CLI takes when nothing is chosen. */
  const defaultModel = () => {
    const def = lists()?.models[cli()]?.default;
    return def ? `Default (${models().find((m) => m.id === def)?.label ?? def})` : "Default";
  };
  const withDefault = (label: string, note: string | undefined, l: Option[]): Option[] => [{ id: NONE, label, note }, ...l];
  const named = (l: Option[], id: string | undefined, none: string) => (id ? (l.find((o) => o.id === id)?.label ?? id) : none);
  const thinks = () => cli() === "pi";
  const pages = (): Record<Exclude<Page, "form">, { title: string; options: Option[]; value: string; pick: (id: string) => void; empty?: string }> => ({
    project: { title: "Project", options: folders().map((f) => ({ id: f.path, label: f.name, note: f.path })), value: folder() ?? NONE, pick: (id) => folder.set(id) },
    machine: { title: "Machine", options: startChoices(machine()).map((m) => ({ id: m.id, label: m.label })), value: machine(), pick: (id) => machine.set(id) },
    model: { title: "Model", options: withDefault(defaultModel(), undefined, models()), value: model() ?? NONE, pick: (id) => model.set(id || undefined) },
    effort: { title: "Thinking", options: withDefault("Default", "The model's own level", efforts()), value: effort() ?? NONE, pick: (id) => effort.set(id || undefined) },
    mode: { title: modeWord(lists(), cli()), options: withDefault("Default", "As set on that computer", modes()), value: mode() ?? NONE, pick: (id) => mode.set(id || undefined) },
  });
  const here = () => pages()[page() as Exclude<Page, "form">];
  // Closed while one starts: the sheet is free for the next, and the late one opens nothing.
  let opening = 0;
  effect(() => {
    if (props.open) return;
    opening++;
    failure.set("");
    if (!untracked(busy)) return;
    busy.set(false);
    // It still starts there: its words aren't left to start a second one.
    prompt.set("");
    toast("Still starting it…");
  });
  const start = async () => {
    const cwd = folder();
    if (!cwd || busy() || !ready() || !clis().includes(cli())) return;
    busy.set(true);
    failure.set("");
    const mine = opening;
    const p: CreateParams = { provider: cli(), cwd, machine: machine() };
    if (model()) p.model = model();
    if (mode()) p.mode = mode();
    if (effort()) p.effort = effort();
    if (prompt().trim()) p.prompt = prompt().trim();
    const a = await createAgent(p);
    if (mine !== opening) {
      if (typeof a !== "string") {
        if (!p.prompt) dropBlank(a.id);
        else toast(`Started on ${machineName(p.machine)}: ${a.title}`);
        return;
      }
      const kept = !!p.prompt && !!prompt();
      if (kept) unstarted.update((l) => [...l, { text: p.prompt!, why: a }]);
      else if (p.prompt) prompt.set(p.prompt);
      // Said where it shows: over the page, or in the sheet when it is open again.
      if (!props.open) toast(`Couldn't start the agent: ${a}`, "error");
      else if (!kept) failure.set(a);
      return;
    }
    busy.set(false);
    if (typeof a === "string") return failure.set(a);
    prompt.set("");
    props.onStarted(a.id);
  };
  const startLabel = () => (several() && machine() ? `Start on ${machineName(machine())}` : "Start");
  /** All of them in one line only where each name fits whole (77 pt each, the longest name's share). */
  const half = () => {
    const n = clis().length;
    const room = (wide() ? PANEL_WIDTH : windowSize().width) - 32 - 8 * (n - 1);
    return room / n < 77 * fontScale();
  };
  const Form = () => (
    <>
      <Scroll ref={(r) => (scroll = r ?? undefined)} class="flex-1" contentClass="gap-4 pb-4 pt-1" keyboardShouldPersistTaps="handled" keyboardDismissMode="interactive">
        <Input
          accessibilityLabel="First message"
          placeholder="What should it do?"
          multiline
          value={prompt()}
          onChange={(e) => prompt.set(e.value)}
          class={`${type.body} mx-4 max-h-[240px] min-h-[112px] rounded-[20px] border border-input bg-field px-4 py-3 text-foreground`}
        />
        <Each of={unstarted()} key="index">
          {(t, i) => (
            <Banner
              class="mx-4"
              tone="danger"
              label={`Not started: ${t().text}`}
              text={t().why ? `Not started: ${t().why}` : "Not started"}
              note={t().text}
              action={
                <View class="flex-row items-center">
                  {/* Changes places with what is typed. */}
                  <TextButton label="Use" says="Use This Message" strong onPress={() => { const now = prompt(), kept = t().text, at = i(); prompt.set(kept); unstarted.update((l) => (now.trim() ? l.map((x, n) => (n === at ? { text: now } : x)) : l.filter((_, n) => n !== at))); }} />
                  <IconButton icon="close" label="Discard Message" tone="muted-foreground" onPress={() => { const at = i(); unstarted.update((l) => l.filter((_, n) => n !== at)); }} />
                </View>
              }
            />
          )}
        </Each>
        <View class="flex-row flex-wrap gap-2 px-4">
          <Each of={clis()} key={(c) => c}>
            {(c) => <CliTile cli={c()} half={half()} selected={cli() === c()} onPress={() => cli.set(c())} />}
          </Each>
        </View>
        <Section>
          <If when={failed() && ready()} else={
            <ChoiceRow
              icon="folder"
              title="Project"
              value={folders().find((f) => f.path === folder())?.name ?? (looking() ? "Loading…" : !ready() ? "Offline" : "None yet")}
              last={startChoices(machine()).length < 2}
              onPress={() => folders().length && page.set("project")}
            />
          }>
            <View role="button" accessibilityLabel="Load Projects Again" onPress={() => tries.set(tries() + 1)} class="min-h-[50px] flex-row items-center gap-2 px-4 py-2 hover:bg-hover active:bg-pressed">
              <Text class={`${type.second} min-w-0 flex-1 text-muted-foreground`}>{`${machineName(machine())}'s projects didn't load.`}</Text>
              <Text class={`${type.second} font-semibold text-primary-text`}>Try Again</Text>
            </View>
          </If>
          {/* (With one place to start, there is nothing to say.) */}
          <If when={startChoices(machine()).length > 1}>
            <ChoiceRow icon="laptop" title="Machine" value={startChoices(machine()).find((m) => m.id === machine())?.label ?? ""} last onPress={() => page.set("machine")} />
          </If>
        </Section>
        <If when={models().length || efforts().length || modes().length}>
          <Section>
            <If when={models().length}>
              <ChoiceRow icon="sparkle" title="Model" value={named(models(), model(), defaultModel())} last={!efforts().length && !modes().length} onPress={() => page.set("model")} />
            </If>
            <If when={efforts().length}>
              <ChoiceRow icon="bars" title="Thinking" value={named(efforts(), effort(), "Default")} last={!modes().length} onPress={() => page.set("effort")} />
            </If>
            <If when={modes().length}>
              <ChoiceRow icon={thinks() ? "bars" : modeIcon(cli(), modes().find((m) => m.id === mode())?.label)} title={modeWord(lists(), cli())} value={named(modes(), mode(), "Default")} last onPress={() => page.set("mode")} />
            </If>
          </Section>
        </If>
        <If when={failure()}>
          <Banner class="mx-4" tone="danger" label={`Couldn't start the agent: ${failure()}`} text={`Couldn't start the agent: ${failure()}`} lines={8} />
        </If>
      </Scroll>
      {/* In reach of the thumb, over the keyboard while it shows. */}
      <View class="px-4 pt-2" style={{ paddingBottom: wide() ? 16 : Math.max(keyboardFrame().height, safeArea().bottom) + 8 }}>
        <Button label={startLabel()} busy={busy()} disabled={!folder() || !clis().includes(cli()) || !ready()} onPress={() => void start()} />
      </View>
    </>
  );
  const Body = () => (
    <View class="flex-1">
      {/* The title in the middle, while there is room for as much on its right as Cancel takes. */}
      <View class="min-h-[52px] flex-row items-center px-2">
        <View class={`items-start ${large() ? "" : "w-[88px]"}`}>
          <If when={page() === "form"} else={<IconButton icon="chevron-left" label="Back to New Agent" onPress={() => page.set("form")} />}>
            <TextButton label="Cancel" onPress={() => props.onClose()} />
          </If>
        </View>
        <Text role="header" class={`${type.headline} min-w-0 flex-1 text-center text-foreground`} style={{ numberOfLines: 1 }}>{page() === "form" ? "New Agent" : here().title}</Text>
        <View class={large() ? "w-2" : "w-[88px]"} />
      </View>
      <If when={page() === "form"} else={
        <View class="flex-1 pb-[env(safe-area-inset-bottom)]">
          <PickList
            options={here().options}
            value={here().value}
            onPick={(id) => {
              here().pick(id);
              page.set("form");
            }}
          />
        </View>
      }>
        <Form />
      </If>
    </View>
  );
  // From the bottom on a phone; a panel in the middle of an iPad.
  return (
    <If when={wide()} else={
      <Sheet open={props.open} onOpenChange={(e) => !e.open && props.onClose()} accessibilityLabel="New Agent" closeOnSwipe popupClass="h-[92%] w-full rounded-t-[20px] bg-popover" backdropClass="bg-scrim">
        <Body />
      </Sheet>
    }>
      <Dialog open={props.open} onOpenChange={(e) => !e.open && props.onClose()} accessibilityLabel="New Agent" class="max-w-full overflow-hidden rounded-[20px] bg-popover shadow-2xl" style={panel()} backdropClass="bg-scrim">
        <Body />
      </Dialog>
    </If>
  );
}
