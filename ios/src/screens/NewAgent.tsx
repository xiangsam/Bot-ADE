// New Agent, in a bottom sheet: which machine (a Mac or one it reaches), which folder (that
// machine's projects), which CLI (Claude Code, Codex, Pi, Antigravity; never a terminal), its model, mode and
// effort (that machine's own lists), and the first message.
import { effect, Scroll, signal, Text, untracked, View } from "nsh";
import { Input, Sheet } from "nsh/base";
import type { CreateParams } from "../mac";
import { PROVIDER_LABEL, type ProviderId } from "../lib/types";
import { canStart, createAgent, dropBlank, loadProviders, machineName, projectsOn, providerLists, several, startable, startChoices, toast } from "../store";
import { Button, IconButton, Pill } from "../ui/kit";

type Cli = Exclude<ProviderId, "shell">;
const CLIS: Cli[] = ["claude", "codex", "pi", "agy"];

function Choices<T extends string>(props: { title: string; options: { id: T; label: string }[]; value: T | undefined; onChange: (v: T | undefined) => void; allowNone?: string }) {
  return (
    <View class="gap-2">
      <Text role="header" class="px-1 text-[13px] font-medium uppercase text-muted-foreground">
        {props.title}
      </Text>
      <Scroll horizontal scrollbar={false} contentClass="flex-row gap-2 pr-4">
        <If when={props.allowNone}>
          <Pill text={props.allowNone!} label={`${props.title}: ${props.allowNone}`} selected={props.value === undefined} onPress={() => props.onChange(undefined)} />
        </If>
        <Each of={props.options} key={(o) => o.id}>
          {(o) => <Pill text={o().label} label={`${props.title}: ${o().label}`} selected={props.value === o().id} onPress={() => props.onChange(o().id)} />}
        </Each>
      </Scroll>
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
  const models = () => (lists()?.models[cli()]?.models ?? []).map((m) => ({ id: m.id, label: m.label }));
  const modes = () => lists()?.modes[cli()]?.options ?? [];
  // A Mac or machine from before Antigravity doesn't list its modes, and can't start it.
  const clis = () => CLIS.filter((id) => id !== "agy" || !!lists()?.modes.agy);
  const efforts = () => {
    const known = lists()?.models[cli()];
    const chosen = known?.models.find((m) => m.id === (model() ?? (cli() === "agy" ? known.default : undefined)));
    // (An Antigravity model listed without levels takes none.)
    if (cli() === "agy" && chosen && !chosen.efforts?.length) return [];
    if (chosen?.efforts?.length) return chosen.efforts.map((id) => ({ id, label: id === "xhigh" ? "Extra High" : id.charAt(0).toUpperCase() + id.slice(1) }));
    return lists()?.efforts[cli()] ?? [];
  };
  // Known only once that machine's lists are here.
  effect(() => {
    if (lists() && !clis().includes(cli())) cli.set("claude");
  });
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
  return (
    <Sheet
      open={props.open}
      onOpenChange={(e) => !e.open && props.onClose()}
      accessibilityLabel="New Agent"
      closeOnSwipe
      popupClass="w-full max-w-[640px] mx-auto rounded-t-[20px] bg-popover pb-[env(safe-area-inset-bottom)] max-h-[92%]"
      backdropClass="bg-scrim"
    >
      <View class="h-[52px] flex-row items-center px-2">
        <View role="button" accessibilityLabel="Cancel" onPress={() => props.onClose()} class="h-[44px] justify-center px-3">
          <Text class="text-[17px] text-primary">Cancel</Text>
        </View>
        <Text role="header" class="flex-1 text-center text-[17px] font-semibold text-foreground">
          New Agent
        </Text>
        <View class="w-[76px]" />
      </View>
      <Scroll ref={(r) => (scroll = r ?? undefined)} class="shrink" contentClass="gap-5 px-4 pb-4" keyboardShouldPersistTaps="handled">
        <Choices title="Machine" options={startChoices(machine())} value={machine()} onChange={(v) => v && machine.set(v)} />
        <View class="gap-2">
          <Text role="header" class="px-1 text-[13px] font-medium uppercase text-muted-foreground">
            Folder
          </Text>
          <View class="overflow-hidden rounded-[12px] border border-line bg-card">
            <Each of={folders()} key={(f) => f.path}>
              {(f, i) => (
                <View
                  role="button"
                  accessibilityLabel={`Folder: ${f().name}`}
                  accessibilityState={{ selected: folder() === f().path }}
                  onPress={() => folder.set(f().path)}
                  class={`min-h-[44px] flex-row items-center gap-2 px-4 active:bg-pressed ${i() === folders().length - 1 ? "" : "border-b border-line"}`}
                >
                  <View class="min-w-0 flex-1 py-2">
                    <Text class="text-[16px] text-foreground">{f().name}</Text>
                    <Text class="text-[12px] text-muted-foreground" style={{ numberOfLines: 1 }}>
                      {f().path}
                    </Text>
                  </View>
                  <If when={folder() === f().path}>
                    <Text class="text-[17px] text-primary">✓</Text>
                  </If>
                </View>
              )}
            </Each>
            <If when={!folders().length}>
              <If when={failed() && ready()} else={
                <Text class="px-4 py-3 text-[15px] text-muted-foreground">{looking() ? "Loading…" : !ready() ? `${machineName(machine())} is offline.` : `No projects on ${machineName(machine())} yet.`}</Text>
              }>
                <View role="button" accessibilityLabel="Load Folders Again" onPress={() => tries.set(tries() + 1)} class="min-h-[44px] flex-row items-center gap-2 px-4 active:bg-pressed">
                  <Text class="min-w-0 flex-1 text-[15px] text-muted-foreground">{`${machineName(machine())}'s folders didn't load.`}</Text>
                  <Text class="text-[15px] text-primary">Try Again</Text>
                </View>
              </If>
            </If>
          </View>
        </View>
        <Choices title="Agent" options={clis().map((id) => ({ id, label: PROVIDER_LABEL[id] }))} value={cli()} onChange={(v) => v && cli.set(v)} />
        <If when={models().length}>
          <Choices title="Model" options={models()} value={model()} onChange={(v) => model.set(v)} allowNone="Default" />
        </If>
        <If when={modes().length}>
          <Choices title={lists()?.modes[cli()]?.label ?? "Mode"} options={modes()} value={mode()} onChange={(v) => mode.set(v)} allowNone="Default" />
        </If>
        <If when={efforts().length}>
          <Choices title="Effort" options={efforts()} value={effort()} onChange={(v) => effort.set(v)} allowNone="Default" />
        </If>
        <View class="gap-2">
          <Text role="header" class="px-1 text-[13px] font-medium uppercase text-muted-foreground">
            First Message
          </Text>
          <Input
            accessibilityLabel="First message"
            placeholder="What should it do?"
            multiline
            value={prompt()}
            onChange={(e) => prompt.set(e.value)}
            class="min-h-[88px] rounded-[12px] bg-field border border-input px-3.5 py-2.5 text-[16px] text-foreground"
          />
          <Each of={unstarted()} key="index">
            {(t, i) => (
              <View accessibilityLabel={`Not started: ${t().text}`} class="flex-row items-center gap-2 rounded-[12px] bg-danger-tint py-1.5 pl-3 pr-1">
                <View class="h-[8px] w-[8px] rounded-full bg-destructive" />
                <View class="min-w-0 flex-1">
                  <Text class="text-[13px] font-semibold text-foreground" style={{ numberOfLines: 2 }}>{t().why ? `Not started: ${t().why}` : "Not started"}</Text>
                  <Text class="text-[13px] text-foreground" style={{ numberOfLines: 2 }}>{t().text}</Text>
                </View>
                {/* Changes places with what is typed. */}
                <View role="button" accessibilityLabel="Use This Message" onPress={() => { const now = prompt(), kept = t().text, at = i(); prompt.set(kept); unstarted.update((l) => (now.trim() ? l.map((x, n) => (n === at ? { text: now } : x)) : l.filter((_, n) => n !== at))); }} class="min-h-[44px] justify-center px-2">
                  <Text class="text-[14px] font-semibold text-primary">Use</Text>
                </View>
                <IconButton icon="close" label="Discard Message" onPress={() => { const at = i(); unstarted.update((l) => l.filter((_, n) => n !== at)); }} />
              </View>
            )}
          </Each>
        </View>
        <If when={failure()}>
          <View accessibilityLabel={`Couldn't start the agent: ${failure()}`} accessibilityLiveRegion="polite" class="flex-row items-center gap-2 rounded-[12px] bg-danger-tint px-3 py-2.5">
            <View class="h-[8px] w-[8px] rounded-full bg-destructive" />
            <Text class="min-w-0 flex-1 text-[13px] text-foreground">{`Couldn't start the agent: ${failure()}`}</Text>
          </View>
        </If>
        <Button label={several() && machine() ? `Start on ${machineName(machine())}` : "Start"} busy={busy()} disabled={!folder() || !clis().includes(cli()) || !ready()} onPress={() => void start()} />
      </Scroll>
    </Sheet>
  );
}
