// Translation in the chats (Settings ▸ Translation): in place and back again for replies and
// thoughts; the user's messages sent in another language while their bubble keeps their words.
import { expect, open, test, type App } from "nsh/test";
import { bindSent } from "./src/lib/sent";

const OPTS = { platform: "macos", width: 1180, height: 860 } as const;
const start = async (then: string, colorScheme: "light" | "dark" = "light") => {
  const app = await open("test/TranslateHarness.tsx", { ...OPTS, colorScheme });
  await app.waitFor("text:Do login");
  await app.press(then);
  return app;
};
const readout = (app: App, name: string) => JSON.parse(app.texts().find((t) => t.startsWith(`${name}: `))!.slice(name.length + 2));
const inChat = async (app: App) => {
  await app.press("Do login");
  await app.waitFor("text:Why does login fail?");
};

test("without an engine the chat has no translate controls", async () => {
  const app = await start("Do login");
  await app.waitFor("text:Why does login fail?");
  expect(app.count("label:Translate")).toBe(0);
  expect(app.count("label:Copy") > 0).toBe(true);
});

for (const scheme of ["light", "dark"] as const)
  test(`a reply is translated in place, all its messages, and back (${scheme})`, async () => {
    const app = await start("Do engine", scheme);
    await inChat(app);
    await app.press("label:Translate");
    await app.waitFor("text:Show Original");
    expect(readout(app, "asks")).toEqual(["read Simplified Chinese: I read `src/login.tsx` first.", "read Simplified Chinese: The cookie is **stale** after a restart."]);
    await app.press("text:Show Original");
    await app.waitFor("label:Show Translation");
    expect(app.count("text:Show Original")).toBe(0);
    // Again: from what is held, nothing asked.
    await app.press("label:Show Translation");
    await app.waitFor("text:Show Original");
    expect(readout(app, "asks").length).toBe(2);
  });

test("a thought is translated once opened", async () => {
  const app = await start("Do engine");
  await inChat(app);
  const before = app.count("label:Translate");
  await app.press("label:Thinking");
  await app.waitUntil(() => app.count("label:Translate") === before + 1);
  await app.press("text:Translate");
  await app.waitFor("text:Simplified Chinese: The session cookie may be stale.");
});

test("replies are translated by themselves once that is on", async () => {
  const app = await start("Do reading");
  await inChat(app);
  await app.waitFor("text:Show Original");
  expect(readout(app, "asks").length).toBe(2);
});

for (const scheme of ["light", "dark"] as const)
  test(`a message goes translated; its bubble keeps the user's words and shows what was sent (${scheme})`, async () => {
    const app = await start("Do sending", scheme);
    await inChat(app);
    await app.type("Message", "修一下登录");
    await app.keyboard.press("enter");
    await app.waitFor("text:Translating to English…");
    expect(readout(app, "sends")).toEqual([]);
    await app.waitUntil(() => readout(app, "sends").length === 1);
    expect(readout(app, "sends")).toEqual(["English: 修一下登录"]);
    // (Its row, half a second later.)
    await app.wait(700);
    await app.waitFor("label:Sent in English");
    expect(app.texts()).toContain("修一下登录");
    await app.press("label:Sent in English");
    await app.waitFor("text:English: 修一下登录");
    // Taken back to edit: the user's own words.
    await app.press("Do go back");
    await app.waitUntil(() => app.texts().includes("draft: 修一下登录"));
  });

test("a failed translation isn't sent and stays in the field; the original goes when asked", async () => {
  const app = await start("Do sending");
  await inChat(app);
  await app.type("Message", "看看 [down]");
  await app.keyboard.press("enter");
  await app.waitFor("text:Not sent. OpenRouter refused the API key.");
  expect(readout(app, "sends")).toEqual([]);
  expect(app.texts()).toContain("draft: 看看 [down]");
  await app.press("label:Send Original");
  await app.waitUntil(() => readout(app, "sends").length === 1);
  expect(readout(app, "sends")).toEqual(["看看 [down]"]);
});

