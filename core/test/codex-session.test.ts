import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = mkdtempSync(join(tmpdir(), "ade-codex-"));
process.env.CODEX_HOME = home;
const { discoverCodexRollout } = await import("../src/codex.ts");
const { codexUserNotify } = await import("../src/providers.ts");

test("codex notify: reads the user's top-level notify, never a table's", () => {
  assert.deepEqual(codexUserNotify(`model = "x"\nnotify = ["/a b/c", "turn-ended"]\n[tui]\nnotify = ["no"]\n`), ["/a b/c", "turn-ended"]);
  assert.deepEqual(codexUserNotify(`model = "x"\n[tui]\nnotify = true\n`), []);
  assert.deepEqual(codexUserNotify(""), []);
  // Unparseable (TOML literal strings): keep the user's notify by not overriding at all.
  assert.equal(codexUserNotify(`notify = ['/bin/x']\n`), null);
  // A profile's own notify: no override at all.
  assert.equal(codexUserNotify(`notify = ["/a"]\n[profiles.work]\nnotify = ["/b"]\n`), null);
  assert.deepEqual(codexUserNotify(`notify = ["/a"]\n[profiles.work]\nmodel = "m"\n`), ["/a"]);
});

test("codex notify wrapper: marks the thread and runs the user's notify with the payload", () => {
  const dir = mkdtempSync(join(tmpdir(), "ade-notify-"));
  const script = new URL("../ext/ade-codex-notify.sh", import.meta.url).pathname;
  const out = join(dir, "out.txt");
  const payload = JSON.stringify({ type: "agent-turn-complete", "thread-id": "01a2-abc", "input-messages": ['"thread-id":"evil"'] });
  execFileSync(script, [join(dir, "t"), "/bin/sh", "-c", `printf '%s|%s' "$0" "$1" > ${out}`, "turn-ended", payload]);
  assert.deepEqual(readdirSync(join(dir, "t")), ["01a2-abc"]);
  assert.equal(readFileSync(out, "utf8"), `turn-ended|${payload}`);
  // No user notify: only marks the thread.
  execFileSync(script, [join(dir, "u"), JSON.stringify({ "thread-id": "x-1" })]);
  assert.deepEqual(readdirSync(join(dir, "u")), ["x-1"]);
});

test("codex discovery: matches the rollout holding the text ADE sent", () => {
  const d = new Date();
  const day = join(home, "sessions", String(d.getFullYear()), String(d.getMonth() + 1).padStart(2, "0"), String(d.getDate()).padStart(2, "0"));
  mkdirSync(day, { recursive: true });
  const since = Date.now() - 1000;
  const roll = (id: string, cwd: string, msg: string) =>
    writeFileSync(
      join(day, `rollout-x-${id}.jsonl`),
      [{ type: "session_meta", payload: { id, cwd } }, { type: "event_msg", payload: { type: "user_message", message: msg } }].map((o) => JSON.stringify(o)).join("\n") + "\n",
    );
  roll("11111111-1111-1111-1111-111111111111", "/w", "something else");
  roll("22222222-2222-2222-2222-222222222222", "/other", 'say "hi"\nplease');
  roll("33333333-3333-3333-3333-333333333333", "/w", 'say "hi"\nplease');
  const hit = discoverCodexRollout("/w", since, new Set(), 'say "hi"\nplease');
  assert.match(hit ?? "", /33333333/);
  assert.equal(discoverCodexRollout("/w", since, new Set(["33333333-3333-3333-3333-333333333333"]), 'say "hi"\nplease'), undefined);
  assert.match(discoverCodexRollout("/w", since, new Set()) ?? "", /11111111|33333333/);
});

test("launch options become each CLI's flags; bad models and unknown modes are dropped", async () => {
  const { launchArgs } = await import("../src/providers.ts");
  assert.deepEqual(launchArgs("claude", { model: "opus", mode: "plan" }), ["--model", "opus", "--permission-mode", "plan"]);
  assert.deepEqual(launchArgs("codex", { model: "gpt-5.5", mode: "read-only" }), ["-m", "gpt-5.5", "--sandbox", "read-only"]);
  assert.deepEqual(launchArgs("pi", { model: "anthropic/claude-sonnet-5-5:high", mode: "low" }), ["--provider", "anthropic", "--model", "claude-sonnet-5-5:high", "--thinking", "low"]);
  // A model id with slashes of its own: only the first one parts the provider.
  assert.deepEqual(launchArgs("pi", { model: "magpie/kr-magpie/deepseek/deepseek-flash" }), ["--provider", "magpie", "--model", "kr-magpie/deepseek/deepseek-flash"]);
  assert.deepEqual(launchArgs("pi", { model: "gpt-4o" }), ["--model", "gpt-4o"]);
  assert.deepEqual(launchArgs("claude", { model: "--dangerously-skip-permissions", mode: "yolo" }), []);
  assert.deepEqual(launchArgs("claude", { mode: "bypassPermissions" }), ["--permission-mode", "bypassPermissions"]);
  assert.deepEqual(launchArgs("codex", { model: "a b" }), []);
  assert.deepEqual(launchArgs("codex", { mode: "on-request" }), ["--sandbox", "workspace-write", "--ask-for-approval", "on-request"]);
  assert.deepEqual(launchArgs("codex", { mode: "untrusted" }), []);
  assert.deepEqual(launchArgs("claude", { model: "opus[1m]" }), ["--model", "opus[1m]"]);
  assert.deepEqual(launchArgs("claude", { model: "opus[2m]" }), []);
  assert.deepEqual(launchArgs("shell", { model: "x" }), []);
});
