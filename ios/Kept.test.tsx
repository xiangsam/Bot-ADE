// What a phone in and out of a pocket must not lose or make up: what is read, what was asked for once and
// didn't come, and the words that weren't sent, over the app's end (test/fake-mac.ts).
import { expect, open, test, type App } from "nsh/test";

const readout = (app: App, name: string) => (app.texts().find((t) => t.startsWith(`${name}: `)) ?? "").slice(name.length + 2);
const json = (app: App, name: string) => JSON.parse(readout(app, name));
const login = async (app: App) => {
  await app.waitFor("label:Connected to Studio");
  await app.press("label:/^Agents(, needs you)?$/");
  await app.press("label:/^Fix the login form, /");
  await app.waitFor("text:/never enabled/");
};

test("a reply that comes while the app is behind another isn't read before the user is back", async () => {
  const app = await open("test/PairedHarness.tsx");
  await login(app);
  await app.wait(200);
  const seen = () => json(app, "seen").length;
  const before = seen();
  await app.setLifecycle("background");
  await app.press("Play stream a1");
  await app.waitFor("text:Streaming the first half, then the rest.");
  await app.wait(300);
  expect(seen()).toBe(before);
  await app.setLifecycle("active");
  await app.waitUntil(() => seen() > before);
  expect(json(app, "seen").at(-1)).toEqual(["Studio", "a1"]);
});

test("back on the Mac with every first question unanswered, all of it is asked again, without a word", async () => {
  const app = await open("test/PairedHarness.tsx");
  await login(app);
  await app.press("Play Studio changes while away, first tries fail");
  await app.waitFor("text:Fix the sign-in form");
  await app.waitFor("text:Meanwhile, done.");
  // Handed over meanwhile.
  await app.waitFor("label:Take Over");
  expect(app.shows("text:/^Couldn't/")).toBe(false);
  const asked = readout(app, "calls").split(" ");
  for (const m of ["agents.list", "threads.list", "inbox.decisions", "providers.models"]) expect(asked.filter((c) => c === m).length).toBeGreaterThan(2);
});

test("models that didn't come are asked for again; those known stay when a later try fails", async () => {
  const app = await open("test/PairedHarness.tsx");
  await app.waitFor("label:Connected to Studio");
  await app.press("Play models fail once");
  await app.press("label:/^Agents(, needs you)?$/");
  await app.press("label:Fix the login form, Idle");
  await app.press("label:Model: Opus");
  await app.waitFor("text:Its models aren't known yet.");
  await app.waitFor("label:Sonnet");
  await app.press("label:Sonnet");
  await app.waitFor("label:Model: Sonnet");
  await app.press("Play models fail once");
  await app.press("Play online");
  await app.wait(300);
  await app.press("label:Model: Sonnet");
  expect(app.shows("label:Opus")).toBe(true);
});

test("a switch that waited for the turn's end isn't said to wait once that turn ended unheard", async () => {
  const app = await open("test/PairedHarness.tsx");
  await app.waitFor("label:Connected to Studio");
  await app.press("label:/^Agents(, needs you)?$/");
  await app.press("label:Port the parser, Working");
  await app.press("label:/^Model: /");
  await app.press("label:GPT-5.5 Codex");
  await app.waitFor("text:Switches to GPT-5.5 Codex after this turn");
  await app.press("Play Studio changes while away");
  await app.waitUntil(() => !app.shows("text:/^Switches to/"));
});

/** The app closed by the system with a message on its way and another being written. */
const closed = async () => {
  const app = await open("test/PairedHarness.tsx");
  await login(app);
  await app.press("Play Studio loses sends slowly");
  await app.type("label:Message", "Now add a test");
  await app.press("label:Send");
  await app.type("label:Message", "Half a thou");
  await app.wait(600);
  return { storage: app.storage(), mid: json(app, "mids")[0] as string };
};

test("closed by the system: what is being written is there again, and a message on its way is offered under its own id", async () => {
  const { storage, mid } = await closed();
  const app = await open("test/PairedHarness.tsx", { storage });
  await login(app);
  await app.waitFor("label:Not sent to Fix the login form");
  expect(app.value("label:Message")).toBe("Half a thou");
  await app.press("label:Send Again to Fix the login form");
  await app.waitUntil(() => json(app, "mids").length === 1);
  expect(json(app, "mids")).toEqual([mid]);
  await app.waitUntil(() => app.count("text:Now add a test") === 1 && !app.shows("label:/^Not sent/"));
  // Sent: nothing of it is kept.
  await app.wait(600);
  expect(app.storage().unsent).not.toContain("Now add a test");
});

test("closed by the system: a message its chat shows had arrived isn't offered, not even for a moment", async () => {
  const { storage } = await closed();
  const app = await open("test/PairedHarness.tsx", { storage: { ...storage, "fake:a1": "Now add a test" } });
  let offered = false;
  await app.waitFor("label:Connected to Studio");
  await app.press("label:/^Agents(, needs you)?$/");
  await app.press("label:Fix the login form, Idle");
  await app.waitUntil(() => ((offered ||= app.shows("label:/^Not sent/")), app.shows("text:Now add a test")));
  await app.wait(300);
  expect(offered || app.shows("label:/^Not sent/")).toBe(false);
  expect(app.value("label:Message")).toBe("Half a thou");
});

