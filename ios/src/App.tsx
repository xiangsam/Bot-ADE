// The phone's shell: welcome until paired, then a navigation stack (Home, a chat, Settings) with
// New Agent in a sheet over it, and the toasts on top.
import { signal, Text, View } from "nsh";
import { createNavStack, NavPage, NavStack } from "nsh/base";
import { Chat } from "./screens/Chat";
import { Home, type Nav } from "./screens/Home";
import { NewAgentSheet } from "./screens/NewAgent";
import { Settings } from "./screens/Settings";
import { Welcome } from "./screens/Welcome";
import { boot, phase, toasts } from "./store";
import { Spinner } from "./ui/Status";

type Route = "home" | "settings" | `chat:${string}`;

function Main() {
  const stack = createNavStack<Route>(["home"]);
  const newOpen = signal(false);
  const nav: Nav = {
    chat: (id) => stack.push(`chat:${id}`),
    newAgent: () => newOpen.set(true),
    settings: () => stack.push("settings"),
  };
  return (
    <View class="flex-1">
      <NavStack state={stack} class="flex-1">
        {(route) => (
          <NavPage headerVisible={false} class="flex-1 bg-background">
            <If when={route === "home"}>
              <Home nav={nav} />
            </If>
            <If when={route === "settings"}>
              <Settings onBack={() => stack.pop()} />
            </If>
            <If when={route.startsWith("chat:")}>
              <Chat id={route.slice(5)} onBack={() => stack.pop()} onOpen={(id) => stack.push(`chat:${id}`)} />
            </If>
          </NavPage>
        )}
      </NavStack>
      <NewAgentSheet
        open={newOpen()}
        onClose={() => newOpen.set(false)}
        onStarted={(id) => {
          newOpen.set(false);
          stack.push(`chat:${id}`);
        }}
      />
    </View>
  );
}

export function App() {
  void boot();
  return (
    <View class="flex-1 bg-background">
      <If when={phase() === "loading"}>
        <View class="flex-1 items-center justify-center">
          <Spinner size={20} />
        </View>
      </If>
      <If when={phase() === "welcome"}>
        <Welcome />
      </If>
      <If when={phase() === "paired"}>
        <Main />
      </If>
      <View class="absolute bottom-[120px] left-0 right-0 items-center gap-2 px-4" style={{ pointerEvents: "box-none" }}>
        <Each of={toasts()} key={(t) => t.id}>
          {(t) => (
            <View accessibilityLiveRegion="polite" class={`mt-2 max-w-[360px] rounded-[14px] px-4 py-2.5 shadow-md ${t().tone === "error" ? "bg-destructive" : "bg-popover-glass border border-line"}`}>
              <Text class={`text-[14px] ${t().tone === "error" ? "text-primary-foreground" : "text-foreground"}`}>{t().text}</Text>
            </View>
          )}
        </Each>
      </View>
    </View>
  );
}
