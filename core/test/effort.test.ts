import { test } from "node:test";
import assert from "node:assert/strict";
import { activityOnScreen, codexGoalOnScreen, codexPlanOnScreen, effortOnScreen, effortReplyOnScreen, launchArgs, modeOnScreen, MODES, EFFORTS } from "../src/providers.ts";
import { codexEfforts, codexModels } from "../src/models.ts";
import { ClaudeProjector } from "../src/claude.ts";
import { CodexProjector } from "../src/codex.ts";
import { dispatchOptions } from "../src/bot.ts";
import { toRequest } from "../src/cli.ts";
import { goalText } from "../src/agents.ts";

const j = (o: unknown) => JSON.stringify(o);
const box = "────\n❯ \n────\n";

test("effort and fast on the command line", () => {
  assert.deepEqual(launchArgs("claude", { effort: "high" }), ["--effort", "high"]);
  assert.deepEqual(launchArgs("claude", { effort: "max", fast: true }), ["--effort", "max"]);
  assert.deepEqual(launchArgs("codex", { effort: "persistent" }), ["-c", 'model_reasoning_effort="persistent"']);
  assert.deepEqual(launchArgs("codex", { model: "m1", effort: "low", fast: true }), ["-m", "m1", "-c", 'model_reasoning_effort="low"', "-c", 'service_tier="fast"']);
  // Not a level: left out. Claude has only its five; Pi's thinking is its mode.
  assert.deepEqual(launchArgs("codex", { effort: 'high" -c x="1' }), []);
  assert.deepEqual(launchArgs("codex", { effort: "HIGH" }), []);
  assert.deepEqual(launchArgs("claude", { effort: "persistent" }), []);
  assert.deepEqual(launchArgs("pi", { effort: "high", fast: true }), []);
  assert.deepEqual(launchArgs("shell", { effort: "high" }), []);
});

test("Codex's access modes and Pi's thinking levels", () => {
  assert.deepEqual(MODES.codex!.options.map((o) => [o.id, o.label]), [
    ["read-only", "Read Only"],
    ["on-request", "Ask for approval"],
    ["approve-for-me", "Approve for me"],
    ["full-access", "Full Access"],
  ]);
  assert.deepEqual(launchArgs("codex", { mode: "approve-for-me" }), ["--approve-for-me"]);
  assert.deepEqual(launchArgs("codex", { mode: "full-access" }), ["--sandbox", "danger-full-access", "--ask-for-approval", "never"]);
  assert.deepEqual(MODES.pi!.options.map((o) => o.label), ["Thinking off", "Minimal", "Low", "Medium", "High", "Xhigh", "Max"]);
  assert.deepEqual(launchArgs("pi", { mode: "max" }), ["--thinking", "max"]);
  assert.deepEqual(EFFORTS.claude.map((e) => e.label), ["Low", "Medium", "High", "Xhigh", "Max"]);
});

test("Pi's status line can say max", () => {
  assert.equal(modeOnScreen("pi", box + " ⬢ Model X · Provider · ◉ max | 📁 /tmp/x | 1% used"), "Max");
  assert.equal(modeOnScreen("pi", box + " ⬢ Model X · Provider · ○ off | 📁 /tmp/x"), "Thinking off");
});

test("Claude Code's effort: its indicator, else its banner", () => {
  const ind = (s: string) => `${box.slice(0, 0)}hello\n${" ".repeat(60)}${s}\n${box}  ? for shortcuts`;
  assert.equal(effortOnScreen("claude", ind("○ low · /effort")), "low");
  assert.equal(effortOnScreen("claude", ind("◐ medium · /effort")), "medium");
  assert.equal(effortOnScreen("claude", ind("● high · /effort · ◎ /goal active (1s)")), "high");
  assert.equal(effortOnScreen("claude", ind("◉ xhigh · /effort")), "xhigh");
  assert.equal(effortOnScreen("claude", ind("◈ max · /effort")), "max");
  const banner = " ▐▛███▜▌   Claude Code v2\n▝▜█████▛▘  Model X with medium effort · API Usage Billing\n  ▘▘ ▝▝    /tmp/x\n" + box;
  assert.equal(effortOnScreen("claude", banner), "medium");
  // The indicator wins over the banner; a reply far down saying it is no banner.
  assert.equal(effortOnScreen("claude", banner.replace(box, "") + "  ◈ max · /effort\n" + box), "max");
  assert.equal(effortOnScreen("claude", "\n".repeat(20) + "⏺ I ran it with high effort.\n" + box), undefined);
});

