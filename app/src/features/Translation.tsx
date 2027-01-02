// Settings ▸ Translation: what translates, the language replies are read in and the one messages are
// sent in; and the two parts a composer shows of it (Composer.tsx, Shell.tsx).
import { computed, effect, signal, Text, untracked, View } from "nsh";
import { Menu } from "nsh/desktop";
import { core } from "../lib/core";
import { tr } from "../lib/i18n";
import { openSettings } from "../store";
import {
  type TranslateEngine, cancelOut, errorText, LANGUAGES, languageLabel, loadTranslate, outFailure, readLanguage, sendsTranslated, setSendsTranslated, setTranslate, setTranslateKey, translateKeys, translateSettings, translatingOut, waitsForFiles, writeLanguage,
} from "../translate";
import { Button, IconButton } from "../ui/Button";
import { Group, PaneHeader, Row } from "../ui/Form";
import { Icon } from "../ui/Icon";
import { PickDown, type PickItem } from "../ui/PickMenu";
import { PressToEdit } from "../ui/PressToEdit";
import { Spinner } from "../ui/Status";
import { tint } from "../ui/theme";
import { Toggle } from "../ui/Toggle";

const ENGINES: { id: TranslateEngine; label: string }[] = [
  { id: "openrouter", label: "OpenRouter" },
  { id: "server", label: "OpenAI-Compatible Server" },
  { id: "claude", label: "Claude Code" },
];

