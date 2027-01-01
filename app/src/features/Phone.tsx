// Settings ▸ Phone: this Mac as the host an iPhone pairs with over the user's relay. The switch,
// the relay and its operator token (kept by the core, never shown again), the Pair iPhone sheet with
// its QR code, and the phones paired. The core holds the keys and the route (remote/phone.ts).
import { Clipboard, cleanup, effect, Image, signal, Text, View } from "nsh";
import { AlertDialog, Dialog, Input } from "nsh/base";
import type { PhoneDevice, PhonePairing, PhoneSettings } from "../lib/core";
import { listTime } from "../lib/format";
import { chooseFiles, setPushCert, testPush, pairPhone, phonePaired, phoneSettings, refreshPhone, removePhone, setPhone, toast } from "../store";
import { Button } from "../ui/Button";
import { EmptyRow, Group, PaneHeader, Row, Value } from "../ui/Form";
import { Toggle } from "../ui/Toggle";
import { AlmaGroup } from "./AlmaApp";
import { UseRelay } from "./UseRelay";
import { CodeText } from "./Machines";
import { dialogSurface } from "../ui/glass";
import { tr } from "../lib/i18n";

/** Where the host stands with the relay, in a few words. */
export function phoneStateText(s: Pick<PhoneSettings, "state" | "enabled" | "error">): string {
  if (!s.enabled || s.state === "off") return tr("Off");
  switch (s.state) {
    case "connected":
      return tr("Ready for your phone");
    case "connecting":
      return tr("Connecting to the relay…");
    case "refused":
      return tr("The relay refused this Mac");
    case "displaced":
      return tr("Another Mac is using this route");
  }
  return tr("Off");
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
export const phoneSeenText = (d: PhoneDevice) => (d.online ? tr("Online") : d.lastSeenMs ? tr("Last seen %{time}", { time: tr(listTime(d.lastSeenMs)) }) : tr("Never connected"));

async function confirmRemove(d: PhoneDevice) {
  const r = await AlertDialog.show({
    title: tr("Remove %{name}?", { name: d.name }),
    description: tr("%{name} can't reach this Mac any more, at once. To use it again, pair it with a new code.", { name: d.name }),
    actions: [
      { id: "cancel", label: tr("Cancel"), role: "cancel" },
      { id: "remove", label: tr("Remove"), role: "destructive" },
    ],
  });
  if (r.action !== "remove") return;
  if (await removePhone(d.id)) toast(tr("Removed %{name}", { name: d.name }));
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
      <PaneHeader title={tr("Phone")} />
      <Group title={tr("Shepherd's iPhone app")}>
        <Row
          label={tr("Phone access")}
          dot={s() ? phoneDotClass(s()!) : "bg-faint"}
          detail={s() ? phoneStateText(s()!) : undefined}
          warn={errorAt("access") ?? (s()?.enabled && s()?.error ? s()!.error : undefined)}
          last
        >
          <Button label={tr("Pair iPhone…")} size="small" disabled={!s()?.enabled} tooltip={s()?.enabled ? undefined : tr("Turn on Phone access first")} onPress={() => pairing.set(true)} />
          <Toggle checked={!!s()?.enabled} onChange={(e) => void toggle(e.checked)} accessibilityLabel={tr("Phone access")} />
        </Row>
      </Group>
      <Group title={tr("Paired phones")} trailing={tr("Shepherd's iPhone app")}>
        <If when={devices().length > 0} else={<EmptyRow text={tr("No paired phones")} />}>
          <Each of={devices()} key={(d) => d.id}>
            {(d) => (
              <View accessibilityLabel={tr("Phone %{name}, %{state}", { name: d().name, state: phoneSeenText(d()) })}>
                <Row label={d().name} dot={d().online ? "bg-success" : "bg-faint"} detail={`${phoneSeenText(d())} · ${d().fingerprint}`} last={d().id === devices()[devices().length - 1]?.id}>
                  <Button label={tr("Remove…")} size="small" variant="destructive" onPress={() => void confirmRemove(d())} />
                </Row>
              </View>
            )}
          </Each>
        </If>
      </Group>
      <If when={s()?.push}>
        <PushGroup />
      </If>
      <Group title={tr("Relay")} trailing={tr("Shepherd's iPhone app")}>
        <Row
          label={tr("Address")}
          warn={errorAt("relay")}
          accessory={
            <If when={suggested()}>
              <UseRelay relay={suggested()!.endpoint} onPress={useSuggested} />
            </If>
          }
        >
          <Input
            value={relayShown()}
            onChange={({ value }) => endpoint.set(value)}
            onBlur={() => void saveRelay()}
            onSubmit={() => void saveRelay()}
            placeholder={suggested()?.endpoint ?? "relay.example.net:7440"}
            accessibilityLabel={tr("Relay address")}
            autoCorrect={false}
            autoCapitalize="none"
            class={FIELD}
          />
        </Row>
        <Row label="TLS" help={tr("Use wss:// once the relay has a certificate.")}>
          <Toggle checked={!!s()?.relay?.useTls} disabled={!s()?.relay} onChange={(e) => void save({ useTls: e.checked }, "relay")} accessibilityLabel={tr("Relay TLS")} />
        </Row>
        <Row
          label={tr("Operator token")}
          help={s()?.hasToken ? tr("Saved on this Mac. Enter a new one to replace it.") : tr("The relay's operator token, entered once.")}
          warn={errorAt("token")}
          last={!s()?.fingerprint}
        >
          <Input
            value={token()}
            masked
            onChange={({ value }) => token.set(value)}
            onBlur={() => void saveToken()}
            onSubmit={() => void saveToken()}
            placeholder={s()?.hasToken ? tr("Saved") : tr("Token")}
            accessibilityLabel={tr("Operator token")}
            autoCorrect={false}
            autoCapitalize="none"
            class={FIELD}
          />
        </Row>
        <If when={s()?.fingerprint}>
          <Row label={tr("This Mac's key")} help={tr("Your phone shows this key when it pairs: check that they match.")} last>
            <Value mono text={s()!.fingerprint!} />
          </Row>
        </If>
      </Group>
      <AlmaGroup />
      <PairPhoneSheet open={pairing()} onClose={() => pairing.set(false)} />
    </>
  );
}