test("Codex's effort from its status line", () => {
  const s = (line: string) => `› \n\n  ${line}`;
  assert.equal(effortOnScreen("codex", s("Model X · Acme · kr-x high · /tmp/x")), "high");
  assert.equal(effortOnScreen("codex", s("Model X persistent flex · ~/work/my app")), "persistent");
  // A provider's name where the effort would be isn't one.
  assert.equal(effortOnScreen("codex", s("Model X · acme · /tmp/x")), undefined);
  assert.equal(effortOnScreen("codex", s("Model X · acme · /tmp/x"), ["acme"]), "acme");
  assert.equal(effortOnScreen("pi", s("Model X high · /tmp/x")), undefined);
});

test("Codex's footer: Plan mode and the goal", () => {
  assert.equal(codexPlanOnScreen("• Model changed to m1 medium for Plan mode.\n› \n  Plan mode (⇧tab to cycle)"), true);
  assert.equal(codexPlanOnScreen("› \n  Model X high · /tmp/x"), false);
  assert.equal(codexPlanOnScreen("  1. Yes\n  2. No\n  Press enter to confirm"), undefined);
  // A card over the footer, with the user's own messages (›) in the history above: not "Plan off".
  assert.equal(codexPlanOnScreen(["› fix the parser", "• Done.", "", "› run the tests", "• Running…", "", "  Allow command?", "  1. Yes", "  2. No", "", "  Press enter to confirm"].join("\n")), undefined);
  assert.equal(codexGoalOnScreen("› \n  Model X high · /tmp/x        Pursuing goal (12s)"), "active");
  assert.equal(codexGoalOnScreen("› \n  Goal paused (/goal resume)"), "paused");
  assert.equal(codexGoalOnScreen("› \n  Goal achieved (9s)"), "achieved");
  assert.equal(codexGoalOnScreen("› \n  Model X high · /tmp/x"), undefined);
});

// Lines shaped like Claude Code's own records for /goal.
const goalSet = (c: string) => [
  j({ type: "attachment", uuid: "g1", parentUuid: null, attachment: { type: "goal_status", met: false, sentinel: true, condition: c } }),
  j({ type: "user", uuid: "g2", parentUuid: "g1", message: { role: "user", content: `<command-name>/goal</command-name>\n<command-message>goal</command-message>\n<command-args>${c}</command-args>` } }),
  j({ type: "user", uuid: "g3", parentUuid: "g2", message: { role: "user", content: `<local-command-stdout>Goal set: ${c}</local-command-stdout>` } }),
  j({ type: "user", uuid: "g4", parentUuid: "g3", isMeta: true, message: { role: "user", content: `A session-scoped Stop hook is now active with condition: "${c}".` } }),
];

test("Claude Code: a goal set, then achieved, shows until the next message", () => {
  const p = new ClaudeProjector();
  const shown = goalSet("the tests pass").flatMap((l) => p.push(l).upserts);
  assert.deepEqual(p.goal, { text: "the tests pass", status: "active" });
  // The command shows as a command; the Stop hook's note is no user bubble.
  assert.deepEqual(shown.map((u) => u.kind), ["command", "command"]);
  p.push(j({ type: "attachment", uuid: "g5", parentUuid: "g4", attachment: { type: "goal_status", met: true, condition: "the tests pass", reason: "They pass.", iterations: 1, durationMs: 14000, tokens: 400 } }));
  p.push(j({ type: "system", subtype: "stop_hook_summary", uuid: "g6", parentUuid: "g5" }));
  assert.deepEqual(p.goal, { text: "the tests pass", status: "achieved" });
  p.push(j({ type: "user", uuid: "u9", parentUuid: "g6", message: { role: "user", content: "next thing" } }));
  assert.equal(p.goal, undefined);
});

