// Settings ▸ Machines ▸ Your other Macs: this Mac as a machine they can use (remote/mac-host.ts in the core).
// The switch, the relay when this Mac doesn't know one yet, a link to paste on the other Mac, and the Macs
// let in. The core holds the keys.
import { cleanup, Clipboard, effect, keymap, signal, Text, View } from "nsh";
import { AlertDialog, Dialog, Input } from "nsh/base";
import type { MacPairing, PhoneDevice } from "../lib/core";
import { tr } from "../lib/i18n";
import { macPaired, macsSettings, pairMac, refreshMacs, removeMac, setMacs, toast } from "../store";
import { Button } from "../ui/Button";
import { Group, Row } from "../ui/Form";
import { Toggle } from "../ui/Toggle";
import { CodeText } from "./Machines";
import { dialogSurface } from "../ui/glass";
import { countdownText, phoneDotClass, phoneSeenText } from "./Phone";

const FIELD = "h-[24px] rounded-[6px] border border-input bg-field px-2 text-[12px] text-foreground focus:outline-2 focus:outline-ring";

async function confirmRemove(d: PhoneDevice) {
  const r = await AlertDialog.show({
    title: tr("Remove %{name}?", { name: d.name }),
    description: tr("%{name} can't reach this Mac any more, at once. To use it again, pair it with a new link.", { name: d.name }),
    actions: [
      { id: "cancel", label: tr("Cancel"), role: "cancel" },
      { id: "remove", label: tr("Remove"), role: "destructive" },
    ],
  });
  if (r.action === "remove" && (await removeMac(d.id))) toast(tr("Removed %{name}", { name: d.name }));
}

