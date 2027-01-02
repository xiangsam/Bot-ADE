// Empty state, command palette and toasts.
import { isUsageOpen, openUsage } from "./Usage";
import { cleanup, computed, createMotion, effect, keymap, Scroll, signal, Text, untracked, View } from "nsh";
import { Button as BaseButton, Command, Dialog, Input, type CommandEntry } from "nsh/base";
import { Menu } from "nsh/desktop";
import { HARNESSES, PROVIDER_LABEL, type HarnessId, type ProviderId } from "../lib/core";
import { installedOn, lastProvider, newScratch, startHere } from "./NewMenu";
import { createSwarm, newAsSwarm, noSwarmsText, swarmsOn, setNewAsSwarm, setNewWorkspaceOpen, setResumeOpen, startNewSwarm, isArchiveOpen, isNewWorkspaceOpen, isResumeOpen } from "../store";
import { swarmTask } from "../lib/swarms";
import { PickDown } from "../ui/PickMenu";
import { matchFiles, mentionText } from "../lib/mentions";
import { keyLabel, shortcutOf } from "../lib/commands";
import { modelItems, modelPickLabel } from "./ModelPicker";
import { gitStep } from "./Git";
import { isShortcutsOpen, setShortcutsOpen } from "./Shortcuts";
import { AttachmentChips } from "./Composer";
import { cancelOut, clearOut, noteSent, sendsTranslated, setSendsTranslated, translateOut, translatesOut, translatingOut } from "../translate";
import { SendingNote, SendsIn } from "./Translation";
import { isLargePaste, pasteFileName, pasteLabel } from "../lib/paste";
import { steady,
  agentById,
  draftOf,
  focusComposer,
  setDraft,
  agents,
  chooseFolder,
  attachData,
  failedAttachments,
  attachmentsOf,
  attachPaths,
  chooseFiles,
  clearAttachments,
  NEW_DRAFT,
  removeAttachment,
  restoreAttachments,
  toast,
  withAttachments,
  createAgent,
  dismissToast,
  filesOf,
  forkAgent,
  interrupt,
  lastVisited,
  showProjectFile,
  openAtMatch,
  searchMessages,
  type MessageHit,
  isPaletteOpen,
  projects,
  refreshProjects,
  select,
  selected,
  setArchiveOpen,
  startFocusRequest,
  setPaletteOpen,
  setViewMode,
  openSettings,
  type SettingsPane,
  toastList,
  viewModeOf,
  stageOn, startingNew, startPlaceUsed, startAsk, startAskSent, startGoes, dropStartAsk, canGoBack, goBack, worktreeList, selectedAgentId, type ToastAction, isSidebarShown, toggleSidebar, emptyDraft, setMessageFocus, branchesOf, lastWhere, setLastWhere, openFind, pinAgent, showChanges, isWorkShown, setWorkShown, toggleBrowser, toggleArch, archShown, archTarget, archProjects, showArch, cycleMode, cyclesMode, loadModels, launchModelOf, launchModeOf, setLaunchFor, modesOn, machineLists, loadMachineLists, closeSettings, launchEffortOf, launchFastOf, effortsFor, fastOffered, type ToastTone, dockToasts, toastsDocked, agentOffline, startPlace, placeKey, workspaces, machineName, type StartPlace } from "../store";
import { Button, IconButton, Kbd } from "../ui/Button";
import { Icon, moodOf, ProviderGlyph, ShepherdAvatar, type IconName } from "../ui/Icon";
import { HarnessHero } from "../ui/HarnessHero";
import { WHEEL_LINE, dur, reduced, settle } from "../ui/motion";
import { glass, overMaterial } from "../ui/glass";
import { tint } from "../ui/theme";
import { archiveAsks, confirmArchive, isInbox } from "./actions";
import { modeIcon } from "../lib/modeicons";
import { cliMissing, isInstallOpen, showInstall, Welcome } from "./Welcome";
import { tip } from "../ui/Tip";
import { tr } from "../lib/i18n";

