// Every part of the design in each of its states, on one page (DESIGN.md). scripts/gallery.sh makes pictures
// of it, light and dark.
import { mount, Scroll, signal, Text, View } from "nsh";
import type { JSX } from "nsh";
import { installFakeMac } from "./fake-mac";

installFakeMac({ paired: true, crowded: true });

void Promise.all([import("../src/ui/kit"), import("../src/ui/parts"), import("../src/ui/Row"), import("../src/ui/Segmented"), import("../src/ui/type"), import("../src/ui/Icon"), import("../src/ui/Pick"), import("../src/screens/PromptCard"), import("../src/store"), import("../src/ui/theme"), import("../src/ui/Decision"), import("../src/ui/Choice"), import("../src/ui/News"), import("../src/ui/glass")]).then(
  ([kit, parts, row, { Segmented }, { type }, { Icon, ShepherdAvatar }, { PickList }, ask, store, { tint }, { Decision }, { Choice, AsksLine }, { NewsHead, NewLine }, { glass, setLook }]) => {
    const { Button, Section, NavRow, SwitchRow, InfoRow, ActionRow, Header } = kit;
    const { Banner, Bubble, Dot, Empty, SearchField, SmallButton, TextButton, Waiting } = parts;
    const none = () => {};
    const word = signal("");
    const on = signal(true);
    const seg = signal<"off" | "needs" | "all">("needs");
    const Part = (p: { name: string; children: JSX.Element }) => (
      <View class="gap-2 pt-6" accessibilityLabel={`Gallery: ${p.name}`}>
        <Text class={`${type.note} px-4 font-semibold uppercase text-faint`}>{p.name}</Text>
        {p.children}
      </View>
    );
    const Swatch = (p: { name: string; role: string }) => (
      <View class="w-[76px] items-center gap-1">
        <View class="h-[44px] w-[64px] rounded-[10px] border border-line" style={{ backgroundColor: tint(p.role as never) }} />
        <Text class={`${type.note} text-muted-foreground`} style={{ numberOfLines: 1 }}>{p.name}</Text>
      </View>
    );
    const page = signal(0);
    const agents = () => store.ownAgents();
    const pages: (() => JSX.Element)[] = [
      () => (
        <>
          <Part name="Colour">
            <View class="flex-row flex-wrap gap-2 px-4">
              <Each of={["primary", "warning", "info", "success", "destructive", "foreground", "muted-foreground", "faint"]} key={(r) => r}>{(r) => <Swatch name={r().replace("-foreground", "")} role={r()} />}</Each>
            </View>
          </Part>
          <Part name="Text">
            <View class="gap-2 px-4">
              <Each of={Object.entries(type)} key={(e) => e[0]}>{(e) => <Text class={`${e()[1]} text-foreground`}>{`${e()[0]} · Who needs me?`}</Text>}</Each>
            </View>
          </Part>
          <Part name="Words in colour">
            <View class="flex-row flex-wrap gap-4 px-4">
              <Text class={`${type.body} text-primary-text`}>Blue words</Text>
              <Text class={`${type.body} text-warning-text`}>Needs you</Text>
              <Text class={`${type.body} text-success-text`}>Done</Text>
              <Text class={`${type.body} text-destructive-text`}>Forget</Text>
              <Text class={`${type.body} text-muted-foreground`}>Beside it</Text>
              <Text class={`${type.body} text-faint`}>10:44 AM</Text>
            </View>
          </Part>
          <Part name="Dots">
            <View class="flex-row gap-5 px-4">
              <Each of={["needs", "error", "on", "off"] as const} key={(t) => t}>{(t) => <View class="flex-row items-center gap-1.5"><Dot tone={t()} /><Text class={`${type.note} text-muted-foreground`}>{t()}</Text></View>}</Each>
            </View>
          </Part>
          <Part name="The collie">
            <View class="flex-row gap-4 px-4">
              <Each of={["alert", "work", "happy", "sit", "sleep"] as const} key={(m) => m}>{(m) => <ShepherdAvatar size={48} mood={m()} brief />}</Each>
            </View>
          </Part>
        </>
      ),
      () => (
        <>
          <Part name="Buttons">
            <View class="gap-2 px-4">
              <Button label="Start Agent" onPress={none} />
              <Button label="Pair Another Mac" kind="secondary" onPress={none} />
              <Button label="Starting" busy onPress={none} />
              <View class="flex-row flex-wrap items-center gap-2">
                <SmallButton label="Take Over" kind="filled" onPress={none} />
                <SmallButton label="Try Again" onPress={none} />
                <TextButton label="Show All 40 Lines" onPress={none} />
                <TextButton label="Discard" tone="destructive" onPress={none} />
              </View>
            </View>
          </Part>
          <Part name="Choices">
            <View class="gap-2 px-4">
              <Segmented label="Notifications" value={seg()} onChange={(v) => seg.set(v)} options={[{ value: "off", label: "Off" }, { value: "needs", label: "Needs You", asks: true }, { value: "all", label: "Everything" }]} />
              <SearchField label="Search" value={word()} onChange={(v) => word.set(v)} />
            </View>
          </Part>
          <Part name="Form">
            <Section title="Mac" footer="One sentence, only when it is needed.">
              <NavRow label="Studio" value="Online" dot="success" onPress={none} />
              <SwitchRow label="Show on Lock Screen" on={on()} onChange={(v) => on.set(v)} last={false} />
              <InfoRow label="Fingerprint" value="5164 3eac 9777 b63a" mono />
              <ActionRow label="Pair Another Mac" onPress={none} />
            </Section>
          </Part>
          <Part name="Banners">
            <View class="gap-2 px-4">
              <Banner text="Connecting to Studio…" busy />
              <Banner text="Studio is offline" tone="warning" action={<SmallButton label="Try Again" onPress={none} />} />
              <Banner text="Not sent to Codex" note="The connection dropped." tone="danger" action={<SmallButton label="Send Again" onPress={none} />} />
            </View>
          </Part>
        </>
      ),
      () => (
        <>
          <Part name="Rows">
            <row.Heading title="Needs You" />
            <Each of={agents().slice(0, 5)} key={(a) => a.id}>{(a) => <row.AgentRow a={a} onOpen={none} />}</Each>
            <row.Heading title="Earlier" count={12} folded onToggle={none} />
            <row.MoreRow count={6} onPress={none} />
          </Part>
          <Part name="Pick one">
            <PickList value="ask" onPick={none} options={[{ id: "ask", label: "Ask First", note: "Asks before edits and commands", icon: "shield" as never }, { id: "plan", label: "Plan", note: "Changes nothing until you approve", icon: "list" as never }]} />
          </Part>
          <Part name="Nothing here, and not yet">
            <Empty text="No agents yet." action={<SmallButton label="Start an Agent" onPress={none} />} />
            <Waiting />
          </Part>
        </>
      ),
      () => (
        <>
          <Part name="It asks: a permission">
            <ask.PromptCard agent={() => agents()[0]} card={() => ({ question: "Run this command?\n\n$ npm run build -- --release\ncp -r dist ../site", options: [{ label: "Yes", keys: ["1"] }, { label: "Yes, and don't ask again for npm commands", keys: ["2"] }, { label: "No", keys: ["3"] }] })} />
          </Part>
          <Part name="It asks: a choice">
            <ask.PromptCard agent={() => agents()[0]} card={() => ({ question: "Which region first?", options: [{ label: "Europe", detail: "Closest to most users", keys: ["1"] }, { label: "US", keys: ["2"] }, { label: "Type something", keys: ["3"], input: true }] })} />
          </Part>
          <Part name="What you wrote">
            <View class="items-end gap-2 px-4">
              <Bubble text="Keep the old anchors." quote="Keep the old anchors, or drop them?" />
              <Bubble text="Then add a test" queued />
              <Decision of="gallery:open" />
            </View>
          </Part>
          <Part name="Shepherd asks">
            <View class="px-4">
              <Choice thread="gallery" item="ask" text={"**Needs your call: merge now?**\n- **Option A** (recommended): Merge now — the fix is live today\n- **Option B**: Wait — until the callback is checked"} said={() => <View />} />
            </View>
          </Part>
          <Part name="A worker's news, and what is new">
            <View class="px-4"><NewsHead news={{ title: "Fix the login form", short: "1a2b3c4d", event: "finished" }} ts="2026-12-31T09:12:00Z" open={false} says="Show its steps" onPress={none} /></View>
            <NewLine />
            <AsksLine asks={[{ thread: "gallery", key: "gallery:x", question: "Which plan leads the page?", is: () => false }]} onShow={none} />
          </Part>
          <Part name="Then the next">
            <ask.NextWaiting next={{ id: "x", title: "Ship relay 1.4", ask: "Which region first?" }} more={2} onOpen={none} />
          </Part>
        </>
      ),
    ];
    void store.boot();
    mount(() => (
      <View class="flex-1 bg-background">
        <Header left={<TextButton label={glass() ? "Standard" : "Glass"} onPress={() => setLook(glass() ? "standard" : "glass")} />} title="Gallery" subtitle={<Text class={`${type.note} text-muted-foreground`}>{`Page ${page() + 1} of ${pages.length}`}</Text>} right={<kit.IconButton icon="chevron-right" label="Next Page" onPress={() => page.set((page() + 1) % pages.length)} />} />
        <Scroll class="flex-1" contentClass="pb-10">
          {/* (The rows and questions are the fake Mac's agents': once it has said who they are.) */}
          <If when={agents().length}>
            <Each of={pages.map((_, i) => i).filter((i) => i === page())} key={(i) => i}>{(i) => pages[i()]()}</Each>
          </If>
        </Scroll>
      </View>
    ));
    void Icon;
  },
);
