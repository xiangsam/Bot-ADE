// A text that is a field when pressed: a native field scrolled into view draws its text late, so
// until pressed it is a label. Saved a moment after typing stops, on Return or on leaving it.
import { cleanup, signal, Text, untracked, View } from "nsh";
import { Input } from "nsh/base";

export const FIELD = "h-[24px] w-[280px] rounded-[6px] border border-input bg-field px-2 text-[12px] text-foreground";

/** `whole`: saved only when done, never halfway (an address, a key). `secret`: that, typed as dots. */
export function PressToEdit(props: { value: string; placeholder?: string; a11y: string; secret?: boolean; whole?: boolean; /** Typed in at once: a thing just made. */ start?: boolean; onSave: (v: string) => void }) {
  const draft = signal<string | null>(null);
  const editing = signal(!!untracked(() => props.start));
  const text = () => draft() ?? props.value;
  let t: ReturnType<typeof setTimeout> | undefined;
  const save = () => {
    clearTimeout(t);
    const v = draft();
    if (v === null) return;
    draft.set(null);
    props.onSave(v);
  };
  cleanup(save);
  const done = () => {
    save();
    editing.set(false);
  };
  return (
    <If
      when={editing()}
      else={
        <View role="button" focusable onPress={() => editing.set(true)} accessibilityLabel={props.a11y} accessibilityValue={{ text: text() }} class={`${FIELD} justify-center focus-visible:outline-2 focus-visible:outline-ring`}>
          <Text class={`text-[12px] ${text() ? "text-foreground" : "text-faint"}`} style={{ numberOfLines: 1 }}>
            {text() || props.placeholder || ""}
          </Text>
        </View>
      }
    >
      <Input
        value={text()}
        autoFocus
        masked={props.secret}
        placeholder={props.placeholder}
        onChange={({ value }) => {
          draft.set(value);
          clearTimeout(t);
          if (!props.secret && !props.whole) t = setTimeout(save, 600);
        }}
        onBlur={done}
        onSubmit={done}
        accessibilityLabel={props.a11y}
        class={`${FIELD} focus:outline-2 focus:outline-ring`}
      />
    </If>
  );
}
