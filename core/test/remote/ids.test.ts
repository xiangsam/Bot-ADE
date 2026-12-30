// The hub's method table (FINAL §7.3): it covers every handler and nothing else, its D column is
// the daemon's allowlist, its CLI column is the ade socket's, and no id from a machine reaches the
// app without its machine's prefix.
import { test } from "node:test";
import assert from "node:assert/strict";
import { portableHandlers } from "../../src/handlers.ts";
import { macHandlers } from "../../src/mac.ts";
import { REMOTE_METHODS } from "../../src/remote/daemon.ts";
import { checkUrl, EVENTS, METHODS, ns, split, remoteSwarm, remoteAgent } from "../../src/remote/ids.ts";

const stub: any = { list: () => [], on() {}, off() {} };
const handlerNames = [...Object.keys(portableHandlers(stub, { dispatcher: () => undefined })), ...Object.keys(macHandlers(stub, { version: "0", logDir: "/" }))];
/** main.ts's CLI_METHODS. */
const CLI = ["hello", "bot.overview", "agents.inspect", "agents.answer", "cli.dispatch", "cli.message", "cli.archive", "cli.threads", "cli.threadRead", "cli.threadRoute", "cli.threadSend", "cli.threadAsk", "cli.rules", "cli.suggestRule", "cli.decisions", "cli.decisionsRead", "cli.profiles", "cli.routine", "cli.memory", "cli.look", "cli.today", "cli.search", "worktrees.list", "worktrees.branches", "projects.list", "machines.list", "cli.swarm"];

test("every handler has a row, and every row names a handler, machines.*, tunnel.* or push.*", () => {
  for (const h of handlerNames) assert.ok(METHODS[h], `${h} has no METHODS row`);
  for (const m of Object.keys(METHODS)) assert.ok(handlerNames.includes(m) || m.startsWith("machines.") || m.startsWith("tunnel.") || m.startsWith("push.") || m.startsWith("net.") || m === "web.open" || m === "files.show", `${m} names no handler`);
});

test("the D column is the daemon's REMOTE_METHODS, and the CLI column is the ade socket's", () => {
  const d = Object.entries(METHODS).filter(([, s]) => s.daemon).map(([m]) => m).sort();
  assert.deepEqual(d, [...REMOTE_METHODS].sort());
  const cli = Object.entries(METHODS).filter(([, s]) => s.cli).map(([m]) => m).sort();
  assert.deepEqual(cli, [...CLI].sort());
  // The bot can never reach these, whatever the machine.
  for (const m of ["agents.create", "agents.setMode", "agents.setEffort", "agents.keys", "agents.send", "term.attach", "term.input"]) assert.equal(METHODS[m].cli, undefined, m);
});

test("Shepherd's threads, routines and dream stay on this Mac", () => {
  for (const m of ["threads.list", "threads.create", "threads.archive", "routines.run", "dream.get", "dream.set", "dream.run"]) {
    assert.equal(METHODS[m].route, "L", m);
    assert.equal(METHODS[m].daemon, undefined, m);
    assert.equal(METHODS[m].cli, undefined, m);
  }
});

test("ns and split: slugs only, bare ids are local", () => {
  assert.equal(ns("buildbox", "a1"), "buildbox:a1");
  assert.deepEqual(split("buildbox:a1/sub/r:1"), { slug: "buildbox", id: "a1/sub/r:1" });
  assert.equal(split("1a2b3c4d-0000"), null);
  assert.equal(split("Build:x"), null);
  assert.equal(split(":x"), null);
});

