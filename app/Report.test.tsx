// A Shepherd reply as a card: how it is taken apart (lib/report.ts), and how it shows and is answered.
import { expect, open, test, type App } from "nsh/test";
import { answersIn, newsRows, parseReport, pickedIn, shapeOf } from "./src/lib/report";
import { choiceIn } from "./src/lib/choice";
import { QUESTIONS } from "./test/fixtures/questions";
import { inboxBubbles } from "./src/features/Inbox";
import { glides } from "./src/ui/motion";
import { noteWorker } from "./src/features/ChatView";

const ZH = "**Safari 登录已修好，还没合并**\n- 原因：会话 cookie 缺少 `SameSite`\n- **风险：** 支付回调可能要重新登录\n\n**需要你拍板：现在合并吗？**\n- **方案 A**（推荐）：现在合并 — 支付回调单独用 None\n- **方案 B**：先不合并 — 等回调验证后一起上线";
const NOTE = "[ADE] Worker “Fix login” (buildbox:1a2b3c4d, buildbox · app) finished its turn. Its last reply: Fixed. (ade inspect buildbox:1a2b3c4d)";
const news = { title: "Fix login", short: "buildbox:1a2b3c4d", event: "finished" as const };

test("a reply is taken apart: outcome, facts, question, options; nothing is left out", () => {
  expect(parseReport(ZH)).toEqual({
    headline: "Safari 登录已修好，还没合并",
    facts: [{ label: "原因", text: "会话 cookie 缺少 `SameSite`" }, { label: "风险", text: "支付回调可能要重新登录" }],
    body: undefined,
    ask: { question: "现在合并吗？", options: [{ key: "A", word: "方案", title: "现在合并", detail: "支付回调单独用 None", recommended: true }, { key: "B", word: "方案", title: "先不合并", detail: "等回调验证后一起上线" }] },
    after: undefined,
  });
  const en = parseReport("Two ways to ship it.\n\n**Needs your call: ship today?**\n\n1. **Option A**: merge (recommended) - the fix is live\n2. **Option B:** wait\n   for the parser\n\nThe notes are ready.")!;
  expect(en.headline).toBe(undefined);
  expect(en.body).toBe("Two ways to ship it.");
  expect(en.ask).toEqual({ question: "ship today?", options: [{ key: "A", word: "Option", title: "merge", detail: "the fix is live", recommended: true }, { key: "B", word: "Option", title: "wait", detail: "for the parser" }] });
  expect(en.after).toBe("The notes are ready.");
  // What isn't a short fact stays text; so does a list in a code block.
  const more = parseReport("**Done**\n- Cause: a cookie\n- Files:\n  - a.ts\n\n```\n- Option A: x\n- Option B: y\n```")!;
  expect(more.facts).toEqual([{ label: "Cause", text: "a cookie" }]);
  expect(more.body).toBe("- Files:\n  - a.ts\n\n```\n- Option A: x\n- Option B: y\n```");
  expect(parseReport("**Done**\n- https://a.b/c is up\n- 10:30 it ran")!.facts).toEqual([]);
  // Not the shape: text as it is.
  for (const t of ["**Drafted.** It is in `letter.md`.", "Option A: ship today. Option B: wait.", "**Needs your call: which?**\n- **Option A**: only one", "Hello"]) expect(parseReport(t)?.ask).toBe(undefined);
  expect(parseReport("Hello")).toBe(undefined);
});