export function TranslationPane() {
  void loadTranslate();
  const conf = translateSettings;
  const engine = () => conf().engine;
  const engineLabel = () => (engine() ? tr(ENGINES.find((e) => e.id === engine())!.label) : tr("Off"));
  const keyed = () => engine() === "openrouter" || engine() === "server";
  const hasKey = () => keyed() && translateKeys()[engine() as "openrouter" | "server"];
  const model = () => (engine() && conf().models?.[engine()!]) || (engine() === "claude" ? "haiku" : "");
  const setModel = (m: string) => setTranslate({ models: { ...conf().models, [engine()!]: m.trim() || undefined } });

  // What the engine lists, asked again when the engine, its address or its key changes.
  const models = signal<string[]>([]);
  const listError = signal("");
  const asked = computed(() => `${engine() ?? ""} ${engine() === "server" ? (conf().url ?? "") : ""} ${hasKey()}`);
  let listed = "";
  effect(() => {
    const at = asked();
    const [e, url] = at.split(" ");
    // (The key alone changed: the list stays until the new one is here.)
    // A server's key is its own: whether this one has one is asked again.
    if (listed && listed !== `${e} ${url}`) untracked(() => void loadTranslate());
    if (listed !== `${e} ${url}`) models.set([]);
    listed = `${e} ${url}`;
    listError.set("");
    if (!e || (e === "server" && !url)) return;
    const mine = () => untracked(asked) === at;
    core.call<string[]>("translate.models").then(
      (l) => mine() && models.set(l ?? []),
      (x) => mine() && listError.set(errorText(x)),
    );
  });

  // One short sentence through the engine as set: a wrong key or model shows here, not in a chat.
  const trial = signal<{ busy?: true; text?: string; error?: string }>({});
  let tries = 0;
  const setup = computed(() => `${asked()} ${model()} ${readLanguage()}`);
  effect(() => {
    setup();
    tries++;
    trial.set({});
  });
  const tryIt = async () => {
    const to = readLanguage() === "English" ? "Simplified Chinese" : readLanguage();
    const n = ++tries;
    trial.set({ busy: true });
    // (The time in it: never the answer kept from an earlier try.)
    const at = new Date().toTimeString().slice(0, 8);
    await core.call<{ text: string }>("translate.text", { text: `The build passed at ${at}, and the tests are green.`, to }).then(
      (r) => n === tries && trial.set({ text: r.text }),
      (x) => n === tries && trial.set({ error: errorText(x) }),
    );
  };
  const pickLanguage = (value: string, set: (v: string) => void) =>
    LANGUAGES.map((l) => ({ label: l.label, checked: l.id === value, onSelect: () => set(l.id) }));

  return (
    <>
      <PaneHeader title={tr("Translation")} />
      {/* Said in the open, not in a tooltip: turning this on sends chat text somewhere new. */}
      <Text class="-mt-2 max-w-[560px] px-1 text-[12px] leading-[18px] text-muted-foreground">
        {tr("The text you translate goes to the engine you choose. Code in backticks or blocks and most file paths and links are taken out first; other code in a message is not. Translations are kept on this Mac.")}
      </Text>
      <Group title={tr("Engine")}>
        <Row label={tr("Translate with")} last={!engine()}>
          <PickDown
            flush
            label={engineLabel()}
            a11y={`${tr("Translate with")}: ${engineLabel()}`}
            items={() => [
                  { label: tr("Off"), checked: !engine(), onSelect: () => setTranslate({ engine: undefined }) },
                  { type: "separator" },
                  ...ENGINES.map((x) => ({ label: tr(x.label), checked: x.id === engine(), onSelect: () => setTranslate({ engine: x.id }) })),
            ]}
          />
        </Row>
        <If when={engine() === "server"}>
          <Row label={tr("Address")} help={tr("Up to /v1. A server that isn't on this Mac needs https://.")}>
            <PressToEdit whole value={conf().url ?? ""} placeholder="http://localhost:11434/v1" a11y={tr("Address")} onSave={(v) => setTranslate({ url: v.trim() || undefined })} />
          </Row>
        </If>
        <If when={keyed()}>
          <Row label={tr("API key")} help={tr("Kept in a file on this Mac that only you can read. It goes only to the server it was entered for.")}>
            <If
              when={hasKey()}
              else={<PressToEdit secret value="" placeholder={engine() === "server" ? tr("Only if the server asks for one") : "sk-or-…"} a11y={tr("API key")} onSave={(v) => v.trim() && void setTranslateKey(engine() as "openrouter" | "server", v)} />}
            >
              <Text class="text-[12px] text-muted-foreground">{tr("Saved")}</Text>
              <Button label={tr("Remove Key")} size="small" onPress={() => void setTranslateKey(engine() as "openrouter" | "server", "")} />
            </If>
          </Row>
        </If>
        <If when={engine()}>
          <Row label={tr("Model")} warn={listError() || undefined} help={engine() === "claude" ? tr("Starts Claude Code for each translation, so it takes longer than the others.") : undefined}>
            <If when={models().length > 0} else={<PressToEdit value={model()} placeholder={tr("The model's id")} a11y={tr("Model")} onSave={setModel} />}>
              {/* (Its chevron in line with the rows above, as PickDown's `flush`.) */}
              <View class="-mr-2">
              <PickDown
                align="end"
                placement="bottom"
                width={320}
                label={model() || tr("Choose a model")}
                a11y={`${tr("Model")}: ${model() || tr("Choose a model")}`}
                searchLabel={tr("Filter models")}
                items={() => [...models()].sort((a, b) => Number(b === model()) - Number(a === model())).map((m) => ({ label: m, checked: m === model(), onSelect: () => setModel(m) }))}
              />
              </View>
            </If>
          </Row>
          <Row label={tr("Try it")} detail={trial().text} warn={trial().error} last>
            <Button label={trial().busy ? tr("Translating…") : tr("Translate a Sentence")} size="small" disabled={trial().busy} onPress={() => void tryIt()} />
          </Row>
        </If>
      </Group>
      <If when={engine()}>
        <Group title={tr("Reading")}>
          <Row label={tr("Translate into")}>
            <PickDown flush label={languageLabel(readLanguage())} a11y={`${tr("Translate into")}: ${languageLabel(readLanguage())}`} items={() => pickLanguage(readLanguage(), (read) => setTranslate({ read }))} />
          </Row>
          <Row label={tr("Translate replies automatically")} help={tr("New replies, once they are finished. Off: press Translate under a reply or in an opened thought.")} last>
            <Toggle checked={!!conf().autoRead} onChange={(e) => setTranslate({ autoRead: e.checked ? Date.now() : undefined })} accessibilityLabel={tr("Translate replies automatically")} />
          </Row>
        </Group>
        <Group title={tr("Sending")}>
          <Row label={tr("Send in")} last>
            <PickDown flush label={languageLabel(writeLanguage())} a11y={`${tr("Send in")}: ${languageLabel(writeLanguage())}`} items={() => pickLanguage(writeLanguage(), (write) => setTranslate({ write }))} />
          </Row>
        </Group>
        {/* In the open: where it is turned on isn't here. */}
        <Text class="-mt-2 max-w-[560px] px-1 text-[12px] leading-[18px] text-muted-foreground">
          {tr("Turn it on in a chat, with the translate button under its message field: that chat's messages are then translated before they go. Your own words stay in the chat. Commands go as typed.")}
        </Text>
      </If>
    </>
  );
}

