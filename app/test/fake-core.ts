// A scripted core for the app's tests: this Mac ("Studio") and one paired machine ("buildbox")
// with namespaced agents, playing the hub's methods and events in process (no core runs). A
// harness installs it before it imports the app, then drives it with its own buttons ("Play …").
import { signal } from "nsh";
import { core, type Agent, type AlmaSettings, type ChatItem, type Machine, type PhoneSettings, type Swarm, type SwarmPost } from "../src/lib/core";

const NO_CAPS = { reveal: false, openIn: false, pickers: false, clipboard: false };
const ALL_CAPS = { reveal: true, openIn: true, pickers: true, clipboard: true };
const now = Date.now();

export const LOCAL: Machine = { slug: "local", name: "Studio", state: "local", caps: ALL_CAPS };
export const BUILDBOX: Machine = {
  slug: "buildbox",
  name: "buildbox",
  state: "online",
  since: now - 60_000,
  lastSeenMs: now,
  rttMs: 42,
  os: "Linux",
  arch: "x86_64",
  core: "0.16.81",
  hc: "0.1.23",
  hcConnected: true,
  fingerprint: "sha256:9c1e5a7b",
  deviceFingerprint: "sha256:41ab09ee",
  device: "d_7f3a01bc",
  relay: { endpoint: "relay.example.net:7440", useTls: false },
  caps: NO_CAPS,
};

