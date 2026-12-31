// The app's shell: welcome until a Mac is paired, then a navigation stack (Home, a chat, Settings,
// Pair Another Mac, a thread's workers), with Home beside it on an iPad's wide window; New Agent in a sheet over it,
// and the toasts at the top, clear of the field and what stands over it.
import { cleanup, effect, signal, Text, untracked, View } from "nsh";
import { createNavStack, NavPage, NavStack } from "nsh/base";
import { Chat } from "./screens/Chat";
import { anyWaiting, Crew, Waiting } from "./screens/Crew";
import { Home, type Nav } from "./screens/Home";
import { NewAgentSheet } from "./screens/NewAgent";
import { MacPage, Settings } from "./screens/Settings";
import { Welcome } from "./screens/Welcome";
import { restoreAppearance } from "./platform/appearance";
import { restoreGreetings } from "./platform/greetings";
import { allAway, openAsked, waiting, agentOf, boot, draftKey, isGeneral, loadError, loadMacs, otherPath, pairAsked, phase, toasts, macs, macName, toast, reconnect } from "./store";
import { macOf } from "./lib/ids";
import { ShepherdAvatar } from "./ui/Icon";
import { Divider } from "./ui/Divider";
import { crewFits, hideList, hidePane, listBeside, listHidden, listWidth, restoreLayout, wide } from "./ui/layout";
import { Dot, Empty, SmallButton, Waiting as Loading } from "./ui/parts";
import { type } from "./ui/type";
import { glass, PANE_GAP, restoreLook, toastSurface } from "./ui/glass";

type Route = "home" | "settings" | "pair" | `chat:${string}` | `crew:${string}` | `mac:${string}` | "waiting";

const chatOf = (r: Route | undefined) => (r?.startsWith("chat:") ? r.slice(5) : undefined);
/** Two routes to one chat: any Mac's main chat, or an agent through another Mac. One that has stopped
 * working isn't the same as one that works. */
const sameChat = (a: string | undefined, b: string | undefined) => !!a && !!b && !!agentOf(a) && draftKey(a) === draftKey(b) && !otherPath(a);

/** The way to the list where it was put away. */
const ShowList = () => (
  <If when={listHidden()}>
    <SmallButton label="Show List" onPress={() => hideList(false)} />
  </If>
);

