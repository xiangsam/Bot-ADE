// A scripted Mac for the phone's tests: a MacLink that answers the Mac core's methods in process
// (no relay, no crypto) with this Mac ("Studio") and one machine it reaches ("buildbox"), plus a
// Connector whose pairing accepts any well-formed link. A second one ("Laptop") uses the same ids for
// other agents, and reaches the same buildbox under a name of its own. A harness installs it before it imports
// the app, then drives it with its own buttons ("Play …").
import { signal, Storage } from "nsh";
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

export const LAPTOP: MacRecord = { ...RECORD, name: "Laptop", sid: "T".repeat(43), dk: "B".repeat(42) + "A", relay: { endpoint: "other.example.net:7440", useTls: true }, device: { ...RECORD.device, id: "d_1111aaaa" } };

const MACHINES: Machine[] = [
  { slug: "local", name: "Studio", state: "local", caps: { reveal: true, openIn: true, pickers: true, clipboard: true } },
  { slug: "buildbox", name: "buildbox", state: "online", caps: NO_CAPS, os: "Linux", fingerprint: "sha256:buildbox" },
];
const LAPTOP_MACHINES: Machine[] = [
  { ...MACHINES[0], name: "Laptop" },
  { ...MACHINES[1], slug: "bb" },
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

function laptopAgents(): Agent[] {
  return [
    agent({ id: "bot1", title: "Shepherd", role: "bot", thread: { kind: "general" }, cwd: "/Users/me/.ade/bot", project: "bot", unread: true, activityMs: now - 4_000, lastText: "The cache is tuned." }),
    agent({ id: "bot2", title: "cache", role: "bot", thread: { kind: "project", project: "cache" }, activityMs: now - 25_000 }),
    agent({ id: "a1", title: "Tune the cache", project: "cache", provider: "codex", providerLabel: "Codex" }),
    agent({ id: "bb:b1", title: "Port the parser", machine: "bb", provider: "codex", providerLabel: "Codex", state: "working", activity: "Reading the lexer", activityMs: now - 15_000 }),
  ];
}
const LAPTOP_CHATS: Record<string, ChatItem[]> = {
  a1: [{ id: "u1", kind: "user", text: "Tune the cache" }, { id: "r1", kind: "assistant", text: "It keeps **twice** as much." }],
  bot1: [
    { id: "u1", kind: "user", text: "How is the cache?" },
    { id: "t1", kind: "tool", name: "Bash", title: "ade dispatch", detail: "ade dispatch cache", status: "done", result: '{"id": "0a1b2c3d"}' },
    { id: "r1", kind: "assistant", text: "The cache is tuned. Which option do you want next?" },
  ],
};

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
  // The release notes thread asks the user to choose (it says "Needs you" until answered or read).
  bot3: [{ id: "n1", kind: "assistant", text: "Option A: ship the notes today. Option B: wait for the parser fix." }],
};

export const calls = signal<{ m: string; p: any; mac: string }[]>([]);
export const callNames = () => calls().map((c) => c.m);
export const vault = memoryVault();

type Fn = (d: any) => void;
const SLOWED = new Set(["agents.queue", "agents.keys", "agents.interrupt", "agents.resume", "agents.release", "inbox.markDecision"]);

/** The fake Macs by name, and those whose link was closed. */
export const fakes: Record<string, FakeMac> = {};
export const closed = signal<string[]>([]);

export class FakeMac implements MacLink {
  name: string;
  agents: Agent[];
  machines: Machine[];
  chats: Record<string, ChatItem[]>;
  decisions: Record<string, number> = {};
  managed = new Set<string>();
  #st: LinkStatus = { state: "connecting", since: Date.now() };
  #ev = new Map<string, Set<Fn>>();
  #stFns = new Set<(s: LinkStatus) => void>();
  kicks = 0;
  /** Its next send arrives, but the answer is lost after a moment. */
  loses = false;
  /** How long until that send fails. */
  lag = 600;
  /** Its next send arrives and shows, but the call fails after it. */
  late = false;
  /** Its folders take a while. */
  slow = false;
  /** Its next start fails after a moment. */
  startFails = false;
  /** From before a phone could change an agent's mode and effort. */
  old = false;
  /** How long it takes over what a person waits for: an answer, a queued message, Stop, Resume … */
  slowMs = 0;
  /** What is asked for and never answered. */
  silent = new Set<string>();
  /** The next of those fails, after that long. */
  failsNext = false;
  /** What fails the next time it is asked for: a connection that isn't there yet for all of it. */
  flaky = new Set<string>();
  /** Its next message comes with the whole chat anew, not as a row. */
  resets = false;
  /** How long it takes to open a chat. */
  openMs = 0;
  /** How much of a chat a page holds; 0: all of it. */
  page = 0;
  #later = 0;
  /** How long a dial takes. */
  dialMs = 20;
  #queued = 0;
  /** Goes offline once its folders were asked for. */
  leaves = false;

