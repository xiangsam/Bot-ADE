// Settings ▸ Machines: this Mac and the machines paired with it over the relay, and the sheet that
// adds one from the pairing link `ade-core serve pair` prints there. The core's hub holds the links
// and the keys; this pane only shows them and asks it to pair, reconnect, rename or remove.
import { Clipboard, effect, signal, Text, View } from "nsh";
import { AlertDialog, Dialog, Input } from "nsh/base";
import type { Machine, MachineState, PairPreview } from "../lib/core";
import type { PendingRevoke } from "../store";
import { listTime } from "../lib/format";
import { coreInfo, dismissRevoke, localName, machines, pendingRevokes, pairMachine, parsePairLink, reconnectMachine, removeMachine, renameMachine, toast } from "../store";
import { Button } from "../ui/Button";
import { DisclosureRow, EmptyRow, Group, PaneHeader, Row, Value } from "../ui/Form";
import { Icon } from "../ui/Icon";
import { PickDown, type PickItem } from "../ui/PickMenu";
import { dialogSurface } from "../ui/glass";
import { tint } from "../ui/theme";
import { codeSpans } from "./Composer";
import { fill, tr } from "../lib/i18n";
import { tip } from "../ui/Tip";
import { OtherMacs } from "./OtherMacs";

/** Words with `commands` in them: the commands monospaced, as the user would type them. VoiceOver
 * (and tests) read it without the backticks. */
