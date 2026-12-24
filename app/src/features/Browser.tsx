// The browser pane: a web page beside the chat, for an agent here or on another machine alike. Its
// start page lists what runs in the project, so most pages are a press away; an address typed is
// that machine's ("3000" is its localhost:3000).
import { Clipboard, computed, effect, openUrl, Scroll, signal, Text, untracked, View, WebView } from "nsh";
import { Input } from "nsh/base";
import { Menu } from "nsh/desktop";
import { agentById, agentOffline, errorText, filesOf, isRemote, machineBySlug, machineName, offlineText, refreshFiles, runScript, refreshScripts, scriptsOf, toast, toggleBrowser, turnTick } from "../store";
import { browserUrl, forgetWebPage, holdPage, machineUrl, noteError, noteLoaded, noteNavigation, openPage, readAddress, refreshPorts, reopenPage, retryPage, shownAddress, webPage, webPorts } from "../lib/web";
import { Button, IconButton } from "../ui/Button";
import { Icon, type IconName } from "../ui/Icon";
import { WHEEL_LINE } from "../ui/motion";
import { PaneResizer, shownPaneWidth } from "../ui/PaneResizer";
import { Spinner } from "../ui/Status";
import { tint } from "../ui/theme";
import { tip } from "../ui/Tip";

/** How often the start page looks for new servers, and a page not there yet is asked for again. */
const LOOK_MS = 3_000;
const HOLD_MS = 4 * 60_000;

function Row(props: { icon: IconName; name: string; detail?: string; label: string; onPress: () => void }) {
  return (
    <View
      role="button"
      focusable
      accessibilityLabel={props.label}
      onPress={props.onPress}
      class="mx-1.5 h-[30px] flex-row items-center gap-2 rounded-[6px] px-2 hover:bg-hover active:bg-pressed focus-visible:outline-2 focus-visible:outline-ring"
    >
      <Icon name={props.icon} size={13} tint={tint("muted-foreground")} />
      <Text class="shrink text-[13px] text-foreground" style={{ numberOfLines: 1 }}>
        {props.name}
      </Text>
      <Text class="min-w-0 flex-1 text-right text-[12px] text-muted-foreground" style={{ numberOfLines: 1 }}>
        {props.detail ?? ""}
      </Text>
    </View>
  );
}
const Heading = (props: { text: string }) => (
  <Text role="header" class="px-3.5 pb-1 pt-3 text-[11px] font-medium text-muted-foreground">
    {props.text}
  </Text>
);