test("a command goes as typed", async () => {
  const app = await start("Do sending");
  await inChat(app);
  await app.type("Message", "/compact 保留重点");
  await app.keyboard.press("enter");
  await app.waitUntil(() => readout(app, "sends").length === 1);
  expect(readout(app, "sends")).toEqual(["/compact 保留重点"]);
  expect(readout(app, "asks")).toEqual([]);
});

test("a new agent's first message goes translated", async () => {
  const app = await start("Do sending");
  await app.press("Do new");
  await app.waitFor("text:What should we work on?");
  await app.type("First message for Claude Code", "加个深色模式");
  await app.keyboard.press("enter");
  await app.waitUntil(() => readout(app, "create").length === 1);
  expect(readout(app, "create")).toEqual(["English: 加个深色模式"]);
});

test("each session has its own switch: off at first, on in the one it is pressed in, and off again", async () => {
  const app = await start("Do engine");
  await inChat(app);
  await say(app, "先不翻译");
  await app.waitUntil(() => readout(app, "sends").length === 1);
  expect([readout(app, "sends"), readout(app, "asks")]).toEqual([["先不翻译"], []]);
  await app.press("label:Translate My Messages");
  await app.waitFor("label:Sends in English. Change");
  expect(readout(app, "saved").sessions).toEqual(["a1"]);
  await say(app, "修一下登录");
  await app.waitUntil(() => [...readout(app, "sends"), ...readout(app, "asks")].length >= 2);
  // Another one's, here on another machine, go as typed.
  await app.press("Do other");
  await app.waitFor("label:Translate My Messages");
  await say(app, "也不翻译");
  await app.waitUntil(() => readout(app, "sends").includes("也不翻译") || readout(app, "to").includes("buildbox:b1"));
  expect(readout(app, "asks")).toEqual(["send English: 修一下登录"]);
  await app.press("Do login");
  await app.waitFor("label:Sends in English. Change");
  await app.press("label:Sends in English. Change");
  await app.press("text:Stop Translating My Messages");
  await app.waitFor("label:Translate My Messages");
  expect(readout(app, "saved").sessions).toEqual([]);
});

test("a new agent keeps the choice it was started with; the next one starts with it off", async () => {
  const app = await start("Do engine");
  await app.press("Do new");
  await app.waitFor("text:What should we work on?");
  await app.press("label:Translate My Messages");
  await app.type("First message for Claude Code", "加个深色模式");
  await app.keyboard.press("enter");
  await app.waitUntil(() => readout(app, "create").length === 1);
  expect(readout(app, "create")).toEqual(["English: 加个深色模式"]);
  await app.waitUntil(() => readout(app, "saved").sessions?.length === 1);
  await app.waitFor("label:Sends in English. Change");
  await app.press("Do new");
  await app.waitFor("text:What should we work on?");
  await app.waitFor("label:Translate My Messages");
});

test("a new agent's choice is the one showing when it has started; another screen opened meanwhile has its own", async () => {
  const sessions = (app: App) => readout(app, "saved").sessions ?? [];
  const begin = async (on: boolean) => {
    const app = await start("Do engine");
    await app.press("Do new app");
    await app.waitFor("text:What should we work on?");
    if (on) await app.press("label:Translate My Messages");
    await app.type("First message for Claude Code", "My draft");
    await app.press("Do slow start");
    await app.press("label:Start Claude Code");
    await app.wait(100);
    return app;
  };
  // Turned on while it starts.
  const late = await begin(false);
  await late.press("label:Translate My Messages");
  await late.waitUntil(() => sessions(late).length === 1);
  expect(readout(late, "create")).toEqual(["My draft"]);
  await late.press("Do new");
  await late.waitFor("label:Translate My Messages");
  // On, and another screen while it starts: that one is off and stays so.
  const two = await begin(true);
  await two.press("Do ask blog");
  await two.waitFor("label:Translate My Messages");
  await two.waitUntil(() => sessions(two).length === 1);
  await two.wait(200);
  expect(two.count("label:Translate My Messages")).toBe(1);
  expect(readout(two, "create")).toEqual(["English: My draft"]);
});

