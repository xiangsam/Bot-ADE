// Starting agents, as Alma does: the sidebar's compose button opens a short menu headed by the
// workspace in view, with each installed CLI to start there at once, and New Workspace… for a
// folder on any machine. ⌘N starts the last CLI used, in the workspace in view.
import { cleanup, effect, signal, Text, View } from "nsh";
import { Menu } from "nsh/desktop";
import { Button as BaseButton, Dialog } from "nsh/base";
import { HARNESSES, PROVIDER_LABEL, type ProviderId } from "../lib/core";
import { shortPath } from "../lib/format";
import {
  chooseFolder,
  clisOn,
  createAgent,
  installedClis,
  isLocalSlug,
  isNewWorkspaceOpen,
  isRemote,
  launchEffortOf,
  launchFastOf,
  launchModelOf,
  launchModeOf,
  loadMachineLists,
  localName,
  machineBySlug,
  machineName,
  machineStuckText,
  projects,
  refreshProjects,
  remoteMachines,
  repoKey,
  selected,
  selectedWorkspace,
  setNewWorkspaceOpen,
  startNewSwarm,
  setResumeOpen,
  startNewAgent,
  toast,
  worktreeKey,
  worktreeList,
  agents,
} from "../store";
import { PickDown, type PickItem } from "../ui/PickMenu";
import { Icon, ProviderGlyph, type IconName } from "../ui/Icon";
import { dialogSurface } from "../ui/glass";
import { tint } from "../ui/theme";
import { Button } from "../ui/Button";
import { machineStateText } from "./Machines";
import { RemoteFolderPicker } from "./RemoteFolder";
import { cliMissing, showInstall } from "./Welcome";

/** The CLIs, as the menu lists them: the terminal first, as Alma's. */
export const PROVIDERS: { id: ProviderId; label: string }[] = [
  { id: "shell", label: PROVIDER_LABEL.shell },
  ...HARNESSES.map((id) => ({ id, label: PROVIDER_LABEL[id] })),
];

/** The CLI started last: ⌘N starts it again, and the empty window's composer opens on it. */
export const lastProvider = signal<ProviderId>("claude");

/** Where a new agent starts: a folder on a machine, or No Project (a scratch folder). */
export interface Place {
  path: string;
  name: string;
  /** Another machine's slug; undefined on this Mac. */
  machine?: string;
  scratch?: boolean;
  /** Start in that very folder (a worktree's), never in a new worktree of it. */
  here?: boolean;
}

/** The workspace in view: the selected agent's (its repository, not its worktree), else the chosen
 * workspace chip's, else the latest project on this Mac. Shepherd's folder is no workspace. */
export function placeInView(): Place | undefined {
  const fromAgent = (a: ReturnType<typeof selected>): Place | undefined =>
    a && a.role !== "bot" && a.role !== "setup"
      ? { path: a.worktree?.repo ?? a.cwd, name: a.worktree?.repoName ?? a.project, machine: isRemote(a) ? a.machine : undefined, scratch: a.scratch || undefined }
      : undefined;
  const here = fromAgent(selected());
  if (here) return here;
  const ws = selectedWorkspace();
  if (ws) {
    const a = agents().find((x) => x.role !== "bot" && repoKey(x) === ws);
    if (a) return fromAgent(a);
    const w = worktreeList().find((x) => worktreeKey(x) === ws);
    if (w) return { path: w.repo, name: w.repoName, machine: isLocalSlug(w.machine) ? undefined : w.machine };
  }
  const p = projects()[0];
  return p ? { path: p.path, name: p.name } : undefined;
}

/** Start a CLI in a place at once, with the model, mode and effort last picked for it. */
export async function startIn(provider: ProviderId, place: Place) {
  lastProvider.set(provider);
  const shell = provider === "shell";
  const model = shell ? undefined : launchModelOf(provider).trim() || undefined;
  return createAgent(
    {
      provider,
      cwd: place.scratch ? "" : place.path,
      scratch: place.scratch,
      machine: place.machine,
      model,
      mode: shell ? undefined : launchModeOf(provider) || undefined,
      effort: shell ? undefined : launchEffortOf(provider, model, place.machine) || undefined,
      fast: shell ? undefined : launchFastOf(provider, model, place.machine) || undefined,
    },
    { failure: `Couldn't start ${PROVIDER_LABEL[provider]}` },
  );
}

