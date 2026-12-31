// A swarm on the fake core: its coordinator and two workers in the sidebar, the strip over the
// composer, and the pane (board, members, map). The strip of buttons at the top plays the core.
import { setOpenSwarms } from "../src/lib/swarms";
import { mount, Text, View } from "nsh";
import { Button as BaseButton } from "nsh/base";
import { Window } from "nsh/desktop";
import type { Agent, Swarm, SwarmPost } from "../src/lib/core";
import { BUILDBOX, calls, emit, installFakeCore, play, state } from "./fake-core";

installFakeCore();
const t0 = Date.now() - 10 * 60_000;
const base = state.agents[0]!;
const member = (id: string, name: string, a: Partial<Agent> = {}): Agent => ({ ...base, id, title: name, effort: undefined, model: "opus", modeLabel: "Accept edits", state: "idle", activityMs: Date.now() - 30_000, swarm: { id: "sw0", name }, ...a });
state.agents = [
  { ...base, id: "a1", title: "Speed up the test suite", model: "opus", modeLabel: "Accept edits", state: "idle", activityMs: Date.now() - 40_000, swarm: { id: "sw0", name: "coordinator" } },
  member("w1", "profiler", { state: "working", workingSinceMs: Date.now() - 95_000 }),
  member("w2", "fixtures", { provider: "codex", providerLabel: "Codex", model: "gpt-5.5" }),
  { ...base, id: "x1", title: "Write the changelog", effort: undefined, activityMs: Date.now() - 3_600_000 },
];
const post = (seq: number, from: string, to: string[], text: string, more: Partial<SwarmPost> = {}): SwarmPost => ({ seq, from, to, text, ms: t0 + seq * 60_000, ...more });
state.boards.sw0 = [
  post(1, "coordinator", ["profiler", "fixtures"], "@profiler find the ten slowest tests and why.\n@fixtures stop each test making its own database. Work in `test/fixtures/` only."),
  post(2, "profiler", ["coordinator"], "@coordinator the ten slowest take **41 s of 63 s**:\n\n| Test | Time |\n| --- | ---: |\n| `sync.test.ts` | 12.4 s |\n| `import.test.ts` | 8.1 s |\n\nEight of them wait on a real timer."),
  post(3, "fixtures", ["profiler"], "@profiler is `sync.test.ts` yours? It opens the database twice."),
  post(4, "profiler", ["fixtures"], "@fixtures take it. I only touch the timers.\n\n```ts\nvi.useFakeTimers(); // @fixtures stays as typed in code\n```"),
  post(5, "monitor", ["coordinator"], "@coordinator fixtures stopped with an error and was started again."),
  post(6, "fixtures", ["coordinator"], "One database per file now, rolled back after each test. Suite: 63 s to 22 s.", { kind: "done" }),
];
const swarm: Swarm = {
  id: "sw0",
  title: "Speed up the test suite",
  goal: "Make the test suite run in under 20 seconds without dropping a test",
  status: "active",
  createdMs: t0,
  updatedMs: Date.now(),
  coordinator: "a1",
  seq: 6,
  members: [
    { name: "coordinator", agent: "a1", last: { seq: 1, ms: t0, text: "@profiler find the ten slowest tests and why." } },
    { name: "profiler", agent: "w1", last: { seq: 4, ms: t0, text: "@fixtures take it. I only touch the timers." } },
    { name: "fixtures", agent: "w2", last: { seq: 6, ms: t0, text: "One database per file now, rolled back after each test." } },
    { name: "verifier" },
  ],
  tasks: [
    { id: 1, title: "Replace real timers in the slow tests", owner: "profiler" },
    { id: 2, title: "Share one database per test file", owner: "fixtures", doneMs: Date.now() },
  ],
  links: [{ from: "coordinator", to: "profiler", n: 1 }, { from: "coordinator", to: "fixtures", n: 1 }, { from: "profiler", to: "coordinator", n: 1 }, { from: "profiler", to: "fixtures", n: 6 }, { from: "fixtures", to: "profiler", n: 1 }, { from: "fixtures", to: "coordinator", n: 1 }],
};
state.swarms = [swarm];
state.chats.a1 = [
  { id: "u1", kind: "user", text: swarm.goal, ts: new Date(t0).toISOString(), swarm: { kind: "start" } },
  { id: "r1", kind: "assistant", text: "I split it in two: slow timers, and shared fixtures.", ts: new Date(t0 + 30_000).toISOString() },
  { id: "u2", kind: "user", text: "@fixtures: One database per file now.", ts: new Date(t0 + 400_000).toISOString(), swarm: { kind: "posts", posts: [{ seq: 2, from: "profiler", text: "The ten slowest take **41 s of 63 s**." }, { seq: 6, from: "fixtures", text: "One database per file now, rolled back after each test." }] } },
  { id: "r2", kind: "assistant", text: "Fixtures are done. Waiting for the timers.", ts: new Date(t0 + 420_000).toISOString() },
];
state.chats.w1 = [{ id: "b1", kind: "user", text: "Find the ten slowest tests and why they are slow.", ts: new Date(t0).toISOString(), swarm: { kind: "brief" } }];
state.chats.x1 = [{ id: "u1", kind: "user", text: "Write the changelog" }];

