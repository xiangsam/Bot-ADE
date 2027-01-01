// Alma's phone app with Shepherd in Alma's place: a phone built from the protocol (the initiator's
// side of e2e.ts) against the real host, over a hub with this Mac's agents and one fake Linux machine.
import assert from "node:assert/strict";
import { createECDH, randomBytes } from "node:crypto";
import { once } from "node:events";
import { after, test } from "node:test";
import { WebSocket, WebSocketServer } from "ws";
import { AlmaApi, dimHint, gaveBack } from "../../src/alma/api.ts";
import { Opener, routingToken, Sealer, sessionKeys } from "../../src/alma/e2e.ts";
import { AlmaHost, pairLink } from "../../src/alma/host.ts";
import { answerOf, askedOn, drawCard, wordsOf } from "../../src/alma/ask.ts";
import { agyPlan } from "../../src/agy.ts";
import { parsePrompt } from "../../src/prompt.ts";
import { launchArgs, ownModes } from "../../src/providers.ts";
import { accessOf, deltaOf, itemsOf, sessionOf, snapshotOf, statusOf } from "../../src/alma/shapes.ts";
import { DirectWay, RelayWay, type WayState } from "../../src/alma/ways.ts";
import { ChatShare } from "../../src/remote/phone.ts";
import { FakeMachine, makeHub, record, tick, until } from "./hubkit.ts";

const code = randomBytes(32).toString("base64url");
const done: (() => unknown)[] = [];
after(async () => {
  for (const f of done.reverse()) await f();
});

/** The app's end of the channel. */
class Phone {
  frames: any[] = [];
  closed = false;
  #ws: WebSocket;
  #out!: Sealer;
  #in!: Opener;
  #n = 0;
  ready: Promise<void>;
  constructor(url: string, k = code) {
    const ws = (this.#ws = new WebSocket(`${url}/c/${routingToken(k)}/__alma_e2e__`));
    const e = createECDH("prime256v1");
    const pub = e.generateKeys();
    const nonce = randomBytes(16);
    ws.on("close", () => (this.closed = true));
    ws.on("error", () => (this.closed = true));
    this.ready = new Promise((ok, no) => {
      ws.on("close", () => no(new Error("closed")));
      ws.on("error", no);
      ws.on("open", () => ws.send(JSON.stringify({ t: "hi", epk: pub.toString("base64url"), n: nonce.toString("base64url"), bin: 1, gz: 1, sb: 1, rw: 1, so: 1 })));
      ws.on("message", (d, binary) => {
        if (binary) {
          const p = this.#in.open(d as Buffer);
          if (p) this.frames.push(JSON.parse(p.toString()));
          return;
        }
        const m = JSON.parse(String(d));
        if (m.t !== "hi") return;
        for (const x of ["bin", "gz", "sb", "rw", "so"]) assert.equal(m[x], undefined, `${x} isn't taken up`);
        const rp = Buffer.from(m.epk, "base64url");
        const keys = sessionKeys({ shared: e.computeSecret(rp), code: k, initiatorPub: pub, responderPub: rp, initiatorNonce: nonce, responderNonce: Buffer.from(m.n, "base64url") });
        if (!keys.confirmR.equals(Buffer.from(m.cr, "base64url"))) {
          ws.send(JSON.stringify({ t: "err", message: "auth-failed" }));
          return no(new Error("wrong code"));
        }
        this.#out = new Sealer(keys.c2s);
        this.#in = new Opener(keys.s2c);
        ws.send(JSON.stringify({ t: "ok", ci: keys.confirmI.toString("base64url") }));
        ok();
      });
    });
    this.ready.catch(() => {});
    done.push(() => ws.terminate());
  }
  drop() {
    this.#ws.terminate();
  }
  raw(d: Buffer | string) {
    this.#ws.send(d);
  }
  seal(f: unknown) {
    return this.#out.seal(Buffer.from(JSON.stringify(f)));
  }
  put(f: unknown) {
    this.#ws.send(this.seal(f));
  }
  async http(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<{ status: number; headers: any; body: Buffer; json: any }> {
    const id = `h${++this.#n}`;
    const b = body === undefined ? undefined : (Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body))).toString("base64url");
    this.put({ t: "hreq", id, method, path, headers, ...(b ? { b } : {}) });
    await until(() => this.frames.some((f) => f.id === id && (f.t === "hend" || f.t === "herr")), 3000, `${method} ${path}`);
    const mine = this.frames.filter((f) => f.id === id);
    const all = Buffer.concat(mine.filter((f) => f.t === "hchunk").map((f) => Buffer.from(f.b, "base64url")));
    let json: any;
    try {
      json = JSON.parse(all.toString());
    } catch {}
    return { status: mine[0].status, headers: mine[0].headers, body: all, json };
  }
  open(path: string) {
    const id = `w${++this.#n}`;
    this.put({ t: "wopen", id, path });
    const said = () => this.frames.filter((f) => f.id === id && f.t === "wmsg").map((f) => JSON.parse(f.s));
    return { id, said, is: (t: string) => this.frames.some((f) => f.id === id && f.t === t), close: () => this.put({ t: "wclose", id }) };
  }
  rpc(method: string, params: unknown, key?: string) {
    return this.http("POST", "/api/herdr/rpc", { method, params }, key ? { "X-Alma-Idempotency-Key": key } : {}).then((r) => r.json);
  }
}

const agent = (id: string, x: any = {}) => ({ id, terminal: "t1", provider: "claude", providerLabel: "Claude Code", cwd: "/w/app", project: "app", title: `Agent ${id}`, state: "idle", turn: 1, unread: false, createdMs: 1000, activityMs: 120_000, items: 3, ...x });
const row = (n: number, kind = "assistant") => ({ id: `r${n}`, kind, text: `row ${n}`, ts: "2026-12-27T01:02:03Z" });

/** A Mac with two agents and a thread, and a Linux machine with one, behind the real hub. */
async function world() {
  const calls: { m: string; p: any }[] = [];
  const rows = Array.from({ length: 150 }, (_, i) => row(i, i % 10 ? "assistant" : "user"));
  const agents = [agent("a1"), agent("sh", { provider: "shell" }), agent("t1", { thread: { kind: "general" }, title: "Main chat", cwd: "/home/.ade/bot" })];
  const note = (m: string, r: (p: any) => unknown) => (p: any) => (calls.push({ m, p }), r(p));
  const prefs: any = {};
  const windowOf = (p: any) => {
    const to = p.before ? rows.findIndex((x) => x.id === p.before) : rows.length;
    const from = Math.max(0, to - (p.limit ?? 60));
    return { items: rows.slice(from, to), more: from };
  };
  const local: any = {
    "agents.list": () => agents,
    "projects.list": () => [{ path: "/w/app", name: "app" }, { path: "/w/idle", name: "idle" }],
    "chat.open": note("chat.open", windowOf),
    "chat.page": note("chat.page", windowOf),
    "chat.close": note("chat.close", () => null),
    "chat.users": () => ({ users: [{ id: "r0", text: "row 0", n: 1 }] }),
    "agents.send": note("agents.send", () => ({ started: true })),
    "agents.seen": note("agents.seen", () => null),
    "agents.keys": note("agents.keys", () => ({})),
    "agents.interrupt": note("agents.interrupt", () => ({})),
    "agents.queue": note("agents.queue", () => ({ key: "k" })),
    "agents.sendQueued": note("agents.sendQueued", () => ({})),
    "agents.setMode": note("agents.setMode", (p) => {
      if (p.id === "m1") throw new Error("Bypass permissions isn't available in this session (it's on Manual).");
      return { mode: p.mode };
    }),
    "agents.rewind": note("agents.rewind", () => ({})),
    "agents.archive": note("agents.archive", () => ({})),
    "agents.pin": note("agents.pin", () => ({})),
    "threads.create": note("threads.create", () => agent("t9", { thread: { kind: "custom" } })),
    "archive.list": () => [{ id: "x1", provider: "claude", archivedMs: 1 }],
    "agents.resumeAt": note("agents.resumeAt", () => null),
    "threads.archive": note("threads.archive", () => ({})),
    "swarms.list": () => [{ id: "s", coordinator: "a1", status: "active" }],
    "prefs.get": () => prefs,
    "prefs.set": (p: any) => Object.assign(prefs, p),
    "providers.modes": () => ({ claude: { label: "Permissions", options: [], own: "bypassPermissions" }, codex: { label: "Access", options: [], own: "on-request" }, pi: { label: "Thinking", options: [{ id: "low" }, { id: "high" }] } }),
    "providers.models": () => ({ claude: { models: [{ id: "opus", label: "Opus" }], default: "opus" }, codex: { models: [{ id: "gpt", label: "GPT", efforts: ["low", "ultra"], defaultEffort: "low" }], default: "gpt" }, agy: { models: [{ id: "g4", label: "Gemini 4", efforts: ["low", "high"] }] } }),
    "providers.efforts": () => ({ codex: ["low", "high"] }),
    "chat.subagent": note("chat.subagent", (p) => ({ key: `${p.id}/sub/${p.ref}`, items: [row(1)], more: 0 })),
    "chat.subagent.close": note("chat.subagent.close", () => null),
    "agents.screen": note("agents.screen", () => "Do you want to proceed?\n❯ 1. Yes\n  2. No\n\n"),
    "agents.create": note("agents.create", (p) => agent(`n${calls.filter((c) => c.m === "agents.create").length}`, { provider: p.provider, cwd: p.cwd, title: "New", blank: !p.prompt })),
    "term.attach": note("term.attach", () => ({ stream: "s1" })),
    "term.input": note("term.input", () => null),
    "term.detach": note("term.detach", () => null),
  };
  const box = new FakeMachine({
    "agents.list": () => [agent("r1", { title: "On the box", provider: "codex", cwd: "/srv/api", project: "api", state: "blocked", prompt: { question: "Which database should it use?" } })],
    "projects.list": () => [{ path: "/srv/api", name: "api" }],
    "providers.modes": () => ({ claude: { label: "Permissions", options: [] } }),
    "providers.models": () => ({ claude: { models: [{ id: "opus", label: "Opus" }], default: "opus" } }),
    "agents.create": (p) => agent("r9", { provider: p.provider, cwd: p.cwd }),
    "chat.open": () => ({ items: [row(1, "user")], more: 0, agent: {} }),
    "chat.close": () => null,
    "agents.send": () => ({ started: true }),
    "agents.putChunk": (p) => (p.final ? { path: `/srv/.ade/files/r1/${p.name}` } : { ok: true }),
  });
  let host: AlmaHost | undefined;
  const kit = makeHub({ recs: [record("box")], machines: { box }, local, mgr: { list: () => agents, followRemote: () => {} } as any });
  done.push(() => kit.done());
  await until(() => !!kit.hub.agent("box:r1"), 3000, "the box's agents");
  const share = new ChatShare((m, p, via) => kit.hub.request(m, p, via));
  const hub = { request: (m: string, p: any) => share.request("alma", m, p, "app") as Promise<any>, notify: (m: string, p: any) => kit.hub.notify(m, p), machines: () => kit.hub.machines(), seen: (id: string) => share.seen(id) };
  const emitted: any[] = [];
  host = new AlmaHost({ home: kit.home, hub, version: "9.9.9", emit: (_ev, d) => emitted.push(d), log: () => {} });
  done.push(() => host!.stop());
  return { kit, box, calls, rows, agents, prefs, hub, host, emitted, of: (m: string) => calls.filter((c) => c.m === m).map((c) => c.p) };
}

