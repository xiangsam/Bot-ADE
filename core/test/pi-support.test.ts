// Pi: Go back from the chat, mode and model from its transcript, its loaded commands in "/".
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = mkdtempSync(join(process.env.ADE_TEST_TMP ?? tmpdir(), "ade-pi-support-"));
process.env.ADE_HOME = join(root, "ade");
const { AgentManager, Session } = await import("../src/agents.ts");
const { PiProjector } = await import("../src/pi.ts");
const { slashCommands } = await import("../src/slash.ts");

const j = (o: unknown) => JSON.stringify(o);
const user = (id: string, parentId: string | null, text: string) => j({ type: "message", id, parentId, message: { role: "user", content: [{ type: "text", text }] } });
const reply = (id: string, parentId: string, text: string) => j({ type: "message", id, parentId, message: { role: "assistant", stopReason: "stop", provider: "prov", model: "pi-model", content: [{ type: "text", text }], usage: { totalTokens: 10 } } });

function piSession(mgr: any, id = "p") {
  const s: any = new Session(id, "pi", { id, address: `t-${id}`, cwd: "/tmp/p", state: "live", labels: {}, created_ms: 0, status: { state: "idle" } } as any);
  s.projector = new PiProjector();
  s.sessionId = "sess-1";
  mgr.sessions.set(id, s);
  return s;
}

test("Pi: Go back sends /ade-rewind with the message's entry, cuts the chat at once, and fills the composer", async () => {
  const mgr: any = new AgentManager();
  const sent: string[] = [];
  mgr.hc = {
    async call(m: string, p: any) {
      if (m === "terminal.get") return { status: { state: "idle" } };
      if (m === "terminal.send") sent.push(p.text);
      return {};
    },
  };
  mgr.connected = true;
  mgr.isBusy = () => false;
  const filled: any[] = [];
  const emit = mgr.emit.bind(mgr);
  mgr.emit = (ev: string, d: any) => (ev === "composer.fill" && filled.push(d), emit(ev, d));
  const s = piSession(mgr);
  mgr.onLines(s, [user("e1", null, "first"), reply("e2", "e1", "one"), user("e3", "e2", "second"), reply("e4", "e3", "two")]);
  assert.deepEqual(s.order, ["e1", "e2:0", "e3", "e4:0"]);
  // Shepherd's extension (the one with /ade-rewind) listed Pi's commands.
  mkdirSync(join(root, "ade", "sessions"), { recursive: true });
  writeFileSync(join(root, "ade", "sessions", "p.commands.json"), "[]");
  await mgr.rewind("p", "e3");
  assert.deepEqual(sent, ["/ade-rewind e3"]);
  assert.deepEqual(s.order, ["e1", "e2:0"]);
  assert.deepEqual(filled.at(-1), { id: "p", text: "second" });
  // Read again from the start (a core restart) before Pi writes anything: still cut there.
  assert.equal(mgr.state.state.rewound?.p?.leaf, "e4");
  const again = piSession(mgr, "p");
  mgr.onLines(again, [user("e1", null, "first"), reply("e2", "e1", "one"), user("e3", "e2", "second"), reply("e4", "e3", "two")]);
  assert.deepEqual(again.order, ["e1", "e2:0"]);
  // Pi's next entry hangs off e2, as the cut said: the record is let go.
  mgr.onLines(again, [user("e5", "e2", "second, edited")]);
  assert.deepEqual(again.order, ["e1", "e2:0", "e5"]);
  assert.equal(mgr.state.state.rewound?.p, undefined);
  // Not the user's message, or busy: refused.
  await assert.rejects(mgr.rewind("p", "e2:0"), /Choose one of your messages/);
  mgr.isBusy = () => true;
  await assert.rejects(mgr.rewind("p", "e5"), /Wait until Pi finishes/);
});

test("Pi: a Go back that didn't take (Pi went on from where it was) shows the whole conversation again", async () => {
  const mgr: any = new AgentManager();
  mgr.hc = { async call(m: string) { return m === "terminal.get" ? { status: { state: "idle" } } : {}; } };
  mgr.connected = true;
  mgr.isBusy = () => false;
  const s = piSession(mgr);
  mgr.onLines(s, [user("e1", null, "first"), reply("e2", "e1", "one"), user("e3", "e2", "second"), reply("e4", "e3", "two")]);
  await mgr.rewind("p", "e3");
  assert.deepEqual(s.order, ["e1", "e2:0"]);
  mgr.onLines(s, [user("e5", "e4", "third")]);
  assert.deepEqual(s.order, ["e1", "e2:0", "e3", "e4:0", "e5"]);
  assert.equal(mgr.state.state.rewound?.p, undefined);
});

