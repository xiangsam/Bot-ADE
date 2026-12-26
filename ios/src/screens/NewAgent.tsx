// New Agent, in a bottom sheet: which machine (the Mac or one it reaches), which folder (that
// machine's projects), which CLI (Claude Code, Codex, Pi, Antigravity; never a terminal), its model, mode and
// effort (that machine's own lists), and the first message.
import { effect, Scroll, signal, Text, View } from "nsh";
import { Input, Sheet } from "nsh/base";
import { isLocalSlug, type CreateParams } from "../mac";
import { PROVIDER_LABEL, type ProviderId } from "../lib/types";
import { createAgent, loadProviders, machineName, machines, projectsOn, providerLists, status } from "../store";
import { Button, Pill } from "../ui/kit";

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
  const machine = signal("local");
  const folder = signal<string | undefined>(undefined);
  const cli = signal<Cli>("claude");
  const model = signal<string | undefined>(undefined);
  const mode = signal<string | undefined>(undefined);
  const effort = signal<string | undefined>(undefined);
  const prompt = signal("");
  const folders = signal<{ path: string; name: string }[]>([]);
  const busy = signal(false);

  // The Mac and every machine it reaches now.
  const reachable = () => [
    { id: "local", label: machineName("local") },
    ...machines()
      .filter((m) => !isLocalSlug(m.slug) && m.state === "online")
      .map((m) => ({ id: m.slug, label: m.name })),
  ];
  effect(() => {
    if (!props.open) return;
    const m = machine();
    folder.set(undefined);
    void loadProviders(m);
    void projectsOn(m).then((list) => {
      if (machine() !== m) return;
      folders.set(list ?? []);
      if (list?.length) folder.set(list[0].path);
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
  const start = async () => {
    const cwd = folder();
    if (!cwd || busy() || !clis().includes(cli())) return;
    busy.set(true);
    const p: CreateParams = { provider: cli(), cwd, machine: isLocalSlug(machine()) ? undefined : machine() };
    if (model()) p.model = model();
    if (mode()) p.mode = mode();
    if (effort()) p.effort = effort();
    if (prompt().trim()) p.prompt = prompt().trim();
    const a = await createAgent(p);
    busy.set(false);
    if (!a) return;
    prompt.set("");
    props.onStarted(a.id);
  };
  return (
    <Sheet
      open={props.open}
      onOpenChange={(e) => !e.open && props.onClose()}
      accessibilityLabel="New Agent"
      closeOnSwipe
      popupClass="rounded-t-[20px] bg-popover pb-[env(safe-area-inset-bottom)] max-h-[92%]"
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
      <Scroll class="shrink" contentClass="gap-5 px-4 pb-4" keyboardShouldPersistTaps="handled">
        <Choices title="Machine" options={reachable()} value={machine()} onChange={(v) => v && machine.set(v)} />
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
              <Text class="px-4 py-3 text-[15px] text-muted-foreground">No projects on {machineName(machine())} yet.</Text>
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
        </View>
        <Button label="Start" busy={busy()} disabled={!folder() || !clis().includes(cli()) || status().state !== "online"} onPress={() => void start()} />
      </Scroll>
    </Sheet>
  );
}