test("a start that fails: its words come back with how they go, wherever they come back to", async () => {
  const OFF = "label:Translate My Messages", ON = "label:Sends in English. Change";
  const begin = async (then?: string) => {
    const app = await start("Do engine");
    await app.press("Do new app");
    await app.waitFor("text:What should we work on?");
    await app.press(OFF);
    await app.type("First message for Claude Code", "第一个");
    await app.press("Do slow start");
    await app.press("Do fail");
    await app.press("label:Start Claude Code");
    await app.wait(100);
    if (then) await app.press(then);
    return app;
  };
  const done = (app: App) => app.waitUntil(() => app.texts().includes("starting: false"), { timeout: 6000 });
  // New Agent again meanwhile: the field is still that message's.
  const again = await begin("Do new app");
  await done(again);
  expect([readout(again, "field")[0], again.count(ON)]).toEqual(["第一个", 1]);
  // A request meanwhile: it goes as typed, and the words set aside keep their choice.
  const ask = await begin("Do ask blog");
  await ask.waitFor(OFF);
  await done(ask);
  expect([readout(ask, "field")[0], ask.count(OFF)]).toEqual(["[create] blog map", 1]);
  await ask.press("Do new app");
  await ask.waitUntil(() => readout(ask, "field")[0] === "第一个");
  await ask.waitFor(ON);
});

test("words typed while an agent starts keep the switch they are typed under", async () => {
  const app = await start("Do engine");
  await app.press("Do new app");
  await app.waitFor("text:What should we work on?");
  await app.press("label:Translate My Messages");
  await app.type("First message for Claude Code", "第一个");
  await app.press("Do slow start");
  await app.press("label:Start Claude Code");
  await app.waitFor("text:Translating to English…");
  await app.waitUntil(() => !app.texts().includes("Translating to English…"), { timeout: 6000 });
  await app.press("Do new app");
  await app.type("First message for Claude Code", "第二个");
  await app.waitUntil(() => readout(app, "saved").sessions?.length === 1, { timeout: 6000 });
  await app.waitUntil(() => app.texts().includes("starting: false"));
  await app.press("Do new");
  await app.waitFor("label:Sends in English. Change");
  expect(readout(app, "field")[0]).toContain("第二个");
});

test("a request's own switch: turned on and off there, the first message still goes translated", async () => {
  const OFF = "label:Translate My Messages", ON = "label:Sends in English. Change";
  const app = await start("Do engine");
  await app.press("Do new app");
  await app.waitFor("text:What should we work on?");
  await app.press(OFF);
  await app.type("First message for Claude Code", "第一个");
  await app.press("Do hold");
  await app.press("label:Start Claude Code");
  await app.waitFor("text:Translating to English…");
  await app.press("Do ask blog");
  await app.waitFor(OFF);
  await app.press(OFF);
  await app.press(ON);
  await app.press("text:Stop Translating My Messages");
  await app.waitFor(OFF);
  await app.press("Do let go");
  await app.waitUntil(() => readout(app, "create").length === 1, { timeout: 6000 });
  expect(readout(app, "create")).toEqual(["English: 第一个"]);
  await app.waitUntil(() => readout(app, "saved").sessions?.length === 1);
  expect(app.count(OFF)).toBe(1);
});

test("one sent as typed that failed isn't told from the translated one that follows", async () => {
  const app = await start("Do engine");
  await inChat(app);
  await app.press("Do fail");
  await say(app, "Continue");
  await app.waitFor("text:Not sent");
  await app.press("Do fail");
  await app.press("Do clear");
  await app.press("label:Translate My Messages");
  await say(app, "继续");
  await app.waitUntil(() => readout(app, "sends").length === 1, { timeout: 6000 });
  await app.wait(700);
  expect(app.texts()).toContain("继续");
  expect(app.texts()).not.toContain("Continue");
});

