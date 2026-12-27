import { test } from "node:test";
import assert from "node:assert/strict";
import { modeOnScreen } from "../src/providers.ts";

const box = "────\n❯ \n────\n";

test("Claude Code's mode comes from the line under its box", () => {
  assert.equal(modeOnScreen("claude", box + "  ⏸ plan mode on (shift+tab to cycle)"), "Plan");
  assert.equal(modeOnScreen("claude", box + "  ⏵⏵ accept edits on (shift+tab to cycle)"), "Accept edits");
  assert.equal(modeOnScreen("claude", box + "  ⏵⏵ bypass permissions on (shift+tab to cycle)"), "Bypass permissions");
  assert.equal(modeOnScreen("claude", box + "  ⏸ manual mode on · ← for agents"), "Manual");
  assert.equal(modeOnScreen("claude", box + "  ⏵⏵ auto mode on (shift+tab to cycle) · ← for agents"), "Auto");
  assert.equal(modeOnScreen("claude", box + "  ? for shortcuts"), "Default permissions");
  assert.equal(modeOnScreen("claude", "loading…"), undefined);
});

test("Pi's thinking level comes from its status line", () => {
  const line = (l: string) => box + ` ⬢ Model X · Provider · ◒ ${l} | 📁 /tmp/x | 1% used`;
  assert.equal(modeOnScreen("pi", line("high")), "High");
  assert.equal(modeOnScreen("pi", line("off")), "Thinking off");
  assert.equal(modeOnScreen("pi", box + " nothing here"), undefined);
  assert.equal(modeOnScreen("codex", line("high")), undefined);
});

test("a worktree's scripts are told the agent it was made for", async () => {
  const { worktreeEnv } = await import("../src/agents.ts");
  const w = { id: "w1", repo: "/r", path: "/r-wt", branch: "ade/x", createdMs: 0 } as any;
  assert.equal(worktreeEnv(w).ADE_AGENT_ID, undefined);
  assert.deepEqual(worktreeEnv({ ...w, agentId: "a1" }), { ADE_WORKTREE_PATH: "/r-wt", ADE_SOURCE_CHECKOUT_PATH: "/r", ADE_BRANCH: "ade/x", ADE_AGENT_ID: "a1" });
});

test("a mode's words in a reply, a draft or a status line aren't the mode", () => {
  const rule = "─".repeat(40);
  const screen = (reply: string, draft: string, foot: string) => `⏺ ${reply}\n${rule}\n❯ ${draft}\n${rule}\n${foot}`;
  const words = "turn ⏵⏵ bypass permissions on";
  assert.equal(modeOnScreen("claude", screen(words, "", "  ⏸ manual mode on")), "Manual");
  assert.equal(modeOnScreen("claude", screen("x\n  ⏵⏵ bypass permissions on", "", "  ⏵⏵ auto mode on (shift+tab to cycle)")), "Auto");
  assert.equal(modeOnScreen("claude", screen("x", "⏵⏵ bypass permissions on\n  ⏵⏵ bypass permissions on", "  ⏸ manual mode on")), "Manual");
  assert.equal(modeOnScreen("claude", screen("x", "", "  -- INSERT -- ⏵⏵ bypass permissions on (shift+tab to cycle)")), "Bypass permissions");
  assert.equal(modeOnScreen("claude", screen("x", "", "  -- INSERT --\n  ⏸ manual mode on")), "Manual");
  assert.equal(modeOnScreen("claude", screen(words, words, "  ? for shortcuts")), "Default permissions");
  assert.equal(modeOnScreen("claude", screen("x", "", "  /w/bypass permissions on · Opus\n  ⏸ plan mode on")), "Plan");
});
