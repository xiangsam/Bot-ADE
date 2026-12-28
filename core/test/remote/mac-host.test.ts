// A Mac as a machine of the user's other Mac, for real over our relay on 127.0.0.1: the MacHost over a stub
// manager, and the other Mac's own Hub, which pairs with its link as it does with a Linux machine. The other Mac
// drives this one's agents; Shepherd's threads, this Mac's machines and its settings stay here; chats are shared
// with the app here; whose worker is whose; and it is cut off by Remove from either side.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdirSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { DEFAULT_LIMITS } from "../../../relay/src/limits.ts";
import { operatorHash, startRelay } from "../../../relay/src/main.ts";
import { Hub } from "../../src/remote/hub.ts";
import { METHODS } from "../../src/remote/ids.ts";
import { MACS_APP_METHODS, MacHost } from "../../src/remote/mac-host.ts";
import { ChatShare, PhoneHost } from "../../src/remote/phone.ts";
import { testRoot } from "./tmp.ts";
import { tick, until } from "./hubkit.ts";

const scratch = mkdtempSync(join(testRoot(), "machost-"));
const work = join(scratch, "work");
mkdirSync(work);
const stops: (() => Promise<unknown> | unknown)[] = [];
after(async () => {
  for (const s of stops.reverse()) await s();
  rmSync(scratch, { recursive: true, force: true });
});
const agent = (id: string, o: any = {}) => ({ id, provider: "claude", providerLabel: "Claude Code", title: id, terminal: `t-${id}`, state: "idle", turn: 1, cwd: work, project: "work", activityMs: 1, ...o });

/** The manager here: what herdr-core would run, recorded. */
class Mgr extends EventEmitter {
  connected = true;
  hc = { version: "0.0.0-test" };
  agents: any[] = [agent("a1aaaaaa"), agent("b0bbbbbb", { role: "bot", title: "Shepherd" }), agent("w1wwwwww", { by: "b0bbbbbb", dispatched: true, managed: true, fresh: true, unread: false, workProject: "work" })];
  did: any[] = [];
  open = new Set<string>();
  streams = 0;
  list = () => this.agents;
  archived = () => [{ id: "old1old1", title: "Old", dispatcher: "b0bbbbbb" }, { id: "oldboold", title: "Old thread", role: "bot" }];
  isThread = (id: string) => [...this.agents, ...this.archived()].some((a: any) => a.role === "bot" && a.id.startsWith(id));
  importSession = async (p: any, outside?: boolean) => (this.did.push(["import", p.sessionId, outside]), agent("i1iiiiii", { by: "b0bbbbbb", dispatched: true, managed: true }));
  resumeSession = this.importSession;
  projects = () => [{ path: work }];
  openChat(id: string) {
    this.open.add(id);
    return { items: [{ id: "r1", kind: "user", text: "hello" }], more: 0, agent: this.agents.find((a) => a.id === id) };
  }
  closeChat = (id: string) => void this.open.delete(id);
  closeSubagent() {}
  detach = (s: string) => void this.did.push(["detach", s]);
  noteUserActivity() {}
  readScreen = async () => "";
  send = async (id: string, text: string) => void this.did.push(["send", id, text]);
  unqueue = (id: string) => (this.emit("composer.fill", { id, text: "back again" }), null);
  search = async () => [{ id: "a1aaaaaa", snippet: "x" }, { id: "b0bbbbbb", snippet: "secret" }];
  attach = async () => ({ stream: `s${++this.streams}` });
  termInput = (s: string, d: string) => void this.did.push(["input", s, d]);
  setUpkeepRules = () => void this.did.push(["rules"]);
  applyWorkerProfile = (p: any) => (this.did.push(["profile"]), p);
  create = async (p: any) => {
    const a = agent("n1nnnnnn", { title: p.title ?? "new", cwd: p.cwd, ...(p.dispatcher ? { by: p.dispatcher } : {}) });
    this.agents.push(a);
    this.did.push(["create", p]);
    this.emit("agents", { agents: [a] });
    return a;
  };
}

