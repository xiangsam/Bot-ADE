// Claude Code's teammates (agent teams): the fixtures are a real session's lines (2.1.358).
import { test } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.ADE_HOME = mkdtempSync(join(process.env.ADE_TEST_TMP ?? tmpdir(), "ade-mates-"));
const { AgentManager, Session } = await import("../src/agents.ts");
const { ClaudeProjector } = await import("../src/claude.ts");
const { ClaudeSubagents } = await import("../src/subagents.ts");
const { parsePeerMessages } = await import("../src/notifications.ts");

const lines = (f: string) => readFileSync(join(import.meta.dirname, "fixtures", f), "utf8").trim().split("\n");
const LEAD = lines("claude-teammate-lead.jsonl");
const at = (needle: string) => LEAD.findIndex((l) => l.includes(needle));
const CALL = "toolu_01GLWqjttFcXPrqr6K8ThyRa";
const MATE = "atiny-reviewer-743f3199fb513420";

/** The rows a projector leaves after these lines. */
function rows(p: any, ls: string[], into = new Map<string, any>()) {
  for (const l of ls) for (const u of p.push(l).upserts) into.set(u.id, u);
  return into;
}
const peer = (body: string, o: { from?: string; summary?: string; uuid?: string; ts?: string } = {}) =>
  JSON.stringify({
    type: "user",
    uuid: o.uuid ?? "m1",
    timestamp: o.ts ?? "2026-12-24T09:00:00.000Z",
    message: { role: "user", content: `Another Claude session sent a message:\n<teammate-message teammate_id="${o.from ?? "tiny-reviewer"}" color="blue"${o.summary ? ` summary="${o.summary}"` : ""}>\n${body}\n</teammate-message>\n\nThis came from another Claude session — not typed by your user.` },
  });

test("a teammate's row runs until it goes idle, and its messages are never the user's", () => {
  const p = new ClaudeProjector();
  const got = rows(p, LEAD.slice(0, at("Another Claude session")));
  const call = got.get(CALL);
  assert.equal(call.status, "running", "spawned, not finished");
  assert.equal(call.sub.ref, `claude:${MATE}`);
  assert.equal(call.sub.name, "tiny-reviewer");
  assert.equal(call.result, undefined, "the launch note is not output");
  assert.ok(p.background.has(CALL));

  rows(p, LEAD.slice(at("Another Claude session"), at("idle_notification")), got);
  const said = [...got.values()].find((r) => r.name === "Teammate");
  assert.equal(said.title, "tiny-reviewer: add.js review: add is wrong.");
  assert.match(said.result, /^add\.js review: add is wrong\.\n`add` in \/repo\/add\.js:1/);
  assert.equal(got.get(CALL).status, "running", "a report is not the end of its turn");

  rows(p, LEAD.slice(at("idle_notification")), got);
  assert.equal(got.get(CALL).status, "done", "idle; ending it later takes nothing back");
  assert.match(got.get(CALL).result, /^- `add` is wrong\./);
  assert.equal([...got.values()].filter((r) => r.name === "Teammate").length, 1, "its reply isn't told twice");
  assert.deepEqual([...got.values()].filter((r) => r.kind === "user").length, 1, "only the user's own message");
  assert.doesNotMatch(JSON.stringify([...got.values()].filter((r) => r.kind !== "tool")), /idle_notification|teammate-message/);
});

test("written to again, a teammate runs again; an old idle notice says nothing of the new work", () => {
  const p = new ClaudeProjector();
  const got = rows(p, LEAD.slice(0, at("idle_notification") + 1));
  const send = (id: string, ts: string, ok: boolean, to = "tiny-reviewer") => [
    JSON.stringify({ type: "assistant", uuid: `a${id}`, timestamp: ts, message: { content: [{ type: "tool_use", id, name: "SendMessage", input: { to, message: "Check sub.js too" } }] } }),
    JSON.stringify({ type: "user", uuid: `u${id}`, timestamp: ts, message: { content: [{ type: "tool_result", tool_use_id: id, content: JSON.stringify({ success: ok, message: "…" }) }] }, toolUseResult: { success: ok } }),
  ];
  rows(p, send("s0", "2026-12-24T09:00:00.000Z", false), got);
  assert.equal(got.get(CALL).status, "done", "it wasn't delivered");
  rows(p, send("s1", "2026-12-24T09:00:01.000Z", true, "someone-else"), got);
  assert.equal(got.get(CALL).status, "done", "another's message");
  rows(p, send("s2", "2026-12-24T09:00:02.000Z", true), got);
  assert.equal(got.get(CALL).status, "running");
  assert.equal(got.get("s2").title, "Message to tiny-reviewer");
  const idle = (ts: string, more: object) => JSON.stringify({ type: "idle_notification", from: "tiny-reviewer", timestamp: ts, ...more });
  rows(p, [peer(idle("2026-12-24T09:00:00.500Z", { idleReason: "available", result: "old" }), { uuid: "i1" })], got);
  assert.equal(got.get(CALL).status, "running");
  rows(p, [peer(idle("2026-12-24T09:01:00.000Z", { idleReason: "available", result: "sub.js is right." }), { uuid: "i2" })], got);
  assert.equal(got.get(CALL).status, "done");
  assert.equal(got.get("i2").title, "tiny-reviewer finished");
  assert.equal(got.get("i2").result, "sub.js is right.");
  rows(p, send("s3", "2026-12-24T09:02:00.000Z", true), got);
  rows(p, [peer(idle("2026-12-24T09:03:00.000Z", { idleReason: "failed", failureReason: "API error" }), { uuid: "i3" })], got);
  assert.equal(got.get(CALL).status, "error");
  assert.equal(got.get("i3").title, "tiny-reviewer failed");
});

