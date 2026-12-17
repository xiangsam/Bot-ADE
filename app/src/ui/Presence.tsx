// Keeps a view mounted while it animates out, so it never just vanishes.
import { createMotion, effect, signal, View, type JSX } from "nsh";
import { dur, reduced, settle } from "./motion";

/** How many times a view began to animate out (tests: a card that only changes never leaves). */
export let presenceExits = 0;

export function Presence(props: { when: boolean; children: JSX.Element; rise?: number }) {
  const shown = signal(props.when);
  const rise = props.rise ?? 8;
  const m = createMotion(props.when && !reduced() ? { initial: { opacity: 0, translateY: rise } } : undefined);
  let first = true;
  effect(() => {
    const on = props.when;
    if (on) {
      shown.set(true);
      m.play({ keyframes: { opacity: [0, 1], translateY: [rise, 0] }, duration: reduced() ? 0 : dur.slow, easing: settle });
    } else if (!first && shown()) {
      presenceExits++;
      m.play({ keyframes: { opacity: [1, 0], translateY: [0, rise / 2] }, duration: reduced() ? 0 : dur.fast, easing: "easeIn" }).then(() => {
        if (!props.when) shown.set(false);
      });
    }
    first = false;
  });
  return (
    <If when={shown()}>
      <View style={m.style}>{props.children}</View>
    </If>
  );
}
