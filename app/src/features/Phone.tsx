// Settings ▸ Phone: this Mac as the host an iPhone pairs with over the user's relay. The switch,
// the relay and its operator token (kept by the core, never shown again), the Pair iPhone sheet with
// its QR code, and the phones paired. The core holds the keys and the route (remote/phone.ts).
import { Clipboard, cleanup, effect, Image, signal, Text, View } from "nsh";
import { AlertDialog, Button as BaseButton, Dialog, Input } from "nsh/base";
import type { PhoneDevice, PhonePairing, PhoneSettings } from "../lib/core";
import { listTime } from "../lib/format";
import { pairPhone, phonePaired, phoneSettings, refreshPhone, removePhone, setPhone, toast } from "../store";
import { Button } from "../ui/Button";
import { EmptyRow, Group, PaneHeader, Row, Value } from "../ui/Form";
import { Toggle } from "../ui/Toggle";
import { CodeText } from "./Machines";

/** Where the host stands with the relay, in a few words. */
export function phoneStateText(s: Pick<PhoneSettings, "state" | "enabled" | "error">): string {
  if (!s.enabled || s.state === "off") return "Off";
  switch (s.state) {
    case "connected":
      return "Ready for your phone";
    case "connecting":
      return "Connecting to the relay…";
    case "refused":
      return "The relay refused this Mac";
    case "displaced":
      return "Another Mac is using this route";
  }
  return "Off";
}

export function phoneDotClass(s: Pick<PhoneSettings, "state" | "enabled">): string {
  if (!s.enabled || s.state === "off") return "bg-faint";
  if (s.state === "connected") return "bg-success";
  if (s.state === "connecting") return "bg-warning";
  return "bg-destructive";
}

