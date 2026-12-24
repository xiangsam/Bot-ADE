// A CLI's model as a pop-up of the models the CLI itself lists (Claude Code's aliases and your
// model picker, Codex's catalog, Pi's --list-models), with "Other…" for a name it doesn't list.
// New Agent, the empty window, Settings ▸ Agents and the chat's model menu all use it.
import { effect, signal, View } from "nsh";
import { Input } from "nsh/base";
import { PROVIDER_LABEL, type ProviderId } from "../lib/core";
import { machineLists, providerModels, refreshModels, type ModelList, type ModelChoice } from "../store";
import { modelLabel } from "../ui/Meter";
import { PickDown } from "../ui/PickMenu";
import { tr } from "../lib/i18n";

/** A CLI's models: this Mac's, or (`machine`) what that machine's CLI lists. */
const listOf = (p: ProviderId, machine?: string): ModelList | undefined => (machine && machine !== "local" ? machineLists(machine)?.models[p] : providerModels()[p]);
export const modelsOf = (p: ProviderId, machine?: string): ModelChoice[] => listOf(p, machine)?.models ?? [];

/** How a model reads: its name in the CLI's list, else a short form of its id. */
export function modelName(p: ProviderId, id: string | undefined, machine?: string): string | undefined {
  if (!id) return undefined;
  return modelsOf(p, machine).find((m) => m.id === id)?.label ?? modelLabel(id) ?? id;
}

/** Menu items: the CLI's default, its models (under their group's name, or in a submenu per
 * group when the list is long), and Other… when `other` is given. */
export function modelItems(p: ProviderId, value: string | undefined, pick: (v: string | undefined) => void, other?: () => void, machine?: string): any[] {
  const list = modelsOf(p, machine);
  const def = listOf(p, machine)?.default;
  const sep = { type: "separator" as const };
  const item = (m: ModelChoice) => ({ label: m.label, checked: value === m.id, onSelect: () => pick(m.id) });
  const groups = [...new Set(list.map((m) => m.group ?? ""))];
  // One list, its groups under their titles: a long one is filtered by typing (PickDown), never
  // split into submenus.
  const body: any[] = [];
  groups.forEach((g, i) => {
    if (i) body.push(sep);
    if (g && groups.length > 1) body.push({ label: g, disabled: true });
    body.push(...list.filter((m) => (m.group ?? "") === g).map(item));
  });
  const custom = !!value && !list.some((m) => m.id === value);
  return [
    { label: def ? tr("Default (%{name})", { name: modelName(p, def, machine) ?? def }) : tr("CLI default"), checked: !value, onSelect: () => pick(undefined) },
    ...(custom ? [{ label: modelName(p, value, machine) ?? value!, checked: true, onSelect: () => pick(value) }] : []),
    ...(body.length ? [sep, ...body] : []),
    ...(other ? [sep, { label: tr("Other…"), always: true, onSelect: other }] : []),
    // Edited a CLI's settings? Its list is cached a few minutes; this reads it now.
    sep,
    { label: tr("Refresh Model List"), always: true, onSelect: () => refreshModels(machine) },
  ];
}

/** The pull-down's label: the chosen model, else the default the CLI's config names. */
export function modelPickLabel(p: ProviderId, value: string | undefined, machine?: string): string {
  if (value) return modelName(p, value, machine) ?? value;
  const def = listOf(p, machine)?.default;
  return def ? `${modelName(p, def, machine)}` : tr("Default model");
}

/** The pop-up, with a field beside it for a name the list doesn't have. A typed name is kept on
 * Return or leaving the field, not per keystroke. */
export function ModelPicker(props: { provider: ProviderId; value?: string; onCommit: (v: string | undefined) => void; flush?: boolean; fieldClass?: string; machine?: string }) {
  const draft = signal(props.value ?? "");
  const other = signal(false);
  effect(() => draft.set(props.value ?? ""));
  // Another CLI: its own list, nothing typed open.
  effect(() => (props.provider, other.set(false)));
  const commit = () => {
    const v = draft().trim() || undefined;
    if (v !== props.value) props.onCommit(v);
  };
  // Nothing listed (the CLI isn't installed, or didn't answer): only the field.
  const field = () => other() || modelsOf(props.provider, props.machine).length === 0;
  return (
    <View class="flex-row items-center gap-1.5">
      <If when={field()}>
        <Input
          value={draft()}
          onChange={({ value }) => draft.set(value)}
          onSubmit={commit}
          onBlur={commit}
          autoFocus={other()}
          placeholder={props.provider === "pi" ? "provider/model" : "Model name"}
          accessibilityLabel={`${PROVIDER_LABEL[props.provider]} model name`}
          autoCorrect={false}
          autoCapitalize="none"
          class={props.fieldClass ?? "h-[26px] w-[180px] rounded-[6px] border border-input bg-field px-2 text-[12px] text-foreground focus:outline-2 focus:outline-ring"}
        />
      </If>
      <If when={modelsOf(props.provider, props.machine).length > 0}>
        <PickDown
          placement="bottom"
          flush={props.flush}
          label={modelPickLabel(props.provider, props.value, props.machine)}
          a11y={`${PROVIDER_LABEL[props.provider]} model: ${modelPickLabel(props.provider, props.value, props.machine)}. Change`}
          searchLabel={tr("Filter models")}
          items={() => modelItems(props.provider, props.value, (v) => (other.set(false), props.onCommit(v)), () => other.set(true), props.machine)}
        />
      </If>
    </View>
  );
}
