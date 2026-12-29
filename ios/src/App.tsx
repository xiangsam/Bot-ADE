// The app's shell: welcome until a Mac is paired, then a navigation stack (Home, a chat, Settings,
// Pair Another Mac, a thread's workers), with Home beside it on an iPad's wide window; New Agent in a sheet over it,
// and the toasts at the top, clear of the field and what stands over it.
import { effect, signal, Text, untracked, View } from "nsh";
import { createNavStack, NavPage, NavStack } from "nsh/base";
import { Chat } from "./screens/Chat";
import { Crew, Waiting } from "./screens/Crew";
import { Home, type Nav } from "./screens/Home";
import { NewAgentSheet } from "./screens/NewAgent";
import { MacPage, Settings } from "./screens/Settings";
import { Welcome } from "./screens/Welcome";
import { restoreAppearance } from "./platform/appearance";
import { heardAll, openAsked, waiting, agentOf, boot, draftKey, isGeneral, loadError, loadMacs, otherPath, pairAsked, phase, toasts } from "./store";
import { ShepherdAvatar } from "./ui/Icon";
import { Button } from "./ui/kit";
import { LIST_WIDTH, hideList, listBeside, listHidden, restoreLayout, wide } from "./ui/layout";
import { Spinner } from "./ui/Status";

type Route = "home" | "settings" | "pair" | `chat:${string}` | `crew:${string}` | `mac:${string}` | "waiting";

const chatOf = (r: Route | undefined) => (r?.startsWith("chat:") ? r.slice(5) : undefined);
/** Two routes to one chat: any Mac's Inbox, or an agent through another Mac. One that has stopped
 * working isn't the same as one that works. */
const sameChat = (a: string | undefined, b: string | undefined) => !!a && !!b && !!agentOf(a) && draftKey(a) === draftKey(b) && !otherPath(a);

