// A line under the reply in which Shepherd wrote something down about the user, or forgot it: what, and Undo.
import { computed, Text, untracked, View } from "nsh";
import type { Kept } from "../lib/kept";
import { tr } from "../lib/i18n";
import { memoryChanges, refreshMemory, undoMemory } from "../store";
import { Icon } from "../ui/Icon";
import { tint } from "../ui/theme";
import { tip } from "../ui/Tip";

export function KeptLine(props: { kept: Kept }) {
  untracked(() => memoryChanges() === null && void refreshMemory());
  // (Off the list after a hundred more: too old to undo.)
  const now = computed(() => memoryChanges()?.find((c) => c.id === props.kept.id));
  const forgot = () => props.kept.text === undefined;
  const text = () => props.kept.text ?? props.kept.old ?? "";
  const undone = () => !!now()?.undone;
  // Undone: what holds now. (Forgotten or replaced: the old one is kept; added: it isn't remembered.)
  const head = () => tr(undone() ? (props.kept.old ? "Kept" : "Not remembered") : forgot() ? "Forgot" : "Remembered");
  const says = () => (undone() ? (props.kept.old ?? text()) : text());
  const was = () => (!undone() && !forgot() && props.kept.old ? tr("was: %{text}", { text: props.kept.old }) : "");
  return (
    <View class="min-h-[26px] flex-row items-start gap-2 py-1" accessibilityLabel={`${head()}: ${says()}${was() ? ` (${was()})` : ""}`} tooltip={tip([says(), was()].filter(Boolean).join("\n"))}>
      <View class="mt-[2px]"><Icon name="doc" size={12} tint={tint("faint")} /></View>
      <Text class={`min-w-0 shrink text-[12px] leading-[17px] ${undone() ? "text-faint" : "text-muted-foreground"}`} style={{ numberOfLines: 2 }}>
        <Text class="font-medium">{head()}</Text>
        {` · ${says()}`}
        <If when={was()}><Text class="text-faint">{` (${was()})`}</Text></If>
      </Text>
      <If when={now() && !undone()}>
        <View role="button" focusable accessibilityLabel={`${tr("Undo")}: ${text()}`} onPress={() => void undoMemory(props.kept.id)} class="shrink-0 rounded-[5px] px-1.5 hover:bg-hover active:bg-pressed focus-visible:outline-2 focus-visible:outline-ring">
          <Text class="text-[12px] leading-[17px] font-medium text-primary">{tr("Undo")}</Text>
        </View>
      </If>
    </View>
  );
}