/** Letters and digits of a text, as a bag. */
const bag = (t: string) => {
  const m = new Map<string, number>();
  for (const c of t.toLowerCase().match(/[\p{L}\p{N}]/gu) ?? []) m.set(c, (m.get(c) ?? 0) + 1);
  return m;
};
test("replies as models write them: what each asks, and not a word of them lost", () => {
  for (const [what, reply, asks, keys] of QUESTIONS) {
    const r = parseReport(reply);
    expect([what, r?.ask?.question, r?.ask?.options.map((o) => o.key).join("")]).toEqual([what, asks, keys]);
    if (!r?.ask) continue;
    const c = choiceIn(reply)!;
    const options = r.ask.options.map((o) => `${o.word}${o.key} ${o.title} ${o.detail ?? ""}`).join("\n");
    for (const [app, shown] of [
      ["Mac", [r.headline, ...r.facts.map((f) => f.label + f.text), r.body, r.ask.question, options, r.after].join("\n")],
      ["phone", [c.before, c.ask.question, options, c.after].join("\n")],
    ]) {
      const has = bag(shown!);
      // (The bare words that ask, and "recommended", have a mark of their own on the card.)
      const said = reply.replace(/(?:Needs your call|需要你拍板)(?=\s*(?:\*\*)?\s*(?:[:：]|$))|recommended|推荐/gim, "").replace(/^\s*\d+[.]/gm, "");
      const lost = [...bag(said)].filter(([ch, n]) => (has.get(ch) ?? 0) < n).map(([ch]) => ch);
      expect([what, app, lost.join("")]).toEqual([what, app, ""]);
    }
  }
  for (const [note, is] of [["推荐", true], ["recommended, smallest", true], ["no longer recommended", false], ["不是很推荐", false], ["not recommended", false], ["改动不大，推荐", true]] as const) expect([note, !!parseReport(`Needs your call: which?\n- Option A (${note}): x\n- Option B: y`)!.ask!.options[0]!.recommended]).toEqual([note, is]);
});

test("what stands under the last option is said of it, as under the others", () => {
  const of = (what: string) => parseReport(QUESTIONS.find(([w]) => w === what)![1])!;
  expect(of("details under each").ask!.options.map((o) => o.detail)).toEqual(["快 占内存", "稳 要新服务"]);
  expect(of("details under each").after).toBe("我建议方案二。");
  expect(of("ruled out").ask!.options.map((o) => o.detail)).toEqual([undefined, undefined]);
  expect(of("ruled out").after).toBe("Ruled out:\n- Option C: rewrite the login. Too long.");
});

test("a long or hostile reply takes no time", () => {
  const at = Date.now();
  for (const t of ["请确认：", "请确认：\n", "Needs your call: x\n- Option A (", "- Option A: x\nword\n", "Is it?\n- Option A: x\n", "Needs your call\n", "**", "- Option A: x\n- Option B: y\nWhich one?\n"]) parseReport(t.repeat(Math.floor(19_900 / t.length)));
  pickedIn(" ".repeat(20_000) + "x", parseReport(ZH)!.ask!.options);
  expect(Date.now() - at < 700).toBe(true);
});

test("a question is known however it is written: every option is a button", () => {
  const H = "**已修好，还没合并**\n- 原因：缺少字段\n\n";
  const Q = "**需要你拍板：现在合并吗？**\n";
  const A = "- **方案 A**（推荐）：现在合并\n", B = "- **方案 B**：先不合并";
  const same: Record<string, string> = {
    "more in the brackets": Q + "- **方案 A**（推荐，改动最小）：现在合并\n" + B,
    "no colon": "**需要你拍板**\n\n现在合并吗？\n" + A + B,
    "a heading": "### 需要你拍板\n现在合并吗？\n\n" + A + B,
    "other words": "**请选择：现在合并吗？**\n" + A + B,
    "no such words": "现在合并吗？\n\n" + A + B,
    "details in paragraphs": Q + "- **方案 A**（推荐）：现在合并\n\n  马上生效\n\n" + B,
    "details on plain lines": Q + "**方案 A**（推荐）：现在合并\n马上生效\n\n**方案 B**：先不合并",
    "headings": Q + "\n#### 方案 A（推荐）\n现在合并\n\n#### 方案 B：先不合并",
    "letters": Q + "A. 现在合并（推荐）\nB. 先不合并",
    "bold alone": Q + "- **方案 A** 现在合并（推荐）\n- **方案 B** 先不合并",
  };
  for (const [what, t] of Object.entries(same)) {
    const r = parseReport(H + t);
    expect([what, r?.headline, r?.ask?.question, r?.ask?.options.map((o) => `${o.word}${o.key} ${o.title}${o.recommended ? " *" : ""}`)]).toEqual([what, "已修好，还没合并", "现在合并吗？", ["方案A 现在合并 *", "方案B 先不合并"]]);
  }
  expect(parseReport(H + same["more in the brackets"])!.ask!.options[0]!.detail).toBe("改动最小");
  expect(parseReport("**Needs your call: which?**\n- **Option A** (not recommended): x\n- **Option B**: y")!.ask!.options[0]).toEqual({ key: "A", word: "Option", title: "x", detail: "not recommended" });
  // No question: a list of what was tried, an option in a sentence, one missing behind code.
  for (const t of ["Tried both.\n- **Option A**: fast\n- **Option B**: small\n\nA won.", "Please confirm the date.\n1. Paid\n2. Sent", "**Needs your call: which?**\n- Option A: x\n- Option B: y\n```\nz\n```\n- Option C: z"]) expect([t, parseReport(t)?.ask]).toEqual([t, undefined]);
  // Nothing is lost around it.
  const all = choiceIn("Some words.\n\n**Needs your call: which?**\n- **Option A**: x\n- **Option B**: y\n\nMore words.")!;
  expect([all.before, all.after]).toEqual(["Some words.", "More words."]);
});