const change = (p: Partial<Swarm>) => {
  state.swarms = state.swarms.map((s) => (s.id === "sw0" ? { ...s, ...p } : s));
  emit("swarms", { swarms: state.swarms });
};
const say = (...a: Parameters<typeof post>) => {
  const p = { ...post(...a), ms: Date.now() };
  state.boards.sw0 = [...state.boards.sw0!, p];
  change({ seq: p.seq });
  return p;
};
const agents = (f: (a: Agent) => Agent) => {
  state.agents = state.agents.map(f);
  emit("agents", { agents: state.agents, full: true });
};

/** A team with a long board, each talking to a few: what the graph is for. */
const big = (n: number) => {
  const known = ["lander", "mainweb", "window", "guitests", "speed", "gpu", "motion", "checker", "sweep", "layout", "diagrams", "events", "paint", "linux"];
  const names = Array.from({ length: n }, (_, i) => known[i] ?? `worker-${i}`);
  const more = names.map((x, i) => member(`g${i}`, x, { state: i === 3 ? "blocked" : i % 3 ? "working" : "idle", ...(i % 4 === 1 ? { provider: "codex" as const, providerLabel: "Codex" } : {}) }));
  state.agents = [...state.agents.filter((a) => !a.swarm || a.id === "a1"), ...more];
  emit("agents", { agents: state.agents, full: true });
  const at = (k: number) => names[k % n]!;
  state.boards.sw0 = Array.from({ length: 120 }, (_, i) => {
    const [from, to] = i % 4 === 0 ? ["coordinator", at(i * 3)] : i % 4 === 1 ? [at(i * 5), "coordinator"] : i % 4 === 2 ? [at(i * 7), at(0)] : [at(0), at(i * 11 + 1)];
    return post(i + 1, from, i === 90 ? ["you"] : from === to ? ["coordinator"] : [to], `@${to} go test ./web ./page in step ${i} on my staging tree`);
  });
  const n2 = new Map<string, number>();
  for (const p of state.boards.sw0) for (const t of p.to) n2.set(`${p.from} ${t}`, (n2.get(`${p.from} ${t}`) ?? 0) + 1);
  change({
    seq: 120,
    members: [{ name: "coordinator", agent: "a1" }, ...more.map((a) => ({ name: a.title, agent: a.id }))],
    tasks: names.slice(0, 7).map((o, i) => ({ id: i + 1, title: `Task ${i}`, owner: o, doneMs: i % 3 ? undefined : Date.now() })),
    links: [...n2].map(([k, c]) => ({ from: k.split(" ")[0]!, to: k.split(" ")[1]!, n: c })),
  });
};

