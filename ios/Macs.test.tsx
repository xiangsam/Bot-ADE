// Several paired Macs, on two fake ones (test/fake-mac.ts) that use the same ids for different
// agents and both reach buildbox: what shows of each, where each call goes, one of them out of
// reach, pairing another, forgetting one, and what is kept.
import { expect, open, test, type App } from "nsh/test";

const readout = (app: App, name: string) => (app.texts().find((t) => t.startsWith(`${name}: `)) ?? "").slice(name.length + 2);
const json = (app: App, name: string) => JSON.parse(readout(app, name));
const b64url = (s: string) => btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const link = (name: string, dk: string, ms = 300_000) =>
  "ade://pair#" + b64url(JSON.stringify({ v: 1, name, sid: "U".repeat(43), dk, relay: { endpoint: "third.example.net:7440", useTls: true }, pt: "pt-1", ct: "ct-1", exp: Date.now() + ms }));
const STUDIO = "A".repeat(43);
const LAPTOP = "B".repeat(42) + "A";
const both = async () => {
  const app = await open("test/TwoMacsHarness.tsx");
  await app.waitFor("label:Connected to Studio and Laptop");
  await app.waitFor("label:cache, Project thread on Laptop, Idle");
  return app;
};

test("both Macs' threads and agents, each saying its Mac; a machine both reach is there once", async () => {
  const app = await both();
  // One main chat, unread because Laptop's is; the other threads say their Mac.
  expect(app.count("label:/^Shepherd, Main chat/")).toBe(1);
  expect(app.shows("label:Shepherd, Main chat, New reply")).toBe(true);
  expect(app.shows("label:Release notes, Thread on Studio, New reply")).toBe(true);
  await app.press("label:/^Agents(, needs you)?$/");
  await app.waitFor("label:Tune the cache on Laptop, Idle");
  expect(app.count("label:Port the parser on buildbox, Working")).toBe(1);
  // The same id on each is two agents.
  expect(app.shows("label:Fix the login form on Studio, Idle")).toBe(true);
});

test("a message goes to the Mac whose agent it is, under that Mac's own id", async () => {
  const app = await both();
  await app.press("label:/^Agents(, needs you)?$/");
  await app.press("label:Tune the cache on Laptop, Idle");
  await app.waitFor("text:Codex · Laptop · Idle");
  await app.waitFor("text:/twice/");
  await app.type("label:Message", "And the disk?");
  await app.press("label:Send");
  await app.waitUntil(() => json(app, "sent").length === 1);
  expect(json(app, "sent")).toEqual([["Laptop", "a1", "And the disk?"]]);
  await app.waitFor("text:Streaming the first half, then the rest.");
  await app.press("label:Home");
  await app.press("label:Fix the login form on Studio, Idle");
  await app.waitFor("text:Claude Code · Studio · Idle");
  expect(app.texts()).not.toContain("And the disk?");
});

test("one Mac out of reach: it says which, the other goes on, and the shared machine through it", async () => {
  const app = await both();
  await app.press("Play offline");
  await app.waitFor("text:/^Studio is offline/");
  expect(app.shows("label:Connected to Laptop")).toBe(true);
  await app.press("label:/^Agents(, needs you)?$/");
  expect(app.enabled("label:New Agent")).toBe(true);
  // buildbox is still reached, through Laptop.
  await app.press("label:Port the parser on buildbox, Working");
  await app.waitFor("text:Codex · buildbox · Working");
  expect(app.enabled("label:Stop")).toBe(true);
  await app.press("label:Stop");
  expect(json(app, "last")).toMatchObject({ m: "agents.interrupt", mac: "Laptop", p: { id: "bb:b1" } });
  await app.press("label:Home");
  await app.press("label:Fix the login form on Studio, Idle");
  await app.waitFor("text:Studio is offline. This chat loads when it is back.");
  expect(app.enabled("label:Send")).toBe(false);
  await app.press("label:Home");
  await app.press("label:Try Again: Studio");
  await app.waitFor("label:Connected to Studio and Laptop");
});