test("messages are read apart, with the quoted tag inside one left alone; other notices get a line", () => {
  const two = `Another Claude session sent a message while you were working:\n<teammate-message teammate_id="a" summary="say &quot;hi&quot;">\nuse </teammate-message> to close\n</teammate-message>\n\n<teammate-message teammate_id="b">\n{"type":"shutdown_request","reason":"All done"}\n</teammate-message>`;
  const got = parsePeerMessages(two);
  assert.deepEqual(got.map((m) => [m.from, m.summary, m.notice?.type]), [["a", 'say "hi"', undefined], ["b", undefined, "shutdown_request"]]);
  assert.equal(got[0]!.body, "use </teammate-message> to close");
  assert.deepEqual(parsePeerMessages("What does <teammate-message teammate_id=\"a\"> mean?"), [], "the user's own words");
  const out = rows(new ClaudeProjector(), [JSON.stringify({ type: "user", uuid: "x", message: { content: two } })]);
  assert.deepEqual([...out.values()].map((r) => [r.id, r.title, r.result]), [["x", 'a: say "hi"', "use </teammate-message> to close"], ["x:1", "b was asked to stop", "All done"]]);
});

test("a teammate's own chat opens on what its lead asked", () => {
  const got = [...rows(new ClaudeProjector({ sidechain: true }), lines("claude-teammate.jsonl")).values()];
  assert.equal(got[0].kind, "user");
  assert.match(got[0].text, /^Read add\.js in the current folder/);
  assert.equal(got[0].from, "parent");
});

function rig() {
  const root = mkdtempSync(join(tmpdir(), "ade-mate-"));
  const dir = join(root, "sess", "subagents");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(root, "sess.jsonl"), "");
  const mgr: any = new AgentManager();
  mgr.connected = true;
  mgr.state.save = () => {};
  const s: any = new Session("w", "claude", { id: "w", address: "t-w", cwd: "/tmp/p", state: "live", turn: 1, labels: { "ade-session": "sid" }, created_ms: 0, status: { state: "working" } } as any);
  s.projector = new ClaudeProjector();
  s.subagents = new ClaudeSubagents(() => join(root, "sess.jsonl"));
  mgr.sessions.set("w", s);
  const feed = (ls: string[]) => {
    for (const l of ls) for (const u of s.projector.push(l).upserts) s.upsert(u);
    s.lastLinesMs = Date.now() - 3000;
  };
  return { root, dir, mgr, s, feed, row: () => s.items.get(CALL) };
}

test("the pane lists a teammate by name while it works, after its messages too, and when it is woken elsewhere", () => {
  const r = rig();
  const own = lines("claude-teammate.jsonl");
  const file = join(r.dir, `agent-${MATE}.jsonl`);
  writeFileSync(join(r.dir, `agent-${MATE}.meta.json`), JSON.stringify({ name: "tiny-reviewer", taskKind: "in_process_teammate" }));
  writeFileSync(file, own.slice(0, 3).join("\n") + "\n");
  r.feed(LEAD.slice(0, at("idle_notification")));
  r.mgr.followSubagents(r.s);
  assert.equal(r.row().progress.last, "Read add.js");
  const task = () => r.mgr.tasksOf(r.s)?.[0];
  assert.deepEqual([task().title, task().status, task().sub], ["tiny-reviewer · Review add.js", "running", `claude:${MATE}`]);
  // Its turn ends: done, still listed.
  appendFileSync(file, own.slice(3).join("\n") + "\n");
  r.mgr.followSubagents(r.s);
  assert.equal(task().status, "done");
  r.feed(LEAD.slice(at("idle_notification"), at("idle_notification") + 2));
  // Another teammate (or the user, in the terminal) writes to it: it works again.
  appendFileSync(file, own[1] + "\n");
  r.mgr.followSubagents(r.s);
  assert.equal(task().status, "running");
  // The CLI ends: so does it.
  r.mgr.followSubagents(r.s, "The CLI ended before its sub-agent finished");
  assert.equal(task().status, "error");
});