test("an option typed by its letter is that option; other words that begin alike aren't", () => {
  const o = parseReport(ZH)!.ask!.options;
  for (const t of ["B", "b", " 选 B", "选B吧", "B，先通知我", "我选方案 B", "go with B", "B 方案", "B please"]) expect([t, pickedIn(t, o)?.key]).toEqual([t, "B"]);
  const zh = parseReport("需要你拍板：用哪个？\n- 方案一：缓存\n- 方案二：队列")!.ask!.options;
  for (const [t, key] of [["方案一", "一"], ["选方案二吧", "二"], ["方案一，先别上线", "一"], ["方案一直没跑通", undefined], ["方案一样的话就不用改了", undefined]] as const) expect([t, pickedIn(t, zh)?.key]).toEqual([t, key]);
  for (const t of ["A new idea", "Build it", "A, B", "A，还有 B", "A: what does that change", "不选 A", "都行", "A few things first", "B站的数据呢", "I think A or B"]) expect([t, pickedIn(t, o)?.key]).toEqual([t, undefined]);
});

test("a question with more said after it in its turn, or beside a worker sent out, is a card all the same", async () => {
  const app = await thread();
  await app.press("label:Play a question, then more");
  await app.waitFor("label:/^Option A, Recommended: Keep it/");
  await app.waitFor("text:Noted it down.");
  await wait(400);
  await app.press("label:/^Option B: Drop it/");
  await app.waitFor("text:You chose B: Drop it");
  const u = (id: string, text: string) => ({ id, kind: "user" as const, text });
  const ask = "**Needs your call: Keep it?**\n- **Option A**: Yes\n- **Option B**: No";
  const b = inboxBubbles([{ id: "bot", title: "", general: true, working: true, items: [u("u", "Tidy up"), { id: "a", kind: "assistant", text: ask }, { id: "t", kind: "tool", name: "Bash", title: "x", status: "done" } as any, { id: "z", kind: "assistant", text: "Noted" }] }]) as any[];
  expect(b.map((x) => !!x.whole)).toEqual([false, true, false]);
});

test("news of a worker: a line, a card, or text", () => {
  expect(shapeOf("Merged; 6 files changed.", news)).toBe("line");
  expect(shapeOf("Merged; 6 files changed.", undefined)).toBe(undefined);
  expect(shapeOf("**It is fixed**", news)).toBe("line");
  expect(shapeOf("**It is fixed**\n- Next: merge", news)).toBe("card");
  expect(shapeOf("It asks whether to delete `dist`.", { ...news, event: "blocked" })).toBe(undefined);
  expect(shapeOf("Fixed.\n\nSome more on it.", news)).toBe(undefined);
  expect(shapeOf(ZH, undefined)).toBe("card");
});

