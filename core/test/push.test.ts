// Notifications for the phones (src/remote/push): what is news and in which words, when it is held back or
// dropped, and the real protocol against a stand-in for Apple's server that asks for the certificate.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync, existsSync, chmodSync, renameSync } from "node:fs";
import http2 from "node:http2";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { Apns, openCertFile, readCert } from "../src/remote/push/apns.ts";
import { PushHost } from "../src/remote/push/host.ts";
import { saysMessage } from "../src/agents.ts";
import { askWords, cardOf, markOf, noteFor, type NewsAgent } from "../src/remote/push/news.ts";

const dir = mkdtempSync(join(tmpdir(), "ade-push-"));
after(() => rmSync(dir, { recursive: true, force: true }));
const ssl = (...a: string[]) => execFileSync("/usr/bin/openssl", a, { cwd: dir, stdio: ["ignore", "pipe", "ignore"] });
const TOPIC = "com.example.shepherd";
// A certificate as Apple's is named, one that isn't a push certificate, and the stand-in server's own.
ssl("req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", "push.key", "-out", "push.crt", "-days", "30", "-subj", `/UID=${TOPIC}/CN=Apple Push Services: ${TOPIC}/OU=TEAM`);
ssl("req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", "other.key", "-out", "other.crt", "-days", "30", "-subj", "/CN=iPhone Distribution: Example");
writeFileSync(join(dir, "san.cnf"), "[req]\ndistinguished_name=dn\nx509_extensions=v3\nprompt=no\n[dn]\nCN=localhost\n[v3]\nsubjectAltName=DNS:localhost\n");
ssl("req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", "srv.key", "-out", "srv.crt", "-days", "30", "-config", "san.cnf");
ssl("pkcs12", "-export", "-inkey", "push.key", "-in", "push.crt", "-out", "push.p12", "-passout", "pass:s3cret word");
ssl("pkcs12", "-export", "-inkey", "other.key", "-in", "other.crt", "-out", "other.p12", "-passout", "pass:x");
const read = (f: string) => readFileSync(join(dir, f), "utf8");

