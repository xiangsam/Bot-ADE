// The live CLI itself: an attach stream from herdr-core into the Terminal view.
import { cleanup, Clipboard, effect, signal, Text, View } from "nsh";
import { Terminal, type TerminalRef } from "nsh/base";
import { core } from "../lib/core";
import { ANSI, faintFilter } from "../lib/termfaint";
import { buttonBytes, motionBytes, MouseModes, Osc52, WheelNotches, wheelBytes, type Button as MouseButtonName } from "../lib/termmouse";
import { agentById, coreStatus, errorText, hhmm, isRemote, takeBack, machineBySlug, machineName, machineStuckText, reconnectMachine, terminalFontFamily, terminalFontSize } from "../store";
import { Button } from "../ui/Button";
import { Spinner } from "../ui/Status";
import { tint } from "../ui/theme";

/** How many terminal panes were made (tests: an agent's update must not make its pane again). */
export let terminalPanesMade = 0;
/** How many times a pane was cleared by `term.reset` (tests). */
export let terminalResets = 0;

const HIDE_CURSOR = "\x1b[?25l";

export function TerminalPane(props: { agentId: string }) {
  terminalPanesMade++;
  let term: TerminalRef | undefined;
  let stream: string | null = null;
  let attaching = false;
  let disposed = false;
  let size = { cols: 0, rows: 0 };
  // The mouse modes the program asked for (Claude Code's fullscreen TUI scrolls its own
  // transcript): the wheel goes to it then (lib/termmouse.ts).
  const mouse = new MouseModes();
  const notches = new WheelNotches();
  let box = { width: 0, height: 0 };
  /** Whether the program has the mouse now: the wheel is taken from the terminal then. */
  const mouseOn = signal(false);
  /** Shift held over the terminal: the layer steps aside, so the terminal selects as its own. */
  const shiftHeld = signal(false);
  /** The program's copies (OSC 52): to the clipboard. */
  const osc52 = new Osc52();
  /** The button held in the layer, and the cell last reported, so a drag says each cell once. */
  let held: MouseButtonName | null = null;
  let lastCell = "";
  const queued: string[] = [];
  const status = signal<"attaching" | "live" | "closed" | "error">("attaching");
  const error = signal("");
  // The attaching overlay waits a beat, so a quick ⌘J never flashes a spinner.
  const slow = signal(false);
  const slowTimer = setTimeout(() => slow.set(true), 150);
  const agent = () => agentById(props.agentId);
  // Faint text drawn faint (lib/termfaint.ts); one per stream, as it follows the stream's colours.
  let faint = faintFilter(tint("terminal-foreground"), tint("terminal"));

  /** The cell, 1-based, at a point in the pane (12 points of padding at the side, 8 on top). */
  const cell = (p: { x: number; y: number }): [number, number] => {
    const cellW = Math.max(1, (box.width - 24) / Math.max(1, size.cols));
    const cellH = Math.max(1, (box.height - 12) / Math.max(1, size.rows));
    return [Math.max(1, Math.min(size.cols, Math.floor((p.x - 12) / cellW) + 1)), Math.max(1, Math.min(size.rows, Math.floor((p.y - 8) / cellH) + 1))];
  };
  const send = (data: string) => {
    if (stream && data) core.notify("term.input", { stream, data });
  };

  const offData = core.on("term.data", (d: { stream: string; data: string }) => {
    if (d.stream !== stream) return;
    mouse.feed(d.data);
    if (mouse.on !== mouseOn()) mouseOn.set(mouse.on);
    for (const text of osc52.feed(d.data)) void Clipboard.writeText(text).catch(() => {});
    const data = faint(d.data);
    if (term) term.write(data);
    else queued.push(data);
  });
  // The hub reattached a remote stream after a reconnect, or the daemon dropped output it couldn't
  // keep up with: the screen starts over, and what follows (a replay, a snapshot) redraws it.
  const offReset = core.on("term.reset", (d: { stream: string }) => {
    if (d.stream !== stream) return;
    terminalResets++;
    queued.length = 0;
    mouse.reset();
    osc52.reset();
    mouseOn.set(false);
    faint = faintFilter(tint("terminal-foreground"), tint("terminal"));
    term?.reset();
    term?.write(HIDE_CURSOR);
  });
  const offClosed = core.on("term.closed", (d: { stream: string; reason: any }) => {
    if (d.stream !== stream) return;
    stream = null;
    status.set("closed");
  });

  const attach = async () => {
    if (attaching || stream || !size.cols || disposed) return;
    attaching = true;
    status.set("attaching");
    const asked = { ...size };
    try {
      const r = await core.call<{ stream: string }>("term.attach", { id: props.agentId, cols: size.cols, rows: size.rows });
      // The pane closed while the attach was on its way: let the stream go at once.
      if (disposed) {
        core.notify("term.detach", { stream: r.stream });
        return;
      }
      stream = r.stream;
      faint = faintFilter(tint("terminal-foreground"), tint("terminal"));
      status.set("live");
      // A resize that happened during the attach.
      if (size.cols !== asked.cols || size.rows !== asked.rows) core.notify("term.resize", { stream, cols: size.cols, rows: size.rows });
      term?.focus();
    } catch (e) {
      error.set(errorText(e, props.agentId));
      status.set("error");
    } finally {
      attaching = false;
    }
  };

  /** A remote agent's machine is out of reach. Its stream stays: the hub reattaches it on reconnect
   * (a term.reset, then the screen again), so the pane waits under an overlay instead. */
  const remote = () => isRemote(agent());
  const machineDown = () => remote() && (agent()?.machineState === "offline" || machineBySlug(agent()?.machine)?.state !== "online");
  // A remote agent's herdr-core is its machine's: this Mac's being down says nothing about it.
  const reachable = () => coreStatus().running && (remote() ? !machineDown() && machineBySlug(agent()?.machine)?.hcConnected !== false : coreStatus().connected);
  // The machine answers, but its herdr-core (which holds the terminals) doesn't run there.
  const hcDown = () => remote() && !machineDown() && machineBySlug(agent()?.machine)?.hcConnected === false;
  /** "Offline since 14:02", under Reconnecting… */
  const sinceText = () => {
    const m = machineBySlug(agent()?.machine);
    const at = m?.state === "offline" ? m.lastSeenMs ?? m.since : undefined;
    return at ? `Offline since ${hhmm(at)}` : "";
  };
  const trying = signal(false);
  const reconnectNow = async () => {
    const slug = agent()?.machine;
    if (!slug || trying()) return;
    trying.set(true);
    await reconnectMachine(slug);
    setTimeout(() => trying.set(false), 1500);
  };
  // Reattach by itself when the agent moves to a new terminal (Resume) or the core comes back.
  let lastTerminal = agent()?.terminal;
  let wasUp: boolean | undefined;
  effect(() => {
    const t = agent()?.terminal;
    const up = reachable();
    const back = up && wasUp === false;
    wasUp = up;
    if (remote() && machineDown()) return;
    if (!up) {
      if (stream) {
        stream = null;
        status.set("closed");
      }
      return;
    }
    // Back after being out of reach: an attach that failed meanwhile is tried again.
    if (back && status() === "error") {
      error.set("");
      status.set("attaching");
    }
    if (t !== lastTerminal) {
      lastTerminal = t;
      if (stream) core.notify("term.detach", { stream });
      stream = null;
      mouse.reset();
      mouseOn.set(false);
      term?.reset?.();
      term?.write(HIDE_CURSOR);
      // A new terminal (Resume): an earlier error is about the old one.
      error.set("");
      status.set("attaching");
    }
    if (!stream && agent()?.state !== "ended" && status() !== "error") setTimeout(attach, 0);
  });

  cleanup(() => {
    disposed = true;
    clearTimeout(slowTimer);
    offData();
    offReset();
    offClosed();
    if (stream) core.notify("term.detach", { stream });
  });

  return (
    <View class="flex-1 bg-terminal">
      <View
        class="flex-1 px-3 pt-2 pb-1"
        onLayout={(e) => (box = { width: e.bounds.size.width, height: e.bounds.size.height })}
        // With the layer aside for Shift, letting Shift go brings it back.
        onMouseMove={(e) => shiftHeld() && !e.modifiers.shift && !e.pressedButton && shiftHeld.set(false)}
        onMouseLeave={() => shiftHeld.set(false)}
      >
        <Terminal
          ref={(r) => {
            term = r;
            // No cursor until the CLI's screen says where it is (and whether it shows): an empty
            // terminal's sits at the top left, which read as a stray cursor while attaching.
            r.write(HIDE_CURSOR);
            for (const d of queued.splice(0)) r.write(d);
          }}
          class="flex-1"
          fontFamily={terminalFontFamily() ?? null}
          fontSize={terminalFontSize()}
          lineHeight={Math.round(terminalFontSize() * 1.42)}
          scrollback={5000}
          cursorBlink
          // A clear block: the default grey one was easy to lose on the dark ground.
          cursorClass="bg-primary"
          palette={{ foreground: tint("terminal-foreground"), background: tint("terminal"), ansi: ANSI }}
          accessibilityLabel={`${agent()?.providerLabel ?? "Agent"} terminal`}
          onData={({ data }) => {
            if (!stream) return;
            core.notify("term.input", { stream, data });
            // Return typed into an agent's own terminal: the user took it back from Shepherd.
            if (/[\r\n]/.test(data)) takeBack(props.agentId);
          }}
          onResize={({ cols, rows }) => {
            // Behind the Work pane in a small window it has no size: its program keeps the last.
            if (!cols || !rows) return;
            size = { cols, rows };
            if (stream) core.notify("term.resize", { stream, cols, rows });
            // Out of reach, it waits: the effect above attaches when it comes back.
            else if (reachable()) attach();
          }}
        />
        {/* The program has the mouse (Claude Code's fullscreen TUI scrolls and selects in its own
            transcript): a layer over the terminal hears the mouse, so the terminal neither scrolls
            nor selects as well, and tells the program as a terminal does (lib/termmouse.ts). Shift
            held: it steps aside, and the terminal selects, as terminals let you. */}
        <If when={mouseOn() && !shiftHeld()}>
          <View
            class="absolute inset-0"
            accessibilityLabel="Terminal mouse"
            onPress={() => term?.focus()}
            // The left button, as touches (a mouse's too): down, each cell of a drag, up. A press
            // that becomes a drag is cancelled as a press, so presses can't say it.
            onTouchStart={(e) => {
              term?.focus();
              held = "left";
              const at = cell({ x: e.locationX, y: e.locationY });
              lastCell = at.join(",");
              send(buttonBytes("left", false, ...at, e.modifiers, mouse.sgr));
            }}
            onTouchMove={(e) => {
              if (held !== "left" || mouse.level < 1002) return;
              const at = cell({ x: e.locationX, y: e.locationY });
              const key = at.join(",");
              if (key === lastCell) return;
              lastCell = key;
              send(motionBytes("left", ...at, e.modifiers, mouse.sgr));
            }}
            onTouchEnd={(e) => {
              if (held !== "left") return;
              held = null;
              send(buttonBytes("left", true, ...cell({ x: e.locationX, y: e.locationY }), e.modifiers, mouse.sgr));
            }}
            onTouchCancel={(e) => {
              if (held !== "left") return;
              held = null;
              const [c, r] = lastCell.split(",").map(Number);
              send(buttonBytes("left", true, c || 1, r || 1, e.modifiers, mouse.sgr));
            }}
            onContextMenu={(e) => {
              held = "right";
              send(buttonBytes("right", false, ...cell(e.position), e.modifiers, mouse.sgr));
            }}
            onMouseUp={(e) => {
              // The left button's release is the touches'.
              if (e.button !== "right" && e.button !== "middle") return;
              if (e.button === "middle") send(buttonBytes("middle", false, ...cell(e.position), e.modifiers, mouse.sgr));
              held = null;
              send(buttonBytes(e.button, true, ...cell(e.position), e.modifiers, mouse.sgr));
            }}
            onMouseMove={(e) => {
              if (e.modifiers.shift && !held) return shiftHeld.set(true);
              // A left drag is the touches'.
              if (held === "left" || e.pressedButton === "left") return;
              const button = held ?? (e.pressedButton === "right" || e.pressedButton === "middle" ? e.pressedButton : null);
              const at = cell(e.position);
              const key = at.join(",");
              if (key === lastCell) return;
              lastCell = key;
              if (button ? mouse.level >= 1002 : mouse.level === 1003) send(motionBytes(button, ...at, e.modifiers, mouse.sgr));
            }}
            onWheel={(e) => {
              const n = notches.take(e.delta.y, e.deltaMode);
              if (n) send(wheelBytes(n, ...cell(e.position), mouse.sgr, e.modifiers));
            }}
          />
        </If>
      </View>
      {/* Revoked or out of date, the hub has stopped trying: say so, without a spinner. */}
      <If when={machineDown()}>
        <View
          class="absolute inset-0 items-center justify-center gap-3 bg-terminal/80"
          accessible
          accessibilityLabel={machineStuckText(agent()?.machine) ?? `Reconnecting to ${machineName(agent()?.machine)}`}
        >
          <If when={!machineStuckText(agent()?.machine)}>
            <Spinner size={18} />
          </If>
          <Text class="text-[13px] text-muted-foreground">{machineStuckText(agent()?.machine) ?? `Reconnecting to ${machineName(agent()?.machine)}…`}</Text>
          <If when={!machineStuckText(agent()?.machine)}>
            <If when={sinceText()}>
              <Text class="text-[12px] text-faint">{sinceText()}</Text>
            </If>
            <Button label={trying() ? "Trying…" : "Reconnect Now"} size="small" disabled={trying()} onPress={() => void reconnectNow()} />
          </If>
        </View>
      </If>
      {/* The machine is there but can't hold a terminal: say so, without a spinner. */}
      <If when={hcDown()}>
        <View class="absolute inset-0 items-center justify-center bg-terminal/80" accessible accessibilityLabel={`herdr-core isn't running on ${machineName(agent()?.machine)}`}>
          <Text class="text-[13px] text-muted-foreground">{`herdr-core isn't running on ${machineName(agent()?.machine)}`}</Text>
        </View>
      </If>
      <If when={!machineDown() && !hcDown() && status() !== "live" && (status() !== "attaching" || slow())}>
        <View class="absolute inset-0 items-center justify-center gap-3 bg-terminal/80">
          {status() === "attaching" ? (
            <Spinner size={18} />
          ) : (
            <View class="items-center gap-3">
              <Text class="text-[13px] text-muted-foreground">
                {status() === "error" ? error() : agent()?.state === "ended" ? (agent()?.exitReason ?? "This session has ended.") : "Detached from the terminal."}
              </Text>
              <If when={agent()?.state !== "ended"}>
                <Button label="Reattach" icon="terminal" onPress={attach} />
              </If>
            </View>
          )}
        </View>
      </If>
    </View>
  );
}
