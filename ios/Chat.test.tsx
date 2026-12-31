// A chat on the fake Mac (test/fake-mac.ts): the messages with tool rows folded, a reply streamed
// live, sending, stopping, answering a permission prompt by tap, and Shepherd's main chat.
import { expect, open, test, type App } from "nsh/test";

const readout = (app: App, name: string) => (app.texts().find((t) => t.startsWith(`${name}: `)) ?? "").slice(name.length + 2);

async function openLogin(app: App) {
  await app.waitFor("label:Connected to Studio");
  await app.press("label:/^Agents(, needs you)?$/");
  await app.press("label:Fix the login form, Idle");
  await app.waitFor("text:Fix the login form >> nth=0");
  await app.waitFor("label:Read src/login.tsx, done");
}

const json2 = (app: any, name: string) => JSON.parse(readout(app, name));

test("open a chat: Markdown reply, a folded tool row that opens, what runs it", async () => {
  const app = await open("test/PairedHarness.tsx");
  await openLogin(app);
  expect(readout(app, "calls")).toContain("chat.open");
  expect(app.texts().some((t) => t.includes("never enabled"))).toBe(true);
  expect(app.shows("text:export function Login() {}")).toBe(false);
  await app.press("label:Read src/login.tsx, done");
  await app.waitFor("text:export function Login() {}");
  for (const c of ["Model: Opus", "Thinking: High", "Permissions: Manual"]) expect(app.shows(`label:${c}`)).toBe(true);
  expect(app.texts()).toContain("Claude Code · Studio · Idle");
});

test("send a message: shown at once, then the reply streams in", async () => {
  const app = await open("test/PairedHarness.tsx");
  await openLogin(app);
  expect(app.enabled("label:Send")).toBe(false);
  await app.type("label:Message", "Now add a test");
  await app.press("label:Send");
  await app.waitFor("text:Now add a test");
  const { mid, ...sent } = JSON.parse(readout(app, "send"));
  expect(sent).toEqual({ id: "a1", text: "Now add a test", images: [] });
  // Its own id: sent again after a lost answer, it goes once.
  expect(/^[0-9a-f]{16}$/.test(mid)).toBe(true);
  await app.waitFor("text:Streaming the first half");
  expect(app.texts()).toContain("Claude Code · Studio · Working");
  await app.waitFor("text:Streaming the first half, then the rest.");
  expect(app.count("text:Now add a test")).toBe(1);
});

test("while it works, Stop interrupts and a message is queued", async () => {
  const app = await open("test/PairedHarness.tsx");
  await app.waitFor("label:Connected to Studio");
  await app.press("label:/^Agents(, needs you)?$/");
  await app.press("label:Port the parser, Working");
  await app.waitFor("text:Codex · buildbox · Working");
  await app.press("label:Stop");
  expect(readout(app, "last")).toContain('"m":"agents.interrupt"');
  expect(readout(app, "last")).toContain('"id":"buildbox:b1"');
  await app.type("label:Message", "Also the tests");
  await app.press("label:Send");
  await app.waitFor("text:Queued");
  expect(readout(app, "calls").split(" ")).toContain("agents.queue");
});

test("a plan is there to read on the card that asks for its approval", async () => {
  const app = await open("test/PairedHarness.tsx");
  await app.waitFor("label:Connected to Studio");
  await app.press("Play plan");
  await app.press("label:/^Agents(, needs you)?$/");
  await app.press("label:Release script, Needs you");
  await app.waitFor("label:The agent asks");
  expect(app.texts()).toContain("Plan");
  expect(app.texts().join("\n")).toContain("Push it.");
  await app.press("label:Approve and start");
  await app.waitUntil(() => JSON.parse(readout(app, "keys"))?.option === "Approve and start");
});

