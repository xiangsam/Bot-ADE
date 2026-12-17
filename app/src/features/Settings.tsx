// Settings (⌘,): a window of its own, as System Settings is: a source list of five panes on the
// left, grouped inset forms on the right. Each change is kept at once (no Apply button).
import { cleanup, effect, keymap, Scroll, signal, Text, View, type JSX } from "nsh";
import { Button as BaseButton, Input } from "nsh/base";
import { Menu } from "nsh/desktop";
import { PROVIDER_LABEL, type ProviderId } from "../lib/core";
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
  revealInFinder,
  setSetting,
  branchPrefix,
  setSettingsPane,
  settings,
  settingsWindow,
  toast,
  type ChatTextSize,
  type SettingsPane,
} from "../store";
import { Button } from "../ui/Button";
import { Icon, ProviderGlyph, type IconName } from "../ui/Icon";
import { PullDown } from "../ui/PullDown";
import { Segmented } from "../ui/Segmented";
import { Toggle } from "../ui/Toggle";
import { cleanUpNow } from "./actions";
import { COMMANDS, conflictsOf, keyLabel, keyOf, keystrokeOf, takenBy, recordingKey, resetKeys, setKey, type Command } from "../lib/commands";
import { tint } from "../ui/theme";

const PANES: { id: SettingsPane; label: string; icon: IconName }[] = [
  { id: "general", label: "General", icon: "gear" },
  { id: "agents", label: "Agents", icon: "sparkle" },
  { id: "notifications", label: "Notifications", icon: "bell" },
  { id: "appearance", label: "Appearance", icon: "contrast" },
  { id: "shortcuts", label: "Shortcuts", icon: "command" },
  { id: "advanced", label: "Advanced", icon: "tool" },
];
const AGENT_CLIS: ProviderId[] = ["claude", "codex", "pi"];

export function SettingsView() {
  const pane = () => settingsWindow().pane;
  return (
    <View class="flex-1 flex-row bg-background">
      {/* The source list. */}
      <View class="w-[180px] gap-[2px] border-r border-line bg-sidebar px-2.5 pt-[46px]" role="tablist" accessibilityLabel="Settings">
        <Each of={PANES} key={(p) => p.id}>
          {(p) => (
            <BaseButton
              role="tab"
              accessibilityLabel={p().label}
              accessibilityState={{ selected: pane() === p().id }}
              onPress={() => setSettingsPane(p().id)}
              class={`h-[28px] flex-row items-center gap-2 rounded-[6px] px-2 focus-visible:outline-2 focus-visible:outline-ring ${pane() === p().id ? "bg-selection" : "hover:bg-hover"}`}
            >
              <Icon name={p().icon} size={14} tint={tint(pane() === p().id ? "foreground" : "muted-foreground")} />
              <Text class="text-[13px] text-foreground">{p().label}</Text>
            </BaseButton>
          )}
        </Each>
      </View>
      <Scroll class="flex-1" contentClass="gap-5 px-7 pt-[46px] pb-7">
        <Text class="text-[17px] font-semibold text-foreground">{PANES.find((p) => p.id === pane())?.label ?? ""}</Text>
        <If when={pane() === "general"}>
          <General />
        </If>
        <If when={pane() === "agents"}>
          <Agents />
        </If>
        <If when={pane() === "notifications"}>
          <Notifications />
        </If>
        <If when={pane() === "appearance"}>
          <Appearance />
        </If>
        <If when={pane() === "shortcuts"}>
          <ShortcutsPane />
        </If>
        <If when={pane() === "advanced"}>
          <Advanced />
        </If>
      </Scroll>
      {/* The hidden title bar's strip moves the window, over both columns. */}
      <View class="absolute left-0 right-0 top-0 h-[40px]" desktop={{ windowDrag: true }} />
    </View>
  );
}

/** A grouped inset form: rows on a card, hairlines between them, an optional footnote below. */
function Group(props: { title?: string; footnote?: string; children: JSX.Element }) {
  return (
    <View class="gap-1.5">
      <If when={props.title}>
        <Text class="px-1 text-[12px] font-semibold text-muted-foreground">{props.title}</Text>
      </If>
      <View class="overflow-hidden rounded-[10px] border border-line bg-card">{props.children}</View>
      <If when={props.footnote}>
        <Text class="px-1 text-[11px] leading-[15px] text-muted-foreground">{props.footnote}</Text>
      </If>
    </View>
  );
}

