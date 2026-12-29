// Settings: what one changes, on one page, in as few words as it takes. What is only looked up (a Mac's
// fingerprint, its relay, this device's id there) is on that Mac's own page, with Forget.
import { appInfo, Scroll, Text, View } from "nsh";
import { AlertDialog } from "nsh/base";
import { AppSettings } from "nsh/mobile";
import { fingerprint, fromB64url } from "../remote/bytes";
import { appearance, setAppearance } from "../platform/appearance";
import { DEVICE } from "../platform/device";
import { allowed, cardSupport, level, refusals, setLevel, setWants, wants, type Level } from "../platform/notify";
import { forgetMac, macName, macs, type Mac } from "../store";
import { TopFade } from "../ui/Fade";
import { Segmented } from "../ui/Segmented";
import { ActionRow, groupFingerprint, Header, InfoRow, NavRow, Section, SwitchRow } from "../ui/kit";

const stateWord = (m: Mac) => (m.status().state === "online" ? "Online" : m.status().state === "connecting" ? "Connecting" : "Offline");

const openSystem = () => void AppSettings.open().catch(() => {});

/** What each choice tells, in one line under it. */
const TELLS: Record<Level, string> = {
  off: "They go through Apple with names only, never what an agent says.",
  needs: "Approvals, choices, errors and reminders.",
  all: "What needs you, and when work finishes.",
};

function NotifySection() {
  const now = () => (allowed() === "granted" ? level() : "off");
  /** Why none come though they are on, when a Mac can't send them. */
  const missing = () => {
    const m = now() === "off" ? undefined : macs().find((x) => refusals()[x.key]);
    return m && (refusals()[m.key] === "other_app" ? `${macName(m)}'s push certificate is for another app.` : `${macName(m)} needs a push certificate: Settings ▸ Phone there.`);
  };
  const choose = async (l: Level) => {
    if (!(await setLevel(l)) && allowed() === "denied") openSystem();
  };
  const off = () => cardSupport() === "off";
  return (
    <>
      <If when={allowed() !== "none"}>
        <Section title="Notifications" label="Notifications" footer={allowed() === "denied" ? `Turned off in the ${DEVICE}'s Settings.` : (missing() ?? TELLS[now()])}>
          <View class="p-2.5">
            <Segmented label="Notifications" value={now()} onChange={(l) => void choose(l)} options={[{ value: "off", label: "Off" }, { value: "needs", label: "Needs You" }, { value: "all", label: "Everything" }]} />
          </View>
        </Section>
      </If>
      <If when={cardSupport() !== "none"}>
        <Section label="Lock screen" footer={off() ? `Live Activities are off in the ${DEVICE}'s Settings.` : undefined}>
          <SwitchRow label="Show on Lock Screen" on={wants().card && !off()} onChange={(card) => (off() ? openSystem() : setWants({ card }))} />
        </Section>
      </If>
    </>
  );
}

export function Settings(props: { onBack?: () => void; onPair: () => void; onMac: (key: string) => void }) {
  return (
    <View class="flex-1 bg-background">
      <Header title="Settings" onBack={props.onBack} backLabel="Home" />
      <TopFade />
      <Scroll class="flex-1" contentClass="w-full max-w-[720px] self-center gap-3 pb-[env(safe-area-inset-bottom)]">
        <NotifySection />
        <Section title={macs().length > 1 ? "Macs" : "Mac"} label="Paired Macs">
          <Each of={macs()} key={(m) => m.key}>
            {(m) => <NavRow label={macName(m())} value={stateWord(m())} dot={m().status().state === "online" ? "success" : "faint"} onPress={() => props.onMac(m().key)} />}
          </Each>
          <ActionRow label="Pair Another Mac" onPress={props.onPair} />
        </Section>
        <Section title="Appearance" label="Appearance">
          <View class="p-2.5">
            <Segmented label="Appearance" value={appearance()} onChange={setAppearance} options={[{ value: "system", label: "System" }, { value: "light", label: "Light" }, { value: "dark", label: "Dark" }]} />
          </View>
        </Section>
        <Text class="px-8 pb-4 pt-4 text-center text-[13px] text-faint">{`Shepherd ${appInfo().version ?? ""} (${appInfo().build ?? ""})`}</Text>
      </Scroll>
    </View>
  );
}

/** One paired Mac: what to compare when in doubt, and Forget, which drops this device's keys for it (the
 * Mac still lists the device until it is removed there, which the question says). */
export function MacPage(props: { id: string; onBack: () => void }) {
  const mac = () => macs().find((m) => m.key === props.id);
  return (
    <View class="flex-1 bg-background">
      <Header title={mac() ? macName(mac()!) : "Mac"} onBack={props.onBack} backLabel="Settings" />
      <TopFade />
      <Scroll class="flex-1" contentClass="w-full max-w-[720px] self-center gap-3 pb-[env(safe-area-inset-bottom)]">
        <If when={mac()}>
          <MacDetails mac={mac()!} onGone={props.onBack} />
        </If>
      </Scroll>
    </View>
  );
}

function MacDetails(props: { mac: Mac; onGone: () => void }) {
  const rec = () => props.mac.record;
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
      description: `To use it again, pair with a new QR code. Remove this ${DEVICE} in the Mac's Settings too.`,
      actions: [
        { id: "cancel", label: "Cancel", role: "cancel" },
        { id: "forget", label: "Forget", role: "destructive" },
      ],
    });
    if (r.action !== "forget") return;
    await forgetMac(props.mac);
    // (With none left the app is at its welcome page.)
    if (macs().length) props.onGone();
  };
  return (
    <>
      <Section title="Connection" label="Connection">
        <InfoRow label="Status" value={props.mac.status().state === "offline" ? (props.mac.status().error ?? "Offline") : stateWord(props.mac)} />
        <InfoRow label="Relay" value={rec().relay.endpoint} />
        <InfoRow label="Relay encryption" value={rec().relay.useTls ? "TLS" : "No TLS"} last />
      </Section>
      <Section title="Pairing" label="Pairing" footer="Both should match what the Mac shows in Settings ▸ Phone.">
        <InfoRow label="Fingerprint" value={fp()} mono />
        <InfoRow label={`This ${DEVICE}`} value={rec().device.id} mono last />
      </Section>
      <Section>
        <ActionRow label="Forget This Mac" destructive onPress={() => void forget()} />
      </Section>
    </>
  );
}