test("a permission prompt is answered with a tap", async () => {
  const app = await open("test/PairedHarness.tsx");
  await app.waitFor("label:Connected to Studio");
  await app.press("label:/^Agents(, needs you)?$/");
  await app.press("label:Deploy the site, Needs you");
  // A swarm's posts are a card, not the user's bubble.
  await app.waitFor("text:From the board");
  await app.waitFor("label:The agent asks");
  expect(app.texts()).toContain("Run Command");
  expect(app.texts()).toContain("Run this command?");
  expect(app.texts()).toContain("$ npm test");
  await app.press("label:Yes, and don't ask again");
  expect(JSON.parse(readout(app, "keys"))).toEqual({ id: "a2", keys: ["2"], option: "Yes, and don't ask again", question: "Run this command?\n\n$ npm test" });
  // The Mac's next update has no prompt: the card goes.
  await app.waitUntil(() => !app.shows("label:The agent asks"));
});

test("Shepherd's main chat: its feed block stays out of the user's bubble", async () => {
  const app = await open("test/PairedHarness.tsx");
  await app.waitFor("label:Shepherd, Main chat, Idle");
  await app.press("label:Shepherd, Main chat, Idle");
  await app.waitFor("text:What's new?");
  expect(app.texts().some((t) => t.includes("shepherd-feed"))).toBe(false);
  expect(app.texts()).toContain("Shepherd");
  expect(app.texts()).toContain("Idle");
});

test("Shepherd's main chat is its own conversation: no other thread is opened or shown", async () => {
  const app = await open("test/PairedHarness.tsx");
  await app.waitFor("label:Shepherd, Main chat, Idle");
  await app.press("label:Shepherd, Main chat, Idle");
  await app.waitFor("text:All quiet across your projects.");
  await app.wait(300);
  expect(app.shows("text:/Option A: ship the notes today/")).toBe(false);
  // Nor is #app said to work here: its own row says it.
  expect(app.shows("text:/#app/")).toBe(false);
  expect(JSON.parse(readout(app, "opened"))).toEqual([["Studio", "bot1"]]);
});

test("a decision in the main chat is marked until read; Reply quotes it and answers it", async () => {
  const app = await open("test/PairedHarness.tsx");
  await app.press("label:Shepherd, Main chat, Idle");
  await app.press("Play Shepherd asks");
  await app.waitFor("label:Needs your call. Mark as Read");
  await app.press("label:Reply >> nth=1");
  await app.waitFor("label:/^Replying to Shepherd: Option A/");
  await app.type("label:Message", "A, today");
  await app.press("label:Send");
  await app.waitUntil(() => readout(app, "send").includes("A, today"));
  expect(JSON.parse(readout(app, "send"))).toMatchObject({ id: "bot1", text: "> Option A: tidy up today. Option B: leave it for Monday.\n\nA, today" });
  // Answered: read. The bubble shows what it answers as a quote block.
  await app.waitFor("label:Read. Mark as Needing Your Call");
  await app.waitFor("label:/^In reply to: Option A/");
  expect(app.texts().some((t) => t.startsWith("> "))).toBe(false);
});

test("a thread that waits for the user's choice says so on its reply, in its own chat, and can be marked read there", async () => {
  const app = await open("test/PairedHarness.tsx");
  await app.waitFor("label:Connected to Studio");
  await app.press("Play Release notes asks");
  await app.press("label:Release notes, Thread, Needs you");
  await app.waitFor("text:/Option A: ship the notes today/");
  await app.press("label:Needs your call. Mark as Read");
  await app.waitFor("label:Read. Mark as Needing Your Call");
  await app.waitUntil(() => JSON.parse(readout(app, "marked")).length === 1);
  expect(JSON.parse(readout(app, "marked"))).toEqual([["Studio", "bot3:n1"]]);
  await app.press("label:Home");
  await app.waitUntil(() => !app.shows("label:Release notes, Thread, Needs you"));
});

test("the main chat fetches what was said before when its latest page is mostly steps", async () => {
  const app = await open("test/PairedHarness.tsx");
  await app.press("label:Shepherd, Main chat, Idle");
  await app.waitFor("text:All quiet across your projects.");
  await app.press("Play an old main chat");
  await app.waitFor("text:The latest answer");
  await app.waitFor("text:The second question");
  await app.waitFor("text:The first question");
  await app.waitUntil(() => !app.shows("label:Load Earlier Messages"));
  const at = app.texts();
  expect(at.indexOf("The first question") < at.indexOf("The second question") && at.indexOf("The second question") < at.indexOf("The latest answer")).toBe(true);
});

