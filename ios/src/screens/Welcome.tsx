// First run: pair this iPhone with a Mac. The Mac shows a QR code ("Pair iPhone…"); the iPhone's
// Camera reads it and opens Shepherd with the link (the `ade` scheme), or the user copies the
// link and pastes it here. Before Pair, the preview names the Mac and shows its fingerprint to
// compare with the one the Mac shows.
import { Clipboard, Scroll, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { offerLink, pairError, pairing, pairPending, pending } from "../store";
import { ShepherdAvatar } from "../ui/Icon";
import { Button, groupFingerprint, Section, InfoRow } from "../ui/kit";

export function Welcome() {
  const showScan = signal(false);
  const typed = signal("");
  const paste = async () => {
    try {
      const text = await Clipboard.readText();
      if (!text.trim()) return void offerLink("");
      offerLink(text);
    } catch {
      offerLink("");
    }
  };
  const expires = () => {
    const ms = (pending()?.preview.expMs ?? 0) - Date.now();
    if (ms <= 0) return "expired";
    const min = Math.max(1, Math.round(ms / 60_000));
    return `in ${min} min`;
  };
  return (
    <Scroll class="flex-1 bg-background" contentClass="pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] gap-4" keyboardDismissMode="interactive">
      <View class="items-center gap-3 px-8 pt-12">
        <ShepherdAvatar size={96} mood={pending() ? "happy" : "sit"} />
        <Text role="header" class="text-[32px] font-bold text-foreground">
          Shepherd
        </Text>
        <Text class="text-center text-[17px] leading-[23px] text-muted-foreground">Your Mac's agents and Shepherd's threads, on your iPhone.</Text>
      </View>

      <If
        when={pending()}
        else={
          <View class="gap-3 px-6 pt-4">
            <Button label="Scan QR Code" icon="target" onPress={() => showScan.set(!showScan())} />
            <If when={showScan()}>
              <View accessibilityLabel="How to scan" class="gap-1.5 rounded-[14px] bg-well px-4 py-3">
                <Text class="text-[15px] leading-[21px] text-foreground">1. On your Mac, open Shepherd's Settings ▸ Machines and choose Pair iPhone….</Text>
                <Text class="text-[15px] leading-[21px] text-foreground">2. Open the Camera on this iPhone and point it at the code.</Text>
                <Text class="text-[15px] leading-[21px] text-foreground">3. Tap the Shepherd banner that appears. This screen shows who you're pairing with.</Text>
              </View>
            </If>
            <Button label="Paste Link" kind="secondary" icon="copy" onPress={() => void paste()} />
            <View class="flex-row items-center gap-2">
              <Input
                accessibilityLabel="Pairing link"
                placeholder="ade://pair#…"
                autoCapitalize="none"
                autoCorrect={false}
                returnKeyType="go"
                value={typed()}
                onChange={(e) => typed.set(e.value)}
                onSubmit={() => offerLink(typed())}
                class="min-h-[44px] flex-1 rounded-[10px] bg-field border border-input px-3 text-[15px] text-foreground"
              />
            </View>
            <If when={typed().trim()}>
              <Button label="Use This Link" kind="secondary" onPress={() => offerLink(typed())} />
            </If>
          </View>
        }
      >
        {(p) => (
        <View class="gap-3 pt-2">
          <Section title="Pair with" label="Pairing preview" footer="Check that this fingerprint matches the one your Mac shows next to the code.">
            <InfoRow label="Mac" value={p().preview.name} />
            <InfoRow label="Fingerprint" value={groupFingerprint(p().preview.fingerprint)} mono />
            <InfoRow label="Relay" value={`${p().preview.relay.endpoint}${p().preview.relay.useTls ? " (TLS)" : ""}`} />
            <InfoRow label="Link expires" value={expires()} last />
          </Section>
          <View class="gap-2.5 px-6">
            <Button label="Pair" busy={pairing()} onPress={() => void pairPending()} />
            <Button label="Cancel" kind="plain" disabled={pairing()} onPress={() => pending.set(null)} />
          </View>
        </View>
        )}
      </If>

      <If when={pairError()}>
        <View accessibilityLabel="Pairing error" class="mx-6 rounded-[12px] bg-danger-tint px-4 py-3">
          <Text class="text-[15px] leading-[21px] text-destructive">{pairError()}</Text>
        </View>
      </If>
      <Text class="px-8 pb-6 text-center text-[13px] leading-[18px] text-faint">
        Everything between this iPhone and your Mac is end-to-end encrypted. Your relay passes it on without being able to read it.
      </Text>
    </Scroll>
  );
}
