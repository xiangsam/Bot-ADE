// Start a CLI in a project: harness, folder and an optional first message.
import { effect, keymap, Scroll, signal, Text, untracked, View } from "nsh";
import { keyLabel } from "../lib/commands";
import { Menu, windowState } from "nsh/desktop";
import { Button as BaseButton, Dialog, Input } from "nsh/base";
import { PROVIDER_LABEL, type ProviderId } from "../lib/core";
import { shortPath } from "../lib/format";
import { branchesOf, branchPrefix, chooseFolder, createAgent, pullRequestBranch, toast, isNewAgentOpen, projects, select, selected, setArchiveOpen, setNewAgentOpen, settings, worktreeList, lastWhere, setLastWhere, launchModelOf, launchModeOf, setLaunchFor, loadModels, launchEffortOf, launchFastOf, effortsFor, fastOffered, isLocalSlug, isRemote, localName, loadMachineLists, machineBySlug, machineName, modesOn, remoteMachines } from "../store";
import { RemoteFolderPicker } from "./RemoteFolder";
import { machineStateText } from "./Machines";
import { ModelPicker } from "./ModelPicker";
import { Segmented } from "../ui/Segmented";
import { PullDown } from "../ui/PullDown";
import { Toggle } from "../ui/Toggle";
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
/** A folder New Agent opens with (a worktree's "New Agent in This Worktree…"). */
const presetFolder = signal<string | null>(null);
export function openNewAgentIn(path: string) {
  presetFolder.set(path);
  setNewAgentOpen(true);
}
/** A first message New Agent opens with (typed in the empty window's composer). */
const presetPrompt = signal<string | null>(null);
/** Several harnesses New Agent opens with, side by side. */
const presetProviders = signal<ProviderId[] | null>(null);
/** New Agent opens on No Project (⌥⌘N). */
const presetScratch = signal(false);
/** New Agent opens on a new worktree, its branch field ready for a pull request's number. */
const presetPr = signal(false);
export function openNewAgentWith(p: { prompt?: string; provider?: ProviderId; providers?: ProviderId[]; folder?: string; scratch?: boolean; pullRequest?: boolean }) {
  if (p.scratch) presetScratch.set(true);
  if (p.pullRequest) presetPr.set(true);
  if (p.prompt) presetPrompt.set(p.prompt);
  if (p.provider) lastProvider.set(p.provider);
  if (p.providers?.length) presetProviders.set(p.providers);
  if (p.folder) presetFolder.set(p.folder);
  setNewAgentOpen(true);
}

/** The branch a new worktree gets when none is typed, as the core names it. */
export function branchPreview(text: string, prefix = "ade/"): string {
  const s = text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/\p{Mark}/gu, "")
    .replace(/[^\p{Letter}\p{Number}]+/gu, "-")
    .replace(/^-+|-+$/g, "");
  // At most 40, ending on a whole word when one fits (as the core cuts it).
  let cut = s.slice(0, 40);
  if (s.length > 40 && s[40] !== "-" && cut.lastIndexOf("-") >= 12) cut = cut.slice(0, cut.lastIndexOf("-"));
  return prefix + (cut.replace(/-+$/g, "") || "work");
}
/** "123", "#123" or a pull request's link → its number (as the core reads it), else null. */
export function prNumber(text: string): number | null {
  const t = text.trim();
  const m = /^#?(\d{1,7})$/.exec(t) || /^https?:\/\/[^/\s]+\/[^/\s]+\/[^/\s]+\/pull\/(\d{1,7})(?:[/?#]\S*)?$/.exec(t);
  return m && Number(m[1]) > 0 ? Number(m[1]) : null;
}
/** With several harnesses, each agent's branch: the stem, then the CLI ("ade/fix-login-codex"). */
export const compareBranches = (stem: string, providers: ProviderId[]) => providers.map((p) => `${stem}-${p}`);
/** A stem none of whose branches exists yet ("ade/fix-login-2" after a first run made ade/fix-login-claude). */
export function freeStem(stem: string, providers: ProviderId[], branches: readonly string[]): string {
  const taken = new Set(branches);
  let s = stem;
  for (let i = 2; compareBranches(s, providers).some((b) => taken.has(b)); i++) s = `${stem}-${i}`;
  return s;
}
/** ⇧-click adds a harness to the run, or takes it off; a plain click picks one. The shell isn't compared. */
export function toggleHarness(chosen: ProviderId[], p: ProviderId, shift: boolean): ProviderId[] {
  if (!shift || p === "shell" || chosen.includes("shell")) return [p];
  if (!chosen.includes(p)) return [...chosen, p];
  return chosen.length > 1 ? chosen.filter((x) => x !== p) : chosen;
}
/** "a, b and c" */
const listText = (l: string[]) => (l.length < 2 ? l.join("") : `${l.slice(0, -1).join(", ")} and ${l[l.length - 1]}`);

