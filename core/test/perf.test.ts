// Long sessions and many agents: a chat opens on its latest items, transcripts are read in pieces,
// archive search keeps a bounded cache, and git work waits for a free slot.
import { test } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = mkdtempSync(join(tmpdir(), "ade-perf-home-"));
process.env.ADE_HOME = home;
const { AgentManager, CHAT_OPEN, CHAT_WINDOW, Session, slots } = await import("../src/agents.ts");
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

/** As long as a busy machine needs, not a fixed moment. */
async function until(ok: () => unknown, what: string) {
  for (let i = 0; i < 300 && !ok(); i++) await new Promise((r) => setTimeout(r, 10));
  assert.ok(ok(), what);
}

test("a long chat opens on its latest items; earlier ones come a page at a time; all of it for a copy", () => {
  const { mgr } = managerWith(1000);
  const w = (mgr as any).chatWindow((mgr as any).sessions.get("x"));
  // Opened: a few screens' worth, not hundreds (the scroll bar stays a real one).
  assert.ok(CHAT_OPEN <= 100);
  assert.equal(w.items.length, CHAT_OPEN);
  assert.equal(w.more, 1000 - CHAT_OPEN);
  assert.equal(w.items[0].id, `u${1000 - CHAT_OPEN}`);
  const p = mgr.chatPage("x");
  assert.equal(p.items.length, CHAT_WINDOW);
  assert.equal(p.items.at(-1)!.id, `a${1000 - CHAT_OPEN - 1}`);
  assert.equal(p.more, 1000 - CHAT_OPEN - CHAT_WINDOW);
  const rest = mgr.chatPage("x", 0);
  assert.equal(rest.items.length, 1000 - CHAT_OPEN - CHAT_WINDOW);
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

test("two clients on one chat: one paging back or jumping far doesn't stop the rows the other needs", () => {
  const { mgr, s } = managerWith(1000);
  (mgr as any).chatWindow(s); // the app
  mgr.chatPage("x", undefined, undefined, `u${1000 - CHAT_OPEN}`); // …pages back
  (mgr as any).chatWindow(s); // a phone opens it on its latest
  const sent: [string, number][] = [];
  mgr.on("chat.items", (d: any) => d.items.forEach((it: any, i: number) => sent.push([it.id, d.at[i]])));
  const old = 1000 - CHAT_OPEN - 2;
  s.upsert({ ...reply(old + 1), text: "edited" });
  (mgr as any).emitItems(s, [s.items.get(`a${old + 1}`)]);
  assert.deepEqual(sent, [[`a${old + 1}`, old + 1]], "the app's older row still updates");
  mgr.chatAround("x", "u10"); // the app jumps far back
  s.upsert(user(1000));
  (mgr as any).emitItems(s, [s.items.get("u1000")]);
  assert.deepEqual(sent.at(-1), ["u1000", 1000], "the phone still hears the new message");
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

test("a conversation copies as Markdown, built in the core", async () => {
  const { conversationMarkdown } = await import("../src/markdown.ts");
  const md = conversationMarkdown("Fix login", "Claude Code", [
    { id: "u", kind: "user", text: "Fix the login page" },
    { id: "t", kind: "tool", name: "Edit", title: "Edit", detail: "src/login.ts", status: "done" },
    { id: "c", kind: "command", text: "/compact" },
    { id: "a", kind: "assistant", text: "Fixed: the **form** now validates." },
  ] as any);
  assert.equal(md, "# Fix login\n\n## You\n\nFix the login page\n\n- Edit `src/login.ts`\n- `/compact`\n\n## Claude Code\n\nFixed: the **form** now validates.\n");
});

test("paging goes back from the oldest item held, even once the chat is closed; a jump is one page", () => {
  const { mgr, s } = managerWith(1000);
  (mgr as any).chatWindow(s);
  mgr.closeChat("x");
  // Closed: paging from what the app holds still moves back, never repeats the latest page.
  const p = mgr.chatPage("x", undefined, undefined, `u${1000 - CHAT_WINDOW}`);
  assert.equal(p.items.at(-1)!.id, `a${1000 - CHAT_WINDOW - 1}`);
  assert.equal(p.more, 1000 - 2 * CHAT_WINDOW);
  // An item no longer there (rewound away): nothing, so a caller stops.
  assert.deepEqual(mgr.chatPage("x", undefined, undefined, "gone"), { items: [], more: 0 });
  // A jump to message 10: from just before it up to what is held, in one page.
  const j = mgr.chatPage("x", undefined, "u10", `u${1000 - CHAT_WINDOW}`);
  assert.equal(j.more, 0);
  assert.equal(j.items[10].id, "u10");
  assert.equal(j.items.length, 1000 - CHAT_WINDOW);
});

test("a jump further back than the app may still hold is refused, not sent", () => {
  const { mgr, s } = managerWith(1000);
  (mgr as any).chatWindow(s);
  assert.throws(() => mgr.chatPage("x", undefined, "u10", "u700", 100), (e: any) => e.kind === "too_far");
  assert.equal(mgr.chatPage("x", undefined, "u600", "u700", 200).items.length, 120);
});

test("the clipboard is written as UTF-8, whatever locale the core started with", async () => {
  const src = (await import("node:fs")).readFileSync(new URL("../src/markdown.ts", import.meta.url), "utf8");
  assert.match(src, /LC_CTYPE: "UTF-8"/);
});

test("the core keeps the cap whatever a caller sends: a bad room is none, a page at most the room", () => {
  const { mgr, s } = managerWith(1000);
  (mgr as any).chatWindow(s);
  assert.equal(mgr.chatPage("x", 0, undefined, undefined, 50).items.length, 50);
  assert.equal(mgr.chatPage("x", 1000, undefined, undefined, NaN).items.length, 0);
  assert.throws(() => mgr.chatPage("x", undefined, "u10", undefined, NaN), (e: any) => e.kind === "too_far");
});

test("cleanup rules a worktree out without git when neither rule could hold", () => {
  const mgr = new AgentManager();
  const now = Date.now();
  const w = { id: "w1", path: "/nonexistent/w1", repo: "/nonexistent/r", branch: "ade/x", createdMs: now - 1000 } as any;
  // Just made, nothing archived: neither merged (off) nor unused for 7 days.
  assert.equal((mgr as any).cleanupPossible(w, { merged: false, unusedDays: 7 }, now), false);
  // Old enough: unused could hold, so git is asked.
  assert.equal((mgr as any).cleanupPossible({ ...w, createdMs: now - 8 * 86_400_000 }, { merged: false, unusedDays: 7 }, now), true);
  // Merged on, nothing live: a merged pull request could hold.
  assert.equal((mgr as any).cleanupPossible(w, { merged: true, unusedDays: 0 }, now), true);
});

test("tool outputs kept for Show All share one budget across agents, oldest out first", async () => {
  const { toolOutput, keptOutputChars } = await import("../src/chat.ts");
  const big = "x".repeat(1_900_000);
  const maps = Array.from({ length: 40 }, () => new Map<string, string>());
  for (const [i, m] of maps.entries()) for (let j = 0; j < 4; j++) toolOutput(m, `t${j}`, big + i + j);
  assert.ok(keptOutputChars() <= 48_000_000, `kept ${keptOutputChars()}`);
  // Each agent still keeps at most its own budget, and the newest output is kept.
  for (const m of maps) assert.ok([...m.values()].reduce((n, v) => n + v.length, 0) <= 8_000_000);
  assert.ok(maps[39].has("t3"));
  assert.ok(!maps[0].has("t0"));
  // A short output replacing a long one gives its room back.
  const before = keptOutputChars();
  toolOutput(maps[39], "t3", "short");
  assert.equal(keptOutputChars(), before - (big + "393").length);
});

test("ended sessions' transcripts are read later, one per tick, not all at start-up", async () => {
  const dir = mkdtempSync(join(tmpdir(), "ade-perf-lazy-"));
  const mgr = new AgentManager();
  const sessions = [0, 1, 2].map((i) => {
    const file = join(dir, `${i}.jsonl`);
    writeFileSync(file, "line\n");
    const s = new Session(`e${i}`, "claude", { id: `t${i}`, address: `t${i}`, cwd: dir, state: "finished", labels: {} } as any);
    s.tail = new JsonlTail(file, () => {});
    (mgr as any).sessions.set(s.id, s);
    return s;
  });
  for (const s of sessions) (mgr as any).readLater(s);
  assert.ok(sessions.every((s) => !s.tail!.everRead), "nothing read synchronously");
  await until(() => sessions.every((s) => s.tail!.everRead), "all read soon after");
  rmSync(dir, { recursive: true, force: true });
});

test("a jump far back opens a window around the message; later pages run to the end, then it is live again", () => {
  const { mgr, s } = managerWith(1000);
  (mgr as any).chatWindow(s);
  const w = mgr.chatAround("x", "u10");
  assert.equal(w.items[0].id, "u0");
  assert.equal(w.more, 0);
  assert.equal(w.items.length, CHAT_WINDOW);
  assert.equal(w.later, 1000 - CHAT_WINDOW);
  // Rows say where they are: another client's live chat gets the new ones, and the one holding this
  // window tells them from its own (more to more + length) by their place.
  const sent: string[] = [];
  const at: number[] = [];
  mgr.on("chat.items", (d: any) => (sent.push(...d.items.map((it: any) => it.id)), at.push(...d.at)));
  s.upsert(user(1000));
  s.upsert({ ...reply(11), text: "edited" });
  (mgr as any).emitItems(s, [s.items.get("u1000"), s.items.get("a11")]);
  assert.deepEqual(sent, ["u1000", "a11"]);
  assert.deepEqual(at, [1000, 11]);
  // Paging forward to the end makes it live: new items go out again.
  let after = w.items.at(-1)!.id;
  for (;;) {
    const p = mgr.chatLater("x", after);
    if (!p.items.length) break;
    after = p.items.at(-1)!.id;
    if (!p.later) break;
  }
  assert.equal(after, "u1000");
  s.upsert(reply(1001));
  (mgr as any).emitItems(s, [s.items.get("a1001")]);
  assert.deepEqual(sent, ["u1000", "a11", "a1001"]);
});

test("an ended agent's long chat is put away while closed, keeps what the sidebar shows, and comes back whole", async () => {
  const dir = mkdtempSync(join(tmpdir(), "ade-perf-shelf-"));
  const file = join(dir, "t.jsonl");
  const lines: string[] = [];
  for (let i = 0; i < 1500; i++) {
    lines.push(JSON.stringify({ type: "user", uuid: `u${i}`, timestamp: "2026-12-01T00:00:00Z", message: { role: "user", content: `question ${i}` } }));
    lines.push(JSON.stringify({ type: "assistant", uuid: `a${i}`, timestamp: "2026-12-01T00:00:01Z", message: { role: "assistant", content: [{ type: "text", text: `answer ${i}` }] } }));
  }
  writeFileSync(file, lines.join("\n") + "\n");
  const mgr = new AgentManager();
  const s = new Session("e", "claude", { id: "t", address: "t", cwd: dir, state: "finished", labels: {} } as any);
  (mgr as any).sessions.set("e", s);
  const { PROVIDERS } = await import("../src/providers.ts");
  s.projector = PROVIDERS.claude.projector();
  s.tail = new JsonlTail(file, (ls) => (mgr as any).onLines(s, ls));
  s.tail.poll();
  const count = s.items.size;
  assert.ok(count >= 2000, `projected ${count}`);
  const before = mgr.view(s);
  (mgr as any).shelve(s);
  assert.equal(s.items.size, 0);
  const shelvedView = mgr.view(s);
  assert.equal(shelvedView.items, count);
  assert.equal(shelvedView.title, before.title);
  assert.equal(shelvedView.lastText, before.lastText);
  // Opening reads it again, whole, from the transcript.
  (mgr as any).startTail = function (x: any) {
    x.projector = PROVIDERS.claude.projector();
    x.tail = new JsonlTail(file, (ls) => (mgr as any).onLines(x, ls));
  };
  // ⌘K still finds it while shelved (through the transcript), the cached reader or the stream.
  s.sessionId = "shelf-test";
  const real = PROVIDERS.claude.transcriptPath;
  (PROVIDERS.claude as any).transcriptPath = () => file;
  try {
    const hits = await mgr.search("answer 1499");
    // The same ids as the chat's own rows, so a hit opens at its message.
    assert.deepEqual(hits.map((h) => h.item), ["a1499:0"]);
    const { saidStream } = await import("../src/sessions.ts");
    let n = 0;
    for await (const m of saidStream("claude", dir, "shelf-test")) if (m.text.includes("answer 7")) n++;
    assert.ok(n > 0);
  } finally {
    (PROVIDERS.claude as any).transcriptPath = real;
  }
  const opened = mgr.openChat("e");
  assert.equal(s.items.size, count);
  assert.equal(opened.more + opened.items.length, count);
  assert.ok(s.items.has("a1499:0"));
  rmSync(dir, { recursive: true, force: true });
});

test("a long chat left is kept a while (going back shows it at once); past six, the one left longest is put away", async () => {
  const { SHELVE_KEEP } = await import("../src/agents.ts");
  const mgr: any = new AgentManager();
  const ids = Array.from({ length: SHELVE_KEEP + 1 }, (_, i) => `e${i}`);
  for (const id of ids) {
    const s = new Session(id, "claude", { id, address: `t-${id}`, cwd: "/tmp", state: "exited", labels: {} } as any);
    for (let i = 0; i < 2100; i++) s.upsert(i % 2 ? reply(i) : user(i));
    mgr.sessions.set(id, s);
  }
  mgr.closeChat("e0");
  assert.equal(mgr.sessions.get("e0").shelved, undefined, "kept, not read again on return");
  // Back to it: nothing pending for it any more.
  mgr.openChat("e0");
  assert.equal(mgr.leaving.has("e0"), false);
  for (const id of ids) mgr.closeChat(id);
  assert.ok(mgr.sessions.get("e0").shelved, "the one left longest ago is put away");
  for (const id of ids.slice(1)) assert.equal(mgr.sessions.get(id).shelved, undefined);
  // In time, the rest go too.
  mgr.shelveLater(mgr.sessions.get("e1"), 5);
  await until(() => mgr.sessions.get("e1").shelved, "put away in time");
  for (const t of mgr.leaving.values()) clearTimeout(t);
});

test("a run of steps counts as the one line it shows as: messages before it stay in the window", () => {
  const { mgr } = managerWith(0);
  const s = (mgr as any).sessions.get("x");
  const step = (i: number, more: object = {}) => ({ id: `t${i}`, kind: "tool", name: "Bash", title: "ls", status: "done", ...more });
  let n = 0;
  // 100 turns: a prompt, 30 steps (a thought every third), a reply. 3 rows each as shown.
  for (let i = 0; i < 100; i++) {
    s.upsert(user(i * 2));
    for (let j = 0; j < 30; j++, n++) s.upsert(j % 3 ? step(n) : { id: `t${n}`, kind: "thinking", text: "hm" });
    s.upsert(reply(i * 2 + 1));
  }
  const shown = (items: any[]) => items.filter((it, i) => !/^t/.test(it.id) || !/^t/.test(items[i - 1]?.id ?? "")).length;
  const w = (mgr as any).chatWindow(s);
  assert.equal(shown(w.items), CHAT_OPEN);
  assert.ok(w.items.filter((it: any) => it.kind === "user").length >= 26, "many turns, not the last two");
  assert.equal(w.more + w.items.length, 3200);
  const p = mgr.chatPage("x", undefined, undefined, w.items[0].id);
  // (40 such turns are past the row limit: as many as it lets in, still three times a raw page's.)
  assert.equal(p.items.length, CHAT_WINDOW + 1000);
  assert.ok(shown(p.items) > 100);
  assert.equal(p.items.at(-1)!.id, s.order[w.more - 1]);
  // Forward from an old message, the same.
  const a = mgr.chatAround("x", "u100");
  assert.equal(mgr.chatLater("x", a.items.at(-1)!.id).items[0].id, s.order[a.more + a.items.length]);
});

test("steps come whole only up to a size: a giant run can't make opening slow", async () => {
  const { rowsShowing } = await import("../src/chat.ts");
  const run = (n: number, result: string): any[] => Array.from({ length: n }, (_, i) => ({ id: `t${i}`, kind: "tool", name: "Bash", title: "x", status: "done", result }));
  const back = (l: any[], want: number, cap?: number) => rowsShowing((i) => l[i], l.length, l.length, -1, want, cap);
  assert.equal(back(run(5000, ""), 80), 1080);
  assert.equal(back(run(5000, "x".repeat(4000)), 80), 180);
  assert.equal(back(run(5000, ""), 80, 50), 50);
  assert.equal(back([], 80), 0);
  // A dispatched worker's card stays in sight, so it is a row of its own.
  const cards = run(200, "").map((it) => ({ ...it, detail: "ade dispatch --repo ~/app fix" }));
  assert.equal(back(cards, 80), 80);
});
