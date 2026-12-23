// Translation: code, paths and links never reach the engine's hands, a translation that loses one is
// refused, the key never comes back, and a sent message keeps what the user wrote.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = mkdtempSync(join(process.env.ADE_TEST_TMP ?? tmpdir(), "ade-translate-"));
process.env.ADE_HOME = home;
const { alreadyIn, mask, pieces, plausible, Translator, unmask } = await import("../src/translate.ts");

test("code, paths, links and mentions are held out and come back as they were", () => {
  const text = "修复 `login.tsx`，见 src/auth/session.ts:12 和 /tmp/a b。\n\n```ts\nconst a = 1; // 注释\n```\n\n[文档](https://x.y/z?a=1) @src/app.ts ~/work ⟦7⟧ ``a`b``";
  const m = mask(text);
  for (const s of ["login.tsx", "session.ts", "/tmp/a", "const a", "x.y", "@src", "~/work", "a`b"]) assert.ok(!m.text.includes(s), `${s} in ${m.text}`);
  assert.ok(m.text.includes("修复") && m.text.includes("文档"));
  assert.equal(unmask(m.text, m.kept, m.text), text);
  // An unclosed fence is code to its end.
  assert.equal(mask("a\n```\nx\ny").kept[0], "```\nx\ny");
  // Lost, doubled, made up.
  assert.equal(unmask("⟦0⟧", ["a", "b"], "⟦0⟧⟦1⟧"), null);
  assert.equal(unmask("⟦0⟧⟦0⟧", ["a"], "⟦0⟧"), null);
  assert.equal(unmask("⟦0⟧⟦5⟧", ["a"], "⟦0⟧"), null);
  // Words with a slash or a date aren't paths.
  assert.equal(mask("and/or 12/23").kept.length, 0);
});

test("text already in the language isn't sent", () => {
  assert.ok(alreadyIn("Fix the login form", "English"));
  assert.ok(!alreadyIn("Corrige le formulaire", "English"));
  assert.ok(!alreadyIn("修复 login 表单", "English"));
  assert.ok(alreadyIn("修复登录表单", "Simplified Chinese"));
  assert.ok(!alreadyIn("ログインを直す", "Simplified Chinese"));
  assert.ok(!alreadyIn("修復這個表單", "Simplified Chinese"));
  assert.ok(alreadyIn("`npm test`", "Japanese"));
});

test("a long text goes in pieces cut between paragraphs", () => {
  const t = Array.from({ length: 9 }, (_, i) => `${i}`.repeat(40)).join("\n\n");
  const p = pieces(t, 100);
  assert.equal(p.join(""), t);
  assert.ok(p.length > 3 && p.every((x) => x.length <= 100));
});

function rig(answer: (text: string, n: number) => string | Response) {
  const asked: any[] = [];
  let prefs: any = { engine: "openrouter", models: { openrouter: "some/model" } };
  const tr = new Translator(() => prefs, {
    fetch: (async (url: string, init: any) => {
      if (!init.body) return Response.json({ data: [{ id: "b/2" }, { id: "a/1" }] });
      const b = JSON.parse(init.body);
      const text = /<text>\n([\s\S]*)\n<\/text>/.exec(b.messages[1].content)![1]!;
      asked.push({ url, auth: init.headers.authorization, model: b.model, text });
      const a = answer(text, asked.length);
      return a instanceof Response ? a : Response.json({ choices: [{ message: { content: a }, finish_reason: "stop" }] });
    }) as any,
  });
  return { tr, asked, set: (p: any) => (prefs = p) };
}

test("OpenRouter: the user's key and model; the key is kept for the user's eyes only and never told", async () => {
  const r = rig((t) => t.replace("修好", "Fix"));
  await assert.rejects(r.tr.text({ text: "修好 `a.ts`", to: "English" }), (e: any) => e.kind === "setup" && /key/.test(e.message));
  r.tr.setKey("openrouter", " sk-secret ");
  assert.deepEqual(await r.tr.text({ text: "修好 `a.ts`", to: "English" }), { text: "Fix `a.ts`" });
  assert.deepEqual(r.asked[0], { url: "https://openrouter.ai/api/v1/chat/completions", auth: "Bearer sk-secret", model: "some/model", text: "修好 ⟦0⟧" });
  assert.deepEqual(r.tr.state().keys, { openrouter: true, server: false });
  assert.ok(!JSON.stringify(r.tr.state()).includes("secret"));
  assert.equal(statSync(join(home, "translate-key.json")).mode & 0o777, 0o600);
  await r.tr.flush();
  assert.equal(statSync(join(home, "translations.json")).mode & 0o777, 0o600);
  // Asked once: the second time it is on this Mac.
  await r.tr.text({ text: "修好 `a.ts`", to: "English" });
  assert.equal(r.asked.length, 1);
  assert.deepEqual(await r.tr.models(), ["a/1", "b/2"]);
});

