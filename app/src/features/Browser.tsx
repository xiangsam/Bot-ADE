// The browser pane: a web page beside the chat, for an agent here or on another machine alike. Its
// start page lists what runs in the project, so most pages are a press away; an address typed is
// that machine's ("3000" is its localhost:3000).
import { cleanup, Clipboard, computed, effect, keymap, openUrl, Scroll, signal, Text, untracked, View, WebView } from "nsh";
import { Input } from "nsh/base";
import { selected, settingsWindow, isBrowserShown, attachData, attachmentsOf, removeAttachment, setListActive, focusComposer, agentById, agentOffline, errorText, filesOf, isRemote, machineBySlug, machineName, offlineText, refreshFiles, runScript, refreshScripts, scriptsOf, toast, toggleBrowser, turnTick } from "../store";
import { isNarrow, keepBrowsers, keptBrowsers, noteMessage, setNarrow, browserUrl, forgetWebPage, holdPage, machineUrl, noteError, noteLoaded, noteNavigation, noteStopped, openPage, parkPage, readAddress, refreshPorts, reopenPage, retryPage, shownAddress, webPage, webPorts } from "../lib/web";
import { BEFORE, broken, CANCEL_PICK, errorsText, PICK, pickedText, REST, WAKE } from "../lib/pagescripts";
import { Button, IconButton } from "../ui/Button";
import { PickIcon, type PickItem } from "../ui/PickMenu";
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
      class="mx-1 h-[30px] flex-row items-center gap-2 rounded-[6px] px-2 hover:bg-hover active:bg-pressed focus-visible:outline-2 focus-visible:outline-ring"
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
  <Text role="header" class="px-3 pb-1 pt-3 text-[11px] font-medium text-muted-foreground">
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
      <If when={!off() && !webPorts(props.id)?.error} else={<Text class="px-3 py-4 text-[12px] leading-[17px] text-muted-foreground">{off() ? offlineText(a()!) : webPorts(props.id)?.error}</Text>}>
        <Heading text="Running in this project" />
        <Each of={mine()} key={(p) => p.port}>
          {(p) => <Row icon="browser" name={`localhost:${p().port}`} detail={p().command} label={`Open localhost:${p().port}`} onPress={() => go(p().port)} />}
        </Each>
        <If when={!mine().length}>
          <Text class="px-3 py-1 text-[12px] leading-[17px] text-muted-foreground">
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

/** The browser panes: the one on show over the room its agent's view leaves it, and the last few others, made
 * but out of sight, so that a page is as it was left (its scroll, its form, its sign-in) after another agent,
 * another pane, New Agent or Settings. `top`: the toolbar's height. */
export function BrowserLayer(props: { top?: number }) {
  const on = computed(() => {
    const a = selected();
    return isBrowserShown() && !settingsWindow().open && a && a.role !== "bot" && a.cwd ? a.id : null;
  });
  effect(() => keepBrowsers(on()));
  const t = setInterval(() => keepBrowsers(untracked(on)), 60_000);
  cleanup(() => clearInterval(t));
  return (
    // (What has the keys here isn't the sidebar: an arrow scrolls the page.)
    <View class="absolute bottom-0" onFocusIn={() => setListActive(false)} accessibilityElementsHidden={!on()} style={{ right: on() ? 0 : -AWAY, top: props.top ?? TOOLBAR, width: shownPaneWidth("browser") }}>
      {/* (One per agent: a web view kept for the next one would show it this one's page.) */}
      <Each of={keptBrowsers()} key={(x) => x}>
        {(x) => (
          // (Moved aside at its full size, not hidden: WebKit draws a page no more once its view was, and one laid out
          // at no width loses its place.)
          <View class="absolute bottom-0 top-0 w-full" style={{ left: x() === on() ? 0 : AWAY }} accessibilityElementsHidden={x() !== on()}>
            <BrowserPanel id={untracked(x)} shown={() => x() === on()} />
          </View>
        )}
      </Each>
    </View>
  );
}
const TOOLBAR = 52;
/** Past any window's edge. */
const AWAY = 20_000;
/** A phone's width, in points. */
const PHONE = 390;
/** A page out of sight that starts loading this often is let go of. */
const LOADS = 20;
const LOADS_MS = 10_000;

