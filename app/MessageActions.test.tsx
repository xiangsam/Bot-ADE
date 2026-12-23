import { expect, open, test, type App } from "nsh/test";
import { replyEnds } from "./src/features/ChatView";
import { workedFor } from "./src/lib/format";

const OPTS = { platform: "macos", width: 1100, height: 760 } as const;
const callList = (app: App) => (app.texts().find((t) => t.startsWith("calls: ")) ?? "").split(" ").slice(1);

test("a reply ends at its last message before the next prompt; one still being written has no end yet", () => {
  const items: any[] = [
    { id: "u1", kind: "user", text: "fix it", ts: "2026-12-09T10:21:00Z" },
    { id: "a1", kind: "assistant", text: "Looking." },
    { id: "t1", kind: "tool", title: "Read" },
    { id: "a2", kind: "assistant", text: "Fixed.", ts: "2026-12-09T10:31:33Z" },
    { id: "u2", kind: "user", text: "thanks" },
    { id: "a3", kind: "assistant", text: "Welcome." },
  ];
  const done = replyEnds(items, false);
  expect([...done.keys()]).toEqual([3, 5]);
  expect(done.get(3)).toEqual({ text: "Looking.\n\nFixed.", prompt: items[0], ts: items[3].ts, latest: false, files: [], parts: [{ id: "a1", text: "Looking." }, { id: "a2", text: "Fixed." }] });
  expect(done.get(5)?.latest).toBe(true);
  // While the agent works, the last reply may go on: no actions under it yet.
  expect([...replyEnds(items, true).keys()]).toEqual([3]);
  expect(workedFor(items[0].ts, items[3].ts)).toBe("Worked 10m 33s");
  expect(workedFor(items[0].ts, items[0].ts)).toBe(undefined);
});

test("under the latest reply: Copy copies the reply; no Retry when its prompt's image can't go again", async () => {
  const app = await open("test/RemoteAgentHarness.tsx", OPTS);
  await app.waitUntil(() => app.texts().includes("Port the parser"));
  await app.press("text:Port the parser >> nth=0");
  await app.press("label:Copy >> nth=1");
  await app.waitUntil(() => (app.clipboard() ?? "").startsWith("Looking at it."));
  // Its prompt's image is on buildbox, not here: Retry can't send it again, so it isn't offered.
  expect(app.shows("label:Retry: send the same message again")).toBe(false);
});

test("a Pi agent's message has Edit and Go Back: it goes back there and the message comes to the composer", async () => {
  const app = await open("test/RemoteAgentHarness.tsx", OPTS);
  await app.press("Play pi");
  await app.waitUntil(() => app.texts().includes("Fix the login form"));
  await app.press("text:Fix the login form >> nth=0");
  await app.waitUntil(() => callList(app).includes("providers.models") && app.texts().filter((t) => t === "Fix the login form").length === 3);
  await app.press("label:Edit: go back to before this message and put it in the composer");
  await app.waitUntil(() => app.texts().includes("draft a1: Fix the login form"));
  expect(callList(app)).toContain("agents.rewind");
  await app.rightClick("text:Fix the login form >> nth=2");
  expect(app.menu()!.map((e) => e.label)).toContain("Go Back to Before This Message");
  await app.closeMenu();
});