function Main() {
  // One stack at every width, so a page and what is typed in it outlive a turn or a resize: its
  // first page is Home on a narrow window, and an empty pane beside Home on a wide one.
  const stack = createNavStack<Route>(["home"]);
  const top = () => stack.routes().at(-1)!;
  const newOpen = signal(false);
  /** From the list: on a wide window the page takes the place of the one beside it. */
  const show = (r: Route) => {
    if (top() === r || sameChat(chatOf(top()), chatOf(r))) return;
    if (wide()) stack.setRoutes(["home", r]);
    else stack.push(r);
  };
  /** What a page goes back to, by name. */
  const under = (r: Route | undefined) => {
    if (r === "waiting") return "Needs You";
    const id = r && r.includes(":") ? r.slice(5) : undefined;
    return !id ? "Home" : r!.startsWith("crew:") ? "Workers" : isGeneral(id) ? "Inbox" : (agentOf(id)?.title ?? "Back");
  };
  const back = () => (wide() && stack.routes().length <= 2 ? undefined : () => stack.pop());
  const nav: Nav = {
    chat: (id) => show(`chat:${id}`),
    newAgent: () => newOpen.set(true),
    // (On an iPad over the open chat, which is there again after it.)
    settings: () => top() !== "settings" && stack.push("settings"),
    waiting: () => {
      const w = untracked(waiting);
      const all = [...w.threads, ...w.agents];
      if (all.length === 1) show(`chat:${all[0].id}`);
      else if (all.length) show("waiting");
    },
    selected: () => {
      return wide() ? chatOf(stack.routes()[1]) : undefined;
    },
    page: top,
  };
  // A pairing link opened from the Camera: its page, over whatever shows.
  effect(() => {
    if (!pairAsked()) return;
    pairAsked.set(false);
    untracked(() => {
      newOpen.set(false);
      if (top() !== "pair") stack.push("pair");
    });
  });
  // From a notification or the lock screen: that chat, once its Mac has said it is there (or home).
  effect(() => {
    const to = openAsked();
    if (to === null || (to && !agentOf(to) && !heardAll())) return;
    openAsked.set(null);
    untracked(() => {
      newOpen.set(false);
      if (to && agentOf(to)) stack.setRoutes(["home", `chat:${to}`]);
      else if (!to) stack.setRoutes(["home"]);
    });
  });
  return (
    <View class="flex-1">
      <View class="flex-1 flex-row">
        <If when={listBeside()}>
          <View accessibilityLabel="Agents and threads" class="border-r border-line" style={{ width: LIST_WIDTH }}>
            <Home nav={nav} />
          </View>
        </If>
        <NavStack state={stack} class="min-w-0 flex-1">
          {(route, index) => (
            <NavPage headerVisible={false} class="flex-1 bg-background">
              <If when={route === "home"}>
                <If when={wide()} else={<Home nav={nav} />}>
                  <View class="flex-1 items-center justify-center gap-3 px-8">
                    <ShepherdAvatar size={72} mood="sit" />
                    <Text class="text-center text-[15px] text-muted-foreground">Choose a thread or an agent.</Text>
                    <If when={listHidden()}>
                      <Button label="Show List" kind="secondary" onPress={() => hideList(false)} />
                    </If>
                  </View>
                </If>
              </If>
              <If when={route === "settings"}>
                <Settings onBack={back()} onPair={() => stack.push("pair")} onMac={(key) => stack.push(`mac:${key}`)} />
              </If>
              <If when={route.startsWith("mac:")}>
                <MacPage id={route.slice(4)} onBack={() => stack.pop()} />
              </If>
              <If when={route === "pair"}>
                <Welcome onBack={() => stack.pop()} onDone={() => stack.remove("pair")} />
              </If>
              <If when={route.startsWith("chat:")}>
                <Chat id={route.slice(5)} onBack={back()} backLabel={under(stack.routes()[index() - 1])} onOpen={(id) => stack.push(`chat:${id}`)} onLeave={() => (stack.routes().length > 1 ? stack.pop() : undefined)} onSwap={(id) => stack.setRoutes(stack.routes().map((r, i) => (i === index() ? (`chat:${id}` as Route) : r)))} onCrew={() => stack.push(`crew:${route.slice(5)}`)} onMove={(id) => stack.setRoutes(stack.routes().includes(`chat:${id}`) ? stack.routes().filter((r) => r !== route) : stack.routes().map((r) => (r === route ? (`chat:${id}` as Route) : r)))} />
              </If>
              <If when={route === "waiting"}>
                <Waiting onBack={back()} onOpen={(id) => (wide() ? show(`chat:${id}`) : stack.push(`chat:${id}`))} />
              </If>
              <If when={route.startsWith("crew:")}>
                <Crew id={route.slice(5)} onBack={() => stack.pop()} backLabel={under(stack.routes()[index() - 1])} onOpen={(id) => stack.push(`chat:${id}`)} />
              </If>
            </NavPage>
          )}
        </NavStack>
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
  void restoreLayout();
  void boot();
  return (
    <View class="flex-1 bg-background">
      <If when={phase() === "loading"}>
        <View class="flex-1 items-center justify-center">
          <If when={loadError()} else={<Spinner size={20} />}>
            <View class="max-w-[360px] gap-4 px-8">
              <Text class="text-center text-[15px] leading-[21px] text-muted-foreground">{`Shepherd couldn't read your paired Macs. ${loadError() ?? ""}`}</Text>
              <Button label="Try Again" kind="secondary" onPress={() => void loadMacs()} />
            </View>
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
      <View class="absolute right-0 top-0 items-center gap-1 px-4 pt-[env(safe-area-inset-top)]" style={{ pointerEvents: "none", left: listBeside() && phase() === "paired" ? LIST_WIDTH : 0 }}>
        <View class="h-[48px]" />
        <Each of={toasts()} key={(t) => t.id}>
          {(t) => (
            <View accessibilityLiveRegion="polite" class={`mt-1.5 max-w-[360px] rounded-[14px] px-4 py-2.5 shadow-md ${t().tone === "error" ? "bg-destructive" : "bg-popover-glass border border-line"}`}>
              <Text class={`text-[14px] ${t().tone === "error" ? "text-primary-foreground" : "text-foreground"}`}>{t().text}</Text>
            </View>
          )}
        </Each>
      </View>
    </View>
  );
}
