// Start a CLI in a project: harness, folder and an optional first message.
import { effect, keymap, Scroll, signal, Text, untracked, View } from "nsh";
import { Menu, windowState } from "nsh/desktop";
import { Button as BaseButton, Dialog, Input } from "nsh/base";
import { PROVIDER_LABEL, type ProviderId } from "../lib/core";
import { shortPath } from "../lib/format";
import { branchesOf, chooseFolder, createAgent, isNewAgentOpen, projects, providerModes, selected, setArchiveOpen, setNewAgentOpen, settings, worktreeList } from "../store";
import { Segmented } from "../ui/Segmented";
import { Button } from "../ui/Button";
import { Icon, ProviderGlyph } from "../ui/Icon";
import { tint } from "../ui/theme";

export const PROVIDERS: { id: ProviderId; label: string }[] = [
  { id: "claude", label: PROVIDER_LABEL.claude },
  { id: "codex", label: PROVIDER_LABEL.codex },
  { id: "pi", label: PROVIDER_LABEL.pi },
  { id: "shell", label: PROVIDER_LABEL.shell },
];

export const lastProvider = signal<ProviderId>("claude");
/** Where the last agent started: in the folder itself, or in a new worktree of its repo. */
const lastWhere = signal<"local" | "worktree">("local");
/** A folder New Agent opens with (a worktree's "New Agent in This Worktree…"). */
const presetFolder = signal<string | null>(null);
export function openNewAgentIn(path: string) {
  presetFolder.set(path);
  setNewAgentOpen(true);
}
/** A first message New Agent opens with (typed in the empty window's composer). */
const presetPrompt = signal<string | null>(null);
export function openNewAgentWith(p: { prompt?: string; provider?: ProviderId; folder?: string }) {
  if (p.prompt) presetPrompt.set(p.prompt);
  if (p.provider) lastProvider.set(p.provider);
  if (p.folder) presetFolder.set(p.folder);
  setNewAgentOpen(true);
}