/** Over a composer's field: its message is being translated, or couldn't be and wasn't sent. */
export function SendingNote(props: { id: string; draft: string; onOriginal: () => void }) {
  const bad = () => outFailure(props.id, props.draft);
  return (
    <>
      <If when={translatingOut(props.id)}>
        <View class="flex-row items-center gap-1.5 px-3.5 pt-2.5" accessibilityLiveRegion="polite">
          <Spinner size={11} role="faint" />
          <Text class="text-[12px] text-muted-foreground">{waitsForFiles(props.id) ? "Waiting for the attached file…" : `Translating to ${languageLabel(translatingOut(props.id)!)}…`}</Text>
          <View class="flex-1" />
          <Button label="Cancel" size="small" onPress={() => cancelOut(props.id)} />
          <Button label="Send Original" size="small" onPress={props.onOriginal} />
        </View>
      </If>
      <If when={bad()}>
        <View class="flex-row items-center gap-2 px-3.5 pt-2.5" accessibilityLiveRegion="polite">
          <Icon name="warning" size={12} tint={tint("destructive")} />
          <Text class="min-w-0 flex-1 text-[12px] text-destructive" style={{ numberOfLines: 4 }}>{`Not sent. ${bad()!.failed}`}</Text>
          <If when={bad()!.setup}>
            <Button label="Settings" size="small" onPress={() => openSettings("translation")} />
          </If>
          <Button label="Send Original" size="small" onPress={props.onOriginal} />
        </View>
      </If>
    </>
  );
}

/** In a composer's footer: whether this session's messages are translated before they go. Off, one
 * press turns it on; on, the language they go in, and off again. */
export function SendsIn(props: { id: string; draft: string; short?: boolean; onChange: () => void }) {
  // (The button and the menu take each other's place, and the keys would go with the one that left: back to the field.)
  const turn = (on: boolean) => {
    setSendsTranslated(props.id, on);
    // The field's message on its way translated stays there instead. (New Agent: not one another screen sent.)
    if (!on) cancelOut(props.id, props.draft);
    const back = props.onChange;
    setTimeout(back, 0);
  };
  return (
    <If when={translateSettings().engine}>
      <If
        when={sendsTranslated(props.id)}
        else={<IconButton icon="translate" label="Translate My Messages" size="small" tone="muted" onPress={() => turn(true)} />}
      >
        <PickDown
          on
          keep
          icon="translate"
          align="end"
          label={props.short ? "" : languageLabel(writeLanguage())}
          a11y={`Sends in ${languageLabel(writeLanguage())}. Change`}
          tooltip={`Your messages in this chat are sent in ${languageLabel(writeLanguage())}`}
          items={() => [
            { label: "Send messages in", disabled: true },
            ...LANGUAGES.map((l) => ({ label: l.label, checked: l.id === writeLanguage(), onSelect: () => setTranslate({ write: l.id }) })),
            { label: "Stop Translating My Messages", always: true, onSelect: () => turn(false) },
          ]}
        />
      </If>
    </If>
  );
}