/** A CLI in a place: a coding agent opens the start screen there (as Alma does, nothing runs until
 * its first message, which starts it with the model and effort picked there); a terminal opens at
 * once. A workspace on another machine asks that machine for the CLI, and says so when it is away. */
export function newIn(provider: ProviderId, place: Place | undefined) {
  if (place?.machine && machineBySlug(place.machine)?.state !== "online") return void toast(`${machineName(place.machine)}: ${awayWord(place.machine)}`);
  lastProvider.set(provider);
  if (provider === "shell" && place) return void startIn(provider, place);
  startNewAgent(place && installedOn(provider, place.machine) ? { path: place.path, machine: place.machine, scratch: place.scratch, here: place.here } : undefined);
}

/** ⌘N: the last CLI, in the workspace in view. */
export function startHere() {
  newIn(lastProvider(), placeInView());
}

/** New Scratch Agent: the last CLI in a new scratch folder, no project. */
export function newScratch() {
  const p = lastProvider();
  newIn(cliMissing(p) ? "shell" : p, { path: "", name: "Scratch", scratch: true });
}

/** Whether a CLI can start there: what the machine says it has installed (`clis.installed`). One
 * that can't say (not asked yet) is taken to have them all: a start then explains what is missing. A
 * CLI its list doesn't name is one an older daemon can't start. */
export const installedOn = (id: ProviderId, machine?: string) => {
  if (id === "shell") return true;
  if (!machine) return !cliMissing(id);
  const l = clisOn(machine);
  return !l || !!l.find((x) => x.id === id)?.path;
};

/** "Offline", "Access revoked", "Needs an update": why a machine's CLIs can't start now. */
const awayWord = (machine: string) => {
  const st = machineBySlug(machine)?.state;
  return st === "revoked" ? "Access revoked" : st === "incompatible" ? "Needs an update" : st === "connecting" ? "Connecting…" : "Offline";
};

/** The compose button's menu. */
export function newMenuItems(): PickItem[] {
  const place = placeInView();
  const offline = place?.machine && machineBySlug(place.machine)?.state !== "online";
  const missing = (installedClis() ?? []).filter((c) => !c.path);
  return [
    ...(place
      ? [
          {
            label: place.machine ? `${place.name} · ${machineName(place.machine)}${offline ? ` · ${awayWord(place.machine)}` : ""}` : place.scratch ? "No Project" : place.name,
            disabled: true,
          },
          ...PROVIDERS.filter((p) => installedOn(p.id, place.machine)).map((p) => ({
            label: p.label,
            glyph: p.id,
            disabled: !!offline,
            onSelect: () => newIn(p.id, place),
          })),
        ]
      : []),
    // One missing CLI opens its instructions; more, one item each (the sheet shows one CLI).
    ...(missing.length === 1 ? [{ label: "Install More Agents…", icon: "arrow-down" as const, onSelect: () => showInstall(missing[0].id) }] : []),
    ...(missing.length > 1
      ? [{ label: "Install More Agents", icon: "arrow-down" as const, submenu: missing.map((c) => ({ label: `${PROVIDER_LABEL[c.id]}…`, glyph: c.id, onSelect: () => showInstall(c.id) })) }]
      : []),
    { type: "separator" as const },
    { label: "New Swarm…", icon: "swarm" as const, onSelect: () => startNewSwarm(place) },
    { label: "New Workspace…", icon: "plus" as const, onSelect: () => setNewWorkspaceOpen(true) },
    { label: "Resume Session…", icon: "refresh" as const, onSelect: () => setResumeOpen(true) },
  ];
}

/** A worktree's row: each CLI, its start screen for that worktree. */
export function startInWorktreeItems(w: { path: string; repoName: string; machine?: string }): PickItem[] {
  const place: Place = { path: w.path, name: w.repoName, machine: isLocalSlug(w.machine) ? undefined : w.machine, here: true };
  const offline = !!place.machine && machineBySlug(place.machine)?.state !== "online";
  return PROVIDERS.filter((p) => installedOn(p.id, place.machine)).map((p) => ({ label: p.label, disabled: offline, onSelect: () => newIn(p.id, place) }));
}