test("URLs: only http(s) without spaces; localhost is marked", () => {
  assert.deepEqual(checkUrl("https://github.com/o/r/pull/1"), { url: "https://github.com/o/r/pull/1" });
  assert.deepEqual(checkUrl("http://127.0.0.1:3000"), { url: "http://127.0.0.1:3000", remoteLocal: true });
  assert.deepEqual(checkUrl("http://[::1]:8080/"), { url: "http://[::1]:8080/", remoteLocal: true });
  for (const local of ["http://LOCALHOST:5173", "http://127.1.2.3/", "http://0.0.0.0:8000", "http://app.localhost:3000", "http://[::]:80/", "http://[::ffff:127.0.0.1]/", "http://2130706433/"]) {
    assert.equal(checkUrl(local).remoteLocal, true, local);
  }
  for (const away of ["http://buildbox.example.net:5173", "http://192.168.1.4:5173", "http://128.0.0.1/", "http://localhost.example.com/"]) assert.equal(checkUrl(away).remoteLocal, undefined, away);
  for (const bad of ["javascript:alert(1)", "file:///etc/passwd", "vscode://x", "https://a b", "", null, 3]) assert.deepEqual(checkUrl(bad), {}, String(bad));
});

// ---- the walker: no unhandled id-like field in what reaches the app ---------------------

const SWARM = {
  id: "sw1",
  title: "Port it",
  goal: "Port it all",
  status: "active",
  createdMs: 1,
  updatedMs: 2,
  coordinator: "a1",
  seq: 2,
  members: [{ name: "coordinator", agent: "a1" }, { name: "parser", agent: "a2", heard: 1, last: { seq: 2, ms: 2, text: "x" } }, { name: "docs" }],
  tasks: [{ id: 1, title: "Parser", owner: "parser" }],
  links: [{ from: "coordinator", to: "parser", n: 1 }],
  ask: { seq: 2, from: "parser", text: "@you which?" },
};
const AGENT = {
  swarm: { id: "sw1", name: "coordinator" },
  id: "a1",
  terminal: "t1",
  title: "x",
  worktree: { id: "w1", branch: "b", repo: "/r", repoName: "r", path: "/p" },
  queued: [{ key: "q1", text: "hi", images: ["/home/ade/.ade/files/a1/x.png"], ms: 1 }],
  todos: { items: [], toolId: "i9", done: 0, total: 0, current: true },
  prompt: { question: "?", options: [] },
  sessionId: "s1",
};
const ITEMS = [
  { id: "i1", kind: "user", text: "x", imagePaths: ["/home/ade/.ade/images/a.png"] },
  { id: "i2", kind: "tool", name: "Agent", title: "t", status: "done", sub: { ref: "r1" }, workflow: { name: "w", status: "running", phases: [], agents: [{ id: "wa1", taskId: "t1" }], runId: "run1", taskId: "t2" } },
];
const REPLIES: Record<string, unknown> = {
  "agents.list": [AGENT],
  "agents.create": AGENT,
  "agents.resume": AGENT,
  "agents.fork": AGENT,
  "archive.restore": AGENT,
  "sessions.import": AGENT,
  "sessions.resume": AGENT,
  "scripts.run": AGENT,
  "cli.search": [{ id: "a1", title: "x", project: "app", chat: "agent", by: "user", ts: "2026-12-01T00:00:00Z", when: "w", text: "s" }],
  "agents.search": [{ id: "a1", title: "x", item: "i1", kind: "user", snippet: "s" }],
  "agents.inspect": { id: "a1", title: "x", items: [{ kind: "user", text: "x" }], worktree: { branch: "b", repo: "/r" } },
  "chat.open": { items: ITEMS, more: 0, agent: AGENT },
  "chat.page": { items: ITEMS, more: 0 },
  "chat.around": { items: ITEMS, more: 0, later: 0 },
  "chat.later": { items: ITEMS, later: 0 },
  "chat.users": { users: [{ id: "u1", text: "x", n: 1 }] },
  "chat.subagent": { key: "a1/sub/r1", items: ITEMS, more: 0, title: "t", sub: { ref: "r1", title: "t" } },
  "chat.subagent.page": { items: ITEMS, more: 0 },
  "scripts.list": [{ name: "dev", command: "x", service: true, source: "package.json", run: { id: "s1", state: "running", url: "http://localhost:3000" } }],
  "worktrees.list": [{ id: "w1", agentId: "a1", repo: "/r", path: "/p", branch: "b", base: "c", newBranch: true, createdMs: 1 }],
  "archive.list": [{ id: "a1", provider: "claude", cwd: "/x", dispatcher: "a0", sessionId: "s1", archivedMs: 1 }],
  "archived.search": [{ id: "a1", snippet: "x" }],
  "bot.overview": [{ id: "a1", title: "x", worktree: { branch: "b" } }],
  "cli.dispatch": { id: "a1", title: "x", folder: "/x" },
  "git.pr": { number: 1, url: "https://x/1" },
  "git.createPr": { number: 1, url: "https://x/1" },
  "swarms.list": [SWARM],
  "swarm.start": { swarm: SWARM, agent: AGENT },
  "swarm.board": { id: "sw1", seq: 2, posts: [{ seq: 1, from: "coordinator", to: ["parser"], text: "x", ms: 1 }] },
  "swarm.post": { seq: 3, from: "you" },
  "swarm.dismiss": null,
  "swarm.pause": null,
  "swarm.resume": null,
  "swarm.end": null,
  "swarm.remove": null,
};
const EVENT_FIXTURES: Record<string, unknown> = {
  agents: { agents: [AGENT], full: true },
  worktrees: {},
  turns: { id: "a1" },
  "agent.removed": { id: "a1" },
  "composer.fill": { id: "a1", text: "x" },
  "chat.items": { id: "a1", items: ITEMS },
  "chat.reset": { id: "a1/sub/r1", items: ITEMS, more: 0, sub: { ref: "r1", title: "t" } },
  "term.data": { stream: "d1", data: "x" },
  "term.closed": { stream: "d1", reason: "x" },
  "term.reset": { stream: "d1" },
  notice: { text: "x" },
  swarms: { swarms: [SWARM] },
};