test("what was said before still comes when the link dropped meanwhile", async () => {
  const app = await open("test/PairedHarness.tsx");
  await app.press("label:Shepherd, Main chat, Idle");
  await app.waitFor("text:All quiet across your projects.");
  await app.press("Play an old main chat, and the link drops");
  await app.waitFor("text:The latest answer");
  await app.wait(300);
  expect(app.shows("text:The first question")).toBe(false);
  await app.press("Play online");
  await app.waitFor("text:The first question");
});

test("the main chat: scrolled, each row keeps whose words it has", async () => {
  const app = await open("test/PairedHarness.tsx", { width: 390, height: 844 });
  await app.press("label:Shepherd, Main chat, Idle");
  await app.waitFor("text:All quiet across your projects.");
  await app.press("label:Play a mixed main chat");
  await app.waitFor("text:Line 59 of a mixed talk.");
  const lines = () => app.texts().flatMap((t) => /^Line (\d+) of a mixed/.exec(t)?.[1] ?? []).map(Number);
  const seen = new Set<number>();
  const check = () => {
    const all = [...new Set(lines())];
    all.forEach((n) => seen.add(n));
    // The user's own say so; the rest are replies, and what another thread said.
    expect(all.filter((n) => app.shows(`label:/^You: Line ${n} of/`))).toEqual(all.filter((n) => n % 5 === 0 || n % 5 === 4));
  };
  check();
  for (const by of [-700, -900, -1100, 800, 1300]) {
    await app.scroll(`text:Line ${lines()[0]} of a mixed talk.`, by);
    await app.wait(100);
    check();
  }
  expect(seen.size > 25).toBe(true);
});

test("hand an agent over to Shepherd from its actions: the field locks until Take Over", async () => {
  const app = await open("test/PairedHarness.tsx", { platform: "macos", width: 390, height: 844 });
  await app.press("label:/^Agents(, needs you)?$/");
  await app.waitFor("label:Fix the login form, Idle");
  await app.press("label:Fix the login form, Idle");
  await app.waitFor("label:Message");
  // (The iPhone's menu is the system's, which a headless run can't open; the desktop's it can.)
  await app.press("label:Agent Actions");
  await app.chooseMenuItem("Hand Over to Shepherd");
  await app.waitUntil(() => readout(app, "calls").split(" ").includes("agents.handOver"));
  // No field while Shepherd has it: Take Over brings it back.
  await app.waitFor("label:Shepherd manages this agent");
  expect(app.shows("label:Message")).toBe(false);
  await app.press("label:Take Over");
  await app.waitUntil(() => readout(app, "calls").split(" ").includes("agents.release"));
  await app.waitFor("label:Message");
});

test("the main chat keeps a reply that was only a picture: its quote, and that a picture came", async () => {
  const { inboxBubbles } = await import("./src/lib/inbox");
  const b = inboxBubbles([{ id: "p", items: [{ id: "u3", kind: "user", text: "> The fix is in.", images: 1 }] }]);
  expect(b.map((x: any) => [x.text, x.quote, x.attached])).toEqual([["", "The fix is in.", 1]]);
});

test("the model, thinking and permissions are changed under the message, each shown at once", async () => {
  const app = await open("test/PairedHarness.tsx");
  await openLogin(app);
  await app.press("label:Model: Opus");
  await app.press("label:Sonnet");
  await app.waitFor("label:Model: Sonnet");
  expect(JSON.parse(readout(app, "last"))).toMatchObject({ m: "agents.send", p: { id: "a1", text: "/model sonnet" } });
  await app.press("label:Thinking: High");
  await app.press("label:Extra High");
  await app.waitFor("label:Thinking: Extra High");
  expect(JSON.parse(readout(app, "last"))).toMatchObject({ m: "agents.setEffort", p: { id: "a1", effort: "xhigh" } });
  await app.press("label:Permissions: Manual");
  // Each says what it means.
  expect(app.texts()).toContain("Never asks");
  await app.press("label:Plan");
  await app.waitFor("label:Permissions: Plan");
  expect(JSON.parse(readout(app, "last"))).toMatchObject({ m: "agents.setMode", p: { id: "a1", mode: "Plan" } });
  // The one it is in, picked again, asks nothing of the Mac.
  const n = readout(app, "calls").split(" ").length;
  await app.press("label:Permissions: Plan");
  await app.press("label:Plan");
  expect(readout(app, "calls").split(" ").length).toBe(n);
});

