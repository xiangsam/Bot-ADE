// A scripted Mac for the phone's tests: a MacLink that answers the Mac core's methods in process
// (no relay, no crypto) with this Mac ("Studio") and one machine it reaches ("buildbox"), plus a
// Connector whose pairing accepts any well-formed link. A harness installs it before it imports
// the app, then drives it with its own buttons ("Play …").
import { signal } from "nsh";
import { setConnector, setVault } from "../src/connector";
import type { Agent, ChatItem, Machine } from "../src/lib/types";
import { decodeLink } from "../src/remote/pairing";
import type { MacRecord } from "../src/remote/link";
import type { LinkStatus, MacLink } from "../src/remote/session";
import { memoryVault } from "../src/platform/vault";

const now = Date.now();
const NO_CAPS = { reveal: false, openIn: false, pickers: false, clipboard: false };

export const RECORD: MacRecord = {
  v: 1,
  name: "Studio",
  sid: "S".repeat(43),
  dk: "A".repeat(43),
  relay: { endpoint: "relay.example.net:7440", useTls: false },
  device: { id: "d_0a1b2c3d", pub: "P".repeat(43), sec: "Q".repeat(43) },
  relayToken: "relay-token-for-tests",
  addedMs: now - 86_400_000,
};

const MACHINES: Machine[] = [
  { slug: "local", name: "Studio", state: "local", caps: { reveal: true, openIn: true, pickers: true, clipboard: true } },
  { slug: "buildbox", name: "buildbox", state: "online", caps: NO_CAPS, os: "Linux" },
];

const agent = (a: Partial<Agent> & Pick<Agent, "id" | "title">): Agent => ({
  terminal: "t1",
  provider: "claude",
  providerLabel: "Claude Code",
  cwd: "/Users/me/src/app",
  project: "app",
  state: "idle",
  turn: 1,
  unread: false,
  createdMs: now - 3_600_000,
  activityMs: now - 60_000,
  items: 2,
  machine: "local",
  ...a,
});

const PROMPT = {
  question: "Run this command?\n\n$ npm test",
  options: [
    { label: "Yes", keys: ["1"] },
    { label: "Yes, and don't ask again", keys: ["2"] },
    { label: "No, and tell Claude what to do differently", keys: ["esc"] },
  ],
};

function initialAgents(): Agent[] {
  return [
    agent({ id: "bot1", title: "Shepherd", role: "bot", thread: { kind: "general" }, cwd: "/Users/me/.ade/bot", project: "bot", activityMs: now - 10_000, lastText: "All quiet across your projects." }),
    agent({ id: "bot2", title: "app", role: "bot", thread: { kind: "project", project: "app" }, state: "working", activityMs: now - 20_000 }),
    agent({ id: "bot3", title: "Release notes", role: "bot", thread: { kind: "custom" }, unread: true, activityMs: now - 30_000 }),
    agent({ id: "a1", title: "Fix the login form", model: "Opus", modeLabel: "Manual", effort: "high" }),
    agent({ id: "a2", title: "Deploy the site", state: "blocked", prompt: PROMPT, statusMsg: "Run this command?", activityMs: now - 5_000 }),
    agent({ id: "a3", title: "Port the docs", swarm: { id: "sw1", name: "coordinator", ask: "parser: Keep the old anchors?" }, activityMs: now - 60_000 }),
    agent({ id: "buildbox:b1", title: "Port the parser", machine: "buildbox", provider: "codex", providerLabel: "Codex", state: "working", activity: "Reading the lexer", activityMs: now - 15_000 }),
    agent({ id: "buildbox:s1", title: "Remote shell", machine: "buildbox", provider: "shell", providerLabel: "Terminal" }),
  ];
}