test("Pi: thinking level and model changed in its terminal reach the composer from the transcript", () => {
  const mgr: any = new AgentManager();
  const labels: any[] = [];
  mgr.hc = { async call(m: string, p: any) { if (m === "terminal.label") labels.push(p.labels); return {}; } };
  const s = piSession(mgr);
  s.term.labels = { "ade-model": "prov/pi-model" };
  mgr.onLines(s, [
    j({ type: "thinking_level_change", id: "t0", parentId: null, thinkingLevel: "medium" }),
    user("e1", "t0", "hi"),
    reply("e2", "e1", "hello"),
  ]);
  assert.equal(mgr.view(s).modeLabel, "Medium");
  // The model the launch named, with its provider, still holds: the reply names the same one.
  assert.equal(s.term.labels["ade-model"], "prov/pi-model");
  mgr.onLines(s, [j({ type: "thinking_level_change", id: "t1", parentId: "e2", thinkingLevel: "off" }), j({ type: "model_change", id: "m1", parentId: "t1", provider: "other", modelId: "other-model" })]);
  const v = mgr.view(s);
  assert.equal(v.modeLabel, "Thinking off");
  assert.equal(v.usage?.model, "other-model");
  assert.deepEqual([s.term.labels["ade-mode"], s.term.labels["ade-model"]], ["off", "other/other-model"]);
});

test("Pi: a /model ADE sent shows until the transcript writes the change", async () => {
  const mgr: any = new AgentManager();
  mgr.hc = { async call() { return {}; } };
  mgr.sendNow = async () => ({ started: true });
  const s = piSession(mgr);
  mgr.onLines(s, [user("e1", null, "hi"), reply("e2", "e1", "hello")]);
  await mgr.send("p", "/model prov/new-model");
  assert.equal(mgr.view(s).modelChoice?.id, "prov/new-model");
  mgr.onLines(s, [j({ type: "model_change", id: "m1", parentId: "e2", provider: "prov", modelId: "new-model" })]);
  assert.equal(mgr.view(s).modelChoice, undefined);
  assert.equal(mgr.view(s).usage?.model, "new-model");
  // The label keeps the provider-qualified id Pi was asked for.
  assert.equal(s.term.labels["ade-model"], "prov/new-model");
});

test("Pi's \"/\" menu: what its extension listed as loaded, without ADE's own", () => {
  const home = join(root, "home");
  const cwd = join(root, "proj");
  mkdirSync(home, { recursive: true });
  mkdirSync(cwd, { recursive: true });
  const file = join(root, "p.commands.json");
  writeFileSync(file, j([
    { name: "goal", description: "Keep going until a goal is met", source: "extension" },
    { name: "ade-rewind", description: "Used by Shepherd", source: "extension" },
    { name: "skill:pkg", description: "A packaged skill", source: "skill" },
    { name: "bad name", description: "x", source: "extension" },
  ]));
  const list = slashCommands("pi", cwd, home, [], file);
  assert.deepEqual(list.find((c) => c.name === "goal"), { name: "goal", description: "Keep going until a goal is met", kind: "custom" });
  assert.equal(list.find((c) => c.name === "skill:pkg")?.kind, "skill");
  assert.equal(list.find((c) => c.name.startsWith("ade-")), undefined);
  assert.equal(list.find((c) => c.name === "bad name"), undefined);
  // No file yet (Pi still starting): the rest as before.
  assert.ok(slashCommands("pi", cwd, home, [], join(root, "missing.json")).length > 0);
});