test("one main chat: each bubble names its Mac; a reply, a decision and a new message each go to the right one", async () => {
  const app = await both();
  await app.press("label:Shepherd, Main chat, New reply");
  await app.waitFor("text:/The cache is tuned. Which option/");
  await app.waitFor("text:All quiet across your projects.");
  await app.waitFor("text:Studio · Idle");
  // Only the two Shepherds: no thread of theirs.
  expect(app.shows("text:/Option A: ship the notes today/")).toBe(false);
  expect(json(app, "opened").every(([, id]: string[]) => id === "bot1")).toBe(true);
  // Laptop's half was read with it, under Laptop's own id.
  await app.waitUntil(() => json(app, "seen").some(([m, id]: string[]) => m === "Laptop" && id === "bot1"));
  await app.press("label:Reply to Shepherd on Laptop");
  await app.waitFor("label:/^Replying to Shepherd on Laptop/");
  await app.type("label:Message", "The first");
  await app.press("label:Send");
  await app.waitUntil(() => json(app, "sent").length === 1);
  expect(json(app, "sent")[0].slice(0, 2)).toEqual(["Laptop", "bot1"]);
  expect(json(app, "marked")).toEqual([["Laptop", "bot1:r1"]]);
  // Written in the field itself: to the Mac it opened on, else the one chosen.
  await app.type("label:Message", "Anything new?");
  await app.press("label:Send");
  await app.waitUntil(() => json(app, "sent").length === 2);
  expect(json(app, "sent")[1]).toEqual(["Studio", "bot1", "Anything new?"]);
  await app.press("label:Write to Shepherd on Laptop");
  await app.waitFor("text:/^Laptop · /");
  await app.waitUntil(() => app.shows("text:Laptop · Idle") || app.shows("text:Laptop · New reply"));
  await app.type("label:Message", "And you?");
  await app.press("label:Send");
  await app.waitUntil(() => json(app, "sent").length === 3);
  expect(json(app, "sent")[2]).toEqual(["Laptop", "bot1", "And you?"]);
});

test("a Mac that doesn't answer holds up only its own earlier messages", async () => {
  const app = await inbox();
  await app.press("Play an old main chat on both, Laptop silent");
  await app.waitFor("text:The second question");
  await app.waitFor("text:The first question");
});

test("back from a thread opened in the main chat, it still hears its Mac", async () => {
  const app = await both();
  await app.press("label:Shepherd, Main chat, New reply");
  await app.press("Play a mixed main chat");
  await app.press("label:/^From #app · Studio. Open/ >> nth=0");
  await app.waitFor("text:Shepherd on Studio · Working");
  await app.press("label:Shepherd");
  await app.waitFor("label:Write to Shepherd on Laptop");
  await app.type("label:Message", "Still there?");
  await app.press("label:Send");
  await app.waitFor("text:Streaming the first half, then the rest.");
});

test("a new agent starts on the Mac chosen; that Mac gone, the choice stays and Start is off", async () => {
  const app = await both();
  // (While the sheet covers the harness's own buttons.)
  await app.press("Play Laptop gone after its folders");
  await app.press("label:/^Agents(, needs you)?$/");
  await app.press("label:New Agent");
  await app.waitFor("label:Project: app");
  await app.press("label:/^Machine: /");
  // Once, though both reach it.
  expect(app.count("label:buildbox")).toBe(1);
  await app.press("label:Laptop");
  await app.waitFor("label:Project: cache");
  expect(app.shows("label:Project: app")).toBe(false);
  await app.waitFor("label:Machine: Laptop (offline)");
  expect(app.enabled("label:Start on Laptop")).toBe(false);
  // Back in the foreground it dials again.
  await app.setLifecycle("background");
  await app.setLifecycle("active");
  await app.waitFor("label:Machine: Laptop");
  await app.waitUntil(() => app.enabled("label:Start on Laptop"));
  await app.press("label:Start on Laptop");
  await app.waitUntil(() => json(app, "sent").length === 1);
  expect(json(app, "sent")).toEqual([["Laptop", "", "/Users/me/src/cache"]]);
  await app.waitFor("text:/Laptop/");
});

test("a new thread asks which Mac makes it", async () => {
  const app = await both();
  app.onDialog((d) => (d.buttons.includes("Create on Laptop") ? "Create on Laptop" : null));
  await app.press("label:New Thread");
  await app.waitFor("text:/^Shepherd on Laptop/");
});