const CHATS: Record<string, ChatItem[]> = {
  a1: [
    { id: "u1", kind: "user", text: "Fix the login form" },
    { id: "t1", kind: "tool", name: "Read", title: "Read src/login.tsx", detail: "src/login.tsx", status: "done", result: "export function Login() {}" },
    { id: "r1", kind: "assistant", text: "The **submit** button never enabled. Fixed in `login.tsx`." },
  ],
  a4: [
    { id: "u1", kind: "user", text: "Plan a release script" },
    { id: "t1", kind: "tool", name: "ExitPlanMode", title: "Proposed a plan", detail: "# Release script\n\n1. Tag it.\n2. Push it.", status: "done" },
  ],
  a2: [
    { id: "u1", kind: "user", text: "Deploy the site" },
    { id: "sw1", kind: "user", text: "@parser: Lexer done.", swarm: { kind: "posts", posts: [{ seq: 3, from: "parser", text: "Lexer **done**." }] } },
    { id: "t1", kind: "tool", name: "Bash", title: "npm test", detail: "npm test", status: "running" },
  ],
  bot1: [
    { id: "u1", kind: "user", text: "<shepherd-feed>\n1. #app: merged\n</shepherd-feed>\n\nWhat's new?" },
    { id: "r1", kind: "assistant", text: "All quiet across your projects." },
  ],
  // The release notes thread asks the user to choose (a decision in the Inbox).
  bot3: [{ id: "n1", kind: "assistant", text: "Option A: ship the notes today. Option B: wait for the parser fix." }],
};

export const calls = signal<{ m: string; p: any }[]>([]);
export const callNames = () => calls().map((c) => c.m);
export const vault = memoryVault(null);

type Fn = (d: any) => void;

export class FakeMac implements MacLink {
  agents = initialAgents();
  chats: Record<string, ChatItem[]> = JSON.parse(JSON.stringify(CHATS));
  decisions: Record<string, number> = {};
  managed = new Set<string>();
  #st: LinkStatus = { state: "connecting", since: Date.now() };
  #ev = new Map<string, Set<Fn>>();
  #stFns = new Set<(s: LinkStatus) => void>();
  kicks = 0;

  constructor() {
    setTimeout(() => this.goOnline(), 30);
  }

