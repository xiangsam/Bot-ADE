// Settings: each paired Mac (its name, fingerprint and relay; this device's id there) with Forget,
// which drops this device's keys for it (the Mac still lists the device until it is removed there,
// which the question says), and Pair Another Mac.
import { appInfo, Scroll, Text, View } from "nsh";
import { AlertDialog } from "nsh/base";
import { fingerprint, fromB64url } from "../remote/bytes";
import { appearance, setAppearance } from "../platform/appearance";
import { DEVICE } from "../platform/device";
import { forgetMac, macName, macs, several, type Mac } from "../store";
import { TopFade } from "../ui/Fade";
import { Segmented } from "../ui/Segmented";
import { ActionRow, Button, groupFingerprint, Header, InfoRow, Section } from "../ui/kit";

function PairedMac(props: { mac: Mac }) {
  const rec = () => props.mac.record;
  const status = () => props.mac.status();
  const name = () => macName(props.mac);
  const fp = () => {
    try {
      return groupFingerprint(fingerprint(fromB64url(rec().dk)));
    } catch {
      return "—";
    }
  };
  const forget = async () => {
    const r = await AlertDialog.show({
      title: `Forget ${name()}?`,
      description: `This ${DEVICE} deletes its keys for this Mac. To use it again, pair with a new QR code. Remove this ${DEVICE} in the Mac's Settings too.`,
      actions: [
        { id: "cancel", label: "Cancel", role: "cancel" },
        { id: "forget", label: "Forget", role: "destructive" },
      ],
    });
    if (r.action === "forget") await forgetMac(props.mac);
  };
  return (
    <View>
      <Section title={several() ? name() : "Paired Mac"} label={several() ? `Paired Mac: ${name()}` : "Paired Mac"} named={several()}>
        <If when={!several()}>
          <InfoRow label="Name" value={name()} />
        </If>
        <InfoRow label="Fingerprint" value={fp()} mono note="Compare it with the one that Mac shows for this pairing." />
        <InfoRow label="Relay" value={`${rec().relay.endpoint}${rec().relay.useTls ? " (TLS)" : " (no TLS)"}`} />
        <InfoRow label="Connection" value={status().state === "online" ? "Online" : status().state === "connecting" ? "Connecting" : status().error ?? "Offline"} />
        <InfoRow label={`This ${DEVICE} on the Mac`} value={rec().device.id} mono />
        <ActionRow label={several() ? `Forget ${name()}` : "Forget This Mac"} destructive onPress={() => void forget()} />
      </Section>
    </View>
  );
}

export function Settings(props: { onBack?: () => void; onPair: () => void }) {
  return (
    <View class="flex-1 bg-background">
      <Header title="Settings" onBack={props.onBack} backLabel="Home" />
      <TopFade />
      <Scroll class="flex-1" contentClass="w-full max-w-[720px] self-center gap-3 pb-[env(safe-area-inset-bottom)]">
        <Section title="Appearance" label="Appearance">
          <View class="p-2.5">
            <Segmented label="Appearance" value={appearance()} onChange={setAppearance} options={[{ value: "system", label: "System" }, { value: "light", label: "Light" }, { value: "dark", label: "Dark" }]} />
          </View>
        </Section>
        <Each of={macs()} key={(m) => m.key}>
          {(m) => <PairedMac mac={m()} />}
        </Each>
        <View class="px-4 pt-4">
          <Button label="Pair Another Mac" kind="secondary" onPress={props.onPair} />
        </View>
        <Text class="px-8 pt-4 text-center text-[13px] text-faint">{`Shepherd ${appInfo().version ?? ""} (${appInfo().build ?? ""})`}</Text>
      </Scroll>
    </View>
  );
}
