// The architecture page on the fake core: a project with a map (an agent here), one on buildbox with
// none, and the core's side played by the strip of buttons.
import { effect, mount, setColorScheme, Text, View } from "nsh";
import { Button as BaseButton } from "nsh/base";
import { Window } from "nsh/desktop";
import { calls, emit, installFakeCore, play, state } from "./fake-core";
import { LIBRARY } from "./library-map";
import { SHEPHERD } from "./shepherd-map";

installFakeCore();
const block = (area: string, name: string, purpose: string, uses: [string, string][], files: number, more: object = {}) => ({
  id: name.toLowerCase().replace(/ /g, "-"), area, name, purpose, paths: [`src/${name.toLowerCase().replace(/ /g, "-")}/**`], decisions: [], files, uses: [],
  links: uses.map(([n, file]) => ({ id: n.toLowerCase().replace(/ /g, "-"), file: `src/${name.toLowerCase().replace(/ /g, "-")}/${file}.ts` })), ...more,
});
const MAP = {
  state: "map", git: true, file: "ARCHITECTURE.md", inside: "", title: "Corner shop", intro: "A shop.",
  areas: [{ name: "Storefront", text: "What a customer sees and presses." }, { name: "Orders", text: "From a full cart to a parcel on its way." }, { name: "Foundation", text: "What the rest stands on." }],
  blocks: [
    block("Storefront", "Catalogue", "The pages that list goods and show one of them.", [["Search", "find"], ["Goods", "list"]], 14),
    block("Storefront", "Cart", "What is being bought, until it is paid for.", [["Goods", "lines"], ["Checkout", "pay"]], 6, {
      decisions: ["Kept in the browser: a cart needs no account."] }),
    block("Storefront", "Account", "Signing in, addresses and past orders.", [["Sign-in", "who"]], 9),
    block("Orders", "Checkout", "Takes the money and turns a cart into an order, once.", [["Payments", "charge"], ["Order book", "write"]], 11),
    block("Orders", "Payments", "Talks to the card processor.", [["Cart", "refund"]], 5, { uses: [{ id: "database", name: "Database", why: "writes receipts through its queue" }] }),
    block("Orders", "Order book", "Every order and where it is.", [["Database", "store"]], 8),
    block("Orders", "Returns", "Lets a customer send something back.", [["Order book", "find"]], 0, { planned: true, paths: [] }),
    block("Foundation", "Goods", "What is sold: names, prices, stock.", [["Database", "store"]], 12),
    block("Foundation", "Search", "Finds goods by what people type.", [["Goods", "indexer"]], 4),
    block("Foundation", "Sign-in", "Who someone is, and for how long.", [["Database", "store"]], 7),
    block("Foundation", "Database", "The one way to the tables, with migrations.", [], 10),
  ],
  problems: [
    { kind: "gone", fix: true, block: "payments", text: "Payments has no files any more.", say: { key: "%{name} has no files any more.", vars: { name: "Payments" } } },
    { kind: "unowned", fix: true, text: "2 files in src/gifts/ are in no block: card.ts, wrap.ts.", say: { key: "%{n} files in %{dir} are in no block: %{files}.", vars: { n: 2, dir: "src/gifts/", files: "card.ts, wrap.ts" } }, files: ["src/gifts/card.ts"] },
    { kind: "size", fix: false, block: "goods", text: "Goods is large (14k lines). If it does more than one thing, split it." },
  ],
  touched: [
    { id: "cart", add: 84, del: 21, files: [{ path: "src/cart/lines.ts", add: 60, del: 21, state: "changed" }, { path: "src/cart/undo.ts", add: 24, del: 0, state: "added" }, { path: "src/cart/old.ts", add: 0, del: 12, state: "deleted" }] },
    { id: "payments", add: 12, del: 3, files: [{ path: "src/payments/refund.ts", add: 12, del: 3, state: "changed" }] },
    { id: "returns", add: 0, del: 0, files: [], map: "new" },
  ],
  outside: [{ path: "package.json", add: 1, del: 1, state: "changed" }],
  removed: [],
};
state.arch = { a1: MAP };
state.projects = [...state.projects, { path: "/home/ade/blog", name: "blog" }];
const Control = (props: { label: string; run: () => void }) => (
  <BaseButton onPress={props.run} accessibilityLabel={props.label} class="h-[14px] px-1">
    <Text class="text-[9px] text-faint">{props.label}</Text>
  </BaseButton>
);
Promise.all([import("../src/store"), import("../src/features/Sidebar"), import("../src/features/AgentView"), import("../src/lib/arch"), import("../src/features/Arch"), import("../src/features/Shell"), import("../src/features/Usage")]).then(([store, { Sidebar }, { AgentView }, arch, { ArchPage }, { EmptyState }, { openUsage, UsageSheet }]) => {
  store.startStore();
  effect(() => setColorScheme(store.settings().theme ?? "system"));
  const id = () => store.selectedAgentId() ?? "";
  const again = () => void arch.refreshArch(store.archShown()!);
  /** What the map open is of, from now on. */
  const give = (m: object) => {
    const { path, machine } = store.placeOf(store.archShown()!);
    for (const a of state.agents) if (a.cwd === path && (a.machine ?? "local") === (machine ?? "local")) state.arch = { ...state.arch, [a.id]: m };
    again();
  };
  mount(() => (
    <Window id="main" defaultSize={{ width: 1280, height: 780 }}>
      <View class="flex-1">
        <View class="h-[14px] flex-row gap-1">
          <Text class="text-[1px] opacity-0">{`sends: ${JSON.stringify(calls().filter((c) => c.m === "agents.send").map((c) => [c.p.id, c.p.text]))}`}</Text>
          <Text class="text-[1px] opacity-0">{`asks: ${JSON.stringify(calls().filter((c) => c.m === "arch.get").length)}`}</Text>
          <Text class="text-[1px] opacity-0">{`keeps: ${JSON.stringify(calls().filter((c) => c.m === "arch.keep").length)}`}</Text>
          <Text class="text-[1px] opacity-0">{`folders: ${JSON.stringify(calls().filter((c) => c.m === "arch.folder").length)}`}</Text>
          <Text class="text-[1px] opacity-0">{`working: ${JSON.stringify(store.agentById("a1")?.state === "working")}`}</Text>
          <Text class="text-[1px] opacity-0">{`draft: ${JSON.stringify(store.draftOf(id()))}`}</Text>
          <Text class="text-[1px] opacity-0">{`prefs: ${JSON.stringify(calls().filter((c) => c.m === "prefs.set").pop()?.p ?? null)}`}</Text>
          <Text class="text-[1px] opacity-0">{`creates: ${JSON.stringify(calls().filter((c) => c.m === "agents.create").map((c) => [c.p.cwd, c.p.machine ?? "", c.p.prompt]))}`}</Text>
          <Text class="text-[1px] opacity-0">{`empty: ${JSON.stringify(store.emptyDraft())}`}</Text>
          <Text class="text-[1px] opacity-0">{`page: ${JSON.stringify(store.archShown())}`}</Text>
          <Control label="Play written" run={() => give({ ...MAP, problems: [], touched: [] })} />
          <Control label="Play foreign" run={() => give({ state: "foreign", file: "docs/ARCHITECTURE.md" })} />
          <Control label="Play foreign root" run={() => give({ state: "foreign", file: "ARCHITECTURE.md" })} />
          <Control label="Play big" run={() => give(SHEPHERD)} />
          <Control label="Play library" run={() => give(LIBRARY)} />
          <Control label="Play reply" run={() => void import("../src/features/Arch").then((x) => x.showBlock("a1", "cart"))} />
          <Control
            label="Play new reply"
            run={() => {
              state.arch = { ...state.arch, a1: { ...MAP, blocks: [...MAP.blocks, block("Orders", "Coupons", "Takes a little off.", [["Checkout", "apply"]], 2)] } };
              void import("../src/features/Arch").then((x) => x.showBlock("a1", "coupons"));
            }}
          />
          <Control label="Play usage" run={openUsage} />
          <Control label="Play broken" run={() => (state.archFails = "git is busy")} />
          <Control label="Play mended" run={() => (state.archFails = "")} />
          <Control label="Play slow start" run={() => void ((state as any).slowCreate = 1200)} />
          <Control label="Play slow" run={() => (state.archSlow = 300)} />
          <Control label="Play busy" run={play.busy} />
          <Control label="Play send fails" run={() => (state.fail = { "agents.send": "failed" })} />
          <Control label="Play offline" run={play.offline} />
          <Control label="Play online" run={play.online} />
          <Control label="Play Chinese" run={() => store.setSetting("language", "zh")} />
        </View>
        <View class="h-[14px] flex-row gap-1">
          <Control label="Play remote asks soon" run={() => void setTimeout(() => { state.agents = state.agents.map((a: any) => (a.id === "buildbox:b1" ? { ...a, state: "blocked", statusMsg: "Run npm test?" } : a)); emit("agents", { agents: state.agents, full: true }); }, 700)} />
          <Control label="Play twin" run={() => { state.projects = [...state.projects, { path: "/work/client/app", name: "app" }]; void store.refreshProjects(); }} />
          <Control label="Play linked" run={() => play.add({ id: "ln", title: "By the link", cwd: "/work/link/app", realCwd: "/home/ade/app", createdMs: Date.now() })} />
          <Control label="Play kept by link" run={() => store.setSetting("archProject", "/work/link/app")} />
          <Control label="Play kept elsewhere" run={() => store.setSetting("archProject", "away:/srv/shop")} />
          <Control label="Play archive" run={() => void store.archiveAgent(id())} />
          <Control label="Play busy soon" run={() => void setTimeout(play.busy, 900)} />
          <Control label="Play many" run={() => { for (let i = 1; i < 20; i++) play.add({ id: `m${i}`, title: `Task ${i}`, createdMs: Date.now() + i }); }} />
          <Control label="Play second soon" run={() => void setTimeout(() => play.add({ id: "late", title: "Task 1 again", createdMs: Date.now() + 9e6 }), 2500)} />
          <Control label="Play second" run={() => play.add({ id: "a2", title: "Newer one", createdMs: Date.now(), activityMs: Date.now() - 600_000 })} />
          <Control label="Play dark" run={() => store.setSetting("theme", "dark")} />
          <Control label="Play kept" run={() => ((state.archKept = { "/home/ade/app": { ...MAP, scope: "uncommitted", branch: false, hash: "", readMs: Date.now() - 86_400_000, problems: [], touched: [] } }), (state.archSlow = 1500))} />
        </View>
        <View class="min-h-0 flex-1 flex-row">
          <Sidebar />
          {store.archShown() ? <ArchPage ws={store.archShown()!} /> : id() ? <AgentView id={id()} /> : <EmptyState />}
        </View>
        <UsageSheet />
      </View>
    </Window>
  ));
});