/** An AlmaApi straight on the network, on a port of the system's choosing. */
async function served(w: Awaited<ReturnType<typeof world>>, timing = {}) {
  const api = new AlmaApi({ hub: w.hub, name: () => "Test Mac", deviceId: "dev-1", version: "9.9.9", log: () => {}, timing: { settleMs: 5, typeMs: 5, tickMs: 50, lingerMs: 40, ...timing } });
  let phones = 0;
  const port = await new Promise<number>((r) => {
    const way = new DirectWay({ code, api, port: 0, host: "127.0.0.1", log: () => {}, onState: () => {}, onPhones: (n) => (phones = n), onListen: r });
    done.push(() => (way.stop(), api.stop()));
  });
  const p = new Phone(`ws://127.0.0.1:${port}`);
  await p.ready;
  return { api, p, port, phones: () => phones };
}

test("sealed frames open once, in any order inside the window, and never when changed", () => {
  const k = randomBytes(32);
  const [s, o] = [new Sealer(k), new Opener(k)];
  const [a, b] = [s.seal(Buffer.from("a")), s.seal(Buffer.from("b"))];
  assert.equal(String(o.open(b)), "b");
  assert.equal(String(o.open(a)), "a");
  assert.equal(o.open(a), null, "a replay is dropped");
  const c = s.seal(Buffer.from("c"));
  c[14]! ^= 1;
  assert.throws(() => o.open(c));
  for (let i = 0; i < 3000; i++) o.open(s.seal(Buffer.from("x")));
  assert.equal(o.open(b), null, "and one older than the window");
});

test("only the pairing code gets in, and nothing is answered outside the encrypted channel", async () => {
  const w = await world();
  const { p, port, phones } = await served(w);
  await until(() => phones() === 1, 1000, "one phone");
  const at = `http://127.0.0.1:${port}`;
  assert.equal((await fetch(`${at}/api/health`)).status, 404);
  assert.equal((await fetch(`${at}/c/${routingToken(code)}/api/herdr/chat?pane=a1`)).status, 404);
  assert.equal((await fetch(`${at}/c/${routingToken(code)}/__alma_presence__`)).status, 204, "the app's “is it there?”");
  await assert.rejects(new Phone(`ws://127.0.0.1:${port}`, "another-code").ready);
  // Someone who knows the address but not the code: the same path, the wrong keys.
  const thief = new WebSocket(`ws://127.0.0.1:${port}/c/${routingToken(code)}/__alma_e2e__`);
  await once(thief, "open");
  const e = createECDH("prime256v1");
  thief.send(JSON.stringify({ t: "hi", epk: e.generateKeys().toString("base64url"), n: randomBytes(16).toString("base64url") }));
  await once(thief, "message");
  thief.send(JSON.stringify({ t: "ok", ci: randomBytes(32).toString("base64url") }));
  await once(thief, "close");
  assert.equal(phones(), 1);
  const h = await p.http("GET", "/api/health");
  assert.deepEqual([h.json.status, h.json.name, h.json.deviceId], ["ok", "Test Mac", "dev-1"]);
  assert.equal((await p.http("GET", "/api/herdr/recap?pane=a1")).status, 404, "what Shepherd hasn't, an older Alma hasn't");
});

test("the agent list has this Mac's and the Linux machine's, then only what changed", async () => {
  const w = await world();
  const { p, api } = await served(w);
  const s = p.open("/ws/herdr?delta=1");
  await until(() => s.said().length > 0, 2000, "the snapshot");
  const first = s.said()[0];
  assert.equal(first.type, "snapshot");
  const snap = first.snapshot;
  const pane = (id: string) => snap.panes.find((x: any) => x.pane_id === id);
  assert.ok(!pane("sh"), "no terminals");
  assert.equal(pane("a1").workspace_id, "dir:local:/w/app");
  assert.equal(pane("t1").workspace_id, "shepherd");
  assert.deepEqual([pane("box:r1").agent_status, pane("box:r1").blocked_kind, pane("box:r1").agent], ["blocked", "ask", "codex"]);
  assert.equal(snap.workspaces[0].label, "Shepherd");
  assert.equal(snap.workspaces.find((x: any) => x.workspace_id === "dir:box:/srv/api").machine, "box");
  await until(() => JSON.stringify(s.said()).includes("/w/idle"), 1000, "a project with no agent yet");

  // How many chats are archived comes by itself, before or after any of these.
  const lists = () => s.said().filter((m) => m.type !== "archived");
  const n = lists().length;
  api.event("agents", { agents: [agent("a1", { state: "working" })] });
  await until(() => lists().length > n, 1000, "a delta");
  const d = lists().at(-1);
  assert.equal(d.type, "snapshot_delta");
  assert.deepEqual(d.lists.panes.upsert.map((x: any) => [x.pane_id, x.agent_status]), [["a1", "working"]]);
  api.event("agents", { agents: [agent("a1", { state: "working", step: "Edit x" })] });
  await tick(40);
  assert.equal(lists().at(-1).seq, d.seq, "nothing the phone shows changed: nothing sent");
  api.event("agent.removed", { id: "a1" });
  await until(() => lists().at(-1).seq === d.seq + 1, 1000, "its going");
  assert.deepEqual(lists().at(-1).lists.panes.remove, ["a1"]);
});