test("while Codex works, a model waits for the turn's end, and the box says so", async () => {
  const app = await open("test/PairedHarness.tsx");
  await app.waitFor("label:Connected to Studio");
  await app.press("label:/^Agents(, needs you)?$/");
  await app.press("label:Port the parser, Working");
  await app.press("label:/^Model: /");
  await app.press("label:GPT-5.5 Codex");
  await app.waitFor("text:Switches to GPT-5.5 Codex after this turn");
  expect(JSON.parse(readout(app, "last"))).toMatchObject({ m: "agents.queue", p: { id: "buildbox:b1", text: "/model gpt-5.5-codex" } });
});

test("nothing is changed under a question; a Mac from before says to update it, and the old value stays", async () => {
  const app = await open("test/PairedHarness.tsx");
  await app.waitFor("label:Connected to Studio");
  await app.press("Play an older Studio");
  await app.press("label:/^Agents(, needs you)?$/");
  await app.press("label:Deploy the site, Needs you");
  await app.press("label:/^Permissions: /");
  await app.waitFor("text:Answer its question first.");
  expect(app.enabled("label:Auto")).toBe(false);
  const again = await open("test/PairedHarness.tsx");
  await again.waitFor("label:Connected to Studio");
  await again.press("Play an older Studio");
  await openLogin(again);
  await again.press("label:Permissions: Manual");
  await again.press("label:Auto");
  await again.waitFor("text:Couldn't change the mode: update Shepherd on Studio first.");
  await again.waitFor("label:Permissions: Manual");
});

test("offline: said once, with Try Again, which brings the chat back", async () => {
  const app = await open("test/PairedHarness.tsx");
  await openLogin(app);
  await app.press("Play offline");
  await app.waitFor("text:Studio is offline. Newer messages may be missing.");
  expect(app.texts().filter((t) => /offline/i.test(t) && !t.startsWith("Play") && !t.startsWith("calls")).length).toBe(1);
  expect(app.enabled("label:Send")).toBe(false);
  await app.press("label:Try Again");
  await app.waitUntil(() => !app.shows("text:/is offline/"));
  await app.type("label:Message", "Go on");
  expect(app.enabled("label:Send")).toBe(true);
});

test("a chat with nothing in it says so", async () => {
  const app = await open("test/PairedHarness.tsx");
  await app.waitFor("label:Connected to Studio");
  await app.press("label:/^Agents(, needs you)?$/");
  await app.press("label:New Agent");
  await app.waitFor("label:Project: app");
  await app.press("Start");
  await app.waitFor("text:Tell Claude Code what to do.");
});

const openRow = async (app: App, row: string) => {
  await app.waitFor("label:Connected to Studio");
  await app.press("label:/^Agents(, needs you)?$/");
  await app.press(`label:${row}`);
};
const count = (app: App, m: string) => readout(app, "calls").split(" ").filter((c) => c === m).length;

test("a message to one at work is shown queued at once, and stays one row when the Mac has it", async () => {
  const app = await open("test/PairedHarness.tsx");
  await openRow(app, "Port the parser, Working");
  await app.press("Play slow answers");
  await app.type("label:Message", "Also the tests");
  await app.press("label:Send");
  expect(app.count("text:Also the tests")).toBe(1);
  expect(app.shows("text:Queued")).toBe(true);
  expect(app.enabled("label:Edit")).toBe(false);
  // Never gone and never twice, until the Mac's own row has taken its place.
  for (let i = 0; i < 40 && !app.enabled("label:Edit"); i++) {
    expect(app.count("text:Also the tests")).toBe(1);
    await app.wait(30);
  }
  expect(app.enabled("label:Edit")).toBe(true);
  expect(app.count("text:Also the tests")).toBe(1);
  // One that fails is back in the field, with why.
  await app.press("Play the next fails");
  await app.type("label:Message", "And the docs");
  await app.press("label:Send");
  expect(app.count("text:And the docs")).toBe(1);
  await app.waitFor("text:Couldn't send to Port the parser: Studio didn't answer in time");
  expect(app.count("text:Queued")).toBe(1);
  expect(app.enabled("label:Send")).toBe(true);
});

