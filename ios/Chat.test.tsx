// A chat on the fake Mac (test/fake-mac.ts): the messages with tool rows folded, a reply streamed
// live, sending, stopping, answering a permission prompt by tap, and Shepherd's Inbox.
import { expect, open, test, type App } from "nsh/test";

const readout = (app: App, name: string) => (app.texts().find((t) => t.startsWith(`${name}: `)) ?? "").slice(name.length + 2);

async function openLogin(app: App) {
  await app.waitFor("label:Connected to Studio");
  await app.press("label:/^Agents(, needs you)?$/");
  await app.press("label:Fix the login form, Idle");
  await app.waitFor("text:Fix the login form >> nth=0");
  await app.waitFor("label:Read src/login.tsx, done");
}

test("open a chat: Markdown reply, a folded tool row that opens, the model and mode chips", async () => {
  const app = await open("test/PairedHarness.tsx");
  await openLogin(app);
  expect(readout(app, "calls")).toContain("chat.open");
  expect(app.texts().some((t) => t.includes("never enabled"))).toBe(true);
  expect(app.shows("text:export function Login() {}")).toBe(false);
  await app.press("label:Read src/login.tsx, done");
  await app.waitFor("text:export function Login() {}");
  expect(app.shows("label:Model and mode")).toBe(true);
  expect(app.texts()).toContain("Opus");
  expect(app.texts()).toContain("Manual");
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
  await app.waitFor("text:Queued: it goes when the turn ends.");
  expect(readout(app, "calls").split(" ")).toContain("agents.queue");
});

test("a plan is there to read on the card that asks for its approval", async () => {
  const app = await open("test/PairedHarness.tsx");
  await app.waitFor("label:Connected to Studio");
  await app.press("Play plan");
  await app.press("label:/^Agents(, needs you)?$/");
  await app.press("label:Release script, Needs you");
  await app.waitFor("label:The agent asks");
  expect(app.texts()).toContain("PLAN");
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
  expect(app.texts()).toContain("RUN COMMAND");
  expect(app.texts()).toContain("Run this command?");
  expect(app.texts()).toContain("$ npm test");
  await app.press("label:Yes, and don't ask again");
  expect(JSON.parse(readout(app, "keys"))).toEqual({ id: "a2", keys: ["2"], option: "Yes, and don't ask again", question: "Run this command?\n\n$ npm test" });
  // The Mac's next update has no prompt: the card goes.
  await app.waitUntil(() => !app.shows("label:The agent asks"));
});

test("Shepherd's Inbox: its feed block stays out of the user's bubble", async () => {
  const app = await open("test/PairedHarness.tsx");
  await app.waitFor("label:Inbox, Inbox, Idle");
  await app.press("label:Inbox, Inbox, Idle");
  await app.waitFor("text:What's new?");
  expect(app.texts().some((t) => t.includes("shepherd-feed"))).toBe(false);
  expect(app.texts()).toContain("Shepherd · Idle");
});

test("the Inbox: every thread's results as bubbles; a decision marked until read; Reply answers in its thread", async () => {
  const app = await open("test/PairedHarness.tsx");
  await app.waitFor("label:Inbox, Inbox, Idle");
  await app.press("label:Inbox, Inbox, Idle");
  await app.waitFor("text:All quiet across your projects.");
  // Release notes' reply, under its name, waiting on the user.
  await app.waitFor("text:/Option A: ship the notes today/");
  expect(app.shows("label:Open Release notes")).toBe(true);
  await app.waitFor("label:Needs your call. Mark as Read");
  await app.press("label:Reply in Release notes");
  await app.waitFor("label:/^(Replying|Sends) to Release notes/");
  await app.type("label:Message", "A, today");
  await app.press("label:Send");
  await app.waitUntil(() => readout(app, "send").includes("A, today"));
  expect(JSON.parse(readout(app, "send"))).toMatchObject({ id: "bot3", text: "> Option A: ship the notes today. Option B: wait for the parser fix.\n\nA, today" });
  // Answered: read.
  await app.waitFor("label:Read. Mark as Needing Your Call");
  // Its bubble shows what it answers as a quote block, in the Inbox and in the thread's own chat.
  await app.waitFor("label:/^In reply to: Option A/");
  await app.press("label:Open Release notes >> nth=0");
  await app.waitFor("text:Release notes >> nth=0");
  await app.waitFor("label:/^In reply to: Option A/");
  expect(app.texts().some((t) => t.startsWith("> "))).toBe(false);
});

test("hand an agent over to Shepherd from its actions: the field locks until Take Over", async () => {
  const app = await open("test/PairedHarness.tsx");
  await app.press("label:/^Agents(, needs you)?$/");
  await app.waitFor("label:Fix the login form, Idle");
  await app.press("label:Fix the login form, Idle");
  await app.waitFor("label:Message");
  app.onDialog((d) => (d.buttons.includes("Hand Over to Shepherd") ? "Hand Over to Shepherd" : null));
  await app.press("label:Agent Actions");
  await app.waitUntil(() => readout(app, "calls").split(" ").includes("agents.handOver"));
  // No field while Shepherd has it: Take Over brings it back.
  await app.waitFor("label:Shepherd manages this agent");
  expect(app.shows("label:Message")).toBe(false);
  await app.press("label:Take Over");
  await app.waitUntil(() => readout(app, "calls").split(" ").includes("agents.release"));
  await app.waitFor("label:Message");
});

test("the Inbox keeps a reply that was only a picture: its quote, and that a picture came", async () => {
  const { inboxBubbles } = await import("./src/lib/inbox");
  const b = inboxBubbles([{ id: "p", title: "#app", general: false, items: [{ id: "u3", kind: "user", text: "> The fix is in.", images: 1 }] }]);
  expect(b.map((x: any) => [x.text, x.quote, x.attached])).toEqual([["", "The fix is in.", 1]]);
});