const ID_LIKE = /^(id|.*Id|stream|key|dispatcher)$/;
/** Inside a chat row everything is the row's own (item ids, refs, a workflow's ids); a queued
 * message's key is a queue key; a to-do list's toolId is a row id. */
const EXEMPT = [/\.items\[\d+\]/, /\.users\[\d+\]/, /\.queued\[\d+\]\.key$/, /\.todos\.toolId$/, /\.tasks\[\d+\]\.id$/, /\.sessionId$/];

function walk(v: unknown, path: string, bad: string[]): void {
  if (Array.isArray(v)) return v.forEach((x, i) => walk(x, `${path}[${i}]`, bad));
  if (!v || typeof v !== "object") return;
  for (const [k, x] of Object.entries(v)) {
    const p = `${path}.${k}`;
    if (EXEMPT.some((r) => r.test(p))) continue;
    if (ID_LIKE.test(k) && x !== undefined && !(typeof x === "string" && x.startsWith("buildbox:"))) bad.push(`${p}=${JSON.stringify(x)}`);
    walk(x, p, bad);
  }
}

test("a machine's swarms are rebuilt field by field: its members' ids namespaced, what isn't as it should be left out", () => {
  const s = remoteSwarm({ ...SWARM, machine: "local", extra: { id: "a9" }, status: "weird", seq: "9", stopped: "yes", members: [...SWARM.members, null, { agent: "a3" }, { name: "x", agent: 7, last: "no" }], tasks: "none", links: [{ from: 1, to: "x" }], ask: { seq: 1 } }, "buildbox");
  assert.equal(s.id, "buildbox:sw1");
  assert.equal(s.machine, "buildbox");
  assert.equal(s.coordinator, "buildbox:a1");
  assert.equal(s.extra, undefined);
  assert.equal(s.status, "active");
  assert.equal(s.seq, 0);
  assert.deepEqual(s.members.map((m: any) => [m.name, m.agent]), [["coordinator", "buildbox:a1"], ["parser", "buildbox:a2"], ["docs", undefined], ["x", undefined]]);
  assert.deepEqual([s.tasks, s.links, s.ask, s.stopped], [[], [], undefined, undefined]);
  for (const bad of [null, 1, {}, { id: "sw1" }, { coordinator: "a1" }]) assert.equal(remoteSwarm(bad, "buildbox"), null);
  assert.equal(EVENTS.swarms!({ swarms: "x" }, "buildbox", "b"), undefined);
  const b: any = METHODS["swarm.board"].reply!({ id: "sw1", seq: 3, posts: [{ seq: 1, from: "p", to: [1, "you"], text: "x", ms: 1, kind: "evil" }, { seq: 2 }, "x"] }, "buildbox", "b");
  assert.deepEqual(b, { id: "buildbox:sw1", seq: 3, posts: [{ seq: 1, from: "p", to: ["you"], text: "x", ms: 1 }] });
  // An agent's place in one, too.
  assert.deepEqual(remoteAgent({ id: "a1", swarm: { id: "sw1", name: "p", quiet: true, ask: "?", z: 1 } }, "buildbox").swarm, { id: "buildbox:sw1", name: "p", quiet: true, ask: "?" });
  assert.equal("swarm" in remoteAgent({ id: "a1", swarm: "sw1" }, "buildbox"), false);
});