test("Stop says so and goes once; again after a while if it still works", async () => {
  const app = await open("test/PairedHarness.tsx");
  await openRow(app, "Port the parser, Working");
  await app.press("label:Stop");
  await app.waitFor("label:Stopping…");
  expect(app.enabled("label:Stopping…")).toBe(false);
  await app.wait(1000);
  expect(count(app, "agents.interrupt")).toBe(1);
  await app.wait(4500);
  await app.press("label:Stop");
  expect(count(app, "agents.interrupt")).toBe(2);
  await app.waitFor("label:Stopping…");
  await app.press("Play parser rests");
  await app.waitFor("label:Send");
  expect(app.shows("label:Stopping…")).toBe(false);
});

test("a Stop that fails can be pressed again at once; Resume goes once and says so", async () => {
  const app = await open("test/PairedHarness.tsx");
  await openRow(app, "Port the parser, Working");
  await app.press("Play the next fails");
  await app.press("label:Stop");
  await app.waitFor("text:Couldn't stop: Studio didn't answer in time");
  expect(app.enabled("label:Stop")).toBe(true);
  await app.press("label:Home");
  await app.press("Play login ended");
  await app.press("label:/^Fix the login form/");
  await app.press("Play slow answers");
  await app.press("label:Resume");
  await app.waitFor("label:Resuming…");
  expect(app.enabled("label:Resuming…")).toBe(false);
  await app.waitUntil(() => !app.shows("label:/^Resum/"));
  expect(count(app, "agents.resume")).toBe(1);
});

test("a drop over in a moment changes nothing in a chat but Send, and the field keeps taking words", async () => {
  const app = await open("test/PairedHarness.tsx");
  await openLogin(app);
  await app.type("label:Message", "Half a");
  await app.press("Play offline");
  await app.type("label:Message", " thought");
  expect(app.enabled("label:Send")).toBe(false);
  await app.wait(800);
  expect(app.shows("label:Offline")).toBe(false);
  await app.press("Play online");
  await app.waitUntil(() => app.enabled("label:Send"));
  await app.press("label:Send");
  await app.waitUntil(() => JSON.parse(readout(app, "send"))?.text === "Half a thought");
});

test("a Take Over that fails goes back, and says why", async () => {
  const app = await open("test/PairedHarness.tsx");
  await app.waitFor("label:Connected to Studio");
  await app.press("label:/^Agents(, needs you)?$/");
  await app.press("label:Fix the login form, Idle");
  await app.press("Play Studio's login is Shepherd's");
  await app.press("Play slow answers");
  await app.press("Play the next fails");
  await app.press("label:Take Over");
  expect(app.shows("label:Message")).toBe(true);
  await app.waitFor("text:Couldn't take over: Studio didn't answer in time");
  expect(app.shows("label:Take Over")).toBe(true);
  await app.press("label:Take Over");
  await app.wait(900);
  expect(app.shows("label:Message")).toBe(true);
});

test("a decision that couldn't be marked read needs the user again, and says why", async () => {
  const app = await open("test/PairedHarness.tsx");
  await app.waitFor("label:Shepherd, Main chat, Idle");
  await app.press("label:Shepherd, Main chat, Idle");
  await app.press("Play Shepherd asks");
  await app.press("Play slow answers");
  await app.press("Play the next fails");
  await app.press("label:Needs your call. Mark as Read");
  expect(app.shows("label:Read. Mark as Needing Your Call")).toBe(true);
  await app.waitFor("text:Couldn't mark it as read: Studio didn't answer in time");
  expect(app.shows("label:Needs your call. Mark as Read")).toBe(true);
});