export function EmptyState() {
  const m = createMotion(reduced() ? undefined : { initial: { opacity: 0, translateY: 8 } });
  if (!reduced()) m.play({ keyframes: { opacity: [0, 1], translateY: [8, 0] }, duration: dur.slower, easing: settle });
  refreshProjects();
  // In the store, as its attachments are: still here after a look at Settings or an agent.
  const text = emptyDraft;
  cleanup(() => setMessageFocus(false));
  // (In the store too: leaving and coming back while it starts doesn't start another.)
  const busy = startingNew;
  // The place picked here; else the one New Agent opened the screen for; else the latest project.
  const chosen = signal<StartPlace | null>(null);
  // Picking a recent folder puts the cursor back in the field.
  const focusField = signal(0);
  let field: { focus(): void; insertText(t: string): void } | undefined;
  // Pasted, dropped or picked files wait here until the agent starts, then go with the first message.
  const files = () => attachmentsOf(NEW_DRAFT);
  const uploading = () => files().some((f) => !f.path);
  const dragging = signal(false);
  // A terminal takes no first message, so it can always open.
  const typed = () => !!text().trim() || files().length > 0;
  const ready = () => provider() === "shell" || typed();
  effect(() => {
    if (focusField()) field?.focus();
  });
  // New Agent again while here: back to the message field.
  // New Agent again while here: its place, and back to the message field.
  effect(() => {
    if (!startFocusRequest()) return;
    chosen.set(null);
    field?.focus();
  });
  const place = (): StartPlace | null => chosen() ?? startPlace() ?? (projects()[0] ? { path: projects()[0].path } : null);
  const folder = () => place()?.path ?? "";
  const machine = () => place()?.machine;
  const scratch = () => !!place()?.scratch;
  /** A worktree by its project and branch, as the sidebar has it: its folder's name says neither. */
  const treeName = () => {
    const w = worktreeList().find((x) => x.path === folder() && (x.machine === "local" ? undefined : x.machine) === machine());
    return w && `${w.repoName} · ${w.branch}`;
  };
  const placeName = () => (scratch() ? "No Project" : folder() ? treeName() ?? shortName(folder()) : "Choose a project");
  /** Another place picked by the user: a request written for the one before doesn't go along. */
  const pick = (p: StartPlace): void => {
    if (placeKey(p.path, p.machine) !== placeKey(folder(), machine())) {
      // On its way already: it is for the project it was written for.
      if (busy() && startAsk()) return void toast("Wait until this request's agent has started", "info");
      dropStartAsk();
    }
    chosen.set(p);
  };
  // Escape: back to where New Agent was pressed (what is typed stays here).
  effect(() => {
    if (!canGoBack() || translating()) return;
    // (What lies over the page has it first.)
    if (isShortcutsOpen() || isPaletteOpen() || isArchiveOpen() || isNewWorkspaceOpen() || isResumeOpen() || isUsageOpen() || isInstallOpen()) return;
    return keymap.bind({ escape: goBack }, { when: focused() ? "always" : "notEditing" });
  });
  const provider = () => lastProvider();
  const label = () => PROVIDER_LABEL[provider()];
  loadModels();
  const model = () => launchModelOf(provider());
  // The CLI's lists on the machine it starts on.
  const mode = () => launchModeOf(provider());
  effect(() => {
    const m = machine();
    if (m) untracked(() => machineLists(m) ?? loadMachineLists(m));
  });
  const modes = () => modesOn(machine(), provider());
  // Effort and Codex's fast tier, for the model chosen (or the CLI's default one).
  const effort = () => launchEffortOf(provider(), model(), machine());
  const efforts = () => effortsFor(provider(), model(), machine());
  const fast = () => launchFastOf(provider(), model(), machine());
  // The level once one is picked, else the icon alone: the row is full. Codex's fast tier is a row
  // of its menu.
  const effortName = () => efforts().find((o) => o.id === effort())?.label;
  const effortText = () => [effortName(), fast() ? "Fast" : ""].filter(Boolean).join(" · ");
  const effortItems = (): any[] =>
      [
        { label: "Reasoning effort", disabled: true },
        { label: "Default", checked: !effort(), onSelect: () => setLaunchFor(provider(), { effort: "" }) },
        ...efforts().map((o) => ({ label: o.label, checked: effort() === o.id, onSelect: () => setLaunchFor(provider(), { effort: o.id }) })),
        ...(fastOffered(provider(), model(), machine())
          ? [{ type: "separator" as const }, { label: "Fast Mode", icon: "bolt", checked: fast(), onSelect: () => setLaunchFor(provider(), { fast: !fast() }) }]
          : []),
      ];
  const launchModelItems = (): any[] =>
      modelItems(provider(), model() || undefined, (v) => setLaunchFor(provider(), { model: v ?? "" }), undefined, machine());
  const modeItems = (): any[] =>
      [
        { label: modes()?.label ?? "Mode", disabled: true },
        { label: "Default", icon: modeIcon(provider(), "default"), checked: !mode(), onSelect: () => setLaunchFor(provider(), { mode: "" }) },
        ...(modes()?.options ?? []).map((o) => ({ label: o.label, icon: modeIcon(provider(), o.id), checked: mode() === o.id, onSelect: () => setLaunchFor(provider(), { mode: o.id }) })),
      ];
  // While its message is translated, Escape takes it back: it stays in the field.
  const focused = signal(false);
  const translating = () => !!translatingOut(NEW_DRAFT);
  effect(() => {
    if (!focused() || !translating()) return;
    return keymap.bind({ escape: () => cancelOut(NEW_DRAFT) }, { when: "always" });
  });
  const footerWidth = signal(1000);
  const modeName = () => modes()?.options.find((o) => o.id === mode())?.label ?? `Default ${(modes()?.label ?? "mode").toLowerCase()}`;
  const missing = () => (machine() ? !installedOn(provider(), machine()) : cliMissing(provider()));
  // As a swarm: the button (or New Swarm…) turned it on, or the message begins with /swarm.
  const canSwarm = () => provider() !== "shell" && swarmsOn(machine());
  /** Asked for where none can run: the button stays, dimmed, and says why; Return says it too. */
  const cannot = () => newAsSwarm() && provider() !== "shell" && !swarmsOn(machine());
  const swarming = () => canSwarm() && (newAsSwarm() || swarmTask(text()) !== undefined);
  // New Swarm… after a terminal, or a CLI that isn't here: one that can coordinate.
  effect(() => {
    const lacks = (p: HarnessId) => (machine() ? !installedOn(p, machine()) : cliMissing(p));
    if (!newAsSwarm() || (provider() !== "shell" && !lacks(provider() as HarnessId))) return;
    const can = HARNESSES.find((p) => !lacks(p));
    if (can) lastProvider.set(can);
  });
  /** `original`: the first message as typed (its translation failed). */
  const start = async (original = false) => {
    const typedText = text().trim();
    if (busy() || !ready()) return;
    const asked = swarmTask(typedText);
    if (cannot() || (asked !== undefined && provider() !== "shell" && !swarmsOn(machine()))) return toast(noSwarmsText(machine()), "info");
    const swarm = swarming();
    const prompt = swarm ? asked ?? typedText : typedText;
    if (swarm && !prompt) return toast("Say what the swarm should do", "info");
    if (uploading()) return toast("Wait for the files to finish attaching", "info");
    if (missing()) return machine() ? toast(`${label()} isn't installed on ${machineName(machine()!)}`, "info") : showInstall(provider() as HarnessId);
    // Without a folder (a first run), the folder picker asks for one right here; what was typed stays.
    if (!folder() && !scratch()) {
      const r = await chooseFolder();
      if (!r?.path) return focusField.set(focusField() + 1);
      chosen.set({ path: r.path });
    }
    busy.set(true);
    // New Swarm… opened again while this one starts: that screen is the next one's.
    const opened = startFocusRequest();
    const opener = startPlace();
    // The place, the choices and the files as they are now. They can be changed while the message is
    // translated, but only on this screen: another one opened meanwhile has its own.
    const same = () => startFocusRequest() === opened;
    const choices = () => {
      const shell = provider() === "shell";
      const at_ = place();
      return {
        at_,
        // A terminal keeps them: they stay here for the next agent.
        sent: shell ? [] : files().filter((f) => f.path),
        p: {
          provider: provider(),
          cwd: scratch() ? "" : folder(),
          scratch: scratch() || undefined,
          machine: machine(),
          model: shell ? undefined : model().trim() || undefined,
          mode: shell ? undefined : mode() || undefined,
          effort: shell ? undefined : effort() || undefined,
          fast: shell ? undefined : fast() || undefined,
          // New Worktree, as New Agent last started (in a repository only; a terminal stays in the folder).
          worktree: !shell && inRepo() && !at_?.here && lastWhere() === "worktree" ? {} : undefined,
        },
      };
    };
    const pressed = choices();
    const sendsOut = sendsTranslated(NEW_DRAFT);
    // (A terminal takes no message: what is typed isn't on its way.)
    const theirs = pressed.sent.map((f) => f.key);
    const settle = provider() === "shell" ? () => true : startGoes(typedText, theirs);
    let settled = false, still = true;
    let went: typeof pressed.sent = [];
    // Another place opened meanwhile: that screen stays.
    const elsewhere = () => startFocusRequest() !== opened && placeKey(startPlace()?.path ?? "", startPlace()?.machine) !== placeKey(opener?.path ?? "", opener?.machine);
    const again = () => startFocusRequest() !== opened && newAsSwarm();
    try {
      // A terminal takes no first message: what was typed is kept, to paste or send later.
      const shell = provider() === "shell";
      // Its message stays in the field until its translation is here; one that fails starts nothing.
      // First of all: the files and choices below are then taken as they show when it goes.
      const lostFiles = failedAttachments(NEW_DRAFT);
      const said: { text: string; to?: string } | undefined = shell || original || !translatesOut(NEW_DRAFT, prompt) ? { text: prompt } : await translateOut(NEW_DRAFT, prompt, () => !same() || !uploading(), typedText);
      if (!said) return;
      if (swarm && !swarmsOn(same() ? machine() : pressed.p.machine)) return void toast(noSwarmsText(same() ? machine() : pressed.p.machine), "info");
      if (same() && failedAttachments(NEW_DRAFT) !== lostFiles) {
        clearOut(NEW_DRAFT);
        return void toast("Not started: a file couldn't be attached. Your message is still in the field.", "error");
      }
      // A terminal was picked meanwhile: it takes no message, so nothing starts by itself.
      if (same() && !shell && provider() === "shell") return;
      clearOut(NEW_DRAFT);
      const { at_, sent, p } = same() ? choices() : pressed;
      // (Files added meanwhile go too.)
      theirs.splice(0, theirs.length, ...sent.map((f) => f.key));
      // On another machine: the files, which are on this Mac, go there first.
      const there = p.machine && sent.length ? await stageOn(p.machine, sent) : sent;
      if (!there || (!shell && !prompt && !there.length)) return;
      const first = withAttachments(said.text, there);
      went = sent.filter((f) => files().some((x) => x.key === f.key));
      for (const f of sent) removeAttachment(NEW_DRAFT, f.key);
      const at = Date.now();
      const extra = { images: first.images.length ? first.images : undefined, files: there.filter((f) => !f.image && f.path).map((f) => f.path!) };
      const a = swarm ? await createSwarm({ ...p, ...extra }, first.text, JSON.stringify([p, prompt, sent.map((f) => f.path)])) : await createAgent({ ...p, prompt: shell ? undefined : first.text || undefined, images: first.images.length ? first.images : undefined, files: there.filter((f) => !f.image && f.path).map((f) => f.path!) }, { select: false });
      settled = true;
      still = settle(!!a, went);
      if (a) at_?.started?.(a.id, first.text), startPlaceUsed(opener);
      // Its chat goes on with the choice as it shows now, and the next new agent starts with it off. (Another
      // screen opened meanwhile has its own: see startNewAgent.)
      if (a && !shell) {
        if (same() ? sendsTranslated(NEW_DRAFT) : sendsOut) setSendsTranslated(a.id, true);
        if (same()) setSendsTranslated(NEW_DRAFT, false);
      }
      if (a && said.to) noteSent(a.id, said.text, prompt, said.to, at);
      // Gone to another agent while it started: they stay there.
      if (a && !selectedAgentId() && !archShown() && !again() && !elsewhere()) select(a.id);
      else if (a) toast(`Started ${a.title || label()}`, "info", { label: "Open", run: () => (closeSettings(), select(a.id)) });
      // (Typed on meanwhile: that stays.)
      if (a && !shell && still) text.set(text().trim().startsWith(typedText) ? text().trim().slice(typedText.length).trim() : text());
      if (a && !shell && still) startAskSent();
      if (a && swarm) again() || setNewAsSwarm(false);
    } finally {
      if (!settled) settle(false, went);
      // (Not started: its words are in the field again, and so is how they go.)
      if (!settled && sendsOut && !same()) setSendsTranslated(NEW_DRAFT, true);
      busy.set(false);
    }
  };
  // Whether the folder is in a git repository: only then can it start in a new worktree.
  const inRepo = signal(false);
  effect(() => {
    const f = folder();
    const on = machine();
    inRepo.set(false);
    if (f && !scratch()) void branchesOf(f, on).then((r) => folder() === f && machine() === on && inRepo.set(!!r));
  });
  const whereItems = (): any[] =>
      [
        { label: "Starts in", disabled: true },
        { label: "Project Folder", icon: "laptop", checked: lastWhere() === "local", onSelect: () => setLastWhere("local") },
        { label: "New Worktree", icon: "branch", checked: lastWhere() === "worktree", onSelect: () => setLastWhere("worktree") },
      ];
  const projectItems = (): any[] =>
      [
        // The sidebar's workspaces (on any machine), then recent projects not among them.
        ...workspaces()
          .filter((w) => !w.key.includes("scratch:"))
          .slice(0, 10)
          .map((w) => {
            const path = w.machine ? w.key.slice(w.machine.length + 1) : w.key;
            return { label: w.machine ? `${w.name} · ${machineName(w.machine)}` : w.name, icon: w.machine ? "globe" : "folder", checked: !scratch() && w.key === placeKey(folder(), machine()), onSelect: () => pick({ path, machine: w.machine }) };
          }),
        ...projects()
          .filter((p) => !workspaces().some((w) => !w.machine && w.key === (p.real ?? p.path)))
          .slice(0, 6)
          .map((p) => ({ label: p.name, icon: "folder", checked: !machine() && !scratch() && p.path === folder(), onSelect: () => pick({ path: p.path }) })),
        { label: "No Project", icon: "sparkle", checked: scratch(), onSelect: () => pick({ path: "", scratch: true }) },
        { type: "separator" as const },
        {
          label: "Choose Folder…",
          icon: "plus",
          onSelect: async () => {
            const r = await chooseFolder();
            if (r?.path) pick({ path: r.path });
          },
        },
      ];
  return (
    <View
      class="flex-1 bg-background"
      onFileDragEnter={() => dragging.set(true)}
      onFileDragLeave={() => dragging.set(false)}
      onFileDrop={(e) => {
        dragging.set(false);
        attachPaths(NEW_DRAFT, e.uris);
        field?.focus();
      }}
    >
      <If when={dragging()}>
        <View class="absolute inset-3 z-10 items-center justify-center rounded-[14px] border-2 border-dashed border-primary bg-info-tint" style={{ pointerEvents: "none" }}>
          <Text class="text-[13px] font-medium text-primary">Drop to attach</Text>
        </View>
      </If>
      <View class={`h-[52px] flex-row items-center ${isSidebarShown() ? "" : "pl-[84px]"}`} desktop={{ windowDrag: true }}>
        <If when={!isSidebarShown()}>
          <IconButton icon="sidebar" label="Show Sidebar" shortcut={keyLabel("sidebar")} tone="muted" onPress={toggleSidebar} />
        </If>
        <If when={canGoBack()}>
          <View class="pl-3"><IconButton icon="chevron-left" label={tr("Back")} tone="muted" onPress={goBack} /></View>
        </If>
      </View>
      {/* Scrolls when the window is short, or the draft or Welcome's cards are tall. */}
      <Scroll wheelLineHeight={WHEEL_LINE} class="flex-1" contentClass="grow">
      <View class="grow items-center justify-center gap-6 px-8 pb-20" style={m.style}>
        <HarnessHero provider={provider()} size={64} engaged={typed()} />
        <View class="items-center gap-2">
          <Text class="text-[26px] font-semibold text-foreground">{tr("What should we work on?")}</Text>
          <Text class="max-w-[460px] text-center text-[14px] leading-[20px] text-muted-foreground">
            {startAsk() ? tr("Look over the request, then send it. Nothing runs until you do.") : swarming() ? `${label()} coordinates: it splits the task, adds workers and brings their results together.` : `${label()} runs as the real CLI, as a chat or in its terminal.`}
          </Text>
        </View>
        <View class={`w-[680px] max-w-full overflow-hidden ${glass() ? "rounded-[20px]" : "rounded-[12px]"} border border-input bg-card`}>
          <SendingNote id={NEW_DRAFT} draft={text()} onOriginal={() => {
            if (uploading()) return toast("Wait for the files to finish attaching", "info");
            cancelOut(NEW_DRAFT);
            setTimeout(() => void start(true), 0);
          }} />
          <AttachmentChips id={NEW_DRAFT} />
          <Input
            readonly={translating()}
            value={text()}
            onChange={({ value }) => text.set(value)}
            onSubmit={() => void start()}
            multiline
            submitBehavior="submit"
            autoFocus
            onFocus={() => (focused.set(true), setMessageFocus(true))}
            onBlur={() => (focused.set(false), setMessageFocus(false))}
            ref={(r: any) => (field = r)}
            pasteBehavior="report"
            onPaste={(e) => {
              // Files become attachments, as in an agent's composer; only plain text goes in the field.
              for (const f of e.files) attachData(NEW_DRAFT, f);
              attachPaths(NEW_DRAFT, e.uris);
              if (e.files.length || e.uris.length || !e.text) return;
              if (isLargePaste(e.text)) {
                const pasted = e.text;
                const key = attachData(NEW_DRAFT, new File([pasted], pasteFileName(pasted), { type: "text/plain" }), pasteLabel(pasted));
                toast("Attached the paste as a text file", "info", {
                  label: "Paste as Text",
                  run: () => {
                    removeAttachment(NEW_DRAFT, key);
                    field?.focus();
                    field?.insertText(pasted);
                  },
                });
              } else field?.insertText(e.text);
            }}
            placeholder={missing() ? `${label()} isn't installed on ${machine() ? machineName(machine()!) : "this Mac"}` : provider() === "shell" ? "Return opens a terminal" : swarming() ? "What should the swarm do?" : `Message ${label()}`}
            accessibilityLabel={`First message for ${label()}`}
            class="max-h-[200px] min-h-[52px] px-3.5 pb-1 pt-3 text-[15px] leading-[22px] text-foreground"
          />
          <View class="h-[36px] flex-row items-center gap-1 pl-1.5 pr-1.5" onLayout={(e) => footerWidth.set(Math.round(e.bounds.size.width))}>
            {/* The harness and where by their glyphs alone (named above, in the field and the
                tooltips): the row keeps its width for the project, model, mode and effort. */}
            {/* The harness New Agent was opened for: its mark, not a choice here. */}
            <View class="h-[26px] w-[26px] items-center justify-center" accessible accessibilityLabel={`Harness ${label()}`} tooltip={tip(label())}>
              <ProviderGlyph provider={provider()} size={14} active />
            </View>
            <PickDown
              label={machine() ? `${placeName()} · ${machineName(machine()!)}` : placeName()}
              icon={machine() ? "globe" : "folder"}
              a11y={folder() || scratch() ? `Project ${scratch() ? "No Project" : folder()}${machine() ? ` on ${machineName(machine()!)}` : ""}. Change` : "Choose a project"}
              items={projectItems}
            />
            <If when={inRepo() && provider() !== "shell" && !place()?.here}>
              <PickDown
                label=""
                tooltip={lastWhere() === "worktree" ? "New Worktree" : "Project Folder"}
                icon={lastWhere() === "worktree" ? "branch" : "laptop"}
                a11y={lastWhere() === "worktree" ? "Starts in a new worktree. Change" : "Starts in the folder itself. Change"}
                items={whereItems}
              />
            </If>
            {/* The model and mode right here, as the agent's own composer has them. */}
            <If when={provider() !== "shell"}>
              <PickDown label={modelPickLabel(provider(), model() || undefined, machine())} a11y={`Model: ${modelPickLabel(provider(), model() || undefined, machine())}. Change`} items={launchModelItems} searchLabel="Filter models" />
            </If>
            <If when={provider() !== "shell" && modes()}>
              <PickDown
                icon={modeIcon(provider(), mode() || "default")}
                label={footerWidth() < 600 ? "" : modeName()}
                tooltip={footerWidth() < 600 ? modeName() : undefined}
                a11y={`${modes()?.label ?? "Mode"}: ${modes()?.options.find((o) => o.id === mode())?.label ?? "Default"}. Change`}
                items={modeItems}
              />
            </If>
            <If when={provider() !== "shell" && efforts().length > 0}>
              <PickDown icon="bars" label={effortText()} a11y={`Effort: ${effortText() || "Default"}. Change`} tooltip={effortText() ? undefined : "Effort: Default"} items={effortItems} />
            </If>
            <View class="min-w-0 flex-1" />
            {/* Never squeezed: the pull-downs truncate first. */}
            <View class="shrink-0 flex-row items-center gap-1">
            <If when={provider() !== "shell"}>
              <SendsIn id={NEW_DRAFT} short={footerWidth() < 680} onChange={() => field?.focus()} />
            </If>
            <If when={canSwarm() || cannot()}>
              <IconButton
                icon="swarm"
                label={cannot() ? noSwarmsText(machine()) : swarming() ? "Starts a Swarm" : "Start a Swarm"}
                class={cannot() ? "opacity-40" : ""}
                tone={swarming() ? "accent" : "muted"}
                size="small"
                selected={swarming()}
                onPress={() => {
                  // Typed as a command: turning it off takes the command away, not the task.
                  const task = swarmTask(text());
                  if (task !== undefined) text.set(task);
                  setNewAsSwarm(task !== undefined ? false : !newAsSwarm());
                  field?.focus();
                }}
              />
            </If>
            <If when={provider() !== "shell"}>
              <IconButton
                icon="paperclip"
                label="Attach Files"
                tone="muted"
                size="small"
                onPress={async () => {
                  const paths = await chooseFiles();
                  attachPaths(NEW_DRAFT, paths.map((p) => "file://" + p.split("/").map(encodeURIComponent).join("/")));
                  field?.focus();
                }}
              />
            </If>
            <BaseButton
              onPress={() => void start()}
              disabled={busy() || !ready()}
              accessibilityLabel={missing() ? `${label()} isn't installed` : `Start ${label()}`}
              tooltip={tip(missing() ? `${label()} isn't installed` : undefined)}
              class={`h-[26px] w-[26px] items-center justify-center rounded-full ${ready() && !translating() ? "bg-foreground" : "bg-selection"} focus-visible:outline-2 focus-visible:outline-ring`}
            >
              <Icon name="send" size={13} weight={2.2} tint={ready() && !translating() ? tint("background") : tint("faint")} />
            </BaseButton>
            </View>
          </View>
        </View>
        <Welcome folder={folder()} onPick={(path) => (pick({ path }), focusField.set(focusField() + 1))} />
      </View>
      </Scroll>
    </View>
  );
}

