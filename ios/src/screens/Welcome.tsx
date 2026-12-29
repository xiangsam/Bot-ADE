// Pairing: the first run, and Pair Another Mac (`onDone`: then a page with a way back). The Mac shows a QR code ("Pair iPhone…"); the iPhone's
// Camera reads it and opens Shepherd with the link (the `ade` scheme), or the user copies the
// link and pastes it here. Before Pair, the preview names the Mac and shows its fingerprint to
// compare with the one the Mac shows.
import { cleanup, Clipboard, computed, Scroll, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { DEVICE } from "../platform/device";
import { dropPending, offerLink, pairError, pairPage, pairing, pairPending, pending, pendingAgain, skipPending } from "../store";
import { ShepherdAvatar } from "../ui/Icon";
import { Button, groupFingerprint, Header, InfoRow, Section } from "../ui/kit";
import { Banner } from "../ui/parts";
import { type } from "../ui/type";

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
  const now = signal(Date.now());
  const tick = setInterval(() => now.set(Date.now()), 1000);
  cleanup(() => clearInterval(tick));
  const expires = computed(() => {
    const secs = Math.ceil(((pending()?.preview.expMs ?? 0) - now()) / 1000);
    return secs <= 0 ? "Expired" : secs < 60 ? `In ${secs} s` : `In ${Math.round(secs / 60)} min`;
  });
  return (
    <View class="flex-1 bg-background">
    <If when={props.onDone}>
      <Header title="Pair Another Mac" onBack={props.onBack} />
    </If>
    <Scroll class="flex-1" contentClass={`w-full max-w-[560px] self-center gap-4 pb-[env(safe-area-inset-bottom)] ${props.onDone ? "" : "pt-[env(safe-area-inset-top)]"}`} keyboardDismissMode="interactive">
      <If when={!props.onDone}>
      <View class="items-center gap-3 px-8 pt-12">
        <ShepherdAvatar size={96} mood={pending() ? "happy" : "sit"} />
        <Text role="header" class={`${type.title} text-foreground`}>
          Shepherd
        </Text>
        <Text class={`${type.body} text-center text-muted-foreground`}>{`Your Mac's agents, on your ${DEVICE}.`}</Text>
      </View>
      </If>

      <If
        when={pending()}
        else={
          <View class="gap-3 px-4 pt-4">
            {/* (The Camera is the system's: there is nothing to press here, only what to do.) */}
            <View accessibilityLabel="How to scan" class="gap-2 rounded-[14px] bg-well px-4 py-3">
              <Text role="header" class={`${type.body} font-semibold text-foreground`}>Scan QR Code</Text>
              <Text class={`${type.body} text-foreground`}>{`1. On ${props.onDone ? "the other" : "your"} Mac: Settings ▸ Phone ▸ Pair iPhone…${DEVICE === "iPad" ? " (iPads too)" : ""}`}</Text>
              <Text class={`${type.body} text-foreground`}>{`2. Point this ${DEVICE}'s Camera at the code.`}</Text>
            </View>
            <Button label="Paste Link" kind="secondary" icon="copy" onPress={() => void paste()} />
            <Input
              accessibilityLabel="Pairing link"
              placeholder="ade://pair#…"
              autoCapitalize="none"
              autoCorrect={false}
              returnKeyType="go"
              value={typed()}
              onChange={(e) => typed.set(e.value)}
              onSubmit={() => offerLink(typed())}
              class={`${type.body} min-h-[50px] rounded-[10px] border border-input bg-field px-3 text-foreground`}
            />
            <If when={typed().trim()}>
              <Button label="Use This Link" kind="secondary" onPress={() => offerLink(typed())} />
            </If>
          </View>
        }
      >
        {(p) => (
        <View class="gap-3 pt-2">
          <Section title="Pair with" label="Pairing preview" footer="Must match the fingerprint on your Mac.">
            <InfoRow label="Mac" value={p().preview.name} />
            <InfoRow label="Relay" value={`${p().preview.relay.endpoint}${p().preview.relay.useTls ? " (TLS)" : ""}`} />
            <InfoRow label="Link expires" value={expires()} />
            <InfoRow label="Fingerprint" value={groupFingerprint(p().preview.fingerprint)} mono last />
          </Section>
          <If when={pendingAgain()}>
            <Text class={`${type.note} px-8 text-muted-foreground`}>This Mac is already paired. Pairing again replaces that; remove the old one on your Mac, under Paired phones.</Text>
          </If>
          <View class="gap-2 px-4">
            <Button label="Pair" busy={pairing()} onPress={() => void pair()} />
            <Button label="Cancel" kind="plain" disabled={pairing()} onPress={skipPending} />
          </View>
        </View>
        )}
      </If>

      <If when={pairError()}>
        <Banner class="mx-4" tone="danger" label="Pairing error" text={pairError() ?? ""} lines={6} />
      </If>
      <Text class={`${type.note} px-8 pb-6 text-center text-muted-foreground`}>End-to-end encrypted. The relay can't read it.</Text>
    </Scroll>
    </View>
  );
}