/** A dialog's field that opens a list of choices, as wide as the field. */
export function FieldSelect(props: { a11y: string; label: string; icon?: IconName; glyph?: ProviderId; detail?: string; items: () => PickItem[] }) {
  const wide = signal(0);
  return (
    <PickDown
      label={props.label}
      a11y={props.a11y}
      placement="bottom"
      width={Math.max(180, wide())}
      items={props.items}
      trigger={
        <View
          focusable
          role="button"
          accessibilityLabel={props.a11y}
          onLayout={(e) => wide.set(Math.round(e.bounds.size.width))}
          class="h-[34px] flex-row items-center gap-2 rounded-[8px] border border-input bg-field px-3 hover:bg-hover active:bg-pressed focus-visible:outline-2 focus-visible:outline-ring"
        >
          <If when={props.glyph}>
            <ProviderGlyph provider={props.glyph!} size={14} active />
          </If>
          <If when={props.icon}>
            <Icon name={props.icon!} size={15} tint={tint("muted-foreground")} />
          </If>
          <Text class="min-w-0 flex-1 text-[13px] text-foreground" style={{ numberOfLines: 1 }}>
            {props.label}
          </Text>
          <If when={props.detail}>
            <Text class="text-[12px] text-faint">{props.detail}</Text>
          </If>
          <Icon name="chevron-down" size={10} tint={tint("faint")} />
        </View>
      }
    />
  );
}

/** New Workspace: a folder on this Mac or on a paired machine, and the CLI whose start screen opens
 * there (a terminal opens at once). */
