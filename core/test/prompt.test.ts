import { test } from "node:test";
import assert from "node:assert/strict";
import { parsePrompt } from "../src/prompt.ts";
import { readFileSync } from "node:fs";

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

test("codex approval: question keeps its reason and command, one line each", async () => {
  const { readFileSync } = await import("node:fs");
  const c = parsePrompt(readFileSync(new URL("./fixtures/codex-approval.txt", import.meta.url), "utf8"))!;
  assert.deepEqual(c.question.split("\n\n"), [
    "Would you like to run the following command?",
    "Environment: local",
    "Reason: Allow creating the ~/ade-approval-probe directory outside the workspace?",
    "$ mkdir -p ~/ade-approval-probe",
  ]);
  assert.deepEqual(c.options.map((o) => o.keys), [["1"], ["2"], ["3"]]);
  assert.equal(c.options[0].selected, true);
  assert.match(c.hint ?? "", /enter to confirm/);
});

test("approval with a long wrapped command keeps its title and the command's own lines", () => {
  const cmd = Array.from({ length: 9 }, (_, i) => (i === 0 ? "  $ cat <<'EOF' > notes.txt" : `  line ${i}`));
  const screen = ["  Would you like to run the following command?", "", "  Reason: write notes", "", ...cmd, "", "› 1. Yes, proceed (y)", "  2. No (esc)", "", "  Press enter to confirm or esc to cancel"].join("\n");
  const c = parsePrompt(screen)!;
  const paras = c.question.split("\n\n");
  assert.equal(paras[0], "Would you like to run the following command?");
  assert.equal(paras[2].split("\n").length, 9);
  assert.ok(paras[2].startsWith("$ cat <<'EOF'"));
});

test("approval command keeps its own indentation", () => {
  const screen = ["  Would you like to run the following command?", "", "  $ if true; then", "      echo hi", "    fi", "", "› 1. Yes, proceed (y)", "  2. No (esc)"].join("\n");
  assert.equal(parsePrompt(screen)!.question.split("\n\n")[1], "$ if true; then\n    echo hi\n  fi");
});

test("approval command paragraph always starts with its $ line, even if a wrap is shallower", () => {
  const screen = ["  Run this?", "", "    $ echo a \\", "  b", "", "› 1. Yes (y)", "  2. No (esc)"].join("\n");
  assert.equal(parsePrompt(screen)!.question.split("\n\n")[1], "$ echo a \\\nb");
});

test("multi-select question (Claude Code AskUserQuestion): checkboxes and a Submit row", () => {
  const screen = `──────\n  Ask · Fruit\n\n  Which fruits?\n  ❯ 1. [ ] Apple\n           Crisp and sweet\n    2. [✔] Banana\n           Soft and creamy\n    3. [ ] Cherry\n           Small and tart\n    4. [ ] Type something else\n       Submit\n\n  ↑/↓ to navigate · space to toggle · esc to cancel\n`;
  const c = parsePrompt(screen)!;
  assert.equal(c.question, "Which fruits?");
  assert.deepEqual(
    c.options.map((o) => [o.label, o.checked, o.keys[0]]),
    [["Apple", false, "1"], ["Banana", true, "2"], ["Cherry", false, "3"], ["Type something else", false, "4"]],
  );
  assert.equal(c.options[0].detail, "Crisp and sweet");
  assert.equal(c.options[3].detail, undefined);
  assert.deepEqual(c.submit, { label: "Submit", keys: ["down", "down", "down", "down", "enter"] });
  // The cursor on the Next row (before another question): Enter alone.
  const next = parsePrompt(`  Which pets?\n    1. [✔] Cat\n           Independent\n    2. [ ] Dog\n    3. [ ] Type something else\n  ❯    Next\n\n  ↑/↓ to navigate · enter to confirm · esc to cancel\n`)!;
  assert.deepEqual(next.submit, { label: "Next", keys: ["enter"] });
  assert.equal(next.options.length, 3);
  // A plain numbered menu has no submit row.
  assert.equal(parsePrompt(`  Pick a color?\n  ❯ 1. Red\n    2. Blue\n`)!.submit, undefined);
});

test("Claude Code's rewind confirmation: the question starts under the dialog's top border", () => {
  const screen = [
    "✻ Worked for 1s · done 1:03 PM",
    "",
    "❯ Reply with just: BETA",
    "",
    "⏺ BETA",
    "",
    "▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔",
    "  Rewind",
    "",
    "  Restore to the point before you sent this message:",
    "  │ Reply with just: ALPHA",
    "  │ (1m ago)",
    "",
    "  The conversation goes back to before this message.",
    "  The code will be unchanged.",
    "",
    "  ❯ 1. Restore conversation",
    "    2. Summarize from here",
    "    3. Summarize up to here",
    "    4. Never mind",
    "",
    "  enter to confirm · esc to go back",
  ].join("\n");
  const c = parsePrompt(screen)!;
  assert.match(c.question, /^Restore to the point before you sent this message: Reply with just: ALPHA/);
  assert.doesNotMatch(c.question, /Worked for|BETA|Rewind/);
  assert.deepEqual(c.options.map((o) => o.label), ["Restore conversation", "Summarize from here", "Summarize up to here", "Never mind"]);
});