test("the switch is never cut off: a narrow row with the context meter, off and on", async () => {
  for (const width of [380, 420, 480, 560]) {
    const app = await start("Do engine");
    await inChat(app);
    await app.press("Do usage");
    await app.waitUntil(() => app.texts().includes("42%"));
    // (Its controls need the room, the chat doesn't.)
    await app.setViewport(width, 860);
    for (const label of ["label:Translate My Messages", "label:Sends in English. Change"]) {
      if (label.includes("Sends")) await app.press("label:Translate My Messages");
      await app.waitFor(label);
      await app.wait(100);
      const at = (s: string) => app.layout(s)!;
      // (The mode's glyph shows too; its chevron may not, where there is least room.)
      const [me, send, mode] = [at(label), at("label:Send"), at("label:Default permissions. Change")];
      expect([width, me.width >= 24, me.x + me.width <= send.x, mode.x + 24 <= me.x]).toEqual([width, true, true, true]);
    }
  }
});

test("turned on or off, the field has the keys; turned off while one is translated, it stays in the field", async () => {
  const app = await start("Do engine");
  await inChat(app);
  await app.type("Message", "等 [hang]");
  await app.press("label:Translate My Messages");
  await app.wait(50);
  await app.keyboard.press("enter");
  await app.waitFor("text:Translating to English…");
  await app.press("label:Sends in English. Change");
  await app.press("text:Stop Translating My Messages");
  await app.waitFor("label:Translate My Messages");
  await app.waitUntil(() => !app.texts().includes("Translating to English…"));
  expect([readout(app, "sends"), app.texts().includes("draft: 等 [hang]")]).toEqual([[], true]);
  await app.wait(400);
  await app.keyboard.press("enter");
  await app.waitUntil(() => readout(app, "sends").length === 1);
  expect(readout(app, "sends")).toEqual(["等 [hang]"]);
});

test("the same word as typed, then translated right after: each bubble keeps its own", async () => {
  const app = await start("Do engine");
  await inChat(app);
  await say(app, "Continue");
  await app.waitUntil(() => readout(app, "sends").length === 1);
  await app.press("label:Translate My Messages");
  await say(app, "继续");
  await app.waitUntil(() => [...readout(app, "asks")].length === 1);
  await app.wait(2500);
  await app.press("Do rest");
  await app.wait(700);
  const rows = app.texts().filter((t) => t === "Continue" || t === "继续");
  expect(rows).toEqual(["Continue", "继续"]);
});

test("another request opened while the first is translated or starts: each keeps its own place, text and files", async () => {
  for (const when of ["translating", "starting"]) {
    const app = await start(when === "translating" ? "Do sending" : "Do new app");
    await app.press("Do new app");
    await app.waitFor("text:What should we work on?");
    await app.press("Do attach");
    await app.type("First message for Claude Code", "My draft");
    await app.press("Do slow start");
    await app.press("label:Start Claude Code");
    await app.wait(100);
    if (when === "starting") await app.type("First message for Claude Code", " and more");
    await app.press("Do ask blog");
    await app.waitUntil(() => readout(app, "field")[0] === "[create] blog map");
    expect(readout(app, "field")[1]).toEqual([]);
    await app.waitUntil(() => readout(app, "made").length === 1);
    await app.wait(1600);
    const [cwd, prompt] = readout(app, "made")[0];
    expect(cwd).toBe("/home/ade/app");
    expect(/My draft/.test(prompt) && !/more|blog/.test(prompt)).toBe(true);
    expect(/notes\.txt/.test(JSON.stringify(readout(app, "made")[0]))).toBe(true);
    expect(readout(app, "field")).toEqual(["[create] blog map", []]);
    // Another place: the request goes, what was typed on is back; what was sent isn't.
    await app.press("Do new app");
    await app.waitUntil(() => readout(app, "field")[0] === (when === "starting" ? "and more" : ""));
    expect(readout(app, "made").length).toBe(1);
  }
});