const shortName = (path: string) => path.split("/").filter(Boolean).pop() ?? path;

/** ⌥↩ while the palette shows (bound only then, so it never takes the key elsewhere). */
function OptionReturn(props: { onPress: () => void }) {
  keymap.bind("alt+enter", props.onPress, { when: "always" });
  return null;
}

/** How many of the agents seen last ⌘K opens on. */
const RECENT = 5;
export function CommandPalette() {
  // Messages across all agents, asked of the core as the query changes (after a short pause).
  const query = signal("");
  const highlighted = signal<string | null>(null);
  /** ⌥↩ on a file: mention it in the chosen agent's message instead of opening it. */
  const mentionHighlighted = () => {
    const id = highlighted();
    const a = selected();
    if (!id?.startsWith("file:") || !a) return;
    const draft = draftOf(a.id);
    setDraft(a.id, `${draft}${draft && !/\s$/.test(draft) ? " " : ""}${mentionText(a.provider, id.slice(5))} `);
    setPaletteOpen(false);
    focusComposer();
  };
  // The message hits, with the query they answer (a newer query clears them until its own come).
  const found = signal<{ q: string; hits: MessageHit[] }>({ q: "", hits: [] });
  const hits = () => found().hits;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const onQuery = (q: string) => {
    if (q !== query()) found.set({ q: "", hits: [] });
    query.set(q);
    clearTimeout(timer);
    if (q.trim().length < 3 || q.startsWith(">")) return;
    timer = setTimeout(async () => {
      const r = await searchMessages(q);
      if (query() === q) found.set({ q, hits: r });
    }, 150);
  };
  // Opened again, it starts empty.
  effect(() => {
    if (isPaletteOpen()) return;
    clearTimeout(timer);
    query.set("");
    found.set({ q: "", hits: [] });
    highlighted.set(null);
  });
  const items = () => {
    const a = selected();
    const list: { id: string; label: string; group: string; shortcut?: string; keywords?: string[] }[] = [
      { id: "new", label: "New Agent", group: "Actions", shortcut: shortcutOf("newAgent") },
      { id: "swarm", label: "New Swarm…", group: "Actions", keywords: ["team", "agents", "parallel", "collaborate"] },
      { id: "workspace", label: "New Workspace…", group: "Actions", keywords: ["folder", "project", "machine", "remote"] },
      { id: "resume", label: "Resume Session…", group: "Actions", keywords: ["session", "id", "resume", "continue"] },
      { id: "scratch", label: "New Scratch Agent", group: "Actions", shortcut: shortcutOf("newScratch"), keywords: ["no project", "scratch", "temporary"] },
      { id: "archived", label: "Archived Sessions…", group: "Actions", shortcut: shortcutOf("archived") },
      { id: "usage", label: "Usage", group: "Actions", shortcut: shortcutOf("usage"), keywords: ["tokens", "cost", "limits"] },
      { id: "sessions", label: "Open Session from a CLI…", group: "Actions", keywords: ["import", "resume", "claude", "codex", "pi", "antigravity", "agy"] },
      { id: "shortcuts", label: "Keyboard Shortcuts", group: "Actions", shortcut: shortcutOf("shortcuts"), keywords: ["keys", "keyboard", "help"] },
      ...SETTINGS_PANES.map((p) => ({ id: `settings:${p.id}`, label: `${p.label} Settings`, group: "Settings", keywords: ["settings", "preferences", ...p.keywords] })),
    ];
    // Opened to be typed in or to go back: the agents seen last come first.
    const last = query() ? [] : lastVisited(RECENT);
    list.unshift(...last.map((x) => ({ id: `go:${x.id}`, label: x.title, group: "Recent", keywords: [x.project] })));
    if (archTarget()) list.push({ id: "arch", label: archShown() ? "Hide Architecture" : `Show Architecture of ${archTarget()!.name}`, group: "Actions", shortcut: shortcutOf("arch"), keywords: ["map", "blocks", "structure", "design", "diagram"] });
    // The others', once looked for: a project needs no agent for its map.
    if (/arch|map|diag/i.test(query()))
      for (const p of archProjects().filter((x) => x.key !== archTarget()?.key).slice(0, 12))
        list.push({ id: `arch:${p.key}`, label: `Show Architecture of ${p.name}${p.machine ? ` · ${machineName(p.machine)}` : ""}`, group: "Actions", keywords: ["map", "diagram", p.key] });
    if (a) {
      list.push({ id: "toggle", label: viewModeOf(a.id) === "chat" ? "Show Terminal" : "Show Chat", group: "Actions", shortcut: shortcutOf("switchView") });
      // Its machine away: the rest are asked of that machine, so only this Mac's stay.
      const away = agentOffline(a);
      if (!away && !archShown() && a.state === "working") list.push({ id: "interrupt", label: "Interrupt", group: "Actions", shortcut: shortcutOf("interrupt") });
      if (!away && !archShown() && cyclesMode(a) && !a.prompt)
        list.push({ id: "cycleMode", label: a.provider === "pi" ? "Next Thinking Level" : "Next Permission Mode", group: "Actions", shortcut: shortcutOf("cycleMode"), keywords: ["mode", "plan", "accept edits", "permissions", "thinking", "shift tab"] });
      if (!away && a.sessionId && !a.role && a.provider !== "shell") list.push({ id: "fork", label: `Fork Conversation “${a.title}”`, group: "Actions" });
      if (!away && !a.scratch && a.role !== "bot") list.push({ id: "changes", label: "Show Changes", group: "Actions", shortcut: shortcutOf("changes"), keywords: ["diff", "git"] });
      if (!away && a.role !== "bot") list.push({ id: "browser", label: "Show Browser", group: "Actions", shortcut: shortcutOf("browser"), keywords: ["web", "page", "localhost", "server", "port", "preview"] });
      if (a.role === "bot") list.push({ id: "work", label: isWorkShown() ? "Hide Work" : "Show Work", group: "Actions", shortcut: shortcutOf("work"), keywords: ["workers", "shepherd", "routines", "notes", "instructions"] });
      const step = away ? undefined : gitStep(a);
      if (step) list.push({ id: "git", label: step.label, group: "Actions", keywords: ["git", "commit", "push", "pull request"] });
      // (The Inbox has no find bar.)
      if (a.provider !== "shell" && !isInbox(a)) list.push({ id: "find", label: "Find in Conversation…", group: "Actions", shortcut: shortcutOf("find"), keywords: ["search"] });
      if (!away && !a.role) {
        list.push({ id: "pin", label: a.pinned ? `Unpin “${a.title}”` : `Pin “${a.title}”`, group: "Actions", shortcut: shortcutOf("pin") });
      }
      if (!away && !isInbox(a)) list.push({ id: "archive", label: `Archive “${a.title}”${archiveAsks(a) ? "…" : ""}`, group: "Actions" });
    }
    // ">": actions only, as Xcode's Open Quickly reads a prefix (filtered here, not by the list).
    const q = query();
    if (q.startsWith(">")) {
      const rest = q.slice(1).trim().toLowerCase();
      return list.filter((x) => !rest || `${x.label} ${(x.keywords ?? []).join(" ")}`.toLowerCase().includes(rest));
    }
    for (const x of agents().filter((x) => !last.includes(x))) list.push({ id: `go:${x.id}`, label: x.title, group: "Agents", keywords: [x.project, x.providerLabel, x.worktree?.branch ?? ""] });
    hits().forEach((h, i) => list.push({ id: `msg:${i}`, label: h.snippet, group: "Messages", keywords: [found().q, h.title] }));
    // The chosen agent's project files, once something is typed.
    if (a && a.provider !== "shell" && q.trim().length >= 2)
      for (const f of matchFiles(q.trim(), filesOf(a.id) ?? [], 6)) list.push({ id: `file:${f}`, label: f.slice(f.lastIndexOf("/") + 1), group: `Files in ${a.project}`, keywords: [f, q] });
    return list;
  };
  const run = (id: string) => {
    setPaletteOpen(false);
    const a = selected();
    if (id === "new") startHere();
    else if (id === "scratch") newScratch();
    else if (id === "swarm") startNewSwarm();
    else if (id === "workspace") setNewWorkspaceOpen(true);
    else if (id === "resume") setResumeOpen(true);
    else if (id === "archived") setArchiveOpen(true, "archived");
    else if (id === "sessions") setArchiveOpen(true, "cli");
    else if (id === "usage") openUsage();
    else if (id.startsWith("settings:")) openSettings(id.slice(9) as SettingsPane);
    else if (id === "fork" && a) forkAgent(a.id);
    else if (id === "toggle" && a) setViewMode(a.id, viewModeOf(a.id) === "chat" ? "terminal" : "chat");
    else if (id === "interrupt" && a) interrupt(a.id);
    else if (id === "cycleMode" && a) void cycleMode(a.id);
    else if (id === "shortcuts") setShortcutsOpen(true);
    else if (id === "changes" && a) showChanges(a.id);
    else if (id === "browser") toggleBrowser(true);
    else if (id === "work") setWorkShown(!isWorkShown());
    else if (id === "arch") toggleArch();
    else if (id.startsWith("arch:")) showArch(id.slice(5));
    else if (id === "git" && a) gitStep(a)?.onSelect();
    else if (id === "find" && a) {
      if (viewModeOf(a.id) !== "chat") setViewMode(a.id, "chat");
      openFind();
    }
    else if (id === "pin" && a) void pinAgent(a.id, !a.pinned);
    else if (id === "archive" && a) confirmArchive(a.id, a.title, a.state !== "ended");
    else if (id.startsWith("go:")) {
      closeSettings();
      select(id.slice(3));
    }
    else if (id.startsWith("file:") && a) showProjectFile(a.id, id.slice(5));
    else if (id.startsWith("msg:")) {
      const h = hits()[Number(id.slice(4))];
      if (h) void openAtMatch(h.id, found().q, h.item);
    }
  };
  return (
    <Dialog
      open={isPaletteOpen()}
      onOpenChange={(e) => setPaletteOpen(e.open)}
      closeOnEscape
      accessibilityLabel="Command palette"
      animation="fade"
      backdropClass="bg-transparent"
      class={`mx-auto mt-[14%] w-[560px] max-w-full overflow-hidden ${glass() ? "rounded-[22px] glass backdrop-blur-xl shadow-2xl" : "rounded-[14px] border border-border bg-transparent shadow-2xl"}`}
    >
      {/* Frosted like Spotlight: a material behind a translucent fill (a Dialog takes no macos props). */}
      <View class={`overflow-hidden bg-popover-glass ${glass() ? "" : "rounded-[13px]"}`} macos={overMaterial()}>
        <Command
          items={items()}
          autoFocus
          placeholder="Search agents, messages and files"
          filterable={!query().startsWith(">")}
          onQueryChange={({ query: q }) => onQuery(q)}
          onSelect={({ id }) => run(id)}
          onHighlightChange={({ highlighted: h }) => highlighted.set(h)}
          onCancel={() => setPaletteOpen(false)}
          class="max-h-[420px]"
          searchBarClass="h-[46px] flex-row items-center gap-2 border-b border-line px-4"
          searchClass="flex-1 text-[15px] text-foreground"
          searchPrefix={<Icon name="search" size={16} tint={tint("muted-foreground")} />}
          listClass="p-1.5"
          itemClass="group rounded-[6px] px-2.5 py-[6px] focus:bg-primary"
          renderItem={(e) => <PaletteRow entry={e} hit={e.id.startsWith("msg:") ? hits()[Number(e.id.slice(4))] : undefined} />}
          groupClass="px-3 pt-2 pb-1 text-[11px] font-semibold text-muted-foreground"
          empty={<Text class="p-4 text-center text-[13px] text-muted-foreground">No results</Text>}
        />
        <If when={query() === "" || highlighted()?.startsWith("file:")}>
          <Text class="border-t border-line px-4 py-1.5 text-[11px] text-faint">
            {highlighted()?.startsWith("file:") ? "↩ opens the file · ⌥↩ mentions it in your message" : "Type > to see only actions"}
          </Text>
        </If>
        <If when={isPaletteOpen()}>
          <OptionReturn onPress={mentionHighlighted} />
        </If>
      </View>
    </Dialog>
  );
}