test("forget one: its link closes and all of it goes, the other stays; then the last", async () => {
  const app = await both();
  await app.press("label:Settings");
  await app.press("label:Laptop, Online");
  await app.waitFor("text:other.example.net:7440");
  await app.press("label:Settings");
  await app.press("label:Studio, Online");
  app.onDialog(() => "Forget");
  await app.press("Forget This Mac");
  await app.waitUntil(() => readout(app, "vault") === "Laptop");
  expect(readout(app, "closed")).toBe("Studio");
  // Back at the list, without it.
  await app.waitFor("label:Laptop, Online");
  expect(app.shows("label:Studio, Online")).toBe(false);
  await app.press("label:Home");
  await app.waitFor("label:Connected to Laptop");
  expect(app.shows("label:cache, Project thread, Idle")).toBe(true);
  await app.press("label:/^Agents(, needs you)?$/");
  await app.waitFor("label:Port the parser, Working");
  expect(app.shows("label:Fix the login form, Idle")).toBe(false);
  await app.press("label:Settings");
  await app.press("label:Laptop, Online");
  await app.press("Forget This Mac");
  await app.waitFor("text:Scan QR Code");
  expect(readout(app, "vault")).toBe("none");
});

test("pair another from Settings: both are kept, and Home shows both", async () => {
  const app = await open("test/PairedHarness.tsx", { clipboard: link("Laptop", LAPTOP) });
  await app.waitFor("label:Connected to Studio");
  await app.press("label:Settings");
  await app.press("Pair Another Mac");
  await app.press("Paste Link");
  await app.waitFor("label:Pairing preview");
  expect(app.shows("text:/^Already paired/")).toBe(false);
  await app.press("Pair");
  await app.waitFor("label:Laptop, Online");
  expect(readout(app, "vault")).toBe("Studio+Laptop");
  await app.press("label:Home");
  await app.waitFor("label:Connected to Studio and Laptop");
  expect(readout(app, "closed")).toBe("-");
});

test("the Camera's link while paired opens the pairing page; the same Mac again takes its own place", async () => {
  const app = await open("test/PairedHarness.tsx");
  await app.waitFor("label:Connected to Studio");
  await app.openWithUrl(link("Studio", STUDIO));
  await app.waitFor("label:Pairing preview");
  await app.waitFor("text:/^Already paired/");
  await app.press("Pair");
  await app.waitFor("label:Connected to Studio");
  expect(readout(app, "vault")).toBe("Studio");
  expect(readout(app, "closed")).toBe("Studio");
  expect(app.shows("label:Pairing preview")).toBe(false);
  // Left without pairing: the link is not offered again.
  await app.openWithUrl(link("Laptop", LAPTOP));
  await app.waitFor("label:Pairing preview");
  await app.press("label:Back");
  await app.press("label:Settings");
  await app.press("Pair Another Mac");
  await app.waitFor("text:Paste Link");
  expect(readout(app, "vault")).toBe("Studio");
});

test("first pairing from the Camera's link lands on Home, not on the pairing page again", async () => {
  const app = await open("test/WelcomeHarness.tsx");
  await app.waitFor("text:Scan QR Code");
  await app.openWithUrl(link("Studio", STUDIO));
  await app.waitFor("label:Pairing preview");
  await app.press("Pair");
  await app.waitFor("label:Connected to Studio");
  expect(app.shows("text:Pair Another Mac")).toBe(false);
});

test("what is kept: the one Mac of an older version moves into the list; a damaged record costs only itself", async () => {
  const { slotVault } = await import("./src/platform/vault");
  const slot = (text: string | null) => {
    const s = { text, read: async () => s.text, write: async (t: string) => void (s.text = t), remove: async () => void (s.text = null) };
    return s;
  };
  const rec = (name: string) => ({ v: 1 as const, name, sid: "s", dk: name, relay: { endpoint: "r:1", useTls: false }, device: { id: "d", pub: "p", sec: "s" }, relayToken: "t", addedMs: 1 });
  const list = slot(null);
  const single = slot(JSON.stringify(rec("Studio")));
  const v = slotVault(list, single);
  expect((await v.load()).map((r) => r.name)).toEqual(["Studio"]);
  expect(single.text).toBe(null);
  expect((await slotVault(list, single).load()).map((r) => r.name)).toEqual(["Studio"]);
  // Saved at once twice: the later list stays.
  await Promise.all([v.save([rec("Studio"), rec("Laptop")]), v.save([rec("Laptop")])]);
  expect((await v.load()).map((r) => r.name)).toEqual(["Laptop"]);
  list.text = JSON.stringify({ v: 1, macs: [{ v: 1, name: "Broken" }, rec("Laptop")] });
  expect((await v.load()).map((r) => r.name)).toEqual(["Laptop"]);
  // The last one forgotten: an old record doesn't come back.
  await v.save([]);
  expect(await v.load()).toEqual([]);
});