export function OtherMacs() {
  void refreshMacs();
  const s = () => macsSettings();
  const pairing = signal(false);
  /** Turned on before this Mac knew a relay and its token: they are asked for here. So they are when it refused them. */
  const wanted = signal(false);
  /** What is wrong with the relay as it was given: nothing answers there, something else does, or it won't have the token. */
  const trouble = () => {
    const x = s();
    if (!x?.enabled) return undefined;
    if (x.state === "refused") return /not a Shepherd relay/.test(x.error ?? "") ? "other" : "token";
    if (x.state !== "connecting") return undefined;
    return /unreachable/.test(x.error ?? "") ? "away" : /answered 429/.test(x.error ?? "") ? "often" : undefined;
  };
  // Then they are asked for again, until it works (it goes on trying, and says "connecting" now and then).
  effect(() => {
    if (trouble()) wanted.set(true);
    else if (s()?.state === "connected") wanted.set(false);
  });
  const asking = () => wanted();
  const refused = () => trouble() === "token";
  const typed = () => {
    const now = s()?.relay?.endpoint ?? "";
    const to = (endpoint() ?? now).trim();
    if (!to) return false;
    if (s()?.enabled) return !!token().trim() || to !== now;
    return !!token().trim() || !!s()?.hasToken;
  };
  const endpoint = signal<string | null>(null);
  const token = signal("");
  const error = signal("");
  const state = () => {
    const x = s();
    if (!x?.enabled || x.state === "off") return tr("Off");
    if (x.state === "connected") return tr("Ready for your other Macs");
    const t = trouble();
    if (t) return t === "away" ? tr("Can't reach the relay at %{address}. Still trying…", { address: x.relay?.endpoint ?? "" }) : t === "other" ? tr("That address isn't a Shepherd relay.") : t === "often" ? tr("Too many tries. The relay lets this Mac try again in a few minutes.") : tr("The relay refused the token. Enter its operator token again.");
    if (x.state === "connecting") return tr("Connecting to the relay…");
    return x.state === "refused" ? "" : tr("Another Mac is using this route");
  };
  const toggle = async (on: boolean) => {
    error.set("");
    const x = s();
    const address = (endpoint() ?? x?.relay?.endpoint ?? "").trim();
    // (Pressed again with nothing typed: they go away.)
    if (on && (!x?.relay || !x.hasToken) && !typed()) return wanted.set(!wanted());
    try {
      await setMacs({ enabled: on, ...(on && asking() && endpoint() !== null ? { endpoint: address } : {}), ...(on && token().trim() ? { token: token().trim() } : {}) });
      wanted.set(false);
      endpoint.set(null);
      token.set("");
    } catch (e) {
      error.set((e as Error).message ?? String(e));
    }
  };
  const devices = () => s()?.devices ?? [];
  const field = (label: string, value: () => string, onChange: (v: string) => void, placeholder: string, width: string, masked = false) => (
    <Input
      value={value()}
      masked={masked}
      onChange={({ value }) => onChange(value)}
      onSubmit={() => typed() && void toggle(true)}
      placeholder={placeholder}
      accessibilityLabel={label}
      autoCorrect={false}
      autoCapitalize="none"
      class={`${FIELD} ${width}`}
    />
  );
  return (
    <Group title={tr("Your other Macs")}>
      <Row
        label={tr("Let them use this Mac")}
        help={tr("A Mac you pair can run agents and terminals and read files here, as you can. This Mac has to be awake with Shepherd open. Shepherd's own chats stay here. To use another Mac from this one, turn this on there.")}
        dot={s() ? phoneDotClass(s()!) : "bg-faint"}
        detail={state()}
        warn={error() || undefined}
        last={!asking() && !devices().length}
      >
        <If when={!asking()}>
          <Button label={tr("Pair a Mac…")} size="small" disabled={s()?.state !== "connected"} tooltip={!s()?.enabled ? tr("Turn this on first") : s()?.state === "connected" ? undefined : tr("Once this Mac is on the relay")} onPress={() => pairing.set(true)} />
        </If>
        <Toggle checked={!!s()?.enabled} onChange={(e) => void toggle(e.checked)} accessibilityLabel={tr("Let your other Macs use this Mac")} />
      </Row>
      <If when={asking()}>
        <Row label={tr("Relay address")}>{field(tr("Relay address"), () => endpoint() ?? s()?.relay?.endpoint ?? "", (v) => endpoint.set(v), "relay.example.net:7440", "w-[220px]")}</Row>
        <Row label={tr("Operator token")} help={tr("The relay's operator token. To see it, run on the relay's machine: `sudo cat /etc/ade-relay/operator-token`.").replace(/`/g, "")} last={!devices().length}>
          {field(tr("Operator token"), () => token(), (v) => token.set(v), s()?.hasToken && !refused() ? tr("Saved") : tr("Token"), "w-[140px]", true)}
          <Button label={s()?.enabled ? tr("Save") : tr("Turn On")} size="small" disabled={!typed()} onPress={() => void toggle(true)} />
        </Row>
      </If>
      <Each of={devices()} key={(d) => d.id}>
        {(d) => (
          <View accessibilityLabel={tr("Mac %{name}, %{state}", { name: d().name, state: phoneSeenText(d()) })}>
            <Row label={d().name} dot={d().online ? "bg-success" : "bg-faint"} detail={phoneSeenText(d())} last={d().id === devices().at(-1)?.id}>
              <Button label={tr("Remove…")} size="small" variant="destructive" onPress={() => void confirmRemove(d())} />
            </Row>
          </View>
        )}
      </Each>
      <PairMacSheet open={pairing()} onClose={() => pairing.set(false)} />
    </Group>
  );
}

/** Pair a Mac: a link to paste on the other one, the key to check there, and what is left of it. It closes
 * itself once that Mac has paired. */
function PairMacSheet(props: { open: boolean; onClose: () => void }) {
  const link = signal<MacPairing | null>(null);
  const error = signal("");
  const nowMs = signal(Date.now());
  let since = 0;
  let asked = 0;
  const make = async () => {
    const n = ++asked;
    link.set(null);
    error.set("");
    try {
      const p = await pairMac();
      if (n === asked) (link.set(p), nowMs.set(Date.now()));
    } catch (e) {
      if (n === asked) error.set((e as Error).message ?? String(e));
    }
  };
  const close = () => {
    asked++;
    link.set(null);
    props.onClose();
  };
  effect(() => {
    if (!props.open) return;
    since = Date.now();
    void make();
    const t = setInterval(() => nowMs.set(Date.now()), 1000);
    cleanup(() => clearInterval(t));
  });
  effect(() => {
    const p = macPaired();
    if (!props.open || !p || p.at < since) return;
    toast(tr("Paired: %{name}", { name: p.name }));
    close();
  });
  // (Settings has Escape too, and would close under the sheet.)
  effect(() => {
    if (!props.open) return;
    return keymap.bind("escape", close, { when: "always" });
  });
  const left = () => (link() ? link()!.expMs - nowMs() : 0);
  const expired = () => !!link() && left() <= 0;
  const copy = () => void Clipboard.writeText(link()!.link).then(() => toast(tr("Copied the pairing link")), () => {});
  return (
    <Dialog
      open={props.open}
      onOpenChange={(e) => !e.open && close()}
      accessibilityLabel={tr("Pair a Mac")}
      animation="fade"
      backdropClass="bg-transparent"
      class={`m-auto w-[440px] max-w-full gap-4 p-5 ${dialogSurface()}`}
    >
      <View class="gap-1">
        <Text role="header" class="text-[15px] font-semibold text-foreground">{tr("Pair a Mac")}</Text>
        <Text class="text-[12px] leading-[16px] text-muted-foreground">{tr("The other Mac will be able to use this one, not the other way round. Copy the link and paste it there: Settings ▸ Machines ▸ Add Machine…")}</Text>
      </View>
      <If when={error()}>
        <CodeText class="text-[12px] leading-[16px] text-destructive" text={error()} />
      </If>
      <If when={link()}>
        <View class="overflow-hidden rounded-[10px] border border-line bg-card">
          <Row label={tr("Fingerprint")} detail={link()!.fingerprint}>
            <View />
          </Row>
          <Row label={expired() ? tr("Expired") : tr("Expires in")} last>
            <Text class="font-mono text-[12px] text-muted-foreground">{expired() ? "—" : countdownText(left())}</Text>
          </Row>
        </View>
        <Text class="text-[11px] leading-[15px] text-muted-foreground">{tr("The other Mac shows this fingerprint before it pairs: check that they match. Whoever has the link can use this Mac, so send it only to yourself.")}</Text>
      </If>
      <View class="flex-row items-center justify-end gap-2">
        <Button label={tr("Done")} onPress={close} />
        <If when={!expired() && !error()} else={<Button label={tr("New Link")} variant="prominent" onPress={() => void make()} />}>
          <Button label={tr("Copy Link")} variant="prominent" disabled={!link()} onPress={copy} />
        </If>
      </View>
    </Dialog>
  );
}