function Main() {
  // One stack at every width, so a page and what is typed in it outlive a turn or a resize: its
  // first page is Home on a narrow window, and an empty pane beside Home on a wide one.
  const stack = createNavStack<Route>(["home"]);
  const top = () => stack.routes().at(-1)!;
  const newOpen = signal(false);
  /** From the list: on a wide window the page takes the place of the one beside it. */
  const show = (r: Route) => {
    if (top() === r || sameChat(chatOf(top()), chatOf(r))) {
      // (Opened from another page: now it is the one chosen, with no way back to that.)
      if (wide() && stack.routes().length > 2) stack.setRoutes(["home", top()]);
      return;
    }
    if (wide()) stack.setRoutes(["home", r]);
    else stack.push(r);
  };
  /** What a page goes back to, by name. */
  const under = (r: Route | undefined) => {
    if (r === "waiting") return "Needs You";
    const id = r && r.includes(":") ? r.slice(5) : undefined;
    return !id ? "Home" : r!.startsWith("crew:") ? "Workers" : isGeneral(id) ? "Shepherd" : (agentOf(id)?.title ?? "Back");
  };
  /** A way back, but for the chat beside the list: another row takes its place. Any other page has one. */
  const back = (r: Route) => (r === "home" || (wide() && stack.routes().length <= 2 && !!chatOf(r)) ? undefined : () => stack.pop());
  const nav: Nav = {
    chat: (id) => show(`chat:${id}`),
    newAgent: () => newOpen.set(true),
    // (On an iPad over the open chat, which is there again after it.)
    settings: () => {
      const at = stack.routes().indexOf("settings");
      if (at < 0) stack.push("settings");
      else stack.setRoutes(stack.routes().slice(0, at + 1));
    },
    waiting: () => {
      const w = untracked(waiting);
      const all = [...w.threads, ...w.agents];
      if (all.length === 1) show(`chat:${all[0].id}`);
      else if (all.length) show("waiting");
    },
    selected: () => {
      // The chat that shows, or lies under the page that does.
      return wide() ? chatOf(stack.routes().findLast((r) => !!chatOf(r))) : undefined;
    },
    page: top,
  };
  // Widened so that the workers stand beside their thread's chat: the page of them is that pane.
  effect(() => {
    if (!crewFits() || !stack.routes().some((r) => r.startsWith("crew:"))) return;
    untracked(() => {
      if (top().startsWith("crew:")) hidePane("crew", false);
      stack.setRoutes(stack.routes().filter((r) => !r.startsWith("crew:")));
    });
  });
  // A pairing link opened from the Camera: its page, over whatever shows.
  effect(() => {
    if (!pairAsked()) return;
    pairAsked.set(false);
    untracked(() => {
      newOpen.set(false);
      if (top() !== "pair") stack.push("pair");
    });
  });
  // From a notification or the lock screen: that chat, once its own Mac's list has come since (or home). One
  // that is slow to connect is waited for, and said to be; other Macs have no say in it, and going elsewhere
  // meanwhile ends the wait.
  const coming = signal<{ to: string; ms: number; from: string } | null>(null);
  let waits: ReturnType<typeof setTimeout>[] = [];
  const settle = (why?: string) => {
    waits.forEach(clearTimeout);
    waits = [];
    coming.set(null);
    if (why) toast(why, "error");
  };
  cleanup(() => waits.forEach(clearTimeout));
  const macFor = (to: string) => macs().find((m) => m.key === macOf(to));
  effect(() => {
    const to = openAsked();
    if (to === null) return;
    openAsked.set(null);
    untracked(() => {
      settle();
      newOpen.set(false);
      if (to && agentOf(to)) return stack.setRoutes(["home", `chat:${to}`]);
      stack.setRoutes(["home"]);
      const mac = to ? macFor(to) : undefined;
      if (!to) return;
      if (!mac) return settle("That agent's Mac isn't paired here any more.");
      coming.set({ to, ms: Date.now(), from: stack.routes().join() });
      reconnect(mac);
      waits = [setTimeout(() => toast(`Opening from ${macName(mac)}…`), 600), setTimeout(() => settle(untracked(mac.status).state === "online" ? `${macName(mac)} didn't answer in time.` : `${macName(mac)} is offline`), 12_000)];
    });
  });
  effect(() => {
    const c = coming();
    if (!c) return;
    const there = !!agentOf(c.to);
    const listed = (macFor(c.to)?.listedMs() ?? 0) >= c.ms;
    const moved = stack.routes().join() !== c.from;
    untracked(() => {
      if (moved) return settle();
      if (there) {
        settle();
        return stack.setRoutes(["home", `chat:${c.to}`]);
      }
      if (listed) settle("That agent is gone.");
    });
  });
  return (
    <View class="flex-1">
      <View class="flex-1 flex-row">
        <If when={listBeside()}>
          {/* (In glass a pane that floats on the page.) */}
          <View accessibilityLabel="Agents and threads" class={glass() ? "" : "border-r border-line"} style={{ width: listWidth(), ...(glass() ? { padding: PANE_GAP, paddingRight: 0 } : {}) }}>
            <View class={glass() ? "flex-1 overflow-hidden rounded-[28px] bg-sidebar glass backdrop-blur-xl" : "flex-1"}>
              <Home nav={nav} />
            </View>
          </View>
        </If>
        <NavStack state={stack} class="min-w-0 flex-1">
          {(route, index) => (
            <NavPage headerVisible={false} popOnBack={!!back(route)} class="flex-1 bg-background">
              <If when={route === "home"}>
                <If when={wide()} else={<Home nav={nav} />}>
                  {/* Nothing is open: who waits, if anyone does. */}
                  <If when={!allAway() && anyWaiting()} else={
                    <View class="flex-1 justify-center">
                      <Empty text="Choose a thread or an agent." face={<ShepherdAvatar size={72} mood="sit" />} action={<ShowList />} />
                    </View>
                  }>
                    <Waiting onOpen={nav.chat} right={<ShowList />} />
                  </If>
                </If>
              </If>
              <If when={route === "settings"}>
                <Settings onBack={back(route)} backLabel={under(stack.routes()[index() - 1])} onPair={() => stack.push("pair")} onMac={(key) => stack.push(`mac:${key}`)} />
              </If>
              <If when={route.startsWith("mac:")}>
                <MacPage id={route.slice(4)} onBack={() => stack.pop()} />
              </If>
              <If when={route === "pair"}>
                <Welcome onBack={() => stack.pop()} onDone={() => stack.remove("pair")} />
              </If>
              <If when={route.startsWith("chat:")}>
                <Chat id={route.slice(5)} onBack={back(route)} backLabel={under(stack.routes()[index() - 1])} onOpen={(id) => stack.push(`chat:${id}`)} onLeave={() => (stack.routes().length > 1 ? stack.pop() : undefined)} onSwap={(id) => stack.setRoutes(stack.routes().map((r, i) => (i === index() ? (`chat:${id}` as Route) : r)))} onCrew={() => (crewFits() ? hidePane("crew", false) : stack.push(`crew:${route.slice(5)}`))} onMove={(id) => stack.setRoutes(stack.routes().includes(`chat:${id}`) ? stack.routes().filter((r) => r !== route) : stack.routes().map((r) => (r === route ? (`chat:${id}` as Route) : r)))} />
              </If>
              <If when={route === "waiting"}>
                <Waiting onBack={back(route)} onOpen={(id) => (wide() ? show(`chat:${id}`) : stack.push(`chat:${id}`))} />
              </If>
              <If when={route.startsWith("crew:")}>
                <Crew id={route.slice(5)} onBack={() => stack.pop()} backLabel={under(stack.routes()[index() - 1])} onOpen={(id) => stack.push(`chat:${id}`)} />
              </If>
            </NavPage>
          )}
        </NavStack>
        <If when={listBeside()}>
          <Divider side="list" label="List width" />
        </If>
      </View>
      <NewAgentSheet
        open={newOpen()}
        onClose={() => newOpen.set(false)}
        onStarted={(id) => {
          newOpen.set(false);
          show(`chat:${id}`);
        }}
      />
    </View>
  );
}