test("a translation that drops a marker is asked for once more, then refused", async () => {
  const r = rig((_t, n) => (n === 1 ? "Fix it" : "Fix ⟦0⟧"));
  assert.equal((await r.tr.text({ text: "修 `b.ts`", to: "English" })).text, "Fix `b.ts`");
  const bad = rig(() => "Fix it");
  await assert.rejects(bad.tr.text({ text: "改 `c.ts`", to: "English" }), /lost part/);
  assert.equal(bad.asked.length, 2);
});

test("a sent message keeps the user's words with what was sent", async () => {
  const r = rig(() => "Ship it");
  const { text } = await r.tr.text({ text: "发布吧", to: "English", sent: true });
  assert.equal(r.tr.state().sent.length, 0, "translated isn't sent yet");
  const one = { agent: "a", at: 5, text, original: "发布吧", to: "English" };
  r.tr.sent(one);
  // Tried again: the first try, which never got there, goes.
  r.tr.sent({ ...one, at: 9, drop: [5] });
  r.tr.sent({ ...one, agent: "b", at: 9 });
  assert.deepEqual(r.tr.state().sent.map((x) => [x.agent, x.at, x.text, x.original]), [["a", 9, "Ship it", "发布吧"], ["b", 9, "Ship it", "发布吧"]]);
  await r.tr.flush();
  assert.ok(readFileSync(join(home, "translations.json"), "utf8").includes("发布吧"));
});

test("errors say what to do, and never the key; a server off this Mac needs https", async () => {
  const r = rig(() => Response.json({ error: { message: "bad" } }, { status: 401 }));
  await assert.rejects(r.tr.text({ text: "一", to: "English" }), /refused the API key/);
  r.set({ engine: "server", url: "http://10.0.0.2/v1", models: { server: "m" } });
  await assert.rejects(r.tr.text({ text: "二", to: "English" }), /https/);
  r.set({ engine: "server", url: "http://127.0.0.1:9/v1/", models: { server: "m" } });
  await assert.rejects(r.tr.text({ text: "三", to: "English" }), /asks for an API key/);
  assert.equal(r.asked.at(-1).url, "http://127.0.0.1:9/v1/chat/completions");
  assert.equal(r.asked.at(-1).auth, undefined, "OpenRouter's key stays with OpenRouter");
  r.set({});
  await assert.rejects(r.tr.text({ text: "四", to: "English" }), (e: any) => e.kind === "setup");
});

test("an answer in place of a translation is refused", async () => {
  const ask = "Safari 用户登录后马上又被登出，查一下原因并修好，别 push。";
  assert.ok(plausible(ask, "Safari users get logged out right after signing in. Find out why and fix it; don't push.", "English"));
  assert.ok(!plausible(ask, "我现在没有可以读写文件的工具，也看不到代码库，所以没法直接排查和修复。", "English"));
  assert.ok(!plausible(ask, "I can't see your code. ".repeat(20), "English"));
  assert.ok(plausible("Fixed. All tests pass.", "已修复。所有测试均通过。", "Simplified Chinese"));
  assert.ok(!plausible("Fixed. All tests pass, and the admin page works too.", "Great, what should I do next with it?", "Simplified Chinese"));
  const r = rig((_t, n) => (n === 1 ? "I can't see your code. ".repeat(20) : "Look into it and fix it"));
  assert.equal((await r.tr.text({ text: "查一下原因并修好它", to: "English" })).text, "Look into it and fix it");
});