test("Shepherd hears of a worker once its own helpers are done, not each time it waits for one", () => {
  const r = rig();
  const notes: string[] = [];
  r.s.term.labels["ade-dispatcher"] = "bot";
  r.mgr.noteTarget = () => ({ s: { id: "bot" }, listening: true });
  r.mgr.send = (_: string, t: string) => (notes.push(t), { then: (ok: () => void) => (ok(), { finally: (f: () => void) => f() }) });
  const look = () => {
    r.mgr.followBackgroundWaits();
    r.mgr.followWorkers();
  };
  look();
  // Spawned, replied "I'm waiting": the user may type, but the work isn't finished.
  r.feed(LEAD.slice(0, at("Another Claude session")));
  look();
  assert.equal(r.mgr.viewState(r.s), "done");
  assert.equal(r.mgr.view(r.s).waiting, true);
  assert.match(r.mgr.inspect("w").note, /not finished yet/);
  // Its message, and the reply to that: still waiting for it to end its turn.
  r.feed(LEAD.slice(at("Another Claude session"), at("idle_notification")));
  look();
  assert.deepEqual(notes, []);
  // Idle: Claude is at work on the notice (nothing new in its chat yet).
  r.feed([LEAD[at("idle_notification")]!]);
  look();
  assert.equal(r.mgr.viewState(r.s), "working");
  // It rests before its reply is read, long after the teammate ended: the news waits for that reply.
  r.s.helperMs = Date.now() - 7000;
  r.s.term.status = { state: "done" };
  look();
  look();
  assert.deepEqual(notes, []);
  r.feed([LEAD[at("idle_notification") + 1]!]);
  look();
  look();
  assert.equal(notes.length, 1);
  assert.match(notes[0]!, /finished its turn\. Its last reply.*The reviewer has finished/);
  assert.equal(r.mgr.view(r.s).waiting, undefined);
});

test("a background shell holds the news for ten minutes at most; a question is told at once", () => {
  const r = rig();
  const shell = (ts: number) => r.s.upsert({ id: "sh", kind: "tool", name: "Bash", title: "npm run dev", bg: "shell", status: "running", ts: new Date(ts).toISOString() });
  r.s.upsert({ id: "u", kind: "user", text: "go" });
  shell(Date.now());
  r.s.projector.background.add("sh");
  r.s.upsert({ id: "x", kind: "assistant", text: "Started." });
  r.s.term.status = { state: "done" };
  assert.equal(r.mgr.waitsOnHelpers(r.s), true);
  shell(Date.now() - 11 * 60_000);
  assert.equal(r.mgr.waitsOnHelpers(r.s), false, "a server never ends");
  shell(Date.now());
  r.s.term.status = { state: "error" };
  assert.equal(r.mgr.waitsOnHelpers(r.s), false);
  r.s.provider = "codex";
  r.s.term.status = { state: "done" };
  assert.equal(r.mgr.waitsOnHelpers(r.s), false, "Codex isn't resumed by its helpers");
});

const words = (uuid: string, text: string, stop: string) => JSON.stringify({ type: "assistant", uuid, timestamp: "2026-12-24T09:10:00.000Z", message: { stop_reason: stop, content: [{ type: "text", text }] } });

test("with a teammate at work, a reply that goes on with a tool call is still work", () => {
  const r = rig();
  r.feed(LEAD.slice(0, at("Another Claude session")));
  r.feed([JSON.stringify({ type: "user", uuid: "u2", message: { content: "Now write the file" } }), words("t1", "Let me write the file.", "tool_use")]);
  r.mgr.followBackgroundWaits();
  assert.equal(r.mgr.viewState(r.s), "working");
  r.feed([words("t2", "Written.", "end_turn")]);
  r.mgr.followBackgroundWaits();
  assert.equal(r.mgr.viewState(r.s), "done");
});