export function App() {
  void restoreAppearance();
  void restoreLook();
  void restoreGreetings();
  void restoreLayout();
  void boot();
  return (
    <View class="flex-1 bg-background">
      <If when={phase() === "loading"}>
        <View class="flex-1 items-center justify-center">
          <If when={loadError()} else={<Loading />}>
            <Empty text={`Couldn't read your paired Macs. ${loadError() ?? ""}`} action={<SmallButton label="Try Again" onPress={() => void loadMacs()} />} />
          </If>
        </View>
      </If>
      <If when={phase() === "welcome"}>
        <Welcome />
      </If>
      <If when={phase() === "paired"}>
        <Main />
      </If>
      {/* Under the header, over the page (not the list beside it). */}
      <View class="absolute right-0 top-0 items-center gap-1 px-4 pt-[env(safe-area-inset-top)]" style={{ pointerEvents: "none", left: listBeside() && phase() === "paired" ? listWidth() : 0 }}>
        <View class="h-[52px]" />
        <Each of={toasts()} key={(t) => t.id}>
          {(t) => (
            <View accessibilityLiveRegion="polite" class={`min-h-[44px] max-w-[360px] flex-row items-center gap-3 ${toastSurface()} px-4 py-2`}>
              <If when={t().tone === "error"}>
                <Dot tone="error" />
              </If>
              <Text class={`${type.second} shrink text-foreground`}>{t().text}</Text>
            </View>
          )}
        </Each>
      </View>
    </View>
  );
}
