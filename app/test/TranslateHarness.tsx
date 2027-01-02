// Translation on the fake core (test/fake-core.ts): login's chat with a thought and a two-part reply,
// Settings ▸ Translation, the start screen and the Inbox. The engine answers "Simplified Chinese: …";
// a text with "[down]" fails until "Do engine up".
import { mount, signal, Text, View } from "nsh";
import { Button as BaseButton } from "nsh/base";
import { Window } from "nsh/desktop";
import { core, type ChatItem } from "../src/lib/core";
import { calls, emit, installFakeCore, play, state } from "./fake-core";

installFakeCore();
const now = Date.now();
const at = (s: number) => new Date(now + s * 1000).toISOString();
const items: ChatItem[] = [
  { id: "u1", kind: "user", text: "Why does login fail?", ts: at(-60) },
  { id: "k1", kind: "thinking", text: "The session cookie may be stale.", ts: at(-55) },
  { id: "r1", kind: "assistant", text: "I read `src/login.tsx` first.", ts: at(-50) },
  { id: "r2", kind: "assistant", text: "The cookie is **stale** after a restart.", ts: at(-40) },
];
/** A message being sent stays untranslated. */
let held = false;
let up = false;
let down = false;
let file: { res: (v: unknown) => void; rej: (e: Error) => void } | undefined;
let key = false;
const sent: { agent: string; text: string; original: string; to: string; at: number }[] = [];
const fake = core.call;
core.call = (async (m: string, p: any = {}) => {
  if (m === "chat.open" && p.id === "a1") return { items, more: 0, agent: state.agents.find((a) => a.id === "a1") };
  if (m === "translate.state" || m === "translate.setKey") {
    if (m === "translate.setKey") key = !!p.key;
    return { keys: { openrouter: key, server: false }, sent };
  }
  if (m === "translate.sent") {
    if (p.original) sent.push(p);
    return true;
  }
  if (m === "agents.rewind") {
    const it = (await import("../src/store")).chatOf(p.id).find((x) => x.id === p.item);
    emit("composer.fill", { id: p.id, text: it?.kind === "user" ? it.text : "" });
    return true;
  }
  // A pasted file on its way: until "Do file fails" or "Do file comes".
  if (m === "agents.put" || m === "files.stage") return new Promise<any>((res, rej) => (file = { res, rej }));
  if (m === "translate.models") return ["acme/large", "acme/small", "zeta/translate"];
  if (m === "translate.text") {
    asks.update((l) => [...l, `${p.sent ? "send" : "read"} ${p.to}: ${p.text}`]);
    // A message being sent, long enough that a slow machine still sees it on its way.
    await new Promise((r) => setTimeout(r, p.sent ? 1500 : 400));
    // Held by the test, until it lets go.
    while (held && p.sent) await new Promise((r) => setTimeout(r, 50));
    if (p.text.includes("[down]") && !up) throw Object.assign(new Error("OpenRouter refused the API key."), { kind: "key" });
    if (p.text.includes("[hang]")) await new Promise(() => {});
    // As a model does: two ways to say it are the same in English, and English stays as it is.
    const text = /^(继续|接着做|Continue)$/.test(p.text) ? "Continue" : `${p.to}: ${p.text}`;
    return { text };
  }
  if (m === "agents.create" && down) {
    await new Promise((r) => setTimeout(r, (state as any).slowCreate ?? 200));
    throw new Error("No answer.");
  }
  if (m === "agents.send" && down) {
    await new Promise((r) => setTimeout(r, 200));
    throw new Error("No answer.");
  }
  return fake(m, p);
}) as typeof core.call;
const asks = signal<string[]>([]);

const Control = (props: { label: string; run: () => void }) => (
  <BaseButton onPress={props.run} accessibilityLabel={props.label} class="h-[14px] px-1">
    <Text class="text-[9px] text-faint">{props.label}</Text>
  </BaseButton>
);

