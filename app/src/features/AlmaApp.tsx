// Settings ▸ Phone ▸ Alma app: Alma's own iPhone and iPad app as a way into Shepherd. The core answers
// it (core/src/alma), straight on this network or over the user's relay; here are the switch, the
// way, and the code the app scans. The code stays valid until a new one is made.
import { Clipboard, effect, Image, signal, Text, View } from "nsh";
import { AlertDialog, Dialog, Input, TextView } from "nsh/base";
import type { AlmaPairing, AlmaSettings } from "../lib/core";
import { almaSettings, pairAlma, refreshAlma, resetAlma, setAlma, toast } from "../store";
import { UseRelay } from "./UseRelay";
import { markdownClasses } from "../ui/markdown";
import { Button } from "../ui/Button";
import { Group, Row } from "../ui/Form";
import { Segmented } from "../ui/Segmented";
import { Toggle } from "../ui/Toggle";
import { CodeText } from "./Machines";
import { dialogSurface } from "../ui/glass";
import { tr } from "../lib/i18n";

/** Where the core stands with Alma's app, in a few words. */
export function almaStateText(s: Pick<AlmaSettings, "enabled" | "state" | "way" | "phones">): string {
  if (!s.enabled || s.state === "off") return tr("Off");
  if (s.state === "connecting") return s.way === "relay" ? tr("Connecting to the relay…") : tr("Starting…");
  if (s.state === "error") return tr("Not working");
  return s.phones > 0 ? tr("Phone connected") : tr("Ready for your phone");
}

export function almaDotClass(s: Pick<AlmaSettings, "enabled" | "state">): string {
  if (!s.enabled || s.state === "off") return "bg-faint";
  return s.state === "online" ? "bg-success" : s.state === "connecting" ? "bg-warning" : "bg-destructive";
}

/** What the core says went wrong, in the chosen language. */
export function almaErrorText(text: string): string {
  const port = /^Port (\d+) is in use\.$/.exec(text);
  if (port) return tr("Port %{port} is in use.", { port: port[1]! });
  const at = /^Can't reach the relay at (.+)\.$/.exec(text);
  if (at) return tr("Can't reach the relay at %{relay}.", { relay: at[1]! });
  const said = /^The relay answered (\d+)\.$/.exec(text);
  if (said) return tr("The relay answered %{code}.", { code: said[1]! });
  return tr(text);
}

const FIELD = "h-[24px] w-[220px] rounded-[6px] border border-input bg-field px-2 text-[12px] text-foreground focus:outline-2 focus:outline-ring";
type Field = "address" | "port" | "relay" | "key";
type At = Field | "access";