test("Stop Agent asks first in the chat too", async () => {
  const app = await open("test/PairedHarness.tsx", { platform: "macos", width: 390, height: 844 });
  await openRow(app, "Fix the login form, Idle");
  let asked = "";
  let say = "Cancel";
  app.onDialog((d) => ((asked = d.title ?? ""), say));
  await app.press("label:Agent Actions");
  await app.chooseMenuItem("Stop Agent…");
  await app.waitUntil(() => asked === "Stop Fix the login form?");
  await app.wait(200);
  expect(count(app, "agents.stop")).toBe(0);
  say = "Stop";
  await app.press("label:Agent Actions");
  await app.chooseMenuItem("Stop Agent…");
  await app.waitUntil(() => count(app, "agents.stop") === 1);
});

test("what one thread hands another is a card with its name, not the user's bubble; where it was sent, a line", async () => {
  const app = await open("test/PairedHarness.tsx");
  await app.waitFor("label:Connected to Studio");
  await app.press("Play passed");
  await app.press("label:/^app/");
  await app.waitFor("text:/^From .*Shepherd/");
  await app.waitFor("text:Passed to Release notes");
  expect(app.texts()).toContain("Leave the login fix out of today's notes.");
  // Its first lines, the rest a tap away; never the mark or the command.
  expect(app.texts().some((t) => t.includes("Report before anything is pushed"))).toBe(false);
  await app.press("text:Show All");
  await app.waitUntil(() => app.texts().some((t) => t.includes("Report before anything is pushed")));
  expect(app.texts().some((t) => /\[From|thread send/.test(t))).toBe(false);
  await app.press("label:/^Passed to Release notes: /");
  await app.waitFor("text:/Option A: ship the notes today/");
});

test("what a thread had looked into: a line while a worker looks, then the worker's own answer", async () => {
  const app = await open("test/PairedHarness.tsx");
  await app.waitFor("label:Connected to Studio");
  await app.press("label:/^app/");
  await app.press("Play look");
  await app.waitFor("text:/^Looking into it/");
  await app.waitFor("text:/Read sync\\.ts/");
  await app.press("Play look done");
  await app.waitFor("text:/^From the code/");
  await app.waitUntil(() => !app.texts().some((t) => /^Look(ing|ed) into it/.test(t)));
  expect(app.texts().some((t) => t.includes("It polls every five seconds."))).toBe(true);
  expect(app.texts().some((t) => /\\[ADE\\]|finished its turn|othing to report/.test(t))).toBe(false);
});

test("a project's question has its options as buttons: a press answers it, Choose Again changes it", async () => {
  const app = await open("test/PairedHarness.tsx");
  await app.waitFor("label:Connected to Studio");
  await app.press("Play app asks");
  await app.press("label:/^app, Project thread, Needs you/");
  await app.waitFor("label:/^方案 A, Recommended: 现在合并. 改动最小 · 马上生效/");
  // What it says around the question stays.
  expect(app.texts().some((t) => t.includes("Safari 登录已修好"))).toBe(true);
  expect(app.shows("text:其余任务照常进行。")).toBe(true);
  expect(app.shows("label:Needs your call. Mark as Read")).toBe(true);
  await app.wait(400);
  await app.press("label:/^方案 A, Recommended/");
  await app.waitFor("text:You chose A: 现在合并");
  await app.waitUntil(() => json2(app, "sent").length === 1);
  expect(json2(app, "sent")).toEqual([["Studio", "bot2", "方案 A：现在合并"]]);
  await app.waitUntil(() => json2(app, "marked").length === 1);
  expect(json2(app, "marked")).toEqual([["Studio", "bot2:ch1"]]);
  expect(app.shows("label:/Mark as (Read|Needing)/")).toBe(false);
  await app.press("label:Choose Again");
  await app.waitFor("label:/^方案 B: 先不合并/");
  await app.press("label:/^方案 B: 先不合并/");
  await app.waitFor("text:You chose B: 先不合并");
  await app.waitUntil(() => json2(app, "sent").length === 2);
  expect(json2(app, "sent")[1][2]).toBe("> Safari 登录已修好，还没合并\n\n方案 B：先不合并（改选，之前是方案 A）");
});

test("answered after other news, the option quotes its question; typed as a letter, it is that option", async () => {
  const app = await open("test/PairedHarness.tsx");
  await app.waitFor("label:Connected to Studio");
  await app.press("Play app asks, then news");
  await app.press("label:/^app, Project thread, Needs you/");
  await app.waitFor("label:/^方案 B/");
  await app.wait(400);
  await app.press("label:/^方案 B/");
  await app.waitUntil(() => json2(app, "sent").length === 1);
  expect(json2(app, "sent")[0][2]).toBe("> Safari 登录已修好，还没合并\n\n方案 B：先不合并");
  const typed = await open("test/PairedHarness.tsx");
  await typed.waitFor("label:Connected to Studio");
  await typed.press("Play app asks");
  await typed.press("label:/^app, Project thread, Needs you/");
  await typed.type("label:Message", "选 B 吧");
  await typed.press("label:Send");
  await typed.waitFor("text:You chose B: 先不合并");
});

test("an option that couldn't be sent gives the options back and says why; none can be pressed while the CLI asks or the Mac is away", async () => {
  const app = await open("test/PairedHarness.tsx");
  await app.waitFor("label:Connected to Studio");
  await app.press("Play app asks");
  await app.press("label:/^app, Project thread, Needs you/");
  await app.waitFor("label:/^方案 B/");
  await app.wait(400);
  await app.press("Play Studio loses sends");
  await app.press("label:/^方案 B/");
  await app.waitFor("text:/^Couldn't send to app/");
  expect(app.enabled("label:/^方案 B/")).toBe(true);
  expect(json2(app, "marked")).toEqual([]);
  // Its agent begins on something else: the question was whole, and stays.
  await app.press("Play app works");
  await app.wait(200);
  expect(app.enabled("label:/^方案 B/")).toBe(true);
  await app.press("Play app is blocked");
  await app.waitUntil(() => !app.enabled("label:/^方案 B/"));
  await app.press("Play app asks");
  await app.waitUntil(() => app.enabled("label:/^方案 B/"));
  await app.press("Play offline");
  await app.waitUntil(() => !app.enabled("label:/^方案 B/"));
});

test("an answer taken back out of the queue leaves the question waiting; one that is answered can still be read", async () => {
  const app = await open("test/PairedHarness.tsx");
  await app.waitFor("label:Connected to Studio");
  await app.press("Play app asks");
  await app.press("label:/^app, Project thread, Needs you/");
  await app.waitFor("label:/^方案 B/");
  await app.wait(400);
  await app.press("Play app works");
  await app.press("label:/^方案 A, Recommended/");
  await app.waitFor("text:You chose A: 现在合并");
  // Both options, in full.
  expect(app.shows("text:改动最小 · 马上生效")).toBe(true);
  expect(app.shows("text:B: 先不合并 · 等回调验证")).toBe(true);
  await app.waitUntil(() => app.shows("label:Edit") && app.enabled("label:Edit"));
  await app.press("label:Edit");
  await app.waitUntil(() => app.shows("label:/^方案 A, Recommended/"));
  await app.waitUntil(() => json2(app, "marked").length === 2);
  expect(app.shows("text:/^You chose/")).toBe(false);
});

test("Shepherd's own question in the main chat has buttons too", async () => {
  const app = await open("test/PairedHarness.tsx");
  await app.press("label:Shepherd, Main chat, Idle");
  await app.press("Play Shepherd asks with options");
  await app.waitFor("label:/^Option B: Leave it for Monday/");
  await app.wait(400);
  await app.press("label:/^Option B: Leave it for Monday/");
  await app.waitFor("text:You chose B: Leave it for Monday");
  await app.waitUntil(() => json2(app, "sent").length === 1);
  expect(json2(app, "sent")).toEqual([["Studio", "bot1", "Option B: Leave it for Monday"]]);
});
