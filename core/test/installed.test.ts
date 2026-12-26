import { test } from "node:test";
import assert from "node:assert/strict";
import { parseInstalled, parseVersion } from "../src/installed.ts";

test("versions from each CLI's --version line", () => {
  assert.equal(parseVersion("2.1.351 (Claude Code)"), "2.1.351");
  assert.equal(parseVersion("codex-cli 0.174.0"), "0.174.0");
  assert.equal(parseVersion("1.5.2"), "1.5.2");
  assert.equal(parseVersion("1.6.4"), "1.6.4");
  assert.equal(parseVersion(""), undefined);
});

test("installed CLIs: shell noise ignored, missing ones without a path", () => {
  const out = "Last login: today\ncodex\t\t\nclaude\t/Users/x/.local/bin/claude\t2.1.351 (Claude Code)\npi\t/opt/bin/pi\t\nzsh: junk\nade-cli-check-done\n";
  assert.deepEqual(parseInstalled(out), [
    { id: "claude", path: "/Users/x/.local/bin/claude", version: "2.1.351" },
    { id: "codex" },
    { id: "pi", path: "/opt/bin/pi", version: undefined },
    { id: "agy" },
  ]);
});

test("a CLI that is an alias counts as installed", () => {
  const [claude] = parseInstalled("claude\talias claude='~/bin/claude --x'\t2.1.351 (Claude Code)\nade-cli-check-done\n")!;
  assert.equal(claude.version, "2.1.351");
  assert.ok(claude.path);
});

test("a check that didn't finish is unknown, not 'all missing'", () => {
  assert.equal(parseInstalled(""), null);
  assert.equal(parseInstalled("claude\t/x/claude\t2.1.351\n"), null);
});
