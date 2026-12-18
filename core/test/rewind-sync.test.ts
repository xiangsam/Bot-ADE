import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.ADE_HOME = mkdtempSync(join(tmpdir(), "ade-rewind-sync-"));
const { AgentManager, Session, claudeInputLine, rewindCardMessage, rewindOpen } = await import("../src/agents.ts");
const { ClaudeProjector } = await import("../src/claude.ts");

/** A Claude transcript: each message a prompt line and a reply line, chained by parentUuid. */
function transcript(msgs: string[], from: string | null = null, tag = "") {
  const lines: string[] = [];
  let parent = from;
  msgs.forEach((m, i) => {
    const u = `u${tag}${i}`;
    const a = `a${tag}${i}`;
    lines.push(JSON.stringify({ type: "user", uuid: u, parentUuid: parent, isSidechain: false, message: { role: "user", content: m }, timestamp: `2026-12-18T00:0${i}:00Z` }));
    lines.push(JSON.stringify({ type: "assistant", uuid: a, parentUuid: u, isSidechain: false, message: { id: `m${tag}${i}`, role: "assistant", content: [{ type: "text", text: `reply ${m}` }] }, timestamp: `2026-12-18T00:0${i}:30Z` }));
    parent = a;
  });
  return lines;
}

/** A manager with one Claude agent fed from `lines`, its terminal's screen as `screen` says. */
function harness(lines: string[], opts: { term?: string } = {}) {
  const state: any = { state: {}, save() {} };
  let screen = "";
  const keys: string[][] = [];
  const hc = {
    async call(m: string, p: any) {
      if (m === "terminal.read") return { text: screen };
      if (m === "terminal.keys") keys.push(p.keys);
      return {};
    },
  };
  const s: any = new Session("a", "claude", { address: opts.term ?? "t1", state: "live", labels: { "ade.session": "S1" } } as any);
  s.sessionId = "S1";
  const mgr: any = Object.create(AgentManager.prototype);
  const resets: number[] = [];
  Object.assign(mgr, {
    hc,
    state,
    sessions: new Map([["a", s]]),
    openChats: new Set(["a"]),
    startedMs: Date.now(),
    needHc: () => hc,
    need: () => s,
    markDirty() {},
    nameBranch() {},
    emitItems() {},
    emit() {},
    resetChat: () => resets.push(1),
    refreshPrompt: async () => {},
  });
  /** Read the transcript afresh, as a core restart does. */
  const replay = (all = lines) => {
    s.clearChat();
    s.projector = new ClaudeProjector();
    mgr.onLines(s, all);
  };
  replay();
  const texts = () => s.list().filter((x: any) => x.kind === "user").map((x: any) => x.text);
  const userId = (text: string) => s.list().find((x: any) => x.kind === "user" && x.text === text)?.id;
  return { mgr, s, state, keys, resets, replay, texts, userId, setScreen: (t: string) => void (screen = t) };
}

const card = (msg: string, sel = 1) =>
  ["Restore to the point before you sent this message:", "", `│ ${msg}`, "│ (49s ago)", "", ...["Restore conversation", "Summarize from here", "Summarize up to here", "Never mind"].map((o, i) => `${i + 1 === sel ? "  ❯" : "   "} ${i + 1}. ${o}`), "", "enter to confirm · esc to go back"].join("\n");
const list = (entries: string[], at: number) =>
  ["Rewind", "Restore the code and/or conversation to the point before…", ...[...entries, "(current)"].map((e, i) => `${i === at ? "  ❯" : "   "} ${e}`), "↑/↓ to navigate · enter to continue · esc to cancel"].join("\n");
const input = (text: string) => `⏺ reply first\n────────\n❯ ${text}\n────────\n  ⏵⏵ bypass permissions on`;

test("rewindOpen: the list or card on screen now, not the same words in the conversation above the input box", () => {
  assert.equal(rewindOpen(/Restore the code and\/or conversation/, list(["a", "b"], 1)), true);
  assert.equal(rewindOpen(/Restore to the point before you sent this message/i, card("second message")), true);
  // Quoted in a reply (a grep, a diff): the input box is under it.
  const quoted = `⏺ It matches "Restore the code and/or conversation to the point before…"\n${input("")}`;
  assert.equal(rewindOpen(/Restore the code and\/or conversation/, quoted), false);
  assert.equal(rewindOpen(/Restore to the point before you sent this message/i, `⏺ Restore to the point before you sent this message: a card\n${input("")}`), false);
});

test("screen helpers read Claude's input and the rewind card's message", () => {
  assert.equal(claudeInputLine(input("second message")), "second message");
  assert.equal(claudeInputLine(`${list(["a", "b"], 1)}`), "");
  assert.equal(rewindCardMessage(card("second message")), "second message");
});

test("the projector's cut drops the message and all after it, and a branch after it adds no removes", () => {
  const p = new ClaudeProjector();
  for (const l of transcript(["first", "second", "third"])) p.push(l);
  const dropped = p.cutBefore("u1")!;
  assert.ok(dropped.includes("u1") && dropped.includes("u2"));
  assert.ok(!dropped.includes("u0"));
  // Claude's next message, branched from before "second".
  const upd = p.push(transcript(["fourth"], "a0", "x")[0]!);
  assert.equal(upd.removes, undefined);
});