/** The same swarm, on buildbox: its members are agents there. `swarms`: its core runs them. */
const remote = (swarms: boolean) => {
  state.machines = state.machines.map((m) => (m.slug === "buildbox" ? { ...BUILDBOX, swarms: swarms || undefined } : m));
  emit("machines", { machines: state.machines });
  const there = (id: string) => `buildbox:${id}`;
  state.agents = [
    ...state.agents,
    ...state.agents.filter((a) => a.swarm?.id === "sw0").map((a) => ({ ...a, id: there(a.id), machine: "buildbox", title: `${a.title} there`, swarm: { ...a.swarm!, id: there("sw0") } })),
    { ...base, id: there("x1"), machine: "buildbox", title: "Remote changelog", activityMs: Date.now() - 3_600_000 },
  ];
  state.chats[there("x1")] = [{ id: "u1", kind: "user", text: "Write the changelog" }];
  state.chats[there("a1")] = state.chats.a1!;
  if (swarms) {
    state.boards[there("sw0")] = state.boards.sw0!;
    state.swarms = [...state.swarms, { ...swarm, id: there("sw0"), machine: "buildbox", title: "Remote suite", coordinator: there("a1"), members: swarm.members.map((m) => ({ ...m, agent: m.agent && there(m.agent) })), ask: { seq: 3, from: "fixtures", text: "@you is it yours?" } }];
  }
  emit("swarms", { swarms: state.swarms });
  emit("agents", { agents: state.agents, full: true });
};

const Control = (props: { label: string; run: () => void }) => (
  <BaseButton onPress={props.run} accessibilityLabel={props.label} class="h-[14px] px-1">
    <Text class="text-[9px] text-faint">{props.label}</Text>
  </BaseButton>
);

