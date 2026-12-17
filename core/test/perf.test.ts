// Long sessions and many agents: a chat opens on its latest items, transcripts are read in pieces,
// archive search keeps a bounded cache, and git work waits for a free slot.
import { test } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = mkdtempSync(join(tmpdir(), "ade-perf-home-"));
process.env.ADE_HOME = home;
const { AgentManager, CHAT_WINDOW, Session, slots } = await import("../src/agents.ts");
const { JsonlTail } = await import("../src/tail.ts");

const user = (i: number) => ({ id: `u${i}`, kind: "user" as const, text: `message ${i}` });
const reply = (i: number) => ({ id: `a${i}`, kind: "assistant" as const, text: `reply ${i}` });

function managerWith(n: number) {
  const mgr = new AgentManager();
  const s = new Session("x", "claude", { id: "t", state: "live", labels: {} } as any);
  for (let i = 0; i < n; i++) s.upsert(i % 2 ? reply(i) : user(i));
  (mgr as any).sessions.set("x", s);
  return { mgr, s };
}

test("a long chat opens on its latest items; earlier ones come a page at a time; all of it for a copy", () => {
  const { mgr } = managerWith(1000);
  const w = (mgr as any).chatWindow((mgr as any).sessions.get("x"));
  assert.equal(w.items.length, CHAT_WINDOW);
  assert.equal(w.more, 1000 - CHAT_WINDOW);
  assert.equal(w.items[0].id, `u${1000 - CHAT_WINDOW}`);
  const p = mgr.chatPage("x");
  assert.equal(p.items.length, CHAT_WINDOW);
  assert.equal(p.items.at(-1)!.id, `a${1000 - CHAT_WINDOW - 1}`);
  assert.equal(p.more, 1000 - 2 * CHAT_WINDOW);
  const rest = mgr.chatPage("x", 0);
  assert.equal(rest.items.length, 1000 - 2 * CHAT_WINDOW);
  assert.equal(rest.more, 0);
  assert.deepEqual(mgr.chatPage("x"), { items: [], more: 0 });
  assert.equal(mgr.chatAll("x").length, 1000);
});

test("an update to a row the app doesn't hold waits for its page; new and held rows go out", () => {
  const { mgr, s } = managerWith(1000);
  (mgr as any).chatWindow(s);
  const sent: any[] = [];
  mgr.on("chat.items", (d: any) => sent.push(...d.items.map((it: any) => it.id)));
  s.upsert({ ...reply(1), text: "edited, long ago" });
  s.upsert({ ...reply(999), text: "edited, held" });
  s.upsert(user(1000));
  (mgr as any).emitItems(s, [s.items.get("a1"), s.items.get("a999"), s.items.get("u1000")]);
  assert.deepEqual(sent, ["a999", "u1000"]);
});

test("a session finds its first and latest message of the user's without walking the chat each time", () => {
  const s = new Session("y", "codex", { id: "t", state: "live", labels: {} } as any);
  assert.equal(s.firstUser(), undefined);
  s.upsert(reply(0));
  s.upsert(user(1));
  s.upsert(reply(2));
  assert.equal(s.firstUser()?.id, "u1");
  assert.equal(s.lastUser(200)?.id, "u1");
  assert.equal(s.lastUser(1), undefined);
  // A rewind cuts the order: places and the first message are found again.
  s.order = s.order.slice(0, 1);
  s.items.delete("u1");
  s.items.delete("a2");
  s.reindex();
  assert.equal(s.firstUser(), undefined);
  assert.deepEqual([...s.pos], [["a0", 0]]);
});

test("a transcript bigger than one read arrives whole, in pieces, with no line split or lost", () => {
  const dir = mkdtempSync(join(tmpdir(), "ade-perf-tail-"));
  const file = join(dir, "t.jsonl");
  const line = JSON.stringify({ text: "é".repeat(500) });
  const n = 20_000; // ~20 MB: three reads of 8 MB
  writeFileSync(file, "");
  for (let i = 0; i < n; i += 1000) appendFileSync(file, Array.from({ length: 1000 }, () => line).join("\n") + "\n");
  let lines = 0;
  let calls = 0;
  let bad = 0;
  const tail = new JsonlTail(file, (ls) => {
    calls++;
    lines += ls.length;
    for (const l of ls) if (l !== line) bad++;
  });
  tail.poll();
  tail.stop();
  assert.equal(lines, n);
  assert.equal(bad, 0);
  assert.ok(calls >= 3, `read in ${calls} pieces`);
  rmSync(dir, { recursive: true, force: true });
});

test("a tailer whose reader throws keeps going on the next poll", () => {
  const dir = mkdtempSync(join(tmpdir(), "ade-perf-tail-"));
  const file = join(dir, "t.jsonl");
  writeFileSync(file, "one\n");
  const got: string[] = [];
  let first = true;
  const tail = new JsonlTail(file, (ls) => {
    if (first) {
      first = false;
      throw new Error("projector failed");
    }
    got.push(...ls);
  });
  assert.doesNotThrow(() => tail.poll());
  appendFileSync(file, "two\n");
  tail.poll();
  tail.stop();
  assert.deepEqual(got, ["two"]);
  rmSync(dir, { recursive: true, force: true });
});

test("an ended session's tail rests (no timer) yet reads on request, and follows again on wake", () => {
  const dir = mkdtempSync(join(tmpdir(), "ade-perf-tail-"));
  const file = join(dir, "t.jsonl");
  writeFileSync(file, "one\n");
  const got: string[] = [];
  const tail = new JsonlTail(file, (ls) => got.push(...ls));
  tail.start(10_000);
  tail.rest();
  assert.equal((tail as any).timer, undefined);
  appendFileSync(file, "two\n");
  tail.poll();
  assert.deepEqual(got, ["one", "two"]);
  tail.wake();
  assert.ok((tail as any).timer);
  tail.stop();
  rmSync(dir, { recursive: true, force: true });
});

test("a missing transcript is looked for less often the longer it stays missing", () => {
  let looks = 0;
  const tail = new JsonlTail("/nonexistent/ade/t.jsonl", () => {}, () => {
    looks++;
    return "/nonexistent/ade/t.jsonl";
  });
  for (let i = 0; i < 50; i++) tail.poll();
  tail.stop();
  assert.ok(looks <= 6, `looked ${looks} times in 50 polls`);
});

test("slots run at most n jobs at once, the rest in turn", async () => {
  const run = slots(2);
  let now = 0;
  let peak = 0;
  const job = () =>
    run(async () => {
      peak = Math.max(peak, ++now);
      await new Promise((r) => setTimeout(r, 5));
      now--;
      return 1;
    });
  const out = await Promise.all(Array.from({ length: 7 }, job));
  assert.equal(out.length, 7);
  assert.equal(peak, 2);
});

test.after(() => rmSync(home, { recursive: true, force: true }));
