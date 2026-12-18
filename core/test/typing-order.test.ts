import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.ADE_HOME = mkdtempSync(join(tmpdir(), "ade-typing-"));
const { AgentManager } = await import("../src/agents.ts");

/** A Claude Code session whose /effort reply comes a moment after it is typed. */
function fake(replyMs: number, shown = "", drop = 0) {
  const typed: string[] = [];
  let reply = shown;
  let dropped = 0;
  const s: any = { id: "a", provider: "claude", term: { state: "live", address: "t1", labels: {} }, items: new Map(), prompt: null };
  const hc = {
    async call(m: string, p: any) {
      if (m === "terminal.send") {
        typed.push(p.text);
        // Typed while the CLI still redrew from the last one: lost.
        if (dropped < drop && p.text.startsWith("/effort")) return void dropped++, { started: false };
        const e = /^\/effort (\w+)/.exec(p.text)?.[1];
        if (e) {
          reply += `\n❯ ${p.text}`;
          setTimeout(() => (reply += `\n  ⎿  Set effort level to ${e}`), replyMs);
        }
        return { started: true };
      }
      // As Claude draws it: the conversation, then its (empty) input box.
      if (m === "terminal.read") return { text: `${reply}\n────────\n❯ \n────────` };
      return {};
    },
  };
  const mgr: any = Object.create(AgentManager.prototype);
  Object.assign(mgr, { needHc: () => hc, need: () => s, isBusy: () => true, markDirty: () => {}, noteCommand: () => {} });
  return { mgr, typed };
}

test("a message sent while /effort is being taken waits until the CLI has said it", async () => {
  const f = fake(400);
  const effort = f.mgr.setEffort("a", "max");
  await new Promise((r) => setTimeout(r, 20));
  const sent = f.mgr.send("a", "is it max now?");
  await new Promise((r) => setTimeout(r, 150));
  // Not typed into the CLI while it is still on /effort.
  assert.deepEqual(f.typed, ["/effort max"]);
  assert.deepEqual(await effort, { effort: "max" });
  await sent;
  assert.deepEqual(f.typed, ["/effort max", "is it max now?"]);
});

test("messages go in the order sent, one after another", async () => {
  const f = fake(0);
  await Promise.all([f.mgr.send("a", "one"), f.mgr.send("a", "two"), f.mgr.send("a", "three")]);
  assert.deepEqual(f.typed, ["one", "two", "three"]);
});

test("Max, then High: the last change's reply still on screen doesn't send it back to Max", async () => {
  const f = fake(300, "❯ /effort max\n  ⎿  Set effort level to max (this session only)\n\n⏺ ok");
  assert.deepEqual(await f.mgr.setEffort("a", "high"), { effort: "high" });
});

test("Max, then High: Claude's indicator still saying max a moment after doesn't take it back", async () => {
  const f = fake(100);
  await f.mgr.setEffort("a", "high");
  f.mgr.viewState = () => "idle";
  f.mgr.noteRewind = () => {};
  f.mgr.noteScreen(f.mgr.need("a"), "⏺ ok\n                ● max · /effort\n────────\n❯ \n────────");
  assert.equal(f.mgr.need("a").effortNow, "high");
});

test("Max, High, then Max again: a /effort the CLI dropped is typed again, not taken as done", async () => {
  const shown = "❯ /effort max\n  ⎿  Set effort level to max\n❯ /effort high\n  ⎿  Set effort level to high";
  const f = fake(50, shown, 1);
  assert.deepEqual(await f.mgr.setEffort("a", "max"), { effort: "max" });
  assert.deepEqual(f.typed, ["/effort max", "/effort max"]);
});

test("a /effort the CLI never takes fails, and the level goes back", async () => {
  const f = fake(50, "❯ /effort high\n  ⎿  Set effort level to high", 9);
  f.mgr.need("a").effortNow = "high";
  await assert.rejects(f.mgr.setEffort("a", "max"), /didn't take \/effort max/);
  assert.equal(f.mgr.need("a").effortNow, "high");
});