/** Settings' panes in ⌘K, with words people look for them by. */
const SETTINGS_PANES: { id: SettingsPane; label: string; keywords: string[] }[] = [
  { id: "general", label: "General", keywords: ["editor", "default agent", "open in", "worktree", "branch prefix", "cleanup"] },
  { id: "agents", label: "Agents", keywords: ["model", "mode", "claude", "codex", "pi", "antigravity", "agy"] },
  { id: "notifications", label: "Notifications", keywords: ["notify", "badge", "dock"] },
  { id: "appearance", label: "Appearance", keywords: ["text size", "font", "terminal"] },
  { id: "shortcuts", label: "Shortcuts", keywords: ["keys", "keyboard", "rebind"] },
  { id: "shepherd", label: "Shepherd", keywords: ["bot", "worker", "profile"] },
  { id: "swarms", label: "Swarms", keywords: ["workers", "coordinator", "models", "team"] },
  { id: "phone", label: "Phone", keywords: ["iphone", "ios", "pair", "qr"] },
  { id: "translation", label: "Translation", keywords: ["translate", "language", "openrouter"] },
  { id: "machines", label: "Machines", keywords: ["remote", "pair", "linux", "relay"] },
  { id: "advanced", label: "Advanced", keywords: ["data", "logs", "cache", "herdr"] },
];