export function NewWorkspaceDialog() {
  // On the machine of the agent in view, when it can start there now.
  const inView = placeInView();
  const startOn = inView?.machine && machineBySlug(inView.machine)?.state === "online" ? inView.machine : "local";
  const machine = signal(startOn);
  const remote = () => !isLocalSlug(machine());
  const folder = signal(isLocalSlug(startOn) ? projects()[0]?.path ?? "" : inView!.scratch ? "" : inView!.path);
  if (!isLocalSlug(startOn)) loadMachineLists(startOn);
  // The machine chosen went away while the dialog is open: said under it, and nothing starts.
  const machineAway = () => remote() && machineBySlug(machine())?.state !== "online";
  const remoteDir = signal<{ ok: boolean; path: string }>({ ok: false, path: "" });
  const provider = signal<ProviderId>(lastProvider());
  const busy = signal(false);
  // The CLIs the chosen machine has (all of them until it says), and whether it has said.
  const startable = () => PROVIDERS.filter((p) => installedOn(p.id, remote() ? machine() : undefined));
  const asking = () => remote() && clisOn(machine()) === undefined && !machineAway();
  const noAgents = () => !asking() && !startable().some((p) => p.id !== "shell");
  // A CLI the machine doesn't have gives way to one it does: the last used, else the first agent.
  effect(() => {
    const l = startable();
    if (!l.some((p) => p.id === provider())) provider.set(l.find((p) => p.id !== "shell")?.id ?? "shell");
  });
  // Closed (Cancel) while it starts: what it started then doesn't close a dialog opened since.
  let gone = false;
  cleanup(() => (gone = true));
  refreshProjects();
  const pickMachine = (slug: string) => {
    if (slug === machine()) return;
    machine.set(slug);
    remoteDir.set({ ok: false, path: "" });
    folder.set(isLocalSlug(slug) ? projects()[0]?.path ?? "" : "");
    loadMachineLists(slug);
    // Back to the last CLI used; the effect above moves off it if this machine lacks it.
    provider.set(lastProvider());
  };
  const ready = () => !busy() && !machineAway() && (remote() ? remoteDir().ok : !!folder());
  const create = async () => {
    if (!ready()) return;
    const path = remote() ? remoteDir().path : folder();
    // A coding agent: its start screen there. Nothing runs until its first message.
    if (provider() !== "shell") {
      lastProvider.set(provider());
      return startNewAgent({ path, machine: remote() ? machine() : undefined });
    }
    busy.set(true);
    // Cancel may close the dialog meanwhile: the agent still starts (or its failure is toasted).
    const a = await startIn(provider(), { path, name: path.split("/").pop() ?? path, machine: remote() ? machine() : undefined });
    if (gone) return;
    busy.set(false);
    if (a) setNewWorkspaceOpen(false);
  };
  return (
    <Dialog
      open={isNewWorkspaceOpen()}
      onOpenChange={(e) => setNewWorkspaceOpen(e.open)}
      accessibilityLabel="New workspace"
      animation="fade"
      backdropClass="bg-transparent"
      class={`m-auto w-[440px] max-w-full gap-5 p-5 ${dialogSurface()}`}
    >
      <Text role="header" class="text-[15px] font-semibold text-foreground">
        New Workspace
      </Text>
      <If when={remoteMachines().length > 0}>
        <View class="gap-2">
          <Text class="text-[12px] font-medium text-muted-foreground">Machine</Text>
          <View>
            <FieldSelect
              icon={remote() ? "globe" : "laptop"}
              label={machineName(machine())}
              a11y={`Machine: ${machineName(machine())}. Change`}
              items={() => [
                    { label: localName(), icon: "laptop" as const, checked: !remote(), onSelect: () => pickMachine("local") },
                    { type: "separator" as const },
                    ...[...remoteMachines()]
                      .sort((x, y) => Number(y.state === "online") - Number(x.state === "online"))
                      .map((m) => ({
                        label: m.state === "online" ? m.name : `${m.name} (${machineStateText(m)})`,
                        icon: "globe" as const,
                        checked: machine() === m.slug,
                        disabled: m.state !== "online",
                        onSelect: () => pickMachine(m.slug),
                      })),
              ]}
            />
          </View>
          <If when={machineAway()}>
            <Text class="text-[11px] text-destructive">{machineStuckText(machine()) ?? `${machineName(machine())} is offline.`}</Text>
          </If>
        </View>
      </If>
      <View class="gap-2">
        <Text class="text-[12px] font-medium text-muted-foreground">{remote() ? `Folder on ${machineName(machine())}` : "Folder"}</Text>
        <If
          when={remote()}
          else={
            <BaseButton
              onPress={async () => {
                const r = await chooseFolder();
                if (r?.path) folder.set(r.path);
              }}
              accessibilityLabel={folder() ? `Folder ${folder()}. Choose another` : "Choose a folder"}
              class="h-[34px] flex-row items-center gap-2 rounded-[8px] border border-input bg-field px-3 hover:bg-hover active:bg-pressed"
            >
              <Icon name="folder" size={15} tint={tint("muted-foreground")} />
              <Text class={`flex-1 text-[13px] ${folder() ? "text-foreground" : "text-faint"}`} style={{ numberOfLines: 1 }}>
                {folder() ? shortPath(folder()) : "Choose a folder…"}
              </Text>
              <Text class="text-[12px] text-muted-foreground">Choose…</Text>
            </BaseButton>
          }
        >
          <RemoteFolderPicker machine={machine()} value={folder()} onChange={(v) => folder.set(v)} onCheck={(ok, path) => remoteDir.set({ ok, path })} />
        </If>
      </View>
      <View class="gap-2">
        <Text class="text-[12px] font-medium text-muted-foreground">Start</Text>
        <FieldSelect
          glyph={provider()}
          label={PROVIDER_LABEL[provider()]}
          detail={asking() ? "Checking…" : undefined}
          a11y={`Start ${PROVIDER_LABEL[provider()]}. Change`}
          items={() => startable().map((p) => ({ label: p.label, glyph: p.id, checked: p.id === provider(), onSelect: () => provider.set(p.id) }))}
        />
        <If when={remote() && noAgents()}>
          <Text class="text-[11px] leading-[15px] text-muted-foreground">
            {`No Claude Code, Codex, Pi or Antigravity on ${machineName(machine())} yet: install one there${machineBySlug(machine())?.mac ? "" : ", for the account its daemon runs as"}. A terminal starts meanwhile.`}
          </Text>
        </If>
      </View>
      <View class="flex-row items-center justify-end gap-2">
        <Button label="Cancel" onPress={() => setNewWorkspaceOpen(false)} />
        <Button label={busy() ? "Starting…" : provider() === "shell" ? "Create" : "Continue"} variant="prominent" disabled={!ready()} onPress={() => void create()} />
      </View>
    </Dialog>
  );
}
