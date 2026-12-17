// ADE's one switch: AppKit's small switch (a 26×15 pt pill, the accent fill when on, a white thumb
// with a soft shadow). nsh's base Switch gives the behavior and leaves the look to us.
import { Switch } from "nsh/base";

export function Toggle(props: { checked: boolean; onChange: (e: { checked: boolean }) => void; accessibilityLabel: string; disabled?: boolean }) {
  return (
    <Switch
      checked={props.checked}
      onChange={props.onChange}
      disabled={props.disabled}
      accessibilityLabel={props.accessibilityLabel}
      hitSlop={6}
      class="focus-visible:outline-2 focus-visible:outline-ring rounded-full"
      trackClass="h-[15px] w-[26px] rounded-full bg-well border border-input p-[1px] checked:bg-primary checked:border-transparent disabled:opacity-50 transition-colors"
      thumbClass="h-[11px] w-[11px] rounded-full bg-white shadow-[0_0.5px_1.5px_rgba(0,0,0,0.3)] checked:translate-x-[11px] transition-transform"
    />
  );
}