const agent = (a: Partial<Agent> & Pick<Agent, "id" | "title">): Agent => ({
  terminal: "t1",
  provider: "claude",
  providerLabel: "Claude Code",
  cwd: "/home/ade/app",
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

/** The same folder on both machines: two workspaces, two groups. */
export const AGENTS: Agent[] = [
  agent({ id: "a1", title: "Fix the login form", effort: "max" }),
  agent({ id: "buildbox:b1", title: "Port the parser", machine: "buildbox", terminal: "buildbox/t3", activityMs: now - 30_000 }),
  agent({ id: "buildbox:s1", title: "Remote shell", machine: "buildbox", provider: "shell", providerLabel: "Terminal", terminal: "buildbox/t4", activityMs: now - 90_000 }),
];

const CHATS: Record<string, ChatItem[]> = {
  a1: [{ id: "u1", kind: "user", text: "Fix the login form" }],
  // The hub hasn't fetched this image from buildbox yet: "" until a later chat.items fills it in.
  "buildbox:b1": [
    { id: "u1", kind: "user", text: "Here is the trace", images: 1, imagePaths: [""] },
    { id: "r1", kind: "assistant", text: "Looking at it. The dev server is at [http://localhost:5173](http://localhost:5173); the docs at [example.com](https://example.com/docs)." },
  ],
};

/** buildbox's README: the Files pane shows a Markdown file as it reads. */
export const README = [
  "# Parser",
  "",
  "Reads the **source** and hands [the lexer](src/parse.ts) its text.",
  "",
  "> [!NOTE]",
  "> Runs on buildbox only.",
  "",
  "| Step | Time |",
  "| --- | ---: |",
  "| lex | 12 ms |",
  "| parse | 30 ms |",
  "",
  "- [x] tokens",
  "- [ ] errors",
  "",
  "---",
  "",
  "```ts",
  "parse(\"1 + 2\");",
  "```",
  "",
].join("\n");

/** Each machine's folders (New Agent's Browse… and its path field). */
const DIRS: Record<string, string[]> = {
  "/home/ade": ["app", "notes", "tools"],
  "/home/ade/app": ["src", "test"],
  "/home/ade/app/src": [],
  "/home/ade/app/test": [],
  "/home/ade/notes": [],
  "/home/ade/tools": [],
};

const fail = (kind: string, message = kind) => Object.assign(new Error(message), { kind });

export const state = {
  machines: [LOCAL, BUILDBOX] as Machine[],
  /** buildbox with no agent CLI installed. */
  bareBuildbox: false,
  /** Machines removed while out of reach (the hub's pending-revokes.json). */
  revokes: [] as { slug: string; name: string; device: string; command: string; atMs: number }[],
  agents: AGENTS.map((a) => ({ ...a })),
  worktrees: [] as any[],
  /** Each project's section of the notes (projects.notes). */
  projectNotes: { app: "- **Purpose:** the web app\n- **Decisions:**\n  - Films with several languages: the original first, then Mandarin." } as Record<string, string>,
  /** The projects' instructions (projects.rules). */
  rules: { app: { text: "Branch from dev." } } as Record<string, { text: string; suggested?: { id: string; text: string; ms: number }[] }>,
  /** The browser pane: what listens where each agent runs, the port here its pages come through
   * (a real server's, in the native host), and what the core says instead. */
  ports: {} as Record<string, { port: number; command?: string; folder?: string; project?: true }[]>,
  webPort: 54021,
  /** How long `web.open` takes, in ms. */
  slowWeb: 0,
  webTaken: [] as number[],
  webRefuse: "",
  /** The architecture pane: each agent's map as the core gives it (none: no map). */
  arch: {} as Record<string, any>,
  archFails: "",
  /** What Settings saved (prefs.set). */
  prefs: {} as Record<string, unknown>,
  /** Settings ▸ Phone, as phone.get gives it: off, nothing paired. */
  macs: { enabled: false, state: "off", relay: null, hasToken: false, devices: [] } as any,
  phone: {
    enabled: false,
    relay: null,
    hasToken: false,
    state: "off",
    fingerprint: "sha256:5e1f00aa",
    suggestedRelay: { endpoint: "relay.example.net:7440", useTls: false },
    devices: [],
    push: { on: false, phones: 0 },
  } as PhoneSettings,
  /** Settings ▸ Phone ▸ Alma app, as alma.get gives it. */
  alma: { enabled: false, way: "direct", port: 7450, address: "192.168.1.20", addresses: ["192.168.1.20"], hasKey: false, suggestedRelay: "http://relay.example.net:7440", state: "off", phones: 0 } as AlmaSettings,
  almaCodes: 1,
  /** Calls made to fail with the core's error kind (`timeout`, `machine_offline`, …), by method. */
  projects: [{ path: "/home/ade/app", name: "app" }],
  /** How long a map takes to read, ms. */
  archSlow: 0,
  fail: {} as Record<string, string>,
  /** The id each sent message's row gets, as Antigravity gives a conversation's first one. */
  rowId: undefined as string | undefined,
  /** The machine drops 500 ms after the next folder check is answered (fs.isDir). */
  offlineAfterCheck: false,
  /** The swarms and their boards (test/SwarmHarness.tsx fills them). */
  swarms: [] as Swarm[],
  /** Every swarm call takes this long. */
  slowSwarm: 0,
  /** This many of the next starts happen, and get no answer. */
  loseStarts: 0,
  /** This many of the next posts get no answer. */
  losePosts: 0,
  /** Reading a board fails. */
  loseBoards: false,
  boards: {} as Record<string, SwarmPost[]>,
  chats: CHATS,
  /** Shepherd's nightly dream, as dream.get gives it. */
  /** The architecture pages the core kept, by workspace. */
  archKept: {} as Record<string, any>,
  routines: [] as any[],
  days: [] as any[],
  memory: [] as any[],
  held: undefined as unknown,
  dream: { enabled: true, time: "03:00" } as { enabled: boolean; time: string; last?: any; running?: boolean },
};
/** Every call the app made, newest last (harnesses show the names, tests read them). */
export const calls = signal<Array<{ m: string; p: any }>>([]);
export const callNames = () => calls().map((c) => c.m);
export const emit = (ev: string, d: unknown) => (core as any).emit(ev, d);
let streams = 0;

/** As the hub answers a call routed to buildbox (its agent's id, or `machine`) while it is away. */
function away(p: any): boolean {
  const slug = typeof p?.id === "string" && p.id.includes(":") ? p.id.split(":")[0] : p?.machine;
  if (!slug || slug === "local") return false;
  const m = state.machines.find((x) => x.slug === slug);
  return !!m && m.state !== "online";
}

async function handle(m: string, p: any): Promise<unknown> {
  if (state.fail[m]) throw fail(state.fail[m], `${m} failed`);
  if (away(p) && !m.startsWith("machines.")) throw fail("machine_offline", "The machine is offline");
  if (state.slowWeb && m === "web.open") await new Promise((r) => setTimeout(r, state.slowWeb));
  if (state.slowSwarm && m.startsWith("swarm.")) await new Promise((r) => setTimeout(r, state.slowSwarm));
  switch (m) {
    case "hello":
      return { connected: true, hc: "0.1.23", logs: "/work/.ade/logs/core.log", machines: state.machines, pendingRevokes: state.revokes };
    case "hc.install":
      // As the real one: herdr-core installed, then the core connects to it.
      setTimeout(() => emit("connection", { connected: true, version: "0.1.23" }), 50);
      return { version: "0.1.23", installed: true };
    case "machines.dismissRevoke":
      state.revokes = state.revokes.filter((r) => r.device !== p.device);
      emit("machines", { machines: state.machines, pendingRevokes: state.revokes });
      return state.revokes;
    case "agents.list":
      return state.agents;
    case "machines.list":
      return state.machines;
    case "machines.parse":
      if (p.link === "ade://pair#lab" || p.link === "ade://pair#used")
        return { name: "lab", relay: { endpoint: "relay.example.net:7440", useTls: false }, fingerprint: "sha256:77d0c3aa", expMs: now + 300_000 };
      if (p.link === "ade://pair#old") throw fail("link_expired", "The link has expired");
      throw fail("link_invalid", "Not a pairing link");
    case "machines.pair": {
      if (p.link === "ade://pair#used") throw fail("link_used", "The link was already used");
      const lab: Machine = { ...BUILDBOX, slug: "lab", name: "lab", fingerprint: "sha256:77d0c3aa", deviceFingerprint: "sha256:0b0e1f22", device: "d_0b0e1f22" };
      setMachines([...state.machines, lab]);
      return lab;
    }
    case "machines.remove": {
      // As if the machine were out of reach: a tombstone, until it is.
      setMachines(state.machines.map((x) => (x.slug === p.slug ? { ...x, state: "removing" as const } : x)));
      return { removed: true, pending: true };
    }
    case "machines.reconnect":
      return null;
    case "machines.rename": {
      setMachines(state.machines.map((x) => (x.slug === p.slug ? { ...x, name: p.name } : x)));
      return state.machines.find((x) => x.slug === p.slug);
    }
    case "phone.get":
      return state.phone;
    case "fs.chooseFiles":
      return { paths: ["/Users/me/Downloads/push.p12"] };
    case "phone.push": {
      if (p.test) return { sent: state.phone.push?.phones ?? 0 };
      if (!p.remove && p.password !== "right") throw fail("bad_request", "The password doesn't open this file.");
      setPhone({ ...state.phone, push: p.remove ? { on: false, phones: 1 } : { on: true, app: "com.example.shepherd", expiresMs: Date.UTC(2027, 11, 1), phones: 1 } });
      return state.phone;
    }
    case "phone.set": {
      const ph = { ...state.phone };
      if (p.endpoint !== undefined) {
        if (!/^[\w.-]+:\d+$/.test(p.endpoint)) throw fail("bad_request", "The relay's address is host:port, as in relay.example.net:7440.");
        ph.relay = { endpoint: p.endpoint, useTls: ph.relay?.useTls ?? false };
      }
      if (p.useTls !== undefined && ph.relay) ph.relay = { ...ph.relay, useTls: !!p.useTls };
      if (typeof p.token === "string" && p.token) ph.hasToken = true;
      if (p.enabled !== undefined) {
        if (p.enabled && (!ph.relay || !ph.hasToken)) throw fail("phone_setup", "Enter the relay's address and its operator token first.");
        ph.enabled = !!p.enabled;
        ph.state = ph.enabled ? "connected" : "off";
      }
      setPhone(ph);
      return state.phone;
    }
    case "macs.get":
      return state.macs;
    case "macs.set": {
      const m = { ...state.macs };
      if (p.endpoint) m.relay = { endpoint: p.endpoint, useTls: false };
      if (p.token) m.hasToken = true;
      if (p.enabled && (!m.relay || !m.hasToken)) throw fail("macs_setup", "Enter the relay's address and its operator token first.");
      if (p.enabled !== undefined) (m.enabled = p.enabled), (m.state = p.enabled ? "connected" : "off");
      state.macs = m;
      return m;
    }
    case "macs.pair":
      return { link: "ade://pair#mac-test", fingerprint: "sha256:77aa10bc", expMs: Date.now() + 300_000, name: "Studio" };
    case "macs.remove":
      state.macs = { ...state.macs, devices: state.macs.devices.filter((d: any) => d.id !== p.id) };
      return { removed: true };
    case "alma.get":
      return state.alma;
    case "alma.set": {
      const { key, ...rest } = p;
      const a: AlmaSettings = { ...state.alma, ...rest, hasKey: key === undefined ? state.alma.hasKey : !!key, ownKey: key === undefined ? state.alma.ownKey : !!key };
      if (a.relay) delete a.suggestedRelay;
      if (a.port < 1024) throw fail("bad_request", "The port is a number from 1024 to 65535.");
      if (a.enabled && a.way === "relay" && !a.relay) throw fail("bad_request", "Enter the relay's address first.");
      state.alma = { ...a, state: a.enabled ? "online" : "off" };
      emit("alma", state.alma);
      return state.alma;
    }
    case "alma.pair":
      return { link: `alma://connect?code=${state.almaCodes}`, png: QR_PNG, svg: "<svg/>" };
    case "alma.reset":
      state.almaCodes++;
      return state.alma;
    case "phone.pair":
      if (!state.phone.enabled) throw fail("phone_off", "Turn on Phone access first.");
      return { link: "ade://pair#phone-test", png: QR_PNG, svg: "<svg/>", fingerprint: "sha256:5e1f00aa", expMs: Date.now() + 300_000, name: "Studio" };
    case "phone.remove":
      setPhone({ ...state.phone, devices: state.phone.devices.filter((d) => d.id !== p.id) });
      return { removed: true };
    case "chat.open":
      return { items: CHATS[p.id] ?? [], more: 0, agent: state.agents.find((a) => a.id === p.id) };
    // A long conversation for a1: 39 earlier messages the chat doesn't hold, then its own.
    case "chat.users": {
      const held = (CHATS[p.id] ?? []).filter((it) => it.kind === "user").map((it) => ({ id: it.id, text: it.kind === "user" ? it.text : "" }));
      const earlier = p.id === "a1" ? Array.from({ length: 39 }, (_, i) => ({ id: `old${i + 1}`, text: `Earlier message ${i + 1}` })) : [];
      return { users: [...earlier, ...held].map((u, i) => ({ ...u, n: i + 1 })) };
    }
    case "term.attach":
      return { stream: p.id.includes(":") ? `${p.id.split(":")[0]}:${++streams}` : String(++streams) };
    case "agents.put":
      return { path: `/Users/me/.ade/files/${p.name}` };
    case "agents.putChunk":
      return p.final ? { path: `/home/ade/.ade/files/${p.id.split(":")[1]}/${p.name}` } : { ok: true };
    case "chat.markdown":
      return { markdown: "## You\n\nHere is the trace", chars: 26 };
    case "projects.rules":
      return state.rules;
    case "projects.setRules":
      if (play.slowRules) await new Promise((r) => setTimeout(r, play.slowRules));
      if (play.failRules) throw new Error("The disk is full.");
      return (state.rules = { ...state.rules, [p.project]: { ...state.rules[p.project], text: p.text } });
    case "projects.notes":
      if (play.failNotes) throw new Error("EACCES");
      return { project: p.project, text: state.projectNotes[p.project] ?? "" };
    case "projects.answerRule": {
      const r = state.rules[p.project];
      const s = r?.suggested?.find((x: any) => x.id === p.id);
      if (p.note && s) state.projectNotes[p.project] = [state.projectNotes[p.project], `- ${s.text}`].filter(Boolean).join("\n");
      return (state.rules = { ...state.rules, [p.project]: { text: p.add && s ? [r.text, s.text].filter(Boolean).join("\n") : r.text, suggested: (r?.suggested ?? []).filter((x: any) => x.id !== p.id) } });
    }
    case "projects.list":
      return state.projects;
    case "projects.recent":
      return p.machine === "buildbox" ? [{ path: "/home/ade/tools", name: "tools", provider: "codex", lastUsed: now }] : [];
    case "fs.isDir": {
      const path = String(p.path ?? "").replace(/^~(?=\/|$)/, "/home/ade").replace(/\/$/, "");
      // "Play offline after check": the machine drops once a folder check has been answered.
      if (state.offlineAfterCheck) {
        state.offlineAfterCheck = false;
        setTimeout(() => play.offline(), 500);
      }
      return { path, ok: path in DIRS };
    }
    case "fs.listDirs": {
      const path = String(p.path ?? "~").replace(/^~(?=\/|$)/, "/home/ade").replace(/\/$/, "") || "/home/ade";
      if (!(path in DIRS)) throw fail("not_found", "No such folder");
      return { path, dirs: DIRS[path], truncated: false };
    }
    case "fs.fonts":
      return ["Menlo", "JetBrains Mono"];
    case "fs.apps":
      return { editors: ["Zed"], terminals: ["Terminal"] };
    case "providers.modes":
      return { claude: { label: "Permissions", options: [{ id: "plan", label: "Plan" }, { id: "acceptEdits", label: "Accept edits" }] }, agy: { label: "Mode", options: [{ id: "default", label: "Request review" }, { id: "plan", label: "Plan" }, { id: "auto", label: "Auto" }, { id: "accept-edits", label: "Accept edits" }, { id: "always-proceed", label: "Always proceed" }] } };
    case "agents.create": {
      if ((state as any).slowCreate) await new Promise((r) => setTimeout(r, (state as any).slowCreate));
      // With a first message: starting, the message waiting for the CLI (see play.firstSent).
      const a = agent({ id: p.machine ? `${p.machine}:n${state.agents.length}` : `n${state.agents.length}`, title: p.prompt || "New agent", cwd: p.cwd, machine: p.machine ?? "local", items: 0, ...(p.prompt ? { state: "starting" as const, firstText: p.prompt, firstWaiting: true } : { blank: true }) });
      state.agents.push(a);
      return a;
    }
    // As the core does: the session's CLI and folder from its transcript (here: Codex in /work/app).
    case "sessions.resume": {
      if (!String(p.sessionId).startsWith("01a2807a")) throw fail("not_found", `No session ${p.sessionId} on this machine.`);
      const a = agent({ id: p.machine ? `${p.machine}:r${state.agents.length}` : `r${state.agents.length}`, title: "Resumed session", provider: "codex", providerLabel: "Codex", cwd: p.cwd ?? "/work/app", machine: p.machine ?? "local" } as any);
      state.agents.push(a);
      return a;
    }
    // As the core does: a snapshot of the files, the CLI, then its transcript has the message.
    case "agents.send": {
      await new Promise((r) => setTimeout(r, 500));
      // A message the CLI never gets.
      if (String(p.text).includes("[lost]")) throw new Error("The terminal went away.");
      state.agents = state.agents.map((x) => (x.id === p.id && x.blank ? { ...x, blank: undefined } : x));
      const picked = /^\/model (\S+)$/.exec(String(p.text))?.[1];
      if (picked && state.agents.find((x) => x.id === p.id)?.provider === "agy") play.patch(p.id, { modelChoice: { id: picked, label: picked } });
      if (!String(p.text).startsWith("/")) {
        // A snoozed agent wakes: its CLI resumed, the message given it once ready.
        state.agents = state.agents.map((x) => (x.id === p.id ? { ...x, state: "working" as const, turn: x.turn + 1, asleep: undefined } : x));
        emit("agents", { agents: state.agents, full: true });
        const row = { id: p.id, items: [{ id: state.rowId ?? `sent-${calls().length}`, kind: "user", text: p.text, ts: new Date().toISOString() }] };
        // The CLI has it, in its own queue: written down only once its step ends ("Play write held").
        if (String(p.text).includes("[held]")) state.held = row;
        else emit("chat.items", row);
      }
      return { sent: true };
    }
    case "agents.unqueue": {
      const q = state.agents.find((x) => x.id === p.id)?.queued?.find((x) => x.key === p.key) ?? null;
      state.agents = state.agents.map((x) => (x.id === p.id ? { ...x, queued: x.queued?.filter((y) => y.key !== p.key) } : x));
      emit("agents", { agents: state.agents, full: true });
      return q;
    }
    // Each slow as the core's are, with an update meanwhile that still has the old state.
    case "agents.archive":
      emit("agents", { agents: state.agents, full: true });
      await new Promise((r) => setTimeout(r, 400));
      state.agents = state.agents.filter((x) => x.id !== p.id);
      emit("agents", { agents: state.agents, full: true });
      return { archived: true };
    // Left with no message: gone, with no archive entry; one written to stays.
    case "agents.discard": {
      const gone = state.agents.some((x) => x.id === p.id && x.blank);
      if (gone) state.agents = state.agents.filter((x) => x.id !== p.id);
      emit("agents", { agents: state.agents, full: true });
      return { discarded: gone };
    }
    // Stopped: its CLI sleeps (the sidebar's leaf), and resumes on the next send.
    case "agents.stop":
      state.agents = state.agents.map((x) => (x.id === p.id ? { ...x, state: "ended" } : x));
      emit("agents", { agents: state.agents, full: true });
      return { stopped: true };
    case "agents.setMode":
      emit("agents", { agents: state.agents, full: true });
      await new Promise((r) => setTimeout(r, 600));
      state.agents = state.agents.map((x) => (x.id === p.id ? { ...x, modeLabel: p.mode } : x));
      emit("agents", { agents: state.agents, full: true });
      return { mode: p.mode };
    case "agents.pin":
      emit("agents", { agents: state.agents, full: true });
      await new Promise((r) => setTimeout(r, 400));
      state.agents = state.agents.map((x) => (x.id === p.id ? { ...x, pinned: p.pinned || undefined } : x));
      emit("agents", { agents: state.agents, full: true });
      return { pinned: p.pinned };
    case "agents.queue": {
      const key = `q${calls().length}`;
      if (p.id === "bot-app") {
        state.agents = state.agents.map((x) => (x.id === p.id ? { ...x, queued: [...(x.queued ?? []), { key, text: p.text, images: [], ms: Date.now() }] } : x));
        emit("agents", { agents: state.agents, full: true });
      }
      return { key };
    }
    // Handing an agent over to Shepherd, and taking it back.
    case "agents.managed":
      return [...((state as any).managed ?? [])];
    case "agents.handOver": {
      const st = state as any;
      st.managed = [...new Set([...(st.managed ?? []), p.id])];
      emit("managed", { ids: st.managed });
      return { managed: true, project: "app" };
    }
    case "agents.release": {
      const st = state as any;
      st.managed = (st.managed ?? []).filter((x: string) => x !== p.id);
      emit("managed", { ids: st.managed });
      return { managed: false };
    }
    // The Inbox's decisions, read or unread again: kept here as the core keeps them.
    case "inbox.decisions":
      return { ...(state as any).decisions };
    case "inbox.markDecision": {
      const st = state as any;
      st.decisions = { ...st.decisions, [p.key]: p.read ? Date.now() : -Date.now() };
      emit("inbox.decisions", { read: st.decisions });
      return st.decisions;
    }
    // As Claude Code takes a moment: the core's next update still has the old level.
    case "agents.setEffort":
      emit("agents", { agents: state.agents, full: true });
      await new Promise((r) => setTimeout(r, 400));
      state.agents = state.agents.map((x) => (x.id === p.id ? { ...x, effort: p.effort } : x));
      emit("agents", { agents: state.agents, full: true });
      return { effort: p.effort };
    case "git.state":
      return { branch: "ade/fix", detached: false, upstream: "origin/ade/fix", ahead: 0, behind: 0, remote: "origin", dirty: 0, hasCommits: true, gh: true };
    case "git.pr":
      if (p.id === "w-done") return { number: 9, url: "https://github.com/example/app/pull/9", title: "Fix typos", state: "MERGED", draft: false };
      return { number: 12, url: "https://github.com/example/app/pull/12", title: "Port the parser", state: "OPEN", draft: false, checks: "pass" };
    // buildbox's project, read there: the Files pane and the Changes pane of a remote agent.
    case "files.list":
      return ["README.md", "src/parse.ts", "src/lex/token.ts", "assets/logo.png", "assets/data.bin", "assets/mark.svg"];
    case "arch.get": {
      if (state.archFails) throw new Error(state.archFails);
      const v = { state: "none", git: true, ...(state.arch[p.id] ?? {}), scope: p.scope, branch: false };
      if (p.scope !== "turn" && v.state === "map") v.touched = [];
      const hash = JSON.stringify(v).length + String(p.scope);
      return p.hash === hash ? { same: true, hash } : { ...v, hash };
    }
    // By folder: the map of the first agent in it, with nothing said of a turn.
    case "arch.folder": {
      if (state.archSlow) await new Promise((r) => setTimeout(r, state.archSlow));
      if (state.archFails) throw new Error(state.archFails);
      const a = state.agents.find((x) => x.cwd === p.cwd && (x.machine ?? "local") === (p.machine ?? "local") && state.arch[x.id]);
      const v = { state: "none", git: true, ...(a ? state.arch[a.id] : {}), scope: "uncommitted", branch: false };
      const hash = JSON.stringify(v);
      return p.hash === hash ? { same: true, hash } : { ...v, hash };
    }
    case "arch.last":
      return state.archKept[p.ws] ?? null;
    case "arch.keep":
      state.archKept = { ...state.archKept, [p.ws]: { ...p.view, hash: "", touched: [], problems: [], outside: [], removed: [] } };
      return null;
    case "arch.ask":
    case "arch.request":
      return { text: `[${p.kind}] the architecture map` };
    case "arch.owners": {
      const m = state.arch[p.id];
      return m?.state === "map" ? m.blocks.filter((b: any) => p.paths.some((x: string) => b.sample.some((s: string) => x.endsWith(s)))).map((b: any) => ({ id: b.id, name: b.name })) : null;
    }
    case "web.ports":
      return state.ports[p.id] ?? [];
    case "web.open": {
      if (state.webRefuse) throw Object.assign(new Error(state.webRefuse), { kind: "refused" });
      if (p.path) return { url: `http://localhost:${state.webPort}/__shepherd/k/${p.path}`, listening: true, ...(String(p.id).includes(":") ? { ports: { [state.webPort]: 40123 } } : {}) };
      const u = new URL(p.url);
      if (u.hostname !== "localhost") return { url: u.href, listening: true };
      // (Asked for again by the address it was given.)
      const known = u.port === String(state.webPort) || (state.ports[p.id] ?? []).some((x) => String(x.port) === u.port);
      const there = Number(u.port);
      if (state.webPort && known) u.port = String(state.webPort);
      return { url: u.href, listening: known, ...(String(p.id).includes(":") ? { ports: { [u.port]: there }, ...(state.webTaken.length ? { taken: state.webTaken } : {}) } : {}) };
    }
    // A picture's copy on this Mac, a PDF's address.
    case "files.show":
      if (/gone/.test(p.path)) throw Object.assign(new Error(`There is no file ${p.path}.`), { kind: "not_found" });
      return /\.(pdf|svg)$/.test(p.path) ? { size: 4096, url: "http://127.0.0.1:41000/key" } : { size: 2048, path: "/Users/me/.ade/remote/cache/local/9c.png" };
    case "files.read":
      if (p.path === "assets/mark.svg") return { path: p.path, size: 40, text: "<svg><title>mark</title></svg>\n" };
      if (p.path === "assets/data.bin") return { path: p.path, size: 2048, binary: true };
      if (p.path === "assets/logo.png") return { path: p.path, size: 2048, binary: true };
      if (p.path === "README.md") return { path: p.path, size: README.length, text: README };
      if (p.id === "bot" && p.path === "PROJECTS.md") return { path: p.path, size: 60, text: "# Projects\n\n## In flight\n\n- **app**: login fix, worker 1a2b3c4d\n" };
      if (p.path === "src/parse.ts") return { path: p.path, size: 58, text: "export function parse(src: string) {\n  return lex(src);\n}\n" };
      throw Object.assign(new Error(`There is no file ${p.path}.`), { kind: "not_found" });
    case "changes.diff":
      if (p.id === "buildbox:s1") return { diff: null, noGit: true };
      return { diff: "diff --git a/src/parse.ts b/src/parse.ts\n--- a/src/parse.ts\n+++ b/src/parse.ts\n@@ -1,3 +1,3 @@\n export function parse(src: string) {\n-  return tokens(src);\n+  return lex(src);\n }\n" };
    case "worktrees.list":
      return state.worktrees;
    case "turns.list":
    case "archive.list":
    case "sessions.list":
    case "agents.commands":
      return [];
    // A long list of one's own (as a provider proxy gives), then Claude Code's aliases.
    case "providers.models":
      return {
        claude: {
          models: [
            ...["deepseek-flash", "deepseek-pro", "kimi-k3", "glm-5", "qwen-4-max", "qwen-4-coder", "minimax-m3", "gpt-5.5", "gpt-5.5-mini", "gemini-3-pro", "gemini-3-flash", "grok-5"].map((id) => ({ id, label: id, group: "Your models" })),
            ...["opus", "sonnet", "haiku"].map((id) => ({ id, label: id[0].toUpperCase() + id.slice(1), group: "Claude" })),
            // buildbox's Claude Code has one of its own, which this Mac's lacks.
            ...(p.machine === "buildbox" ? [{ id: "box-coder", label: "Box Coder", group: "Your models" }] : []),
          ],
        },
        agy: {
          models: [
            { id: "gemini-4-neon", label: "Gemini Neon", group: "Google", efforts: ["low", "medium", "high", "xhigh"] },
            { id: "gemini-4-carbon", label: "Gemini Carbon", group: "Google", efforts: ["low", "medium", "high"] },
            { id: "gemini-pro-orchestrator", label: "Orchestrator (Carbon)", group: "Google" },
          ],
          default: "gemini-4-carbon",
        },
      };
    // Shepherd's threads: a project's name opens that project's thread; any other a new topic one.
    case "threads.create": {
      const name = String(p.title ?? p.project ?? "").trim();
      const project = state.agents.find((a) => a.role === "bot" && a.thread?.kind === "project" && a.thread.project === name.toLowerCase());
      if (project) return project;
      const t = agent({ id: `thread${state.agents.length}`, title: name || "New Thread", role: "bot", thread: p.project ? { kind: "project", project: p.project } : { kind: "custom" }, cwd: "/home/ade/.ade/bot", project: "bot", items: 0, activityMs: Date.now() });
      state.agents.push(t);
      emit("agents", { agents: state.agents, full: true });
      return t;
    }
    case "swarms.list":
      return state.swarms;
    case "swarm.board": {
      if (state.loseBoards) throw fail("lost", "The connection was lost.");
      const posts = state.boards[p.id] ?? [];
      return { id: p.id, seq: posts.at(-1)?.seq ?? 0, posts: posts.filter((x) => x.seq > (p.since || 0)) };
    }
    case "swarm.start": {
      if (String(p.task).includes("[refused]")) throw fail("refused", "It already coordinates a swarm.");
      if (state.loseStarts && state.loseStarts--) throw fail("timeout", "buildbox didn't answer in time.");
      const a = p.agent ? state.agents.find((x) => x.id === p.agent)! : agent({ id: `${p.machine ? `${p.machine}:` : ""}n${state.agents.length}`, title: p.task, cwd: p.create.cwd, machine: p.machine ?? "local", items: 0 });
      const on = a.machine && a.machine !== "local" ? a.machine : undefined;
      const s: Swarm = { id: `${on ? `${on}:` : ""}sw${state.swarms.length + 1}`, machine: on, title: String(p.task).slice(0, 40), goal: p.task, status: "active", createdMs: Date.now(), updatedMs: Date.now(), coordinator: a.id, seq: 0, members: [{ name: "coordinator", agent: a.id }], tasks: [], links: [] };
      state.swarms = [s, ...state.swarms];
      const led = { ...a, state: "working" as const, turn: a.turn + 1, workingSinceMs: Date.now(), swarm: { id: s.id, name: "coordinator" } };
      state.agents = p.agent ? state.agents.map((x) => (x.id === a.id ? led : x)) : [...state.agents, led];
      emit("swarms", { swarms: state.swarms });
      emit("agents", { agents: state.agents, full: true });
      emit("chat.items", { id: a.id, items: [{ id: `start-${s.id}`, kind: "user", text: p.task, ts: new Date().toISOString(), swarm: { kind: "start" } }] });
      return { swarm: s, agent: led };
    }
    case "swarm.post":
      if (state.losePosts && state.losePosts--) throw fail("timeout", "buildbox didn't answer in time.");
      if (m === "swarm.post" && p.ask && state.swarms.find((s) => s.id === p.id)?.ask?.seq !== p.ask) throw fail("refused", "The question you were answering is closed.");
    case "swarm.dismiss":
    case "swarm.pause":
    case "swarm.resume":
    case "swarm.end":
    case "swarm.remove": {
      const verb = m.slice(6);
      state.swarms = state.swarms.map((s) => {
        if (s.id !== p.id) return s;
        if (verb === "post") {
          const posts = state.boards[s.id] ?? [];
          state.boards[s.id] = [...posts, { seq: s.seq + 1, from: "you", to: ["coordinator"], text: p.text, ms: Date.now() }];
          return { ...s, seq: s.seq + 1, ask: undefined };
        }
        if (verb === "dismiss") return { ...s, ask: undefined, stalled: undefined };
        if (verb === "remove") return { ...s, members: s.members.map((x) => (x.name === p.name ? { ...x, removed: true } : x)) };
        return { ...s, status: verb === "pause" ? ("paused" as const) : verb === "resume" ? ("active" as const) : ("done" as const), ...(verb === "end" ? { endedMs: Date.now() } : {}) };
      });
      emit("swarms", { swarms: state.swarms });
      return null;
    }
    case "threads.stopAsk":
      state.agents = state.agents.map((a) => (a.asking?.some((x) => x.id === p.id) ? { ...a, asking: a.asking.filter((x) => x.id !== p.id), unasked: [p.id] } : a));
      emit("agents", { agents: state.agents, full: true });
      return { stopped: true };
    case "threads.archive":
      if (state.agents.find((a) => a.id === p.id)?.thread?.kind === "general") throw fail("refused", "The Inbox can't be archived.");
      state.agents = state.agents.filter((x) => x.id !== p.id);
      emit("agents", { agents: state.agents, full: true });
      return { archived: true };
    case "routines.list":
      return state.routines.map((r) => ({ ...r }));
    case "routines.save": {
      const old = state.routines.find((r) => r.id === p.id);
      const next = { id: "new", createdAt: Date.now(), enabled: true, ...old, ...p };
      state.routines = old ? state.routines.map((r) => (r === old ? next : r)) : [...state.routines, next];
      emit("routines", {});
      return next;
    }
    case "routines.remove":
      state.routines = state.routines.filter((r) => r.id !== p.id);
      emit("routines", {});
      return null;
    case "today.get":
      return state.days;
    case "memory.changes":
      return state.memory.map((c) => ({ ...c }));
    case "memory.undo":
      state.memory = state.memory.map((c) => (c.id === p.id ? { ...c, undone: true } : c));
      emit("memory", {});
      return null;
    // Shepherd's nightly dream.
    // Newer than the one the harness found first.
    case "update.check":
      return { status: "available", current: "0.18.139", latest: "0.18.141", installable: true };
    case "dream.get":
      return { ...state.dream };
    case "dream.set":
      if (p.time !== undefined && !/^\d{2}:\d{2}$/.test(String(p.time))) throw fail("bad_request", "Choose a time like 03:00.");
      state.dream = { ...state.dream, ...p };
      return { ...state.dream };
    case "dream.run":
      state.dream = { ...state.dream, running: true, last: { at: Date.now(), ok: true } };
      return state.dream.last;
    // buildbox has Claude Code and Pi; Codex isn't installed there. This Mac doesn't say (null).
    case "clis.installed":
      if (p.machine === "buildbox" && state.bareBuildbox) return [{ id: "claude" }, { id: "codex" }, { id: "pi" }];
      return p.machine === "buildbox" ? [{ id: "claude", path: "/usr/bin/claude" }, { id: "codex" }, { id: "pi", path: "/usr/bin/pi" }] : null;
    case "prefs.set":
      state.prefs = { ...state.prefs, ...p };
      return state.prefs;
    case "prefs.get":
      return { ...state.prefs };
    case "providers.efforts":
      return {};
    // Going back puts the message in the composer (as Claude's restore, Pi's /tree).
    case "agents.rewind": {
      const it = (CHATS[p.id] ?? []).find((x) => x.id === p.item);
      if (it?.kind === "user") emit("composer.fill", { id: p.id, text: it.text, ...(it.images ? { images: it.images } : {}) });
      return {};
    }
    default:
      return null;
  }
}

/** A tiny PNG: what the Pair iPhone sheet shows as the code. */
const QR_PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

function setPhone(ph: PhoneSettings) {
  state.phone = ph;
  emit("phone", ph);
}

function setMachines(list: Machine[]) {
  state.machines = list;
  emit("machines", { machines: list });
}

function setBuildbox(m: Partial<Machine>) {
  setMachines(state.machines.map((x) => (x.slug === "buildbox" ? { ...x, ...m } : x)));
  state.agents = state.agents.map((a) => (a.machine === "buildbox" ? { ...a, machineState: "offline" as const } : a));
  emit("agents", { agents: state.agents, full: true });
}

/** The scripted changes a harness's buttons play. */
export const play = {
  /** What the core says of an agent now. */
  patch(id: string, a: Partial<Agent>) {
    state.agents = state.agents.map((x) => (x.id === id ? { ...x, ...a } : x));
    emit("agents", { agents: state.agents, full: true });
  },
  /** An Antigravity agent on this Mac, with two messages sent. */
  agy(a: Partial<Agent> = {}) {
    CHATS.g1 = [
      { id: "a0", kind: "user", text: "Add a changelog" },
      { id: "a1:0", kind: "tool", name: "read_file", title: "Read package.json", status: "done" },
      { id: "a3:0", kind: "tool", name: "write_file", title: "Write CHANGELOG.md", detail: "/home/ade/app/CHANGELOG.md", diff: "+# Changelog\n+\n+## 1.0", status: "done" },
      { id: "a5:t", kind: "assistant", text: "Added [CHANGELOG.md](file:///home/ade/app/CHANGELOG.md) with the first release." },
      { id: "a6", kind: "user", text: "Now date it" },
      { id: "a7:t", kind: "assistant", text: "Dated." },
    ];
    this.add({ id: "g1", title: "Add a changelog", provider: "agy", providerLabel: "Antigravity", modeLabel: "Request review", effort: "medium", sessionId: "01a28100", modelChoice: { id: "gemini-4-carbon", label: "Gemini Carbon" }, usage: { context: 15_200, window: 1_048_576, model: "gemini-4-carbon", limits: [{ usedPercent: 12, windowMinutes: 300 }] }, activityMs: Date.now(), ...a });
  },
  /** It wrote a plan, which waits: the core's card for it (core/src/agy.ts AGY_PLAN). */
  agyPlan() {
    const items = [
      { id: "a8", kind: "user" as const, text: "Plan a release script" },
      { id: "a9:0", kind: "tool" as const, name: "ExitPlanMode", title: "Proposed a plan", detail: "# Release script\n\n1. Read the version from `package.json`.\n2. Tag and push it.\n3. Write the notes from the changelog.", status: "done" as const },
      { id: "a11:t", kind: "assistant" as const, text: "The plan is ready for your review." },
    ];
    CHATS.g1 = [...CHATS.g1!, ...items];
    emit("chat.items", { id: "g1", items });
    this.patch("g1", {
      state: "blocked", statusMsg: "Approve plan", modeLabel: "Plan",
      prompt: { question: "Approve this plan?", options: [{ label: "Approve and start", keys: ["plan:approve"], selected: true }, { label: "Ask for changes", keys: ["plan:change"], input: true }] },
    });
  },
  /** One more agent on this Mac, in the login agent's folder. */
  add(a: Partial<Agent> & Pick<Agent, "id" | "title">) {
    state.agents = [...state.agents, agent(a)];
    emit("agents", { agents: state.agents, full: true });
  },
  /** The login agent writes: an update of the agents at the core's shortest interval, for 4 s. */
  busy() {
    let n = 0;
    const t = setInterval(() => {
      if (++n > 66) clearInterval(t);
      state.agents = state.agents.map((x) => (x.id === "a1" ? { ...x, state: n > 66 ? ("idle" as const) : ("working" as const), activityMs: Date.now() } : x));
      emit("agents", { agents: state.agents, full: true });
    }, 60);
  },
  /** The login agent is a Pi session. */
  pi() {
    state.agents = state.agents.map((x) => (x.id === "a1" ? { ...x, provider: "pi" as const, providerLabel: "Pi" } : x));
    emit("agents", { agents: state.agents, full: true });
  },
  /** The login agent sat idle long enough: Shepherd stopped its CLI (snoozed). */
  snoozed() {
    state.agents = state.agents.map((x) => (x.id === "a1" ? { ...x, state: "ended" as const, asleep: true, exitCode: 143, sessionId: "s-a1" } : x));
    emit("agents", { agents: state.agents, full: true });
  },
  /** buildbox removed while out of reach: forgotten here, its key for this Mac still there. */
  pendingRevoke() {
    state.revokes = [{ slug: "buildbox", name: "buildbox", device: "d_41ab09ee", command: "ade-core serve devices rm d_41ab09ee", atMs: now }];
    state.machines = state.machines.filter((m) => m.slug !== "buildbox");
    emit("machines", { machines: state.machines, pendingRevokes: state.revokes });
  },
  /** Shepherd, the personal bot, with a conversation long enough to scroll its profile away. */
  bot() {
    CHATS.bot = Array.from({ length: 24 }, (_, i) =>
      i % 2 ? { id: `bot-r${i}`, kind: "assistant" as const, text: `Reply ${i}: all agents are idle.\n\nNothing needs you right now.` } : { id: `bot-u${i}`, kind: "user" as const, text: `Question ${i}` },
    );
    state.agents = [...state.agents.filter((a) => a.id !== "bot"), agent({ id: "bot", title: "Shepherd", role: "bot", cwd: "/home/ade/.ade/bot", project: "bot" })];
    emit("agents", { agents: state.agents, full: true });
  },
  /** Shepherd with three threads: its Inbox (whose last message from the user carries the feed of
   * the others, as the core sends it), #app at work, and a topic thread with an unread reply. */
  threads() {
    CHATS.bot = [
      { id: "bot-u1", kind: "user", text: "<shepherd-feed>\nContext only: the latest from your other threads.\n1. #app (5m ago · thread=app): Merged the fix.\n</shepherd-feed>\n\nShip the app fix" },
      { id: "bot-r1", kind: "assistant", text: "Shipping it from #app." },
    ];
    CHATS["bot-app"] = [
      { id: "app-u1", kind: "user", text: "[ADE] Worker “Fix login” (0fe8e488, app · ade/login) finished its turn. (ade inspect 0fe8e488)" },
      { id: "app-r1", kind: "assistant", text: "The login fix is merged in app." },
    ];
    CHATS["bot-notes"] = [{ id: "notes-r1", kind: "assistant", text: "Drafted the release notes." }];
    const bot = { role: "bot" as const, cwd: "/home/ade/.ade/bot", project: "bot" };
    state.agents = [
      ...state.agents.filter((a) => a.role !== "bot"),
      agent({ id: "bot", title: "Shepherd", ...bot, thread: { kind: "general" }, activityMs: Date.now() - 600_000 }),
      agent({ id: "bot-app", title: "app", ...bot, thread: { kind: "project", project: "app" }, state: "working", activityMs: Date.now() - 60_000 }),
      agent({ id: "bot-notes", title: "Release notes", ...bot, thread: { kind: "custom" }, unread: true, activityMs: Date.now() - 120_000 }),
    ];
    emit("agents", { agents: state.agents, full: true });
  },
  /** The user asked for a reminder and a weekly look; hourly checks found nothing, then the reminder came. */
  routines() {
    const now = Date.now();
    const at = (min: number) => new Date(now - min * 60_000).toISOString();
    const call = "7d6f0a11-0000-4000-8000-000000000001", week = "7d6f0a11-0000-4000-8000-000000000002", build = "7d6f0a11-0000-4000-8000-000000000003";
    const tomorrow = new Date(now);
    tomorrow.setDate(tomorrow.getDate() + 1);
    tomorrow.setHours(9, 0, 0, 0);
    const step = (n: number, id: string, min: number) => ({ id: `s${n}`, kind: "tool", name: "Bash", title: "ade", detail: '/x/.ade/bin/ade routine add --title "x" --at "09:00" "y"', result: JSON.stringify({ now: "x", id, title: "x" }, null, 2), status: "done", ts: at(min) });
    const due = (n: number, min: number) => [
      { id: `n${n}`, kind: "user", text: "[ADE] Routine “Build check” (7d6f0a11): See whether the build passed.", ts: at(min) },
      { id: `c${n}`, kind: "assistant", text: "Checking the build.", ts: at(min) },
      { id: `q${n}`, kind: "assistant", text: "(nothing to report)", ts: at(min) },
    ];
    CHATS.bot = [
      { id: "u1", kind: "user", text: "Remind me to call the bank tomorrow at 9, and look at open pull requests on Mondays and Thursdays.", ts: at(300) },
      step(1, call, 300),
      step(2, week, 300),
      { id: "r1", kind: "assistant", text: "Both are set. The first one is tomorrow at 9.", ts: at(299) },
      ...due(1, 180),
      ...due(2, 120),
      ...due(3, 60),
      { id: "n9", kind: "user", text: "[ADE] Reminder “Send the invoice” (7d6f0a19): Tell the user to send the invoice.", ts: at(5) },
      { id: "r9", kind: "assistant", text: "Time to send the invoice, as you asked.", ts: at(5) },
    ] as any;
    state.routines = [
      { id: call, title: "Call the bank", prompt: "Tell the user to call the bank.", schedule: { kind: "once", at: tomorrow.getTime() }, enabled: true, createdAt: now, next: tomorrow.getTime() },
      { id: week, title: "Open pull requests", prompt: "Look at the open pull requests.", schedule: { kind: "weekly", days: [1, 4], time: "18:30" }, enabled: true, createdAt: now, next: now + 86_400_000 },
      { id: build, title: "Build check", prompt: "See whether the build passed.", schedule: { kind: "every", minutes: 60 }, enabled: true, createdAt: now, last: { at: now - 3_600_000, ok: true }, next: now + 600_000 },
      { id: "7d6f0a19-0000-4000-8000-000000000004", title: "Send the invoice", prompt: "x", schedule: { kind: "once", at: now - 300_000 }, enabled: false, createdAt: now, last: { at: now - 300_000, ok: true } },
    ];
    state.agents = [...state.agents.filter((a) => a.role !== "bot"), agent({ id: "bot", title: "Shepherd", role: "bot", cwd: "/home/ade/.ade/bot", project: "bot", thread: { kind: "general" } })];
    emit("agents", { agents: state.agents, full: true });
    emit("routines", {});
  },
  /** Shepherd wrote two things down, and there is a day's work to look at (and yesterday's). */
  today() {
    const at = (h: number, m: number, back = 0) => { const d = new Date(); d.setDate(d.getDate() - back); d.setHours(h, m, 0, 0); return d.getTime(); };
    const key = (ms: number) => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
    const row = (id: string, ms: number, title: string, text: string, x: object = {}) => ({ id, day: key(ms), at: ms, title, text, turns: 1, project: "app", provider: "claude", ...x });
    const tea = { id: "m1", text: "Prefers tea to coffee", old: "Drinks coffee" }, gone = { id: "m2", old: "Lives in Seoul" };
    state.memory = [tea, gone];
    CHATS.bot = [
      { id: "u1", kind: "user", text: "I drink tea now, not coffee. And I moved, forget where I lived.", ts: new Date(at(9, 0)).toISOString() },
      { id: "s1", kind: "tool", name: "Bash", title: "ade", detail: '/x/ade remember "Prefers tea to coffee" --replace "Drinks coffee"', result: JSON.stringify({ change: tea }, null, 2), status: "done" },
      { id: "s2", kind: "tool", name: "Bash", title: "ade", detail: '/x/ade forget "Seoul"', result: JSON.stringify({ change: gone }, null, 2), status: "done" },
      { id: "r1", kind: "assistant", text: "Tea it is. Where do you live now?", ts: new Date(at(9, 1)).toISOString() },
    ] as any;
    state.days = [
      row("a1", at(14, 20), "Fix the login form", "Login works in Safari again; not merged yet, as the tests on the old browser still have to run on the build machine"),
      row("bot", at(13, 0), "Shepherd", "The nightly build failed: a test timed out.", { routine: "Build check", provider: undefined, project: undefined }),
      row("buildbox:b1", at(10, 5), "Port the parser", "All 214 cases pass.", { machine: "buildbox", provider: "codex" }),
      row("gone", at(8, 30), "Try the new cache", "", { failed: true }),
      row("bot", at(12, 0), "Shepherd", "", { routine: "Build check", quiet: true, turns: 4 }),
      row("a1", at(17, 0, 1), "Fix the login form", "Found the cause: a cookie without SameSite."),
    ];
    state.agents = [...state.agents.filter((a) => a.role !== "bot"), agent({ id: "bot", title: "Shepherd", role: "bot", cwd: "/home/ade/.ade/bot", project: "bot", thread: { kind: "general" } })];
    emit("agents", { agents: state.agents, full: true });
  },
  /** Shepherd dreamt last night: the core's dream row (marked, its digest left out), its reply,
   * and how it went. */
  dream() {
    const at = new Date();
    at.setHours(at.getHours() - 6);
    CHATS.bot = [
      { id: "bot-u1", kind: "user", text: "What's left on app?", ts: new Date(at.getTime() - 3_600_000).toISOString() },
      { id: "bot-r1", kind: "assistant", text: "Two pull requests wait for review.", ts: new Date(at.getTime() - 3_590_000).toISOString() },
      { id: "bot-d1", kind: "user", text: "Nightly dream", dream: "2026-12-18", ts: at.toISOString() },
      { id: "bot-r2", kind: "assistant", text: "Rewrote MEMORY.md and PROJECTS.md.\n\nDreamt: folded the login fix into one line; dropped the old parser plan.", ts: new Date(at.getTime() + 60_000).toISOString() },
    ];
    state.dream = { ...state.dream, last: { at: at.getTime(), ok: true, summary: "folded the login fix into one line; dropped the old parser plan." } };
    state.agents = [...state.agents.filter((a) => a.role !== "bot"), agent({ id: "bot", title: "Shepherd", role: "bot", cwd: "/home/ade/.ade/bot", project: "bot", thread: { kind: "general" } })];
    emit("agents", { agents: state.agents, full: true });
    emit("routines", {});
  },
  /** Going back to a reply that was only a picture, in the release-notes thread. */
  wentBack() {
    emit("composer.fill", { id: "bot-notes", text: "> Drafted the release notes.", images: 1 });
  },
  /** The release-notes thread asks the user to choose; #app has a message waiting for its turn. */
  decision() {
    const now = new Date().toISOString();
    emit("chat.items", { id: "bot-app", items: [
      { id: "app-d1", kind: "tool", name: "Bash", title: "dispatch", detail: "ade dispatch --repo ~/app 'Fix login'", result: '{"id": "0fe8e488-1111-2222-3333-444455556666"}', status: "done", ts: now },
      { id: "app-r2", kind: "assistant", text: "Sent `0fe8e488` to fix the login form.", ts: now },
    ] });
    emit("chat.items", { id: "bot-notes", items: [{ id: "notes-r2", kind: "assistant", text: "Option A: ship the notes today. Option B: wait for the parser fix.", ts: now }] });
    state.agents = [
      ...state.agents.filter((a) => a.id !== "0fe8e488-1111-2222-3333-444455556666").map((a) => (a.id === "bot-app" ? { ...a, queued: [{ key: "q-app", text: "> The login fix is merged in app.\n\nAnd the logs", images: [], ms: Date.now() }] } : a)),
      agent({ id: "0fe8e488-1111-2222-3333-444455556666", title: "Fix login", dispatched: true, state: "done" }),
    ];
    emit("agents", { agents: state.agents, full: true });
  },
  /** A round of work in the Inbox and in the login agent: a worker at its current step, a reply that
   * recommends an answer, a reply that quotes an earlier one, and steps with their times and edits. */
  round() {
    const at = (s: number) => new Date(Date.now() - 3_600_000 + s * 1000).toISOString();
    const worker = "0fe8e488-1111-2222-3333-444455556666";
    CHATS.bot = [
      { id: "bot-u1", kind: "user", text: "Fix the login form on Safari", ts: at(0) },
      { id: "bot-d1", kind: "tool", name: "Bash", title: "dispatch", detail: "ade dispatch --repo ~/app 'Fix login'", result: `{"id": "${worker}"}`, status: "done", ts: at(4) },
      { id: "bot-r1", kind: "assistant", text: "A worker has the **login form**; it works in `ade/login`.", ts: at(9) },
      ...Array.from({ length: 12 }, (_, i) => [
        { id: `bot-m${i}`, kind: "user" as const, text: `Note ${i}`, ts: at(20 + i * 10) },
        { id: `bot-n${i}`, kind: "assistant" as const, text: `Noted, number ${i}.`, ts: at(24 + i * 10) },
      ]).flat(),
      { id: "bot-u2", kind: "user", text: "> A worker has the login form; it works in ade/login.\n\nTell me when it's in", ts: at(200) },
      { id: "bot-r2", kind: "assistant", text: "Two ways to ship it. Needs your call:\n\n- **Option A** (recommended): merge today.\n- **Option B**: wait for the parser fix.", ts: at(210) },
    ];
    const diff = "@@\n-  color: red;\n+  color: var(--error);\n+  display: block;";
    CHATS.a1 = [
      { id: "a1-u1", kind: "user", text: "Fix the login form on Safari", ts: at(0) },
      { id: "a1-t1", kind: "tool", name: "Read", title: "Read login.tsx", detail: "/home/ade/app/src/login.tsx", result: "…", status: "done", ts: at(2), ms: 400 },
      { id: "a1-t2", kind: "tool", name: "Edit", title: "Edit login.tsx", detail: "/home/ade/app/src/login.tsx", diff, status: "done", ts: at(6), ms: 1200 },
      { id: "a1-t3", kind: "tool", name: "Edit", title: "Edit session.ts", detail: "/home/ade/app/src/lib/auth/session.ts", diff: "@@\n+  sameSite: 'lax',", status: "done", ts: at(9), ms: 900 },
      { id: "a1-t4", kind: "tool", name: "Bash", title: "Run the login tests", detail: "npm test login", result: "ok", status: "done", ts: at(12), ms: 74_000 },
      { id: "a1-r1", kind: "assistant", text: "Fixed. The session cookie had no SameSite setting, so Safari dropped it.", ts: at(90) },
      { id: "a1-u2", kind: "user", text: "> Fixed. The session cookie had no SameSite setting\n\nGood, add a test", ts: at(100) },
      { id: "a1-r2", kind: "assistant", text: "Added one.", ts: at(110) },
    ];
    state.agents = [
      ...state.agents.filter((a) => a.role !== "bot" && a.id !== worker).map((a) => (a.id === "a1" ? { ...a, cwd: "/home/ade/app", items: 8 } : a)),
      agent({ id: "bot", title: "Shepherd", role: "bot", cwd: "/home/ade/.ade/bot", project: "bot", thread: { kind: "general" }, state: "done" }),
      agent({ id: "bot-app", title: "app", role: "bot", cwd: "/home/ade/.ade/bot", project: "bot", thread: { kind: "project", project: "app" }, state: "working", step: "Read the parser's tests" }),
      agent({ id: worker, title: "Fix login", dispatched: true, state: "working", step: "Run the login tests", model: "claude-opus-5-6", effort: "high" }),
    ];
    CHATS["bot-app"] = [];
    emit("agents", { agents: state.agents, full: true });
  },
  /** Shepherd with work in every state: its own (no project), and #app's and #web's workers. */
  work() {
    play.threads();
    const now = Date.now();
    const tree = (id: string, repo: string, branch: string, st: object) => ({ id, repo: `/home/ade/${repo}`, repoName: repo, branch, path: `/home/ade/.ade/worktrees/${repo}/${id}`, status: { exists: true, dirty: 0, ahead: 0, merged: false, ...st } });
    state.worktrees = [
      ...state.worktrees.filter((w: any) => !String(w.id).startsWith("wk-")),
      tree("wk-review", "app", "ade/login", { ahead: 3 }),
      tree("wk-busy", "app", "ade/parser", {}),
      tree("wk-done", "app", "ade/typos", { merged: true }),
    ] as any;
    const at = (id: string, repo: string, branch: string) => ({ worktree: { id, repo: `/home/ade/${repo}`, repoName: repo, branch, path: `/home/ade/.ade/worktrees/${repo}/${id}` }, cwd: `/home/ade/.ade/worktrees/${repo}/${id}`, project: repo, dispatched: true, by: "bot-app" });
    const worker = (a: Partial<Agent> & { id: string }) => agent({ dispatched: true, ...a } as any);
    state.agents = [
      ...state.agents.map((a) => (a.id === "bot-app" ? { ...a, state: "idle" as const } : a)),
      agent({ id: "bot-web", title: "web", role: "bot", cwd: "/home/ade/.ade/bot", project: "bot", thread: { kind: "project", project: "web" }, asks: "bot-web:r1", activityMs: now - 300_000 } as any),
      worker({ id: "w-ask", title: "Move sessions to SameSite", ...at("wk-ask", "app", "ade/session"), state: "blocked", activityMs: now - 30_000, prompt: { question: "Run this command?\nnpm install cookie@2", options: [{ label: "Yes", keys: "1" }, { label: "No", keys: "2" }] } as any }),
      worker({ id: "w-review", title: "Fix login on Safari", ...at("wk-review", "app", "ade/login"), state: "done", activityMs: now - 240_000, lastText: "Fixed. The session cookie had no SameSite setting." }),
      worker({ id: "w-busy", title: "Port the parser to TypeScript", ...at("wk-busy", "app", "ade/parser"), state: "working", step: "Run the parser's tests", workingSinceMs: now - 190_000, activityMs: now }),
      worker({ id: "w-done", title: "Fix typos in the docs", ...at("wk-done", "app", "ade/typos"), state: "done", activityMs: now - 7_200_000, lastText: "All fixed." }),
      worker({ id: "w-trip", title: "Compare rail passes", provider: "pi", providerLabel: "Pi", cwd: "/home/ade/.ade/scratch/2026-12-24-rail-1a2b", project: "Scratch", scratch: true, by: "bot", state: "working", step: "Read the fare tables", workingSinceMs: now - 65_000, activityMs: now }),
      worker({ id: "w-letter", title: "Draft the landlord letter", cwd: "/home/ade/.ade/scratch/2026-12-23-letter-3c4d", project: "Scratch", scratch: true, by: "bot", state: "done", activityMs: now - 80_000_000, lastText: "**Drafted.** It is in `letter.md`, about one page." }),
    ];
    CHATS["bot-web"] = [{ id: "r1", kind: "assistant", text: "Option A: ship today. Option B: wait for the review." }];
    CHATS["w-review"] = [{ id: "x1", kind: "user", text: "Fix login on Safari" }, { id: "x2", kind: "assistant", text: "Fixed. The session cookie had no `SameSite` setting, so Safari dropped it.\n\n- Set it in `session.ts`\n- Added a test\n\nThe pull request is open." }];
    CHATS["w-letter"] = [{ id: "y1", kind: "assistant", text: "**Drafted.** It is in `letter.md`, about one page." }];
    emit("agents", { agents: state.agents, full: true });
    emit("worktrees", {});
  },
  /** One of #app's workers replied, but a shell of its has run for 25 minutes; its worktree has commits. */
  waits() {
    const now = Date.now();
    const path = "/home/ade/.ade/worktrees/app/wk-wait";
    state.worktrees = [...state.worktrees, { id: "wk-wait", repo: "/home/ade/app", repoName: "app", branch: "ade/bench", path, status: { exists: true, dirty: 1, ahead: 2, merged: false } }] as any;
    const wt = (id: string) => ({ worktree: { id, repo: "/home/ade/app", repoName: "app", branch: "ade/bench", path }, cwd: path, project: "app", dispatched: true, by: "bot-app" });
    const wait = { kind: "shell", title: "Run the whole benchmark", n: 1, sinceMs: now - 25 * 60_000 };
    state.agents = [
      ...state.agents.filter((a) => !a.id.startsWith("s-") && a.id !== "w-wait"),
      agent({ id: "w-wait", title: "Benchmark the parser", ...wt("wk-wait"), state: "done", activityMs: now - 25 * 60_000, lastText: "The benchmark runs; I'll report its numbers.", tasks: [{ id: "sh1", kind: "shell", title: "Run the whole benchmark", status: "running" }], waitsFor: wait } as any),
    ];
    emit("agents", { agents: state.agents, full: true });
    emit("worktrees", {});
  },
  /** The user's own agents, one in each standing (lib/status.ts). */
  standings() {
    const now = Date.now();
    const one = (id: string, title: string, x: object) => agent({ id: `s-${id}`, title, state: "idle", activityMs: now - 600_000, lastText: "All fixed.", ...x } as any);
    state.agents = [
      ...state.agents.filter((a) => !a.id.startsWith("s-")),
      one("needs", "Rebuild the archive", { state: "blocked", prompt: { question: "Run this command?", options: [{ label: "Yes", keys: "1" }] } }),
      one("error", "Sync the calendar", { state: "error" }),
      one("work", "Port the lexer", { state: "working", workingSinceMs: now - 190_000, step: "Run the lexer's tests" }),
      one("shell", "Measure the relay", { state: "done", unread: true, waitsFor: { kind: "shell", title: "npm run bench", n: 1, sinceMs: now - 25 * 60_000 } }),
      one("subs", "Review the release", { state: "done", provider: "codex", providerLabel: "Codex", waitsFor: { kind: "agent", title: "Read the diff", n: 2, sinceMs: now - 60_000 } }),
      one("limit", "Write the docs", { state: "error", resumeAtMs: now + 3_600_000 }),
      one("new", "Tidy the imports", { state: "done", unread: true }),
      one("idle", "Rename the module", {}),
      one("snoozed", "Old cleanup", { state: "ended", asleep: true }),
      one("ended", "First try", { state: "ended" }),
    ];
    emit("agents", { agents: state.agents, full: true });
  },
  /** Shepherd's threads with workers' news: a result with a question, routine news, and one in the main chat. */
  reports() {
    const at = (m: number) => new Date(Date.now() - m * 60_000).toISOString();
    const u = (id: string, m: number, text: string) => ({ id, kind: "user" as const, text, ts: at(m) });
    const r = (id: string, m: number, text: string) => ({ id, kind: "assistant" as const, text, ts: at(m) });
    const step = (id: string, m: number) => ({ id, kind: "tool" as const, name: "Bash", title: "inspect", detail: "ade inspect", result: "{}", status: "done" as const, ts: at(m) });
    CHATS["bot-app"] = [
      u("ra-u1", 60, "Login fails on Safari. Fix it, and the typos in the docs"),
      r("ra-r1", 59, "Two workers are on it."),
      u("ra-n1", 30, "[ADE] Worker “Fix login on Safari” (w-review, app · ade/login) finished its turn. Its last reply: Fixed. (ade inspect w-review)"),
      step("ra-s1", 30),
      step("ra-s2", 30),
      r("ra-r2", 29, "**Safari login is fixed, not merged yet**\n- Cause: the session cookie had no `SameSite`, so Safari dropped it\n- Checks: all 128 tests pass, one new for Safari\n- Risk: the payment callback may ask people to sign in once more\n\n**Needs your call: Merge now?**\n- **Option A** (recommended): Merge now — the payment callback keeps its own `None; Secure`\n- **Option B**: Not yet — wait until the callback is checked, then ship both"),
      u("ra-n2", 12, "[ADE] Worker “Fix typos in the docs” (w-done, app · ade/typos) finished its turn. Its last reply: All fixed. (ade inspect w-done)"),
      step("ra-s3", 12),
      r("ra-r3", 12, "Merged; 6 files changed."),
    ];
    CHATS["w-review"] = [
      { ...u("x1", 60, "Fix login on Safari") },
      { ...r("x2", 31, "**Fixed.** The session cookie had no `SameSite` setting.\n\n- Set it to Lax in `session.ts`\n- Added a test") },
      { ...r("x3", 5, "A later turn.") },
    ];
    CHATS.bot = [u("rb-u1", 9, "Find me a hotel in Kyoto"), r("rb-r1", 8, "Two are left.\n\n**Needs your call: Which hotel?**\n- **Option A**: The one by the station — 90 a night\n- **Option B** (recommended): The quiet one — 110, with breakfast")];
    for (const id of ["bot-app", "bot", "w-review"]) emit("chat.reset", { id, items: CHATS[id] });
  },
  /** The main chat asked #app twice (answered with a choice to make, still waiting), and #web, which couldn't say. */
  asks() {
    const at = (m: number) => new Date(Date.now() - m * 60_000).toISOString();
    const u = (id: string, m: number, text: string) => ({ id, kind: "user" as const, text, ts: at(m) });
    const r = (id: string, m: number, text: string) => ({ id, kind: "assistant" as const, text, ts: at(m) });
    const ask = (id: string, m: number, key: string, to: string, title: string, question: string) => ({ id, kind: "tool" as const, name: "Bash", title: "ade thread ask", detail: `ade thread ask ${title} "${question}"`, result: JSON.stringify({ asked: key, question, thread: to, title, queued: false }, null, 2), status: "done" as const, ts: at(m) });
    const DECIDE = "**app signs people out after 30 days**\n\n**Needs your call: Do the same on web?**\n- **Option A** (recommended): Yes — one rule everywhere\n- **Option B**: No — web keeps 7 days";
    CHATS.bot = [
      u("k-u1", 30, "Should web keep people signed in as long as app does?"),
      ask("k-t1", 30, "aaaa1111", "bot-app", "app", "How long does a sign-in last, and why?"),
      r("k-r1", 30, "I asked #app."),
      u("k-n1", 28, `[ADE] Answer aaaa1111 from #app (0a1b2c3d): 30 days, decided in May.\n\n(You asked: “How long does a sign-in last, and why?”)`),
      r("k-r2", 28, DECIDE),
      u("k-u2", 9, "And who set up the mail server?"),
      ask("k-t2", 9, "bbbb2222", "bot-web", "web", "Who set up the mail server?"),
      ask("k-t3", 9, "cccc3333", "bot-app", "app", "Who set up the mail server?"),
      r("k-r3", 9, "I asked #web and #app."),
      u("k-n2", 8, "[ADE] No answer bbbb2222 from #web (9e8d7c6b): it was archived before it answered.\n\n(You asked: “Who set up the mail server?”)"),
      r("k-r4", 8, "#web's thread is gone, so only #app can still tell."),
    ];
    CHATS["bot-app"] = [
      u("k-a1", 30, "[ADE] Question aaaa1111 from the main chat: How long does a sign-in last, and why?\n\n(ADE takes your reply back there: see “Questions between threads”.)"),
      r("k-a2", 28, "30 days, decided in May."),
      ask("k-a3", 5, "dddd4444", "bot", "Shepherd", "Which plan did the user pick?"),
      r("k-a4", 5, "I asked the main chat."),
      u("k-a5", 4, "[ADE] Answer dddd4444 from the main chat: The yearly one.\n\n(You asked: “Which plan did the user pick?”)"),
      r("k-a6", 4, "It is the yearly plan, says the main chat."),
    ];
    CHATS.bot.push(
      u("k-u3", 3, "Which of the two is older?"),
      ask("k-t4", 3, "eeee5555", "bot-app", "#app", "When was app begun?"),
      r("k-r5", 3, "**web is from 2024**\n\n**Needs your call: Wait for app's date?**\n- **Option A** (recommended): Wait — it is on its way\n- **Option B**: Go on — with web's alone"),
    );
    state.agents = state.agents.map((a) => (a.id === "bot" ? { ...a, asking: [{ id: "cccc3333" }, { id: "eeee5555", workers: ["w-ask"] }] } : a));
    emit("agents", { agents: state.agents, full: true });
    for (const id of ["bot-app", "bot"]) emit("chat.reset", { id, items: CHATS[id] });
  },
  /** #app asks, notes something down, and says so: the question isn't its last word. */
  askThenMore() {
    const ts = new Date().toISOString();
    CHATS["bot-app"] = [
      { id: "am-u", kind: "user", text: "Look at the old flag", ts },
      { id: "am-q", kind: "assistant", text: "**The flag is unused**\n\n**Needs your call: keep it?**\n- **Option A** (recommended, nothing breaks): Keep it\n- **Option B**: Drop it", ts },
      { id: "am-t", kind: "tool", name: "Bash", title: "Note it", detail: "true", status: "done", ts },
      { id: "am-z", kind: "assistant", text: "Noted it down.", ts },
    ] as any;
    emit("chat.reset", { id: "bot-app", items: CHATS["bot-app"] });
  },
  /** Three questions, and much said since. */
  manyQuestions() {
    const ts = new Date().toISOString();
    const ask = (id: string, q: string) => ({ id, kind: "assistant" as const, text: `**${q} part is done**\n\n**Needs your call: ${q}?**\n- **Option A**: Yes\n- **Option B**: No`, ts });
    CHATS["bot-app"] = [ask("q1", "First"), ask("q2", "Second"), ask("q3", "Third"), ...Array.from({ length: 12 }, (_, i) => [{ id: `mu${i}`, kind: "user" as const, text: `And this ${i}?`, ts }, { id: `ma${i}`, kind: "assistant" as const, text: "Some words.\n\nMore words.\n\nThe last words.", ts }]).flat()];
    emit("chat.reset", { id: "bot-app", items: CHATS["bot-app"] });
  },
  /** #app's Shepherd at work: what is sent waits in its queue. */
  threadWorks() {
    state.agents = state.agents.map((a) => (a.id === "bot-app" ? { ...a, state: "working" as const, workingSinceMs: Date.now() } : a));
    emit("agents", { agents: state.agents, full: true });
  },
  /** Another worker asks, after w-ask did: a command nobody should approve by accident. */
  secondAsk() {
    state.agents = state.agents.map((a) => (a.id === "w-trip" ? { ...a, state: "blocked" as const, activityMs: Date.now(), prompt: { question: "Run this command?\ndropdb prod", options: [{ label: "Yes", keys: "1" }, { label: "No", keys: "2" }] } as any } : a));
    emit("agents", { agents: state.agents, full: true });
  },
  /** w-ask asks its next question at once, and the core sends it again a moment later. */
  askNext() {
    const set = () => {
      state.agents = state.agents.map((a) => (a.id === "w-ask" ? { ...a, prompt: { question: "Run this command?\nrm -rf build", options: [{ label: "Yes", keys: "1" }, { label: "No", keys: "2" }] } as any } : a));
      emit("agents", { agents: state.agents, full: true });
    };
    set();
    setTimeout(set, 100);
  },
  /** w-ask was answered: it goes on. */
  askAnswered() {
    state.agents = state.agents.map((a) => (a.id === "w-ask" ? { ...a, state: "working" as const, prompt: undefined } : a));
    emit("agents", { agents: state.agents, full: true });
  },
  /** Shepherd suggests a rule for a project that has no thread. */
  suggestElsewhere() {
    state.rules = { ...state.rules, site: { text: "", suggested: [{ id: "s2", text: "Never push to main.", ms: Date.now() }] } };
    emit("projectRules", { rules: state.rules });
  },
  /** Shepherd is asked to move its notes, and works on it. */
  notesMove() {
    state.agents = state.agents.map((a) => (a.id === "bot" ? { ...a, state: "working" as const } : a));
    emit("agents", { agents: state.agents, full: true });
    // Kept as the core keeps it: the app may ask for the chat again just after.
    const row = { id: "bot-move", kind: "user" as const, text: "[ADE] Your notes move to a new layout, once.", ts: new Date().toISOString() };
    CHATS.bot = [...(CHATS.bot ?? []), row];
    emit("chat.items", { id: "bot", items: [row] });
  },
  /** Saving the instructions takes this long, or fails. */
  slowRules: 0,
  failRules: false,
  /** Reading a project's notes fails. */
  failNotes: false,
  /** Shepherd suggests two rules for app. */
  suggestTwo() {
    state.rules = { ...state.rules, app: { text: "Branch from dev.", suggested: [{ id: "s1", text: "Run the Safari tests before you finish.", ms: 1 }, { id: "s2", text: "Films: the original first.", ms: 2 }] } };
    emit("projectRules", { rules: state.rules });
  },
  /** Shepherd suggests a rule for app. */
  suggestRule() {
    state.rules = { ...state.rules, app: { text: state.rules.app?.text ?? "Branch from dev.", suggested: [{ id: "s1", text: "Run the Safari tests before you finish.", ms: Date.now() }] } };
    emit("projectRules", { rules: state.rules });
  },
  /** #app stops on a question: the sidebar's one Shepherd row says it needs you. */
  threadBlocked() {
    state.agents = state.agents.map((a) => (a.id === "bot-app" ? { ...a, state: "blocked" as const } : a));
    emit("agents", { agents: state.agents, full: true });
  },
  /** Shepherd's turn takes its next step: a command row. */
  botStep() {
    const n = (CHATS.bot ?? []).length;
    emit("chat.items", { id: "bot", items: [{ id: `bot-step${n}-${Date.now()}`, kind: "tool", name: "Bash", title: "ade ls", detail: "ade ls", status: "done", ts: new Date().toISOString() }] });
  },
  /** Shepherd reading notes one after another: each turn ends and the next starts 300 ms later. */
  botTurns() {
    const set = (st: "working" | "done") => {
      state.agents = state.agents.map((a) => (a.id === "bot" ? { ...a, state: st } : a));
      emit("agents", { agents: state.agents, full: true });
    };
    for (let i = 0; i < 6; i++) setTimeout(() => set(i % 2 ? "done" : "working"), i * 300);
  },
  /** buildbox drops off: its agents stay, dimmed, as the hub's cached copies. */
  offline() {
    setMachines(state.machines.map((x) => (x.slug === "buildbox" ? { ...x, state: "offline" as const, lastSeenMs: new Date().setHours(14, 2, 0, 0) } : x)));
    state.agents = state.agents.map((a) => (a.machine === "buildbox" ? { ...a, machineState: "offline" as const } : a));
    emit("agents", { agents: state.agents, full: true });
  },
  online() {
    // As the core does: its agents are current by the time anything is asked of it.
    state.agents = state.agents.map((a) => ({ ...a, machineState: undefined }));
    setMachines(state.machines.map((x) => (x.slug === "buildbox" ? { ...x, state: "online" as const } : x)));
    emit("agents", { agents: state.agents, full: true });
  },
  /** buildbox refused this Mac (`devices rm`): the hub stops trying; its agents stay, cached. */
  revoked() {
    setBuildbox({ state: "revoked", error: "buildbox revoked this Mac's access." });
  },
  /** buildbox's core speaks another protocol: the hub stops trying until one is updated. */
  outdated() {
    setBuildbox({ state: "incompatible", error: "Its core speaks protocol 1; this Mac's speaks 2." });
  },
  /** This Mac's herdr-core is older than the core needs. */
  hcOld() {
    emit("connection", { connected: false, kind: "hc_too_old", error: "herdr-core 0.1.20 is too old: Shepherd needs 0.1.23 or newer." });
  },
  /** buildbox's herdr-core is older than its core needs. */
  hcOldThere() {
    setMachines(state.machines.map((x) => (x.slug === "buildbox" ? { ...x, hcConnected: false, hcProblem: "herdr-core 0.1.20 is too old: Shepherd needs 0.1.23 or newer." } : x)));
  },
  /** buildbox answers, but its herdr-core isn't running. */
  hcDown() {
    setMachines(state.machines.map((x) => (x.slug === "buildbox" ? { ...x, hcConnected: false } : x)));
  },
  /** buildbox's core is newer than this Mac's. */
  newerCore() {
    setMachines(state.machines.map((x) => (x.slug === "buildbox" ? { ...x, core: "99.0.0" } : x)));
  },
  /** "Port the parser" at work on buildbox. */
  remoteWorking() {
    state.agents = state.agents.map((x) => (x.id === "buildbox:b1" ? { ...x, state: "working" as const, workingSinceMs: Date.now() - 74_000, activity: "Unraveling…" } : x));
    emit("agents", { agents: state.agents, full: true });
  },
  /** #app's project is being explored, begun by /explore. */
  explore() {
    play.look();
    state.agents = state.agents.map((a) => (a.id === "1a2b3c4d-1111" ? ({ ...a, title: "Getting to know app", look: { question: "", survey: true } } as any) : a));
    CHATS["bot-app"] = [{ id: "ex-u", kind: "user", text: "Hello", ts: new Date().toISOString() }] as any;
    emit("agents", { agents: state.agents, full: true });
    emit("chat.reset", { id: "bot-app", items: CHATS["bot-app"], more: 0 });
  },
  /** #app had something looked into: a worker is at it; then (`done`) its answer came. */
  look(done = false, adds = "(nothing to report)") {
    const at = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
    const q = "How does syncing work?";
    CHATS["bot-app"] = [
      { id: "lk-u", kind: "user", text: q, ts: at(3) },
      { id: "lk-t", kind: "tool", name: "Bash", title: "Look into it", detail: `/home/ade/.ade/bin/ade look "${q}"`, status: "done", result: JSON.stringify({ look: "1a2b3c4d-1111", question: q, note: "x" }, null, 2), ts: at(3) },
      ...(done
        ? [
            { id: "lk-f", kind: "user", text: "[ADE] Worker “How does syncing work?” (1a2b3c4d, app) finished its turn. It looked into “How does syncing work?” and the user has its answer:\n\nThe app **polls** every five seconds and applies what changed since the last time ([sync.ts:41](/w/app/src/sync.ts:41)).\n\n- A change made here goes at once; if that fails, it waits in a queue on disk ([queue.ts:12](/w/app/src/queue.ts:12)).\n- Two changes to one item: the later one wins.\n\nI couldn't find what happens when the clock of one Mac is wrong.\n\n(The user reads this answer as it is. So don't repeat or sum it up. x)", ts: at(1) },
            { id: "lk-q", kind: "assistant", text: adds, ts: at(1) },
          ]
        : []),
    ] as any;
    const bot = { role: "bot" as const, cwd: "/home/ade/.ade/bot", project: "bot" };
    state.agents = [
      ...state.agents.filter((a) => a.role !== "bot" && a.id !== "1a2b3c4d-1111"),
      agent({ id: "bot", title: "Shepherd", ...bot, thread: { kind: "general" } }),
      agent({ id: "bot-app", title: "app", ...bot, thread: { kind: "project", project: "app" } }),
      agent({ id: "1a2b3c4d-1111", title: q, dispatched: true, by: "bot-app", workProject: "app", managed: true, project: "app", ...(done ? { state: "idle" as const, look: { question: q, done: true as const } } : { state: "working" as const, step: "Read sync.ts", workingSinceMs: Date.now() - 14_000, look: { question: q } }) } as any),
    ];
    emit("agents", { agents: state.agents, full: true });
    emit("chat.reset", { id: "bot-app", items: CHATS["bot-app"], more: 0 });
  },
  /** #app is a project on this Mac and another one on buildbox, whose leader lives there: it had something looked into. */
  leader() {
    play.look();
    const id = "buildbox:lead-app";
    const w = "buildbox:9f8e7d6c-2222";
    const at = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
    // (Its chat names its worker as it is called there, without buildbox in front.)
    CHATS[id] = [
      { id: "ld-u", kind: "user", text: "Where is the port set?", ts: at(3) },
      { id: "ld-t", kind: "tool", name: "Bash", title: "Look into it", detail: '/home/ade/.ade/bin/ade look "Where is the port set?"', status: "done", result: JSON.stringify({ look: "9f8e7d6c-2222", question: "Where is the port set?" }), ts: at(3) },
      { id: "ld-f", kind: "user", text: "[ADE] Worker “Where is the port set?” (9f8e7d6c, app) finished its turn. It looked into “Where is the port set?” and the user has its answer:\n\nIn `config.ts`.\n\n(The user reads this answer as it is. So don't repeat or sum it up. x)", ts: at(1) },
      { id: "ld-q", kind: "assistant", text: "(nothing to report)", ts: at(1) },
    ] as any;
    state.agents = [
      ...state.agents,
      agent({ id, title: "app", role: "bot", machine: "buildbox", terminal: "buildbox/t9", cwd: "/home/ade/.ade/bot", project: "bot", thread: { kind: "project", project: "app" } }),
      agent({ id: w, title: "Where is the port set?", machine: "buildbox", terminal: "buildbox/t10", dispatched: true, managed: true, by: id, workProject: "app", project: "app", state: "idle", look: { question: "Where is the port set?", done: true } } as any),
      agent({ id: "buildbox:aaaa1111-3333", title: "Change the port", machine: "buildbox", terminal: "buildbox/t11", dispatched: true, managed: true, by: id, workProject: "app", project: "app", state: "working" } as any),
    ];
    state.projectNotes["buildbox:app"] = "### Agreed\n\n- The port stays 80 on buildbox.";
    state.rules = { ...state.rules, "buildbox:app": { text: "Branch from release." } };
    emit("agents", { agents: state.agents, full: true });
    emit("projectRules", { rules: state.rules });
    emit("chat.reset", { id, items: CHATS[id], more: 0 });
  },
  /** The main chat passed work to #app, whose thread has it, and got word from “Release notes”. */
  passed() {
    const bot = { role: "bot" as const, cwd: "/home/ade/.ade/bot", project: "bot" };
    const at = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
    const long = "2026-12-30: the login page is down on test. The app itself is healthy; the check behind it asks another service, which times out.\n\nThe user chose option A: a lasting fix in a worktree of its own, tests run, and stop before merging:\n1. `auth.ts`: say which address failed, and with what.\n2. `server.ts`: answer from the cache when the other service is down.\n3. Run the tests, and report before anything is pushed.\n\nThe container is being rebuilt from #web meanwhile: leave that alone.";
    const step = (id: string, thread: string, extra: object, text: string, min: number) => ({ id, kind: "tool", name: "Bash", title: "Pass it on", detail: `/home/ade/.ade/bin/ade thread send ${thread} "…"`, status: "done", result: JSON.stringify({ thread, title: "app", queued: false, kind: "project", ...extra, passed: text }, null, 2), ts: at(min) });
    CHATS.bot = [
      { id: "pb-u", kind: "user", text: "The login page on test is broken again, can you get it fixed for good?", ts: at(9) },
      step("pb-t", "bot-app", { project: "app" }, long, 8) as any,
      { id: "pb-r", kind: "assistant", text: "Passed to #app: a lasting fix, stopping before the merge.", ts: at(8) },
      { id: "pb-n", kind: "user", text: "[From “Release notes”] The notes for 2.4 are ready to read.", ts: at(3) },
      { id: "pb-r2", kind: "assistant", text: "The 2.4 notes are ready for you to read.", ts: at(2) },
    ] as any;
    CHATS["bot-app"] = [
      { id: "pa-u", kind: "user", text: `[From the main chat] ${long}`, ts: at(8) },
      { id: "pa-r", kind: "assistant", text: "On it. The check is in `auth.ts`, and it swallows the error: a worker is on the fix.", ts: at(7) },
      { id: "pa-w", kind: "user", text: "[From “web”] [来自 #web] The gateway's address changed today.", ts: at(4) },
      { id: "pa-r2", kind: "assistant", text: "Told the worker about the new address.", ts: at(3) },
    ] as any;
    state.agents = [
      ...state.agents.filter((a) => a.role !== "bot"),
      agent({ id: "bot", title: "Shepherd", ...bot, thread: { kind: "general" } }),
      agent({ id: "bot-app", title: "app", ...bot, thread: { kind: "project", project: "app" } }),
      agent({ id: "bot-web", title: "web", ...bot, thread: { kind: "project", project: "web" } }),
      agent({ id: "bot-notes", title: "Release notes", ...bot, thread: { kind: "custom" } }),
    ];
    emit("agents", { agents: state.agents, full: true });
  },
  /** The message the CLI held is in its transcript now. */
  writeHeld() {
    if (state.held) emit("chat.items", state.held);
    state.held = undefined;
  },
  /** Every agent's turn is over. */
  allRest() {
    state.agents = state.agents.map((x) => ({ ...x, state: "idle" as const, workingSinceMs: undefined, activity: undefined }));
    emit("agents", { agents: state.agents, full: true });
  },
  /** buildbox under its long hostname. */
  longName() {
    setMachines(state.machines.map((x) => (x.slug === "buildbox" ? { ...x, name: "gpu-workstation-in-the-basement-rack-02" } : x)));
  },
  /** A second machine paired, with no agents. */
  pairLab() {
    setMachines([...state.machines, { ...BUILDBOX, slug: "lab", name: "lab", state: "offline", lastSeenMs: new Date().setHours(14, 2, 0, 0) }]);
  },
  /** An iPhone scanned the code: the core says who paired, and lists it. */
  phonePaired() {
    const d = { id: "d_1a2b3c4d", name: "Test iPhone", fingerprint: "sha256:aa11bb22", addedMs: Date.now(), online: true };
    setPhone({ ...state.phone, devices: [...state.phone.devices, d] });
    emit("phone.paired", { id: d.id, name: d.name, fingerprint: d.fingerprint });
  },
  /** Phone access on, one phone paired a while ago. */
  phoneReady() {
    setPhone({
      ...state.phone,
      enabled: true,
      relay: { endpoint: "relay.example.net:7440", useTls: false },
      hasToken: true,
      state: "connected",
      devices: [{ id: "d_99aa88bb", name: "Work iPhone", fingerprint: "sha256:cc33dd44", addedMs: now - 86_400_000, lastSeenMs: new Date().setHours(14, 2, 0, 0), online: false }],
    });
  },
  /** Nothing paired but this Mac. */
  alone() {
    setMachines([LOCAL]);
  },
  /** The newest agent's CLI took its first message: it is in the transcript, and the agent works. */
  firstSent() {
    const a = state.agents[state.agents.length - 1];
    const text = a.firstText ?? "";
    state.agents = state.agents.map((x) => (x.id === a.id ? { ...x, firstText: undefined, firstWaiting: undefined, sentAny: true, state: "working" as const } : x));
    emit("agents", { agents: state.agents, full: true });
    emit("chat.items", { id: a.id, items: [{ id: "first-u", kind: "user", text, ts: new Date().toISOString() }] });
  },
  /** The newest agent thinks: its status line's word, then another. */
  thinking() {
    const a = state.agents[state.agents.length - 1];
    const next = a.activity === "Unraveling…" ? "Pondering…" : "Unraveling…";
    state.agents = state.agents.map((x) => (x.id === a.id ? { ...x, state: "working" as const, activity: next } : x));
    emit("agents", { agents: state.agents, full: true });
  },
  /** "Fix the login form" at work: a command running for a while. */
  working() {
    state.agents = state.agents.map((x) => (x.id === "a1" ? { ...x, state: "working" as const } : x));
    emit("agents", { agents: state.agents, full: true });
    emit("chat.items", { id: "a1", items: [{ id: "t1", kind: "tool", name: "Bash", title: "Run the tests", detail: "npm test -- --watch=false", status: "running", ts: new Date(Date.now() - 74_000).toISOString() }] });
  },
  /** The hub fetched the image: the item comes again with the cache path. */
  fillImage() {
    emit("chat.items", { id: "buildbox:b1", items: [{ ...CHATS["buildbox:b1"][0], imagePaths: ["/work/.ade/remote/cache/buildbox/3f9a.png"] }] });
  },
  /** Output on every stream handed out so far, then (resetTerminal) a reset and a fresh screen. */
  termData(text: string) {
    for (let n = 1; n <= streams; n++) emit("term.data", { stream: `buildbox:${n}`, data: text });
  },
  resetTerminal() {
    for (let n = 1; n <= streams; n++) {
      emit("term.reset", { stream: `buildbox:${n}` });
      emit("term.data", { stream: `buildbox:${n}`, data: "$ fresh screen\r\n" });
    }
  },
};

/** Replaces the core client's process with this world. */
export function installFakeCore() {
  core.start = () => {
    core.running = true;
    emit("core", { running: true });
    emit("connection", { connected: true, version: "0.1.23" });
  };
  core.call = (async (m: string, p: Record<string, unknown> = {}) => {
    calls.update((l) => [...l, { m, p }]);
    return handle(m, p);
  }) as typeof core.call;
  core.notify = (m: string, p: Record<string, unknown> = {}) => calls.update((l) => [...l, { m, p }]);
}