test("a chat: the latest page, older ones, then rows as they come", async () => {
  const w = await world();
  const { p, api } = await served(w);
  const page = (await p.http("GET", "/api/herdr/chat?pane=a1&limit=60")).json;
  assert.deepEqual([page.page.start, page.page.end, page.page.items.length, page.page.items[0].id], [90, 150, 60, "r90"]);
  assert.equal(page.session_id, "a1");
  const older = (await p.http("GET", "/api/herdr/chat?pane=a1&limit=60&before=90")).json.page;
  assert.deepEqual([older.start, older.end, older.items[0].id], [30, 90, "r30"]);
  const first = (await p.http("GET", "/api/herdr/chat?pane=a1&limit=400&before=30")).json.page;
  assert.deepEqual([first.start, first.items[0].id], [0, "r0"]);
  assert.deepEqual((await p.http("GET", "/api/herdr/chat?pane=a1&since=148")).json.page.items.map((x: any) => x.id), ["r148", "r149"]);

  const s = p.open("/ws/herdr/chat?pane=a1&from=150");
  await until(() => s.said().some((m) => m.type === "tick"), 1000, "following");
  const tool = { id: "r150", kind: "tool", name: "Bash", title: "Run tests", detail: "npm test", status: "running" };
  api.event("chat.items", { id: "a1", items: [tool], at: [150] });
  api.event("chat.items", { id: "a1", items: [{ ...tool, status: "done", result: "ok" }], at: [150] });
  // A row from before the phone's window, changed late: it has no place there.
  api.event("chat.items", { id: "a1", items: [{ id: "old", kind: "assistant", text: "x" }], at: [3] });
  await until(() => s.said().some((m) => m.items?.[0]?.tool?.done), 1000, "the finished call");
  const last = s.said().filter((m) => m.type === "items").at(-1);
  assert.deepEqual([last.end, last.items[0].tool.input.command, last.items[0].tool.summary, last.items[0].tool.result], [151, "npm test", "Run tests", "ok"]);
  assert.ok(!JSON.stringify(s.said()).includes('"old"'));

  api.event("agents", { agents: [agent("a1", { state: "working", queued: [{ key: "q1", text: "then this" }] })] });
  await until(() => s.said().some((m) => m.queued?.[0]?.text === "then this"), 1000, "what waits");
  api.event("agents", { agents: [agent("a1", { unread: true })] });
  await until(() => w.of("agents.seen").length > 0, 1000, "seen, as it is on screen");
  api.event("chat.reset", { id: "a1", items: [row(0)], more: 0 });
  await until(() => s.said().some((m) => m.type === "session_changed"), 1000, "start over");
  assert.equal((await p.http("GET", "/api/herdr/chat?pane=a1")).json.page.items.length, 1);
  s.close();
  await until(() => w.of("chat.close").length === 1, 1000, "let go a while after it was left");
  assert.equal((await p.http("GET", "/api/herdr/chat?pane=nobody")).json.error.code, "pane_not_found");
});

test("a message goes once, to whichever machine; a question is read and answered", async () => {
  const w = await world();
  const { p } = await served(w);
  const key = "2F1C0B4E-0000-4000-8000-000000000001";
  await Promise.all([p.rpc("agent.prompt", { target: "a1", text: "hello" }, key), p.rpc("agent.prompt", { target: "a1", text: "hello" }, key)]);
  assert.deepEqual(w.of("agents.send"), [{ id: "a1", text: "hello", mid: key }]);
  await p.rpc("agent.prompt", { target: "box:r1", text: "to linux" }, "2F1C0B4E-0000-4000-8000-000000000002");
  assert.deepEqual([w.box.last("agents.send").id, w.box.last("agents.send").text], ["r1", "to linux"]);

  assert.match((await p.rpc("pane.read", { pane_id: "a1", source: "visible", format: "ansi" })).result.read.text, /2\. No$/);
  await p.rpc("pane.send_text", { pane_id: "a1", text: "1" });
  await p.rpc("pane.send_keys", { pane_id: "a1", keys: ["down", "enter"] });
  assert.deepEqual(w.of("agents.keys").map((x) => x.keys), [["1"], ["down", "enter"]]);
  await p.rpc("pane.send_text", { pane_id: "a1", text: "Use Postgres, please" });
  assert.equal(w.of("term.input")[0].data, "Use Postgres, please", "typed, with no Return of ours");
  await until(() => w.of("term.detach").length === 1, 1000, "the terminal let go");
  assert.equal((await p.rpc("agent.prompt", { target: "sh", text: "rm -rf /" })).error.code, "pane_not_found", "a terminal is no chat");
  assert.equal((await p.rpc("workspace.close", {})).error.code, "unsupported");
});

test("Esc stops a working agent as Shepherd's own Stop does", async () => {
  const w = await world();
  w.agents[0] = agent("a1", { state: "working" });
  const { p } = await served(w);
  await p.rpc("pane.send_keys", { pane_id: "a1", keys: ["esc"] });
  assert.equal(w.of("agents.interrupt").length, 1);
  assert.equal(w.of("agents.keys").length, 0);
});

test("a new chat starts once however often it is asked for, and an attachment follows its message", async () => {
  const w = await world();
  const { p, api } = await served(w);
  const ask = { id: "launch-1", workspace_id: "dir:local:/w/app", agent: "claude", prompt: "Fix it", args: ["--model", "opus", "--effort", "high"], worktree: true };
  const [a, b] = await Promise.all([p.http("POST", "/api/herdr/launch", ask), p.http("POST", "/api/herdr/launch", ask)]);
  assert.deepEqual([a.json.state, a.json.pane_id, b.json.pane_id], ["done", "n1", "n1"]);
  assert.deepEqual(w.of("agents.create"), [{ provider: "claude", cwd: "/w/app", prompt: "Fix it", model: "opus", effort: "high", worktree: {} }]);
  assert.equal((await p.http("POST", "/api/herdr/launch", { ...ask, id: "launch-2", agent: "grok" })).json.state, "failed");

  // The two-step way: a tab first, then its agent. The tab's id stays the chat's.
  const s = p.open("/ws/herdr?delta=1");
  const tab = (await p.rpc("tab.create", { workspace_id: "dir:local:/w/app" })).result.pane_id;
  await p.rpc("agent.start", { pane_id: tab, kind: "pi" });
  await until(() => JSON.stringify(s.said().at(-1) ?? "").includes('"pi"'), 1000, "its agent in that tab");
  assert.equal((await p.rpc("pane.get", { pane_id: tab })).result.pane.agent, "pi");

  // A photo for the Linux agent: staged here, then carried there, and the message names it there.
  const { mkdtempSync, writeFileSync } = await import("node:fs");
  const dir = mkdtempSync("/tmp/ade-alma-");
  done.push(async () => (await import("node:fs")).rmSync(dir, { recursive: true, force: true }));
  const real = w.hub.request;
  w.hub.request = async (m: string, q: any) => {
    if (m !== "files.stage") return real(m, q);
    writeFileSync(`${dir}/${q.name}`, Buffer.from(q.data, "base64"));
    return { path: `${dir}/${q.name}` };
  };
  const bytes = randomBytes(700_000);
  await p.http("POST", "/api/herdr/upload?name=shot.png&upload=U1&offset=0", bytes.subarray(0, 400_000));
  const up = (await p.http("POST", "/api/herdr/upload?name=shot.png&upload=U1&offset=400000&done=1", bytes.subarray(400_000))).json;
  await p.rpc("agent.prompt", { target: "box:r1", text: `${up.path} look` });
  assert.equal(w.box.last("agents.send").text, "/srv/.ade/files/r1/shot.png look");
  const sent = Buffer.concat(w.box.calls.filter((c) => c.m === "agents.putChunk").map((c) => Buffer.from(c.p.data, "base64")));
  assert.ok(sent.equals(bytes), "whole, in order");
  assert.equal((await p.http("GET", `/api/herdr/file?path=${encodeURIComponent(up.path)}`)).status, 404, "a file no chat shows isn't served");
  void api;
});

test("the shapes: an edit as two texts, a command with output as two rows, a delta that says order", () => {
  const [e] = itemsOf({ id: "1", kind: "tool", name: "Edit", title: "Edit a.ts", detail: "/w/a.ts", diff: "@@ 1\n same\n-old\n+new", status: "done" });
  assert.deepEqual((e as any).tool.input, { file_path: "/w/a.ts", old_string: "same\nold", new_string: "same\nnew" });
  assert.equal((e as any).tool.summary, "a.ts");
  assert.deepEqual(itemsOf({ id: "2", kind: "command", text: "/context", output: "12%" }).map((x) => x.command), ["input", "output"]);
  const snap = (agents: any[]) => snapshotOf({ agents, machines: [{ slug: "local", name: "Mac" }], projects: [], version: "1" });
  const [a, b] = [snap([agent("x")]), snap([agent("x"), agent("y", { createdMs: 1 })])];
  assert.equal(deltaOf(a, snap([agent("x")])), null);
  assert.deepEqual((deltaOf(a, b) as any).lists.panes.order, ["y", "x"]);
  const swarm = snap([agent("c", { swarm: { id: "s", name: "coordinator" } }), agent("k", { swarm: { id: "s", name: "ann" } })]);
  assert.equal(swarm.panes.find((x) => x.pane_id === "k")!.parent_pane_id, "c");
});

