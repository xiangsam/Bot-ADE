// What one of Shepherd's threads hands to another, in both chats (lib/passed.ts), on the fake core.
import { expect, open, test } from "nsh/test";
import { passedBy, passedNote, passedStart } from "./src/lib/passed";

const OPTS = { platform: "macos", width: 1180, height: 820 } as const;

test("read from its text: whose it is, without saying so twice; anything else is the user's", () => {
  expect(passedNote("[From “app”] Look")).toEqual({ name: "app", text: "Look" });
  expect(passedNote("[From “anime_x”] [来自 #anime_x] 2026-12-30 已确认")).toEqual({ name: "anime_x", text: "2026-12-30 已确认" });
  expect(passedNote("[From the main chat] [From the main chat] Do it")).toEqual({ name: "", text: "Do it" });
  expect(passedNote("[From the main chat] （来自客户反馈）登录页打不开")).toEqual({ name: "", text: "（来自客户反馈）登录页打不开" });
  // Another thread named in it stays; so does a list.
  expect(passedNote("[From “app”] [来自 #web] says no")).toEqual({ name: "app", text: "[来自 #web] says no" });
  expect(passedNote("[From “app”] [x] done")).toEqual({ name: "app", text: "[x] done" });
  for (const t of ["[From the Inbox] Yes", "From “app”", "[ADE] Worker", "", undefined]) expect(passedNote(t)).toBe(undefined);
});

test("a long one starts with whole lines, and a short one is whole", () => {
  expect(passedStart("Short\nenough")).toBe(undefined);
  const s = passedStart(`Two lines\nof words:\n1. ${"long ".repeat(200)}`)!;
  expect(s.startsWith("Two lines\nof words:\n1. long long")).toBe(true);
  expect(s.length <= 421 && s.endsWith("long…")).toBe(true);
  expect(passedStart(Array.from({ length: 9 }, (_, i) => `line ${i}`).join("\n"))).toBe("line 0\nline 1\nline 2\nline 3\nline 4\nline 5…");
  expect(passedStart("字".repeat(900))!.length).toBe(421);
});

test("the step that sent it: to whom and what; one that was refused, or an older Shepherd's, stays a command", () => {
  const run = (detail: string, result: string) => ({ kind: "tool", name: "Bash", detail, result });
  const out = JSON.stringify({ thread: "t1", title: "app", queued: true, project: "app", passed: 'Fix "it"' }, null, 2);
  expect(passedBy(run("~/.ade/bin/ade thread send app 'Fix'", out))).toEqual([{ thread: "t1", title: "app", project: "app", text: 'Fix "it"', queued: true }]);
  expect(passedBy(run("ade thread route --project app x; ade thread send web y", `${out}\n${out.replace("t1", "t2")}`)).map((p) => p.thread)).toEqual(["t1", "t2"]);
  expect(passedBy(run("ade thread send app x", '{"error":"No thread"}')).length).toBe(0);
  expect(passedBy(run("ade thread send app x", JSON.stringify({ thread: "t1", title: "app", queued: false }))).length).toBe(0);
  expect(passedBy(run("ade thread read app", out)).length).toBe(0);
});

test("the main chat: one line for what it passed on, a card for what came; each opens the other thread", async () => {
  const app = await open("test/RemoteAgentHarness.tsx", OPTS);
  await app.waitFor("text:Port the parser");
  await app.press("Play passed");
  await app.waitFor("text:Passed to #app");
  expect(app.shows("label:/^Passed to #app: 2026-12-30: the login page is down/")).toBe(true);
  await app.waitFor("text:From Release notes");
  expect(app.texts()).toContain("The notes for 2.4 are ready to read.");
  // Never the raw mark, nor the command.
  expect(app.texts().some((t) => /\[From|thread send/.test(t))).toBe(false);
  await app.press("label:/^Passed to #app: /");
  // There: the same message, whole on request, as the main chat's words.
  await app.waitFor("text:From the main chat");
  await app.press("text:Show All");
  await app.waitFor("text:Show Less");
  await app.waitFor("text:From #web");
  expect(app.texts()).toContain("The gateway's address changed today.");
  expect(app.texts().some((t) => /\[From|来自 #web/.test(t))).toBe(false);
  await app.press("label:From the main chat. Open the thread");
  await app.waitFor("text:Passed to #app");
});