for (const scheme of ["light", "dark"] as const)
  test(`Settings: the engine, its key, model and languages (${scheme})`, async () => {
    const app = await start("Do settings", scheme);
    await app.waitFor("text:Translate with");
    expect(app.texts()).not.toContain("API key");
    await app.press("Do sending");
    await app.waitFor("text:API key");
    await app.press("label:API key");
    await app.type("API key", "sk-or-test");
    await app.keyboard.press("enter");
    await app.waitFor("text:Saved");
    await app.press("label:Translate a Sentence");
    await app.waitUntil(() => app.texts().some((t) => t.startsWith("Simplified Chinese: The build passed at")));
    await app.press("label:Model: acme/small");
    await app.press("text:zeta/translate");
    await app.waitUntil(() => readout(app, "saved").models.openrouter === "zeta/translate");
    await app.press("Do chinese");
    await app.waitFor("text:自动翻译回复");
  });

test("the Inbox: a bubble translated and back", async () => {
  const app = await start("Do engine");
  await app.press("Do inbox");
  await app.waitFor("text:Noted, number 11.");
  await app.press("label:Translate >> nth=0");
  await app.waitFor("text:Show Original");
  await app.press("text:Show Original");
  await app.waitUntil(() => app.count("text:Show Original") === 0);
});

test("a send is behind one message each, in order, never by its words alone", () => {
  const x = (at: number, original: string) => ({ agent: "a", at, text: "Continue", original, to: "English" });
  const m = (id: string, ms: number, text = "Continue") => ({ id, ms, text });
  const of = (map: Map<string, { original: string }>) => [...map].map(([id, s]) => `${id}=${s.original}`);
  const sent = [x(1000, "继续"), x(2000, "接着做")];
  // Both waited and came later; the user's own "Continue" before and after isn't one of them.
  expect(of(bindSent(sent, [m("own", 100), m("m1", 5000), m("m2", 6000), m("own2", 7000)], 50))).toEqual(["m1=继续", "m2=接着做"]);
  // With where it came from, a quote and a file.
  expect(of(bindSent(sent.slice(0, 1), [m("q", 1500, "[From the Inbox] > Which one?\n\nContinue\n/tmp/a.txt")], 50))).toEqual(["q=继续"]);
  // Sent before what the chat holds: its row may be further back.
  expect(of(bindSent(sent.slice(0, 1), [m("m3", 9000)], 50, 8000))).toEqual([]);
});

const say = async (app: App, text: string) => {
  await app.type("Message", text);
  await app.keyboard.press("enter");
};

test("two messages that are the same in English each keep their own words; ↑ brings them back", async () => {
  const app = await start("Do sending");
  await inChat(app);
  for (const [i, t] of ["继续", "接着做"].entries()) {
    await say(app, t);
    await app.waitUntil(() => readout(app, "sends").length === i + 1);
    // (The fake core answers, and starts the turn, half a second later.)
    await app.wait(700);
    await app.press("Do rest");
    await app.waitFor(`text:${t}`);
  }
  expect(readout(app, "sends")).toEqual(["Continue", "Continue"]);
  expect(app.texts().filter((t) => t === "继续" || t === "接着做")).toEqual(["继续", "接着做"]);
  await app.type("Message", "");
  await app.keyboard.press("up");
  await app.waitUntil(() => app.texts().includes("draft: 接着做"));
});

test("a translation that hangs: Cancel keeps the message, Escape too, Send Original sends it", async () => {
  const app = await start("Do sending");
  await inChat(app);
  await say(app, "等 [hang]");
  await app.waitFor("text:Translating to English…");
  await app.press("label:Cancel");
  await app.waitUntil(() => !app.texts().includes("Translating to English…"));
  expect(app.texts()).toContain("draft: 等 [hang]");
  await app.type("Message", "");
  await app.keyboard.press("enter");
  await app.waitFor("text:Translating to English…");
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.texts().includes("Translating to English…"));
  expect(readout(app, "sends")).toEqual([]);
  await app.keyboard.press("enter");
  await app.waitFor("text:Translating to English…");
  await app.press("label:Send Original");
  await app.waitUntil(() => readout(app, "sends").length === 1);
  expect(readout(app, "sends")).toEqual(["等 [hang]"]);
});