// ---- what the reviews found ----------------------------------------------------------------
const inbox = async () => {
  const app = await both();
  await app.press("label:Shepherd, Main chat, New reply");
  await app.waitFor("label:Write to Shepherd on Laptop");
  await app.waitFor("label:Reply to Shepherd on Laptop");
  return app;
};

test("a Shepherd's status line doesn't change who is written to; one that waits asks to be answered", async () => {
  const app = await inbox();
  await app.type("label:Message", "For Studio");
  await app.press("Play Laptop works");
  await app.waitFor("label:Shepherd on Laptop is working");
  await app.press("label:Shepherd on Laptop is working").catch(() => {});
  expect(app.shows("text:/^Studio · /")).toBe(true);
  await app.press("Play Laptop asks");
  await app.waitFor("label:Answer Shepherd on Laptop");
  // Not while something is typed for another.
  await app.press("label:Answer Shepherd on Laptop");
  expect(app.shows("text:/^Studio · /")).toBe(true);
  await app.clear("label:Message");
  await app.press("label:Answer Shepherd on Laptop");
  await app.waitFor("text:/^Laptop · /");
});

test("Stop stops the one the field names", async () => {
  const app = await inbox();
  await app.press("Play Studio works");
  await app.waitFor("label:Stop Shepherd on Studio");
  await app.press("label:Reply to Shepherd on Laptop");
  await app.waitFor("label:/^Replying to Shepherd on Laptop/");
  // Laptop's isn't working: nothing to stop.
  expect(app.shows("label:/^Stop/")).toBe(false);
  await app.press("Play Laptop works");
  await app.press("label:Stop Shepherd on Laptop");
  expect(json(app, "last")).toMatchObject({ m: "agents.interrupt", mac: "Laptop", p: { id: "bot1" } });
});

test("a message that failed keeps its Mac, and what was typed since stays", async () => {
  const app = await inbox();
  await app.press("Play Studio loses sends");
  await app.type("label:Message", "For Studio");
  await app.press("label:Send");
  await app.press("label:Write to Shepherd on Laptop");
  await app.type("label:Message", "For Laptop");
  await app.waitFor("label:Not sent to Shepherd on Studio");
  await app.press("label:Send");
  await app.waitUntil(() => json(app, "sent").length === 2);
  expect(json(app, "sent")[1]).toEqual(["Laptop", "bot1", "For Laptop"]);
  await app.press("label:Send Again to Shepherd on Studio");
  await app.waitUntil(() => json(app, "sent").length === 3);
  expect(json(app, "sent")[2]).toEqual(["Studio", "bot1", "For Studio"]);
  // The same message, by its own id: the Mac can tell it had it, whatever went elsewhere between.
  const mids = json(app, "mids");
  expect(mids[2]).toBe(mids[0]);
  await app.waitUntil(() => !app.shows("label:/^Not sent/"));
});

test("a chat on a shared machine goes on through the other Mac, with its draft", async () => {
  const app = await both();
  await app.press("label:/^Agents(, needs you)?$/");
  await app.press("label:Port the parser on buildbox, Working");
  await app.waitFor("text:Codex · buildbox · Working");
  await app.type("label:Message", "Half a thou");
  await app.press("Play offline");
  // (Before anyone needs to hear that Studio is away.)
  await app.waitUntil(() => !app.enabled("label:Send"));
  await app.waitUntil(() => app.enabled("label:Send"));
  expect(app.shows("text:/^Studio is offline/")).toBe(false);
  await app.press("label:Send");
  await app.waitUntil(() => json(app, "sent").length === 1);
  expect(json(app, "sent")[0]).toEqual(["Laptop", "bb:b1", "Half a thou"]);
});

test("removed through the Mac in reach, a shared machine's agent isn't shown from the other's memory", async () => {
  const app = await both();
  await app.press("Play offline");
  await app.waitFor("label:Connected to Laptop");
  await app.press("Play Laptop drops the parser");
  await app.waitUntil(() => !app.shows("label:/^Port the parser/"));
});