test("Claude Code's \"Type something else\" row takes a typed answer", () => {
  const screen = [
    "  Ask · Colour",
    "",
    "  Pick a colour",
    "  ❯ 1. Red",
    "       Red",
    "    2. Blue",
    "       Blue",
    "    3. Type something else",
    "",
    "  ↑/↓ to navigate · enter to select · esc to cancel",
  ].join("\n");
  const card = parsePrompt(screen)!;
  assert.equal(card.question, "Pick a colour");
  assert.deepEqual(
    card.options.map((o) => [o.label, o.keys, !!o.input]),
    [["Red", ["1"], false], ["Blue", ["2"], false], ["Type something else", ["3"], true]],
  );
});

test("Pi's ask_user_question plugin: its question without the header chip, numbered options, a typed-answer row", () => {
  const screen = readFileSync(new URL("./fixtures/pi-ask-user-question.txt", import.meta.url), "utf8");
  const card = parsePrompt(screen)!;
  assert.equal(card.question, "Pick a colour");
  assert.deepEqual(
    card.options.map((o) => [o.label, o.keys[0], !!o.input, !!o.selected]),
    [["Red", "1", false, true], ["Blue", "2", false, false], ["Green", "3", false, false], ["Type something.", "4", true, false]],
  );
});

test("Pi's ask_user_question plugin: the page that sends several answers takes arrows and Return, not its numbers", () => {
  const screen = readFileSync(new URL("./fixtures/pi-ask-review.txt", import.meta.url), "utf8");
  const card = parsePrompt(screen)!;
  assert.equal(card.question, "Ready to submit your answers?");
  assert.deepEqual(card.options.map((o) => [o.label, o.keys]), [["Submit answers", ["enter"]], ["Cancel", ["down", "enter"]]]);
  // The cursor moved to Cancel in the terminal.
  const moved = parsePrompt(screen.replace("❯ 1. Submit", "  1. Submit").replace("  2. Cancel", "❯ 2. Cancel"))!;
  assert.deepEqual(moved.options.map((o) => o.keys), [["up", "enter"], ["enter"]]);
  // Claude Code's own such page answers to its numbers, as before.
  const claude = parsePrompt("  Review your answers\n\n  Ready to submit your answers?\n\n  ❯ 1. Submit answers\n    2. Cancel\n\n  ↑/↓ to navigate · enter to select · esc to cancel\n")!;
  assert.deepEqual(claude.options.map((o) => o.keys), [["1"], ["2"]]);
});

test("Codex's \"Enable full access?\" over the chat, its composer still below, is a card", () => {
  const screen = "\n\u2022 OK\n\n  Worked for 1s \u2022 9:00 AM\n\n\n                          Enable full access?\n                          When Codex runs with full access, it can edit any file on your\n                          computer and run commands with network, without your approval.\n                          Exercise caution when enabling full access. This significantly\n                          increases the risk of data loss, leaks, or unexpected behavior.\n\n\n                        \u203a 1. Yes, continue anyway  Apply full access for this session\n                          2. Cancel                Go back without enabling full access\n\n                          enter select \u00b7 esc back\n\n\n\n\n\n\n\n\n\n\u203a Ask Codex to do anything\n\n  gpt-5 medium \u00b7 /w/app \u00b7 Reply with just OK\n\n";
  const card = parsePrompt(screen)!;
  assert.match(card.question, /^Enable full access\? When Codex runs with full access/);
  assert.deepEqual(card.options.map((o) => [o.label.split(/\s{2,}/)[0], o.keys[0], !!o.selected]), [["Yes, continue anyway", "1", true], ["Cancel", "2", false]]);
  assert.equal(card.hint, "enter select · esc back");
});

test("Codex's chat with a sent message (\"› …\" and its wrapped lines) above its composer is no card", () => {
  const screen = [
    "  >_ OpenAI Codex (v0.179.0)",
    "     /w/app",
    "",
    "› Spawn exactly one sub-agent with your agent-spawning tool. Its task: run the shell command sleep 40",
    "  and reply with the output. Then wait for it with your wait tool and tell me what it said. Do not do the",
    "  task yourself.",
    "",
    "• Started `/root/sleeper`",
    "    ▸ • Waiting",
    "",
    "› Ask Codex to do anything",
    "",
    "  gpt-5 medium · /w/app · Main [default]",
    "  ← for agents · ? for shortcuts",
  ].join("\n");
  assert.equal(parsePrompt(screen), null);
});

test("a swarm's posts on screen aren't a menu", () => {
  assert.equal(parsePrompt("Fix sum.js.\n\n❯ <shepherd-swarm kind=\"posts\">\n  [#4 @you] Return null.\n  </shepherd-swarm>\n"), null);
});