/** One row: the label on the left, its control on the right. */
function Row(props: { label: string; detail?: string; warn?: string; last?: boolean; disabled?: boolean; children: JSX.Element }) {
  return (
    <View class={`min-h-[40px] flex-row items-center gap-3 px-3.5 py-1.5 ${props.last ? "" : "border-b border-line"}`}>
      {/* A disabled row greys as a whole, as macOS settings do. */}
      <View class={`flex-1 gap-0.5 ${props.disabled ? "opacity-50" : ""}`}>
        <Text class="text-[13px] text-foreground">{props.label}</Text>
        <If when={props.detail}>
          <Text class="text-[11px] text-muted-foreground" style={{ numberOfLines: 2 }}>
            {props.detail}
          </Text>
        </If>
        <If when={props.warn}>
          <Text class="text-[11px] text-destructive" style={{ numberOfLines: 2 }}>
            {props.warn}
          </Text>
        </If>
      </View>
      {props.children}
    </View>
  );
}

/** A pop-up button's menu of choices, the current one checked. */
function popUp<T extends string>(e: any, options: { value: T; label: string }[], value: T, onChange: (v: T) => void) {
  Menu.popup(
    options.map((o) => ({
      label: o.label,
      checked: o.value === value,
      onSelect: () => onChange(o.value),
    })),
    e?.pagePosition,
  );
}

