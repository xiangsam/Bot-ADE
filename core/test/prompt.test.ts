import { test } from "node:test";
import assert from "node:assert/strict";
import { parsePrompt } from "../src/prompt.ts";

test("arrow menu (Claude trust dialog)", () => {
  const screen = ` Accessing workspace:\n\n /private/tmp/x\n\n Quick safety check: Is this a project you trust?\n\n ❯ No, exit\n   Yes, I trust this folder\n\n enter to confirm · esc to cancel\n`;
  const c = parsePrompt(screen)!;
  assert.equal(c.options.length, 2);
  assert.deepEqual(c.options[0], { label: "No, exit", keys: ["enter"], selected: true });
  assert.deepEqual(c.options[1].keys, ["down", "enter"]);
  assert.match(c.question, /trust/);
  assert.match(c.hint!, /enter to confirm/);
});

test("numbered menu with continuation lines", () => {
  const screen = `  Choose how you want to use Codex.\n\n> 1. Sign in with ChatGPT\n     Usage included with Plus\n  2. Sign in with Device Code\n     Sign in from another device\n  3. Sign in another way\n\n  Press enter to continue\n`;
  const c = parsePrompt(screen)!;
  assert.equal(c.options.length, 3);
  assert.equal(c.options[0].label, "Sign in with ChatGPT");
  assert.equal(c.options[0].detail, "Usage included with Plus");
  assert.equal(c.options[0].selected, true);
  assert.deepEqual(c.options[2].keys, ["3"]);
  assert.match(c.question, /Choose how/);
});

test("no menu", () => {
  assert.equal(parsePrompt("hello\nworld\n"), null);
});
