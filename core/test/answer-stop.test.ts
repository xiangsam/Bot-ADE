// An answer reaches only the question it was given to; Stop is pressed again while the CLI works on; a
// planned "continue" gets past the CLI's own limit menu; Codex runs in a process of its own.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = mkdtempSync(join(tmpdir(), "ade-answer-"));
process.env.ADE_HOME = home;
after(() => rmSync(home, { recursive: true, force: true }));
const { AgentManager, questionKey, sameQuestion, Session } = await import("../src/agents.ts");
const { toRequest } = await import("../src/cli.ts");
const { isLimitMenu } = await import("../src/prompt.ts");

const menu = (q: string, a = "Yes", b = "No") => `${q}\n\n❯ 1. ${a}\n  2. ${b}\n\nEsc to cancel`;
function world(provider = "claude") {
  const mgr: any = new AgentManager();
  const w = { mgr, screen: menu("Do you want to run npm test?"), calls: [] as [string, any][], outcomes: [] as string[] };
  mgr.codexAlone = async () => true;
  mgr.hc = {
    async call(m: string, p: any) {
      w.calls.push([m, p]);
      if (m === "terminal.read") return { text: w.screen };
      if (m === "terminal.interrupt") return { outcome: w.outcomes.shift() ?? "stopped", key: "esc" };
      return {};
    },
  };
  mgr.connected = true;
  const at = Date.now() - 60_000;
  mgr.startTail = () => {};
  const s: any = new Session("a", provider as any, { id: "a", address: "t1", state: "live", cwd: home, created_ms: at, status_ms: at, turn: 3, status: { state: "blocked" }, labels: {} } as any);
  mgr.sessions.set("a", s);
  return { mgr, w, s, of: (m: string) => w.calls.filter(([x]) => x === m).map(([, p]) => p) };
}

test("an answer to a question that has gone is refused, also with the same option on the next one", async () => {
  const { mgr, w, s, of } = world();
  await mgr.refreshPrompt(s, true);
  const first = s.prompt.question;
  const key = mgr.inspect("a").prompt.key;
  assert.equal(key, questionKey(s.prompt));
  w.screen = menu("Do you want to run rm -rf build?");
  await mgr.refreshPrompt(s, true);
  await assert.rejects(mgr.keys("a", ["1"], "Yes", undefined, first), /no longer on screen/);
  await assert.rejects(mgr.keys("a", ["esc"], undefined, undefined, first), /no longer on screen/);
  await assert.rejects(mgr.answer("a", 1, key), /something else now/);
  // The command says when it was given no question; one from before there were any (an older Mac) still answers.
  assert.equal((toRequest(["answer", "a", "1"]) as any).p.question, "");
  await assert.rejects(mgr.answer("a", 1, ""), /--question/);
  assert.deepEqual(of("terminal.keys"), []);
  await mgr.answer("a", 1, mgr.inspect("a").prompt.key);
  assert.equal(of("terminal.keys").length, 1);
  await mgr.refreshPrompt(s, true);
  await mgr.answer("a", 1);
  assert.equal(of("terminal.keys").length, 2);
});

test("the same words asked again are another question: an answer to the first never reaches it", async () => {
  const { mgr, w, s, of } = world();
  w.screen = menu("Do you want to make this edit to a.ts?");
  await mgr.refreshPrompt(s, true);
  const first = { ...s.prompt };
  assert.ok(first.id);
  // Drawn again, it is the same one.
  await mgr.refreshPrompt(s, true);
  assert.equal(s.prompt.id, first.id);
  const allow = (ask?: string) => mgr.keys("a", ["1"], "Yes", undefined, first.question, ask);
  // On the Mac and on the phone at once: one goes, the other is refused.
  const both = await Promise.allSettled([allow(first.id), allow(first.id)]);
  assert.deepEqual(both.map((r) => r.status), ["fulfilled", "rejected"]);
  assert.equal(of("terminal.keys").length, 1);
  // Its screen not drawn over yet: still the old one, and used up.
  await mgr.refreshPrompt(s, true);
  assert.equal(s.prompt.id, first.id);
  await assert.rejects(allow(first.id), /no longer on screen/);
  // The next edit of the same file.
  s.spent.at -= 2000;
  await mgr.refreshPrompt(s, true);
  assert.notEqual(s.prompt.id, first.id);
  assert.equal(s.prompt.question, first.question);
  await assert.rejects(allow(first.id), /no longer on screen/);
  await assert.rejects(mgr.keys("a", ["esc"], undefined, undefined, first.question, first.id), /no longer on screen/);
  assert.equal(of("terminal.keys").length, 1);
  await allow(s.prompt.id);
  assert.equal(of("terminal.keys").length, 2);
});

