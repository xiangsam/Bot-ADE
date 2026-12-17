import { test } from "node:test";
import assert from "node:assert/strict";
import { claudeModels, codexModels, piModels } from "../src/models.ts";

test("Claude Code: its aliases, then the user's model picker, and its default", () => {
  const r = claudeModels({
    model: "opus[1m]",
    modelPicker: { options: [{ label: "Fast one", model: "acme/fast[1m]" }, { model: "acme/plain" }, { model: "opus" }, {}] },
  });
  assert.equal(r.default, "opus[1m]");
  assert.deepEqual(r.models.map((m) => m.id), ["opus", "sonnet", "haiku", "acme/fast[1m]", "acme/plain"]);
  assert.equal(r.models[3]!.label, "Fast one");
  assert.equal(r.models[4]!.label, "acme/plain");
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
  const table = "provider  model        context\nanthropic claude-x     1M\nmagpie    kr/deep/flash 1M\n\n";
  const r = piModels(table, { defaultProvider: "magpie", defaultModel: "kr/deep/flash" });
  assert.deepEqual(r.models, [
    { id: "anthropic/claude-x", label: "claude-x", group: "anthropic" },
    { id: "magpie/kr/deep/flash", label: "kr/deep/flash", group: "magpie" },
  ]);
  assert.equal(r.default, "magpie/kr/deep/flash");
});