  constructor(name = "Studio") {
    const laptop = name === "Laptop";
    this.name = name;
    this.agents = laptop ? laptopAgents() : crowded ? crowd() : initialAgents();
    this.machines = laptop ? LAPTOP_MACHINES : MACHINES;
    this.chats = JSON.parse(JSON.stringify(laptop ? LAPTOP_CHATS : crowded ? { ...CHATS, ...CROWD_CHATS } : CHATS));
    fakes[name] = this;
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
    if (this.#st.state === "offline") setTimeout(() => this.goOnline(), this.dialMs);
  }
  close() {
    closed.update((l) => [...l, this.name]);
    this.#set({ state: "offline", since: Date.now() });
  }

  emit(ev: string, d: any) {
    if (this.#st.state === "offline" && ev !== "link.open") return;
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
  /** The same question again, as another asking: an edit of the same file, then the next one. */
  asksAgain() {
    const again = this.#agent("a2").prompt?.id === "first";
    this.#update("a2", { state: "blocked", prompt: { ...PROMPT, id: again ? "second" : "first" } });
  }
  /** An Antigravity agent whose plan waits for approval. */
  plan() {
    this.agents.push(agent({ id: "a4", title: "Release script", provider: "agy", providerLabel: "Antigravity" }));
    this.#update("a4", { state: "blocked", statusMsg: "Approve plan", prompt: { question: "Approve this plan?", options: [{ label: "Approve and start", keys: ["plan:approve"] }, { label: "Ask for changes", keys: ["plan:change"], input: true }] } });
  }
  /** It asks for several of a list; the ticks are in the card, as the CLI draws them. */
  choices() {
    this.#update("a1", { state: "blocked", statusMsg: "Which checks?", prompt: { question: "Which checks?", options: ["Lint", "Types", "Tests"].map((label, i) => ({ label, keys: [String(i + 1)], checked: false })), submit: { label: "Submit", keys: ["down", "enter"] } } });
  }
  /** It asks something one can answer in words; `n`: which question. */
  asksInWords(n: number) {
    this.#update("a1", { state: "blocked", statusMsg: "A name?", prompt: { question: `Question ${n}: a name?`, options: [{ label: "Atlas", keys: ["1"] }, { label: "Type something", keys: ["2"], input: true }] } });
  }
  /** The worker its Shepherd sent out (LAPTOP_CHATS), as it stands. */
  worker(p: Partial<Agent>) {
    const id = "0a1b2c3d";
    if (!this.#agent(id)) this.agents.push(agent({ id, title: "Cache warmer", dispatched: true, by: "bot1" }));
    this.#update(id, p);
  }
  /** Away, and what changed there meanwhile: the login form's agent has another name and one more message, the
   * parser's turn is over. Back at once. `fails`: the first of each question it gets then. */
  awayAndBack(fails: boolean) {
    this.goOffline();
    this.agents = this.agents.map((a) => (a.id === "a1" ? { ...a, title: "Fix the sign-in form" } : a.id === "buildbox:b1" ? { ...a, state: "idle", activity: undefined } : a));
    this.chats.a1 = [...this.chats.a1, { id: "r7", kind: "assistant", text: "Meanwhile, done." }];
    this.managed.add("a1");
    if (fails) this.flaky = new Set(["agents.list", "threads.list", "machines.list", "agents.managed", "inbox.decisions", "chat.open", "providers.models", "providers.modes", "providers.efforts"]);
    setTimeout(() => this.goOnline(), 100);
  }
  /** The leader of a project on buildbox, with a worker of its own: the same two on every Mac that reaches it. */
  leader() {
    const at = this.name === "Laptop" ? "bb" : "buildbox";
    const id = `${at}:lead1111-1`;
    this.agents.push(
      agent({ id, title: "tools", role: "bot", machine: at, thread: { kind: "project", project: "tools" }, project: "bot", state: "idle" }),
      agent({ id: `${at}:9f8e7d6c-2`, title: "Sharpen the tools", machine: at, dispatched: true, managed: true, by: id, workProject: "tools", project: "tools", state: "working" }),
    );
    this.chats[id] = [
      { id: "u1", kind: "user", text: "Sharpen the tools" },
      { id: "t1", kind: "tool", name: "Bash", title: "Start a worker", detail: 'ade look "Where are the tools?"', status: "done", result: JSON.stringify({ look: "9f8e7d6c-2", question: "Where are the tools?" }) } as ChatItem,
    ];
    this.emit("agents", { agents: this.agents, full: true });
  }
  /** Chats longer than any page. */
  long() {
    for (const id of ["a1", "bot1"]) {
      this.chats[id] = Array.from({ length: 40 }, (_, i): ChatItem => ({ id: `l${i}`, kind: i % 2 ? "assistant" : "user", text: `Line ${i} of a long talk.` }));
      this.emit("chat.reset", { id, items: this.chats[id], more: 0 });
    }
  }
  /** A long main chat: the user's words, replies and what #app passed on, in no even order. */
  mixed() {
    this.chats.bot1 = Array.from({ length: 60 }, (_, i): ChatItem => ({ id: `m${i}`, kind: i % 5 === 1 || i % 5 === 2 ? "assistant" : "user", text: `${i % 5 === 3 ? "[From “app”] " : ""}Line ${i} of a mixed talk.` }));
    this.emit("chat.reset", { id: "bot1", items: this.chats.bot1, more: 0 });
  }
  /** Shepherd itself asks the user to choose. */
  shepherdAsks(text = "Option A: tidy up today. Option B: leave it for Monday.") {
    const items: ChatItem[] = [{ id: "r2", kind: "assistant", text }];
    this.chats.bot1 = [...this.chats.bot1, ...items];
    this.emit("chat.items", { id: "bot1", items });
  }
  /** A project's leader asks with options, as models write them; `more`: news came since. */
  leaderAsks(more = false) {
    const ts = new Date().toISOString();
    const items: ChatItem[] = [
      { id: "ch1", kind: "assistant", ts, text: "**Safari 登录已修好，还没合并**\n- 原因：缺少 `SameSite`\n\n**需要你拍板：现在合并吗？**\n- **方案 A**（推荐，改动最小）：现在合并 — 马上生效\n- **方案 B**：先不合并 — 等回调验证\n\n其余任务照常进行。" },
      ...(more ? ([{ id: "ch2", kind: "user", ts, text: "[ADE] Worker “Fix” (1a2b3c4d, app) finished its turn." }, { id: "ch3", kind: "assistant", ts, text: "日志也清理好了。" }] as ChatItem[]) : []),
    ];
    this.chats.bot2 = items;
    this.set("bot2", { state: "idle", asks: "bot2:ch1" });
    this.emit("chat.reset", { id: "bot2", items, more: 0 });
  }
  /** A leader's long day: a question, then `n` pieces of routine news, each with a step. `more`: only what came later. */
  leaderNews(n = 14, more = false) {
    const ts = new Date().toISOString();
    const ask: ChatItem = { id: "1f2e:0", kind: "assistant", ts, text: "**The pricing page is ready**\n\n**Needs your call: which plan leads the page?**\n- **Option A** (recommended): Team\n- **Option B**: Solo" };
    const news = Array.from({ length: n }, (_, i): ChatItem[] => [
      { id: `ln-n${more ? "m" : ""}${i}`, kind: "user", ts, text: `[ADE] Worker “Tidy part ${i}” (w1aaaaaa, app) finished its turn. Its last reply: Done.` },
      { id: `ln-t${more ? "m" : ""}${i}`, kind: "tool", name: "Bash", title: `Look at part ${i}`, detail: "true", status: "done", ts },
      { id: `ln-r${more ? "m" : ""}${i}`, kind: "assistant", ts, text: more ? `Later part ${i} is tidy.\n\nIt has two paragraphs, so it is no line.` : `Part ${i} is tidy.` },
    ]).flat();
    if (!this.#agent("w1aaaaaa-1")) this.agents.push(agent({ id: "w1aaaaaa-1", title: "Tidy up", dispatched: true, managed: true, by: "bot2", workProject: "app" }));
    this.chats.bot2 = more ? [...this.chats.bot2, ...news] : [{ id: "ln-u", kind: "user", text: "Make the pricing page", ts }, ask, ...news];
    if (more) this.emit("chat.items", { id: "bot2", items: news });
    else this.emit("chat.reset", { id: "bot2", items: this.chats.bot2, more: 0 });
    this.set("bot2", { state: "idle", asks: "bot2:1f2e:0", ...(more ? { unread: true } : {}) });
    this.emit("agents", { agents: this.agents, full: true });
  }
  /** One more thing in #app: a step of a turn under way, or a piece of news with its reply. */
  leaderAdds(what: "step" | "reply") {
    const ts = new Date().toISOString();
    const n = ++this.#later;
    const items: ChatItem[] =
      what === "step"
        ? [{ id: `la-t${n}`, kind: "tool", name: "Bash", title: `Look again ${n}`, detail: "true", status: "running", ts }]
        : [{ id: `la-n${n}`, kind: "user", ts, text: `[ADE] Worker “Extra ${n}” (w1aaaaaa, app) finished its turn. Its last reply: Done.` }, { id: `la-r${n}`, kind: "assistant", ts, text: `Extra ${n} is done.\n\nIt has two paragraphs, so it is no line.` }];
    this.chats.bot2 = [...this.chats.bot2, ...items];
    this.emit("chat.items", { id: "bot2", items });
    this.set("bot2", what === "step" ? { state: "working" } : { state: "idle", unread: true });
  }
  /** The link drops; what comes meanwhile the phone hears of only once it is back. */
  newsOutOfReach() {
    this.goOffline();
    this.leaderNews(8, true);
    this.shepherdNews();
    setTimeout(() => this.goOnline(), 1500);
  }
  /** What was last said in #app was taken back. */
  rewound() {
    this.chats.bot2 = [...this.chats.bot2.slice(0, -6), { id: "rw1", kind: "user", text: "Once more", ts: new Date().toISOString() }, { id: "rw2", kind: "assistant", text: "Again, from there.", ts: new Date().toISOString() }];
    this.set("bot2", { unread: true });
  }
  /** The main chat's news, more than a page shows. */
  shepherdNews(n = 8) {
    const items = Array.from({ length: n }, (_, i): ChatItem => ({ id: `sn${i}`, kind: "assistant", ts: new Date(Date.now() + i).toISOString(), text: `${this.name} news ${i}.\n\nIt has two paragraphs.\n\nAnd a third.` }));
    this.chats.bot1 = [...this.chats.bot1, ...items];
    this.set("bot1", { unread: true });
  }
  /** A question of Shepherd's own in the main chat, and a day's news since. */
  mainAsks() {
    this.chats.bot1 = [...this.chats.bot1, { id: "1f2e:1", kind: "assistant", ts: new Date().toISOString(), text: "**Two releases are ready**\n\n**Needs your call: which goes out first?**\n- **Option A** (recommended): The relay\n- **Option B**: The site" }];
    this.shepherdNews();
    this.set("bot1", { asks: "bot1:1f2e:1" });
  }
  #before: ChatItem[] = [];
  /** A main chat whose latest page is nearly all steps: what was said is on the two before it. */
  old3() {
    const steps = Array.from({ length: 30 }, (_, i): ChatItem => ({ id: `s${i}`, kind: "tool", name: "Read", title: `Read file ${i}`, detail: "", status: "done" }));
    this.#before = [{ id: "o1", kind: "user", text: "The first question" }, { id: "o2", kind: "assistant", text: "The first answer" }, { id: "o3", kind: "user", text: "The second question" }];
    this.chats.bot1 = [...steps, { id: "o4", kind: "assistant", text: "The latest answer" }];
    this.emit("chat.reset", { id: "bot1", items: this.chats.bot1, more: 3 });
  }
  goOffline() {
    this.#set({ state: "offline", since: Date.now(), error: "Couldn't reach the relay.", retryAt: Date.now() + 8_000 });
  }

  /** One agent's news, or its end. */
  set(id: string, p: Partial<Agent>) {
    this.#update(id, p);
  }
  #removed?: Agent;
  /** The agent last removed, there again under its id. */
  back() {
    if (!this.#removed) return;
    this.agents.push(this.#removed);
    this.emit("agents", { agents: [this.#removed] });
  }
  remove(id: string) {
    this.#removed = this.#agent(id);
    this.agents = this.agents.filter((a) => a.id !== id);
    this.emit("agent.removed", { id });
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
  /** #app had something looked into: a worker is at it, then its answer came. */
  look(done = false) {
    const q = "How does syncing work?";
    const ts = new Date().toISOString();
    const items = (done
      ? [{ id: "lk3", kind: "user", text: `[ADE] Worker “${q}” (w9look00, app) finished its turn. It looked into “${q}” and the user has its answer:\n\nIt polls every five seconds.\n\n(The user reads this answer as it is. x)`, ts }, { id: "lk4", kind: "assistant", text: "(nothing to report)", ts }]
      : [{ id: "lk1", kind: "user", text: q, ts }, { id: "lk2", kind: "tool", name: "Bash", title: "Look", detail: `ade look "${q}"`, status: "done", result: JSON.stringify({ look: "w9look00-1", question: q }), ts }]) as ChatItem[];
    this.agents = [...this.agents.filter((a) => a.id !== "w9look00-1"), agent({ id: "w9look00-1", title: q, dispatched: true, managed: true, by: "bot2", workProject: "app", project: "app", activityMs: Date.now(), ...(done ? { state: "idle", look: { question: q, done: true } } : { state: "working", step: "Read sync.ts", look: { question: q } }) } as any)];
    this.emit("agents", { agents: this.agents, full: true });
    this.chats.bot2 = [...(this.chats.bot2 ?? []), ...items];
    this.emit("chat.items", { id: "bot2", items });
  }
  /** #app has work from the main chat, and passed some of it on to the release notes. */
  passed() {
    const long = "The login page on test is down again.\n\nThe user chose option A: a lasting fix, stopping before the merge.\n1. Say which address failed.\n2. Answer from the cache meanwhile.\n3. Run the tests.\n4. Report before anything is pushed.";
    const items = [
      { id: "pa1", kind: "user", text: `[From the main chat] [From the main chat] ${long}`, ts: new Date().toISOString() },
      { id: "pa2", kind: "tool", name: "Bash", title: "Pass it on", detail: "/Users/me/.ade/bin/ade thread send bot3 'x'", status: "done", result: JSON.stringify({ thread: "bot3", title: "Release notes", queued: false, passed: "Leave the login fix out of **today's** notes." }), ts: new Date().toISOString() },
      { id: "pa3", kind: "tool", name: "Read", title: "Read auth.ts", detail: "auth.ts", status: "done", ts: new Date().toISOString() },
      { id: "pa4", kind: "assistant", text: "A worker is on it.", ts: new Date().toISOString() },
    ] as ChatItem[];
    this.chats.bot2 = [...(this.chats.bot2 ?? []), ...items];
    this.emit("chat.items", { id: "bot2", items });
  }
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
    calls.update((l) => [...l, { m, p, mac: this.name }]);
    if (this.silent.has(m)) return new Promise<T>(() => {});
    if (this.flaky.delete(m)) throw Object.assign(new Error("timeout"), { kind: "timeout" });
    const id = String(p.id ?? "");
    if (m === "agents.send" && this.late) {
      this.late = false;
      this.emit("chat.items", { id, items: [{ id: "u9", kind: "user", text: String(p.text) }] });
      await new Promise((res) => setTimeout(res, 500));
      throw Object.assign(new Error("timeout"), { kind: "timeout" });
    }
    if (m === "agents.create" && this.startFails) {
      this.startFails = false;
      await new Promise((res) => setTimeout(res, 900));
      throw Object.assign(new Error("The CLI didn't start."), { kind: "failed" });
    }
    if (SLOWED.has(m)) {
      const fails = this.failsNext;
      this.failsNext = false;
      if (this.slowMs) await new Promise((res) => setTimeout(res, this.slowMs));
      if (fails) throw Object.assign(new Error("timeout"), { kind: "timeout" });
    }
    if (m === "chat.open" && this.openMs) await new Promise((res) => setTimeout(res, this.openMs));
    if (m === "projects.list" && this.slow) await new Promise((res) => setTimeout(res, 600));
    if ((m === "agents.send" || m === "agents.queue") && this.loses) {
      this.loses = false;
      await new Promise((res) => setTimeout(res, this.lag));
      throw Object.assign(new Error("timeout"), { kind: "timeout" });
    }
    // What came to it while the app was closed (a test's own word, in the app's storage).
    const since = m === "chat.open" ? await Storage.getItem(`fake:${id}`) : null;
    if (since) this.chats[id] = [...(this.chats[id] ?? []).filter((x) => x.id !== "since"), { id: "since", kind: "user", text: since }];
    const r = ((): unknown => {
      switch (m) {
        case "hello":
          return { connected: true, machines: this.machines };
        case "agents.list":
          return this.agents;
        case "machines.list":
          return this.machines;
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
          if (this.page) return { items: (this.chats[id] ?? []).slice(-this.page), more: Math.max(0, (this.chats[id] ?? []).length - this.page), agent: this.#agent(id) };
          return { items: this.chats[id] ?? [], more: id === "bot1" ? this.#before.length : 0, agent: this.#agent(id) };
        case "chat.page": {
          if (this.page) {
            const l = this.chats[id] ?? [];
            const to = Math.max(0, l.findIndex((x) => x.id === p.before));
            return { items: l.slice(Math.max(0, to - this.page), to), more: Math.max(0, to - this.page) };
          }
          // Two at a time, those right before the one named.
          const all = [...this.#before, ...(this.chats[id] ?? [])];
          const end = id === "bot1" ? Math.max(0, all.findIndex((x) => x.id === p.before)) : 0;
          return { items: all.slice(Math.max(0, end - 2), end), more: Math.max(0, end - 2) };
        }
        case "chat.close":
        case "agents.seen":
        case "agents.interrupt":
        case "agents.stop":
          return null;
        case "agents.resume":
          setTimeout(() => this.#update(id, { state: "idle" }), 300);
          return null;
        case "agents.discard": {
          const gone = this.agents.some((a) => a.id === id && a.blank);
          if (gone) this.agents = this.agents.filter((a) => a.id !== id);
          return { discarded: gone };
        }
        case "agents.send": {
          // The CLI's own command: no row of the chat, and its model is the one named.
          const model = /^\/model (\S+)$/.exec(String(p.text))?.[1];
          if (model) {
            setTimeout(() => this.#update(id, { modelChoice: { id: model, label: model } }), 30);
            return null;
          }
          this.#update(id, { blank: undefined });
          const items: ChatItem[] = [{ id: `u${Date.now()}`, kind: "user", text: String(p.text) }];
          // Kept: the chat opened again has it.
          this.chats[id] = [...(this.chats[id] ?? []), ...items];
          if (this.resets) {
            this.resets = false;
            setTimeout(() => this.emit("chat.reset", { id, items: this.chats[id], more: 0 }), 20);
            return null;
          }
          setTimeout(() => {
            this.emit("chat.items", { id, items });
            this.stream(id);
          }, 20);
          return null;
        }
        case "agents.queue": {
          const key = `q${++this.#queued}`;
          setTimeout(() => this.#agent(id) && this.#update(id, { queued: [...(this.#agent(id).queued ?? []), { key, text: String(p.text), images: [], ms: Date.now() }] }), 80);
          return { key };
        }
        case "agents.setMode":
        case "agents.setEffort":
          // (A Mac from before these refuses them.)
          if (this.old) throw Object.assign(new Error(`A phone can't use ${m}.`), { kind: "phone_refused" });
          setTimeout(() => this.#update(id, m === "agents.setMode" ? { modeLabel: String(p.mode) } : { effort: String(p.effort) }), 30);
          return m === "agents.setMode" ? { mode: p.mode } : { effort: p.effort };
        case "agents.unqueue":
        case "agents.sendQueued":
          setTimeout(() => this.#update(id, { queued: (this.#agent(id).queued ?? []).filter((q) => q.key !== p.key) }), 10);
          return null;
        case "agents.unread":
          setTimeout(() => this.#update(id, { unread: true }), 10);
          return null;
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
          for (const a of this.agents.filter((x) => x.asks === p.key && p.read)) this.#update(a.id, { asks: undefined });
          setTimeout(() => this.emit("inbox.decisions", { read: this.decisions }), 10);
          return this.decisions;
        case "agents.keys": {
          const card = this.#agent(id).prompt;
          if (card?.submit && p.option !== card.submit.label) {
            setTimeout(() => this.#update(id, { prompt: { ...card, options: card.options.map((o) => (o.label === p.option ? { ...o, checked: !o.checked } : o)) } }), 150);
            return null;
          }
          // (One with an id stays up until the next comes in its place: asksAgain.)
          if (card?.id) return null;
          setTimeout(() => this.#update(id, { state: "working", prompt: null, statusMsg: undefined }), 20);
          return null;
        }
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
          if (this.leaves) setTimeout(() => this.goOffline(), 50);
          this.leaves = false;
          return this.name === "Laptop" && !p.machine ? [{ path: "/Users/me/src/cache", name: "cache" }] : (p.machine === "buildbox" || p.machine === "bb") ? [{ path: "/home/ade/parser", name: "parser" }] : [
            { path: "/Users/me/src/app", name: "app" },
            { path: "/Users/me/src/site", name: "site" },
          ];
        case "providers.models":
          return (p.machine === "buildbox" || p.machine === "bb")
            ? { codex: { models: [{ id: "gpt-5.5-codex", label: "GPT-5.5 Codex", efforts: ["low", "medium", "high"] }] } }
            : { claude: { models: [{ id: "opus", label: "Opus" }, { id: "sonnet", label: "Sonnet" }] }, codex: { models: [{ id: "gpt-5.5-codex", label: "GPT-5.5 Codex", efforts: ["low", "high"] }] }, agy: { models: [{ id: "gemini-4-carbon", label: "Gemini Carbon", efforts: ["low", "medium", "high"] }, { id: "gemini-pro-orchestrator", label: "Orchestrator (Carbon)" }], default: "gemini-4-carbon" } };
        case "providers.modes":
          // (buildbox's core is from before Antigravity: it doesn't name it.)
          return {
            claude: { label: "Permissions", options: [{ id: "plan", label: "Plan" }, { id: "auto", label: "Auto" }, { id: "acceptEdits", label: "Accept edits" }, { id: "bypassPermissions", label: "Bypass permissions" }] },
            codex: { label: "Access", options: [{ id: "read-only", label: "Read Only" }, { id: "on-request", label: "Ask for approval" }, { id: "approve-for-me", label: "Approve for me" }, { id: "full-access", label: "Full Access" }] },
            pi: { label: "Thinking", options: [{ id: "off", label: "Thinking off" }, { id: "low", label: "Low" }, { id: "high", label: "High" }] }, ...((p.machine === "buildbox" || p.machine === "bb") ? {} : { agy: { label: "Mode", options: [{ id: "default", label: "Request review" }, { id: "auto", label: "Auto" }] } }) };
        case "providers.efforts":
          return { claude: [{ id: "low", label: "Low" }, { id: "medium", label: "Medium" }, { id: "high", label: "High" }, { id: "xhigh", label: "Extra High" }, { id: "max", label: "Max" }] };
      }
      throw Object.assign(new Error(`unknown method ${m}`), { kind: "unknown_method" });
    })();
    await new Promise((res) => setTimeout(res, 5));
    return r as T;
  }
}

export let mac: FakeMac | null = null;
export const pairedWith = signal<string | null>(null);

export const slowPairing = { on: false, fails: false };
/** The fake network side; `paired`: start with a Mac already paired; `two`: with Laptop too. */
export const vaultHas = signal<string>("none");
/** A busy day: Shepherd's threads with workers of theirs, a swarm, and the user's own agents in several projects. */
let crowded = false;
function crowd(): Agent[] {
  const h = 3_600_000;
  const worker = (a: Partial<Agent> & Pick<Agent, "id" | "title">) => agent({ dispatched: true, by: "bot2", workProject: "app", ...a });
  return [
    agent({ id: "bot1", title: "Shepherd", role: "bot", thread: { kind: "general" }, cwd: "/Users/me/.ade/bot", project: "bot", unread: true, activityMs: now - 4 * 60_000, lastText: "The login fix is merged. The parser port needs a word from you: keep the old anchors, or drop them?" }),
    agent({ id: "bot2", title: "app", role: "bot", thread: { kind: "project", project: "app" }, state: "working", activityMs: now - 20_000, lastText: "Three workers are on the release." }),
    agent({ id: "bot3", title: "website", role: "bot", thread: { kind: "project", project: "website" }, activityMs: now - 2 * h, lastText: "The new pricing page is live." }),
    agent({ id: "bot4", title: "Release notes", role: "bot", thread: { kind: "custom" }, unread: true, activityMs: now - 3 * h, lastText: "Draft for 0.18.135 is ready to read." }),
    worker({ id: "w1", title: "Rebuild the archive", state: "blocked", prompt: PROMPT, activityMs: now - 60_000 }),
    worker({ id: "w2", title: "Flaky login tests", state: "working", step: "Running npm test", unread: true, workingSinceMs: now - 8 * 60_000 }),
    worker({ id: "buildbox:w3", title: "Port the parser", machine: "buildbox", provider: "codex", providerLabel: "Codex", state: "working", activity: "Reading the lexer", workingSinceMs: now - 3 * 60_000 }),
    worker({ id: "w4", title: "Fix the login form", unread: true, lastText: "Fixed in `login.tsx`, with a test.", activityMs: now - h }),
    worker({ id: "w5", title: "Pricing page", workProject: "website", by: "bot3", project: "website", cwd: "/Users/me/src/website", lastText: "Deployed.", activityMs: now - 2 * h }),
    worker({ id: "w6", title: "Compare three note apps", scratch: true, workProject: undefined, by: "bot1", project: "scratch", lastText: "Bear, Obsidian and Notes, side by side.", activityMs: now - 5 * h }),
    agent({ id: "a1", title: "Ship relay 1.4", project: "relay", provider: "codex", providerLabel: "Codex", state: "blocked", prompt: { question: "Which region first?", options: [{ label: "Europe", keys: ["1"] }, { label: "US", keys: ["2"] }] }, activityMs: now - 90_000 }),
    agent({ id: "a2", title: "Search the docs", state: "working", step: "Editing src/index.ts", queued: [{ key: "q7", text: "Then add a test", images: [], ms: now - 30_000 }], workingSinceMs: now - 6 * 60_000, swarm: { id: "sw1", name: "coordinator" } }),
    agent({ id: "a3", title: "Index builder", state: "working", activity: "Writing", workingSinceMs: now - 5 * 60_000, swarm: { id: "sw1", name: "indexer" } }),
    agent({ id: "a4", title: "Settings redesign", model: "opus", modeLabel: "Accept edits", effort: "high", unread: true, lastText: "Grouped the settings by use.", activityMs: now - 40 * 60_000 }),
    agent({ id: "buildbox:a5", title: "Nightly benchmarks", machine: "buildbox", project: "relay", provider: "pi", providerLabel: "Pi", lastText: "All 40 runs passed.", activityMs: now - 4 * h }),
    agent({ id: "a6", title: "Landing page copy", project: "website", lastText: "Rewrote the hero in two versions.", pinned: true, activityMs: now - 26 * h }),
    agent({ id: "a7", title: "Old import script", lastText: "Done.", activityMs: now - 12 * 24 * h }),
    agent({ id: "a8", title: "Try the new linter", lastText: "It finds 14 things.", activityMs: now - 20 * 24 * h }),
  ];
}

/** A long turn's steps: over for a4, under way for a2. */
const minute = (m: number, s = 0) => new Date(Date.UTC(2026, 11, 29, 9, m, s)).toISOString();
const STEPS: ChatItem[] = [
  { id: "s1", kind: "thinking", text: "The settings are in one long list. I'll look at how they are **used** first.\n\nThen group them.", ts: minute(0) },
  { id: "s2", kind: "tool", name: "Read", title: "Read src/settings.tsx", detail: "src/settings.tsx", status: "done", result: "export function Settings() {}", ts: minute(0, 8) },
  { id: "s3", kind: "tool", name: "Grep", title: "Searched for useSetting", status: "done", ts: minute(0, 20) },
  { id: "s4", kind: "tool", name: "Edit", title: "Edited src/settings.tsx", detail: "src/settings.tsx", diff: "+ <Group title=\"Agents\">", status: "done", ts: minute(0, 41) },
  { id: "s5", kind: "tool", name: "Bash", title: "npm test", detail: "npm test", status: "error", result: "1 failed", ts: minute(1, 2) },
  { id: "s6", kind: "tool", name: "Bash", title: "npm test -- settings", detail: "npm test -- settings", status: "done", ts: minute(1, 30) },
];
const CROWD_CHATS: Record<string, ChatItem[]> = {
  // What was said between steps, kept only as a summary.
  a7: [
    { id: "u1", kind: "user", text: "Does the import still run?" },
    STEPS[1], STEPS[2],
    { id: "n1", kind: "assistant", summary: true, text: "It stops on empty rows; I'm skipping those." },
    STEPS[3], STEPS[5],
    { id: "r1", kind: "assistant", text: "Done." },
  ],
  a4: [
    { id: "u1", kind: "user", text: "Group the settings by what they are for" },
    ...STEPS,
    { id: "r1", kind: "assistant", text: "Grouped the settings by use: **Agents**, **Phone** and **Appearance**. One test needed its old label changed." },
    { id: "u2", kind: "user", text: "Is the search still working?" },
    { id: "s7", kind: "thinking", text: "The search reads the labels, which I kept." },
    { id: "r2", kind: "assistant", text: "Yes. It reads the labels, and those are the same." },
  ],
  // A reply with everything in it: code, a table, links; pictures sent without a word.
  a6: [
    { id: "u1", kind: "user", text: "", images: 2 },
    { id: "u2", kind: "user", text: "Make the hero shorter. What changed in speed?" },
    { id: "e1", kind: "tool", name: "Edit", title: "Edited src/hero.tsx", detail: "src/hero.tsx", diff: "@@ -1,3 +1,3 @@\n export function Hero() {\n-  return <h1>Everything your agents do, in one place</h1>;\n+  return <h1>Your agents, together</h1>;\n }", status: "done" },
    { id: "r1", kind: "assistant", ts: minute(12), text: "Shorter now, in [hero.tsx](/Users/me/src/website/src/hero.tsx). The [guide](https://example.com/guide) has the rest.\n\n| Page | Before | Now |\n|---|---:|---:|\n| Home | 840 ms | 120 ms |\n| Pricing | 410 ms | 95 ms |\n\n```ts\nconst hero = await load(\"hero\");\nrender(hero.title);\n```\n\nWant the same for **Pricing**?" },
  ],
  a2: [{ id: "u1", kind: "user", text: "Index the docs for search" }, ...STEPS.slice(0, 5), { ...STEPS[5], status: "running" } as ChatItem],
};

export function installFakeMac(o: { paired: boolean; two?: boolean; crowded?: boolean }) {
  crowded = !!o.crowded;
  const names = (l: readonly MacRecord[]) => l.map((r) => r.name).join("+") || "none";
  void vault.save(o.two ? [RECORD, LAPTOP] : o.paired ? [RECORD] : []);
  vaultHas.set(names(vault.current()));
  setVault({
    load: () => vault.load(),
    save: async (l) => {
      await vault.save(l);
      vaultHas.set(names(l));
    },
  });
  setConnector({
    async pair(link, deviceName) {
      const l = decodeLink(link);
      await new Promise((r) => setTimeout(r, slowPairing.on ? 1500 : 20));
      if (slowPairing.fails) {
        slowPairing.fails = false;
        throw Object.assign(new Error("The relay is busy."), { kind: "relay_busy" });
      }
      if (l.pt === "used") throw Object.assign(new Error("This link was already used. Show a new QR code on your Mac."), { kind: "link_used" });
      pairedWith.set(`${l.name} as ${deviceName}`);
      mac = new FakeMac(l.name);
      return { record: { ...RECORD, name: l.name, sid: l.sid, dk: l.dk, relay: l.relay }, link: mac };
    },
    connect(record) {
      const m = new FakeMac(record.name);
      mac ??= m;
      return m;
    },
  });
}

/** A pairing link in the real format: what the Mac's QR code holds. */
export function makeLink(o: { name?: string; pt?: string; exp?: number } = {}) {
  const json = JSON.stringify({ v: 1, name: o.name ?? "Studio", sid: "S".repeat(43), dk: "A".repeat(43), relay: { endpoint: "relay.example.net:7440", useTls: false }, pt: o.pt ?? "pt-123", ct: "ct-456", exp: o.exp ?? Date.now() + 300_000 });
  return "ade://pair#" + btoa(json).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