test("a push certificate from Keychain Access's .p12: its app is read from it; others are refused in words", async () => {
  const c = readCert(await openCertFile(join(dir, "push.p12"), "s3cret word"));
  assert.equal(c.topic, TOPIC);
  assert.ok(c.expiresMs > Date.now());
  await assert.rejects(openCertFile(join(dir, "push.p12"), "wrong"), /password doesn't open/);
  const other = await openCertFile(join(dir, "other.p12"), "x");
  assert.throws(() => readCert(other), /isn't an Apple push certificate/);
  assert.throws(() => readCert(read("push.crt")), /private key/);
  assert.throws(() => readCert(read("push.crt") + read("push.key"), Date.now() + 40 * 86_400_000), /expired/);
});

const TOKEN = "ab".repeat(32);
const agent = (a: Partial<NewsAgent>): NewsAgent => ({ id: "a1", title: "Port the parser", titled: true, provider: "codex", providerLabel: "Codex", project: "app", state: "idle", ...a });
const ctx = { managed: (a: NewsAgent) => !!a.managed, machine: (a: NewsAgent) => (a.machine ? "buildbox" : ""), now: 10 * 60_000 };

test("what is news, in words that say nothing private", () => {
  const asks = agent({ state: "blocked", prompt: { question: "Run this command?\n\n$ cat ~/.ssh/id_rsa" }, machine: "bb" });
  const n = noteFor(asks, "busy", 0, ctx)!;
  assert.deepEqual([n.title, n.subtitle, n.body], ["Port the parser needs you", "app · buildbox", "Wants to run a command."]);
  assert.ok(!JSON.stringify(n).includes("ssh"));
  // First sight, or nothing new: not news.
  assert.equal(noteFor(asks, undefined, 0, ctx), undefined);
  assert.equal(noteFor(asks, markOf(asks), 0, ctx), undefined);
  // Another question of the same agent is.
  assert.ok(noteFor(agent({ state: "blocked", prompt: { question: "Which region first?" } }), markOf(asks), 0, ctx));
  assert.equal(noteFor(agent({ state: "done" }), "busy", 0, { ...ctx, now: 24 * 60_000 })!.body, "Codex finished after 24 min.");
  assert.equal(noteFor(agent({ state: "error" }), "busy", 0, { ...ctx, now: 12 * 60_000 })!.title, "Port the parser stopped with an error");
  // Its turn is over but a shell it started runs on: at work, and done only after.
  const shell = agent({ state: "done", waitsFor: { kind: "shell", n: 1 } });
  assert.equal(markOf(shell), "busy");
  assert.equal(noteFor(shell, "busy", 0, ctx), undefined);
  assert.equal(noteFor(agent({ state: "done" }), markOf(shell), 0, ctx)!.kind, "done");
  // Ten minutes on its reply is told, once, and it still counts as at work.
  const long = agent({ state: "done", waitsFor: { kind: "shell", n: 1, told: true } });
  assert.deepEqual([noteFor(long, "busy", 0, ctx)!.title, noteFor(long, "busy", 0, ctx)!.body], ["Port the parser replied", "Something Codex started still runs."]);
  assert.equal(noteFor(agent({ state: "done" }), markOf(long), 0, ctx), undefined);
  assert.equal(cardOf([long], 9).working, 1);
  // At its usage limit Shepherd continues it: nobody is called.
  const menu = { question: "What do you want to do?", options: [{ label: "Stop and wait for limit to reset", keys: ["1"] }] };
  for (const held of [agent({ state: "error", resumeAtMs: 9e12 }), agent({ state: "blocked", resumeAtMs: 9e12, prompt: menu })]) assert.deepEqual([markOf(held), noteFor(held, "busy", 0, ctx)], ["busy", undefined]);
  assert.ok(noteFor(agent({ state: "blocked", resumeAtMs: 9e12, prompt: { question: "Run this?", options: [] } }), "busy", 0, ctx));
  // A worker's end is its thread's to tell; its question isn't.
  assert.equal(noteFor(agent({ state: "done", managed: true }), "busy", 0, ctx), undefined);
  assert.ok(noteFor(agent({ state: "blocked", managed: true }), "busy", 0, ctx));
  const thread = { role: "bot", title: "app", thread: { kind: "project" } };
  assert.deepEqual(noteFor(agent({ ...thread, state: "done" }), "busy", 0, ctx)!.title, "app has news");
  assert.deepEqual(noteFor(agent({ ...thread, state: "done", asks: "k" }), "busy", 0, ctx)!.body, "Asks you to choose.");
  // What it asks is read a moment after its turn ends: news then, and gone once it is answered.
  const choice = agent({ ...thread, state: "done", asks: "k" });
  assert.equal(noteFor(choice, "done", undefined, ctx)!.kind, "needs");
  assert.equal(markOf(agent({ ...thread, state: "done" })), "done");
  assert.deepEqual([cardOf([choice], 9).needs, cardOf([choice], 9).rows[0].ask], [1, "Asks you to choose"]);
  assert.equal(noteFor(agent({ ...thread, state: "done", answering: true }), "busy", 0, ctx), undefined);
  // Terminals, and a swarm's members when they finish.
  assert.equal(noteFor(agent({ provider: "shell", state: "error" }), "busy", 0, ctx), undefined);
  assert.equal(noteFor(agent({ state: "done", swarm: { id: "s", name: "tests" } }), "busy", 0, ctx), undefined);
  for (const [q, w] of [["Approve this plan? Proceed", "Has a plan to approve."], ["Do you want to make this edit to a.ts?", "Wants to change a file."], ["Allow reading outside the folder?", "Asks for permission."], ["Tabs or spaces?", "Has a question for you."]]) assert.equal(askWords({ question: q }), w);
});

test("an agent that goes by the user's own words isn't named by them", () => {
  const said = agent({ title: "Log in to prod with password hunter2", titled: undefined, state: "blocked", prompt: { question: "?" } });
  assert.equal(noteFor(said, "busy", 0, ctx)!.title, "Codex agent needs you");
  assert.equal(cardOf([said], 9).front!.title, "Codex agent");
  assert.equal(noteFor(agent({ role: "bot", thread: { kind: "custom" }, title: "hunter2", titled: undefined, state: "error" }), "busy", 0, ctx)!.title, "A thread stopped with an error");
  // Codex's own name for a thread is its first message, cut; a fork of it adds to that.
  const first = "Log in to prod with password hunter2\nand check";
  assert.ok(saysMessage("Log in to prod with password hunter2", first));
  assert.ok(saysMessage("Log in to prod with…", first));
  assert.ok(saysMessage("Log in to prod with password hunter2 (fork) (fork)", first));
  assert.ok(!saysMessage("Check production", first));
  // A row with no title at all (a broken machine).
  assert.equal(noteFor(agent({ title: undefined as any, state: "error" }), "busy", 0, ctx)!.title, "Codex agent stopped with an error");
});

test("a connection that died without saying so: the push goes again on a new one, once", async () => {
  let taken = 0;
  let mute = false;
  let drop = false;
  const conns = new Set<any>();
  const srv = http2.createSecureServer({ key: read("srv.key"), cert: read("srv.crt") });
  srv.on("session", (s) => {
    conns.add(s);
    s.on("error", () => {});
  });
  srv.on("stream", (st) => {
    st.on("error", () => {});
    // Quiet for what it holds now; a new connection is answered.
    if (mute) return void (mute = false);
    if (drop) return (drop = false), st.session!.destroy();
    taken++;
    st.respond({ ":status": 200 });
    st.end();
  });
  await new Promise<void>((r) => srv.listen(0, () => r()));
  const url = `https://localhost:${(srv.address() as any).port}`;
  const apns = new Apns(readCert(read("push.crt") + read("push.key")), { hosts: { production: url, sandbox: url }, ca: read("srv.crt"), waitMs: 150 });
  const send = () => apns.send("production", { token: TOKEN, payload: {}, type: "alert" });
  assert.equal((await send()).status, 200);
  mute = true;
  assert.equal((await send()).status, 200);
  assert.deepEqual([taken, conns.size], [2, 2]);
  drop = true;
  assert.equal((await send()).status, 200);
  assert.deepEqual([taken, conns.size], [3, 3]);
  // No one there at all: said, not tried for ever.
  for (const c of conns) c.destroy();
  await new Promise<void>((r) => srv.close(() => r()));
  await assert.rejects(send(), /can't be reached/);
  apns.close();
});

test("news from before there was a phone doesn't hold the lock screen's card back", async () => {
  const sent: any[] = [];
  const home = mkdtempSync(join(dir, "n-"));
  write(join(home, "push.pem"), read("push.crt") + read("push.key"));
  const host = new PushHost({ dir: home, mac: () => "m", machineName: () => "", inFront: () => false, paired: () => true, write, changed: () => {}, log: () => {}, now: Date.now, idleMs: async () => Infinity, timing: { graceMs: 20, atMacMs: 20, cardMs: 30 }, apns: () => ({ send: async (_e, r) => (sent.push(r), { status: 200 }), close: () => {} }) });
  host.agents([agent({ state: "working" })], true);
  host.agents([agent({ state: "done", unread: true })], false);
  await wait(80);
  host.register("d", { token: TOKEN, card: true });
  host.agents([agent({ id: "a2", state: "idle" })], false);
  await wait(120);
  assert.deepEqual(sent.map((r) => r.type), ["background"]);
  host.stop();
});

test("dealt with on the Mac: the notification is taken back at once, and the lock screen with it", async () => {
  const sent: any[] = [];
  const home = mkdtempSync(join(dir, "o-"));
  write(join(home, "push.pem"), read("push.crt") + read("push.key"));
  const st = { front: false };
  const host = new PushHost({ dir: home, mac: () => "m", machineName: () => "", inFront: () => st.front, paired: () => true, write, changed: () => {}, log: () => {}, now: Date.now, idleMs: async () => Infinity, timing: { graceMs: 10, atMacMs: 10, cardMs: 60_000, overMs: 20 }, apns: () => ({ send: async (_e, r) => (sent.push(r), { status: 200 }), close: () => {} }) });
  host.register("d", { token: TOKEN, card: true, done: false });
  const ask = (id: string, on: boolean) => agent({ id, title: `Agent ${id}`, state: on ? "blocked" : "working", prompt: on ? { question: `Run ${id}?` } : null });
  host.agents(["a", "b", "c"].map((id) => ask(id, false)), true);
  host.agents(["a", "b", "c"].map((id) => ask(id, true)), false);
  await wait(60);
  assert.equal(sent.length, 3);
  // One of three: that one's, however many still wait, and past any hourly limit.
  for (const [n, id] of ["a", "b", "c"].entries()) {
    host.agents([ask(id, false)], false);
    await wait(60);
    const p = sent[3 + n];
    assert.deepEqual([p.type, p.payload.aps["interruption-level"], p.payload.aps.sound, p.payload.aps.alert.title], ["alert", "passive", undefined, `Agent ${id}`]);
    assert.deepEqual([p.payload.shepherd.card.needs, p.payload.aps.badge], [2 - n, 2 - n]);
    // It takes the place of the one that asked, by the id the app removes it with.
    assert.deepEqual([p.collapseId, p.payload.shepherd.close], [sent[n].collapseId, sent[n].collapseId]);
  }
  await wait(60);
  assert.equal(sent.length, 6, "each once");
  // Asking on at once isn't an end; one removed is.
  host.agents([ask("a", true)], false);
  await wait(40);
  host.agents([ask("a", false)], false);
  host.agents([agent({ id: "a", title: "Agent a", state: "blocked", prompt: { question: "Another?" } })], false);
  await wait(60);
  assert.deepEqual(sent.slice(6).map((r) => r.payload.shepherd.kind), ["needs", "needs"]);
  host.removed("a");
  await wait(60);
  assert.equal(sent.at(-1).payload.shepherd.kind, "over");
  // Seen in the app: it took its notifications away itself.
  const n = sent.length;
  host.agents([ask("b", true)], false);
  await wait(40);
  st.front = true;
  host.seen("d");
  host.agents([ask("b", false)], false);
  await wait(60);
  assert.equal(sent.length, n + 1);
  // Left with the card amber and no notification of it: the number alone.
  host.agents([ask("c", true)], false);
  await wait(40);
  host.left("d");
  st.front = false;
  host.agents([ask("c", false)], false);
  await wait(60);
  assert.deepEqual([sent.length, sent.at(-1).payload.aps.alert, sent.at(-1).payload.aps.badge, sent.at(-1).payload.shepherd.card.needs], [n + 2, undefined, 0, 0]);
  host.stop();
});

const plain = (home: string, sent: any[], st: { front: boolean; down?: boolean; tries?: number }) =>
  new PushHost({ dir: home, mac: () => "m", machineName: () => "", inFront: () => st.front, paired: () => true, write, changed: () => {}, log: () => {}, now: Date.now, idleMs: async () => Infinity, timing: { graceMs: 10, atMacMs: 10, cardMs: 60_000, overMs: 15, lostMs: 15, settleMs: 90, retryMs: 60 }, apns: () => ({ send: async (_e, r) => (st.down ? (st.tries = (st.tries ?? 0) + 1, Promise.reject(new Error("no route"))) : (sent.push(r), { status: 200 })), close: () => {} }) });
const withCert = (name: string) => {
  const home = mkdtempSync(join(dir, name));
  write(join(home, "push.pem"), read("push.crt") + read("push.key"));
  return home;
};
const asks = (id: string) => agent({ id, title: id, state: "blocked", prompt: { question: "?" } });

test("asked while the phone's connection was dying: told once that is known, but not what was seen in the app", async () => {
  const sent: any[] = [];
  const st = { front: true };
  const host = plain(withCert("l-"), sent, st);
  host.register("d", { token: TOKEN });
  host.agents(["a", "b"].map((id) => agent({ id, title: id, state: "working" })), true);
  host.agents([asks("a"), asks("b")], false);
  await wait(40);
  assert.equal(sent.length, 0, "the app is in front, as far as is known");
  // One answered meanwhile isn't told of.
  host.agents([agent({ id: "b", title: "b", state: "working" })], false);
  st.front = false;
  host.left("d", true);
  await wait(30);
  assert.deepEqual(sent.map((r) => r.payload.aps.alert.title), ["a needs you"]);
  // Left by the user, who saw it: nothing.
  st.front = true;
  host.agents([asks("b")], false);
  await wait(30);
  st.front = false;
  host.left("d");
  await wait(30);
  assert.equal(sent.length, 1);
  host.stop();
});

test("seen or archived on the Mac: what was told of it is taken back, and the number without a card too", async () => {
  const sent: any[] = [];
  const host = plain(withCert("s-"), sent, { front: false });
  host.register("d", { token: TOKEN });
  const done = (id: string, unread: boolean) => agent({ id, title: id, state: "done", unread });
  host.agents(["a", "b"].map((id) => agent({ id, title: id, state: "working" })), true);
  host.agents([done("a", true), done("b", true)], false);
  await wait(40);
  assert.equal(sent.length, 2);
  host.agents([done("a", false)], false);
  await wait(30);
  host.removed("b");
  await wait(30);
  assert.deepEqual(sent.slice(2).map((r) => [r.payload.shepherd.kind, r.payload.aps.alert.title, r.payload.aps.alert.body]), [["over", "a", "Seen."], ["over", "b", "Seen."]]);
  // Seen asking in the app, and left: answered on the Mac, the number goes, though no card is up.
  host.agents([asks("c")], false);
  host.left("d");
  const n = sent.length;
  host.agents([agent({ id: "c", title: "c", state: "working" })], false);
  await wait(40);
  assert.deepEqual(sent.slice(n).map((r) => [r.payload.aps.badge, r.payload.aps.alert]), [[0, undefined]]);
  host.stop();
});

test("a phone paired again is told once, by its latest wishes", async () => {
  const sent: any[] = [];
  const host = plain(withCert("t-"), sent, { front: false });
  host.register("old", { token: TOKEN });
  host.register("new", { token: TOKEN });
  assert.equal(host.settings().phones, 1);
  host.agents([agent({ id: "a", title: "a", state: "working" })], true);
  host.agents([asks("a")], false);
  await wait(40);
  assert.equal(sent.length, 1);
  host.unregister("new");
  host.agents([agent({ id: "a", title: "a", state: "working" })], false);
  host.agents([asks("a")], false);
  await wait(40);
  assert.equal(sent.length, 1);
  host.stop();
});

test("answered after the core started anew: taken back, but not before it knows", async () => {
  const sent: any[] = [];
  const home = withCert("r-");
  const one = plain(home, sent, { front: false });
  one.register("d", { token: TOKEN });
  one.agents([agent({ id: "a", title: "a", state: "working" })], true);
  one.agents([asks("a")], false);
  await wait(40);
  one.stop();
  const two = plain(home, sent, { front: false });
  // Another machine's agents come first: of "a" nothing is known yet.
  two.agents([agent({ id: "z", title: "z", state: "idle" })], true);
  await wait(40);
  two.agents([asks("a")], false);
  await wait(40);
  assert.equal(sent.length, 1);
  two.agents([agent({ id: "a", title: "a", state: "working" })], false);
  await wait(40);
  assert.deepEqual([sent.length, sent.at(-1).payload.shepherd.kind, sent.at(-1).payload.aps.alert.title], [2, "over", "a"]);
  two.stop();
});

test("a core that starts while a question waits: not taken back, and not told a second time", async () => {
  const sent: any[] = [];
  const home = withCert("u-");
  const one = plain(home, sent, { front: false });
  one.register("d", { token: TOKEN });
  one.agents([agent({ id: "a", title: "a", state: "working" })], true);
  one.agents([asks("a")], false);
  await wait(40);
  one.stop();
  assert.equal(sent.length, 1);
  // Listed at rest first (Codex), or blocked with nothing read yet (Claude Code); then its question.
  for (const first of [agent({ id: "a", title: "a", state: "idle" }), agent({ id: "a", title: "a", state: "blocked", prompt: null })]) {
    const next = plain(home, sent, { front: false });
    next.agents([first], true);
    await wait(40);
    next.agents([asks("a")], false);
    await wait(40);
    assert.equal(sent.length, 1);
    next.stop();
  }
  // Another question than the one told is news.
  const last = plain(home, sent, { front: false });
  last.agents([agent({ id: "a", title: "a", state: "idle" })], true);
  last.agents([agent({ id: "a", title: "a", state: "blocked", prompt: { question: "Another?" } })], false);
  await wait(40);
  assert.deepEqual(sent.map((r) => r.payload.shepherd.kind), ["needs", "needs"]);
  last.stop();
  // Answered while no core ran: taken back once that is sure.
  const after = plain(home, sent, { front: false });
  after.agents([agent({ id: "a", title: "a", state: "idle" })], true);
  await wait(50);
  assert.equal(sent.length, 2);
  await wait(90);
  assert.equal(sent.at(-1).payload.shepherd.kind, "over");
  after.stop();
});

test("Apple out of reach when it is answered: tried once, and again later until it is taken back", async () => {
  const sent: any[] = [];
  const st: { front: boolean; down?: boolean; tries?: number } = { front: false };
  const host = plain(withCert("n2-"), sent, st);
  host.register("d", { token: TOKEN });
  const ids = ["a", "b", "c"];
  host.agents(ids.map((id) => agent({ id, title: id, state: "working" })), true);
  host.agents(ids.map(asks), false);
  await wait(40);
  assert.equal(sent.length, 3);
  st.down = true;
  host.agents(ids.map((id) => agent({ id, title: id, state: "working" })), false);
  await wait(45);
  assert.equal(st.tries, 1);
  st.down = false;
  await wait(100);
  assert.deepEqual(sent.slice(3).map((r) => [r.payload.shepherd.kind, r.payload.aps.alert.title]), ids.map((id) => ["over", id]));
  host.stop();
});

test("one phone that can't be reached holds up no other, and what waited goes as soon as it can be again", async () => {
  const sent: any[] = [];
  let down = true;
  const T2 = "cd".repeat(32);
  const host = new PushHost({ dir: withCert("p-"), mac: () => "m", machineName: () => "", inFront: () => false, paired: () => true, write, changed: () => {}, log: () => {}, now: Date.now, idleMs: async () => Infinity, timing: { graceMs: 10, atMacMs: 10, cardMs: 60_000, overMs: 15, retryMs: 5_000 }, apns: () => ({ send: async (_e, r) => (down && r.token === T2 && r.payload.shepherd.kind === "over" ? Promise.reject(new Error("no")) : (sent.push(r), { status: 200 })), close: () => {} }) });
  host.register("one", { token: TOKEN });
  host.register("two", { token: T2 });
  const work = (id: string) => agent({ id, title: id, state: "working" });
  const over = (token: string) => sent.filter((r) => r.token === token && r.payload.shepherd.kind === "over").map((r) => r.payload.aps.alert.title);
  host.agents([work("a"), work("b")], true);
  host.agents([asks("a"), asks("b")], false);
  await wait(40);
  host.agents([work("a")], false);
  await wait(40);
  host.agents([work("b")], false);
  await wait(40);
  assert.deepEqual([over(TOKEN), over(T2)], [["a", "b"], []]);
  // News that gets there: the rest follows at once, not after the wait.
  down = false;
  host.agents([asks("a")], false);
  await wait(60);
  assert.deepEqual(over(T2), ["b"]);
  host.stop();
});

test("seen in the app before the core started anew: not told again; and a machine that comes and goes takes nothing back", async () => {
  const sent: any[] = [];
  const home = withCert("v-");
  const st = { front: true };
  const one = plain(home, sent, st);
  one.register("d", { token: TOKEN });
  one.agents([agent({ id: "a", title: "a", state: "working" })], true);
  one.agents([asks("a")], false);
  await wait(30);
  st.front = false;
  one.left("d");
  one.stop();
  const two = plain(home, sent, st);
  const idle = agent({ id: "a", title: "a", state: "idle" });
  two.agents([idle], true);
  two.agents([{ ...idle, machineState: "offline" }], false);
  await wait(130);
  assert.equal(sent.length, 0);
  two.agents([idle], false);
  await wait(30);
  two.agents([asks("a")], false);
  await wait(40);
  assert.equal(sent.length, 0);
  two.stop();
});

test("a short drop with the app open: nothing it shows by itself is pushed", async () => {
  const sent: any[] = [];
  const st = { front: true };
  const host = plain(withCert("b-"), sent, st);
  host.register("d", { token: TOKEN });
  host.agents([agent({ id: "a", title: "a", state: "working" })], true);
  host.agents([asks("a")], false);
  await wait(30);
  st.front = false;
  host.left("d", true);
  st.front = true;
  host.seen("d");
  await wait(40);
  assert.equal(sent.length, 0);
  host.stop();
});

test("a clock on the lock screen is corrected when that agent stops, though no alert tells of it", async () => {
  const sent: any[] = [];
  const home = mkdtempSync(join(dir, "c-"));
  write(join(home, "push.pem"), read("push.crt") + read("push.key"));
  const host = new PushHost({ dir: home, mac: () => "m", machineName: () => "", inFront: () => false, paired: () => true, write, changed: () => {}, log: () => {}, now: Date.now, idleMs: async () => Infinity, timing: { graceMs: 20, atMacMs: 20, cardMs: 30 }, apns: () => ({ send: async (_e, r) => (sent.push(r), { status: 200 }), close: () => {} }) });
  host.register("d", { token: TOKEN, card: true, done: false });
  const two = (state: string) => [agent({ id: "a", title: "Port", state, workingSinceMs: 5, unread: state === "done" }), agent({ id: "b", title: "Tests", state: "working", workingSinceMs: 6 })];
  host.agents(two("working"), true);
  host.left("d");
  await wait(80);
  assert.equal(sent.length, 0);
  host.agents(two("done"), false);
  await wait(120);
  assert.deepEqual(sent.map((r) => [r.type, r.payload.shepherd.card.rows.map((x: any) => x.title)]), [["background", ["Tests"]]]);
  host.stop();
});

test("the card says what fails, what waits, and when the last one stopped", () => {
  assert.equal(cardOf([agent({ state: "error" })], 9).rows[0].failed, true);
  const w = cardOf([agent({ state: "done", workingSinceMs: 4, waitsFor: { kind: "agent", n: 2 } })], 9).rows[0];
  assert.deepEqual([w.wait, w.since], ["Waiting on 2 sub-agents", undefined]);
  assert.deepEqual([cardOf([agent({ state: "idle", activityMs: 7 }), agent({ id: "x", activityMs: 5 })], 9).ended], [7]);
});

test("the card, and with it the badge, counts as the phone's home page does", () => {
  const list = [
    agent({ id: "1", state: "working", workingSinceMs: 5 }),
    agent({ id: "2", title: "Tests", state: "working", workingSinceMs: 3 }),
    agent({ id: "3", title: "Deploy", state: "blocked", prompt: { question: "$ rm" } }),
    agent({ id: "4", role: "bot", state: "working" }),
    agent({ id: "5", state: "done", unread: true }),
    agent({ id: "6", state: "done", unread: true, managed: true }),
    agent({ id: "7", state: "working", machineState: "offline" }),
  ];
  assert.deepEqual(cardOf(list, 9), {
    at: 9, needs: 1, working: 2,
    rows: [{ agent: "3", title: "Deploy", place: "app", ask: "Wants to run a command" }, { agent: "2", title: "Tests", place: "app", since: 3 }, { agent: "1", title: "Port the parser", place: "app", since: 5 }],
    // (What an app from before the rows reads.)
    front: { title: "Deploy", place: "app", ask: "Wants to run a command" },
  });
  assert.deepEqual(cardOf(list.slice(0, 2), 9).front, { title: "Tests", place: "app", since: 3 });
});

const write = (p: string, t: string) => (writeFileSync(`${p}.tmp`, t, { mode: 0o600 }), chmodSync(`${p}.tmp`, 0o600), renameSync(`${p}.tmp`, p));

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

test("over HTTP/2 with the certificate: the headers Apple wants; a token that is gone is dropped", async () => {
  const got: { h: any; body: any; client: string }[] = [];
  let answer = { status: 200, reason: "" };
  const srv = http2.createSecureServer({ key: read("srv.key"), cert: read("srv.crt"), ca: read("push.crt"), requestCert: true, rejectUnauthorized: true });
  srv.on("stream", (st, h) => {
    let b = "";
    st.on("data", (d) => (b += d));
    st.on("end", () => {
      got.push({ h, body: JSON.parse(b), client: String((st.session!.socket as any).getPeerCertificate().subject.CN) });
      st.respond({ ":status": answer.status });
      st.end(answer.reason ? JSON.stringify({ reason: answer.reason }) : "");
    });
  });
  await new Promise<void>((r) => srv.listen(0, () => r()));
  const url = `https://localhost:${(srv.address() as any).port}`;
  const home = mkdtempSync(join(dir, "h-"));
  let changed = 0;
  const host = new PushHost({ dir: home, mac: () => "mac1", machineName: () => "", inFront: () => false, paired: () => true, write, changed: () => changed++, log: () => {}, now: Date.now, idleMs: async () => Infinity, timing: { graceMs: 20, atMacMs: 20, cardMs: 30 }, apns: (c) => new Apns(c, { hosts: { production: url, sandbox: url }, ca: read("srv.crt") }) });
  assert.deepEqual(host.register("d1", { token: TOKEN, app: TOPIC }), { on: false, reason: "no_certificate" });
  await host.setCert(join(dir, "push.p12"), "s3cret word");
  assert.deepEqual(host.register("d1", { token: TOKEN, app: "com.example.else" }), { on: false, reason: "other_app" });
  assert.deepEqual(host.register("d1", { token: TOKEN, app: TOPIC, card: true }), { on: true });
  for (const f of ["push.pem", "push.json"]) assert.equal(statSync(join(home, f)).mode & 0o777, 0o600, f);
  assert.ok(!JSON.stringify(host.settings()).includes("PRIVATE"));
  assert.deepEqual(await host.test(), { sent: 1 });
  assert.equal(got[0].client, `Apple Push Services: ${TOPIC}`);
  assert.equal(got[0].h[":path"], `/3/device/${TOKEN}`);
  assert.equal(got[0].h["apns-topic"], TOPIC);
  host.agents([agent({ state: "working" })], true);
  host.agents([agent({ state: "blocked", prompt: { question: "$ ls" } })], false);
  await wait(200);
  const p = got[1];
  assert.equal(p.h["apns-push-type"], "alert");
  assert.equal(p.h["apns-priority"], "10");
  assert.equal(p.body.aps["content-available"], 1);
  assert.equal(p.body.aps.alert.title, "Port the parser needs you");
  assert.equal(p.body.shepherd.agent, "a1");
  assert.equal(p.body.shepherd.card.needs, 1);
  // Answered at the Mac, no alert to say so: the card alone, silently.
  host.agents([agent({ state: "working" })], false);
  await wait(200);
  const c = got[2];
  assert.equal(c.h["apns-push-type"], "background");
  assert.equal(c.h["apns-priority"], "5");
  assert.equal(c.body.aps.alert, undefined);
  assert.equal(c.body.shepherd.card.needs, 0);
  // The app is gone from the phone.
  answer = { status: 410, reason: "Unregistered" };
  await assert.rejects(host.test());
  assert.equal(host.settings().phones, 0);
  assert.ok(changed > 0);
  host.removeCert();
  assert.equal(existsSync(join(home, "push.pem")), false);
  host.stop();
  srv.close();
});

const quiet = (o: { front?: boolean; idle?: number; atMac?: number } = {}) => {
  const sent: any[] = [];
  const home = mkdtempSync(join(dir, "q-"));
  write(join(home, "push.pem"), read("push.crt") + read("push.key"));
  const st = { front: !!o.front };
  const host = new PushHost({ dir: home, mac: () => "m", machineName: () => "", inFront: () => st.front, paired: () => true, write, changed: () => {}, log: () => {}, now: Date.now, idleMs: async () => o.idle ?? Infinity, timing: { graceMs: 30, atMacMs: o.atMac ?? 30, cardMs: 60_000 }, apns: () => ({ send: async (_e, r) => (sent.push(r), { status: 200 }), close: () => {} }) });
  host.register("d", { token: TOKEN });
  host.agents([agent({ state: "working" })], true);
  return { host, sent, st };
};

test("held back: answered within the grace, at the Mac, or with the app in front", async () => {
  const a = quiet();
  a.host.agents([agent({ state: "blocked", prompt: { question: "?" } })], false);
  a.host.agents([agent({ state: "working" })], false);
  await wait(80);
  assert.equal(a.sent.length, 0, "answered at once");
  const b = quiet({ idle: 1000, atMac: 150 });
  b.host.agents([agent({ state: "done", unread: true })], false);
  await wait(80);
  assert.equal(b.sent.length, 0, "at the Mac: later");
  b.host.agents([agent({ state: "done", unread: false })], false);
  await wait(150);
  assert.equal(b.sent.length, 0, "read at the Mac: not at all");
  const c = quiet({ front: true });
  c.host.agents([agent({ state: "error" })], false);
  await wait(80);
  assert.equal(c.sent.length, 0, "the app shows it");
  // Only what needs the user, when that is what the phone asked for; a reminder always comes.
  const d = quiet();
  d.host.register("d", { token: TOKEN, done: false });
  d.host.agents([agent({ state: "done", unread: true })], false);
  await wait(80);
  assert.equal(d.sent.length, 0);
  d.host.reminder({ id: "r1", title: "Call the bank", thread: "" });
  await wait(20);
  assert.equal(d.sent.length, 1);
  assert.ok(!JSON.stringify(d.sent).includes("bank"));
  for (const x of [a, b, c, d]) x.host.stop();
});