export function CodeText(props: { text: string; class: string }) {
  return (
    <Text class={props.class} accessible accessibilityLabel={props.text.replace(/`/g, "")}>
      <Each of={codeSpans(props.text)} key="index">
        {(span) => <Text class={span().code ? "font-mono" : ""}>{span().text}</Text>}
      </Each>
    </Text>
  );
}

/** A machine's dot: green online (this Mac too), amber connecting, red when it refused or can't
 * talk to this Mac, grey offline or removing. */
export function machineDotClass(state: MachineState): string {
  if (state === "online" || state === "local") return "bg-success";
  if (state === "connecting") return "bg-warning";
  if (state === "revoked" || state === "incompatible") return "bg-destructive";
  return "bg-faint";
}

type StateOf = Pick<Machine, "state" | "lastSeenMs" | "name" | "error">;
/** "Online", "Offline · last seen 14:02", "Connecting…": where a machine stands, in a few words. In
 * English: the sidebar and New Agent's menu say it too, and they aren't translated yet. */
export const machineStateText = (m: StateOf) => stateWords(m, fill);
/** The same, in Settings' language. */
const machineStateTr = (m: StateOf) => stateWords(m, tr);
function stateWords(m: StateOf, tr: (text: string, vars?: Record<string, string>) => string): string {
  switch (m.state) {
    case "local":
      return tr("This Mac");
    case "online":
      return tr("Online");
    case "connecting":
      return tr("Connecting…");
    case "offline":
      return m.lastSeenMs ? tr("Offline · last seen %{time}", { time: tr(listTime(m.lastSeenMs)) }) : tr("Offline");
    case "revoked":
      return tr("Access revoked");
    case "incompatible":
      return tr("Needs an update");
    case "removing":
      return tr("Removing…");
  }
}

/** What went wrong pairing (the core's error `kind`), in words that say what to do next. */
export function pairErrorText(e: { kind?: string; message?: string }, preview?: PairPreview | null): string {
  if (e.kind === "own_link") return tr("This link is this Mac's own. Paste it in Shepherd on your other Mac.");
  if (e.kind === "phone_link") return tr("That link is for an iPhone. On the other Mac, open Settings ▸ Machines and choose Pair a Mac….");
  if (preview?.kind === "mac")
    switch (e.kind) {
      case "link_used":
      case "unauthorized":
        return tr("This link was already used, or has been replaced. Make a new one on the other Mac.");
      case "link_pending":
        return tr("The other Mac hasn't let this link in yet. Try again in a few seconds; if it still fails, make a new link there.");
      case "route_offline":
        return tr("The other Mac isn't on the relay. It has to be awake with Shepherd open, and Settings ▸ Machines there has to let your other Macs in.");
    }
  switch (e.kind) {
    case "link_invalid":
      return tr("That isn't a pairing link. Paste the whole ade://pair#… line, from `ade-core serve pair` on the machine or Pair a Mac… on another Mac.");
    case "link_expired":
      return tr("This link has expired. Make a new one where it came from.");
    case "link_used":
      return tr("This link was already used. On the machine, run `ade-core serve devices` to see who paired.");
    case "relay_unreachable":
      return preview
        ? tr("Couldn't reach the relay at %{relay}. Check that it is running and that this Mac can reach it.", { relay: preview.relay.endpoint })
        : tr("Couldn't reach the relay. Check that it is running and that this Mac can reach it.");
    case "route_offline":
      return tr(
        "The machine's daemon isn't connected to the relay. Start it there: `sudo systemctl start ade-core` (or `systemctl --user start ade-core` for a per-user install). If it is running, `ade-core serve status` says why (for example, the relay refused its token).",
      );
    case "route_starting":
      return tr("The machine is just reconnecting to the relay. Try again in a few seconds.");
    case "unauthorized":
      return tr("The machine refused this Mac. Run `ade-core serve pair` there for a new link.");
    case "identity_changed":
      return tr("Machine identity changed: it answered with a key that isn't the one in the link. Don't pair until you know why.");
    case "incompatible":
      return tr("Update Shepherd on %{name}: its core and this Mac's can't talk to each other.", { name: preview?.name ?? tr("the machine") });
    default:
      return e.message || tr("Couldn't pair with the machine.");
  }
}

/** Why a machine stopped, and what brings it back (said once, in red). */
export const refusedText = (m: Machine) =>
  m.state === "revoked"
    ? tr(m.mac ? "%{reason} To use it again, pair it with a new link from that Mac." : "%{reason} To use it again, pair it with a new link from the machine.", { reason: m.error ?? tr("%{name} revoked this Mac's access.", { name: m.name }) })
    : (m.error ?? tr("Update Shepherd on %{name}.", { name: m.name }));

/** A removed machine still out of reach: what happens, and how to cut it off at once. */
export const tombstoneText = (m: Machine) =>
  m.mac ? tr("Waiting for %{name} to drop this Mac (up to 30 seconds). To cut it off now, remove this Mac there, in Settings ▸ Machines.", { name: m.name }) :
  tr("Waiting for %{name} to drop this Mac (up to 30 seconds). To cut it off now, run `%{command}` there.", { name: m.name, command: `ade-core serve devices rm ${m.device ?? "d_…"}` });

const relayText = (m: Machine) => (m.relay ? `${m.relay.endpoint} · ${m.relay.useTls ? "TLS" : tr("E2EE over ws")}` : "");
/** The "0.18.15" of "0.18.15 (1a2b3c4)", as numbers; null for anything else. */
const semver = (v: string | undefined) => {
  const m = v?.match(/^(\d+)\.(\d+)\.(\d+)/);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
};
/** Whether a machine's core is older than this Mac's (both known). */
export function coreBehind(theirs: string | undefined, ours: string | undefined): boolean {
  const a = semver(theirs), b = semver(ours);
  if (!a || !b) return false;
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i]! < b[i]!;
  return false;
}
/** "(older than this Mac's)", or "(newer than this Mac's · update Shepherd here)": which one to update. */
export const versionNote = (theirs: string | undefined, ours: string | undefined) =>
  coreBehind(theirs, ours) ? tr(" (older than this Mac's)") : coreBehind(ours, theirs) ? tr(" (newer than this Mac's · update Shepherd here)") : "";
/** "Linux x86_64 · core 0.16.81 (older than this Mac's) · herdr-core 0.1.23" (or "herdr-core not running"). */
const systemText = (m: Machine) =>
  [[m.os === "darwin" ? "macOS" : m.os, m.arch].filter(Boolean).join(" "), m.core ? `core ${m.core}${versionNote(m.core, coreInfo().version)}` : "", m.hc ? `herdr-core ${m.hc}${m.hcConnected === false ? tr(" (not connected)") : ""}` : m.hcConnected === false ? (m.hcProblem ?? tr("herdr-core not running")) : ""]
    .filter(Boolean)
    .join(" · ");
const statusText = (m: Machine) =>
  [machineStateTr(m), m.state === "online" && m.rttMs != null ? `${Math.round(m.rttMs)} ms` : ""].filter(Boolean).join(" · ");

async function confirmRemove(m: Machine) {
  const r = await AlertDialog.show({
    title: tr("Remove %{name}?", { name: m.name }),
    description: tr("Revokes this Mac's access to %{name}. Its agents leave the sidebar here; they keep running there.", { name: m.name }),
    actions: [
      { id: "cancel", label: tr("Cancel"), role: "cancel" },
      { id: "remove", label: tr("Remove"), role: "destructive" },
    ],
  });
  if (r.action !== "remove") return;
  const done = await removeMachine(m.slug);
  if (done && !done.pending) toast(tr("Removed %{name}", { name: m.name }));
}

async function askRename(m: Machine) {
  const r = await AlertDialog.show({
    title: tr("Rename Machine"),
    description: tr("Only this Mac uses the name."),
    input: { defaultValue: m.name, placeholder: tr("Machine name"), selectTextOnFocus: true },
    actions: [
      { id: "cancel", label: tr("Cancel"), role: "cancel" },
      { id: "rename", label: tr("Rename") },
    ],
  });
  if (r.action === "rename" && typeof r.value === "string" && r.value.trim() && r.value.trim() !== m.name) await renameMachine(m.slug, r.value.trim());
}

function StateLine(props: { state: MachineState; text: string }) {
  return (
    <View class="flex-row items-center gap-1.5">
      <View class={`h-[6px] w-[6px] rounded-full ${machineDotClass(props.state)}`} />
      <Text class="text-[12px] text-muted-foreground">{props.text}</Text>
    </View>
  );
}

/** The "⋯" at a row's trailing edge: a short menu of the row's actions. */
function MoreMenu(props: { a11y: string; items: () => PickItem[] }) {
  return (
    <PickDown
      label=""
      a11y={props.a11y}
      width={200}
      placement="bottom"
      align="end"
      items={props.items}
      trigger={
        <View
          focusable
          role="button"
          accessibilityLabel={props.a11y}
          tooltip={tip(tr("Actions"))}
          class="-mr-1.5 h-[24px] w-[28px] shrink-0 items-center justify-center rounded-[6px] hover:bg-hover active:bg-pressed aria-expanded:bg-selection focus-visible:outline-2 focus-visible:outline-ring"
        >
          <Icon name="more" size={16} tint={tint("muted-foreground")} />
        </View>
      }
    />
  );
}

/** One paired machine: its name, state and system, its actions behind "⋯", its keys and relay
 * behind Details. */
function MachineCard(props: { machine: () => Machine }) {
  const m = () => props.machine();
  const removing = () => m().state === "removing";
  const refused = () => m().state === "revoked" || m().state === "incompatible";
  const details = signal(false);
  // Reconnect pressed: "Trying…" until the hub moves the machine on (or gives up), as a reconnect
  // that changes nothing at once said nothing at all.
  const trying = signal(false);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pressedIn: MachineState | undefined;
  effect(() => {
    const st = m().state;
    if (trying() && pressedIn !== undefined && st !== pressedIn) stopTrying();
  });
  const stopTrying = () => {
    clearTimeout(timer);
    trying.set(false);
    pressedIn = undefined;
  };
  const reconnect = async () => {
    pressedIn = m().state;
    trying.set(true);
    timer = setTimeout(stopTrying, 10_000);
    // Refused: the toast says why, and there is nothing to wait for.
    if ((await reconnectMachine(m().slug)) === undefined) stopTrying();
  };
  const actions = (): PickItem[] => [
    // A machine that revoked this Mac takes a new pairing, not a reconnect.
    {
      label: trying() ? tr("Trying…") : tr("Reconnect"),
      icon: "refresh",
      disabled: m().state === "online" || m().state === "revoked" || trying(),
      onSelect: () => void reconnect(),
    },
    { label: tr("Rename…"), icon: "pencil", onSelect: () => void askRename(m()) },
    { type: "separator" },
    { label: tr("Remove…"), icon: "close", destructive: true, onSelect: () => void confirmRemove(m()) },
  ];
  return (
    <Group a11y={tr("Machine %{name}, %{state}", { name: m().name, state: machineStateTr(m()) })}>
      {/* A refusal is said once, in red; any other error is a grey detail. */}
      <Row
        label={m().name}
        dot={machineDotClass(m().state)}
        detail={[statusText(m()), removing() || refused() ? "" : (m().error ?? ""), systemText(m())]}
        warn={refused() ? refusedText(m()) : undefined}
      >
        <If when={trying()}>
          <Text class="text-[12px] text-muted-foreground">{tr("Trying…")}</Text>
        </If>
        {/* A long name gives way, not the menu. */}
        <If when={!removing()}>
          <MoreMenu a11y={tr("Actions for %{name}", { name: m().name })} items={actions} />
        </If>
      </Row>
      {/* Removed while out of reach: what happens next, and how to cut it off at once. */}
      <If when={removing()}>
        <View class="border-b border-line px-3.5 py-2">
          <CodeText class="text-[12px] leading-[17px] text-muted-foreground" text={tombstoneText(m())} />
        </View>
      </If>
      <DisclosureRow label={tr("Details")} a11y={tr("Details for %{name}", { name: m().name })} open={details()} onToggle={() => details.set(!details())} last={!details()} />
      <If when={details()}>
        <Row label={tr("Machine's key")}>
          <Value mono text={m().fingerprint ?? "…"} />
        </Row>
        <Row label={tr("This Mac's key")} help={tr(KEYS_NOTE)} last={!m().relay}>
          <Value mono text={m().deviceFingerprint ?? "…"} />
        </Row>
        <If when={m().relay}>
          <Row label={tr("Relay")} last>
            <Value text={relayText(m())} />
          </Row>
        </If>
      </If>
    </Group>
  );
}

/** Where the keys live: agents on this Mac can read them (said once, where the keys are shown). */
export const KEYS_NOTE = "Kept in ~/.ade/remote/machines.json. Agents running on this Mac can read that file, as they can read your SSH keys.";

/** A machine removed while this Mac couldn't reach it: its key for this Mac still works there
 * until the command runs on it. Kept until the user dismisses it. */
function RevokeCard(props: { revoke: () => PendingRevoke }) {
  const r = () => props.revoke();
  const copy = () =>
    Clipboard.writeText(r().command).then(
      () => toast(tr("Copied. Run it on %{name}.", { name: r().name })),
      () => toast(tr("Couldn't copy the command."), "error"),
    );
  return (
    <Group a11y={tr("Not yet revoked on %{name}", { name: r().name })}>
      <Row label={r().name} dot="bg-destructive" last={!!r().mac} detail={r().mac ? tr("Not yet removed there: Settings ▸ Machines on that Mac") : tr("Not yet revoked")} help={r().mac ? tr("This Mac can still get in there until you remove it in Settings ▸ Machines on that Mac.") : tr("This Mac's key still works there until you run this command on it.")}>
        <Button label={tr("Dismiss")} size="small" onPress={() => void dismissRevoke(r().device)} />
      </Row>
      <If when={!r().mac}>
      <View class="min-h-[40px] flex-row items-center gap-3 px-3.5 py-[7px]">
        <Text class="min-w-0 flex-1 font-mono text-[12px] text-foreground" style={{ numberOfLines: 2 }}>
          {r().command}
        </Text>
        <Button label={tr("Copy")} accessibilityLabel={tr("Copy Command")} icon="copy" size="small" onPress={() => void copy()} />
      </View>
      </If>
    </Group>
  );
}

export function MachinesPane() {
  const adding = signal(false);
  const local = () => machines().find((m) => m.slug === "local");
  const remotes = () => machines().filter((m) => m.slug !== "local");
  return (
    <>
      <PaneHeader title={tr("Machines")}>
        <Button label={tr("Add Machine…")} size="small" onPress={() => adding.set(true)} />
      </PaneHeader>
      <Group>
        <Row label={local()?.name ?? tr(localName())} detail={[coreInfo().version ? `core ${coreInfo().version}` : "", coreInfo().hc ? `herdr-core ${coreInfo().hc}` : ""].filter(Boolean).join(" · ") || undefined} last>
          <StateLine state="local" text={tr("This Mac")} />
        </Row>
      </Group>
      <If
        when={remotes().length > 0}
        else={
          <Group>
            <EmptyRow text={tr("No other machines")} />
          </Group>
        }
      >
        <Each of={remotes()} key={(m) => m.slug}>
          {(m) => <MachineCard machine={m} />}
        </Each>
      </If>
      <Each of={pendingRevokes()} key={(r) => r.device}>
        {(r) => <RevokeCard revoke={r} />}
      </Each>
      <OtherMacs />
      <AddMachineSheet open={adding()} onClose={() => adding.set(false)} />
    </>
  );
}

/** Add Machine: paste the link, see whose it is (name, relay, fingerprint, expiry), then pair. */
export function AddMachineSheet(props: { open: boolean; onClose: () => void }) {
  const link = signal("");
  const preview = signal<PairPreview | null>(null);
  const error = signal("");
  const busy = signal(false);
  let asked = 0;
  const check = (text: string) => {
    link.set(text);
    preview.set(null);
    error.set("");
    const t = text.trim();
    if (!t) return;
    const n = ++asked;
    parsePairLink(t).then(
      (p) => n === asked && preview.set(p),
      (e) => n === asked && error.set(pairErrorText(e)),
    );
  };
  const close = () => {
    asked++;
    link.set("");
    preview.set(null);
    error.set("");
    props.onClose();
  };
  const add = async () => {
    const p = preview();
    if (!p || busy()) return;
    busy.set(true);
    error.set("");
    try {
      const m = await pairMachine(link().trim());
      toast(tr("Paired with %{name}", { name: m.name }));
      close();
    } catch (e) {
      error.set(pairErrorText(e as { kind?: string; message?: string }, p));
    } finally {
      busy.set(false);
    }
  };
  return (
    <Dialog
      open={props.open}
      onOpenChange={(e) => !e.open && !busy() && close()}
      accessibilityLabel={tr("Add Machine")}
      animation="fade"
      backdropClass="bg-transparent"
      class={`m-auto w-[480px] max-w-full gap-4 p-5 ${dialogSurface()}`}
    >
      <View class="gap-1">
        <Text role="header" class="text-[15px] font-semibold text-foreground">
          {tr("Add Machine")}
        </Text>
        <CodeText class="text-[12px] leading-[16px] text-muted-foreground" text={tr("Paste a link from `ade-core serve pair` on a Linux machine, or from Settings ▸ Machines ▸ Pair a Mac… on another Mac. A link works once, for a few minutes.")} />
      </View>
      <Input
        autoFocus
        value={link()}
        onChange={({ value }) => check(value)}
        onSubmit={() => void add()}
        placeholder="ade://pair#…"
        accessibilityLabel={tr("Pairing link")}
        autoCorrect={false}
        autoCapitalize="none"
        class={`h-[30px] rounded-[7px] border bg-field px-2.5 font-mono text-[12px] text-foreground focus:outline-2 focus:outline-ring ${error() ? "border-destructive" : "border-input"}`}
      />
      <If when={preview()}>
        <View class="overflow-hidden rounded-[10px] border border-line bg-card" accessibilityLabel={tr("Pairing preview")}>
          <Row label={tr("Name")} detail={preview()!.name}>
            <View />
          </Row>
          <Row label={tr("Relay")} detail={`${preview()!.relay.endpoint} · ${preview()!.relay.useTls ? "TLS" : tr("E2EE over ws")}`}>
            <View />
          </Row>
          <Row label={tr("Fingerprint")} detail={preview()!.fingerprint}>
            <View />
          </Row>
          <Row label={tr("Expires")} detail={tr(listTime(preview()!.expMs))} last>
            <View />
          </Row>
        </View>
        <Text class="text-[11px] leading-[15px] text-muted-foreground">{tr("Check that the fingerprint is the one shown there before you add it.")}</Text>
      </If>
      <If when={error()}>
        <CodeText class="text-[12px] leading-[16px] text-destructive" text={error()} />
      </If>
      <View class="flex-row items-center justify-end gap-2">
        <Button label={tr("Cancel")} disabled={busy()} onPress={close} />
        <Button label={busy() ? tr("Pairing…") : tr("Add")} variant="prominent" disabled={busy() || !preview()} onPress={() => void add()} />
      </View>
    </Dialog>
  );
}
