// The Mac's core as a host for phones, for real against our relay on 127.0.0.1: a real Hub (stub
// handlers behind it) and the PhoneHost, and a phone built from the hub's own client code
// (connectMachine: the relay client socket, the Noise initiator, a Tunnel). Pair with a link, use
// the allowed methods, be refused the rest, hear the right events, share a chat with the app, and
// be cut off by Remove; a spent or expired link is refused.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { DEFAULT_LIMITS } from "../../../relay/src/limits.ts";
import { operatorHash, startRelay } from "../../../relay/src/main.ts";
import { b64url, generateKeypair } from "../../src/remote/channel.ts";
import { Hub } from "../../src/remote/hub.ts";
import { METHODS } from "../../src/remote/ids.ts";
import { decodeLink } from "../../src/remote/pairing.ts";
import { ChatShare, HOST_APP_METHODS, PhoneHost } from "../../src/remote/phone.ts";
import { PHONE_EVENTS, PHONE_METHODS, phoneParams } from "../../src/remote/phone-api.ts";
import { connectMachine, type MachineTarget } from "../../src/remote/relay-client-link.ts";
import type { Tunnel } from "../../src/remote/tunnel.ts";
import { testRoot } from "./tmp.ts";
import { tick, until } from "./hubkit.ts";

const scratch = mkdtempSync(join(testRoot(), "phone-"));
const stops: (() => Promise<unknown> | unknown)[] = [];
after(async () => {
  for (const s of stops.reverse()) await s();
  rmSync(scratch, { recursive: true, force: true });
});

test("the phone's method table: exactly these, each one the hub knows, none of the dangerous ones", () => {
  assert.deepEqual(Object.keys(PHONE_METHODS).sort(), [
    "agents.create", "agents.discard", "agents.handOver", "agents.interrupt", "agents.keys", "agents.list", "agents.managed", "agents.pin", "agents.queue", "agents.release", "agents.rename", "agents.resume",
    "agents.seen", "agents.send", "agents.sendQueued", "agents.setEffort", "agents.setMode", "agents.setPlan", "agents.stop", "agents.unqueue", "agents.unread",
    "chat.around", "chat.close", "chat.later", "chat.open", "chat.page", "chat.users",
    "hello", "inbox.decisions", "inbox.markDecision", "machines.list", "projects.list", "providers.efforts", "providers.models", "providers.modes",
    "push.card", "push.front", "push.register", "push.unregister", "threads.create", "threads.list", "tunnel.hello", "tunnel.ping", "tunnel.revokeSelf",
  ]);
  for (const [m, spec] of Object.entries(PHONE_METHODS)) assert.ok(Object.hasOwn(METHODS, m), `${m} is a hub method`), assert.ok(Array.isArray(spec.keep));
  for (const m of Object.keys(METHODS)) {
    if (/^(term|fs|git|prefs|routines|dream|scripts|images|files|worktrees|machines\.(pair|remove|parse|reconnect|rename)|cli|bot|archive|sessions|turns|changes)\b/.test(m)) assert.ok(!(m in PHONE_METHODS), `${m} is refused`);
  }
  for (const m of ["agents.put", "agents.putChunk", "agents.cycleMode", "agents.goal", "agents.answer", "chat.copy", "chat.output", "threads.archive", "constructor", "__proto__"]) assert.ok(!PHONE_METHODS[m], m);
  for (const m of HOST_APP_METHODS) assert.ok(!PHONE_METHODS[m], `${m} is the Mac app's`);
  assert.deepEqual(Object.keys(PHONE_EVENTS).sort(), ["agent.removed", "agents", "chat.items", "chat.reset", "inbox.decisions", "machines", "managed"]);
  // Params outside a row's list are dropped: no images, no bot role on a create.
  assert.deepEqual(phoneParams(PHONE_METHODS["agents.send"], { id: "a1", text: "hi", images: ["/etc/passwd"] }), { id: "a1", text: "hi" });
  assert.deepEqual(Object.keys(phoneParams(PHONE_METHODS["agents.create"], { provider: "claude", cwd: "/x", role: "bot", dispatcher: "b", images: [] })), ["provider", "cwd"]);
});