const ACTION_ICONS: Record<string, IconName> = { new: "plus", archived: "tray", sessions: "terminal", fork: "branch", toggle: "terminal", interrupt: "stop", archive: "archive", changes: "diff", browser: "browser", work: "list", arch: "blocks", find: "search", shortcuts: "command", unsnooze: "bell" };

/** One palette row: an agent's mark and project, or an action's icon, and its shortcut. */
function PaletteRow(props: { entry: CommandEntry; hit?: MessageHit }) {
  const agentId = props.entry.id.startsWith("go:") ? props.entry.id.slice(3) : props.hit?.id;
  const a = () => (agentId ? agentById(agentId) : undefined);
  // Computeds: the row's glyph is swapped only when the agent's kind changes, not on each update.
  const isBot = computed(() => a()?.role === "bot");
  const mood = computed(() => moodOf(steady(a())));
  const provider = computed(() => a()?.provider ?? "shell");
  const file = props.entry.id.startsWith("file:") ? props.entry.id.slice(5) : undefined;
  const icon = () => (file ? "doc" : props.entry.id.startsWith("settings:") ? "gear" : ACTION_ICONS[props.entry.id] ?? "command");
  // An agent's row says what it is doing when that matters.
  const state = () => {
    const st = a()?.state;
    return st === "working" ? " · Working" : st === "blocked" ? " · Needs you" : st === "error" ? " · Error" : "";
  };
  return (
    <View class="flex-1 flex-row items-center gap-2.5">
      {agentId ? (
        <View class="h-[18px] w-[18px] items-center justify-center">
          <If when={isBot()}>
            <ShepherdAvatar size={18} mood={mood()} />
          </If>
          <If when={!isBot()}>
            <ProviderGlyph provider={provider()} size={14} active />
          </If>
        </View>
      ) : (
        <View class="h-[16px] w-[16px] items-center justify-center">
          {/* Canvas icons take one tint: a white copy shows on the highlighted row. */}
          <View class="absolute group-focus:opacity-0">
            <Icon name={icon()} size={14} tint={tint("muted-foreground")} />
          </View>
          <View class="absolute opacity-0 group-focus:opacity-100">
            <Icon name={icon()} size={14} tint={tint("primary-foreground")} />
          </View>
        </View>
      )}
      <Text class="shrink text-[13px] text-foreground group-focus:text-primary-foreground" style={{ numberOfLines: 1 }}>
        {props.entry.label}
      </Text>
      <If when={a()}>
        <Text class="shrink text-[12px] text-muted-foreground group-focus:text-primary-foreground/80" style={{ numberOfLines: 1 }}>
          {props.hit ? `${props.hit.kind === "user" ? "You" : a()?.providerLabel} · ${a()?.title}` : `${a()?.providerLabel} · ${a()?.project}${state()}`}
        </Text>
      </If>
      <If when={file && file.includes("/")}>
        <Text class="shrink text-[12px] text-muted-foreground group-focus:text-primary-foreground/80" style={{ numberOfLines: 1 }}>
          {file?.slice(0, file.lastIndexOf("/")) ?? ""}
        </Text>
      </If>
      <View class="flex-1" />
      <If when={props.entry.shortcutLabel}>
        <Text class="text-[12px] text-muted-foreground group-focus:text-primary-foreground/80">{props.entry.shortcutLabel ?? ""}</Text>
      </If>
    </View>
  );
}