/** No page yet: the project's servers, its scripts that start one, its own pages, then what else runs there. */
function Start(props: { id: string }) {
  const a = () => agentById(props.id);
  const where = () => (isRemote(a()) ? machineName(a()?.machine) : "this Mac");
  const off = computed(() => agentOffline(a()));
  effect(() => {
    if (off()) return;
    const id = props.id;
    const look = () => void refreshPorts(id);
    look();
    void refreshScripts(id);
    void refreshFiles(id);
    const t = setInterval(look, LOOK_MS);
    return () => clearInterval(t);
  });
  const ports = () => webPorts(props.id)?.list ?? [];
  const mine = () => ports().filter((p) => p.project);
  const others = () => ports().filter((p) => !p.project);
  const servers = () => scriptsOf(props.id).filter((x) => x.service && x.run?.state !== "running");
  // An index first, then the shallowest.
  const html = computed(() =>
    (filesOf(props.id) ?? [])
      .filter((f) => /\.html?$/i.test(f) && !f.split("/").some((x) => x.startsWith(".")))
      .sort((x, y) => x.split("/").length - y.split("/").length || Number(/index\.html?$/i.test(y)) - Number(/index\.html?$/i.test(x)) || x.localeCompare(y))
      .slice(0, 6),
  );
  const go = (port: number) => void openPage(props.id, { url: `http://localhost:${port}` });
  return (
    <Scroll wheelLineHeight={WHEEL_LINE} class="min-h-0 flex-1" contentClass="pb-4">
      <If when={!off() && !webPorts(props.id)?.error} else={<Text class="px-3.5 py-4 text-[12px] leading-[17px] text-muted-foreground">{off() ? offlineText(a()!) : webPorts(props.id)?.error}</Text>}>
        <Heading text="Running in this project" />
        <Each of={mine()} key={(p) => p.port}>
          {(p) => <Row icon="browser" name={`localhost:${p().port}`} detail={p().command} label={`Open localhost:${p().port}`} onPress={() => go(p().port)} />}
        </Each>
        <If when={!mine().length}>
          <Text class="px-3.5 py-1 text-[12px] leading-[17px] text-muted-foreground">
            {!webPorts(props.id)?.list ? "Looking…" : `No server yet. One started on ${where()} shows here by itself.`}
          </Text>
        </If>
        <If when={servers().length}>
          <Heading text="Start a server" />
          <Each of={servers()} key={(x) => x.name}>
            {(x) => <Row icon="play" name={x().name} detail={x().source === "package.json" ? undefined : x().command} label={`Run ${x().name}`} onPress={() => void runScript(props.id, x().name)} />}
          </Each>
        </If>
        <If when={html().length}>
          <Heading text="Pages in this project" />
          <Each of={html()} key={(f) => f}>
            {(f) => <Row icon="doc" name={f()} label={`Open ${f()}`} onPress={() => void openPage(props.id, { path: f() })} />}
          </Each>
        </If>
        <If when={others().length}>
          <Heading text={`Also running on ${where()}`} />
          <Each of={others()} key={(p) => p.port}>
            {(p) => <Row icon="browser" name={`localhost:${p().port}`} detail={[p().command, p().folder].filter(Boolean).join(" · ")} label={`Open localhost:${p().port}`} onPress={() => go(p().port)} />}
          </Each>
        </If>
      </If>
    </Scroll>
  );
}

/** Instead of a page: what is wrong with it, and what there is to do. */
function Problem(props: { title: string; detail?: string; busy?: boolean; onRetry?: () => void; onServers?: () => void }) {
  return (
    <View class="flex-1 items-center justify-center gap-1.5 px-8 pb-10" role="status">
      <If when={props.busy}>
        <Spinner size={14} />
      </If>
      <Text class="text-center text-[13px] font-medium text-foreground">{props.title}</Text>
      <If when={props.detail}>
        <Text class="text-center text-[12px] leading-[17px] text-muted-foreground" style={{ numberOfLines: 5 }}>
          {props.detail}
        </Text>
      </If>
      <If when={props.onRetry}>
        <View class="flex-row gap-2 pt-2">
          <Button label="Try Again" size="small" onPress={() => props.onRetry?.()} />
          <Button label="Running Servers" size="small" onPress={() => props.onServers?.()} />
        </View>
      </If>
    </View>
  );
}