test("pair a phone over the relay, drive agents as the user, be refused the rest, then be removed", async () => {
  const op = "op-token-phone-host-test-0123456789ab";
  const relay = await startRelay(
    { listen: { host: "127.0.0.1", port: 0 }, tls: null, metrics: null, operatorTokenHashes: [operatorHash(op)], trustProxy: false, log: { level: "warn", ip: "none" }, limits: { ...DEFAULT_LIMITS } },
    { logSink: () => {}, tickMs: 50 },
  );
  stops.push(() => relay.close());
  const home = join(scratch, "mac");

  // ---- the Mac: a hub with stub handlers, the chat share, the phone host ----
  const agents = [
    { id: "a1", provider: "claude", providerLabel: "Claude Code", title: "fix the bug", state: "idle", turn: 1 },
    { id: "t1", provider: "shell", providerLabel: "Terminal", title: "zsh", state: "idle", turn: 0 },
  ];
  const calls: { m: string; p: any }[] = [];
  const rec = (m: string, r: (p: any) => unknown) => (p: any) => (calls.push({ m, p }), r(p));
  const local: Record<string, (p: any) => unknown> = {
    hello: rec("hello", () => ({ version: "9.9.9", connected: true, hc: "0.1.23", home: "/Users/someone", logs: "/logs" })),
    "agents.list": rec("agents.list", () => agents),
    "agents.create": rec("agents.create", (p) => ({ id: "a2", provider: p.provider, title: "new", state: "starting", turn: 0 })),
    "agents.send": rec("agents.send", () => null),
    "agents.keys": rec("agents.keys", () => null),
    "agents.seen": rec("agents.seen", () => null),
    "agents.setMode": rec("agents.setMode", (p) => ({ mode: p.mode })),
    "agents.setEffort": rec("agents.setEffort", (p) => ({ effort: p.effort })),
    "chat.open": rec("chat.open", (p) => ({ items: [{ id: "i1", kind: "user", text: "hi", images: 1, imagePaths: ["/Users/someone/.ade/images/x.png"] }], more: 0, agent: agents.find((a) => a.id === p.id) })),
    "chat.page": rec("chat.page", () => ({ items: [{ id: "i0", kind: "assistant", text: "older" }], more: 0 })),
    "chat.close": rec("chat.close", () => null),
    "threads.list": rec("threads.list", () => [{ id: "b1", title: "Inbox", kind: "general" }]),
    "threads.create": rec("threads.create", (p) => ({ id: "b2", title: p.title, role: "bot" })),
    "projects.list": rec("projects.list", () => [{ path: scratch, name: "scratch" }]),
    "providers.modes": rec("providers.modes", () => ({ claude: { label: "Mode", options: [] } })),
    "term.input": rec("term.input", () => null),
    "fs.isDir": rec("fs.isDir", () => ({ ok: true })),
    "prefs.set": rec("prefs.set", () => ({})),
  };
  const appEvents: { ev: string; d: any }[] = [];
  let phones: PhoneHost | undefined;
  const hub = new Hub({
    mgr: { list: () => agents, followRemote: () => {} } as any,
    local,
    home,
    emit: (ev, d) => phones?.event(ev, d),
    log: () => {},
    macName: "Test Mac",
  });
  stops.push(() => hub.stop());
  const share = new ChatShare((m, p, via) => hub.request(m, p, via));
  let offset = 0;
  const now = () => Date.now() + offset;
  const logs: string[] = [];
  phones = new PhoneHost({
    home,
    hub,
    share,
    emit: (ev, d) => appEvents.push({ ev, d }),
    log: (s) => logs.push(s),
    projects: () => [{ path: scratch }],
    now,
    timing: { pollMs: 100, baseBackoffMs: 50, tickMs: 600_000 },
  });
  stops.push(() => phones!.stop());

  // ---- Settings ▸ Phone: off until the relay and its token are set ----
  let st: any = await phones.appCall("phone.get", {});
  assert.equal(st.enabled, false);
  assert.equal(st.state, "off");
  assert.equal(st.hasToken, false);
  await assert.rejects(phones.appCall("phone.set", { enabled: true }), (e: any) => e.kind === "phone_setup");
  await assert.rejects(phones.appCall("phone.pair", {}), (e: any) => e.kind === "phone_off");
  await assert.rejects(phones.appCall("phone.set", { endpoint: "not an address" }), (e: any) => e.kind === "bad_request");
  st = await phones.appCall("phone.set", { endpoint: `127.0.0.1:${relay.port}`, useTls: false, token: op, enabled: true });
  assert.equal(st.enabled, true);
  assert.equal(st.hasToken, true);
  assert.ok(!JSON.stringify(st).includes(op), "the token never goes back to the app");
  assert.ok(!JSON.stringify(appEvents).includes(op));
  const hostDir = join(home, "remote", "host");
  assert.equal(statSync(hostDir).mode & 0o777, 0o700);
  for (const f of ["host.json", "operator-token"]) assert.equal(statSync(join(hostDir, f)).mode & 0o777, 0o600, f);
  await until(() => phones!.settings().state === "connected", 10_000, "the host on the relay");
  assert.ok(appEvents.some((e) => e.ev === "phone" && e.d.state === "connected"));

  // ---- Pair iPhone… ----
  const pr: any = await phones.appCall("phone.pair", {});
  assert.match(pr.link, /^ade:\/\/pair#[A-Za-z0-9_-]+$/);
  assert.ok(pr.link.length < 400, `a scannable link (${pr.link.length} chars)`);
  assert.match(pr.png, /^data:image\/png;base64,/);
  assert.match(pr.svg, /^<svg/);
  assert.equal(pr.fingerprint, st.fingerprint);
  assert.ok(Math.abs(pr.expMs - (now() + 5 * 60_000)) < 5_000);
  const l = decodeLink(pr.link, now());
  assert.equal(l.name, "Test Mac");
  assert.deepEqual(l.relay, { endpoint: `127.0.0.1:${relay.port}`, useTls: false });

  // ---- the phone, from the hub's own client code ----
  const kp = generateKeypair();
  const device = { pub: b64url(kp.pub), sec: b64url(kp.sec) };
  const target = (admission: string, pair?: string): MachineTarget => ({ relay: l.relay, sid: l.sid, dk: l.dk, device, admission, auth: pair ? { v: 1, pair, name: "Test iPhone" } : { v: 1 } });
  const dial = async (t: MachineTarget, tries = 20): Promise<Tunnel> => {
    for (let i = 0; ; i++) {
      try {
        return await connectMachine(t, { timeoutMs: 3_000 });
      } catch (e: any) {
        // The relay may not have the new admission yet.
        if (i < tries && e?.kind === "unauthorized" && e?.status === 401) {
          await tick(50);
          continue;
        }
        throw e;
      }
    }
  };
  let phone = await dial(target(l.ct, l.pt));
  stops.push(() => phone.close(1000));
  const events: { ev: string; d: any }[] = [];
  phone.onEvent((ev, d) => events.push({ ev, d }));
  const hello: any = await phone.call("tunnel.hello", { proto: 1, minProto: 1 });
  assert.equal(hello.kind, "mac");
  assert.equal(hello.proto, 1);
  assert.match(hello.device, /^d_[0-9a-f]{8}$/);
  assert.equal(typeof hello.relayToken, "string");
  await until(() => appEvents.some((e) => e.ev === "phone.paired"), 3_000, "the app told of the pairing");
  assert.deepEqual(appEvents.find((e) => e.ev === "phone.paired")!.d, { id: hello.device, name: "Test iPhone", fingerprint: phones.devices()[0].fingerprint });
  assert.deepEqual(phones.devices().map((d) => [d.id, d.name, d.online]), [[hello.device, "Test iPhone", true]]);
  // The relay token is given once.
  assert.equal(((await phone.call("tunnel.hello", {})) as any).relayToken, undefined);

  // ---- allowed: as the app calls them ----
  const app: any = await phone.call("hello");
  assert.equal(app.version, "9.9.9");
  assert.equal(app.connected, true);
  assert.equal(app.machines[0].name, "Test Mac");
  const list: any = await phone.call("agents.list");
  assert.deepEqual(list.map((a: any) => [a.id, a.machine]), [["a1", "local"], ["t1", "local"]]);
  assert.deepEqual(await phone.call("machines.list"), hub.machines());
  assert.deepEqual(await phone.call("threads.list"), [{ id: "b1", title: "Inbox", kind: "general" }]);
  assert.equal(((await phone.call("threads.create", { title: "Trip" })) as any).id, "b2");
  assert.ok(await phone.call("providers.modes"));
  const opened: any = await phone.call("chat.open", { id: "a1" });
  assert.equal(opened.items[0].text, "hi");
  // Images are this Mac's files: a phone gets placeholders, never the path.
  assert.deepEqual(opened.items[0].imagePaths, [""]);
  await phone.call("agents.send", { id: "a1", text: "go on", images: ["/etc/hosts"] });
  assert.deepEqual(calls.findLast((c) => c.m === "agents.send")!.p, { id: "a1", text: "go on" });
  await phone.call("agents.keys", { id: "a1", keys: ["Enter"], option: 0 });
  // What runs it: its mode and effort, as the user picks them on the phone.
  assert.deepEqual(await phone.call("agents.setMode", { id: "a1", mode: "Plan", args: ["--x"] }), { mode: "Plan" });
  assert.deepEqual(calls.findLast((c) => c.m === "agents.setMode")!.p, { id: "a1", mode: "Plan" });
  assert.deepEqual(await phone.call("agents.setEffort", { id: "a1", effort: "high" }), { effort: "high" });
  // Creating: coding agents with the mode and effort the user picks; never a bot's role.
  const made: any = await phone.call("agents.create", { provider: "claude", cwd: scratch, mode: "plan", effort: "high", role: "bot", dispatcher: "x" });
  assert.equal(made.machine, "local");
  assert.deepEqual(calls.findLast((c) => c.m === "agents.create")!.p, { provider: "claude", cwd: scratch, mode: "plan", effort: "high" });
  // Pressed again after a drop, with the same id: the first one's answer, no second agent.
  agents.push({ id: "a2", provider: "claude", providerLabel: "Claude Code", title: "new", state: "starting", turn: 0 });
  const starts = () => calls.filter((c) => c.m === "agents.create").length;
  const before = starts();
  const twice: any[] = [];
  for (let i = 0; i < 2; i++) twice.push(await phone.call("agents.create", { provider: "claude", cwd: scratch, mid: "start-0001" }));
  assert.deepEqual([starts() - before, twice[0].id, twice[1].id, twice[1].already], [1, "a2", "a2", true]);
  assert.equal("mid" in calls.findLast((c) => c.m === "agents.create")!.p, false);
  agents.pop();
  await phone.call("agents.create", { provider: "codex", scratch: true, prompt: "hi" });

  // ---- refused, with a clear error ----
  const refused = async (m: string, p: any = {}, kind = "phone_refused") => {
    const n = calls.length;
    await assert.rejects(phone.call(m, p), (e: any) => e.kind === kind && typeof e.message === "string" && e.message.length > 0, m);
    assert.equal(calls.length, n, `${m} reached no handler`);
  };
  await refused("term.input", { stream: "s1", data: "ls\n" });
  await refused("term.attach", { id: "a1" });
  await refused("fs.isDir", { path: "/" });
  await refused("fs.listDirs", { path: "~" });
  await refused("git.push", { id: "a1" });
  await refused("prefs.set", { x: 1 });
  await refused("routines.list");
  await refused("dream.run");
  await refused("scripts.run", { id: "a1", name: "x" });
  await refused("agents.putChunk", { id: "a1" });
  await refused("agents.setMode", { id: "t1", mode: "x" });
  await refused("agents.setEffort", { id: "t1", effort: "high" });
  await refused("agents.cycleMode", { id: "a1" });
  await refused("machines.pair", { link: pr.link });
  await refused("phone.pair");
  await refused("phone.remove", { id: hello.device });
  await refused("cli.dispatch", { repo: "/", task: "x" });
  await refused("agents.create", { provider: "shell", cwd: scratch });
  await refused("agents.create", { provider: "", cwd: scratch });
  await refused("agents.send", { id: "t1", text: "rm -rf ~" });
  await refused("agents.keys", { id: "t1", keys: ["Enter"] });
  await refused("agents.create", { provider: "claude", cwd: "/" }, "forbidden");

  // ---- events: what the phone needs, and only that ----
  hub.localEvent("agents", { agents: [{ ...agents[0], state: "working" }] });
  hub.localEvent("chat.items", { id: "a1", items: [{ id: "i2", kind: "assistant", text: "done" }] });
  hub.localEvent("chat.items", { id: "zz", items: [{ id: "j1", kind: "assistant", text: "not open here" }] });
  hub.localEvent("term.data", { stream: "s1", data: "secret" });
  hub.localEvent("routines", {});
  hub.localEvent("notice", { text: "x" });
  await until(() => events.some((e) => e.ev === "chat.items"), 3_000, "the chat's new row");
  await tick(100);
  assert.deepEqual(events.map((e) => e.ev).filter((ev) => ev !== "phone"), ["agents", "chat.items"]);
  assert.equal(events[0].d.agents[0].machine, "local");
  assert.deepEqual(events[1].d, { id: "a1", items: [{ id: "i2", kind: "assistant", text: "done" }] });

  // ---- one chat, open on the app and the phone: closed when the last lets go ----
  await share.request("app", "chat.open", { id: "a1" }, "app");
  // A row the app paged in isn't the phone's: its place there is unknown.
  await share.request("app", "chat.page", { id: "a1" }, "app");
  hub.localEvent("chat.items", { id: "a1", items: [{ id: "i0", kind: "assistant", text: "older, edited" }, { id: "i1", kind: "user", text: "hi (edited)" }] });
  await until(() => events.filter((e) => e.ev === "chat.items").length === 2, 3_000);
  assert.deepEqual(events.at(-1)!.d.items.map((it: any) => it.id), ["i1"]);
  // With places: a row from before the phone's window that nobody was given isn't new; one after is.
  hub.localEvent("chat.items", { id: "a1", items: [{ id: "h9", kind: "assistant", text: "very old" }, { id: "i3", kind: "assistant", text: "new" }], at: [-1, 50] });
  await until(() => events.filter((e) => e.ev === "chat.items").length === 3, 3_000);
  assert.deepEqual(events.at(-1)!.d.items.map((it: any) => it.id), ["i3"]);
  await phone.call("chat.close", { id: "a1" });
  assert.ok(!calls.some((c) => c.m === "chat.close"), "the app still holds it");
  await share.request("app", "chat.close", { id: "a1" }, "app");
  assert.equal(calls.filter((c) => c.m === "chat.close").length, 1);

  // ---- a spent link is refused ----
  await tick(300);
  const kp2 = generateKeypair();
  await assert.rejects(
    connectMachine({ ...target(l.ct, l.pt), device: { pub: b64url(kp2.pub), sec: b64url(kp2.sec) } }, { timeoutMs: 3_000 }),
    (e: any) => e.kind === "unauthorized",
  );

  // ---- the phone comes back with its relay token, not the link ----
  phone.close(1000);
  await until(() => !phones!.devices()[0].online, 3_000, "the session over");
  assert.ok(phones.devices()[0].lastSeenMs);
  phone = await dial(target(hello.relayToken));
  phone.onEvent((ev, d) => events.push({ ev, d }));
  assert.equal(((await phone.call("tunnel.hello", {})) as any).device, hello.device);
  await phone.call("chat.open", { id: "a1" });

  // ---- Remove…: the session closes at once, and the relay won't take it back ----
  let closedWith = 0;
  phone.onClose((code) => (closedWith = code));
  const t0 = Date.now();
  await phones.appCall("phone.remove", { id: hello.device });
  await until(() => closedWith !== 0, 2_000, "the phone cut off");
  assert.ok(Date.now() - t0 < 2_000);
  assert.ok([4009, 1008].includes(closedWith), `closed with ${closedWith}`);
  assert.deepEqual(phones.devices(), []);
  // Its chat let go of with it.
  await until(() => calls.filter((c) => c.m === "chat.close").length === 2, 2_000, "its chat closed");
  await tick(300);
  await assert.rejects(connectMachine(target(hello.relayToken), { timeoutMs: 3_000 }), (e: any) => e.kind === "unauthorized");

  // ---- an expired link is refused ----
  const pr2: any = await phones.appCall("phone.pair", { ttlMs: 60_000 });
  const l2 = decodeLink(pr2.link, now());
  offset = 2 * 60_000;
  await tick(400); // a poll: the relay stops admitting it
  const kp3 = generateKeypair();
  await assert.rejects(
    connectMachine({ relay: l2.relay, sid: l2.sid, dk: l2.dk, device: { pub: b64url(kp3.pub), sec: b64url(kp3.sec) }, admission: l2.ct, auth: { v: 1, pair: l2.pt, name: "Late" } }, { timeoutMs: 3_000 }),
    (e: any) => e.kind === "unauthorized",
  );
  assert.deepEqual(phones.devices(), []);

  // ---- nothing secret in the log; turning it off leaves the relay ----
  const secrets = [op, hello.relayToken, l.pt, l.ct, JSON.parse(readFileSync(join(hostDir, "host.json"), "utf8")).routeSecret];
  for (const s of secrets) assert.ok(!logs.join("\n").includes(s), "a secret in the log");
  st = await phones.appCall("phone.set", { enabled: false });
  assert.equal(st.state, "off");
  assert.equal(st.hasToken, true);
});