test("the walker: every id-like field of every reply and event comes back namespaced", () => {
  const x = { image: () => "", stream: (s: string) => `buildbox:${s}` };
  for (const [m, r] of Object.entries(REPLIES)) {
    const f = METHODS[m].reply;
    assert.ok(f, `${m} has a reply rule`);
    const bad: string[] = [];
    walk(f!(structuredClone(r), "buildbox", "Build Box", x), m, bad);
    assert.deepEqual(bad, [], m);
  }
  // Every row that answers with ids has a fixture here.
  for (const [m, s] of Object.entries(METHODS)) if (s.reply) assert.ok(m in REPLIES, `${m} has no fixture`);
  for (const [ev, d] of Object.entries(EVENT_FIXTURES)) {
    const f = EVENTS[ev];
    assert.ok(f, ev);
    const bad: string[] = [];
    walk(f!(structuredClone(d), "buildbox", "Build Box", x), ev, bad);
    assert.deepEqual(bad, [], ev);
  }
  // Image paths never pass as they are; with no cache they're "".
  const open: any = METHODS["chat.open"].reply!(structuredClone(REPLIES["chat.open"]), "buildbox", "b");
  assert.deepEqual(open.items[0].imagePaths, [""]);
  assert.equal(open.items[1].sub.ref, "r1");
  // So are a queued message's images; and no remote agent passes as the bot.
  assert.deepEqual(open.agent.queued[0].images, [""]);
  assert.equal((METHODS["agents.create"].reply!({ ...AGENT, role: "bot" }, "buildbox", "b") as any).role, undefined);
});

test("deny by default: unknown events are not in the table, local-only ones are dropped", () => {
  assert.equal(EVENTS["secret.thing"], undefined);
  for (const k of ["constructor", "toString", "__proto__", "isPrototypeOf"]) {
    assert.equal(EVENTS[k], undefined, k);
    assert.equal(METHODS[k], undefined, k);
  }
  assert.equal(EVENTS.routines, null);
  assert.equal(EVENTS.connection, null);
  assert.equal(EVENTS.notice!({ text: "hi" }, "buildbox", "Build Box").text, "Build Box: hi");
});

test("a remote swarm's stall comes with the command that has run on for hours", () => {
  const sw = { id: "sw1", title: "Bench", status: "active", coordinator: "a1", seq: 1, members: [{ name: "coordinator", agent: "a1" }], tasks: [], links: [], stalled: true, behind: "bench: make bench" };
  const [out] = METHODS["swarms.list"].reply!([sw], "buildbox", "Build Box") as any[];
  assert.deepEqual([out.stalled, out.behind], [true, "bench: make bench"]);
  const [plain] = METHODS["swarms.list"].reply!([{ ...sw, behind: { x: 1 } }], "buildbox", "Build Box") as any[];
  assert.equal(plain.behind, undefined);
});