export function NewAgentDialog() {
  /** The harnesses to start: one, or several side by side (⇧-click), each in its own worktree. */
  const chosen = signal<ProviderId[]>([lastProvider()]);
  // Each CLI's models, read again on opening (at most once a minute).
  loadModels();
  const provider = () => chosen()[0];
  const several = () => chosen().length > 1;
  // Per harness: a ⇧Space toggled it, so the press it becomes is not a second toggle.
  const keyAt: Record<string, number> = {};
  const folder = signal<string>("");
  /** No project: the core makes a folder in ~/.ade/scratch. */
  const scratch = signal(false);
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
  /** Where it runs: this Mac ("local") or a paired machine's slug. */
  const machine = signal("local");
  const remote = () => !isLocalSlug(machine());
  /** On a remote machine: whether the folder typed is one there (checked by the machine). */
  const remoteDir = signal<{ ok: boolean; path: string }>({ ok: false, path: "" });
  /** The folder is one of ADE's worktrees (on the same machine): a new agent joins it. */
  const inWorktree = () => worktreeList().find((w) => w.path === folder() && (isLocalSlug(w.machine) ? !remote() : w.machine === machine()));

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
      base.set("");
      chosen.set(presetProviders() ?? [lastProvider()]);
      presetProviders.set(null);
      where.set(presetPr() ? "worktree" : lastWhere());
      if (presetPr()) branch.set("#");
      presetPr.set(false);
      const preset = presetFolder();
      presetFolder.set(null);
      // The bot's own folder is no project: start from the latest one instead.
      const sel = selected()?.role === "bot" ? undefined : selected();
      // The selected agent's machine, while it is online; else this Mac.
      const there = isRemote(sel) && machineBySlug(sel!.machine)?.state === "online" ? sel!.machine! : "local";
      machine.set(preset ? "local" : there);
      if (there !== "local" && !preset) {
        loadMachineLists(there);
        presetScratch.set(false);
        scratch.set(false);
        folder.set(sel!.worktree ? sel!.worktree.repo : sel!.cwd);
        return;
      }
      // A scratch agent's folder is no project either: New Agent stays on No Project for it.
      scratch.set(presetScratch() || (!preset && !!sel?.scratch));
      presetScratch.set(false);
      folder.set(scratch() ? "" : preset ?? (sel?.worktree ? sel.worktree.repo : sel?.cwd) ?? projects()[0]?.path ?? "");
    });
  });

  // Is the folder in a git repository (a worktree can be made), and what can it branch from?
  /** Bumped after a run that left the dialog open: its branches may now exist. */
  const repoReload = signal(0);
  effect(() => {
    const f = folder();
    repoReload();
    const m = machine();
    // A remote folder is asked about once the machine says it is one.
    if (!isNewAgentOpen() || !f || (remote() && !remoteDir().ok)) return repoInfo.set(null);
    let live = true;
    branchesOf(remote() ? remoteDir().path : f, m).then((r) => {
      if (!live) return;
      repoInfo.set(r);
      // A reload keeps the base chosen, while it is still a branch.
      const kept = untracked(() => base());
      if (!(kept && r?.branches.includes(kept))) base.set(r?.current && r.current !== "HEAD" ? r.current : r?.branches[0] ?? "");
    });
    return () => (live = false);
  });
  const worktreeOn = () => where() === "worktree" && !!repoInfo() && !inWorktree();
  /** The branch field names a pull request: it is fetched, and the agent works on its branch. */
  const pr = () => (worktreeOn() || several() ? prNumber(branch()) : null);
  /** Pull request mode: a number, a link, or "#" on the way to one (the palette opens with it). */
  const prMode = () => pr() != null || ((worktreeOn() || several()) && branch().trim().startsWith("#"));
  const prAsk = "Type the pull request's number, or paste its link.";

  const pickBase = () =>
    Menu.popup(
      (repoInfo()?.branches ?? []).slice(0, 40).map((b) => ({
        label: b,
        checked: b === base(),
        onSelect: () => base.set(b),
      })),
    );

  const folderError = () =>
    !tried()
      ? null
      : remote() && !remoteDir().ok
        ? `Choose a folder on ${machineName(machine())}.`
      : !folder() && !scratch()
        ? "Choose a project folder."
        : several() && (scratch() || !repoInfo() || inWorktree())
          ? "Several agents need a git repository, so each can have its own worktree."
          : several() && prMode()
            ? "A pull request is checked out for one agent at a time."
            : null;

  // Model and mode, remembered per CLI while the app runs (the empty window's too); unchanged
  // here: Settings ▸ Agents' defaults.
  const modelOf = launchModelOf;
  const modeOf = launchModeOf;
  const model = () => modelOf(provider());
  const mode = () => modeOf(provider());
  const setLaunch = (patch: { model?: string; mode?: string; effort?: string; fast?: boolean }) => setLaunchFor(provider(), patch);
  // The chosen machine's CLIs: their start modes, efforts and models may differ from this Mac's.
  const modes = () => modesOn(machine(), provider());
  // The effort levels (and Codex's fast tier) the chosen model takes.
  const efforts = () => effortsFor(provider(), model(), machine());
  const effort = () => launchEffortOf(provider(), model(), machine());
  const fast = () => launchFastOf(provider(), model(), machine());
  const effortText = () => efforts().find((o) => o.id === effort())?.label ?? "Default";
  const modeText = () => modes()?.options.find((o) => o.id === mode())?.label ?? "Default";
  const popUp = (e: any, options: { id: string; label: string }[], value: string, pick: (v: string) => void) =>
    Menu.popup(
      [
        { label: "Default", checked: !value, onSelect: () => pick("") },
        { type: "separator" as const },
        ...options.map((o) => ({ label: o.label, checked: o.id === value, onSelect: () => pick(o.id) })),
      ],
      e?.pagePosition,
    );
  /** With several: each one's branch, on a stem no earlier run took. */
  const wantedStem = () => branch().trim() || branchPreview(prompt().split("\n")[0] ?? "", branchPrefix());
  const stem = () => freeStem(wantedStem(), chosen(), repoInfo()?.branches ?? []);
  const branchNames = () => compareBranches(stem(), chosen());

  /** Started in the background (⌥⌘↩): the dialog stays, with the same choices and an empty
   * message, for the next task, as T3 Code's background start does. */
  const startedBehind = (n: number, label: string) => {
    prompt.set("");
    branch.set("");
    tried.set(false);
    toast(n > 1 ? `Started ${n} agents. New Agent stays open for the next task.` : `Started ${label}. New Agent stays open for the next task.`);
  };

  const start = async (behind = false) => {
    tried.set(true);
    if ((!folder() && !scratch()) || busy() || folderError() || (several() && !prompt().trim())) return;
    // On another machine: the folder as the machine resolved it (`~` expanded there).
    const cwd = remote() ? remoteDir().path : folder();
    const on = remote() ? machine() : undefined;
    // "#" and no number yet: the line under the field asks for one.
    if (prMode() && !pr()) return;
    busy.set(true);
    if (several()) {
      lastProvider.set(provider());
      // Everything read once: the dialog can't change what the later agents get while the first start.
      const run = chosen().map((p, i) => ({
        provider: p,
        cwd,
        machine: on,
        prompt: prompt(),
        model: modelOf(p).trim() || undefined,
        mode: modeOf(p) || undefined,
        effort: launchEffortOf(p, undefined, on) || undefined,
        fast: launchFastOf(p, undefined, on) || undefined,
        worktree: { branch: branchNames()[i], base: base() || undefined },
      }));
      // One after another: each worktree's folder and branch are free when the next one is made.
      let first: string | undefined;
      for (const p of run) {
        const a = await createAgent(p, { select: false, failure: `Couldn't start ${PROVIDER_LABEL[p.provider]}` });
        first ??= a?.id;
      }
      busy.set(false);
      repoReload.set(repoReload() + 1);
      if (first && behind) startedBehind(run.length, "");
      else if (first) {
        select(first);
        setNewAgentOpen(false);
      }
      return;
    }
    lastProvider.set(provider());
    const shell = provider() === "shell";
    if (repoInfo() && !inWorktree()) setLastWhere(where());
    // A pull request: fetched as a local branch first, then a worktree on it like any branch.
    const prBranch = pr() ? await pullRequestBranch(cwd, branch().trim(), on) : undefined;
    if (pr() && !prBranch) return busy.set(false);
    const a = await createAgent({
      provider: provider(),
      machine: on,
      cwd: scratch() ? "" : cwd,
      scratch: scratch() || undefined,
      prompt: shell ? undefined : prompt(),
      model: shell ? undefined : model().trim() || undefined,
      mode: shell ? undefined : mode() || undefined,
      effort: shell ? undefined : effort() || undefined,
      fast: fast() || undefined,
      worktree: worktreeOn() && !scratch() ? (prBranch ? { branch: prBranch.branch } : { branch: branch().trim() || undefined, base: base() || undefined }) : undefined,
    }, { select: !behind });
    busy.set(false);
    if (a && behind) startedBehind(1, PROVIDER_LABEL[a.provider]);
    else if (a) setNewAgentOpen(false);
    // What the pull request's branch is (a fork's pr/N, or a local branch kept as it was).
    if (a && prBranch?.note) toast(prBranch.note);
  };

  // ⌘Return starts from anywhere in the dialog, the first message's field included.
  keymap.bind("mod+enter", () => void start(), { when: "always" });
  // ⌥⌘Return: start it and keep the dialog for the next task.
  keymap.bind("alt+mod+enter", () => void start(true), { when: "always" });

  /** Another machine (or back to this Mac): its folders and its CLIs' lists. */
  const pickMachine = (slug: string) => {
    if (slug === machine()) return;
    machine.set(slug);
    remoteDir.set({ ok: false, path: "" });
    scratch.set(false);
    folder.set(isLocalSlug(slug) ? projects()[0]?.path ?? "" : "");
    loadMachineLists(slug);
  };

  const pick = async () => {
    const r = await chooseFolder();
    if (!r?.path) return;
    scratch.set(false);
    folder.set(r.path);
  };

  return (
    <Dialog
      open={isNewAgentOpen()}
      // Agents being started keep it open: closing and opening it again would reset what they get.
      onOpenChange={(e) => (e.open || !busy()) && setNewAgentOpen(e.open)}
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
        <Text class="text-[12px] text-muted-foreground">
          {`Runs the real CLI. Switch between chat and terminal at any time${keyLabel("chat") && keyLabel("terminal") ? ` with ${keyLabel("chat")} and ${keyLabel("terminal")}` : ""}.`}
        </Text>
      </View>

      {/* At small window heights the fields scroll; the title and the buttons stay put. */}
      <Scroll class="min-h-0 shrink" onLayout={(e) => viewportH.set(e.bounds.size.height)}>
      <View class="gap-5" onLayout={(e) => contentH.set(e.bounds.size.height)}>
      <View class="gap-2">
        <Text class="text-[12px] font-medium text-muted-foreground">Harness</Text>
        <View class="flex-row gap-[2px] self-start rounded-[9px] bg-selection p-[2px]" accessibilityLabel="Harness">
          <Each of={PROVIDERS} key={(p) => p.id}>
            {(p) => (
              <View
                role="button"
                focusable
                onPress={(e) => {
                  // ⇧Space / ⇧Return already toggled it in onKeyDown: the press it becomes is not a second.
                  if (keyAt[p().id] && Date.now() - keyAt[p().id] < 2000) {
                    keyAt[p().id] = 0;
                    return;
                  }
                  keyAt[p().id] = 0;
                  chosen.set(toggleHarness(chosen(), p().id, !!e?.modifiers?.shift));
                }}
                onKeyDown={(e) => {
                  if (!e.modifiers.shift || (e.key !== " " && e.key !== "Enter")) return;
                  // A held key repeats: one toggle until its press arrives.
                  if (keyAt[p().id] && Date.now() - keyAt[p().id] < 2000) return;
                  keyAt[p().id] = Date.now();
                  chosen.set(toggleHarness(chosen(), p().id, true));
                }}
                accessibilityLabel={p().label}
                accessibilityHint={p().id === "shell" ? undefined : "Shift-click, or Shift-Space, to start several side by side"}
                accessibilityState={{ selected: chosen().includes(p().id) }}
                class={`h-[28px] flex-row items-center gap-1.5 rounded-[7px] px-3 transition-colors duration-150 ${chosen().includes(p().id) ? "bg-card shadow-sm" : "hover:bg-hover"} focus-visible:outline-2 focus-visible:outline-ring`}
              >
                <ProviderGlyph provider={p().id} size={13} active={chosen().includes(p().id)} />
                <Text class={`text-[13px] ${chosen().includes(p().id) ? "font-medium text-foreground" : "text-muted-foreground"}`}>{p().label}</Text>
              </View>
            )}
          </Each>
        </View>
        <Text class={`text-[11px] ${several() ? "text-muted-foreground" : "text-faint"}`}>
          {several()
            ? `${chosen().length} agents get the same first message, each in its own worktree with its default model (Settings ▸ Agents).`
            : provider() === "shell"
              ? " "
              : "⇧-click (or ⇧Space) another to run the same message in several, side by side."}
        </Text>
      </View>

      <If when={remoteMachines().length > 0}>
        <View class="gap-2">
          <Text class="text-[12px] font-medium text-muted-foreground">Machine</Text>
          <View class="flex-row">
            <PullDown
              icon="globe"
              label={machineName(machine())}
              a11y={`Machine: ${machineName(machine())}. Change`}
              onPress={(e) =>
                Menu.popup(
                  [
                    { label: localName(), checked: !remote(), onSelect: () => pickMachine("local") },
                    { type: "separator" as const },
                    // Online first; one out of reach can't start anything, so it is shown but off.
                    ...[...remoteMachines()]
                      .sort((x, y) => Number(y.state === "online") - Number(x.state === "online"))
                      .map((m) => ({
                        label: m.state === "online" ? m.name : `${m.name} (${machineStateText(m)})`,
                        checked: machine() === m.slug,
                        disabled: m.state !== "online",
                        onSelect: () => pickMachine(m.slug),
                      })),
                  ],
                  e?.pagePosition,
                )
              }
            />
          </View>
        </View>
      </If>

      <If when={remote()}>
        <View class="gap-2">
          <Text class="text-[12px] font-medium text-muted-foreground">{`Project on ${machineName(machine())}`}</Text>
          <RemoteFolderPicker
            machine={machine()}
            value={folder()}
            onChange={(v) => folder.set(v)}
            onCheck={(ok, path) => remoteDir.set({ ok, path })}
            invalid={!!folderError()}
          />
          {/* A path typed there that isn't a folder: the picker already says so under the field. */}
          <If when={folderError() && !(folder().trim() && !remoteDir().ok)}>
            <Text class="text-[11px] text-destructive">{folderError()}</Text>
          </If>
        </View>
      </If>

      <If when={!remote()}>
      <View class="gap-2">
        <Text class="text-[12px] font-medium text-muted-foreground">Project</Text>
        <BaseButton
          onPress={pick}
          accessibilityLabel={scratch() ? "No Project: a new scratch folder. Choose a project folder instead" : folder() ? `Project folder ${folder()}. Choose another` : "Choose a project folder"}
          class={`h-[34px] flex-row items-center gap-2 rounded-[8px] border bg-field px-3 hover:bg-hover active:bg-pressed ${folderError() ? "border-destructive" : "border-input"}`}
        >
          <Icon name="folder" size={15} tint={tint("muted-foreground")} />
          <Text class={`flex-1 text-[13px] ${folder() || scratch() ? "text-foreground" : "text-faint"}`} style={{ numberOfLines: 1 }}>
            {scratch() ? "No Project" : folder() ? shortPath(folder()) : "Choose a folder…"}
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
        <If when={scratch()}>
          <Text class="text-[11px] text-muted-foreground">A new empty folder in ~/.ade/scratch. Turn it into a project later from the agent's menu.</Text>
        </If>
        <View class="flex-row flex-wrap gap-1.5">
          <Each of={projects().slice(0, 6)} key={(p) => p.path}>
            {(p) => (
              <BaseButton
                onPress={() => {
                  scratch.set(false);
                  folder.set(p().path);
                }}
                accessibilityLabel={`Use ${p().name}`}
                class={`h-[24px] flex-row items-center rounded-[7px] px-2.5 transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-ring ${!scratch() && folder() === p().path ? "bg-selection" : "hover:bg-hover"}`}
              >
                <Text class={`text-[12px] ${!scratch() && folder() === p().path ? "font-medium text-foreground" : "text-muted-foreground"}`}>{p().name}</Text>
              </BaseButton>
            )}
          </Each>
          <BaseButton
            onPress={() => {
              scratch.set(true);
              folder.set("");
            }}
            accessibilityLabel="No project"
            accessibilityHint={`Start in a new scratch folder${keyLabel("newScratch") ? ` (${keyLabel("newScratch")})` : ""}`}
            class={`h-[24px] flex-row items-center rounded-[7px] px-2.5 transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-ring ${scratch() ? "bg-selection" : "hover:bg-hover"}`}
          >
            <Text class={`text-[12px] ${scratch() ? "font-medium text-foreground" : "text-muted-foreground"}`}>No Project</Text>
          </BaseButton>
        </View>
      </View>
      </If>

      <If when={repoInfo() && !inWorktree()}>
        <View class="gap-2">
          <Text class="text-[12px] font-medium text-muted-foreground">{several() ? "Each in a new worktree" : "Work in"}</Text>
          <If when={!several()}>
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
          </If>
          <If when={where() === "worktree" || several()}>
            <View class="flex-row gap-4">
              <View class="gap-2">
                <Text class="text-[12px] font-medium text-muted-foreground">Branch from</Text>
                <BaseButton
                  onPress={pickBase}
                  disabled={prMode()}
                  accessibilityLabel={prMode() ? "Branch from: not used for a pull request" : `Branch from ${base() || "the current branch"}. Choose another`}
                  class={`h-[28px] min-w-[120px] max-w-[200px] flex-row items-center gap-1.5 rounded-[7px] border border-input bg-field px-2.5 hover:bg-hover active:bg-pressed focus-visible:outline-2 focus-visible:outline-ring ${prMode() ? "opacity-50" : ""}`}
                >
                  <Icon name="branch" size={13} tint={tint("muted-foreground")} />
                  <Text class="flex-1 text-[13px] text-foreground" style={{ numberOfLines: 1 }}>
                    {base() || (repoInfo()?.current && repoInfo()!.current !== "HEAD" ? repoInfo()!.current : "Current commit")}
                  </Text>
                  <Icon name="chevron-down" size={11} tint={tint("muted-foreground")} />
                </BaseButton>
              </View>
              <View class="flex-1 gap-2">
                <Text class="text-[12px] font-medium text-muted-foreground">{several() ? "Branch name" : prMode() ? "Pull request" : "New branch"}</Text>
                <Input
                  value={branch()}
                  onChange={({ value }) => branch.set(value)}
                  placeholder={prompt().trim() ? branchPreview(prompt().split("\n")[0] ?? "", branchPrefix()) : "Named from the first message"}
                  accessibilityLabel={prMode() ? "Pull request number or link" : "New branch name"}
                  autoCorrect={false}
                  autoCapitalize="none"
                  class="h-[28px] rounded-[7px] border border-input bg-field px-2.5 text-[13px] text-foreground focus:outline-2 focus:outline-ring"
                />
              </View>
            </View>
            <Text class={`text-[11px] leading-[15px] ${tried() && prMode() && !pr() && !several() ? "text-destructive" : "text-muted-foreground"}`}>
              {several()
                ? `Each gets its own checkout in ~/.ade/worktrees, on ${stem() === wantedStem() ? "that name" : stem()} plus ${listText(chosen().map((p) => `-${p}`))}. The repo's ade.json setup runs first.`
                : prMode() && !pr()
                  ? prAsk
                  : pr()
                  ? `Fetches pull request #${pr()} and works on its branch, in its own checkout in ~/.ade/worktrees. The repo's ade.json setup runs first.`
                  : "Its own checkout in ~/.ade/worktrees, so it can work beside others. For a pull request, type its number (#123) as the branch."}
            </Text>
          </If>
        </View>
      </If>

      <If when={provider() !== "shell"}>
        <If when={!several()}>
        <View class="flex-row gap-4">
          <View class="flex-1 gap-2">
            <Text class="text-[12px] font-medium text-muted-foreground">Model</Text>
            <View class="flex-row">
              <ModelPicker provider={provider()} machine={machine()} value={model() || undefined} onCommit={(v) => setLaunch({ model: v ?? "" })} />
            </View>
          </View>
          <If when={efforts().length > 0}>
            <View class="gap-2">
              <Text class="text-[12px] font-medium text-muted-foreground">Effort</Text>
              <View class="flex-row">
                <PullDown icon="bars" label={effortText()} a11y={`Effort: ${effortText()}. Change`} onPress={(e) => popUp(e, efforts(), effort(), (v) => setLaunch({ effort: v }))} />
              </View>
            </View>
          </If>
        </View>
        {/* The mode on its own row, so its segments have the sheet's width; a long set (Pi's
            thinking levels) is a pop-up instead, so it never overflows. */}
        <If when={modes() || fastOffered(provider(), model(), machine())}>
          <View class="gap-3">
            {/* Fast on a row of its own: beside Codex's five access segments it would overlap them. */}
            <If when={modes()}>
              <View class="min-w-0 shrink gap-2">
                <Text class="text-[12px] font-medium text-muted-foreground">{modes()!.label}</Text>
                <If
                  when={modes()!.options.length > 4}
                  else={
                    <Segmented
                      label={modes()!.label}
                      options={[{ value: "", label: "Default" }, ...modes()!.options.map((o) => ({ value: o.id, label: o.label }))]}
                      value={mode()}
                      onChange={(v) => setLaunch({ mode: v })}
                      class="h-[28px] self-start"
                    />
                  }
                >
                  <View class="flex-row">
                    <PullDown label={modeText()} a11y={`${modes()!.label}: ${modeText()}. Change`} onPress={(e) => popUp(e, modes()!.options, mode(), (v) => setLaunch({ mode: v }))} />
                  </View>
                </If>
              </View>
            </If>
            <If when={fastOffered(provider(), model(), machine())}>
              <View class="h-[28px] flex-row items-center gap-2">
                <Icon name="bolt" size={13} tint={tint("muted-foreground")} />
                <Text class="text-[12px] text-foreground">Fast</Text>
                <Toggle checked={fast()} onChange={(e) => setLaunch({ fast: e.checked })} accessibilityLabel="Fast" />
              </View>
            </If>
          </View>
        </If>
        </If>
        <View class="gap-2">
          <Text class="text-[12px] font-medium text-muted-foreground">{several() ? "First message" : "First message (optional)"}</Text>
          <Input
            autoFocus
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
        <Button label="Cancel" disabled={busy()} onPress={() => setNewAgentOpen(false)} />
        <Button
          tooltip={several() && !prompt().trim() ? "Type the message they'll all get" : "⌥⌘↩ starts it and keeps this open for the next task"}
          label={busy() ? (pr() != null ? `Fetching #${pr()}…` : worktreeOn() || several() ? (several() ? "Creating Worktrees…" : "Creating Worktree…") : "Starting…") : several() ? `Start ${chosen().length} Agents` : "Start"} variant="prominent" disabled={busy() || (several() && !prompt().trim())} onPress={() => void start()} />
      </View>
    </Dialog>
  );
}