test("the main chat says which Mac is missing, and hears its Mac after a thread on top of it was removed", async () => {
  const app = await inbox();
  await app.press("Play a mixed main chat");
  await app.press("label:/^From #app · Studio. Open/ >> nth=0");
  await app.waitFor("text:Shepherd on Studio · Working");
  const opens = () => readout(app, "calls").split(" ").filter((c) => c === "chat.open").length;
  await app.press("Play removes app");
  const before = opens();
  await app.press("label:/^(Shepherd|Home)$/");
  await app.waitUntil(() => opens() > before);
  await app.press("label:Write to Shepherd on Laptop");
  await app.press("Play offline");
  await app.waitFor("text:Studio is offline: newer messages there may be missing.");
  expect(app.shows("label:Write to Shepherd on Studio (offline)")).toBe(true);
});

test("left while it pairs: what was opened since stays, with its draft", async () => {
  const app = await open("test/PairedHarness.tsx");
  await app.waitFor("label:Connected to Studio");
  await app.press("Play slow pairing");
  await app.openWithUrl(link("Laptop", LAPTOP));
  await app.waitFor("label:Pairing preview");
  await app.press("Pair");
  await app.press("label:Back");
  await app.press("label:/^Agents(, needs you)?$/");
  await app.press("label:Fix the login form, Idle");
  await app.type("label:Message", "Half a thou");
  // Another link meanwhile waits its turn.
  await app.waitFor("text:/^Paired with Laptop/");
  expect(readout(app, "vault")).toBe("Studio+Laptop");
  expect(app.shows("label:Message")).toBe(true);
  expect(app.enabled("label:Send")).toBe(true);
});

test("a link opened during a pairing comes next", async () => {
  const app = await open("test/WelcomeHarness.tsx");
  await app.waitFor("text:Scan QR Code");
  await app.press("Play slow pairing");
  await app.openWithUrl(link("Studio", STUDIO));
  await app.press("Pair");
  await app.openWithUrl(link("Laptop", LAPTOP));
  await app.waitFor("text:Pair Another Mac");
  await app.waitFor("label:Pairing preview");
  expect(readout(app, "vault")).toBe("Studio");
  expect(app.texts()).toContain("third.example.net:7440 (TLS)");
  await app.press("Pair");
  await app.waitFor("label:Connected to Studio and Laptop");
});

test("pairings that can't be read are never taken for none", async () => {
  const { slotVault } = await import("./src/platform/vault");
  const bad = { read: () => Promise.reject(new Error("locked")), write: async () => {}, remove: async () => {} };
  let said = "";
  await slotVault(bad, bad).load().catch((e: Error) => (said = e.message));
  expect(said).toBe("locked");
});

// ---- what the rechecks found ---------------------------------------------------------------
const reopen = async (app: App) => {
  await app.press("label:Home");
  await app.press("label:/^Shepherd, Main chat/");
  await app.waitFor("label:Message");
};

test("a reply half typed comes back as that reply, to the same Mac's Shepherd", async () => {
  const app = await inbox();
  await app.press("label:Reply to Shepherd on Laptop");
  await app.type("label:Message", "Option A please");
  await reopen(app);
  await app.waitFor("label:/^Replying to Shepherd on Laptop/");
  await app.press("label:Send");
  await app.waitUntil(() => json(app, "sent").length === 1);
  expect(json(app, "sent")[0].slice(0, 2)).toEqual(["Laptop", "bot1"]);
  // One with no words is not kept.
  await app.press("label:Reply to Shepherd on Laptop >> nth=0");
  await reopen(app);
  expect(app.shows("label:/^Replying/")).toBe(false);
});

test("words typed for one Mac's Shepherd wait for it when it drops", async () => {
  const app = await inbox();
  await app.type("label:Message", "For Studio");
  await app.press("Play offline");
  await reopen(app);
  await app.waitFor("text:/^Studio · /");
  expect(app.enabled("label:Send")).toBe(false);
  // The user's own choice moves them.
  await app.press("label:Write to Shepherd on Laptop");
  await app.press("label:Send");
  await app.waitUntil(() => json(app, "sent").length === 1);
  expect(json(app, "sent")[0]).toEqual(["Laptop", "bot1", "For Studio"]);
});

test("the one written to is removed: nothing is sent or stopped until another is chosen", async () => {
  const app = await inbox();
  await app.press("Play Studio works");
  await app.press("label:Reply to Shepherd on Laptop");
  await app.type("label:Message", "The first");
  await app.press("Play removes Laptop's Shepherd");
  await app.waitFor("label:Shepherd on Laptop isn't there any more");
  expect(app.enabled("label:Send")).toBe(false);
  expect(app.shows("label:/^Stop/")).toBe(false);
  await app.press("label:Write to Shepherd on Studio Instead");
  expect(app.shows("label:/isn't there any more/")).toBe(false);
  expect(app.enabled("label:Send")).toBe(true);
});