function ToastView(props: { id: number; title: string; tone: ToastTone; leaving?: boolean; action?: ToastAction }) {
  const m = createMotion(reduced() ? undefined : { initial: { opacity: 0, translateY: 12 } });
  if (!reduced()) m.play({ keyframes: { opacity: [0, 1], translateY: [12, 0] }, duration: dur.slow, easing: settle });
  effect(() => {
    if (props.leaving) m.play({ keyframes: { opacity: [1, 0], translateY: [0, 6] }, duration: reduced() ? 0 : dur.fast, easing: "easeIn" });
  });
  return (
    <View
      style={m.style}
      role="alert"
      class={`flex-row items-center gap-2.5 px-3.5 py-2.5 ${glass() ? "rounded-[18px] glass backdrop-blur-xl shadow-lg" : "rounded-[10px] border border-border bg-popover-glass shadow-xl"}`}
      macos={overMaterial("hudWindow")}
    >
      <Icon
        name={props.tone === "error" ? "warning" : props.tone === "hint" ? "clock" : "check"}
        size={15}
        tint={props.tone === "error" ? tint("destructive") : props.tone === "hint" ? tint("muted-foreground") : tint("success")}
      />
      <Text class="max-w-[420px] text-[12px] text-foreground" style={{ numberOfLines: 3 }}>
        {props.title}
      </Text>
      <If when={props.action}>
        <View
          role="button"
          focusable
          accessibilityLabel={props.action?.label}
          onPress={() => {
            props.action?.run();
            dismissToast(props.id);
          }}
          class="rounded-[5px] px-1.5 py-0.5 hover:bg-hover focus-visible:outline-2 focus-visible:outline-ring"
        >
          <Text class="text-[12px] font-semibold text-primary">{props.action?.label}</Text>
        </View>
      </If>
      <View role="button" focusable accessibilityLabel="Dismiss" onPress={() => dismissToast(props.id)} class="rounded-[5px] p-0.5 hover:bg-hover focus-visible:outline-2 focus-visible:outline-ring">
        <Icon name="close" size={12} tint={tint("muted-foreground")} />
      </View>
    </View>
  );
}

/** The toasts: `docked` just above a chat's composer, centred on it (see `dockToasts`); else over
 * the window, when no chat is in view. */
export function Toasts(props: { docked?: boolean; strip?: boolean }) {
  if (props.docked || props.strip) cleanup(dockToasts());
  const list = (
    <Each of={toastList()} key={(t) => t.id}>
      {(t) => <ToastView id={t().id} title={t().title} tone={t().tone} leaving={t().leaving} action={t().action} />}
    </Each>
  );
  // Under a terminal: in a strip of their own, as nothing can be drawn over the terminal's view.
  if (props.strip)
    return (
      <If when={toastList().length > 0}>
        <View class="items-center gap-2 bg-background py-2">{list}</View>
      </If>
    );
  return props.docked ? (
    <View class="absolute left-0 right-0 z-20 items-center gap-2 pb-3" style={{ bottom: "100%", pointerEvents: "box-none" }}>
      {list}
    </View>
  ) : (
    <If when={!toastsDocked()}>
      <View class="absolute bottom-24 left-0 right-0 items-center gap-2" style={{ pointerEvents: "box-none" }}>
        {list}
      </View>
    </If>
  );
}