test("a helper that can't report any more doesn't hold a worker for ever", () => {
  const launch = (ms: number) => [
    JSON.stringify({ type: "assistant", uuid: "a", timestamp: new Date(ms).toISOString(), message: { content: [{ type: "tool_use", id: "bg", name: "Agent", input: { description: "Look" } }] } }),
    JSON.stringify({ type: "user", uuid: "b", timestamp: new Date(ms).toISOString(), message: { content: [{ type: "tool_result", tool_use_id: "bg", content: "Async agent launched successfully.\nagentId: abc123" }] } }),
  ];
  // No transcript of its own, and never an end notice: its age counts.
  for (const [ago, want] of [[14, "running"], [16, "error"]] as const) {
    const r = rig();
    r.feed(launch(Date.now() - ago * 60_000));
    r.mgr.followSubagents(r.s);
    assert.equal(r.s.items.get("bg").status, want, `${ago} minutes`);
  }
  // Started in a CLI that was killed; this one resumed the conversation.
  const r = rig();
  r.s.term.created_ms = Date.now() - 1000;
  r.feed(launch(Date.now() - 60_000));
  r.mgr.followSubagents(r.s);
  assert.equal(r.s.items.get("bg").status, "error");
});

test("the user's words under a pasted message stay theirs; a huge unclosed one is quick", () => {
  const block = `<teammate-message teammate_id="a">\nhi\n</teammate-message>`;
  assert.equal(parsePeerMessages(block).length, 1);
  assert.equal(parsePeerMessages(`${block}\n\nThis came from another Claude session — not typed by your user.`).length, 1);
  assert.deepEqual(parsePeerMessages(`${block}\n\nWhy does ADE show this?`), []);
  assert.equal(parsePeerMessages(`${block}\n\nmore`, true).length, 1, "no user writes in a teammate's own chat");
  const t = Date.now();
  parsePeerMessages(`<teammate-message teammate_id="a">\n`.repeat(100_000));
  parsePeerMessages(`<teammate-message teammate_id="a">\n${"</teammate-message>x".repeat(100_000)}`);
  assert.ok(Date.now() - t < 500, `${Date.now() - t} ms`);
});

test("two teammates of one name: the running one takes the notice; a rewind takes them along", () => {
  const p = new ClaudeProjector();
  const spawn = (id: string, name: string) => [
    JSON.stringify({ type: "assistant", uuid: `a-${id}`, parentUuid: null, message: { content: [{ type: "tool_use", id, name: "Agent", input: { description: id, name } }] } }),
    JSON.stringify({ type: "user", uuid: `u-${id}`, parentUuid: `a-${id}`, message: { content: [{ type: "tool_result", tool_use_id: id, content: "Spawned successfully." }] }, toolUseResult: { status: "teammate_spawned", agentId: `a${id}`, name } }),
  ];
  const got = rows(p, [JSON.stringify({ type: "user", uuid: "ask", parentUuid: null, message: { content: "go" } }), ...spawn("one", "x@y"), ...spawn("two", "x@y")]);
  const idle = (uuid: string) => peer(JSON.stringify({ type: "idle_notification", idleReason: "available", timestamp: "2026-12-24T09:00:00.000Z" }), { from: "x@y", uuid });
  rows(p, [idle("i1"), idle("i2")], got);
  assert.deepEqual([got.get("one").status, got.get("two").status], ["done", "done"]);
  p.cutBefore("ask");
  assert.equal(p.background.size, 0);
});

test("a plain turn is told with its own reply, though the terminal rests before that is read", () => {
  const r = rig();
  const notes: string[] = [];
  r.s.term.labels["ade-dispatcher"] = "bot";
  r.mgr.noteTarget = () => ({ s: { id: "bot" }, listening: true });
  r.mgr.send = (_: string, t: string) => (notes.push(t), { then: (ok: () => void) => (ok(), { finally: (f: () => void) => f() }) });
  const look = () => {
    r.mgr.followBackgroundWaits();
    r.mgr.followWorkers();
  };
  r.feed([words("t0", "The first turn's reply.", "end_turn"), JSON.stringify({ type: "user", uuid: "u9", message: { content: "And now?" } })]);
  look();
  r.s.term.status = { state: "done" };
  look();
  look();
  assert.deepEqual(notes, []);
  r.feed([words("t9", "Ready.", "end_turn")]);
  look();
  look();
  assert.equal(notes.length, 1);
  assert.match(notes[0]!, /Its last reply: Ready\./);
  // A turn that never says anything is told all the same.
  r.feed([JSON.stringify({ type: "user", uuid: "u10", message: { content: "Hm" } })]);
  r.s.term.turn = 2;
  look();
  assert.equal(notes.length, 1);
  r.s.owesMs = Date.now() - 7000;
  look();
  assert.equal(notes.length, 2);
});