export function BrowserPanel(props: { id: string; shown: () => boolean }) {
  const a = () => agentById(props.id);
  const page = () => webPage(props.id);
  const remote = computed(() => isRemote(a()));
  const off = computed(() => agentOffline(a()));
  let view: any;
  let field: any;

  // The field holds the page's address until it is typed in.
  const typed = signal<string | null>(null);
  const address = () => shownAddress(page());
  /** The machine's name, or the warning, takes the field's room: in a narrow pane its "localhost" goes without saying. */
  const shown = () => ((remote() || broken(errors()).length > 0) && shownPaneWidth("browser") < 380 ? address().replace(/^localhost(?=:)/, "") : address());
  const told = signal(0);
  const taken = () => (told() === n() ? [] : (page()?.taken ?? []));
  const go = () => {
    const to = readAddress(typed() ?? address(), filesOf(props.id) ?? []);
    if (!to) return void ((typed() ?? "").trim() && toast("Type a port, an address or a page of this project.", "error"));
    typed.set(null);
    field?.blur?.();
    void openPage(props.id, to);
  };

  // Made again after its web view was let go of: asked for anew, as its port on this Mac may be someone else's by now.
  untracked(() => {
    if (page()?.state === "shown") parkPage(props.id);
    if (page()?.parked && !off()) void retryPage(props.id);
  });
  cleanup(() => parkPage(untracked(() => props.id)));
  /** Out of sight it keeps the width it had: dragging the pane's edge lays out only the page on show. */
  let wide = untracked(() => shownPaneWidth("browser"));
  const width = computed(() => (props.shown() ? (wide = shownPaneWidth("browser")) : wide));

  const state = computed(() => page()?.state);
  const src = computed(() => page()?.src);
  const n = computed(() => page()?.n ?? 0);
  // Loaded by the web view's `src` when it is made; what is asked for later (the same address too) through its ref.
  let loaded = 0;
  effect(() => {
    const now = n();
    untracked(() => {
      if (!view || now === loaded || !src()) return;
      loaded = now;
      page()?.again ? view.reload() : view.load({ src: src()! });
    });
  });
  // Seen again: its port on this Mac may have been let go of, and its files changed.
  let stale = false;
  const rest = () => void view?.evaluate(REST, { timeout: 2_000 }).catch(() => {});
  let seen = true;
  /** A page that sends itself on without end, out of sight, is let go of; it opens again when it is next seen. */
  let starts: number[] = [];
  const started = () => {
    if (untracked(props.shown)) return;
    const now = Date.now();
    starts = [...starts.filter((x) => now - x < LOADS_MS), now];
    if (starts.length > LOADS) parkPage(props.id);
  };
  effect(() => {
    const now = props.shown();
    if (now === seen) return;
    seen = now;
    untracked(() => {
      if (!now) return void (stopPick(), rest());
      view?.evaluate(WAKE, { timeout: 2_000 }).catch(() => {});
      starts = [];
      if (page()?.parked && !off()) return void retryPage(props.id);
      if (state() !== "shown") return;
      if (stale) void reopenPage(props.id);
      else holdPage(props.id);
      stale = false;
    });
  });
  // Nothing answers yet (a server still starting): asked again until it does.
  effect(() => {
    if ((state() !== "waiting" && !page()?.parked) || off() || !props.shown()) return;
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
    if (now && !was) parkPage(id);
    if (was && !now) untracked(() => state() && void reopenPage(id));
    was = now;
  });
  // The project's own page has no server that would reload it: again once the agent's turn is over.
  let tick = turnTick(props.id);
  effect(() => {
    const now = turnTick(props.id);
    untracked(() => {
      if (now !== tick && state() === "shown" && page() && "path" in page()!.target) props.shown() ? void reopenPage(props.id) : (stale = true);
      tick = now;
    });
  });

  const reload = () => {
    if (page()?.loading && state() === "shown") view?.stopLoading(), noteStopped(props.id);
    // (A project's page asks the core again: its server may be a new one since. The same one: reloaded where it is.)
    else if (state() === "shown" && !page()?.stopped && !("path" in page()!.target)) view?.reload();
    else void reopenPage(props.id);
  };
  // ---- from the page to the message
  const picking = signal(false);
  /** Counts the picks: one put off, or followed by another, has no say when it ends. */
  let picks = 0;
  const stopPick = () => {
    picks++;
    if (untracked(picking)) view?.evaluate(CANCEL_PICK, { timeout: 2_000 }).catch(() => {});
    picking.set(false);
  };
  /** The page's address as its machine has it, without what a link may carry in its query. */
  const pageName = () => shownAddress(page()).split(/[?#]/)[0]!;
  const attach = (name: string, label: string, text: string) => {
    const key = attachData(props.id, new File([text], name, { type: "text/plain" }), label);
    focusComposer();
    return key;
  };
  const pick = async () => {
    if (picking() || !view) return stopPick();
    picking.set(true);
    const my = ++picks;
    try {
      const r = await view.evaluate(PICK, { timeout: 5 * 60_000 });
      const got = r.value && pickedText(pageName(), r.value);
      if (got && my === picks) {
        const same = attachmentsOf(props.id).filter((x) => x.label?.replace(/ \(\d+\)$/, "") === got.label).length;
        attach("page-element.txt", same ? `${got.label} (${same + 1})` : got.label, got.text);
      }
    } catch {
      // The page went on, took too long, or gave nothing that can be read: nothing was picked, and nothing more is.
      if (my === picks) view?.evaluate(CANCEL_PICK, { timeout: 2_000 }).catch(() => {});
    } finally {
      if (my === picks) picking.set(false);
    }
  };
  // (Another page is on its way: what is pointed at now is not the page named.)
  effect(() => {
    if (state() !== "shown") untracked(stopPick);
  });
  effect(() => {
    if (!picking()) return;
    return keymap.bind({ escape: stopPick }, { when: "always" });
  });
  const errors = () => (showing() ? (page()?.errors ?? []) : []);
  let errorsKey: number | undefined;
  /** (Pressed again, in place of those already on the message.) */
  const addErrors = () => {
    if (errorsKey !== undefined) removeAttachment(props.id, errorsKey);
    errorsKey = attach("page-errors.txt", `${errors().length} page error${errors().length === 1 ? "" : "s"}`, errorsText(pageName(), errors()));
  };
  const more = (): PickItem[] => [
    { label: "Pick an Element", icon: "target", disabled: !showing() || page()?.stopped, onSelect: () => void pick() },
    ...(errors().length ? [{ label: "Add Page Errors", icon: "warning" as const, onSelect: addErrors }] : []),
    { label: "Phone Width", icon: "phone", checked: isNarrow(props.id), disabled: !showing(), onSelect: () => setNarrow(props.id, !isNarrow(props.id)) },
    { type: "separator" },
    { label: "Running Servers", icon: "list", disabled: !page(), onSelect: () => forgetWebPage(props.id) },
    {
      label: "Open in Default Browser",
      icon: "globe",
      disabled: state() !== "shown" && state() !== "failed",
      onSelect: () => void browserUrl(props.id).then((u) => void (u && openUrl(u)), (err) => toast(errorText(err, props.id), "error")),
    },
    {
      label: "Copy Address",
      icon: "copy",
      disabled: !page(),
      onSelect: () => {
        const p = page()!;
        void Clipboard.writeText("path" in p.target ? address() : machineUrl(p)).then(() => toast("Copied the address"), () => {});
      },
    },
  ];

  const Page = () => {
    loaded = untracked(n);
    cleanup(() => ((view = undefined), picks++, picking.set(false)));
    return (
      <WebView
        ref={(r: any) => (view = r)}
        src={untracked(src)}
        incognito={untracked(remote)}
        zoomable
        injectedJavaScriptBeforeContentLoaded={BEFORE}
        desktop={{ allowsBackForwardNavigationGestures: true }}
        accessibilityLabel={page()?.title || "Web page"}
        class="min-h-0 flex-1 bg-background"
        style={{ width: isNarrow(props.id) ? Math.min(PHONE, width()) : "100%" }}
        onMessage={(e) => noteMessage(props.id, e.data)}
        onLoadStart={(e) => (noteNavigation(props.id, { ...e, loading: true }), started())}
        onNavigationStateChange={(e) => noteNavigation(props.id, e)}
        onLoad={(e) => (noteNavigation(props.id, { ...e, loading: false }), noteLoaded(props.id), untracked(props.shown) || rest())}
        onError={(e) => noteError(props.id, e.message, e.code)}
      />
    );
  };

  const nameOf = () => ("path" in (page()?.target ?? {}) ? address() : (address().split("/")[0] ?? ""));
  const machine = () => (remote() ? machineName(a()?.machine) : "this Mac");
  const showing = () => state() === "shown" && !off();
  /** The web view is there while another page is asked for, on the one it has. */
  const made = () => !!src() && (state() === "shown" || state() === "opening") && !off();
  return (
    <View
      role="region"
      accessibilityLabel="Browser"
      class="h-full bg-background"
      style={{ width: width() }}
    >
      {/* (Aside, only its page is made: nothing there to come to with Tab.) */}
      <If when={props.shown()}>
      <PaneResizer pane="browser" label="Browser width" />
      <View class="flex-row items-center gap-0.5 pb-2.5 pl-2 pr-3 pt-2.5">
        <IconButton icon="chevron-left" label="Back" size="small" tone="muted" disabled={!showing() || !page()?.back} onPress={() => view?.goBack()} />
        <IconButton icon="chevron-right" label="Forward" size="small" tone="muted" disabled={!showing() || !page()?.forward} onPress={() => view?.goForward()} />
        <IconButton icon={showing() && page()?.loading ? "close" : "refresh"} label={showing() && page()?.loading ? "Stop Loading" : "Reload"} size="small" tone="muted" disabled={!page() || off()} onPress={reload} />
        <View class="mx-1 h-[26px] min-w-0 flex-1 flex-row items-center gap-1.5 rounded-[7px] bg-selection px-2">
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
        {/* Something on the page broke: one press puts it in the message. */}
        <If when={broken(errors()).length}>
          <IconButton icon="warning" label={`${broken(errors()).length} error${broken(errors()).length === 1 ? "" : "s"}: add to message`} size="small" tone="muted" onPress={addErrors} />
        </If>
        <PickIcon icon="more" label="Page Actions" size="small" items={more} />
        <IconButton icon="close" label="Hide Browser" size="small" tone="muted" onPress={() => toggleBrowser(false)} />
      </View>
      </If>
      <If when={page()} else={<Start id={props.id} />}>
        {/* (Short of the pane's edge: the divider meets no line.) */}
        <View class="mx-3 h-px shrink-0 bg-line" />
        <If when={showing() && taken().length}>
          <View class="flex-row items-start gap-2 py-1.5 pl-3 pr-3">
            <Text class="min-w-0 flex-1 text-[11px] leading-[15px] text-warning-text">
              {`${taken().length > 1 ? `Ports ${taken().slice(0, -1).join(", ")} and ${taken().at(-1)} are` : `Port ${taken()[0]} is`} in use on this Mac. If this page calls ${taken().length > 1 ? "them, it reaches" : "it, it reaches"} this Mac, not ${machine()}.`}
            </Text>
            <IconButton icon="close" label="Dismiss" size="small" tone="muted" onPress={() => told.set(n())} />
          </View>
        </If>
        <If when={picking()}>
          <View class="flex-row items-center gap-2 py-1.5 pl-3 pr-3" role="status">
            <Text class="min-w-0 flex-1 text-[11px] leading-[15px] text-muted-foreground">Click something on the page to add it to your message. Esc cancels.</Text>
            <Button label="Cancel" size="small" onPress={stopPick} />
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
        <If when={made()}>
          <View class={`min-h-0 flex-1 ${isNarrow(props.id) ? "items-center bg-well" : ""}`}>
            {/* Its own cookies for each machine's page: another's localhost, and this Mac's, are other sites. */}
            <Page />
          </View>
        </If>
      </If>
    </View>
  );
}