test("the Pi extension reports the session, lists commands, and /ade-rewind goes back without a summary", async () => {
  const hook = join(root, "sessions", "x.json");
  process.env.ADE_SESSION_HOOK = hook;
  const { default: ext } = await import("../ext/ade-pi-session.ts");
  const handlers: Record<string, Function> = {};
  const commands: Record<string, any> = {};
  ext({
    on: (ev: string, f: Function) => void (handlers[ev] = f),
    registerCommand: (name: string, o: any) => void (commands[name] = o),
    getCommands: () => [
      { name: "goal", description: "Goal", source: "extension", sourceInfo: {} },
      { name: "ade-rewind", description: "Used by Shepherd", source: "extension", sourceInfo: {} },
    ],
  });
  delete process.env.ADE_SESSION_HOOK;
  const ctx = { sessionManager: { getSessionId: () => "s1", getSessionFile: () => "/x/s1.jsonl" } };
  handlers.session_start!({}, ctx);
  assert.equal(JSON.parse(readFileSync(hook, "utf8")).session_id, "s1");
  assert.deepEqual(JSON.parse(readFileSync(join(root, "sessions", "x.commands.json"), "utf8")), [{ name: "goal", description: "Goal", source: "extension" }]);
  // Pi's /tree puts the message in its editor: ADE's composer gets it instead.
  let editor = "";
  const calls: any[] = [];
  const cctx = {
    ui: { getEditorText: () => editor, setEditorText: (t: string) => void (editor = t) },
    navigateTree: async (id: string, o: any) => {
      calls.push([id, o]);
      editor = "the message";
      return { cancelled: false };
    },
  };
  await commands["ade-rewind"].handler(" e3 ", cctx);
  assert.deepEqual(calls, [["e3", { summarize: false }]]);
  assert.equal(editor, "");
  await commands["ade-rewind"].handler("", cctx);
  assert.equal(calls.length, 1);
  assert.ok(existsSync(hook));
});

test("Pi started before Shepherd's extension had /ade-rewind: its extensions load again first, or Go back says so", async () => {
  const mgr: any = new AgentManager();
  const sent: string[] = [];
  let reloads = true;
  mgr.hc = {
    async call(m: string, p: any) {
      if (m === "terminal.get") return { status: { state: "idle" } };
      if (m === "terminal.send") {
        sent.push(p.text);
        // The reloaded extension lists the commands, as on any session_start.
        if (p.text === "/reload" && reloads) setTimeout(() => writeFileSync(join(root, "ade", "sessions", "old.commands.json"), "[]"), 300);
      }
      return {};
    },
  };
  mgr.connected = true;
  mgr.isBusy = () => false;
  mkdirSync(join(root, "ade", "sessions"), { recursive: true });
  const s = piSession(mgr, "old");
  mgr.onLines(s, [user("e1", null, "first"), reply("e2", "e1", "one"), user("e3", "e2", "second"), reply("e4", "e3", "two")]);
  await mgr.rewind("old", "e3");
  assert.deepEqual(sent, ["/reload", "/ade-rewind e3"]);
  assert.deepEqual(s.order, ["e1", "e2:0"]);

  // Nothing comes of /reload: no /ade-rewind typed as a message, the chat as it was.
  reloads = false;
  sent.length = 0;
  const t = piSession(mgr, "older");
  mgr.onLines(t, [user("e1", null, "first"), reply("e2", "e1", "one"), user("e3", "e2", "second"), reply("e4", "e3", "two")]);
  await assert.rejects(mgr.rewind("older", "e3"), /Restart it/);
  assert.deepEqual(sent, ["/reload"]);
  assert.deepEqual(t.order, ["e1", "e2:0", "e3", "e4:0"]);
});

test("Pi: a model whose id holds slashes keeps its provider; a label that lost it is made whole", () => {
  const mgr: any = new AgentManager();
  mgr.hc = { async call() { return {}; } };
  const s = piSession(mgr);
  s.term.labels = { "ade-model": "kr-magpie/claude/opus" };
  const change = j({ type: "model_change", id: "m1", parentId: null, provider: "magpie", modelId: "kr-magpie/claude/opus" });
  mgr.onLines(s, [change]);
  assert.equal(s.term.labels["ade-model"], "magpie/kr-magpie/claude/opus");
  assert.equal(mgr.view(s).usage?.model, "kr-magpie/claude/opus");
  // The same model from another provider is another model.
  mgr.onLines(s, [j({ type: "model_change", id: "m2", parentId: "m1", provider: "cpa", modelId: "kr-magpie/claude/opus" })]);
  assert.equal(s.term.labels["ade-model"], "cpa/kr-magpie/claude/opus");
  // Read while it slept, put right once it runs again.
  const z = piSession(mgr, "z");
  z.term.state = "finished";
  z.term.labels = { "ade-model": "kr-magpie/claude/opus" };
  mgr.onLines(z, [change]);
  z.term.state = "live";
  mgr.onLines(z, [user("e1", "m1", "hi")]);
  assert.equal(z.term.labels["ade-model"], "magpie/kr-magpie/claude/opus");
});

