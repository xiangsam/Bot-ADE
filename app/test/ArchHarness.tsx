// The architecture pane on the fake core: a project with a map (an agent here), one on buildbox with
// none, and the core's side played by the strip of buttons.
import { effect, mount, setColorScheme, Text, View } from "nsh";
import { Button as BaseButton } from "nsh/base";
import { Window } from "nsh/desktop";
import { calls, emit, installFakeCore, play, state } from "./fake-core";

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
    { kind: "gone", fix: true, block: "payments", text: "Payments has no files any more." },
    { kind: "unowned", fix: true, text: "2 files in src/gifts/ are in no block: card.ts, wrap.ts.", files: ["src/gifts/card.ts"] },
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
const Control = (props: { label: string; run: () => void }) => (
  <BaseButton onPress={props.run} accessibilityLabel={props.label} class="h-[14px] px-1">
    <Text class="text-[9px] text-faint">{props.label}</Text>
  </BaseButton>
);
Promise.all([import("../src/store"), import("../src/features/Sidebar"), import("../src/features/AgentView"), import("../src/lib/arch")]).then(([store, { Sidebar }, { AgentView }, arch]) => {
  store.startStore();
  effect(() => setColorScheme(store.settings().theme ?? "system"));
  const id = () => store.selectedAgentId() ?? "";
  mount(() => (
    <Window id="main" defaultSize={{ width: 1280, height: 780 }}>
      <View class="flex-1">
        <View class="h-[14px] flex-row gap-1">
          <Text class="text-[1px] opacity-0">{`sends: ${JSON.stringify(calls().filter((c) => c.m === "agents.send").map((c) => [c.p.id, c.p.text]))}`}</Text>
          <Text class="text-[1px] opacity-0">{`asks: ${JSON.stringify(calls().filter((c) => c.m === "arch.get").length)}`}</Text>
          <Text class="text-[1px] opacity-0">{`draft: ${JSON.stringify(store.draftOf(id()))}`}</Text>
          <Text class="text-[1px] opacity-0">{`prefs: ${JSON.stringify(calls().filter((c) => c.m === "prefs.set").pop()?.p ?? null)}`}</Text>
          <Control label="Play written" run={() => ((state.arch = { ...state.arch, [id()]: { ...MAP, problems: [], touched: [] } }), void arch.refreshArch(id()))} />
          <Control label="Play foreign" run={() => ((state.arch = { ...state.arch, [id()]: { state: "foreign", file: "docs/ARCHITECTURE.md" } }), void arch.refreshArch(id()))} />
          <Control label="Play broken" run={() => (state.archFails = "git is busy")} />
          <Control label="Play mended" run={() => (state.archFails = "")} />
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
