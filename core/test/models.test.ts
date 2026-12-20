import { test } from "node:test";
import assert from "node:assert/strict";
import { claudeModels, codexModels, piModels, tokensOf } from "../src/models.ts";

test("Claude Code: the user's model picker first, then its aliases, and its default", () => {
  const r = claudeModels({
    model: "opus[1m]",
    modelPicker: { options: [{ label: "Fast one", model: "acme/fast[1m]" }, { model: "acme/plain" }, { model: "opus" }, {}] },
  });
  assert.equal(r.default, "opus[1m]");
  assert.deepEqual(r.models.map((m) => m.id), ["acme/fast[1m]", "acme/plain", "opus", "sonnet", "haiku"]);
  assert.equal(r.models[0]!.label, "Fast one");
  assert.equal(r.models[1]!.label, "acme/plain");
  assert.equal(r.models[2]!.group, "Claude");
  assert.deepEqual(claudeModels(null).models.length, 3);
});

test("Codex: listed models by priority, hidden ones left out, its top-level default", () => {
  const json = JSON.stringify({
    models: [
      { slug: "b", display_name: "Model B · Acme", visibility: "list", priority: 2 },
      { slug: "hidden", display_name: "H", visibility: "hide", priority: 0 },
      { slug: "a", display_name: "Model A", visibility: "list", priority: 1 },
    ],
  });
  const r = codexModels(json, 'model = "a"\n[profiles.x]\nmodel = "b"\n');
  assert.deepEqual(r.models, [{ id: "a", label: "Model A", group: undefined }, { id: "b", label: "Model B", group: "Acme" }]);
  assert.equal(r.default, "a");
  assert.deepEqual(codexModels("not json", "").models, []);
  assert.equal(codexModels("[]", "[profiles.x]\nmodel = \"b\"\n").default, undefined);
});

test("Pi: provider/model ids from its table, grouped by provider", () => {
  const table = "provider  model        context  max-out\nanthropic claude-x     1M       128K\nmagpie    kr/deep/flash 200K  64K\nother     no-window    -        8K\n\n";
  const r = piModels(table, { defaultProvider: "magpie", defaultModel: "kr/deep/flash" });
  assert.deepEqual(r.models, [
    { id: "anthropic/claude-x", label: "claude-x", group: "anthropic", window: 1_000_000 },
    { id: "magpie/kr/deep/flash", label: "kr/deep/flash", group: "magpie", window: 200_000 },
    { id: "other/no-window", label: "no-window", group: "other" },
  ]);
  assert.equal(r.default, "magpie/kr/deep/flash");
});

test("context windows: Claude Code's [1m] models, its aliases' targets and its override; Codex's catalog", () => {
  const r = claudeModels(
    { modelPicker: { options: [{ model: "acme/fast[1m]" }, { model: "acme/plain" }] }, env: { ANTHROPIC_DEFAULT_OPUS_MODEL: "acme/big[1m]", CLAUDE_CODE_MAX_CONTEXT_TOKENS: "524288" } },
    {},
  );
  assert.deepEqual(r.models.map((m) => m.window), [1_000_000, undefined, 1_000_000, undefined, undefined]);
  assert.equal(r.maxContext, 524288);
  assert.deepEqual(r.aliases, { opus: "acme/big[1m]" });
  // The environment Claude Code inherits counts too; its settings' env wins.
  assert.equal(claudeModels({}, { CLAUDE_CODE_MAX_CONTEXT_TOKENS: "300000" }).maxContext, 300000);
  assert.equal(claudeModels({}, { CLAUDE_CODE_MAX_CONTEXT_TOKENS: "nope" }).maxContext, undefined);
  const c = codexModels(JSON.stringify([{ slug: "a", display_name: "A", context_window: 1_000_000, effective_context_window_percent: 95 }, { slug: "b", display_name: "B" }]), "");
  assert.deepEqual(c.models.map((m) => m.window), [950_000, undefined]);
  assert.deepEqual(["1M", "200K", "128000", "1.5m", "-", ""].map(tokensOf), [1_000_000, 200_000, 128_000, 1_500_000, undefined, undefined]);
});