test("an answer that didn't go doesn't use its question up; an older app's, with no id, goes as before", async () => {
  const { mgr, w, s, of } = world();
  await mgr.refreshPrompt(s, true);
  const { id, question } = s.prompt;
  const call = mgr.hc.call;
  mgr.hc.call = async (m: string, p: any) => (m === "terminal.keys" ? Promise.reject(new Error("busy")) : call(m, p));
  await assert.rejects(mgr.keys("a", ["1"], "Yes", undefined, question, id), /busy/);
  mgr.hc.call = call;
  await mgr.keys("a", ["1"], "Yes", undefined, question, id);
  assert.equal(of("terminal.keys").length, 1);
  w.screen = menu("Do you want to run it?");
  await mgr.refreshPrompt(s, true);
  await mgr.keys("a", ["1"], "Yes", undefined, s.prompt.question);
  assert.equal(of("terminal.keys").length, 2);
});

test("ticks of a multiple choice keep their question's id", async () => {
  const { mgr, w, s, of } = world();
  const boxes = (a: string) => `Which checks?\n\n❯ 1. [${a}] Lint\n  2. [ ] Tests\n     Submit\n\nenter to select · esc to cancel`;
  w.screen = boxes(" ");
  await mgr.refreshPrompt(s, true);
  const { id, question } = s.prompt;
  await mgr.keys("a", ["1"], "Lint", undefined, question, id);
  w.screen = boxes("✔");
  await mgr.refreshPrompt(s, true);
  assert.deepEqual([s.prompt.id, s.prompt.options[0].checked], [id, true]);
  await mgr.keys("a", s.prompt.submit.keys, "Submit", undefined, question, id);
  assert.equal(of("terminal.keys").length, 2);
});

test("Cancel for a question that has gone never reaches the agent at work, nor a question not read yet", async () => {
  const { mgr, w, s, of } = world();
  await mgr.refreshPrompt(s, true);
  const q = s.prompt.question;
  const cancel = () => mgr.keys("a", ["esc"], undefined, undefined, q);
  // Another is on screen; the core still has the first.
  w.screen = menu("Do you want to run rm -rf build?");
  await assert.rejects(cancel(), /no longer on screen/);
  // Answered in the terminal, and at work: first unread, then with no card at all.
  await mgr.refreshPrompt(s, true);
  w.screen = menu("Do you want to run npm test?");
  await mgr.refreshPrompt(s, true);
  w.screen = "✻ Working (3s · esc to interrupt)";
  await assert.rejects(cancel(), /no longer on screen/);
  s.prompt = null;
  await assert.rejects(cancel(), /no longer on screen/);
  assert.deepEqual(of("terminal.keys"), []);
  w.screen = menu("Do you want to run npm test?");
  await mgr.refreshPrompt(s, true);
  await cancel();
  assert.deepEqual(of("terminal.keys").map((p: any) => p.keys), [["esc"]]);
});

test("a time that ticks over a minute is the same question; only the CLI's own menu is the limit's", () => {
  assert.ok(sameQuestion("✻ Working (59s)\n\nRun ls?", "✻ Working (1m 0s)\n\nRun ls?"));
  const card = (label: string) => ({ question: "?", options: [{ label, keys: ["1"] }] }) as any;
  assert.ok(isLimitMenu(card("Stop and wait for limit to reset")));
  assert.ok(!isLimitMenu(card("Wait until the API limit window resets")));
});

test("Stop is pressed again while Claude Code works on, three times at most; never twice for Codex", async () => {
  for (const [provider, outcomes, presses, said] of [
    ["claude", ["still_working", "stopped"], 2, "stopped"],
    ["claude", ["still_working", "still_working", "still_working", "stopped"], 3, "still_working"],
    ["codex", ["still_working", "stopped"], 1, "still_working"],
  ] as const) {
    const { mgr, w, s, of } = world(provider);
    s.term.status = { state: "working" };
    w.outcomes.push(...outcomes);
    assert.equal((await mgr.interrupt("a")).outcome, said);
    assert.equal(of("terminal.interrupt").length, presses);
  }
  // It stopped as the look ended: what it does next isn't stopped.
  const { mgr, w, s, of } = world();
  s.term.status = { state: "idle" };
  w.outcomes.push("still_working");
  assert.equal((await mgr.interrupt("a")).outcome, "stopped");
  assert.equal(of("terminal.interrupt").length, 1);
});

test("a planned continue closes the CLI's limit menu first; any other question it leaves", async () => {
  for (const [a, esc] of [["Stop and wait for limit to reset", true], ["Yes", false]] as const) {
    const { mgr, w, s, of } = world();
    w.screen = menu("What do you want to do?", a, "Upgrade your plan");
    await mgr.refreshPrompt(s, true);
    mgr.state.state.resumeAt = { a: { at: Date.now() - 1000, text: "continue" } };
    await mgr.tickResumes(Date.now());
    assert.deepEqual(of("terminal.keys").map((p: any) => p.keys), esc ? [["esc"]] : []);
    assert.equal(mgr.state.state.queue.a[0].text, "continue");
  }
});

test("Codex starts without the shared background server where it can", async () => {
  const { mgr } = world();
  assert.deepEqual((await mgr.withTrust("codex", home, ["codex", "resume", "x"])).slice(0, 2), ["codex", "--no-daemon"]);
  mgr.codexAlone = async () => false;
  assert.ok(!(await mgr.withTrust("codex", home, ["codex", "resume", "x"])).includes("--no-daemon"));
});