function General() {
  const editors = () => installedApps().editors;
  const editor = () => settings().editor ?? "";
  const provider = () => settings().defaultProvider ?? "claude";
  return (
    <>
      <Group footnote="New Agent starts with this one, then remembers the last one you used.">
        <Row label="Default agent" last>
          <PullDown
            flush
            label={PROVIDER_LABEL[provider()]}
            glyph={provider()}
            a11y="Default agent"
            onPress={(e) =>
              popUp(
                e,
                (["claude", "codex", "pi", "shell"] as ProviderId[]).map((p) => ({ value: p, label: PROVIDER_LABEL[p] })),
                provider(),
                (v) => setSetting("defaultProvider", v),
              )
            }
          />
        </Row>
      </Group>
      <Group footnote={`File links in replies and the command palette's files open here, at the line when there is one.`}>
        <Row label="Open files in" last>
          <PullDown
            flush
            label={editor() || (editors()[0] ? `Automatic (${editors()[0]})` : "Automatic")}
            a11y="Open files in"
            onPress={(e) =>
              popUp(e, [{ value: "", label: "Automatic" }, ...editors().map((n) => ({ value: n, label: n }))], editor(), (v) =>
                setSetting("editor", v || undefined),
              )
            }
          />
        </Row>
      </Group>
      <Worktrees />
    </>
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
      <View class="flex-row items-center gap-3">
        <Text class="flex-1 px-1 text-[12px] text-muted-foreground">Click a shortcut, then press the new keys. Esc cancels; ⌫ clears it.</Text>
        <If when={!!settings().keys}>
          <Button label="Restore Defaults" size="small" onPress={resetKeys} />
        </If>
      </View>
      <Each of={groups} key={(g) => g.title}>
        {(g) => (
          <Group title={g().title}>
            <Each of={g().list} key={(c) => c.id}>
              {(c, i) => (
                <Row
                  label={c().label}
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
  return owner ? `${keymap.label(k)} is taken by ${owner}: choose another.` : undefined;
}

/** "Command palette uses it too: only one of them runs." */
function clashText(id: string): string | undefined {
  const others = conflictsOf(id).map((x, i) => (i ? x.label.toLowerCase() : x.label));
  if (!others.length) return undefined;
  const names = others.length < 2 ? others[0] : `${others.slice(0, -1).join(", ")} and ${others[others.length - 1]}`;
  return `${names} ${others.length < 2 ? "uses" : "use"} it too: only one of them runs.`;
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
      accessibilityLabel={`${props.command.label}: ${props.recording ? "type the new shortcut" : keyLabel(props.command.id) || "none"}`}
      accessibilityHint="Press to change"
      onPress={() => {
        props.onRecord(!props.recording);
        ref?.focus?.();
      }}
      onBlur={() => props.recording && props.onRecord(false)}
      // One row at a time back to its own default, as System Settings does.
      onContextMenu={(e) =>
        Menu.popup(
          [{ label: "Restore Default", disabled: keyOf(props.command.id) === props.command.key, onSelect: () => setKey(props.command.id, undefined) }],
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
          props.onRefuse(`${keymap.label(k)} is taken by ${owner}. Choose another.`);
          return props.onRecord(false);
        }
        setKey(props.command.id, k);
        props.onRecord(false);
      }}
      class={`h-[24px] w-[108px] flex-row items-center justify-center rounded-[6px] border px-2 focus-visible:outline-2 focus-visible:outline-ring ${props.recording ? "border-ring bg-field" : "border-transparent hover:bg-hover"}`}
    >
      <Text class={`text-[12px] ${props.recording || keyLabel(props.command.id) ? "text-muted-foreground" : "text-faint"}`} style={{ numberOfLines: 1 }}>
        {props.recording ? "Type shortcut…" : keyLabel(props.command.id) || "None"}
      </Text>
    </View>
  );
}

const UNUSED_DAYS = [0, 3, 7, 30];
const unusedText = (d: number) => (d ? `After ${d} days` : "Never");

/** Automatic cleanup: both off until turned on. */
function Worktrees() {
  const c = () => settings().cleanup ?? {};
  return (
    <>
    <Group title="Worktrees">
      <Row
        last
        label="Branch prefix"
        detail={`New branches are named like ${branchPrefix()}fix-login.${branchPrefix() && !/[\/-]$/.test(branchPrefix()) ? " End it with / to keep them in a folder." : ""}`}
        warn={typeof settings().branchPrefix === "string" && branchPrefix() !== settings().branchPrefix!.trim() ? "Only letters, digits and . _ - / work here, so ade/ is used." : undefined}
      >
        <Input
          value={settings().branchPrefix ?? "ade/"}
          onChange={({ value }) => setSetting("branchPrefix", value)}
          placeholder="None"
          accessibilityLabel="Branch prefix"
          autoCorrect={false}
          autoCapitalize="none"
          class="h-[24px] w-[108px] rounded-[6px] border border-input bg-field px-2 text-[12px] text-foreground focus:outline-2 focus:outline-ring"
        />
      </Row>
    </Group>
    <Group footnote="Only worktrees ADE made. Never one an agent is working in, or one with uncommitted changes, unpushed commits or ignored files of its own (a local .env). Branches are kept.">
      <Row label="Clean up after merged pull requests" detail="Once its agents are idle, archives them and removes the worktree.">
        <Toggle
          checked={!!c().merged}
          onChange={(e) => setSetting("cleanup", { ...c(), merged: e.checked })}
          accessibilityLabel="Clean up worktrees whose pull request is merged"
        />
      </Row>
      <Row label="Remove unused worktrees" detail="Worktrees with no open agent for this long.">
        <PullDown
          flush
          label={unusedText(c().unusedDays ?? 0)}
          a11y="Remove unused worktrees"
          onPress={(e) =>
            popUp(
              e,
              UNUSED_DAYS.map((d) => ({ value: String(d), label: unusedText(d) })),
              String(c().unusedDays ?? 0),
              (v) => setSetting("cleanup", { ...c(), unusedDays: Number(v) || undefined }),
            )
          }
        />
      </Row>
      <Row
        label="Check now"
        detail={
          c().unusedDays
            ? "Checks for merged and unused worktrees now, and lists them before removing any."
            : "Checks for merged worktrees, and ones unused for 7 days, now. Lists them before removing any."
        }
        last
      >
        <Button label="Clean Up Now…" size="small" onPress={() => void cleanUpNow(c().unusedDays || 7)} />
      </Row>
    </Group>
    </>
  );
}

function Agents() {
  void refreshWelcome();
  return (
    <>
      <Text class="px-1 text-[12px] text-muted-foreground">
        What New Agent starts each CLI with. A model is named as the CLI names it; left empty, the CLI uses its own default.
      </Text>
      <Each of={AGENT_CLIS} key={(p) => p}>
        {(p) => {
          const launch = () => settings().launch?.[p()] ?? {};
          const set = (patch: { model?: string; mode?: string }) =>
            setSetting("launch", {
              ...settings().launch,
              [p()]: { ...launch(), ...patch },
            });
          const modes = () => providerModes()[p()];
          const modeLabel = () => modes()?.options.find((o) => o.id === launch().mode)?.label ?? "CLI default";
          return (
            <View class="gap-1.5">
              <View class="flex-row items-center gap-1.5 px-1">
                <ProviderGlyph provider={p()} size={13} active />
                <Text class="text-[12px] font-semibold text-muted-foreground">{PROVIDER_LABEL[p()]}</Text>
                <Text class="text-[12px] text-faint">{installNote(p())}</Text>
              </View>
              <View class="overflow-hidden rounded-[10px] border border-line bg-card">
                <Row label="Model">
                  <ModelField provider={p()} value={launch().model} onCommit={(model) => set({ model })} />
                </Row>
                <Row label={modes()?.label ?? "Mode"} last>
                  <PullDown
            flush
                    label={modeLabel()}
                    a11y={`${PROVIDER_LABEL[p()]} default ${modes()?.label ?? "mode"}`}
                    onPress={(e) =>
                      popUp(
                        e,
                        [
                          { value: "", label: "CLI default" },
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
              </View>
            </View>
          );
        }}
      </Each>
    </>
  );
}

/** "2.1.351", "Not installed", or nothing before the core has looked. */
function installNote(id: ProviderId): string {
  const c = installedClis()?.find((x) => x.id === id);
  if (!c) return "";
  return c.path ? (c.version ?? "Installed") : "Not installed";
}

const CLAUDE_MODELS = [
  { value: "opus", label: "Opus" },
  { value: "sonnet", label: "Sonnet" },
  { value: "haiku", label: "Haiku" },
];

/** A CLI's default model. Claude's is a pop-up of its aliases with "Other…" for any name; the
 * others are a field. A typed name is kept on Return or leaving the field, not per keystroke. */
function ModelField(props: { provider: ProviderId; value?: string; onCommit: (v: string | undefined) => void }) {
  const draft = signal(props.value ?? "");
  const other = signal(false);
  effect(() => draft.set(props.value ?? ""));
  const commit = () => {
    const v = draft().trim() || undefined;
    if (v !== props.value) props.onCommit(v);
  };
  const field = () => (
    <Input
      value={draft()}
      onChange={({ value }) => draft.set(value)}
      onSubmit={commit}
      onBlur={commit}
      autoFocus={other()}
      placeholder={props.provider === "claude" ? "Model name" : "CLI default"}
      accessibilityLabel={`${PROVIDER_LABEL[props.provider]} default model`}
      class="h-[24px] w-[160px] rounded-[6px] border border-input bg-background px-2 text-right text-[12px] text-foreground focus:outline-2 focus:outline-ring"
    />
  );
  if (props.provider !== "claude") return field();
  const alias = () => CLAUDE_MODELS.find((m) => m.value === props.value);
  const custom = () => other() || (!!props.value && !alias());
  return (
    <View class="flex-row items-center gap-1.5">
      <If when={custom()}>{field()}</If>
      <PullDown
        flush
        label={alias()?.label ?? (custom() ? "Other" : "CLI default")}
        a11y="Claude Code default model"
        onPress={(e) =>
          Menu.popup(
            [
              { label: "CLI default", checked: !props.value && !other(), onSelect: () => (other.set(false), props.onCommit(undefined)) },
              { type: "separator" as const },
              ...CLAUDE_MODELS.map((m) => ({ label: m.label, checked: props.value === m.value, onSelect: () => (other.set(false), props.onCommit(m.value)) })),
              { type: "separator" as const },
              { label: "Other…", checked: custom(), onSelect: () => other.set(true) },
            ],
            e?.pagePosition,
          )
        }
      />
    </View>
  );
}

function Notifications() {
  const n = () => settings().notify ?? {};
  const toggle = (k: "needs" | "done" | "error" | "badge" | "sound") => (e: { checked: boolean }) => setSetting("notify", { ...n(), [k]: e.checked });
  return (
    <>
      <Group
        title="Notify me when an agent"
        footnote="Not while you're looking at that agent. macOS asks once for permission."
      >
        <Row label="Needs you" detail="A question, a permission or a plan to approve.">
          <Toggle checked={notifyOn("needs")} onChange={toggle("needs")} accessibilityLabel="Notify when an agent needs you" />
        </Row>
        <Row label="Finishes">
          <Toggle checked={notifyOn("done")} onChange={toggle("done")} accessibilityLabel="Notify when an agent finishes" />
        </Row>
        <Row label="Stops with an error" last>
          <Toggle checked={notifyOn("error")} onChange={toggle("error")} accessibilityLabel="Notify when an agent stops with an error" />
        </Row>
      </Group>
      <Group>
        <Row label="Play a sound" detail="Uses the sound macOS plays for notifications." disabled={!notifyOn("needs") && !notifyOn("done") && !notifyOn("error")}>
          <Toggle
            checked={notifyOn("sound")}
            disabled={!notifyOn("needs") && !notifyOn("done") && !notifyOn("error")}
            onChange={toggle("sound")}
            accessibilityLabel="Play a sound with notifications"
          />
        </Row>
        <Row label="Badge on the Dock icon" detail="Agents that need you or have something to review." last>
          <Toggle checked={notifyOn("badge")} onChange={toggle("badge")} accessibilityLabel="Badge on the Dock icon" />
        </Row>
      </Group>
    </>
  );
}

function Appearance() {
  const size = () => settings().chatText ?? "default";
  const font = () => settings().terminalFont ?? 12;
  return (
    <Group>
      <Row label="Appearance">
        <Segmented<"system" | "light" | "dark">
          label="Appearance"
          value={settings().theme ?? "system"}
          onChange={(v) => setSetting("theme", v === "system" ? undefined : v)}
          options={[
            { value: "system", label: "System" },
            { value: "light", label: "Light" },
            { value: "dark", label: "Dark" },
          ]}
        />
      </Row>
      <Row label="Chat text">
        <Segmented<ChatTextSize>
          label="Chat text size"
          value={size()}
          onChange={(v) => setSetting("chatText", v === "default" ? undefined : v)}
          options={[
            { value: "small", label: "Small" },
            { value: "default", label: "Default" },
            { value: "large", label: "Large" },
          ]}
        />
      </Row>
      <Row label="Terminal font size" last>
        <PullDown
            flush
          label={`${font()} pt`}
          a11y="Terminal font size"
          onPress={(e) =>
            popUp(
              e,
              [11, 12, 13, 14, 15, 16].map((s) => ({
                value: String(s),
                label: `${s} pt`,
              })),
              String(font()),
              (v) => setSetting("terminalFont", Number(v) === 12 ? undefined : Number(v)),
            )
          }
        />
      </Row>
    </Group>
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
      <Group title="ADE">
        <Row label="Data folder" detail={info() ? shortPath(info()!.home) : "…"}>
          <Button label="Show in Finder" size="small" disabled={!info()} onPress={() => info() && revealInFinder(info()!.home)} />
        </Row>
        <Row label="Logs" detail={logsPath() ? shortPath(logsPath()!) : "…"} last>
          <Button label="Show in Finder" size="small" disabled={!logsPath()} onPress={() => logsPath() && revealInFinder(logsPath()!)} />
        </Row>
      </Group>
      <Group title="herdr-core" footnote="Every agent is a real CLI in a herdr-core terminal; ADE is a view of it.">
        <Row label="Status" last>
          <View class="flex-row items-center gap-1.5">
            <View class={`h-[7px] w-[7px] rounded-full ${c().connected ? "bg-success" : "bg-destructive"}`} />
            <Text class="text-[12px] text-muted-foreground">
              {c().connected ? `Connected${c().hc ? ` · ${c().hc}` : ""}` : (c().error ?? "Not connected")}
            </Text>
          </View>
        </Row>
      </Group>
      <Group footnote="Images from transcripts; made again when needed. Those on screen are kept.">
        <Row
          label="Image cache"
          detail={info() ? `${info()!.imageCount} image${info()!.imageCount === 1 ? "" : "s"} · ${formatBytes(info()!.imageBytes)}` : "…"}
          last
        >
          <Button
            label="Clear"
            size="small"
            disabled={!info()?.imageCount}
            onPress={() =>
              core.call("images.clear").then(
                () => {
                  toast("Image cache cleared");
                  void load();
                },
                () => toast("Couldn't clear the image cache", "error"),
              )
            }
          />
        </Row>
      </Group>
    </>
  );
}