test("forgetting a Mac takes the words meant for it", async () => {
  const app = await inbox();
  await app.type("label:Message", "For Studio");
  await app.press("label:Home");
  await app.press("label:Settings");
  await app.press("label:Studio, Online");
  app.onDialog(() => "Forget");
  await app.press("Forget This Mac");
  await app.waitUntil(() => readout(app, "vault") === "Laptop");
  await app.press("label:Home");
  await app.press("label:/^Shepherd, Main chat/");
  await app.waitFor("label:Message");
  expect(app.enabled("label:Send")).toBe(false);
  expect(app.texts()).not.toContain("For Studio");
});

test("the open Shepherd removed while it is open: the page goes on with the other Mac's", async () => {
  const app = await inbox();
  await app.press("Play removes Studio's Shepherd");
  await app.waitFor("text:/^Laptop · /");
  expect(app.shows("label:Reply to Shepherd on Laptop")).toBe(true);
});

test("New Agent: a late answer never puts another machine's folders under the one chosen", async () => {
  const app = await both();
  await app.press("Play slow folders");
  await app.press("label:/^Agents(, needs you)?$/");
  await app.press("label:New Agent");
  await app.waitFor("label:Project: app");
  await app.press("label:/^Machine: /");
  await app.press("label:Laptop");
  await app.press("label:/^Machine: /");
  await app.press("label:Studio");
  await app.waitFor("label:Project: app");
  await new Promise((r) => setTimeout(r, 900));
  expect(app.shows("label:Project: cache")).toBe(false);
  await app.press("label:Start on Studio");
  await app.waitUntil(() => json(app, "sent").length === 1);
  expect(json(app, "sent")[0]).toEqual(["Studio", "", "/Users/me/src/app"]);
});

test("a chat moves to the other Mac while agents are busy; the message sent again keeps its id", async () => {
  const app = await both();
  await app.press("label:/^Agents(, needs you)?$/");
  await app.press("label:Port the parser on buildbox, Working");
  await app.waitFor("text:Codex · buildbox · Working");
  await app.press("Play Studio loses sends");
  await app.type("label:Message", "And the tests");
  await app.press("label:Send");
  await app.press("Play busy");
  await app.press("Play offline");
  await app.waitUntil(() => app.shows("label:Send") && app.enabled("label:Send"));
  await app.press("label:Send");
  await app.waitUntil(() => json(app, "sent").length === 2);
  expect(json(app, "sent").map((x: string[]) => x[0])).toEqual(["Studio", "Laptop"]);
  const mids = json(app, "mids");
  expect(mids[1]).toBe(mids[0]);
});

test("a message whose row came is sent, whatever the call says", async () => {
  const app = await both();
  await app.press("label:/^Agents(, needs you)?$/");
  await app.press("label:Fix the login form on Studio, Idle");
  await app.waitFor("text:/never enabled/");
  await app.press("Play Studio answers late");
  await app.type("label:Message", "Now add a test");
  await app.press("label:Send");
  await app.waitFor("text:Now add a test");
  await new Promise((r) => setTimeout(r, 900));
  expect(app.shows("text:/^Couldn't send/")).toBe(false);
  expect(app.shows("label:/^Not sent/")).toBe(false);
  expect(app.enabled("label:Send")).toBe(false);
});

test("a failed pairing says so though another link waits", async () => {
  const app = await open("test/PairedHarness.tsx");
  await app.waitFor("label:Connected to Studio");
  await app.press("Play slow pairing");
  await app.openWithUrl(link("Laptop", LAPTOP));
  await app.press("Play pairing fails");
  await app.press("Pair");
  await app.openWithUrl(link("Mini", "C".repeat(42) + "A"));
  await app.waitFor("text:/^Couldn't pair with Laptop/");
  await app.waitUntil(() => app.texts().includes("Mini"));
});

test("a failed reply never overwrites what was typed since", async () => {
  const app = await inbox();
  await app.press("Play Shepherd asks");
  await app.press("Play Studio loses sends");
  await app.press("label:Reply to Shepherd on Studio >> nth=1");
  await app.type("label:Message", "Option A please");
  await app.press("label:Send");
  await app.type("label:Message", "Meanwhile, new words");
  await app.waitFor("label:Not sent to Shepherd on Studio");
  expect(app.shows("label:/^Replying/")).toBe(false);
  // Not answered: its decision still needs the user.
  expect(json(app, "marked")).toEqual([]);
  await app.press("label:Send");
  await app.waitUntil(() => json(app, "sent").length === 2);
  expect(json(app, "sent")[1]).toEqual(["Studio", "bot1", "Meanwhile, new words"]);
});