Promise.all([import("../src/store"), import("../src/features/Sidebar"), import("../src/features/AgentView"), import("../src/features/Shell"), import("../src/features/NewMenu")]).then(([store, { Sidebar }, { AgentView }, { EmptyState }, { lastProvider }]) => {
  store.startStore();
  const first = setInterval(() => store.agentById("a1") && (clearInterval(first), store.select("a1")), 20);
  mount(() => (
    <Window id="main" defaultSize={{ width: 1280, height: 800 }}>
      <View class="flex-1">
        <View class="min-h-[16px] flex-row flex-wrap items-center gap-1">
          <Text class="text-[1px] opacity-0">{`calls: ${JSON.stringify(calls().filter((c) => c.m.startsWith("swarm.") && c.m !== "swarm.board").map((c) => [c.m, c.p]))}`}</Text>
          <Text class="text-[1px] opacity-0">{`boards: ${JSON.stringify(calls().filter((c) => c.m === "swarm.board").map((c) => c.p.since))}`}</Text>
          <Text class="text-[1px] opacity-0">{`sends: ${JSON.stringify(calls().filter((c) => c.m === "agents.send").map((c) => c.p.text))}`}</Text>
          <Text class="text-[1px] opacity-0">{`selected: ${store.selectedAgentId() ?? ""}`}</Text>
          <Text class="text-[1px] opacity-0">{`needs: ${store.timeSections().needs.map((a) => a.id).join()} working: ${store.timeSections().working.map((a) => a.id).join()} order: ${store.sidebarOrder().map((a) => a.id).join()}`}</Text>
          <Text class="text-[1px] opacity-0">{`toasts: ${store.toastList().map((t) => t.title).join(" | ")}`}</Text>
          <Text class="text-[1px] opacity-0">{`draft: ${store.draftOf(store.selectedAgentId() ?? "")}`}</Text>
          <Text class="text-[1px] opacity-0">{`opened: ${JSON.stringify(calls().filter((c) => c.m === "prefs.set" && c.p.openSwarms).map((c) => c.p.openSwarms))}`}</Text>
          <Control label="Play ask" run={() => { const p = say(7, "profiler", ["you"], "@you may I raise the Node version to 24? Two tests need it."); change({ ask: { seq: p.seq, from: "profiler", text: p.text } }); }} />
          <Control label="Play post" run={() => void say((state.swarms.find((s) => s.id === "sw0")?.seq ?? 0) + 1, "profiler", ["coordinator"], "Timers are fake everywhere now.")} />
          <Control label="Play long post" run={() => void say((state.swarms.find((s) => s.id === "sw0")?.seq ?? 0) + 1, "fixtures", ["coordinator"], Array.from({ length: 40 }, (_, i) => `Line ${i + 1} of the report.`).join("\n\n"))} />
          <Control label="Play rest" run={() => agents((a) => (a.id === "w1" ? { ...a, state: "idle", workingSinceMs: undefined } : a))} />
          <Control label="Play blocked" run={() => agents((a) => (a.id === "w1" ? { ...a, state: "blocked", statusMsg: "Run npm test?" } : a))} />
          <Control label="Play two asks" run={() => change({ ask: { seq: 6, from: "fixtures", text: "@you may I drop SQLite?", of: 2 } })} />
          <Control label="Play no ask" run={() => change({ ask: undefined })} />
          <Control label="Play stopped" run={() => { agents((a) => (a.id === "a1" ? { ...a, state: "ended" } : a)); change({ stopped: true }); }} />
          <Control label="Play lose boards" run={() => (state.loseBoards = true)} />
          <Control label="Play find boards" run={() => (state.loseBoards = false)} />
          <Control label="Play terminal" run={() => lastProvider.set("shell")} />
          <Control label="Play stalled" run={() => change({ stalled: true })} />
          <Control label="Play done" run={() => change({ status: "done", endedMs: Date.now(), summary: "22 s" })} />
          <Control
            label="Play models"
            run={() => store.setSetting("swarmModels", { local: [{ provider: "codex", model: "gpt-5.5" }], buildbox: [{ provider: "claude", model: "opus" }] })}
          />
          <Control label="Play new" run={() => store.startNewSwarm({ path: "/home/ade/app" })} />
          <Control label="Play select other" run={() => store.select("x1")} />
          <Control label="Play select lead" run={() => store.select("a1")} />
          <Control label="Play archive lead" run={() => void store.archiveAgent("a1")} />
          <Control label="Play remote" run={() => remote(true)} />
          <Control label="Play old remote" run={() => remote(false)} />
          <Control label="Play select remote" run={() => store.select("buildbox:a1")} />
          <Control label="Play select remote other" run={() => store.select("buildbox:x1")} />
          <Control label="Play remote new" run={() => store.startNewSwarm({ path: "/home/ade/app", machine: "buildbox" })} />
          <Control label="Play away" run={() => play.offline()} />
          <Control label="Play back" run={() => play.online()} />
          <Control label="Play slow" run={() => void (state.slowSwarm = 900)} />
          <Control label="Play lose a start" run={() => void (state.loseStarts = 1)} />
          <Control label="Play lose a post" run={() => void (state.losePosts = 1)} />
          <Control label="Play behind" run={() => agents((a) => (a.id === "w1" ? { ...a, state: "done", workingSinceMs: undefined, tasks: [{ id: "t1", kind: "shell", title: "npm run bench", status: "running" }], waitsFor: { kind: "shell", title: "npm run bench", n: 1 } } as any : a))} />
          <Control label="Play all blocked" run={() => agents((a) => (/^(w|m)\d/.test(a.id) ? { ...a, state: "blocked", statusMsg: "Run npm test?" } : a))} />
          <Control label="Play kept open" run={() => setOpenSwarms(["sw0"])} />
          <Control label="Play a big swarm" run={() => big(14)} />
          <Control label="Play a huge swarm" run={() => big(48)} />
          <Control label="Play many" run={() => {
            const names = ["parser", "lexer", "docs-writer", "reviewer", "release-notes", "benchmarks", "windows-port"];
            const more = names.map((n, i) => member(`m${i}`, n, { state: i % 2 ? "working" : "idle", workingSinceMs: Date.now() - 20_000 }));
            state.agents = [...state.agents, ...more];
            emit("agents", { agents: state.agents, full: true });
            change({ members: [...state.swarms.find((s) => s.id === "sw0")!.members, ...more.map((a) => ({ name: a.title, agent: a.id }))], links: [...swarm.links, ...names.flatMap((n) => [{ from: "coordinator", to: n, n: 1 }, { from: n, to: "coordinator", n: 3 }]), { from: "profiler", to: "you", n: 1 }] });
          }} />
        </View>
        <View class="min-h-0 flex-1 flex-row">
          <Sidebar />
          <View class="flex-1 bg-background">{store.selectedAgentId() ? <AgentView id={store.selectedAgentId()!} /> : <EmptyState />}</View>
        </View>
      </View>
    </Window>
  ));
});