test("closed by the system: a row that wasn't sent stays one; what was for a Mac no longer paired goes", async () => {
  const first = await open("test/TwoMacsHarness.tsx");
  await first.waitFor("label:Connected to Studio and Laptop");
  await first.press("label:/^Agents(, needs you)?$/");
  await first.press("label:Tune the cache on Laptop, Idle");
  await first.type("label:Message", "For Laptop alone");
  await first.press("label:Home");
  await first.press("label:Fix the login form on Studio, Idle");
  await first.waitFor("text:/never enabled/");
  await first.press("Play Studio loses sends");
  await first.type("label:Message", "Now add a test");
  await first.press("label:Send");
  await first.type("label:Message", "And more");
  await first.waitFor("label:Not sent to Fix the login form");
  // (Written as the app goes behind, too.)
  await first.setLifecycle("background");
  await first.wait(50);
  const storage = first.storage();
  expect(storage.unsent).toContain("For Laptop alone");
  const app = await open("test/PairedHarness.tsx", { storage });
  await login(app);
  expect(app.shows("label:Not sent to Fix the login form")).toBe(true);
  expect(app.value("label:Message")).toBe("And more");
  await app.type("label:Message", ".");
  await app.waitUntil(() => app.storage().unsent.includes("And more."));
  expect(app.storage().unsent).not.toContain("For Laptop alone");
});

test("a message whose chat comes anew with it shows once", async () => {
  const app = await open("test/PairedHarness.tsx");
  await login(app);
  await app.press("Play a reset");
  await app.type("label:Message", "Now add a test");
  await app.press("label:Send");
  for (let i = 0; i < 12; i++) {
    expect(app.count("text:Now add a test")).toBe(1);
    await app.wait(40);
  }
});

test("sent from further up, a message is in sight, in a chat and in the main chat; Command-Return sends", async () => {
  const app = await open("test/PairedHarness.tsx");
  const inSight = (t: string) => {
    const l = app.layout(`text:${t}`);
    return !!l && !l.clipped && l.y > 0 && l.y < 844;
  };
  await login(app);
  await app.press("Play long chats");
  await app.waitFor("text:Line 39 of a long talk.");
  await app.scroll("text:Line 39 of a long talk.", -900);
  await app.waitFor("label:/^Latest Messages/");
  await app.type("label:Message", "Now add a test");
  await app.keyboard.press("mod+enter");
  await app.waitUntil(() => inSight("Now add a test"));
  await app.waitUntil(() => !app.shows("label:/^Latest Messages/"));
  await app.press("label:Home");
  await app.press("label:/^Threads(, needs you)?$/");
  await app.press("label:/^Shepherd, Main chat/");
  await app.waitFor("text:Line 39 of a long talk.");
  await app.scroll("text:Line 39 of a long talk.", -900);
  await app.waitFor("label:/^Latest Messages/");
  await app.type("label:Message", "What is left?");
  await app.keyboard.press("mod+enter");
  await app.waitUntil(() => app.shows("text:What is left?") && inSight("What is left?"));
});

test("forgetting a Mac leaves none of the words meant for it on this device, nor one still on its way", async () => {
  const app = await open("test/PairedHarness.tsx");
  await app.waitFor("label:Connected to Studio");
  await app.press("label:/^Agents(, needs you)?$/");
  // Typed to an agent on another machine that this Mac reaches.
  await app.press("label:Port the parser, Working");
  await app.type("label:Message", "Private to buildbox");
  await app.press("label:Home");
  await app.press("label:/^Fix the login form, /");
  await app.waitFor("text:/never enabled/");
  await app.press("Play Studio loses sends slowly");
  await app.type("label:Message", "Private and on its way");
  await app.press("label:Send");
  await app.waitUntil(() => (app.storage().unsent ?? "").includes("on its way"));
  expect(app.storage().unsent).toContain("Private to buildbox");
  await app.press("label:Home");
  await app.press("label:Settings");
  await app.press("label:Studio, Online");
  app.onDialog(() => "Forget");
  await app.press("Forget This Mac");
  await app.waitFor("text:Scan QR Code");
  // Past the moment the message is given up.
  await app.wait(3600);
  expect(app.storage().unsent ?? "").not.toContain("Private");
});

test("on a hardware keyboard Return sends, in a chat and in the main chat; Shift-Return makes a new line; nothing typed, nothing sent", async () => {
  const app = await open("test/PairedHarness.tsx");
  await login(app);
  const sent = () => JSON.parse(readout(app, "send"));
  await app.type("label:Message", " ");
  await app.keyboard.press("enter");
  await app.wait(100);
  expect(sent()).toBe(null);
  expect(app.value("label:Message")).toBe(" ");
  await app.type("label:Message", "First line");
  await app.keyboard.press("shift+enter");
  await app.wait(100);
  expect(sent()).toBe(null);
  await app.keyboard.press("enter");
  await app.waitUntil(() => sent()?.text.startsWith("First line"));
  await app.waitUntil(() => app.value("label:Message") === "");
  await app.press("label:Home");
  await app.press("label:/^Threads(, needs you)?$/");
  await app.press("label:/^Shepherd, Main chat/");
  await app.type("label:Message", "And you?");
  await app.keyboard.press("enter");
  await app.waitUntil(() => sent()?.text === "And you?");
});