test("a worker's note and the steps give way to the reply they brought; two notes answered at once stay", () => {
  const u = (id: string, text: string) => ({ id, kind: "user" as const, text });
  const a = (id: string, text: string) => ({ id, kind: "assistant" as const, text });
  const t = (id: string) => ({ id, kind: "tool" as const, name: "Bash", title: "x", status: "done" as const }) as any;
  const at = (items: any[], working = false) => [...newsRows(items, working, () => false)].map(([i, r]) => [i, r.at]);
  expect(at([u("n", NOTE), t("s"), a("r", "Merged.")])).toEqual([[0, "note"], [1, "step"], [2, "reply"]]);
  expect(at([u("n", NOTE), t("s"), a("r", "Merged.")], true)).toEqual([]);
  expect(at([u("n", NOTE), t("s")])).toEqual([]);
  expect(at([u("n", NOTE), u("m", NOTE), a("r", "Both merged.")])).toEqual([]);
  expect(at([u("n", NOTE), a("r", "Fixed.\n\nMore.")])).toEqual([]);
  expect(at([u("q", "Is it merged?"), a("r", "Merged.")])).toEqual([]);
  const b = inboxBubbles([{ id: "bot", title: "", general: true, items: [u("n", NOTE), a("r", ZH), u("q", "ok"), a("r2", "Good.")] }]) as any[];
  expect(b.map((x) => x.news?.title)).toEqual(["Fix login", undefined, undefined]);
  // A worker on another machine is found by its note.
  expect(noteWorker(NOTE, ["a", "buildbox:1a2b3c4d-0000"])).toBe("buildbox:1a2b3c4d-0000");
});

const chat = (...x: [string, string][]) => x.map(([kind, text], i) => ({ id: `x${i}`, kind: kind as any, text }));
const says = (items: any[], closed?: (id: string) => boolean) => Object.fromEntries([...answersIn(items, closed)].map(([k, a]) => [k, a.said]));
const MORE: [string, string][] = [["user", NOTE], ["assistant", "Merged."]];
const other = (head: string) => ZH.replace("Safari 登录已修好，还没合并", head);

test("an answer goes to its own question: the one above, the one it quotes, or the only one open", () => {
  const o = parseReport(ZH)!.ask!.options;
  expect(says(chat(["assistant", ZH]))).toEqual({});
  expect(says(chat(["assistant", ZH], ["user", "方案 B，但先通知我"]))).toEqual({ x0: "方案 B，但先通知我" });
  expect(pickedIn("方案 B，但先通知我", o)?.key).toBe("B");
  // ADE's notes are none, nor is thanks for later news.
  expect(says(chat(["assistant", ZH], ["user", NOTE]))).toEqual({});
  expect(says(chat(["assistant", ZH], ...MORE, ["user", "thanks"]))).toEqual({});
  expect(says(chat(["assistant", ZH], ...MORE, ["user", "> Safari 登录已修好，还没合并\n\n合并吧"]))).toEqual({ x0: "合并吧" });
  // An option named after other news: the only question open.
  expect(says(chat(["assistant", ZH], ...MORE, ["user", "方案 A"]))).toEqual({ x0: "方案 A" });
  expect(says(chat(["assistant", ZH], ["assistant", other("别的")], ...MORE, ["user", "方案 A"]))).toEqual({});
  expect(says(chat(["assistant", ZH], ["assistant", other("别的")], ...MORE, ["user", "方案 A"]), (id) => id === "x0")).toEqual({ x1: "方案 A" });
  // A question back, or a command, settles nothing.
  for (const t of ["What does live mean?", "现在合并会怎样？", "/compact"]) expect(says(chat(["assistant", ZH], ["user", t]))).toEqual({});
  expect(says(chat(["assistant", ZH], ["user", "What?"], ["assistant", "It is."], ["user", "方案 B"]))).toEqual({ x0: "方案 B" });
});

test("a quote of a reply that asks nothing answers nothing; a word more keeps the choice; a named option wins over a question", () => {
  const s = ZH.replace("Safari 登录已修好，还没合并", "Fixed the login on Safari");
  expect(says(chat(["assistant", s], ["assistant", "**Fixed**\n\nThe docs."], ["user", "> Fixed\n\ngreat, thanks"]))).toEqual({});
  expect(says(chat(["assistant", ZH], ["user", "方案 B"], ["user", "and a taxi"]))).toEqual({ x0: "方案 B" });
  expect(says(chat(["assistant", ZH], ["user", "Option A. Can you tell me when it is live?"]))).toEqual({ x0: "Option A. Can you tell me when it is live?" });
});

