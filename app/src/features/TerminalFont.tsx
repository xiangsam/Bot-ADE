// Settings ▸ Appearance: the terminal's font and size, with a line drawn in them.
import { signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { monoFonts, refreshMonoFonts, setSetting, settings, terminalFontFamily, terminalFontSize } from "../store";
import { Row } from "../ui/Form";
import { PickDown, type PickItem } from "../ui/PickMenu";
import { tint } from "../ui/theme";
import { tr } from "../lib/i18n";

const SYSTEM = "SF Mono";
export const TERMINAL_SIZES = [10, 11, 12, 13, 14, 15, 16, 18, 20];

/** The font menu: the system's, the monospaced ones installed here, the one typed in if it isn't
 * among them, then Other… for any other name. */
export function terminalFontItems(installed: readonly string[], current: string | undefined, other: () => void): PickItem[] {
  const set = (f: string | undefined) => setSetting("terminalFontFamily", f);
  const listed = [...installed];
  if (current && !listed.includes(current)) listed.push(current);
  return [
    { label: tr("System (%{font})", { font: SYSTEM }), checked: !current, onSelect: () => set(undefined) },
    ...(listed.length ? [{ type: "separator" as const }] : []),
    ...listed.map((f) => ({ label: f, checked: current === f, onSelect: () => set(f) })),
    { type: "separator" as const },
    { label: tr("Other…"), onSelect: other },
  ];
}

export function TerminalFontRows() {
  void refreshMonoFonts();
  const typing = signal(false);
  const draft = signal("");
  const commit = () => {
    typing.set(false);
    // Left empty: the font stays as it was.
    const v = draft().trim();
    if (v) setSetting("terminalFontFamily", v);
  };
  const size = () => terminalFontSize();
  return (
    <>
      <Row label={tr("Font")}>
        <If
          when={typing()}
          else={
            <PickDown
              keep
              label={terminalFontFamily() ?? SYSTEM}
              a11y={tr("Terminal font: %{font}. Change", { font: terminalFontFamily() ?? SYSTEM })}
              placement="bottom"
              align="end"
              items={() => terminalFontItems(monoFonts(), terminalFontFamily(), () => (draft.set(""), typing.set(true)))}
            />
          }
        >
          <Input
            value={draft()}
            onChange={({ value }) => draft.set(value)}
            onSubmit={commit}
            onBlur={commit}
            autoFocus
            placeholder={terminalFontFamily() ?? tr("Font name")}
            accessibilityLabel={tr("Terminal font name")}
            autoCorrect={false}
            autoCapitalize="none"
            class="h-[26px] w-[180px] rounded-[6px] border border-input bg-field px-2 text-[12px] text-foreground focus:outline-2 focus:outline-ring"
          />
        </If>
      </Row>
      <Row label={tr("Size")}>
        <PickDown
          keep
          label={`${size()} pt`}
          a11y={tr("Terminal font size")}
          placement="bottom"
          align="end"
          items={() => TERMINAL_SIZES.map((s) => ({ label: `${s} pt`, checked: s === size(), onSelect: () => setSetting("terminalFont", s === 12 ? undefined : s) }))}
        />
      </Row>
      {/* The terminal's own ground and font: what a CLI's screen will look like. */}
      <View class="mx-3.5 my-2.5 rounded-[8px] bg-terminal px-3 py-2" accessibilityLabel={tr("Terminal font preview")}>
        <Text class={terminalFontFamily() ? "" : "font-mono"} style={{ ...(terminalFontFamily() ? { fontFamily: terminalFontFamily() } : {}), fontSize: size(), color: tint("terminal-foreground") }}>
          {"❯ npm test  0O 1lI  {}[]  中文对齐  ──────"}
        </Text>
      </View>
    </>
  );
}
