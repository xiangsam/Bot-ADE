// Pairing: the first run, and Pair Another Mac (`onDone`: then a page with a way back). The Mac shows a QR code ("Pair iPhone…"); the iPhone's
// Camera reads it and opens Shepherd with the link (the `ade` scheme), or the user copies the
// link and pastes it here. Before Pair, the preview names the Mac and shows its fingerprint to
// compare with the one the Mac shows.
import { cleanup, Clipboard, Scroll, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { DEVICE } from "../platform/device";
import { dropPending, offerLink, pairError, pairPage, pairing, pairPending, pending, pendingAgain, skipPending } from "../store";
import { ShepherdAvatar } from "../ui/Icon";
import { Button, groupFingerprint, Header, InfoRow, Section } from "../ui/kit";

export function Welcome(props: { onDone?: () => void; onBack?: () => void }) {
  pairPage.set(true);
  let here = true;
  // Left without pairing: the link isn't offered again.
  cleanup(() => {
    here = false;
    pairPage.set(false);
    if (!pairing() && props.onDone) dropPending();
    pairError.set(null);
  });
  const pair = async () => {
    // (Left meanwhile, or another link came: what shows now stays.)
    if ((await pairPending()) && here && !pending()) props.onDone?.();
  };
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
    <View class="flex-1 bg-background">
    <If when={props.onDone}>
      <Header title="Pair Another Mac" onBack={props.onBack} />
    </If>
    <Scroll class="flex-1" contentClass={`w-full max-w-[560px] self-center gap-4 pb-[env(safe-area-inset-bottom)] ${props.onDone ? "" : "pt-[env(safe-area-inset-top)]"}`} keyboardDismissMode="interactive">
      <If when={!props.onDone}>
      <View class="items-center gap-3 px-8 pt-12">
        <ShepherdAvatar size={96} mood={pending() ? "happy" : "sit"} />
        <Text role="header" class="text-[32px] font-bold text-foreground">
          Shepherd
        </Text>
        <Text class="text-center text-[17px] leading-[23px] text-muted-foreground">{`Your Mac's agents and Shepherd's threads, on your ${DEVICE}.`}</Text>
      </View>
      </If>

      <If
        when={pending()}
        else={
          <View class="gap-3 px-6 pt-4">
            <Button label="Scan QR Code" icon="target" onPress={() => showScan.set(!showScan())} />
            <If when={showScan()}>
              <View accessibilityLabel="How to scan" class="gap-1.5 rounded-[14px] bg-well px-4 py-3">
                <Text class="text-[15px] leading-[21px] text-foreground">1. On {props.onDone ? "the other" : "your"} Mac, open Shepherd's Settings ▸ Phone and choose Pair iPhone…{DEVICE === "iPad" ? " (it pairs iPads too)." : "."}</Text>
                <Text class="text-[15px] leading-[21px] text-foreground">2. Open the Camera on this {DEVICE} and point it at the code.</Text>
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
          <If when={pendingAgain()}>
            <Text class="px-7 text-[13px] leading-[18px] text-muted-foreground">This Mac is already paired. {"Pairing again replaces the old pairing here. That Mac lists the old one under Paired phones until you remove it."}</Text>
          </If>
          <View class="gap-2.5 px-6">
            <Button label="Pair" busy={pairing()} onPress={() => void pair()} />
            <Button label="Cancel" kind="plain" disabled={pairing()} onPress={skipPending} />
          </View>
        </View>
        )}
      </If>

      <If when={pairError()}>
        <View accessibilityLabel="Pairing error" class="mx-6 rounded-[12px] bg-danger-tint px-4 py-3">
          <Text class="text-[15px] leading-[21px] text-destructive-text">{pairError()}</Text>
        </View>
      </If>
      <Text class="px-8 pb-6 text-center text-[13px] leading-[18px] text-faint">
        {`Everything between this ${DEVICE} and your Mac is end-to-end encrypted. Your relay passes it on without being able to read it.`}
      </Text>
    </Scroll>
    </View>
  );
}