test("Inbox: a reply taken back while its message is translated isn't one any more", async () => {
  const app = await start("Do sending");
  await app.press("Do inbox");
  await app.waitFor("text:Noted, number 11.");
  await app.press("label:Reply >> nth=0");
  await app.waitFor("label:Cancel Reply");
  await say(app, "好的");
  await app.waitFor("text:Translating to English…");
  await app.press("label:Cancel Reply");
  await app.waitUntil(() => readout(app, "to").length === 1);
  expect(app.texts().some((t) => t.startsWith("sends: ") && t.includes(">"))).toBe(false);
});

test("a new agent: a file taken off while its message is translated doesn't go", async () => {
  const app = await start("Do sending");
  await app.press("Do new");
  await app.waitFor("text:What should we work on?");
  await app.press("Do attach");
  await app.waitFor("text:notes.txt");
  await app.type("First message for Claude Code", "看文件");
  await app.keyboard.press("enter");
  await app.waitFor("text:Translating to English…");
  await app.press("label:Remove notes.txt");
  await app.waitUntil(() => readout(app, "create").length === 1);
  expect(readout(app, "create")).toEqual(["English: 看文件"]);
});

test("a narrow window keeps Send in the composer, with the language as its glyph", async () => {
  const app = await open("test/TranslateHarness.tsx", { ...OPTS, width: 560 });
  await app.waitFor("text:Do login");
  await app.press("Do sending");
  await inChat(app);
  await app.waitUntil(() => !app.texts().includes("Hand Over"));
  const find = (n: any): any => (n.accessibilityLabel === "Send" || n.label === "Send" ? n : (n.children ?? []).map(find).find(Boolean));
  const send = app.layoutTree().map(find).find(Boolean) ?? app.layout("label:Send");
  const box = send.frame ?? send;
  expect([box.x > 0 && box.x + box.width <= 560, Math.round(box.width)]).toEqual([true, 26]);
  expect(app.count("label:Sends in English. Change")).toBe(1);
  expect(app.texts()).not.toContain("English");
});

test("on its way, a message already shows the user's words; Retry sends it again as theirs", async () => {
  const app = await start("Do sending");
  await inChat(app);
  await say(app, "修一下登录");
  await app.waitUntil(() => readout(app, "sends").length === 1);
  // (Before the core has its row, too.)
  expect(app.texts().filter((t) => t === "English: 修一下登录")).toEqual([]);
  expect(app.texts()).toContain("修一下登录");
  await app.wait(700);
  await app.press("Do answer");
  await app.press("Do rest");
  await app.waitFor("label:Retry: send the same message again");
  await app.press("label:Retry: send the same message again");
  await app.waitUntil(() => readout(app, "sends").length === 2);
  await app.wait(700);
  expect(readout(app, "sends")).toEqual(["English: 修一下登录", "English: 修一下登录"]);
  expect(app.texts().filter((t) => t === "修一下登录").length).toBe(2);
  await app.press("Do rest");
  await app.type("Message", "");
  await app.keyboard.press("up");
  await app.waitUntil(() => app.texts().includes("draft: 修一下登录"));
});

test("Inbox: the answer goes to the thread it was written for, whatever is picked meanwhile", async () => {
  const app = await start("Do sending");
  await app.press("Do inbox");
  await app.waitFor("text:Noted, number 11.");
  await app.press("Do reply app");
  await app.waitFor("label:Cancel Reply");
  await app.press("Do hold");
  await say(app, "同意");
  await app.waitFor("text:Translating to English…");
  await app.press("label:Reply >> nth=0");
  await app.press("Do let go");
  await app.waitUntil(() => readout(app, "to").length === 1);
  expect(readout(app, "to")).toEqual(["bot-app"]);
  // The one picked since is still there, for the next message.
  expect(app.count("label:Cancel Reply")).toBe(1);
});

