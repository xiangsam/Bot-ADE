// The browser pane on the fake core: an agent here and one on buildbox, with servers running where
// each works. In the native host the pages come from a real server at SHEPHERD_WEB_PORT.
import { effect, mount, setColorScheme, Text, View } from "nsh";
import { Button as BaseButton } from "nsh/base";
import { Window } from "nsh/desktop";
import { calls, emit, installFakeCore, play, state } from "./fake-core";

installFakeCore();
state.webPort = 18473;
state.ports = {
  a1: [{ port: 3000, command: "node", project: true }, { port: 8080, command: "python3", folder: "docs-site" }],
  "buildbox:b1": [{ port: 3000, command: "node", project: true }, { port: 8000, command: "uvicorn", project: true }, { port: 5432, command: "docker-proxy" }],
};
const Control = (props: { label: string; run: () => void }) => (
  <BaseButton onPress={props.run} accessibilityLabel={props.label} class="h-[14px] px-1">
    <Text class="text-[9px] text-faint">{props.label}</Text>
  </BaseButton>
);
Promise.all([import("../src/store"), import("../src/features/Sidebar"), import("../src/features/AgentView"), import("../src/lib/web")]).then(([store, { Sidebar }, { AgentView }, web]) => {
  store.startStore();
  effect(() => setColorScheme(store.settings().theme ?? "system"));
  const id = () => store.selectedAgentId() ?? "";
  const view = (url: string, more = {}) => web.noteNavigation(id(), { url, title: "Shop", loading: false, canGoBack: true, canGoForward: false, ...more });
  mount(() => (
    <Window id="main" defaultSize={{ width: 1280, height: 780 }}>
      <View class="flex-1">
        <View class="h-[14px] flex-row gap-1">
          <Text class="text-[1px] opacity-0">{`opens: ${JSON.stringify(calls().filter((c) => c.m === "web.open").map((c) => c.p))}`}</Text>
          <Text class="text-[1px] opacity-0">{`page: ${JSON.stringify(web.webPage(id()) ?? null)}`}</Text>
          <Control label="Play browser" run={() => store.toggleBrowser()} />
          <Control label="Play server up" run={() => (state.ports = { ...state.ports, [id()]: [...(state.ports[id()] ?? []), { port: 4000, project: true }] })} />
          <Control label="Play taken" run={() => (state.webTaken = [8000])} />
          <Control label="Play old core" run={() => (state.webRefuse = "Update Shepherd's core on buildbox to see its pages here.")} />
          <Control label="Play went to cart" run={() => view("http://localhost:18473/cart?x=1")} />
          <Control label="Play went to other port" run={() => view("http://localhost:8000/admin")} />
          <Control label="Play dropped" run={() => web.noteError(id(), "The network connection was lost.")} />
          <Control label="Play offline" run={play.offline} />
          <Control label="Play online" run={play.online} />
          <Control label="Play dark" run={() => store.setSetting("theme", "dark")} />
        </View>
        <View class="min-h-0 flex-1 flex-row">
          <Sidebar />
          <If when={id()}>
            <AgentView id={id()} />
          </If>
        </View>
      </View>
    </Window>
  ));
  void emit;
});
