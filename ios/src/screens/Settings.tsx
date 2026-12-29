// Settings: each paired Mac (its name, fingerprint and relay; this device's id there) with Forget,
// which drops this device's keys for it (the Mac still lists the device until it is removed there,
// which the question says), and Pair Another Mac.
import { appInfo, Scroll, Text, View } from "nsh";
import { AlertDialog } from "nsh/base";
import { AppSettings } from "nsh/mobile";
import { fingerprint, fromB64url } from "../remote/bytes";
import { appearance, setAppearance } from "../platform/appearance";
import { DEVICE } from "../platform/device";
import { allowed, cardSupport, refusals, setWants, turnOn, wants } from "../platform/notify";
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

/** A line with a switch. */
function SwitchRow(props: { label: string; note?: string; on: boolean; onChange: (on: boolean) => void; last?: boolean }) {
  return (
    <View role="switch" accessibilityLabel={props.label} accessibilityState={{ checked: props.on }} onPress={() => props.onChange(!props.on)} class={`min-h-[50px] flex-row items-center gap-3 px-4 py-2 active:bg-pressed ${props.last ? "" : "border-b border-line"}`}>
      <View class="min-w-0 flex-1">
        <Text class="text-[16px] text-foreground">{props.label}</Text>
        <If when={props.note}>
          <Text class="text-[13px] leading-[17px] text-muted-foreground">{props.note}</Text>
        </If>
      </View>
      <View class={`h-[31px] w-[51px] justify-center rounded-full p-[2px] transition-colors duration-[180ms] ${props.on ? "bg-primary" : "bg-selection"}`} style={{ pointerEvents: "none" }}>
        <View class={`h-[27px] w-[27px] rounded-full bg-white shadow-sm transition-transform duration-[180ms] ${props.on ? "translate-x-[20px]" : ""}`} />
      </View>
    </View>
  );
}

/** What this device is told of, and the lock screen's card. Two choices, both on. */
function NotifySection() {
  const w = () => wants();
  const no = () => {
    const names = macs().filter((m) => refusals()[m.key]);
    if (!w().on || !names.length) return "";
    const m = names[0];
    return refusals()[m.key] === "other_app" ? `${macName(m)}'s push certificate is for another app.` : `${macName(m)} has no push certificate yet. Choose it there, in Settings ▸ Phone.`;
  };
  const toggle = async (on: boolean) => {
    if (!on) return setWants({ on: false });
    if (!(await turnOn()) && allowed() === "denied") void AppSettings.open().catch(() => {});
  };
  return (
    <If when={allowed() !== "none" || cardSupport() !== "none"}>
      <Section title="Notifications" label="Notifications" footer={no() || (allowed() === "denied" ? `They are off for Shepherd in the ${DEVICE}'s Settings.` : "They pass through Apple, so they name the agent and what it waits for, never a command or a reply.")}>
        <If when={allowed() !== "none"}>
          <SwitchRow label="Notifications" note="When an agent needs you or fails, and reminders" on={w().on && allowed() === "granted"} onChange={(on) => void toggle(on)} last={!w().on && cardSupport() === "none"} />
          <If when={w().on && allowed() === "granted"}>
            <SwitchRow label="When Work Finishes" note="Your agents, and news in Shepherd's threads" on={w().done} onChange={(done) => setWants({ done })} last={cardSupport() === "none"} />
          </If>
        </If>
        <If when={cardSupport() !== "none"}>
          <SwitchRow label="Lock Screen Status" note={cardSupport() === "off" ? `Live Activities are off in the ${DEVICE}'s Settings` : "How many need you and how many work, on the lock screen and in the Dynamic Island"} on={w().card && cardSupport() === "on"} onChange={(card) => (cardSupport() === "off" ? void AppSettings.open().catch(() => {}) : setWants({ card }))} last />
        </If>
      </Section>
    </If>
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
        <NotifySection />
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