export function BrowserPanel(props: { id: string }) {
  const a = () => agentById(props.id);
  const page = () => webPage(props.id);
  const remote = computed(() => isRemote(a()));
  const off = computed(() => agentOffline(a()));
  let view: any;
  let field: any;

  // The field holds the page's address until it is typed in.
  const typed = signal<string | null>(null);
  const address = () => shownAddress(page());
  /** The machine's name takes the field's room: in a narrow pane its "localhost" goes without saying. */
  const shown = () => (remote() && shownPaneWidth("browser") < 380 ? address().replace(/^localhost(?=:)/, "") : address());
  const told = signal(0);
  const taken = () => (told() === n() ? [] : (page()?.taken ?? []));
  const go = () => {
    const to = readAddress(typed() ?? address(), filesOf(props.id) ?? []);
    if (!to) return void ((typed() ?? "").trim() && toast("Type a port, an address or a page of this project.", "error"));
    typed.set(null);
    field?.blur?.();
    void openPage(props.id, to);
  };

  // Shown again after another agent's or another pane: asked for anew, as its port on this Mac may be
  // someone else's by now.
  untracked(() => page()?.state === "shown" && void reopenPage(props.id));

  const state = computed(() => page()?.state);
  const src = computed(() => page()?.src);
  const n = computed(() => page()?.n ?? 0);
  // Loaded by the web view's `src` first; asked again (the same address too) through its ref.
  let loaded = 0;
  effect(() => {
    const now = n();
    untracked(() => {
      if (view && loaded && now !== loaded && src()) view.load({ src: src()! });
      loaded = now;
    });
  });
  // Nothing answers yet (a server still starting): asked again until it does.
  effect(() => {
    if (state() !== "waiting" || off()) return;
    const id = props.id;
    const t = setInterval(() => void retryPage(id), LOOK_MS);
    return () => clearInterval(t);
  });
  effect(() => {
    if (state() !== "shown" || !remote()) return;
    const id = props.id;
    const t = setInterval(() => holdPage(id), HOLD_MS);
    return () => clearInterval(t);
  });
  // The machine is back: what failed while it was away opens again.
  let was = off();
  effect(() => {
    const now = off();
    const id = props.id;
    if (was && !now) untracked(() => state() && void reopenPage(id));
    was = now;
  });
  // The project's own page has no server that would reload it: again once the agent's turn is over.
  let tick = turnTick(props.id);
  effect(() => {
    const now = turnTick(props.id);
    untracked(() => {
      if (now !== tick && state() === "shown" && page() && "path" in page()!.target) view?.reload();
      tick = now;
    });
  });

  const reload = () => {
    if (page()?.loading && state() === "shown") view?.stopLoading();
    // (A project's page asks the core again: its server may be a new one since.)
    else if (state() === "shown" && !("path" in page()!.target)) view?.reload();
    else void reopenPage(props.id);
  };
  const more = (e?: { pagePosition?: { x: number; y: number } }) =>
    Menu.popup(
      [
        { label: "Running Servers", symbol: "list.bullet", disabled: !page(), onSelect: () => forgetWebPage(props.id) },
        {
          label: "Open in Default Browser",
          symbol: "safari",
          disabled: state() !== "shown",
          onSelect: () => void browserUrl(props.id).then((u) => void (u && openUrl(u)), (err) => toast(errorText(err, props.id), "error")),
        },
        {
          label: "Copy Address",
          symbol: "doc.on.doc",
          disabled: !page(),
          onSelect: () => {
            const p = page()!;
            void Clipboard.writeText("path" in p.target ? address() : machineUrl(p)).then(() => toast("Copied the address"), () => {});
          },
        },
      ],
      e?.pagePosition,
    );

  const nameOf = () => ("path" in (page()?.target ?? {}) ? address() : (address().split("/")[0] ?? ""));
  const machine = () => (remote() ? machineName(a()?.machine) : "this Mac");
  const showing = () => state() === "shown" && !off();
  return (
    <View
      role="region"
      accessibilityLabel="Browser"
      class="h-full border-l border-sidebar-border bg-sidebar"
      style={{ width: shownPaneWidth("browser") }}
      macos={{ backdrop: { material: "sidebar", blending: "behindWindow" } }}
    >
      <PaneResizer pane="browser" label="Browser width" />
      <View class="flex-row items-center gap-0.5 border-b border-line px-2 pb-2.5 pt-2.5">
        <IconButton icon="chevron-left" label="Back" size="small" tone="muted" disabled={!showing() || !page()?.back} onPress={() => view?.goBack()} />
        <IconButton icon="chevron-right" label="Forward" size="small" tone="muted" disabled={!showing() || !page()?.forward} onPress={() => view?.goForward()} />
        <IconButton icon={showing() && page()?.loading ? "close" : "refresh"} label={showing() && page()?.loading ? "Stop Loading" : "Reload"} size="small" tone="muted" disabled={!page() || off()} onPress={reload} />
        <View class="mx-1 h-[26px] min-w-0 flex-1 flex-row items-center gap-1.5 rounded-[7px] bg-field px-2">
          {/* Whose localhost it is, always said for another machine's. */}
          <If when={remote()}>
            <Text class="max-w-[90px] shrink-0 text-[11px] text-muted-foreground" style={{ numberOfLines: 1 }} tooltip={tip(`Pages open from ${machine()}`)}>
              {machine()}
            </Text>
            <Text class="text-[11px] text-faint">·</Text>
          </If>
          <Input
            ref={(r: any) => (field = r)}
            value={typed() ?? shown()}
            onChange={({ value }) => typed.set(value)}
            onBlur={() => !(typed() ?? "").trim() && typed.set(null)}
            onSubmit={go}
            onKeyDown={(e: any) => {
              if (e.key !== "Escape") return;
              typed.set(null);
              field?.blur?.();
            }}
            selectTextOnFocus
            placeholder="Port, address or page"
            accessibilityLabel={remote() ? `Address on ${machine()}` : "Address"}
            class="min-w-0 flex-1 text-[12px] text-foreground"
          />
          <If when={state() === "opening" || (showing() && page()?.loading)}>
            <Spinner size={10} />
          </If>
        </View>
        <IconButton icon="more" label="Page Actions" size="small" tone="muted" onPress={more} />
        <IconButton icon="close" label="Hide Browser" size="small" tone="muted" onPress={() => toggleBrowser(false)} />
      </View>
      <If when={page()} else={<Start id={props.id} />}>
        <If when={showing() && taken().length}>
          <View class="flex-row items-start gap-2 border-b border-line py-1.5 pl-3.5 pr-2">
            <Text class="min-w-0 flex-1 text-[11px] leading-[15px] text-warning-text">
              {`${taken().length > 1 ? `Ports ${taken().slice(0, -1).join(", ")} and ${taken().at(-1)} are` : `Port ${taken()[0]} is`} in use on this Mac. If this page calls ${taken().length > 1 ? "them, it reaches" : "it, it reaches"} this Mac, not ${machine()}.`}
            </Text>
            <IconButton icon="close" label="Dismiss" size="small" tone="muted" onPress={() => told.set(n())} />
          </View>
        </If>
        <If when={off() && page()}>
          <Problem title={offlineText(a()!)} detail="The page opens again when the machine is back." />
        </If>
        <If when={!off() && state() === "opening" && !src()}>
          <View class="flex-1" />
        </If>
        <If when={!off() && state() === "waiting"}>
          <Problem busy title={page()?.heldBy ? `${nameOf()} on this Mac shows a page from ${page()!.heldBy}` : `Nothing answers at ${nameOf()} on ${machine()}`} detail={page()?.heldBy ? "This page opens by itself once that one is closed, here or in your browser." : "It opens here once its server is up."} onRetry={() => void retryPage(props.id)} onServers={() => forgetWebPage(props.id)} />
        </If>
        <If when={!off() && state() === "failed"}>
          <Problem title={`Couldn't open ${nameOf()}`} detail={page()?.error} onRetry={() => void reopenPage(props.id)} onServers={() => forgetWebPage(props.id)} />
        </If>
        <If when={showing() && src()}>
          {/* Its own cookies for each machine's page: another's localhost, and this Mac's, are other sites. */}
          <WebView
            ref={(r: any) => (view = r)}
            src={untracked(src)}
            incognito={untracked(remote)}
            zoomable
            desktop={{ allowsBackForwardNavigationGestures: true }}
            accessibilityLabel={page()?.title || "Web page"}
            class="min-h-0 flex-1 bg-background"
            onLoadStart={(e) => noteNavigation(props.id, e)}
            onNavigationStateChange={(e) => noteNavigation(props.id, e)}
            onLoad={(e) => (noteNavigation(props.id, { ...e, loading: false }), noteLoaded(props.id))}
            onError={(e) => noteError(props.id, e.message, e.code)}
          />
        </If>
      </If>
    </View>
  );
}
