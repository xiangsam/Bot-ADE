// Agent state indicators: a breathing dot while working, a solid dot for the
// rest, and an indeterminate spinner.
import { Canvas, computed, createMotion, effect, Text, View } from "nsh";
import type { AgentState } from "../lib/types";
import { reduced } from "./motion";
import { tint, type ColorRole } from "./theme";

export function stateColor(state: AgentState, unread = false): ColorRole {
  switch (state) {
    case "blocked":
      return "warning";
    case "error":
      return "destructive";
    case "working":
    case "starting":
      return "success";
    case "done":
      return unread ? "info" : "faint";
    case "ended":
      return "faint";
    default:
      return unread ? "info" : "faint";
  }
}

export function stateLabel(state: AgentState, unread = false): string {
  switch (state) {
    case "blocked":
      return "Needs you";
    case "error":
      return "Error";
    case "working":
      return "Working";
    case "starting":
      return "Starting";
    case "done":
      return unread ? "Done" : "Idle";
    case "ended":
      return "Ended";
    default:
      return unread ? "New reply" : "Idle";
  }
}

/** A status dot; while working it breathes, at rest it is still. */
export function StatusDot(props: { state: AgentState; unread?: boolean; size?: number }) {
  const m = createMotion();
  const size = () => props.size ?? 8;
  // A computed: callers pass an agent's state, read on each of its updates; the breathing restarts
  // (a blink) only when it starts or stops.
  const live = computed(() => props.state === "working" || props.state === "starting");
  effect(() => {
    if (live() && !reduced()) {
      m.play({ keyframes: { opacity: [1, 0.45, 1] }, duration: 1600, iterations: "infinite", easing: "easeInOut" });
    } else {
      m.reset();
    }
  });
  const hollow = () => props.state === "ended" || (props.state !== "blocked" && props.state !== "error" && !props.unread && props.state !== "working" && props.state !== "starting");
  return (
    <View
      accessibilityElementsHidden
      style={{
        ...m.style,
        width: size(),
        height: size(),
        borderRadius: size() / 2,
        backgroundColor: hollow() ? "transparent" : tint(stateColor(props.state, props.unread)),
        borderWidth: hollow() ? 1.25 : 0,
        borderColor: tint(stateColor(props.state, props.unread)),
      }}
    />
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

/** Whether a state is worth showing at all: quiet idle sessions show nothing. */
export const isQuiet = (state: AgentState, unread = false) => !unread && (state === "idle" || state === "done");

/** A small capsule with a dot and a word: the agent's state in the header. */
export function StatePill(props: { state: AgentState; unread?: boolean }) {
  return (
    <View class="h-[22px] flex-row items-center gap-1.5 rounded-full bg-selection px-2.5">
      <StatusDot state={props.state} unread={props.unread} size={7} />
      <Text class="text-[11px] font-medium text-muted-foreground">{stateLabel(props.state, props.unread)}</Text>
    </View>
  );
}