test("one answer closes one question, also when their outcomes begin alike", () => {
  const two = (a: string, b: string, quote: string) => says(chat(["assistant", other(a)], ["assistant", other(b)], ["user", `> ${quote}\n\n方案 A`]));
  expect(two("Fixed the login on Safari", "Fixed", "Fixed")).toEqual({ x1: "方案 A" });
  expect(two("Fixed", "Fixed the login on Safari", "Fixed")).toEqual({ x0: "方案 A" });
  expect(two("Fixed", "Fixed", "Fixed")).toEqual({ x1: "方案 A" });
});

test("sentences about options are no buttons; long runs of spaces cost nothing", () => {
  expect(parseReport("**Done**\n\nNeeds your call: pick one\nOption A is cheaper than Option B\nOption B is faster")!.ask).toBe(undefined);
  const gap = " ".repeat(15_000);
  const at = Date.now();
  for (const t of [`# a${gap}b`, `Needs your call: a${gap}b`, `**Done**\n${gap}x`, `**Done**\n- a:${gap}b`]) parseReport(t);
  expect(Date.now() - at < 500).toBe(true);
});

test("a project whose name has a bracket still has its worker's news", () => {
  expect(shapeOf("Merged.", newsRows([{ id: "n", kind: "user", text: NOTE.replace("· app)", "· app (copy))") }, { id: "r", kind: "assistant", text: "Merged." }] as any, false, () => false).get(1)?.news)).toBe("line");
});

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const OPTS = { platform: "macos", width: 1280, height: 820 } as const;
const sent = (app: App): [string, any][] => JSON.parse(app.texts().find((t) => t.startsWith("sent: "))!.slice(6));
const thread = async (o: object = {}) => {
  const app = await open("test/WorkHarness.tsx", { ...OPTS, ...o });
  await app.waitFor("label:/^app, Project thread/");
  await app.press("label:Play reports");
  await app.press("label:/^app, Project thread/");
  await app.waitFor("text:Safari login is fixed, not merged yet");
  return app;
};

test("in a project's thread: the card, routine news as a line, the notes gone until asked for", async () => {
  const app = await thread();
  await app.waitFor("text:Merged; 6 files changed.");
  await app.waitUntil(() => !app.texts().some((t) => /finished its turn/.test(t)));
  for (const t of ["Cause", "Checks", "Merge now?", "Recommended"]) expect(app.texts()).toContain(t);
  // The worker's own words, as they were then.
  await app.press("label:Full Report");
  await app.waitFor("text:/Set it to Lax/");
  expect(app.texts().some((t) => /A later turn/.test(t))).toBe(false);
  await app.press("label:Hide Report");
  await app.waitUntil(() => !app.texts().some((t) => /Set it to Lax/.test(t)));
  await app.press("label:Fix login on Safari: open the worker >> nth=0");
  await app.waitFor("label:Back to Work");
});

test("an option is an answer: sent once, quoting the question as more came since; the reminder goes", async () => {
  const app = await thread();
  await new Promise((r) => setTimeout(r, 400));
  await app.press("label:/^Option A, Recommended/");
  await app.press("label:/^Option B/").catch(() => {});
  await app.waitFor("text:You chose A: Merge now");
  await app.waitUntil(() => sent(app).some(([m]) => m === "agents.send"));
  const s = sent(app).filter(([m]) => m === "agents.send");
  expect(s.length).toBe(1);
  expect(s[0][1].id).toBe("bot-app");
  expect(s[0][1].text).toBe("> Safari login is fixed, not merged yet\n\nOption A: Merge now");
  expect(app.shows("label:/question waits for you/")).toBe(false);
  // Only once it has arrived; the second then says it takes the first one's place.
  await app.waitFor("label:Choose Again");
  await wait(50);
  await app.press("label:Choose Again");
  await app.waitFor("label:/^Option B/");
  await app.press("label:/^Option B/");
  await app.waitFor("text:You chose B: Not yet");
  await app.waitUntil(() => sent(app).some(([, p]) => /Option B: Not yet \(instead of Option A\)$/.test(p.text ?? "")));
});