export function AlmaGroup() {
  void refreshAlma();
  const s = () => almaSettings();
  const showing = signal(false);
  /** What is typed and not yet kept. */
  const typed = signal<Partial<Record<Field, string>>>({});
  /** What the core refused last, said under the row it came from. */
  const error = signal<{ at: At; text: string } | null>(null);
  const errorAt = (at: At) => (error()?.at === at ? almaErrorText(error()!.text) : undefined);
  const forget = (at: At) => error.update((e) => (e?.at === at ? null : e));
  // The core says how it stands now: what the switch was refused before is over.
  effect(() => {
    if (almaSettings()) forget("access");
  });
  /** Relay chosen with no relay set: kept once there is an address, and until then the way in stays as it is. */
  const wantsRelay = signal(false);
  const way = () => (wantsRelay() ? "relay" : (s()?.way ?? "direct"));
  /** What the code holds changed: a phone paired before has the old one. */
  const rescan = signal(false);
  const saved = (f: Field) => (f === "port" ? String(s()?.port ?? "") : f === "key" ? "" : (s()?.[f] ?? ""));
  const shown = (f: Field) => typed()[f] ?? saved(f);
  const params = (f: Field, v: string) => (f === "port" ? { port: Number(v) } : { [f]: v });
  const save = async (p: Parameters<typeof setAlma>[0], at: At) => {
    error.set(null);
    try {
      const was = s()?.enabled;
      await setAlma(p);
      if (p.way === "relay") wantsRelay.set(false);
      if (was && (p.way || p.relay || p.address !== undefined || p.port)) rescan.set(true);
      return true;
    } catch (e) {
      error.set({ at, text: (e as Error).message ?? String(e) });
      return false;
    }
  };
  const keep = async (f: Field) => {
    const v = typed()[f]?.trim();
    if (v === undefined || v === saved(f)) return forget(f);
    const p = f === "relay" && v && wantsRelay() ? { relay: v, way: "relay" as const } : params(f, v);
    if (await save(p, f)) typed.update((t) => ({ ...t, [f]: undefined }));
  };
  const toggle = async (on: boolean) => {
    // What is typed but not yet kept goes with the switch.
    let p: Parameters<typeof setAlma>[0] = { enabled: on, ...(on && wantsRelay() ? { way: "relay" as const } : {}) };
    if (on) for (const f of way() === "relay" ? (["relay", "key"] as const) : (["address", "port"] as const)) if (typed()[f]?.trim()) p = { ...p, ...params(f, typed()[f]!.trim()) };
    if (await save(p, on && way() === "relay" && !shown("relay").trim() ? "relay" : "access")) typed.set({});
  };
  const choose = (to: AlmaSettings["way"]) => {
    error.set(null);
    if (to === "relay" && !s()?.relay) return wantsRelay.set(true);
    wantsRelay.set(false);
    if (to !== s()?.way) void save({ way: to }, "access");
  };
  const broken = () => s()?.state === "error" || !!s()?.error;
  const needsKey = () => !s()?.hasKey;
  // (`placeholder` is read inside: read where the field is made, a change would make another field, and lose what is being typed.)
  const field = (f: Field, label: string, placeholder: () => string) => (
    <Input
      value={shown(f)}
      masked={f === "key"}
      onChange={({ value }) => (forget(f), typed.update((t) => ({ ...t, [f]: value })))}
      onBlur={() => void keep(f)}
      onSubmit={() => void keep(f)}
      placeholder={placeholder()}
      accessibilityLabel={label}
      autoCorrect={false}
      autoCapitalize="none"
      class={f === "key" && s()?.ownKey ? FIELD.replace("w-[220px]", "w-[130px]") : FIELD}
    />
  );
  return (
    <>
      <Group title={tr("Alma's iPhone app")} help={tr("Use Alma's iPhone and iPad app with the agents on this Mac and your other machines. Alma can change its app at any time, so an update may break this.")}>
        <Row
          label={tr("Allow Alma's app")}
          dot={s() ? almaDotClass(s()!) : "bg-faint"}
          detail={s() ? [wantsRelay() && s()!.enabled ? tr("Still on this network until you enter a relay") : almaStateText(s()!), ...(rescan() && s()!.state === "online" && !broken() ? [tr("Scan the code again on each phone.")] : [])] : undefined}
          warn={errorAt("access") ?? (s()?.enabled && s()?.error ? almaErrorText(s()!.error!) : undefined)}
        >
          <Button label={tr("Show Code…")} size="small" disabled={!s()?.enabled || broken()} tooltip={!s()?.enabled ? tr("Turn on Alma's app first") : broken() ? tr("It isn't working yet, so a phone couldn't connect") : undefined} onPress={() => (rescan.set(false), showing.set(true))} />
          <Toggle checked={!!s()?.enabled} onChange={(e) => void toggle(e.checked)} accessibilityLabel={tr("Allow Alma's app")} />
        </Row>
        <Row label={tr("Connect over")} help={tr("This network: the phone is on the same Wi-Fi or VPN as this Mac. Relay: from anywhere, through Shepherd's relay or an alma-relay.")}>
          <Segmented<AlmaSettings["way"]>
            label={tr("Connect over")}
            value={way()}
            onChange={choose}
            options={[
              { value: "direct", label: tr("This network") },
              { value: "relay", label: tr("Relay") },
            ]}
          />
        </Row>
        <If
          when={way() === "relay"}
          else={
            <>
              <Row label={tr("This Mac's address")} help={tr("It is part of the code: scan the code again after changing it.")} warn={errorAt("address")}>
                {field("address", tr("This Mac's address"), () => "192.168.1.20")}
              </Row>
              <Row label={tr("Port")} warn={errorAt("port")} last>
                {field("port", tr("Port"), () => "7450")}
              </Row>
            </>
          }
        >
          <Row label={tr("Address")} help={tr("It is part of the code: scan the code again after changing it.")} warn={errorAt("relay")}
            accessory={
              <If when={s()?.suggestedRelay}>
                <UseRelay relay={s()!.suggestedRelay!} onPress={() => void save({ relay: s()!.suggestedRelay!, ...(wantsRelay() ? { way: "relay" as const } : {}) }, "relay").then((ok) => ok && typed.update((t) => ({ ...t, relay: undefined })))} />
              </If>
            }
          >
            {field("relay", tr("Alma relay address"), () => s()?.suggestedRelay ?? "http://relay.example.net:7440")}
          </Row>
          <Row
            label={tr("Operator token or key")}
            help={s()?.hasKey ? tr("Saved on this Mac. Enter a new one to replace it.") : tr("Shepherd's relay: its operator token. An alma-relay: its key, if it has one.")} warn={errorAt("key")} last>
            {field("key", tr("Alma relay key"), () => s()?.hasKey ? tr("Saved") : tr("Token"))}
            <If when={s()?.ownKey}>
              <Button label={tr("Remove")} size="small" accessibilityLabel={tr("Remove the relay key")} onPress={() => void save({ key: "" }, "key")} />
            </If>
          </Row>
          {/* Where to find it, whole and across the row: the paths are the point. */}
          <If when={needsKey()}>
            <View class="gap-1 px-3.5 pb-2.5">
              <Text class="text-[11px] leading-[15px] text-muted-foreground">{tr("For Shepherd's relay, run this on its server:")}</Text>
              <TextView markdown="`sudo cat /etc/ade-relay/operator-token`" selectable classes={markdownClasses("text-[11px] leading-[15px]")} />
              <Text class="text-[11px] leading-[15px] text-muted-foreground">{tr("No such file? It is operatorToken in ~/.ade/remote/daemon.json on a machine that uses the relay.")}</Text>
            </View>
          </If>
        </If>
      </Group>
      <AlmaCodeSheet open={showing()} onClose={() => showing.set(false)} />
    </>
  );
}