test("a message that failed isn't taken for one that starts alike, nor for the same one sent again", async () => {
  const app = await both();
  await app.press("label:/^Agents(, needs you)?$/");
  await app.press("label:Fix the login form on Studio, Idle");
  await app.waitFor("text:/never enabled/");
  for (const [first, then] of [["Yes", "Yesterday's log too"], ["Go on", "Go on"]]) {
    const n = json(app, "sent").length;
    await app.press("Play Studio loses sends");
    await app.type("label:Message", first);
    await app.press("label:Send");
    await app.type("label:Message", then);
    await app.press("label:Send");
    await app.waitUntil(() => json(app, "sent").length === n + 2);
    // Whichever way it is offered again: in a row, or back in the free field.
    await app.waitUntil(() => app.shows("label:Not sent to Fix the login form") || (app.shows("label:Send") && app.enabled("label:Send")));
    if (app.shows("label:Discard Message")) await app.press("label:Discard Message");
    else await app.type("label:Message", "");
    await new Promise((r) => setTimeout(r, 800));
  }
});

test("after a message to one Mac's Shepherd, the next one is for it too", async () => {
  const app = await inbox();
  await app.type("label:Message", "One");
  await app.press("Play offline");
  await reopen(app);
  await app.press("Play online");
  await app.waitUntil(() => app.enabled("label:Send"));
  await app.press("label:Send");
  await app.type("label:Message", "Two");
  await app.waitUntil(() => app.shows("label:Send") && app.enabled("label:Send"));
  await app.press("label:Send");
  await app.waitUntil(() => json(app, "sent").length === 2);
  expect(json(app, "sent").map((x: string[]) => x[0])).toEqual(["Studio", "Studio"]);
});

test("several links opened during a pairing are each offered in turn", async () => {
  const app = await open("test/PairedHarness.tsx");
  await app.waitFor("label:Connected to Studio");
  await app.press("Play slow pairing");
  await app.openWithUrl(link("Laptop", LAPTOP));
  await app.press("Pair");
  await app.openWithUrl(link("Tower", "D".repeat(42) + "A"));
  await app.openWithUrl(link("Attic", "E".repeat(42) + "A"));
  await app.waitUntil(() => app.texts().includes("Tower"));
  await app.press("Cancel");
  await app.waitUntil(() => app.texts().includes("Attic"));
  await app.press("Cancel");
  await app.waitFor("text:Scan QR Code");
});

test("a first message whose start failed is kept beside what was typed since", async () => {
  const app = await both();
  await app.press("Play Studio start fails");
  await app.press("label:/^Agents(, needs you)?$/");
  await app.press("label:New Agent");
  await app.waitFor("label:Project: app");
  await app.type("label:First message", "The first");
  await app.press("label:Start on Studio");
  await app.press("label:Cancel");
  await app.press("label:New Agent");
  await app.type("label:First message", "The second");
  await app.waitFor("label:Not started: The first");
  expect(app.shows("text:Not started: The CLI didn't start.")).toBe(true);
  await app.press("label:Use This Message");
  await app.waitFor("label:Not started: The second");
});

test("one Mac, its Shepherd removed while the main chat is open: the page says so", async () => {
  const app = await open("test/PairedHarness.tsx");
  await app.waitFor("label:Connected to Studio");
  await app.press("label:/^Shepherd, Main chat/");
  await app.waitFor("label:Message");
  await app.press("Play removes Studio's Shepherd");
  await app.waitFor("text:Shepherd isn't running on your Mac.");
});

test("the same words sent twice, one row: the one still to go has an id the Mac doesn't know", async () => {
  const app = await both();
  await app.press("label:/^Agents(, needs you)?$/");
  await app.press("label:Fix the login form on Studio, Idle");
  await app.waitFor("text:/never enabled/");
  await app.press("Play Studio answers late");
  await app.press("Play Studio loses sends");
  await app.type("label:Message", "Go on");
  await app.press("label:Send");
  await app.type("label:Message", "Go on");
  await app.press("label:Send");
  await app.waitUntil(() => json(app, "sent").length === 2);
  await new Promise((r) => setTimeout(r, 1200));
  // One of them is offered again, once.
  if (app.shows("label:/^Send Again/")) await app.press("label:/^Send Again/");
  else await app.press("label:Send");
  await app.waitUntil(() => json(app, "sent").length === 3);
  const mids = json(app, "mids");
  expect(mids[1]).not.toBe(mids[0]);
  expect(mids.indexOf(mids[2])).toBe(2);
});

