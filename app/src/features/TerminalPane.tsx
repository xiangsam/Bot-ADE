// The live CLI itself: an attach stream from herdr-core into the Terminal view.
import { cleanup, signal, Text, View } from "nsh";
import { Terminal, type TerminalRef } from "nsh/base";
import { core } from "../lib/core";
import { agentById } from "../store";
import { Button } from "../ui/Button";
import { Spinner } from "../ui/Status";
import { tint } from "../ui/theme";

export function TerminalPane(props: { agentId: string }) {
  let term: TerminalRef | undefined;
  let stream: string | null = null;
  let attaching = false;
  let size = { cols: 0, rows: 0 };
  const queued: string[] = [];
  const status = signal<"attaching" | "live" | "closed" | "error">("attaching");
  const error = signal("");
  // The attaching overlay waits a beat, so a quick ⌘J never flashes a spinner.
  const slow = signal(false);
  const slowTimer = setTimeout(() => slow.set(true), 150);
  const agent = () => agentById(props.agentId);

  const offData = core.on("term.data", (d: { stream: string; data: string }) => {
    if (d.stream !== stream) return;
    if (term) term.write(d.data);
    else queued.push(d.data);
  });
  const offClosed = core.on("term.closed", (d: { stream: string; reason: any }) => {
    if (d.stream !== stream) return;
    stream = null;
    status.set("closed");
  });

  const attach = async () => {
    if (attaching || stream || !size.cols) return;
    attaching = true;
    status.set("attaching");
    try {
      const r = await core.call<{ stream: string }>("term.attach", { id: props.agentId, cols: size.cols, rows: size.rows });
      stream = r.stream;
      status.set("live");
      term?.focus();
    } catch (e) {
      error.set((e as Error).message);
      status.set("error");
    } finally {
      attaching = false;
    }
  };

  cleanup(() => {
    clearTimeout(slowTimer);
    offData();
    offClosed();
    if (stream) core.notify("term.detach", { stream });
  });

  return (
    <View class="flex-1 bg-terminal">
      <View class="flex-1 px-3 pt-2 pb-1">
        <Terminal
          ref={(r) => {
            term = r;
            for (const d of queued.splice(0)) r.write(d);
          }}
          class="flex-1"
          fontSize={12}
          lineHeight={17}
          scrollback={5000}
          cursorBlink
          palette={{ foreground: tint("terminal-foreground"), background: tint("terminal") }}
          accessibilityLabel={`${agent()?.providerLabel ?? "Agent"} terminal`}
          onData={({ data }) => stream && core.notify("term.input", { stream, data })}
          onResize={({ cols, rows }) => {
            size = { cols, rows };
            if (stream) core.notify("term.resize", { stream, cols, rows });
            else attach();
          }}
        />
      </View>
      <If when={status() !== "live" && (status() !== "attaching" || slow())}>
        <View class="absolute inset-0 items-center justify-center gap-3 bg-terminal/80">
          {status() === "attaching" ? (
            <Spinner size={18} />
          ) : (
            <View class="items-center gap-3">
              <Text class="text-[13px] text-muted-foreground">
                {status() === "error" ? error() : agent()?.state === "ended" ? "This session has ended." : "Detached from the terminal."}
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