test("Claude Code: a goal set, then cleared", () => {
  const p = new ClaudeProjector();
  for (const l of goalSet("done.txt exists")) p.push(l);
  p.push(j({ type: "attachment", uuid: "c1", parentUuid: "g4", attachment: { type: "goal_status", met: true, sentinel: true, condition: "done.txt exists" } }));
  p.push(j({ type: "system", subtype: "local_command", uuid: "c2", parentUuid: "c1", content: "<command-name>/goal</command-name>\n<command-args>clear</command-args>" }));
  p.push(j({ type: "system", subtype: "local_command", uuid: "c3", parentUuid: "c2", content: "<local-command-stdout>Goal cleared: done.txt exists</local-command-stdout>" }));
  assert.equal(p.goal, undefined);
});

test("Codex: the goal from its rollout", () => {
  const p = new CodexProjector();
  const ev = (status: string) => j({ type: "event_msg", payload: { type: "thread_goal_updated", threadId: "t1", goal: { threadId: "t1", objective: "done.txt exists", status } } });
  p.push(ev("active"));
  assert.deepEqual(p.goal, { text: "done.txt exists", status: "active" });
  p.push(ev("paused"));
  assert.equal(p.goal?.status, "paused");
  p.push(ev("active"));
  p.push(j({ type: "response_item", payload: { type: "function_call", name: "update_goal", arguments: '{"status": "complete"}', call_id: "c1" } }));
  p.push(j({ type: "response_item", payload: { type: "function_call_output", call_id: "c1", output: j({ goal: { threadId: "t1", objective: "done.txt exists", status: "complete" } }) } }));
  assert.deepEqual(p.goal, { text: "done.txt exists", status: "achieved" });
  p.push(j({ type: "event_msg", payload: { type: "item_completed", item: { type: "UserMessage", id: "u1", content: [{ type: "text", text: "thanks" }] } } }));
  assert.equal(p.goal, undefined);
  p.push(ev("active"));
  const clear = '<codex_internal_context source="user_goal">\nUser cleared the goal.\n</codex_internal_context>';
  const r = p.push(j({ type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: clear }] } }));
  assert.equal(p.goal, undefined);
  assert.equal(r.upserts.length, 0);
});

test("a goal's text is one line, and not too long", () => {
  assert.equal(goalText("  the tests\n  pass\t"), "the tests pass");
  assert.throws(() => goalText(" \n "), /done/);
  assert.throws(() => goalText("x".repeat(4001)), /4,000/);
  assert.equal(goalText("x".repeat(4000)).length, 4000);
  // /goal's own words would run as its commands, not set a goal.
  for (const w of ["clear", " Pause ", "resume", "edit"]) assert.throws(() => goalText(w), /own commands/);
  assert.equal(goalText("clear the cache"), "clear the cache");
});

test("Codex models: their efforts and fast tier from the catalog", () => {
  const json = j({
    models: [
      { slug: "m1", display_name: "M1", visibility: "list", priority: 1, supported_reasoning_levels: [{ effort: "none" }, { effort: "low" }, { effort: "persistent", description: "Long tasks" }], default_reasoning_level: "low", service_tiers: [] },
      { slug: "m2", display_name: "M2", visibility: "list", priority: 2, supported_reasoning_levels: ["low", "high", "Bad Level"], service_tiers: ["priority"] },
      { slug: "m3", display_name: "M3", visibility: "list", priority: 3, service_tiers: [{ id: "fast" }] },
    ],
  });
  const r = codexModels(json, 'model = "m1"\n');
  assert.deepEqual(r.models[0], { id: "m1", label: "M1", group: undefined, efforts: ["none", "low", "persistent"], defaultEffort: "low" });
  assert.deepEqual(r.models[1], { id: "m2", label: "M2", group: undefined, efforts: ["low", "high"], fast: true });
  assert.deepEqual(r.models[2], { id: "m3", label: "M3", group: undefined, fast: true });
  // Offered: the model's own levels; its default model's when none is chosen; else the general list.
  assert.deepEqual(codexEfforts(r, "m2"), ["low", "high"]);
  assert.deepEqual(codexEfforts(r), ["none", "low", "persistent"]);
  assert.ok(codexEfforts(r, "m3").includes("persistent") && codexEfforts(r, "m3").includes("xhigh"));
  assert.deepEqual(codexEfforts(undefined), ["minimal", "low", "medium", "high", "xhigh"]);
});