test("a restore on ADE's card survives reading the transcript again, until Claude's next message", () => {
  const lines = transcript(["first", "second", "third"]);
  const h = harness(lines);
  h.s.prompt = { question: "Restore to the point before you sent this message:", options: [] };
  h.s.rewinding = { text: "second", item: h.userId("second"), since: Date.now() };
  h.mgr.keys("a", ["enter"], "Restore conversation");
  assert.deepEqual(h.texts(), ["first"]);
  assert.equal(h.state.state.rewound.a.item, h.userId("second") ?? "u1");
  // A core restart: the transcript still has "second" and "third" (Claude wrote nothing).
  h.replay();
  assert.deepEqual(h.texts(), ["first"]);
  // Claude's next message branches from before "second": the record goes, and a replay agrees.
  const more = [...lines, ...transcript(["fourth"], "a0", "x")];
  h.mgr.onLines(h.s, more.slice(lines.length));
  assert.deepEqual(h.texts(), ["first", "fourth"]);
  assert.equal(h.state.state.rewound, undefined);
  h.replay(more);
  assert.deepEqual(h.texts(), ["first", "fourth"]);
});

test("a resumed Claude (another terminal) shows the old messages again, as Claude loads them", () => {
  const lines = transcript(["first", "second", "third"]);
  const h = harness(lines, { term: "t2" });
  h.state.state.rewound = { a: { term: "t1", session: "S1", item: "u1" } };
  h.replay();
  assert.deepEqual(h.texts(), ["first", "second", "third"]);
  assert.equal(h.state.state.rewound, undefined);
});

test("ADE's rewind answered in the terminal: Restore cuts the chat; backing out doesn't", async () => {
  const h = harness(transcript(["first", "second", "third"]));
  h.s.rewinding = { text: "second", item: "u1", since: Date.now() - 5000 };
  h.setScreen(card("second", 1));
  await h.mgr.followRewind(h.s);
  assert.equal(h.s.rewinding.choice, "Restore conversation");
  // Answered there: the card is gone and Claude's input holds the message.
  h.setScreen(input("second"));
  await h.mgr.followRewind(h.s);
  assert.equal(h.s.rewinding, undefined);
  assert.deepEqual(h.texts(), ["first"]);
  // ADE leaves the terminal's input alone: the user is looking at it.
  assert.equal(h.keys.length, 0);

  const g = harness(transcript(["first", "second", "third"]));
  g.s.rewinding = { text: "second", item: "u1", since: Date.now() - 5000, choice: "Restore conversation" };
  g.setScreen(input(""));
  await g.mgr.followRewind(g.s);
  assert.equal(g.s.rewinding, undefined);
  assert.deepEqual(g.texts(), ["first", "second", "third"]);
});

test("a summary chosen in the terminal keeps the chat", async () => {
  const h = harness(transcript(["first", "second", "third"]));
  h.s.rewinding = { text: "second", item: "u1", since: Date.now() - 5000 };
  h.setScreen(card("second", 2));
  await h.mgr.followRewind(h.s);
  h.setScreen(input("second"));
  await h.mgr.followRewind(h.s);
  assert.deepEqual(h.texts(), ["first", "second", "third"]);
  assert.equal(h.state.state.rewound, undefined);
});

test("a /rewind the user opened in the terminal reaches the chat", async () => {
  const h = harness(transcript(["first", "second", "third"]));
  // The chat's screen look sees Claude's list, on "second".
  h.mgr.noteRewind(h.s, list(["first", "second", "third"], 1));
  assert.equal(h.s.rewinding?.item, "u1");
  assert.equal(h.s.rewinding?.byUser, true);
  // Down to "third", then its card.
  h.setScreen(list(["first", "second", "third"], 2));
  await h.mgr.followRewind(h.s);
  assert.equal(h.s.rewinding.item, "u2");
  h.setScreen(card("third", 1));
  await h.mgr.followRewind(h.s);
  h.s.rewinding.since = Date.now() - 5000;
  h.setScreen(input("third"));
  await h.mgr.followRewind(h.s);
  assert.deepEqual(h.texts(), ["first", "second"]);
  assert.equal(h.keys.length, 0);
  // No card on ADE's side for it.
  assert.equal(h.s.prompt, null);
});

test("a restore only inferred (its choice unseen) is undone when Claude's summary arrives", async () => {
  const lines = transcript(["first", "second", "third"]);
  const h = harness(lines);
  h.mgr.noteRewind(h.s, list(["first", "second", "third"], 1));
  h.s.rewinding.since = Date.now() - 5000;
  h.setScreen(input("second"));
  await h.mgr.followRewind(h.s);
  assert.deepEqual(h.texts(), ["first"]);
  assert.equal(h.state.state.rewound.a.guessed, true);
  // It was "Summarize from here": Claude writes its boundary and summary.
  const summary = [
    JSON.stringify({ type: "system", subtype: "compact_boundary", uuid: "cb", parentUuid: null, logicalParentUuid: "a2", isSidechain: false, timestamp: "2026-12-18T00:09:00Z" }),
    JSON.stringify({ type: "user", uuid: "sum", parentUuid: "cb", isSidechain: false, isCompactSummary: true, message: { role: "user", content: "This session is being continued…" }, timestamp: "2026-12-18T00:09:01Z" }),
  ];
  const all = [...lines, ...summary];
  h.mgr.startTail = (s: any) => {
    s.projector = new ClaudeProjector();
    s.tail = { poll: () => h.mgr.onLines(s, all) };
  };
  h.mgr.resettle = () => {};
  h.mgr.onLines(h.s, summary);
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(h.state.state.rewound, undefined);
  assert.deepEqual(h.texts(), ["first", "second", "third"]);
});
