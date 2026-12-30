// The context meter's window: what the CLI's own settings give the model the agent runs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, renameSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.ADE_HOME = mkdtempSync(join(process.env.ADE_TEST_TMP ?? tmpdir(), "ade-window-"));
const { AgentManager, Session } = await import("../src/agents.ts");
const { claudeModels, knownModels, listModels, piModels, setKnownModels } = await import("../src/models.ts");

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
  // A "[1m]" model is 1M whatever the override (which is for models Claude Code doesn't know).
  assert.equal(agent("claude", "auto/flash[1m]", {}).window, 1_000_000);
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

test("Claude Code compacts at its autoCompactWindow: the model's own (modelSettings), else the top-level one, under the window", () => {
  setKnownModels({
    claude: claudeModels(
      {
        autoCompactWindow: 400000,
        modelSettings: { "auto/flash": { autoCompactWindow: 800000 }, "agy/tiny": { autoCompactWindow: 900000 } },
        modelPicker: { options: [{ label: "Flash", model: "auto/flash[1m]" }, { label: "Neon", model: "agy/neon" }] },
        env: { CLAUDE_CODE_MAX_CONTEXT_TOKENS: "524288" },
      },
      {},
    ),
  });
  // Its own: 800k of its 1M (the reply names it without "[1m]").
  assert.deepEqual([agent("claude", "agy/neon", { model: "auto/flash" }).window, agent("claude", "agy/neon", { model: "auto/flash" }).compactAt], [1_000_000, 800_000]);
  // The top-level one: 400k of the 512k the override gives.
  assert.deepEqual([agent("claude", "agy/neon", {}).window, agent("claude", "agy/neon", {}).compactAt], [524288, 400_000]);
  // Not under the window (900k of 512k): no separate point, the window is where it compacts.
  assert.equal(agent("claude", "agy/tiny", {}).compactAt, undefined);
  setKnownModels(undefined);
});

test("Claude Code's settings changed while Shepherd runs: its agents' meters follow at once, the others' don't move", async () => {
  const was = { dir: process.env.CLAUDE_CONFIG_DIR, shell: process.env.SHELL };
  const dir = mkdtempSync(join(process.env.ADE_TEST_TMP ?? tmpdir(), "ade-claude-"));
  // Written beside it and moved over it, as Claude Code and others do.
  const write = (text: string) => (writeFileSync(join(dir, "new"), text), renameSync(join(dir, "new"), join(dir, "settings.json")));
  const settings = (at?: number) => JSON.stringify({ env: { CLAUDE_CODE_MAX_CONTEXT_TOKENS: "1048576" }, ...(at ? { modelSettings: { "acme/opus": { autoCompactWindow: at } } } : {}) });
  process.env.CLAUDE_CONFIG_DIR = dir;
  process.env.SHELL = "/usr/bin/false"; // No other CLI is asked.
  const m: any = new AgentManager();
  const add = (id: string, provider: string) => {
    const s: any = new Session(id, provider as any, { id, address: id, cwd: "/tmp/p", state: "live", labels: {}, created_ms: 0 } as any);
    s.projector = { usage: { context: 53_800, model: "acme/opus" } };
    m.sessions.set(id, s);
    return s;
  };
  const c = add("c", "claude");
  add("x", "codex");
  const marked: string[] = [];
  m.markDirty = (id: string) => marked.push(id);
  const usage = () => [m.view(c).usage.window, m.view(c).usage.compactAt];
  try {
    write(settings());
    await listModels(true);
    assert.deepEqual(usage(), [1_048_576, undefined]);
    // Views made before the lists were read are sent again, once.
    m.followSettings();
    m.followSettings();
    assert.deepEqual(marked.splice(0), ["c"]);
    write(settings(400_000));
    m.followSettings();
    assert.deepEqual([usage(), marked], [[1_048_576, 400_000], ["c"]]);
    // The next answer to the app has it too, without waiting out the five minutes.
    assert.equal((await listModels()).claude?.compactBy?.["acme/opus"], 400_000);
    // Caught half written: as it was, then as it is.
    write('{"env":');
    m.followSettings();
    assert.deepEqual([usage(), marked.length], [[1_048_576, 400_000], 1]);
    write(settings(300_000));
    m.followSettings();
    assert.deepEqual([usage(), marked.length], [[1_048_576, 300_000], 2]);
    // Read by a listing before the pass came round: still news to the meters.
    write(settings(200_000));
    await listModels(true);
    m.followSettings();
    assert.deepEqual([usage(), marked.length], [[1_048_576, 200_000], 3]);
    // Two listings, the older one done last: the newer one's stays, and changes are still followed.
    const slow = join(dir, "slow");
    writeFileSync(slow, "#!/bin/sh\nsleep 0.4\n", { mode: 0o755 });
    process.env.SHELL = slow;
    const older = listModels(true);
    process.env.SHELL = "/usr/bin/false";
    await listModels(true);
    const newer = knownModels();
    await older;
    assert.equal(knownModels(), newer);
    write(settings(250_000));
    m.followSettings();
    assert.deepEqual([usage(), marked.length], [[1_048_576, 250_000], 4]);
    assert.equal((await listModels()).claude?.compactBy?.["acme/opus"], 250_000);
    // Lists a test sets are left alone.
    const own = { claude: claudeModels({}, {}) };
    setKnownModels(own);
    m.followSettings();
    assert.equal(knownModels()?.claude, own.claude);
  } finally {
    setKnownModels(undefined);
    for (const [k, v] of [["CLAUDE_CONFIG_DIR", was.dir], ["SHELL", was.shell]] as const) v === undefined ? delete process.env[k] : (process.env[k] = v);
  }
});

test("Claude Code's picker models are grouped by their source, as Codex's are", () => {
  const m = claudeModels({ modelPicker: { options: [
    { model: "a", label: "DeepSeek V4 Pro · routing group" },
    { model: "b", label: "Claude Opus 5.6 · Claude Code · kr-magpie" },
    { model: "c", label: "Plain" },
  ] } }, {});
  assert.deepEqual(m.models.slice(0, 3).map((x) => [x.label, x.group]), [
    ["DeepSeek V4 Pro", "routing group"],
    ["Claude Opus 5.6", "kr-magpie › Claude Code"],
    ["Plain", "Your models"],
  ]);
});
