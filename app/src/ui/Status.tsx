// How an agent stands, drawn (lib/status.ts says it): a dot, the sign at a row's end, a capsule, and the
// spinner.
import { Canvas, computed, createMotion, effect, Text, View } from "nsh";
import { tr } from "../lib/i18n";
import type { Status } from "../lib/status";
import { Icon } from "./Icon";
import { reduced } from "./motion";
import { tint, type ColorRole } from "./theme";

/** A still ring with a dot in it: its turn is over, what it started runs on. Not the spinner, which moves,
 * nor a full dot, which asks for a look. */
function Ring(props: { size: number }) {
  const dot = () => Math.max(2, Math.round(props.size / 3));
  return (
    <View class="items-center justify-center rounded-full border-info" style={{ width: props.size, height: props.size, borderWidth: 1.25 }}>
      <View class="rounded-full bg-info" style={{ width: dot(), height: dot() }} />
    </View>
  );
}

/** How an agent stands, as a dot (lib/status.ts): it breathes while at work and is still otherwise; hollow, it
 * has nothing to say. */
export function StatusDot(props: { status: Status; size?: number }) {
  const m = createMotion();
  const size = () => props.size ?? 8;
  // A computed: callers pass an agent's status, read on each of its updates; the breathing restarts
  // (a blink) only when it starts or stops.
  const live = computed(() => props.status.mark === "spin");
  effect(() => {
    if (live() && !reduced()) {
      m.play({ keyframes: { opacity: [1, 0.45, 1] }, duration: 1600, iterations: "infinite", easing: "easeInOut" });
    } else {
      m.reset();
    }
  });
  const hollow = () => props.status.mark === "none" || props.status.mark === "pause";
  return (
    <If
      when={props.status.mark === "ring"}
      else={
        <View
          accessibilityElementsHidden
          style={{
            ...m.style,
            width: size(),
            height: size(),
            borderRadius: size() / 2,
            backgroundColor: hollow() ? "transparent" : tint(props.status.role),
            borderWidth: hollow() ? 1.25 : 0,
            borderColor: tint(props.status.role),
          }}
        />
      }
    >
      <Ring size={size()} />
    </If>
  );
}

/** The sign at a row's end: what waits for the user, or how the work stands; none for one at rest. */
export function StatusMark(props: { status: Status; size?: number }) {
  const mark = () => props.status.mark;
  return (
    <>
      <If when={mark() === "dot"}>
        <View class="h-[7px] w-[7px] rounded-full" style={{ backgroundColor: tint(props.status.role) }} />
      </If>
      <If when={mark() === "spin"}>
        <Spinner size={props.size ?? 11} role="faint" />
      </If>
      <If when={mark() === "ring"}>
        <Ring size={props.size ?? 10} />
      </If>
      <If when={mark() === "pause"}>
        <Icon name="clock" size={props.size ?? 11} tint={tint("faint")} />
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

/** A small capsule with the sign and its words: the agent's status in a header. */
export function StatePill(props: { status: Status }) {
  return (
    <View class="h-[22px] flex-row items-center gap-1.5 rounded-full bg-selection px-2.5">
      <StatusDot status={props.status} size={7} />
      <Text class="text-[11px] font-medium text-muted-foreground">{tr(props.status.words, props.status.vars)}</Text>
    </View>
  );
}