Promise.all([import("../src/store"), import("../src/translate"), import("../src/features/AgentView"), import("../src/features/Shell"), import("../src/features/Settings"), import("../src/features/NewMenu")]).then(
  ([store, translate, { AgentView }, { EmptyState }, { SettingsView }, { lastProvider }]) => {
    store.startStore();
    // 5,000 items with fifty messages sent translated, then a reply that streams in.
    const took = signal(0);
    const long = () => {
      items.length = 0;
      for (let i = 0; i < 2500; i++) {
        const text = i % 50 ? `Message ${i}` : `English: 消息${i}`;
        if (i % 50 === 0) sent.push({ agent: "a1", text, original: `消息${i}`, to: "English", at: now - 9e6 + i * 1000 });
        items.push({ id: `lu${i}`, kind: "user", text, ts: new Date(now - 9e6 + i * 1000).toISOString() }, { id: `lr${i}`, kind: "assistant", text: `Reply ${i}.`, ts: new Date(now - 9e6 + i * 1000 + 500).toISOString() });
      }
      void translate.loadTranslate();
    };
    const stream = () => {
      const t0 = performance.now();
      for (let i = 0; i < 20; i++) emit("chat.items", { id: "a1", items: [{ id: "live", kind: "assistant", text: "word ".repeat(i + 1), ts: at(1) }] });
      took.set(Math.round((performance.now() - t0) / 20) + 1);
    };
    const on = (more: object) => translate.setTranslate({ engine: "openrouter", models: { openrouter: "acme/small" }, read: "Simplified Chinese", ...more });
    mount(() => (
      <Window id="main" defaultSize={{ width: 1100, height: 760 }}>
        <View class="flex-1">
          <View class="flex-row">
            <Text class="text-[1px] opacity-0">{`asks: ${JSON.stringify(asks())}`}</Text>
            <Text class="text-[1px] opacity-0">{`sends: ${JSON.stringify(calls().filter((c) => c.m === "agents.send").map((c) => c.p.text))}`}</Text>
            <Text class="text-[1px] opacity-0">{`to: ${JSON.stringify(calls().filter((c) => c.m === "agents.send" || c.m === "agents.queue").map((c) => c.p.id))}`}</Text>
            <Text class="text-[1px] opacity-0">{`create: ${JSON.stringify(calls().filter((c) => c.m === "agents.create").map((c) => c.p.prompt))}`}</Text>
            <Text class="text-[1px] opacity-0">{`made: ${JSON.stringify(calls().filter((c) => c.m === "agents.create").map((c) => [c.p.cwd, c.p.prompt, c.p.files ?? []]))}`}</Text>
            <Text class="text-[1px] opacity-0">{`field: ${JSON.stringify([store.emptyDraft(), store.attachmentsOf(store.NEW_DRAFT).map((f) => f.name)])}`}</Text>
            <Text class="text-[1px] opacity-0">{`took: ${took()}`}</Text>
            <Text class="text-[1px] opacity-0">{`starting: ${store.startingNew()}`}</Text>
            <Text class="text-[1px] opacity-0">{`draft: ${store.draftOf("a1")}`}</Text>
            <Text class="text-[1px] opacity-0">{`saved: ${JSON.stringify(store.settings().translate ?? null)}`}</Text>
            <Control label="Do login" run={() => (store.closeSettings(), store.select("a1"))} />
            <Control label="Do settings" run={() => store.openSettings("translation")} />
            <Control label="Do new" run={() => (store.closeSettings(), store.startNewAgent())} />
            <Control label="Do new app" run={() => store.startNewAgent({ path: "/home/ade/app" })} />
            <Control label="Do ask blog" run={() => store.startNewAgent({ path: "/home/ade/blog", here: true }, "[create] blog map")} />
            <Control label="Do slow start" run={() => void ((state as any).slowCreate = 1200)} />
            <Control label="Do inbox" run={() => (play.bot(), emit("agents", { agents: (state.agents = state.agents.map((a) => (a.id === "bot" ? { ...a, thread: { kind: "general" } } : a))), full: true }), play.round(), setTimeout(() => store.select("bot"), 50))} />
            <Control label="Do engine" run={() => on({})} />
            <Control label="Do sending" run={() => (on({}), ["a1", "bot", store.NEW_DRAFT].forEach((id) => translate.setSendsTranslated(id, true)))} />
            <Control label="Do other" run={() => (store.closeSettings(), store.select("buildbox:b1"))} />
            <Control label="Do usage" run={() => emit("agents", { agents: (state.agents = state.agents.map((a) => (a.id === "a1" ? { ...a, usage: { context: 84_000, window: 200_000, model: "claude-opus-5-5" } } : a))), full: true })} />
            <Control label="Do reading" run={() => on({ autoRead: now - 3600_000 })} />
            <Control label="Do engine up" run={() => void (up = true)} />
            <Control label="Do go back" run={() => void store.rewindTo("a1", store.chatOf("a1").filter((it) => it.kind === "user").at(-1)!.id)} />
            <Control label="Do rest" run={() => emit("agents", { agents: (state.agents = state.agents.map((a) => ({ ...a, state: "done" as const }))), full: true })} />
            <Control label="Do attach" run={() => store.attachPaths(store.selectedAgentId() ?? store.NEW_DRAFT, ["file:///tmp/notes.txt"])} />
            <Control label="Do fail" run={() => void (down = !down)} />
            <Control label="Do clear" run={() => store.setDraft("a1", "")} />
          </View>
          <View class="flex-row">
            <Control label="Do paste" run={() => void store.attachData(store.selectedAgentId() ?? store.NEW_DRAFT, new File(["x"], "up.txt", { type: "text/plain" }))} />
            <Control label="Do file fails" run={() => file?.rej(new Error("No room."))} />
            <Control label="Do file comes" run={() => file?.res({ path: "/tmp/up/up.txt" })} />
            <Control label="Do answer" run={() => emit("chat.items", { id: "a1", items: [{ id: `ans${calls().length}`, kind: "assistant", text: "Fixed it.", ts: new Date().toISOString() }] })} />
            <Control label="Do reply app" run={() => store.setInboxTarget({ id: "bot-app", title: "#app", quote: "Which one?" })} />
            <Control label="Do hand over" run={() => void store.handOver("a1")} />
            <Control label="Do archive" run={() => void store.archiveAgent("a1")} />
            <Control label="Do terminal" run={() => lastProvider.set("shell")} />
            <Control label="Do stream" run={stream} />
            <Control label="Do long" run={long} />
            <Control label="Do chinese" run={() => store.setSetting("language", "zh")} />
            <Control label="Do hold" run={() => void (held = true)} />
            <Control label="Do let go" run={() => void (held = false)} />
          </View>
          <View class="flex-1">{store.settingsWindow().open ? <SettingsView /> : store.selectedAgentId() ? <AgentView id={store.selectedAgentId()!} /> : <EmptyState />}</View>
        </View>
      </Window>
    ));
  },
);