test("the bot's ade dispatch picks no mode, effort or fast tier", () => {
  const req = toRequest(["dispatch", "--repo", "/tmp/x", "--provider", "codex", "--mode", "full-access", "--effort", "max", "--fast", "do", "it"], {});
  for (const k of ["mode", "effort", "fast"]) assert.equal(k in req.p, false);
  const o = dispatchOptions({ ...req.p, mode: "full-access", effort: "max", fast: true }, "/tmp/x", "bot1");
  for (const k of ["mode", "effort", "fast"]) assert.equal(k in o, false);
  assert.equal(o.provider, "codex");
  assert.equal(o.dispatcher, "bot1");
});

test("activityOnScreen: Claude Code's spinner word and Codex's reasoning heading, nothing once done", () => {
  const rule = "─".repeat(40);
  const claude = (line: string) => ["❯ Think it through", line, rule, "❯ ", rule, "  ⏵⏵ bypass permissions on · esc to interrupt"].join("\n");
  assert.equal(activityOnScreen("claude", claude("✻ Unraveling…")), "Unraveling…");
  assert.equal(activityOnScreen("claude", claude("✽ Pondering… (esc to interrupt · 5s · ↓ 120 tokens)")), "Pondering…");
  assert.equal(activityOnScreen("claude", claude("✻ Worked for 7s · done 3:17 PM")), undefined);
  assert.equal(activityOnScreen("claude", claude("⏺ 927")), undefined);
  const codex = (line: string) => ["› Fix it", "", line, "", "› ", "  gpt-5.5 high · ~/app"].join("\n");
  assert.equal(activityOnScreen("codex", codex("• Planning the parser fix (12s • esc to interrupt)")), "Planning the parser fix");
  assert.equal(activityOnScreen("codex", codex("◦ Working (1m 05s • esc to interrupt)")), "Working");
  assert.equal(activityOnScreen("codex", codex("• Ran npm test")), undefined);
});

test("effortOnScreen: the start banner's level counts only until the effort has changed", () => {
  const screen = ["Claude Code v2", "Opus 5.5 with max effort", "", "❯ hi", "", "─".repeat(20), "❯ "].join("\n");
  assert.equal(effortOnScreen("claude", screen), "max");
  assert.equal(effortOnScreen("claude", screen, [], false), undefined);
  assert.equal(effortOnScreen("claude", screen + "\n  ● high · /effort", [], false), "high");
});

test("activityOnScreen: Pi's newest streamed line above its spinner, not the user's own message", () => {
  const sent = "Think carefully step by step: how many ways can 12 be written?";
  const pi = (above: string[]) => [" " + sent, ...above, " ⣻ Working... (Escape to interrupt)", " ❯", " ⬢ DeepSeek · ◒ high"].join("\n");
  assert.equal(activityOnScreen("pi", pi([" We need the count."]), sent), "We need the count.");
  assert.equal(activityOnScreen("pi", pi([]), sent), undefined);
  assert.equal(activityOnScreen("pi", [" " + sent, " 927", " ❯"].join("\n"), sent), undefined);
});

test("effortReplyOnScreen: only the reply to the /effort just typed, not an earlier one still on screen", () => {
  const earlier = ["❯ /effort max", "  ⎿  Set effort level to max (this session only): Maximum capability", "", "⏺ ok"];
  // Typed, not answered yet: the old max reply above doesn't count.
  assert.equal(effortReplyOnScreen([...earlier, "❯ /effort high"].join("\n"), "high"), undefined);
  assert.equal(effortReplyOnScreen([...earlier, "❯ /effort high", "  ⎿  Set effort level to high"].join("\n"), "high"), "high");
  // An older /effort high, then a max after it, then this one: this one's reply.
  const older = ["❯ /effort high", "  ⎿  Set effort level to high", ...earlier];
  assert.equal(effortReplyOnScreen([...older, "❯ /effort high", "  ⎿  Set effort level to high"].join("\n"), "high"), "high");
  // The newest /effort is max: a high above it isn't this one's.
  assert.equal(effortReplyOnScreen([...older].join("\n"), "high"), undefined);
  // Max, High, then Max again, not drawn yet: the first Max's reply doesn't count.
  assert.equal(effortReplyOnScreen([...earlier, "❯ /effort high", "  ⎿  Set effort level to high"].join("\n"), "max"), undefined);
  // Its own line not drawn yet: nothing, not the last change's reply.
  assert.equal(effortReplyOnScreen("❯ /effort max\n  ⎿  Set effort level to max", "high"), undefined);
});