test("Pi: a model named without its provider starts as the listed one", async () => {
  const { setKnownModels, wholePiModel } = await import("../src/models.ts");
  const m = (id: string) => ({ id, label: id });
  setKnownModels({ pi: { models: [m("magpie/kr-magpie/claude/opus"), m("magpie/flash"), m("cpa/flash")] } } as any);
  try {
    assert.equal(wholePiModel("kr-magpie/claude/opus"), "magpie/kr-magpie/claude/opus");
    assert.equal(wholePiModel("cpa/flash"), "cpa/flash");
    assert.equal(wholePiModel("flash"), "flash", "two have it: Pi decides");
    assert.equal(wholePiModel("new/one"), "new/one");
  } finally {
    setKnownModels(undefined);
  }
});

/** An ended Pi agent whose terminal, once started, does what `then` says. */
function wakeRig(then: (s: any) => void) {
  const mgr: any = new AgentManager();
  const runs: string[][] = [];
  const s = piSession(mgr);
  mgr.hc = {
    async call(m: string, p: any) {
      if (m === "terminal.run") {
        runs.push(p.argv);
        setTimeout(() => then(s), 20);
        return { id: "n", address: "t-new", state: "live", labels: p.labels, cwd: p.cwd };
      }
      if (m === "terminal.read") return { text: 'Warning: x\nError: Unknown provider "kr-magpie". Use --list-models to see available providers/models.\n\n' };
      return {};
    },
  };
  mgr.connected = true;
  mgr.canResume = () => true;
  mgr.startTail = () => {};
  s.term = { ...s.term, state: "finished", labels: { "ade-session": "sess-1", "ade-model": "kr-magpie/claude/opus", "ade-mode": "high" } };
  return { mgr, s, runs };
}

test("Pi: a resume leaves the model to Pi's session, and keeps the thinking level", async () => {
  const r = wakeRig((s) => (s.term.status = { state: "idle" }));
  const v = await r.mgr.resume("p");
  assert.notEqual(v.state, "ended");
  assert.ok(!r.runs[0].includes("--model") && !r.runs[0].includes("--provider"), r.runs[0].join(" "));
  assert.equal(r.runs[0][r.runs[0].indexOf("--thinking") + 1], "high");
});

test("a CLI that quits as it is resumed: the error says why, and a message goes back to its sender", async () => {
  const quit = (s: any) => (s.term = { ...s.term, state: "finished", exit_code: 1, finished_ms: Date.now() });
  const r = wakeRig(quit);
  await assert.rejects(r.mgr.resume("p"), /Pi couldn't start\. Error: Unknown provider "kr-magpie"/);
  const v = r.mgr.view(r.s);
  assert.equal(v.state, "ended");
  assert.match(v.exitReason, /^Error: Unknown provider/);
  await assert.rejects(r.mgr.send("p", "go on"), /couldn't start/);
  assert.equal(r.s.pendingPrompt, undefined);
  assert.equal(r.mgr.state.state.pending?.p, undefined);
  // Stopped by the user meanwhile: no failure.
  const k = wakeRig((s) => (s.term = { ...s.term, state: "finished", exit_code: 143, finished_ms: Date.now() }));
  await k.mgr.resume("p");
  assert.equal(k.mgr.view(k.s).exitReason, undefined);
});

test("a CLI that ends without an error before it got the message: its sender is told, nothing is kept", async () => {
  for (const exit_code of [0, 137, 143]) {
    const r = wakeRig((s) => (s.term = { ...s.term, state: "finished", exit_code, finished_ms: Date.now() }));
    await assert.rejects(r.mgr.send("p", "go on"), /Pi ended before it got the message/);
    assert.equal(r.mgr.state.state.pending?.p, undefined);
  }
});

test("Pi: a session without a model label gets it from the transcript, also when it was read before", () => {
  const r = wakeRig(() => {});
  r.s.term = { ...r.s.term, state: "live", labels: { "ade-session": "sess-1" } };
  r.s.projector = { modelRef: "acme/x/big" };
  r.s.piModelSeen = "acme/x/big";
  r.mgr.piFromTranscript(r.s);
  assert.equal(r.s.term.labels["ade-model"], "acme/x/big");
});