test("Claude Code's hint in its box reads as faint, a message it gave back as typed", () => {
  const box = (t: string) => `● Done\n────\n❯ ${t}\n────`;
  assert.equal(dimHint(box('Try "fix lint errors"'), ["fix the build"]), "● Done\n────\n❯\x1b[2m Try \"fix lint errors\"\x1b[22m\n────");
  assert.equal(dimHint(box("fix the build and"), ["hi", "fix the build and then push"]), box("fix the build and"), "wrapped, its first row");
  assert.equal(dimHint(box(""), []), box(""));
});

test("settings: a pairing code that stays, a new one that cuts phones off, and nothing secret given out", async () => {
  const w = await world();
  await assert.rejects(w.host.pair(), /Turn it on/);
  assert.throws(() => w.host.set({ way: "relay", enabled: true }), /relay's address/);
  assert.throws(() => w.host.set({ relay: "relay.example.net" }), /https/);
  const port = 20_000 + Math.floor(Math.random() * 20_000);
  w.host.set({ port, address: "127.0.0.1", key: "relay-secret", enabled: true });
  await until(() => w.host.settings().state === "online", 2000, "listening");
  const { link, svg } = await w.host.pair();
  assert.equal(link, pairLink(`http://127.0.0.1:${port}`, new URL(link).searchParams.get("k")!));
  assert.equal(new URL(link).searchParams.get("e2e"), "1");
  assert.match(svg, /<svg/);
  const k = new URL(link).searchParams.get("k")!;
  assert.ok(!JSON.stringify([w.host.settings(), w.emitted]).includes(k) && !JSON.stringify(w.emitted).includes("relay-secret"));
  const p = new Phone(`ws://127.0.0.1:${port}`, k);
  await p.ready;
  await until(() => w.host.settings().phones === 1, 1000, "counted");
  w.host.reset();
  await until(() => p.closed, 2000, "cut off");
  await until(() => w.host.settings().state === "online", 2000, "listening again");
  await assert.rejects(new Phone(`ws://127.0.0.1:${port}`, k).ready);
  assert.notEqual(new URL((await w.host.pair()).link).searchParams.get("k"), k);
});

test("a relay that asks in the clear is refused, and one that hands the code to another isn't fought", async () => {
  const wss = new WebSocketServer({ port: 0, host: "127.0.0.1" });
  done.push(() => (wss.clients.forEach((c) => c.terminate()), wss.close()));
  await once(wss, "listening");
  const states: [WayState, string?][] = [];
  let dials = 0;
  const said: any[] = [];
  let agentWs!: WebSocket;
  wss.on("connection", (ws) => {
    dials++;
    agentWs = ws;
    ws.on("message", (d) => {
      const m = JSON.parse(String(d));
      said.push(m);
      if (m.t === "register") ws.send(JSON.stringify({ t: "registered" }));
    });
  });
  const api = { http: () => assert.fail("never asked"), socket: () => assert.fail("never asked") } as any;
  const way = new RelayWay({ url: `http://127.0.0.1:${(wss.address() as any).port}`, code, api, log: () => {}, onState: (s, e) => states.push([s, e]), onPhones: () => {}, retryMs: 10 });
  done.push(() => way.stop());
  await until(() => states.at(-1)?.[0] === "online", 2000, "registered");
  agentWs.send(JSON.stringify({ t: "hreq", id: "1", method: "GET", path: "/api/health", headers: {} }));
  agentWs.send(JSON.stringify({ t: "wopen", id: "2", path: "/ws/herdr" }));
  await until(() => said.some((m) => m.t === "werr") && said.some((m) => m.t === "hend"), 1000, "both refused");
  assert.equal(said.find((m) => m.t === "hres").status, 403);
  agentWs.close(1011);
  await until(() => dials === 2 && states.at(-1)?.[0] === "online", 2000, "back after a drop");
  agentWs.close(4000, "replaced");
  await until(() => states.at(-1)?.[0] === "error", 1000, "told");
  await tick(80);
  assert.equal(dials, 2);
});

test("over Shepherd's own relay: the phone gets in with the code, and the Mac with the token it keeps", async () => {
  const { startRelay, operatorHash } = await import("../../../relay/src/main.ts");
  const { DEFAULT_LIMITS } = await import("../../../relay/src/limits.ts");
  const logs: string[] = [];
  const relay = await startRelay({ listen: { host: "127.0.0.1", port: 0 }, tls: null, metrics: null, operatorTokenHashes: [operatorHash("op-token")], trustProxy: false, log: { level: "debug", ip: "full" }, limits: DEFAULT_LIMITS }, { logSink: (l) => logs.push(l) });
  done.push(() => relay.close());
  const w = await world();
  const url = `http://127.0.0.1:${relay.port}`;
  let known: any = { endpoint: `127.0.0.1:${relay.port}`, useTls: false };
  const host = new AlmaHost({ home: `${w.kit.home}/second`, hub: w.hub, version: "9.9.9", emit: () => {}, log: () => {}, relay: () => known });
  done.push(() => host.stop());
  assert.equal(host.settings().suggestedRelay, url);
  // Typed as elsewhere in Settings. No token: refused, said, and not asked again.
  host.set({ way: "relay", relay: known.endpoint, enabled: true });
  assert.equal(host.settings().relay, url);
  await until(() => host.settings().state === "error", 2000, "refused");
  assert.match(host.settings().error!, /asks for a key/);
  host.set({ key: "wrong" });
  await until(() => /refused the key/.test(host.settings().error ?? ""), 2000, "a wrong key");
  assert.equal(host.settings().hasKey, true);
  // The token this Mac keeps for that relay, and only for that one.
  known = { ...known, token: "op-token" };
  const { WebSocket: WS } = await import("ws");
  const sent: string[] = [];
  const send = WS.prototype.send;
  WS.prototype.send = function (this: WebSocket, ...x: any[]) {
    if (typeof x[0] === "string") sent.push(x[0]);
    return (send as any).apply(this, x);
  };
  done.push(() => (WS.prototype.send = send));
  host.set({ key: "" });
  await until(() => host.settings().state === "online", 2000, "in");
  assert.ok(host.settings().hasKey && !JSON.stringify(host.settings()).includes("op-token"));
  assert.ok(sent.some((x) => x.includes('"register"')) && !sent.join().includes("op-token"), "the token itself never goes out");

  const link = new URL((await host.pair()).link);
  assert.equal(link.searchParams.get("u"), url);
  const k = link.searchParams.get("k")!;
  const p = new Phone(`ws://127.0.0.1:${relay.port}`, k);
  await p.ready;
  await until(() => host.settings().phones === 1, 1000, "counted");
  assert.equal((await p.http("GET", "/api/health")).json.name, "Studio");
  const s = p.open("/ws/herdr?delta=1");
  await until(() => s.said().length > 0, 2000, "the list");
  assert.ok(JSON.stringify(s.said()[0]).includes("On the box"), "the Linux machine's agents too");
  // As large a piece of an upload as the app sends at once.
  const real = w.hub.request;
  let got = 0;
  w.hub.request = async (m: string, q: any) => (m === "files.stage" ? ((got = Buffer.from(q.data, "base64").length), { path: "/staged/a.bin" }) : real(m, q));
  const up = await p.http("POST", "/api/herdr/upload?name=a.bin", Buffer.alloc(8 << 20, 7));
  assert.deepEqual([up.json, got], [{ path: "/staged/a.bin" }, 8 << 20]);
  assert.ok(!logs.join().includes(k) && !logs.join().includes("op-token"));
  host.reset();
  await until(() => p.closed, 2000, "a new code cuts it off");
  host.set({ relay: "http://127.0.0.1:1" });
  assert.equal(host.settings().hasKey, false);
});

// ---- what the phone shows, and what its buttons do ----------------------------------------------

test("each agent's real permission level, and both choices do what they say", async () => {
  assert.deepEqual(
    [["claude", "Bypass permissions"], ["claude", "Auto"], ["claude", "Plan"], ["claude", undefined, "bypassPermissions"], ["claude", undefined, "manual"], ["claude"], ["codex", "Full Access"], ["codex", "Approve for me"], ["codex", "Ask for approval"], ["agy", "Always proceed"], ["agy", "Request review"], ["pi", "High"]].map(([provider, modeLabel, own]) => accessOf({ provider, modeLabel }, own)),
    ["bypass", "auto", "ask", "bypass", "ask", "bypass", "bypass", "auto", "ask", "bypass", "ask", "bypass"],
    "not known, it is said to have more rather than less",
  );
  const w = await world();
  w.agents.push(agent("c1", { provider: "codex", providerLabel: "Codex", modeLabel: "Ask for approval" }), agent("p1", { provider: "pi" }));
  const { p, api } = await served(w);
  const s = p.open("/ws/herdr?delta=1");
  await until(() => s.said().length > 0, 2000, "the snapshot");
  const level = (id: string) => s.said()[0].snapshot.panes.find((x: any) => x.pane_id === id).permission_mode;
  assert.deepEqual([level("a1"), level("c1"), level("p1")], ["bypass", "ask", "bypass"], "a1 by the user's own Claude settings");

  const put = (pane_id: string, mode: string) => p.http("POST", "/api/herdr/permission-mode", { pane_id, mode }).then((r) => r.json);
  assert.deepEqual(await put("a1", "ask"), {});
  assert.deepEqual(await put("c1", "bypass"), {});
  assert.deepEqual(w.of("agents.setMode"), [{ id: "a1", mode: "Manual" }, { id: "c1", mode: "Full Access" }]);
  await until(() => s.said().some((m) => m.lists?.panes?.upsert?.[0]?.pane_id === "c1" && m.lists.panes.upsert[0].permission_mode === "ask"), 1000, "what it really is, until Codex has it");
  assert.match((await put("p1", "ask")).error.message, /Pi works without asking/);
  assert.equal(w.of("agents.setMode").length, 2);
  api.event("agents", { agents: [agent("m1", { modeLabel: "Manual" })] });
  assert.match((await put("m1", "bypass")).error.message, /only to a chat that started with it/);
});

test("a new chat asks, or has full access, as chosen; untouched, it starts as Shepherd starts one", async () => {
  const w = await world();
  const { p } = await served(w);
  let n = 0;
  const start = async (x: any) => (await p.http("POST", "/api/herdr/launch", { id: `l${++n}`, workspace_id: "dir:local:/w/app", agent: "claude", prompt: "Go", ...x })).json;
  const made = () => w.of("agents.create").at(-1);
  assert.equal((await p.http("GET", "/api/herdr/models?agent=claude&cwd=/w/app")).json.defaultPermissionMode, "bypass");
  await start({ permission_mode: "bypass" });
  assert.equal(made().mode, "bypassPermissions", "said outright: a project's own settings may differ");
  await start({ permission_mode: "ask" });
  assert.equal(made().mode, "manual");
  assert.deepEqual(launchArgs("claude", { mode: "manual" }), ["--permission-mode", "default"]);
  await start({ agent: "codex", permission_mode: "bypass" });
  assert.equal(made().mode, "full-access");
  assert.match((await start({ agent: "pi", permission_mode: "ask" })).error.message, /Pi works without asking/);

  w.prefs.launch = { claude: { model: "sonnet", mode: "plan", effort: "high" }, codex: { effort: "ultra", fast: true }, pi: { mode: "low" } };
  const models = async (agent: string, cwd = "/w/app") => (await p.http("GET", `/api/herdr/models?agent=${agent}&cwd=${cwd}`)).json;
  assert.equal((await models("claude")).defaultPermissionMode, "ask");
  await start({ permission_mode: "ask" });
  assert.deepEqual([made().mode, made().model, made().effort], ["plan", "sonnet", "high"], "the user's own picks in New Agent");
  await start({ permission_mode: "bypass", args: ["--model", "opus"] });
  assert.deepEqual([made().mode, made().model, made().effort], ["bypassPermissions", "opus", undefined]);
  await start({ agent: "codex" });
  assert.deepEqual([made().effort, made().fast], ["ultra", true]);
  assert.deepEqual((await models("codex")).current, { model: "gpt", effort: "ultra" });
  await start({ agent: "pi", args: ["--effort", "high"] });
  assert.deepEqual([made().mode, made().effort], ["high", undefined], "Pi's level is its mode");
  assert.deepEqual([(await models("pi")).efforts, (await models("pi")).current], [["low", "high"], { effort: "low" }]);
  assert.deepEqual((await models("agy")).models.map((m: any) => [m.id, m.label]), [["g4-low", "Gemini 4 (Low)"], ["g4-high", "Gemini 4 (High)"]]);
  w.prefs.launch = { claude: { mode: "auto" } };
  assert.equal((await models("claude")).defaultPermissionMode, "ask", "the app has no word for Auto");
  await start({ permission_mode: "ask" });
  assert.equal(made().mode, "manual", "and what it says is so");
  await start({ workspace_id: "shepherd", permission_mode: "ask", args: ["--model", "opus"] });
  assert.deepEqual(w.of("threads.create").at(-1), { mode: "manual", model: "opus" });
  delete w.prefs.launch;

  // The Linux machine runs an older Shepherd: it would drop the mode and start with whatever its settings give.
  assert.equal((await models("claude", "/srv/api")).defaultPermissionMode, "bypass");
  const old = await start({ workspace_id: "dir:box:/srv/api", permission_mode: "ask" });
  assert.match(old.error.message, /too old to start Claude Code asking every time/);
  assert.equal(w.box.last("agents.create"), undefined);
  assert.match((await start({ workspace_id: "shepherd", agent: "codex" })).error.message, /own threads run on Claude Code/);
});

test("Stop reaches Codex once however often the app presses, and the terminal page keeps its Esc", async () => {
  const w = await world();
  w.agents.push(agent("c1", { provider: "codex", state: "working" }), agent("g1", { provider: "agy", state: "working" }));
  const { p, api } = await served(w);
  const esc = (pane_id: string) => p.rpc("pane.send_keys", { pane_id, keys: ["esc"] });
  await esc("c1");
  await esc("c1");
  api.event("agents", { agents: [agent("c1", { provider: "codex", state: "idle" })] });
  await esc("c1");
  assert.equal(w.of("agents.interrupt").length, 1);
  assert.equal(w.of("agents.keys").length, 0, "nor an Esc into what it does next");
  await p.rpc("pane.read", { pane_id: "c1", source: "visible", format: "ansi", cursor: true });
  await esc("c1");
  assert.deepEqual(w.of("agents.keys").at(-1), { id: "c1", keys: ["esc"] });
  // Denying a sub-agent's command in Antigravity's panel ends with an Esc of the panel's.
  for (const keys of [["alt+j"], ["2"], ["esc"]]) await p.rpc("pane.send_keys", { pane_id: "g1", keys });
  assert.deepEqual(w.of("agents.keys").slice(-3).map((x) => x.keys), [["alt+j"], ["2"], ["esc"]]);
  assert.equal(w.of("agents.interrupt").length, 1);
});

const FRUIT = "Requesting permission for:\n   rm x\n\nRun this command?\n> 1. Yes, run command\n  2. No, cancel\n\n  ↑/↓ Navigate · tab Amend\nesc to cancel   Gemini · low\n";

test("an answer goes to the question it was read under, as that option", async () => {
  const w = await world();
  const card = parsePrompt("Do you want to proceed?\n❯ 1. Yes\n  2. No\n")!;
  w.agents[0] = agent("a1", { state: "blocked", prompt: card });
  w.agents.push(agent("g1", { provider: "agy", state: "blocked", prompt: agyPlan("ab"), statusMsg: "Approve plan" }));
  const { p, api, port } = await served(w, { freshMs: 60 });
  const read = async (pane_id: string, more = {}) => (await p.rpc("pane.read", { pane_id, source: "visible", format: "ansi", ...more })).result.read.text;
  const keys = (pane_id: string, ...k: string[]) => p.rpc("pane.send_keys", { pane_id, keys: k });
  assert.match(await read("a1"), /❯ 1\. Yes/);
  const other = new Phone(`ws://127.0.0.1:${port}`);
  await other.ready;
  assert.match((await other.rpc("pane.send_keys", { pane_id: "a1", keys: ["enter"] })).error.message, /question changed/, "a phone that hasn't read it");
  assert.equal(w.of("agents.keys").length, 0);
  await keys("a1", "down", "enter");
  assert.deepEqual(w.of("agents.keys").at(-1), { id: "a1", keys: ["2"], option: "No", question: "Do you want to proceed?" });
  // Another question came up since: the answer still says which one it was for, and the core refuses it.
  api.event("agents", { agents: [{ ...w.agents[0], prompt: { question: "Delete everything?", options: [{ label: "Yes", keys: ["1"] }] } }] });
  await keys("a1", "enter");
  assert.equal(w.of("agents.keys").at(-1).question, "Do you want to proceed?");
  await keys("a1", "esc");
  assert.deepEqual(w.of("agents.keys").at(-1), { id: "a1", keys: ["esc"], question: "Do you want to proceed?" });
  assert.equal(w.of("agents.interrupt").length, 0);
  // Answered, it works again, and the app hasn't read its screen since: Esc is Stop.
  api.event("agents", { agents: [agent("a1", { state: "working" })] });
  await keys("a1", "esc");
  assert.deepEqual(w.of("agents.interrupt"), [{ id: "a1" }]);

  // Antigravity's plan has no dialog on its screen.
  assert.match(await read("g1"), /Approve this plan\?[\s\S]*❯ 1\. Approve and start[\s\S]*2\. Type something: Ask for changes/);
  await keys("g1", "down");
  await read("g1");
  await p.rpc("pane.send_text", { pane_id: "g1", text: "Use fewer files" });
  const before = w.of("agents.keys").length;
  await keys("g1", "enter");
  assert.equal(w.of("agents.keys").length, before + 1, "one answer, once the words are there");
  assert.deepEqual(w.of("agents.keys").at(-1), { id: "g1", keys: ["plan:change:ab"], option: "Ask for changes", question: "Approve this plan?", text: "Use fewer files" });
  assert.equal(w.of("term.attach").length, 0);
  assert.match(await read("g1", { cursor: true }), /Do you want to proceed/, "its terminal page shows the terminal");
});

test("keys count from the row the app saw; boxes tick with Space and go with Return", () => {
  const boxes = parsePrompt("Question 1/2: Which?\n> 1. [✔] Apple\n  2. [ ] Pear\n  3. Write-in...\n\n  ↑/↓ Navigate · → Next · space Toggle · enter Submit · esc Skip\nesc to cancel  Gemini\n")!;
  const q = askedOn("agy", boxes, "")!;
  assert.match(drawCard(boxes), /❯ 1\. \[✔\] Apple\n {2}2\. \[ \] Pear\n {2}3\. Type something else\n\n space to toggle · enter to continue/);
  assert.deepEqual(answerOf(q, ["down", "space"]), { do: "option", option: "Pear", keys: ["2"] });
  assert.deepEqual(answerOf(q, ["enter"]), { do: "option", option: "Next", keys: ["enter"] });
  assert.deepEqual(answerOf(q, ["right"]), { do: "raw" });
  assert.deepEqual(answerOf(q, ["down", "down"]), { do: "wait" });
  assert.deepEqual(wordsOf(q, "Kiwi"), { do: "wait" });
  assert.deepEqual(answerOf(q, ["enter"]), { do: "option", option: "Write-in...", keys: ["3"], text: "Kiwi" });

  const run = parsePrompt(FRUIT)!;
  assert.match(drawCard(run), /│ rm x\n╌+\n\n Run this command\?\n\n❯ 1\. Yes, run command/);
  const own = askedOn("claude", run, "Which?\n  1. [ ] A\n  2. [✔] B\n❯ Submit\n\nEnter to select · Esc to cancel\n")!;
  assert.deepEqual([answerOf(own, ["enter"]), answerOf(own, ["up", "up", "enter"])].map((x: any) => x.option), ["Submit", "A"], "from the closing row");
  assert.deepEqual(answerOf(own, ["up", "backspace", "backspace"]), { do: "raw" }, "words already there are edited in place");
  assert.deepEqual(wordsOf(own, "C"), { do: "raw" });
});

test("a message to a working agent waits in Shepherd's queue, and can go at once", async () => {
  const w = await world();
  w.agents[0] = agent("a1", { state: "working" });
  w.agents.push(agent("c1", { provider: "codex", state: "working" }), agent("g1", { provider: "agy", state: "blocked", statusMsg: "Approve plan", queued: [{ key: "z", text: "later" }] }));
  const { p, api } = await served(w);
  const say = (target: string, text: string) => p.rpc("agent.prompt", { target, text });
  await say("a1", "and then this");
  await say("a1", "/compact");
  await say("c1", "/model gpt --reasoning=high");
  await say("g1", "Fewer files");
  assert.deepEqual(w.of("agents.queue").map((x) => [x.id, x.text]), [["a1", "and then this"], ["c1", "/model gpt --reasoning=high"]]);
  assert.deepEqual(w.of("agents.send").map((x) => [x.id, x.text]), [["a1", "/compact"], ["g1", "Fewer files"]]);
  api.event("agents", { agents: [agent("a1", { state: "working", queued: [{ key: "q1", text: "x" }, { key: "q2", text: "y" }] })] });
  await p.rpc("pane.send_keys", { pane_id: "a1", keys: ["ctrl+x", "ctrl+s"] });
  assert.deepEqual(w.of("agents.sendQueued").map((x) => x.key), ["q1", "q2"]);
  assert.equal(w.of("agents.keys").length, 0);
});

test("Retry goes back in the conversation and hands the message to the phone; Codex offers none", async () => {
  const w = await world();
  w.agents.push(agent("c1", { provider: "codex", providerLabel: "Codex" }), agent("p1", { provider: "pi" }));
  const { p, api } = await served(w, { backMs: 1500 });
  const s = p.open("/ws/herdr?delta=1");
  await until(() => s.said().length > 0, 1000, "the list");
  const back = (pane_id: string, more = {}) => p.http("POST", "/api/herdr/rewind", { pane_id, message_id: "r10", mode: "conversation", ...more }).then((r) => r.json);
  assert.equal(sessionOf({ id: "c1", provider: "codex" }).agent, "Codex", "a kind the app has no Retry for");
  assert.match((await back("c1")).error.message, /Codex can't go back/);
  assert.equal((await back("a1", { mode: "both" })).error.code, "only_conversation");

  // Claude Code asks what to put back.
  w.rows.push({ id: "pic", kind: "user", text: "look", images: 1 } as any);
  assert.match((await back("p1", { message_id: "pic" })).error.message, /pictures can't be sent again/);
  const done1 = back("a1", { message_id: "r140" });
  await until(() => w.of("agents.rewind").length === 1, 1000, "asked");
  api.event("agents", { agents: [agent("a1", { state: "blocked", prompt: { question: "Restore to the point before you sent this message?", options: [{ label: "Restore code and conversation", keys: ["1"] }, { label: "Restore conversation", keys: ["2"] }, { label: "Never mind", keys: ["3"] }] } })] });
  await until(() => w.of("agents.keys").length === 1, 1000, "answered");
  assert.deepEqual(w.of("agents.keys")[0], { id: "a1", keys: ["2"], option: "Restore conversation" });
  api.event("agents", { agents: [agent("a1")] });
  assert.equal(api.takes({ id: "a1", text: "do it" }), true, "not for the Mac's composer");
  assert.deepEqual(await done1, { text: "do it", session_id: "a1" });
  assert.equal(api.takes({ id: "a1", text: "later" }), false);
  assert.ok(!JSON.stringify(s.said().slice(1)).includes('"agent_status":"blocked"'), "its question isn't the user's");

  const { writeFileSync, rmSync } = await import("node:fs");
  const shot = `/tmp/ade-alma-${process.pid}.png`;
  writeFileSync(shot, "x");
  done.push(() => rmSync(shot, { force: true }));
  const pic = { id: "pic", kind: "user", text: "look", images: 1, imagePaths: [shot] };
  w.rows[w.rows.length - 1] = pic as any;
  api.event("chat.items", { id: "p1", items: [pic] });
  const done2 = back("p1", { message_id: "pic" });
  await until(() => w.of("agents.rewind").length === 2, 1000, "Pi's");
  // (The core says how many pictures, not which.)
  api.takes({ id: "p1", text: "again", images: 1 });
  assert.equal((await done2).text, `again\n${shot}`);
  const note = { id: "note", kind: "user", text: "[ADE] Worker done." };
  api.event("chat.items", { id: "p1", items: [note] });
  w.rows.push(note as any);
  assert.match((await back("p1", { message_id: "pic" })).error.message, /told it more after that message/);
  assert.equal(w.of("agents.rewind").length, 2);
  api.event("agents", { agents: [agent("a1", { state: "working" })] });
  assert.equal((await back("a1")).error.code, "agent_busy", "the app asks again while it stops");
  assert.deepEqual((await p.http("GET", "/api/herdr/rewind/points?pane=a1")).json.points[0], { id: "r0", text: "row 0", modes: ["conversation"] });
  assert.equal(gaveBack("● x\n────\n❯ fix the\n  build\n────\n", ["fix the build"]), 2);
  assert.equal(gaveBack("────\n❯ Try this\n────\n", ["fix the build"]), 0);
});

test("a swarm's coordinator stays while the swarm goes on, and the main chat stays", async () => {
  const w = await world();
  w.agents[0] = agent("a1", { swarm: { id: "s", name: "coordinator" } });
  w.agents.push(agent("a2"), agent("t2", { thread: { kind: "project" } }));
  const { p } = await served(w, { emptyMs: 60 });
  const s = p.open("/ws/herdr?delta=1");
  assert.equal((await p.rpc("tab.close", { tab_id: "tab:a1" })).error.code, "swarm_active");
  assert.equal(w.of("agents.archive").length, 0);
  // Closing the last chat of a workspace, the app opens an empty one there first.
  const tab = (await p.rpc("tab.create", { workspace_id: "dir:local:/w/app" })).result.pane_id;
  await p.rpc("tab.close", { tab_id: "tab:a2" });
  assert.equal((await p.rpc("agent.start", { pane_id: tab, kind: "pi" })).error.code, "pane_not_found", "that one goes with it");
  await p.rpc("tab.close", { tab_id: "tab:t2" });
  assert.deepEqual([w.of("agents.archive"), w.of("threads.archive")], [[{ id: "a2" }], [{ id: "t2" }]]);
  await p.rpc("tab.create", { workspace_id: "dir:local:/w/app" });
  await until(() => JSON.stringify(s.said().at(-1)?.lists?.panes?.remove ?? "").includes("new:"), 1000, "a tab that got no agent goes");
});

test("the list: what failed, who waits for you, threads without their folder, the main chat pinned", async () => {
  assert.deepEqual(
    [{ state: "error" }, { state: "idle", asks: "k" }, { state: "working", asks: "k" }, { state: "idle", swarm: { name: "coordinator", ask: "ann: which?" } }, { state: "idle" }].map(statusOf),
    ["blocked", "done", "working", "done", "idle"],
  );
  const threads = [agent("t1", { thread: { kind: "general" }, title: "Shepherd", cwd: "/home/.ade/bot" }), agent("t2", { thread: { kind: "project" }, asks: "k", cwd: "/home/.ade/bot" }), agent("t3", { thread: { kind: "project" }, lastText: "All\n green", cwd: "/home/.ade/bot" }), agent("e1", { state: "error", statusMsg: "API error" })];
  const snap = snapshotOf({ agents: threads, machines: [{ slug: "local", name: "Mac" }], projects: [{ machine: "local", path: "/w/app", git: true }], worktrees: { "dir:local:/w/app": { on: true, base: "dev" } }, version: "1" });
  const pane = (id: string): any => snap.panes.find((x) => x.pane_id === id);
  assert.deepEqual(["t1", "t2", "t3", "e1"].map((x) => pane(x).terminal_title_stripped), ["Daily chat, and work with no project", "Waiting for your answer", "All green", "API error"]);
  assert.equal(pane("t1").cwd, undefined);
  assert.equal(pane("e1").blocked_kind, "disconnected");
  assert.deepEqual([snap.workspaces.find((x) => x.folder === "/w/app")!.git_repo, snap.workspaces.find((x) => x.folder === "/w/app")!.worktree_setting], [true, { on: true, base: "dev" }]);

  const w = await world();
  const { p } = await served(w);
  assert.deepEqual((await p.http("GET", "/api/herdr/pins")).json.tabs, ["tab:t1"]);
  assert.deepEqual((await p.http("PUT", "/api/herdr/pins", { tab: "tab:a1", pinned: true })).json.tabs, ["tab:t1", "tab:a1"]);
  assert.deepEqual((await p.http("PUT", "/api/herdr/pins", { tabs: [] })).json.tabs, ["tab:t1"], "the main chat stays");
  assert.deepEqual(w.of("agents.pin"), [{ id: "a1", pinned: true }, { id: "a1", pinned: false }]);
  const g = (await p.http("GET", "/api/settings")).json.general;
  assert.ok(g.almaEnabled === false && g.hiddenFeatures.includes("git") && g.hiddenFeatures.includes("terminal"));

  assert.deepEqual((await p.http("PUT", "/api/herdr/worktree-settings", { workspace: "dir:local:/w/app", on: true, base: " dev " })).json, { on: true, base: "dev" });
  await p.http("POST", "/api/herdr/launch", { id: "wt", workspace_id: "dir:local:/w/app", agent: "claude", prompt: "Go", worktree: true });
  assert.deepEqual(w.of("agents.create").at(-1).worktree, { base: "dev" });
});

test("herdr-core down: said when nothing else can be reached, and the list again once it is back", async () => {
  const w = await world();
  const { p, api } = await served(w);
  const s = p.open("/ws/herdr?delta=1");
  await until(() => s.said().length > 0, 1000, "the list");
  api.event("connection", { connected: false });
  await tick(30);
  assert.ok(!s.said().some((m) => m.type === "herdr"), "the Linux machine's agents are there still");
  w.hub.machines = () => [{ slug: "local", name: "Mac" }] as any;
  api.event("connection", { connected: false });
  await until(() => s.said().some((m) => m.type === "herdr" && !m.online), 1000, "down");
  api.event("connection", { connected: true });
  await until(() => s.said().at(-1).type === "snapshot", 1000, "and back");
});

test("Shepherd's own messages are notes under who sent them, never the user's", () => {
  const user = (text: string, x: any = {}) => itemsOf({ id: "u", kind: "user", text, ...x }) as any[];
  assert.deepEqual(user("[ADE] Worker done.\nAll tests pass. (ade inspect 1a2b3c4d; more on this work: ade message 1a2b3c4d)"), [{ id: "u", kind: "teammate", from: "Shepherd", summary: "Worker done.", text: "Worker done.\nAll tests pass." }]);
  assert.deepEqual(user("[From the main chat] Ship it").map((x) => [x.from, x.text]), [["Shepherd", "Ship it"]]);
  assert.deepEqual(user("[From “pi preset”] Ready?").map((x) => [x.from, x.text]), [["pi preset", "Ready?"]]);
  assert.deepEqual(user("x", { swarm: { kind: "posts", posts: [{ seq: 1, from: "ann", text: "Hi" }, { seq: 2, from: "bob", text: "Yo" }] } }).map((x) => [x.id, x.kind, x.from]), [["u", "teammate", "ann"], ["u:1", "teammate", "bob"]]);
  assert.deepEqual(user("<shepherd-feed>news</shepherd-feed>\nWhat's up?").map((x) => [x.kind, x.text]), [["user", "What's up?"]]);
  assert.deepEqual(user("plain [ADE] words").map((x) => x.kind), ["user"]);
  assert.deepEqual(itemsOf({ id: "c", kind: "command", text: "/model opus", output: "Opus" }), []);
  const patch = itemsOf({ id: "p", kind: "tool", name: "apply_patch", title: "Edit a.ts, b.ts", diff: "@@ /w/a.ts\n-x\n+y\n@@ Add /w/b.ts\n+z", status: "done", result: "ok" }) as any[];
  assert.deepEqual(patch.map((x) => [x.id, x.tool.input.file_path, x.tool.input.new_string]), [["p", "/w/a.ts", "y"], ["p:1", "/w/b.ts", "z"]]);
  const todo = itemsOf({ id: "t", kind: "tool", name: "update_plan", title: "Plan", status: "done", todos: [{ text: "One", status: "completed" }] }) as any[];
  assert.deepEqual([todo[0].tool.name, todo[0].tool.input.todos], ["TodoWrite", [{ content: "One", status: "completed" }]]);
});

test("a sub-agent's own chat opens, and is let go when nobody looks", async () => {
  const w = await world();
  w.rows.push({ id: "sub", kind: "tool", name: "Agent", title: "Agent · Look", status: "done", sub: { ref: "claude:x", type: "Explore" } } as any);
  const { p } = await served(w);
  const r = (await p.http("GET", "/api/herdr/subagent?pane=a1&tool=sub&limit=400")).json;
  assert.deepEqual([r.page.items.length, r.agent], [1, { type: "Explore", finished: true }]);
  assert.equal((await p.http("GET", "/api/herdr/subagent?pane=a1&tool=r3")).json.error.code, "subagent_not_found");
  await until(() => w.of("chat.subagent.close").length === 1, 1000, "closed");
  assert.deepEqual(w.of("chat.subagent.close")[0], { key: "a1/sub/claude:x" });
});

test("the mode a CLI starts in by itself, from its user's settings", async () => {
  const { mkdtempSync, mkdirSync, writeFileSync, rmSync } = await import("node:fs");
  const home = mkdtempSync("/tmp/ade-own-");
  done.push(() => rmSync(home, { recursive: true, force: true }));
  assert.deepEqual(ownModes(home), { claude: "manual", codex: "on-request" });
  mkdirSync(`${home}/.claude`);
  mkdirSync(`${home}/.codex`);
  writeFileSync(`${home}/.claude/settings.json`, '{"permissions":{"defaultMode":"bypassPermissions"}}');
  writeFileSync(`${home}/.codex/config.toml`, 'sandbox_mode = "danger-full-access"\napproval_policy = "never"\n');
  assert.deepEqual(ownModes(home), { claude: "bypassPermissions", codex: "full-access" });
  writeFileSync(`${home}/.codex/config.toml`, '[profiles.x]\nsandbox_mode = "danger-full-access"\napproval_policy = "never"\n');
  assert.equal(ownModes(home).codex, "on-request");
  writeFileSync(`${home}/.codex/config.toml`, 'sandbox_mode = "danger-full-access"\n');
  assert.equal(ownModes(home).codex, "full-access", "with no sandbox it hardly asks");
});

test("two phones on one agent: each answers the question it saw, and a tap just as it changed is refused", async () => {
  const w = await world();
  const ask = (q: string) => ({ question: q, options: [{ label: "Yes", keys: ["1"], selected: true }, { label: "No", keys: ["2"] }] });
  const at = (q: string) => agent("c1", { provider: "codex", state: "blocked", prompt: ask(q) });
  w.agents.push(at("Run ls?"));
  const { p, api, port } = await served(w, { freshMs: 80 });
  const b = new Phone(`ws://127.0.0.1:${port}`);
  await b.ready;
  const read = (x: Phone, more = {}) => x.rpc("pane.read", { pane_id: "c1", source: "visible", format: "ansi", ...more });
  const yes = (x: Phone) => x.rpc("pane.send_keys", { pane_id: "c1", keys: ["enter"] });
  await read(p);
  api.event("agents", { agents: [at("Run rm -rf build?")] });
  await read(b);
  await yes(p);
  assert.equal(w.of("agents.keys").at(-1).question, "Run ls?", "which the core refuses");
  await read(b, { cursor: true });
  await read(p);
  await tick(5);
  await yes(p);
  assert.equal(w.of("agents.keys").at(-1).question, "Run rm -rf build?", "whatever page the other is on");
  // Read, and gone the moment before the tap.
  const c = new Phone(`ws://127.0.0.1:${port}`);
  await c.ready;
  await read(c);
  api.event("agents", { agents: [at("Push to main?")] });
  await read(c);
  const n = w.of("agents.keys").length;
  assert.match((await yes(c)).error.message, /question changed/);
  assert.equal(w.of("agents.keys").length, n);
  await tick(140);
  await yes(c);
  assert.equal(w.of("agents.keys").at(-1).question, "Push to main?");
  // Gone, and none yet in its place: the tap still says what it was for.
  await read(b);
  api.event("agents", { agents: [agent("c1", { provider: "codex" })] });
  await read(b);
  await yes(b);
  assert.equal(w.of("agents.keys").at(-1).question, "Push to main?");
});

test("Settings: a bad address never stops Shepherd, a key stays with its relay, a busy port is tried again", async () => {
  const { mkdtempSync, mkdirSync, writeFileSync, rmSync } = await import("node:fs");
  const w = await world();
  for (const bad of ["relay.example.net:74400", "http://h:99999", "https://[bad", "http://%zz"]) assert.throws(() => w.host.set({ way: "relay", relay: bad, enabled: true }), /address/);
  assert.equal(w.host.settings().enabled, false);
  // One saved by a build that took it.
  const home = mkdtempSync("/tmp/ade-alma-");
  done.push(() => rmSync(home, { recursive: true, force: true }));
  mkdirSync(`${home}/remote/alma`, { recursive: true });
  writeFileSync(`${home}/remote/alma/alma.json`, JSON.stringify({ v: 1, code, deviceId: "d", enabled: true, way: "relay", port: 7450, relay: "http://h:99999" }));
  const kept = new AlmaHost({ home, hub: w.hub, version: "1", emit: () => {}, log: () => {} });
  done.push(() => kept.stop());
  assert.deepEqual([kept.settings().state, kept.settings().error], ["error", "It couldn't start. Check the address."]);
  kept.set({ enabled: false, relay: "http://a.example:1", key: "secret" });
  assert.equal(kept.settings().ownKey, true);
  assert.equal(kept.set({ relay: "http://b.example:1" }).hasKey, false);

  const { createServer } = await import("node:net");
  const busy = createServer();
  const port = await new Promise<number>((r) => busy.listen(0, () => r((busy.address() as any).port)));
  const states: string[] = [];
  const way = new DirectWay({ code, api: {} as any, port, log: () => {}, onState: (x) => states.push(x), onPhones: () => {}, retryMs: 20 });
  done.push(() => way.stop());
  await until(() => states.at(-1) === "error", 1000, "busy");
  busy.close();
  await until(() => states.at(-1) === "online", 1000, "free again");
});

test("the list: a snoozed agent's question shows, a worker keeps its name, the Archive is there; a failed request is tried again", async () => {
  const swarm = (name: string) => ({ swarm: { id: "s", name } });
  const snap = snapshotOf({ agents: [agent("k", swarm("coordinator")), agent("m", { ...swarm("Write the parser"), state: "ended" }), agent("z", { resumeAtMs: 5 }), agent("q", { resumeAtMs: 5, state: "blocked" })], machines: [], projects: [], version: "1" });
  const pane = (id: string): any => snap.panes.find((x) => x.pane_id === id);
  assert.deepEqual([pane("m").label, pane("k").label, !!pane("z").scheduled_resume, pane("q").scheduled_resume], ["Write the parser", undefined, true, undefined]);
  const w = await world();
  const { p } = await served(w);
  const s = p.open("/ws/herdr?delta=1");
  await until(() => s.said().some((m) => m.type === "archived" && m.count === 1), 1000, "the Archive's count");
  assert.equal((await p.http("GET", "/api/herdr/pins")).json.workspaces, undefined, "the phone's own to keep");
  assert.deepEqual((await p.http("POST", "/api/herdr/resume-now", { pane_id: "a1", send: true })).json, {});
  assert.deepEqual([w.of("agents.send").at(-1), w.of("agents.resumeAt").at(-1)], [{ id: "a1", text: "continue" }, { id: "a1", at: null }]);
  const real = w.hub.request;
  let n = 0;
  w.hub.request = async (m: string, q: any) => {
    if (m === "agents.send" && !n++) throw new Error("not now");
    return real(m, q);
  };
  assert.ok((await p.rpc("agent.prompt", { target: "a1", text: "hi" }, "K1")).error);
  assert.ok(!(await p.rpc("agent.prompt", { target: "a1", text: "hi" }, "K1")).error);
});

test("Claude Code woken in another mode than full access may still go back to it", () => {
  assert.deepEqual(launchArgs("claude", { mode: "manual", mayBypass: true }), ["--permission-mode", "default", "--allow-dangerously-skip-permissions"]);
  assert.deepEqual(launchArgs("claude", { mode: "bypassPermissions", mayBypass: true }), ["--permission-mode", "bypassPermissions"]);
});

test("an answer in words cut off half way chooses nothing; Antigravity's panel gets its keys", async () => {
  const w = await world();
  const card = { question: "Which database?", options: [{ label: "Postgres", keys: ["1"], selected: true }, { label: "Write-in...", keys: ["2"], input: true }] };
  w.agents.push(agent("g1", { provider: "agy", state: "blocked", prompt: card }));
  const { p, port } = await served(w);
  const read = (x: Phone) => x.rpc("pane.read", { pane_id: "g1", source: "visible", format: "ansi" });
  const keys = (x: Phone, ...k: string[]) => x.rpc("pane.send_keys", { pane_id: "g1", keys: k });
  await read(p);
  await keys(p, "down");
  await p.rpc("pane.send_text", { pane_id: "g1", text: "use sqlite" });
  // Back over another network, before the old connection is known to be gone; and after.
  const b = new Phone(`ws://127.0.0.1:${port}`);
  await b.ready;
  await read(b);
  assert.match((await keys(b, "enter")).error.message, /question changed/);
  p.drop();
  await tick(30);
  assert.match((await keys(b, "enter")).error.message, /question changed/);
  assert.equal(w.of("agents.keys").length, 0, "not Postgres");
  await keys(b, "down");
  await b.rpc("pane.send_text", { pane_id: "g1", text: "use sqlite" }).then((r) => assert.match(r.error.message, /question changed/));

  for (const k of ["alt+j", "2", "esc"]) assert.ok(!(await keys(b, k)).error, k);
  assert.deepEqual(w.of("agents.keys").map((x) => [x.keys, x.question]), [[["alt+j"], undefined], [["2"], undefined], [["esc"], undefined]]);
});

test("a question answered on the Mac long before doesn't hold up the next one's answer", async () => {
  const w = await world();
  const ask = (q: string) => agent("c1", { provider: "codex", state: "blocked", prompt: { question: q, options: [{ label: "Yes", keys: ["1"], selected: true }] } });
  w.agents.push(ask("One?"));
  const { p, api } = await served(w);
  const read = () => p.rpc("pane.read", { pane_id: "c1", source: "visible", format: "ansi" });
  await read();
  const now = Date.now;
  Date.now = () => now() + 4_000;
  done.push(() => (Date.now = now));
  try {
    api.event("agents", { agents: [ask("Two?")] });
    await read();
    assert.ok(!(await p.rpc("pane.send_keys", { pane_id: "c1", keys: ["enter"] })).error);
    assert.equal(w.of("agents.keys").at(-1).question, "Two?");
  } finally {
    Date.now = now;
  }
});