  status() {
    return this.#st;
  }
  on(ev: string, fn: Fn) {
    let s = this.#ev.get(ev);
    if (!s) this.#ev.set(ev, (s = new Set()));
    s.add(fn);
    return () => s!.delete(fn);
  }
  onStatus(fn: (s: LinkStatus) => void) {
    this.#stFns.add(fn);
    return () => this.#stFns.delete(fn);
  }
  kick() {
    this.kicks++;
    if (this.#st.state === "offline") setTimeout(() => this.goOnline(), 20);
  }
  close() {}

  emit(ev: string, d: any) {
    for (const f of this.#ev.get(ev) ?? []) f(d);
  }
  #set(s: LinkStatus) {
    this.#st = s;
    for (const f of this.#stFns) f(s);
  }
  goOnline() {
    this.#set({ state: "online", since: Date.now() });
    this.emit("link.open", null);
  }
  /** An Antigravity agent whose plan waits for approval. */
  plan() {
    this.agents.push(agent({ id: "a4", title: "Release script", provider: "agy", providerLabel: "Antigravity" }));
    this.#update("a4", { state: "blocked", statusMsg: "Approve plan", prompt: { question: "Approve this plan?", options: [{ label: "Approve and start", keys: ["plan:approve"] }, { label: "Ask for changes", keys: ["plan:change"], input: true }] } });
  }
  goOffline() {
    this.#set({ state: "offline", since: Date.now(), error: "Couldn't reach the relay.", retryAt: Date.now() + 8_000 });
  }

  #agent(id: string) {
    return this.agents.find((a) => a.id === id)!;
  }
  #update(id: string, p: Partial<Agent>) {
    const a = { ...this.#agent(id), ...p };
    this.agents = this.agents.map((x) => (x.id === id ? a : x));
    this.emit("agents", { agents: [a] });
  }

  /** A reply streamed in two chunks, then the turn ends. */
  stream(id: string) {
    const rid = `r${Date.now()}`;
    this.#update(id, { state: "working", activity: "Thinking" });
    setTimeout(() => this.emit("chat.items", { id, items: [{ id: rid, kind: "assistant", text: "Streaming the first half" }] }), 30);
    setTimeout(() => {
      this.emit("chat.items", { id, items: [{ id: rid, kind: "assistant", text: "Streaming the first half, then the rest." }] });
      this.#update(id, { state: "idle", activity: undefined, unread: true });
    }, 600);
  }

  async call<T = any>(m: string, p: Record<string, unknown> = {}): Promise<T> {
    if (this.#st.state !== "online") throw Object.assign(new Error("Your Mac is offline."), { kind: "machine_offline" });
    calls.update((l) => [...l, { m, p }]);
    const id = String(p.id ?? "");
    const r = ((): unknown => {
      switch (m) {
        case "hello":
          return { connected: true, machines: MACHINES };
        case "agents.list":
          return this.agents;
        case "machines.list":
          return MACHINES;
        case "threads.list":
          return this.agents
            .filter((a) => a.role === "bot")
            .map((a) => ({ id: a.id, title: a.thread?.kind === "general" ? "Inbox" : a.title, kind: a.thread?.kind ?? "general", state: a.state, unread: a.unread, activity: new Date(a.activityMs).toISOString(), lastReply: a.lastText }));
        case "threads.create": {
          const a = agent({ id: `bot${this.agents.length + 1}`, title: String(p.title ?? "New Thread"), role: "bot", thread: { kind: "custom" }, activityMs: Date.now() });
          this.agents.push(a);
          return a;
        }
        case "chat.open":
          return { items: this.chats[id] ?? [], more: 0, agent: this.#agent(id) };
        case "chat.page":
          return { items: [], more: 0 };
        case "chat.close":
        case "agents.seen":
        case "agents.unread":
        case "agents.interrupt":
        case "agents.stop":
        case "agents.resume":
          return null;
        case "agents.discard": {
          const gone = this.agents.some((a) => a.id === id && a.blank);
          if (gone) this.agents = this.agents.filter((a) => a.id !== id);
          return { discarded: gone };
        }
        case "agents.send": {
          this.#update(id, { blank: undefined });
          const items: ChatItem[] = [{ id: `u${Date.now()}`, kind: "user", text: String(p.text) }];
          // Kept: the chat opened again has it.
          this.chats[id] = [...(this.chats[id] ?? []), ...items];
          setTimeout(() => {
            this.emit("chat.items", { id, items });
            this.stream(id);
          }, 20);
          return null;
        }
        case "agents.queue":
          return { key: "q1" };
        case "agents.managed":
          return [...this.managed];
        case "agents.handOver":
          this.managed.add(id);
          setTimeout(() => this.emit("managed", { ids: [...this.managed] }), 10);
          return { managed: true, project: "app" };
        case "agents.release":
          this.managed.delete(id);
          setTimeout(() => this.emit("managed", { ids: [...this.managed] }), 10);
          return { managed: false };
        case "inbox.decisions":
          return { ...this.decisions };
        case "inbox.markDecision":
          this.decisions = { ...this.decisions, [String(p.key)]: p.read ? Date.now() : -Date.now() };
          setTimeout(() => this.emit("inbox.decisions", { read: this.decisions }), 10);
          return this.decisions;
        case "agents.keys":
          setTimeout(() => this.#update(id, { state: "working", prompt: null, statusMsg: undefined }), 20);
          return null;
        case "agents.rename":
          this.#update(id, { title: String(p.title) });
          return null;
        case "agents.pin":
          this.#update(id, { pinned: !!p.pinned || undefined });
          return null;
        case "agents.create": {
          const a = agent({
            id: p.machine ? `${p.machine}:n${this.agents.length}` : `n${this.agents.length}`,
            title: String(p.prompt ?? "New agent").slice(0, 40),
            provider: p.provider as Agent["provider"],
            providerLabel: p.provider === "codex" ? "Codex" : p.provider === "pi" ? "Pi" : p.provider === "agy" ? "Antigravity" : "Claude Code",
            cwd: String(p.cwd),
            machine: (p.machine as string) ?? "local",
            model: p.model as string | undefined,
            state: "starting",
            activityMs: Date.now(),
            ...(p.prompt ? {} : { blank: true }),
          });
          this.agents.push(a);
          this.chats[a.id] = p.prompt ? [{ id: "u1", kind: "user", text: String(p.prompt) }] : [];
          setTimeout(() => this.emit("agents", { agents: [a] }), 10);
          return a;
        }
        case "projects.list":
          return p.machine === "buildbox" ? [{ path: "/home/ade/parser", name: "parser" }] : [
            { path: "/Users/me/src/app", name: "app" },
            { path: "/Users/me/src/site", name: "site" },
          ];
        case "providers.models":
          return p.machine === "buildbox"
            ? { codex: { models: [{ id: "gpt-5.5-codex", label: "GPT-5.5 Codex", efforts: ["low", "medium", "high"] }] } }
            : { claude: { models: [{ id: "opus", label: "Opus" }, { id: "sonnet", label: "Sonnet" }] }, codex: { models: [{ id: "gpt-5.5-codex", label: "GPT-5.5 Codex", efforts: ["low", "high"] }] }, agy: { models: [{ id: "gemini-4-carbon", label: "Gemini Carbon", efforts: ["low", "medium", "high"] }, { id: "gemini-pro-orchestrator", label: "Orchestrator (Carbon)" }], default: "gemini-4-carbon" } };
        case "providers.modes":
          // (buildbox's core is from before Antigravity: it doesn't name it.)
          return { claude: { label: "Mode", options: [{ id: "default", label: "Manual" }, { id: "plan", label: "Plan" }] }, ...(p.machine === "buildbox" ? {} : { agy: { label: "Mode", options: [{ id: "default", label: "Request review" }, { id: "auto", label: "Auto" }] } }) };
        case "providers.efforts":
          return { claude: [{ id: "high", label: "High" }, { id: "max", label: "Max" }] };
      }
      throw Object.assign(new Error(`unknown method ${m}`), { kind: "unknown_method" });
    })();
    await new Promise((res) => setTimeout(res, 5));
    return r as T;
  }
}

export let mac: FakeMac | null = null;
export const pairedWith = signal<string | null>(null);

/** The fake network side; `paired`: start with a Mac already paired. */
export const vaultHas = signal<string>("none");
export function installFakeMac(o: { paired: boolean }) {
  if (o.paired) void vault.save(RECORD);
  vaultHas.set(o.paired ? RECORD.name : "none");
  setVault({
    load: () => vault.load(),
    save: async (r) => {
      await vault.save(r);
      vaultHas.set(r.name);
    },
    clear: async () => {
      await vault.clear();
      vaultHas.set("none");
    },
  });
  setConnector({
    async pair(link, deviceName) {
      const l = decodeLink(link);
      await new Promise((r) => setTimeout(r, 20));
      if (l.pt === "used") throw Object.assign(new Error("This link was already used. Show a new QR code on your Mac."), { kind: "link_used" });
      pairedWith.set(`${l.name} as ${deviceName}`);
      mac = new FakeMac();
      return { record: { ...RECORD, name: l.name, sid: l.sid, dk: l.dk, relay: l.relay }, link: mac };
    },
    connect() {
      mac = new FakeMac();
      return mac;
    },
  });
}

/** A pairing link in the real format: what the Mac's QR code holds. */
export function makeLink(o: { name?: string; pt?: string; exp?: number } = {}) {
  const json = JSON.stringify({ v: 1, name: o.name ?? "Studio", sid: "S".repeat(43), dk: "A".repeat(43), relay: { endpoint: "relay.example.net:7440", useTls: false }, pt: o.pt ?? "pt-123", ct: "ct-456", exp: o.exp ?? Date.now() + 300_000 });
  return "ade://pair#" + btoa(json).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
