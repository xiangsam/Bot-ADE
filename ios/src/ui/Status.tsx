// How an agent stands, drawn: a dot, a turning ring at work, a still ring while what it started runs on, two
// bars at a usage limit, or nothing. What stands behind each is lib/status.ts's to say.
import { Canvas, createMotion, effect, View } from "nsh";
import type { Status } from "../lib/status";
import { reduced } from "./motion";
import { tint, type ColorRole } from "./theme";

/** Its mark; nothing for one at rest. */
export function StatusMark(props: { of: Status; size?: number }) {
  const size = () => props.size ?? 14;
  const c = () => tint(props.of.role);
  return (
    <>
      <If when={props.of.mark === "spin"}>
        <Spinner size={size()} role="info" />
      </If>
      <If when={props.of.mark === "dot"}>
        <View accessibilityElementsHidden style={{ width: size() * 0.7, height: size() * 0.7, borderRadius: size(), backgroundColor: c() }} />
      </If>
      <If when={props.of.mark === "ring"}>
        <View accessibilityElementsHidden style={{ width: size(), height: size(), borderRadius: size(), borderWidth: 1.6, borderColor: c(), alignItems: "center", justifyContent: "center" }}>
          <View style={{ width: size() * 0.3, height: size() * 0.3, borderRadius: size(), backgroundColor: c() }} />
        </View>
      </If>
      <If when={props.of.mark === "pause"}>
        <View accessibilityElementsHidden class="flex-row justify-center" style={{ width: size(), height: size() * 0.75, gap: size() * 0.22 }}>
          <View style={{ width: size() * 0.22, borderRadius: 1, backgroundColor: c() }} />
          <View style={{ width: size() * 0.22, borderRadius: 1, backgroundColor: c() }} />
        </View>
      </If>
    </>
  );
}

/** An indeterminate spinner: an arc turning on the UI thread. */
export function Spinner(props: { size?: number; role?: ColorRole }) {
  const m = createMotion();
  const size = () => props.size ?? 14;
  effect(() => {
    if (reduced()) m.reset();
    else m.play({ keyframes: { rotate: [0, 360] }, duration: 900, iterations: "infinite", easing: "linear" });
  });
  return (
    <View style={{ ...m.style, width: size(), height: size() }} accessibilityLabel="Working" role="progressbar">
      <Canvas
        style={{ width: size(), height: size(), pointerEvents: "none" }}
        draw={(c, { width }) => {
          const r = width / 2 - 1.2;
          c.lineWidth = 1.6;
          c.lineCap = "round";
          c.strokeStyle = tint("border");
          c.beginPath();
          c.arc(width / 2, width / 2, r, 0, Math.PI * 2);
          c.stroke();
          c.strokeStyle = tint(props.role ?? "muted-foreground");
          c.beginPath();
          c.arc(width / 2, width / 2, r, -Math.PI / 2, Math.PI * 0.25);
          c.stroke();
        }}
      />
    </View>
  );
}
