// Start a CLI in a project: harness, folder and an optional first message.
import { effect, keymap, Scroll, signal, Text, View } from "nsh";
import { windowState } from "nsh/desktop";
import { Button as BaseButton, Dialog, Input } from "nsh/base";
import { PROVIDER_LABEL, type ProviderId } from "../lib/core";
import { shortPath } from "../lib/format";
import { chooseFolder, createAgent, isNewAgentOpen, projects, providerModes, selected, setNewAgentOpen } from "../store";
import { Segmented } from "../ui/Segmented";
import { Button } from "../ui/Button";
import { Icon, ProviderMark } from "../ui/Icon";
import { tint } from "../ui/theme";

const PROVIDERS: { id: ProviderId; label: string; note: string }[] = [
  { id: "claude", label: PROVIDER_LABEL.claude, note: "Anthropic" },
  { id: "codex", label: PROVIDER_LABEL.codex, note: "OpenAI" },
  { id: "pi", label: PROVIDER_LABEL.pi, note: "pi-mono" },
  { id: "shell", label: PROVIDER_LABEL.shell, note: "Your shell" },
];

const lastProvider = signal<ProviderId>("claude");
const launchMemo = signal<Partial<Record<ProviderId, { model?: string; mode?: string }>>>({});

export function NewAgentDialog() {
  const provider = signal<ProviderId>(lastProvider());
  const folder = signal<string>("");
  const prompt = signal("");
  const busy = signal(false);
  // The fields' viewport and content heights: they overflow at small window heights.
  const viewportH = signal(0);
  const contentH = signal(0);
  const tried = signal(false);

  // Each time it opens: the current agent's project, else the most recent one.
  effect(() => {
    if (!isNewAgentOpen()) return;
    tried.set(false);
    prompt.set("");
    provider.set(lastProvider());
    folder.set(selected()?.cwd ?? projects()[0]?.path ?? "");
  });

  const folderError = () => (tried() && !folder() ? "Choose a project folder." : null);

  // Model and mode, remembered per CLI while the app runs.
  const model = () => launchMemo()[provider()]?.model ?? "";
  const mode = () => launchMemo()[provider()]?.mode ?? "";
  const setLaunch = (patch: { model?: string; mode?: string }) =>
    launchMemo.set({ ...launchMemo(), [provider()]: { ...launchMemo()[provider()], ...patch } });
  const modes = () => providerModes()[provider()];

  const start = async () => {
    tried.set(true);
    if (!folder() || busy()) return;
    busy.set(true);
    lastProvider.set(provider());
    const shell = provider() === "shell";
    const a = await createAgent({
      provider: provider(),
      cwd: folder(),
      prompt: shell ? undefined : prompt(),
      model: shell ? undefined : model().trim() || undefined,
      mode: shell ? undefined : mode() || undefined,
    });
    busy.set(false);
    if (a) setNewAgentOpen(false);
  };

  // ⌘Return starts from anywhere in the dialog, the first message's field included.
  keymap.bind("mod+enter", () => void start(), { when: "always" });

  const pick = async () => {
    const r = await chooseFolder();
    if (r?.path) folder.set(r.path);
  };

  return (
    <Dialog
      open={isNewAgentOpen()}
      onOpenChange={(e) => setNewAgentOpen(e.open)}
      accessibilityLabel="New agent"
      animation="fade"
      backdropClass="bg-transparent"
      class="m-auto w-[520px] max-w-full gap-5 rounded-[14px] border border-border bg-popover p-5 shadow-2xl"
      style={{ maxHeight: Math.max(320, (windowState()?.contentBounds.size.height ?? 820) - 32) }}
    >
      <View class="gap-1">
        <Text role="header" class="text-[15px] font-semibold text-foreground">
          New Agent
        </Text>
        <Text class="text-[12px] text-muted-foreground">Starts the real CLI in herdr-core. Switch between chat and terminal at any time.</Text>
      </View>

      {/* At small window heights the fields scroll; the title and the buttons stay put. */}
      <Scroll class="min-h-0 shrink" onLayout={(e) => viewportH.set(e.bounds.size.height)}>
      <View class="gap-5" onLayout={(e) => contentH.set(e.bounds.size.height)}>
      <View class="gap-2">
        <Text class="text-[12px] font-medium text-muted-foreground">Harness</Text>
        <View class="flex-row gap-2" role="radiogroup" accessibilityLabel="Harness">
          <Each of={PROVIDERS} key={(p) => p.id}>
            {(p) => (
              <BaseButton
                onPress={() => provider.set(p().id)}
                accessibilityLabel={p().label}
                role="radio"
                accessibilityState={{ checked: provider() === p().id }}
                class={`flex-1 items-center gap-1.5 rounded-[8px] border px-2 py-3 transition-colors duration-150 active:scale-[0.97] motion-reduce:active:scale-100 ${provider() === p().id ? "border-primary bg-info-tint" : "border-border bg-card hover:bg-hover"} focus-visible:outline-2 focus-visible:outline-ring`}
              >
                <ProviderMark provider={p().id} size={26} />
                <Text class="text-[12px] font-medium text-foreground">{p().label}</Text>
                <Text class="text-[11px] text-muted-foreground">{p().note}</Text>
              </BaseButton>
            )}
          </Each>
        </View>
      </View>

      <View class="gap-2">
        <Text class="text-[12px] font-medium text-muted-foreground">Project</Text>
        <BaseButton
          onPress={pick}
          accessibilityLabel={folder() ? `Project folder ${folder()}. Choose another` : "Choose a project folder"}
          class={`h-[34px] flex-row items-center gap-2 rounded-[8px] border bg-field px-3 hover:bg-hover active:bg-pressed ${folderError() ? "border-destructive" : "border-input"}`}
        >
          <Icon name="folder" size={15} tint={tint("primary")} />
          <Text class={`flex-1 text-[13px] ${folder() ? "text-foreground" : "text-faint"}`} style={{ numberOfLines: 1 }}>
            {folder() ? shortPath(folder()) : "Choose a folder…"}
          </Text>
          <Text class="text-[12px] text-primary">Choose…</Text>
        </BaseButton>
        <If when={folderError()}>
          <Text class="text-[11px] text-destructive">{folderError()}</Text>
        </If>
        <If when={projects().length > 0}>
          <View class="flex-row flex-wrap gap-1.5">
            <Each of={projects().slice(0, 6)} key={(p) => p.path}>
              {(p) => (
                <BaseButton
                  onPress={() => folder.set(p().path)}
                  accessibilityLabel={`Use ${p().name}`}
                  class={`h-[24px] flex-row items-center rounded-full border px-2.5 transition-colors duration-150 active:scale-[0.97] motion-reduce:active:scale-100 focus-visible:outline-2 focus-visible:outline-ring ${folder() === p().path ? "border-primary bg-info-tint" : "border-border hover:bg-hover"}`}
                >
                  <Text class={`text-[11px] ${folder() === p().path ? "text-primary" : "text-muted-foreground"}`}>{p().name}</Text>
                </BaseButton>
              )}
            </Each>
          </View>
        </If>
      </View>

      <If when={provider() !== "shell"}>
        <View class="flex-row gap-4">
          <View class="flex-1 gap-2">
            <Text class="text-[12px] font-medium text-muted-foreground">Model</Text>
            <Input
              value={model()}
              onChange={({ value }) => setLaunch({ model: value })}
              placeholder={provider() === "pi" ? "Default (provider/id)" : "Default"}
              accessibilityLabel="Model"
              autoCorrect={false}
              autoCapitalize="none"
              class="h-[28px] rounded-[7px] border border-input bg-field px-2.5 text-[13px] text-foreground focus:outline-2 focus:outline-ring"
            />
            <If when={provider() === "claude"}>
              <View class="flex-row gap-1.5">
                <Each of={["opus", "sonnet", "haiku"]} key="index">
                  {(m) => (
                    <BaseButton
                      onPress={() => setLaunch({ model: model() === m() ? "" : m() })}
                      accessibilityLabel={`Use ${m()}`}
                      accessibilityState={{ selected: model() === m() }}
                      class={`h-[24px] flex-row items-center rounded-full border px-2.5 transition-colors duration-150 active:scale-[0.97] motion-reduce:active:scale-100 focus-visible:outline-2 focus-visible:outline-ring ${model() === m() ? "border-primary bg-info-tint" : "border-border hover:bg-hover"}`}
                    >
                      <Text class={`text-[11px] ${model() === m() ? "text-primary" : "text-muted-foreground"}`}>{m()[0].toUpperCase() + m().slice(1)}</Text>
                    </BaseButton>
                  )}
                </Each>
              </View>
            </If>
          </View>
          <If when={modes()}>
            <View class="gap-2">
              <Text class="text-[12px] font-medium text-muted-foreground">{modes()!.label}</Text>
              <Segmented
                label={modes()!.label}
                options={[{ value: "", label: "Default" }, ...modes()!.options.map((o) => ({ value: o.id, label: o.label }))]}
                value={mode()}
                onChange={(v) => setLaunch({ mode: v })}
                class="h-[28px]"
              />
            </View>
          </If>
        </View>
        <View class="gap-2">
          <Text class="text-[12px] font-medium text-muted-foreground">First message (optional)</Text>
          <Input
            value={prompt()}
            onChange={({ value }) => prompt.set(value)}
            multiline
            submitBehavior="newline"
            placeholder="What should it work on?"
            accessibilityLabel="First message"
            class="min-h-[72px] max-h-[160px] rounded-[8px] border border-input bg-field px-3 py-2 text-[13px] text-foreground focus:outline-2 focus:outline-ring"
          />
        </View>
      </If>
      </View>
      </Scroll>

      {/* A hairline over the buttons while the fields scroll, as Mac sheets show one. */}
      <View class={`-mx-5 -mt-2 flex-row items-center justify-end gap-2 border-t px-5 pt-3 ${contentH() > viewportH() + 1 ? "border-line" : "border-transparent"}`}>
        <Button label="Cancel" onPress={() => setNewAgentOpen(false)} />
        <Button label={busy() ? "Starting…" : "Start"} variant="prominent" disabled={busy()} onPress={start} />
      </View>
    </Dialog>
  );
}