/** The branch a new worktree gets when none is typed, as the core names it. */
const branchPreview = (text: string) =>
  "ade/" +
  (text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/\p{Mark}/gu, "")
    .replace(/[^\p{Letter}\p{Number}]+/gu, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/g, "") || "work");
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
  const where = signal<"local" | "worktree">(lastWhere());
  const base = signal("");
  const branch = signal("");
  const repoInfo = signal<{ repo: string; current: string; branches: string[] } | null>(null);
  /** The folder is one of ADE's worktrees: a new agent joins it. */
  const inWorktree = () => worktreeList().find((w) => w.path === folder());

  // Each time it opens: the current agent's project (its repo, for a worktree agent), else the most recent one.
  // Only the opening is tracked: Start remembers the harness and place (lastProvider, lastWhere),
  // and that must not reset the fields it is still reading.
  effect(() => {
    if (!isNewAgentOpen()) return;
    untracked(() => {
      tried.set(false);
      prompt.set(presetPrompt() ?? "");
      presetPrompt.set(null);
      branch.set("");
      provider.set(lastProvider());
      where.set(lastWhere());
      const preset = presetFolder();
      presetFolder.set(null);
      // The bot's own folder is no project: start from the latest one instead.
      const sel = selected()?.role === "bot" ? undefined : selected();
      folder.set(preset ?? (sel?.worktree ? sel.worktree.repo : sel?.cwd) ?? projects()[0]?.path ?? "");
    });
  });

  // Is the folder in a git repository (a worktree can be made), and what can it branch from?
  effect(() => {
    const f = folder();
    if (!isNewAgentOpen() || !f) return repoInfo.set(null);
    let live = true;
    branchesOf(f).then((r) => {
      if (!live) return;
      repoInfo.set(r);
      base.set(r?.current && r.current !== "HEAD" ? r.current : r?.branches[0] ?? "");
    });
    return () => (live = false);
  });
  const worktreeOn = () => where() === "worktree" && !!repoInfo() && !inWorktree();

  const pickBase = () =>
    Menu.popup(
      (repoInfo()?.branches ?? []).slice(0, 40).map((b) => ({
        label: b,
        checked: b === base(),
        onSelect: () => base.set(b),
      })),
    );

  const folderError = () => (tried() && !folder() ? "Choose a project folder." : null);

  // Model and mode, remembered per CLI while the app runs.
  // Unchanged here: Settings ▸ Agents' defaults.
  const model = () => launchMemo()[provider()]?.model ?? settings().launch?.[provider()]?.model ?? "";
  const mode = () => launchMemo()[provider()]?.mode ?? settings().launch?.[provider()]?.mode ?? "";
  const setLaunch = (patch: { model?: string; mode?: string }) =>
    launchMemo.set({ ...launchMemo(), [provider()]: { ...launchMemo()[provider()], ...patch } });
  const modes = () => providerModes()[provider()];

  const start = async () => {
    tried.set(true);
    if (!folder() || busy()) return;
    busy.set(true);
    lastProvider.set(provider());
    const shell = provider() === "shell";
    if (repoInfo() && !inWorktree()) lastWhere.set(where());
    const a = await createAgent({
      provider: provider(),
      cwd: folder(),
      prompt: shell ? undefined : prompt(),
      model: shell ? undefined : model().trim() || undefined,
      mode: shell ? undefined : mode() || undefined,
      worktree: worktreeOn() ? { branch: branch().trim() || undefined, base: base() || undefined } : undefined,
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
        <View class="flex-row gap-[2px] self-start rounded-[9px] bg-selection p-[2px]" role="radiogroup" accessibilityLabel="Harness">
          <Each of={PROVIDERS} key={(p) => p.id}>
            {(p) => (
              <BaseButton
                onPress={() => provider.set(p().id)}
                accessibilityLabel={p().label}
                role="radio"
                accessibilityState={{ checked: provider() === p().id }}
                class={`h-[28px] flex-row items-center gap-1.5 rounded-[7px] px-3 transition-colors duration-150 ${provider() === p().id ? "bg-card shadow-sm" : "hover:bg-hover"} focus-visible:outline-2 focus-visible:outline-ring`}
              >
                <ProviderGlyph provider={p().id} size={13} active={provider() === p().id} />
                <Text class={`text-[13px] ${provider() === p().id ? "font-medium text-foreground" : "text-muted-foreground"}`}>{p().label}</Text>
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
          <Icon name="folder" size={15} tint={tint("muted-foreground")} />
          <Text class={`flex-1 text-[13px] ${folder() ? "text-foreground" : "text-faint"}`} style={{ numberOfLines: 1 }}>
            {folder() ? shortPath(folder()) : "Choose a folder…"}
          </Text>
          <Text class="text-[12px] text-muted-foreground">Choose…</Text>
        </BaseButton>
        <If when={folderError()}>
          <Text class="text-[11px] text-destructive">{folderError()}</Text>
        </If>
        <If when={inWorktree()}>
          <View class="flex-row items-center gap-1.5">
            <Icon name="branch" size={13} tint={tint("muted-foreground")} />
            <Text class="text-[11px] text-muted-foreground" style={{ numberOfLines: 1 }}>
              {`Joins the worktree ${inWorktree()?.branch ?? ""}`}
            </Text>
          </View>
        </If>
        <If when={projects().length > 0}>
          <View class="flex-row flex-wrap gap-1.5">
            <Each of={projects().slice(0, 6)} key={(p) => p.path}>
              {(p) => (
                <BaseButton
                  onPress={() => folder.set(p().path)}
                  accessibilityLabel={`Use ${p().name}`}
                  class={`h-[24px] flex-row items-center rounded-[7px] px-2.5 transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-ring ${folder() === p().path ? "bg-selection" : "hover:bg-hover"}`}
                >
                  <Text class={`text-[12px] ${folder() === p().path ? "font-medium text-foreground" : "text-muted-foreground"}`}>{p().name}</Text>
                </BaseButton>
              )}
            </Each>
          </View>
        </If>
      </View>

      <If when={repoInfo() && !inWorktree()}>
        <View class="gap-2">
          <Text class="text-[12px] font-medium text-muted-foreground">Work in</Text>
          <Segmented
            label="Work in"
            options={[
              { value: "local", label: "Project Folder", icon: "folder" },
              { value: "worktree", label: "New Worktree", icon: "branch" },
            ]}
            value={where()}
            onChange={(v) => where.set(v)}
            class="self-start"
          />
          <If when={where() === "worktree"}>
            <View class="flex-row gap-4">
              <View class="gap-2">
                <Text class="text-[12px] font-medium text-muted-foreground">Branch from</Text>
                <BaseButton
                  onPress={pickBase}
                  accessibilityLabel={`Branch from ${base() || "the current branch"}. Choose another`}
                  class="h-[28px] min-w-[120px] max-w-[200px] flex-row items-center gap-1.5 rounded-[7px] border border-input bg-field px-2.5 hover:bg-hover active:bg-pressed focus-visible:outline-2 focus-visible:outline-ring"
                >
                  <Icon name="branch" size={13} tint={tint("muted-foreground")} />
                  <Text class="flex-1 text-[13px] text-foreground" style={{ numberOfLines: 1 }}>
                    {base() || "HEAD"}
                  </Text>
                  <Icon name="chevron-down" size={11} tint={tint("muted-foreground")} />
                </BaseButton>
              </View>
              <View class="flex-1 gap-2">
                <Text class="text-[12px] font-medium text-muted-foreground">New branch</Text>
                <Input
                  value={branch()}
                  onChange={({ value }) => branch.set(value)}
                  placeholder={branchPreview(prompt().split("\n")[0] ?? "")}
                  accessibilityLabel="New branch name"
                  autoCorrect={false}
                  autoCapitalize="none"
                  class="h-[28px] rounded-[7px] border border-input bg-field px-2.5 text-[13px] text-foreground focus:outline-2 focus:outline-ring"
                />
              </View>
            </View>
            <Text class="text-[11px] leading-[15px] text-muted-foreground">
              Its own checkout in ~/.ade/worktrees, so it can work beside others. The repo's ade.json setup runs first.
            </Text>
          </If>
        </View>
      </If>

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
                      class={`h-[24px] flex-row items-center rounded-[7px] px-2.5 transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-ring ${model() === m() ? "bg-selection" : "hover:bg-hover"}`}
                    >
                      <Text class={`text-[12px] ${model() === m() ? "font-medium text-foreground" : "text-muted-foreground"}`}>{m()[0].toUpperCase() + m().slice(1)}</Text>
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
        <Button label="Open Existing Session…" onPress={() => setArchiveOpen(true, "cli")} />
        <View class="flex-1" />
        <Button label="Cancel" onPress={() => setNewAgentOpen(false)} />
        <Button label={busy() ? (worktreeOn() ? "Creating Worktree…" : "Starting…") : "Start"} variant="prominent" disabled={busy()} onPress={start} />
      </View>
    </Dialog>
  );
}