/** The code, large, with Copy Link and New Code…. */
function AlmaCodeSheet(props: { open: boolean; onClose: () => void }) {
  const code = signal<AlmaPairing | null>(null);
  const error = signal("");
  // The latest code asked for wins, and none lands in a sheet since closed.
  let asked = 0;
  const load = async (first?: () => Promise<unknown>) => {
    const n = ++asked;
    error.set("");
    code.set(null);
    try {
      await first?.();
      const c = await pairAlma();
      if (n === asked) code.set(c);
    } catch (e) {
      if (n === asked) error.set((e as Error).message ?? String(e));
    }
  };
  const close = () => {
    asked++;
    code.set(null);
    props.onClose();
  };
  effect(() => {
    if (props.open) void load();
  });
  const renew = async () => {
    const r = await AlertDialog.show({
      title: tr("Make a new code?"),
      description: tr("Every phone and iPad using the old code is cut off at once, and has to scan the new one."),
      actions: [
        { id: "cancel", label: tr("Cancel"), role: "cancel" },
        { id: "new", label: tr("New Code"), role: "destructive" },
      ],
    });
    if (r.action === "new") await load(resetAlma);
  };
  return (
    <Dialog
      open={props.open}
      onOpenChange={(e) => !e.open && close()}
      accessibilityLabel={tr("Connect Alma's app")}
      animation="fade"
      backdropClass="bg-transparent"
      class={`m-auto w-[400px] max-w-full items-center gap-4 p-5 ${dialogSurface()}`}
    >
      <View class="w-full gap-1">
        <Text role="header" class="text-[15px] font-semibold text-foreground">
          {tr("Connect Alma's app")}
        </Text>
        <Text class="text-[12px] leading-[16px] text-muted-foreground">{error() ? "" : tr("Scan this with Alma on your iPhone or iPad.")}</Text>
      </View>
      <If when={!error()}>
      <View class="h-[248px] w-[248px] items-center justify-center rounded-[10px] border border-line bg-white p-1">
        <If when={code()} else={<Text class="text-[12px] text-[#6e6e73]">{tr("Making a code…")}</Text>}>
          <Image src={code()!.png} accessibilityLabel={tr("Alma QR code")} class="h-[236px] w-[236px]" />
        </If>
      </View>
      </If>
      <If when={error()}>
        <CodeText class="w-full text-[12px] leading-[16px] text-destructive" text={almaErrorText(error())} />
      </If>
      <If when={!error()}>
        <Text class="w-full text-[11px] leading-[15px] text-muted-foreground">{tr("Anyone with this code can use your agents, until you make a new one.")}</Text>
      </If>
      <View class="w-full flex-row items-center gap-2">
        <Button label={tr("New Code…")} disabled={!code()} onPress={() => void renew()} />
        <View class="flex-1" />
        <Button
          label={tr("Copy Link")}
          disabled={!code()}
          onPress={() => void Clipboard.writeText(code()!.link).then(() => toast(tr("Copied the pairing link")), () => {})}
        />
        <Button label={tr("Done")} variant="prominent" onPress={close} />
      </View>
    </Dialog>
  );
}