/** "4:59": what is left of a link, by the second. */
export function countdownText(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** "Online", "Last seen 14:02", "Never connected". */
export const phoneSeenText = (d: PhoneDevice) => (d.online ? "Online" : d.lastSeenMs ? `Last seen ${listTime(d.lastSeenMs)}` : "Never connected");

async function confirmRemove(d: PhoneDevice) {
  const r = await AlertDialog.show({
    title: `Remove ${d.name}?`,
    description: `${d.name} can't reach this Mac any more, at once. To use it again, pair it with a new code.`,
    actions: [
      { id: "cancel", label: "Cancel", role: "cancel" },
      { id: "remove", label: "Remove", role: "destructive" },
    ],
  });
  if (r.action !== "remove") return;
  if (await removePhone(d.id)) toast(`Removed ${d.name}`);
}

const FIELD = "h-[24px] w-[220px] rounded-[6px] border border-input bg-field px-2 text-[12px] text-foreground focus:outline-2 focus:outline-ring";

export function PhonePane() {
  void refreshPhone();
  const s = () => phoneSettings();
  const pairing = signal(false);
  const endpoint = signal<string | null>(null);
  const token = signal("");
  /** What the core refused last, said under the row it came from. */
  const error = signal<{ at: "access" | "relay" | "token"; text: string } | null>(null);
  const relayShown = () => endpoint() ?? s()?.relay?.endpoint ?? "";
  const errorAt = (at: "access" | "relay" | "token") => (error()?.at === at ? error()!.text : undefined);
  const save = async (p: Parameters<typeof setPhone>[0], at: "access" | "relay" | "token") => {
    error.set(null);
    try {
      await setPhone(p);
      return true;
    } catch (e) {
      error.set({ at, text: (e as Error).message ?? String(e) });
      return false;
    }
  };
  const saveRelay = async () => {
    const v = endpoint();
    if (v === null || v.trim() === (s()?.relay?.endpoint ?? "")) return;
    if (!v.trim()) return;
    if (await save({ endpoint: v.trim() }, "relay")) endpoint.set(null);
  };
  const saveToken = async () => {
    const t = token().trim();
    if (!t) return;
    if (await save({ token: t }, "token")) token.set("");
  };
  const toggle = async (on: boolean) => {
    // What is typed but not yet kept goes with the switch.
    const p: Parameters<typeof setPhone>[0] = { enabled: on };
    const v = endpoint();
    if (on && v !== null && v.trim()) p.endpoint = v.trim();
    if (on && token().trim()) p.token = token().trim();
    if (await save(p, "access")) {
      endpoint.set(null);
      token.set("");
    }
  };
  const suggested = () => (!s()?.relay ? s()?.suggestedRelay : undefined);
  const useSuggested = () => {
    const r = s()?.suggestedRelay;
    if (r) void save({ endpoint: r.endpoint, useTls: r.useTls }, "relay").then((ok) => ok && endpoint.set(null));
  };
  const devices = () => s()?.devices ?? [];
  return (
    <>
      <PaneHeader title="Phone">
        <Button label="Pair iPhone…" size="small" disabled={!s()?.enabled} tooltip={s()?.enabled ? undefined : "Turn on Phone access first"} onPress={() => pairing.set(true)} />
      </PaneHeader>
      <Group>
        <Row
          label="Phone access"
          dot={s() ? phoneDotClass(s()!) : "bg-faint"}
          detail={s() ? phoneStateText(s()!) : undefined}
          warn={errorAt("access") ?? (s()?.enabled && s()?.error ? s()!.error : undefined)}
          last
        >
          <Toggle checked={!!s()?.enabled} onChange={(e) => void toggle(e.checked)} accessibilityLabel="Phone access" />
        </Row>
      </Group>
      <Group title="Paired phones">
        <If when={devices().length > 0} else={<EmptyRow text="No paired phones" />}>
          <Each of={devices()} key={(d) => d.id}>
            {(d) => (
              <View accessibilityLabel={`Phone ${d().name}, ${phoneSeenText(d())}`}>
                <Row label={d().name} dot={d().online ? "bg-success" : "bg-faint"} detail={`${phoneSeenText(d())} · ${d().fingerprint}`} last={d().id === devices()[devices().length - 1]?.id}>
                  <Button label="Remove…" size="small" variant="destructive" onPress={() => void confirmRemove(d())} />
                </Row>
              </View>
            )}
          </Each>
        </If>
      </Group>
      <Group title="Relay">
        <Row
          label="Address"
          warn={errorAt("relay")}
          accessory={
            <If when={suggested()}>
              <BaseButton
                onPress={useSuggested}
                accessibilityLabel={`Use ${suggested()!.endpoint}`}
                class="self-start rounded-[4px] focus-visible:outline-2 focus-visible:outline-ring"
              >
                <Text class="text-[11px] text-primary">{`Use ${suggested()!.endpoint}`}</Text>
              </BaseButton>
            </If>
          }
        >
          <Input
            value={relayShown()}
            onChange={({ value }) => endpoint.set(value)}
            onBlur={() => void saveRelay()}
            onSubmit={() => void saveRelay()}
            placeholder={suggested()?.endpoint ?? "relay.example.net:7440"}
            accessibilityLabel="Relay address"
            autoCorrect={false}
            autoCapitalize="none"
            class={FIELD}
          />
        </Row>
        <Row label="TLS" help="Use wss:// once the relay has a certificate.">
          <Toggle checked={!!s()?.relay?.useTls} disabled={!s()?.relay} onChange={(e) => void save({ useTls: e.checked }, "relay")} accessibilityLabel="Relay TLS" />
        </Row>
        <Row
          label="Operator token"
          help={s()?.hasToken ? "Saved on this Mac. Enter a new one to replace it." : "The relay's operator token, entered once."}
          warn={errorAt("token")}
          last={!s()?.fingerprint}
        >
          <Input
            value={token()}
            masked
            onChange={({ value }) => token.set(value)}
            onBlur={() => void saveToken()}
            onSubmit={() => void saveToken()}
            placeholder={s()?.hasToken ? "Saved" : "Token"}
            accessibilityLabel="Operator token"
            autoCorrect={false}
            autoCapitalize="none"
            class={FIELD}
          />
        </Row>
        <If when={s()?.fingerprint}>
          <Row label="This Mac's key" help="Your phone shows this key when it pairs: check that they match." last>
            <Value mono text={s()!.fingerprint!} />
          </Row>
        </If>
      </Group>
      <PairPhoneSheet open={pairing()} onClose={() => pairing.set(false)} />
    </>
  );
}

/** Pair iPhone: the code large, the key to check, what is left of the link, and Copy Link. It closes
 * itself once a phone has paired, saying which. */
export function PairPhoneSheet(props: { open: boolean; onClose: () => void }) {
  const pairing = signal<PhonePairing | null>(null);
  const error = signal("");
  const nowMs = signal(Date.now());
  const done = signal<string | null>(null);
  let since = 0;
  let closing: ReturnType<typeof setTimeout> | undefined;
  const fetchLink = async () => {
    error.set("");
    pairing.set(null);
    try {
      pairing.set(await pairPhone());
      nowMs.set(Date.now());
    } catch (e) {
      error.set((e as Error).message ?? String(e));
    }
  };
  const close = () => {
    clearTimeout(closing);
    pairing.set(null);
    done.set(null);
    error.set("");
    props.onClose();
  };
  effect(() => {
    if (!props.open) return;
    since = Date.now();
    done.set(null);
    void fetchLink();
    const t = setInterval(() => nowMs.set(Date.now()), 1000);
    cleanup(() => clearInterval(t));
  });
  // A phone paired while the sheet was up: say so, then close.
  effect(() => {
    const p = phonePaired();
    if (!props.open || !p || p.at < since || done()) return;
    done.set(p.name);
    toast(`Paired: ${p.name}`);
    closing = setTimeout(close, 1200);
  });
  const left = () => (pairing() ? pairing()!.expMs - nowMs() : 0);
  const expired = () => !!pairing() && left() <= 0;
  return (
    <Dialog
      open={props.open}
      onOpenChange={(e) => !e.open && close()}
      accessibilityLabel="Pair iPhone"
      animation="fade"
      backdropClass="bg-transparent"
      class="m-auto w-[400px] max-w-full items-center gap-4 rounded-[14px] border border-border bg-popover p-5 shadow-2xl"
    >
      <View class="w-full gap-1">
        <Text role="header" class="text-[15px] font-semibold text-foreground">
          Pair iPhone
        </Text>
        <Text class="text-[12px] leading-[16px] text-muted-foreground">Open the Camera on your iPhone and point it at the code. It works once, for a few minutes.</Text>
      </View>
      <If
        when={done()}
        else={
          <View class="h-[248px] w-[248px] items-center justify-center rounded-[10px] border border-line bg-white p-1">
            <If when={pairing() && !expired()} else={<Text class="text-[12px] text-muted-foreground">{expired() ? "This code has expired." : error() ? "" : "Making a code…"}</Text>}>
              <Image src={pairing()!.png} accessibilityLabel="Pairing QR code" class="h-[236px] w-[236px]" />
            </If>
          </View>
        }
      >
        <View class="h-[248px] w-[248px] items-center justify-center">
          <Text class="text-[15px] font-semibold text-foreground">{`Paired: ${done()}`}</Text>
        </View>
      </If>
      <If when={error()}>
        <CodeText class="w-full text-[12px] leading-[16px] text-destructive" text={error()} />
      </If>
      <If when={pairing() && !done()}>
        <View class="w-full overflow-hidden rounded-[10px] border border-line bg-card">
          <Row label="This Mac's key" detail={pairing()!.fingerprint}>
            <View />
          </Row>
          <Row label={expired() ? "Expired" : "Expires in"} last>
            <Text class="font-mono text-[12px] text-muted-foreground" accessibilityLabel={expired() ? "Expired" : `Expires in ${countdownText(left())}`}>
              {expired() ? "—" : countdownText(left())}
            </Text>
          </Row>
        </View>
        <Text class="w-full text-[11px] leading-[15px] text-muted-foreground">The phone shows this key before it pairs: check that they match. Anyone with the code can pair until it is used.</Text>
      </If>
      <View class="w-full flex-row items-center justify-end gap-2">
        <If when={expired()}>
          <Button label="New Code" onPress={() => void fetchLink()} />
        </If>
        <Button
          label="Copy Link"
          disabled={!pairing() || expired() || !!done()}
          onPress={() => void Clipboard.writeText(pairing()!.link).then(() => toast("Copied the pairing link"), () => {})}
        />
        <Button label="Done" variant="prominent" onPress={close} />
      </View>
    </Dialog>
  );
}
