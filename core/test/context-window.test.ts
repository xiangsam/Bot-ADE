// The context meter's window: what the CLI's own settings give the model the agent runs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.ADE_HOME = mkdtempSync(join(process.env.ADE_TEST_TMP ?? tmpdir(), "ade-window-"));
const { AgentManager, Session } = await import("../src/agents.ts");
const { claudeModels, piModels, setKnownModels } = await import("../src/models.ts");

const mgr: any = new AgentManager();
const agent = (provider: string, model: string | undefined, usage: object, choice?: object) => {
  const s: any = new Session("a", provider as any, { id: "a", address: "t", cwd: "/tmp/p", state: "live", labels: model ? { "ade-model": model } : {}, created_ms: 0 } as any);
  s.projector = { usage: { context: 150_000, ...usage }, modelChoice: choice };
  return mgr.view(s).usage;
};

test("Claude Code: its override first, then a [1m] model (by launch, alias, reply or /model), else assumed", () => {
  const picker = { modelPicker: { options: [{ label: "Flash · routing", model: "auto/flash[1m]" }, { label: "Neon · agy", model: "agy/neon" }] }, env: { ANTHROPIC_DEFAULT_OPUS_MODEL: "acme/opus[1m]" } };
  setKnownModels({ claude: claudeModels({ ...picker, env: { ...picker.env, CLAUDE_CODE_MAX_CONTEXT_TOKENS: "524288" } }, {}) });
  assert.deepEqual([agent("claude", "agy/neon", {}).window, agent("claude", "agy/neon", {}).windowAssumed], [524288, undefined]);
  setKnownModels({ claude: claudeModels(picker, {}) });
  // The reply names the model without "[1m]": the listed one it is.
  assert.equal(agent("claude", "agy/neon", { model: "auto/flash" }).window, 1_000_000);
  assert.equal(agent("claude", "opus", {}).window, 1_000_000);
  // A /model since the last reply: by id, or by the name its menu gave.
  assert.equal(agent("claude", "agy/neon", { model: "agy/neon" }, { id: "auto/flash[1m]", label: "Flash" }).window, 1_000_000);
  assert.equal(agent("claude", "agy/neon", { model: "agy/neon" }, { label: "Flash" }).window, 1_000_000);
  // Nothing says: 200k, marked as assumed.
  const u = agent("claude", "agy/neon", { model: "agy/neon" });
  assert.deepEqual([u.window, u.windowAssumed], [200_000, true]);
  setKnownModels(undefined);
});

test("Pi: the window its model list gives the model its reply names; Codex: its rollout's first", () => {
  setKnownModels({ pi: piModels("provider model context\nmagpie auto/flash 1M\n", {}), codex: { models: [{ id: "c", label: "C", window: 900_000 }] } });
  assert.equal(agent("pi", undefined, { model: "auto/flash" }).window, 1_000_000);
  assert.equal(agent("pi", undefined, {}).window, undefined);
  assert.equal(agent("codex", "c", { window: 258_400 }).window, 258_400);
  assert.equal(agent("codex", "c", {}).window, 900_000);
  setKnownModels(undefined);
});