test("an answer that couldn't be sent gives the options back; Retry then closes it, another option replaces it", async () => {
  for (const next of ["Retry", "B"]) {
    const app = await thread();
    await app.press("label:Play send fails");
    await wait(400);
    await app.press("label:/^Option A, Recommended/");
    await app.waitUntil(() => sent(app).some(([m]) => m === "agents.send"));
    await app.waitFor("label:/^Option A, Recommended/");
    await app.waitFor("label:Retry");
    await app.press("label:Play sends work");
    if (next === "Retry") {
      await app.press("label:Retry");
      await app.waitFor("text:You chose A: Merge now");
      await wait(600);
      expect(app.texts()).toContain("You chose A: Merge now");
    } else {
      await app.press("label:/^Option B/");
      await app.waitFor("text:You chose B: Not yet");
      await app.waitUntil(() => !app.shows("label:Retry"));
    }
  }
});

test("an answer still in the queue: Choose Again takes it back, and so does Remove", async () => {
  for (const back of ["label:Choose Again", "label:/^Remove/"]) {
    const app = await thread();
    await app.press("label:Play thread works");
    await wait(400);
    await app.press("label:/^Option A, Recommended/");
    await app.waitFor("text:You chose A: Merge now");
    await app.waitFor("label:Choose Again");
    await app.press(back);
    await app.waitFor("label:/^Option B/");
    expect(sent(app).some(([m]) => m === "agents.send")).toBe(false);
    await app.waitUntil(() => !app.texts().includes("Option A: Merge now"));
  }
});

test("words begun, then an option pressed: the quote goes, and the next message is no answer", async () => {
  const app = await thread();
  await wait(400);
  await app.press("label:Answer in Your Own Words");
  await app.waitFor("label:/^Replying to /");
  await app.press("label:/^Option B/");
  await app.waitFor("text:You chose B: Not yet");
  expect(app.shows("label:/^Replying to /")).toBe(false);
});

test("a long jump is there at once: no glide over many rows", () => {
  expect([glides(2, 5), glides(40, 2), glides(-1, 3)]).toEqual([true, false, false]);
});

test("the reminder: only for a question out of sight; put away, a second press at once leaves the next", async () => {
  const app = await open("test/WorkHarness.tsx", { ...OPTS, height: 420 });
  await app.waitFor("label:/^app, Project thread/");
  await app.press("label:Play many questions");
  await app.press("label:/^app, Project thread/");
  await app.waitFor("label:/^3 questions wait for you: First\\?/");
  await app.press("label:Mark as Answered");
  await app.press("label:Mark as Answered");
  await app.waitFor("label:/^2 questions wait for you: Second\\?/");
  await wait(800);
  await app.press("label:/^2 questions wait for you/");
  await wait(900);
  expect(app.shows("label:/questions? waits? for you: Second/")).toBe(false);
});

test("in your own words: a reply to that very question, after other news", async () => {
  const app = await thread();
  await app.press("label:Answer in Your Own Words");
  await app.waitFor("label:/^Replying to .*: Safari login is fixed, not merged yet/");
  await app.type("label:/^Message/", "Merge it, but tell me when the callback is checked");
  await app.press("label:Send");
  await app.waitFor("text:Answered");
  expect(sent(app).filter(([m]) => m === "agents.send").at(-1)![1].text).toBe("> Safari login is fixed, not merged yet\n\nMerge it, but tell me when the callback is checked");
});

test("the same card in the main chat, with Reply; Find shows the text itself", async () => {
  const app = await thread();
  await app.press("label:/^Shepherd, /");
  await app.waitFor("text:Which hotel?");
  await app.waitFor("label:Reply");
  await new Promise((r) => setTimeout(r, 400));
  await app.press("label:/^Option B/");
  await app.waitFor("text:You chose B: The quiet one");
  expect(sent(app).filter(([m]) => m === "agents.send").at(-1)![1]).toMatchObject({ id: "bot", text: "Option B: The quiet one" });
});