test("paths in any script or with spaces, links without https and code blocks anywhere are held out", () => {
  const held = (t: string) => {
    const m = mask(t);
    assert.equal(unmask(m.text, m.kept, m.text), t);
    return m.text;
  };
  assert.equal(held("看 /Users/x/项目/需求文档.md 吧"), "看 ⟦0⟧ 吧");
  assert.equal(held("修复src/login.tsx的问题"), "修复⟦0⟧的问题");
  assert.equal(held("检查/tmp/a下的日志，和/或 ~/我的项目/a.ts"), "检查⟦0⟧下的日志，和/或 ⟦1⟧");
  assert.equal(held("docs/设计/首页.md 和 login.tsx、src/lib/auth"), "⟦0⟧ 和 ⟦2⟧、⟦1⟧");
  for (const t of ['@"Design docs/product spec.md"', '"/Users/x/My Files/a b.txt"', "github.com/me/private", "www.x.com/a", "me@example.com", "$ npm run x --token=a", "> ```\n> 中\n> ```", "    ```ts\n    x中\n    ```", "`a\nb`"]) assert.equal(held(t), "⟦0⟧", t);
  assert.equal(held("看：\n\n    const a = 1\n\n好"), "看：\n\n⟦0⟧\n\n好");
  assert.equal(held("1. 列表\n\n    说明"), "1. 列表\n\n    说明");
  assert.equal(held("⟦1⟧ 和 ⟦0⟧"), "⟦0⟧ 和 ⟦1⟧");
});

test("a neighbour of English, or Traditional Chinese, isn't taken for the language asked for", () => {
  for (const t of ["Der Fehler ist in der Datei", "Hay que arreglar a la vez la pantalla y el menu"]) assert.ok(!alreadyIn(t, "English"), t);
  assert.ok(!alreadyIn("請先檢查登錄頁面", "Simplified Chinese"));
});

test("the server's key goes to that server only, and never into an error", async () => {
  const r = rig(() => Response.json({ error: { message: "bad key sk-secret here" } }, { status: 400 }));
  r.set({ engine: "server", url: "https://one.example/v1", models: { server: "m" } });
  assert.ok(r.tr.setKey("server", "sk-secret").keys.server);
  await assert.rejects(r.tr.text({ text: "一二", to: "English" }), (e: any) => /400/.test(e.message) && !e.message.includes("sk-secret"));
  assert.equal(r.asked.at(-1).auth, "Bearer sk-secret");
  r.set({ engine: "server", url: "https://two.example/v1", models: { server: "m" } });
  assert.ok(!r.tr.state().keys.server);
  await assert.rejects(r.tr.text({ text: "一二", to: "English" }));
  assert.equal(r.asked.at(-1).auth, undefined);
});

test("a moderation's 403 isn't told as a bad key; a translation never turns a message into a command", async () => {
  const f = rig(() => Response.json({ error: { message: "Your input was flagged" } }, { status: 403 }));
  await assert.rejects(f.tr.text({ text: "五", to: "English" }), (e: any) => /flagged/.test(e.message) && e.kind !== "key");
  const r = rig(() => "⟦0⟧ looks broken?");
  assert.equal((await r.tr.text({ text: "看看 /tmp/x.ts", to: "English", sent: true })).text, "`/tmp/x.ts` looks broken?");
});

test("a few at once, and a message being sent goes before the replies still waiting", async () => {
  const order: string[] = [];
  let now = 0, most = 0;
  const fetch = (async (_u: string, o: any) => {
    const said = /<text>\n([\s\S]*?)\n<\/text>/.exec(JSON.parse(o.body).messages[1].content)![1]!;
    order.push(said);
    most = Math.max(most, ++now);
    await new Promise((r) => setTimeout(r, 20));
    now--;
    return new Response(JSON.stringify({ choices: [{ message: { content: `${said} ok` } }] }));
  }) as unknown as typeof globalThis.fetch;
  const t = new Translator(() => ({ engine: "server", url: "http://localhost:1/v1", models: { server: "m" } }), { fetch });
  const reads = Array.from({ length: 10 }, (_, i) => t.text({ text: `Lies Antwort Nummer ${"abcdefghij"[i]}`, to: "English" }));
  const send = t.text({ text: "Bitte sofort senden", to: "English", sent: true });
  await Promise.all([...reads, send]);
  assert.equal(most, 5, "four replies, and the message");
  assert.ok(order.indexOf("Bitte sofort senden") <= 4, order.join(" | "));
});