/** Notifications on the paired phones: Apple takes them only with the app's push certificate. */
function PushGroup() {
  const p = () => phoneSettings()!.push!;
  const file = signal<string | null>(null);
  const password = signal("");
  const error = signal("");
  const busy = signal(false);
  const choose = async () => {
    const [path] = await chooseFiles();
    if (!path) return;
    error.set("");
    password.set("");
    file.set(path);
  };
  const use = async () => {
    if (!file() || busy()) return;
    busy.set(true);
    error.set("");
    try {
      await setPushCert({ file: file()!, password: password() });
      file.set(null);
      password.set("");
    } catch (e) {
      error.set((e as Error).message ?? String(e));
    } finally {
      busy.set(false);
    }
  };
  const test = async () => {
    error.set("");
    try {
      const r = await testPush();
      toast(tr(r.sent === 1 ? "Sent to 1 phone" : "Sent to %{n} phones", { n: r.sent }));
    } catch (e) {
      error.set((e as Error).message ?? String(e));
    }
  };
  const remove = async () => {
    const r = await AlertDialog.show({
      title: tr("Remove the push certificate?"),
      description: tr("Your phones get no notifications from this Mac until you choose one again."),
      actions: [
        { id: "cancel", label: tr("Cancel"), role: "cancel" },
        { id: "remove", label: tr("Remove"), role: "destructive" },
      ],
    });
    if (r.action === "remove") await setPushCert({ remove: true }).catch((e) => error.set((e as Error).message));
  };
  const until = () => (p().expiresMs ? new Date(p().expiresMs!).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" }) : "");
  return (
    <Group title={tr("Notifications")} trailing={tr("Shepherd's iPhone app")} help={tr("They go through Apple, so they name the agent, its project and what kind of answer it waits for, never the command or the reply.")}>
      <Row
        label={tr("Push certificate")}
        dot={p().error ? "bg-warning" : p().on ? "bg-success" : "bg-faint"}
        detail={p().on ? `${p().app} · ${tr("until %{date}", { date: until() })}` : tr("None")}
        help={p().on ? undefined : tr("The app's Apple push certificate with its private key, as a .p12 file.")}
        warn={file() ? undefined : error() || p().error}
        last={!file()}
      >
        <If when={p().on && !file()}>
          <Button label={tr("Send a Test")} size="small" disabled={!p().phones} tooltip={p().phones ? undefined : tr("Turn on notifications in Shepherd on the phone first")} onPress={() => void test()} />
          <Button label={tr("Remove…")} size="small" variant="destructive" onPress={() => void remove()} />
        </If>
        <Button label={p().on ? tr("Replace…") : tr("Choose…")} size="small" onPress={() => void choose()} />
      </Row>
      <If when={file()}>
        <Row label={tr("Its password")} detail={file()!.split("/").pop()} warn={error() || undefined} last>
          <Input value={password()} masked autoFocus onChange={({ value }) => password.set(value)} onSubmit={() => void use()} accessibilityLabel={tr("Certificate password")} class={FIELD} />
          <Button label={tr("Use")} size="small" variant="prominent" disabled={busy()} onPress={() => void use()} />
        </Row>
      </If>
    </Group>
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
  // The latest code asked for wins: an earlier one answering late is already superseded.
  let asked = 0;
  const fetchLink = async () => {
    const n = ++asked;
    error.set("");
    pairing.set(null);
    try {
      const p = await pairPhone();
      if (n !== asked) return;
      pairing.set(p);
      nowMs.set(Date.now());
    } catch (e) {
      if (n === asked) error.set((e as Error).message ?? String(e));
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
    toast(tr("Paired: %{name}", { name: p.name }));
    closing = setTimeout(close, 1200);
  });
  const left = () => (pairing() ? pairing()!.expMs - nowMs() : 0);
  const expired = () => !!pairing() && left() <= 0;
  return (
    <Dialog
      open={props.open}
      onOpenChange={(e) => !e.open && close()}
      accessibilityLabel={tr("Pair iPhone")}
      animation="fade"
      backdropClass="bg-transparent"
      class={`m-auto w-[400px] max-w-full items-center gap-4 p-5 ${dialogSurface()}`}
    >
      <View class="w-full gap-1">
        <Text role="header" class="text-[15px] font-semibold text-foreground">
          {tr("Pair iPhone")}
        </Text>
        <Text class="text-[12px] leading-[16px] text-muted-foreground">{tr("Open the Camera on your iPhone and point it at the code. It works once, for a few minutes.")}</Text>
      </View>
      <If
        when={done()}
        else={
          <View class="h-[248px] w-[248px] items-center justify-center rounded-[10px] border border-line bg-white p-1">
            <If when={pairing() && !expired()} else={<Text class="text-[12px] text-[#6e6e73]">{expired() ? tr("This code has expired.") : error() ? "" : tr("Making a code…")}</Text>}>
              <Image src={pairing()!.png} accessibilityLabel={tr("Pairing QR code")} class="h-[236px] w-[236px]" />
            </If>
          </View>
        }
      >
        <View class="h-[248px] w-[248px] items-center justify-center">
          <Text class="text-[15px] font-semibold text-foreground">{tr("Paired: %{name}", { name: done()! })}</Text>
        </View>
      </If>
      <If when={error()}>
        <CodeText class="w-full text-[12px] leading-[16px] text-destructive" text={error()} />
      </If>
      <If when={pairing() && !done()}>
        <View class="w-full overflow-hidden rounded-[10px] border border-line bg-card">
          <Row label={tr("This Mac's key")} detail={pairing()!.fingerprint}>
            <View />
          </Row>
          <Row label={expired() ? tr("Expired") : tr("Expires in")} last>
            <Text class="font-mono text-[12px] text-muted-foreground" accessibilityLabel={expired() ? tr("Expired") : tr("Expires in %{time}", { time: countdownText(left()) })}>
              {expired() ? "—" : countdownText(left())}
            </Text>
          </Row>
        </View>
        <Text class="w-full text-[11px] leading-[15px] text-muted-foreground">{tr("The phone shows this key before it pairs: check that they match. Anyone with the code can pair until it is used.")}</Text>
      </If>
      <View class="w-full flex-row items-center justify-end gap-2">
        <If when={expired()}>
          <Button label={tr("New Code")} onPress={() => void fetchLink()} />
        </If>
        <Button
          label={tr("Copy Link")}
          disabled={!pairing() || expired() || !!done()}
          onPress={() => void Clipboard.writeText(pairing()!.link).then(() => toast(tr("Copied the pairing link")), () => {})}
        />
        <Button label={tr("Done")} variant="prominent" onPress={close} />
      </View>
    </Dialog>
  );
}