for (const [what, press] of [["handed to Shepherd", "Do hand over"], ["archived", "Do archive"]] as const)
  test(`a message isn't sent to an agent ${what} while it was translated`, async () => {
    const app = await start("Do sending");
    await inChat(app);
    await say(app, "修一下");
    await app.waitFor("text:Translating to English…");
    await app.press(press);
    await app.wait(2000);
    expect(readout(app, "sends")).toEqual([]);
    expect(app.texts()).toContain("draft: 修一下");
  });

test("a new agent: Escape takes the message back; picking Terminal meanwhile starts nothing", async () => {
  const app = await start("Do sending");
  await app.press("Do new");
  await app.waitFor("text:What should we work on?");
  await app.type("First message for Claude Code", "删掉旧文件");
  await app.keyboard.press("enter");
  await app.waitFor("text:Translating to English…");
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.texts().includes("Translating to English…"));
  await app.wait(100);
  await app.keyboard.press("enter");
  await app.waitFor("text:Translating to English…");
  await app.press("Do terminal");
  await app.wait(2000);
  expect(readout(app, "create")).toEqual([]);
});

test("a reply streams into a long chat with translated messages without a stall", async () => {
  const app = await start("Do sending");
  await app.press("Do long");
  await app.press("Do login");
  await app.waitFor("text:Reply 2499.");
  await app.press("Do stream");
  await app.waitUntil(() => readout(app, "took") > 0);
  console.log("ms per update", readout(app, "took"));
  expect(readout(app, "took") < 120).toBe(true);
});

test("a plain message of the same words, sent just before, isn't taken for the translated one", () => {
  const x = (at: number, original: string) => ({ agent: "a", at, text: "Continue", original, to: "" });
  const map = bindSent([x(100, ""), x(1000, "继续")], [{ id: "own", ms: 150, text: "Continue" }, { id: "m", ms: 1100, text: "Continue" }], 3000);
  expect([map.get("own")!.original, map.get("m")!.original]).toEqual(["", "继续"]);
});

test("a message that failed, then its translation typed as it is: the bubble shows what was typed", async () => {
  const app = await start("Do sending");
  await inChat(app);
  await app.press("Do fail");
  await say(app, "继续");
  await app.waitFor("text:Not sent");
  expect(app.texts()).toContain("继续");
  await app.press("Do fail");
  await app.press("Do clear");
  await app.type("Message", "Continue");
  await app.keyboard.press("enter");
  await app.waitUntil(() => readout(app, "sends").length === 1);
  await app.wait(700);
  expect(app.texts()).toContain("Continue");
  expect(app.texts()).not.toContain("继续");
});

test("a file added while a message is translated: waited for; one that fails holds the message", async () => {
  const app = await start("Do sending");
  await inChat(app);
  await say(app, "看日志");
  await app.waitFor("text:Translating to English…");
  await app.press("Do paste");
  await app.waitFor("text:Waiting for the attached file…");
  await app.press("Do file fails");
  await app.waitUntil(() => app.texts().some((t) => t.startsWith("Not sent: a file couldn't be attached.")));
  expect(readout(app, "sends")).toEqual([]);
  expect(app.texts()).toContain("draft: 看日志");
  await app.type("Message", "");
  await app.keyboard.press("enter");
  await app.press("Do paste");
  await app.waitFor("text:Waiting for the attached file…");
  await app.press("Do file comes");
  await app.waitUntil(() => readout(app, "sends").length === 1);
  expect(readout(app, "sends")).toEqual(["English: 看日志\n/tmp/up/up.txt"]);
});

test("Inbox: a reply taken off and another begun while it is translated goes to that one", async () => {
  const app = await start("Do sending");
  await app.press("Do inbox");
  await app.waitFor("text:Noted, number 11.");
  await app.press("label:Reply >> nth=0");
  await app.waitFor("label:Cancel Reply");
  await app.press("Do hold");
  await say(app, "同意");
  await app.waitFor("text:Translating to English…");
  await app.press("label:Cancel Reply");
  await app.press("Do reply app");
  await app.press("Do let go");
  await app.waitUntil(() => readout(app, "to").length === 1);
  expect(readout(app, "to")).toEqual(["bot-app"]);
});