test("one pressed goes before those translated by themselves; odd text takes no time", async () => {
  const order: string[] = [];
  const fetch = (async (_u: string, o: any) => {
    const said = /<text>\n([\s\S]*?)\n<\/text>/.exec(JSON.parse(o.body).messages[1].content)![1]!;
    order.push(said);
    await new Promise((r) => setTimeout(r, 10));
    return new Response(JSON.stringify({ choices: [{ message: { content: `${said} ok` } }] }));
  }) as unknown as typeof globalThis.fetch;
  const t = new Translator(() => ({ engine: "server", url: "http://localhost:2/v1", models: { server: "m" } }), { fetch });
  const auto = Array.from({ length: 12 }, (_, i) => t.text({ text: `Antwort Nummer ${"abcdefghijkl"[i]}`, to: "English", auto: true }));
  await Promise.all([...auto, t.text({ text: "Diese jetzt", to: "English" })]);
  assert.ok(order.indexOf("Diese jetzt") <= 4, order.join(" | "));
  const at = performance.now();
  for (const x of ["`", "a", "a.", "/a", "a/", "~", "- ", "> ", "@", "\"/", "    a\n"]) mask(x.repeat(60_000 / x.length));
  pieces("\n".repeat(60_000));
  assert.ok(performance.now() - at < 1500, `${performance.now() - at} ms`);
  for (const s of ["a\n\nb\n\nc", "\n\na\n\n", "", "x".repeat(9)]) assert.equal(pieces(s, 4).join(""), s);
  assert.deepEqual(pieces("aa\n\nbb\n\ncc", 8), ["aa\n\nbb\n\n", "cc"]);
});

test("a path ends where Chinese words go on, so they are translated", () => {
  const words = (t: string) => {
    const m = mask(t);
    assert.equal(unmask(m.text, m.kept, m.text), t);
    return m.text.replace(/⟦\d+⟧/g, "_");
  };
  for (const [t, w] of [
    ["@src/login.tsx里的登录有问题", "_里的登录有问题"],
    ["@张三帮忙看一下这个问题", "@张三帮忙看一下这个问题"],
    ["/tmp/日志目录下面的文件都删掉", "_日志目录下面的文件都删掉"],
    ["从/tmp/a移动到/tmp/b然后删除", "从_移动到_然后删除"],
    ["把/api/users接口改成/api/v2/users返回数组", "把_接口改成_返回数组"],
    ["把src/a.ts里的逻辑移到src/b.ts里", "把_里的逻辑移到_里"],
    ["打开https://x.com/a然后登录", "打开_然后登录"],
    ["把设计/首页.md改好", "把_改好"],
    // A name keeps its words: the agent would look for a file that isn't there.
    ["看 @docs/修改记录.md 第三节", "看 _ 第三节"],
    ["看 /Users/x/看板.md", "看 _"],
    ["看 @docs/请求/日志.log 第三节", "看 _ 第三节"],
    ["里程碑/计划.md、在线/a.ts、用户请求.md、请求.md", "_、_、_、_"],
    ["见 https://x.org/wiki/请求 和 @docs/我们的修改和请求记录 吧", "见 _ 和 _ 吧"],
    ["帮我看一下首页.md的标题", "帮我看一下_的标题"],
    ["把/tmp/日志移动到/tmp/b，src/甲移到src/乙", "把_移动到_，_移到_"],
    ["改 core/src 和 core/src/翻译、.env.local、Dockerfile、C:\\Users\\张\\文档.txt", "改 _ 和 _、_、_、_"],
    ["~~~好的\n$ 不够用怎么办", "~~~好的\n$ 不够用怎么办"],
    ["说明：\n\n    请把这一段也翻译一下", "说明：\n\n    请把这一段也翻译一下"],
    ["看：\n\n    修一下\n    login 页面的错误", "看：\n\n    修一下\n    login 页面的错误"],
  ] as const) assert.equal(words(t), w);
  for (const t of ["a@", "/tmp/a移动到", "a.com然后/", "C:\\中的", "中文的/"]) {
    const t0 = performance.now();
    mask(t.repeat(Math.floor(60_000 / t.length)));
    assert.ok(performance.now() - t0 < 1500, t);
  }
});

test("a message sent again after Cancel doesn't wait on the request that hung; what is unsaved at the end is written", async () => {
  let n = 0;
  const tr = new Translator(() => ({ engine: "openrouter", models: { openrouter: "m" } }), {
    fetch: (async () => (++n === 1 ? new Promise(() => {}) : Response.json({ choices: [{ message: { content: "Look again" }, finish_reason: "stop" }] }))) as any,
  });
  tr.setKey("openrouter", "sk-x");
  void tr.text({ text: "再看看吧", to: "English", sent: true });
  assert.equal((await tr.text({ text: "再看看吧", to: "English", sent: true })).text, "Look again");
  tr.sent({ agent: "z", at: 77, text: "Look again", original: "再看看吧", to: "English" });
  // Also when it ends while the write is under way.
  void tr.flush();
  tr.close();
  assert.ok(readFileSync(join(home, "translations.json"), "utf8").includes("再看看吧"));
});