test("a link that expired while it waited is said, and the one after it is offered", async () => {
  const app = await open("test/PairedHarness.tsx");
  await app.waitFor("label:Connected to Studio");
  await app.press("Play slow pairing");
  await app.openWithUrl(link("Laptop", LAPTOP));
  await app.press("Pair");
  await app.openWithUrl(link("Tower", "D".repeat(42) + "A", 300));
  await app.openWithUrl(link("Attic", "E".repeat(42) + "A"));
  await app.waitFor("text:/^Couldn't use Tower's link: .*expired/");
  await app.waitUntil(() => app.texts().includes("Attic"));
  expect(app.shows("label:Pairing preview")).toBe(true);
});

test("a Shepherd removed and back under its id: the open main chat hears it again", async () => {
  const app = await open("test/PairedHarness.tsx");
  await app.waitFor("label:Connected to Studio");
  await app.press("label:/^Shepherd, Main chat/");
  await app.waitFor("text:/^All quiet across/");
  await app.press("Play removes Studio's Shepherd");
  await app.waitFor("text:Shepherd isn't running on your Mac.");
  await app.press("Play it is back");
  await app.waitFor("text:/^All quiet across/");
  await app.type("label:Message", "Hello");
  await app.press("label:Send");
  await app.waitFor("text:/then the rest/");
});

test("a start that fails says why in the sheet, and the next try clears it", async () => {
  const app = await both();
  await app.press("Play Studio start fails");
  await app.press("label:/^Agents(, needs you)?$/");
  await app.press("label:New Agent");
  await app.waitFor("label:Project: app");
  await app.type("label:First message", "The first");
  await app.press("label:Start on Studio");
  await app.waitFor("label:Couldn't start the agent: The CLI didn't start.");
  await app.press("label:Start on Studio");
  await app.waitUntil(() => json(app, "sent").length === 2 || app.shows("label:Message"));
  expect(app.shows("label:/^Couldn't start/")).toBe(false);
});

test("the same words sent twice, the first failed before its row came: what is offered isn't the one that arrived", async () => {
  const app = await both();
  await app.press("label:/^Agents(, needs you)?$/");
  await app.press("label:Fix the login form on Studio, Idle");
  await app.waitFor("text:/never enabled/");
  await app.press("Play Studio loses sends");
  await app.type("label:Message", "Go on");
  await app.press("label:Send");
  await app.press("Play Studio loses sends slowly");
  await app.type("label:Message", "Go on");
  await app.press("label:Send");
  await app.waitUntil(() => json(app, "sent").length === 2);
  await app.waitUntil(() => app.enabled("label:Send"));
  await app.press("Play Go on arrives");
  await new Promise((r) => setTimeout(r, 3200));
  expect(app.enabled("label:Send")).toBe(true);
  await app.press("label:Send");
  await app.waitUntil(() => json(app, "sent").length === 3);
  const mids = json(app, "mids");
  expect(mids.indexOf(mids[2])).toBe(2);
});

test("a worker a reply sent out stands as it does everywhere: waiting on a shell, or failed, never done", async () => {
  const app = await inbox();
  await app.waitFor("label:/^Worker .*Archived/");
  await app.press("Play a worker waits");
  await app.waitFor("label:Worker Cache warmer, Waiting on a shell. Open");
  await app.press("Play a worker fails");
  await app.waitFor("label:Worker Cache warmer, Stopped with an error. Open");
});

test("a project's leader on a machine both Macs reach is one thread, said to be there, with its worker under it", async () => {
  const app = await both();
  await app.press("Play leader");
  await app.waitFor("label:/^tools, Project thread on buildbox/");
  expect(app.count("label:/^tools, Project thread/")).toBe(1);
  expect(app.shows("label:/^tools, Project thread on buildbox.*1 worker/")).toBe(true);
  await app.press("label:/^tools, Project thread/");
  await app.waitFor("text:/Shepherd on buildbox/");
  // Its chat names the worker as it is called there: the line opens it.
  await app.press("label:/^Look(ing|ed) into it/");
  await app.waitFor("text:/Sharpen the tools/");
});
