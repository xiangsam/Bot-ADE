// Settings: the paired Mac (its name, fingerprint and relay; this iPhone's device id there) and
// Forget This Mac, which drops this iPhone's keys. The Mac still lists the iPhone until it is
// removed there, which the footer says.
import { appInfo, Scroll, Text, View } from "nsh";
import { AlertDialog } from "nsh/base";
import { fingerprint, fromB64url } from "../remote/bytes";
import { forgetMac, macName, record, status } from "../store";
import { Button, groupFingerprint, Header, InfoRow, Section } from "../ui/kit";

export function Settings(props: { onBack: () => void }) {
  const rec = () => record();
  const fp = () => {
    try {
      return groupFingerprint(fingerprint(fromB64url(rec()!.dk)));
    } catch {
      return "—";
    }
  };
  const forget = async () => {
    const r = await AlertDialog.show({
      title: `Forget ${macName()}?`,
      description: "This iPhone deletes its keys for this Mac. To use it again, pair with a new QR code. Remove this iPhone in the Mac's Settings too.",
      actions: [
        { id: "cancel", label: "Cancel", role: "cancel" },
        { id: "forget", label: "Forget", role: "destructive" },
      ],
    });
    if (r.action === "forget") await forgetMac();
  };
  return (
    <View class="flex-1 bg-background">
      <Header title="Settings" onBack={props.onBack} backLabel="Home" />
      <Scroll class="flex-1" contentClass="gap-2 pb-[env(safe-area-inset-bottom)]">
        <If when={rec()}>
          <Section title="Paired Mac" label="Paired Mac" footer="Compare the fingerprint with the one your Mac shows for this iPhone's pairing.">
            <InfoRow label="Name" value={macName()} />
            <InfoRow label="Fingerprint" value={fp()} mono />
            <InfoRow label="Relay" value={`${rec()!.relay.endpoint}${rec()!.relay.useTls ? " (TLS)" : " (no TLS)"}`} />
            <InfoRow label="Connection" value={status().state === "online" ? "Online" : status().state === "connecting" ? "Connecting" : status().error ?? "Offline"} />
            <InfoRow label="This iPhone on the Mac" value={rec()!.device.id} mono last />
          </Section>
          <View class="px-4 pt-4">
            <Button label="Forget This Mac" kind="destructive" onPress={() => void forget()} />
          </View>
        </If>
        <Text class="px-8 pt-6 text-center text-[13px] text-faint">{`Shepherd ${appInfo().version ?? ""} (${appInfo().build ?? ""})`}</Text>
      </Scroll>
    </View>
  );
}