test("another Mac pairs with this one and drives its agents; Shepherd, machines and settings stay here", async () => {
  const op = "op-token-mac-host-test-0123456789abcd";
  const relay = await startRelay(
    { listen: { host: "127.0.0.1", port: 0 }, tls: null, metrics: null, operatorTokenHashes: [operatorHash(op)], trustProxy: false, log: { level: "warn", ip: "none" }, limits: { ...DEFAULT_LIMITS } },
    { logSink: () => {}, tickMs: 50 },
  );
  stops.push(() => relay.close());

  // ---- the Mac that is reached ----
  const mgr = new Mgr();
  const toApp: { ev: string; d: any }[] = [];
  const share = new ChatShare(async (m, p) => (m === "chat.open" ? mgr.openChat(p.id) : m === "chat.close" ? (mgr.closeChat(p.id), null) : null));
  let known: any = { endpoint: `127.0.0.1:${relay.port}`, useTls: false };
  const home = join(scratch, "studio");
  const macs = new MacHost({
    home,
    mgr: mgr as any,
    share,
    relay: () => known,
    setRelay: async (p) => void (known = { ...known, ...Object.fromEntries(Object.entries(p).filter(([, v]) => v !== undefined)) }),
    name: () => "Studio",
    emit: (ev, d) => toApp.push({ ev, d }),
    log: () => {},
    timing: { pollMs: 60, baseBackoffMs: 40, tickMs: 600_000 },
  });
  stops.push(() => macs.stop());
  assert.equal(macs.settings().state, "off");
  await assert.rejects(macs.appCall("macs.set", { enabled: true }), (e: any) => e.kind === "macs_setup");
  await assert.rejects(macs.appCall("macs.pair", {}), (e: any) => e.kind === "macs_off");
  const st: any = await macs.appCall("macs.set", { token: op, enabled: true });
  assert.ok(st.enabled && st.hasToken && !JSON.stringify([st, toApp]).includes(op), "the token never goes back");
  assert.equal(statSync(join(home, "remote", "macs", "host.json")).mode & 0o777, 0o600);
  await until(() => macs.settings().state === "connected", 10_000, "on the relay");
  const { link } = (await macs.appCall("macs.pair", {})) as any;

  // ---- the other Mac: its hub, as it is ----
  const heard: { ev: string; d: any }[] = [];
  const hub = new Hub({ mgr: { list: () => [], followRemote: () => {} } as any, local: { "agents.list": () => [], "archive.list": () => [], "agents.search": () => [] }, home: join(scratch, "air"), emit: (ev, d) => heard.push({ ev, d }), log: () => {}, macName: "Air", timing: { baseBackoffMs: 40, maxBackoffMs: 100 } });
  stops.push(() => hub.stop());
  const ask = (m: string, p: any = {}): Promise<any> => hub.request(m, p, "app") as Promise<any>;
  assert.equal((await ask("machines.parse", { link })).kind, "mac");
  const m = await ask("machines.pair", { link });
  assert.deepEqual([m.slug, m.name, m.state, m.mac, m.os], ["studio", "Studio", "online", true, process.platform]);
  await until(() => toApp.some((e) => e.ev === "macs.paired" && e.d.name === "Air"));
  assert.deepEqual(macs.devices().map((d) => [d.name, d.online]), [["Air", true]]);

  // Its agents, without Shepherd's; a worker of this Mac's Shepherd is just an agent there.
  const list = await ask("agents.list");
  await until(() => heard.some((e) => e.ev === "agents" && e.d.agents.length === 2));
  const seen = heard.filter((e) => e.ev === "agents").at(-1)!.d.agents;
  assert.deepEqual(seen.map((a: any) => [a.id, a.dispatched ?? a.managed, a.by, !!a.unread]), [["studio:a1aaaaaa", undefined, undefined, false], ["studio:w1wwwwww", undefined, undefined, false]]);
  // (Its news from before the pairing is old; what comes after is news there.)
  mgr.emit("agents", { agents: [{ ...mgr.agents[2], activityMs: Date.now() + 1000 }] });
  await until(() => heard.some((e) => e.ev === "agents" && e.d.agents.some((a: any) => a.id === "studio:w1wwwwww" && a.unread)));
  assert.ok(list.every((a: any) => a.role !== "bot"));
  await ask("agents.send", { id: "studio:a1aaaaaa", text: "go on" });
  assert.deepEqual(mgr.did.at(-1), ["send", "a1aaaaaa", "go on"]);
  // Its threads can't be reached by name, by the start of it, or as an archive; nor its machines.
  for (const [method, p] of [["chat.open", { id: "studio:b0bbbbbb" }], ["agents.send", { id: "studio:b0bbbbbb", text: "x" }], ["cli.message", { id: "studio:b0bb", text: "x" }], ["archive.restore", { id: "studio:oldboold" }], ["term.attach", { id: "studio:b0bbbbbb", cols: 80, rows: 24 }], ["agents.inspect", { id: "studio: b0bbbbbb" }], ["cli.archive", { id: "studio:b0bbbbbb " }], ["agents.answer", { id: "studio:\tb0bb", option: 1 }], ["agents.send", { id: "studio:buildbox:c1", text: "x" }]] as const)
    await assert.rejects(ask(method, p), (e: any) => e.kind === "not_found", `${method} ${p.id}`);
  assert.deepEqual((await ask("archive.list")).map((a: any) => [a.id, a.dispatcher]), [["studio:old1old1", undefined]]);
  // A session is looked for as an outsider does, and what comes back is an agent as it is seen there.
  const got = await ask("sessions.import", { machine: "studio", provider: "claude", sessionId: "s-1", cwd: work });
  assert.deepEqual([mgr.did.at(-1), got.id, got.managed, got.by], [["import", "s-1", true], "studio:i1iiiiii", undefined, undefined]);
  mgr.emit("agent.removed", { id: "b0bbbbbb" });
  assert.deepEqual((await ask("agents.search", { q: "x" })).map((h: any) => h.id), ["studio:a1aaaaaa"]);
  mgr.emit("agents", { agents: [mgr.agents[1]] });
  // The settings it pushes to machines aren't taken.
  await tick(50);
  assert.ok(!mgr.did.some((d) => d[0] === "rules"));
  assert.ok(!heard.some((e) => JSON.stringify(e.d).includes("b0bbbbbb")));

  // A chat both have open: closed here only when both have let go.
  await ask("chat.open", { id: "studio:a1aaaaaa" });
  await share.request("app", "chat.open", { id: "a1aaaaaa" }, "app");
  await ask("chat.close", { id: "studio:a1aaaaaa" });
  await tick(30);
  assert.ok(mgr.open.has("a1aaaaaa"));
  await ask("chat.open", { id: "studio:a1aaaaaa" });
  await share.request("app", "chat.close", { id: "a1aaaaaa" }, "app");
  assert.ok(mgr.open.has("a1aaaaaa"));
  mgr.emit("chat.items", { id: "a1aaaaaa", items: [{ id: "r2", kind: "assistant", text: "done" }], at: [1] });
  await until(() => heard.some((e) => e.ev === "chat.items" && e.d.id === "studio:a1aaaaaa"));
  await ask("chat.close", { id: "studio:a1aaaaaa" });
  await until(() => !mgr.open.has("a1aaaaaa"));

  // A message taken back goes to the field of the Mac that asked.
  await ask("agents.unqueue", { id: "studio:a1aaaaaa", key: "k" });
  await until(() => heard.some((e) => e.ev === "composer.fill" && e.d.id === "studio:a1aaaaaa"));
  assert.ok(macs.takes("a1aaaaaa"));
  const fills = () => heard.filter((e) => e.ev === "composer.fill").length;
  macs.acted("agents.unqueue", "a1aaaaaa");
  assert.ok(!macs.takes("a1aaaaaa"));
  mgr.emit("composer.fill", { id: "a1aaaaaa", text: "ours" });
  mgr.emit("notice", { text: "Tidied up two worktrees" });
  await tick(50);
  assert.deepEqual([fills(), heard.some((e) => e.ev === "notice")], [1, false]);

  // A terminal it opens is its own; the app here isn't sent its output.
  const t = await ask("term.attach", { id: "studio:a1aaaaaa", cols: 80, rows: 24 });
  assert.ok(macs.owns("s1") && !macs.owns("s2"));
  mgr.emit("term.data", { stream: "s1", data: "$ " });
  mgr.emit("term.data", { stream: "s9", data: "ours" });
  await until(() => heard.some((e) => e.ev === "term.data"));
  assert.deepEqual(heard.filter((e) => e.ev === "term.data").map((e) => [e.d.stream, e.d.data]), [[t.stream, "$ "]]);

  // A worker the other Mac's Shepherd starts here is that Shepherd's.
  const w = await ask("cli.dispatch", { machine: "studio", repo: work, task: "Fix the parser", provider: "claude" });
  assert.equal(w.id, "studio:n1nnnnnn");
  assert.match(mgr.did.find((d) => d[0] === "create")![1].dispatcher, /^hub:d_[0-9a-f]{8}$/);
  assert.ok(!mgr.did.some((d) => d[0] === "profile"), "not by this Mac's profiles");
  await until(() => heard.some((e) => e.ev === "agents" && e.d.agents.some((a: any) => a.id === "studio:n1nnnnnn" && a.dispatched && a.managed && !a.unread)));

  // A link is used once; its own Mac refuses it, and a phone's code says what it is.
  await assert.rejects(ask("machines.pair", { link }), (e: any) => e.kind === "link_used" || e.kind === "link_pending");
  const own = new Hub({ mgr: { list: () => [], followRemote: () => {} } as any, local: {}, home: join(scratch, "own"), emit: () => {}, log: () => {}, ownKey: () => macs.key() });
  stops.push(() => own.stop());
  await assert.rejects(own.request("machines.pair", { link: ((await macs.appCall("macs.pair", {})) as any).link }, "app"), (e: any) => e.kind === "own_link");
  const phones = new PhoneHost({ home: join(scratch, "ph"), hub: { request: async () => ({}), machines: () => [], agent: () => undefined }, share, emit: () => {}, log: () => {}, timing: { pollMs: 60 } });
  stops.push(() => phones.stop());
  await phones.set({ endpoint: known.endpoint, useTls: false, token: op, enabled: true });
  await until(() => phones.settings().state === "connected", 10_000);
  await assert.rejects(ask("machines.pair", { link: (await phones.pair({})).link }), (e: any) => e.kind === "phone_link");
  await until(() => phones.devices().length === 0);

  // Switched off while a Mac pairs, at any moment of it: none is left listed that can't come back.
  for (let ms = 0; ms < 14; ms += 2) {
    const other = new Hub({ mgr: { list: () => [], followRemote: () => {} } as any, local: { "agents.list": () => [] }, home: join(scratch, `g${ms}`), emit: () => {}, log: () => {}, macName: `G${ms}` });
    const pairing = other.request("machines.pair", { link: ((await macs.appCall("macs.pair", {})) as any).link }, "app").then(() => true, () => false);
    await tick(ms);
    await macs.appCall("macs.set", { enabled: false });
    const paired = await pairing;
    await tick(30);
    assert.equal(macs.devices().some((d) => d.name === `G${ms}`), paired, `${ms} ms`);
    await other.stop();
    await macs.appCall("macs.set", { enabled: true });
    await until(() => macs.settings().state === "connected", 10_000);
  }
  for (const d of macs.devices()) if (d.name.startsWith("G")) macs.remove(d.id);
  await until(() => hub.machines()[1]!.state === "online", 10_000, "back after that");

  // Off and on again: it comes back by itself. Then removed here: cut off at once.
  await macs.appCall("macs.set", { enabled: false });
  assert.equal(macs.settings().state, "off");
  await until(() => hub.machines()[1]!.state === "offline" && /has to be awake/.test(hub.machines()[1]!.error ?? ""));
  assert.ok(mgr.did.some((d) => d[0] === "detach" && d[1] === "s1"));
  await macs.appCall("macs.set", { enabled: true });
  await until(() => hub.machines()[1]!.state === "online", 10_000, "back");
  await macs.appCall("macs.remove", { id: macs.devices()[0]!.id });
  await until(() => hub.machines()[1]!.state === "revoked", 10_000, "revoked");
  assert.deepEqual(macs.devices(), []);
});

test("its switch and links are the app's alone", () => {
  for (const m of MACS_APP_METHODS) assert.ok(!Object.hasOwn(METHODS, m), m);
});
