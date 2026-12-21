// Codex 0.179: a backtrack goes on in a new file of the same thread (`<thread>_<segment>.jsonl`,
// numbered on from where it went back to); a /review runs as a sub-agent with its own file.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  CodexProjector,
  codexIdFromPath,
  codexIsSegment,
  codexIsUserRollout,
  codexNewSegment,
  codexRolloutPath,
  codexSegmentPrefix,
  codexSegments,
} from "../src/codex.ts";

const T = "01a29795-f9ef-7753-a9a4-bb5934976d00";
const S = "01a29796-2774-7db0-9ea5-b14386db2cf1";
const R = "01a29796-5875-78b0-84d5-7bb5024665cd";

function home() {
  const dir = mkdtempSync(join(process.env.ADE_TEST_TMP ?? tmpdir(), "ade-cx-seg-"));
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  const day = join(dir, "sessions", String(now.getFullYear()), pad(now.getMonth() + 1), pad(now.getDate()));
  mkdirSync(day, { recursive: true });
  process.env.CODEX_HOME = dir;
  return day;
}
let ord = 0;
const at = (o: number, type: string, payload: unknown) => JSON.stringify({ timestamp: "2026-12-21T07:52:00.000Z", ordinal: o, type, payload });
const meta = (o: number, id: string, extra: object = {}) => at(o, "session_meta", { id, session_id: id, cwd: "/w", source: "cli", thread_source: "user", ...extra });
const user = (o: number, id: string, text: string) => at(o, "event_msg", { type: "item_completed", thread_id: T, item: { type: "UserMessage", id, content: [{ type: "text", text }] } });
const say = (o: number, id: string, text: string) => at(o, "response_item", { type: "message", role: "assistant", id, content: [{ type: "output_text", text }] });

function chat(lines: string[]) {
  const p = new CodexProjector();
  const rows = new Map<string, any>();
  for (const l of lines) for (const x of [...codexSegmentPrefix(l), l]) for (const it of p.push(x).upserts) rows.set(it.id, it);
  return [...rows.values()].filter((r) => r.kind === "user" || r.kind === "assistant").map((r) => r.text);
}

test("codex 0.179: a backtrack's new file is the same thread, read on from what it kept", () => {
  const day = home();
  const first = [meta(0, T), user(1, "u1", "ALPHA?"), say(2, "a1", "ALPHA"), user(3, "u2", "BETA?"), say(4, "a2", "BETA")];
  const a = join(day, `rollout-2026-12-21T16-51-58-${T}.jsonl`);
  writeFileSync(a, first.join("\n") + "\n");
  assert.equal(codexRolloutPath(T), a);
  // Esc Esc back to before BETA: the new file numbers on from 3.
  const b = join(day, `rollout-2026-12-21T16-52-09-${T}_${S}.jsonl`);
  const second = [meta(3, T), user(4, "u3", "GAMMA?"), say(5, "a3", "GAMMA")];
  writeFileSync(b, second.join("\n") + "\n");
  assert.equal(codexIdFromPath(b), T);
  assert.equal(codexIsSegment(b), true);
  assert.equal(codexIsSegment(a), false);
  assert.deepEqual(codexSegments(T), [a, b]);
  assert.equal(codexRolloutPath(T), b);
  assert.equal(codexNewSegment(T, a), b);
  assert.equal(codexNewSegment(T, b), undefined);
  assert.deepEqual(chat(second), ["ALPHA?", "ALPHA", "GAMMA?", "GAMMA"]);
  // The first file read alone is the thread as it was.
  assert.deepEqual(chat(first), ["ALPHA?", "ALPHA", "BETA?", "BETA"]);
});

test("codex 0.179: a /review's own rollout is not the user's thread", () => {
  const day = home();
  const r = join(day, `rollout-2026-12-21T16-52-22-${R}.jsonl`);
  writeFileSync(r, meta(0, R, { source: { subagent: "review" }, thread_source: "subagent", parent_thread_id: T }) + "\n");
  assert.equal(codexIsUserRollout(r), false);
  const u = join(day, `rollout-2026-12-21T16-51-58-${T}.jsonl`);
  writeFileSync(u, meta(0, T) + "\n");
  assert.equal(codexIsUserRollout(u), true);
});

test("codex 0.179: a review hides the reviewer's instructions and shows its findings once", () => {
  const p = new CodexProjector();
  const ev = (thread: string, item: unknown) => at(ord++, "event_msg", { type: "item_completed", thread_id: thread, item });
  p.push(at(ord++, "event_msg", { type: "task_started" }));
  const rows: any[] = [];
  const push = (l: string) => rows.push(...p.push(l).upserts);
  push(ev(T, { type: "EnteredReviewMode", id: "r1", target: { type: "uncommittedChanges" } }));
  push(ev(R, { type: "UserMessage", id: "ru", content: [{ type: "text", text: "Review the current code changes" }] }));
  push(ev(T, { type: "ExitedReviewMode", id: "r2", review_output: { findings: [{ title: "Wrong sign", body: "a - b", priority: 1 }], overall_correctness: "patch is incorrect", overall_explanation: "One bug." } }));
  push(say(ord++, "m1", "One bug.\n\nReview comment:\n- [P1] Wrong sign"));
  assert.deepEqual(
    rows.map((r) => [r.kind, r.text?.split("\n")[0]]),
    [
      ["system", "Code review started"],
      ["system", "Code review finished"],
      ["assistant", "**Patch is incorrect.** One bug."],
    ],
  );
  // The next reply is shown as ever.
  assert.equal((p.push(say(ord++, "m2", "Fixed.")).upserts[0] as any).text, "Fixed.");
});

test("codex 0.179: the turn-end notice of a /review's thread doesn't move the agent off its own", async () => {
  const day = home();
  process.env.ADE_HOME = mkdtempSync(join(process.env.ADE_TEST_TMP ?? tmpdir(), "ade-cx-notify-"));
  const { AgentManager, Session } = await import("../src/agents.ts");
  const { codexNotifyDir } = await import("../src/providers.ts");
  writeFileSync(join(day, `rollout-2026-12-21T16-51-58-${T}.jsonl`), meta(0, T) + "\n");
  writeFileSync(join(day, `rollout-2026-12-21T16-52-22-${R}.jsonl`), meta(0, R, { source: { subagent: "review" }, thread_source: "subagent" }) + "\n");
  const mgr = new AgentManager();
  const s = new Session("cx", "codex", { id: "t", address: "t", cwd: "/w", state: "live", labels: {} } as any);
  s.sessionId = T;
  (mgr as any).sessions.set("cx", s);
  const dir = codexNotifyDir("cx");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, T), "");
  await new Promise((r) => setTimeout(r, 20));
  writeFileSync(join(dir, R), "");
  assert.equal((mgr as any).readCodexNotify(s), false);
  assert.equal(s.sessionId, T);
});
